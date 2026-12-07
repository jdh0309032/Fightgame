import { N, MAX_MASS, type Slime } from './xpbd';

/**
 * Absorption: mass doesn't teleport. Blobs peel off the victim (or a pellet),
 * stretch into a strand and get sucked into one of the eater's nodes.
 * While a blob is near its source it is drawn into the source's surface, then into the eater's,
 * so the marching-cubes fields fuse and pinch like real goo.
 */
interface Drop {
  sx: number; sy: number; sz: number;   // start
  r0: number;
  node: number;                         // eater node it flows into
  delay: number;
}
interface Flow {
  from: Slime | null;
  to: Slime;
  drops: Drop[];
  t: number;
  travel: number;
  massPerDrop: number;
  arrived: number;
}

export interface Ball { x: number; y: number; z: number; r: number }

const flows: Flow[] = [];

export function resetFlows() { flows.length = 0; }

function nodePos(s: Slime, i: number): [number, number, number] {
  return [s.x[i * 3], s.x[i * 3 + 1], s.x[i * 3 + 2]];
}

/** Nodes of `s` sorted by distance to a point. */
function nodesNear(s: Slime, x: number, y: number, z: number): number[] {
  const idx = Array.from({ length: N }, (_, i) => i);
  const d = (i: number) => (s.x[i * 3] - x) ** 2 + (s.x[i * 3 + 1] - y) ** 2 + (s.x[i * 3 + 2] - z) ** 2;
  return idx.sort((a, b) => d(a) - d(b));
}

/** Peel `count` blobs (or all nodes when whole) off `from` and pour them into `to`. */
export function flowFromSlime(from: Slime, to: Slime, mass: number, whole: boolean) {
  const [tx, ty, tz] = to.com;
  const order = nodesNear(from, tx, ty, tz);
  const count = whole ? N : Math.max(2, Math.min(7, Math.round((mass / from.mass) * N * 1.3)));
  const pick = order.slice(0, count);
  const eaterNodes = nodesNear(to, to.com[0], to.com[1], to.com[2]); // pour into the eater's core, not its skin
  const rv = 0.5 * from.scale;
  const r0 = whole ? rv : rv * Math.min(0.85, 0.45 + (mass / from.mass) * 0.8);
  const drops: Drop[] = pick.map((n, k) => {
    const [sx, sy, sz] = nodePos(from, n);
    return { sx, sy, sz, r0, node: eaterNodes[k % 6], delay: whole ? k * 0.035 : k * 0.05 };
  });
  flows.push({ from, to, drops, t: 0, travel: whole ? 0.5 : 0.45, massPerDrop: mass / count, arrived: 0 });
}

export function flowFromPoint(x: number, y: number, z: number, r: number, to: Slime, mass: number) {
  const n = nodesNear(to, x, y, z)[0];
  flows.push({ from: null, to, drops: [{ sx: x, sy: y, sz: z, r0: r, node: n, delay: 0 }], t: 0, travel: 0.28, massPerDrop: mass, arrived: 0 });
}

const ease = (u: number) => u * u * (3 - 2 * u);

export function updateFlows(dt: number) {
  for (let f = flows.length - 1; f >= 0; f--) {
    const fl = flows[f];
    fl.t += dt;
    let done = 0;
    for (const d of fl.drops) {
      const u = (fl.t - d.delay) / fl.travel;
      if (u >= 1) {
        done++;
        if (u - dt / fl.travel < 1 && fl.to.alive) fl.to.targetMass = Math.min(MAX_MASS, fl.to.targetMass + fl.massPerDrop); // arrives exactly once
      }
    }
    if (done === fl.drops.length || (!fl.to.alive && fl.t > 0.1)) flows.splice(f, 1);
  }
}

/** Extra metaballs each slime's surface should include this frame. */
export function ballsFor(s: Slime, out: Ball[]): Ball[] {
  out.length = 0;
  for (const fl of flows) {
    if (fl.from !== s && fl.to !== s) continue;
    if (!fl.to.alive) continue;
    for (const d of fl.drops) {
      const u = Math.max(0, Math.min(1, (fl.t - d.delay) / fl.travel));
      if (u >= 1) continue;
      const [ex, ey, ez] = nodePos(fl.to, d.node);
      // a strand: head blob plus two thinner trailing beads
      for (let b = 0; b < 3; b++) {
        const ub = Math.max(0, u - b * 0.16);
        const owner = ub < 0.45 && fl.from ? fl.from : fl.to;
        if (owner !== s) continue;
        const e = ease(ub);
        const arc = Math.sin(Math.PI * e) * 0.35 * d.r0 * 2;
        const shrink = 1 - 0.45 * e;
        out.push({
          x: d.sx + (ex - d.sx) * e,
          y: d.sy + (ey - d.sy) * e + arc,
          z: d.sz + (ez - d.sz) * e,
          r: d.r0 * shrink * (b === 0 ? 1 : b === 1 ? 0.62 : 0.4),
        });
      }
    }
  }
  return out;
}
