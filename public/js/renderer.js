// 대전 씬 렌더링: 스테이지, 카메라, 이펙트(타격 스파크, 투사체, 잔상, 충격파)
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CharacterModel, getGlowTexture } from './character.js';
import { STAGE_HALF, PROJECTILES } from './core/sim.js';

const LOW_POWER = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.hardwareConcurrency || 4) <= 4;

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !LOW_POWER, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, LOW_POWER ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = !LOW_POWER;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  return renderer;
}

let envTex = null;
function environment(renderer) {
  if (!envTex) {
    const pm = new THREE.PMREMGenerator(renderer);
    envTex = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
  }
  return envTex;
}

function floorTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#12131c';
  g.fillRect(0, 0, 512, 512);
  g.strokeStyle = 'rgba(62,230,255,0.35)';
  g.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, 512); g.stroke();
    g.beginPath(); g.moveTo(0, i * 64); g.lineTo(512, i * 64); g.stroke();
  }
  g.fillStyle = 'rgba(255,62,165,0.08)';
  for (let i = 0; i < 40; i++) g.fillRect((i * 97) % 512, (i * 211) % 512, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(8, 3);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function buildStage(scene) {
  scene.background = new THREE.Color('#07080d');
  scene.fog = new THREE.Fog('#07080d', 18, 42);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 14),
    new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: 0.35, metalness: 0.6 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = -2;
  floor.receiveShadow = true;
  scene.add(floor);

  // 링 경계 네온 라인
  const lineMat = new THREE.MeshBasicMaterial({ color: '#3ee6ff' });
  for (const z of [1.6, -1.6]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(STAGE_HALF * 2 + 1.2, 0.03, 0.03), lineMat);
    bar.position.set(0, 0.02, z);
    scene.add(bar);
  }
  const wallMat = new THREE.MeshBasicMaterial({ color: '#ff3ea5' });
  for (const x of [-STAGE_HALF - 0.6, STAGE_HALF + 0.6]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.2, 0.08), wallMat);
    post.position.set(x, 1.6, 0);
    scene.add(post);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: getGlowTexture(), color: '#ff3ea5', blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.6 }));
    glow.position.set(x, 3.2, 0);
    glow.scale.setScalar(1.2);
    scene.add(glow);
  }

  // 배경 도시 실루엣
  const city = new THREE.Group();
  const bMat = new THREE.MeshStandardMaterial({ color: '#0d0f18', roughness: 0.9 });
  const winColors = ['#3ee6ff', '#ff3ea5', '#ffd23f'];
  for (let i = 0; i < 34; i++) {
    const w = 1.2 + ((i * 37) % 10) / 4;
    const h = 3 + ((i * 53) % 17) / 1.3;
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 1.5), bMat);
    b.position.set(-24 + i * 1.5, h / 2, -14 - ((i * 13) % 5));
    city.add(b);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.7, 0.06), new THREE.MeshBasicMaterial({ color: winColors[i % 3], transparent: true, opacity: 0.55 }));
    strip.position.set(b.position.x, h * (0.3 + ((i * 7) % 5) / 10), b.position.z + 0.76);
    city.add(strip);
  }
  scene.add(city);

  // 배경 네온 간판
  const sc = document.createElement('canvas');
  sc.width = 1024; sc.height = 192;
  const g = sc.getContext('2d');
  g.font = '900 140px "Black Han Sans", "Arial Black", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = '#3ee6ff'; g.shadowBlur = 24;
  g.fillStyle = '#3ee6ff'; g.fillText('STAT', 330, 100);
  g.shadowColor = '#ff3ea5';
  g.fillStyle = '#ff3ea5'; g.fillText('CHANGER', 700, 100);
  const signTex = new THREE.CanvasTexture(sc);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(14, 2.6), new THREE.MeshBasicMaterial({ map: signTex, transparent: true, depthWrite: false }));
  sign.position.set(0, 9.5, -12);
  scene.add(sign);
  document.fonts?.ready?.then(() => {
    g.clearRect(0, 0, sc.width, sc.height);
    g.shadowColor = '#3ee6ff'; g.fillStyle = '#3ee6ff'; g.fillText('STAT', 330, 100);
    g.shadowColor = '#ff3ea5'; g.fillStyle = '#ff3ea5'; g.fillText('CHANGER', 700, 100);
    signTex.needsUpdate = true;
  });

  // 조명
  scene.add(new THREE.HemisphereLight('#a9c2ff', '#2a1a2a', 1.0));
  const fill = new THREE.DirectionalLight('#dfe8ff', 0.9);
  fill.position.set(0, 2.5, 12);
  scene.add(fill);
  const key = new THREE.DirectionalLight('#ffffff', 2.6);
  key.position.set(3, 9, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -11; key.shadow.camera.right = 11;
  key.shadow.camera.top = 6; key.shadow.camera.bottom = -2;
  key.shadow.bias = -0.0005;
  scene.add(key);
  const rimL = new THREE.PointLight('#3ee6ff', 30, 16);
  rimL.position.set(-6, 3.5, -2.5);
  scene.add(rimL);
  const rimR = new THREE.PointLight('#ff3ea5', 30, 16);
  rimR.position.set(6, 3.5, -2.5);
  scene.add(rimR);
}

// ── 파티클 / 이펙트 ─────────────────────────────────────────
class Effects {
  constructor(scene) {
    this.scene = scene;
    this.items = [];
    this.tex = getGlowTexture();
  }

  sprite(color, size, pos, life, vel = new THREE.Vector3(), grow = 0) {
    const mat = new THREE.SpriteMaterial({ map: this.tex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const s = new THREE.Sprite(mat);
    s.position.copy(pos);
    s.scale.setScalar(size);
    this.scene.add(s);
    this.items.push({ obj: s, life, max: life, vel, grow, size });
    return s;
  }

  burst(x, y, color, power = 1, count = 14) {
    const pos = new THREE.Vector3(x, y, 0.3);
    this.sprite(color, 0.6 + power * 0.9, pos, 0.18, new THREE.Vector3(), 5);
    this.sprite('#ffffff', 0.35 + power * 0.4, pos, 0.12);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 6 * power;
      const v = new THREE.Vector3(Math.cos(a) * sp, Math.sin(a) * sp, (Math.random() - 0.5) * 3);
      this.sprite(color, 0.08 + Math.random() * 0.14, pos, 0.25 + Math.random() * 0.25, v);
    }
  }

  ring(x, y, color, size = 1.5, life = 0.35, flat = false) {
    const geo = new THREE.RingGeometry(0.6, 0.75, 40);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, 0.2);
    if (flat) m.rotation.x = -Math.PI / 2;
    m.scale.setScalar(0.2);
    this.scene.add(m);
    this.items.push({ obj: m, life, max: life, vel: new THREE.Vector3(), ringTo: size, mesh: true });
  }

  ghost(model, color) {
    // 민첩 잔상: 몸통 실루엣 캡슐
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
    const g = new THREE.Group();
    const s = model.body.scale.x;
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.55, 3, 8), mat);
    torso.position.y = (model.hips.position.y + 0.35) * s;
    g.add(torso);
    const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.6, 3, 8), mat);
    legs.position.y = model.hips.position.y * 0.5 * s;
    g.add(legs);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), mat);
    head.position.y = (model.hips.position.y + 0.85) * s;
    g.add(head);
    g.position.copy(model.group.position);
    g.rotation.copy(model.group.rotation);
    this.scene.add(g);
    this.items.push({ obj: g, life: 0.28, max: 0.28, vel: new THREE.Vector3(), ghostMat: mat });
  }

  update(dt) {
    for (const it of this.items) {
      it.life -= dt;
      const r = Math.max(0, it.life / it.max);
      it.obj.position.addScaledVector(it.vel, dt);
      it.vel.multiplyScalar(0.9);
      if (it.ringTo) {
        it.obj.scale.setScalar(0.2 + (1 - r) * it.ringTo);
        it.obj.material.opacity = r;
      } else if (it.ghostMat) {
        it.ghostMat.opacity = r * 0.35;
      } else {
        if (it.grow) it.obj.scale.setScalar(it.size + (1 - r) * it.grow * it.size * 0.3);
        it.obj.material.opacity = r;
      }
    }
    const dead = this.items.filter((i) => i.life <= 0);
    for (const it of dead) {
      it.obj.removeFromParent();
      it.obj.traverse?.((o) => { o.geometry?.dispose(); });
      if (it.obj.material) it.obj.material.dispose();
      if (it.ghostMat) it.ghostMat.dispose();
    }
    this.items = this.items.filter((i) => i.life > 0);
  }

  clear() {
    for (const it of this.items) it.obj.removeFromParent();
    this.items = [];
  }
}

// ── 투사체 메쉬 ────────────────────────────────────────────
function projectileMesh(kind, color) {
  const g = new THREE.Group();
  if (kind === 'wave') {
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    g.add(core);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: getGlowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.scale.set(1.6, 1.0, 1);
    g.add(glow);
    const tail = new THREE.Sprite(new THREE.SpriteMaterial({ map: getGlowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.5 }));
    tail.scale.set(2.4, 0.5, 1);
    tail.position.x = -0.6;
    tail.userData.tail = true;
    g.add(tail);
    g.position.y = (PROJECTILES.wave.h[0] + PROJECTILES.wave.h[1]) / 2;
  } else {
    // 지진파: 바닥을 타고 퍼지는 충격파 + 바위 파편
    const mat = new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const arc = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 0.5, 20, 1, true, 0, Math.PI), mat);
    arc.rotation.z = Math.PI / 2;
    arc.position.y = 0.25;
    g.add(arc);
    const rockMat = new THREE.MeshStandardMaterial({ color: '#6b5f55', roughness: 1 });
    for (let i = 0; i < 5; i++) {
      const r = new THREE.Mesh(new THREE.DodecahedronGeometry(0.08 + Math.random() * 0.08), rockMat);
      r.position.set((Math.random() - 0.5) * 0.6, 0.1 + Math.random() * 0.4, (Math.random() - 0.5) * 0.6);
      r.userData.rock = Math.random() * 10;
      g.add(r);
    }
  }
  return g;
}

// ── 대전 씬 ─────────────────────────────────────────────────
export class BattleScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = createRenderer(canvas);
    this.scene = new THREE.Scene();
    this.scene.environment = environment(this.renderer);
    this.scene.environmentIntensity = 0.6;
    buildStage(this.scene);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
    this.camera.position.set(0, 2.2, 13);
    this.camTarget = new THREE.Vector3(0, 1.2, 0);
    this.shake = 0;
    this.effects = new Effects(this.scene);
    this.models = [];
    this.projMeshes = new Map();
    this.slowmo = 0;

    this.composer = null;
    if (!LOW_POWER) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.7, 0.5, 0.82);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
    this.resize();
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
  }

  setFighters(profiles) {
    for (const m of this.models) { m.dispose(); m.group.removeFromParent(); }
    const glow = ['#ff3ea5', '#3ee6ff'];
    const cloth = ['#3a1d40', '#16384a'];
    const glove = ['#d6245e', '#1f9bc2'];
    this.models = profiles.map((p, i) => {
      const m = new CharacterModel(p, { glowColor: glow[i], clothColor: cloth[i], gloveColor: glove[i] });
      this.scene.add(m.group);
      if (!this.renderer.shadowMap.enabled) m.setShadowBlob(this.scene);
      return m;
    });
    this.ghostTimer = [0, 0];
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) {
      this.composer.setSize(w, h);
      this.bloom.resolution.set(w / 2, h / 2);
    }
  }

  /** 시뮬레이션 이벤트 → 시각 효과 */
  handleEvents(events) {
    const colors = ['#ff3ea5', '#3ee6ff'];
    for (const e of events) {
      switch (e.type) {
        case 'hit': {
          const pw = Math.min(2, e.power / 60);
          this.effects.burst(e.x, e.y, e.special ? '#ffd23f' : colors[e.by], pw, 10 + Math.round(pw * 8));
          this.shake = Math.max(this.shake, 0.05 + pw * 0.1);
          break;
        }
        case 'block':
          this.effects.burst(e.x, e.y, '#9fd8ff', 0.4, 6);
          this.effects.ring(e.x, e.y, '#9fd8ff', 1.2, 0.2);
          break;
        case 'guardbreak':
          this.effects.burst(e.x, e.y, '#ff7a45', 1.6, 24);
          this.effects.ring(e.x, e.y, '#ff7a45', 3, 0.4);
          this.shake = 0.35;
          break;
        case 'armor':
          this.effects.ring(e.x, e.y, '#9fd8ff', 2.4, 0.35);
          this.effects.burst(e.x, e.y, '#9fd8ff', 0.8, 10);
          break;
        case 'throw':
          this.effects.burst(e.x, 0.3, '#ffffff', 1.2, 18);
          this.effects.ring(e.x, 0.05, '#ffffff', 3, 0.4, true);
          this.shake = 0.3;
          break;
        case 'grab':
          this.effects.ring(e.x, e.y, '#ffffff', 1, 0.2);
          break;
        case 'tech':
          this.effects.burst(e.x, e.y, '#ffffff', 0.6, 10);
          break;
        case 'quakeFire':
          this.effects.ring(e.x, 0.05, '#ffd23f', 3, 0.5, true);
          this.shake = 0.2;
          break;
        case 'waveFire':
          this.effects.burst(e.x, e.y, colors[e.who], 0.8, 8);
          break;
        case 'phantom':
          this.effects.burst(e.x, e.y, '#3ee6ff', 0.7, 12);
          break;
        case 'skill':
          this.effects.ring(e.x, e.y, colors[e.who], 1.4, 0.3);
          break;
        case 'clash':
          this.effects.burst(e.x, e.y, '#ffffff', 1.4, 20);
          break;
        case 'ko':
          this.slowmo = 1.2;
          this.shake = 0.5;
          break;
        case 'jump':
          this.effects.ring(e.x, 0.04, '#ffffff', 0.8, 0.25, true);
          break;
        default:
      }
    }
  }

  syncProjectiles(projectiles) {
    const alive = new Set();
    const colors = ['#ff3ea5', '#3ee6ff'];
    for (const p of projectiles) {
      const key = p;
      alive.add(key);
      let mesh = this.projMeshes.get(key);
      if (!mesh) {
        mesh = projectileMesh(p.kind, colors[p.owner]);
        this.scene.add(mesh);
        this.projMeshes.set(key, mesh);
      }
      mesh.position.x = p.x;
      mesh.scale.x = p.dir;
      if (p.kind === 'wave') {
        const s = 0.7 + p.halfW * 1.2;
        mesh.scale.set(p.dir * s, s, s);
      } else {
        const s = p.halfW / 0.45;
        mesh.scale.set(p.dir * s, s, s);
        mesh.children.forEach((c) => {
          if (c.userData.rock !== undefined) c.position.y = 0.1 + Math.abs(Math.sin(p.age * 0.3 + c.userData.rock)) * 0.5;
        });
      }
    }
    for (const [key, mesh] of this.projMeshes) {
      if (!alive.has(key)) {
        this.effects.burst(mesh.position.x, mesh.position.y || 0.3, '#ffffff', 0.5, 6);
        mesh.removeFromParent();
        mesh.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
        this.projMeshes.delete(key);
      }
    }
  }

  render(m, dt) {
    const real = dt;
    if (this.slowmo > 0) { this.slowmo -= real; dt *= 0.35; }
    const fs = m.fighters;
    fs.forEach((f, i) => {
      const model = this.models[i];
      if (!model) return;
      model.group.position.set(f.x, f.y, 0);
      // 정면 3/4 시점으로 살짝 카메라를 향함
      const targetRot = f.facing === 1 ? Math.PI / 2 - 0.45 : -Math.PI / 2 + 0.45;
      const cur = model.group.rotation.y;
      model.group.rotation.y = cur + (targetRot - cur) * Math.min(1, dt * 18);
      model.update(dt, f);
      // 민첩 잔상
      const fast = Math.abs(f.vx) > f.c.walkSpeed * 1.2 || f.move === 'phantom';
      const agi = f.c.stats.agility;
      if (fast && agi >= 15) {
        this.ghostTimer[i] -= dt;
        if (this.ghostTimer[i] <= 0) {
          this.effects.ghost(model, i === 0 ? '#ff3ea5' : '#3ee6ff');
          this.ghostTimer[i] = 0.045 + (1 - agi / 100) * 0.05;
        }
      }
    });
    this.syncProjectiles(m.projectiles);
    this.effects.update(dt);

    // 카메라: 두 파이터 중앙 추적 + 거리 줌
    const mid = (fs[0].x + fs[1].x) / 2;
    const dist = Math.abs(fs[0].x - fs[1].x);
    const aspect = this.camera.aspect;
    const zoom = Math.max(8.5, (dist + 4.2) * 1.45 / Math.min(1.6, Math.max(0.55, aspect)) + 2);
    const maxY = Math.max(fs[0].y, fs[1].y);
    const tx = Math.max(-STAGE_HALF + 3, Math.min(STAGE_HALF - 3, mid));
    this.camTarget.x += (tx - this.camTarget.x) * Math.min(1, real * 5);
    this.camTarget.y += (1.25 + maxY * 0.35 - this.camTarget.y) * Math.min(1, real * 4);
    const cam = this.camera;
    cam.position.x += (this.camTarget.x - cam.position.x) * Math.min(1, real * 5);
    cam.position.z += (zoom - cam.position.z) * Math.min(1, real * 3);
    cam.position.y = this.camTarget.y + 0.9;
    if (this.shake > 0) {
      cam.position.x += (Math.random() - 0.5) * this.shake;
      cam.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - real * 1.5);
    }
    cam.lookAt(this.camTarget);

    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    for (const m of this.models) m.dispose();
    this.effects.clear();
    this.composer?.dispose?.();
    this.renderer.dispose();
  }
}

// ── 스탯 커스텀 3D 프리뷰 ───────────────────────────────────
export class PreviewScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = createRenderer(canvas);
    this.renderer.shadowMap.enabled = false;
    this.scene = new THREE.Scene();
    this.scene.environment = environment(this.renderer);
    this.scene.environmentIntensity = 0.7;
    this.scene.background = null;
    this.renderer.setClearColor(0x000000, 0);
    this.scene.add(new THREE.HemisphereLight('#9fb8ff', '#20101a', 0.9));
    const key = new THREE.DirectionalLight('#ffffff', 2.4);
    key.position.set(2, 5, 4);
    this.scene.add(key);
    const rim = new THREE.PointLight('#ff3ea5', 14, 8);
    rim.position.set(-2, 2.5, -2);
    this.scene.add(rim);
    const rim2 = new THREE.PointLight('#3ee6ff', 14, 8);
    rim2.position.set(2, 1.5, -2);
    this.scene.add(rim2);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 0.06, 40), new THREE.MeshStandardMaterial({ color: '#141724', metalness: 0.7, roughness: 0.3, emissive: '#0c3a44', emissiveIntensity: 0.6 }));
    disc.position.y = -0.03;
    this.scene.add(disc);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    this.camera.position.set(0, 1.25, 4.6);
    this.camera.lookAt(0, 0.95, 0);
    this.model = null;
    this.angle = 0.5;
    this.dragging = false;
    this.bindDrag();
    this.running = true;
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  bindDrag() {
    let lx = 0;
    this.canvas.addEventListener('pointerdown', (e) => { this.dragging = true; lx = e.clientX; this.canvas.setPointerCapture(e.pointerId); });
    this.canvas.addEventListener('pointermove', (e) => { if (this.dragging) { this.angle += (e.clientX - lx) * 0.01; lx = e.clientX; } });
    this.canvas.addEventListener('pointerup', () => { this.dragging = false; });
  }

  setProfile(profile) {
    if (!this.model) {
      this.model = new CharacterModel(profile, { glowColor: '#ff3ea5', clothColor: '#1f2233' });
      this.scene.add(this.model.group);
    } else {
      this.model.build(profile);
    }
  }

  loop(now) {
    if (!this.running) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w && h && (this.canvas.width !== Math.floor(w * this.renderer.getPixelRatio()) || this.canvas.height !== Math.floor(h * this.renderer.getPixelRatio()))) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    if (!this.dragging) this.angle += dt * 0.5;
    if (this.model) {
      this.model.group.rotation.y = this.angle;
      this.model.update(dt, null);
    }
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.loop);
  }

  dispose() {
    this.running = false;
    this.model?.dispose();
    this.renderer.dispose();
  }
}
