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
export function ramp(x0: number, x1: number, z0: number, y0: number, z1: number, y1: number, surf: Surface, thick = 0.6) {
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
/**
 * A 6 x 7.6 m bathroom (1 m = 10 units) laid out as a play map: the fixtures keep their real build,
 * the loose things on the floor are oversized toys to climb, dodge and use.
 */
export const ROOM = { x: 30, z: 38, y: 30 };
export const WALL_H = 24;
/** Highest step a slime of any size can climb (measured): stairs use this rise. */
const STEP = 0.5;

/** Gimmick anchors, shared with gimmicks.ts. Rects are [x0, x1, z0, z1]. */
export const TOILET = {
  center: [-14, 32.2] as const, outer: [-15.9, -12.1, 29, 35.5] as const, bowl: [-15.3, -12.7, 29.8, 34.6] as const,
  waterY: 2.4, rimY: 4, tankTop: 8, pedal: [-10.4, -8.6, 34.2, 36.4] as const,
};
/** Kids' potty-training ladder in front of the bowl: 8 treads of STEP up to the rim. */
export const LADDER = { x0: -16.3, x1: -11.7, z1: TOILET.outer[2], tread: 1.1, n: 8 };
export const SINK = { basin: [13.5, 18.5, 33.2, 36.8] as const, floorY: 6.9, topY: 8.5, underY: 4, drain: [16, 35] as const, outlet: [16, 32.2] as const };
export const VANITY = [8, 24, 32.5, 38] as const;
/** Fat bath sponge on the floor in front of the vanity: a trampoline up to the counter. */
export const SPONGE = { rect: [9.5, 16.5, 27.6, 31.8] as const, top: 0.5 };
/** Drop-in tub in a raised marble deck, with marble steps up to the deck. */
export const TUB = { deck: [6, 27, -38, -28.5] as const, inner: [9, 24, -37, -31.5] as const, floorY: 0.8, rimY: 3.3, drain: [10.4, -34.25] as const, faucet: [23.2, -34.25] as const };
export const TUB_STEPS = { x0: 12.5, x1: 19.5, z1: TUB.deck[3], tread: 1.6, n: 6 };
export const SHOWER = { area: [-30, -18, -38, -26] as const, drain: [-24, -32] as const, head: [-29.4, -34] as const, glassH: 20 };
export const FLOOR_DRAIN = SHOWER.drain;
/** Plain floor drains: part of the pipe network. */
export const DRAINS = { mid: [2, -6] as const, side: [19, 11] as const };
export const DRYER = { at: [27.6, -4] as const, zone: [-4, 26, -6.6, -1.4] as const, dir: -1 };
export const DOOR = { z: -3.5, w: 9, h: 21 };
export const TP_ROLL = { x0: -4.2, x1: 0.2, z: 21, r: 2 };
export const TRASH = { x: -26, z: -14, r: 2.4, h: 6 };
export const PUMP = { x: 22.4, z: 36.7, r: 0.4, h: 1.9 };   // soap pump on the vanity (h above the counter)
export const CUP = { x: 9.8, z: 36.9, r: 0.4, h: 1.1 };
export const SCALE = { rect: [-4, 3, 5, 12] as const, top: 0.45 };
export const TOOTHPASTE = { rect: [-13, -5, 13, 15.6] as const, top: 1.2, nozzle: [-4.2, 14.3] as const };
/** Where the robot vacuum is allowed to roam. */
export const VACUUM = { area: [-18, 22, -14, 22] as const, r: 3.2, h: 1 };

// floor accents first: on ties the first block wins the floor contact
box(...SHOWER.area, 0.02, 'wet', -0.5);               // shower floor: slick
box(-1.7, 4.3, 0, 4, 0.02, 'wet', -0.5);             // puddles
box(4, 9, -14, -10, 0.02, 'wet', -0.5);
box(12, 20, -18.4, -13.4, 0.08, 'mat', -0.5);            // bath mat at the foot of the tub steps
box(-10.5, -7.9, -8, -2, 0.5, 'towel', -0.5);        // a pair of (giant) slippers
box(-6.9, -4.3, -8.6, -2.6, 0.5, 'towel', -0.5);
box(...SCALE.rect, SCALE.top, 'scale', -0.5);         // bathroom scale: shows your weight
box(...SPONGE.rect, SPONGE.top, 'mat', -0.5); hide();
box(-ROOM.x, ROOM.x, -ROOM.z, ROOM.z, 0, 'tile');

// toilet (38 x 70 cm, rim at 40 cm): tank against the back wall, hollow bowl with a water floor
{
  const [ox0, ox1, oz0, oz1] = TOILET.outer, [bx0, bx1, bz0, bz1] = TOILET.bowl, r = TOILET.rimY;
  box(-16.5, -11.5, oz1, ROOM.z, TOILET.tankTop, 'porcelain');
  box(ox0, bx0, oz0, oz1, r, 'solid');
  box(bx1, ox1, oz0, oz1, r, 'solid');
  box(bx0, bx1, oz0, bz0, r, 'solid');
  box(bx0, bx1, bz1, oz1, r, 'solid');
  box(bx0, bx1, bz0, bz1, TOILET.waterY, 'solid');
}
for (let k = 1; k <= LADDER.n; k++) {                 // ladder treads (drawn in gimmicks.ts)
  const z1 = LADDER.z1 - (LADDER.n - k) * LADDER.tread;
  box(LADDER.x0, LADDER.x1, z1 - LADDER.tread, z1, k * STEP, 'wood', -0.5); hide();
}
box(-19.2, -17.8, 35.6, 37, 3.8, 'solid');           // toilet brush holder

// floating vanity (1.6 m, counter at 85 cm) with an undermount basin; slimes can pass underneath
{
  const [vx0, vx1, vz0, vz1] = VANITY, [sx0, sx1, sz0, sz1] = SINK.basin, t = SINK.topY, u = SINK.underY;
  box(vx0, sx0, vz0, vz1, t, 'marble', u); hide();
  box(sx1, vx1, vz0, vz1, t, 'marble', u); hide();
  box(sx0, sx1, vz0, sz0, t, 'marble', u); hide();
  box(sx0, sx1, sz1, vz1, t, 'marble', u); hide();
  box(sx0, sx1, sz0, sz1, SINK.floorY, 'porcelain', u); hide();
}
box(PUMP.x - PUMP.r, PUMP.x + PUMP.r, PUMP.z - PUMP.r, PUMP.z + PUMP.r, SINK.topY + PUMP.h, 'solid', 7);
box(CUP.x - CUP.r, CUP.x + CUP.r, CUP.z - CUP.r, CUP.z + CUP.r, SINK.topY + CUP.h, 'solid', 7);

// tub sunk into a marble deck; marble steps lead up to the deck
{
  const [dx0, dx1, dz0, dz1] = TUB.deck, [ix0, ix1, iz0, iz1] = TUB.inner, r = TUB.rimY;
  box(dx0, ix0, dz0, dz1, r, 'marble'); hide();
  box(ix1, dx1, dz0, dz1, r, 'marble'); hide();
  box(ix0, ix1, dz0, iz0, r, 'marble'); hide();
  box(ix0, ix1, iz1, dz1, r, 'marble'); hide();
  box(ix0, ix1, iz0, iz1, TUB.floorY, 'soap');
  for (let k = 1; k <= TUB_STEPS.n; k++) {
    const z0 = TUB_STEPS.z1 + (TUB_STEPS.n - k) * TUB_STEPS.tread;
    box(TUB_STEPS.x0, TUB_STEPS.x1, z0, z0 + TUB_STEPS.tread, Math.min(r, k * 0.55), 'marble', -0.5); hide();
  }
}

// walk-in shower (1.2 x 1.2 m): glass on the two open sides, with a door gap
box(-18.15, -17.85, -38, -30, SHOWER.glassH, 'glass', -0.5);
box(-30, -22, -26.15, -25.85, SHOWER.glassH, 'glass', -0.5);

// oversized clutter
box(-1, 4, -22.5, -19.5, 1.0, 'soap', -0.5);          // a bar of soap: slippery
box(TP_ROLL.x0, TP_ROLL.x1, TP_ROLL.z - TP_ROLL.r, TP_ROLL.z + TP_ROLL.r, TP_ROLL.r * 2, 'solid', -0.5); // toilet roll on its side
box(TRASH.x - TRASH.r, TRASH.x + TRASH.r, TRASH.z - TRASH.r, TRASH.z + TRASH.r, TRASH.h, 'solid', -0.5);
box(DRYER.at[0] - 2.4, DRYER.at[0] + 2.4, DRYER.at[1] - 1, DRYER.at[1] + 1, 1.8, 'solid', -0.5); // hair dryer (drawn in gimmicks.ts)
box(...TOOTHPASTE.rect, TOOTHPASTE.top, 'solid', -0.5); // a toothpaste tube: squeeze it

// furniture and decor (Poly Haven models)
prop('mirror', 16, 9.6, 37.85, 13, Math.PI);
prop('shelf', -1, 0, 35.5, 10, Math.PI);
box(-6.7, 4.7, 33.1, ROOM.z, 18.8, 'solid', -0.5);
prop('sideboard', -27.4, 0, 17.2, 10, Math.PI / 2);
box(-ROOM.x, -24.8, 5, 29.4, 6.8, 'solid', -0.5);
prop('brassVase', -27.4, 6.8, 9, 13);
box(-28.9, -25.9, 7.5, 10.5, 15.8, 'solid', 6);
prop('ceramicVase', -27.4, 6.8, 25.5, 13);
box(-28.7, -26.1, 24.2, 26.8, 12, 'solid', 6);
prop('plant1', -26.2, 0, 33.8, 12);
box(-28.8, -23.6, 31.2, 36.4, 4.6, 'solid', -0.5);
prop('plant2', 25.6, 0, -14.5, 11);
box(22.4, 28.8, -17.7, -11.3, 4.6, 'solid', -0.5);
prop('plunger', -21.5, 0, 33.6, 16, 0.4);
box(-22.9, -20.1, 32.2, 35, 1.6, 'solid', -0.5);
prop('basket', 25.8, 0, 6, 18, Math.PI / 2);
box(23.2, 28.6, 3, 9, 4, 'wicker', -0.5); hide();

// walls (the camera-side one is a low skirting so it doesn't hide the floor)
box(-ROOM.x - 0.6, -ROOM.x, -ROOM.z - 0.6, ROOM.z + 0.6, WALL_H, 'wall');
box(ROOM.x, ROOM.x + 0.6, -ROOM.z - 0.6, ROOM.z + 0.6, WALL_H, 'wall');
box(-ROOM.x - 0.6, ROOM.x + 0.6, -ROOM.z - 0.6, -ROOM.z, 1.2, 'wall');
box(-ROOM.x - 0.6, ROOM.x + 0.6, ROOM.z, ROOM.z + 0.6, WALL_H, 'wall');

export const ARENA_BLOCKS: readonly Block[] = blocks;
export const FALL_Y = -5;
export const SPAWNS: [number, number][] = [[0, 13], [-8, 5], [13, -10], [-16, 3], [3, -13], [16, 5], [-5, -13], [13, 16], [-18, 13], [0, -29], [-20, -16], [20, -16], [22, 24], [-22, 20]];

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
  wet: { set: TEXTURES.mosaic, rep: 24, color: 0xf4f5f4, rough: 0.12, coat: 1 },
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

export function buildArenaMeshes(scene: THREE.Scene): Promise<unknown> {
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
  // tub: marble deck with a moulded porcelain tub dropped into it, and marble steps up
  const [ix0, ix1, iz0, iz1] = TUB.inner;
  slab([...TUB.deck, 0.4], [ix0 - 0.5, ix1 + 0.5, iz0 - 0.5, iz1 + 0.5, 3], 0, TUB.rimY, 0.12, mat('marble'));
  slab([ix0 - 0.6, ix1 + 0.6, iz0 - 0.6, iz1 + 0.6, 3.1], [...TUB.inner, 2.5], TUB.floorY - 0.2, TUB.rimY + 0.12, 0.18, porcelain);
  for (let k = 1; k <= TUB_STEPS.n; k++) {
    const z0 = TUB_STEPS.z1 + (TUB_STEPS.n - k) * TUB_STEPS.tread, top = Math.min(TUB.rimY, k * 0.55);
    slab([TUB_STEPS.x0, TUB_STEPS.x1, z0, z0 + TUB_STEPS.tread + 0.4, 0.15], null, 0, top, 0.06, mat('marble'));
  }
  // floating vanity: marble top with an undermount basin, walnut cabinet below, LED strip under it
  slab([...VANITY, 0.3], [...SINK.basin, 1.7], SINK.topY - 0.6, SINK.topY, 0.1, mat('marble'));
  // the cabinet stops below the bowl; around the bowl it reaches up to the counter
  const woodBox = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
    const c = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat('wood'));
    c.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); c.castShadow = c.receiveShadow = true; scene.add(c);
  };
  {
    const [vx0, vx1, vz0, vz1] = VANITY, [sx0, sx1, sz0, sz1] = SINK.basin, top = SINK.topY - 0.6, mid = SINK.floorY - 0.15;
    woodBox(vx0 + 0.1, vx1 - 0.1, SINK.underY, mid, vz0, vz1);
    woodBox(vx0 + 0.1, sx0, mid, top, vz0, vz1);
    woodBox(sx1, vx1 - 0.1, mid, top, vz0, vz1);
    woodBox(sx0, sx1, mid, top, vz0, sz0);
    woodBox(sx0, sx1, mid, top, sz1, vz1);
  }
  const prof = [[1, 0], [0.98, -0.22], [0.9, -0.55], [0.7, -0.84], [0.38, -0.98], [0, -1]].map(([r, y]) => new THREE.Vector2(r, y));
  const basin = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), new THREE.MeshPhysicalMaterial({ color: 0xfbfaf7, roughness: 0.08, clearcoat: 1, side: THREE.DoubleSide }));
  basin.scale.set((SINK.basin[1] - SINK.basin[0]) / 2 + 0.05, SINK.topY - 0.04 - SINK.floorY, (SINK.basin[3] - SINK.basin[2]) / 2 + 0.05);
  basin.position.set(SINK.drain[0], SINK.topY - 0.04, SINK.drain[1]); basin.receiveShadow = true; scene.add(basin);

  // ---- contact shadows: soft darkening where things meet the floor and along the wall bases
  const soft = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128);
    g.filter = 'blur(13px)'; g.fillStyle = '#fff'; g.fillRect(30, 30, 68, 68);
    return new THREE.CanvasTexture(c);
  })();
  const edge = (() => {
    const c = document.createElement('canvas'); c.width = 4; c.height = 64;
    const g = c.getContext('2d')!;
    const gr = g.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, '#fff'); gr.addColorStop(1, '#000');
    g.fillStyle = gr; g.fillRect(0, 0, 4, 64);
    return new THREE.CanvasTexture(c);
  })();
  const shade = (tex: THREE.Texture, opacity: number) => new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: tex, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const blob = shade(soft, 0.42);
  for (const b of blocks) {
    if (b.a !== 0 || b.cy - b.hy > 0.05 || b.cy + b.hy < 0.4) continue;
    if (b.surf === 'tile' || b.surf === 'wall' || b.surf === 'wet' || b.surf === 'mat' || b.surf === 'glass') continue;
    const k = 0.9 + Math.min(1.6, (b.cy + b.hy) * 0.18); // taller things throw a wider shadow
    const w = b.hx * 2, d = b.hz * 2;
    const m = new THREE.Mesh(new THREE.PlaneGeometry((w + k) / 0.53, (d + k) / 0.53), blob);
    m.rotation.x = -Math.PI / 2; m.position.set(b.cx, 0.015, b.cz); m.renderOrder = 1;
    scene.add(m);
  }
  const wallShade = shade(edge, 0.35);
  const along = (len: number, x: number, z: number, ry: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len, 3.2), wallShade);
    m.rotation.set(-Math.PI / 2, 0, ry); m.position.set(x, 0.012, z); m.renderOrder = 1; scene.add(m);
  };
  along(ROOM.x * 2, 0, ROOM.z - 1.6, Math.PI);
  along(ROOM.z * 2, -ROOM.x + 1.6, 0, Math.PI / 2);
  along(ROOM.z * 2, ROOM.x - 1.6, 0, -Math.PI / 2);

  // ---- photo-scanned furniture and decor
  const loaded = Promise.all(PROPS.map((p) => loadModel(p.name).then((o) => {
    o.scale.setScalar(p.s); o.rotation.y = p.ry; o.position.set(p.x, p.y, p.z);
    scene.add(o);
  }).catch(() => { /* decor only: the room still plays without it */ })));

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
  const under2 = new THREE.Mesh(new THREE.BoxGeometry(VANITY[1] - VANITY[0] - 0.4, 0.05, 0.05), led); under2.position.set((VANITY[0] + VANITY[1]) / 2, SINK.underY - 0.03, VANITY[2] + 0.1); scene.add(under2);

  const under = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x2b2621, roughness: 1 }));
  under.rotation.x = -Math.PI / 2; under.position.y = -0.05;
  scene.add(under);
  return loaded;
}
