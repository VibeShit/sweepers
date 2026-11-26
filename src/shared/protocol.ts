// Every client<->server message. JSON over WebSocket. Server is authoritative; clients send intents only.
import type { Mode, Settings } from './constants';

export type Phase = 'lobby' | 'countdown' | 'playing' | 'over';

export interface PlayerStats {
  /** Safe cells this player opened (cascades included). */
  revealed: number;
  /** Battle points. */
  score: number;
  /** Mines this player set off. */
  hits: number;
  /** Reveal/chord actions that changed the board. */
  clicks: number;
  /** Race: finish time in ms (penalties included), null while playing. */
  finished: number | null;
  /** Race: safe cells open on this player's board (start opening included). */
  progress: number;
  /** Race sudden death: blew up. */
  dead: boolean;
  /** Server time until which this player can't act. */
  stunnedUntil: number;
}

export interface PlayerInfo {
  id: number;
  name: string;
  color: string;
  connected: boolean;
  spectator: boolean;
  /** Takes part in the current/last round. */
  playing: boolean;
  wins: number;
  stats: PlayerStats;
}

export interface BoardView {
  /** Board id: 0 = the shared board, otherwise the owning player's id (race). */
  b: number;
  /** One value per cell: CELL.HIDDEN, 0..8, or CELL.BOOM/MINE/WRONG_FLAG. */
  cells: number[];
  /** Player id that opened each cell, -1 if none. */
  by: number[];
  /** Flat [index, playerId, ...] pairs. */
  flags: number[];
}

export interface GameView {
  round: number;
  mode: Mode;
  settings: Settings;
  w: number;
  h: number;
  mines: number;
  /** -1 = unlimited. */
  livesLeft: number;
  /** Race: server time the round is cut off after the first finisher. 0 = none. */
  deadline: number;
  /** Server time the clock starts (end of countdown / first click). 0 = not started. */
  startAt: number;
  serverNow: number;
  bbbv: number;
  /** Pre-opened start cell (race/battle), -1 if the first click picks it. */
  start: number;
  boards: BoardView[];
}

export interface Ranking {
  id: number;
  name: string;
  color: string;
  place: number;
  /** ms; race: finish time, co-op: clear time. null if not finished. */
  time: number | null;
  score: number;
  revealed: number;
  hits: number;
  clicks: number;
  dead: boolean;
}

export interface Result {
  mode: Mode;
  /** Co-op: cleared. Race/battle: always true once someone wins. */
  won: boolean;
  timeMs: number;
  bbbv: number;
  ranking: Ranking[];
  /** Leaderboard placement if this run got on it. */
  lbRank?: number;
  lbCategory?: string;
}

export interface RoomSummary {
  code: string;
  host: string;
  players: number;
  phase: Phase;
  label: string;
}

export interface LbEntry {
  names: string;
  time: number;
  players: number;
  ng: boolean;
  bbbv: number;
  at: number;
}

export type ClientMsg =
  | { t: 'hello'; name: string; token?: string; color?: string }
  | { t: 'set'; settings: Partial<Settings> }
  | { t: 'start' }
  | { t: 'lobby' }
  | { t: 'open'; x: number; y: number }
  /** `on`: desired state, so two players flagging the same cell at once don't cancel out. Omitted = toggle. */
  | { t: 'flag'; x: number; y: number; on?: boolean }
  | { t: 'chord'; x: number; y: number }
  | { t: 'cur'; b: number; x: number; y: number }
  | { t: 'ping'; b: number; x: number; y: number }
  | { t: 'emote'; e: number }
  | { t: 'chat'; text: string }
  | { t: 'kick'; id: number }
  | { t: 'promote'; id: number }
  | { t: 'spectate'; on: boolean }
  | { t: 'profile'; name?: string; color?: string };

export type ServerMsg =
  | { t: 'welcome'; you: number; token: string; code: string }
  | { t: 'error'; text: string }
  | { t: 'room'; host: number; phase: Phase; settings: Settings; players: PlayerInfo[] }
  | { t: 'game'; game: GameView }
  | { t: 'cells'; b: number; c: number[] }
  | { t: 'flag'; b: number; i: number; by: number }
  | { t: 'status'; phase: Phase; livesLeft: number; startAt: number; serverNow: number; deadline: number }
  | { t: 'boom'; b: number; i: number; by: number }
  | { t: 'end'; result: Result }
  | { t: 'cursors'; c: number[] }
  | { t: 'ping'; id: number; b: number; x: number; y: number }
  | { t: 'emote'; id: number; e: number }
  | { t: 'chat'; id: number; name: string; color: string; text: string }
  | { t: 'sys'; text: string };
