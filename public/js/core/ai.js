// 스마트 봇 (Smart AI)
// - 상대 스탯 분석(Stat-Counter)으로 전투 모드 결정
// - 반응 지연(난이도별)을 둔 관측으로 가드/회피
// - 상대 후경직 캐치 & 히트 확인 콤보

import { BTN, MOVES, PROJECTILES, moveFrames, movePhase } from './sim.js';
import { dominantStat } from './stats.js';

export const DIFFICULTY = {
  normal:    { label: 'Normal',    reaction: 20, guard: 0.30, combo: 0.15, punish: 0.25, aggression: 0.035, skill: 0.25, mixup: 0.1,  spacing: 0.5 },
  hard:      { label: 'Hard',      reaction: 10, guard: 0.65, combo: 0.65, punish: 0.65, aggression: 0.055, skill: 0.6,  mixup: 0.35, spacing: 0.85 },
  nightmare: { label: 'Nightmare', reaction: 3,  guard: 0.93, combo: 0.95, punish: 0.95, aggression: 0.075, skill: 0.9,  mixup: 0.75, spacing: 1 },
};

const MODES = {
  upper:   'keepaway', // 상체형 → 거리 유지
  agility: 'counter',  // 민첩형 → 가드/카운터
  defense: 'grapple',  // 방어형 → 잡기 위주
  lower:   'balanced',
  attack:  'rushdown',
};

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

function snapshot(m, id) {
  const f = m.fighters[id];
  return {
    start: m.frame - f.sf,
    x: f.x, y: f.y, state: f.state, move: f.move, sf: f.sf, facing: f.facing,
    crouch: f.crouch, phase: movePhase(f), hp: f.hp,
    frames: f.move ? moveFrames(f, f.move) : null,
    projectiles: m.projectiles.filter((p) => p.owner === id).map((p) => ({ x: p.x, dir: p.dir, kind: p.kind, halfW: p.halfW, born: m.frame - p.age })),
  };
}

export class SmartBot {
  constructor(id, difficulty = 'normal', seed = 12345) {
    this.id = id;
    this.diffKey = DIFFICULTY[difficulty] ? difficulty : 'normal';
    this.d = DIFFICULTY[this.diffKey];
    this.rand = rng(seed + id * 7919);
    this.history = [];
    this.hold = 0;
    this.holdBits = 0;
    this.mode = 'balanced';
    this.analyzed = false;
    this.oppBlocks = 0;
    this.lastPress = 0;
    this.pressGap = 0;
  }

  analyze(m) {
    const opp = m.fighters[1 - this.id];
    this.mode = MODES[dominantStat(opp.c.stats)] || 'balanced';
    this.analyzed = true;
  }

  /** 1프레임 입력 비트 반환 */
  think(m) {
    if (!this.analyzed) this.analyze(m);
    const me = m.fighters[this.id];
    const oppId = 1 - this.id;
    this.history.push(snapshot(m, oppId));
    if (this.history.length > 40) this.history.shift();
    const view = this.history[Math.max(0, this.history.length - 1 - this.d.reaction)];

    for (const e of m.events) if (e.type === 'block' && e.who === oppId) this.oppBlocks++;

    if (m.phase !== 'fight') { this.hold = 0; return 0; }
    let bits = this.decide(m, me, m.fighters[oppId], view);
    // 같은 버튼 연속 입력이 엣지로 인식되도록 한 프레임 떼기
    const btns = BTN.PUNCH | BTN.KICK | BTN.GRAB | BTN.S1 | BTN.S2 | BTN.S3;
    if (bits & btns & this.lastPress) bits &= ~(bits & btns & this.lastPress);
    this.lastPress = bits & btns;
    return bits;
  }

  dirBits(me, rel) {
    // rel: 1 = 전진, -1 = 후퇴
    const toward = me.facing === 1 ? BTN.RIGHT : BTN.LEFT;
    const away = me.facing === 1 ? BTN.LEFT : BTN.RIGHT;
    return rel > 0 ? toward : rel < 0 ? away : 0;
  }

  slotOf(me, skill) {
    const i = me.c.skills.indexOf(skill);
    if (i < 0 || me.cooldowns[skill] > 0) return 0;
    return [BTN.S1, BTN.S2, BTN.S3][i];
  }

  decide(m, me, opp, view) {
    const r = this.rand;
    const d = this.d;
    const dist = Math.abs(opp.x - me.x);
    const awayFromViewBit = view.x >= me.x ? BTN.LEFT : BTN.RIGHT;

    // ── 행동 불가 상태: 히트 확인 콤보만 처리 ──
    if (me.state === 'attack') {
      if (me.moveConnected && opp.state === 'hitstun' && r() < d.combo) {
        const mv = MOVES[me.move];
        if (mv.cancel) {
          const sk = this.comboSkill(me, dist);
          if (sk && mv.cancel.includes('skill')) return sk;
          if (mv.cancel.includes('kick')) return BTN.KICK;
          if (mv.cancel.includes('ckick')) return BTN.KICK | BTN.DOWN;
        }
      }
      return 0;
    }
    if (me.state === 'grabbed') {
      return r() < d.guard * 0.5 ? BTN.GRAB : 0;
    }
    if (me.state === 'hitstun' || me.state === 'knockdown' || me.state === 'grabbing') return 0;

    // 공중: 상대 근처면 공중 공격
    if (me.state === 'air') {
      if (dist < 1.6 && me.vy < 0.05 && r() < 0.35) return r() < 0.5 ? BTN.KICK : BTN.PUNCH;
      return 0;
    }

    // ── 위협 감지 (지연 관측 기반, 위협 1건당 한 번만 판단) ──
    const threat = this.detectThreat(me, view);
    if (threat) {
      if (this.threatKey !== threat.key) {
        this.threatKey = threat.key;
        this.threatBits = this.reactToThreat(me, view, threat, dist, awayFromViewBit);
        this.threatOnce = !!(this.threatBits & (BTN.PUNCH | BTN.KICK | BTN.GRAB | BTN.S1 | BTN.S2 | BTN.S3 | BTN.UP));
      }
      if (this.threatBits !== null) {
        const b = this.threatBits;
        if (this.threatOnce) this.threatBits = null;
        this.hold = 0;
        return b;
      }
    } else {
      this.threatKey = null;
    }

    if (this.hold > 0) { this.hold--; return this.holdBits; }

    // ── 후경직 캐치 (Frame Delay Punish) ──
    if (view.state === 'attack' && view.phase === 'recovery' && r() < d.punish) {
      const left = view.frames.startup + view.frames.active + view.frames.recovery - view.sf;
      if (dist < 1.5 + me.c.upperReach && left > 4) {
        const crush = this.slotOf(me, 'crushing');
        if (crush && left > 12) return this.commit(crush, 1);
        return this.commit(left > 8 ? BTN.KICK : BTN.PUNCH, 1);
      }
      const w = this.slotOf(me, 'wave') || this.slotOf(me, 'earthquake');
      if (w && dist > 3 && left > 10) return this.commit(w, 1);
    }

    // ── 가드 붕괴 심리전: 가드 굳힌 상대에게 잡기/암쇄권 ──
    const oppGuarding = opp.state === 'blockstun' || (opp.state === 'idle' && opp.crouch);
    if (dist < 1.0 && (oppGuarding || this.oppBlocks > 2) && r() < d.mixup * 0.3) {
      this.oppBlocks = 0;
      const crush = this.slotOf(me, 'crushing');
      if (crush && r() < 0.4) return this.commit(crush, 1);
      return this.commit(BTN.GRAB, 1);
    }

    return this.neutral(m, me, opp, dist);
  }

  reactToThreat(me, view, threat, dist, awayBit) {
    const r = this.rand;
    const d = this.d;
    // 아머/순보로 받아치기
    if (threat.melee && this.diffKey !== 'normal' && r() < d.mixup * 0.25) {
      const iron = this.slotOf(me, 'iron');
      if (iron) return iron;
    }
    if (threat.projectile && r() < d.mixup * 0.4) {
      const ph = this.slotOf(me, 'phantom');
      if (ph && dist < 5) return ph;
      if (threat.level !== 'low' && r() < 0.5) return BTN.UP | this.dirBits(me, 1);
      const w = this.slotOf(me, 'wave');
      if (w) return w;
    }
    if (r() >= d.guard) return null;
    if (threat.level === 'grab') return r() < 0.6 ? BTN.PUNCH : null;
    if (threat.level === 'low') return BTN.DOWN;
    if (threat.level === 'high') return awayBit;
    return this.mode === 'counter' || r() < 0.5 ? BTN.DOWN : awayBit;
  }

  comboSkill(me, dist) {
    for (const sk of ['crushing', 'earthquake', 'wave']) {
      const b = this.slotOf(me, sk);
      if (b && (sk !== 'crushing' || dist < 1.6)) return b;
    }
    return 0;
  }

  commit(bits, frames) {
    this.holdBits = bits;
    this.hold = Math.max(0, frames - 1);
    return bits;
  }

  detectThreat(me, view) {
    const dist = Math.abs(view.x - me.x);
    if (view.state === 'attack' && view.move && (view.phase === 'startup' || view.phase === 'active')) {
      const mv = MOVES[view.move];
      if (mv.reach && dist < mv.reach[1] + 0.9) {
        return { key: 'm' + view.start, melee: true, level: mv.kind === 'grab' ? 'grab' : mv.level };
      }
      if (mv.projectile) return { key: 'm' + view.start, projectile: true, level: PROJECTILES[mv.projectile].level };
    }
    for (const p of view.projectiles) {
      const toward = Math.sign(me.x - p.x) === p.dir;
      if (toward && Math.abs(me.x - p.x) < 3.2) return { key: 'p' + p.born, projectile: true, level: PROJECTILES[p.kind].level };
    }
    if (view.state === 'air' && dist < 2.2 && view.y > 0.5) return { key: 'a' + view.start, melee: true, level: 'high' };
    if (view.state === 'dash' && dist < 1.8 && this.mode === 'counter') return { key: 'd' + view.start, melee: true, level: 'mid' };
    return null;
  }

  neutral(m, me, opp, dist) {
    const r = this.rand;
    const d = this.d;
    const pref = { keepaway: 3.4, counter: 1.8, grapple: 0.8, balanced: 1.5, rushdown: 1.0 }[this.mode];
    const want = d.spacing >= 0.8 ? pref : 1.3;
    const inRange = dist < 1.35 + me.c.upperReach;

    // 원거리 견제
    if (dist > 2.8) {
      const w = this.slotOf(me, 'wave');
      if (w && r() < d.skill * 0.04) return this.commit(w, 1);
      const q = this.slotOf(me, 'earthquake');
      if (q && dist < 7 && r() < d.skill * 0.03) return this.commit(q, 1);
      const ph = this.slotOf(me, 'phantom');
      if (ph && this.mode !== 'keepaway' && r() < d.skill * 0.015) return this.commit(ph, 1);
    }

    if (inRange && r() < d.aggression * (this.mode === 'counter' ? 0.6 : 1.4)) {
      const roll = r();
      if (this.mode === 'grapple' && roll < 0.45 && dist < 0.95) return this.commit(BTN.GRAB, 1);
      if (roll < 0.12 && dist < 0.95) return this.commit(BTN.GRAB, 1);
      if (roll < 0.25) return this.commit(BTN.KICK | BTN.DOWN, 1);
      if (roll < 0.6) return this.commit(BTN.PUNCH, 1);
      if (roll < 0.85) return this.commit(BTN.KICK, 1);
      const crush = this.slotOf(me, 'crushing');
      if (crush) return this.commit(crush, 1);
      return this.commit(BTN.PUNCH, 1);
    }

    // 점프 공격 / 대시 접근
    if (dist > 1.6 && dist < 3.2 && r() < 0.006 + d.mixup * 0.006) {
      return this.commit(BTN.UP | this.dirBits(me, 1), 4);
    }
    if (dist > want + 1.5 && r() < 0.02 * d.spacing) {
      return this.commit(BTN.DASH | this.dirBits(me, 1), 2);
    }

    // 간격 조절
    if (dist > want + 0.4) return this.commit(this.dirBits(me, 1), 4 + Math.floor(r() * 8));
    if (dist < want - 0.4 && this.mode === 'keepaway') {
      if (r() < 0.02) return this.commit(BTN.DASH | this.dirBits(me, -1), 2);
      return this.commit(this.dirBits(me, -1), 6);
    }
    // 대기 중 가드 자세
    if (this.mode === 'counter' && r() < 0.5) return this.commit(this.dirBits(me, -1), 5);
    if (r() < 0.3) return this.commit(r() < 0.5 ? this.dirBits(me, 1) : 0, 4 + Math.floor(r() * 6));
    return 0;
  }
}
