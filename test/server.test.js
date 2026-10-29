import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const PORT = 18000 + Math.floor(Math.random() * 1000);

function client() {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    const i = waiters.findIndex((w) => w.t === m.t);
    if (i >= 0) waiters.splice(i, 1)[0].res(m); else inbox.push(m);
  });
  return {
    ws,
    open: () => new Promise((r) => ws.on('open', r)),
    send: (m) => ws.send(JSON.stringify(m)),
    wait: (t) => new Promise((res) => {
      const i = inbox.findIndex((m) => m.t === t);
      if (i >= 0) res(inbox.splice(i, 1)[0]); else waiters.push({ t, res });
    }),
  };
}

test('server: custom room, quick match and input relay', async (t) => {
  const srv = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => srv.kill());
  await new Promise((r) => srv.stdout.on('data', (d) => { if (String(d).includes('running')) r(); }));

  const a = client(), b = client();
  await Promise.all([a.open(), b.open()]);
  a.send({ t: 'hello', profile: { name: 'Alice<script>', stats: { upper: 999, lower: 50 } }, rating: 1200 });
  b.send({ t: 'hello', profile: { name: 'Bob', stats: { agility: 40 } }, rating: 1100 });
  await a.wait('welcome'); await b.wait('welcome');

  a.send({ t: 'createRoom' });
  const { code } = await a.wait('roomCreated');
  assert.match(code, /^[A-Z0-9]{5}$/);
  b.send({ t: 'joinRoom', code });
  const [ma, mb] = await Promise.all([a.wait('match'), b.wait('match')]);
  assert.equal(ma.side, 0); assert.equal(mb.side, 1);
  assert.equal(mb.opp.name, 'Alicescript');
  const sum = Object.values(mb.opp.stats).reduce((x, y) => x + y, 0);
  assert.ok(sum <= 100, 'server must sanitize stats');

  a.send({ t: 'i', f: 4, b: 16 });
  const relayed = await b.wait('i');
  assert.deepEqual([relayed.f, relayed.b], [4, 16]);

  b.ws.close();
  await a.wait('oppLeft');

  // 퀵 매치
  const c = client(), d = client();
  await Promise.all([c.open(), d.open()]);
  c.send({ t: 'hello', profile: { name: 'C' }, rating: 1000 });
  d.send({ t: 'hello', profile: { name: 'D' }, rating: 1050 });
  await c.wait('welcome'); await d.wait('welcome');
  c.send({ t: 'queue' }); d.send({ t: 'queue' });
  const [mc, md] = await Promise.all([c.wait('match'), d.wait('match')]);
  assert.notEqual(mc.side, md.side);
  for (const x of [a, c, d]) x.ws.close();
});
