// One minesweeper grid: mine layout, numbers, what's been opened and by whom, shared flags.
import { CELL } from '../../shared/constants';
import { randInt, type Rng } from '../../shared/rng';
import { solvable } from './solver';

const nbCache = new Map<string, Int32Array[]>();

/** Neighbor index lists per cell, memoized per board size. */
export function neighbors(w: number, h: number): Int32Array[] {
  const key = `${w}x${h}`;
  const hit = nbCache.get(key);
  if (hit) return hit;
  const out: Int32Array[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const l: number[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h) l.push(ny * w + nx);
    }
    out.push(Int32Array.from(l));
  }
  nbCache.set(key, out);
  return out;
}

export class Board {
  readonly n: number;
  readonly nb: Int32Array[];
  mine: Uint8Array;
  num: Uint8Array;
  view: Int8Array;
  by: Int32Array;
  flags: Int32Array;
  generated = false;
  safeOpen = 0;
  bbbv = 0;

  constructor(readonly w: number, readonly h: number, readonly mines: number) {
    this.n = w * h;
    this.nb = neighbors(w, h);
    this.mine = new Uint8Array(this.n);
    this.num = new Uint8Array(this.n);
    this.view = new Int8Array(this.n).fill(CELL.HIDDEN);
    this.by = new Int32Array(this.n).fill(-1);
    this.flags = new Int32Array(this.n).fill(-1);
  }

  get safeTotal(): number {
    return this.n - this.mines;
  }

  get cleared(): boolean {
    return this.safeOpen >= this.safeTotal;
  }

  /**
   * Lay mines keeping the 3x3 around `start` clear, so the first open is a cascade.
   * With `noGuess`, retries until the solver can clear the board from `start` or the work budget runs out.
   * Returns whether the layout is known guess-free.
   */
  generate(r: Rng, start: number, noGuess: boolean, workBudget: number): boolean {
    const keep = new Uint8Array(this.n);
    keep[start] = 1;
    for (const j of this.nb[start]) keep[j] = 1;
    const pool: number[] = [];
    for (let i = 0; i < this.n; i++) if (!keep[i]) pool.push(i);
    // tiny dense custom boards may not fit a clear 3x3; fall back to only keeping the start cell
    if (pool.length < this.mines) for (const j of this.nb[start]) pool.push(j);
    const attempts = noGuess ? Math.max(1, Math.floor(workBudget / this.n)) : 1;
    let ok = false;
    for (let a = 0; a < attempts && !ok; a++) {
      this.lay(r, pool);
      ok = noGuess && solvable(this.w, this.h, this.mine, this.num, start, this.mines);
    }
    this.generated = true;
    this.bbbv = this.computeBbbv();
    return ok;
  }

  private lay(r: Rng, pool: number[]): void {
    this.mine.fill(0);
    // partial Fisher-Yates over a copy of the pool
    const p = pool.slice();
    for (let k = 0; k < this.mines; k++) {
      const j = k + randInt(r, p.length - k);
      [p[k], p[j]] = [p[j], p[k]];
      this.mine[p[k]] = 1;
    }
    for (let i = 0; i < this.n; i++) {
      let c = 0;
      for (const j of this.nb[i]) c += this.mine[j];
      this.num[i] = c;
    }
  }

  /** Copy the layout (not the play state) into a fresh board. Used to give every racer the same board. */
  cloneLayout(): Board {
    const b = new Board(this.w, this.h, this.mines);
    b.mine.set(this.mine);
    b.num.set(this.num);
    b.generated = true;
    b.bbbv = this.bbbv;
    return b;
  }

  /** Bechtel's Board Benchmark Value: minimum clicks to clear (openings + isolated numbers). */
  private computeBbbv(): number {
    const seen = new Uint8Array(this.n);
    let v = 0;
    for (let i = 0; i < this.n; i++) {
      if (seen[i] || this.mine[i] || this.num[i]) continue;
      v++;
      const stack = [i];
      seen[i] = 1;
      while (stack.length) {
        const c = stack.pop()!;
        for (const j of this.nb[c]) {
          if (seen[j] || this.mine[j]) continue;
          seen[j] = 1;
          if (!this.num[j]) stack.push(j);
        }
      }
    }
    for (let i = 0; i < this.n; i++) if (!seen[i] && !this.mine[i]) v++;
    return v;
  }

  isHidden(i: number): boolean {
    return this.view[i] === CELL.HIDDEN;
  }

  /** Open a cell (flood-filling zeros). Returns changed cells and whether a mine went off. */
  open(i: number, by: number): { changed: number[]; boom: boolean } {
    if (!this.isHidden(i)) return { changed: [], boom: false };
    if (this.mine[i]) {
      this.view[i] = CELL.BOOM;
      this.by[i] = by;
      this.flags[i] = -1;
      return { changed: [i], boom: true };
    }
    const changed: number[] = [];
    const stack = [i];
    this.reveal(i, by, changed);
    while (stack.length) {
      const c = stack.pop()!;
      if (this.num[c]) continue;
      for (const j of this.nb[c]) {
        if (!this.isHidden(j) || this.mine[j]) continue;
        this.reveal(j, by, changed);
        stack.push(j);
      }
    }
    return { changed, boom: false };
  }

  private reveal(i: number, by: number, changed: number[]): void {
    this.view[i] = this.num[i];
    this.by[i] = by;
    this.flags[i] = -1;
    this.safeOpen++;
    changed.push(i);
  }

  /** Hidden neighbors to open when chording `i`, or null if the flag count doesn't match its number. */
  chordTargets(i: number, flagged: (j: number) => boolean): number[] | null {
    const v = this.view[i];
    if (v < 1 || v > 8) return null;
    let marked = 0;
    const targets: number[] = [];
    for (const j of this.nb[i]) {
      if (this.view[j] === CELL.BOOM || flagged(j)) marked++;
      else if (this.isHidden(j)) targets.push(j);
    }
    return marked === v && targets.length ? targets : null;
  }

  /** End of round: show all mines and mark wrong flags. Returns changed cells. */
  revealMines(flagged: (j: number) => boolean): number[] {
    const changed: number[] = [];
    for (let i = 0; i < this.n; i++) {
      if (!this.isHidden(i)) continue;
      if (this.mine[i] && !flagged(i)) this.view[i] = CELL.MINE;
      else if (!this.mine[i] && flagged(i)) this.view[i] = CELL.WRONG_FLAG;
      else continue;
      changed.push(i);
    }
    return changed;
  }

  flagPairs(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.n; i++) if (this.flags[i] >= 0) out.push(i, this.flags[i]);
    return out;
  }
}
