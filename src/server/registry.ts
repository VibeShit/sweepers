// Registry Durable Object: public rooms with free slots, so the home screen can list them.
import { DurableObject } from 'cloudflare:workers';
import type { RoomSummary } from '../shared/protocol';

type Entry = RoomSummary & { at: number };
const STALE_MS = 10 * 60_000;

export class Registry extends DurableObject<Env> {
  async update(s: RoomSummary, open: boolean): Promise<void> {
    if (open) await this.ctx.storage.put(`r:${s.code}`, { ...s, at: Date.now() });
    else await this.ctx.storage.delete(`r:${s.code}`);
  }

  async list(): Promise<RoomSummary[]> {
    const all = await this.ctx.storage.list<Entry>({ prefix: 'r:' });
    const now = Date.now();
    const rooms: RoomSummary[] = [];
    for (const [k, v] of all) {
      if (now - v.at > STALE_MS) {
        await this.ctx.storage.delete(k);
        continue;
      }
      rooms.push({ code: v.code, host: v.host, players: v.players, phase: v.phase, label: v.label });
    }
    rooms.sort((a, b) => Number(a.phase !== 'lobby') - Number(b.phase !== 'lobby') || b.players - a.players);
    return rooms.slice(0, 30);
  }
}
