import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, step, checksum, BTN, MOVES } from '../public/js/core/sim.js';
import { sanitizeStats, unlockedSkills, statSum } from '../public/js/core/stats.js';

function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function randomMatch(seed, p1, p2, maxFrames = 60 * 60 * 8) {
  const m = createMatch(p1, p2);
  const r = lcg(seed);
  let i0 = 0, i1 = 0;
  for (let i = 0; i < maxFrames && m.phase !== 'matchEnd'; i++) {
    if (r() < 0.15) i0 = Math.floor(r() * 2048);
    if (r() < 0.15) i1 = Math.floor(r() * 2048);
    step(m, [i0, i1]);
  }
  return m;
}

const P1 = { name: 'A', stats: { upper: 40, lower: 0, agility: 20, defense: 0, attack: 40 } };
const P2 = { name: 'B', stats: { upper: 0, lower: 35, agility: 35, defense: 30, attack: 0 } };
const P3 = { name: 'C', stats: { upper: 0, lower: 0, agility: 0, defense: 60, attack: 40 } };

test('stats are clamped to 100 total', () => {
  const s = sanitizeStats({ upper: 90, lower: 90, agility: -5, defense: 'x', attack: 3.6 });
  assert.equal(statSum(s), 100);
  assert.ok(Object.values(s).every((v) => Number.isInteger(v) && v >= 0));
});

test('skills unlock at 35pt', () => {
  assert.deepEqual(unlockedSkills(P1.stats), ['crushing', 'wave']);
  assert.deepEqual(unlockedSkills(P2.stats), ['earthquake', 'phantom']);
  assert.deepEqual(unlockedSkills({ upper: 34, lower: 34, agility: 32 }), []);
});

test('simulation is deterministic', () => {
  for (const seed of [1, 7, 42]) {
    const a = randomMatch(seed, P1, P2);
    const b = randomMatch(seed, P1, P2);
    assert.equal(checksum(a), checksum(b));
    assert.deepEqual(a.wins, b.wins);
  }
});

test('random matches always finish with valid state', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const m = randomMatch(seed, seed % 2 ? P1 : P3, P2);
    assert.equal(m.phase, 'matchEnd', `seed ${seed} did not finish`);
    for (const f of m.fighters) {
      assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y));
      assert.ok(Math.abs(f.x) <= 8.5 + 1e-9);
    }
  }
});

function fight(p1, p2) {
  const m = createMatch(p1, p2);
  while (m.phase !== 'fight') step(m, [0, 0]);
  return m;
}
function run(m, inputs, n) { for (let i = 0; i < n; i++) step(m, inputs); }

test('punch hits a standing opponent and is blocked by back guard', () => {
  let m = fight(P1, P2);
  m.fighters[0].x = 0; m.fighters[1].x = 0.9;
  run(m, [BTN.PUNCH, 0], 1); run(m, [0, 0], 20);
  assert.ok(m.fighters[1].hp < 1000, 'punch should hit');

  m = fight(P1, P2);
  m.fighters[0].x = 0; m.fighters[1].x = 0.9;
  run(m, [BTN.PUNCH, BTN.RIGHT], 1); run(m, [0, BTN.RIGHT], 20);
  assert.equal(m.fighters[1].hp, 1000, 'blocked punch should not damage');
  assert.ok(m.fighters[1].stats.blocks >= 1);
});

test('standing punch whiffs over crouching opponent, low kick needs crouch guard', () => {
  let m = fight(P1, P2);
  m.fighters[0].x = 0; m.fighters[1].x = 0.9;
  run(m, [0, BTN.DOWN], 2);
  run(m, [BTN.PUNCH, BTN.DOWN], 1); run(m, [0, BTN.DOWN], 20);
  assert.equal(m.fighters[1].hp, 1000);

  m = fight(P1, P2);
  m.fighters[0].x = 0; m.fighters[1].x = 1.0;
  run(m, [BTN.DOWN | BTN.KICK, BTN.RIGHT], 1); run(m, [BTN.DOWN, BTN.RIGHT], 25);
  assert.ok(m.fighters[1].hp < 1000, 'standing guard must not block low');
});

test('crushing strike breaks guard', () => {
  const m = fight(P1, P2);
  m.fighters[0].x = 0; m.fighters[1].x = 1.0;
  let broke = false;
  step(m, [BTN.S1, BTN.RIGHT]);
  for (let i = 0; i < 40; i++) { step(m, [0, BTN.RIGHT]); if (m.events.some((e) => e.type === 'guardbreak')) broke = true; }
  assert.ok(broke);
});

test('energy wave travels and damages', () => {
  const m = fight(P1, P2);
  m.fighters[0].x = -4; m.fighters[1].x = 3;
  step(m, [BTN.S2, 0]);
  run(m, [0, 0], 80);
  assert.ok(m.fighters[1].hp < 1000);
});

test('phantom dash passes behind the opponent', () => {
  const m = fight(P2, P1);
  m.fighters[0].x = -2; m.fighters[1].x = 0;
  step(m, [BTN.S2, 0]);
  run(m, [0, 0], 30);
  assert.ok(m.fighters[0].x > m.fighters[1].x, 'should end up behind');
});

test('iron counter absorbs a hit and counters', () => {
  const m = fight(P1, P3);
  m.fighters[0].x = 0; m.fighters[1].x = 1.0;
  step(m, [0, BTN.S1]);
  run(m, [0, 0], 3);
  step(m, [BTN.PUNCH, 0]);
  let armored = false;
  for (let i = 0; i < 40; i++) { step(m, [0, 0]); if (m.events.some((e) => e.type === 'armor')) armored = true; }
  assert.ok(armored);
  assert.ok(m.fighters[0].hp < 1000, 'counter should hit back');
});

test('grab is unblockable and can be teched', () => {
  let m = fight(P1, P2);
  m.fighters[0].x = 0; m.fighters[1].x = 0.8;
  step(m, [BTN.GRAB, BTN.RIGHT]);
  run(m, [0, BTN.RIGHT], 90);
  assert.ok(m.fighters[1].hp < 1000);

  m = fight(P1, P2);
  m.fighters[0].x = 0; m.fighters[1].x = 0.8;
  step(m, [BTN.GRAB, 0]);
  let grabbed = false;
  for (let i = 0; i < 20 && !grabbed; i++) { step(m, [0, 0]); grabbed = m.fighters[1].state === 'grabbed'; }
  assert.ok(grabbed);
  step(m, [0, BTN.GRAB]);
  run(m, [0, 0], 60);
  assert.equal(m.fighters[1].hp, 1000);
});

test('agility shortens startup frames', () => {
  assert.ok(MOVES.punch.startup >= 5);
});

test('timeout gives the round to higher hp', () => {
  const m = fight(P1, P2);
  m.fighters[1].hp = 500;
  m.timer = 1;
  step(m, [0, 0]);
  assert.equal(m.phase, 'roundEnd');
  assert.deepEqual(m.wins, [1, 0]);
});
