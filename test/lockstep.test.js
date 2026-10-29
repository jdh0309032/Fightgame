import test from 'node:test';
import assert from 'node:assert/strict';
import { LockstepSession } from '../public/js/net.js';
import { createMatch, step, checksum } from '../public/js/core/sim.js';
import { SmartBot } from '../public/js/core/ai.js';

// 지연·순서 섞임 없는(TCP) 가짜 네트워크
class FakeNet {
  constructor() { this.handlers = {}; this.peer = null; this.queue = []; this.now = 0; }
  on(t, fn) { this.handlers[t] = fn; }
  send(msg) { if (msg.t === 'ping') return; this.peer.queue.push({ at: this.now + 1 + Math.floor(Math.random() * 6), msg: structuredClone(msg) }); }
  deliver(now) {
    this.now = now;
    let last = -1;
    while (this.queue.length && this.queue[0].at <= now) {
      const { msg } = this.queue.shift();
      last = msg;
      this.handlers[msg.t]?.(msg);
    }
    return last;
  }
}

test('lockstep keeps both peers in sync under jittery latency', () => {
  const P = [
    { name: 'A', stats: { upper: 40, lower: 0, agility: 20, defense: 0, attack: 40 } },
    { name: 'B', stats: { upper: 0, lower: 35, agility: 35, defense: 30, attack: 0 } },
  ];
  const na = new FakeNet(), nb = new FakeNet();
  na.peer = nb; nb.peer = na;
  const sa = new LockstepSession(na, 0, 4), sb = new LockstepSession(nb, 1, 4);
  const ma = createMatch(...P), mb = createMatch(...P);
  // 각 피어는 자기 쪽 봇만 자신의 화면 상태로 조종 (실제 플레이와 동일)
  const ba = new SmartBot(0, 'hard', 3), bb = new SmartBot(1, 'hard', 9);
  for (let t = 0; t < 60 * 60 * 3; t++) {
    na.deliver(t); nb.deliver(t);
    // B는 가끔 프레임이 밀린다
    for (const pair of sa.tick(ba.think(ma))) { step(ma, pair); if (ma.frame % 60 === 0) sa.reportChecksum(ma.frame, checksum(ma)); }
    if (t % 7 !== 3) for (const pair of sb.tick(bb.think(mb))) { step(mb, pair); if (mb.frame % 60 === 0) sb.reportChecksum(mb.frame, checksum(mb)); }
    if (ma.phase === 'matchEnd' && mb.phase === 'matchEnd') break;
  }
  // 남은 프레임 따라잡기
  for (let t = 1e6; t < 1e6 + 600 && ma.frame !== mb.frame; t++) {
    na.deliver(t); nb.deliver(t);
    for (const pair of sa.tick(0)) step(ma, pair);
    for (const pair of sb.tick(0)) step(mb, pair);
  }
  sa.dispose(); sb.dispose();
  const f = Math.min(ma.frame, mb.frame);
  assert.ok(f > 1000, `progressed only ${f} frames`);
  assert.equal(sa.desync, false);
  assert.equal(sb.desync, false);
  if (ma.frame === mb.frame) assert.equal(checksum(ma), checksum(mb));
});
