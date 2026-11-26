# Sweepers

Classic minesweeper — with friends. Runs on Cloudflare Workers + Durable Objects. Play it at https://sweepers.vibeshit.workers.dev

- **Co-op** — one board, shared lives, live cursors. Clear it together.
- **Race** — everyone gets the same board. First to clear it wins; watch your rivals' boards live.
- **Battle** — one board, every tile you open scores. Mines cost points.
- Beginner / Intermediate / Expert / Huge / custom boards, optional **no-guess** generation.
- Chording, flags, pings, emotes, chat, spectators, host controls, rematch.
- Global leaderboards (solo, co-op, race) with server-measured times, 3BV and 3BV/s.
- Night and Classic themes, touch controls (tap, long-press, flag mode, pinch zoom), synthesized sound.
- No image or audio assets — everything is drawn and synthesized in code.

## Run locally

```sh
nix develop        # or: nix shell nixpkgs#nodejs_22
npm install
npm run dev        # http://localhost:8787
```

## Deploy

```sh
npx wrangler login
npm run deploy
```

See [AGENTS.md](AGENTS.md) for architecture and contribution workflow.

## License

[MIT](LICENSE)
