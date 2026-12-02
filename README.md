# Nonogram solver

A solver for make.fun's nonogram-solver-01-run-20261202 ($150). One program
answers a whole set of 10 puzzles in a single run: it reads
`$MAKEFUN_INPUT_DIR/<id>/puzzle.txt` (default `/input`) and writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (default `/output`), creating the
output directories itself.

## How to run

```sh
node main.ts
```

Node 22. No dependencies, no network, no clock reads: every budget is counted
in work units (line solves, search nodes), so two executions on the same set
write byte-identical output.

## Algorithm

The grid is an `Int8Array`: 0 unknown, 1 filled, 2 empty.

1. **Exact line solving.** For each row and column, forward/backward
   feasibility tables weigh every placement of the line's blocks that fits
   its known cells, and settle the cells all placements agree on. Applied to
   a fixed point over all rows and columns, with dirty flags so only changed
   lines are re-solved.
2. **Probing.** On grids up to 2600 cells, every unknown cell is tried both
   ways (propagating from just that cell's row and column); a value that
   contradicts is ruled out, and the cells both trials agree on are kept.
   Repeats until a full pass moves nothing.
3. **Depth-first search** with an explicit stack (no recursion: a search path
   can be thousands of branches deep). Each node settles its grid, then
   branches on whole placements of the line with the fewest consistent
   placements (capped at 48), or on one cell, filled first, as a fallback.

Budgets are per puzzle and counted in work units: 400,000 line solves for
grids up to 2600 cells, 30,000 above that — the big grids cannot be cracked
by line solving and probing (they settle almost nothing there), so they get
only a small budget rather than a run that could eat the whole 60 s wall.
On budget exhaustion the puzzle is answered with its best-effort grid
(unknown cells written as empty), still in the stated format.

## Practice results

On the kit's practice set (`practice/input`), total wall time ~6 s:

| instance | size | result | work | nodes |
|----------|------|--------|------|-------|
| i001 | 22x17 | solved | 128 | 1 |
| i002 | 23x20 | solved | 641 | 2 |
| i003 | 30x24 | solved | 265 | 1 |
| i004 | 26x21 | solved | 236 | 2 |
| i005 | 44x43 | solved | 75,966 | 6 |
| i006 | 49x40 | solved | 8,704 | 5 |
| i007 | 61x66 | unsolved (budget) | 30,001 | 197 |
| i008 | 60x67 | unsolved (budget) | 30,001 | 226 |
| i009 | 65x69 | unsolved (budget) | 30,001 | 221 |
| i010 | 65x68 | unsolved (budget) | 30,001 | 200 |

6 of 10 solved, for a practice score of 600,000 (the house baseline,
line-guess 1.0.0, solves 2 of 10 for 200,000). The four 60–70 puzzles are a
different hardness class: line solving settles 2 of ~4,000 cells and probing
settles 3 more, so no line-based search makes progress there within budget.
Two runs on the practice set produce byte-identical output.

## Files

- `main.ts` — the whole solver (entry point, Node 22, erasable syntax only)
- `LICENSE` — MIT
- `.makefun/owner.json` — the claim file naming the payout wallet
