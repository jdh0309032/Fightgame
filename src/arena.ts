import * as THREE from 'three';

/** What a surface is made of: drives friction and look. */
export type Surface = 'paver' | 'stone' | 'mud' | 'slate' | 'ice' | 'moss' | 'wood' | 'rock';
const FRICTION: Record<Surface, number> = { paver: 1, stone: 1, mud: 1.5, slate: 0.9, ice: 0.22, moss: 1.2, wood: 0.85, rock: 1.05 };

/** Solid block, optionally tilted around the X axis (ramps run along +z, downhill when a > 0). */
export interface Block {
  cx: number; cy: number; cz: number;
  hx: number; hy: number; hz: number;
  a: number; ca: number; sa: number;
  surf: Surface;
  fric: number;
}

export interface Contact { nx: number; ny: number; nz: number; depth: number; hit: boolean; fric: number }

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
  // centre = topCentre - R*(0,hy,0), R*(0,hy,0) = (0, hy*ca, hy*sa)
  blocks.push({ cx: (x0 + x1) / 2, cy: ty - hy * ca, cz: tz - hy * sa, hx: (x1 - x0) / 2, hy, hz, a, ca, sa, surf, fric: FRICTION[surf] });
}

// Layout (y up, +z downhill, away from the camera)
box(-8, 8, -30, -19, 6, 'paver');                 // upper plateau: old paving
box(-2.6, 2.6, -25.4, -22, 6.45, 'rock', 5.5);     // low rock dais on the plateau
box(8, 11.6, -24, -20.6, 6, 'paver');             // plateau shoulder to the bypass
box(-7, 7, -19, -16, 4.8, 'stone');               // step 1
box(-7, 7, -16, -13, 3.6, 'stone');               // step 2
box(-7, 7, -13, -10, 2.4, 'stone');               // step 3
ramp(-7, 7, -10, 2.4, 4, 0, 'mud');               // wide muddy slope (grippy)
box(-8, 8, 4, 10, 0, 'slate');                    // lower floor: wet slate
box(-8, 8, 10, 16, 0, 'ice');                     //   slick glaze band (open sides!)
box(-8, 8, 16, 22, 0, 'moss');                    //   mossy far end
box(3, 5.6, 6.4, 8.6, 0.42, 'rock', -0.5);        // low rock ledges to flow over
box(-5.8, -3, 17.2, 19.6, 0.42, 'rock', -0.5);
ramp(10, 11.6, -20.6, 6, 10, 0, 'wood', 0.5);     // narrow plank bypass
box(8, 11.6, 10, 12.5, 0, 'wood');                // bypass joins the lower floor

export const ARENA_BLOCKS: readonly Block[] = blocks;
export const FALL_Y = -5;
export const SPAWNS: [number, number][] = [[-5, -27], [-1.7, -27.5], [1.7, -27.5], [5, -27]];
export const SPAWN_Y = 6;

/** Push sphere (p[o..o+2], radius r) out of all blocks. Writes the most floor-like contact into out. */
export function collideSphere(p: Float32Array, o: number, r: number, out: Contact): void {
  out.hit = false; out.ny = -2; out.depth = 0; out.fric = 1;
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

const PAINT: Record<Surface | 'cliff', Painter> = {
  paver(g, S, rnd) {
    g.fillStyle = '#4a4740'; g.fillRect(0, 0, S, S);
    const rows = 4, rh = S / rows;
    for (let r = 0; r < rows; r++) {
      let x = r % 2 ? -rh * 0.5 : 0;
      while (x < S) {
        const w = rh * (0.8 + rnd() * 0.7);
        g.fillStyle = hsl(38 + rnd() * 14, 12 + rnd() * 8, 52 + rnd() * 12);
        g.beginPath(); g.roundRect(x + 3, r * rh + 3, w - 6, rh - 6, 7); g.fill();
        g.fillStyle = 'rgba(255,255,255,.08)'; g.fillRect(x + 6, r * rh + 5, w - 12, 4);
        x += w;
      }
    }
    speckle(g, S, rnd, 900, 40, 10, 45, 20, 1.6);
  },
  stone(g, S, rnd) {
    g.fillStyle = '#6d7480'; g.fillRect(0, 0, S, S);
    speckle(g, S, rnd, 1400, 215, 8, 46, 22, 2);
    g.strokeStyle = 'rgba(30,34,40,.7)'; g.lineWidth = 2;
    for (let c = 0; c < 5; c++) {
      g.beginPath(); let x = rnd() * S, y = rnd() * S; g.moveTo(x, y);
      for (let k = 0; k < 6; k++) { x += (rnd() - 0.5) * 50; y += (rnd() - 0.5) * 50; g.lineTo(x, y); }
      g.stroke();
    }
    g.strokeStyle = 'rgba(20,22,28,.9)'; g.lineWidth = 4; g.strokeRect(2, 2, S - 4, S - 4);
  },
  mud(g, S, rnd) {
    g.fillStyle = '#5b4330'; g.fillRect(0, 0, S, S);
    speckle(g, S, rnd, 500, 26, 35, 30, 16, 9);
    speckle(g, S, rnd, 1200, 30, 25, 38, 18, 2);
    for (let i = 0; i < 9; i++) { // wet puddles
      g.fillStyle = 'rgba(40,28,20,.55)';
      g.beginPath(); g.ellipse(rnd() * S, rnd() * S, 10 + rnd() * 26, 5 + rnd() * 12, rnd() * 3, 0, Math.PI * 2); g.fill();
    }
  },
  slate(g, S, rnd) {
    g.fillStyle = '#20262f'; g.fillRect(0, 0, S, S);
    const n = 2, t = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.fillStyle = hsl(212, 14, 30 + rnd() * 8);
      g.fillRect(i * t + 3, j * t + 3, t - 6, t - 6);
    }
    speckle(g, S, rnd, 700, 212, 10, 34, 14, 1.4);
  },
  ice(g, S, rnd) {
    const gr = g.createLinearGradient(0, 0, S, S);
    gr.addColorStop(0, '#9fd6ea'); gr.addColorStop(1, '#c9eef7');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1.5;
    for (let i = 0; i < 26; i++) {
      const x = rnd() * S, y = rnd() * S, l = 20 + rnd() * 60, a = rnd() * Math.PI;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    speckle(g, S, rnd, 200, 195, 50, 85, 10, 2);
  },
  moss(g, S, rnd) {
    g.fillStyle = '#35512c'; g.fillRect(0, 0, S, S);
    speckle(g, S, rnd, 2200, 100, 35, 34, 22, 2.4);
    g.strokeStyle = 'rgba(150,200,90,.5)'; g.lineWidth = 1;
    for (let i = 0; i < 400; i++) {
      const x = rnd() * S, y = rnd() * S;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 4, y - 3 - rnd() * 5); g.stroke();
    }
  },
  wood(g, S, rnd) {
    const n = 4, w = S / n;
    for (let i = 0; i < n; i++) {
      g.fillStyle = hsl(28, 38, 34 + rnd() * 10); g.fillRect(0, i * w, S, w);
      g.strokeStyle = 'rgba(40,22,10,.35)'; g.lineWidth = 1;
      for (let k = 0; k < 7; k++) {
        const y = i * w + rnd() * w;
        g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= S; x += 16) g.lineTo(x, y + Math.sin(x * 0.05 + k) * 2);
        g.stroke();
      }
      g.fillStyle = 'rgba(20,10,5,.8)'; g.fillRect(0, i * w, S, 3);
      g.fillStyle = '#2a1a10'; g.beginPath(); g.arc(12, i * w + w / 2, 3, 0, 7); g.arc(S - 12, i * w + w / 2, 3, 0, 7); g.fill();
    }
  },
  rock(g, S, rnd) {
    g.fillStyle = '#5c5850'; g.fillRect(0, 0, S, S);
    speckle(g, S, rnd, 300, 40, 8, 45, 24, 10);
    speckle(g, S, rnd, 1500, 40, 6, 45, 25, 1.8);
  },
  cliff(g, S, rnd) {
    g.fillStyle = '#2c2a2e'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 70; i++) {
      g.fillStyle = hsl(260, 6, 16 + rnd() * 18); g.globalAlpha = 0.6;
      g.fillRect(rnd() * S, 0, 2 + rnd() * 10, S);
    }
    g.globalAlpha = 1;
    speckle(g, S, rnd, 900, 260, 6, 30, 20, 2);
    const gr = g.createLinearGradient(0, 0, 0, 30);
    gr.addColorStop(0, 'rgba(120,150,90,.6)'); gr.addColorStop(1, 'rgba(120,150,90,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, 30); // moss lip along the top edge
  },
};

const ROUGH: Record<Surface | 'cliff', number> = { paver: 0.85, stone: 0.8, mud: 0.5, slate: 0.35, ice: 0.08, moss: 0.95, wood: 0.75, rock: 0.9, cliff: 0.95 };
const TILE: Record<Surface | 'cliff', number> = { paver: 2.4, stone: 3, mud: 3.5, slate: 2.2, ice: 4, moss: 3, wood: 1.6, rock: 1.8, cliff: 4 };

function makeMaterial(kind: Surface | 'cliff', seed: number) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  PAINT[kind](g, S, seeded(seed));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: t, roughness: ROUGH[kind], metalness: 0, envMapIntensity: kind === 'ice' || kind === 'slate' ? 1.3 : 0.6 });
}

export function buildArenaMeshes(scene: THREE.Scene): void {
  const mats = new Map<Surface | 'cliff', THREE.MeshStandardMaterial>();
  const mat = (k: Surface | 'cliff') => {
    if (!mats.has(k)) mats.set(k, makeMaterial(k, 7 + mats.size * 131));
    return mats.get(k)!;
  };
  for (const b of blocks) {
    const geo = new THREE.BoxGeometry(b.hx * 2, b.hy * 2, b.hz * 2);
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    const top = TILE[b.surf], side = b.surf === 'rock' ? TILE.rock : TILE.cliff;
    for (let i = 0; i < uv.count; i++) {
      const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i));
      const k = ny > 0.5 ? top : side;
      const u = (nx > 0.5 ? pos.getZ(i) : pos.getX(i)) + (ny > 0.5 ? b.cx : 0);
      // side faces: v=1 at the top edge so the moss lip sits on the rim
      const v = ny > 0.5 ? pos.getZ(i) + b.cz : pos.getY(i) - b.hy;
      uv.setXY(i, u / k, ny > 0.5 ? v / k : 1 + v / k);
    }
    // BoxGeometry groups: +x, -x, +y, -y, +z, -z
    const sideMat = b.surf === 'rock' ? mat('rock') : mat('cliff');
    const m = new THREE.Mesh(geo, [sideMat, sideMat, mat(b.surf), sideMat, sideMat, sideMat]);
    m.position.set(b.cx, b.cy, b.cz);
    m.rotation.x = b.a;
    m.receiveShadow = true;
    m.castShadow = b.surf === 'rock';
    scene.add(m);
  }

  // rock pillars holding the arena up out of the abyss (visual only, all below the playable surface)
  const pillarMat = mat('cliff');
  const pillar = (x: number, z: number, r: number, h: number, top = -2.9) => {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.35, h, 9, 1), pillarMat);
    p.position.set(x, top - h / 2, z); p.rotation.y = x * 1.7 + z;
    scene.add(p);
  };
  pillar(0, -24.5, 6, 34); pillar(0, -14.5, 5, 30); pillar(0, -3, 4, 26, -1.2);
  pillar(-3, 9, 5, 30); pillar(3.5, 17, 5.5, 32); pillar(10.8, -5, 1.4, 24, -0.4);

  // drifting rock islands far below for depth
  const rnd = seeded(99);
  for (let i = 0; i < 14; i++) {
    const r = 1 + rnd() * 3;
    const isl = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), pillarMat);
    const side = rnd() < 0.5 ? -1 : 1;
    isl.position.set(side * (14 + rnd() * 22), -10 - rnd() * 22, -34 + rnd() * 66);
    isl.scale.y = 0.6; isl.rotation.set(rnd() * 3, rnd() * 3, 0);
    scene.add(isl);
  }

  // faint warning glow on the lower floor's open edges (visual only, no collision)
  const stripMat = new THREE.MeshBasicMaterial({ color: 0xffc86b, transparent: true, opacity: 0.28 });
  const mk = (w: number, d: number, x: number, z: number) => {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(w, d), stripMat);
    s.rotation.x = -Math.PI / 2; s.position.set(x, 0.012, z); scene.add(s);
  };
  mk(0.2, 18, -7.9, 13); mk(0.2, 6, 7.9, 7); mk(0.2, 9.5, 7.9, 17.25); mk(16, 0.2, 0, 21.9);
}
