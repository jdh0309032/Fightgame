import * as THREE from 'three';
import { box, hidden, ramp, room, SPAWNS, PERCHES } from '../arena';
import { Kit, exitAt, type Rect } from '../kit';
import type { MapDef } from './types';

/**
 * Restaurant kitchen (6.4 x 7.2 m). A long steel counter on the back wall (stove, sink, prep), a steel
 * island in the middle. Ways up: the dish-return conveyor, the service lift, the pudding tray trampoline,
 * and the drains (floor drain -> counter sink, floor drain -> island sink, and back down).
 */
const TOP = 9;                                       // counter height (90 cm)
const COUNTER: Rect = [-32, 22.4, 28, 36];
const SINK = { basin: [-5, 3, 29.5, 34.5] as Rect, floorY: 6.6, drain: [-1, 32] as const };
const ISLAND: Rect = [-10, 10, -8, 4];
const ISINK = { basin: [3.5, 8, -6.5, -2.5] as Rect, floorY: 7.4, drain: [5.75, -4.5] as const };
const LIFT: Rect = [22.4, 32, 28.4, 36];
const BELT = { x0: 6, x1: 11, z0: 8, z1: 27.9 };
const PUDDING = { rect: [-4, 4, -13.5, -9] as Rect, top: 0.5 };
const D1 = [-2, 14] as const, D2 = [18, -20] as const;
const SACK = { rect: [-31.5, -26, -4, 3] as Rect, top: 3.5, nozzle: [-24.6, -0.5] as [number, number] };
const FAN = { zone: [-28, 28, -31, -22] as Rect };

const C = {
  steel: 0xd5dbe1, steelDark: 0x9aa4ae, white: 0xfafafa, red: 0xe5484d, cream: 0xfff4e0, wood: 0xdba26a,
  dark: 0x2a2f36, yellow: 0xffc93c, caramel: 0x8a4b1d, orange: 0xff8a1f, green: 0x58c26b, mint: 0x7fd6c2,
};

function build(k: Kit) {
  room(32, 36, 26, 'floor');
  const steel = k.mat(C.steel, 0.3, 0.6), steelDark = k.mat(C.steelDark, 0.35, 0.6);

  // ---------------- back counter with the sink cut into it
  {
    const [x0, x1, z0, z1] = COUNTER, [sx0, sx1, sz0, sz1] = SINK.basin;
    hidden(x0, sx0, z0, z1, TOP, 'metal'); hidden(sx1, x1, z0, z1, TOP, 'metal');
    hidden(sx0, sx1, z0, sz0, TOP, 'metal'); hidden(sx0, sx1, sz1, z1, TOP, 'metal');
    hidden(sx0, sx1, sz0, sz1, SINK.floorY, 'metal');
    k.slab([x0, x1, z0 - 0.3, z1, 0.3], [...SINK.basin, 0.6], TOP - 0.8, TOP, steel);
    const cab = k.mat(C.white, 0.5);
    k.slabAt([x0, x1, z0, z1], 0, SINK.floorY - 0.3, cab, 0.2);
    k.slabAt([x0, sx0, z0, z1], SINK.floorY - 0.3, TOP - 0.8, cab, 0.1); k.slabAt([sx1, x1, z0, z1], SINK.floorY - 0.3, TOP - 0.8, cab, 0.1);
    k.slab([sx0 - 0.1, sx1 + 0.1, sz0 - 0.1, sz1 + 0.1, 0.5], [...SINK.basin, 0.4], SINK.floorY - 0.3, TOP - 0.7, steelDark);
    k.slabAt(SINK.basin, SINK.floorY - 0.3, SINK.floorY, steelDark, 0.05);
    // cabinet doors + toe kick
    for (let x = x0 + 0.4; x < x1 - 3; x += 5.4) {
      k.add(k.rbox(5, 5.2, 0.2, C.mint, 0.1), x + 2.5, 3.3, z0 - 0.08);
      k.add(k.rbox(2.2, 0.25, 0.3, steel, 0.1), x + 2.5, 5.3, z0 - 0.25);
    }
    // faucet arching over the sink
    k.add(k.cyl(0.25, 4, steel), SINK.drain[0], TOP + 2, 35.2);
    const arc = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.22, 10, 20, Math.PI), steel); arc.rotation.y = Math.PI / 2; k.add(arc, SINK.drain[0], TOP + 4, 33.6);
    // wall shelf with jars
    k.slabAt([-30, 20, 34, 36], 18, 18.5, k.mat(C.wood, 0.6), 0.1);
    for (let i = 0; i < 9; i++) k.add(k.cyl(0.9, 2.2 + (i % 3) * 0.6, [C.red, C.yellow, C.green, C.orange][i % 4], 16), -27 + i * 5.4, 18.5 + 1.1 + (i % 3) * 0.3, 35);
  }

  // ---------------- stove: three burners that heat up in turns
  {
    k.slabAt([-30, -11, 29, 35], TOP - 0.05, TOP + 0.04, k.mat(0x16181c, 0.15), 0.1, false);
    [-26.5, -20.5, -14.5].forEach((x, i) => {
      const glow = new THREE.MeshStandardMaterial({ color: 0x3a1b14, emissive: 0xff3a10, emissiveIntensity: 0.1, roughness: 0.4 });
      for (const r of [0.9, 1.7]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.14, 8, 32), glow); ring.rotation.x = Math.PI / 2; k.add(ring, x, TOP + 0.08, 32, false); }
      k.hot({ rect: [x - 2, x + 2, 30, 34], top: TOP, on: 3, off: 3 + i, rate: 0.22, text: '🔥 앗 뜨거! 버너 위', glow: [glow] });
    });
    // range hood
    k.slabAt([-31, -10, 30, 36], 19.5, 23, steel, 0.4);
    k.add(k.rbox(16, 0.4, 5.6, steelDark, 0.1), -20.5, 19.3, 33);
    // frying pan resting on the side
    k.add(k.cyl(2.4, 0.5, C.dark, 28, 2.1), -5 - 3, TOP + 0.25, 30.5 + 0.2);
    box(-10.4, -5.6, 28.3, 33.1, TOP + 0.5, 'solid', TOP);
  }

  // ---------------- service lift in the right corner: floor <-> counter
  {
    const b = hidden(LIFT[0], LIFT[1], LIFT[2], LIFT[3], 0.3, 'metal', -0.3);
    const mesh = new THREE.Group();
    const plate = k.rbox(LIFT[1] - LIFT[0], 0.6, LIFT[3] - LIFT[2], C.yellow, 0.15); plate.position.y = -0.3; mesh.add(plate);
    const stripes = k.canvasTex(64, 64, (g) => { g.fillStyle = '#ffc93c'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#222'; for (let i = -64; i < 128; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 8, 0); g.lineTo(i - 56, 64); g.lineTo(i - 64, 64); g.fill(); } });
    const edge = new THREE.Mesh(new THREE.PlaneGeometry(LIFT[1] - LIFT[0], 0.6), new THREE.MeshStandardMaterial({ map: stripes })); edge.position.set(0, -0.3, LIFT[2] - (LIFT[3] + LIFT[2]) / 2 - 0.01); edge.rotation.y = Math.PI; mesh.add(edge);
    k.add(mesh, (LIFT[0] + LIFT[1]) / 2, 0, (LIFT[2] + LIFT[3]) / 2);
    for (const [x, z] of [[LIFT[0] + 0.3, LIFT[2] + 0.3], [LIFT[1] - 0.3, LIFT[2] + 0.3], [LIFT[1] - 0.3, LIFT[3] - 0.3]]) k.add(k.cyl(0.25, 14, steelDark, 10), x, 7, z);
    k.add(k.rbox(LIFT[1] - LIFT[0], 0.6, 0.6, steelDark, 0.1), (LIFT[0] + LIFT[1]) / 2, 14, LIFT[2] + 0.3);
    k.lift({ block: b, mesh, low: 0.3, high: TOP, speed: 2.6, wait: 2.2 });
  }

  // ---------------- dish-return conveyor: floor up to the prep counter
  {
    ramp(BELT.x0, BELT.x1, BELT.z0, 0.05, BELT.z1, TOP, 'belt', 0.6);
    const len = Math.hypot(BELT.z1 - BELT.z0, TOP), ang = Math.atan2(TOP - 0.05, BELT.z1 - BELT.z0);
    const tex = k.canvasTex(32, 64, (g) => { g.fillStyle = '#3a3f47'; g.fillRect(0, 0, 32, 64); g.fillStyle = '#2a2e34'; g.fillRect(0, 0, 32, 10); });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(1, len / 1.2);
    const belt = new THREE.Mesh(new THREE.PlaneGeometry(BELT.x1 - BELT.x0 - 0.2, len), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
    belt.rotation.x = -Math.PI / 2 + ang;
    k.add(belt, (BELT.x0 + BELT.x1) / 2, TOP / 2 + 0.06, (BELT.z0 + BELT.z1) / 2, false);
    for (const x of [BELT.x0 - 0.2, BELT.x1 + 0.2]) {
      const rail = k.rbox(0.4, 1, len, steel, 0.15); rail.rotation.x = -ang; k.add(rail, x, TOP / 2 + 0.4, (BELT.z0 + BELT.z1) / 2);
    }
    for (const z of [BELT.z0 + 6, BELT.z0 + 13]) { const h = (z - BELT.z0) / (BELT.z1 - BELT.z0) * TOP; for (const x of [BELT.x0, BELT.x1]) k.add(k.cyl(0.2, h, steelDark, 8), x, h / 2, z); }
    k.belt({ rect: [BELT.x0, BELT.x1, BELT.z0, BELT.z1], vx: 0, vz: 5.5, lift: 3.2, mesh: belt });
  }

  // ---------------- island prep table with its own little sink and a lazy susan
  {
    const [x0, x1, z0, z1] = ISLAND, [sx0, sx1, sz0, sz1] = ISINK.basin, b = TOP - 0.8;
    hidden(x0, sx0, z0, z1, TOP, 'metal', b); hidden(sx1, x1, z0, z1, TOP, 'metal', b);
    hidden(sx0, sx1, z0, sz0, TOP, 'metal', b); hidden(sx0, sx1, sz1, z1, TOP, 'metal', b);
    hidden(sx0, sx1, sz0, sz1, ISINK.floorY, 'metal', ISINK.floorY - 0.5);
    k.slab([x0, x1, z0, z1, 0.3], [...ISINK.basin, 0.4], b, TOP, steel);
    k.slab([sx0 - 0.1, sx1 + 0.1, sz0 - 0.1, sz1 + 0.1, 0.4], [...ISINK.basin, 0.3], ISINK.floorY - 0.5, b, steelDark);
    k.slabAt(ISINK.basin, ISINK.floorY - 0.5, ISINK.floorY, steelDark, 0.05);
    for (const [x, z] of [[x0 + 0.6, z0 + 0.6], [x1 - 0.6, z0 + 0.6], [x0 + 0.6, z1 - 0.6], [x1 - 0.6, z1 - 0.6]]) {
      hidden(x - 0.5, x + 0.5, z - 0.5, z + 0.5, b, 'metal', -0.5); k.add(k.cyl(0.5, b, steelDark, 12), x, b / 2, z);
    }
    box(x0 + 0.4, x1 - 0.4, z0 + 0.4, z1 - 0.4, 2.6, 'metal', 2.2, C.steelDark);
    for (let i = 0; i < 3; i++) k.add(k.cyl(1.6, 1.4, [C.red, C.steel, C.yellow][i], 20), -6 + i * 6, 3.3, -2);
    // lazy susan, flush with the top: spins whoever stands on it
    const susan = new THREE.Group();
    susan.add(k.cyl(3.6, 0.14, k.mat(C.wood, 0.5), 36));
    for (let i = 0; i < 3; i++) { const p = k.cyl(0.7, 0.6, [C.red, C.yellow, C.green][i], 14); p.position.set(Math.cos(i * 2.09) * 2.4, 0.37, Math.sin(i * 2.09) * 2.4); susan.add(p); }
    k.add(susan, -4, TOP + 0.08, -2);
    k.spinner({ x: -4, z: -2, r: 3.6, top: TOP, w: 1.5, mesh: susan });
    k.add(k.cyl(0.18, 2.4, steel), ISINK.drain[0], TOP + 1.2, -6.9);
  }

  // ---------------- pudding tray in front of the island: a jelly trampoline
  {
    hidden(...PUDDING.rect, PUDDING.top, 'rubber', -0.5);
    const [x0, x1, z0, z1] = PUDDING.rect;
    k.slab([x0 - 0.4, x1 + 0.4, z0 - 0.4, z1 + 0.4, 0.6], [x0, x1, z0, z1, 0.4], 0, PUDDING.top + 0.15, C.white);
    const g = new THREE.Group();
    const jelly = k.rbox(x1 - x0, 1.4, z1 - z0, new THREE.MeshStandardMaterial({ color: C.yellow, roughness: 0.15, transparent: true, opacity: 0.92 }), 0.5); jelly.position.y = 0.7;
    const top = k.rbox(x1 - x0 - 0.2, 0.3, z1 - z0 - 0.2, C.caramel, 0.15); top.position.y = 1.35;
    g.add(jelly, top);
    k.add(g, (x0 + x1) / 2, PUDDING.top - 1.4, (z0 + z1) / 2);
    k.pad({ rect: PUDDING.rect, top: PUDDING.top, vx: 0, vy: 19, vz: 7, text: '🍮 푸딩 트램펄린!', mesh: g });
  }

  // ---------------- floor: oil spill, rice sack, fan, rolling orange, fridge
  box(-26, -14, 16, 24, 0.02, 'oil', -0.5);
  {
    hidden(...SACK.rect, SACK.top, 'towel', -0.5);
    const [x0, x1, z0, z1] = SACK.rect;
    const sack = new THREE.Group();
    const body = k.rbox(x1 - x0, SACK.top, z1 - z0, k.mat(0xe8d2a6, 0.95), 1.4); body.position.y = SACK.top / 2; sack.add(body);
    const label = k.rbox(0.2, 1.6, 3, C.red, 0.1); label.position.set((x1 - x0) / 2, SACK.top * 0.55, 0); sack.add(label);
    k.add(sack, (x0 + x1) / 2, 0, (z0 + z1) / 2);
    k.dispenser({ rect: SACK.rect, top: SACK.top, nozzle: SACK.nozzle, dx: 1, dz: 0, n: 6, cool: 6, text: '🍚 쌀 포대 툭! 먹이 우르르', mesh: sack });
  }
  {
    const f = new THREE.Group();
    f.add(k.cyl(0.25, 3, C.dark, 10));
    f.children[0].position.y = 1.5;
    const head = new THREE.Group(); head.position.y = 3.4; head.rotation.y = Math.PI / 2;
    const cage = new THREE.Mesh(new THREE.TorusGeometry(1.8, 0.1, 6, 28), k.mat(C.white)); head.add(cage);
    const fan = new THREE.Group();
    for (let i = 0; i < 3; i++) { const bl = k.rbox(0.5, 1.6, 0.08, C.mint, 0.05); bl.position.y = 0.8; const arm = new THREE.Group(); arm.rotation.z = i * 2.09; arm.add(bl); fan.add(arm); }
    head.add(fan);
    f.add(head);
    k.add(k.cyl(1.2, 0.3, C.dark, 20), -30, 0.15, -26.5);
    k.add(f, -30, 0, -26.5);
    hidden(-31.2, -28.8, -27.7, -25.3, 3, 'solid', -0.5);
    k.wind({ zone: FAN.zone, y0: 0, y1: 4, fx: 1, fz: 0, force: 24, on: 4, off: 4, text: '🌬️ 선풍기 바람!', fan });
  }
  {
    const r = 1.8, m = new THREE.Group(), ball = new THREE.Group();
    const o = k.ball(r, k.mat(C.orange, 0.6), 20); ball.add(o);
    const leaf = k.rbox(0.8, 0.15, 0.4, C.green, 0.05); leaf.position.y = r; ball.add(leaf);
    ball.position.y = r; m.add(ball);
    k.roamer({ area: [-28, 28, -32, 24], r, h: r * 2, y: 0, speed: 4.5, push: 26, pop: 7, text: '🍊 굴러온 오렌지에 튕김!', mesh: m, roll: ball });
  }
  box(25, 32, -18, -4, 24, 'plastic', -0.5, C.white);
  k.add(k.rbox(0.4, 8, 0.6, steel, 0.2), 24.8, 13, -6);
  k.add(k.rbox(0.4, 4, 0.6, steel, 0.2), 24.8, 6, -6);
  box(-31.5, -27.5, 12, 16, 5, 'plastic', -0.5, C.green);           // trash bin
  box(14, 20, 12, 16, 2.4, 'wood', -0.5);                             // vegetable crate
  for (let i = 0; i < 4; i++) k.add(k.ball(0.9, [C.red, C.green, C.orange, C.yellow][i], 12), 15.2 + (i % 2) * 2.4, 2.9, 13.2 + (i >> 1) * 1.8);

  // ---------------- drains: floor <-> counter sink, floor <-> island sink
  k.hole({ x: SINK.drain[0], z: SINK.drain[1], y: SINK.floorY, r: 1.1, text: '🚰 싱크대 배수구 → 바닥으로!', exit: exitAt(D1[0], D1[1], 0.3, 0, 12, -2) });
  k.hole({ x: D1[0], z: D1[1], y: 0, r: 1.3, text: '🕳️ 배수구 → 싱크대 수도꼭지!', exit: exitAt(SINK.drain[0], SINK.drain[1] + 1, TOP + 3.5, 0, -2, -1.5, SINK.drain[0], 33.6) });
  k.hole({ x: ISINK.drain[0], z: ISINK.drain[1], y: ISINK.floorY, r: 0.9, text: '🚰 아일랜드 배수구 → 바닥으로!', exit: exitAt(D2[0], D2[1], 0.3, -3, 10, 0) });
  k.hole({ x: D2[0], z: D2[1], y: 0, r: 1.3, text: '🕳️ 배수구 → 아일랜드 싱크로!', exit: exitAt(ISINK.drain[0], ISINK.drain[1], ISINK.floorY + 0.2, -2, 9, 0) });

  SPAWNS.push([0, 18], [-12, 8], [14, 0], [-20, -10], [20, -10], [-8, -22], [10, -26], [-18, 26], [24, 10], [0, -30], [-24, 8], [18, 22], [-14, -30], [26, -28]);
  PERCHES.push([-6, -6], [8, 2], [-4, -2], [-20, 31], [12, 31], [18, 33], [-28, 31]);
}

export const kitchen: MapDef = {
  id: 'kitchen', name: '식당 주방', emoji: '🍳', desc: '버너·리프트·컨베이어·푸딩 트램펄린이 있는 주방',
  sky: 0x2a2220,
  palette: {
    floor: { color: 0xfff1dc, color2: 0xe86a5a, pattern: 'checker', rep: 12 },
    wall: { color: 0xfffaf0, color2: 0xe8e0d0, pattern: 'grid', rep: 3 },
    oil: { color: 0xf5cf4a, opacity: 0.75 },
    wood: { color: 0xc98f5a, color2: 0xb57a48, pattern: 'planks', rep: 3 },
    under: 0x2a2220,
  },
  build,
};
