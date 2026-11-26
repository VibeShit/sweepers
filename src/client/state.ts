// Client mirror of server state, plus local-only animation fields.
import { CELL, DEFAULT_SETTINGS, type Settings } from '../shared/constants';
import type { GameView, Phase, PlayerInfo, Result } from '../shared/protocol';

export interface ClientBoard {
  b: number;
  cells: Int8Array;
  by: Int32Array;
  /** Cell index -> player id. */
  flags: Map<number, number>;
  /** performance.now() at which each cell starts its reveal animation (0 = no animation). */
  anim: Float64Array;
  opened: number;
  booms: number;
}

export interface Cursor {
  b: number;
  x: number;
  y: number;
  /** Smoothed draw position in cell units. */
  dx: number;
  dy: number;
  seen: number;
}

export const state = {
  you: 0,
  code: '',
  host: 0,
  phase: 'lobby' as Phase,
  settings: { ...DEFAULT_SETTINGS } as Settings,
  players: [] as PlayerInfo[],
  game: null as null | (Omit<GameView, 'boards'> & { boards: Map<number, ClientBoard> }),
  result: null as Result | null,
  /** serverTime - Date.now() */
  clockOffset: 0,
  cursors: new Map<number, Cursor>(),
  /** Race: whose board the main view shows. */
  watching: 0,
};

export const serverNow = () => Date.now() + state.clockOffset;

export function me(): PlayerInfo | undefined {
  return state.players.find((p) => p.id === state.you);
}

export function player(id: number): PlayerInfo | undefined {
  return state.players.find((p) => p.id === id);
}

export function loadGame(g: GameView): void {
  state.clockOffset = g.serverNow - Date.now();
  const boards = new Map<number, ClientBoard>();
  for (const bv of g.boards) {
    const cb: ClientBoard = {
      b: bv.b, cells: Int8Array.from(bv.cells), by: Int32Array.from(bv.by), flags: new Map(),
      anim: new Float64Array(bv.cells.length), opened: 0, booms: 0,
    };
    for (let k = 0; k < bv.flags.length; k += 2) cb.flags.set(bv.flags[k], bv.flags[k + 1]);
    recount(cb);
    boards.set(bv.b, cb);
  }
  const { boards: _, ...rest } = g;
  state.game = { ...rest, boards };
  state.result = null;
  state.cursors.clear();
  state.watching = g.mode === 'race' ? (boards.has(state.you) ? state.you : (boards.keys().next().value ?? 0)) : 0;
}

export function recount(cb: ClientBoard): void {
  cb.opened = 0;
  cb.booms = 0;
  for (const v of cb.cells) {
    if (v >= 0 && v <= 8) cb.opened++;
    if (v === CELL.BOOM) cb.booms++;
  }
}

/** Board the local player acts on: their own in a race, else the shared one. */
export function myBoardId(): number {
  return state.game?.mode === 'race' ? state.you : 0;
}

export function canAct(): boolean {
  const p = me();
  const g = state.game;
  if (!g || !p || !p.playing || state.phase !== 'playing') return false;
  if (p.stats.dead || p.stats.finished !== null) return false;
  if (g.mode === 'race' && state.watching !== state.you) return false;
  return true;
}

export function minesLeft(cb: ClientBoard): number {
  return (state.game?.mines ?? 0) - cb.flags.size - cb.booms;
}

export function elapsedMs(): number {
  const g = state.game;
  if (!g || !g.startAt) return 0;
  const p = me();
  if (g.mode === 'race' && p?.stats.finished != null) return p.stats.finished;
  if (state.phase === 'over' && state.result) return state.result.timeMs;
  return Math.max(0, serverNow() - g.startAt);
}
