// Nonogram solver: exact DP line solving to a fixed point, probing (every
// unknown cell tried both ways; a contradicting value is ruled out, the cells
// both trials agree on are kept), then depth-first search with an explicit
// stack, branching on whole placements of the line with the fewest
// consistent placements (one cell, filled first, as a fallback). Every
// budget is counted in work units (line solves, search nodes), never in
// wall-clock time, so two runs write identical bytes.
//
// Usage: node main.ts  (reads $MAKEFUN_INPUT_DIR, default /input, writes
// $MAKEFUN_OUTPUT_DIR, default /output; one <id>/solution.txt per instance)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const UNKNOWN = 0;
export const FILLED = 1;
export const EMPTY = 2;

// ---------------------------------------------------------------- parsing
export function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

export function verify(p, grid) {
  const { width: W, height: H } = p;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const lineClue = (cells) => {
    const out = [];
    let run = 0;
    for (const c of cells) {
      if (c === FILLED) run++;
      else if (run > 0) { out.push(run); run = 0; }
    }
    if (run > 0) out.push(run);
    return out;
  };
  for (let y = 0; y < H; y++) {
    if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), p.rows[y])) return false;
  }
  const col = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!same(lineClue(col), p.cols[x])) return false;
  }
  return true;
}

// ------------------------------------------------------------ line solver
// Scratch buffers reused across calls; one LineSolver per puzzle thread.
export class LineSolver {
  constructor(maxLen, maxBlocks) {
    this.fwd = new Uint8Array((maxBlocks + 1) * (maxLen + 1));
    this.bwd = new Uint8Array((maxBlocks + 1) * (maxLen + 2));
    this.eb = new Int32Array(maxLen + 1);
    this.fb = new Int32Array(maxLen + 1);
    this.fillMark = new Int32Array(maxLen + 1);
    this.canEmpty = new Uint8Array(maxLen);
    this.ways = new Int32Array((maxBlocks + 1) * (maxLen + 1));
  }

  // Prefix sums of EMPTY-known / FILLED-known cells in `line`.
  _prefix(line) {
    const L = line.length;
    const { eb, fb } = this;
    eb[0] = 0; fb[0] = 0;
    for (let i = 0; i < L; i++) {
      eb[i + 1] = eb[i] + (line[i] === EMPTY ? 1 : 0);
      fb[i + 1] = fb[i] + (line[i] === FILLED ? 1 : 0);
    }
  }

  // Solve one line exactly: write the forced cells into `out` (same length
  // as `line`, UNKNOWN where the placements disagree). False = contradiction.
  solve(line, clue, out) {
    const L = line.length;
    const k = clue.length;
    const { fwd, bwd, eb, fb, fillMark, canEmpty } = this;
    this._prefix(line);
    const noEmpty = (a, b) => eb[b] - eb[a] === 0;
    const noFilled = (a, b) => fb[b] - fb[a] === 0;
    const W1 = L + 1;
    const W2 = L + 2;
    // fwd[j * W1 + i]: blocks 0..j-1 fit in [0, i), covering every FILLED
    // cell there. bwd[j * W2 + i]: blocks j..k-1 fit in [i, L), covering
    // every FILLED cell there. The i = 0 / i = L edges are written here:
    // the loops below never touch them, and the buffers are reused.
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) fwd[j * W1] = 0;
    for (let j = 0; j < k; j++) { bwd[j * W2 + L] = 0; bwd[j * W2 + L + 1] = 0; }
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1;
      const prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let ok = 0;
        if (fwd[base + i - 1] === 1 && line[i - 1] !== FILLED) ok = 1;
        if (!ok) {
          const s = i - len;
          if (s >= 0 && noEmpty(s, i)) {
            if (j === 1) ok = fwd[s];
            else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1) ok = 1;
          }
        }
        fwd[base + i] = ok;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
    bwd[k * W2 + L + 1] = 1;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * W2;
      const next = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = 0;
        if (line[i] !== FILLED && bwd[base + i + 1] === 1) ok = 1;
        if (!ok) {
          const e = i + len;
          if (e <= L && noEmpty(i, e)) {
            if (j === k - 1) ok = bwd[k * W2 + e];
            else if (e < L && line[e] !== FILLED && bwd[next + e + 1] === 1) ok = 1;
          }
        }
        bwd[base + i] = ok;
      }
    }
    // A cell may stay empty when some split of the blocks leaves it out.
    canEmpty.fill(0, 0, L);
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
      }
    }
    // A cell may be filled when some block of some placement covers it.
    fillMark.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        let left;
        if (j === 0) left = fwd[s] === 1;
        else left = s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        let right;
        if (j === k - 1) right = bwd[k * W2 + e] === 1;
        else right = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]++;
        fillMark[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c];
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }

  // Number of placements of `clue` consistent with `line`, capped at cap+1.
  count(line, clue, cap) {
    const L = line.length;
    const k = clue.length;
    const { ways, eb, fb } = this;
    this._prefix(line);
    const noEmpty = (a, b) => eb[b] - eb[a] === 0;
    const noFilled = (a, b) => fb[b] - fb[a] === 0;
    const W1 = L + 1;
    for (let i = 0; i <= L; i++) ways[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) ways[j * W1] = 0; // edge the loop never writes
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1;
      const prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let n = 0;
        if (ways[base + i - 1] > 0 && line[i - 1] !== FILLED) n = ways[base + i - 1];
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          let add = 0;
          if (j === 1) add = ways[s];
          else if (s >= 1 && line[s - 1] !== FILLED) add = ways[prev + s - 1];
          n += add;
          if (n > cap) n = cap + 1;
        }
        ways[base + i] = n;
      }
    }
    return ways[k * W1 + L];
  }
}

// Enumerate the consistent placements of a line (each as block start offsets
// in `starts`, length = clue.length), calling cb(starts) per placement, up
// to `cap` placements. Returns the number enumerated.
export function enumPlacements(line, clue, cap, cb) {
  const L = line.length;
  const k = clue.length;
  const starts = new Int32Array(k);
  let count = 0;
  const rec = (j, pos) => {
    if (count >= cap) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      count++;
      cb(starts);
      return;
    }
    let rest = 0;
    for (let t = j; t < k; t++) rest += clue[t] + (t < k - 1 ? 1 : 0);
    const maxS = L - rest;
    const len = clue[j];
    for (let s = pos; s <= maxS; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (line[i] === FILLED) { ok = false; break; }
      }
      if (ok) {
        for (let i = s; i < s + len; i++) {
          if (line[i] === EMPTY) { ok = false; break; }
        }
      }
      if (ok && s + len < L && line[s + len] === FILLED) ok = false;
      if (!ok) {
        // A FILLED cell at s can never be covered by a later start.
        if (line[s] === FILLED) break;
        // A FILLED cell in the gap [pos, s) blocks every later start too.
        let gapFilled = false;
        for (let i = pos; i < s; i++) if (line[i] === FILLED) { gapFilled = true; break; }
        if (gapFilled) break;
        continue;
      }
      starts[j] = s;
      rec(j + 1, s + len + 1);
      if (count >= cap) return;
    }
  };
  rec(0, 0);
  return count;
}

// ------------------------------------------------------------- propagation
// Line solving to a fixed point on `grid` (changed in place). Returns
// 'solved' | 'stuck' | 'contradiction' | 'budget'. `S` carries the shared
// work/node budget; `bufs` holds reusable scratch arrays. When `dirtyRows` /
// `dirtyCols` are given, only those lines start dirty (a trial that changed
// one cell seeds just its row and column); otherwise every line starts dirty.
export function propagate(p, grid, S, ls, bufs, dirtyRows = null, dirtyCols = null) {
  const W = p.width;
  const H = p.height;
  const { rowDirty, colDirty, rowBuf, rowOut, colBuf, colOut } = bufs;
  if (dirtyRows) { rowDirty.set(dirtyRows); } else { rowDirty.fill(1); }
  if (dirtyCols) { colDirty.set(dirtyCols); } else { colDirty.fill(1); }
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) {
        const v = grid[y * W + x];
        rowBuf[x] = v;
        if (v === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (++S.work > S.workLimit) return 'budget';
      if (!ls.solve(rowBuf, p.rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) {
        const v = grid[y * W + x];
        colBuf[y] = v;
        if (v === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (++S.work > S.workLimit) return 'budget';
      if (!ls.solve(colBuf, p.cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(p, grid) ? 'solved' : 'contradiction';
}

// ------------------------------------------------------------------- search
function applyPlacement(grid, W, isRow, idx, starts, clue) {
  if (isRow) {
    const base = idx * W;
    for (let x = 0; x < W; x++) grid[base + x] = EMPTY;
    for (let j = 0; j < clue.length; j++) {
      for (let t = 0; t < clue[j]; t++) grid[base + starts[j] + t] = FILLED;
    }
  } else {
    const H = grid.length / W;
    for (let y = 0; y < H; y++) grid[y * W + idx] = EMPTY;
    for (let j = 0; j < clue.length; j++) {
      for (let t = 0; t < clue[j]; t++) grid[(starts[j] + t) * W + idx] = FILLED;
    }
  }
}

// One probing trial: `grid` with `cell` set to `value`, propagated from just
// that cell's row and column. Returns {grid, status}.
function trial(p, grid, S, ls, bufs, cell, value) {
  const W = p.width;
  const g = grid.slice();
  g[cell] = value;
  const dr = bufs.trialRowDirty;
  const dc = bufs.trialColDirty;
  dr.fill(0);
  dc.fill(0);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const status = propagate(p, g, S, ls, bufs, dr, dc);
  return { grid: g, status };
}

// Probing on `grid` (changed in place): line solving, then every unknown
// cell tried both ways; a value that contradicts is ruled out, and the cells
// both trials agree on are kept. Repeats until a full pass moves nothing.
// Returns 'solved' | 'stuck' | 'contradiction' | 'budget'.
export function probe(p, grid, S, ls, bufs) {
  let st = propagate(p, grid, S, ls, bufs);
  if (st !== 'stuck') return st;
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (S.out) return 'budget';
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(p, grid, S, ls, bufs, cell, FILLED);
      if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
      if (a.status === 'budget') return 'budget';
      const b = trial(p, grid, S, ls, bufs, cell, EMPTY);
      if (b.status === 'solved') { grid.set(b.grid); return 'solved'; }
      if (b.status === 'budget') return 'budget';
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      if (a.status === 'contradiction') { grid.set(b.grid); moved = true; }
      else if (b.status === 'contradiction') { grid.set(a.grid); moved = true; }
      else {
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          moved = true;
          const s2 = propagate(p, grid, S, ls, bufs);
          if (s2 !== 'stuck') return s2;
        }
      }
    }
  }
  return 'stuck';
}

// The unknown cell to branch on: the first unknown cell of the line with
// the fewest unknown cells.
function branchCell(p, grid) {
  const W = p.width;
  const H = p.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return best;
}

// Settle one node: full probing while the grid is small enough for a
// probing round to be cheap. On the big grids probing settles almost
// nothing (a handful of cells in thousands of trials) and only burns the
// budget, so there plain line solving is used instead.
function settle(p, grid, S, ls, bufs) {
  if (p.width * p.height <= 2600) return probe(p, grid, S, ls, bufs);
  return propagate(p, grid, S, ls, bufs);
}

// Depth-first search with an explicit stack (no recursion: a search path can
// be thousands of branches deep). Each frame settles its grid with probing,
// then branches: whole placements of the line with the fewest consistent
// placements when that count is small, else one cell, filled first.
// Returns true when `grid` holds a solution.
function dfs(p, grid, S, ls, bufs) {
  const W = p.width;
  const H = p.height;
  const line = new Int8Array(Math.max(W, H));
  const stack = [{ grid, phase: 'enter', children: null, next: 0 }];
  while (stack.length > 0) {
    if (S.out) return false;
    const f = stack[stack.length - 1];
    if (f.phase === 'enter') {
      if (++S.nodes > S.nodeLimit) { S.out = true; return false; }
      const st = settle(p, f.grid, S, ls, bufs);
      if (st === 'solved') { grid.set(f.grid); return true; }
      if (st === 'budget') { S.out = true; return false; }
      if (st !== 'stuck') { stack.pop(); continue; }
      // Branch line: the row or column with the fewest consistent placements.
      let bestIsRow = true;
      let bestIdx = 0;
      let bestCount = 49;
      let bestLen = 0;
      let bestClue = null;
      for (let y = 0; y < H; y++) {
        let n = 0;
        for (let x = 0; x < W; x++) if (f.grid[y * W + x] === UNKNOWN) n++;
        if (n === 0) continue;
        for (let x = 0; x < W; x++) line[x] = f.grid[y * W + x];
        const c = ls.count(line.subarray(0, W), p.rows[y], bestCount - 1);
        if (c < bestCount) {
          bestCount = c; bestIsRow = true; bestIdx = y; bestLen = W; bestClue = p.rows[y];
          if (c <= 2) break;
        }
      }
      if (bestCount > 2) {
        for (let x = 0; x < W; x++) {
          let n = 0;
          for (let y = 0; y < H; y++) if (f.grid[y * W + x] === UNKNOWN) n++;
          if (n === 0) continue;
          for (let y = 0; y < H; y++) line[y] = f.grid[y * W + x];
          const c = ls.count(line.subarray(0, H), p.cols[x], bestCount - 1);
          if (c < bestCount) {
            bestCount = c; bestIsRow = false; bestIdx = x; bestLen = H; bestClue = p.cols[x];
            if (c <= 2) break;
          }
        }
      }
      const children = [];
      if (bestCount >= 2 && bestCount <= 48) {
        if (bestIsRow) {
          for (let x = 0; x < W; x++) line[x] = f.grid[bestIdx * W + x];
        } else {
          for (let y = 0; y < H; y++) line[y] = f.grid[y * W + bestIdx];
        }
        enumPlacements(line.subarray(0, bestLen), bestClue, 48, (starts) => {
          const g = f.grid.slice();
          applyPlacement(g, W, bestIsRow, bestIdx, starts, bestClue);
          children.push(g);
        });
      }
      if (children.length === 0) {
        const cell = branchCell(p, f.grid);
        for (const v of [FILLED, EMPTY]) {
          const g = f.grid.slice();
          g[cell] = v;
          children.push(g);
        }
      }
      f.children = children;
      f.next = 0;
      f.phase = 'branch';
    } else if (f.next < f.children.length) {
      stack.push({ grid: f.children[f.next++], phase: 'enter', children: null, next: 0 });
    } else {
      stack.pop();
    }
  }
  return false;
}

// Solve one puzzle; returns {solved, work, nodes}. On budget exhaustion the
// grid keeps its best-effort state (unknowns written as empty by the caller).
export function solvePuzzle(p) {
  const W = p.width;
  const H = p.height;
  const maxLen = Math.max(W, H);
  let maxBlocks = 0;
  for (const c of [...p.rows, ...p.cols]) if (c.length > maxBlocks) maxBlocks = c.length;
  const ls = new LineSolver(maxLen, maxBlocks);
  const bufs = {
    rowDirty: new Uint8Array(H),
    colDirty: new Uint8Array(W),
    rowBuf: new Int8Array(W),
    rowOut: new Int8Array(W),
    colBuf: new Int8Array(H),
    colOut: new Int8Array(H),
    trialRowDirty: new Uint8Array(H),
    trialColDirty: new Uint8Array(W),
  };
  const grid = new Int8Array(W * H);
  const cells = W * H;
  // Work budget scales with puzzle size; node budget caps the search tree.
  // Both are counted in work units, never wall-clock time, so runs agree.
  // The big grids cannot be cracked by line solving and probing (they settle
  // almost nothing there), so they get only a small budget: a cheap attempt,
  // not a run that can eat the whole 60 s wall.
  const S = {
    work: 0,
    workLimit: cells <= 2600 ? 400000 : 30000,
    nodes: 0,
    nodeLimit: 50000,
    out: false,
  };
  const solved = dfs(p, grid, S, ls, bufs);
  return { grid, solved, work: S.work, nodes: S.nodes, budgetOut: S.out };
}

export function gridText(p, grid) {
  const rows = [];
  for (let y = 0; y < p.height; y++) {
    let s = '';
    for (let x = 0; x < p.width; x++) s += grid[y * p.width + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  return rows.join('\n') + '\n';
}

// -------------------------------------------------------------------- driver
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const { grid, solved } = solvePuzzle(puzzle);
    void solved;
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) main();
