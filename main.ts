// Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, implemented
// from scratch for make.fun's "Build the best Rubik's Cube solver,
// 6 December 2026" bounty.
//
// main.ts at the repository root. Node 22 runs it with nothing installed:
//   MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
// It reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR) and writes
// /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR) for every instance.
//
// Method. Phase 1 searches, by iterative deepening over admissible pruning
// tables, for a move sequence that orients every corner and edge and puts
// the four middle-slice edges into the middle slice. Phase 2 then solves
// inside the subgroup <U, D, R2, F2, L2, B2>. The search records every
// solution it finds and keeps going for shorter ones until a fixed node
// budget is spent, so the answer is the shortest two-phase solution the
// budget reaches. The budget counts search nodes, never wall-clock time,
// so two runs write the same bytes. A scramble of 16 to 18 moves is solved
// in at most that many moves, and the score rewards short answers, so the
// extra search is what beats a first-solution two-phase solver.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edges: 0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL,
// 10 BL, 11 BR. A cube is its corner permutation and orientation plus its
// edge permutation and orientation; the centres never move.

const FACES = 'URFDLB';

// One clockwise quarter turn of each face, as cubie permutations and
// orientation changes. Applying face f sends the cubie at slot
// FACE_CP[f][to] to slot to, twisting it by FACE_CO[f][to], and likewise
// for the edges. Move m is face (m / 3 | 0), power m % 3: 0 a quarter turn,
// 1 a half turn, 2 a counter-clockwise quarter turn.
const FACE_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const FACE_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const FACE_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const FACE_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCube(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

/** One clockwise quarter turn of face f, applied to the corners. */
function turnCorners(cp: number[], co: number[], f: number): void {
  const p = FACE_CP[f];
  const o = FACE_CO[f];
  const ocp = cp.slice();
  const oco = co.slice();
  for (let i = 0; i < 8; i++) {
    cp[i] = ocp[p[i]];
    co[i] = (oco[p[i]] + o[i]) % 3;
  }
}

/** One clockwise quarter turn of face f, applied to the edges. */
function turnEdges(ep: number[], eo: number[], f: number): void {
  const p = FACE_EP[f];
  const o = FACE_EO[f];
  const oep = ep.slice();
  const oeo = eo.slice();
  for (let i = 0; i < 12; i++) {
    ep[i] = oep[p[i]];
    eo[i] = (oeo[p[i]] + o[i]) % 2;
  }
}

/** Move m (face and power) applied to a whole cube. */
function applyMove(c: Cubie, m: number): void {
  const f = (m / 3) | 0;
  const turns = (m % 3) + 1;
  for (let k = 0; k < turns; k++) {
    turnCorners(c.cp, c.co, f);
    turnEdges(c.ep, c.eo, f);
  }
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ------------------------------------------------------------ facelet strings
// Kociemba's order: faces U, R, F, D, L, B, nine facelets each, read row by
// row as the face is seen from outside with U up. The solved cube is
// UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB.
const CORNER_FACELET: number[][] = [
  [8, 9, 20],
  [6, 18, 38],
  [0, 36, 47],
  [2, 45, 11],
  [29, 26, 15],
  [27, 44, 24],
  [33, 53, 42],
  [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10],
  [7, 19],
  [3, 37],
  [1, 46],
  [32, 16],
  [28, 25],
  [30, 43],
  [34, 52],
  [23, 12],
  [21, 41],
  [50, 39],
  [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The facelet string of a cube. */
function cubeToFacelets(c: Cubie): string {
  const out: string[] = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

/** The cube a facelet string names, or null when it names no cube. */
function cubeFromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (cubeToFacelets(c) !== s) return null;
  return c;
}

/** The name of move m: U, U2, U', R, ... */
function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

// ---------------------------------------------------------------- coordinates
// Phase 1 tracks three coordinates: corner twist (3^7 = 2187), edge flip
// (2^11 = 2048) and the slice (which 4 of the 12 edge slots hold a middle
// edge, C(12,4) = 495). Phase 2 tracks the corner permutation (8! = 40320),
// the permutation of the eight U/D edges (40320) and the permutation of the
// four middle edges (24). Each coordinate has a move table, built by
// applying moves to a cube that carries that coordinate, and pruning tables
// built by breadth-first search from the solved state.

function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) {
    s = (s * (n - i)) / (i + 1);
  }
  return Math.round(s);
}

function fact(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

/** Lehmer code of the first n entries of p: the permutation's rank. */
function permRank(p: number[], n: number): number {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    r = r * (n - i) + c;
  }
  return r;
}

/** The permutation of 0..n-1 with the given Lehmer rank, into out. */
function permUnrank(rank: number, n: number, out: number[]): void {
  const pool: number[] = [];
  for (let i = 0; i < n; i++) pool.push(i);
  for (let i = 0; i < n; i++) {
    const f = fact(n - 1 - i);
    const k = (rank / f) | 0;
    rank %= f;
    out[i] = pool.splice(k, 1)[0];
  }
}

function twistOf(co: number[]): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
}

function setTwist(co: number[], v: number): void {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = v % 3;
    s += co[i];
    v = (v / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}

function flipOf(eo: number[]): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
}

function setFlip(eo: number[], v: number): void {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = v % 2;
    s += eo[i];
    v = (v / 2) | 0;
  }
  eo[11] = (2 - (s % 2)) % 2;
}

/** Rank of the set of slots holding a U/D edge (values 0..7). The solved
 * cube holds them at slots 0..7, so it ranks 0; the middle edges sit at
 * the other four slots. */
function sliceOf(ep: number[]): number {
  let rank = 0;
  let k = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] < 8) {
      rank += cnk(i, k + 1);
      k++;
    }
  }
  return rank;
}

/** ep with the U/D edges at the ranked slots, the middle edges elsewhere. */
function setSlice(ep: number[], rank: number): void {
  const q = [0, 0, 0, 0, 0, 0, 0, 0];
  let r = rank;
  for (let j = 7; j >= 0; j--) {
    let v = j;
    while (cnk(v + 1, j + 1) <= r) v++;
    q[j] = v;
    r -= cnk(v, j + 1);
  }
  let ud = 0;
  let mid = 8;
  for (let i = 0; i < 12; i++) {
    if (q.includes(i)) ep[i] = ud++;
    else ep[i] = mid++;
  }
}

/** Rank of the corner permutation. */
function cpRank(cp: number[]): number {
  return permRank(cp, 8);
}

/** Rank of the permutation of the eight U/D edges (slots 0..7). */
function epRank(ep: number[]): number {
  return permRank(ep, 8);
}

/** Rank of the permutation of the four middle edges (slots 8..11). */
function spRank(ep: number[]): number {
  const p = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8];
  return permRank(p, 4);
}

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_CP = 40320;
const N_EP = 40320;
const N_SP = 24;

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const MOVES2_INDEX = new Int8Array(18).fill(-1);
for (let i = 0; i < MOVES2.length; i++) MOVES2_INDEX[MOVES2[i]] = i;
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

let twistMove: Int32Array;
let flipMove: Int32Array;
let sliceMove: Int32Array;
let cpMove: Int32Array;
let epMove: Int32Array;
let spMove: Int32Array;
let twistSlicePrune: Uint8Array;
let flipSlicePrune: Uint8Array;
let cpSpPrune: Uint8Array;
let epSpPrune: Uint8Array;

/** Breadth-first search over a pair of coordinates: dist[index] is the
 * fewest moves from solved. A state is a * sizeB + b; moveA and moveB are
 * the two coordinates' move tables with the given stride, and idxs lists
 * the table columns (move numbers for phase 1, 0..9 for phase 2). */
function bfsPair(
  sizeA: number,
  sizeB: number,
  moveA: Int32Array,
  moveB: Int32Array,
  idxs: number[],
  stride: number,
): Uint8Array {
  const size = sizeA * sizeB;
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur];
    const a = (cur / sizeB) | 0;
    const b = cur - a * sizeB;
    const ab = a * stride;
    const bb = b * stride;
    for (let k = 0; k < idxs.length; k++) {
      const mi = idxs[k];
      const ni = moveA[ab + mi] * sizeB + moveB[bb + mi];
      if (dist[ni] === 255) {
        dist[ni] = d + 1;
        queue[tail++] = ni;
      }
    }
  }
  return dist;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
const PHASE2_COLS = Array.from({ length: 10 }, (_, i) => i);

/** Builds every move table and pruning table once. */
function initTables(): void {
  // Twist move table: apply each face turn to a cube carrying a twist.
  twistMove = new Int32Array(N_TWIST * 18);
  {
    const cp = [0, 1, 2, 3, 4, 5, 6, 7];
    const co = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let t = 0; t < N_TWIST; t++) {
      setTwist(co, t);
      for (let f = 0; f < 6; f++) {
        for (let p = 0; p < 3; p++) {
          turnCorners(cp, co, f);
          twistMove[t * 18 + f * 3 + p] = twistOf(co);
        }
        turnCorners(cp, co, f);
      }
    }
  }
  // Flip move table.
  flipMove = new Int32Array(N_FLIP * 18);
  {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let t = 0; t < N_FLIP; t++) {
      setFlip(eo, t);
      for (let f = 0; f < 6; f++) {
        for (let p = 0; p < 3; p++) {
          turnEdges(ep, eo, f);
          flipMove[t * 18 + f * 3 + p] = flipOf(eo);
        }
        turnEdges(ep, eo, f);
      }
    }
  }
  // Slice move table.
  sliceMove = new Int32Array(N_SLICE * 18);
  {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let t = 0; t < N_SLICE; t++) {
      setSlice(ep, t);
      for (let f = 0; f < 6; f++) {
        for (let p = 0; p < 3; p++) {
          turnEdges(ep, eo, f);
          sliceMove[t * 18 + f * 3 + p] = sliceOf(ep);
        }
        turnEdges(ep, eo, f);
      }
    }
  }
  // Phase-2 move tables: corner permutation, U/D edge permutation and
  // middle-edge permutation under the ten phase-2 moves.
  cpMove = new Int32Array(N_CP * 10);
  {
    const cp = [0, 1, 2, 3, 4, 5, 6, 7];
    const co = [0, 0, 0, 0, 0, 0, 0, 0];
    const save = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let r = 0; r < N_CP; r++) {
      permUnrank(r, 8, cp);
      for (let mi = 0; mi < 10; mi++) {
        for (let i = 0; i < 8; i++) save[i] = cp[i];
        const m = MOVES2[mi];
        const turns = (m % 3) + 1;
        for (let k = 0; k < turns; k++) turnCorners(cp, co, (m / 3) | 0);
        cpMove[r * 10 + mi] = permRank(cp, 8);
        for (let i = 0; i < 8; i++) cp[i] = save[i];
      }
    }
  }
  epMove = new Int32Array(N_EP * 10);
  spMove = new Int32Array(N_SP * 10);
  {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const save = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const tmp = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let r = 0; r < N_EP; r++) {
      permUnrank(r, 8, tmp);
      for (let i = 0; i < 8; i++) ep[i] = tmp[i];
      for (let i = 8; i < 12; i++) ep[i] = i;
      for (let mi = 0; mi < 10; mi++) {
        for (let i = 0; i < 12; i++) save[i] = ep[i];
        const m = MOVES2[mi];
        const turns = (m % 3) + 1;
        for (let k = 0; k < turns; k++) turnEdges(ep, eo, (m / 3) | 0);
        epMove[r * 10 + mi] = permRank(ep, 8);
        for (let i = 0; i < 12; i++) ep[i] = save[i];
      }
    }
    for (let r = 0; r < N_SP; r++) {
      permUnrank(r, 4, tmp);
      for (let i = 0; i < 8; i++) ep[i] = i;
      for (let i = 0; i < 4; i++) ep[8 + i] = tmp[i] + 8;
      for (let mi = 0; mi < 10; mi++) {
        for (let i = 0; i < 12; i++) save[i] = ep[i];
        const m = MOVES2[mi];
        const turns = (m % 3) + 1;
        for (let k = 0; k < turns; k++) turnEdges(ep, eo, (m / 3) | 0);
        spMove[r * 10 + mi] = spRank(ep);
        for (let i = 0; i < 12; i++) ep[i] = save[i];
      }
    }
  }
  // Pruning tables: combined coordinates, so the heuristic is the exact
  // distance of the pair and never overestimates the true distance.
  twistSlicePrune = bfsPair(N_TWIST, N_SLICE, twistMove, sliceMove, ALL_MOVES, 18);
  flipSlicePrune = bfsPair(N_FLIP, N_SLICE, flipMove, sliceMove, ALL_MOVES, 18);
  cpSpPrune = bfsPair(N_CP, N_SP, cpMove, spMove, PHASE2_COLS, 10);
  epSpPrune = bfsPair(N_EP, N_SP, epMove, spMove, PHASE2_COLS, 10);
}

// ------------------------------------------------------------------- search
// Moves allowed after a move of face `last` (6 means the start): never the
// same face twice running, and of a pair of opposite faces only the order
// U-then-D, R-then-L, F-then-B, so no sequence is searched twice.
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last <= 6; last++) {
  const l1: number[] = [];
  const l2: number[] = [];
  for (let f = 0; f < 6; f++) {
    if (last !== 6 && (f === last || f === last - 3)) continue;
    for (let p = 0; p < 3; p++) l1.push(f * 3 + p);
  }
  for (const m of MOVES2) {
    const f = (m / 3) | 0;
    if (last !== 6 && (f === last || f === last - 3)) continue;
    l2.push(m);
  }
  NEXT1.push(l1);
  NEXT2.push(l2);
}

const PATH = new Int8Array(64);
let bestMoves: number[] | null = null;
let bestLen = 23;
let nodeCount = 0;
let nodeBudget = 20000000;
let stopSearch = false;
let startCube: Cubie = solvedCube();

/** Lower bound on the moves still needed in phase 1. */
function heur1(flip: number, twist: number, slice: number): number {
  const a = flipSlicePrune[flip * N_SLICE + slice];
  const b = twistSlicePrune[twist * N_SLICE + slice];
  return a > b ? a : b;
}

/** Lower bound on the moves still needed in phase 2. */
function heur2(cp: number, ep: number, sp: number): number {
  const a = cpSpPrune[cp * N_SP + sp];
  const b = epSpPrune[ep * N_SP + sp];
  return a > b ? a : b;
}

/** Depth-first phase-2 search for a solution in exactly `togo` moves. */
function searchPhase2(depth: number, togo: number, cp: number, ep: number, sp: number, last: number): boolean {
  if (++nodeCount > nodeBudget) {
    stopSearch = true;
    return false;
  }
  if (togo === 0) return cp === 0 && ep === 0 && sp === 0;
  if (heur2(cp, ep, sp) > togo) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    const mi = MOVES2_INDEX[m];
    PATH[depth] = m;
    if (
      searchPhase2(
        depth + 1,
        togo - 1,
        cpMove[cp * 10 + mi],
        epMove[ep * 10 + mi],
        spMove[sp * 10 + mi],
        (m / 3) | 0,
      )
    ) {
      return true;
    }
    if (stopSearch) return false;
  }
  return false;
}

/** Try phase 2 after a phase-1 path of length d1, keeping the shortest. */
function tryPhase2(d1: number): void {
  const c = cloneCube(startCube);
  for (let i = 0; i < d1; i++) applyMove(c, PATH[i]);
  const cp0 = cpRank(c.cp);
  const ep0 = epRank(c.ep);
  const sp0 = spRank(c.ep);
  const last = d1 === 0 ? 6 : (PATH[d1 - 1] / 3) | 0;
  const d2min = heur2(cp0, ep0, sp0);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (searchPhase2(d1, d2, cp0, ep0, sp0, last)) {
      bestMoves = Array.from(PATH.subarray(0, d1 + d2));
      bestLen = d1 + d2;
      return;
    }
    if (stopSearch) return;
  }
}

/** Depth-first phase-1 search for a path of exactly `togo` moves to the
 * subgroup. A phase-1 path whose last move is itself a phase-2 move is
 * skipped: that move belongs to phase 2, and the same solution is found
 * with a shorter phase 1. */
function searchPhase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
  if (++nodeCount > nodeBudget) {
    stopSearch = true;
    return;
  }
  if (togo === 0) {
    if (heur1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[PATH[depth - 1]])) {
      tryPhase2(depth);
    }
    return;
  }
  if (heur1(flip, twist, slice) > togo) return;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    PATH[depth] = m;
    searchPhase1(
      depth + 1,
      togo - 1,
      flipMove[flip * 18 + m],
      twistMove[twist * 18 + m],
      sliceMove[slice * 18 + m],
      (m / 3) | 0,
    );
    if (stopSearch) return;
  }
}

/** The shortest two-phase solution the node budget reaches, or null. */
function solveCube(cube: Cubie): number[] | null {
  startCube = cube;
  bestMoves = null;
  bestLen = 23;
  nodeCount = 0;
  stopSearch = false;
  const flip0 = flipOf(cube.eo);
  const twist0 = twistOf(cube.co);
  const slice0 = sliceOf(cube.ep);
  for (let d1 = 0; d1 < bestLen && !stopSearch; d1++) {
    searchPhase1(0, d1, flip0, twist0, slice0, 6);
  }
  return bestMoves;
}

// --------------------------------------------------------------------- driver
function main(): void {
  initTables();
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(inputDir).sort()) {
    const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = cubeFromFacelets(text);
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const moves = solveCube(cube);
    // Verify the answer before writing it: a solution that does not
    // actually solve the cube is a solver bug, and failing loudly here
    // beats handing in a wrong solution.txt that scores nothing.
    if (moves !== null) {
      const check: Cubie = { cp: [...cube.cp], co: [...cube.co], ep: [...cube.ep], eo: [...cube.eo] };
      for (const m of moves) applyMove(check, m);
      if (!isSolved(check)) throw new Error(`${id}: solution does not solve the cube`);
    }
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
  }
}

main();
