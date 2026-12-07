import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * The collision world shared by every map: axis-aligned blocks (optionally tilted around X for ramps).
 * A map fills it with box()/ramp() when it is loaded; physics, bots and the camera read it from here.
 */

/** What a surface is made of: drives friction and the default look. */
export type Surface =
  | 'floor' | 'tile' | 'wet' | 'mat' | 'porcelain' | 'water' | 'soap' | 'wood' | 'towel' | 'counter'
  | 'solid' | 'glass' | 'plastic' | 'metal' | 'rubber' | 'wall' | 'oil' | 'slide' | 'belt' | 'grass';
export const FRICTION: Record<Surface, number> = {
  floor: 0.9, tile: 0.9, wet: 0.22, mat: 1.5, porcelain: 0.55, water: 0.35, soap: 0.12, wood: 0.85, towel: 1.35, counter: 0.75,
  solid: 0.6, glass: 0.5, plastic: 0.7, metal: 0.5, rubber: 1.3, wall: 1, oil: 0.08, slide: 0.04, belt: 1.4, grass: 1.1,
};

export interface Block {
  cx: number; cy: number; cz: number;
  hx: number; hy: number; hz: number;
  a: number; ca: number; sa: number;
  surf: Surface;
  fric: number;
  /** false: collision only, drawn by a dedicated mesh. */
  vis?: boolean;
  /** Colour override for this block's mesh. */
  color?: number;
}

export interface Contact { nx: number; ny: number; nz: number; depth: number; hit: boolean; fric: number; side: boolean; sideWall: boolean }

const blocks: Block[] = [];
export const ARENA_BLOCKS: readonly Block[] = blocks;

/** Current map bounds (hard limit for every node), wall height and the kill height. */
export const ROOM = { x: 30, z: 38, y: 30, wallH: 24, fall: -5 };
export const SPAWNS: [number, number][] = [];
/** High spots bots like to hang around on (to pounce from). */
export const PERCHES: [number, number][] = [];

export function clearWorld() { blocks.length = 0; SPAWNS.length = 0; PERCHES.length = 0; }

export function box(x0: number, x1: number, z0: number, z1: number, top: number, surf: Surface, bottom = -3, color?: number): Block {
  const hy = (top - bottom) / 2;
  const b: Block = { cx: (x0 + x1) / 2, cy: bottom + hy, cz: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy, hz: (z1 - z0) / 2, a: 0, ca: 1, sa: 0, surf, fric: FRICTION[surf], color };
  blocks.push(b);
  return b;
}
/** Collision only: the shape is drawn by the map itself. */
export function hidden(x0: number, x1: number, z0: number, z1: number, top: number, surf: Surface, bottom = -3): Block {
  const b = box(x0, x1, z0, z1, top, surf, bottom); b.vis = false; return b;
}

/** Thin tilted slab whose top surface goes from (z0, y0) to (z1, y1). */
export function ramp(x0: number, x1: number, z0: number, y0: number, z1: number, y1: number, surf: Surface, thick = 0.6, color?: number): Block {
  const dz = z1 - z0, dy = y0 - y1;
  const a = Math.atan2(dy, dz);
  const ca = Math.cos(a), sa = Math.sin(a);
  const hz = Math.hypot(dz, dy) / 2 + 0.05;
  const hy = thick / 2;
  const tz = (z0 + z1) / 2, ty = (y0 + y1) / 2;
  const b: Block = { cx: (x0 + x1) / 2, cy: ty - hy * ca, cz: tz - hy * sa, hx: (x1 - x0) / 2, hy, hz, a, ca, sa, surf, fric: FRICTION[surf], color };
  blocks.push(b);
  return b;
}

/** Floor and the four walls (the camera-side one is a low skirting so it doesn't hide the floor). */
export function room(x: number, z: number, wallH: number, floor: Surface | null = 'floor', fall = -5) {
  Object.assign(ROOM, { x, z, wallH, fall });
  if (floor) box(-x, x, -z, z, 0, floor);
  box(-x - 0.6, -x, -z - 0.6, z + 0.6, wallH, 'wall');
  box(x, x + 0.6, -z - 0.6, z + 0.6, wallH, 'wall');
  box(-x - 0.6, x + 0.6, -z - 0.6, -z, 1.2, 'wall');
  box(-x - 0.6, x + 0.6, z, z + 0.6, wallH, 'wall');
}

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
    if (y < -0.5 || groundBelow(x, z) > y + 0.05) continue; // not under a counter, in a pool or inside a wall
    const e = 0.5;
    if (groundBelow(x + e, z, y + 0.3) < y - 0.3 || groundBelow(x - e, z, y + 0.3) < y - 0.3) continue;
    if (groundBelow(x, z + e, y + 0.3) < y - 0.3 || groundBelow(x, z - e, y + 0.3) < y - 0.3) continue;
    return [x, y, z];
  }
  return [0, 0, 0];
}

// ---------------------------------------------------------------- visuals: clean, toy-like, cheap

export type Pattern = 'none' | 'grid' | 'checker' | 'stripes' | 'planks' | 'dots' | 'weave' | 'grass';
export interface Look { color: number; color2?: number; pattern?: Pattern; rep?: number; rough?: number; metal?: number; opacity?: number }
export type Palette = Partial<Record<Surface, Look>> & { under?: number };

const DEFAULT_LOOK: Record<Surface, Look> = {
  floor: { color: 0xf4f6f8, color2: 0xdfe6ee, pattern: 'grid', rep: 8 },
  tile: { color: 0xffffff, color2: 0xd9e2ea, pattern: 'grid', rep: 4 },
  wet: { color: 0xcfeaf7, color2: 0xa9d6ee, pattern: 'grid', rep: 2.5, rough: 0.15 },
  mat: { color: 0x7fc8a9, color2: 0x6ab896, pattern: 'stripes', rep: 3, rough: 1 },
  porcelain: { color: 0xffffff, rough: 0.2 },
  water: { color: 0x7cc9f0, rough: 0.05, opacity: 0.8 },
  soap: { color: 0xffb3c7, rough: 0.35 },
  wood: { color: 0xd9a066, color2: 0xc58a52, pattern: 'planks', rep: 6, rough: 0.7 },
  towel: { color: 0xffe0b8, color2: 0xffd29e, pattern: 'stripes', rep: 2, rough: 1 },
  counter: { color: 0xf7f7f2, rough: 0.35 },
  solid: { color: 0xcccccc },
  glass: { color: 0xcfeaf5, opacity: 0.25, rough: 0.05 },
  plastic: { color: 0x8ec5ff, rough: 0.4 },
  metal: { color: 0xc9d1d9, rough: 0.3, metal: 0.6 },
  rubber: { color: 0xff6b6b, rough: 0.8 },
  wall: { color: 0xbfe6e0, color2: 0xaed9d2, pattern: 'grid', rep: 6, rough: 0.9 },
  oil: { color: 0xf2d36b, rough: 0.05, opacity: 0.7 },
  slide: { color: 0x4fb3ff, rough: 0.15 },
  belt: { color: 0x3a3f47, color2: 0x2c3036, pattern: 'stripes', rep: 1.2, rough: 0.9 },
  grass: { color: 0x8fd16a, color2: 0x7cc45a, pattern: 'grass', rep: 5, rough: 1 },
};
const ROUNDED = new Set<Surface>(['porcelain', 'soap', 'wood', 'towel', 'counter', 'plastic', 'rubber', 'metal', 'mat', 'slide']);
const NO_SHADOW = new Set<Surface>(['floor', 'tile', 'wet', 'mat', 'wall', 'oil', 'water', 'grass']);

const css = (c: number) => '#' + c.toString(16).padStart(6, '0');
function patternTexture(l: Look): THREE.CanvasTexture | null {
  if (!l.pattern || l.pattern === 'none') return null;
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const a = css(l.color), b = css(l.color2 ?? l.color);
  g.fillStyle = a; g.fillRect(0, 0, S, S);
  g.fillStyle = b;
  switch (l.pattern) {
    case 'grid': g.fillRect(0, 0, S, 5); g.fillRect(0, 0, 5, S); break;
    case 'checker': g.fillRect(0, 0, S / 2, S / 2); g.fillRect(S / 2, S / 2, S / 2, S / 2); break;
    case 'stripes': g.fillRect(0, 0, S, S / 2); break;
    case 'planks': for (let i = 0; i < 4; i++) { g.fillRect(0, i * S / 4, S, 3); g.fillRect(((i * 37) % 4) * S / 4 + 20, i * S / 4, 3, S / 4); } break;
    case 'dots': for (const [x, y] of [[32, 32], [96, 96]]) { g.beginPath(); g.arc(x, y, 14, 0, 7); g.fill(); } break;
    case 'weave': for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if ((i + j) % 2) g.fillRect(i * 16, j * 16 + 4, 16, 8); else g.fillRect(i * 16 + 4, j * 16, 8, 16); break;
    case 'grass': for (let i = 0; i < 160; i++) g.fillRect((i * 53) % S, (i * 97) % S, 2, 6); break;
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function lookMaterial(l: Look): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: l.pattern && l.pattern !== 'none' ? 0xffffff : l.color, roughness: l.rough ?? 0.6, metalness: l.metal ?? 0 });
  const t = patternTexture(l);
  if (t) m.map = t;
  if (l.opacity !== undefined && l.opacity < 1) { m.transparent = true; m.opacity = l.opacity; m.depthWrite = false; }
  return m;
}

/** Draw every visible block of the current map into `group`, plus soft contact shadows. */
export function buildBlockMeshes(group: THREE.Group, pal: Palette) {
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  const look = (s: Surface): Look => ({ ...DEFAULT_LOOK[s], ...(pal[s] ?? {}) });
  const mat = (s: Surface, color?: number) => {
    const key = s + (color ?? '');
    if (!mats.has(key)) { const l = look(s); mats.set(key, lookMaterial(color !== undefined ? { ...l, color, pattern: 'none' } : l)); }
    return mats.get(key)!;
  };
  for (const b of blocks) {
    if (b.surf === 'solid' || b.surf === 'glass' || b.vis === false) continue;
    const round = ROUNDED.has(b.surf) && b.a === 0;
    const geo = round
      ? new RoundedBoxGeometry(b.hx * 2, b.hy * 2, b.hz * 2, 2, Math.min(0.3, b.hx * 0.9, b.hz * 0.9, b.hy * 0.9))
      : new THREE.BoxGeometry(b.hx * 2, b.hy * 2, b.hz * 2);
    // world-space UVs so patterns line up across blocks
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    const k = look(b.surf).rep ?? 4;
    for (let i = 0; i < uv.count; i++) {
      const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i));
      const u = nx > 0.5 ? pos.getZ(i) + b.cz : pos.getX(i) + b.cx;
      const v = ny > 0.5 ? pos.getZ(i) + b.cz : pos.getY(i) + b.cy;
      uv.setXY(i, u / k, v / k);
    }
    const m = new THREE.Mesh(geo, mat(b.surf, b.color));
    m.position.set(b.cx, b.cy, b.cz);
    m.rotation.x = b.a;
    m.receiveShadow = true;
    m.castShadow = !NO_SHADOW.has(b.surf);
    m.userData.block = b;
    group.add(m);
  }

  // soft contact shadows where things meet the floor, and along the wall bases
  const soft = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = '#000'; g.fillRect(0, 0, 64, 64);
    g.filter = 'blur(7px)'; g.fillStyle = '#fff'; g.fillRect(15, 15, 34, 34);
    return new THREE.CanvasTexture(c);
  })();
  const blob = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: soft, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const b of blocks) {
    if (b.a !== 0 || b.cy - b.hy > 0.05 || b.cy + b.hy < 0.4) continue;
    if (NO_SHADOW.has(b.surf) || b.surf === 'glass' || b.hx > 20) continue;
    const k = 0.9 + Math.min(1.6, (b.cy + b.hy) * 0.18);
    const m = new THREE.Mesh(new THREE.PlaneGeometry((b.hx * 2 + k) / 0.53, (b.hz * 2 + k) / 0.53), blob);
    m.rotation.x = -Math.PI / 2; m.position.set(b.cx, Math.max(0, groundBelow(b.cx, b.cz, b.cy - b.hy + 0.05)) + 0.015, b.cz); m.renderOrder = 1;
    group.add(m);
  }
  const under = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ color: pal.under ?? 0x2a3140 }));
  under.rotation.x = -Math.PI / 2; under.position.y = ROOM.fall - 2;
  group.add(under);
}
