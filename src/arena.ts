import * as THREE from 'three';

/** Solid block, optionally tilted around the X axis (ramps run along +z, downhill when a > 0). */
export interface Block {
  cx: number; cy: number; cz: number;
  hx: number; hy: number; hz: number;
  a: number; ca: number; sa: number;
  tier: number;
}

export interface Contact { nx: number; ny: number; nz: number; depth: number; hit: boolean }

const blocks: Block[] = [];

function box(x0: number, x1: number, z0: number, z1: number, top: number, tier: number, bottom = -3) {
  const hy = (top - bottom) / 2;
  blocks.push({ cx: (x0 + x1) / 2, cy: bottom + hy, cz: (z0 + z1) / 2, hx: (x1 - x0) / 2, hy, hz: (z1 - z0) / 2, a: 0, ca: 1, sa: 0, tier });
}

/** Thin tilted slab whose top surface goes from (z0, y0) to (z1, y1). */
function ramp(x0: number, x1: number, z0: number, y0: number, z1: number, y1: number, tier: number, thick = 0.6) {
  const dz = z1 - z0, dy = y0 - y1;
  const a = Math.atan2(dy, dz);
  const ca = Math.cos(a), sa = Math.sin(a);
  const hz = Math.hypot(dz, dy) / 2 + 0.05;
  const hy = thick / 2;
  const tz = (z0 + z1) / 2, ty = (y0 + y1) / 2;
  // centre = topCentre - R*(0,hy,0), R*(0,hy,0) = (0, hy*ca, hy*sa)
  blocks.push({ cx: (x0 + x1) / 2, cy: ty - hy * ca, cz: tz - hy * sa, hx: (x1 - x0) / 2, hy, hz, a, ca, sa, tier });
}

// Layout (y up, +z downhill toward the camera's far side)
box(-8, 8, -30, -19, 6, 0);              // upper plateau
box(8, 11.6, -24, -20.6, 6, 0);          // plateau shoulder to the bypass
box(-7, 7, -19, -16, 4.8, 1);            // step 1
box(-7, 7, -16, -13, 3.6, 1);            // step 2
box(-7, 7, -13, -10, 2.4, 1);            // step 3
ramp(-7, 7, -10, 2.4, 4, 0, 2);          // wide slope
box(-8, 8, 4, 22, 0, 3);                 // lower floor (open sides + end)
ramp(10, 11.6, -20.6, 6, 10, 0, 4, 0.5); // narrow bypass ledge
box(8, 11.6, 10, 12.5, 0, 4);            // bypass joins the lower floor

export const ARENA_BLOCKS: readonly Block[] = blocks;
export const FALL_Y = -5;
export const SPAWNS: [number, number][] = [[-5, -27], [-1.7, -27.5], [1.7, -27.5], [5, -27]];
export const SPAWN_Y = 6;

/** Push sphere (p[o..o+2], radius r) out of all blocks. Writes the most floor-like contact into out. */
export function collideSphere(p: Float32Array, o: number, r: number, out: Contact): void {
  out.hit = false; out.ny = -2; out.depth = 0;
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
    if (!out.hit || wy > out.ny) { out.nx = wx; out.ny = wy; out.nz = wz; out.depth = depth; out.hit = true; }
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

export function tierAt(x: number, z: number, yMax = 1e9): number {
  let best = -Infinity, tier = -1;
  for (const b of blocks) {
    if (Math.abs(x - b.cx) > b.hx) continue;
    const lz = (z - b.cz - b.hy * b.sa) / b.ca;
    if (Math.abs(lz) > b.hz) continue;
    const y = b.cy + b.hy * b.ca - lz * b.sa;
    if (y <= yMax + 0.01 && y > best) { best = y; tier = b.tier; }
  }
  return tier;
}

export function randomGroundPoint(rng = Math.random): [number, number, number] {
  for (let k = 0; k < 200; k++) {
    const x = -7.6 + rng() * 19, z = -29.5 + rng() * 51;
    const y = groundBelow(x, z);
    if (y < -1) continue;
    const e = 0.5;
    if (groundBelow(x + e, z, y + 0.3) < y - 0.3 || groundBelow(x - e, z, y + 0.3) < y - 0.3) continue;
    if (groundBelow(x, z + e, y + 0.3) < y - 0.3 || groundBelow(x, z - e, y + 0.3) < y - 0.3) continue;
    return [x, y, z];
  }
  return [0, 0, 12];
}

function tileTexture(base: string, line: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = base; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = line; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 125, 125);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const TIER_COLORS: [string, string][] = [
  ['#aab7cc', '#8e9bb2'], ['#919eb6', '#77849c'], ['#7b88a0', '#636f87'], ['#5f7f78', '#4b6660'], ['#9a8467', '#7f6b52'],
];

export function buildArenaMeshes(scene: THREE.Scene): void {
  const mats = TIER_COLORS.map(([a, b]) => new THREE.MeshStandardMaterial({ map: tileTexture(a, b), roughness: 0.85, metalness: 0 }));
  for (const b of blocks) {
    const geo = new THREE.BoxGeometry(b.hx * 2, b.hy * 2, b.hz * 2);
    // scale UVs so tiles are ~1.5m on every face
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i));
      const u = nx > 0.5 ? pos.getZ(i) : pos.getX(i);
      const v = ny > 0.5 ? pos.getZ(i) : pos.getY(i);
      uv.setXY(i, u / 1.5, v / 1.5);
    }
    const m = new THREE.Mesh(geo, mats[b.tier]);
    m.position.set(b.cx, b.cy, b.cz);
    m.rotation.x = b.a;
    m.receiveShadow = true;
    scene.add(m);
  }
  // faint edge warning strip on the lower floor's open edges (visual only, no collision)
  const stripMat = new THREE.MeshBasicMaterial({ color: 0xffc86b, transparent: true, opacity: 0.35 });
  const mk = (w: number, d: number, x: number, z: number) => {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(w, d), stripMat);
    s.rotation.x = -Math.PI / 2; s.position.set(x, 0.012, z); scene.add(s);
  };
  mk(0.25, 18, -7.87, 13); mk(0.25, 6, 7.87, 7); mk(0.25, 9.5, 7.87, 17.25); mk(16, 0.25, 0, 21.87);
}
