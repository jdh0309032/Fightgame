import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildArenaMeshes, groundBelow, randomGroundPoint, FALL_Y, SPAWNS, ROOM, TOILET, SINK, TUB, SHOWER } from './arena';
import { Slime, stepPhysics, tune, N, BASE_MASS, RESPAWN_MASS, MIN_MASS, MAX_MASS } from './xpbd';
import { SlimeSurface, makeSlimeMaterial } from './metaballSurface';
import { resolveCombat, resetCombat, type CombatEvent } from './combatRules';
import { Bot, type Pellet } from './botAI';
import { SlimeTrail } from './trail';
import { flowFromPoint, flowFromSlime, updateFlows, ballsFor, resetFlows, type Ball } from './absorb';
import { Net } from './net';
import { Gimmicks } from './gimmicks';

const RESPAWN_DELAY = 1.8;
const FIXED_DT = 1 / 60;
const PELLETS = 60;
const PELLET_MASS = 0.07;

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b1916);
scene.fog = new THREE.Fog(0x1b1916, 90, 170);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;

// a bright, soft-lit bathroom: sky fill, a big soft key from above-left, recessed warm downlights
scene.add(new THREE.HemisphereLight(0xfff6ea, 0x6e6152, 0.75));
const sun = new THREE.DirectionalLight(0xfff4e6, 1.6);
sun.position.set(-22, 50, -14);
sun.target.position.set(0, 0, 0);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -ROOM.x - 4, right: ROOM.x + 4, top: ROOM.z + 4, bottom: -ROOM.z - 4, near: 1, far: 130 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.04;
sun.shadow.radius = 5;
scene.add(sun, sun.target);
{
  for (const [x, z] of [[TOILET.center[0], TOILET.center[1] - 3], [SINK.drain[0], SINK.drain[1] - 4], [(TUB.inner[0] + TUB.inner[1]) / 2, -30],
    [SHOWER.drain[0], SHOWER.drain[1]], [0, 14], [0, -14], [-18, 0], [18, 0]]) {
    const spot = new THREE.SpotLight(0xffd7a8, 520, 48, 0.7, 0.9, 1.6);
    spot.position.set(x, 25, z);
    spot.target.position.set(x, 0, z);
    scene.add(spot, spot.target);
  }
}

/** Reflections of the room itself: once the furniture has loaded, bake the bathroom into the environment map. */
function bakeRoomReflections() {
  const hidden: THREE.Object3D[] = [];
  for (const s of surfaces.values()) for (const o of s.objects()) if (o.visible) { o.visible = false; hidden.push(o); }
  const old = scene.environment;
  scene.environment = null;
  const rt = pmrem.fromScene(scene, 0.02, 0.5, 200, { position: new THREE.Vector3(0, 7, 0) });
  for (const o of hidden) o.visible = true;
  scene.environment = rt.texture;
  scene.environmentIntensity = 0.9;
  if (old && old !== rt.texture) old.dispose();
}

buildArenaMeshes(scene).then(() => { setTimeout(bakeRoomReflections, 400); setTimeout(bakeRoomReflections, 2500); });
const gimmicks = new Gimmicks(scene);
const trail = new SlimeTrail(scene);

const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 200);

// ---------- actors ----------
const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const PLAYER_COLORS = [0x3fd7ff, 0x4dffa6, 0xff8a3d, 0xff6fd8, 0x6f8bff, 0xc8ff4d, 0x3dffe6, 0xffffff];
const myColor = PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)];
let myName = (store.get('slime.name') || '슬라임' + Math.floor(10 + Math.random() * 90)).slice(0, 12);
const roster: { name: string; color: number; persona?: 'biter' | 'pouncer' | 'collector' }[] = [
  { name: myName, color: myColor },
  { name: '물기', color: 0xff4f64, persona: 'biter' },
  { name: '덮치기', color: 0xb17bff, persona: 'pouncer' },
  { name: '줍기', color: 0xffcf3d, persona: 'collector' },
  { name: '쫓기', color: 0x39e07a, persona: 'biter' },
  { name: '모으기', color: 0xff9ad5, persona: 'collector' },
];
const slimes = roster.map((r, i) => new Slime(r.name, r.color, i === 0));
slimes[0].id = Math.random().toString(36).slice(2, 10);
slimes.slice(1).forEach((s, i) => { s.id = 'b' + (i + 1); });
const surfaces = new Map<Slime, SlimeSurface>(roster.map((r, i) => [slimes[i], new SlimeSurface(scene, r.color)]));
const bots = roster.slice(1).map((r, i) => new Bot(slimes[i + 1], r.persona!));
const botSlimes = bots.map((b) => b.slime);
const player = slimes[0];
let botsLocal = true;

// pellets
const pelletMat = makeSlimeMaterial(0x9dff7a);
pelletMat.thickness = 0.3;
const pelletGeo = new THREE.SphereGeometry(0.22, 18, 12);
interface PelletObj extends Pellet { mesh: THREE.Mesh; t: number; phase: number; gen: number }
const pellets: PelletObj[] = [];
for (let i = 0; i < PELLETS; i++) {
  const mesh = new THREE.Mesh(pelletGeo, pelletMat);
  mesh.castShadow = true;
  scene.add(mesh);
  pellets.push({ x: 0, y: 0, z: 0, alive: false, mesh, t: 0, phase: Math.random() * 6.28, gen: 0 });
}
/** Same (index, generation) -> same spot and delay on every client. */
function rngFor(i: number, gen: number) {
  let a = (i * 7919 + gen * 104729 + 12345) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pelletGens = pellets.map(() => 0);
function placePellet(p: PelletObj) {
  const [x, y, z] = randomGroundPoint(rngFor(pellets.indexOf(p), p.gen));
  p.x = x; p.y = y + 0.2; p.z = z; p.alive = true;
  p.mesh.position.set(x, p.y, z);
}

function eatPellet(i: number, gen: number) {
  const p = pellets[i];
  p.gen = pelletGens[i] = gen;
  p.alive = false;
  p.t = 3 + rngFor(i, gen)() * 4;
}

gimmicks.food = {
  pellets,
  eat: (i) => eatPellet(i, pellets[i].gen + 1),
  drop(x, z, n, dirX) {
    // reuse eaten pellets first, then the ones farthest away
    const order = pellets.map((p, i) => i).sort((a, b) => Number(pellets[a].alive) - Number(pellets[b].alive) ||
      Math.hypot(pellets[b].x - x, pellets[b].z - z) - Math.hypot(pellets[a].x - x, pellets[a].z - z));
    for (let k = 0; k < n && k < order.length; k++) {
      const p = pellets[order[k]];
      const px = x + dirX * (1.4 + k * 1.3), pz = z + (Math.random() - 0.5) * 1.2;
      p.x = px; p.z = pz; p.y = groundBelow(px, pz, 3) + 0.2; p.alive = true;
      p.mesh.position.set(px, p.y, pz);
    }
  },
};

// ---------- multiplayer ----------
const net = new Net({
  locals: () => (botsLocal ? [player, ...botSlimes] : [player]),
  bots: botSlimes,
  addProxy(id, name, color) {
    const s = new Slime(name, color);
    s.id = id; s.remote = true; s.alive = false;
    slimes.push(s);
    surfaces.set(s, new SlimeSurface(scene, color));
    peak.set(s, 0);
    return s;
  },
  removeProxy(s) {
    const i = slimes.indexOf(s);
    if (i >= 0) slimes.splice(i, 1);
    surfaces.get(s)?.dispose(scene);
    surfaces.delete(s);
    peak.delete(s);
  },
  setBotsLocal(local) {
    botsLocal = local;
    for (const b of botSlimes) {
      b.remote = !local;
      if (local) {
        // take over from the last state the old host sent
        if (b.alive) b.spawn(b.com[0], groundBelow(b.com[0], b.com[2], b.com[1] + 1), b.com[2], Math.max(b.targetMass, RESPAWN_MASS), b.heading);
        else b.respawnT = Math.max(b.respawnT, 0.5);
      }
    }
  },
  onHit(from, to, amount, whole) {
    if (!to.alive) return;
    if (from) flowFromSlime(from, to, amount, whole);
    else to.targetMass = Math.min(MAX_MASS, to.targetMass + amount);
  },
  pelletGens,
  onPelletGen: eatPellet,
});

// ---------- state ----------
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

function startGame() {
  acc = 0;
  resetCombat();
  resetFlows();
  trail.reset();
  slimes.forEach((s, i) => { spawnSlime(s, [0, 1, 4, 3, 10, 11][i] ?? i, BASE_MASS, i > 0); peak.set(s, BASE_MASS); });
  pellets.forEach(placePellet);
  camTarget.copy(new THREE.Vector3(player.com[0], player.com[1], player.com[2]));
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
  const halfW = 7.5 + 2 * Math.min(player.scale, 3); // close enough to read the props; bigger slimes see further
  const dist = THREE.MathUtils.clamp(halfW / (tanV * aspect), 15, 46);
  let tx = camTarget.x, ty = camTarget.y, tz = camTarget.z;
  if (player.alive) {
    tx = THREE.MathUtils.clamp(player.com[0], -ROOM.x + 4, ROOM.x - 4); // follow sideways all the way to the walls
    ty = player.com[1]; tz = Math.max(player.com[2], -ROOM.z + 8); // don't frame the void past the near wall
  }
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.5);
  camTarget.x += (tx - camTarget.x) * k;
  camTarget.y += (ty - camTarget.y) * k;
  camTarget.z += (tz - camTarget.z) * k;
  const el = THREE.MathUtils.degToRad(56);
  camera.position.set(camTarget.x, camTarget.y + dist * Math.sin(el), camTarget.z - dist * Math.cos(el));
  camera.lookAt(camTarget.x, camTarget.y, camTarget.z + 3.5);
  camera.updateProjectionMatrix();
}

// ---------- HUD ----------
const hudEl = document.getElementById('hud')!;
const toastEl = document.getElementById('toast')!;
let toastTimer = 0;
function toast(text: string) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 1600);
}
const rankEl = document.getElementById('rank')!;
const nameEl = document.getElementById('nick') as HTMLInputElement;
nameEl.value = myName;
nameEl.addEventListener('change', () => {
  const v = nameEl.value.trim().slice(0, 12);
  if (!v) { nameEl.value = myName; return; }
  myName = player.name = v;
  store.set('slime.name', v);
});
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
  const who = net.room ? (net.online ? `👥 ${net.others + 1}명` : '연결 중…') + (net.status ? ` · ${net.status}` : '') : `혼자 (${net.status})`;
  hudEl.innerHTML = `${vol(sizeOf(player))} · ${state} · <span class="net">${who}</span>`;
  // names come from other players: text only
  while (rankEl.children.length < order.length) {
    const li = document.createElement('li');
    li.append(document.createElement('b'), document.createElement('i'), document.createElement('span'), document.createElement('em'));
    rankEl.append(li);
  }
  while (rankEl.children.length > order.length) rankEl.lastElementChild!.remove();
  order.forEach((s, i) => {
    const li = rankEl.children[i] as HTMLElement;
    li.className = (s === player ? 'me' : '') + (s.alive ? '' : ' out');
    const [b, dot, span, em] = Array.from(li.children) as HTMLElement[];
    b.textContent = String(i + 1);
    dot.style.background = hex(s.color);
    span.textContent = s.name;
    em.textContent = vol(sizeOf(s));
  });
}

/** Size as goo volume: mass 1 = 250 ml; switches to litres from 1 L. */
const ML_PER_MASS = 250;
function vol(m: number) {
  const ml = m * ML_PER_MASS;
  if (ml < 1000) return `${Math.round(ml)} ml`;
  const l = ml / 1000;
  return `${l < 10 ? l.toFixed(2) : l.toFixed(1)} L`;
}
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const sizeOf = (s: Slime) => (s.alive ? s.targetMass : 0);
/** Live ranking: biggest right now first; ties (e.g. both respawning) broken by best size this round. */
function ranking(): Slime[] {
  return [...slimes].sort((a, b) => sizeOf(b) - sizeOf(a) || (peak.get(b) ?? 0) - (peak.get(a) ?? 0));
}

// ---------- simulation ----------
function fixedStep(dt: number) {
  readInput();
  if (botsLocal) for (const b of bots) b.update(dt, slimes, pellets);
  net.tick(dt);
  const now = performance.now() / 1000;
  for (const s of slimes) if (s.remote && s.alive) s.applyRemote(dt, now);

  stepPhysics(slimes, dt);
  gimmicks.update(dt, slimes, (s) => !s.remote);
  for (const ev of gimmicks.events) if (ev.who === player || ev.text.startsWith('🚽')) toast(ev.text);
  gimmicks.events.length = 0;

  events.length = 0;
  resolveCombat(slimes, dt, events);
  for (const ev of events) {
    if (ev.loser.remote || ev.amount <= 0) continue;
    if (ev.killed) knockOut(ev.loser);
    if (ev.winner.remote) net.sendHit(ev.loser, ev.winner, ev.amount, ev.killed);
  }

  for (let i = 0; i < slimes.length; i++) {
    const s = slimes[i];
    if (s.remote) { if (s.alive) peak.set(s, Math.max(peak.get(s) ?? 0, s.targetMass)); continue; }
    if (s.transitT > 0) continue; // riding a pipe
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
              eatPellet(pellets.indexOf(p), p.gen + 1); flowFromPoint(p.x, p.y, p.z, 0.24, s, PELLET_MASS); break;
            }
          }
        }
      }
    } else if (s.respawnT > 0) {
      s.respawnT -= dt;
      if (s.respawnT <= 0) {
        spawnSlime(s, i, RESPAWN_MASS);
      }
    }
  }
  updateFlows(dt);
  for (const p of pellets) if (!p.alive) { p.t -= dt; if (p.t <= 0) placePellet(p); }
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

  for (const s of slimes) surfaces.get(s)!.update(s, dt, ballsFor(s, extraBalls));
  for (const p of pellets) {
    p.mesh.visible = p.alive;
    if (p.alive) {
      const s = 1 + 0.12 * Math.sin(clock * 3 + p.phase);
      p.mesh.scale.set(s, 1 / s, s);
      p.mesh.position.y = p.y - 0.03 * (s - 1) * 8;
    }
  }
  trail.update(slimes, dt);
  gimmicks.render(dt);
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

startGame();
updateCamera(0, true);
net.start();
requestAnimationFrame(frame);

if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__slime = { slimes, surfaces, camera, scene, net, player, pellets, gimmicks };
