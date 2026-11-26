// Tunables and static tables shared by server and client. No DOM or Cloudflare APIs here.

export type Mode = 'coop' | 'race' | 'battle';
export type DiffId = 'beginner' | 'intermediate' | 'expert' | 'huge' | 'custom';
export type PresetId = Exclude<DiffId, 'custom'>;
export type RaceRule = 'death' | 'penalty';

export interface Settings {
  mode: Mode;
  diff: DiffId;
  w: number;
  h: number;
  mines: number;
  /** Generate boards that can be solved without guessing. */
  noGuess: boolean;
  /** Co-op: shared lives. 0 = unlimited. */
  lives: number;
  /** Race: what hitting a mine does. */
  raceRule: RaceRule;
  isPublic: boolean;
}

export const DIFFS: Record<PresetId, { name: string; w: number; h: number; mines: number }> = {
  beginner: { name: 'Beginner', w: 9, h: 9, mines: 10 },
  intermediate: { name: 'Intermediate', w: 16, h: 16, mines: 40 },
  expert: { name: 'Expert', w: 30, h: 16, mines: 99 },
  huge: { name: 'Huge', w: 48, h: 28, mines: 260 },
};

export const MODES: Record<Mode, { name: string; icon: string; blurb: string }> = {
  coop: { name: 'Co-op', icon: '🤝', blurb: 'One board, shared lives. Clear it together.' },
  race: { name: 'Race', icon: '🏁', blurb: 'Everyone gets the same board. First to clear it wins.' },
  battle: { name: 'Battle', icon: '⚔️', blurb: 'One board, every tile you open scores. Mines cost points.' },
};

export const LIMITS = { minW: 5, maxW: 64, minH: 5, maxH: 40, minMines: 1 };
/** Max mines for a custom board: leave room for the 3x3 safe start. */
export const maxMines = (w: number, h: number) => Math.max(LIMITS.minMines, Math.floor(w * h * 0.35));

export const DEFAULT_SETTINGS: Settings = {
  mode: 'coop', diff: 'intermediate', w: 16, h: 16, mines: 40, noGuess: true, lives: 3, raceRule: 'death', isPublic: true,
};

export const LIVES_OPTIONS = [1, 3, 5, 0];
/** Custom lives go up to this. */
export const LIVES_MAX = 99;

export const MAX_PLAYERS = 8;
export const MAX_SPECTATORS = 16;
export const NAME_MAX = 16;
export const CHAT_MAX = 200;

/** Room loop period: cursor batching and timers. */
export const TICK_MS = 80;
export const COUNTDOWN_MS = 3000;
/** Hitting a mine (when you survive it) locks you out for this long. */
export const STUN_MS = 2000;
export const RACE_PENALTY_MS = 10_000;
export const BATTLE_MINE_POINTS = -10;
/** No-guess generation budget (attempts x cells) before falling back to a plain random board. ~0.5ms per 1000 units. */
export const NOGUESS_WORK = 150_000;

export const PLAYER_COLORS = ['#ff5d73', '#3fa7ff', '#ffc93c', '#3ddc97', '#b884ff', '#ff8f3c', '#3de0e0', '#ff7ad9', '#a3e635', '#f4f4f5'];

export const EMOTES = ['👍', '😂', '😱', '🔥', '💀', '🎉', '🤔', '😎'];

/** Cell values on the wire. 0..8 are revealed numbers. */
export const CELL = { HIDDEN: -1, BOOM: 9, MINE: 10, WRONG_FLAG: 11 } as const;

export function settingsLabel(s: Settings): string {
  const d = s.diff === 'custom' ? `${s.w}×${s.h}, ${s.mines} mines` : DIFFS[s.diff].name;
  return `${MODES[s.mode].name} · ${d}${s.noGuess ? ' · No-guess' : ''}`;
}
