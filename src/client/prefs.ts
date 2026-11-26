// Per-browser preferences and personal stats in localStorage.
import { PLAYER_COLORS } from '../shared/constants';
import type { ThemeId } from './render';
import { safeGet, safeSet } from './net';

export interface Prefs {
  name: string;
  color: string;
  theme: ThemeId;
  volume: number;
  /** Clicking a satisfied number opens its neighbors. */
  chordClick: boolean;
  showCursors: boolean;
  /** Tint opened tiles with the opener's color (always on in battle). */
  tint: boolean;
}

export interface Stats {
  played: number;
  won: number;
  /** Best solo clear time per preset difficulty, ms. */
  best: Record<string, number>;
  raceWins: number;
  battleWins: number;
}

const PREFS_KEY = 'sw:prefs', STATS_KEY = 'sw:stats';

function load<T>(key: string, def: T): T {
  try {
    return { ...def, ...JSON.parse(safeGet(key, localStorage) ?? '{}') };
  } catch {
    return def;
  }
}

export const prefs: Prefs = load(PREFS_KEY, {
  name: '', color: PLAYER_COLORS[Math.floor(Math.random() * 8)], theme: 'night' as ThemeId, volume: 0.6, chordClick: true, showCursors: true, tint: true,
});

export const stats: Stats = load(STATS_KEY, { played: 0, won: 0, best: {}, raceWins: 0, battleWins: 0 });

export function savePrefs(p: Partial<Prefs>): void {
  Object.assign(prefs, p);
  safeSet(PREFS_KEY, JSON.stringify(prefs), localStorage);
}

export function saveStats(): void {
  safeSet(STATS_KEY, JSON.stringify(stats), localStorage);
}
