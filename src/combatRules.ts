import { N, MIN_MASS, type Slime } from './xpbd';
import { flowFromSlime } from './absorb';

export type CombatKind = 'pounce' | 'swallow' | 'bite' | 'bump';
export interface CombatEvent { kind: CombatKind; winner: Slime; loser: Slime; amount: number; killed: boolean }

const FRONT_COS = Math.cos(Math.PI / 6); // ±30°
const SWALLOW_RATIO = 1.5;   // head-on / engulf: this much bigger to swallow whole
const CHOMP_SHARE = 0.35;    // head-on, a bit bigger: takes a mouthful only
const BITE_SHARE = 0.25;
const BITE_COOLDOWN = 1.3;
const pairCooldown = new Map<string, number>();

export function resetCombat() { pairCooldown.clear(); }

function contacts(a: Slime, b: Slime): number {
  const rr = (a.nodeR + b.nodeR) * 1.05, r2 = rr * rr;
  let n = 0;
  for (let i = 0; i < N; i++) {
    const oa = i * 3;
    for (let j = 0; j < N; j++) {
      const ob = j * 3;
      const dx = a.x[oa] - b.x[ob], dy = a.x[oa + 1] - b.x[ob + 1], dz = a.x[oa + 2] - b.x[ob + 2];
      if (dx * dx + dy * dy + dz * dz < r2) n++;
    }
  }
  return n;
}

/**
 * Is `b` in `a`'s mouth? Inside a ±30° cone AND within a mouth whose width doesn't grow with `a`:
 * a big body's front arc is long, so without this anything touching its flank would count as "in front".
 */
function faces(a: Slime, b: Slime): boolean {
  const dx = b.com[0] - a.com[0], dz = b.com[2] - a.com[2];
  const d = Math.hypot(dx, dz);
  if (d < 1e-4) return false;
  const along = dx * a.dirX + dz * a.dirZ;
  if (along / d < FRONT_COS) return false;
  const lateral = Math.abs(dx * a.dirZ - dz * a.dirX);
  const mouth = 0.45 + 0.35 * Math.min(a.radius, 1.2) + b.radius * 0.5;
  return lateral < mouth;
}

/** Share of `top`'s nodes that sit horizontally over `bottom`'s footprint. */
function coverOverlap(top: Slime, bottom: Slime): number {
  let rad = 0;
  for (let i = 0; i < N; i++) {
    rad = Math.max(rad, Math.hypot(bottom.x[i * 3] - bottom.com[0], bottom.x[i * 3 + 2] - bottom.com[2]));
  }
  rad += bottom.nodeR;
  let n = 0;
  for (let i = 0; i < N; i++) {
    if (Math.hypot(top.x[i * 3] - bottom.com[0], top.x[i * 3 + 2] - bottom.com[2]) < rad) n++;
  }
  return n / N;
}

function isPouncing(top: Slime, bottom: Slime): boolean {
  return top.minY > bottom.com[1] - 0.05 && top.comV[1] < -0.6;
}

/** Heavy, damped shove apart (no ball-like bounce). */
function shove(a: Slime, b: Slime, strength: number) {
  let dx = b.com[0] - a.com[0], dz = b.com[2] - a.com[2];
  const d = Math.hypot(dx, dz) || 1;
  dx /= d; dz /= d;
  const tot = a.mass + b.mass;
  const ka = strength * (b.mass / tot), kb = strength * (a.mass / tot);
  for (let i = 0; i < N; i++) {
    const o = i * 3;
    a.v[o] -= dx * ka; a.v[o + 2] -= dz * ka;
    b.v[o] += dx * kb; b.v[o + 2] += dz * kb;
  }
}

function take(winner: Slime, loser: Slime, amount: number, kind: CombatKind, out: CombatEvent[]) {
  if (loser.remote) return; // the victim's own client judges its losses
  const have = Math.min(loser.mass, loser.targetMass);
  const whole = amount >= have - 1e-6 || have - amount < MIN_MASS;
  const got = whole ? have : amount;
  // mass travels as strands of goo; the eater grows as each blob arrives, the victim shrinks smoothly
  flowFromSlime(loser, winner, got, whole);
  if (whole) loser.alive = false;
  else loser.targetMass = have - got;
  out.push({ kind, winner, loser, amount: got, killed: whole });
}

/**
 * Each touching pair is judged once, top to bottom:
 * 1) pounce from above  2) head-on  3) front bites side/back  4) side/back graze.
 */
export function resolveCombat(slimes: Slime[], dt: number, out: CombatEvent[]) {
  for (const [k, t] of pairCooldown) {
    if (t - dt <= 0) pairCooldown.delete(k); else pairCooldown.set(k, t - dt);
  }
  for (let i = 0; i < slimes.length; i++) {
    for (let j = i + 1; j < slimes.length; j++) {
      const a = slimes[i], b = slimes[j];
      if (!a.alive || !b.alive || a.transitT > 0 || b.transitT > 0 || (a.remote && b.remote)) continue;
      const cd = Math.hypot(a.com[0] - b.com[0], a.com[1] - b.com[1], a.com[2] - b.com[2]);
      if (cd > (a.radius + b.radius) * 2) continue;
      if (contacts(a, b) === 0) continue;
      const key = a.id + ':' + b.id;
      if (pairCooldown.has(key)) continue;

      // 0) engulfed: one body is sitting right inside the other -> the bigger one just swallows it
      const hd = Math.hypot(a.com[0] - b.com[0], a.com[2] - b.com[2]);
      const big0 = a.mass >= b.mass ? a : b, small0 = big0 === a ? b : a;
      if (hd < big0.radius * 0.6 && Math.abs(a.com[1] - b.com[1]) < big0.radius && big0.mass > small0.mass * SWALLOW_RATIO) {
        take(big0, small0, small0.mass, 'swallow', out);
        pairCooldown.set(key, 0.5);
        continue;
      }

      // 1) pounce from above
      const top = isPouncing(a, b) ? a : isPouncing(b, a) ? b : null;
      if (top) {
        const bottom = top === a ? b : a;
        const cover = coverOverlap(top, bottom);
        if (cover > 0.05) {
          if (top.mass > bottom.mass) take(top, bottom, bottom.mass, 'pounce', out);
          else take(top, bottom, bottom.mass * cover * 0.8, 'pounce', out);
          pairCooldown.set(key, BITE_COOLDOWN);
          continue;
        }
      }

      const af = faces(a, b), bf = faces(b, a);
      // 2) head-on
      if (af && bf) {
        const big = a.mass >= b.mass ? a : b, small = big === a ? b : a;
        if (big.mass > small.mass * SWALLOW_RATIO) take(big, small, small.mass, 'swallow', out);
        else if (big.mass > small.mass * 1.1) { take(big, small, small.mass * CHOMP_SHARE, 'bite', out); shove(big, small, 3.4); }
        else { shove(a, b, 3.2); out.push({ kind: 'bump', winner: a, loser: b, amount: 0, killed: false }); }
        pairCooldown.set(key, 0.5);
        continue;
      }
      // 3) front bites side/back (size doesn't matter)
      if (af !== bf) {
        const biter = af ? a : b, victim = af ? b : a;
        if (victim.hurtT <= 0) {
          take(biter, victim, victim.mass * BITE_SHARE, 'bite', out);
          victim.hurtT = BITE_COOLDOWN;
          shove(biter, victim, 3.0);
        }
        pairCooldown.set(key, 0.35);
        continue;
      }
      // 4) side/back graze
      shove(a, b, 1.8);
      pairCooldown.set(key, 0.4);
    }
  }
}
