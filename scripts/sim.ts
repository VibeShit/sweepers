// Headless simulation of the pure Game class: bots play every mode/difficulty and invariants are checked.
// Usage: npm run sim -- [rounds per config=3] [players=3]
import { CELL, DIFFS, type Mode, type PresetId } from '../src/shared/constants';
import type { ServerMsg } from '../src/shared/protocol';
import { rng } from '../src/shared/rng';
import { Game } from '../src/server/game/game';

const rounds = Number(process.argv[2] ?? 3);
const nPlayers = Number(process.argv[3] ?? 3);
const r = rng(42);
let failures = 0;

function check(g: Game, label: string): void {
  for (const [bid, b] of g.boards) {
    let open = 0;
    for (let i = 0; i < b.n; i++) {
      const v = b.view[i];
      if (v >= 0 && v <= 8) {
        open++;
        if (b.mine[i]) throw new Error(`${label}: board ${bid} cell ${i} revealed as number but is a mine`);
        if (v !== b.num[i]) throw new Error(`${label}: board ${bid} cell ${i} shows ${v}, expected ${b.num[i]}`);
      }
      if ((v === CELL.BOOM || v === CELL.MINE) && !b.mine[i]) throw new Error(`${label}: board ${bid} cell ${i} shows mine but is safe`);
    }
    if (open !== b.safeOpen) throw new Error(`${label}: board ${bid} safeOpen ${b.safeOpen} != ${open}`);
  }
}

function runRound(mode: Mode, diff: PresetId | 'custom', ng: boolean): void {
  const g = new Game();
  g.random = r;
  g.now = 1_000_000;
  g.onRecord = async () => 1;
  const ids = Array.from({ length: nPlayers }, (_, k) => g.join(`Bot${k}`).player!.id);
  const host = ids[0];
  g.handle(host, { t: 'set', settings: { mode, diff, noGuess: ng, lives: 3, raceRule: r() < 0.5 ? 'death' : 'penalty', w: 12, h: 10, mines: 30 } });
  const t0 = performance.now();
  g.handle(host, { t: 'start' });
  const genMs = performance.now() - t0;
  const label = `${mode}/${diff}${ng ? '/ng' : ''}`;
  let msgs: ServerMsg[] = [];
  let steps = 0;
  let left = false;
  while (g.phase !== 'over' && steps < 200_000) {
    steps++;
    g.now += 20;
    g.tick(g.now);
    if (g.phase !== 'playing') continue;
    // one bot drops out and comes back mid-round
    if (steps === 50 && ids.length > 1 && !left) {
      left = true;
      g.leave(ids[1]);
    }
    if (steps === 120 && left) g.join('Bot1', g.players.get(ids[1])!.token);
    const id = ids[Math.floor(r() * ids.length)];
    const p = g.players.get(id)!;
    const b = g.boards.get(mode === 'race' ? id : 0)!;
    if (!b) continue;
    const w = g.settings.w;
    const roll = r();
    let target = -1;
    const pick = (f: (i: number) => boolean) => {
      const c: number[] = [];
      for (let i = 0; i < b.n; i++) if (f(i)) c.push(i);
      return c.length ? c[Math.floor(r() * c.length)] : -1;
    };
    let kind: 'open' | 'flag' | 'chord' = 'open';
    if (!b.generated) target = Math.floor(r() * b.n);
    else if (roll < 0.004) target = pick((i) => b.isHidden(i) && !!b.mine[i] && b.flags[i] < 0);
    else if (roll < 0.15) { kind = 'flag'; target = pick((i) => b.isHidden(i) && !!b.mine[i]); }
    else if (roll < 0.25) { kind = 'chord'; target = pick((i) => b.view[i] > 0 && b.view[i] < 9); }
    else target = pick((i) => b.isHidden(i) && !b.mine[i]);
    if (target < 0) continue;
    if (p.connected) g.handle(id, { t: kind, x: target % w, y: Math.floor(target / w) });
    if (r() < 0.05) g.handle(id, { t: 'cur', b: mode === 'race' ? id : 0, x: target % w, y: Math.floor(target / w) });
    check(g, label);
    msgs = msgs.concat(g.drain().map((o) => o.msg));
  }
  msgs = msgs.concat(g.drain().map((o) => o.msg));
  if (g.phase !== 'over') {
    failures++;
    console.log(`FAIL ${label}: round did not end after ${steps} steps`);
    return;
  }
  const res = msgs.filter((m) => m.t === 'end').pop() as Extract<ServerMsg, { t: 'end' }> | undefined;
  if (!res) throw new Error(`${label}: no end message`);
  JSON.stringify(msgs);
  const top = res.result.ranking.map((x) => `${x.name}:${mode === 'battle' ? x.score : x.time ?? x.revealed}${x.dead ? '†' : ''}`).join(' ');
  console.log(`${label.padEnd(26)} gen ${genMs.toFixed(0).padStart(4)}ms  steps ${String(steps).padStart(5)}  won=${res.result.won}  3bv=${res.result.bbbv}  ${top}`);
  // rematch and back to lobby must work from 'over'
  g.handle(host, { t: 'start' });
  if (g.phase === 'over') throw new Error(`${label}: rematch did not start`);
  g.handle(host, { t: 'lobby' });
  if (g.phase !== 'lobby') throw new Error(`${label}: lobby did not work`);
}

for (const mode of ['coop', 'race', 'battle'] as Mode[]) {
  for (const diff of [...Object.keys(DIFFS), 'custom'] as (PresetId | 'custom')[]) {
    for (let k = 0; k < rounds; k++) {
      try {
        runRound(mode, diff, k % 2 === 0);
      } catch (e) {
        failures++;
        console.log(`CRASH ${mode}/${diff}:`, e);
      }
    }
  }
}
console.log(failures ? `${failures} failures` : 'all rounds ok');
process.exit(failures ? 1 : 0);
