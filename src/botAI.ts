import type { Slime } from './xpbd';

/** High spots to lurk on (vanity counter, toilet rim). */
import { ZONE } from './arena';
const { vanity: OV, toilet: OT } = ZONE;
const PERCHES: [number, number][] = ([[7.4, 21, OV], [9.5, 19, OV], [17.5, 21, OV], [13, 19, OV], [16.5, 25, OV], [-14.3, 19.5, OT], [-9.7, 19.5, OT]] as const)
  .map(([x, z, o]) => [x + o[0], z + o[1]]);

export type Persona = 'biter' | 'pouncer' | 'collector';
export interface Pellet { x: number; y: number; z: number; alive: boolean }

export class Bot {
  think = 0;
  wantX = 0; wantZ = 1; want = 0;
  stuck = 0;
  detour = 0;
  detourT = 0;
  perch: [number, number] | null = null;
  constructor(public slime: Slime, public persona: Persona) {}

  update(dt: number, all: Slime[], pellets: Pellet[]) {
    const me = this.slime;
    if (!me.alive) { me.inS = 0; return; }
    this.think -= dt;
    if (this.think <= 0) {
      this.think = 0.12 + Math.random() * 0.1;
      this.decide(all, pellets);
    }
    me.inX = this.wantX; me.inZ = this.wantZ; me.inS = this.want;
  }

  private decide(all: Slime[], pellets: Pellet[]) {
    const me = this.slime;
    const [mx, my, mz] = me.com;
    const others = all.filter((s) => s !== me && s.alive);
    let gx = 0, gz = 0, str = 0.8;

    const nearestPellet = (filter?: (p: Pellet) => boolean): Pellet | null => {
      let best: Pellet | null = null, bd = Infinity;
      for (const p of pellets) {
        if (!p.alive || (filter && !filter(p))) continue;
        const d = Math.hypot(p.x - mx, p.z - mz) + Math.abs(p.y - my) * 2.5;
        if (d < bd) { bd = d; best = p; }
      }
      return best;
    };
    const goTo = (x: number, z: number, s = 0.8) => {
      const dx = x - mx, dz = z - mz, d = Math.hypot(dx, dz) || 1;
      gx = dx / d; gz = dz / d; str = Math.min(s, 0.25 + d * 0.3);
    };

    if (this.persona === 'biter') {
      // hunt the nearest slime, approaching its side/back
      let tgt: Slime | null = null, bd = Infinity;
      for (const o of others) {
        const d = Math.hypot(o.com[0] - mx, o.com[2] - mz) + Math.abs(o.com[1] - my) * 3;
        if (d < bd) { bd = d; tgt = o; }
      }
      if (tgt && bd < 16) {
        const back = tgt.radius + me.radius + 0.8;
        const bx = tgt.com[0] - tgt.dirX * back, bz = tgt.com[2] - tgt.dirZ * back;
        const tdx = mx - tgt.com[0], tdz = mz - tgt.com[2];
        const td = Math.hypot(tdx, tdz) || 1;
        const inItsFront = (tdx * tgt.dirX + tdz * tgt.dirZ) / td > 0.6;
        if (td < back + 0.6 && !inItsFront) goTo(tgt.com[0], tgt.com[2], 1);
        else if (inItsFront && tgt.mass > me.mass * 0.9) goTo(mx + tgt.dirZ * 3, mz - tgt.dirX * 3, 1); // sidestep its mouth
        else goTo(bx, bz, 1);
      } else {
        const p = nearestPellet();
        if (p) goTo(p.x, p.z);
      }
    } else if (this.persona === 'pouncer') {
      // drop onto anyone below a ledge, otherwise hang around the upper tiers
      let pounce: Slime | null = null, bd = Infinity;
      for (const o of others) {
        const dy = my - o.com[1];
        const dh = Math.hypot(o.com[0] - mx, o.com[2] - mz);
        if (dy > 0.8 && dh < 7 && dh < bd) { pounce = o; bd = dh; }
      }
      if (pounce) {
        // lead the target a little and commit over the lip
        goTo(pounce.com[0] + pounce.comV[0] * 0.5, pounce.com[2] + pounce.comV[2] * 0.5, 1);
      } else {
        const p = nearestPellet((q) => q.y > 2.2);
        if (p && Math.hypot(p.x - mx, p.z - mz) < 9) goTo(p.x, p.z, 0.7);
        else {
          if (!this.perch || Math.hypot(this.perch[0] - mx, this.perch[1] - mz) < 1.2 || Math.random() < 0.02) {
            this.perch = PERCHES[Math.floor(Math.random() * PERCHES.length)]; // around the vanity top
          }
          goTo(this.perch[0], this.perch[1], 0.6);
        }
      }
    } else {
      // collector: pellets only, keeps away from everyone
      const p = nearestPellet();
      if (p) goTo(p.x, p.z, 0.75);
      for (const o of others) {
        const dx = mx - o.com[0], dz = mz - o.com[2], d = Math.hypot(dx, dz);
        if (d < 3.6 && d > 1e-3) { gx += dx / d * (3.6 - d) * 0.7; gz += dz / d * (3.6 - d) * 0.7; }
      }
    }

    // everyone: don't walk into a bigger slime's mouth
    if (this.persona !== 'biter') {
      for (const o of others) {
        if (o.mass < me.mass * 1.1) continue;
        const dx = mx - o.com[0], dz = mz - o.com[2], d = Math.hypot(dx, dz);
        if (d < 4.5 && d > 1e-3 && (dx * o.dirX + dz * o.dirZ) / d > 0.6) { gx += dx / d * 1.2; gz += dz / d * 1.2; }
      }
    }

    let gl = Math.hypot(gx, gz);
    if (gl < 1e-4) { this.want = 0; return; }
    gx /= gl; gz /= gl;

    // too-tall ledge ahead, or stuck against something: slide along it for a moment
    const spd = Math.hypot(me.comV[0], me.comV[2]);
    if (this.want > 0.4 && spd < 0.35) this.stuck += 0.15; else this.stuck = Math.max(0, this.stuck - 0.1);
    if ((!me.canClimb && me.stepAhead > 0.15) || this.stuck > 1) {
      if (this.detour === 0) this.detour = Math.random() < 0.5 ? 1 : -1;
      this.detourT = 1.2;
      this.stuck = 0;
    }
    if (this.detourT > 0) {
      this.detourT -= 0.15;
      const lx = -gz * this.detour, lz = gx * this.detour;
      gx = gx * 0.25 + lx; gz = gz * 0.25 + lz;
      gl = Math.hypot(gx, gz); gx /= gl; gz /= gl;
    } else this.detour = 0;
    this.wantX = gx; this.wantZ = gz; this.want = str;
  }
}
