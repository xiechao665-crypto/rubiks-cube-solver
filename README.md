# Rubik's Cube Solver

[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/xiechao665-crypto/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver written from scratch for make.fun's "Build the best
Rubik's Cube solver, 6 December 2026" bounty ($150 in USDC, 50 paid places).
It reads ten scrambled cubes and writes a short move string for each.

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch in a
single `main.ts` (Node 22, no dependencies, no installs):

- **Phase 1** searches by iterative deepening for a sequence that orients
  every corner and edge and puts the four middle-slice edges into the
  middle slice, guided by breadth-first pruning tables over the
  (twist, slice) and (flip, slice) coordinate pairs.
- **Phase 2** solves inside the subgroup `<U, D, R2, F2, L2, B2>`, guided by
  pruning tables over the (corner permutation, middle-edge permutation) and
  (U/D edge permutation, middle-edge permutation) pairs.
- The search records every solution it finds and keeps going for shorter
  ones until a fixed node budget (20,000,000 search nodes per cube) is
  spent, so the answer is the shortest two-phase solution the budget
  reaches — not just the first one. The budget counts search nodes, never
  wall-clock time, so two runs write the same bytes.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`) for every instance.
Moves are separated by white space in the half-turn metric
(`U`, `U2`, `U'` each count one move).

## Local verification

Graded with the competition kit's own scorer on the practice set:

| | Score (out of 1,000,000) |
| --- | --- |
| This solver | **667,388** |
| House baseline (two-phase 1.0.0) | 585,405 |

All 10 practice cubes solved, in 18–21 moves. On a second, freshly drawn
random set from the kit's generator the solver scored **698,898** against
the baseline's 589,861. Two runs on the practice set wrote byte-identical
outputs, and one run takes about 12–18 seconds of the 60-second wall
budget. Entries close 8 December 2026, 08:00 CST.
