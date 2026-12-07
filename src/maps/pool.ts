import * as THREE from 'three';
import { box, hidden, ramp, room, SPAWNS, PERCHES } from '../arena';
import { Kit, exitAt, type Rect } from '../kit';
import type { MapDef } from './types';

/**
 * Outdoor pool. Goo floats: swim across, ride the wave machine, climb out anywhere along the edge.
 * Ways up: stairs to the water-slide tower, the diving board, the splash-pad fountains;
 * the skimmer sucks swimmers in and spits them out on top of the slide tower.
 */
const POOL: Rect = [-22, 14, -18, 16];
const SURF = -0.8, BOTTOM = -4.5;
const TOWER: Rect = [4, 12, 24, 32];
const TOWER_TOP = 8;
const STAIRS = { x0: 12, z0: 25.5, z1: 30.5, tread: 0.9, n: 16 };
const SLIDE = { x0: 6, x1: 10, z0: 9, y0: SURF + 0.2, z1: 24, y1: TOWER_TOP };
const BOARD = { x0: -6, x1: -2, z0: -25, z1: -15.5, top: 1.2 };
const SPLASH: Rect = [-34, -25, -36, -24];
const CART = { rect: [-35, -29, 2, 10] as Rect, top: 4.5, nozzle: [-27.6, 6] as [number, number] };
const SKIMMER = [13, -8] as const;

const C = {
  deck: 0xf3e6cf, tile: 0x56b8e8, blue: 0x3a8ee8, white: 0xffffff, red: 0xff5a5f, yellow: 0xffd23f,
  orange: 0xff9a3c, green: 0x58c26b, wood: 0xd9a066, pink: 0xff8fb1, teal: 0x2fb7a6, dark: 0x2b3038,
};

function build(k: Kit) {
  room(36, 40, 5, null, -12);
  const [px0, px1, pz0, pz1] = POOL;
  // deck around the pool, the pool basin
  box(-36, px0, -40, 40, 0, 'tile'); box(px1, 36, -40, 40, 0, 'tile');
  box(px0, px1, -40, pz0, 0, 'tile'); box(px0, px1, pz1, 40, 0, 'tile');
  box(px0, px1, pz0, pz1, BOTTOM, 'tile', BOTTOM - 2, C.tile);
  // blue tiled walls inside the basin + coping stones round the edge
  const liner = k.mat(C.tile, 0.4);
  k.slabAt([px0, px0 + 0.1, pz0, pz1], BOTTOM, -0.02, liner, 0.02, false);
  k.slabAt([px1 - 0.1, px1, pz0, pz1], BOTTOM, -0.02, liner, 0.02, false);
  k.slabAt([px0, px1, pz0, pz0 + 0.1], BOTTOM, -0.02, liner, 0.02, false);
  k.slabAt([px0, px1, pz1 - 0.1, pz1], BOTTOM, -0.02, liner, 0.02, false);
  k.slab([px0 - 1, px1 + 1, pz0 - 1, pz1 + 1, 0.6], [px0, px1, pz0, pz1, 0.2], -0.05, 0.12, C.white, 0.05);
  // lane rope
  for (let i = 0; i < 18; i++) k.add(k.ball(0.35, i % 2 ? C.red : C.white, 10), px0 + 1 + i * 2, SURF + 0.1, 0, false);

  k.water({ rect: POOL, surf: SURF, color: 0x3fb6ff, wave: { every: 10, dur: 3, fx: 0, fz: 1, force: 9, text: '🌊 파도 풀 가동!' } });

  // shallow-end steps (walk in / walk out)
  for (let i = 1; i <= 8; i++) {
    const top = BOTTOM + i * 0.5, z1 = pz0 + (9 - i) * 1.2;
    box(px0 + 1, px0 + 7, pz0, z1, Math.min(top, -0.3), 'tile', BOTTOM, C.white);
  }
  for (const x of [px0 + 1, px0 + 7]) { const r = k.cyl(0.15, 6, k.mat(0xd7dde3, 0.25, 0.7), 8); r.rotation.x = 0.9; k.add(r, x, 0.6, pz0 + 2.2); }

  // ---------------- water slide: stairs up the tower, slide down into the pool
  {
    hidden(...TOWER, TOWER_TOP, 'plastic', -0.5);
    k.slabAt(TOWER, TOWER_TOP - 0.6, TOWER_TOP, C.yellow, 0.2);
    for (const [x, z] of [[TOWER[0] + 0.5, TOWER[2] + 0.5], [TOWER[1] - 0.5, TOWER[2] + 0.5], [TOWER[0] + 0.5, TOWER[3] - 0.5], [TOWER[1] - 0.5, TOWER[3] - 0.5]]) k.add(k.cyl(0.4, TOWER_TOP, C.red, 12), x, TOWER_TOP / 2, z);
    k.slabAt([TOWER[0] + 0.5, TOWER[1] - 0.5, TOWER[2] + 0.5, TOWER[3] - 0.5], 0, TOWER_TOP - 0.6, k.mat(C.blue, 0.6), 0.2);
    // railings
    for (const z of [TOWER[3] - 0.2]) k.add(k.rbox(TOWER[1] - TOWER[0], 1.6, 0.25, C.white, 0.1), (TOWER[0] + TOWER[1]) / 2, TOWER_TOP + 0.8, z);
    hidden(TOWER[0], TOWER[1], TOWER[3] - 0.4, TOWER[3], TOWER_TOP + 1.6, 'solid', TOWER_TOP);
    // stairs: 16 steps of 5 cm climbing toward -x
    for (let i = 1; i <= STAIRS.n; i++) {
      const x0 = STAIRS.x0 + (STAIRS.n - i) * STAIRS.tread;
      hidden(x0, x0 + STAIRS.tread, STAIRS.z0, STAIRS.z1, i * 0.5, 'plastic', -0.5);
      k.slabAt([x0, x0 + STAIRS.tread + 0.3, STAIRS.z0, STAIRS.z1], i * 0.5 - 0.4, i * 0.5, i % 2 ? C.white : C.yellow, 0.08);
    }
    const sl = Math.hypot(STAIRS.n * STAIRS.tread, STAIRS.n * 0.5), sa = Math.atan2(STAIRS.n * 0.5, STAIRS.n * STAIRS.tread);
    for (const z of [STAIRS.z0 - 0.2, STAIRS.z1 + 0.2]) { const r = k.rbox(sl, 0.3, 0.3, C.red, 0.12); r.rotation.z = -sa; k.add(r, STAIRS.x0 + STAIRS.n * STAIRS.tread / 2, STAIRS.n * 0.25 + 1.6, z); }
    // the slide itself: slick, with water running down it
    ramp(SLIDE.x0, SLIDE.x1, SLIDE.z0, SLIDE.y0, SLIDE.z1, SLIDE.y1, 'slide', 0.5);
    const len = Math.hypot(SLIDE.z1 - SLIDE.z0, SLIDE.y1 - SLIDE.y0), ang = Math.atan2(SLIDE.y1 - SLIDE.y0, SLIDE.z1 - SLIDE.z0);
    for (const x of [SLIDE.x0 - 0.25, SLIDE.x1 + 0.25]) {
      const wall = k.rbox(0.5, 1.4, len, C.blue, 0.2); wall.rotation.x = -ang;
      k.add(wall, x, (SLIDE.y0 + SLIDE.y1) / 2 + 0.5, (SLIDE.z0 + SLIDE.z1) / 2);
      ramp(x - 0.25, x + 0.25, SLIDE.z0 + 1, SLIDE.y0 + 1.2, SLIDE.z1, SLIDE.y1 + 1.2, 'solid', 1.5);
    }
    for (const z of [12, 17]) { const h = SLIDE.y0 + (z - SLIDE.z0) / (SLIDE.z1 - SLIDE.z0) * (SLIDE.y1 - SLIDE.y0); if (z > pz1) k.add(k.cyl(0.3, h, C.white, 8), (SLIDE.x0 + SLIDE.x1) / 2, h / 2, z); }
    k.belt({ rect: [SLIDE.x0, SLIDE.x1, SLIDE.z0, SLIDE.z1], vx: 0, vz: -13 });
  }

  // ---------------- diving board over the near end
  {
    const { x0, x1, z0, z1, top } = BOARD;
    box(x0, x1, z0 - 3, z0, 0.6, 'plastic', -0.5, C.teal);                // step up
    box(x0, x1, z0, z1, top, 'rubber', top - 0.4, C.white);
    k.add(k.rbox(x1 - x0 - 1, top - 0.4, 2, C.teal, 0.2), (x0 + x1) / 2, (top - 0.4) / 2, z0 + 1);
    hidden(x0 + 0.5, x1 - 0.5, z0, z0 + 2, top - 0.4, 'solid', -0.5);
    k.pad({ rect: [x0, x1, z1 - 2.5, z1], top, vx: 0, vy: 15, vz: 7, text: '🤸 다이빙!' });
  }

  // ---------------- splash pad with fountains (front left)
  box(...SPLASH, 0.04, 'wet', -0.5, 0x9fdcff);
  for (let i = 0; i < 5; i++) k.add(k.cyl(0.35, 0.1, k.mat(0xd7dde3, 0.25, 0.7), 10), SPLASH[0] + 1.5 + i * 1.6, 0.06, (SPLASH[2] + SPLASH[3]) / 2 + (i % 2 ? 2 : -2), false);
  k.jetField({ area: SPLASH, y: 0.04, every: 2.5, warn: 0.6, n: 2, power: 13, text: '⛲ 분수에 슝!' });

  // ---------------- ice-cream cart: bump it for treats
  {
    hidden(...CART.rect, CART.top, 'plastic', -0.5);
    const [x0, x1, z0, z1] = CART.rect;
    const cart = new THREE.Group();
    const bodyM = k.rbox(x1 - x0, 3.2, z1 - z0, C.pink, 0.4); bodyM.position.y = 2.2; cart.add(bodyM);
    const lid = k.rbox(x1 - x0 + 0.2, 0.5, z1 - z0 + 0.2, C.white, 0.2); lid.position.y = CART.top - 0.25; cart.add(lid);
    for (const z of [-2.5, 2.5]) { const w = k.cyl(0.8, 0.4, C.dark, 16); w.rotation.x = Math.PI / 2; w.position.set(0, 0.8, z); cart.add(w); }
    const pole = k.cyl(0.12, 6, C.white, 8); pole.position.set(0, CART.top + 3, 0); cart.add(pole);
    const umb = new THREE.Mesh(new THREE.ConeGeometry(4, 1.6, 8), k.mat(C.yellow, 0.6)); umb.position.y = CART.top + 6.2; cart.add(umb);
    k.add(cart, (x0 + x1) / 2, 0, (z0 + z1) / 2);
    k.dispenser({ rect: CART.rect, top: CART.top, nozzle: CART.nozzle, dx: 1, dz: 0, n: 6, cool: 6, text: '🍦 아이스크림 카트! 간식 등장', mesh: cart });
  }

  // ---------------- floats drifting on the pool, a beach ball rolling round the deck
  for (const [col, x] of [[C.pink, -12], [C.yellow, 4]] as const) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.9, 12, 28), k.mat(col, 0.35)); ring.rotation.x = Math.PI / 2; g.add(ring);
    k.roamer({ area: [px0 + 1, px1 - 1, pz0 + 1, pz1 - 1], r: 3.1, h: 1.2, y: SURF, speed: 1.4, push: 20, mesh: g, bob: 0.12, x, z: 4 });
  }
  {
    const r = 2, m = new THREE.Group(), ball = new THREE.Group();
    const tex = k.canvasTex(128, 64, (g) => { ['#ff5a5f', '#ffffff', '#3a8ee8', '#ffffff', '#ffd23f', '#ffffff'].forEach((c, i) => { g.fillStyle = c; g.fillRect(i * 128 / 6, 0, 128 / 6 + 1, 64); }); });
    ball.add(new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4 })));
    ball.position.y = r; m.add(ball);
    k.roamer({ area: [16, 35, -38, 38], r, h: r * 2, y: 0, speed: 5, push: 24, pop: 9, text: '🏐 비치볼에 튕김!', mesh: m, roll: ball });
  }

  // ---------------- loungers, umbrella, lifeguard chair, hedges
  for (const z of [-30, -20, -10]) {
    box(20, 30, z - 2.5, z + 2.5, 1.6, 'towel', -0.5, z === -20 ? C.orange : C.teal);
    k.add(k.rbox(3, 1.4, 4.6, C.white, 0.4), 29, 2.2, z);
  }
  hidden(31.2, 32.8, -15.8, -14.2, 12, 'solid', -0.5);
  k.add(k.cyl(0.3, 12, C.white, 8), 32, 6, -15);
  k.add(new THREE.Mesh(new THREE.ConeGeometry(7, 2.4, 10), k.mat(C.red, 0.6)), 32, 12.5, -15);
  box(-34, -30, 20, 24, 7, 'plastic', -0.5, C.white);
  k.add(k.rbox(4.4, 0.4, 4.4, C.red, 0.15), -32, 7.2, 22);
  for (let i = 0; i < 6; i++) k.add(k.ball(2.4, 0x4fa85c, 12), -34 + (i % 3) * 3.4, 3.5 + (i % 2) * 1.2, 36 - (i >> 1) * 0.6);

  // ---------------- the skimmer: swimmers near it are sucked in and spat out on top of the slide tower
  {
    const [x, z] = SKIMMER;
    k.add(k.rbox(1.4, 1, 3, C.white, 0.2), px1 + 0.1, SURF + 0.2, z);
    k.hole({ x, z, y: SURF, r: 1.4, text: '🌀 스키머 → 미끄럼틀 꼭대기!', exit: exitAt((TOWER[0] + TOWER[1]) / 2, TOWER[3] - 2, TOWER_TOP + 0.3, 0, 7, -1.5, (TOWER[0] + TOWER[1]) / 2, TOWER[3] - 0.8), hidden: true });
    const swirl = new THREE.Mesh(new THREE.RingGeometry(0.4, 1.6, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }));
    swirl.rotation.x = -Math.PI / 2; k.add(swirl, x, SURF + 0.04, z, false);
    k.renders.push((dt) => { swirl.rotation.z -= dt * 2; });
  }

  SPAWNS.push([-28, -12], [-28, 14], [24, 2], [24, 14], [-10, -28], [6, -30], [20, -36], [-16, 26], [-4, 30], [26, 30], [-30, -30], [30, -26], [-24, 34], [16, 24]);
  PERCHES.push([8, 28], [6, 26], [10, 30], [-4, -17], [-4, -20]);
}

export const pool: MapDef = {
  id: 'pool', name: '수영장', emoji: '🏊', desc: '둥둥 떠서 헤엄치는 물놀이장, 워터슬라이드·다이빙대',
  sky: 0x8fd3ff,
  palette: {
    tile: { color: 0xf6ecd8, color2: 0xe6d8bc, pattern: 'grid', rep: 5 },
    wall: { color: 0x58b45f, color2: 0x4ea455, pattern: 'dots', rep: 3, rough: 1 },
    wet: { color: 0xbfe6ff, color2: 0xa6dcff, pattern: 'grid', rep: 1.6 },
    slide: { color: 0x3a8ee8, rough: 0.1 },
    under: 0x6aa86a,
  },
  build,
};
