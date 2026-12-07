import * as THREE from 'three';
import { TEXTURES, loadTex, loadModel, type ModelName, type TexSet } from './assets';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/** What a surface is made of: drives friction and look. */
export type Surface = 'tile' | 'wet' | 'mat' | 'porcelain' | 'water' | 'soap' | 'wood' | 'towel' | 'marble' | 'solid' | 'glass' | 'scale' | 'wicker' | 'wall';
const FRICTION: Record<Surface, number> = {
  tile: 0.9, wet: 0.22, mat: 1.5, porcelain: 0.55, water: 0.35, soap: 0.12, wood: 0.85, towel: 1.35, marble: 0.75, solid: 0.6, glass: 0.5, scale: 0.7, wicker: 1.3, wall: 1,
};

/** Solid block, optionally tilted around the X axis (ramps run along +z, downhill when a > 0). */
export interface Block {
  cx: number; cy: number; cz: number;
  hx: number; hy: number; hz: number;
  a: number; ca: number; sa: number;
  surf: Surface;
  fric: number;
  /** false: collision only, drawn by a dedicated mesh. */
  vis?: boolean;
}

export interface Contact { nx: number; ny: number; nz: number; depth: number; hit: boolean; fric: number; side: boolean; sideWall: boolean }

const blocks: Block[] = [];

function box(x0: number, x1: number, z0: number, z1: number, top: number, surf: Surface, bottom = -3) {
  const hy = (top - bottom) / 2;
  blocks.push({ cx: (x0 + x1) / 2, cy: bottom + hy, cz: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy, hz: (z1 - z0) / 2, a: 0, ca: 1, sa: 0, surf, fric: FRICTION[surf] });
}

/** The block just added is drawn elsewhere (smooth fixture or a model). */
function hide() { blocks[blocks.length - 1].vis = false; }

/** Decorative models: placement only, collision is added next to each with box(). */
export interface PropPlace { name: ModelName; x: number; y: number; z: number; s: number; ry: number }
export const PROPS: PropPlace[] = [];
const prop = (name: ModelName, x: number, y: number, z: number, s: number, ry = 0) => PROPS.push({ name, x, y, z, s, ry });

/** Thin tilted slab whose top surface goes from (z0, y0) to (z1, y1). */
function ramp(x0: number, x1: number, z0: number, y0: number, z1: number, y1: number, surf: Surface, thick = 0.6) {
  const dz = z1 - z0, dy = y0 - y1;
  const a = Math.atan2(dy, dz);
  const ca = Math.cos(a), sa = Math.sin(a);
  const hz = Math.hypot(dz, dy) / 2 + 0.05;
  const hy = thick / 2;
  const tz = (z0 + z1) / 2, ty = (y0 + y1) / 2;
  blocks.push({ cx: (x0 + x1) / 2, cy: ty - hy * ca, cz: tz - hy * sa, hx: (x1 - x0) / 2, hy, hz, a, ca, sa, surf, fric: FRICTION[surf] });
}

// ---------------------------------------------------------------- the bathroom
// y up; the camera sits at -z looking toward +z. Slimes are tiny: a toilet is a building.

/** Inner room bounds (hard limit for every node). */
export const ROOM = { x: 20, z: 26, y: 16 };

/** Gimmick anchors, shared with gimmicks.ts. Rects are [x0, x1, z0, z1]. */
export const TOILET = { center: [-12, 19.5] as const, bowl: [-13.6, -10.4, 17, 22] as const, waterY: 0.6, rimY: 2, pedal: [-7.9, -5.7, 22, 24.2] as const };
export const SINK = { basin: [11, 15, 20, 24] as const, floorY: 2.3, drain: [13, 22] as const, outlet: [13, 17.1] as const };
export const TUB = { inner: [7.6, 18.4, -24.4, -13.6] as const, floorY: 0.45, rimY: 2.4 };
export const SHOWER = { area: [-20, -8, -26, -14] as const, drain: [-14, -20] as const, head: [-19.4, -24.5] as const };
export const FLOOR_DRAIN = SHOWER.drain;
export const DRYER = { at: [18.2, -4] as const, zone: [-6, 16.1, -6.2, -1.8] as const, dir: -1 };
export const TP_ROLL = { x0: -3, x1: 1, z: 14.8, r: 0.8 };
export const TRASH = { x: -17.4, z: -10.4, r: 1.4, h: 4.5 };
export const PUMP = { x: 18.2, z: 24.4, r: 0.7, h: 2.3 };   // soap pump on the vanity (h above the counter)
export const CUP = { x: 8.4, z: 24.6, r: 0.65, h: 1.8 };

// floor accents first: on ties the first block wins the floor contact
box(-20, -8, -26, -14, 0.02, 'wet', -0.5);           // shower floor: slick
box(-2, 4, -2, 2, 0.02, 'wet', -0.5);                // puddles
box(9, 14, 8, 11, 0.02, 'wet', -0.5);
box(-2, 6, -12.5, -7, 0.08, 'mat', -0.5);            // bath mat: grippy
box(-6.3, -4.5, -6.5, -2.5, 0.35, 'towel', -0.5);   // slippers
box(-3.8, -2, -6.8, -2.8, 0.35, 'towel', -0.5);
box(-4, 1.5, 4, 8.5, 0.5, 'scale', -0.5);            // bathroom scale
box(-20, 20, -26, 26, 0, 'tile');

// toilet: tank against the back wall, hollow bowl with a water floor (a trap for small slimes)
box(-15, -9, 23.5, 26, 6, 'porcelain');
box(-15, -13.6, 15.5, 23.5, TOILET.rimY, 'solid');
box(-10.4, -9, 15.5, 23.5, TOILET.rimY, 'solid');
box(-13.6, -10.4, 15.5, 17, TOILET.rimY, 'solid');
box(-13.6, -10.4, 22, 23.5, TOILET.rimY, 'solid');
box(-13.6, -10.4, 17, 22, TOILET.waterY, 'solid');
box(-8.6, -6, 17.5, 21, 1, 'wood');                  // step stool up to the rim
box(-18.4, -16.4, 16, 18, 3.6, 'solid');             // toilet brush holder

// vanity: marble counter with a sunken basin; a towel hangs down to the floor as a ramp
box(6, 11, 18, 26, 3.4, 'marble'); hide();
box(15, 20, 18, 26, 3.4, 'marble'); hide();
box(11, 15, 18, 20, 3.4, 'marble'); hide();
box(11, 15, 24, 26, 3.4, 'marble'); hide();
box(11, 15, 20, 24, SINK.floorY, 'porcelain'); hide();
ramp(6.2, 8.8, 6, 0, 18, 3.4, 'towel', 1.2);
box(PUMP.x - PUMP.r, PUMP.x + PUMP.r, PUMP.z - PUMP.r, PUMP.z + PUMP.r, 3.4 + PUMP.h, 'solid', 3);
box(CUP.x - CUP.r, CUP.x + CUP.r, CUP.z - CUP.r, CUP.z + CUP.r, 3.4 + CUP.h, 'solid', 3);

// bathtub with soapy foam inside; a wooden step to get in
box(6, 7.6, -26, -12, TUB.rimY, 'porcelain'); hide();
box(18.4, 20, -26, -12, TUB.rimY, 'porcelain'); hide();
box(7.6, 18.4, -26, -24.4, TUB.rimY, 'porcelain'); hide();
box(7.6, 18.4, -13.6, -12, TUB.rimY, 'porcelain'); hide();
box(7.6, 18.4, -24.4, -13.6, TUB.floorY, 'soap');
box(3.5, 6, -20, -16.5, 1.2, 'wood');

// shower booth: glass on the two open sides, with a door gap
box(-8.15, -7.85, -26, -18, 7, 'glass', -0.5);
box(-20, -12, -14.15, -13.85, 7, 'glass', -0.5);

// clutter
box(-1, 2, -18.5, -17, 0.45, 'soap', -0.5);         // a dropped bar of soap
box(TP_ROLL.x0, TP_ROLL.x1, TP_ROLL.z - 0.75, TP_ROLL.z + 0.75, TP_ROLL.r * 2, 'solid', -0.5); // toilet roll on its side
box(TRASH.x - TRASH.r, TRASH.x + TRASH.r, TRASH.z - TRASH.r, TRASH.z + TRASH.r, TRASH.h, 'solid', -0.5);
box(15, 19.6, 1.5, 7.5, 3, 'wicker', -0.5); hide();  // laundry basket (model)
box(16.2, 19.6, DRYER.at[1] - 0.9, DRYER.at[1] + 0.9, 1.6, 'solid', -0.5); // hair dryer body (drawn in gimmicks.ts)

// furniture and decor (Poly Haven models)
prop('mirror', 13, 4.2, 25.85, 11, Math.PI);
prop('shelf', -1.5, 0, 24.6, 5.6, Math.PI);
box(-4.7, 1.7, 23.2, 26, 10.5, 'solid', -0.5);
prop('sideboard', -18.7, 0, 9, 5, Math.PI / 2);
box(-20, -17.4, 2.9, 15.1, 3.4, 'solid', -0.5);
prop('brassVase', -18.7, 3.4, 5, 6);
box(-19.4, -18, 4.3, 5.7, 7.4, 'solid', 3);
prop('ceramicVase', -18.7, 3.4, 12.8, 7);
box(-19.4, -18, 12.1, 13.5, 6.1, 'solid', 3);
prop('plant1', -17.6, 0, 23.6, 6.5);
box(-19.4, -15.8, 21.8, 25.4, 3, 'solid', -0.5);
prop('plant2', 17.4, 0, -8.8, 5.5);
box(15.8, 19, -10.4, -7.2, 2.4, 'solid', -0.5);
prop('plunger', -17.4, 0, 19.9, 7, 0.4);
box(-18, -16.8, 19.3, 20.5, 1, 'solid', -0.5);
prop('basket', 17.3, 0, 4.5, 12, Math.PI / 2);

// walls (the camera-side one is a low skirting so it doesn't hide the floor)
box(-20.6, -20, -26.6, 26.6, 12, 'wall');
box(20, 20.6, -26.6, 26.6, 12, 'wall');
box(-20.6, 20.6, -26.6, -26, 1.2, 'wall');
box(-20.6, 20.6, 26, 26.6, 22, 'wall');

export const ARENA_BLOCKS: readonly Block[] = blocks;
export const FALL_Y = -5;
export const SPAWNS: [number, number][] = [[0, 10], [-6, 4], [10, -8], [-12, 2], [2, -10], [12, 4], [-4, -10], [10, 12], [-14, 10], [0, -22]];

/** Push sphere (p[o..o+2], radius r) out of all blocks. Writes the most floor-like contact into out. */
export function collideSphere(p: Float32Array, o: number, r: number, out: Contact): void {
  out.hit = false; out.ny = -2; out.depth = 0; out.fric = 1; out.side = false; out.sideWall = false;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const dx = p[o] - b.cx, dy = p[o + 1] - b.cy, dz = p[o + 2] - b.cz;
    const lx = dx, ly = dy * b.ca + dz * b.sa, lz = -dy * b.sa + dz * b.ca;
    if (Math.abs(lx) > b.hx + r || Math.abs(ly) > b.hy + r || Math.abs(lz) > b.hz + r) continue;
    const qx = Math.max(-b.hx, Math.min(b.hx, lx));
    const qy = Math.max(-b.hy, Math.min(b.hy, ly));
    const qz = Math.max(-b.hz, Math.min(b.hz, lz));
    let ex = lx - qx, ey = ly - qy, ez = lz - qz;
    const d2 = ex * ex + ey * ey + ez * ez;
    if (d2 > r * r) continue;
    let depth: number;
    if (d2 > 1e-10) {
      const d = Math.sqrt(d2);
      ex /= d; ey /= d; ez /= d; depth = r - d;
    } else {
      const px = b.hx - Math.abs(lx), py = b.hy - Math.abs(ly), pz = b.hz - Math.abs(lz);
      ex = ey = ez = 0;
      if (py <= px && py <= pz) { ey = Math.sign(ly) || 1; depth = py + r; }
      else if (px <= pz) { ex = Math.sign(lx) || 1; depth = px + r; }
      else { ez = Math.sign(lz) || 1; depth = pz + r; }
    }
    const wx = ex, wy = ey * b.ca - ez * b.sa, wz = ey * b.sa + ez * b.ca;
    p[o] += wx * depth; p[o + 1] += wy * depth; p[o + 2] += wz * depth;
    if (Math.abs(wy) < 0.5) { out.side = true; if (b.surf === 'wall') out.sideWall = true; }
    if (!out.hit || wy > out.ny) { out.nx = wx; out.ny = wy; out.nz = wz; out.depth = depth; out.hit = true; out.fric = b.fric; }
  }
}

/** Highest walkable top surface at (x, z) that is not above yMax. -Infinity over the void. */
export function groundBelow(x: number, z: number, yMax = 1e9): number {
  let best = -Infinity;
  for (const b of blocks) {
    if (Math.abs(x - b.cx) > b.hx) continue;
    const lz = (z - b.cz - b.hy * b.sa) / b.ca;
    if (Math.abs(lz) > b.hz) continue;
    const y = b.cy + b.hy * b.ca - lz * b.sa;
    if (y <= yMax + 0.01 && y > best) best = y;
  }
  return best;
}

/** Surface height and tilt (around X) at (x, z): for decals that lie on the floor. */
export function groundTilt(x: number, z: number, yMax = 1e9): { y: number; a: number } {
  let best = -Infinity, a = 0;
  for (const b of blocks) {
    if (Math.abs(x - b.cx) > b.hx) continue;
    const lz = (z - b.cz - b.hy * b.sa) / b.ca;
    if (Math.abs(lz) > b.hz) continue;
    const y = b.cy + b.hy * b.ca - lz * b.sa;
    if (y <= yMax + 0.01 && y > best) { best = y; a = b.a; }
  }
  return { y: best, a };
}

export function randomGroundPoint(rng = Math.random): [number, number, number] {
  for (let k = 0; k < 200; k++) {
    const x = -ROOM.x + 0.8 + rng() * (ROOM.x - 0.8) * 2, z = -ROOM.z + 0.8 + rng() * (ROOM.z - 0.8) * 2;
    const y = groundBelow(x, z, 5);
    if (y < -1 || groundBelow(x, z) > y + 0.05) continue; // not under a tank or inside a wall
    const e = 0.5;
    if (groundBelow(x + e, z, y + 0.3) < y - 0.3 || groundBelow(x - e, z, y + 0.3) < y - 0.3) continue;
    if (groundBelow(x, z + e, y + 0.3) < y - 0.3 || groundBelow(x, z - e, y + 0.3) < y - 0.3) continue;
    return [x, y, z];
  }
  return [0, 0, 0];
}



// ---------------------------------------------------------------- visuals

type Painter = (g: CanvasRenderingContext2D, S: number, rnd: () => number) => void;

function seeded(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
const hsl = (h: number, s: number, l: number) => `hsl(${h},${s}%,${l}%)`;
function speckle(g: CanvasRenderingContext2D, S: number, rnd: () => number, n: number, h: number, s: number, l: number, dl: number, rmax: number) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = hsl(h + (rnd() - 0.5) * 10, s, l + (rnd() - 0.5) * dl);
    g.globalAlpha = 0.25 + rnd() * 0.5;
    g.beginPath(); g.arc(rnd() * S, rnd() * S, 0.5 + rnd() * rmax, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 1;
}
function bubbles(g: CanvasRenderingContext2D, S: number, rnd: () => number, n: number, rmax: number, a: number) {
  g.strokeStyle = `rgba(255,255,255,${a})`; g.lineWidth = 1.5;
  for (let i = 0; i < n; i++) {
    const x = rnd() * S, y = rnd() * S, r = 2 + rnd() * rmax;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
    g.fillStyle = `rgba(255,255,255,${a * 0.8})`; g.beginPath(); g.arc(x - r * 0.35, y - r * 0.35, r * 0.25, 0, 7); g.fill();
  }
}

/** Marble veins: wandering, branching strokes. */
function veins(g: CanvasRenderingContext2D, S: number, rnd: () => number, n: number, color: string, w0: number) {
  g.lineCap = 'round';
  for (let c = 0; c < n; c++) {
    let x = rnd() * S, y = rnd() * S, a = rnd() * Math.PI * 2;
    const len = 30 + rnd() * 60;
    g.strokeStyle = color; g.globalAlpha = 0.25 + rnd() * 0.6; g.lineWidth = w0 * (0.3 + rnd());
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < len; k++) {
      a += (rnd() - 0.5) * 0.5; x += Math.cos(a) * 4; y += Math.sin(a) * 4;
      g.lineTo(x, y);
      if (rnd() < 0.04) { g.stroke(); g.lineWidth *= 0.6; g.beginPath(); g.moveTo(x, y); }
    }
    g.stroke();
  }
  g.globalAlpha = 1;
}
function slabs(g: CanvasRenderingContext2D, S: number, n: number, grout: string, gw: number) {
  g.strokeStyle = grout; g.lineWidth = gw;
  for (let i = 0; i <= n; i++) {
    g.beginPath(); g.moveTo(i * S / n, 0); g.lineTo(i * S / n, S); g.stroke();
    g.beginPath(); g.moveTo(0, i * S / n); g.lineTo(S, i * S / n); g.stroke();
  }
}
function cloud(g: CanvasRenderingContext2D, S: number, rnd: () => number, n: number, color: string, a: number, r: number) {
  for (let i = 0; i < n; i++) {
    const x = rnd() * S, y = rnd() * S, rr = r * (0.4 + rnd());
    const gr = g.createRadialGradient(x, y, 0, x, y, rr);
    gr.addColorStop(0, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = a * rnd(); g.fillStyle = gr; g.fillRect(x - rr, y - rr, rr * 2, rr * 2);
  }
  g.globalAlpha = 1;
}

const PAINT: Record<Surface, Painter> = {
  // nero marquina floor: big black slabs, white veins, hairline brass-dark grout
  tile(g, S, rnd) {
    g.fillStyle = '#121316'; g.fillRect(0, 0, S, S);
    cloud(g, S, rnd, 40, 'rgba(70,72,80,1)', 0.5, 90);
    veins(g, S, rnd, 16, '#e8e4dc', 2.2);
    slabs(g, S, 2, '#3a3226', 3);
  },
  wet(g, S, rnd) {
    g.fillStyle = '#0f1216'; g.fillRect(0, 0, S, S);
    cloud(g, S, rnd, 40, 'rgba(70,90,110,1)', 0.6, 90);
    veins(g, S, rnd, 12, '#dfe8ee', 2);
    slabs(g, S, 2, '#2a2c2e', 3);
    g.strokeStyle = 'rgba(200,230,255,.35)'; g.lineWidth = 3;
    for (let i = 0; i < 10; i++) { g.beginPath(); g.ellipse(rnd() * S, rnd() * S, 20 + rnd() * 50, 6 + rnd() * 14, rnd() * 3, 0, 4); g.stroke(); }
  },
  mat(g, S, rnd) { g.fillStyle = '#3b3c40'; g.fillRect(0, 0, S, S); speckle(g, S, rnd, 9000, 220, 4, 30, 18, 2.2); },
  porcelain(g, S) { const gr = g.createLinearGradient(0, 0, 0, S); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#eceff2'); g.fillStyle = gr; g.fillRect(0, 0, S, S); },
  water(g, S, rnd) {
    const gr = g.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S * 0.7);
    gr.addColorStop(0, '#3b7fb8'); gr.addColorStop(1, '#8fd0f0');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 2;
    for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(S / 2, S / 2, 20 + i * 40 + rnd() * 6, rnd() * 6, rnd() * 6 + 2); g.stroke(); }
  },
  soap(g, S, rnd) { g.fillStyle = '#e9e1f2'; g.fillRect(0, 0, S, S); speckle(g, S, rnd, 900, 270, 30, 90, 8, 2); bubbles(g, S, rnd, 60, 20, 0.85); },
  // smoked walnut
  wood(g, S, rnd) {
    const n = 5, w = S / n;
    for (let i = 0; i < n; i++) {
      g.fillStyle = hsl(24, 32, 20 + rnd() * 6); g.fillRect(0, i * w, S, w);
      g.strokeStyle = 'rgba(10,5,2,.45)'; g.lineWidth = 1.2;
      for (let k = 0; k < 14; k++) {
        const y = i * w + rnd() * w;
        g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= S; x += 16) g.lineTo(x, y + Math.sin(x * 0.03 + k * 1.7) * 3);
        g.stroke();
      }
      g.fillStyle = 'rgba(255,220,170,.05)'; g.fillRect(0, i * w + 2, S, w * 0.3);
      g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(0, i * w, S, 2);
    }
  },
  towel(g, S, rnd) {
    g.fillStyle = '#e9e2d6'; g.fillRect(0, 0, S, S);
    g.fillStyle = '#c9b89a'; g.fillRect(0, S * 0.16, S, S * 0.05); g.fillRect(0, S * 0.79, S, S * 0.05);
    speckle(g, S, rnd, 9000, 38, 20, 82, 16, 1.6);
  },
  // calacatta: warm white, soft grey and gold veins
  marble(g, S, rnd) {
    g.fillStyle = '#efebe4'; g.fillRect(0, 0, S, S);
    cloud(g, S, rnd, 30, 'rgba(200,192,180,1)', 0.5, 120);
    veins(g, S, rnd, 10, '#8d8a86', 3);
    veins(g, S, rnd, 6, '#b8975a', 1.6);
  },
  // warm greige limestone, large format
  wall(g, S, rnd) {
    g.fillStyle = '#6f675e'; g.fillRect(0, 0, S, S);
    cloud(g, S, rnd, 60, 'rgba(140,128,112,1)', 0.45, 80);
    speckle(g, S, rnd, 2500, 30, 10, 45, 16, 1.2);
    g.strokeStyle = '#3e3933'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, S / 2); g.lineTo(S, S / 2); g.moveTo(0, 1); g.lineTo(S, 1); g.moveTo(S / 2, 0); g.lineTo(S / 2, S / 2); g.stroke();
  },
  solid(g, S) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S); },
  glass(g, S) { g.fillStyle = '#cfe8f2'; g.fillRect(0, 0, S, S); },
  scale(g, S) {
    g.fillStyle = '#16181b'; g.fillRect(0, 0, S, S);
    const gr = g.createLinearGradient(0, 0, S, S); gr.addColorStop(0, 'rgba(255,255,255,.12)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    g.fillStyle = '#7dfcc0'; g.font = `bold ${S * 0.09}px monospace`; g.textAlign = 'center'; g.fillText('0.250', S / 2, S * 0.2);
  },
  wicker(g, S, rnd) {
    g.fillStyle = '#3b2a1c'; g.fillRect(0, 0, S, S);
    const n = 10, t = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.fillStyle = hsl(28, 35, 24 + ((i + j) % 2) * 8 + rnd() * 5);
      if ((i + j) % 2) g.fillRect(i * t + 1, j * t + t * 0.2, t - 2, t * 0.6); else g.fillRect(i * t + t * 0.2, j * t + 1, t * 0.6, t - 2);
    }
  },
};

const ROUGH: Record<Surface, number> = { tile: 0.12, wet: 0.04, mat: 0.98, porcelain: 0.1, water: 0.04, soap: 0.35, wood: 0.5, towel: 0.98, marble: 0.14, solid: 0.2, glass: 0.05, scale: 0.08, wicker: 0.9, wall: 0.7 };
const TILE: Record<Surface, number> = { tile: 9, wet: 9, mat: 3, porcelain: 4, water: 2.4, soap: 3, wood: 3, towel: 3, marble: 7, solid: 2, glass: 2, scale: 5.5, wicker: 2.4, wall: 9 };
/** Collision-only: these get a proper mesh in gimmicks.ts. */
const HIDDEN = new Set<Surface>(['solid', 'glass']);
const ROUNDED = new Set<Surface>(['porcelain', 'soap', 'water', 'wood', 'towel']);
const POLISHED = new Set<Surface>(['tile', 'wet', 'marble', 'porcelain', 'scale']);
const PLUSH = new Set<Surface>(['mat', 'towel', 'wicker', 'wall', 'wood']);

/** Photo-scanned surfaces (Poly Haven); the rest are painted below. Repeat is in world units. */
const SCANNED: Partial<Record<Surface, { set: TexSet; rep: number; color?: number; normal?: number; rough?: number; coat?: number }>> = {
  tile: { set: TEXTURES.stone, rep: 22, coat: 0.6 },
  wall: { set: TEXTURES.tiles, rep: 8, normal: 1.2 },
  wood: { set: TEXTURES.wood, rep: 7, color: 0x8a6a52, rough: 0.45 },
  wet: { set: TEXTURES.mosaic, rep: 9, color: 0xe4e8ea, rough: 0.12, coat: 1 },
  mat: { set: TEXTURES.terry, rep: 3, color: 0x3a3733, rough: 1, normal: 2 },
  towel: { set: TEXTURES.terry, rep: 2, color: 0xefe7da, rough: 1, normal: 2 },
};

function scannedMaterial(kind: Surface) {
  const d = SCANNED[kind]!;
  const m = new THREE.MeshPhysicalMaterial({ color: d.color ?? 0xffffff, roughness: d.rough ?? 1, envMapIntensity: 0.8 });
  if (d.set.map) m.map = loadTex(d.set.map, true);
  if (d.set.normal) { m.normalMap = loadTex(d.set.normal, false); m.normalScale.setScalar(d.normal ?? 1); }
  if (d.set.rough) m.roughnessMap = loadTex(d.set.rough, false);
  if (d.coat) { m.clearcoat = d.coat; m.clearcoatRoughness = 0.08; }
  return m;
}

function makeMaterial(kind: Surface, seed: number) {
  if (SCANNED[kind]) return scannedMaterial(kind);
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  PAINT[kind](g, S, seeded(seed));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const m = new THREE.MeshPhysicalMaterial({ map: t, roughness: ROUGH[kind], metalness: 0, envMapIntensity: POLISHED.has(kind) ? 1.4 : 0.5 });
  if (POLISHED.has(kind)) { m.clearcoat = 1; m.clearcoatRoughness = 0.04; }
  if (PLUSH.has(kind)) {
    // the same picture as a bump map: grout lines, pile and grain catch the light
    const b = new THREE.CanvasTexture(c); b.wrapS = b.wrapT = THREE.RepeatWrapping;
    m.bumpMap = b; m.bumpScale = kind === 'wall' ? 1.5 : 3;
  }
  return m;
}

export function buildArenaMeshes(scene: THREE.Scene): void {
  const mats = new Map<Surface, THREE.MeshStandardMaterial>();
  const puddle = new THREE.MeshPhysicalMaterial({ color: 0xbfd2dc, roughness: 0.02, metalness: 0.1, transparent: true, opacity: 0.3, clearcoat: 1, depthWrite: false });
  const mat = (k: Surface) => {
    if (!mats.has(k)) mats.set(k, makeMaterial(k, 7 + mats.size * 131));
    return mats.get(k)!;
  };
  for (const b of blocks) {
    if (HIDDEN.has(b.surf) || b.vis === false) continue;
    if (b.surf === 'wet' && b.hx < 5) { // puddles: a thin glossy film, not a slab
      const film = new THREE.Mesh(new THREE.CircleGeometry(1, 40), puddle);
      film.rotation.x = -Math.PI / 2; film.scale.set(b.hx * 1.05, b.hz * 1.05, 1); film.position.set(b.cx, 0.025, b.cz);
      film.receiveShadow = true; scene.add(film); continue;
    }
    let geo: THREE.BufferGeometry;
    let material: THREE.Material | THREE.Material[];
    if (ROUNDED.has(b.surf)) {
      // porcelain and soap read as moulded, not cut
      geo = new RoundedBoxGeometry(b.hx * 2, b.hy * 2, b.hz * 2, 3, Math.min(0.35, b.hx * 0.9, b.hz * 0.9, b.hy * 0.9));
      material = mat(b.surf);
    } else {
      geo = new THREE.BoxGeometry(b.hx * 2, b.hy * 2, b.hz * 2);
      const side = b.surf === 'marble' ? mat('wood') : mat(b.surf); // the vanity is a wooden cabinet under marble
      material = [side, side, mat(b.surf), side, side, side];
    }
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    const k = SCANNED[b.surf]?.rep ?? TILE[b.surf];
    for (let i = 0; i < uv.count; i++) {
      const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i));
      const u = (nx > 0.5 ? pos.getZ(i) + b.cz : pos.getX(i) + b.cx);
      const v = ny > 0.5 ? pos.getZ(i) + b.cz : pos.getY(i) + b.cy;
      uv.setXY(i, u / k, v / k);
    }
    const m = new THREE.Mesh(geo, material);
    m.position.set(b.cx, b.cy, b.cz);
    m.rotation.x = b.a;
    m.receiveShadow = true;
    m.castShadow = b.surf !== 'tile' && b.surf !== 'wet' && b.surf !== 'mat' && b.surf !== 'wall';
    scene.add(m);
  }

  // ---- smooth fixtures drawn over their (hidden) collision boxes
  const porcelain = new THREE.MeshPhysicalMaterial({ color: 0xfbfaf7, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.2 });
  const rrect = (x0: number, x1: number, z0: number, z1: number, r: number, p: THREE.Path) => {
    p.moveTo(x0 + r, z0); p.lineTo(x1 - r, z0); p.quadraticCurveTo(x1, z0, x1, z0 + r);
    p.lineTo(x1, z1 - r); p.quadraticCurveTo(x1, z1, x1 - r, z1);
    p.lineTo(x0 + r, z1); p.quadraticCurveTo(x0, z1, x0, z1 - r);
    p.lineTo(x0, z0 + r); p.quadraticCurveTo(x0, z0, x0 + r, z0);
    return p;
  };
  /** A rounded plate with an optional rounded hole, from y = bottom up to y = top, edges softened. */
  const slab = (outer: number[], hole: number[] | null, bottom: number, top: number, bev: number, m: THREE.Material) => {
    const sh = rrect(outer[0], outer[1], outer[2], outer[3], outer[4], new THREE.Shape()) as THREE.Shape;
    if (hole) sh.holes.push(rrect(hole[0], hole[1], hole[2], hole[3], hole[4], new THREE.Path()));
    const g = new THREE.ExtrudeGeometry(sh, { depth: top - bottom - bev * 2, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: 4, curveSegments: 14 });
    const mesh = new THREE.Mesh(g, m);
    mesh.rotation.x = Math.PI / 2; // shape y -> world z, extrusion -> world -y
    mesh.position.y = top - bev;
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  // freestanding-look tub: one moulded shell
  slab([6, 20, -26, -12, 1.8], [TUB.inner[0], TUB.inner[1], TUB.inner[2], TUB.inner[3], 1.5], 0, TUB.rimY, 0.3, porcelain);
  // floating vanity: marble top with an undermount basin, wooden cabinet below
  slab([6, 20, 18, 26, 0.35], [11.2, 14.8, 20.2, 23.8, 1.6], 2.1, 3.4, 0.1, mat('marble'));
  const cab = new THREE.Mesh(new THREE.BoxGeometry(13.6, 1.55, 7.9), mat('wood'));
  cab.position.set(13, 1.325, 22.05); cab.castShadow = cab.receiveShadow = true; scene.add(cab);
  const prof = [[1, 0], [0.98, -0.22], [0.9, -0.55], [0.7, -0.84], [0.38, -0.98], [0, -1]].map(([r, y]) => new THREE.Vector2(r, y));
  const basin = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), new THREE.MeshPhysicalMaterial({ color: 0xfbfaf7, roughness: 0.08, clearcoat: 1, side: THREE.DoubleSide }));
  basin.scale.set(1.85, 3.36 - SINK.floorY, 1.85); basin.position.set(13, 3.36, 22); basin.receiveShadow = true; scene.add(basin);

  // ---- photo-scanned furniture and decor
  for (const p of PROPS) {
    loadModel(p.name).then((o) => {
      o.scale.setScalar(p.s); o.rotation.y = p.ry; o.position.set(p.x, p.y, p.z);
      scene.add(o);
    }).catch(() => { /* decor only: the room still plays without it */ });
  }

  // dark skirting with a warm LED strip along the foot of every wall, and under the floating vanity
  const skirt = new THREE.MeshStandardMaterial({ color: 0x1a1714, roughness: 0.5 });
  const led = new THREE.MeshBasicMaterial({ color: 0xffc98a });
  const strip = (w: number, d: number, x: number, z: number, glowY: number) => {
    const sk = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, d), skirt); sk.position.set(x, 0.25, z); scene.add(sk);
    const l = new THREE.Mesh(new THREE.BoxGeometry(w === 0.12 ? 0.04 : w, 0.06, d === 0.12 ? 0.04 : d), led); l.position.set(x, glowY, z); scene.add(l);
  };
  strip(0.12, ROOM.z * 2, -ROOM.x + 0.06, 0, 0.53);
  strip(0.12, ROOM.z * 2, ROOM.x - 0.06, 0, 0.53);
  strip(ROOM.x * 2, 0.12, 0, ROOM.z - 0.06, 0.53);
  const under2 = new THREE.Mesh(new THREE.BoxGeometry(13.8, 0.05, 0.05), led); under2.position.set(13, 0.1, 17.95); scene.add(under2);

  const under = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 1 }));
  under.rotation.x = -Math.PI / 2; under.position.y = -0.05;
  scene.add(under);
}
