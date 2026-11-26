// Logic-only minesweeper solver used to pick guess-free layouts.
// Rules: single-cell (all-safe / all-mines), pairwise overlap between nearby numbers, and the global mine count.
import { neighbors } from './board';

const UNKNOWN = 0, OPEN = 1, MINE = 2;

export function solvable(w: number, h: number, mine: Uint8Array, num: Uint8Array, start: number, mines: number): boolean {
  const n = w * h;
  const nb = neighbors(w, h);
  const st = new Uint8Array(n);
  const safeTotal = n - mines;
  let opened = 0, known = 0;

  const open = (i: number) => {
    if (st[i] !== UNKNOWN) return;
    if (mine[i]) throw new Error('solver opened a mine');
    const stack = [i];
    st[i] = OPEN;
    opened++;
    while (stack.length) {
      const c = stack.pop()!;
      if (num[c]) continue;
      for (const j of nb[c]) {
        if (st[j] !== UNKNOWN) continue;
        st[j] = OPEN;
        opened++;
        stack.push(j);
      }
    }
  };
  const flag = (i: number) => {
    if (st[i] !== UNKNOWN) return;
    st[i] = MINE;
    known++;
  };

  open(start);
  // per-pass scratch: unknown neighbors and remaining mine count of each open number on the frontier
  const unk: (number[] | null)[] = new Array(n).fill(null);
  const rem = new Int32Array(n);

  while (opened < safeTotal) {
    let progress = false;
    const frontier: number[] = [];
    for (let i = 0; i < n; i++) {
      unk[i] = null;
      if (st[i] !== OPEN || !num[i]) continue;
      const u: number[] = [];
      let m = 0;
      for (const j of nb[i]) {
        if (st[j] === UNKNOWN) u.push(j);
        else if (st[j] === MINE) m++;
      }
      if (!u.length) continue;
      const r = num[i] - m;
      if (r === 0) { u.forEach(open); progress = true; continue; }
      if (r === u.length) { u.forEach(flag); progress = true; continue; }
      unk[i] = u;
      rem[i] = r;
      frontier.push(i);
    }
    if (progress) continue;

    for (const a of frontier) {
      const ua = unk[a];
      if (!ua) continue;
      const ax = a % w, ay = (a / w) | 0;
      for (let dy = -2; dy <= 2 && !progress; dy++) for (let dx = -2; dx <= 2; dx++) {
        const bx = ax + dx, by = ay + dy;
        if ((!dx && !dy) || bx < 0 || by < 0 || bx >= w || by >= h) continue;
        const b = by * w + bx;
        const ub = unk[b];
        if (!ub) continue;
        const onlyB = ub.filter((j) => !ua.includes(j));
        const onlyA = ua.filter((j) => !ub.includes(j));
        if (onlyB.length === ub.length) continue; // no overlap
        const d = rem[b] - rem[a];
        if (onlyB.length && d === onlyB.length) {
          onlyB.forEach(flag);
          onlyA.forEach(open);
          progress = true;
          break;
        }
        if (!onlyA.length && onlyB.length && d === 0) {
          onlyB.forEach(open);
          progress = true;
          break;
        }
      }
      if (progress) break;
    }
    if (progress) continue;

    const left = n - opened - known;
    const remMines = mines - known;
    if (left > 0 && (remMines === 0 || remMines === left)) {
      for (let i = 0; i < n; i++) if (st[i] === UNKNOWN) (remMines === 0 ? open : flag)(i);
      continue;
    }
    return false;
  }
  return true;
}
