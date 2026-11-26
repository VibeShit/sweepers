# Sweepers — agent guide

Classic multiplayer minesweeper on Cloudflare Workers + Durable Objects. This repo is maintained by AI agents; this file is the source of truth for how to work in it. `CLAUDE.md` is a symlink to this file.

## Commands

The dev shell comes from `flake.nix` (`nix develop`, or prefix commands with `nix shell nixpkgs#nodejs_22 -c`).

| Command | What it does |
| --- | --- |
| `npm run dev` | `wrangler dev` on :8787. Rebuilds the client on changes to `src/client` / `src/shared`. |
| `npm run check` | Typecheck server (`tsconfig.json`) and client (`src/client/tsconfig.json`). Must pass before committing. |
| `npm run sim -- [rounds] [players]` | Headless bots play every mode × difficulty against the pure `Game` class and check board invariants. Must print `all rounds ok`. |
| `npm run smoke -- [baseUrl] [mode] [diff]` | End-to-end WebSocket test against a running dev server: join, chat, permissions, a full round, junk input, token reconnect, rematch, lobby, kick, HTTP APIs. |
| `npm run build` | Bundle the client to `public/app.js` (gitignored; wrangler's build step runs this). |
| `npm run deploy` | Deploy to Cloudflare. |

After changing `wrangler.jsonc`, run `npm run types` to regenerate `worker-configuration.d.ts` (it needs `src/client/main.ts` to exist because the custom build runs first).

## Verifying changes

1. `npm run check`
2. `npm run sim` for any server/game-logic change.
3. With `npm run dev` running: `npm run smoke -- http://127.0.0.1:8787 battle beginner` (also try `race` / `coop`).
4. For visual/UI changes, screenshot with headless Chromium + `puppeteer-core` (keep the driver outside the repo, e.g. `/tmp`). Gotchas: call `page.bringToFront()` before interacting with or screenshotting a page when several are open (background tabs stall); set prefs before load with `evaluateOnNewDocument(() => localStorage.setItem('sw:prefs', '{"theme":"classic","volume":0}'))`.
   - `/?auto=1&name=Bot&mode=race&diff=expert` creates a private room and starts a solo round.
   - Mouse panning is a middle-button drag (left-drag only moves the press highlight); touch pans with one finger.
   - `window.__sw` exposes `{ state, view, send, fx }`. `view.toScreen(x, y)` gives the CSS-pixel center of a cell relative to the `#board` canvas; `send({ t: 'open', x, y })` acts directly.
   - A deduction bot that reads `__sw.state` and plays perfectly on no-guess boards is easy to write (single-cell + subset rules); use it to reach win screens.

## Architecture

```
src/shared/        Used by both sides. Keep free of DOM and Cloudflare APIs.
  constants.ts     Settings type, difficulties, modes, limits, timers, colors, emotes, CELL wire values.
  protocol.ts      Every client<->server message type. JSON over WebSocket.
  rng.ts           Seeded PRNG.
src/server/
  index.ts         Worker entry: /api/new, /api/rooms, /api/leaderboard?kind=&diff=, /api/room/:code/ws. Everything else = static assets.
  room.ts          GameRoom DO (one per room code). Owns sockets, per-socket rate limit, 80ms loop (cursor batching,
                   countdown, race deadline), flushes Game output, closes sockets of kicked players.
  registry.ts      Registry DO: public rooms list (RPC update/list).
  leaderboard.ts   Leaderboard DO: top 25 times per "kind:diff" (kind = solo|coop|race). Only GameRoom submits (RPC).
  game/            Pure simulation (no Cloudflare APIs, no Date.now) — runs in Node for scripts/sim.
    game.ts        Game class: players (tokens, host, spectators), settings, rounds/phases, open/flag/chord,
                   lives/stun/penalties/scores, ranking, leaderboard records.
    board.ts       Board: mine layout, numbers, view state, opener per cell, shared flags, flood fill, chord, 3BV.
    solver.ts      Logic solver (single-cell, pairwise overlap, global count) used for no-guess generation.
src/client/        Vanilla TS + Canvas 2D, bundled by esbuild into public/app.js.
  main.ts          Routing (/ and /r/CODE), server message handling, pointer/touch/keyboard input, DOM click
                   delegation (data-act), render loop.
  state.ts         Client mirror of server state + per-cell reveal animation times.
  render.ts        BoardCanvas (camera, cached tile sprites per theme/size, cursors, fx) and race mini boards. Themes.
  ui.ts            DOM rendering: home, lobby, HUD, sidebar, chat, toasts, modals (help, settings, leaderboard, results).
  fx.ts            Particles, floating text, rings, confetti, shake.
  audio.ts         WebAudio-synthesized sound effects (no audio files).
  net.ts           WebSocket with reconnect; token per tab+room in sessionStorage.
  prefs.ts         localStorage prefs (name, color, theme, volume, toggles) and personal stats.
public/            index.html (static skeleton), style.css (+ built app.js).
scripts/           build-client.mjs, sim.ts/sim.mjs, smoke.mjs.
```

## Game rules in one screen

- Modes: **coop** (one shared board, shared lives `settings.lives` (presets 1/3/5/∞ or custom up to `LIVES_MAX`; 0 = unlimited); first click generates the board so it is always an opening), **race** (identical boards per player, pre-opened start cell, 3s countdown; `raceRule` death = out, penalty = +10s; after the first finisher the rest get `RACE_GRACE_MS`), **battle** (one shared board, pre-opened start, +1 per safe cell opened incl. cascades, mine = `BATTLE_MINE_POINTS` + stun, flags private per player).
- Race boards share one layout, so a racer still running must never see another board (or its booms): `Game.seesBoard` filters `view()`, and board messages go through `Game.emitBoard`. Racers get the full view once they finish or die, everyone at round end. The sidebar uses `PlayerStats.progress` for hidden boards. If all running racers disconnect, `deadline` drops to `RACE_AWAY_MS` (restored to `graceDeadline` on reconnect).
- Hitting a mine you survive stuns you for `STUN_MS`; the cell becomes `CELL.BOOM` which counts as a known mine for chords/counters.
- `flag` messages carry the desired state (`on`), so two players flagging the same cell at once don't cancel out.
- Flags block opening for whoever placed them (coop/race: anyone's flag on the shared/own board blocks; battle: only your own). Flood fill ignores and clears flags.
- No-guess generation retries random layouts until `solver.solvable` passes, within `NOGUESS_WORK` (attempts × cells). `Date.now()` does not advance during CPU work on Workers, so budgets must be work-based, not time-based.
- End of round: mines are revealed (`CELL.MINE`), wrong flags marked (`CELL.WRONG_FLAG`), `Result` with ranking is broadcast; preset-difficulty wins go to the leaderboard (coop with 1 player = `solo`, and only clean clears with no mine hit; race only with ≥2 players).
- Browsers report a second mouse button pressed/released while another is held as `pointermove`, not `pointerdown`/`pointerup` — two-button chording is detected there (`main.ts`).
- Late joiners: coop/battle join the running round; race joiners spectate until the next round. More than `MAX_PLAYERS` active → spectator.

## Conventions

- Server is authoritative. Clients send intents only (`open`, `flag`, `chord`, `cur`, ...). Validate everything: coordinates via `Game.validXY`, ids with `Object.hasOwn(TABLE, id)`, enums by explicit comparison. Never send the mine layout to clients.
- Game time is `Game.now` (ms). `GameRoom` sets it before every `handle`/`join`/`leave`/`tick`. Never call `Date.now()` inside `game/`.
- Output goes through `Game.emit(msg, to?)`; call `game.dirty()` when anything in `PlayerInfo`/settings/phase changes — one `room` message is flushed per drain. Per-recipient data (battle flags) must use `emit(..., playerId)`.
- Cell deltas are flat `[index, value, openerId, ...]` triples. The first index of a delta is treated by the client as the ripple origin for the reveal animation.
- New client actions: add a `data-act="name"` button in `ui.ts`/`index.html` and a `case` in the click switch in `main.ts`.
- New settings: add to `Settings` + `DEFAULT_SETTINGS`, validate in `Game.applySettings`, render in `ui.ts#settingsHtml`, label in `settingsLabel`.
- Themes: `night`, `classic`, `mono` (black, Geist, flat outlined tiles). A theme = CSS variables under `:root[data-theme='…']` + overrides in style.css, an entry in `render.ts#THEMES`, and a button in `ui.ts#prefsModal`.
- Style: 2-space indent, single quotes, semicolons, no frameworks, no new dependencies without a strong reason. Colors in CSS are variables per theme (`:root` / `[data-theme='classic']`); canvas colors are in `render.ts#THEMES`.
- Commit in small, focused steps with a descriptive message.
