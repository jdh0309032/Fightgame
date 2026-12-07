import * as THREE from 'three';
import { box, hidden, room, groundBelow, SPAWNS, PERCHES } from '../arena';
import { Kit, inRect, exitAt, type Rect } from '../kit';
import { N } from '../xpbd';
import type { MapDef } from './types';

/**
 * Bathroom (6 x 7.6 m, 1 m = 10 units). Fixtures keep their real build; loose things on the floor are
 * oversized toys. Every basin is a hole in one pipe network, so nobody is ever stuck in one.
 */
const STEP = 0.5;
const TOILET = { center: [-14, 32.2] as const, outer: [-15.9, -12.1, 29, 35.5] as Rect, bowl: [-15.3, -12.7, 29.8, 34.6] as Rect, waterY: 2.4, rimY: 4, tankTop: 8, pedal: [-10.4, -8.6, 34.2, 36.4] as Rect };
const LADDER = { x0: -16.3, x1: -11.7, z1: TOILET.outer[2], tread: 1.1, n: 8 };
const SINK = { basin: [13.5, 18.5, 33.2, 36.8] as Rect, floorY: 6.9, topY: 8.5, underY: 4, drain: [16, 35] as const, outlet: [16, 32.2] as const };
const VANITY: Rect = [8, 24, 32.5, 38];
const SPONGE = { rect: [9.5, 16.5, 27.6, 31.8] as Rect, top: 0.5 };
const TUB = { deck: [6, 27, -38, -28.5] as Rect, inner: [9, 24, -37, -31.5] as Rect, floorY: 0.8, rimY: 3.3, drain: [10.4, -34.25] as const, faucet: [23.2, -34.25] as const };
const TUB_STEPS = { x0: 12.5, x1: 19.5, z1: TUB.deck[3], tread: 1.6, n: 6 };
const SHOWER = { area: [-30, -18, -38, -26] as Rect, drain: [-24, -32] as const, glassH: 20 };
const DRAINS = { mid: [2, -6] as const, side: [19, 11] as const };
const DRYER = { at: [27.6, -4] as const, zone: [-4, 26, -6.6, -1.4] as Rect };
const TP = { x0: -4.2, x1: 0.2, z: 21, r: 2 };
const TRASH = { x: -26, z: -14, r: 2.4, h: 6 };
const SCALE = { rect: [-4, 3, 5, 12] as Rect, top: 0.45 };
const PASTE = { rect: [-13, -5, 13, 15.6] as Rect, top: 1.2, nozzle: [-4.2, 14.3] as [number, number] };

const C = {
  white: 0xffffff, porcelain: 0xfdfdfb, mint: 0x7fd6c2, teal: 0x2fb7a6, wood: 0xe6b98a, woodDark: 0xc98f5a,
  chrome: 0xd7dde3, yellow: 0xffd23f, pink: 0xff8fb1, blue: 0x5aa9ff, red: 0xff4d5e, dark: 0x2b3038, cream: 0xfff3dc,
};

function build(k: Kit) {
  room(30, 38, 24, 'floor');
  const chrome = k.mat(C.chrome, 0.25, 0.7);

  // ---------------- floor accents
  box(...SHOWER.area, 0.02, 'wet', -0.5);
  box(-1.7, 4.3, 0, 4, 0.02, 'oil', -0.5, 0xbfe6ff);     // puddles
  box(4, 9, -14, -10, 0.02, 'oil', -0.5, 0xbfe6ff);
  box(12, 20, -18.4, -13.4, 0.08, 'mat', -0.5);
  box(-10.5, -7.9, -8, -2, 0.5, 'towel', -0.5, C.pink);  // giant slippers
  box(-6.9, -4.3, -8.6, -2.6, 0.5, 'towel', -0.5, C.pink);
  box(...SCALE.rect, SCALE.top, 'plastic', -0.5, C.dark);
  box(-1, 4, -22.5, -19.5, 1.0, 'soap', -0.5);

  // ---------------- toilet: tank against the back wall, hollow bowl with a water floor
  {
    const [ox0, ox1, oz0, oz1] = TOILET.outer, [bx0, bx1, bz0, bz1] = TOILET.bowl, r = TOILET.rimY;
    box(-16.5, -11.5, oz1, 38, TOILET.tankTop, 'porcelain');
    hidden(ox0, bx0, oz0, oz1, r, 'solid'); hidden(bx1, ox1, oz0, oz1, r, 'solid');
    hidden(bx0, bx1, oz0, bz0, r, 'solid'); hidden(bx0, bx1, bz1, oz1, r, 'solid');
    hidden(bx0, bx1, bz0, bz1, TOILET.waterY, 'solid');
    const prof = [[0.62, 0], [0.8, 0.25], [0.93, 0.9], [1, 1.7], [1.0, 1.95], [0.96, 2.05], [0.86, 2.06], [0.62, 1.85], [0.5, 1.2], [0.42, 0.62]].map(([a, b]) => new THREE.Vector2(a, b));
    const shell = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), k.mat(C.porcelain, 0.2));
    shell.scale.set((ox1 - ox0) / 2, r / 2.06, (oz1 - oz0) / 2);
    k.add(shell, (ox0 + ox1) / 2, 0, (oz0 + oz1) / 2);
    const seat = new THREE.Mesh(new THREE.TorusGeometry(1, 0.16, 12, 40), k.mat(C.mint, 0.35));
    seat.rotation.x = Math.PI / 2; seat.scale.set((ox1 - ox0) / 2 - 0.25, (oz1 - oz0) / 2 - 0.35, 1);
    k.add(seat, TOILET.center[0], r + 0.12, (oz0 + oz1) / 2);
    const lid = k.rbox(ox1 - ox0 - 0.3, (oz1 - oz0) * 0.85, 0.3, C.mint, 0.3); lid.rotation.x = -0.12;
    k.add(lid, TOILET.center[0], r + (oz1 - oz0) * 0.42, oz1 - 0.35);
    k.add(k.rbox(5.4, 0.4, 38 - oz1 + 0.2, C.porcelain, 0.15), TOILET.center[0], TOILET.tankTop + 0.15, (oz1 + 38) / 2);
    const lever = k.cyl(0.12, 1, chrome); lever.rotation.z = Math.PI / 2; k.add(lever, TOILET.center[0] + 2.2, TOILET.tankTop - 1, oz1 - 0.1);
  }
  // swirling bowl water + flush pedal
  const waterTex = k.canvasTex(128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, '#2a7fd6'); gr.addColorStop(1, '#aee3fb');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 3;
    for (let a = 0; a < 4; a++) { g.beginPath(); for (let t = 0; t < 1; t += 0.03) { const an = a * Math.PI / 2 + t * 5, rr = 4 + t * 56; g.lineTo(64 + Math.cos(an) * rr, 64 + Math.sin(an) * rr); } g.stroke(); }
  });
  waterTex.center.set(0.5, 0.5);
  const water = new THREE.Mesh(new THREE.CircleGeometry(1, 40), new THREE.MeshStandardMaterial({ map: waterTex, transparent: true, opacity: 0.9, roughness: 0.05 }));
  water.rotation.x = -Math.PI / 2; water.scale.set(1.25, 2.3, 1);
  k.add(water, TOILET.center[0], TOILET.waterY + 0.02, TOILET.center[1], false);
  const [px0, px1, pz0, pz1] = TOILET.pedal;
  k.add(k.cyl(1.0, 0.08, C.dark), (px0 + px1) / 2, 0.04, (pz0 + pz1) / 2, false);
  const pedal = k.add(k.cyl(0.78, 0.24, k.mat(C.red, 0.3, 0, 0x500008)), (px0 + px1) / 2, 0.16, (pz0 + pz1) / 2);
  k.add(k.cyl(0.7, 3.8, C.teal, 20, 0.6), -18.5, 1.9, 36.3);
  box(-19.2, -17.8, 35.6, 37, 3.8, 'solid');

  // kids' potty ladder up to the bowl
  for (let i = 1; i <= LADDER.n; i++) {
    const z1 = LADDER.z1 - (LADDER.n - i) * LADDER.tread;
    hidden(LADDER.x0, LADDER.x1, z1 - LADDER.tread, z1, i * STEP, 'wood', -0.5);
    k.add(k.rbox(LADDER.x1 - LADDER.x0 - 0.5, 0.22, LADDER.tread * 0.9, C.cream, 0.08), (LADDER.x0 + LADDER.x1) / 2, i * STEP - 0.11, z1 - LADDER.tread / 2);
  }
  {
    const { x0, x1, z1, tread: td, n } = LADDER;
    const len = Math.hypot(n * td, n * 0.5 + 0.6), ang = Math.atan2(n * 0.5 + 0.6, n * td);
    for (const x of [x0 + 0.15, x1 - 0.15]) { const r = k.rbox(0.3, 0.7, len, C.mint, 0.12); r.rotation.x = ang; k.add(r, x, (n * 0.5 + 0.6) / 2 - 0.2, z1 - n * td / 2); }
  }

  // ---------------- floating vanity with a basin; slimes pass underneath
  {
    const [vx0, vx1, vz0, vz1] = VANITY, [sx0, sx1, sz0, sz1] = SINK.basin, t = SINK.topY, u = SINK.underY;
    hidden(vx0, sx0, vz0, vz1, t, 'counter', u); hidden(sx1, vx1, vz0, vz1, t, 'counter', u);
    hidden(sx0, sx1, vz0, sz0, t, 'counter', u); hidden(sx0, sx1, sz1, vz1, t, 'counter', u);
    hidden(sx0, sx1, sz0, sz1, SINK.floorY, 'porcelain', u);
    k.slab([...VANITY, 0.4], [...SINK.basin, 1.7], t - 0.6, t, C.white);
    const mid = SINK.floorY - 0.15, top = t - 0.6;
    const wood = k.mat(C.wood, 0.6);
    k.slabAt([vx0 + 0.1, vx1 - 0.1, vz0, vz1], u, mid, wood, 0.2);
    k.slabAt([vx0 + 0.1, sx0, vz0, vz1], mid, top, wood, 0.1); k.slabAt([sx1, vx1 - 0.1, vz0, vz1], mid, top, wood, 0.1);
    k.slabAt([sx0, sx1, vz0, sz0], mid, top, wood, 0.05); k.slabAt([sx0, sx1, sz1, vz1], mid, top, wood, 0.05);
    const prof = [[1, 0], [0.98, -0.22], [0.9, -0.55], [0.7, -0.84], [0.38, -0.98], [0, -1]].map(([a, b]) => new THREE.Vector2(a, b));
    const basin = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), new THREE.MeshStandardMaterial({ color: C.porcelain, roughness: 0.2, side: THREE.DoubleSide }));
    basin.scale.set((sx1 - sx0) / 2 + 0.05, t - 0.04 - SINK.floorY, (sz1 - sz0) / 2 + 0.05);
    k.add(basin, SINK.drain[0], t - 0.04, SINK.drain[1]);
    for (const [x0, x1] of [[vx0 + 0.3, SINK.drain[0] - 0.1], [SINK.drain[0] + 0.1, vx1 - 0.3]]) {
      k.add(k.rbox(x1 - x0, mid - u - 0.4, 0.15, C.woodDark, 0.06), (x0 + x1) / 2, (u + mid) / 2, vz0 - 0.03);
      k.add(k.rbox(2.4, 0.2, 0.2, chrome, 0.08), (x0 + x1) / 2, mid - 0.6, vz0 - 0.15);
    }
    k.add(k.cyl(0.17, 2.2, chrome), SINK.drain[0], t + 1.1, 37.4);
    const spout = k.cyl(0.13, 1.5, chrome); spout.rotation.x = Math.PI / 2; k.add(spout, SINK.drain[0], t + 2.1, 36.7);
    const pipe = k.cyl(0.45, 2.4, chrome); pipe.rotation.x = Math.PI / 2; k.add(pipe, SINK.outlet[0], 0.55, SINK.outlet[1] + 1.2);
    k.add(k.cyl(0.32, u - 0.5, chrome), SINK.outlet[0], (u + 0.5) / 2, SINK.outlet[1] + 2.3);
    // soap pump and toothbrush cup
    hidden(22, 22.8, 36.3, 37.1, t + 1.9, 'solid', 7); k.add(k.cyl(0.4, 1.9, C.pink), 22.4, t + 0.95, 36.7);
    hidden(9.4, 10.2, 36.5, 37.3, t + 1.1, 'solid', 7); k.add(k.cyl(0.4, 1.1, C.blue, 16, 0.34), 9.8, t + 0.55, 36.9);
    // round mirror
    const mirror = new THREE.Mesh(new THREE.CircleGeometry(5.2, 40), new THREE.MeshStandardMaterial({ color: 0xcfe9f5, roughness: 0.05, metalness: 0.5 }));
    mirror.rotation.y = Math.PI; k.add(mirror, 16, 16, 37.85, false);
    const frame = new THREE.Mesh(new THREE.TorusGeometry(5.3, 0.35, 10, 48), k.mat(C.woodDark, 0.5)); frame.rotation.y = Math.PI; k.add(frame, 16, 16, 37.8);
  }

  // ---------------- sponge trampoline up to the vanity
  {
    hidden(...SPONGE.rect, SPONGE.top, 'mat', -0.5);
    const [sx0, sx1, sz0, sz1] = SPONGE.rect;
    const tex = k.canvasTex(128, 128, (g) => {
      g.fillStyle = '#ffd45c'; g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 200; i++) { g.fillStyle = `rgba(200,140,20,${0.2 + Math.random() * 0.3})`; g.beginPath(); g.arc(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 3, 0, 7); g.fill(); }
    });
    const body = k.rbox(sx1 - sx0, 1.4, sz1 - sz0, new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }), 0.6); body.position.y = 0.7;
    const scrub = k.rbox(sx1 - sx0 - 0.4, 0.5, sz1 - sz0 - 0.4, 0x3fbf74, 0.2); scrub.position.y = -0.1;
    const g = new THREE.Group(); g.add(body, scrub);
    k.add(g, (sx0 + sx1) / 2, -0.9, (sz0 + sz1) / 2);
    k.pad({ rect: SPONGE.rect, top: SPONGE.top, vx: 0, vy: 19, vz: 6, text: '🧽 퐁!', mesh: g });
  }

  // ---------------- tub sunk into a deck, steps up to the deck
  {
    const [dx0, dx1, dz0, dz1] = TUB.deck, [ix0, ix1, iz0, iz1] = TUB.inner, r = TUB.rimY;
    hidden(dx0, ix0, dz0, dz1, r, 'counter'); hidden(ix1, dx1, dz0, dz1, r, 'counter');
    hidden(ix0, ix1, dz0, iz0, r, 'counter'); hidden(ix0, ix1, iz1, dz1, r, 'counter');
    box(ix0, ix1, iz0, iz1, TUB.floorY, 'soap', -3, 0xdff3fb);
    k.slab([...TUB.deck, 0.5], [ix0 - 0.5, ix1 + 0.5, iz0 - 0.5, iz1 + 0.5, 3], 0, r, C.cream);
    k.slab([ix0 - 0.6, ix1 + 0.6, iz0 - 0.6, iz1 + 0.6, 3.1], [...TUB.inner, 2.5], TUB.floorY - 0.2, r + 0.15, C.white, 0.18);
    for (let i = 1; i <= TUB_STEPS.n; i++) {
      const z0 = TUB_STEPS.z1 + (TUB_STEPS.n - i) * TUB_STEPS.tread, top = Math.min(r, i * 0.55);
      hidden(TUB_STEPS.x0, TUB_STEPS.x1, z0, z0 + TUB_STEPS.tread, top, 'counter', -0.5);
      k.slabAt([TUB_STEPS.x0, TUB_STEPS.x1, z0, z0 + TUB_STEPS.tread + 0.4], 0, top, i % 2 ? C.mint : C.cream, 0.1);
    }
    const tap = k.cyl(0.3, 2.6, chrome); tap.rotation.z = Math.PI / 2; k.add(tap, TUB.faucet[0] + 0.6, r + 0.9, TUB.faucet[1]);
    k.add(k.cyl(0.45, 1.2, chrome), ix1 + 0.9, r + 0.5, TUB.faucet[1]);
    // foam and bubbles
    const foam = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, transparent: true, opacity: 0.85 }), 60);
    const fp = Array.from({ length: 60 }, (_, i) => {
      const side = i % 4, u = Math.random();
      return { x: side < 2 ? ix0 + u * (ix1 - ix0) : side === 2 ? ix0 + 0.3 : ix1 - 0.3, z: side === 0 ? iz0 + 0.3 : side === 1 ? iz1 - 0.3 : iz0 + u * (iz1 - iz0), r: 0.3 + Math.random() * 0.5, ph: Math.random() * 6.28 };
    });
    k.group.add(foam);
    const m4 = new THREE.Matrix4();
    k.renders.push(() => {
      fp.forEach((f, i) => { const rr = f.r * (1 + 0.08 * Math.sin(k.time * 1.5 + f.ph)); m4.makeScale(rr, rr * 0.7, rr).setPosition(f.x, TUB.floorY + rr * 0.4, f.z); foam.setMatrixAt(i, m4); });
      foam.instanceMatrix.needsUpdate = true;
    });
    k.jetField({ area: TUB.inner, y: TUB.floorY, every: 4.5, warn: 0.8, n: 3, power: 10, text: '🛁 거품 분사!' });
    // rubber duck drifting around the tub
    k.roamer({ area: [ix0 + 0.3, ix1 - 0.3, iz0 + 0.3, iz1 - 0.3], r: 2.2, h: 2, y: TUB.floorY, speed: 1.1, push: 30, mesh: makeDuck(k), bob: 0.06 });
  }

  // ---------------- walk-in shower: glass, rain from the head
  {
    box(-18.15, -17.85, -38, -30, SHOWER.glassH, 'glass', -0.5);
    box(-30, -22, -26.15, -25.85, SHOWER.glassH, 'glass', -0.5);
    const glass = new THREE.MeshStandardMaterial({ color: 0xcfeaf5, roughness: 0.05, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    const g1 = new THREE.Mesh(new THREE.PlaneGeometry(8, SHOWER.glassH), glass); g1.rotation.y = Math.PI / 2; k.add(g1, -18, SHOWER.glassH / 2, -34, false);
    const g2 = new THREE.Mesh(new THREE.PlaneGeometry(8, SHOWER.glassH), glass); k.add(g2, -26, SHOWER.glassH / 2, -26, false);
    for (const [x, z] of [[-18, -30], [-18, -38], [-22, -26], [-30, -26]]) k.add(k.cyl(0.12, SHOWER.glassH, chrome, 8), x, SHOWER.glassH / 2, z);
    k.add(k.cyl(0.12, 21, chrome), -29.8, 10.5, -34);
    k.add(k.cyl(1.5, 0.25, chrome, 28), -27, 21, -34);
    const rain = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.6, 0.05), new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0 }), 100);
    rain.frustumCulled = false; k.group.add(rain);
    const [x0, x1, z0, z1] = SHOWER.area;
    const drop = (any: boolean) => ({ x: x0 + 0.5 + Math.random() * (x1 - x0 - 1), y: any ? Math.random() * 20 : 20.5, z: z0 + 0.5 + Math.random() * (z1 - z0 - 1) });
    const rp = Array.from({ length: 100 }, () => drop(true));
    let on = false, t = 6;
    const drift = new Map<unknown, [number, number]>();
    k.updates.push((dt, live) => {
      t -= dt;
      if (t <= 0) { on = !on; t = on ? 5 : 6; if (on) k.events.push({ text: '🚿 샤워 시작', who: null }); }
      if (!on) return;
      for (const s of live) {
        if (!inRect(s.com[0], s.com[2], SHOWER.area) || s.com[1] > 4) continue;
        let dr = drift.get(s);
        if (!dr || Math.random() < dt * 1.5) { const a = Math.random() * 6.28; dr = [Math.cos(a), Math.sin(a)]; drift.set(s, dr); }
        for (let i = 0; i < N; i++) { const o = i * 3; if (s.x[o + 1] > s.com[1]) s.v[o + 1] -= 14 * dt; s.v[o] += dr[0] * 5 * dt; s.v[o + 2] += dr[1] * 5 * dt; }
      }
    });
    const m4 = new THREE.Matrix4();
    k.renders.push((dt) => {
      const rm = rain.material as THREE.MeshBasicMaterial;
      rm.opacity += ((on ? 0.6 : 0) - rm.opacity) * Math.min(1, dt * 5);
      rp.forEach((p, i) => { p.y -= 30 * dt; if (p.y < 0.1) rp[i] = drop(false); m4.makeTranslation(p.x, p.y, p.z); rain.setMatrixAt(i, m4); });
      rain.instanceMatrix.needsUpdate = true;
    });
  }

  // ---------------- clutter
  box(TP.x0, TP.x1, TP.z - TP.r, TP.z + TP.r, TP.r * 2, 'solid', -0.5);
  {
    const len = TP.x1 - TP.x0;
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(TP.r, TP.r, len, 28, 1, true), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide }));
    roll.rotation.z = Math.PI / 2; k.add(roll, (TP.x0 + TP.x1) / 2, TP.r, TP.z);
    for (const ex of [TP.x0, TP.x1]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(TP.r * 0.4, TP.r, 28), new THREE.MeshStandardMaterial({ color: 0xf3f1ea, side: THREE.DoubleSide }));
      ring.rotation.y = Math.PI / 2; k.add(ring, ex, TP.r, TP.z, false);
      const core = new THREE.Mesh(new THREE.CircleGeometry(TP.r * 0.4, 20), new THREE.MeshStandardMaterial({ color: 0xb98a5a, side: THREE.DoubleSide }));
      core.rotation.y = Math.PI / 2; k.add(core, ex + (ex < 0 ? 0.01 : -0.01), TP.r, TP.z, false);
    }
    const tail = new THREE.Mesh(new THREE.PlaneGeometry(len * 0.9, 7), k.mat(0xffffff, 0.9)); tail.rotation.x = -Math.PI / 2; k.add(tail, (TP.x0 + TP.x1) / 2, 0.02, TP.z - TP.r - 3.4, false);
  }
  box(TRASH.x - TRASH.r, TRASH.x + TRASH.r, TRASH.z - TRASH.r, TRASH.z + TRASH.r, TRASH.h, 'solid', -0.5);
  k.add(k.cyl(TRASH.r, TRASH.h, C.teal, 28, TRASH.r * 0.9), TRASH.x, TRASH.h / 2, TRASH.z);
  k.add(k.cyl(TRASH.r * 1.04, 0.3, C.white, 28), TRASH.x, TRASH.h + 0.1, TRASH.z);

  // tall drawer cabinet against the back wall, low sideboard with vases on the left
  box(-6.7, 4.7, 33.1, 38, 18.8, 'plastic', -0.5, C.white);
  for (let i = 0; i < 4; i++) {
    k.add(k.rbox(10.6, 4, 0.3, C.mint, 0.15), -1, 2.6 + i * 4.4, 33);
    k.add(k.rbox(2.4, 0.4, 0.4, chrome, 0.15), -1, 3.6 + i * 4.4, 32.75);
  }
  box(-30, -24.8, 5, 29.4, 6.8, 'wood', -0.5);
  box(-28.9, -25.9, 7.5, 10.5, 15.8, 'solid', 6); k.add(k.cyl(1.5, 9, C.yellow, 24, 1.1), -27.4, 6.8 + 4.5, 9);
  box(-28.7, -26.1, 24.2, 26.8, 12, 'solid', 6); k.add(k.cyl(1.3, 5.2, C.blue, 24, 0.9), -27.4, 6.8 + 2.6, 25.5);
  // potted plants, plunger, laundry basket
  for (const [x, z] of [[-26.2, 33.8], [25.6, -14.5]] as const) {
    hidden(x - 2.6, x + 2.6, z - 2.6, z + 2.6, 4.6, 'solid', -0.5);
    k.add(k.cyl(2.6, 4.6, C.pink, 24, 2), x, 2.3, z);
    for (let i = 0; i < 5; i++) k.add(k.ball(1.6 + (i % 2) * 0.6, 0x55c070, 12), x + Math.cos(i * 1.3) * 1.4, 6 + (i % 3) * 1.4, z + Math.sin(i * 1.3) * 1.4);
  }
  box(-22.9, -20.1, 32.2, 35, 1.6, 'rubber', -0.5, C.red);
  k.add(k.cyl(0.25, 9, C.woodDark), -21.5, 6, 33.6);
  hidden(23.2, 28.6, 3, 9, 4, 'towel', -0.5);
  k.add(k.cyl(2.8, 4, k.mat(0xd8b07a, 0.9), 24, 2.4), 25.9, 2, 6);
  k.add(k.rbox(5.4, 0.8, 5.4, C.blue, 0.4), 25.9, 4.1, 6);

  // ---------------- hair dryer lying on the floor: gusts toward -x
  {
    box(DRYER.at[0] - 2.4, DRYER.at[0] + 2.4, DRYER.at[1] - 1, DRYER.at[1] + 1, 1.8, 'solid', -0.5);
    const d = new THREE.Group();
    const shell = k.mat(C.pink, 0.4);
    const body = k.cyl(0.8, 2.4, shell); body.rotation.z = Math.PI / 2; d.add(body);
    const noz = k.cyl(0.45, 1, shell, 20, 0.68); noz.rotation.z = -Math.PI / 2; noz.position.x = -1.6; d.add(noz);
    const handle = k.cyl(0.38, 2, shell); handle.position.set(0.4, -0.3, 1); handle.rotation.x = -Math.PI / 2.3; d.add(handle);
    const fan = new THREE.Group(); const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.3, 0.25), k.mat(C.dark)); fan.add(blade); fan.position.x = 1.22; fan.rotation.y = Math.PI / 2; d.add(fan);
    d.scale.setScalar(1.15); k.add(d, DRYER.at[0], 0.92, DRYER.at[1]);
    k.wind({ zone: DRYER.zone, y0: 0, y1: 2.8, fx: -1, fz: 0, force: 26, on: 4.5, off: 3.5, fan });
  }

  // ---------------- toothpaste tube: squeeze it, food squirts out
  {
    box(...PASTE.rect, PASTE.top, 'solid', -0.5);
    const [tx0, tx1, tz0, tz1] = PASTE.rect, h = PASTE.top;
    const tube = new THREE.Group();
    const bodyMat = k.mat(0xffffff, 0.35);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1, tx1 - tx0 - 3.4, 6, 20), bodyMat);
    body.rotation.z = Math.PI / 2; body.scale.set(h / 2, 1, (tz1 - tz0) / 2); body.position.x = 0.4;
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(1.01, 1.01, 2.2, 20, 1, true), k.mat(C.blue, 0.4));
    stripe.rotation.z = Math.PI / 2; stripe.scale.set(h / 2, 1, (tz1 - tz0) / 2); stripe.position.x = 0.4;
    const cap = k.cyl(0.55, 1, C.blue, 16); cap.rotation.z = Math.PI / 2; cap.position.x = (tx1 - tx0) / 2 - 0.5;
    tube.add(body, stripe, cap);
    k.add(tube, (tx0 + tx1) / 2, h / 2, (tz0 + tz1) / 2);
    k.dispenser({ rect: PASTE.rect, top: PASTE.top, nozzle: PASTE.nozzle, dx: 1, dz: 0, n: 5, cool: 7, text: '🪥 치약 쭈욱! 먹이 등장', mesh: tube });
  }

  // ---------------- scale: shows whoever stands on it
  {
    const c = document.createElement('canvas'); c.width = 256; c.height = 96;
    const g = c.getContext('2d')!;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false;
    const [x0, x1, z0] = SCALE.rect;
    const lcd = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.3), new THREE.MeshBasicMaterial({ map: tex }));
    lcd.rotation.x = -Math.PI / 2; lcd.scale.x = -1; k.add(lcd, (x0 + x1) / 2, SCALE.top + 0.02, z0 + 1.1, false);
    let shown = -1;
    const draw = (m: number) => {
      shown = m;
      g.fillStyle = '#0d1a14'; g.fillRect(0, 0, 256, 96);
      g.fillStyle = m > 0 ? '#7dffb0' : '#2f5a44'; g.font = 'bold 58px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const ml = m * 250;
      g.fillText(m > 0 ? (ml >= 1000 ? (ml / 1000).toFixed(2) + 'L' : Math.round(ml) + 'ml') : '0ml', 128, 50);
      tex.needsUpdate = true;
    };
    draw(0);
    k.updates.push((_dt, _live, all) => {
      let m = 0;
      for (const s of all) if (s.alive && inRect(s.com[0], s.com[2], SCALE.rect) && s.com[1] < SCALE.top + s.radius + 0.6) m = Math.max(m, s.mass);
      if (Math.abs(m - shown) > 0.01) draw(m);
    });
  }

  // ---------------- robot vacuum
  {
    const v = new THREE.Group();
    const shell = k.cyl(3.2, 0.8, k.mat(0xf5f6f8, 0.3), 40); shell.position.y = 0.45;
    const bumper = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.16, 8, 40, Math.PI), k.mat(C.teal)); bumper.rotation.x = Math.PI / 2; bumper.position.y = 0.35;
    const lidar = k.cyl(0.8, 0.35, C.dark, 20); lidar.position.set(0, 1.15, -0.9);
    const led = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.6, 32), new THREE.MeshBasicMaterial({ color: 0x46e0ff })); led.rotation.x = -Math.PI / 2; led.position.y = 0.87;
    const brush = new THREE.Group();
    for (let i = 0; i < 3; i++) { const arm = new THREE.Group(); const b = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.05, 0.08), k.mat(0x8b6f3e)); b.position.x = 0.8; arm.rotation.y = i * 2.09; arm.add(b); brush.add(arm); }
    brush.position.set(2.2, 0.06, 1.9);
    v.add(shell, bumper, lidar, led, brush);
    k.roamer({ area: [-18, 22, -14, 22], r: 3.2, h: 1, y: 0, speed: 3.4, push: 24, mesh: v, spin: brush, eat: true, suck: { max: 1.6, text: '🤖 로봇청소기에 빨려들어감!' } });
  }

  // ---------------- toilet flush: pedal (or landing in the bowl) swirls it, then down the pipe to the shower drain
  {
    const [tcx, tcz] = TOILET.center;
    let state: 'idle' | 'armed' | 'swirl' | 'cool' = 'idle', t = 0;
    const inBowl = (s: { com: Float32Array | number[] }) => inRect(s.com[0], s.com[2], TOILET.bowl, 0.4) && s.com[1] < TOILET.rimY + 0.5;
    const pressing = (s: { x: Float32Array }) => { for (let i = 0; i < N; i++) if (s.x[i * 3 + 1] < 0.8 && inRect(s.x[i * 3], s.x[i * 3 + 2], TOILET.pedal)) return true; return false; };
    k.updates.push((dt, live) => {
      if (state === 'idle') {
        for (const s of live) if (pressing(s) || (inBowl(s) && !k.cool.has(s))) { state = 'armed'; t = 0.5; k.events.push({ text: '🚽 물 내림!', who: null }); break; }
        return;
      }
      t -= dt;
      if (state === 'armed' && t <= 0) { state = 'swirl'; t = 1.4; }
      else if (state === 'swirl') {
        const q = 1 - t / 1.4;
        for (const s of live) {
          if (!inBowl(s)) continue;
          for (let i = 0; i < N; i++) {
            const o = i * 3, dx = s.x[o] - tcx, dz = s.x[o + 2] - tcz, d = Math.hypot(dx, dz) || 1;
            s.v[o] += (-dx / d * (6 + 10 * q) - dz / d * (10 + 14 * q)) * dt;
            s.v[o + 2] += (-dz / d * (6 + 10 * q) + dx / d * (10 + 14 * q)) * dt;
          }
        }
        if (t <= 0) {
          for (const s of live) {
            if (!inBowl(s)) continue;
            const a = Math.random() * 6.28;
            k.ride(s, tcx, TOILET.waterY, tcz, exitAt(SHOWER.drain[0], SHOWER.drain[1], 0.25, Math.cos(a) * 2.5, 9, Math.sin(a) * 2.5), 0.8, 0.7, 1.1);
            k.events.push({ text: '🌀 변기에 휩쓸림 → 샤워 배수구', who: s });
          }
          k.burst(tcx, TOILET.waterY + 0.2, tcz, 16, 2, 3);
          state = 'cool'; t = 1.5;
        }
      } else if (state === 'cool' && t <= 0) state = 'idle';
    });
    k.renders.push((dt) => {
      const sw = state === 'swirl';
      waterTex.rotation += dt * (sw ? 6 + 6 * (1 - t / 1.4) : state === 'armed' ? 2 : 0.15);
      pedal.position.y = state === 'idle' ? 0.16 : 0.06;
    });
  }

  // ---------------- the pipe network: every drain swallows and spits out somewhere else
  k.hole({ x: SHOWER.drain[0], z: SHOWER.drain[1], y: 0, r: 1.3, text: '🚿 배수구 → 세면대로!', exit: exitAt(SINK.drain[0], SINK.drain[1], SINK.floorY + 0.1, 0, 8, -1.6) });
  k.hole({ x: SINK.drain[0], z: SINK.drain[1], y: SINK.floorY, r: 0.9, inDur: 0.5, pipeDur: 0.65, text: '🚰 세면대 배수구로 쏙!', exit: exitAt(SINK.outlet[0], SINK.outlet[1] - 1.2, 0.55, 0, 2, -7, SINK.outlet[0], SINK.outlet[1] - 0.2) });
  k.hole({ x: TUB.drain[0], z: TUB.drain[1], y: TUB.floorY, r: 1.2, text: '🛁 욕조 배수구 → 분수!', exit: exitAt(DRAINS.mid[0], DRAINS.mid[1], 0.3, 0, 17, 0) });
  k.hole({ x: DRAINS.mid[0], z: DRAINS.mid[1], y: 0, r: 1.3, text: '🕳️ 하수구 → 변기로…', exit: exitAt(TOILET.center[0], TOILET.center[1], TOILET.waterY + 0.1, 0, 6, 0) });
  k.hole({ x: DRAINS.side[0], z: DRAINS.side[1], y: 0, r: 1.3, text: '🕳️ 하수구 → 욕조 수도꼭지!', exit: exitAt(TUB.faucet[0] - 1.6, TUB.faucet[1], TUB.rimY + 0.9, -7, 2, 0, TUB.faucet[0] - 0.5, TUB.faucet[1]) });

  SPAWNS.push([0, 13], [-8, 5], [13, -10], [-16, 3], [3, -13], [16, 5], [-5, -13], [13, 16], [-18, 13], [0, -29], [-20, -16], [20, -16], [22, 24], [-22, 20]);
  PERCHES.push([10, 34.5], [12, 33.4], [20, 33.4], [22.5, 34.5], [16, 37.4], [-15.6, 32.2], [-12.4, 32.2], [8, -30], [25, -33]);
  void groundBelow;
}

export function makeDuck(k: Kit) {
  const g = new THREE.Group();
  const yellow = k.mat(0xffd23f, 0.35);
  const s = 1.6;
  const body = k.ball(1, yellow); body.scale.set(1.1 * s, 0.75 * s, 1.4 * s); body.position.y = 0.6 * s; g.add(body);
  const head = k.ball(0.6 * s, yellow); head.position.set(0, 1.5 * s, 0.8 * s); g.add(head);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.25 * s, 0.5 * s, 12), k.mat(0xff8a1f)); beak.rotation.x = Math.PI / 2; beak.position.set(0, 1.4 * s, 1.45 * s); g.add(beak);
  for (const x of [-0.25, 0.25]) { const e = k.ball(0.08 * s, 0x111111, 8); e.position.set(x * s, 1.65 * s, 1.3 * s); g.add(e); }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
  return g;
}

export const bathroom: MapDef = {
  id: 'bath', name: '화장실', emoji: '🛁', desc: '변기·세면대·욕조가 배수관으로 연결된 화장실',
  sky: 0x1c2230,
  palette: {
    floor: { color: 0xffffff, color2: 0xcfe3f1, pattern: 'grid', rep: 7 },
    wall: { color: 0xc7ece4, color2: 0xb3e0d6, pattern: 'grid', rep: 5 },
    wet: { color: 0xd8f0fb, color2: 0xb4def2, pattern: 'grid', rep: 2.2 },
    wood: { color: 0xe8bf8e, color2: 0xd9a670, pattern: 'planks', rep: 6 },
    soap: { color: 0xffb3c7 },
    mat: { color: 0x7fd6c2, color2: 0x69c9b3, pattern: 'stripes', rep: 2 },
    under: 0x263040,
  },
  build,
};
