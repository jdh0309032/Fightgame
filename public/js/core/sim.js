// 결정론적 1v1 전투 시뮬레이션 (60fps 고정 스텝, 난수 없음)
// 온라인 락스텝 동기화를 위해 동일 입력 → 동일 결과를 보장해야 하므로
// 이 파일에서는 Math.random / 시간 / 삼각함수를 사용하지 않는다.

import { deriveCombat, SKILLS } from './stats.js';

export const FPS = 60;
export const ROUND_FRAMES = 99 * FPS;
export const WINS_NEEDED = 2;
export const MAX_ROUNDS = 5;
export const STAGE_HALF = 8.5;

export const BTN = {
  LEFT: 1, RIGHT: 2, UP: 4, DOWN: 8,
  PUNCH: 16, KICK: 32, GRAB: 64,
  S1: 128, S2: 256, S3: 512,
  DASH: 1024,
};
const SKILL_BTNS = [BTN.S1, BTN.S2, BTN.S3];
const ATTACK_BTNS = BTN.PUNCH | BTN.KICK | BTN.GRAB | BTN.S1 | BTN.S2 | BTN.S3;

const GRAVITY = 0.012;
const BODY_HALF = 0.36;
const STAND_H = 1.9;
const CROUCH_H = 1.15;
const DOUBLE_TAP = 12;
const BUFFER = 6;

const INTRO_FRAMES = 100;
const ROUND_END_FRAMES = 170;

// ── 기술 데이터 ─────────────────────────────────────────────
// reach: 전방 판정 [시작, 끝], h: 높이 [하, 상], level: high(서서 가드)/mid(모든 가드)/low(앉아 가드)
export const MOVES = {
  punch:  { kind: 'punch', startup: 5,  active: 3, recovery: 11, dmg: 45, reach: [0.2, 1.15], h: [1.2, 1.75], level: 'high', hitstun: 17, blockstun: 10, push: 0.13, cancel: ['kick', 'skill'] },
  kick:   { kind: 'kick',  startup: 8,  active: 4, recovery: 15, dmg: 60, reach: [0.2, 1.45], h: [0.6, 1.3],  level: 'mid',  hitstun: 19, blockstun: 12, push: 0.17, cancel: ['skill'] },
  cpunch: { kind: 'punch', startup: 4,  active: 3, recovery: 9,  dmg: 30, reach: [0.2, 1.05], h: [0.6, 1.1],  level: 'mid',  hitstun: 15, blockstun: 9,  push: 0.10, cancel: ['ckick', 'skill'], crouch: true },
  ckick:  { kind: 'kick',  startup: 9,  active: 4, recovery: 18, dmg: 50, reach: [0.2, 1.55], h: [0.0, 0.45], level: 'low',  hitstun: 18, blockstun: 12, push: 0.15, cancel: ['skill'], crouch: true },
  jpunch: { kind: 'punch', startup: 5,  active: 6, recovery: 6,  dmg: 50, reach: [0.1, 1.0],  h: [0.3, 1.2],  level: 'high', hitstun: 18, blockstun: 11, push: 0.10, air: true },
  jkick:  { kind: 'kick',  startup: 7,  active: 8, recovery: 6,  dmg: 62, reach: [0.1, 1.25], h: [-0.1, 0.9], level: 'high', hitstun: 19, blockstun: 12, push: 0.12, air: true },
  grab:   { kind: 'grab',  startup: 6,  active: 3, recovery: 26, dmg: 95, reach: [0.2, 0.95], h: [0.4, 1.6],  level: 'grab' },
  // 스탯 해금 특수기
  crushing:   { kind: 'punch', skill: true, startup: 20, active: 4, recovery: 20, dmg: 130, reach: [0.2, 1.5], h: [0.8, 1.8], level: 'mid', hitstun: 30, blockstun: 20, push: 0.3, guardBreak: true, knockdown: true, lunge: 0.06 },
  earthquake: { kind: 'kick',  skill: true, startup: 16, active: 2, recovery: 22, projectile: 'quake' },
  phantom:    { kind: 'move',  skill: true, startup: 4,  active: 16, recovery: 8 },
  iron:       { kind: 'armor', skill: true, startup: 3,  active: 50, recovery: 14 },
  ironStrike: { kind: 'punch', startup: 3,  active: 4, recovery: 16, dmg: 110, reach: [0.1, 1.4], h: [0.6, 1.8], level: 'mid', hitstun: 26, blockstun: 16, push: 0.28, knockdown: true },
  wave:       { kind: 'shot',  skill: true, startup: 14, active: 2, recovery: 20, projectile: 'wave' },
};

const PROJECTILES = {
  wave:  { speed: 0.19, life: 90, dmg: 80, h: [0.95, 1.65], halfW: 0.35, level: 'mid',  hitstun: 22, blockstun: 16, push: 0.18 },
  quake: { speed: 0.15, life: 60, dmg: 85, h: [0.0, 0.55],  halfW: 0.45, level: 'low',  hitstun: 24, blockstun: 16, push: 0.2, knockdown: true, grow: 0.012 },
};

// ── 생성 ─────────────────────────────────────────────────────
export function createFighter(id, profile) {
  const c = deriveCombat(profile.stats);
  return {
    id,
    name: String(profile.name || `P${id + 1}`).slice(0, 12),
    c,
    hp: c.maxHp,
    x: id === 0 ? -2.2 : 2.2,
    y: 0, vx: 0, vy: 0,
    facing: id === 0 ? 1 : -1,
    state: 'idle', sf: 0,
    move: null, moveHit: false, moveConnected: false, airAttackUsed: false,
    stun: 0, crouch: false, walk: 0,
    armor: 0, invuln: 0,
    cooldowns: Object.fromEntries(c.skills.map((s) => [s, 0])),
    prev: 0, buffer: 0, bufferT: 0,
    tapDir: 0, tapT: 0,
    combo: 0, comboDmg: 0,
    grabPartner: -1, techWindow: 0,
    flash: 0, lastHitLevel: null,
    stats: { hits: 0, blocks: 0, damage: 0 },
  };
}

export function createMatch(p1, p2) {
  const m = {
    frame: 0,
    round: 1,
    wins: [0, 0],
    timer: ROUND_FRAMES,
    phase: 'intro',
    phaseT: INTRO_FRAMES,
    roundWinner: null,
    winner: null,
    roundResults: [],
    fighters: [createFighter(0, p1), createFighter(1, p2)],
    profiles: [p1, p2],
    projectiles: [],
    events: [],
    hitstop: 0,
  };
  return m;
}

function resetRound(m) {
  m.fighters = [createFighter(0, m.profiles[0]), createFighter(1, m.profiles[1])];
  m.projectiles = [];
  m.timer = ROUND_FRAMES;
  m.phase = 'intro';
  m.phaseT = INTRO_FRAMES;
  m.roundWinner = null;
  m.hitstop = 0;
}

// ── 헬퍼 ─────────────────────────────────────────────────────
const sc = (n, mul) => Math.max(2, Math.round(n * mul));

export function moveFrames(f, id) {
  const mv = MOVES[id];
  const mul = f.c.frameMul;
  return {
    startup: sc(mv.startup, mul),
    active: mv.active,
    recovery: sc(mv.recovery, mul),
  };
}

export function movePhase(f) {
  if (!f.move) return null;
  const fr = moveFrames(f, f.move);
  const t = f.sf - 1;
  if (t < fr.startup) return 'startup';
  if (t < fr.startup + fr.active) return 'active';
  if (t < fr.startup + fr.active + fr.recovery) return 'recovery';
  return 'done';
}

function setState(f, state) {
  f.state = state;
  f.sf = 0;
  if (state !== 'attack') { f.move = null; f.phasing = false; }
}

function hurtHeight(f) {
  if (f.state === 'knockdown' || f.state === 'ko') return 0.6;
  if (f.crouch || (f.move && MOVES[f.move].crouch)) return CROUCH_H;
  return STAND_H;
}

export function isActionable(f) {
  return f.state === 'idle';
}

function isAirborne(f) {
  return f.y > 0.001 || f.state === 'air';
}

function relDirs(f, inp) {
  const fwdBit = f.facing === 1 ? BTN.RIGHT : BTN.LEFT;
  const backBit = f.facing === 1 ? BTN.LEFT : BTN.RIGHT;
  return { fwd: (inp & fwdBit) !== 0, back: (inp & backBit) !== 0 };
}

function emit(m, ev) {
  m.events.push(ev);
}

function skillForSlot(f, slot) {
  return f.c.skills[slot] || null;
}

function startMove(m, f, id) {
  setState(f, 'attack');
  f.move = id;
  f.moveHit = false;
  f.moveConnected = false;
  f.walk = 0;
  const mv = MOVES[id];
  if (!mv.air) { f.vx = 0; }
  if (mv.crouch) f.crouch = true; else if (!mv.air) f.crouch = false;
  if (mv.skill) {
    f.cooldowns[id] = SKILLS[id].cooldown;
    emit(m, { type: 'skill', who: f.id, skill: id, x: f.x, y: f.y + 1.2 });
  }
  if (id === 'iron') f.armor = moveFrames(f, id).startup + MOVES.iron.active;
  if (id === 'phantom') f.invuln = 24;
}

/** 버튼 입력 → 시작할 기술 ID (없으면 null) */
function chooseMove(f, pressed, inp, airborne) {
  for (let i = 0; i < 3; i++) {
    if (pressed & SKILL_BTNS[i]) {
      const sk = skillForSlot(f, i);
      if (sk && f.cooldowns[sk] <= 0 && !airborne) return sk;
    }
  }
  const down = (inp & BTN.DOWN) !== 0;
  if (airborne) {
    if (f.airAttackUsed) return null;
    if (pressed & BTN.KICK) return 'jkick';
    if (pressed & BTN.PUNCH) return 'jpunch';
    return null;
  }
  if (pressed & BTN.GRAB) return 'grab';
  if (pressed & BTN.KICK) return down ? 'ckick' : 'kick';
  if (pressed & BTN.PUNCH) return down ? 'cpunch' : 'punch';
  return null;
}

// ── 개별 파이터 입력/상태 처리 ───────────────────────────────
function stepFighter(m, f, o, inp) {
  const pressed = inp & ~f.prev;
  f.prev = inp;
  if (pressed & ATTACK_BTNS) { f.buffer = pressed & ATTACK_BTNS; f.bufferT = BUFFER; }
  else if (f.bufferT > 0 && --f.bufferT === 0) f.buffer = 0;
  const atk = (pressed & ATTACK_BTNS) || f.buffer;

  // 대시 입력: 연타 또는 DASH 버튼 + 방향
  let dashReq = 0;
  const dirPress = pressed & (BTN.LEFT | BTN.RIGHT);
  if (dirPress) {
    const d = dirPress & BTN.RIGHT ? 1 : -1;
    if (f.tapT > 0 && f.tapDir === d) { dashReq = d; f.tapT = 0; }
    else { f.tapDir = d; f.tapT = DOUBLE_TAP; }
  } else if (f.tapT > 0) f.tapT--;
  if ((inp & BTN.DASH) && (pressed & (BTN.DASH | BTN.LEFT | BTN.RIGHT))) {
    if (inp & BTN.RIGHT) dashReq = 1; else if (inp & BTN.LEFT) dashReq = -1;
  }

  for (const k in f.cooldowns) if (f.cooldowns[k] > 0) f.cooldowns[k]--;
  if (f.invuln > 0) f.invuln--;
  if (f.armor > 0) f.armor--;
  if (f.flash > 0) f.flash--;
  f.sf++;

  const inFight = m.phase === 'fight';

  switch (f.state) {
    case 'idle': {
      if (!inFight) { f.vx = 0; f.walk = 0; f.crouch = false; break; }
      f.facing = o.x >= f.x ? 1 : -1;
      const { fwd, back } = relDirs(f, inp);
      f.crouch = (inp & BTN.DOWN) !== 0;
      const mvId = atk ? chooseMove(f, atk, inp, false) : null;
      if (mvId) {
        f.buffer = 0; f.bufferT = 0;
        startMove(m, f, mvId);
        break;
      }
      if (dashReq) {
        const forward = dashReq === f.facing;
        setState(f, forward ? 'dash' : 'backdash');
        f.crouch = false;
        f.vx = dashReq * f.c.dashSpeed * (forward ? 1 : 0.85);
        if (!forward) f.invuln = 6;
        break;
      }
      if (inp & BTN.UP) {
        setState(f, 'prejump');
        f.crouch = false;
        f.jumpDir = fwd ? f.facing : back ? -f.facing : 0;
        break;
      }
      if (f.crouch) { f.vx = 0; f.walk = 0; }
      else if (fwd) { f.vx = f.facing * f.c.walkSpeed; f.walk = 1; }
      else if (back) { f.vx = -f.facing * f.c.walkSpeed * 0.8; f.walk = -1; }
      else { f.vx = 0; f.walk = 0; }
      break;
    }
    case 'prejump':
      f.vx = 0;
      if (f.sf >= 3) {
        setState(f, 'air');
        f.vy = f.c.jumpVel;
        f.vx = f.jumpDir * f.c.walkSpeed * 1.35;
        f.airAttackUsed = false;
        emit(m, { type: 'jump', who: f.id, x: f.x });
      }
      break;
    case 'air': {
      const mvId = atk && inFight ? chooseMove(f, atk, inp, true) : null;
      if (mvId) { f.buffer = 0; f.bufferT = 0; f.airAttackUsed = true; startMove(m, f, mvId); }
      break;
    }
    case 'dash':
      f.vx *= 0.9;
      if (f.sf >= 14) { setState(f, 'idle'); f.vx = 0; }
      break;
    case 'backdash':
      f.vx *= 0.88;
      if (f.sf >= 16) { setState(f, 'idle'); f.vx = 0; }
      break;
    case 'attack':
      stepMove(m, f, o, atk, inp);
      break;
    case 'hitstun':
    case 'blockstun':
    case 'guardbreak':
      f.vx *= 0.82;
      if (f.sf >= f.stun) setState(f, 'idle');
      break;
    case 'knockdown':
      if (f.y <= 0 && f.vy <= 0) f.vx *= 0.8;
      if (f.sf >= f.stun && f.y <= 0) {
        if (f.hp <= 0) { setState(f, 'ko'); break; }
        setState(f, 'wakeup');
        f.invuln = 12;
      }
      break;
    case 'wakeup':
      f.vx = 0;
      if (f.sf >= 12) setState(f, 'idle');
      break;
    case 'grabbing':
      f.vx = 0;
      if (f.sf === 34) {
        // 던지기 완료
        const dmg = Math.round(MOVES.grab.dmg * f.c.grabMul * f.c.attackMul * o.c.damageTaken);
        applyDamage(m, f, o, dmg);
        setState(o, 'knockdown');
        o.stun = 46;
        o.vx = f.facing * 0.12 * (1 - o.c.pushResist * 0.5);
        o.vy = 0.14;
        o.y = 0.4;
        o.grabPartner = -1;
        emit(m, { type: 'throw', who: f.id, x: o.x, y: 1.0, power: dmg });
      }
      if (f.sf >= 52) { setState(f, 'idle'); f.grabPartner = -1; }
      break;
    case 'grabbed':
      f.vx = 0;
      if (f.techWindow > 0) {
        f.techWindow--;
        if (atk & BTN.GRAB) {
          // 잡기 풀기
          emit(m, { type: 'tech', who: f.id, x: (f.x + o.x) / 2, y: 1.3 });
          setState(f, 'blockstun'); f.stun = 16; f.vx = -f.facing * 0.14;
          setState(o, 'blockstun'); o.stun = 16; o.vx = -o.facing * 0.14;
          f.grabPartner = -1; o.grabPartner = -1;
          f.buffer = 0; f.bufferT = 0;
        }
      }
      break;
    case 'ko':
      f.vx *= 0.8;
      break;
    case 'win':
      f.vx = 0;
      break;
  }
}

function stepMove(m, f, o, atk, inp) {
  const id = f.move;
  const mv = MOVES[id];
  const fr = moveFrames(f, id);
  const t = f.sf - 1; // 이번 프레임 인덱스 (0부터)

  // 이동 계열
  if (mv.lunge && t < fr.startup + fr.active) f.vx = f.facing * mv.lunge;
  else if (!mv.air && id !== 'phantom') f.vx *= 0.7;

  if (id === 'phantom') {
    if (t >= fr.startup && t < fr.startup + fr.active) {
      // 상대 뒤편까지 순간 이동하며 관통
      const target = o.x + f.facing * 1.3;
      const dist = target - f.x;
      const sp = Math.max(f.c.dashSpeed * 1.8, Math.abs(dist) / Math.max(1, fr.startup + fr.active - t));
      f.vx = Math.sign(dist) * Math.min(Math.abs(dist), sp);
      f.phasing = true;
      if (t === fr.startup) emit(m, { type: 'phantom', who: f.id, x: f.x, y: f.y + 1 });
    } else {
      f.vx = 0;
      f.phasing = false;
    }
  }

  if (mv.projectile && t === fr.startup) spawnProjectile(m, f, mv.projectile);

  // 히트 캔슬 (콤보)
  if (f.moveConnected && atk && mv.cancel && t >= fr.startup) {
    let next = null;
    for (let i = 0; i < 3; i++) {
      if ((atk & SKILL_BTNS[i]) && mv.cancel.includes('skill')) {
        const sk = skillForSlot(f, i);
        if (sk && f.cooldowns[sk] <= 0) next = sk;
      }
    }
    if (!next && (atk & BTN.KICK)) {
      const down = (inp & BTN.DOWN) !== 0;
      const k = down ? 'ckick' : 'kick';
      if (mv.cancel.includes(k)) next = k;
    }
    if (next) {
      f.buffer = 0; f.bufferT = 0;
      startMove(m, f, next);
      return;
    }
  }

  const total = fr.startup + fr.active + fr.recovery;
  if (t + 1 >= total) {
    f.move = null;
    f.phasing = false;
    if (mv.air && f.y > 0) { setState(f, 'air'); }
    else setState(f, 'idle');
  }
}

function spawnProjectile(m, f, kind) {
  const p = PROJECTILES[kind];
  m.projectiles.push({
    kind,
    owner: f.id,
    x: f.x + f.facing * 0.8,
    y: 0,
    dir: f.facing,
    life: p.life,
    halfW: p.halfW * (kind === 'wave' ? (0.8 + f.c.specialMul * 0.25) : 1),
    power: f.c.specialMul * f.c.attackMul * (kind === 'quake' ? (1 + f.c.stats.lower * 0.006) : 1),
    age: 0,
    dead: false,
  });
  emit(m, { type: kind === 'wave' ? 'waveFire' : 'quakeFire', who: f.id, x: f.x + f.facing * 0.8, y: kind === 'wave' ? 1.3 : 0.1 });
}

// ── 물리 ────────────────────────────────────────────────────
function physics(f) {
  f.x += f.vx;
  const grounded = f.y <= 0 && f.vy <= 0;
  if (!grounded || f.vy > 0) {
    f.y += f.vy;
    f.vy -= GRAVITY;
    if (f.y <= 0) {
      f.y = 0;
      f.vy = 0;
      if (f.state === 'air') { setState(f, 'idle'); f.vx = 0; f.landed = 4; }
      else if (f.state === 'attack' && MOVES[f.move]?.air) {
        // 공중 공격 중 착지 → 착지 경직
        f.move = null; setState(f, 'wakeup'); f.sf = 8; f.vx = 0;
      }
    }
  }
  if (f.x < -STAGE_HALF) f.x = -STAGE_HALF;
  if (f.x > STAGE_HALF) f.x = STAGE_HALF;
}

function separate(a, b) {
  if (a.phasing || b.phasing) return;
  if (a.state === 'grabbed' || b.state === 'grabbed') return;
  const dx = b.x - a.x;
  const overlapY = Math.abs(a.y - b.y) < 1.4;
  const minD = BODY_HALF * 2;
  if (overlapY && Math.abs(dx) < minD) {
    const dir = dx === 0 ? (a.facing === 1 ? 1 : -1) : Math.sign(dx);
    const push = (minD - Math.abs(dx)) / 2;
    a.x -= dir * push;
    b.x += dir * push;
    // 벽 보정
    for (const [p, q, s] of [[a, b, -dir], [b, a, dir]]) {
      if (p.x < -STAGE_HALF) { q.x += -STAGE_HALF - p.x; p.x = -STAGE_HALF; }
      if (p.x > STAGE_HALF) { q.x -= p.x - STAGE_HALF; p.x = STAGE_HALF; }
      void s;
    }
  }
}

// ── 판정 ────────────────────────────────────────────────────
function attackBox(f) {
  if (f.state !== 'attack' || !f.move) return null;
  const mv = MOVES[f.move];
  if (!mv.reach || f.moveHit) return null;
  if (movePhase(f) !== 'active') return null;
  const isUpper = mv.kind === 'punch' || mv.kind === 'grab';
  const extra = isUpper ? f.c.upperReach : 0;
  const hScale = isUpper ? f.c.upperHitboxScale : 1;
  const r0 = mv.reach[0], r1 = mv.reach[1] + extra;
  const x1 = f.x + f.facing * r0, x2 = f.x + f.facing * r1;
  // 상체 스탯은 판정을 앞·위쪽으로 넓힌다 (하단 경계는 유지)
  return {
    x0: Math.min(x1, x2), x1: Math.max(x1, x2),
    y0: f.y + mv.h[0], y1: f.y + mv.h[0] + (mv.h[1] - mv.h[0]) * hScale,
  };
}

function hurtBox(f) {
  return { x0: f.x - BODY_HALF, x1: f.x + BODY_HALF, y0: f.y, y1: f.y + hurtHeight(f) };
}

const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

function canBeHit(f) {
  if (f.invuln > 0) return false;
  if (f.state === 'knockdown' || f.state === 'wakeup' || f.state === 'ko' || f.state === 'grabbed' || f.state === 'grabbing') return false;
  return true;
}

/** 방어 성공 여부: 공격자 반대 방향 입력(서서) / 하단 입력(앉아) */
function guardCheck(def, attackerX, level, inp) {
  const canGuardState = def.state === 'idle' || def.state === 'blockstun';
  if (!canGuardState || isAirborne(def)) return false;
  const awayBit = attackerX >= def.x ? BTN.LEFT : BTN.RIGHT;
  const towardBit = awayBit === BTN.LEFT ? BTN.RIGHT : BTN.LEFT;
  const down = (inp & BTN.DOWN) !== 0;
  const away = (inp & awayBit) !== 0 && (inp & towardBit) === 0;
  if (down) return level === 'low' || level === 'mid';
  if (away) return level === 'high' || level === 'mid';
  return false;
}

function applyDamage(m, atk, def, dmg) {
  def.hp = Math.max(0, def.hp - dmg);
  atk.stats.damage += dmg;
  def.flash = 8;
}

function pushApart(atk, def, amount) {
  const p = amount * (1 - def.c.pushResist);
  const dir = def.x >= atk.x ? 1 : -1;
  def.vx = dir * p;
  // 벽에 붙은 상대 → 공격자가 밀려남
  if (Math.abs(def.x) >= STAGE_HALF - 0.05 && Math.sign(def.x) === dir) atk.vx = -dir * p * 0.8;
}

/** 공격 1회 적중 처리. hit: { dmg, level, hitstun, blockstun, push, guardBreak, knockdown, special } */
function resolveHit(m, atk, def, hit, inpDef, srcX, hx, hy) {
  // 철벽 카운터: 슈퍼아머로 버티고 반격
  if (def.armor > 0 && def.state === 'attack' && def.move === 'iron') {
    const dmg = Math.round(hit.dmg * 0.5);
    applyDamage(m, atk, def, dmg);
    emit(m, { type: 'armor', who: def.id, x: hx, y: hy, power: dmg });
    def.armor = 0;
    def.facing = atk.x >= def.x ? 1 : -1;
    startMove(m, def, 'ironStrike');
    m.hitstop = 6;
    return 'armor';
  }

  if (guardCheck(def, srcX, hit.level, inpDef)) {
    if (hit.guardBreak) {
      const dmg = Math.round(hit.dmg * 0.25 * def.c.chipTaken);
      applyDamage(m, atk, def, dmg);
      setState(def, 'guardbreak');
      def.stun = 48;
      def.crouch = false;
      pushApart(atk, def, hit.push * 0.6);
      emit(m, { type: 'guardbreak', who: def.id, x: hx, y: hy, power: dmg });
      m.hitstop = 10;
      return 'guardbreak';
    }
    const chip = hit.special ? Math.round(hit.dmg * 0.15 * def.c.chipTaken) : 0;
    if (chip) applyDamage(m, atk, def, chip);
    setState(def, 'blockstun');
    def.stun = Math.max(4, Math.round(hit.blockstun * def.c.blockstunMul));
    def.crouch = (inpDef & BTN.DOWN) !== 0;
    pushApart(atk, def, hit.push);
    def.stats.blocks++;
    emit(m, { type: 'block', who: def.id, x: hx, y: hy, power: hit.dmg });
    m.hitstop = 3;
    return 'block';
  }

  // 콤보 보정
  const scaling = Math.max(0.4, 1 - atk.combo * 0.1);
  const dmg = Math.max(1, Math.round(hit.dmg * scaling * def.c.damageTaken));
  applyDamage(m, atk, def, dmg);
  atk.combo++;
  atk.comboDmg += dmg;
  atk.stats.hits++;
  def.combo = 0; def.comboDmg = 0;
  def.move = null; def.phasing = false; def.armor = 0;
  def.lastHitLevel = hit.level;
  if (hit.knockdown || isAirborne(def) || def.hp <= 0) {
    setState(def, 'knockdown');
    def.stun = 40;
    def.vy = 0.15;
    def.y = Math.max(def.y, 0.05);
    def.vx = (def.x >= atk.x ? 1 : -1) * Math.max(0.06, hit.push * 0.6 * (1 - def.c.pushResist));
  } else {
    setState(def, 'hitstun');
    def.stun = hit.hitstun;
    def.crouch = false;
    pushApart(atk, def, hit.push);
  }
  emit(m, { type: 'hit', who: def.id, by: atk.id, x: hx, y: hy, power: dmg, combo: atk.combo, level: hit.level, special: !!hit.special });
  m.hitstop = Math.min(10, 3 + Math.round(dmg / 25));
  return 'hit';
}

function meleeHit(f, mvId) {
  const mv = MOVES[mvId];
  let mul = f.c.attackMul;
  if (mv.kind === 'punch') mul *= f.c.punchMul;
  if (mv.kind === 'kick') mul *= f.c.kickMul;
  if (mv.skill || mvId === 'ironStrike') mul *= f.c.specialMul;
  return {
    dmg: Math.round(mv.dmg * mul),
    level: mv.level, hitstun: mv.hitstun, blockstun: mv.blockstun, push: mv.push,
    guardBreak: !!mv.guardBreak, knockdown: !!mv.knockdown, special: !!mv.skill,
  };
}

function checkMelee(m, inputs) {
  const [a, b] = m.fighters;
  const pending = [];
  for (const [f, o] of [[a, b], [b, a]]) {
    const box = attackBox(f);
    if (!box || !canBeHit(o)) continue;
    if (!overlap(box, hurtBox(o))) continue;
    pending.push({ f, o, box, moveId: f.move });
  }
  const grabClash = pending.length === 2 && pending.every(({ moveId }) => MOVES[moveId].kind === 'grab');
  // 동시 판정 (상쇄 없이 교환)
  for (const { f, o, box, moveId } of pending) {
    f.moveHit = true;
    const mv = MOVES[moveId];
    const hx = (f.x + o.x) / 2;
    const hy = Math.min(o.y + hurtHeight(o) - 0.1, (box.y0 + box.y1) / 2);
    if (mv.kind === 'grab') {
      if (grabClash) {
        if (f.id === 0) emit(m, { type: 'tech', who: o.id, x: hx, y: 1.3 });
        continue;
      }
      // 공중 / 피격·가드 경직 중인 상대는 잡을 수 없다
      if (isAirborne(o) || o.state === 'hitstun' || o.state === 'blockstun') continue;
      o.armor = 0; // 아머는 잡기를 막지 못한다
      o.move = null; o.phasing = false;
      setState(f, 'grabbing');
      setState(o, 'grabbed');
      f.grabPartner = o.id; o.grabPartner = f.id;
      o.techWindow = 10;
      o.x = f.x + f.facing * 0.75;
      o.facing = -f.facing;
      o.crouch = false;
      f.moveConnected = true;
      emit(m, { type: 'grab', who: f.id, x: hx, y: 1.2 });
      m.hitstop = 4;
      continue;
    }
    const res = resolveHit(m, f, o, meleeHit(f, moveId), inputs[o.id], f.x, hx, hy);
    if (res === 'hit' || res === 'block' || res === 'guardbreak') f.moveConnected = true;
  }
}

function stepProjectiles(m, inputs) {
  const ps = m.projectiles;
  for (const p of ps) {
    const def = PROJECTILES[p.kind];
    p.x += p.dir * def.speed;
    p.age++;
    if (def.grow) p.halfW += def.grow;
    if (--p.life <= 0 || Math.abs(p.x) > STAGE_HALF + 1) p.dead = true;
  }
  // 투사체 상쇄
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], b = ps[j];
    if (a.dead || b.dead || a.owner === b.owner) continue;
    const da = PROJECTILES[a.kind], db = PROJECTILES[b.kind];
    const yOverlap = da.h[0] < db.h[1] && da.h[1] > db.h[0];
    if (yOverlap && Math.abs(a.x - b.x) < a.halfW + b.halfW) {
      a.dead = b.dead = true;
      emit(m, { type: 'clash', x: (a.x + b.x) / 2, y: (da.h[0] + da.h[1]) / 2 });
    }
  }
  for (const p of ps) {
    if (p.dead) continue;
    const def = PROJECTILES[p.kind];
    const o = m.fighters[1 - p.owner];
    const f = m.fighters[p.owner];
    if (!canBeHit(o)) continue;
    const box = { x0: p.x - p.halfW, x1: p.x + p.halfW, y0: def.h[0], y1: def.h[1] };
    if (!overlap(box, hurtBox(o))) continue;
    p.dead = true;
    const hit = {
      dmg: Math.round(def.dmg * p.power),
      level: def.level, hitstun: def.hitstun, blockstun: def.blockstun, push: def.push,
      knockdown: !!def.knockdown, special: true,
    };
    resolveHit(m, f, o, hit, inputs[o.id], p.x - p.dir, p.x, (def.h[0] + def.h[1]) / 2);
  }
  m.projectiles = ps.filter((p) => !p.dead);
}

// ── 라운드 / 경기 흐름 ───────────────────────────────────────
function endRound(m, winner, reason) {
  m.phase = 'roundEnd';
  m.phaseT = ROUND_END_FRAMES;
  m.roundWinner = winner;
  m.roundResults.push({ winner, reason });
  if (winner === 0 || winner === 1) m.wins[winner]++;
  emit(m, { type: 'roundEnd', winner, reason });
  for (const f of m.fighters) {
    if (f.hp <= 0) continue;
    if (winner === f.id) f.pendingWin = true;
  }
}

function checkRoundOver(m) {
  const [a, b] = m.fighters;
  const aDead = a.hp <= 0, bDead = b.hp <= 0;
  if (aDead || bDead) {
    const winner = aDead && bDead ? -1 : aDead ? 1 : 0;
    emit(m, { type: 'ko', who: aDead ? 0 : 1 });
    for (const f of m.fighters) {
      if (f.hp <= 0 && f.state !== 'knockdown' && f.state !== 'ko') {
        setState(f, 'knockdown'); f.stun = 40; f.vy = 0.12; f.y = Math.max(f.y, 0.05); f.move = null;
      }
    }
    endRound(m, winner, aDead && bDead ? 'double' : 'ko');
    m.hitstop = 30;
    return;
  }
  if (m.timer <= 0) {
    const ra = a.hp / a.c.maxHp, rb = b.hp / b.c.maxHp;
    const winner = ra === rb ? -1 : ra > rb ? 0 : 1;
    endRound(m, winner, 'time');
  }
}

/**
 * 1프레임 진행. inputs: [p1Bits, p2Bits]
 * 반환값 없음 — m.events 에 이번 프레임 이벤트가 쌓인다.
 */
export function step(m, inputs) {
  m.events = [];
  m.frame++;
  if (m.phase === 'matchEnd') {
    for (const f of m.fighters) { f.sf++; physics(f); }
    return;
  }

  if (m.hitstop > 0) {
    // 히트스톱 중 입력은 버퍼에만 기록
    m.hitstop--;
    if (m.phase === 'fight') {
      m.fighters.forEach((f, i) => {
        const pressed = inputs[i] & ~f.prev;
        if (pressed & ATTACK_BTNS) { f.buffer = pressed & ATTACK_BTNS; f.bufferT = BUFFER; }
        f.prev = inputs[i];
      });
    }
    return;
  }

  const [a, b] = m.fighters;
  const fightInputs = m.phase === 'fight' ? inputs : [0, 0];

  if (m.phase === 'intro') {
    m.phaseT--;
    if (m.phaseT === INTRO_FRAMES - 1) emit(m, { type: 'roundStart', round: m.round });
    if (m.phaseT <= 0) { m.phase = 'fight'; emit(m, { type: 'fight' }); }
  }

  stepFighter(m, a, b, fightInputs[0]);
  stepFighter(m, b, a, fightInputs[1]);
  physics(a);
  physics(b);
  separate(a, b);
  // 잡힌 상대 위치 고정
  for (const [f, o] of [[a, b], [b, a]]) {
    if (f.state === 'grabbing' && o.state === 'grabbed') {
      o.x = f.x + f.facing * 0.75;
      o.y = f.sf > 12 ? Math.min(1.2, (f.sf - 12) * 0.06) : 0;
    }
  }

  if (m.phase === 'fight' || m.phase === 'roundEnd') {
    checkMelee(m, fightInputs);
    stepProjectiles(m, fightInputs);
  }
  // 콤보 종료 판정
  for (const [f, o] of [[a, b], [b, a]]) {
    if (f.combo > 0 && o.state !== 'hitstun' && o.state !== 'knockdown') {
      if (f.combo >= 2) emit(m, { type: 'comboEnd', who: f.id, combo: f.combo, dmg: f.comboDmg });
      f.combo = 0; f.comboDmg = 0;
    }
  }

  if (m.phase === 'fight') {
    m.timer--;
    checkRoundOver(m);
  } else if (m.phase === 'roundEnd') {
    m.phaseT--;
    for (const f of m.fighters) {
      if (f.pendingWin && f.state === 'idle' && m.phaseT < ROUND_END_FRAMES - 50) { setState(f, 'win'); f.pendingWin = false; }
    }
    if (m.phaseT <= 0) {
      const [w0, w1] = m.wins;
      if (w0 >= WINS_NEEDED || w1 >= WINS_NEEDED || m.round >= MAX_ROUNDS) {
        m.phase = 'matchEnd';
        m.winner = w0 === w1 ? -1 : w0 > w1 ? 0 : 1;
        emit(m, { type: 'matchEnd', winner: m.winner });
      } else {
        m.round++;
        resetRound(m);
      }
    }
  }
}

/** 디싱크 검출용 간단 체크섬 */
export function checksum(m) {
  let h = m.frame | 0;
  for (const f of m.fighters) {
    h = (h * 31 + Math.round(f.x * 1000)) | 0;
    h = (h * 31 + Math.round(f.y * 1000)) | 0;
    h = (h * 31 + f.hp) | 0;
    h = (h * 31 + f.sf) | 0;
  }
  return h;
}

export { hurtBox, attackBox, PROJECTILES };
