import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { groundBelow, randomGroundPoint, SPAWNS, ROOM } from './arena';
import { Slime, stepPhysics, tune, N, BASE_MASS, RESPAWN_MASS, MIN_MASS, MAX_MASS } from './xpbd';
import { SlimeSurface, makeSlimeMaterial } from './metaballSurface';
import { resolveCombat, resetCombat, type CombatEvent } from './combatRules';
import { Bot, type Pellet } from './botAI';
import { SlimeTrail } from './trail';
import { Droplets } from './droplets';
import { flowFromPoint, flowFromSlime, updateFlows, ballsFor, resetFlows, type Ball } from './absorb';
import { Net } from './net';
import { MAPS, mapById, loadMap, type MapDef } from './maps';
import { SKINS, skinById, type Skin } from './skins';
import type { Kit } from './kit';

const RESPAWN_DELAY = 1.8;
const FIXED_DT = 1 / 60;
const PELLETS = 100;
const PELLET_MASS = 0.12;

const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

// bright, even daylight: sky fill + one soft key that casts every shadow
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.35));
const sun = new THREE.DirectionalLight(0xfff6ea, 1.9);
sun.position.set(-22, 60, -18);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.04;
sun.shadow.radius = 3;
scene.add(sun, sun.target);

const trail = new SlimeTrail(scene);
const droplets = new Droplets(scene);
const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 260);

// ---------- actors ----------
let mySkin: Skin = skinById(store.get('slime.skin'));
let myName = (store.get('slime.name') || '슬라임' + Math.floor(10 + Math.random() * 90)).slice(0, 12);
const roster: { name: string; persona?: 'biter' | 'pouncer' | 'collector' }[] = [
  { name: myName },
  { name: '물기', persona: 'biter' },
  { name: '덮치기', persona: 'pouncer' },
  { name: '줍기', persona: 'collector' },
  { name: '쫓기', persona: 'biter' },
  { name: '모으기', persona: 'collector' },
];
const slimes = roster.map((r, i) => new Slime(r.name, i === 0 ? mySkin.color : SKINS[i % SKINS.length].color, i === 0));
slimes[0].id = Math.random().toString(36).slice(2, 10);
slimes.slice(1).forEach((s, i) => { s.id = 'b' + (i + 1); });
const surfaces = new Map<Slime, SlimeSurface>();
const bots = roster.slice(1).map((r, i) => new Bot(slimes[i + 1], r.persona!));
const botSlimes = bots.map((b) => b.slime);
const player = slimes[0];
let botsLocal = true;

function dress(s: Slime, skin: Skin) {
  surfaces.get(s)?.dispose(scene);
  s.color = skin.color;
  surfaces.set(s, new SlimeSurface(scene, skin.color, skin));
}
dress(player, mySkin);
/** Bots wear a fresh random set of skins (never the player's) every map. */
function dressBots() {
  const pool = SKINS.filter((k) => k.id !== mySkin.id).sort(() => Math.random() - 0.5);
  botSlimes.forEach((b, i) => dress(b, pool[i % pool.length]));
}
dressBots();

// pellets: candy-coloured jelly beads, drawn as one instanced mesh
const pelletMat = makeSlimeMaterial(0xffffff);
pelletMat.thickness = 0.3;
pelletMat.transmission = 0.55;
pelletMat.attenuationDistance = 0.3;
const pelletGeo = new THREE.SphereGeometry(0.3, 14, 10);
const PELLET_COLS = [0xff6f9e, 0xffb347, 0xffe156, 0x7ee07a, 0x5ec8ff, 0xb48bff];
const pelletMesh = new THREE.InstancedMesh(pelletGeo, pelletMat, PELLETS);
pelletMesh.castShadow = true;
pelletMesh.frustumCulled = false;
scene.add(pelletMesh);
interface PelletObj extends Pellet { mesh: THREE.Object3D; t: number; phase: number; gen: number }
const pellets: PelletObj[] = [];
for (let i = 0; i < PELLETS; i++) {
  pelletMesh.setColorAt(i, new THREE.Color(PELLET_COLS[i % PELLET_COLS.length]));
  pellets.push({ x: 0, y: 0, z: 0, alive: false, mesh: new THREE.Object3D(), t: 0, phase: Math.random() * 6.28, gen: 0 });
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
  p.t = 1.2 + rngFor(i, gen)() * 2;
}

// ---------- map ----------
let mapDef: MapDef = mapById(store.get('slime.map'));
let kit: Kit = null as unknown as Kit;

function setMap(def: MapDef) {
  mapDef = def;
  store.set('slime.map', def.id);
  for (const s of slimes) { s.alive = false; s.transitT = 0; s.hidden = false; }
  clearOccluders();
  kit = loadMap(def, scene, kit);
  kit.food = {
    pellets,
    eat: (i) => eatPellet(i, pellets[i].gen + 1),
    drop(x, z, n, dx, dz) {
      // reuse eaten pellets first, then the ones farthest away
      const order = pellets.map((_, i) => i).sort((a, b) => Number(pellets[a].alive) - Number(pellets[b].alive) ||
        Math.hypot(pellets[b].x - x, pellets[b].z - z) - Math.hypot(pellets[a].x - x, pellets[a].z - z));
      for (let k = 0; k < n && k < order.length; k++) {
        const p = pellets[order[k]];
        const px = x + dx * (1.4 + k * 1.3) + (Math.random() - 0.5) * 1.2 * Math.abs(dz), pz = z + dz * (1.4 + k * 1.3) + (Math.random() - 0.5) * 1.2 * Math.abs(dx);
        p.x = px; p.z = pz; p.y = groundBelow(px, pz, 3) + 0.2; p.alive = true;
        p.mesh.position.set(px, p.y, pz);
      }
    },
  };
  scene.background = new THREE.Color(def.sky);
  scene.fog = new THREE.Fog(def.sky, 110, 220);
  Object.assign(sun.shadow.camera, { left: -ROOM.x - 6, right: ROOM.x + 6, top: ROOM.z + 6, bottom: -ROOM.z - 6, near: 1, far: 160 });
  sun.shadow.camera.updateProjectionMatrix();
  net.map = def.id;
  dressBots();
  startGame();
  renderMapCards();
}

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
let mode: 'lobby' | 'play' = 'lobby';
const events: CombatEvent[] = [];
const peak = new Map<Slime, number>();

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
  droplets.reset();
  slimes.forEach((s, i) => { if (s.remote) return; spawnSlime(s, [0, 1, 4, 3, 10, 11][i] ?? i, BASE_MASS, true); peak.set(s, BASE_MASS); });
  if (mode === 'lobby') player.heading = Math.PI; // face the camera in the lobby
  pellets.forEach(placePellet);
  camTarget.set(player.com[0], player.com[1], player.com[2]);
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
  if (drag || mode !== 'play') return;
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
const keys = new Set<string>();
addEventListener('keydown', (e) => { if (!(e.target instanceof HTMLInputElement)) keys.add(e.key.toLowerCase()); });
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

let forced: [number, number] | null = null; // test hook
function readInput() {
  if (forced) { player.inX = forced[0]; player.inZ = forced[1]; player.inS = 1; return; }
  if (mode !== 'play') { player.inS = 0; return; }
  // keyboard (desktop): WASD / arrows
  const kx = (keys.has('a') || keys.has('arrowleft') ? -1 : 0) + (keys.has('d') || keys.has('arrowright') ? 1 : 0);
  const ky = (keys.has('w') || keys.has('arrowup') ? -1 : 0) + (keys.has('s') || keys.has('arrowdown') ? 1 : 0);
  if (!drag && (kx || ky)) { const l = Math.hypot(kx, ky); player.inX = -kx / l; player.inZ = -ky / l; player.inS = 1; return; }
  if (!drag) { player.inS = 0; return; }
  const full = Math.min(window.innerWidth, window.innerHeight) * 0.22;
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
let lobbyAng = 0;
function updateCamera(dt: number, snap = false) {
  const aspect = window.innerWidth / window.innerHeight;
  camera.aspect = aspect;
  const k = snap ? 1 : 1 - Math.exp(-dt * 3.5);
  if (mode === 'lobby') {
    // close-up of your slime, slowly circling it; the lobby panel covers the lower part of the screen
    lobbyAng += dt * 0.35;
    const t = player.alive ? new THREE.Vector3(player.com[0], player.com[1], player.com[2]) : camTarget;
    camTarget.lerp(t, k);
    const d = 8 + 3 * player.scale;
    const a = Math.PI + Math.sin(lobbyAng) * 0.9;
    camera.position.set(camTarget.x + Math.sin(a) * d * 0.8, camTarget.y + d * 0.55, camTarget.z + Math.cos(a) * d * 0.8);
    camera.lookAt(camTarget.x, camTarget.y + 0.3 * player.scale, camTarget.z);
    const h = window.innerHeight;
    camera.setViewOffset(window.innerWidth, h, 0, h * 0.2, window.innerWidth, h);
    camera.updateProjectionMatrix();
    return;
  }
  camera.clearViewOffset();
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const halfW = 7 + 2 * Math.min(player.scale, 3);
  const dist = THREE.MathUtils.clamp(halfW / (tanV * aspect), 14, 42);
  let tx = camTarget.x, ty = camTarget.y, tz = camTarget.z;
  if (player.alive) {
    tx = THREE.MathUtils.clamp(player.com[0], -ROOM.x + 4, ROOM.x - 4);
    ty = player.com[1]; tz = Math.max(player.com[2], -ROOM.z + 8);
  }
  camTarget.x += (tx - camTarget.x) * k;
  camTarget.y += (ty - camTarget.y) * k;
  camTarget.z += (tz - camTarget.z) * k;
  const el = THREE.MathUtils.degToRad(56);
  camera.position.set(camTarget.x, camTarget.y + dist * Math.sin(el), camTarget.z - dist * Math.cos(el));
  camera.lookAt(camTarget.x, camTarget.y, camTarget.z + 3.5);
  camera.updateProjectionMatrix();
}

// ---------- see-through: whatever stands between the camera and your slime fades out ----------
const ray = new THREE.Raycaster();
const fading = new Map<THREE.Mesh, { orig: THREE.Material; fade: THREE.Material & { opacity: number }; want: number }>();
let fadeT = 0;
const tmpV = new THREE.Vector3();
function updateOccluders(dt: number) {
  fadeT -= dt;
  if (fadeT <= 0 && kit) {
    fadeT = 0.1;
    for (const f of fading.values()) f.want = 1;
    if (mode === 'play' && player.alive && !player.hidden) {
      const targets = [[0, 0.3, 0], [0, 1.2, 0], [0.8, 0.5, 0], [-0.8, 0.5, 0]];
      for (const [ox, oy, oz] of targets) {
        tmpV.set(player.com[0] + ox * player.radius, player.com[1] + oy * player.radius, player.com[2] + oz);
        const dir = tmpV.clone().sub(camera.position);
        const far = dir.length() - player.radius * 0.6;
        ray.set(camera.position, dir.normalize());
        ray.far = far;
        for (const h of ray.intersectObject(kit.group, true)) {
          const m = h.object as THREE.Mesh;
          if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || m.userData.noFade) continue;
          const b = m.userData.block as { surf: string } | undefined;
          if (b && (b.surf === 'floor' || b.surf === 'wall')) continue;
          let f = fading.get(m);
          if (!f) {
            const orig = m.material as THREE.Material;
            if (Array.isArray(orig)) continue;
            const fade = orig.clone() as THREE.Material & { opacity: number };
            fade.transparent = true; fade.depthWrite = false;
            f = { orig, fade, want: 1 };
            fading.set(m, f);
            m.material = fade;
          }
          f.want = 0.22;
        }
      }
    }
  }
  for (const [m, f] of fading) {
    f.fade.opacity += (f.want - f.fade.opacity) * Math.min(1, dt * 8);
    if (f.want === 1 && f.fade.opacity > 0.97) { m.material = f.orig; f.fade.dispose(); fading.delete(m); }
  }
}
function clearOccluders() { for (const [m, f] of fading) { m.material = f.orig; f.fade.dispose(); } fading.clear(); }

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
  const who = net.room ? (net.online ? `👥 ${net.others + 1}명` : '연결 중…') + (net.status ? ` · ${net.status}` : '') : `${mapDef.emoji} ${mapDef.name}`;
  hudEl.innerHTML = `${vol(sizeOf(player))} · ${state} · <span class="net">${who}</span>`;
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
    span.textContent = s.name; // names come from other players: text only
    em.textContent = vol(sizeOf(s));
  });
}

/** Size as goo volume: mass 1 = 250 ml; switches to litres from 1 L. */
function vol(m: number) {
  const ml = m * 250;
  if (ml < 1000) return `${Math.round(ml)} ml`;
  const l = ml / 1000;
  return `${l < 10 ? l.toFixed(2) : l.toFixed(1)} L`;
}
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const sizeOf = (s: Slime) => (s.alive ? s.targetMass : 0);
function ranking(): Slime[] {
  return [...slimes].sort((a, b) => sizeOf(b) - sizeOf(a) || (peak.get(b) ?? 0) - (peak.get(a) ?? 0));
}

// ---------- lobby ----------
const mapListEl = document.getElementById('mapList')!;
const skinListEl = document.getElementById('skinList')!;
const lobName = document.getElementById('lobName') as HTMLInputElement;
const skinNameEl = document.getElementById('skinName')!;
lobName.value = myName;
lobName.addEventListener('change', () => {
  const v = lobName.value.trim().slice(0, 12);
  if (!v) { lobName.value = myName; return; }
  myName = player.name = v;
  store.set('slime.name', v);
});

function renderMapCards() {
  mapListEl.replaceChildren(...MAPS.map((m) => {
    const b = document.createElement('button');
    b.className = 'mapCard' + (m.id === mapDef.id ? ' on' : '');
    const e = document.createElement('span'); e.className = 'emo'; e.textContent = m.emoji;
    const n = document.createElement('b'); n.textContent = m.name;
    const d = document.createElement('small'); d.textContent = m.desc;
    b.append(e, n, d);
    b.addEventListener('click', () => { if (m.id !== mapDef.id) setMap(m); });
    return b;
  }));
}
function renderSkins() {
  skinNameEl.textContent = mySkin.name;
  skinListEl.replaceChildren(...SKINS.map((k) => {
    const b = document.createElement('button');
    b.className = 'skin' + (k.id === mySkin.id ? ' on' : '');
    b.style.background = k.css;
    b.title = k.name;
    b.setAttribute('aria-label', k.name);
    b.addEventListener('click', () => {
      mySkin = k; store.set('slime.skin', k.id);
      dress(player, k);
      if (botSlimes.some((s) => surfaces.get(s) && s.color === k.color)) dressBots();
      renderSkins();
    });
    return b;
  }));
}

function enterLobby() {
  mode = 'lobby';
  document.body.classList.add('lobby');
  menuEl.classList.remove('open');
  drag = null; stickEl.style.display = 'none';
  if (!player.alive) spawnSlime(player, 0, BASE_MASS, true);
  player.heading = Math.PI;
}
function play() {
  mode = 'play';
  document.body.classList.remove('lobby');
  startGame();
  // the round starts with you at the spawn farthest from the bots
  spawnSlime(player, 0, BASE_MASS);
  camTarget.set(player.com[0], player.com[1], player.com[2]);
  updateCamera(0, true);
  toast(`${mapDef.emoji} ${mapDef.name} 시작!`);
}
document.getElementById('playBtn')!.addEventListener('click', play);
document.getElementById('lobbyBtn')!.addEventListener('click', enterLobby);

// ---------- simulation ----------
function fixedStep(dt: number) {
  readInput();
  // in the lobby your slime is a mannequin: bots ignore it and it can't be eaten
  const fighters = mode === 'play' ? slimes : slimes.filter((s) => s !== player);
  if (botsLocal) for (const b of bots) b.update(dt, fighters, pellets);
  net.tick(dt);
  const now = performance.now() / 1000;
  for (const s of slimes) if (s.remote && s.alive) s.applyRemote(dt, now);

  stepPhysics(slimes, dt);
  kit.update(dt, fighters, (s) => !s.remote);
  if (mode === 'play') for (const ev of kit.events) if (ev.who === player || ev.who === null) toast(ev.text);
  kit.events.length = 0;

  events.length = 0;
  resolveCombat(fighters, dt, events);
  for (const ev of events) {
    if (ev.loser.remote || ev.amount <= 0) continue;
    if (ev.killed) knockOut(ev.loser);
    if (ev.winner.remote) net.sendHit(ev.loser, ev.winner, ev.amount, ev.killed);
  }

  for (let i = 0; i < slimes.length; i++) {
    const s = slimes[i];
    if (s.remote) { if (s.alive) peak.set(s, Math.max(peak.get(s) ?? 0, s.targetMass)); continue; }
    if (s.transitT > 0) continue;
    if (s.alive) {
      peak.set(s, Math.max(peak.get(s) ?? 0, s.targetMass));
      if (s.com[1] < ROOM.fall || s.mass < MIN_MASS * 0.999) knockOut(s);
      else if (s !== player || mode === 'play') {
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
      if (s.respawnT <= 0) spawnSlime(s, i, RESPAWN_MASS);
    } else if (s === player && mode === 'lobby') spawnSlime(s, 0, BASE_MASS, true);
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

  for (const s of slimes) surfaces.get(s)?.update(s, dt, ballsFor(s, extraBalls));
  for (let i = 0; i < pellets.length; i++) {
    const p = pellets[i];
    if (p.alive) {
      const s = 1 + 0.12 * Math.sin(clock * 3 + p.phase);
      p.mesh.scale.set(s, 1 / s, s);
      p.mesh.position.y = p.y - 0.03 * (s - 1) * 8;
      p.mesh.rotation.y = clock * 0.8 + p.phase;
    } else p.mesh.scale.setScalar(0);
    p.mesh.updateMatrix();
    pelletMesh.setMatrixAt(i, p.mesh.matrix);
  }
  pelletMesh.instanceMatrix.needsUpdate = true;
  trail.update(slimes, dt);
  droplets.update(slimes, dt);
  kit.render(dt);
  updateCamera(dt);
  updateOccluders(dt);
  updateHud(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function onResize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  updateCamera(0, true);
}
window.addEventListener('resize', onResize);

renderSkins();
setMap(mapDef);
enterLobby();
updateCamera(0, true);
net.start();
requestAnimationFrame(frame);

if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__slime = {
  slimes, surfaces, camera, scene, net, player, pellets, get kit() { return kit; },
  setMap: (id: string) => setMap(mapById(id)), play, enterLobby,
  drive: (d: [number, number] | null) => { forced = d; },
  step: (n: number) => { for (let i = 0; i < n; i++) fixedStep(FIXED_DT); },
  solo: () => { for (const b of botSlimes) { b.alive = false; b.respawnT = 1e9; } },
};
