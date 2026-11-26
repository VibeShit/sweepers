// Pure game simulation: players, settings, rounds, boards, scoring. No Cloudflare APIs, no Date.now()
// (the room sets `now` before every call) so it also runs in Node for scripts/sim.
import {
  BATTLE_MINE_POINTS, CHAT_MAX, COUNTDOWN_MS, DEFAULT_SETTINGS, DIFFS, EMOTES, LIMITS, LIVES_MAX, MAX_PLAYERS,
  MAX_SPECTATORS, NAME_MAX, NOGUESS_WORK, PLAYER_COLORS, RACE_PENALTY_MS, STUN_MS, maxMines, type Settings,
} from '../../shared/constants';
import type { ClientMsg, GameView, Phase, PlayerInfo, PlayerStats, Ranking, Result, ServerMsg } from '../../shared/protocol';
import { randInt, rng, type Rng } from '../../shared/rng';
import { Board } from './board';

/** Race: after the first finisher, everyone else gets this long. */
export const RACE_GRACE_MS = 60_000;
/** Race: if every racer still running is disconnected, the round ends after this long. */
const RACE_AWAY_MS = 30_000;
/** Disconnected players are dropped from the lobby after this long. */
const STALE_MS = 60_000;

export interface Player {
  id: number;
  token: string;
  name: string;
  color: string;
  connected: boolean;
  leftAt: number;
  spectator: boolean;
  playing: boolean;
  wins: number;
  stats: PlayerStats;
  penalty: number;
  /** Battle: private flags on the shared board. */
  flags: Set<number>;
  lastChat: number;
  lastPing: number;
  lastEmote: number;
  lastProfile: number;
}

export interface RunRecord {
  kind: 'solo' | 'coop' | 'race';
  diff: string;
  time: number;
  names: string;
  players: number;
  ng: boolean;
  bbbv: number;
}

const freshStats = (): PlayerStats => ({ revealed: 0, score: 0, hits: 0, clicks: 0, finished: null, progress: 0, dead: false, stunnedUntil: 0 });

export function cleanName(s: unknown): string {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

export class Game {
  now = 0;
  players = new Map<number, Player>();
  host = 0;
  phase: Phase = 'lobby';
  settings: Settings = { ...DEFAULT_SETTINGS };
  round = 0;
  boards = new Map<number, Board>();
  livesLeft = 0;
  startAt = 0;
  deadline = 0;
  /** Race: deadline set by the first finisher (0 = none); `deadline` may be earlier while everyone is away. */
  graceDeadline = 0;
  start = -1;
  result: Result | null = null;
  /** Source of seeds; the room uses Math.random, the sim a seeded rng. */
  random: Rng = Math.random;
  onLobbyChange?: () => void;
  /** Leaderboard hook; resolves with the run's rank, or null if it didn't place. */
  onRecord?: (r: RunRecord) => Promise<number | null>;

  private nextId = 1;
  private rng: Rng = rng(1);
  private out: { to?: number; msg: ServerMsg }[] = [];
  private roomDirty = false;
  private cursors = new Map<number, number[]>();

  // ---------- plumbing ----------

  private emit(msg: ServerMsg, to?: number): void {
    this.out.push({ to, msg });
  }

  sys(text: string): void {
    this.emit({ t: 'sys', text });
  }

  dirty(): void {
    this.roomDirty = true;
  }

  /** Messages queued since the last drain. `to` undefined = everyone. */
  drain(): { to?: number; msg: ServerMsg }[] {
    if (this.roomDirty) {
      this.roomDirty = false;
      this.out.push({ msg: this.roomMsg() });
      this.onLobbyChange?.();
    }
    const o = this.out;
    this.out = [];
    return o;
  }

  roomMsg(): ServerMsg {
    return { t: 'room', host: this.host, phase: this.phase, settings: this.settings, players: [...this.players.values()].map((p) => this.info(p)) };
  }

  private info(p: Player): PlayerInfo {
    return { id: p.id, name: p.name, color: p.color, connected: p.connected, spectator: p.spectator, playing: p.playing, wins: p.wins, stats: p.stats };
  }

  connectedCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.connected) n++;
    return n;
  }

  private activeCount(except?: number): number {
    let n = 0;
    for (const p of this.players.values()) if (p.id !== except && !p.spectator) n++;
    return n;
  }

  private participants(): Player[] {
    return [...this.players.values()].filter((p) => p.playing);
  }

  private freeColor(want?: string, except?: number): string {
    const used = new Set([...this.players.values()].filter((p) => p.id !== except).map((p) => p.color));
    if (want && PLAYER_COLORS.includes(want) && !used.has(want)) return want;
    return PLAYER_COLORS.find((c) => !used.has(c)) ?? PLAYER_COLORS[this.nextId % PLAYER_COLORS.length];
  }

  // ---------- membership ----------

  join(name: string, token?: string, color?: string): { player?: Player; error?: string } {
    for (const p of this.players.values()) {
      if (!token || p.token !== token) continue;
      p.connected = true;
      const n = cleanName(name);
      if (n) p.name = n;
      if (!this.players.get(this.host)?.connected) this.host = p.id;
      if (!p.spectator && !p.playing && this.settings.mode !== 'race' && (this.phase === 'playing' || this.phase === 'countdown')) p.playing = true;
      if (this.settings.mode === 'race' && this.phase === 'playing' && this.deadline !== this.graceDeadline) {
        this.deadline = this.graceDeadline;
        this.status();
      }
      this.dirty();
      this.sendGameTo(p.id);
      return { player: p };
    }
    const spectator = this.activeCount() >= MAX_PLAYERS;
    if (spectator && this.players.size >= MAX_PLAYERS + MAX_SPECTATORS) return { error: 'Room is full' };
    const id = this.nextId++;
    const p: Player = {
      id, token: crypto.randomUUID(), name: cleanName(name) || `Player ${id}`, color: this.freeColor(color),
      connected: true, leftAt: 0, spectator, playing: false, wins: 0, stats: freshStats(), penalty: 0, flags: new Set(),
      lastChat: 0, lastPing: 0, lastEmote: 0, lastProfile: 0,
    };
    // late joiners hop straight onto shared boards; racers wait for the next round
    if (!spectator && (this.phase === 'playing' || this.phase === 'countdown') && this.settings.mode !== 'race') p.playing = true;
    this.players.set(id, p);
    if (!this.players.get(this.host)?.connected) this.host = id;
    this.sys(`${p.name} joined${spectator ? ' as a spectator' : ''}`);
    this.dirty();
    this.sendGameTo(id);
    return { player: p };
  }

  leave(id: number): void {
    const p = this.players.get(id);
    if (!p) return;
    p.connected = false;
    p.leftAt = this.now;
    this.cursors.set(id, []);
    if (this.host === id) this.pickHost();
    this.sys(`${p.name} left`);
    this.dirty();
    this.checkRaceEnd();
  }

  private remove(id: number): void {
    this.players.delete(id);
    this.cursors.set(id, []);
    if (this.host === id) this.pickHost();
    this.dirty();
  }

  private pickHost(): void {
    const next = [...this.players.values()].find((p) => p.connected && !p.spectator) ?? [...this.players.values()].find((p) => p.connected);
    if (!next || next.id === this.host) return;
    this.host = next.id;
    this.sys(`${next.name} is now the host`);
  }

  private sendGameTo(id: number): void {
    if (this.phase === 'lobby') return;
    this.emit({ t: 'game', game: this.view(id) }, id);
    if (this.result) this.emit({ t: 'end', result: this.result }, id);
  }

  // ---------- views ----------

  private boardId(p: Player): number {
    return this.settings.mode === 'race' ? p.id : 0;
  }

  /** Race: racers still running only see their own board (all boards share one layout). */
  private seesBoard(to: number, bid: number): boolean {
    if (this.settings.mode !== 'race' || bid === to || this.phase === 'over') return true;
    const p = this.players.get(to);
    return !p || !p.playing || p.stats.dead || p.stats.finished !== null;
  }

  /** Emit a message about board `bid` to everyone allowed to see it. */
  private emitBoard(bid: number, msg: ServerMsg): void {
    if (this.settings.mode !== 'race') return this.emit(msg);
    for (const p of this.players.values()) if (p.connected && this.seesBoard(p.id, bid)) this.emit(msg, p.id);
  }

  view(to: number): GameView {
    const s = this.settings;
    const me = this.players.get(to);
    const boards = [...this.boards].filter(([b]) => this.seesBoard(to, b)).map(([b, bd]) => ({
      b,
      cells: Array.from(bd.view),
      by: Array.from(bd.by),
      flags: s.mode === 'battle' ? [...(me?.flags ?? [])].flatMap((i) => [i, to]) : bd.flagPairs(),
    }));
    const any = this.boards.values().next().value;
    return {
      round: this.round, mode: s.mode, settings: s, w: s.w, h: s.h, mines: s.mines, livesLeft: this.livesWire(),
      deadline: this.deadline, startAt: this.startAt, serverNow: this.now, bbbv: any?.bbbv ?? 0, start: this.start, boards,
    };
  }

  private livesWire(): number {
    return this.settings.mode === 'coop' && this.settings.lives ? this.livesLeft : -1;
  }

  private status(): void {
    this.emit({ t: 'status', phase: this.phase, livesLeft: this.livesWire(), startAt: this.startAt, serverNow: this.now, deadline: this.deadline });
  }

  // ---------- messages ----------

  handle(id: number, m: ClientMsg): void {
    const p = this.players.get(id);
    if (!p || !p.connected) return;
    const isHost = id === this.host;
    const idle = this.phase === 'lobby' || this.phase === 'over';
    switch (m.t) {
      case 'set':
        if (isHost && idle && m.settings && typeof m.settings === 'object') this.applySettings(m.settings);
        return;
      case 'start':
        if (isHost && idle) this.newRound();
        return;
      case 'lobby':
        if (isHost && this.phase !== 'lobby') this.toLobby();
        return;
      case 'open':
      case 'chord':
        return this.act(p, m.t, m.x, m.y);
      case 'flag':
        return this.act(p, m.t, m.x, m.y, typeof m.on === 'boolean' ? m.on : undefined);
      case 'cur': {
        if (!this.validXY(m.x, m.y) || !this.boards.has(m.b)) return;
        this.cursors.set(id, [m.b, m.x, m.y]);
        return;
      }
      case 'ping':
        if (!this.validXY(m.x, m.y) || !this.boards.has(m.b) || this.now - p.lastPing < 400) return;
        p.lastPing = this.now;
        this.emit({ t: 'ping', id, b: m.b, x: m.x, y: m.y });
        return;
      case 'emote':
        if (!Number.isInteger(m.e) || m.e < 0 || m.e >= EMOTES.length || this.now - p.lastEmote < 600) return;
        p.lastEmote = this.now;
        this.emit({ t: 'emote', id, e: m.e });
        return;
      case 'chat': {
        const text = String(m.text ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, CHAT_MAX);
        if (!text || this.now - p.lastChat < 400) return;
        p.lastChat = this.now;
        this.emit({ t: 'chat', id, name: p.name, color: p.color, text });
        return;
      }
      case 'kick': {
        const t = this.players.get(m.id);
        if (!isHost || !t || t.id === id) return;
        this.emit({ t: 'error', text: 'You were removed from the room by the host.' }, t.id);
        this.sys(`${t.name} was removed by the host`);
        this.remove(t.id);
        this.checkRaceEnd();
        return;
      }
      case 'promote': {
        const t = this.players.get(m.id);
        if (!isHost || !t || !t.connected || t.id === id) return;
        this.host = t.id;
        this.sys(`${t.name} is now the host`);
        this.dirty();
        return;
      }
      case 'spectate': {
        if (!idle || p.spectator === !!m.on) return;
        if (!m.on && this.activeCount(id) >= MAX_PLAYERS) return this.emit({ t: 'sys', text: 'All player slots are taken.' }, id);
        p.spectator = !!m.on;
        this.dirty();
        return;
      }
      case 'profile': {
        if (this.now - p.lastProfile < 1000) return;
        p.lastProfile = this.now;
        const n = cleanName(m.name);
        if (n && n !== p.name) {
          this.sys(`${p.name} is now ${n}`);
          p.name = n;
        }
        if (typeof m.color === 'string') p.color = this.freeColor(m.color, id) === m.color ? m.color : p.color;
        this.dirty();
        return;
      }
    }
  }

  validXY(x: unknown, y: unknown): boolean {
    return Number.isInteger(x) && Number.isInteger(y) && (x as number) >= 0 && (y as number) >= 0 && (x as number) < this.settings.w && (y as number) < this.settings.h;
  }

  private applySettings(s: Partial<Settings>): void {
    const c = { ...this.settings };
    if (s.mode === 'coop' || s.mode === 'race' || s.mode === 'battle') c.mode = s.mode;
    if (typeof s.diff === 'string' && (s.diff === 'custom' || Object.hasOwn(DIFFS, s.diff))) c.diff = s.diff;
    if (c.diff === 'custom') {
      const int = (v: unknown, d: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v as number))) : d);
      c.w = int(s.w, c.w, LIMITS.minW, LIMITS.maxW);
      c.h = int(s.h, c.h, LIMITS.minH, LIMITS.maxH);
      c.mines = int(s.mines, c.mines, LIMITS.minMines, maxMines(c.w, c.h));
    } else {
      Object.assign(c, { w: DIFFS[c.diff].w, h: DIFFS[c.diff].h, mines: DIFFS[c.diff].mines });
    }
    if (typeof s.noGuess === 'boolean') c.noGuess = s.noGuess;
    if (Number.isInteger(s.lives) && s.lives! >= 0 && s.lives! <= LIVES_MAX) c.lives = s.lives!;
    if (s.raceRule === 'death' || s.raceRule === 'penalty') c.raceRule = s.raceRule;
    if (typeof s.isPublic === 'boolean') c.isPublic = s.isPublic;
    this.settings = c;
    this.dirty();
  }

  // ---------- rounds ----------

  private newRound(): void {
    const ps = [...this.players.values()].filter((p) => p.connected && !p.spectator);
    if (!ps.length) return;
    for (const p of this.players.values()) {
      p.playing = ps.includes(p);
      p.stats = freshStats();
      p.penalty = 0;
      p.flags.clear();
    }
    const s = this.settings;
    this.round++;
    this.rng = rng(Math.floor(this.random() * 2 ** 32));
    this.boards.clear();
    this.cursors.clear();
    this.result = null;
    this.deadline = 0;
    this.graceDeadline = 0;
    this.livesLeft = s.lives;
    const base = new Board(s.w, s.h, s.mines);
    if (s.mode === 'coop') {
      // the first click picks the start, like classic minesweeper
      this.start = -1;
      this.startAt = 0;
      this.phase = 'playing';
      this.boards.set(0, base);
    } else {
      const x = s.w > 4 ? 1 + randInt(this.rng, s.w - 2) : randInt(this.rng, s.w);
      const y = s.h > 4 ? 1 + randInt(this.rng, s.h - 2) : randInt(this.rng, s.h);
      this.start = y * s.w + x;
      this.generate(base, this.start);
      const bs = s.mode === 'race' ? ps.map((p) => [p.id, base.cloneLayout()] as const) : [[0, base] as const];
      for (const [id, b] of bs) {
        b.open(this.start, -1);
        this.boards.set(id, b);
        const p = this.players.get(id);
        if (p) p.stats.progress = b.safeOpen;
      }
      this.phase = 'countdown';
      this.startAt = this.now + COUNTDOWN_MS;
    }
    this.dirty();
    for (const p of this.players.values()) if (p.connected) this.emit({ t: 'game', game: this.view(p.id) }, p.id);
  }

  private generate(b: Board, start: number): void {
    const ok = b.generate(this.rng, start, this.settings.noGuess, NOGUESS_WORK);
    if (this.settings.noGuess && !ok) this.sys('Could not find a guess-free layout for this board; it may need a guess.');
  }

  private toLobby(): void {
    this.phase = 'lobby';
    this.boards.clear();
    this.result = null;
    this.startAt = 0;
    this.deadline = 0;
    for (const p of this.players.values()) {
      p.playing = false;
      p.stats = freshStats();
    }
    this.dirty();
  }

  tick(now: number): void {
    this.now = now;
    if (this.phase === 'countdown' && now >= this.startAt) {
      this.phase = 'playing';
      this.status();
      this.dirty();
    }
    if (this.phase === 'playing' && this.deadline && now >= this.deadline) this.end();
    if (this.cursors.size) {
      const c: number[] = [];
      for (const [id, v] of this.cursors) c.push(id, ...(v.length ? v : [-1, -1, -1]));
      this.cursors.clear();
      this.emit({ t: 'cursors', c });
    }
    if (this.phase === 'lobby' || this.phase === 'over') {
      for (const p of this.players.values()) if (!p.connected && now - p.leftAt > STALE_MS) this.remove(p.id);
    }
  }

  // ---------- actions ----------

  private act(p: Player, kind: 'open' | 'flag' | 'chord', x: unknown, y: unknown, on?: boolean): void {
    if (this.phase !== 'playing' || !p.playing || !this.validXY(x, y)) return;
    if (p.stats.dead || p.stats.finished !== null || p.stats.stunnedUntil > this.now) return;
    const bid = this.boardId(p);
    const b = this.boards.get(bid);
    if (!b) return;
    const i = (y as number) * this.settings.w + (x as number);
    if (kind === 'flag') return this.flag(p, b, bid, i, on);
    const flagged = this.flaggedFn(p, b);
    let targets: number[];
    if (kind === 'chord') {
      targets = b.chordTargets(i, flagged) ?? [];
    } else {
      if (flagged(i) || !b.isHidden(i)) return;
      targets = [i];
      if (!b.generated) {
        this.generate(b, i);
        this.start = i;
        this.startAt = this.now;
        this.status();
      }
    }
    const changed: number[] = [];
    const booms: number[] = [];
    for (const t of targets) {
      const r = b.open(t, p.id);
      changed.push(...r.changed);
      if (r.boom) booms.push(t);
    }
    if (!changed.length) return;
    p.stats.clicks++;
    const safe = changed.length - booms.length;
    p.stats.revealed += safe;
    if (this.settings.mode === 'race') p.stats.progress = b.safeOpen;
    if (this.settings.mode === 'battle') {
      p.stats.score += safe;
      // opened cells drop everyone's private flags on them
      for (const o of this.players.values()) for (const c of changed) o.flags.delete(c);
    }
    this.sendCells(bid, b, changed);
    for (const t of booms) if (this.phase === 'playing') this.boom(p, b, bid, t);
    this.dirty();
    if (this.phase === 'playing' && b.cleared && !p.stats.dead) this.cleared(p);
  }

  private flaggedFn(p: Player, b: Board): (j: number) => boolean {
    return this.settings.mode === 'battle' ? (j) => p.flags.has(j) : (j) => b.flags[j] >= 0;
  }

  private flag(p: Player, b: Board, bid: number, i: number, want?: boolean): void {
    if (!b.isHidden(i) || !b.generated) return;
    if (this.settings.mode === 'battle') {
      const on = want ?? !p.flags.has(i);
      if (on === p.flags.has(i)) return;
      if (on) p.flags.add(i);
      else p.flags.delete(i);
      this.emit({ t: 'flag', b: bid, i, by: on ? p.id : -1 }, p.id);
      return;
    }
    const on = want ?? b.flags[i] < 0;
    if (on === b.flags[i] >= 0) return;
    b.flags[i] = on ? p.id : -1;
    this.emitBoard(bid, { t: 'flag', b: bid, i, by: b.flags[i] });
  }

  private sendCells(bid: number, b: Board, changed: number[]): void {
    const c: number[] = [];
    for (const i of changed) c.push(i, b.view[i], b.by[i]);
    this.emitBoard(bid, { t: 'cells', b: bid, c });
  }

  private boom(p: Player, b: Board, bid: number, i: number): void {
    p.stats.hits++;
    this.emitBoard(bid, { t: 'boom', b: bid, i, by: p.id });
    const s = this.settings;
    const stun = () => (p.stats.stunnedUntil = this.now + STUN_MS);
    if (s.mode === 'coop') {
      if (s.lives && --this.livesLeft <= 0) {
        this.livesLeft = 0;
        this.sys(`💥 ${p.name} hit the last mine!`);
        return this.end();
      }
      this.sys(`💥 ${p.name} hit a mine${s.lives ? ` — ${this.livesLeft} ${this.livesLeft === 1 ? 'life' : 'lives'} left` : ''}`);
      stun();
      this.status();
      return;
    }
    if (s.mode === 'battle') {
      p.stats.score += BATTLE_MINE_POINTS;
      stun();
      return;
    }
    if (s.raceRule === 'penalty') {
      p.penalty += RACE_PENALTY_MS;
      stun();
      return;
    }
    p.stats.dead = true;
    this.sendCells(bid, b, b.revealMines((j) => b.flags[j] >= 0));
    // now out of the race, they may watch everyone else
    this.emit({ t: 'game', game: this.view(p.id) }, p.id);
    this.sys(`💥 ${p.name} is out!`);
    this.checkRaceEnd();
  }

  private cleared(p: Player): void {
    const mode = this.settings.mode;
    if (mode !== 'race') return this.end();
    p.stats.finished = this.now - this.startAt + p.penalty;
    const place = this.participants().filter((o) => o.stats.finished !== null).length;
    this.sys(`🏁 ${p.name} finished ${ordinal(place)} in ${fmtTime(p.stats.finished)}`);
    if (place === 1) {
      this.graceDeadline = this.deadline = this.now + RACE_GRACE_MS;
      this.status();
    }
    this.emit({ t: 'game', game: this.view(p.id) }, p.id);
    this.checkRaceEnd();
  }

  private checkRaceEnd(): void {
    if (this.phase !== 'playing' || this.settings.mode !== 'race') return;
    const live = this.participants().filter((o) => !o.stats.dead && o.stats.finished === null);
    if (!live.length) return this.end();
    // everyone still running dropped: give them a while to come back instead of ending at once
    if (!live.some((o) => o.connected) && (!this.deadline || this.deadline > this.now + RACE_AWAY_MS)) {
      this.deadline = this.now + RACE_AWAY_MS;
      this.status();
    }
  }

  private end(): void {
    if (this.phase === 'over') return;
    const s = this.settings;
    // racers who couldn't see the other boards get them all now
    const blind = s.mode === 'race' ? [...this.players.values()].filter((p) => p.connected && [...this.boards.keys()].some((b) => !this.seesBoard(p.id, b))) : [];
    this.phase = 'over';
    this.deadline = 0;
    for (const p of blind) this.emit({ t: 'game', game: this.view(p.id) }, p.id);
    for (const [bid, b] of this.boards) {
      const changed = b.revealMines(s.mode === 'battle' ? () => false : (j) => b.flags[j] >= 0);
      if (changed.length) this.sendCells(bid, b, changed);
    }
    const ps = this.participants();
    const elapsed = this.startAt ? this.now - this.startAt : 0;
    const coopWon = s.mode === 'coop' && !!this.boards.get(0)?.cleared && !(s.lives && this.livesLeft <= 0);
    const key = (p: Player): number[] => {
      if (s.mode === 'battle') return [-p.stats.score, -p.stats.revealed];
      if (s.mode === 'race') return [p.stats.finished ?? Infinity, p.stats.dead ? 1 : 0, -p.stats.revealed];
      return [-p.stats.revealed, p.stats.hits];
    };
    const sorted = ps.slice().sort((a, b) => {
      const ka = key(a), kb = key(b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
      return 0;
    });
    const ranking: Ranking[] = sorted.map((p, i) => ({
      id: p.id, name: p.name, color: p.color, place: i + 1, time: s.mode === 'race' ? p.stats.finished : coopWon ? elapsed : null,
      score: p.stats.score, revealed: p.stats.revealed, hits: p.stats.hits, clicks: p.stats.clicks, dead: p.stats.dead,
    }));
    const first = sorted[0];
    const won = s.mode === 'coop' ? coopWon : s.mode === 'race' ? first?.stats.finished != null : !!first;
    if (s.mode === 'coop' && coopWon) for (const p of ps) p.wins++;
    if (s.mode !== 'coop' && won && first && ps.length > 1) first.wins++;
    const timeMs = s.mode === 'race' ? first?.stats.finished ?? elapsed : elapsed;
    const result: Result = { mode: s.mode, won, timeMs, bbbv: this.boards.values().next().value?.bbbv ?? 0, ranking };
    this.result = result;
    if (s.mode === 'battle' && first) this.sys(`⚔️ ${first.name} wins with ${first.stats.score} points!`);
    if (s.mode === 'coop') this.sys(coopWon ? `🎉 Board cleared in ${fmtTime(elapsed)}!` : '💀 Game over.');
    this.emit({ t: 'end', result });
    this.status();
    this.dirty();
    this.record(result, ps);
  }

  private record(r: Result, ps: Player[]): void {
    const s = this.settings;
    if (!this.onRecord || s.diff === 'custom' || !r.won) return;
    let rec: RunRecord | null = null;
    const base = { diff: s.diff, ng: s.noGuess, bbbv: r.bbbv };
    // co-op/solo times only count for clean clears: lives would otherwise let you brute-force guesses
    if (s.mode === 'coop' && !ps.some((p) => p.stats.hits)) {
      rec = { ...base, kind: ps.length === 1 ? 'solo' : 'coop', time: r.timeMs, names: ps.map((p) => p.name).join(', '), players: ps.length };
    } else if (s.mode === 'race' && ps.length > 1 && r.ranking[0]?.time != null) {
      rec = { ...base, kind: 'race', time: r.ranking[0].time, names: r.ranking[0].name, players: ps.length };
    }
    if (!rec) return;
    const round = this.round;
    this.onRecord(rec).then((rank) => {
      if (rank == null || this.round !== round || !this.result) return;
      this.result = { ...this.result, lbRank: rank, lbCategory: `${rec.kind}:${rec.diff}` };
      this.emit({ t: 'end', result: this.result });
      this.sys(`🏆 #${rank} on the ${DIFFS[s.diff as keyof typeof DIFFS].name} ${rec.kind} leaderboard!`);
    }).catch(() => undefined);
  }
}

export function fmtTime(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

