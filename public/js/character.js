// 스탯 연동 절차적 3D 캐릭터
// 상체/하체 굵기, 민첩 슬림화, 방어 메탈·암석 피부 + 판금, 공격 발광 오라가 실시간 반영된다.
import * as THREE from 'three';
import { MOVES, moveFrames } from './core/sim.js';

const TAU = Math.PI * 2;

// ── 공용 텍스처 ─────────────────────────────────────────────
function makeCanvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let glowTex = null;
export function getGlowTexture() {
  if (!glowTex) {
    glowTex = makeCanvas(128, 128, (g, w) => {
      const grd = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.25, 'rgba(255,255,255,0.75)');
      grd.addColorStop(0.6, 'rgba(255,255,255,0.18)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, w);
    });
  }
  return glowTex;
}

// 결정적 노이즈 (텍스처 생성용)
function hashNoise(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

const skinCache = new Map();
/** 피부 텍스처: 방어 스탯이 높을수록 암석 균열/메탈 패널 질감 */
function skinTexture(color, defense) {
  const level = Math.round(defense / 10);
  const key = color + level;
  if (skinCache.has(key)) return skinCache.get(key);
  const d = level / 10;
  const tex = makeCanvas(256, 256, (g, w, h) => {
    const base = new THREE.Color(color);
    const rock = new THREE.Color('#7d838c');
    const mixed = base.clone().lerp(rock, Math.min(1, d * 1.3));
    g.fillStyle = `#${mixed.getHexString()}`;
    g.fillRect(0, 0, w, h);
    const rnd = hashNoise(1234 + level);
    // 근육/피부 결
    for (let i = 0; i < 400; i++) {
      const a = 0.04 + rnd() * 0.05;
      g.fillStyle = rnd() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      const r = 4 + rnd() * 18;
      g.beginPath(); g.arc(rnd() * w, rnd() * h, r, 0, TAU); g.fill();
    }
    if (d > 0.15) {
      // 암석 균열
      g.strokeStyle = `rgba(20,22,28,${0.25 + d * 0.6})`;
      g.lineWidth = 1 + d * 2;
      for (let i = 0; i < 18 + d * 40; i++) {
        let x = rnd() * w, y = rnd() * h;
        g.beginPath(); g.moveTo(x, y);
        for (let k = 0; k < 5; k++) { x += (rnd() - 0.5) * 40; y += (rnd() - 0.5) * 40; g.lineTo(x, y); }
        g.stroke();
      }
      // 메탈 하이라이트 패널
      g.fillStyle = `rgba(220,230,255,${d * 0.18})`;
      for (let i = 0; i < 10 * d; i++) g.fillRect(rnd() * w, rnd() * h, 20 + rnd() * 40, 3 + rnd() * 5);
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  skinCache.set(key, tex);
  return tex;
}

// ── 포즈 정의 ───────────────────────────────────────────────
// 각도 단위: 라디안. arm: [어깨 앞뒤(-:앞으로), 어깨 벌림, 팔꿈치(-:굽힘)], leg: [고관절(-:앞으로), 무릎(+:굽힘)]
const BASE_POSE = {
  drop: 0, lean: 0, twist: 0, tilt: 0, lie: 0, headX: 0,
  armL: [-0.9, 0.25, -1.9], armR: [-0.6, 0.3, -2.0],
  legL: [-0.32, 0.35], legR: [0.3, 0.3],
  spread: 0.12,
};

function pose(overrides) {
  const p = structuredClone(BASE_POSE);
  return Object.assign(p, overrides);
}

const P = {
  idle: pose({}),
  crouch: pose({ drop: 0.62, lean: 0.35, legL: [-1.45, 2.25], legR: [-0.7, 2.25], armL: [-1.1, 0.3, -1.9], armR: [-0.8, 0.3, -2.1] }),
  guard: pose({ lean: 0.1, armL: [-1.25, 0.15, -2.3], armR: [-1.15, 0.15, -2.4] }),
  crouchGuard: pose({ drop: 0.62, lean: 0.45, legL: [-1.45, 2.25], legR: [-0.7, 2.25], armL: [-1.4, 0.15, -2.4], armR: [-1.3, 0.15, -2.4] }),
  punchWind: pose({ twist: -0.35, armR: [0.1, 0.3, -2.2] }),
  punch: pose({ twist: 0.45, lean: 0.15, armR: [-1.6, 0.05, -0.05], armL: [-0.6, 0.3, -2.2], legL: [-0.5, 0.25], legR: [0.45, 0.15] }),
  kickWind: pose({ legR: [-0.9, 1.6], lean: -0.1 }),
  kick: pose({ lean: -0.35, legR: [-1.55, 0.05], legL: [0.15, 0.2], armL: [-0.5, 0.6, -1.5], armR: [0.3, 0.5, -1.2] }),
  cpunch: pose({ drop: 0.6, lean: 0.4, legL: [-1.45, 2.25], legR: [-0.7, 2.25], twist: 0.35, armR: [-1.45, 0.05, -0.1], armL: [-1.0, 0.3, -2.0] }),
  ckick: pose({ drop: 0.72, lean: 0.25, legL: [-1.7, 2.6], legR: [-1.45, 0.05], armL: [-0.2, 0.9, -0.5], armR: [-0.4, 0.8, -0.6] }),
  air: pose({ legL: [-1.1, 1.8], legR: [-0.5, 1.5], armL: [-1.0, 0.5, -1.6], armR: [-0.7, 0.6, -1.6] }),
  jpunch: pose({ legL: [-1.0, 1.7], legR: [-0.4, 1.4], armR: [-1.1, 0.05, -0.05], lean: 0.3 }),
  jkick: pose({ lean: -0.2, legR: [-1.0, 0.0], legL: [-1.2, 1.9], armL: [-0.5, 0.8, -1.0], armR: [0.0, 0.8, -1.0] }),
  grab: pose({ lean: 0.25, armL: [-1.45, 0.0, -0.3], armR: [-1.45, 0.0, -0.3] }),
  grabbing: pose({ lean: -0.3, armL: [-2.6, 0.1, -0.4], armR: [-2.6, 0.1, -0.4], legL: [-0.4, 0.5], legR: [0.4, 0.5] }),
  grabbed: pose({ lean: -0.3, headX: -0.4, armL: [0.2, 0.6, -0.3], armR: [0.3, 0.6, -0.3], legL: [-0.2, 0.4], legR: [0.2, 0.5] }),
  hit: pose({ lean: -0.45, headX: -0.5, armL: [0.3, 0.6, -0.8], armR: [0.5, 0.6, -0.7], legL: [-0.1, 0.3], legR: [0.35, 0.4] }),
  hitLow: pose({ lean: 0.5, headX: 0.3, drop: 0.12, armL: [0.2, 0.5, -0.6], armR: [0.2, 0.5, -0.6] }),
  guardbreak: pose({ lean: -0.55, headX: -0.6, armL: [-2.6, 1.0, -0.4], armR: [-2.6, 1.0, -0.4] }),
  down: pose({ lie: 1, lean: 0, armL: [-2.8, 0.5, -0.2], armR: [-2.5, 0.8, -0.3], legL: [-0.1, 0.1], legR: [-0.3, 0.4], drop: 0.82 }),
  launch: pose({ lie: 0.55, lean: -0.3, headX: -0.5, armL: [-2.4, 0.9, -0.3], armR: [-2.2, 0.9, -0.4], legL: [-0.5, 0.8], legR: [-0.1, 0.4] }),
  wake: pose({ drop: 0.45, lean: 0.4, legL: [-1.3, 2.0], legR: [-0.3, 1.6] }),
  win: pose({ armR: [-3.0, 0.15, -0.25], armL: [-0.4, 0.4, -1.8], lean: -0.1, headX: -0.2 }),
  dash: pose({ lean: 0.5, armL: [0.6, 0.4, -1.2], armR: [0.7, 0.4, -1.2], legL: [-1.0, 1.0], legR: [0.7, 0.6] }),
  backdash: pose({ lean: -0.3, armL: [-1.2, 0.3, -2.2], armR: [-1.0, 0.3, -2.2], legL: [0.4, 0.8], legR: [-0.3, 0.6] }),
  crushWind: pose({ twist: -0.8, lean: -0.15, drop: 0.12, armR: [0.8, 0.5, -1.7], armL: [-1.2, 0.2, -1.8], legL: [-0.6, 0.6], legR: [0.5, 0.5] }),
  crush: pose({ twist: 0.7, lean: 0.4, drop: 0.12, armR: [-1.6, 0.0, -0.02], armL: [0.2, 0.5, -1.4], legL: [-0.8, 0.6], legR: [0.7, 0.1] }),
  quakeWind: pose({ legR: [-2.0, 0.3], lean: -0.3, armL: [-0.3, 1.1, -0.4], armR: [-0.3, 1.1, -0.4] }),
  quake: pose({ drop: 0.25, legR: [-0.3, 0.2], legL: [-0.6, 1.0], lean: 0.35, armL: [0.4, 1.0, -0.3], armR: [0.4, 1.0, -0.3] }),
  phantom: pose({ lean: 0.85, drop: 0.25, armL: [1.3, 0.3, -0.2], armR: [1.4, 0.3, -0.2], legL: [-1.2, 1.4], legR: [0.9, 0.9] }),
  iron: pose({ drop: 0.15, armL: [-1.4, -0.6, -2.0], armR: [-1.4, -0.6, -2.0], legL: [-0.4, 0.6], legR: [0.4, 0.6], spread: 0.2 }),
  waveWind: pose({ twist: -0.6, armL: [0.3, 0.4, -1.8], armR: [0.4, 0.4, -1.8], drop: 0.08 }),
  wave: pose({ twist: 0.2, lean: 0.2, armL: [-1.55, -0.1, -0.05], armR: [-1.55, -0.1, -0.05], legL: [-0.6, 0.4], legR: [0.5, 0.2] }),
};

function lerpPose(cur, target, k) {
  for (const key of Object.keys(target)) {
    const t = target[key];
    if (Array.isArray(t)) {
      for (let i = 0; i < t.length; i++) cur[key][i] += (t[i] - cur[key][i]) * k;
    } else {
      cur[key] += (t - cur[key]) * k;
    }
  }
}

function blendPose(a, b, w) {
  const out = structuredClone(a);
  lerpPose(out, b, w);
  return out;
}

/** 시뮬레이션 상태 → 목표 포즈, 보간 속도 */
function targetPoseFor(f, time) {
  if (!f) return [P.idle, 0.15];
  const st = f.state;
  if (st === 'attack' && f.move) {
    const fr = moveFrames(f, f.move);
    const t = f.sf - 1;
    const phase = t < fr.startup ? 'startup' : t < fr.startup + fr.active ? 'active' : 'recovery';
    const fast = 0.55;
    const map = {
      punch: ['punchWind', 'punch'], kick: ['kickWind', 'kick'], cpunch: ['crouch', 'cpunch'], ckick: ['crouch', 'ckick'],
      jpunch: ['air', 'jpunch'], jkick: ['air', 'jkick'], grab: ['guard', 'grab'], crushing: ['crushWind', 'crush'],
      earthquake: ['quakeWind', 'quake'], phantom: ['phantom', 'phantom'], iron: ['iron', 'iron'], ironStrike: ['crushWind', 'crush'],
      wave: ['waveWind', 'wave'],
    }[f.move] || ['idle', 'punch'];
    if (phase === 'startup') return [P[map[0]], f.move === 'crushing' ? 0.18 : 0.4];
    if (phase === 'active') return [P[map[1]], fast];
    return [P[map[1]], 0.08];
  }
  switch (st) {
    case 'idle': {
      if (f.crouch) return [P.crouch, 0.35];
      if (f.walk) {
        const s = Math.sin(time * 9 * f.walk);
        const w = pose({ legL: [-0.32 + s * 0.45, 0.35 + Math.max(0, -s) * 0.6], legR: [0.3 - s * 0.45, 0.3 + Math.max(0, s) * 0.6], lean: 0.08 * f.walk });
        return [w, 0.3];
      }
      return [P.idle, 0.15];
    }
    case 'prejump': return [P.crouch, 0.5];
    case 'air': return [P.air, 0.2];
    case 'dash': return [P.dash, 0.35];
    case 'backdash': return [P.backdash, 0.35];
    case 'blockstun': return [f.crouch ? P.crouchGuard : P.guard, 0.6];
    case 'hitstun': return [f.lastHitLevel === 'low' ? P.hitLow : P.hit, 0.6];
    case 'guardbreak': return [P.guardbreak, 0.4];
    case 'knockdown': return [f.y > 0.15 ? P.launch : P.down, f.y > 0.15 ? 0.25 : 0.2];
    case 'ko': return [P.down, 0.15];
    case 'wakeup': return [P.wake, 0.2];
    case 'grabbing': return [P.grabbing, 0.2];
    case 'grabbed': return [P.grabbed, 0.3];
    case 'win': return [P.win, 0.08];
    default: return [P.idle, 0.15];
  }
}

// ── 캐릭터 ───────────────────────────────────────────────────
export class CharacterModel {
  constructor(profile, opts = {}) {
    this.group = new THREE.Group();
    this.opts = opts;
    this.pose = structuredClone(BASE_POSE);
    this.time = Math.random() * 10;
    this.trail = [];
    this.build(profile);
  }

  build(profile) {
    this.disposeMeshes();
    this.profile = profile;
    const s = profile.stats;
    const u = s.upper / 100, l = s.lower / 100, a = s.agility / 100, d = s.defense / 100, t = s.attack / 100;
    this.k = { u, l, a, d, t };
    const slim = 1 - a * 0.42;
    const upperMul = (1 + u * 1.25) * slim;
    const lowerMul = (1 + l * 1.15) * slim;

    const color = profile.color || '#e8b48a';
    const skinMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      map: skinTexture(color, s.defense),
      roughness: 0.75 - d * 0.5,
      metalness: Math.min(0.92, d * 1.1),
      emissive: new THREE.Color('#3ee6ff'),
      emissiveIntensity: a * 0.25,
    });
    this.skinMat = skinMat;
    const clothColor = new THREE.Color(this.opts.clothColor || '#1b1e2b');
    const clothMat = new THREE.MeshStandardMaterial({ color: clothColor, roughness: 0.6, metalness: 0.1 });
    const armorMat = new THREE.MeshStandardMaterial({ color: '#aeb7c6', roughness: 0.25, metalness: 1.0 });
    const glowColor = new THREE.Color(this.opts.glowColor || '#ff3ea5');
    const gloveMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(this.opts.gloveColor || '#c0263f'), roughness: 0.35, metalness: 0.2 });
    const eyeMat = new THREE.MeshBasicMaterial({ color: glowColor.clone().lerp(new THREE.Color('#ffffff'), 0.3 - t * 0.3) });
    this.mats = [skinMat, clothMat, armorMat, eyeMat, gloveMat];

    const cap = (r, len, mat, seg = 10) => {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, seg), mat);
      m.castShadow = true;
      return m;
    };
    const limb = (parent, r, len, mat) => {
      // 피벗(관절)에서 아래로 매달린 사지
      const pivot = new THREE.Group();
      const mesh = cap(r, len, mat);
      mesh.position.y = -len / 2 - r * 0.2;
      pivot.add(mesh);
      parent.add(pivot);
      return { pivot, mesh, len: len + r * 0.4 };
    };

    const root = this.group;
    const body = new THREE.Group(); // 눕기/기울기용
    root.add(body);
    this.body = body;

    const thighLen = 0.42, shinLen = 0.40;
    const legR = 0.085 * lowerMul;
    const hipH = thighLen + shinLen + legR * 2 + 0.08;
    this.hipH = hipH;

    const hips = new THREE.Group();
    hips.position.y = hipH;
    body.add(hips);
    this.hips = hips;
    const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), clothMat);
    pelvis.scale.set(1.15 * Math.max(0.85, lowerMul * 0.9), 0.75, 0.85 * Math.max(0.85, lowerMul * 0.85));
    pelvis.castShadow = true;
    hips.add(pelvis);

    // 상체
    const spine = new THREE.Group();
    spine.position.y = 0.06;
    hips.add(spine);
    this.spine = spine;
    const chestW = 0.2 * upperMul;
    const torso = cap(0.16, 0.36, skinMat, 14);
    torso.position.y = 0.3;
    torso.scale.set(1.0 + (upperMul - 1) * 1.1, 1, 0.75 + (upperMul - 1) * 0.55);
    spine.add(torso);
    this.torso = torso;
    // 가슴 근육
    const pecs = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), skinMat);
    pecs.position.set(0, 0.42, 0.06 + u * 0.05);
    pecs.scale.set(1.25 * upperMul, 0.75 + u * 0.3, 0.6 + u * 0.4);
    pecs.castShadow = true;
    spine.add(pecs);
    // 벨트/바지
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.18, 0.1, 16), clothMat);
    belt.scale.set(1 + (upperMul - 1) * 0.4, 1, 0.8 + (upperMul - 1) * 0.3);
    belt.position.y = 0.06;
    spine.add(belt);

    // 머리
    const neck = new THREE.Group();
    neck.position.y = 0.62 + u * 0.02;
    spine.add(neck);
    this.neck = neck;
    const neckMesh = cap(0.06 + u * 0.04, 0.06, skinMat);
    neckMesh.position.y = 0.03;
    neck.add(neckMesh);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 14), skinMat);
    head.scale.set(0.92, 1.08, 1);
    head.position.y = 0.17;
    head.castShadow = true;
    neck.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 10, 0, TAU, 0, Math.PI * 0.55), clothMat);
    hair.position.y = 0.19; hair.rotation.x = -0.25;
    neck.add(hair);
    // 눈 (공격 스탯 → 발광)
    this.eyes = [];
    for (const sx of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), eyeMat);
      e.position.set(sx * 0.045, 0.19, 0.115);
      e.scale.set(1.4, 0.7, 0.6);
      neck.add(e);
      this.eyes.push(e);
    }

    // 팔
    const shoulderX = 0.2 + chestW * 0.7;
    const armR = 0.06 * upperMul;
    this.arms = {};
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      const shoulder = new THREE.Group();
      shoulder.position.set(sx * shoulderX, 0.5, 0);
      spine.add(shoulder);
      const delt = new THREE.Mesh(new THREE.SphereGeometry(armR * 1.5, 12, 10), skinMat);
      delt.castShadow = true;
      shoulder.add(delt);
      const upper = limb(shoulder, armR * 1.1, 0.26, skinMat);
      const elbow = new THREE.Group();
      elbow.position.y = -upper.len;
      upper.pivot.add(elbow);
      const fore = limb(elbow, armR, 0.24, skinMat);
      const fist = new THREE.Mesh(new THREE.SphereGeometry(armR * 1.12 + 0.012, 12, 10), gloveMat);
      fist.scale.set(1, 1.15, 1);
      fist.position.y = -fore.len - 0.02;
      fist.castShadow = true;
      fore.pivot.add(fist);
      this.arms[side] = { shoulder, upper: upper.pivot, elbow, fist, sx };
    }

    // 다리
    this.legs = {};
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      const hip = new THREE.Group();
      hip.position.set(sx * (0.09 + legR * 0.5), -0.02, 0);
      hips.add(hip);
      const thigh = limb(hip, legR * 1.15, thighLen - legR, clothMat);
      thigh.mesh.scale.set(1, 1, 1.05);
      const knee = new THREE.Group();
      knee.position.y = -thighLen;
      thigh.pivot.add(knee);
      const shin = limb(knee, legR * 0.95, shinLen - legR, clothMat);
      // 종아리 근육 (하체 스탯)
      const calf = new THREE.Mesh(new THREE.SphereGeometry(legR * 1.1, 10, 8), skinMat);
      calf.position.set(0, -shinLen * 0.35, -legR * 0.35);
      calf.scale.set(0.9, 1.6, 0.9);
      shin.pivot.add(calf);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.1 + legR * 0.3, 0.07, 0.22 + legR * 0.2), clothMat);
      foot.position.set(0, -shinLen - 0.02, 0.05);
      foot.castShadow = true;
      shin.pivot.add(foot);
      this.legs[side] = { hip, thigh: thigh.pivot, knee, foot, sx };
    }

    // 방어: 판금 장갑 (어깨·가슴)
    this.armor = [];
    if (d >= 0.15) {
      const sz = 0.6 + d;
      // 가슴을 감싸는 곡면 판금
      const plateR = 0.2;
      const chestPlate = new THREE.Mesh(new THREE.CylinderGeometry(plateR, plateR * 0.9, 0.26, 20, 1, true, -1.1, 2.2), armorMat);
      chestPlate.material.side = THREE.DoubleSide;
      chestPlate.position.set(0, 0.4, 0.02);
      chestPlate.scale.set(torso.scale.x * 1.05, Math.min(1.3, 0.75 + d * 0.8), torso.scale.z * 1.25 + u * 0.3);
      chestPlate.castShadow = true;
      spine.add(chestPlate);
      this.armor.push(chestPlate);
      for (const side of ['L', 'R']) {
        const pad = new THREE.Mesh(new THREE.SphereGeometry(armR * 1.9 * sz, 12, 8, 0, TAU, 0, Math.PI * 0.5), armorMat);
        pad.position.y = 0.03;
        pad.rotation.z = this.arms[side].sx * -0.35;
        pad.castShadow = true;
        this.arms[side].shoulder.add(pad);
        this.armor.push(pad);
      }
      if (d >= 0.4) {
        for (const side of ['L', 'R']) {
          const shinGuard = new THREE.Mesh(new THREE.BoxGeometry(legR * 2.1, shinLen * 0.7, 0.04), armorMat);
          shinGuard.position.set(0, -shinLen * 0.5, legR + 0.02);
          this.legs[side].knee.add(shinGuard);
          this.armor.push(shinGuard);
        }
      }
    }

    // 공격: 주먹·발끝 발광 오라
    this.auras = [];
    const glowMat = new THREE.SpriteMaterial({
      map: getGlowTexture(), color: glowColor, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
      opacity: 0,
    });
    this.glowMat = glowMat;
    const addAura = (parent, size) => {
      const sp = new THREE.Sprite(glowMat);
      sp.scale.setScalar(size);
      parent.add(sp);
      this.auras.push(sp);
    };
    if (t > 0.05) {
      for (const side of ['L', 'R']) {
        addAura(this.arms[side].fist, 0.25 + t * 0.55);
        addAura(this.legs[side].foot, 0.2 + t * 0.4);
      }
      const eyeGlowMat = glowMat.clone();
      this.eyeGlowMat = eyeGlowMat;
      for (const e of this.eyes) {
        const sp = new THREE.Sprite(eyeGlowMat);
        sp.scale.setScalar(0.08 + t * 0.25);
        e.add(sp);
      }
    }
    // 아이언 카운터 / 상태 오라
    const shieldMat = new THREE.MeshBasicMaterial({ color: '#9fd8ff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.shield = new THREE.Mesh(new THREE.SphereGeometry(0.95, 24, 16), shieldMat);
    this.shield.position.y = 0.95;
    this.shield.scale.set(0.75, 1.1, 0.75);
    root.add(this.shield);

    // 그림자용 원판 (모바일에서 그림자 끌 때)
    const blob = new THREE.Mesh(new THREE.CircleGeometry(0.45, 20), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.35, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.01;
    this.blob = blob;
    this.blobParent = root;

    // 전체 크기: 상체가 크면 약간 더 큰 키
    const scale = 1 + u * 0.08 + l * 0.05 - a * 0.03;
    body.scale.setScalar(scale);
    this.baseScale = scale;
  }

  setShadowBlob(scene) {
    scene.add(this.blob);
  }

  /** 프리뷰/대전 공용 업데이트. f: 시뮬레이션 파이터(없으면 프리뷰) */
  update(dt, f, extra = {}) {
    this.time += dt;
    const time = this.time;
    const [target, speed] = targetPoseFor(f, time);
    const k = 1 - Math.pow(1 - speed, dt * 60);
    lerpPose(this.pose, target, k);
    const p = this.pose;
    const { u, l, a, d, t } = this.k;

    // 호흡
    const idleBob = (!f || f.state === 'idle') ? Math.sin(time * 3.2) * 0.012 : 0;
    this.hips.position.y = this.hipH * (1 - p.drop * 0.55) + idleBob;
    this.body.position.y = 0;
    // 눕기: 뒤로 쓰러짐
    this.body.rotation.x = -p.lie * Math.PI / 2;
    this.body.position.y = p.lie * 0.15;
    this.body.position.z = -p.lie * 0.35;
    this.spine.rotation.x = p.lean + (u * 0.08);
    this.spine.rotation.y = p.twist;
    this.neck.rotation.x = p.headX - p.lean * 0.5;

    // 무게감: 상체형은 어깨를 웅크림
    const heavy = u * 0.25;
    for (const side of ['L', 'R']) {
      const arm = this.arms[side];
      const v = side === 'L' ? p.armL : p.armR;
      arm.upper.rotation.set(v[0], 0, arm.sx * (v[1] + heavy));
      arm.elbow.rotation.set(v[2], 0, 0);
      const leg = this.legs[side];
      const lv = side === 'L' ? p.legL : p.legR;
      leg.thigh.rotation.set(lv[0], 0, leg.sx * (p.spread + l * 0.1));
      leg.knee.rotation.set(lv[1], 0, 0);
      leg.foot.rotation.x = -lv[0] - lv[1] + (p.lie ? 0 : 0);
    }

    // 발광 / 이펙트
    const attacking = f && f.state === 'attack';
    const pulse = 0.75 + Math.sin(time * 7) * 0.25;
    if (this.glowMat) this.glowMat.opacity = Math.min(1, (t * 1.3) * pulse * (attacking ? 1.5 : 1));
    if (this.eyeGlowMat) this.eyeGlowMat.opacity = Math.min(1, 0.3 + t * 1.2);
    this.skinMat.emissiveIntensity = a * 0.22 + (f && f.flash ? f.flash * 0.12 : 0) + (extra.highlight || 0);
    if (f && f.flash) this.skinMat.emissive.set('#ffffff'); else this.skinMat.emissive.set('#3ee6ff');

    const armorOn = f && ((f.move === 'iron' && f.armor > 0) || f.state === 'attack' && f.move === 'ironStrike');
    this.shield.material.opacity += ((armorOn ? 0.28 + Math.sin(time * 20) * 0.08 : 0) - this.shield.material.opacity) * 0.3;
    this.shield.visible = this.shield.material.opacity > 0.01;

    // 그림자 원판
    this.blob.position.x = this.group.position.x;
    this.blob.position.z = this.group.position.z;
    const h = this.group.position.y;
    this.blob.scale.setScalar(Math.max(0.3, 1 - h * 0.25) * (1 + u * 0.3));

    // 페이즈 대시 중 반투명
    const phasing = f && f.move === 'phantom' && f.state === 'attack';
    this.setOpacity(phasing ? 0.35 : 1);
    void d;
  }

  setOpacity(o) {
    if (this._op === o) return;
    this._op = o;
    for (const m of this.mats) { m.transparent = o < 1; m.opacity = o; }
  }

  /** 월드 좌표 (이펙트용) */
  fistWorld(side = 'R') {
    const v = new THREE.Vector3();
    this.arms[side].fist.getWorldPosition(v);
    return v;
  }

  disposeMeshes() {
    if (!this.body) return;
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
    for (const m of this.mats || []) m.dispose();
    if (this.glowMat) this.glowMat.dispose();
    if (this.eyeGlowMat) this.eyeGlowMat.dispose();
    this.group.clear();
    if (this.blob) { this.blob.geometry.dispose(); this.blob.material.dispose(); this.blob.removeFromParent(); }
  }

  dispose() { this.disposeMeshes(); }
}

export { MOVES };
