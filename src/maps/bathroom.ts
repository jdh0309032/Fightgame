import * as THREE from 'three';
import { box, hidden, ramp, room, SPAWNS, PERCHES } from '../arena';
import { Kit, inRect, exitAt, type Rect, type HoldSpot } from '../kit';
import { N, type Slime } from '../xpbd';
import type { MapDef } from './types';

/**
 * Bathroom, toy scale (6 x 7.6 m, 1 m = 10 units). The camera looks toward +z, so everything tall
 * stands against the back and side walls and the middle of the floor stays low and readable.
 *
 * Liquid gimmicks, each with a job:
 *  - sponge: soaks you up (hide), push to get squeezed out like a jet
 *  - cola bottle: crawl in (hide), push to shake it and blast out of the neck
 *  - bathtub: swim, hide in the foam; foam bubbles carry small slimes up onto the vanity
 *  - bubble machine: bubbles up onto the wall shelf
 *  - toilet flush / drains: one pipe network that moves you around the room
 *  - shampoo spill: a slick speed lane; spilled cola: sticky
 *  - toothpaste: squeeze it for food
 */
const STEP = 0.5;
const TOILET = { center: [-23, 32.65] as const, outer: [-25.5, -20.5, 29.5, 35.8] as Rect, bowl: [-24.9, -21.1, 30.3, 35] as Rect, waterY: 2.4, rimY: 4, tankTop: 9, pedal: [-19, -17, 34.4, 36.6] as Rect };
const STOOL = { x0: -25.3, x1: -20.7, z1: TOILET.outer[2], tread: 1.0, n: 8 };
const VANITY: Rect = [-7, 11, 32, 38];
const SINK = { basin: [-0.5, 4.5, 33.2, 36.8] as Rect, floorY: 6.9, topY: 8.5, underY: 4, drain: [2, 35] as const, outlet: [2, 31.6] as const };
const SHOWER = { area: [16, 30, 25, 38] as Rect, drain: [23, 32] as const, glassH: 18 };
const TUB = { outer: [15, 30, -18, 16] as Rect, inner: [17, 28.5, -16, 14] as Rect, floorY: 0.8, rimY: 5, surf: 3.6 };
const TUB_RAMP = { x0: 18.5, x1: 23, z0: -31, z1: TUB.outer[2] };
const FOAM: [number, number, number][] = [[20.2, -8, 3.1], [25.4, 2, 3.3], [21, 10, 2.7]];
const SPONGE = { rect: [-14, -6, 4, 9.5] as Rect, top: 2.6 };
const BOTTLE = { x0: -26, x1: -14, neck: -10, mouth: -9.4, z: -10, r: 3, y: 3, neckR: 1.3 };
const SHELF: Rect = [-30, -24.5, -8, 4];
const SHELF_TOP = 12;
const MACHINE = [-20, -21] as const;
const PASTE = { rect: [-6, 2, 22.6, 25.4] as Rect, top: 1.3, nozzle: [2.8, 24] as [number, number] };
const DRAIN = [5, 7] as const;

const C = {
  white: 0xffffff, porcelain: 0xfdfdfb, mint: 0x8fdcc8, teal: 0x3bbfae, wood: 0xeac39a, woodDark: 0xc98f5a,
  chrome: 0xdfe5ea, yellow: 0xffd45c, pink: 0xff9cbc, blue: 0x6cb6ff, red: 0xff5a66, dark: 0x2b3038, cream: 0xfff4e2,
  lilac: 0xc8b6ff, peach: 0xffc9a8, sky: 0xbfe8ff,
};

function makeEyes(k: Kit) {
  const g = new THREE.Group();
  const white = k.mat(0xffffff, 0.15), black = k.mat(0x0a0a10, 0.1);
  for (const x of [-0.42, 0.42]) {
    const e = k.ball(0.32, white, 16); e.position.x = x;
    const p = k.ball(0.17, black, 12); p.position.set(x * 1.05, 0.02, 0.2);
    g.add(e, p);
  }
  g.visible = false;
  return g;
}

/** An irregular glossy spill lying on the floor (the collision is a separate thin box). */
function spill(k: Kit, x0: number, x1: number, z0: number, z1: number, color: string, gloss = 0.05, seed = 1) {
  let a = seed * 9301 + 49297;
  const rnd = () => ((a = (a * 9301 + 49297) % 233280) / 233280);
  const tex = k.canvasTex(256, 256, (g) => {
    g.fillStyle = color;
    for (let i = 0; i < 14; i++) {
      const cx = 40 + rnd() * 176, cy = 40 + rnd() * 176, r = 30 + rnd() * 45;
      g.beginPath(); g.ellipse(cx, cy, r, r * (0.6 + rnd() * 0.5), rnd() * 3, 0, 7); g.fill();
    }
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(255,255,255,.35)';
    for (let i = 0; i < 6; i++) { g.beginPath(); g.ellipse(50 + rnd() * 150, 50 + rnd() * 150, 14, 5, rnd() * 3, 0, 7); g.fill(); }
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 + 2, z1 - z0 + 2), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: gloss, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
  m.rotation.x = -Math.PI / 2; m.renderOrder = 1; m.userData.noFade = true;
  k.add(m, (x0 + x1) / 2, 0.03, (z0 + z1) / 2, false);
}

function build(k: Kit) {
  room(30, 38, 26, 'floor');
  const chrome = k.mat(C.chrome, 0.2, 0.8);

  // ---------------- walls: tiled wainscot, trim, painted upper wall; hallway outside the cut-away
  {
    const tileTex = (a: string, b: string, n: number) => {
      const t = k.canvasTex(128, 128, (g) => {
        g.fillStyle = b; g.fillRect(0, 0, 128, 128);
        const s = 128 / n;
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
          g.fillStyle = a; g.beginPath(); g.roundRect(i * s + 2, j * s + 2, s - 4, s - 4, 5); g.fill();
          g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(i * s + 5, j * s + 4, s * 0.5, 3);
        }
      });
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      return t;
    };
    const lowH = 10;
    const tiles = (w: number) => { const t = tileTex('#c9efe5', '#a9dccf', 2); t.repeat.set(w / 5, lowH / 5); return new THREE.MeshStandardMaterial({ map: t, roughness: 0.25 }); };
    const back = new THREE.Mesh(new THREE.PlaneGeometry(60, lowH), tiles(60)); back.rotation.y = Math.PI; k.add(back, 0, lowH / 2, 37.98, false);
    const left = new THREE.Mesh(new THREE.PlaneGeometry(76, lowH), tiles(76)); left.rotation.y = Math.PI / 2; k.add(left, -29.98, lowH / 2, 0, false);
    const right = new THREE.Mesh(new THREE.PlaneGeometry(76, lowH), tiles(76)); right.rotation.y = -Math.PI / 2; k.add(right, 29.98, lowH / 2, 0, false);
    // shower: small white mosaic all the way up
    const mos = tileTex('#ffffff', '#dfe8ee', 4); mos.repeat.set(14 / 3, 18 / 3);
    const sw = new THREE.Mesh(new THREE.PlaneGeometry(14, 18), new THREE.MeshStandardMaterial({ map: mos, roughness: 0.2 })); sw.rotation.y = Math.PI; k.add(sw, 23, 9, 37.96, false);
    const mos2 = mos.clone(); mos2.repeat.set(13 / 3, 18 / 3); mos2.needsUpdate = true;
    const sw2 = new THREE.Mesh(new THREE.PlaneGeometry(13, 18), new THREE.MeshStandardMaterial({ map: mos2, roughness: 0.2 })); sw2.rotation.y = -Math.PI / 2; k.add(sw2, 29.96, 9, 31.5, false);
    // trim rail and skirting
    k.add(k.rbox(60, 0.6, 0.5, C.white, 0.2), 0, lowH, 37.8);
    const tl = k.rbox(76, 0.6, 0.5, C.white, 0.2); tl.rotation.y = Math.PI / 2; k.add(tl, -29.8, lowH, 0);
    const tr = k.rbox(76, 0.6, 0.5, C.white, 0.2); tr.rotation.y = Math.PI / 2; k.add(tr, 29.8, lowH, 0);
    // the cut-away near wall gets a clean cap; beyond it, a wooden hallway instead of the void
    k.add(k.rbox(61.2, 0.35, 0.9, C.white, 0.15), 0, 1.3, -38.3);
    const hall = k.canvasTex(256, 256, (g) => {
      g.fillStyle = '#d9b58c'; g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 8; i++) {
        g.fillStyle = i % 2 ? '#d2ab80' : '#dcb98f'; g.fillRect(0, i * 32, 256, 31);
        g.fillStyle = '#b98f64'; g.fillRect(0, i * 32 + 31, 256, 1); g.fillRect(((i * 97) % 200) + 20, i * 32, 1, 32);
      }
    });
    hall.wrapS = hall.wrapT = THREE.RepeatWrapping; hall.repeat.set(30, 30);
    const hp = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshStandardMaterial({ map: hall, roughness: 0.7 }));
    hp.rotation.x = -Math.PI / 2; hp.userData.noFade = true; k.add(hp, 0, -0.06, 0, false);
    // hallway runner rug and a door frame peeking in at the near-left
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(14, 30), k.mat(0x7fa8d9, 1)); rug.rotation.x = -Math.PI / 2; rug.userData.noFade = true; k.add(rug, -8, -0.03, -56, false);
  }

  // ---------------- window on the right wall, above the tub: daylight and a sky
  {
    const sky = k.canvasTex(128, 128, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, '#7cc8ff'); gr.addColorStop(1, '#e6f6ff');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      g.fillStyle = 'rgba(255,255,255,.9)';
      for (const [x, y, r] of [[30, 40, 14], [46, 36, 18], [62, 42, 12], [92, 80, 10], [104, 76, 14]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
    });
    const win = new THREE.Mesh(new THREE.PlaneGeometry(14, 9), new THREE.MeshBasicMaterial({ map: sky, toneMapped: false }));
    win.rotation.y = -Math.PI / 2; k.add(win, 29.95, 17, -2, false);
    for (const [w, h, y, z] of [[14.8, 0.6, 12.3, -2], [14.8, 0.6, 21.7, -2], [0.6, 9.8, 17, -9.1], [0.6, 9.8, 17, 5.1], [0.35, 9, 17, -2], [14, 0.35, 17, -2]] as const) {
      k.add(k.rbox(0.7, h, w, C.white, 0.15), 29.6, y, z);
    }
    k.add(k.rbox(1.6, 0.4, 15.4, C.white, 0.15), 29.1, 12, -2); // sill
    k.add(k.cyl(0.9, 2.2, C.pink, 16, 0.7), 29, 13.3, -6); for (let i = 0; i < 4; i++) k.add(k.ball(0.8, 0x5cc27a, 10), 29 + Math.cos(i * 1.6) * 0.5, 15 + (i % 2) * 0.6, -6 + Math.sin(i * 1.6) * 0.5);
  }

  // ---------------- toilet: tank against the back wall, hollow bowl with a water floor
  {
    const [ox0, ox1, oz0, oz1] = TOILET.outer, [bx0, bx1, bz0, bz1] = TOILET.bowl, r = TOILET.rimY;
    box(-26, -20, oz1, 38, TOILET.tankTop, 'porcelain');
    hidden(ox0, bx0, oz0, oz1, r, 'solid'); hidden(bx1, ox1, oz0, oz1, r, 'solid');
    hidden(bx0, bx1, oz0, bz0, r, 'solid'); hidden(bx0, bx1, bz1, oz1, r, 'solid');
    hidden(bx0, bx1, bz0, bz1, TOILET.waterY, 'solid');
    const prof = [[0.62, 0], [0.8, 0.25], [0.93, 0.9], [1, 1.7], [1.0, 1.95], [0.96, 2.05], [0.86, 2.06], [0.62, 1.85], [0.5, 1.2], [0.42, 0.62]].map(([a, b]) => new THREE.Vector2(a, b));
    const shell = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), k.mat(C.porcelain, 0.15));
    shell.scale.set((ox1 - ox0) / 2, r / 2.06, (oz1 - oz0) / 2);
    k.add(shell, (ox0 + ox1) / 2, 0, (oz0 + oz1) / 2);
    const seat = new THREE.Mesh(new THREE.TorusGeometry(1, 0.17, 12, 48), k.mat(C.mint, 0.3));
    seat.rotation.x = Math.PI / 2; seat.scale.set((ox1 - ox0) / 2 - 0.25, (oz1 - oz0) / 2 - 0.35, 1);
    k.add(seat, TOILET.center[0], r + 0.12, (oz0 + oz1) / 2);
    const lid = k.rbox(ox1 - ox0 - 0.3, (oz1 - oz0) * 0.85, 0.3, C.mint, 0.3); lid.rotation.x = -0.12;
    k.add(lid, TOILET.center[0], r + (oz1 - oz0) * 0.42, oz1 - 0.35);
    k.add(k.rbox(6.4, 0.5, 38 - oz1 + 0.3, C.porcelain, 0.2), TOILET.center[0], TOILET.tankTop + 0.2, (oz1 + 38) / 2);
    k.add(k.cyl(0.6, 0.25, chrome, 20), TOILET.center[0], TOILET.tankTop + 0.5, 36.8);
    // toilet-paper holder on the left wall
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 2.4, 24), k.mat(0xffffff, 0.9)); roll.rotation.z = Math.PI / 2;
    k.add(roll, -28.3, 7, 30); k.add(k.rbox(0.5, 0.5, 3.4, chrome, 0.2), -29.6, 8.6, 30);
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
  water.rotation.x = -Math.PI / 2; water.scale.set(1.75, 2.3, 1);
  k.add(water, TOILET.center[0], TOILET.waterY + 0.02, TOILET.center[1], false);
  const [px0, px1, pz0, pz1] = TOILET.pedal;
  k.add(k.cyl(1.1, 0.08, C.dark), (px0 + px1) / 2, 0.04, (pz0 + pz1) / 2, false);
  const pedal = k.add(k.cyl(0.85, 0.26, k.mat(C.red, 0.3, 0, 0x500008)), (px0 + px1) / 2, 0.16, (pz0 + pz1) / 2);

  // a chunky step stool up to the bowl
  for (let i = 1; i <= STOOL.n; i++) {
    const z1 = STOOL.z1 - (STOOL.n - i) * STOOL.tread;
    hidden(STOOL.x0, STOOL.x1, z1 - STOOL.tread, z1, i * STEP, 'plastic', -0.5);
    k.slabAt([STOOL.x0, STOOL.x1, z1 - STOOL.tread - 0.02, STOOL.z1], 0, i * STEP, i % 2 ? C.lilac : 0xd8cbff, 0.12);
  }

  // ---------------- floating vanity with a basin; slimes pass underneath
  {
    const [vx0, vx1, vz0, vz1] = VANITY, [sx0, sx1, sz0, sz1] = SINK.basin, t = SINK.topY, u = SINK.underY;
    hidden(vx0, sx0, vz0, vz1, t, 'counter', u); hidden(sx1, vx1, vz0, vz1, t, 'counter', u);
    hidden(sx0, sx1, vz0, sz0, t, 'counter', u); hidden(sx0, sx1, sz1, vz1, t, 'counter', u);
    hidden(sx0, sx1, sz0, sz1, SINK.floorY, 'porcelain', u);
    k.slab([...VANITY, 0.4], [...SINK.basin, 1.7], t - 0.6, t, C.white);
    const mid = SINK.floorY - 0.15, top = t - 0.6;
    const wood = k.mat(C.wood, 0.55);
    k.slabAt([vx0 + 0.1, vx1 - 0.1, vz0, vz1], u, mid, wood, 0.2);
    k.slabAt([vx0 + 0.1, sx0, vz0, vz1], mid, top, wood, 0.1); k.slabAt([sx1, vx1 - 0.1, vz0, vz1], mid, top, wood, 0.1);
    k.slabAt([sx0, sx1, vz0, sz0], mid, top, wood, 0.05); k.slabAt([sx0, sx1, sz1, vz1], mid, top, wood, 0.05);
    const prof = [[1, 0], [0.98, -0.22], [0.9, -0.55], [0.7, -0.84], [0.38, -0.98], [0, -1]].map(([a, b]) => new THREE.Vector2(a, b));
    const basin = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), new THREE.MeshStandardMaterial({ color: C.porcelain, roughness: 0.15, side: THREE.DoubleSide }));
    basin.scale.set((sx1 - sx0) / 2 + 0.05, t - 0.04 - SINK.floorY, (sz1 - sz0) / 2 + 0.05);
    k.add(basin, SINK.drain[0], t - 0.04, SINK.drain[1]);
    for (const [x0, x1] of [[vx0 + 0.3, sx0 - 0.1], [sx1 + 0.1, vx1 - 0.3]]) {
      k.add(k.rbox(x1 - x0, mid - u - 0.4, 0.15, C.woodDark, 0.06), (x0 + x1) / 2, (u + mid) / 2, vz0 - 0.03);
      k.add(k.rbox(2.4, 0.25, 0.25, chrome, 0.1), (x0 + x1) / 2, mid - 0.6, vz0 - 0.15);
    }
    k.add(k.cyl(0.18, 2.2, chrome), SINK.drain[0], t + 1.1, 37.4);
    const spout = k.cyl(0.14, 1.6, chrome); spout.rotation.x = Math.PI / 2; k.add(spout, SINK.drain[0], t + 2.1, 36.7);
    const pipe = k.cyl(0.5, 3, chrome); pipe.rotation.x = Math.PI / 2; k.add(pipe, SINK.outlet[0], 0.55, SINK.outlet[1] + 1.4);
    k.add(k.cyl(0.34, u - 0.5, chrome), SINK.outlet[0], (u + 0.5) / 2, SINK.outlet[1] + 2.8);
    // counter clutter (also collision: small obstacles on the perch)
    hidden(8, 9, 36, 37, t + 2.2, 'solid', 7); k.add(k.cyl(0.5, 2.2, C.pink, 18), 8.5, t + 1.1, 36.5); k.add(k.cyl(0.18, 0.8, C.white), 8.5, t + 2.5, 36.5);
    hidden(-5.5, -4.5, 36.2, 37.2, t + 1.3, 'solid', 7); k.add(k.cyl(0.5, 1.3, C.blue, 16, 0.42), -5, t + 0.65, 36.7);
    for (const [x, c] of [[-5.3, C.yellow], [-4.7, C.mint]] as const) { const b = k.cyl(0.08, 2.4, c, 6); b.rotation.z = (x + 5) * 0.4; k.add(b, x, t + 1.8, 36.7); }
    // round mirror + a little wall shelf with jars
    const mirror = new THREE.Mesh(new THREE.CircleGeometry(5.4, 48), new THREE.MeshStandardMaterial({ color: 0xd8eef8, roughness: 0.04, metalness: 0.6 }));
    mirror.rotation.y = Math.PI; k.add(mirror, 2, 17.5, 37.85, false);
    const frame = new THREE.Mesh(new THREE.TorusGeometry(5.5, 0.4, 12, 56), k.mat(C.wood, 0.45)); frame.rotation.y = Math.PI; k.add(frame, 2, 17.5, 37.8);
    k.add(k.rbox(5, 0.4, 2, C.white, 0.15), -11, 15, 37);
    k.add(k.cyl(0.6, 1.6, C.peach, 16), -12.4, 16, 37); k.add(k.cyl(0.5, 1.2, C.lilac, 16), -10.9, 15.8, 37); k.add(k.ball(0.7, C.mint, 14), -9.5, 15.9, 37);
  }

  // ---------------- walk-in shower in the back-right corner
  {
    box(...SHOWER.area, 0.06, 'wet', -0.5);
    box(15.85, 16.15, 25, 38, SHOWER.glassH, 'glass', -0.5);
    box(16, 22.5, 24.85, 25.15, SHOWER.glassH, 'glass', -0.5);
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xe6f6ff, roughness: 0.03, transmission: 0.9, thickness: 0.1, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
    const g1 = new THREE.Mesh(new THREE.PlaneGeometry(13, SHOWER.glassH), glass); g1.rotation.y = Math.PI / 2; g1.renderOrder = 2; k.add(g1, 16, SHOWER.glassH / 2, 31.5, false);
    const g2 = new THREE.Mesh(new THREE.PlaneGeometry(6.5, SHOWER.glassH), glass); g2.renderOrder = 2; k.add(g2, 19.25, SHOWER.glassH / 2, 25, false);
    for (const [x, z] of [[16, 25], [22.5, 25]]) k.add(k.cyl(0.14, SHOWER.glassH, chrome, 8), x, SHOWER.glassH / 2, z);
    k.add(k.rbox(0.3, 0.3, 13, chrome, 0.1), 16, SHOWER.glassH, 31.5);
    k.add(k.cyl(0.14, 22, chrome), 27, 11, 37.6);
    const head = k.cyl(1.8, 0.3, chrome, 32); k.add(head, 27, 22, 35.8);
    const arm = k.cyl(0.14, 2, chrome); arm.rotation.x = Math.PI / 2; k.add(arm, 27, 22.1, 36.8);
    // shower caddy with bottles
    k.add(k.rbox(5, 0.3, 1.6, chrome, 0.1), 20, 9, 37.1);
    k.add(k.cyl(0.6, 2.4, C.teal, 16), 18.6, 10.35, 37.1); k.add(k.cyl(0.55, 2, C.peach, 16), 20, 10.15, 37.1); k.add(k.cyl(0.5, 1.6, C.lilac, 16), 21.3, 9.95, 37.1);
    // rain: when it runs, the shower floor drains everything toward the plughole
    const rain = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.7, 0.05), new THREE.MeshBasicMaterial({ color: 0xa8dcff, transparent: true, opacity: 0 }), 90);
    rain.frustumCulled = false; k.group.add(rain);
    const drop = (any: boolean) => { const a = Math.random() * 6.28, r = Math.random() * 3; return { x: 27 + Math.cos(a) * r - 1.5, y: any ? Math.random() * 21 : 21.5, z: 34 + Math.sin(a) * r - 1 }; };
    const rp = Array.from({ length: 90 }, () => drop(true));
    let on = false, t = 5;
    k.updates.push((dt, live) => {
      t -= dt;
      if (t <= 0) { on = !on; t = on ? 6 : 7; if (on) k.events.push({ text: '🚿 샤워 물 콸콸! 배수구로 쓸려가요', who: null }); }
      if (!on) return;
      const [dx0, dz0] = SHOWER.drain;
      for (const s of live) {
        if (!inRect(s.com[0], s.com[2], SHOWER.area) || s.com[1] > 3) continue;
        const dx = dx0 - s.com[0], dz = dz0 - s.com[2], d = Math.hypot(dx, dz) || 1;
        for (let i = 0; i < N; i++) { const o = i * 3; s.v[o] += dx / d * 9 * dt; s.v[o + 2] += dz / d * 9 * dt; if (s.x[o + 1] > s.com[1]) s.v[o + 1] -= 8 * dt; }
      }
    });
    const m4 = new THREE.Matrix4();
    k.renders.push((dt) => {
      const rm = rain.material as THREE.MeshBasicMaterial;
      rm.opacity += ((on ? 0.6 : 0) - rm.opacity) * Math.min(1, dt * 5);
      rp.forEach((p, i) => { p.y -= 30 * dt; if (p.y < 0.1) { if (on && Math.random() < 0.2) k.burst(p.x, 0.15, p.z, 1, 0.8, 1.2, 0.06); rp[i] = drop(false); } m4.makeTranslation(p.x, p.y, p.z); rain.setMatrixAt(i, m4); });
      rain.instanceMatrix.needsUpdate = true;
    });
  }

  // ---------------- bathtub along the right wall: real water, foam to hide in, a rubber duck
  {
    const [ox0, ox1, oz0, oz1] = TUB.outer, [ix0, ix1, iz0, iz1] = TUB.inner, r = TUB.rimY;
    hidden(ox0, ix0, oz0, oz1, r, 'porcelain', -0.5); hidden(ix1, ox1, oz0, oz1, r, 'porcelain', -0.5);
    hidden(ix0, ix1, oz0, iz0, r, 'porcelain', -0.5); hidden(ix0, ix1, iz1, oz1, r, 'porcelain', -0.5);
    box(ix0, ix1, iz0, iz1, TUB.floorY, 'porcelain', -0.5, 0xe9f6fb);
    k.slab([ox0, ox1, oz0, oz1, 3], [ix0, ix1, iz0, iz1, 2.4], 0, r, C.white, 0.35);
    // clawfoot-ish feet and a pastel skirt band
    for (const [x, z] of [[ox0 + 1.2, oz0 + 1.2], [ox0 + 1.2, oz1 - 1.2]]) k.add(k.ball(0.8, chrome, 12), x, 0.3, z);
    k.add(k.rbox(0.2, 0.9, oz1 - oz0 - 4, C.mint, 0.1), ox0 - 0.02, 2.2, (oz0 + oz1) / 2);
    k.water({ rect: TUB.inner, surf: TUB.surf, color: 0x8fd6f5 });
    // faucet at the far end
    const tap = k.cyl(0.35, 3, chrome); tap.rotation.x = Math.PI / 2; k.add(tap, (ix0 + ix1) / 2, r + 1.5, iz1 - 0.3);
    k.add(k.cyl(0.5, 1.6, chrome), (ix0 + ix1) / 2, r + 0.8, oz1 - 0.8);
    for (const dx of [-1.8, 1.8]) { const kn = k.cyl(0.45, 0.5, dx < 0 ? C.red : C.blue, 12); k.add(kn, (ix0 + ix1) / 2 + dx, r + 0.3, oz1 - 0.8); }
    // towel ramp draped over the near end
    ramp(TUB_RAMP.x0, TUB_RAMP.x1, TUB_RAMP.z0, 0, TUB_RAMP.z1, r, 'towel', 0.6);
    {
      const len = Math.hypot(TUB_RAMP.z1 - TUB_RAMP.z0, r), ang = Math.atan2(r, TUB_RAMP.z1 - TUB_RAMP.z0);
      const tex = k.canvasTex(64, 64, (g) => { g.fillStyle = '#ffb3c9'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 10); g.fillRect(0, 40, 64, 6); });
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(1, 3);
      const towel = k.rbox(TUB_RAMP.x1 - TUB_RAMP.x0, 0.5, len, new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }), 0.2);
      towel.rotation.x = -ang; k.add(towel, (TUB_RAMP.x0 + TUB_RAMP.x1) / 2, r / 2 - 0.1, (TUB_RAMP.z0 + TUB_RAMP.z1) / 2);
      const over = k.rbox(TUB_RAMP.x1 - TUB_RAMP.x0, 2.4, 0.4, new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }), 0.15); k.add(over, (TUB_RAMP.x0 + TUB_RAMP.x1) / 2, r - 1, iz0 + 0.2);
    }
    // foam islands: hide in them
    const foam = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 9), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }), 90);
    foam.castShadow = true;
    const fp: { x: number; z: number; r: number; ph: number; y: number }[] = [];
    for (const [fx, fz, fr] of FOAM) {
      k.hide({ x: fx, z: fz, r: fr, y0: TUB.floorY - 1, y1: TUB.surf + 3 });
      for (let i = 0; i < 28; i++) {
        const a = Math.random() * 6.28, d = Math.sqrt(Math.random()) * fr;
        fp.push({ x: fx + Math.cos(a) * d, z: fz + Math.sin(a) * d, r: 0.7 + Math.random() * 0.9 * (1 - d / fr * 0.5), ph: Math.random() * 6.28, y: TUB.surf + (1 - d / fr) * 1.4 });
      }
    }
    foam.count = fp.length;
    k.group.add(foam);
    const m4 = new THREE.Matrix4();
    k.renders.push(() => {
      fp.forEach((f, i) => { const rr = f.r * (1 + 0.07 * Math.sin(k.time * 1.4 + f.ph)); m4.makeScale(rr, rr * 0.8, rr).setPosition(f.x, f.y, f.z); foam.setMatrixAt(i, m4); });
      foam.instanceMatrix.needsUpdate = true;
    });
    k.roamer({ area: [ix0 + 0.4, ix1 - 0.4, iz0 + 0.4, iz1 - 0.4], r: 2.2, h: 2.4, y: TUB.surf - 0.7, speed: 1.4, push: 26, mesh: makeDuck(k), bob: 0.15 });
    // foam bubbles float up onto the vanity counter
    k.bubbleField({ spawns: FOAM.flatMap(([x, z, r]) => [[x, TUB.surf + 1.1, z], [x + r * 0.5, TUB.surf + 1.1, z - r * 0.4], [x - r * 0.5, TUB.surf + 1.1, z + r * 0.4]] as [number, number, number][]), targets: [[-4, SINK.topY, 35.6], [6.6, SINK.topY, 35.2]], every: 2.4, r: 2.1, maxMass: 2.2, max: 4, text: '🫧 비눗방울 안에 쏙! 세면대까지 둥둥' });
  }

  // ---------------- the sponge: soaks you up; push to get squeezed out like a jet
  {
    const [sx0, sx1, sz0, sz1] = SPONGE.rect, top = SPONGE.top;
    const cx = (sx0 + sx1) / 2, cz = (sz0 + sz1) / 2;
    hidden(sx0, sx1, sz0, sz1, top, 'towel', -0.5);
    const tex = k.canvasTex(128, 128, (g) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(150,110,20,${0.15 + Math.random() * 0.35})`; g.beginPath(); g.ellipse(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 3.5, 1 + Math.random() * 2.5, Math.random() * 3, 0, 7); g.fill(); }
    });
    const spongeMat = new THREE.MeshStandardMaterial({ map: tex, color: C.yellow, roughness: 1 });
    const g = new THREE.Group();
    const body = k.rbox(sx1 - sx0, top - 0.6, sz1 - sz0, spongeMat, 0.7); body.position.y = (top - 0.6) / 2;
    const scrub = k.rbox(sx1 - sx0, 0.6, sz1 - sz0, k.mat(0x3fbf74, 0.95), 0.25); scrub.position.y = top - 0.3;
    g.add(body, scrub);
    k.add(g, cx, 0, cz);
    const spot: HoldSpot = {
      x: cx, y: top * 0.5, z: cz, charge: 0.35, maxT: 14, inDur: 0.45,
      text: '🧽 스펀지에 쏙 흡수됨! (밀면 짜져서 튀어나가요)', outText: '💦 뿌직! 스펀지에서 발사!',
      exit: (dx, dz) => exitAt(cx + dx * 8, cz + dz * 7, top * 0.6, dx * 10, 13, dz * 10, cx + dx * ((sx1 - sx0) / 2 + 0.6), cz + dz * ((sz1 - sz0) / 2 + 0.6)),
    };
    k.updates.push((_dt, live) => {
      for (const s of live) {
        if (k.cool.has(s) || !inRect(s.com[0], s.com[2], SPONGE.rect, s.radius * 0.9 + 0.3) || s.com[1] > top + s.radius * 1.4) continue;
        k.hold(s, spot);
        k.burst(s.com[0], top, s.com[2], 10, 2, 2.5, 0.12);
      }
    });
    const eyes = [makeEyes(k), makeEyes(k), makeEyes(k)];
    for (const e of eyes) k.group.add(e);
    const base = new THREE.Color(C.yellow), tint = new THREE.Color();
    let squash = 0, soak = 0;
    k.renders.push((dt) => {
      const inside = k.heldAt(spot);
      const charge = inside.reduce((m, [, h]) => Math.max(m, h.charge / 0.35), 0);
      squash += (Math.min(1, charge) - squash) * Math.min(1, dt * 12);
      soak += ((inside.length ? 1 : 0) - soak) * Math.min(1, dt * 3);
      if (inside.length) tint.setHex(inside[0][0].color);
      spongeMat.color.copy(base).lerp(tint, 0.55 * soak);
      const breathe = inside.length ? Math.sin(k.time * 5) * 0.03 : 0;
      g.scale.set(1 + 0.12 * squash, 1 - 0.38 * squash + breathe, 1 + 0.12 * squash);
      eyes.forEach((e, i) => {
        const h = inside[i];
        e.visible = !!h;
        if (!h) return;
        const sc = 0.9 + 0.3 * Math.min(2, h[0].scale);
        e.scale.setScalar(sc * (1 + 0.15 * Math.sin(k.time * 7 + i)));
        e.position.set(cx + (i - (inside.length - 1) / 2) * 2.6, (top) * g.scale.y + 0.25, sz0 + 1.2);
        e.rotation.set(0.35 + Math.sin(k.time * 2 + i) * 0.1, Math.PI + Math.sin(k.time * 1.3 + i) * 0.3, 0, 'YXZ');
      });
    });
  }

  // ---------------- the cola bottle lying on its side: crawl in, push to shake it, blast out the neck
  {
    const { x0, x1, neck, mouth, z, r, y, neckR } = BOTTLE;
    hidden(x0, x1, z - r, z + r, y + r, 'solid', -0.5);
    hidden(x1, neck, z - r * 0.7, z + r * 0.7, y + r * 0.7, 'solid', -0.5);
    const bottle = new THREE.Group();
    const pet = new THREE.MeshPhysicalMaterial({ color: 0xc9f2d6, roughness: 0.05, transmission: 0.92, thickness: 0.4, ior: 1.4, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    const prof: THREE.Vector2[] = [];
    // revolve along +y, then lay it down along +x: bottom at 0, mouth at the top
    const L = mouth - x0, bodyL = x1 - x0;
    for (const [rr, hh] of [[0.0, 0], [0.75, 0.02], [0.95, 0.1], [1, 0.4], [1, bodyL - 0.6], [0.95, bodyL], [0.7, bodyL + 1.6], [neckR / r, neck - x0], [neckR / r, L - 0.4], [neckR / r + 0.12, L - 0.3], [neckR / r + 0.12, L], [neckR / r - 0.05, L]] as [number, number][]) prof.push(new THREE.Vector2(rr * r, hh));
    const shell = new THREE.Mesh(new THREE.LatheGeometry(prof, 36), pet); shell.renderOrder = 2;
    const cola = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.94, r * 0.94, bodyL - 0.4, 32), new THREE.MeshPhysicalMaterial({ color: 0x5a2a12, roughness: 0.1, transmission: 0.3, thickness: 2, transparent: true, opacity: 0.85 }));
    // half full: squashed toward local +x, which is down once the bottle is laid on its side
    cola.position.set(r * 0.42, bodyL / 2, 0); cola.scale.set(0.55, 1, 1);
    const label = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.01, r * 1.01, 4, 36, 1, true), k.mat(C.red, 0.5));
    label.position.y = bodyL * 0.55;
    const capRing = k.cyl(neckR + 0.15, 0.3, C.white, 20); capRing.position.y = L - 1.2;
    const inner = new THREE.Group(); inner.add(shell, cola, label, capRing);
    inner.rotation.z = -Math.PI / 2; // +y -> +x
    bottle.add(inner);
    // the slime inside: a coloured blob seen through the plastic, with its eyes
    const blob = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.1, transmission: 0.3, thickness: 1, clearcoat: 1 }));
    blob.visible = false;
    const eyes = makeEyes(k);
    k.add(bottle, x0, y, z);
    bottle.add(blob, eyes);
    // cap knocked off, and a puddle of spilled cola in front of the mouth (sticky)
    k.add(k.cyl(neckR + 0.2, 1, C.red, 20), mouth + 6, 0.5, z + 5);
    hidden(mouth, mouth + 8, z - 3.5, z + 3, 0.04, 'mat', -0.5);
    spill(k, mouth, mouth + 8, z - 3.5, z + 3, 'rgba(110,52,18,.88)', 0.05, 3);
    const spot: HoldSpot = {
      x: (x0 + x1) / 2, y, z, charge: 0.9, maxT: 15, inDur: 0.5,
      text: '🥤 콜라병 속에 숨었다! (밀어서 흔들면 펑!)', outText: '💥 콜라 폭발! 슈웅~',
      exit: () => exitAt(mouth + 10, z, y, 17, 7, 0, mouth + 0.4, z),
    };
    k.updates.push((_dt, live) => {
      for (const s of live) {
        if (k.cool.has(s) || Math.hypot(s.com[0] - mouth, s.com[2] - z) > 2.4 + s.radius * 0.3 || s.com[1] > y + 1.5) continue;
        if (s.targetMass > 2.5) { k.cool.set(s, 2); k.events.push({ text: '🥤 너무 커서 병에 안 들어가요', who: s }); continue; }
        k.hold(s, spot);
      }
    });
    let shake = 0;
    const bodyCol = new THREE.Color();
    k.renders.push((dt) => {
      let who: Slime | null = null, charge = 0;
      for (const [s, h] of k.heldAt(spot)) { who = s; charge = Math.max(charge, h.charge / 0.9); }
      shake += (charge - shake) * Math.min(1, dt * 10);
      bottle.rotation.x = shake * Math.sin(k.time * 40) * 0.06;
      bottle.position.y = y + shake * Math.abs(Math.sin(k.time * 33)) * 0.3;
      blob.visible = eyes.visible = !!who;
      if (who) {
        bodyCol.setHex(who.color);
        (blob.material as THREE.MeshPhysicalMaterial).color.copy(bodyCol);
        const sc = 1.3 + 0.5 * Math.min(2, who.scale);
        blob.scale.set(sc * 1.5, sc * 0.75, sc);
        blob.position.set((x1 - x0) * 0.45 + Math.sin(k.time * 2) * 0.6, -r + sc * 0.75 + 0.3, 0);
        eyes.position.set((x1 - x0) * 0.45, -r + sc * 1.3 + 0.4, -sc * 0.6);
        eyes.rotation.set(0, Math.PI + Math.sin(k.time * 1.5) * 0.4, 0);
        eyes.scale.setScalar(0.9);
      }
      if (charge > 0.2 && Math.random() < charge * 0.5) k.burst(mouth, y + 0.3, z, 1, 1.5, 2, 0.1, 8);
    });
  }

  // ---------------- shampoo bottle knocked over: a pearly slick lane across the front
  {
    hidden(-14, 8, -30, -26.6, 0.04, 'soap', -0.5);
    for (let i = 0; i < 4; i++) spill(k, -14 + i * 5.5, -8.5 + i * 5.5, -30.3, -26.3, 'rgba(232,200,255,.8)', 0.03, 7 + i);
    const sh = new THREE.Group();
    const bodyM = k.mat(C.lilac, 0.25);
    const b = k.rbox(6, 3, 3.2, bodyM, 1.2); sh.add(b);
    const cap = k.cyl(0.9, 1.4, C.white, 16); cap.rotation.z = Math.PI / 2; cap.position.x = -3.6; sh.add(cap);
    const nozzle = k.cyl(0.35, 1, C.white, 10); nozzle.rotation.z = Math.PI / 2; nozzle.position.set(-4.6, 0.3, 0); sh.add(nozzle);
    const lab = k.rbox(3, 2, 3.3, C.white, 0.4); lab.position.x = 0.6; sh.add(lab);
    k.add(sh, 12, 1.5, -28.3);
    hidden(9, 15, -29.9, -26.7, 3, 'solid', -0.5);
    for (let i = 0; i < 6; i++) k.add(k.ball(0.35 + Math.random() * 0.3, k.mat(0xffffff, 0.1)), -12 + i * 3.6, 0.15, -28.3 + Math.sin(i) * 1.2, false);
  }

  // ---------------- open shelf on the left wall, the bubble machine aims at its top
  {
    box(...SHELF, SHELF_TOP, 'wood', -0.5, C.wood);
    const [x0, x1, z0, z1] = SHELF;
    for (const y of [4, 8]) k.add(k.rbox(x1 - x0 + 0.1, 0.25, z1 - z0 + 0.1, C.woodDark, 0.08), (x0 + x1) / 2, y, (z0 + z1) / 2);
    // rolled towels on the shelf top, baskets in the cubbies
    for (let i = 0; i < 3; i++) { const t = k.cyl(1.1, 3.2, [C.pink, C.sky, C.cream][i], 18); t.rotation.x = Math.PI / 2; k.add(t, -28, SHELF_TOP + 1.1, z0 + 1.5 + i * 2.4); }
    hidden(-29.5, -26.5, z0 + 0.4, z0 + 7.6, SHELF_TOP + 2.2, 'solid', SHELF_TOP);
    PERCHES.push([-27, z0 + 9.8]);
    // the toy bubble machine on the floor
    const m = new THREE.Group();
    const bodyM = k.mat(C.sky, 0.3);
    const base = k.rbox(4, 2.4, 3.4, bodyM, 0.8); base.position.y = 1.2; m.add(base);
    const fan = k.cyl(1.2, 0.4, C.white, 20); fan.rotation.x = Math.PI / 2; fan.position.set(0, 1.6, 1.8); m.add(fan);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.15, 8, 24), k.mat(C.pink, 0.3)); ring.position.set(0, 1.6, 2.05); m.add(ring);
    for (const x of [-1.1, 1.1]) { const e = k.ball(0.35, 0x111111, 10); e.position.set(x, 2.6, 1.2); m.add(e); }
    const aim = Math.atan2(-27 - MACHINE[0], 2 - MACHINE[1]);
    m.rotation.y = aim;
    k.add(m, MACHINE[0], 0, MACHINE[1]);
    hidden(MACHINE[0] - 2, MACHINE[0] + 2, MACHINE[1] - 1.7, MACHINE[1] + 1.7, 2.4, 'plastic', -0.5);
    k.bubbleField({ spawns: [[MACHINE[0] + Math.sin(aim) * 3, 1.7, MACHINE[1] + Math.cos(aim) * 3]], targets: [[-27.2, SHELF_TOP, 1.6], [-26, SHELF_TOP, 2.4]], every: 2.6, r: 2, maxMass: 2.2, max: 4, text: '🫧 비눗방울 안에 쏙! 선반까지 둥둥' });
  }

  // ---------------- toothpaste tube on the floor: squeeze it, food squirts out
  {
    box(...PASTE.rect, PASTE.top, 'solid', -0.5);
    const [tx0, tx1, tz0, tz1] = PASTE.rect, h = PASTE.top;
    const tube = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1, tx1 - tx0 - 3.4, 6, 20), k.mat(0xffffff, 0.3));
    body.rotation.z = Math.PI / 2; body.scale.set(h / 2, 1, (tz1 - tz0) / 2); body.position.x = 0.4;
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(1.01, 1.01, 2.2, 20, 1, true), k.mat(C.blue, 0.35));
    stripe.rotation.z = Math.PI / 2; stripe.scale.set(h / 2, 1, (tz1 - tz0) / 2); stripe.position.x = 0.4;
    const cap = k.cyl(0.55, 1, C.blue, 16); cap.rotation.z = Math.PI / 2; cap.position.x = (tx1 - tx0) / 2 - 0.5;
    tube.add(body, stripe, cap);
    k.add(tube, (tx0 + tx1) / 2, h / 2, (tz0 + tz1) / 2);
    k.dispenser({ rect: PASTE.rect, top: PASTE.top, nozzle: PASTE.nozzle, dx: 1, dz: 0, n: 6, cool: 6, text: '🪥 치약 쭈욱! 먹이 등장', mesh: tube });
  }

  // ---------------- bath mat, laundry basket, plant, trash
  box(-7, 7, -21, -14, 0.14, 'mat', -0.5);
  {
    hidden(-29, -23, 12, 18, 5, 'towel', -0.5);
    const bk = k.cyl(3, 5, k.mat(0xd8b07a, 0.9), 24, 2.6); k.add(bk, -26, 2.5, 15);
    for (let i = 0; i < 4; i++) k.add(k.ball(1.4, [C.sky, C.pink, C.white, C.mint][i], 12), -26 + Math.cos(i * 1.7) * 1.2, 5 + (i % 2) * 0.4, 15 + Math.sin(i * 1.7) * 1.2);
    hidden(12.4, 15.2, 34.2, 37.6, 5, 'solid', -0.5);
    k.add(k.cyl(1.5, 4, C.peach, 20, 1.2), 13.8, 2, 35.9);
    for (let i = 0; i < 6; i++) { const l = k.ball(1.3, 0x5cc27a, 10); l.scale.set(0.6, 1.6, 0.6); l.rotation.z = (i - 2.5) * 0.35; k.add(l, 13.8 + (i - 2.5) * 0.5, 6, 35.9 + Math.sin(i * 2) * 0.6); }
    hidden(-29, -25, -36, -32, 4, 'solid', -0.5);
    k.add(k.cyl(2, 4, C.mint, 20, 1.7), -27, 2, -34); k.add(k.cyl(2.1, 0.3, C.white, 20), -27, 4.1, -34);
  }

  // ---------------- toilet flush: pedal (or landing in the bowl) swirls it, then out of the floor drain like a geyser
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
            k.ride(s, tcx, TOILET.waterY, tcz, exitAt(DRAIN[0], DRAIN[1], 0.3, 0, 17, 0), 0.85, 0.7, 1.1);
            k.events.push({ text: '🌀 변기에 휩쓸림 → 바닥 배수구 분수!', who: s });
          }
          k.burst(tcx, TOILET.waterY + 0.2, tcz, 16, 2, 3);
          state = 'cool'; t = 1.5;
        }
      } else if (state === 'cool' && t <= 0) state = 'idle';
    });
    k.renders.push((dt) => {
      waterTex.rotation += dt * (state === 'swirl' ? 6 + 6 * (1 - t / 1.4) : state === 'armed' ? 2 : 0.15);
      pedal.position.y = state === 'idle' ? 0.16 : 0.06;
    });
  }

  // ---------------- pipes: shower drain -> sink basin -> under-sink pipe; floor drain -> tub faucet
  k.hole({ x: SHOWER.drain[0], z: SHOWER.drain[1], y: 0.06, r: 1.3, text: '🚿 배수구 → 세면대로 슝!', exit: exitAt(SINK.drain[0], SINK.drain[1], SINK.floorY + 0.1, 0, 8, -1.6) });
  k.hole({ x: SINK.drain[0], z: SINK.drain[1], y: SINK.floorY, r: 0.9, inDur: 0.5, pipeDur: 0.65, text: '🚰 세면대 배수구로 쏙!', exit: exitAt(SINK.outlet[0], SINK.outlet[1] - 1.4, 0.55, 0, 2, -7, SINK.outlet[0], SINK.outlet[1] - 0.2) });
  k.hole({ x: DRAIN[0], z: DRAIN[1], y: 0, r: 1.3, text: '🕳️ 하수구 → 욕조 수도꼭지로!', exit: exitAt((TUB.inner[0] + TUB.inner[1]) / 2, TUB.inner[3] - 3, TUB.rimY + 1.5, 0, 3, -6, (TUB.inner[0] + TUB.inner[1]) / 2, TUB.inner[3] - 0.6) });

  SPAWNS.push([0, 13], [-8, -4], [8, -6], [-16, 2], [3, -18], [10, 18], [-5, -10], [-14, 22], [8, 28], [-2, -34], [-18, -22], [12, -22], [-10, 30], [-20, 10]);
  PERCHES.push([-5, 34.5], [9, 34.5], [-24.6, 32.6], [-21.4, 32.6]);
}

export function makeDuck(k: Kit) {
  const g = new THREE.Group();
  const yellow = k.mat(0xffd23f, 0.3);
  const s = 1.6;
  const body = k.ball(1, yellow); body.scale.set(1.1 * s, 0.75 * s, 1.4 * s); body.position.y = 0.6 * s; g.add(body);
  const tail = k.ball(0.45 * s, yellow); tail.position.set(0, 1.0 * s, -1.2 * s); tail.scale.set(1, 0.8, 1.2); g.add(tail);
  const head = k.ball(0.6 * s, yellow); head.position.set(0, 1.5 * s, 0.8 * s); g.add(head);
  const beak = k.ball(0.28 * s, k.mat(0xff8a1f, 0.3)); beak.scale.set(1.2, 0.5, 1.3); beak.position.set(0, 1.38 * s, 1.4 * s); g.add(beak);
  for (const x of [-0.25, 0.25]) { const e = k.ball(0.09 * s, 0x111111, 8); e.position.set(x * s, 1.65 * s, 1.3 * s); g.add(e); }
  for (const x of [-0.42, 0.42]) { const c = k.ball(0.12 * s, k.mat(0xff9db5, 0.6), 8); c.scale.set(1, 0.6, 0.4); c.position.set(x * s, 1.45 * s, 1.18 * s); g.add(c); }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
  return g;
}

export const bathroom: MapDef = {
  id: 'bath', name: '화장실', emoji: '🛁', desc: '스펀지·콜라병에 숨고, 비눗방울 타고, 욕조에서 헤엄치기',
  sky: 0xe9e2d6,
  palette: {
    floor: { color: 0xfbf8f3, color2: 0xe6ded2, pattern: 'grid', rep: 6, rough: 0.35 },
    wall: { color: 0xfff6ea, rough: 0.9 },
    wet: { color: 0xeef6fa, color2: 0xcfe2ec, pattern: 'grid', rep: 2, rough: 0.12 },
    soap: { color: 0xffd8e8, rough: 0.08 },
    mat: { color: 0x9adbc9, color2: 0x86d0bc, pattern: 'stripes', rep: 1.6, rough: 1 },
    towel: { color: 0xffe3cf, color2: 0xffd5b8, pattern: 'stripes', rep: 2, rough: 1 },
    porcelain: { color: 0xffffff, rough: 0.15 },
    wood: { color: 0xeac39a, color2: 0xdcae80, pattern: 'planks', rep: 5 },
    under: 0xd9b58c,
  },
  build,
};
