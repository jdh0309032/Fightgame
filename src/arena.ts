import * as THREE from 'three';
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
}

export interface Contact { nx: number; ny: number; nz: number; depth: number; hit: boolean; fric: number; side: boolean; sideWall: boolean }

const blocks: Block[] = [];

function box(x0: number, x1: number, z0: number, z1: number, top: number, surf: Surface, bottom = -3) {
  const hy = (top - bottom) / 2;
  blocks.push({ cx: (x0 + x1) / 2, cy: bottom + hy, cz: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy, hz: (z1 - z0) / 2, a: 0, ca: 1, sa: 0, surf, fric: FRICTION[surf] });
}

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
export const TRASH = { x: -17.6, z: 7.2, r: 1.4, h: 4.5 };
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
box(6, 11, 18, 26, 3.4, 'marble');
box(15, 20, 18, 26, 3.4, 'marble');
box(11, 15, 18, 20, 3.4, 'marble');
box(11, 15, 24, 26, 3.4, 'marble');
box(11, 15, 20, 24, SINK.floorY, 'porcelain');
ramp(6.2, 8.8, 6, 0, 18, 3.4, 'towel', 1.2);
box(PUMP.x - PUMP.r, PUMP.x + PUMP.r, PUMP.z - PUMP.r, PUMP.z + PUMP.r, 3.4 + PUMP.h, 'solid', 3);
box(CUP.x - CUP.r, CUP.x + CUP.r, CUP.z - CUP.r, CUP.z + CUP.r, 3.4 + CUP.h, 'solid', 3);

// bathtub with soapy foam inside; a wooden step to get in
box(6, 7.6, -26, -12, TUB.rimY, 'porcelain');
box(18.4, 20, -26, -12, TUB.rimY, 'porcelain');
box(7.6, 18.4, -26, -24.4, TUB.rimY, 'porcelain');
box(7.6, 18.4, -13.6, -12, TUB.rimY, 'porcelain');
box(7.6, 18.4, -24.4, -13.6, TUB.floorY, 'soap');
box(3.5, 6, -20, -16.5, 1.2, 'wood');

// shower booth: glass on the two open sides, with a door gap
box(-8.15, -7.85, -26, -18, 7, 'glass', -0.5);
box(-20, -12, -14.15, -13.85, 7, 'glass', -0.5);

// clutter
box(-1, 2, -18.5, -17, 0.45, 'soap', -0.5);         // a dropped bar of soap
box(TP_ROLL.x0, TP_ROLL.x1, TP_ROLL.z - 0.75, TP_ROLL.z + 0.75, TP_ROLL.r * 2, 'solid', -0.5); // toilet roll on its side
box(TRASH.x - TRASH.r, TRASH.x + TRASH.r, TRASH.z - TRASH.r, TRASH.z + TRASH.r, TRASH.h, 'solid', -0.5);
box(15, 19.6, 1.5, 7.5, 3, 'wicker', -0.5);          // laundry basket, a towel heaped on top
box(16.2, 19.6, DRYER.at[1] - 0.9, DRYER.at[1] + 0.9, 1.6, 'solid', -0.5); // hair dryer body (drawn in gimmicks.ts)

// walls (the camera-side one is a low skirting so it doesn't hide the floor)
box(-20.6, -20, -26.6, 26.6, 8, 'wall');
box(20, 20.6, -26.6, 26.6, 8, 'wall');
box(-20.6, 20.6, -26.6, -26, 1.2, 'wall');
box(-20.6, 20.6, 26, 26.6, 11, 'wall');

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
function tiles(g: CanvasRenderingContext2D, S: number, rnd: () => number, n: number, h: number, s: number, l: number, grout: string) {
  g.fillStyle = grout; g.fillRect(0, 0, S, S);
  const t = S / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const gr = g.createLinearGradient(i * t, j * t, (i + 1) * t, (j + 1) * t);
    gr.addColorStop(0, hsl(h, s, l + 4 + rnd() * 3)); gr.addColorStop(1, hsl(h, s, l - 3 + rnd() * 3));
    g.fillStyle = gr; g.fillRect(i * t + 2, j * t + 2, t - 4, t - 4);
  }
}
function bubbles(g: CanvasRenderingContext2D, S: number, rnd: () => number, n: number, rmax: number, a: number) {
  g.strokeStyle = `rgba(255,255,255,${a})`; g.lineWidth = 1.5;
  for (let i = 0; i < n; i++) {
    const x = rnd() * S, y = rnd() * S, r = 2 + rnd() * rmax;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
    g.fillStyle = `rgba(255,255,255,${a * 0.8})`; g.beginPath(); g.arc(x - r * 0.35, y - r * 0.35, r * 0.25, 0, 7); g.fill();
  }
}

const PAINT: Record<Surface, Painter> = {
  tile(g, S, rnd) { tiles(g, S, rnd, 4, 205, 14, 80, '#7d8792'); speckle(g, S, rnd, 300, 205, 10, 74, 10, 1.2); },
  wet(g, S, rnd) {
    tiles(g, S, rnd, 4, 200, 14, 82, '#8c96a0');
    g.fillStyle = 'rgba(120,180,230,.35)'; g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 2;
    for (let i = 0; i < 10; i++) { const x = rnd() * S, y = rnd() * S; g.beginPath(); g.ellipse(x, y, 8 + rnd() * 20, 3 + rnd() * 6, rnd() * 3, 0, 4); g.stroke(); }
  },
  mat(g, S, rnd) { g.fillStyle = '#3a9e95'; g.fillRect(0, 0, S, S); speckle(g, S, rnd, 3500, 172, 45, 42, 24, 2.2); },
  porcelain(g, S) { const gr = g.createLinearGradient(0, 0, 0, S); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#e4e9ee'); g.fillStyle = gr; g.fillRect(0, 0, S, S); },
  water(g, S, rnd) {
    const gr = g.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S * 0.7);
    gr.addColorStop(0, '#3b7fb8'); gr.addColorStop(1, '#8fd0f0');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 2;
    for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(S / 2, S / 2, 20 + i * 20 + rnd() * 6, rnd() * 6, rnd() * 6 + 2); g.stroke(); }
  },
  soap(g, S, rnd) { g.fillStyle = '#f3b6cf'; g.fillRect(0, 0, S, S); speckle(g, S, rnd, 600, 330, 60, 85, 10, 2); bubbles(g, S, rnd, 40, 14, 0.8); },
  wood(g, S, rnd) {
    const n = 4, w = S / n;
    for (let i = 0; i < n; i++) {
      g.fillStyle = hsl(30, 40, 42 + rnd() * 10); g.fillRect(0, i * w, S, w);
      g.strokeStyle = 'rgba(60,30,10,.35)'; g.lineWidth = 1;
      for (let k = 0; k < 7; k++) {
        const y = i * w + rnd() * w;
        g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= S; x += 16) g.lineTo(x, y + Math.sin(x * 0.05 + k) * 2);
        g.stroke();
      }
      g.fillStyle = 'rgba(40,20,5,.6)'; g.fillRect(0, i * w, S, 2);
    }
  },
  towel(g, S, rnd) {
    g.fillStyle = '#f2a541'; g.fillRect(0, 0, S, S);
    g.fillStyle = '#fff3dc'; g.fillRect(0, S * 0.18, S, S * 0.08); g.fillRect(0, S * 0.74, S, S * 0.08);
    speckle(g, S, rnd, 4000, 35, 60, 70, 30, 1.6);
  },
  marble(g, S, rnd) {
    g.fillStyle = '#eceae6'; g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(120,120,130,.35)';
    for (let c = 0; c < 9; c++) {
      g.lineWidth = 0.5 + rnd() * 2;
      g.beginPath(); let x = rnd() * S, y = rnd() * S; g.moveTo(x, y);
      for (let k = 0; k < 10; k++) { x += (rnd() - 0.3) * 40; y += (rnd() - 0.5) * 30; g.lineTo(x, y); }
      g.stroke();
    }
  },
  wall(g, S, rnd) { tiles(g, S, rnd, 3, 190, 30, 78, '#c9d3d8'); },
  solid(g, S) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S); },
  glass(g, S) { g.fillStyle = '#cfe8f2'; g.fillRect(0, 0, S, S); },
  scale(g, S) {
    g.fillStyle = '#e9eef2'; g.fillRect(0, 0, S, S);
    g.fillStyle = '#1d2a33'; g.beginPath(); g.roundRect(S * 0.3, S * 0.12, S * 0.4, S * 0.16, 8); g.fill();
    g.fillStyle = '#7dfcc0'; g.font = `bold ${S * 0.1}px monospace`; g.textAlign = 'center'; g.fillText('00.0', S / 2, S * 0.24);
  },
  wicker(g, S, rnd) {
    g.fillStyle = '#a77b46'; g.fillRect(0, 0, S, S);
    const n = 8, t = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.fillStyle = hsl(32, 45, 40 + ((i + j) % 2) * 10 + rnd() * 6);
      if ((i + j) % 2) g.fillRect(i * t + 1, j * t + t * 0.2, t - 2, t * 0.6); else g.fillRect(i * t + t * 0.2, j * t + 1, t * 0.6, t - 2);
    }
  },
};

const ROUGH: Record<Surface, number> = { tile: 0.35, wet: 0.06, mat: 0.95, porcelain: 0.12, water: 0.04, soap: 0.3, wood: 0.7, towel: 0.95, marble: 0.2, solid: 0.2, glass: 0.05, scale: 0.25, wicker: 0.9, wall: 0.3 };
const TILE: Record<Surface, number> = { tile: 5, wet: 3, mat: 1.5, porcelain: 4, water: 2.4, soap: 2, wood: 1.6, towel: 2.2, marble: 4, solid: 2, glass: 2, scale: 5.5, wicker: 1.6, wall: 3 };
/** Collision-only: these get a proper mesh in gimmicks.ts. */
const HIDDEN = new Set<Surface>(['solid', 'glass']);
const ROUNDED = new Set<Surface>(['porcelain', 'soap', 'water']);

function makeMaterial(kind: Surface, seed: number) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  PAINT[kind](g, S, seeded(seed));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const glossy = kind === 'porcelain' || kind === 'water' || kind === 'wet' || kind === 'marble' || kind === 'tile' || kind === 'wall';
  return new THREE.MeshStandardMaterial({ map: t, roughness: ROUGH[kind], metalness: 0, envMapIntensity: glossy ? 1.2 : 0.6 });
}

export function buildArenaMeshes(scene: THREE.Scene): void {
  const mats = new Map<Surface, THREE.MeshStandardMaterial>();
  const mat = (k: Surface) => {
    if (!mats.has(k)) mats.set(k, makeMaterial(k, 7 + mats.size * 131));
    return mats.get(k)!;
  };
  for (const b of blocks) {
    if (HIDDEN.has(b.surf)) continue;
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
    const k = TILE[b.surf];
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

  const under = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ color: 0x1b1f26, roughness: 1 }));
  under.rotation.x = -Math.PI / 2; under.position.y = -0.05;
  scene.add(under);
}
