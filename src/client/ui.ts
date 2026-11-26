// DOM rendering: home, lobby, game HUD/sidebar, chat, toasts and modals.
// Clicks are handled by delegation in main.ts via data-act attributes.
import { DIFFS, EMOTES, LIMITS, LIVES_MAX, LIVES_OPTIONS, MAX_PLAYERS, MODES, PLAYER_COLORS, maxMines, settingsLabel } from '../shared/constants';
import type { LbEntry, PlayerInfo, Result, RoomSummary } from '../shared/protocol';
import { prefs, stats } from './prefs';
import { drawMini, THEMES } from './render';
import { elapsedMs, me, minesLeft, serverNow, state } from './state';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function fmtMs(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`;
  const m = Math.floor(ms / 60_000), s = (ms % 60_000) / 1000;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

export function show(screen: 'home' | 'lobby' | 'game'): void {
  for (const s of document.querySelectorAll<HTMLElement>('.screen')) s.classList.toggle('active', s.id === screen);
}

export function toast(text: string, kind: 'info' | 'bad' | 'good' = 'info'): void {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  $('toasts').append(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3700);
}

// ---------- home ----------

export function renderLogo(): void {
  const word = 'SWEEPERS';
  $('home').querySelector('.logo')!.innerHTML = [...word].map((c, i) => `<span class="lt" style="--d:${i * 70}ms">${c}</span>`).join('');
}

export function renderColors(id: string, current: string, taken: string[] = []): void {
  $(id).innerHTML = PLAYER_COLORS.map((c) => {
    const cls = c === current ? 'sw on' : taken.includes(c) ? 'sw taken' : 'sw';
    return `<button class="${cls}" style="--c:${c}" data-act="color" data-c="${c}" title="${c}"></button>`;
  }).join('');
}

export function renderRooms(rooms: RoomSummary[] | null): void {
  const el = $('rooms');
  if (!rooms) return void (el.innerHTML = '<div class="empty">Loading…</div>');
  if (!rooms.length) return void (el.innerHTML = '<div class="empty">No open rooms right now. Create one!</div>');
  el.innerHTML = rooms.map((r) => `
    <button class="room" data-act="room-join" data-code="${esc(r.code)}">
      <span class="room-label">${esc(r.label)}</span>
      <span class="muted">${esc(r.host)} · ${r.players}/${MAX_PLAYERS}</span>
      <span class="pill ${r.phase === 'lobby' ? 'ok' : ''}">${r.phase === 'lobby' ? 'Waiting' : 'Playing'}</span>
    </button>`).join('');
}

export function renderMyStats(): void {
  const best = Object.entries(DIFFS).filter(([k]) => stats.best[k]).map(([k, d]) => `${d.name} <b>${fmtMs(stats.best[k])}</b>`);
  const parts = [`Played <b>${stats.played}</b>`, `Cleared <b>${stats.won}</b>`];
  if (stats.raceWins) parts.push(`Race wins <b>${stats.raceWins}</b>`);
  if (stats.battleWins) parts.push(`Battle wins <b>${stats.battleWins}</b>`);
  $('my-stats').innerHTML = stats.played ? `${parts.join(' · ')}${best.length ? `<br>Best solo: ${best.join(' · ')}` : ''}` : '';
}

// ---------- lobby ----------

function playerRow(p: PlayerInfo, isHost: boolean): string {
  const host = p.id === state.host;
  const you = p.id === state.you;
  const tools = isHost && !you
    ? `<span class="row-tools">${p.connected ? `<button class="icon-btn small" data-act="promote" data-id="${p.id}" title="Make host">👑</button>` : ''}<button class="icon-btn small" data-act="kick" data-id="${p.id}" title="Remove">✕</button></span>`
    : you ? '<span class="row-tools"><button class="icon-btn small" data-act="rename" title="Change name">✎</button></span>' : '';
  return `<div class="prow ${p.connected ? '' : 'off'}">
    <span class="dot" style="--c:${p.color}"></span>
    <span class="pname">${esc(p.name)}${you ? ' <span class="muted">(you)</span>' : ''}</span>
    ${host ? '<span title="Host">👑</span>' : ''}
    ${p.wins ? `<span class="pill" title="Wins this session">🏆 ${p.wins}</span>` : ''}
    ${p.connected ? '' : '<span class="muted">away</span>'}
    ${tools}
  </div>`;
}

export function renderLobby(): void {
  const isHost = state.you === state.host;
  $('lobby-code').textContent = state.code;
  const players = state.players.filter((p) => !p.spectator);
  const specs = state.players.filter((p) => p.spectator);
  $('lobby-count').textContent = `${players.length}/${MAX_PLAYERS}`;
  $('lobby-players').innerHTML = players.map((p) => playerRow(p, isHost)).join('')
    + (specs.length ? `<div class="subhead">Spectators</div>${specs.map((p) => playerRow(p, isHost)).join('')}` : '');
  const m = me();
  renderColors('lobby-colors', m?.color ?? prefs.color, state.players.filter((p) => p.id !== state.you).map((p) => p.color));
  $('spectate-btn').textContent = m?.spectator ? '🎮 Join as player' : '👁 Spectate';
  $('host-note').textContent = isHost ? 'You are the host' : 'The host picks the game';
  const start = $<HTMLButtonElement>('start-btn');
  start.hidden = !isHost;
  start.disabled = !players.some((p) => p.connected);
  const box = $('lobby-settings');
  if (!box.contains(document.activeElement) || document.activeElement?.tagName !== 'INPUT') box.innerHTML = settingsHtml(isHost);
}

function settingsHtml(isHost: boolean): string {
  const s = state.settings;
  const dis = isHost ? '' : 'disabled';
  const seg = (act: string, opts: [string, string][], cur: string) =>
    `<div class="seg">${opts.map(([v, l]) => `<button class="${v === cur ? 'on' : ''}" data-act="${act}" data-v="${v}" ${dis}>${l}</button>`).join('')}</div>`;
  const modes = (Object.keys(MODES) as (keyof typeof MODES)[]).map((k) => `
    <button class="mode ${s.mode === k ? 'on' : ''}" data-act="mode" data-v="${k}" ${dis}>
      <span class="mode-icon">${MODES[k].icon}</span><b>${MODES[k].name}</b><span class="muted">${MODES[k].blurb}</span>
    </button>`).join('');
  const diffs: [string, string][] = [...Object.entries(DIFFS).map(([k, d]) => [k, d.name] as [string, string]), ['custom', 'Custom']];
  const custom = s.diff === 'custom' ? `
    <div class="custom">
      <label>Width <input type="number" data-custom="w" min="${LIMITS.minW}" max="${LIMITS.maxW}" value="${s.w}" ${dis}></label>
      <label>Height <input type="number" data-custom="h" min="${LIMITS.minH}" max="${LIMITS.maxH}" value="${s.h}" ${dis}></label>
      <label>Mines <input type="number" data-custom="mines" min="${LIMITS.minMines}" max="${maxMines(s.w, s.h)}" value="${s.mines}" ${dis}></label>
    </div>` : `<div class="muted dims">${s.w}×${s.h} · ${s.mines} mines</div>`;
  const extra = s.mode === 'coop'
    ? `<div class="opt"><span>Shared lives</span><span class="lives-opt">${seg('lives', LIVES_OPTIONS.map((n) => [String(n), n ? String(n) : '∞']), String(s.lives))}
        <input type="number" class="lives-input ${LIVES_OPTIONS.includes(s.lives) ? '' : 'on'}" data-lives min="1" max="${LIVES_MAX}" placeholder="Custom"
          value="${LIVES_OPTIONS.includes(s.lives) ? '' : s.lives}" title="Custom number of lives (1–${LIVES_MAX})" ${dis}></span></div>`
    : s.mode === 'race'
      ? `<div class="opt"><span>Hitting a mine</span>${seg('rule', [['death', '💀 You\'re out'], ['penalty', '+10s penalty']], s.raceRule)}</div>`
      : '<div class="opt muted">Each tile you open = 1 point. A mine = −10 and a 2s stun. Flags are private.</div>';
  return `
    <div class="modes">${modes}</div>
    <div class="opt"><span>Board</span>${seg('diff', diffs, s.diff)}</div>
    ${custom}
    ${extra}
    <div class="opt"><span title="Boards are generated so they can be solved by logic alone">No-guess boards</span>${toggle('toggle-ng', s.noGuess, dis)}</div>
    <div class="opt"><span>Public room</span>${toggle('toggle-public', s.isPublic, dis)}</div>`;
}

function toggle(act: string, on: boolean, dis = ''): string {
  return `<button class="toggle ${on ? 'on' : ''}" data-act="${act}" ${dis} role="switch" aria-checked="${on}"><span></span></button>`;
}

// ---------- chat ----------

export function addChat(html: string): void {
  for (const id of ['lobby-chat', 'game-chat-log']) {
    const log = $(id);
    const line = document.createElement('div');
    line.className = 'line';
    line.innerHTML = html;
    log.append(line);
    while (log.children.length > 80) log.firstElementChild!.remove();
    log.scrollTop = log.scrollHeight;
  }
}

export function chatLine(name: string, color: string, text: string): string {
  return `<b style="color:${color}">${esc(name)}</b> ${esc(text)}`;
}

// ---------- game ----------

const led = (n: number) => (n < 0 ? '-' + String(Math.min(99, -n)).padStart(2, '0') : String(Math.min(999, n)).padStart(3, '0'));

export function renderHud(now: number): void {
  const g = state.game;
  if (!g) return;
  const b = g.boards.get(state.watching);
  $('hud-mines').textContent = b ? led(minesLeft(b)) : '000';
  $('hud-time').textContent = led(Math.floor(elapsedMs() / 1000));
  const p = me();
  const face = $('face');
  const watchingMe = g.mode !== 'race' || state.watching === state.you;
  let f = '🙂';
  if (state.phase === 'over') {
    const r = state.result;
    f = r?.won && (g.mode === 'coop' || r.ranking[0]?.id === state.you) ? '😎' : (g.mode === 'coop' && !r?.won) || p?.stats.dead ? '😵' : '🙂';
  }
  else if (p && watchingMe && p.stats.dead) f = '😵';
  else if (p && watchingMe && p.stats.finished !== null) f = '😎';
  else if (p && p.stats.stunnedUntil > serverNow()) f = '😖';
  else if (document.body.classList.contains('pressing')) f = '😮';
  if (face.textContent !== f) face.textContent = f;
  face.title = state.phase === 'over' && state.you === state.host ? 'Play again' : '';
  // sub line: lives / deadline / score
  const sub: string[] = [];
  if (g.mode === 'coop' && g.livesLeft >= 0) {
    const n = g.settings.lives;
    sub.push(n <= 6 ? `<span class="lives">${'❤️'.repeat(g.livesLeft)}${'🖤'.repeat(Math.max(0, n - g.livesLeft))}</span>` : `<span class="lives">❤️ ${g.livesLeft}/${n}</span>`);
  }
  if (g.mode === 'coop' && g.livesLeft < 0) sub.push('<span class="muted">∞ lives</span>');
  if (g.mode === 'battle' && p?.playing) sub.push(`<span>Score <b>${p.stats.score}</b></span>`);
  if (g.mode === 'race' && b) sub.push(`<span>${Math.floor((b.opened / (g.w * g.h - g.mines)) * 100)}%</span>`);
  if (g.deadline && state.phase === 'playing') sub.push(`<span class="warn">⏳ ${Math.max(0, Math.ceil((g.deadline - serverNow()) / 1000))}s</span>`);
  if (state.phase === 'over' && state.result) sub.push(`<button class="btn small" data-act="results">Results</button>`);
  const html = sub.join('');
  const el = $('hud-sub');
  if (el.dataset.h !== html) {
    el.dataset.h = html;
    el.innerHTML = html;
  }
  // countdown
  const cd = $('countdown');
  const left = g.startAt - serverNow();
  const txt = state.phase === 'countdown' && left > 0 ? String(Math.ceil(left / 1000)) : state.phase === 'playing' && left > -700 && g.mode !== 'coop' ? 'GO!' : '';
  if (cd.textContent !== txt) {
    cd.textContent = txt;
    cd.classList.remove('pop');
    void cd.offsetWidth;
    if (txt) cd.classList.add('pop');
  }
  // stun
  const stunLeft = p ? p.stats.stunnedUntil - serverNow() : 0;
  $('stun').classList.toggle('on', stunLeft > 0 && state.phase === 'playing');
  void now;
}

export function renderBanner(): void {
  const g = state.game;
  const p = me();
  let t = '';
  if (g && p && !p.playing && state.phase !== 'over') t = p.spectator ? '👁 Spectating' : '👁 Spectating — you\'ll join next round';
  else if (g?.mode === 'race' && state.watching !== state.you && state.watching) t = `👁 Watching ${esc(state.players.find((o) => o.id === state.watching)?.name ?? '')}${p?.playing ? ' — <button class="link" data-act="watch" data-id="' + state.you + '">back to my board</button>' : ''}`;
  else if (g?.mode === 'race' && p?.stats.dead && state.phase === 'playing') t = '💀 You\'re out! Click a board on the right to watch.';
  else if (g?.mode === 'race' && p?.stats.finished != null && state.phase === 'playing') t = `🏁 Finished in ${fmtMs(p.stats.finished)}! Waiting for the others…`;
  else if (g?.mode === 'coop' && !g.startAt && state.phase === 'playing') t = 'Open any tile to start';
  const el = $('banner');
  if (el.dataset.h !== t) {
    el.dataset.h = t;
    el.innerHTML = t;
    el.classList.toggle('on', !!t);
  }
}

export function renderGameTop(): void {
  $('game-code').textContent = state.code;
  $('game-label').textContent = settingsLabel(state.settings);
  $('lobby-btn').hidden = state.you !== state.host;
}

export function renderSide(): void {
  const g = state.game;
  if (!g) return;
  const ps = state.players.filter((p) => p.playing || (!p.spectator && state.phase !== 'lobby' && g.mode !== 'race'));
  const specs = state.players.filter((p) => !ps.includes(p));
  const safe = g.w * g.h - g.mines;
  let html = '';
  if (g.mode === 'race') {
    const order = ps.slice().sort((a, b) => (a.stats.finished ?? 1e12) - (b.stats.finished ?? 1e12) || Number(a.stats.dead) - Number(b.stats.dead)
      || b.stats.progress - a.stats.progress);
    html = `<div class="side-title">Race</div>` + order.map((p) => {
      // rival boards are hidden from racers still running
      const b = g.boards.get(p.id);
      const pct = Math.floor(((b?.opened ?? p.stats.progress) / safe) * 100);
      const st = p.stats.finished != null ? `🏁 ${fmtMs(p.stats.finished)}` : p.stats.dead ? '💀 out' : `${pct}%`;
      return `<button class="racer ${state.watching === p.id ? 'watching' : ''} ${p.connected ? '' : 'off'}" data-act="watch" data-id="${p.id}">
        <div class="racer-head"><span class="dot" style="--c:${p.color}"></span><span class="pname">${esc(p.name)}</span><span class="emote-slot" data-emote="${p.id}"></span><span class="rs">${st}</span></div>
        ${b ? `<canvas class="mini" data-mini="${p.id}" style="--ar:${g.w}/${g.h}"></canvas>` : ''}
        <div class="bar"><i style="width:${pct}%;background:${p.color}"></i></div>
      </button>`;
    }).join('');
  } else if (g.mode === 'battle') {
    const order = ps.slice().sort((a, b) => b.stats.score - a.stats.score);
    const top = Math.max(1, ...order.map((p) => p.stats.score));
    html = `<div class="side-title">Scores</div>` + order.map((p, i) => `
      <div class="score-row ${p.connected ? '' : 'off'}">
        <span class="rank">${i + 1}</span><span class="dot" style="--c:${p.color}"></span>
        <span class="pname">${esc(p.name)}${p.id === state.you ? ' <span class="muted">(you)</span>' : ''}</span>
        <span class="emote-slot" data-emote="${p.id}"></span><b>${p.stats.score}</b>
        <div class="bar"><i style="width:${Math.max(0, (p.stats.score / top) * 100)}%;background:${p.color}"></i></div>
      </div>`).join('');
  } else {
    const b = g.boards.get(0);
    const pct = b ? Math.floor((b.opened / safe) * 100) : 0;
    html = `<div class="side-title">Team <span class="muted">${pct}% cleared</span></div><div class="bar big"><i style="width:${pct}%"></i></div>` + ps.map((p) => `
      <div class="score-row ${p.connected ? '' : 'off'}">
        <span class="dot" style="--c:${p.color}"></span>
        <span class="pname">${esc(p.name)}${p.id === state.you ? ' <span class="muted">(you)</span>' : ''}</span>
        <span class="emote-slot" data-emote="${p.id}"></span>
        <span class="muted" title="Tiles opened">${p.stats.revealed}</span>${p.stats.hits ? `<span title="Mines hit">💥${p.stats.hits}</span>` : ''}
      </div>`).join('');
  }
  if (specs.length) html += `<div class="side-title small">Watching</div><div class="specs">${specs.map((p) => `<span class="spec"><span class="dot" style="--c:${p.color}"></span>${esc(p.name)}</span>`).join('')}</div>`;
  const el = $('side-list');
  if (el.dataset.h !== html) {
    el.dataset.h = html;
    el.innerHTML = html;
  }
  if (g.mode === 'race') drawMinis();
}

export function drawMinis(): void {
  const g = state.game;
  if (!g) return;
  for (const c of document.querySelectorAll<HTMLCanvasElement>('canvas[data-mini]')) {
    const id = Number(c.dataset.mini);
    const b = g.boards.get(id);
    if (b) drawMini(c, b, g.w, g.h, THEMES[prefs.theme], state.players.find((p) => p.id === id)?.color ?? '#fff');
  }
}

export function renderEmotes(): void {
  $('emotes').innerHTML = EMOTES.map((e, i) => `<button class="emote-btn" data-act="emote" data-e="${i}" title="${i + 1}">${e}</button>`).join('');
}

export function showEmote(id: number, e: number): void {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-emote="${id}"]`)) {
    el.textContent = EMOTES[e];
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  }
}

// ---------- modals ----------

export function openModal(html: string, cls = ''): void {
  const body = $('modal-body');
  body.className = `modal card ${cls}`;
  body.innerHTML = `<button class="icon-btn close" data-act="close" title="Close (Esc)">✕</button>${html}`;
  $('modal').classList.add('on');
}

export function closeModal(): void {
  $('modal').classList.remove('on');
  $('modal-body').dataset.kind = '';
}

export function modalKind(): string {
  return $('modal').classList.contains('on') ? $('modal-body').dataset.kind ?? '' : '';
}

export function helpModal(): void {
  openModal(`
    <h2>How to play</h2>
    <p>Open every tile that isn't a mine. A number tells you how many of the 8 neighbors are mines. Flag the mines you've figured out.</p>
    <div class="help-grid">
      <div><b>Open</b><span>Left click · tap</span></div>
      <div><b>Flag</b><span>Right click · long-press · Space · flag mode 🚩</span></div>
      <div><b>Chord</b><span>Click a number whose flags are all placed to open the rest (or middle click / both buttons)</span></div>
      <div><b>Pan / zoom</b><span>Middle-drag · scroll wheel · drag/pinch on touch · <kbd>0</kbd> to fit</span></div>
      <div><b>Ping</b><span><kbd>Alt</kbd>+click or <kbd>Q</kbd> over a tile</span></div>
      <div><b>Emotes</b><span><kbd>1</kbd>–<kbd>8</kbd></span></div>
      <div><b>Chat</b><span><kbd>Enter</kbd></span></div>
    </div>
    <h3>Modes</h3>
    <ul class="modes-help">
      <li>${MODES.coop.icon} <b>Co-op</b> — everyone shares one board and a pool of lives. Hitting a mine costs a life and stuns you for 2s. The first click is always safe.</li>
      <li>${MODES.race.icon} <b>Race</b> — everyone gets an identical board that starts already opened. Fastest clear wins. Once someone finishes, the rest have 60s. Watch rivals live in the sidebar.</li>
      <li>${MODES.battle.icon} <b>Battle</b> — one shared board. Every tile you open scores a point (cascades too!). Mines cost 10 points and a stun. Flags are private.</li>
    </ul>
    <p class="muted">No-guess boards can always be solved by logic from the starting opening. 3BV is the minimum number of clicks needed to clear a board; 3BV/s measures speed.</p>`, 'wide');
  $('modal-body').dataset.kind = 'help';
}

export function prefsModal(): void {
  const row = (label: string, act: string, on: boolean) => `<div class="opt"><span>${label}</span>${toggle(act, on)}</div>`;
  openModal(`
    <h2>Settings</h2>
    <div class="opt"><span>Theme</span><div class="seg">
      <button class="${prefs.theme === 'night' ? 'on' : ''}" data-act="theme" data-v="night">🌙 Night</button>
      <button class="${prefs.theme === 'classic' ? 'on' : ''}" data-act="theme" data-v="classic">🪟 Classic</button>
      <button class="${prefs.theme === 'mono' ? 'on' : ''}" data-act="theme" data-v="mono">◼ Mono</button>
    </div></div>
    <div class="opt"><span>Volume</span><input type="range" id="vol" min="0" max="1" step="0.05" value="${prefs.volume}"></div>
    ${row('Click a number to chord', 'pref-chord', prefs.chordClick)}
    ${row('Show other players\' cursors', 'pref-cursors', prefs.showCursors)}
    ${row('Tint tiles by who opened them', 'pref-tint', prefs.tint)}`);
  $('modal-body').dataset.kind = 'prefs';
}

export function lbModal(kind: string, diff: string, entries: LbEntry[] | null): void {
  const kinds: [string, string][] = [['solo', '🧍 Solo'], ['coop', '🤝 Co-op'], ['race', '🏁 Race']];
  const seg = (act: string, opts: [string, string][], cur: string) =>
    `<div class="seg">${opts.map(([v, l]) => `<button class="${v === cur ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const rows = entries === null ? '<div class="empty">Loading…</div>' : !entries.length ? '<div class="empty">No times yet — be the first!</div>'
    : `<table class="lb"><thead><tr><th>#</th><th>${kind === 'race' ? 'Winner' : 'Players'}</th><th>Time</th><th>3BV/s</th><th></th></tr></thead><tbody>${entries.map((e, i) => `
      <tr><td>${i + 1}</td><td>${esc(e.names)}</td><td><b>${fmtMs(e.time)}</b></td><td>${(e.bbbv / (e.time / 1000)).toFixed(2)}</td>
      <td>${e.ng ? '<span class="pill" title="No-guess board">NG</span>' : ''} <span class="muted">${new Date(e.at).toLocaleDateString()}</span></td></tr>`).join('')}</tbody></table>`;
  const note = kind === 'race' ? 'Winning times of races with 2+ players.' : 'Clean clears only — no mines hit.';
  openModal(`<h2>Leaderboard</h2>${seg('lb-kind', kinds, kind)}${seg('lb-diff', Object.entries(DIFFS).map(([k, d]) => [k, d.name]), diff)}${rows}<p class="muted small-note">${note}</p>`, 'wide');
  const body = $('modal-body');
  body.dataset.kind = 'lb';
  body.dataset.lbKind = kind;
  body.dataset.lbDiff = diff;
}

export function resultsModal(r: Result): void {
  const isHost = state.you === state.host;
  const mine = r.ranking.find((x) => x.id === state.you);
  let title = '';
  if (r.mode === 'coop') title = r.won ? '🎉 Board cleared!' : '💥 Boom. Game over.';
  else if (r.mode === 'race') title = !r.won ? '💥 Nobody made it' : r.ranking[0]?.id === state.you ? '🏆 You won the race!' : `🏁 ${esc(r.ranking[0].name)} wins!`;
  else title = r.ranking[0]?.id === state.you ? '🏆 You win the battle!' : `⚔️ ${esc(r.ranking[0]?.name ?? '')} wins!`;
  const secs = r.timeMs / 1000;
  const facts: string[] = [`⏱ ${fmtMs(r.timeMs)}`, `3BV ${r.bbbv}`];
  if (r.won && r.mode !== 'battle' && secs > 0) facts.push(`3BV/s ${(r.bbbv / secs).toFixed(2)}`);
  if (mine && mine.clicks && r.mode !== 'battle') facts.push(`Your clicks ${mine.clicks}`);
  const col = r.mode === 'battle' ? 'Score' : 'Time';
  const rows = r.ranking.map((x) => {
    const main = r.mode === 'battle' ? String(x.score) : r.mode === 'race' ? (x.time != null ? fmtMs(x.time) : x.dead ? '💀' : 'DNF') : String(x.revealed);
    const medal = r.mode === 'coop' ? '' : ['🥇', '🥈', '🥉'][x.place - 1] ?? x.place;
    return `<tr class="${x.id === state.you ? 'me' : ''}"><td>${medal}</td><td><span class="dot" style="--c:${x.color}"></span>${esc(x.name)}</td>
      ${r.mode === 'coop' ? '' : `<td><b>${main}</b></td>`}<td>${x.revealed}</td><td>${x.hits ? `💥${x.hits}` : ''}</td><td>${x.clicks}</td></tr>`;
  }).join('');
  const [kind, diff] = (r.lbCategory ?? ':').split(':');
  const lb = r.lbRank ? `<div class="lb-badge">🏆 #${r.lbRank} on the ${DIFFS[diff as keyof typeof DIFFS]?.name ?? ''} ${esc(kind)} leaderboard!</div>` : '';
  openModal(`
    <h2 class="result-title">${title}</h2>
    <div class="facts">${facts.map((f) => `<span>${f}</span>`).join('')}</div>
    ${lb}
    <table class="results"><thead><tr><th></th><th>Player</th>${r.mode === 'coop' ? '' : `<th>${col}</th>`}<th>Opened</th><th>Mines</th><th>Clicks</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="modal-actions">
      ${isHost ? '<button class="btn primary big" data-act="again">↻ Play again</button><button class="btn" data-act="to-lobby">Lobby</button>' : '<span class="muted">Waiting for the host…</span>'}
      <button class="btn" data-act="close">View board</button>
    </div>`, 'wide');
  $('modal-body').dataset.kind = 'results';
}

export function setPressing(on: boolean): void {
  document.body.classList.toggle('pressing', on);
}

