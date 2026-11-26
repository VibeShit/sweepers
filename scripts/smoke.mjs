// End-to-end smoke test against a running `wrangler dev` (default http://127.0.0.1:8787).
// Clients join a room, chat, play a battle round, reconnect with a token, get kicked. Exits non-zero on failure.
// Usage: npm run smoke -- [baseUrl] [mode=battle] [diff=beginner]
const base = process.argv[2] ?? 'http://127.0.0.1:8787';
const mode = process.argv[3] ?? 'battle';
const diff = process.argv[4] ?? 'beginner';
const wsBase = base.replace(/^http/, 'ws');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const expect = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) fails.push(msg);
};

const { code } = await (await fetch(`${base}/api/new`)).json();
console.log('room', code);

function client(name, token) {
  const ws = new WebSocket(`${wsBase}/api/room/${code}/ws`);
  const c = { ws, name, you: 0, token: '', counts: {}, room: null, game: null, boards: new Map(), errors: [], result: null, chats: [], closed: null };
  c.send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', name, token }));
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    c.counts[m.t] = (c.counts[m.t] ?? 0) + 1;
    if (m.t === 'welcome') Object.assign(c, { you: m.you, token: m.token });
    if (m.t === 'room') c.room = m;
    if (m.t === 'game') {
      c.game = m.game;
      c.boards = new Map(m.game.boards.map((b) => [b.b, b.cells]));
    }
    if (m.t === 'cells') for (let k = 0; k < m.c.length; k += 3) c.boards.get(m.b)[m.c[k]] = m.c[k + 1];
    if (m.t === 'end') c.result = m.result;
    if (m.t === 'chat') c.chats.push(m.text);
    if (m.t === 'error') c.errors.push(m.text);
  };
  ws.onclose = (ev) => (c.closed = ev.code);
  return c;
}

const a = client('Alice');
await sleep(400);
const b = client('Bob');
await sleep(600);
expect(a.you && b.you && a.you !== b.you, 'both clients welcomed with distinct ids');
expect(a.room?.host === a.you, 'first player is host');
expect(a.room?.players.length === 2, 'room lists 2 players');

b.send({ t: 'chat', text: 'hello <b>there</b>' });
b.send({ t: 'set', settings: { mode: 'race' } });
await sleep(300);
expect(a.chats.includes('hello <b>there</b>'), 'chat relayed (raw text, client escapes)');
expect(a.room.settings.mode === 'coop', 'non-host cannot change settings');

a.send({ t: 'set', settings: { mode, diff, noGuess: true } });
await sleep(200);
a.send({ t: 'start' });
await sleep(400);
expect(!!a.game && !!b.game, 'game view sent to both');
if (mode === 'race') expect(a.game.boards.length === 1 && a.game.boards[0].b === a.you, 'racers only receive their own board');
const bid = (c) => (mode === 'race' ? c.you : 0);
// spam random opens/flags until the round ends
const deadline = Date.now() + 60_000;
while (!a.result && Date.now() < deadline) {
  for (const c of [a, b]) {
    const cells = c.boards.get(bid(c));
    if (!cells) continue;
    const hidden = cells.map((v, i) => (v === -1 ? i : -1)).filter((i) => i >= 0);
    if (!hidden.length) continue;
    const i = hidden[Math.floor(Math.random() * hidden.length)];
    const w = c.game.w;
    c.send({ t: Math.random() < 0.1 ? 'flag' : 'open', x: i % w, y: Math.floor(i / w) });
    c.send({ t: 'cur', b: bid(c), x: i % w, y: Math.floor(i / w) });
  }
  await sleep(40);
}
expect(!!a.result && !!b.result, `round ended (${a.result ? `${a.result.ranking.map((r) => r.name + ':' + r.score).join(' ')}` : 'timeout'})`);
expect((a.counts.cells ?? 0) > 0, `cells deltas received (${a.counts.cells})`);
expect((a.counts.cursors ?? 0) > 0, `cursor batches received (${a.counts.cursors})`);
// junk must not crash the room
for (const junk of ['{', '[]', 'null', JSON.stringify({ t: 'open', x: -1, y: 1e9 }), JSON.stringify({ t: 'set', settings: { diff: 'constructor' } }), JSON.stringify({ t: 'emote', e: 99 })]) a.ws.send(junk);

// reconnect with token keeps identity
const bobId = b.you, bobToken = b.token;
b.ws.close();
await sleep(400);
const b2 = client('Bob', bobToken);
await sleep(600);
expect(b2.you === bobId, 'reconnect with token restores the same player');
expect(!!b2.game && !!b2.result, 'reconnect during "over" gets game + result');

// rematch, back to lobby, kick
a.send({ t: 'start' });
await sleep(400);
expect(a.room.phase !== 'over' && a.room.phase !== 'lobby', `rematch started (${a.room.phase})`);
a.send({ t: 'lobby' });
await sleep(300);
expect(a.room.phase === 'lobby', 'host returned to lobby');
a.send({ t: 'kick', id: bobId });
await sleep(400);
expect(b2.closed === 4002, `kicked socket closed with 4002 (${b2.closed})`);
expect(a.room.players.length === 1, 'kicked player removed');

const lb = await fetch(`${base}/api/leaderboard?kind=solo&diff=beginner`);
expect(lb.ok, 'leaderboard endpoint');
const bad = await fetch(`${base}/api/leaderboard?kind=__proto__&diff=beginner`);
expect(bad.status === 400, 'leaderboard rejects bad category');
const rooms = await fetch(`${base}/api/rooms`);
expect(rooms.ok, 'rooms endpoint');

a.ws.close();
console.log(fails.length ? `${fails.length} FAILED` : 'smoke ok');
process.exit(fails.length ? 1 : 0);
