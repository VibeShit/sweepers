// Client entry: routing, server message handling, input, effects dispatch and the render loop.
import { CELL, DIFFS, EMOTES, LIVES_MAX, type DiffId, type Mode } from '../shared/constants';
import type { ClientMsg, LbEntry, RoomSummary, ServerMsg } from '../shared/protocol';
import { sfx, setVolume, unlockAudio } from './audio';
import { confettiBurst, explode, floatText, fx, ring, sparkle, stepFx } from './fx';
import { connect, type Net } from './net';
import { prefs, savePrefs, saveStats, stats } from './prefs';
import { BoardCanvas, THEMES, type Look, type ThemeId } from './render';
import { canAct, loadGame, me, player, recount, serverNow, state, type ClientBoard } from './state';
import {
  $, addChat, chatLine, closeModal, esc, fmtMs, helpModal, lbModal, modalKind, prefsModal, renderBanner, renderColors, renderEmotes,
  renderGameTop, renderHud, renderLobby, renderLogo, renderMyStats, renderRooms, renderSide, resultsModal, setPressing, show, showEmote, toast,
} from './ui';

const view = new BoardCanvas($<HTMLCanvasElement>('board'));
view.minCell = matchMedia('(pointer: coarse)').matches ? 26 : 8;
let net: Net | null = null;
let screen: 'home' | 'lobby' | 'game' = 'home';
let flagMode = false;
let hover = -1;
let pressed: number[] = [];
let sideDirty = true;
let lastSide = 0;
let roomsTimer = 0;
let pendingSetup: null | { solo?: boolean; isPublic?: boolean; mode?: Mode; diff?: DiffId } = null;
let lastBeep = -1;
let statsRound = -1;
let resultsTimer = 0;

const send = (m: ClientMsg) => net?.send(m);

// ---------- routing ----------

const ADJ = ['Lucky', 'Brave', 'Sneaky', 'Swift', 'Calm', 'Bold', 'Clever', 'Jolly', 'Zesty', 'Quiet', 'Fuzzy', 'Mighty'];
const NOUN = ['Otter', 'Mole', 'Badger', 'Fox', 'Panda', 'Gecko', 'Owl', 'Ferret', 'Llama', 'Yak', 'Koala', 'Newt'];

function myName(): string {
  if (!prefs.name) savePrefs({ name: `${ADJ[Math.floor(Math.random() * ADJ.length)]} ${NOUN[Math.floor(Math.random() * NOUN.length)]}` });
  return prefs.name;
}

function route(): void {
  const m = location.pathname.match(/^\/r\/([A-Z0-9]{4,8})\/?$/i);
  if (m) return enterRoom(m[1].toUpperCase());
  goHome(false);
}

function goHome(push = true): void {
  net?.close();
  net = null;
  state.game = null;
  state.code = '';
  state.players = [];
  state.phase = 'lobby';
  closeModal();
  if (push && location.pathname !== '/') history.pushState(null, '', '/');
  screen = 'home';
  show('home');
  $<HTMLInputElement>('name').value = prefs.name;
  renderColors('home-colors', prefs.color);
  renderMyStats();
  loadRooms();
  clearInterval(roomsTimer);
  roomsTimer = window.setInterval(loadRooms, 8000);
}

async function loadRooms(): Promise<RoomSummary[]> {
  try {
    const rooms = (await (await fetch('/api/rooms')).json()) as RoomSummary[];
    if (screen === 'home') renderRooms(rooms);
    return rooms;
  } catch {
    if (screen === 'home') renderRooms([]);
    return [];
  }
}

async function createRoom(setup: NonNullable<typeof pendingSetup>): Promise<void> {
  try {
    const { code } = (await (await fetch('/api/new')).json()) as { code: string };
    pendingSetup = setup;
    history.pushState(null, '', `/r/${code}`);
    enterRoom(code);
  } catch {
    toast('Could not reach the server', 'bad');
  }
}

async function quickPlay(): Promise<void> {
  const rooms = await loadRooms();
  const r = rooms.find((x) => x.phase === 'lobby') ?? rooms[0];
  if (!r) return createRoom({ isPublic: true });
  history.pushState(null, '', `/r/${r.code}`);
  enterRoom(r.code);
}

function enterRoom(code: string): void {
  clearInterval(roomsTimer);
  net?.close();
  state.code = code;
  state.you = 0;
  state.game = null;
  state.players = [];
  state.phase = 'lobby';
  $('lobby-chat').innerHTML = '';
  $('game-chat-log').innerHTML = '';
  screen = 'lobby';
  show('lobby');
  renderLobby();
  net = connect(code, () => ({ name: myName(), color: prefs.color }), onMsg, (s, reason) => {
    if (s === 'reconnecting') toast('Connection lost — reconnecting…', 'bad');
    if (s === 'closed') {
      toast(reason === 'Replaced' ? 'This room was opened in another tab.' : reason ?? 'Disconnected', 'bad');
      goHome();
    }
  });
}

// ---------- server messages ----------

function onMsg(m: ServerMsg): void {
  switch (m.t) {
    case 'welcome': {
      state.you = m.you;
      state.code = m.code;
      const p = pendingSetup;
      pendingSetup = null;
      if (p) {
        send({ t: 'set', settings: { isPublic: !p.solo && p.isPublic !== false, mode: p.mode ?? 'coop', ...(p.diff ? { diff: p.diff } : {}) } });
        if (p.solo) send({ t: 'start' });
      }
      return;
    }
    case 'error':
      toast(m.text, 'bad');
      return;
    case 'room': {
      const prevPhase = state.phase;
      const prevMe = me();
      state.host = m.host;
      state.phase = m.phase;
      state.settings = m.settings;
      state.players = m.players;
      const nowMe = me();
      if (prevMe && nowMe && nowMe.stats.stunnedUntil > prevMe.stats.stunnedUntil) sfx.stun();
      if (prevMe && nowMe && prevMe.stats.finished === null && nowMe.stats.finished !== null) sfx.finish();
      if (m.phase === 'lobby') {
        if (prevPhase !== 'lobby' || screen !== 'lobby') {
          state.game = null;
          if (modalKind() === 'results') closeModal();
          screen = 'lobby';
          show('lobby');
        }
        renderLobby();
      } else if (state.game && screen !== 'game') {
        screen = 'game';
        show('game');
      }
      if (prevPhase === 'countdown' && m.phase === 'playing') sfx.beep(true);
      renderGameTop();
      sideDirty = true;
      return;
    }
    case 'game':
      loadGame(m.game);
      if (modalKind() === 'results') closeModal();
      clearTimeout(resultsTimer);
      screen = 'game';
      show('game');
      view.resize();
      view.fit(m.game.w, m.game.h);
      renderGameTop();
      sideDirty = true;
      lastBeep = -1;
      return;
    case 'cells':
      return applyCells(m.b, m.c);
    case 'flag': {
      const b = state.game?.boards.get(m.b);
      if (!b) return;
      if (m.by >= 0) b.flags.set(m.i, m.by);
      else b.flags.delete(m.i);
      if (m.b === state.watching) {
        if (m.by === state.you) sfx.flag();
        else if (m.by < 0) sfx.unflag();
      }
      sideDirty = true;
      return;
    }
    case 'status': {
      state.clockOffset = m.serverNow - Date.now();
      state.phase = m.phase;
      const g = state.game;
      if (g) Object.assign(g, { livesLeft: m.livesLeft, startAt: m.startAt, deadline: m.deadline });
      return;
    }
    case 'boom': {
      const g = state.game;
      if (!g) return;
      const x = m.i % g.w, y = Math.floor(m.i / g.w);
      if (m.b === state.watching) {
        explode(x + 0.5, y + 0.5);
        sfx.boom();
        if (g.mode === 'battle') floatText(x + 0.5, y + 0.2, '−10', player(m.by)?.color ?? '#fff');
      } else sfx.farBoom();
      if (m.by === state.you && navigator.vibrate) navigator.vibrate(200);
      return;
    }
    case 'end':
      return onEnd(m.result);
    case 'cursors':
      for (let k = 0; k < m.c.length; k += 4) {
        const [id, b, x, y] = m.c.slice(k, k + 4);
        if (id === state.you) continue;
        if (b < 0) {
          state.cursors.delete(id);
          continue;
        }
        const c = state.cursors.get(id);
        if (c && c.b === b) Object.assign(c, { x, y, seen: performance.now() });
        else state.cursors.set(id, { b, x, y, dx: x, dy: y, seen: performance.now() });
      }
      return;
    case 'ping': {
      const c = player(m.id)?.color ?? '#fff';
      if (m.b !== state.watching) return;
      ring(m.x + 0.5, m.y + 0.5, c, 2.2, 1200);
      setTimeout(() => ring(m.x + 0.5, m.y + 0.5, c, 2.2, 1200), 250);
      sfx.ping();
      return;
    }
    case 'emote': {
      showEmote(m.id, m.e);
      const c = state.cursors.get(m.id);
      if (c && c.b === state.watching) floatText(c.dx + 0.5, c.dy, EMOTES[m.e], '#fff');
      sfx.pop();
      return;
    }
    case 'chat':
      addChat(chatLine(m.name, m.color, m.text));
      if (m.id !== state.you) sfx.chat();
      flashGameChat();
      return;
    case 'sys':
      addChat(`<i class="sys">${esc(m.text)}</i>`);
      if (/joined/.test(m.text)) sfx.join();
      flashGameChat();
      return;
  }
}

function applyCells(bid: number, c: number[]): void {
  const g = state.game;
  const b = g?.boards.get(bid);
  if (!g || !b || !c.length) return;
  const now = performance.now();
  const ox = c[0] % g.w, oy = Math.floor(c[0] / g.w);
  let safe = 0, by = -1;
  for (let k = 0; k < c.length; k += 3) {
    const i = c[k], v = c[k + 1];
    const was = b.cells[i];
    b.cells[i] = v;
    b.by[i] = c[k + 2];
    by = c[k + 2];
    if (v >= 0 && v <= 9) b.flags.delete(i);
    if (v >= 0 && v <= 8 && was === CELL.HIDDEN) safe++;
    const d = Math.max(Math.abs((i % g.w) - ox), Math.abs(Math.floor(i / g.w) - oy));
    b.anim[i] = now + Math.min(d * 22, 600);
  }
  recount(b);
  sideDirty = true;
  if (bid !== state.watching || !safe) return;
  if (by === state.you) sfx.reveal(safe);
  else if (by >= 0) sfx.click();
  if (g.mode === 'battle' && by >= 0) floatText(ox + 0.5, oy + 0.3, `+${safe}`, player(by)?.color ?? '#fff');
  if (safe > 12) sparkle(ox + 0.5, oy + 0.5, player(by)?.color ?? '#ffd34d', 14);
}

function onEnd(r: NonNullable<typeof state.result>): void {
  const first = !state.result;
  state.result = r;
  state.phase = 'over';
  sideDirty = true;
  const g = state.game;
  if (!first || !g) {
    if (modalKind() === 'results') resultsModal(r);
    return;
  }
  const mine = r.ranking.find((x) => x.id === state.you);
  const iWon = r.won && (r.mode === 'coop' || r.ranking[0]?.id === state.you);
  if (mine && statsRound !== g.round) {
    statsRound = g.round;
    stats.played++;
    if (r.mode === 'coop' && r.won) {
      stats.won++;
      if (r.ranking.length === 1 && g.settings.diff !== 'custom' && (!stats.best[g.settings.diff] || r.timeMs < stats.best[g.settings.diff])) {
        stats.best[g.settings.diff] = r.timeMs;
        toast(`New personal best: ${fmtMs(r.timeMs)}!`, 'good');
      }
    }
    if (r.mode === 'race' && iWon && r.ranking.length > 1) stats.raceWins++;
    if (r.mode === 'battle' && iWon && r.ranking.length > 1) stats.battleWins++;
    saveStats();
  }
  if (iWon) {
    sfx.win();
    const rect = view.canvas.getBoundingClientRect();
    confettiBurst(rect.width, rect.height, state.players.map((p) => p.color).concat(['#ffd34d', '#ffffff']));
  } else if (r.mode === 'coop' || mine) sfx.lose();
  clearTimeout(resultsTimer);
  resultsTimer = window.setTimeout(() => {
    if (state.result === r || state.result?.timeMs === r.timeMs) resultsModal(state.result!);
  }, r.won ? 1400 : 1800);
}

function flashGameChat(): void {
  const el = $('game-chat');
  el.classList.add('fresh');
  clearTimeout(Number(el.dataset.t));
  el.dataset.t = String(setTimeout(() => el.classList.remove('fresh'), 7000));
}

// ---------- actions ----------

function board(): ClientBoard | undefined {
  return state.game?.boards.get(state.watching);
}

function act(kind: 'open' | 'flag' | 'chord', i: number): void {
  const g = state.game, b = board();
  if (!g || !b || i < 0 || !canAct()) return;
  const v = b.cells[i];
  if (kind === 'open' && v !== CELL.HIDDEN) {
    if (v >= 1 && v <= 8 && prefs.chordClick) kind = 'chord';
    else return;
  }
  if (kind === 'flag' && v !== CELL.HIDDEN) {
    if (v >= 1 && v <= 8) kind = 'chord';
    else return;
  }
  if (kind === 'flag' && g.mode === 'coop' && !g.startAt) return;
  if (kind === 'open' && b.flags.has(i)) return;
  const x = i % g.w, y = Math.floor(i / g.w);
  send(kind === 'flag' ? { t: 'flag', x, y, on: !b.flags.has(i) } : { t: kind, x, y });
}

/** Cells shown pressed while the mouse is held: the cell itself, or a number's hidden neighbors. */
function pressPreview(i: number, chord: boolean): number[] {
  const g = state.game, b = board();
  if (!g || !b || i < 0 || !canAct()) return [];
  const v = b.cells[i];
  if (v === CELL.HIDDEN && !chord) return [i];
  if (v < 1 || v > 8) return [];
  const x = i % g.w, y = Math.floor(i / g.w), out: number[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < g.w && ny < g.h && b.cells[ny * g.w + nx] === CELL.HIDDEN) out.push(ny * g.w + nx);
  }
  return out;
}

let lastCurSent = 0, lastCurCell = -1, curTimer = 0;
function sendCursor(): void {
  const g = state.game;
  if (!g || hover < 0 || hover === lastCurCell || state.phase === 'lobby') return;
  const nowT = performance.now();
  if (nowT - lastCurSent < 60) {
    clearTimeout(curTimer);
    curTimer = window.setTimeout(sendCursor, 60);
    return;
  }
  lastCurSent = nowT;
  lastCurCell = hover;
  send({ t: 'cur', b: state.watching, x: hover % g.w, y: Math.floor(hover / g.w) });
}

function ping(i: number): void {
  const g = state.game;
  if (!g || i < 0) return;
  send({ t: 'ping', b: state.watching, x: i % g.w, y: Math.floor(i / g.w) });
}

// ---------- pointer input ----------

interface Ptr { id: number; x: number; y: number; sx: number; sy: number; type: string; button: number; }
const ptrs = new Map<number, Ptr>();
let panning = false;
let chordHeld = false;
/** A two-button chord already fired; ignore the final pointerup. */
let chordDone = false;
let longPress = 0;
let longFired = false;
let pinchDist = 0;
const canvas = view.canvas;

const localXY = (e: PointerEvent | WheelEvent | MouseEvent) => {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};
const cellAt = (x: number, y: number) => (state.game ? view.cellAt(x, y, state.game.w, state.game.h) : -1);

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (e) => {
  unlockAudio();
  canvas.setPointerCapture(e.pointerId);
  const [x, y] = localXY(e);
  ptrs.set(e.pointerId, { id: e.pointerId, x, y, sx: x, sy: y, type: e.pointerType, button: e.button });
  if (ptrs.size === 2) {
    clearTimeout(longPress);
    const [a, b] = [...ptrs.values()];
    pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    panning = true;
    pressed = [];
    setPressing(false);
    return;
  }
  panning = false;
  longFired = false;
  const i = cellAt(x, y);
  hover = i;
  if (e.pointerType === 'mouse') {
    if (e.button === 2 && !(e.buttons & 1)) {
      act('flag', i);
      return;
    }
    chordHeld = e.button === 1 || (e.buttons & 3) === 3;
    if (e.button === 0 || chordHeld) {
      pressed = pressPreview(i, chordHeld);
      setPressing(canAct());
    }
    return;
  }
  // touch / pen: long-press flags
  pressed = pressPreview(i, false);
  clearTimeout(longPress);
  longPress = window.setTimeout(() => {
    if (panning || !ptrs.has(e.pointerId)) return;
    longFired = true;
    pressed = [];
    act(flagMode ? 'open' : 'flag', i);
    navigator.vibrate?.(30);
  }, 380);
});

canvas.addEventListener('pointermove', (e) => {
  const [x, y] = localXY(e);
  const p = ptrs.get(e.pointerId);
  const g = state.game;
  if (!p) {
    if (e.pointerType === 'mouse') {
      const i = cellAt(x, y);
      if (i !== hover) {
        hover = i;
        sendCursor();
      }
    }
    return;
  }
  const dx = x - p.x, dy = y - p.y;
  p.x = x;
  p.y = y;
  if (!g) return;
  // a second mouse button pressed/released while one is held only shows up as pointermove
  if (p.type === 'mouse' && !panning && p.button !== 1) {
    if ((e.buttons & 3) === 3 && !chordHeld) {
      chordHeld = true;
      pressed = pressPreview(cellAt(x, y), true);
      setPressing(canAct());
      return;
    }
    if (chordHeld && (e.buttons & 3) !== 3) {
      chordHeld = false;
      chordDone = true;
      pressed = [];
      setPressing(false);
      act('chord', cellAt(x, y));
      return;
    }
  }
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDist > 0) view.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinchDist, g.w, g.h);
    pinchDist = d;
    view.pan(dx / 2, dy / 2, g.w, g.h);
    return;
  }
  // mouse pans with a middle-button drag (a middle click without moving still chords); touch pans with one finger
  if (!panning && Math.hypot(x - p.sx, y - p.sy) > (p.type === 'mouse' ? 8 : 10) && (p.type !== 'mouse' || p.button === 1)) {
    panning = true;
    chordHeld = false;
    clearTimeout(longPress);
    pressed = [];
    setPressing(false);
  }
  if (panning) {
    view.pan(dx, dy, g.w, g.h);
    return;
  }
  const i = cellAt(x, y);
  if (i !== hover) {
    hover = i;
    if (p.type === 'mouse') pressed = pressPreview(i, chordHeld);
    sendCursor();
  }
});

function endPointer(e: PointerEvent, cancel: boolean): void {
  const p = ptrs.get(e.pointerId);
  ptrs.delete(e.pointerId);
  clearTimeout(longPress);
  if (!p) return;
  const wasPanning = panning;
  if (!ptrs.size) panning = false;
  pressed = [];
  setPressing(false);
  if (cancel || wasPanning || longFired || chordDone) {
    chordHeld = false;
    chordDone = false;
    return;
  }
  const [x, y] = localXY(e);
  const i = cellAt(x, y);
  if (p.type === 'mouse') {
    if (chordHeld) {
      // release of a middle-click or two-button chord
      chordHeld = false;
      act('chord', i);
      return;
    }
    if (p.button !== 0) return;
    if (e.altKey) return ping(i);
    act(flagMode || e.shiftKey ? 'flag' : 'open', i);
    return;
  }
  act(flagMode ? 'flag' : 'open', i);
}

canvas.addEventListener('pointerup', (e) => endPointer(e, false));
canvas.addEventListener('pointercancel', (e) => endPointer(e, true));
canvas.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'mouse' && !ptrs.size) hover = -1;
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const g = state.game;
  if (!g) return;
  const [x, y] = localXY(e);
  if (e.ctrlKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) view.zoomAt(x, y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), g.w, g.h);
  else view.pan(-e.deltaX, 0, g.w, g.h);
}, { passive: false });

// ---------- keyboard ----------

document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (e.key === 'Escape') {
    if (tag === 'INPUT') (e.target as HTMLElement).blur();
    else closeModal();
    return;
  }
  if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey) return;
  if (screen !== 'game' || !state.game) {
    if (e.key === 'Enter' && screen === 'lobby') {
      e.preventDefault();
      $('lobby').querySelector<HTMLInputElement>('.chat-form input')!.focus();
    }
    return;
  }
  const g = state.game;
  if (e.key === ' ') {
    e.preventDefault();
    act('flag', hover);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    $('game-chat').classList.add('typing');
    $('game-chat').querySelector<HTMLInputElement>('input')!.focus();
  } else if (e.key === 'q' || e.key === 'Q') ping(hover);
  else if (e.key === '0') view.fit(g.w, g.h);
  else if (e.key === '+' || e.key === '=') view.zoomAt(view.W / view.dpr / 2, view.H / view.dpr / 2, 1.2, g.w, g.h);
  else if (e.key === '-') view.zoomAt(view.W / view.dpr / 2, view.H / view.dpr / 2, 1 / 1.2, g.w, g.h);
  else if (e.key === 'F2') {
    e.preventDefault();
    if (state.you === state.host && state.phase === 'over') send({ t: 'start' });
  } else if (/^[1-8]$/.test(e.key)) send({ t: 'emote', e: Number(e.key) - 1 });
});

// ---------- DOM actions ----------

document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!el || (el as HTMLButtonElement).disabled) return;
  unlockAudio();
  const v = el.dataset.v ?? '';
  const id = Number(el.dataset.id);
  switch (el.dataset.act) {
    case 'solo': return void createRoom({ solo: true });
    case 'create': return void createRoom({ isPublic: true });
    case 'quick': return void quickPlay();
    case 'refresh-rooms': return void loadRooms();
    case 'room-join':
      history.pushState(null, '', `/r/${el.dataset.code}`);
      return enterRoom(el.dataset.code!);
    case 'help': return helpModal();
    case 'prefs': return prefsModal();
    case 'lb': return void openLb('solo', 'beginner');
    case 'lb-kind': return void openLb(v, $('modal-body').dataset.lbDiff ?? 'beginner');
    case 'lb-diff': return void openLb($('modal-body').dataset.lbKind ?? 'solo', v);
    case 'close':
      if (e.target === el || el.classList.contains('btn') || el.classList.contains('close')) closeModal();
      return;
    case 'color':
      savePrefs({ color: el.dataset.c! });
      if (screen === 'home') renderColors('home-colors', prefs.color);
      else send({ t: 'profile', color: prefs.color });
      return;
    case 'leave': return goHome();
    case 'copy': {
      const url = `${location.origin}/r/${state.code}`;
      navigator.clipboard?.writeText(url).then(() => toast('Link copied!', 'good'), () => toast(url));
      return;
    }
    case 'mode': return send({ t: 'set', settings: { mode: v as Mode } });
    case 'diff': return send({ t: 'set', settings: { diff: v as DiffId } });
    case 'lives': return send({ t: 'set', settings: { lives: Number(v) } });
    case 'rule': return send({ t: 'set', settings: { raceRule: v as 'death' | 'penalty' } });
    case 'toggle-ng': return send({ t: 'set', settings: { noGuess: !state.settings.noGuess } });
    case 'toggle-public': return send({ t: 'set', settings: { isPublic: !state.settings.isPublic } });
    case 'start':
    case 'again':
      closeModal();
      return send({ t: 'start' });
    case 'to-lobby':
      closeModal();
      return send({ t: 'lobby' });
    case 'kick': return send({ t: 'kick', id });
    case 'promote': return send({ t: 'promote', id });
    case 'spectate': return send({ t: 'spectate', on: !me()?.spectator });
    case 'rename': {
      const n = prompt('Your name', prefs.name)?.trim();
      if (n) {
        savePrefs({ name: n.slice(0, 16) });
        send({ t: 'profile', name: prefs.name });
      }
      return;
    }
    case 'face':
      if (state.phase === 'over' && state.you === state.host) send({ t: 'start' });
      else if (state.phase === 'over' && state.result) resultsModal(state.result);
      return;
    case 'results': return state.result ? resultsModal(state.result) : undefined;
    case 'fit': return state.game ? view.fit(state.game.w, state.game.h) : undefined;
    case 'mute':
      savePrefs({ volume: prefs.volume > 0 ? 0 : 0.6 });
      setVolume(prefs.volume);
      return syncMute();
    case 'flagmode':
      flagMode = !flagMode;
      $('flag-fab').textContent = flagMode ? '🚩' : '⛏️';
      $('flag-fab').classList.toggle('on', flagMode);
      return;
    case 'emote': return send({ t: 'emote', e: Number(el.dataset.e) });
    case 'watch':
      if (state.game?.boards.has(id)) {
        state.watching = id;
        state.cursors.clear();
        lastCurCell = -1;
        sideDirty = true;
      }
      return;
    case 'theme':
      savePrefs({ theme: v as ThemeId });
      applyTheme();
      return prefsModal();
    case 'pref-chord': savePrefs({ chordClick: !prefs.chordClick }); return prefsModal();
    case 'pref-cursors': savePrefs({ showCursors: !prefs.showCursors }); return prefsModal();
    case 'pref-tint': savePrefs({ tint: !prefs.tint }); return prefsModal();
  }
});

$('modal').addEventListener('click', (e) => {
  if (e.target === $('modal')) closeModal();
});

document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'vol') {
    savePrefs({ volume: Number(t.value) });
    setVolume(prefs.volume);
    syncMute();
  }
  if (t.id === 'name') savePrefs({ name: t.value.trim().slice(0, 16) });
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.hasAttribute('data-lives') && t.value) return send({ t: 'set', settings: { lives: Math.max(1, Math.min(LIVES_MAX, Math.round(Number(t.value)))) } });
  const k = t.dataset.custom;
  if (k) send({ t: 'set', settings: { diff: 'custom', [k]: Number(t.value) } });
});

document.addEventListener('submit', (e) => {
  const f = e.target as HTMLFormElement;
  e.preventDefault();
  if (f.id === 'join-form') {
    const code = $<HTMLInputElement>('join-code').value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(code)) return toast('Enter a room code', 'bad');
    history.pushState(null, '', `/r/${code}`);
    return enterRoom(code);
  }
  if (f.hasAttribute('data-chat')) {
    const input = f.querySelector('input')!;
    const text = input.value.trim();
    if (text) send({ t: 'chat', text });
    input.value = '';
    if (f.parentElement?.id === 'game-chat') {
      input.blur();
      $('game-chat').classList.remove('typing');
    }
  }
});

document.addEventListener('focusout', (e) => {
  if ((e.target as HTMLElement).closest('#game-chat')) $('game-chat').classList.remove('typing');
  // the settings panel doesn't re-render while one of its inputs has focus; catch up once it loses it
  if ((e.target as HTMLElement).closest('#lobby-settings')) setTimeout(() => screen === 'lobby' && renderLobby());
});

window.addEventListener('popstate', route);

async function openLb(kind: string, diff: string): Promise<void> {
  lbModal(kind, diff, null);
  try {
    const entries = (await (await fetch(`/api/leaderboard?kind=${kind}&diff=${diff}`)).json()) as LbEntry[];
    if (modalKind() === 'lb' && $('modal-body').dataset.lbKind === kind && $('modal-body').dataset.lbDiff === diff) lbModal(kind, diff, entries);
  } catch {
    lbModal(kind, diff, []);
  }
}

function applyTheme(): void {
  document.documentElement.dataset.theme = prefs.theme;
  view.invalidate();
  sideDirty = true;
}

function syncMute(): void {
  $('mute-btn').textContent = prefs.volume > 0 ? '🔊' : '🔇';
}

// ---------- render loop ----------

let lastT = performance.now();
function frame(t: number): void {
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  stepFx(dt);
  const g = state.game;
  if (screen === 'game' && g) {
    if (view.resize() && !view.manual) view.fit(g.w, g.h);
    const b = board() ?? null;
    const looks: Look[] = [];
    if (prefs.showCursors) {
      for (const [id, c] of state.cursors) {
        if (c.b !== state.watching) continue;
        const p = player(id);
        if (!p || !p.connected) continue;
        c.dx += (c.x - c.dx) * Math.min(1, dt * 18);
        c.dy += (c.y - c.dy) * Math.min(1, dt * 18);
        looks.push({ name: p.name, color: p.color, dx: c.dx, dy: c.dy });
      }
    }
    const showStart = g.start >= 0 && g.mode !== 'coop' && (state.phase === 'countdown' || serverNow() - g.startAt < 2500);
    view.draw(t, b, {
      theme: THEMES[prefs.theme], w: g.w, h: g.h, tint: g.mode === 'battle' || (prefs.tint && g.mode === 'coop' && state.players.filter((p) => p.playing).length > 1),
      colorOf: (id) => player(id)?.color ?? '#888', hover, pressed, cursors: looks, marker: showStart ? g.start : -1, readonly: !canAct(),
    });
    view.drawConfetti();
    renderHud(t);
    renderBanner();
    if (state.phase === 'countdown') {
      const s = Math.ceil((g.startAt - serverNow()) / 1000);
      if (s !== lastBeep && s > 0 && s <= 3) {
        lastBeep = s;
        sfx.beep();
      }
    }
    if (sideDirty && t - lastSide > 150) {
      sideDirty = false;
      lastSide = t;
      renderSide();
    }
  }
  requestAnimationFrame(frame);
}

// ---------- boot ----------

renderLogo();
renderEmotes();
applyTheme();
setVolume(prefs.volume);
syncMute();
document.fonts?.ready.then(() => view.invalidate());
window.addEventListener('resize', () => (sideDirty = true));
document.addEventListener('pointerdown', unlockAudio, { once: true });
// test hooks (see AGENTS.md)
(window as unknown as { __sw: unknown }).__sw = { state, view, send, fx };
const q = new URLSearchParams(location.search);
if (q.get('name')) savePrefs({ name: q.get('name')!.slice(0, 16) });
if (q.get('auto')) {
  const mode = (q.get('mode') ?? 'coop') as Mode;
  const diff = (q.get('diff') ?? 'beginner') as DiffId;
  history.replaceState(null, '', '/');
  void createRoom({ solo: true, mode, diff: Object.hasOwn(DIFFS, diff) || diff === 'custom' ? diff : 'beginner' });
} else route();
requestAnimationFrame(frame);
