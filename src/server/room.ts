// GameRoom Durable Object: one per room code. Owns WebSockets, runs the tick loop, fans out Game messages.
import { DurableObject } from 'cloudflare:workers';
import { TICK_MS, settingsLabel } from '../shared/constants';
import type { ClientMsg, RoomSummary } from '../shared/protocol';
import { Game } from './game/game';

/** Per-socket rate limit: token bucket refilled at RATE msgs/s up to BURST. */
const RATE = 40, BURST = 80;

interface Conn {
  pid: number | null;
  tokens: number;
  last: number;
}

export class GameRoom extends DurableObject<Env> {
  private game = new Game();
  private conns = new Map<WebSocket, Conn>();
  private loop: ReturnType<typeof setInterval> | null = null;
  private code = '';
  private lastRegistry = '';

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.game.onRecord = (r) => this.env.LEADERBOARD.getByName('global').submit(r);
    this.game.onLobbyChange = () => this.updateRegistry();
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    this.code = new URL(req.url).searchParams.get('code') ?? this.code;
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    this.conns.set(server, { pid: null, tokens: BURST, last: Date.now() });
    server.addEventListener('message', (ev) => this.onMessage(server, ev.data));
    server.addEventListener('close', () => this.onClose(server));
    server.addEventListener('error', () => this.onClose(server));
    this.startLoop();
    return new Response(null, { status: 101, webSocket: client });
  }

  private onMessage(ws: WebSocket, data: string | ArrayBuffer): void {
    const c = this.conns.get(ws);
    if (!c) return;
    const now = Date.now();
    c.tokens = Math.min(BURST, c.tokens + ((now - c.last) / 1000) * RATE);
    c.last = now;
    if (c.tokens < 1) return;
    c.tokens--;
    try {
      this.handle(ws, c, data);
    } catch (err) {
      console.error('message failed', err);
    }
    this.flush();
  }

  private handle(ws: WebSocket, c: Conn, data: string | ArrayBuffer): void {
    if (typeof data !== 'string' || data.length > 4096) return;
    let m: ClientMsg;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    this.game.now = Date.now();
    if (m.t !== 'hello') {
      if (c.pid !== null) this.game.handle(c.pid, m);
      return;
    }
    if (c.pid !== null) return;
    const token = typeof m.token === 'string' ? m.token : undefined;
    const color = typeof m.color === 'string' ? m.color : undefined;
    const { player, error } = this.game.join(String(m.name ?? ''), token, color);
    if (!player) {
      ws.send(JSON.stringify({ t: 'error', text: error }));
      ws.close(4000, error);
      return;
    }
    // a reconnect replaces any stale socket for the same player
    for (const [other, oc] of this.conns) if (oc.pid === player.id && other !== ws) {
      oc.pid = null;
      try { other.close(4001, 'Replaced'); } catch { /* already closed */ }
    }
    c.pid = player.id;
    ws.send(JSON.stringify({ t: 'welcome', you: player.id, token: player.token, code: this.code }));
  }

  private onClose(ws: WebSocket): void {
    const c = this.conns.get(ws);
    if (!c) return;
    this.conns.delete(ws);
    this.game.now = Date.now();
    if (c.pid !== null && ![...this.conns.values()].some((o) => o.pid === c.pid)) this.game.leave(c.pid);
    this.flush();
    if (!this.conns.size) this.stopLoop();
  }

  private startLoop(): void {
    if (this.loop) return;
    this.loop = setInterval(() => {
      try {
        this.game.tick(Date.now());
      } catch (err) {
        console.error('tick failed', err);
      }
      this.flush();
    }, TICK_MS);
  }

  private stopLoop(): void {
    if (!this.loop) return;
    clearInterval(this.loop);
    this.loop = null;
    this.updateRegistry();
  }

  private flush(): void {
    const out = this.game.drain();
    if (out.length) {
      const cache = new Map<object, string>();
      const enc = (m: object) => cache.get(m) ?? (cache.set(m, JSON.stringify(m)), cache.get(m)!);
      for (const { to, msg } of out) {
        for (const [ws, c] of this.conns) {
          if (c.pid === null || (to !== undefined && to !== c.pid)) continue;
          try {
            ws.send(enc(msg));
          } catch {
            /* socket closing */
          }
        }
      }
    }
    // sockets whose player was kicked
    for (const [ws, c] of this.conns) if (c.pid !== null && !this.game.players.has(c.pid)) {
      c.pid = null;
      try { ws.close(4002, 'Removed'); } catch { /* already closed */ }
    }
  }

  private updateRegistry(): void {
    if (!this.code) return;
    const g = this.game;
    const n = g.connectedCount();
    const summary: RoomSummary = { code: this.code, host: g.players.get(g.host)?.name ?? '', players: n, phase: g.phase, label: settingsLabel(g.settings) };
    const open = g.settings.isPublic && n > 0 && n < 8 && this.conns.size > 0;
    const key = JSON.stringify([summary, open]);
    if (key === this.lastRegistry) return;
    this.lastRegistry = key;
    this.ctx.waitUntil(this.env.REGISTRY.getByName('global').update(summary, open).catch(() => undefined));
  }
}
