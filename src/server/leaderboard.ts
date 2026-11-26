// Leaderboard Durable Object: fastest clears per category ("solo:expert", "coop:beginner", "race:huge", ...).
// Only GameRoom submits; times are measured server-side.
import { DurableObject } from 'cloudflare:workers';
import type { LbEntry } from '../shared/protocol';
import type { RunRecord } from './game/game';

const KEEP = 25;
export const LB_KINDS = ['solo', 'coop', 'race'];

export class Leaderboard extends DurableObject<Env> {
  async list(category: string): Promise<LbEntry[]> {
    return (await this.ctx.storage.get<LbEntry[]>(`c:${category}`)) ?? [];
  }

  /** Returns the 1-based rank, or null if the run didn't make the board. */
  async submit(r: RunRecord): Promise<number | null> {
    const key = `c:${r.kind}:${r.diff}`;
    const top = (await this.ctx.storage.get<LbEntry[]>(key)) ?? [];
    const e: LbEntry = { names: r.names, time: r.time, players: r.players, ng: r.ng, bbbv: r.bbbv, at: Date.now() };
    top.push(e);
    top.sort((a, b) => a.time - b.time);
    const rank = top.indexOf(e) + 1;
    if (rank > KEEP) return null;
    await this.ctx.storage.put(key, top.slice(0, KEEP));
    return rank;
  }
}
