import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildArenaMeshes, groundBelow, randomGroundPoint, FALL_Y, SPAWNS } from './arena';
import { Slime, stepPhysics, tune, N, BASE_MASS, RESPAWN_MASS, MIN_MASS } from './xpbd';
import { SlimeSurface, makeSlimeMaterial } from './metaballSurface';
import { resolveCombat, resetCombat, type CombatEvent } from './combatRules';
import { Bot, type Pellet } from './botAI';
import { SlimeTrail } from './trail';
import { flowFromPoint, updateFlows, ballsFor, resetFlows, type Ball } from './absorb';

const ROUND_TIME = 75;
const RESPAWN_DELAY = 1.8;
const FIXED_DT = 1 / 60;
const PELLETS = 30;
const PELLET_MASS = 0.07;

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x141a24);
scene.fog = new THREE.Fog(0x141a24, 38, 85);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.7;

scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x30283a, 0.8));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-10, 30, -14);
sun.target.position.set(0, 0, -4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 30, bottom: -30, near: 1, far: 80 });
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

buildArenaMeshes(scene);
const trail = new SlimeTrail(scene);

const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 200);

// ---------- actors ----------
const roster: { name: string; color: number; persona?: 'biter' | 'pouncer' | 'collector' }[] = [
  { name: '나', color: 0x3fd7ff },
  { name: '물기', color: 0xff4f64, persona: 'biter' },
  { name: '덮치기', color: 0xb17bff, persona: 'pouncer' },
  { name: '줍기', color: 0xffcf3d, persona: 'collector' },
];
const slimes = roster.map((r, i) => new Slime(r.name, r.color, i === 0));
const surfaces = roster.map((r) => new SlimeSurface(scene, r.color));
const bots = roster.slice(1).map((r, i) => new Bot(slimes[i + 1], r.persona!));
const player = slimes[0];

// pellets
const pelletMat = makeSlimeMaterial(0x9dff7a);
pelletMat.thickness = 0.3;
const pelletGeo = new THREE.SphereGeometry(0.22, 18, 12);
interface PelletObj extends Pellet { mesh: THREE.Mesh; t: number; phase: number }
const pellets: PelletObj[] = [];
for (let i = 0; i < PELLETS; i++) {
  const mesh = new THREE.Mesh(pelletGeo, pelletMat);
  mesh.castShadow = true;
  scene.add(mesh);
  pellets.push({ x: 0, y: 0, z: 0, alive: false, mesh, t: 0, phase: Math.random() * 6.28 });
}
function placePellet(p: PelletObj) {
  const [x, y, z] = randomGroundPoint();
  p.x = x; p.y = y + 0.2; p.z = z; p.alive = true;
  p.mesh.position.set(x, p.y, z);
}

// ---------- round state ----------
let timeLeft = ROUND_TIME;
let over = false;
let acc = 0;
const events: CombatEvent[] = [];
const peak = new Map<Slime, number>(); // best size reached this round

/** Respawn at the spawn point farthest from everyone else (infinite lives). */
function spawnSlime(s: Slime, idx: number, mass: number, initial = false) {
  let best = SPAWNS[idx % SPAWNS.length];
  if (!initial) {
    let bd = -1;
    for (const sp of SPAWNS) {
      let d = Infinity;
      for (const o of slimes) if (o !== s && o.alive) d = Math.min(d, Math.hypot(o.com[0] - sp[0], o.com[2] - sp[1]));
      d += Math.random() * 2;
      if (d > bd) { bd = d; best = sp; }
    }
  }
  const x = best[0] + (Math.random() - 0.5) * 1.2, z = best[1] + (Math.random() - 0.5) * 1.2;
  s.spawn(x, groundBelow(x, z, 5), z, mass, Math.random() * 6.28);
  s.respawnT = 0;
}

function resetRound() {
  timeLeft = ROUND_TIME; over = false; acc = 0;
  resetCombat();
  resetFlows();
  trail.reset();
  slimes.forEach((s, i) => { spawnSlime(s, [0, 1, 4, 3][i], BASE_MASS, true); peak.set(s, BASE_MASS); });
  pellets.forEach(placePellet);
  camTarget.copy(new THREE.Vector3(player.com[0], player.com[1], player.com[2]));
  endEl.classList.remove('show');
}

function knockOut(s: Slime) {
  s.alive = false;
  s.respawnT = RESPAWN_DELAY;
  s.inS = 0;
}

// ---------- input: drag anywhere, pull toward ----------
const stickEl = document.getElementById('stick')!;
const stickDot = stickEl.querySelector('.dot') as HTMLElement;
let drag: { id: number; x0: number; y0: number; x: number; y: number } | null = null;
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (e) => {
  if (drag) return;
  drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
  canvas.setPointerCapture(e.pointerId);
  stickEl.style.display = 'block';
  stickEl.style.left = e.clientX + 'px'; stickEl.style.top = e.clientY + 'px';
  stickDot.style.transform = 'translate(0px,0px)';
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  drag.x = e.clientX; drag.y = e.clientY;
});
const endDrag = (e: PointerEvent) => {
  if (!drag || e.pointerId !== drag.id) return;
  drag = null; stickEl.style.display = 'none';
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

function readInput() {
  if (!drag) { player.inS = 0; return; }
  const full = Math.min(window.innerWidth, window.innerHeight) * 0.28;
  let dx = drag.x - drag.x0, dy = drag.y - drag.y0;
  const len = Math.hypot(dx, dy);
  const vis = Math.min(len, 45);
  stickDot.style.transform = len > 0 ? `translate(${(dx / len) * vis}px,${(dy / len) * vis}px)` : '';
  if (len < 8) { player.inS = 0; return; }
  dx /= len; dy /= len;
  // camera looks toward +z with fixed yaw: screen right = -x, screen up = +z
  player.inX = -dx; player.inZ = -dy;
  player.inS = Math.min(1, (len - 8) / full);
}

// ---------- camera ----------
const camTarget = new THREE.Vector3();
function updateCamera(dt: number, snap = false) {
  const aspect = window.innerWidth / window.innerHeight;
  camera.aspect = aspect;
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const halfW = 7.2;                          // keep both lower-floor drop-offs in view
  const dist = THREE.MathUtils.clamp(halfW / (tanV * aspect), 17, 34);
  let tx = camTarget.x, ty = camTarget.y, tz = camTarget.z;
  if (player.alive) {
    tx = player.com[0] * 0.6; // lean toward arena centre so both sides stay visible
    ty = player.com[1]; tz = player.com[2];
  }
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.5);
  camTarget.x += (tx - camTarget.x) * k;
  camTarget.y += (ty - camTarget.y) * k;
  camTarget.z += (tz - camTarget.z) * k;
  const el = THREE.MathUtils.degToRad(56);
  camera.position.set(camTarget.x, camTarget.y + dist * Math.sin(el), camTarget.z - dist * Math.cos(el));
  camera.lookAt(camTarget.x, camTarget.y, camTarget.z + 5.5);
  camera.updateProjectionMatrix();
}

// ---------- HUD ----------
const hudEl = document.getElementById('hud')!;
const endEl = document.getElementById('end')!;
const survEl = document.getElementById('survivors')!;
const rankEl = document.getElementById('rank')!;
document.getElementById('again')!.addEventListener('click', resetRound);
const menuBtn = document.getElementById('menuBtn')!;
const menuEl = document.getElementById('menu')!;
menuBtn.addEventListener('click', () => menuEl.classList.toggle('open'));
for (const key of ['viscosity', 'gather', 'edgeHold'] as const) {
  const input = document.getElementById(key) as HTMLInputElement;
  const label = document.getElementById('v' + key[0].toUpperCase() + key.slice(1))!;
  input.value = String(tune[key]);
  label.textContent = tune[key].toFixed(2);
  input.addEventListener('input', () => { tune[key] = parseFloat(input.value); label.textContent = tune[key].toFixed(2); });
}
window.addEventListener('keydown', (e) => { if (e.key === 'r' || e.key === 'R') resetRound(); });

let hudT = 0;
function updateHud(dt: number) {
  hudT -= dt;
  if (hudT > 0) return;
  hudT = 0.08;
  const order = ranking();
  const myRank = order.indexOf(player) + 1;
  const state = player.alive
    ? `<span class="ok">${myRank}위</span>`
    : `<span class="dead">먹힘 · ${player.respawnT.toFixed(1)}s</span>`;
  hudEl.innerHTML = `⏱ ${timeLeft.toFixed(1)} · 크기 ${sizeOf(player).toFixed(2)} · ${state}`;
  rankEl.innerHTML = order.map((s, i) =>
    `<li class="${s === player ? 'me' : ''}${s.alive ? '' : ' out'}"><b>${i + 1}</b><i style="background:${hex(s.color)}"></i><span>${s.name}</span><em>${sizeOf(s).toFixed(2)}</em></li>`).join('');
}

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const sizeOf = (s: Slime) => (s.alive ? s.targetMass : 0);
/** Live ranking: biggest right now first; ties (e.g. both respawning) broken by best size this round. */
function ranking(): Slime[] {
  return [...slimes].sort((a, b) => sizeOf(b) - sizeOf(a) || (peak.get(b) ?? 0) - (peak.get(a) ?? 0));
}

function finishRound() {
  over = true;
  const order = ranking();
  survEl.innerHTML = order.map((s, i) =>
    `<li style="color:${hex(s.color)}">${i + 1}위 ${s.name} · 크기 ${sizeOf(s).toFixed(2)} <small>(최고 ${(peak.get(s) ?? 0).toFixed(2)})</small></li>`).join('');
  const r = order.indexOf(player) + 1;
  endEl.querySelector('h2')!.textContent = r === 1 ? '1위! 제일 큰 슬라임' : `${r}위`;
  endEl.classList.add('show');
  player.inS = 0; drag = null; stickEl.style.display = 'none';
}

// ---------- simulation ----------
function fixedStep(dt: number) {
  readInput();
  for (const b of bots) b.update(dt, slimes, pellets);
  if (over) { player.inS = 0; for (const s of slimes) s.inS = 0; }

  stepPhysics(slimes, dt);

  if (!over) {
    events.length = 0;
    resolveCombat(slimes, dt, events);
    for (const ev of events) if (ev.killed) knockOut(ev.loser);
  }

  for (let i = 0; i < slimes.length; i++) {
    const s = slimes[i];
    if (s.alive) {
      peak.set(s, Math.max(peak.get(s) ?? 0, s.targetMass));
      if (s.com[1] < FALL_Y || s.mass < MIN_MASS * 0.999) knockOut(s);
      else {
        // pellets
        const r = s.nodeR + 0.25;
        for (const p of pellets) {
          if (!p.alive) continue;
          if (Math.abs(p.x - s.com[0]) > 4 || Math.abs(p.z - s.com[2]) > 4) continue;
          for (let n = 0; n < N; n++) {
            const o = n * 3;
            if ((s.x[o] - p.x) ** 2 + (s.x[o + 1] - p.y) ** 2 + (s.x[o + 2] - p.z) ** 2 < r * r) {
              p.alive = false; p.t = 3 + Math.random() * 4; flowFromPoint(p.x, p.y, p.z, 0.24, s, PELLET_MASS); break;
            }
          }
        }
      }
    } else if (!over && s.respawnT > 0) {
      s.respawnT -= dt;
      if (s.respawnT <= 0) {
        spawnSlime(s, i, RESPAWN_MASS);
      }
    }
  }
  updateFlows(dt);
  for (const p of pellets) if (!p.alive) { p.t -= dt; if (p.t <= 0) placePellet(p); }

  if (!over) {
    timeLeft = Math.max(0, timeLeft - dt);
    if (timeLeft <= 0) finishRound();
  }
}

const extraBalls: Ball[] = [];
let last = performance.now();
let clock = 0;
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  clock += dt;
  acc += dt;
  let steps = 0;
  while (acc >= FIXED_DT && steps < 3) { fixedStep(FIXED_DT); acc -= FIXED_DT; steps++; }
  if (steps === 3) acc = 0;

  for (let i = 0; i < slimes.length; i++) surfaces[i].update(slimes[i], dt, ballsFor(slimes[i], extraBalls));
  for (const p of pellets) {
    p.mesh.visible = p.alive;
    if (p.alive) {
      const s = 1 + 0.12 * Math.sin(clock * 3 + p.phase);
      p.mesh.scale.set(s, 1 / s, s);
      p.mesh.position.y = p.y - 0.03 * (s - 1) * 8;
    }
  }
  trail.update(slimes, dt);
  updateCamera(dt);
  updateHud(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function onResize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  updateCamera(0, true);
}
window.addEventListener('resize', onResize);

resetRound();
updateCamera(0, true);
requestAnimationFrame(frame);

if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__slime = { slimes, surfaces, camera, scene };
