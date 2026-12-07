import { collideSphere, groundBelow, ROOM, type Contact } from './arena';

/** Player-tweakable feel (0..1). */
export const tune = { viscosity: 0.22, gather: 0.36, edgeHold: 0.5 };

export const N = 16;
export const BASE_MASS = 1;
export const MIN_MASS = 0.32;
export const RESPAWN_MASS = 0.5;
/** Hard size cap (10 L): keeps the biggest goo inside the room. */
export const MAX_MASS = 40;
const MAX_RISE = 10, MAX_FALL = 30, MAX_RUN = 16, MAX_LAUNCH = 24; // node speed limits (m/s)
export const SUBSTEPS = 4;
const GRAVITY = -16;
const TURN_RATE = 2.4;          // rad/s, max heading change
const OVERHANG_CUTOFF = 0.45;
const YIELD = 0.1;              // strain before rest length starts to creep
// rest shape is a low, wide goo dome, not a droplet
const SHAPE_W = 0.92, SHAPE_H = 0.24;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// all-pairs cluster topology (shared by every slime)
const PI: number[] = [], PJ: number[] = [];
for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) { PI.push(i); PJ.push(j); }
export const NPAIRS = PI.length;

const contact: Contact = { nx: 0, ny: 0, nz: 0, depth: 0, hit: false, fric: 1, side: false, sideWall: false };

export class Slime {
  x = new Float32Array(N * 3);
  p = new Float32Array(N * 3);
  v = new Float32Array(N * 3);
  grounded = new Uint8Array(N);
  wall = new Uint8Array(N);
  rest = new Float32Array(NPAIRS);
  orig = new Float32Array(NPAIRS);

  mass = BASE_MASS;
  targetMass = BASE_MASS;
  scale = 1;
  heading = 0;           // radians, 0 = +z
  inX = 0; inZ = 0; inS = 0; // desired direction + strength 0..1

  com = [0, 0, 0];
  comV = [0, 0, 0];
  groundedRatio = 0;
  groundedCount = 0;
  overhang = false;
  unsupported = false;
  floorFric = 1;
  stepAhead = 0;        // height of the ledge in front of us
  canClimb = true;      // ledges lower than our own height can be climbed
  grade = 0;            // rise per metre along our heading on a ramp (+ up, - down)
  // ^ floorFric: average grip of what we're standing on (ice ≪ mud)
  released = false;
  descendT = 0;
  minY = 0;

  alive = true;
  respawnT = 0;
  /** Inside a pipe (gimmick): not simulated or drawn until it pops out. */
  transitT = 0;
  /** Seconds left of a deliberate launch (trampoline, geyser): the rise speed limit is lifted meanwhile. */
  launchT = 0;
  /** 0..1: how much of the body is afloat in water (set by the map each step): steering works while swimming. */
  swim = 0;
  /** Not drawn (inside a pipe). */
  hidden = false;
  /** Hidden in plain sight (foam, inside a sponge or a bottle): bots don't see it. Set by the map each step. */
  conceal = false;
  id = '';
  /** Driven by another client's broadcast; we only render it and collide against it. */
  remote = false;
  net = new Float32Array(N * 3);
  netV = [0, 0, 0];
  netAt = 0;
  hurtT = 0;      // bite immunity
  name: string;
  color: number;
  isPlayer: boolean;

  constructor(name: string, color: number, isPlayer = false) {
    this.name = name; this.color = color; this.isPlayer = isPlayer;
  }

  get nodeR() { return 0.34 * this.scale; }
  get nodeMass() { return this.mass / N; }
  /** Rough standing height of the mound; sets which ledges are climbable. */
  get height() { return 0.95 * this.scale; }
  get radius() { return 0.95 * this.scale; }
  get dirX() { return Math.sin(this.heading); }
  get dirZ() { return Math.cos(this.heading); }

  spawn(x: number, y: number, z: number, mass: number, heading = 0) {
    this.mass = this.targetMass = mass;
    this.scale = Math.cbrt(mass / BASE_MASS);
    this.heading = heading;
    const RW = SHAPE_W * this.scale, RH = SHAPE_H * this.scale;
    const ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      // bottom-heavy: more nodes near the floor, a few heaped on top
      const yy = 1 - Math.pow(i / (N - 1), 0.8) * 2, rr = Math.sqrt(Math.max(0, 1 - yy * yy)), th = ga * i;
      const o = i * 3;
      this.x[o] = x + Math.cos(th) * rr * RW;
      this.x[o + 1] = y + RH + 0.45 + yy * RH;
      this.x[o + 2] = z + Math.sin(th) * rr * RW;
      this.v[o] = this.v[o + 1] = this.v[o + 2] = 0;
    }
    for (let k = 0; k < NPAIRS; k++) {
      const a = PI[k] * 3, b = PJ[k] * 3;
      const d = Math.hypot(this.x[a] - this.x[b], this.x[a + 1] - this.x[b + 1], this.x[a + 2] - this.x[b + 2]);
      this.rest[k] = this.orig[k] = d;
    }
    this.alive = true; this.hidden = false; this.conceal = false; this.transitT = 0; this.launchT = 0; this.swim = 0; this.released = false; this.overhang = false; this.descendT = 0; this.hurtT = 0.8;
    this.computeCOM();
  }

  /** Rescale the whole cluster about its centre so constraints don't explode on mass change. */
  setMass(m: number) {
    const s = Math.cbrt(Math.max(m, 0.01) / BASE_MASS);
    const k = s / this.scale;
    this.mass = m; this.scale = s;
    if (Math.abs(k - 1) < 1e-6) return;
    this.computeCOM();
    const [cx, cy, cz] = this.com;
    let lowest = Infinity;
    for (let i = 0; i < N; i++) lowest = Math.min(lowest, this.x[i * 3 + 1]);
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      this.x[o] = cx + (this.x[o] - cx) * k;
      this.x[o + 1] = cy + (this.x[o + 1] - cy) * k + (k > 1 ? (cy - lowest) * (k - 1) : 0); // grow upward, not into floor
      this.x[o + 2] = cz + (this.x[o + 2] - cz) * k;
    }
    for (let q = 0; q < NPAIRS; q++) { this.rest[q] *= k; this.orig[q] *= k; }
  }

  computeCOM() {
    let x = 0, y = 0, z = 0, vx = 0, vy = 0, vz = 0, mn = Infinity;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      x += this.x[o]; y += this.x[o + 1]; z += this.x[o + 2];
      vx += this.v[o]; vy += this.v[o + 1]; vz += this.v[o + 2];
      mn = Math.min(mn, this.x[o + 1]);
    }
    this.com[0] = x / N; this.com[1] = y / N; this.com[2] = z / N;
    this.comV[0] = vx / N; this.comV[1] = vy / N; this.comV[2] = vz / N;
    this.minY = mn - this.nodeR;
  }

  /** Remote proxy: ease toward the last broadcast shape (lightly extrapolated). */
  applyRemote(dt: number, now: number) {
    const k = 1 - Math.exp(-dt * 14);
    const a = Math.min(Math.max(0, now - this.netAt), 0.2);
    const [vx, vy, vz] = this.netV;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      this.x[o] += (this.net[o] + vx * a - this.x[o]) * k;
      this.x[o + 1] += (this.net[o + 1] + vy * a - this.x[o + 1]) * k;
      this.x[o + 2] += (this.net[o + 2] + vz * a - this.x[o + 2]) * k;
      this.p[o] = this.x[o]; this.p[o + 1] = this.x[o + 1]; this.p[o + 2] = this.x[o + 2];
      this.v[o] = vx; this.v[o + 1] = vy; this.v[o + 2] = vz;
    }
    this.mass += (this.targetMass - this.mass) * Math.min(1, dt * 7);
    this.scale = Math.cbrt(Math.max(this.mass, 0.01) / BASE_MASS);
    this.computeCOM();
  }

  snapRemote() {
    this.x.set(this.net); this.p.set(this.net);
    this.mass = this.targetMass;
    this.scale = Math.cbrt(Math.max(this.mass, 0.01) / BASE_MASS);
    this.computeCOM();
  }

  /** Per-frame: heading, edge state, plasticity, mass easing. */
  preFrame(dt: number) {
    if (Math.abs(this.targetMass - this.mass) > 1e-4) {
      this.setMass(this.mass + (this.targetMass - this.mass) * Math.min(1, dt * 10));
    }
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.computeCOM();

    // heading turns toward input, rate limited (front leads, body follows through constraints)
    if (this.inS > 0.05) {
      const want = Math.atan2(this.inX, this.inZ);
      let d = want - this.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const maxT = TURN_RATE * dt * (0.4 + 0.6 * this.inS);
      this.heading += Math.max(-maxT, Math.min(maxT, d));
    }

    // overhang: few nodes on ground and centre of mass has nothing under it
    const [cx, cy, cz] = this.com;
    const g = groundBelow(cx, cz, cy + 0.2);
    let unsupported = cy - g > 0.62 * this.scale + 0.2;

    // what's in front: a ledge we can heave ourselves onto only if it's lower than we are tall
    const reach = SHAPE_W * this.scale + 0.35;
    const here = g > -1e8 ? g : cy - this.scale;
    const ahead = groundBelow(cx + this.dirX * reach, cz + this.dirZ * reach, here + 10);
    this.stepAhead = Math.max(0, ahead - here);
    this.canClimb = this.stepAhead < this.height;
    const rise = (Math.max(ahead, -1e8 < ahead ? ahead : here) - here) / reach;
    this.grade = ahead > -1e8 && Math.abs(rise) < 0.45 ? rise : 0;
    // heaving up a ledge is not hanging off one
    if (this.inS > 0.1 && this.canClimb && this.stepAhead > 0.15) { unsupported = false; this.released = false; }
    this.unsupported = unsupported;
    this.overhang = this.groundedRatio < OVERHANG_CUTOFF && unsupported;
    if (this.groundedCount <= 2 && this.comV[1] < -0.15 && unsupported) this.descendT += dt;
    else this.descendT = Math.max(0, this.descendT - dt * 2);
    const holdTime = lerp(0.08, 0.8, tune.edgeHold);
    if (this.descendT > holdTime) this.released = true;
    if (this.groundedRatio > 0.55 && !unsupported) this.released = false;

    // plastic creep + slow recovery toward the round shape
    const plastic = lerp(5, 1.4, tune.viscosity);
    const recover = lerp(0.1, 1.2, tune.gather) * (this.inS > 0.1 ? 0.4 : 1);
    for (let k = 0; k < NPAIRS; k++) {
      const a = PI[k] * 3, b = PJ[k] * 3;
      const d = Math.hypot(this.x[a] - this.x[b], this.x[a + 1] - this.x[b + 1], this.x[a + 2] - this.x[b + 2]);
      let r = this.rest[k];
      const strain = (d - r) / r;
      if (Math.abs(strain) > YIELD) r += (d - r) * (1 - YIELD / Math.abs(strain)) * Math.min(1, plastic * dt);
      const o = this.orig[k];
      r += (o - r) * Math.min(1, recover * dt);
      this.rest[k] = Math.max(0.55 * o, Math.min(1.85 * o, r));
    }
  }

  /** Forces + prediction. */
  integrate(h: number) {
    const [cx, cy, cz] = this.com;
    const dx = this.dirX, dz = this.dirZ;
    const R = 0.55 * this.scale;
    const steer = this.overhang && this.swim < 0.5 ? 0 : this.inS;
    // going up a ramp the goo digs in harder (enough to beat the slide back down)
    const traction = 190 * steer * Math.pow(this.scale, -0.8) * (this.grade > 0 ? 1 + 4 * this.grade : 1);
    const sizeSpeed = Math.pow(this.scale, -0.55); // small ones zip, big ones lumber
    const tension = this.overhang ? 0 : lerp(0.6, 7, tune.gather);
    const airCtl = this.groundedCount === 0 ? (this.swim > 0.5 ? 0.55 : 0.12) : 1;
    // traction fades out as forward speed approaches the cap (no runaway rolling)
    const vAlong = this.comV[0] * dx + this.comV[2] * dz;
    // ramps: crawling up is slow, oozing down is fast
    const slopeK = this.grade > 0 ? 1 / (1 + 1.2 * this.grade) : 1 - 2.5 * this.grade;
    const vMax = (1.4 + 6.8 * steer) * sizeSpeed * slopeK * (this.swim > 0.5 ? 0.6 : 1);
    const capF = Math.max(0, 1 - vAlong / vMax);
    // viscous floor drag on the whole body, proportional to how much of it is on the floor
    const drag = 1 - Math.exp(-(this.released ? 0 : 2.4 * this.floorFric * this.scale * Math.min(1, this.groundedRatio * 2.2)) * h);
    const cvx = this.comV[0], cvz = this.comV[2];
    // hydrostatic spreading: the taller the pile, the harder floor nodes are squeezed outward
    let ytop = -Infinity;
    for (let i = 0; i < N; i++) ytop = Math.max(ytop, this.x[i * 3 + 1]);
    const pile = Math.max(0, ytop - (this.minY + this.nodeR));
    // at rest it only slumps a little; while moving, the spreading pressure is almost gone
    const spread = lerp(9, 2, steer) * pile / this.scale;
    const flat = 1 - pile / (SHAPE_H * this.scale * 1.4);
    const domeLift = this.overhang || flat <= 0 ? 0 : (0.3 + flat) * lerp(40, 120, tune.gather);
    let maxHd = 1e-3;
    if (domeLift > 0) for (let i = 0; i < N; i++) maxHd = Math.max(maxHd, Math.hypot(this.x[i * 3] - cx, this.x[i * 3 + 2] - cz));
    // moving: the body bunches up toward a point just ahead of the centre (teardrop leaning forward)
    const bunch = this.overhang ? 0 : 24 * steer;
    const gpx = cx + dx * R * 0.7, gpy = cy + R * 0.45, gpz = cz + dz * R * 0.7;
    // hanging load: nodes off the lip drag the grounded part outward through the body
    let hx = 0, hz = 0, gxs = 0, gzs = 0, hang = 0;
    if (this.unsupported && this.groundedCount > 0) {
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        if (this.grounded[i]) { gxs += this.x[o]; gzs += this.x[o + 2]; }
      }
      gxs /= this.groundedCount; gzs /= this.groundedCount;
      hx = cx - gxs; hz = cz - gzs;
      const hl = Math.hypot(hx, hz);
      if (hl > 1e-3) { hx /= hl; hz /= hl; }
      hang = (1 - this.groundedRatio) * lerp(26, 6, tune.edgeHold);
    }
    // the upward part of bunching only reshapes the body: zero-mean, so it can't lift the whole slime
    let bunchLift = 0;
    if (bunch > 0) { for (let i = 0; i < N; i++) bunchLift += Math.max(0, gpy - this.x[i * 3 + 1]); bunchLift /= N; }
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      const rx = this.x[o] - cx, ry = this.x[o + 1] - cy, rz = this.x[o + 2] - cz;
      let ax = 0, ay = GRAVITY, az = 0;
      if (steer > 0) {
        const front = smooth(-0.25 * R, 0.7 * R, rx * dx + rz * dz);
        const low = 0.35 + 0.65 * smooth(0.35 * R, -0.45 * R, ry); // pushes like a foot, not a wheel
        const w = (0.12 + 0.88 * front) * low * traction * airCtl * capF;
        ax += dx * w; az += dz * w;
        // heave up a ledge: only when it's lower than our own height
        if (this.wall[i] && front > 0.3 && this.canClimb) ay += (40 + 45 * this.stepAhead) * steer * Math.sqrt(this.scale);
      }
      if (bunch > 0) {
        // gather toward the centre, plus a forward lean that fades at top speed (no free thrust)
        ax += ((cx - this.x[o]) + (gpx - cx) * capF) * bunch;
        az += ((cz - this.x[o + 2]) + (gpz - cz) * capF) * bunch;
        ay += (Math.max(0, gpy - this.x[o + 1]) - bunchLift) * bunch * 1.4;
      }
      // a puddle that got too flat heaps its middle back up (surface tension rounding the mound)
      if (domeLift > 0 && this.groundedCount > 0) { // only the floor can hold a mound up
        const hd = Math.hypot(rx, rz) / maxHd;   // inner nodes are held up into a mound
        if (hd < 0.8) {
          const want = this.minY + this.nodeR + SHAPE_H * this.scale * 1.5 * (1 - hd / 0.8);
          const up = want - this.x[o + 1];
          if (up > 0) ay += (GRAVITY < 0 ? -GRAVITY : 0) * 0.9 + up * domeLift;
        }
      }
      if (this.grounded[i] && hang > 0) { ax += hx * hang; az += hz * hang; ay -= hang * 0.3; }
      if (this.grounded[i] && !this.overhang) {
        const hd = Math.hypot(rx, rz);
        if (hd > 1e-4) { ax += rx / hd * spread; az += rz / hd * spread; }
      }
      // surface tension: only pulls in nodes that strayed beyond the round radius
      // (measured against the flat dome, so it gathers into a puddle-mound, never a ball)
      const ew = SHAPE_W * this.scale * 1.05, eh = SHAPE_H * this.scale * 1.15;
      const de = Math.sqrt((rx * rx + rz * rz) / (ew * ew) + (ry * ry) / (eh * eh));
      if (de > 1) {
        const f = tension * (1 - 1 / de);
        ax -= rx * f; ay -= ry * f * 1.6; az -= rz * f;
      }
      this.v[o] += ax * h - cvx * drag; this.v[o + 1] += ay * h; this.v[o + 2] += az * h - cvz * drag;
      this.p[o] = this.x[o] + this.v[o] * h;
      this.p[o + 1] = this.x[o + 1] + this.v[o + 1] * h;
      this.p[o + 2] = this.x[o + 2] + this.v[o + 2] * h;
    }
  }

  /** Viscoelastic distance constraints with shear thinning. */
  solveShape() {
    const base = lerp(0.00012, 0.0013, tune.viscosity);
    const minD = this.nodeR * 1.0;
    const thin = 0.7;
    const p = this.p, v = this.v;
    for (let k = 0; k < NPAIRS; k++) {
      const a = PI[k] * 3, b = PJ[k] * 3;
      const ex = p[a] - p[b], ey = p[a + 1] - p[b + 1], ez = p[a + 2] - p[b + 2];
      const d = Math.sqrt(ex * ex + ey * ey + ez * ez);
      if (d < 1e-6) continue;
      let c: number;
      if (d < minD) {
        c = (d - minD) / d * 0.25; // incompressible core: nodes never pass through each other
      } else {
        const rv = Math.hypot(v[a] - v[b], v[a + 1] - v[b + 1], v[a + 2] - v[b + 2]);
        const beta = base / (1 + thin * rv * rv);
        c = (d - this.rest[k]) / d * 0.5 * beta;
      }
      p[a] -= ex * c; p[a + 1] -= ey * c; p[a + 2] -= ez * c;
      p[b] += ex * c; p[b + 1] += ey * c; p[b + 2] += ez * c;
    }
  }

  /** Terrain contacts + load- and coverage-scaled wet friction. */
  solveTerrain(h: number) {
    const r = this.nodeR;
    // centre of mass past the lip: the wet grip weakens (hanging weight wins after a short struggle)
    const fricBase = this.released ? 0 : 22 * Math.pow(this.scale, 0.8) * (this.overhang ? lerp(0.08, 0.7, tune.edgeHold) : this.unsupported ? lerp(0.2, 0.9, tune.edgeHold) : 1);
    const cover = 0.35 + 0.65 * this.groundedRatio;
    let gc = 0, fs = 0;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      collideSphere(this.p, o, r, contact);
      this.grounded[i] = 0; this.wall[i] = 0;
      if (!contact.hit) continue;
      // inclined floors are slicker: goo creeps down a slope instead of sticking to it
      const tilt = Math.min(1, Math.max(0, (0.997 - contact.ny) / 0.025));
      const cf = contact.fric * (1 - 0.8 * tilt);
      if (contact.ny > 0.55) { this.grounded[i] = 1; gc++; fs += cf; }
      if (contact.side && !contact.sideWall) this.wall[i] = 1; // a ledge face (arena walls are never climbable)
      else if (contact.ny <= 0.55 && contact.ny > -0.3 && !contact.sideWall) this.wall[i] = 1;
      if (fricBase <= 0) continue;
      const load = 0.6 + Math.min(1.4, (contact.depth / r) * 6);
      const k = 1 - Math.exp(-fricBase * cf * cover * load * h);
      const mx = this.p[o] - this.x[o], my = this.p[o + 1] - this.x[o + 1], mz = this.p[o + 2] - this.x[o + 2];
      const dn = mx * contact.nx + my * contact.ny + mz * contact.nz;
      const tx = mx - contact.nx * dn, ty = my - contact.ny * dn, tz = mz - contact.nz * dn;
      this.p[o] -= tx * k; this.p[o + 1] -= ty * k; this.p[o + 2] -= tz * k;
    }
    // hard room bounds: deep overlaps can't squeeze a big body out through a wall
    const bx = ROOM.x - r, bz = ROOM.z - r;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      if (this.p[o] > bx) this.p[o] = bx; else if (this.p[o] < -bx) this.p[o] = -bx;
      if (this.p[o + 2] > bz) this.p[o + 2] = bz; else if (this.p[o + 2] < -bz) this.p[o + 2] = -bz;
      if (this.p[o + 1] > ROOM.y) this.p[o + 1] = ROOM.y;
    }
    this.groundedCount = gc;
    if (gc > 0) this.floorFric = fs / gc;
    this.groundedRatio = gc / N;
  }

  /** Velocity update with overdamping of internal (relative) motion only, so falls aren't slowed. */
  finish(h: number) {
    const inv = 1 / h;
    let mx = 0, my = 0, mz = 0;
    if (this.launchT > 0) this.launchT -= h;
    const rise = this.launchT > 0 ? MAX_LAUNCH : MAX_RISE;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      this.v[o] = (this.p[o] - this.x[o]) * inv;
      this.v[o + 1] = (this.p[o + 1] - this.x[o + 1]) * inv;
      this.v[o + 2] = (this.p[o + 2] - this.x[o + 2]) * inv;
      // depenetration from a deep overlap must not turn into a launch
      if (this.v[o + 1] > rise) this.v[o + 1] = rise; else if (this.v[o + 1] < -MAX_FALL) this.v[o + 1] = -MAX_FALL;
      const hs = Math.hypot(this.v[o], this.v[o + 2]);
      if (hs > MAX_RUN) { this.v[o] *= MAX_RUN / hs; this.v[o + 2] *= MAX_RUN / hs; }
      mx += this.v[o]; my += this.v[o + 1]; mz += this.v[o + 2];
      this.x[o] = this.p[o]; this.x[o + 1] = this.p[o + 1]; this.x[o + 2] = this.p[o + 2];
    }
    mx /= N; my /= N; mz /= N;
    const keep = Math.exp(-lerp(2, 7, tune.viscosity) * h);
    const air = Math.exp(-0.15 * h);
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      this.v[o] = (mx + (this.v[o] - mx) * keep) * air;
      this.v[o + 1] = (my + (this.v[o + 1] - my) * keep) * air;
      this.v[o + 2] = (mz + (this.v[o + 2] - mz) * keep) * air;
    }
  }
}

/** Soft node-node pushing between different slimes (heavier nodes win). */
function solveBetween(a: Slime, b: Slime) {
  const ra = a.nodeR * 0.9, rb = b.nodeR * 0.9, rr = ra + rb;
  // quick reject by centres
  const cd = Math.hypot(a.com[0] - b.com[0], a.com[1] - b.com[1], a.com[2] - b.com[2]);
  if (cd > (a.radius + b.radius) * 2.2) return;
  // a remote body is moved by its own client; we only push ourselves out of it
  const wa = 1 / a.nodeMass, wb = 1 / b.nodeMass, ws = wa + wb;
  const ka = a.remote ? 0 : wa, kb = b.remote ? 0 : wb;
  const pa = a.p, pb = b.p;
  for (let i = 0; i < N; i++) {
    const oa = i * 3;
    for (let j = 0; j < N; j++) {
      const ob = j * 3;
      const ex = pa[oa] - pb[ob], ey = pa[oa + 1] - pb[ob + 1], ez = pa[oa + 2] - pb[ob + 2];
      const d2 = ex * ex + ey * ey + ez * ez;
      if (d2 >= rr * rr || d2 < 1e-10) continue;
      const d = Math.sqrt(d2);
      let c = (rr - d) / d * 0.5 / ws;
      let vy = ey;
      if (a.remote || b.remote) { c = Math.min(c, 0.02 / d / ws); vy = 0; } // gentle, sideways push from bodies we can't move
      pa[oa] += ex * c * ka; pa[oa + 1] += vy * c * ka; pa[oa + 2] += ez * c * ka;
      pb[ob] -= ex * c * kb; pb[ob + 1] -= vy * c * kb; pb[ob + 2] -= ez * c * kb;
    }
  }
}

/** One fixed step (1/60) split into SUBSTEPS. */
export function stepPhysics(slimes: Slime[], dt: number) {
  const live = slimes.filter((s) => s.alive && s.transitT <= 0);
  const own = live.filter((s) => !s.remote);
  for (const s of own) s.preFrame(dt);
  const h = dt / SUBSTEPS;
  for (let sub = 0; sub < SUBSTEPS; sub++) {
    for (const s of own) { s.computeCOM(); s.integrate(h); }
    for (const s of own) s.solveShape();
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      if (!live[i].remote || !live[j].remote) solveBetween(live[i], live[j]);
    }
    for (const s of own) s.solveTerrain(h);
    for (const s of own) s.finish(h);
  }
  for (const s of own) s.computeCOM();
}
