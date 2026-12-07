import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { groundBelow, type Block } from './arena';
import { Slime, N, MIN_MASS } from './xpbd';

/**
 * Building blocks for map gimmicks. A map registers holes, pads, wind, belts... here and draws its props
 * into `group`; the kit runs them all on the fixed step. Only slimes this client simulates are moved.
 */

export type Rect = readonly [number, number, number, number];
export const inRect = (x: number, z: number, r: Rect, m = 0) => x > r[0] - m && x < r[1] + m && z > r[2] - m && z < r[3] + m;
const ease = (u: number) => u * u * (3 - 2 * u);
const HOLE_COOL = 2.5;

/** Where and how a pipe spits a slime back out: lands on (x, z), squirts from (mx, my, mz). */
export type Exit = { x: number; z: number; mx: number; my: number; mz: number; vx: number; vy: number; vz: number };
export const exitAt = (x: number, z: number, my: number, vx: number, vy: number, vz: number, mx = x, mz = z): Exit => ({ x, z, mx, my, mz, vx, vy, vz });

export type GimmickEvent = { text: string; who: Slime | null };
export interface FoodHooks {
  pellets: readonly { x: number; z: number; alive: boolean }[];
  eat(i: number): void;
  /** Lay n pellets in a line from (x, z) along (dx, dz). */
  drop(x: number, z: number, n: number, dx: number, dz: number): void;
}

export interface Hole { x: number; z: number; y: number; r: number; exit: Exit; keep?: number; inDur?: number; pipeDur?: number; text: string; hidden?: boolean }
export interface Pad { rect: Rect; top: number; vx: number; vy: number; vz: number; text: string; mesh?: THREE.Object3D; squash?: number }
export interface Wind { zone: Rect; y0: number; y1: number; fx: number; fz: number; force: number; on: number; off: number; t?: number; active?: boolean; text?: string; streaks?: THREE.InstancedMesh; sp?: { x: number; y: number; z: number; s: number }[]; fan?: THREE.Object3D }
export interface Belt { rect: Rect; vx: number; vz: number; lift?: number; mesh?: THREE.Mesh }
export interface Dispenser { rect: Rect; top: number; nozzle: [number, number]; dx: number; dz: number; n: number; cool: number; text: string; mesh?: THREE.Object3D; t?: number; squash?: number }
export interface Roamer {
  area: Rect; r: number; h: number; y: number; speed: number; push: number;
  x?: number; z?: number; a?: number; turnT?: number;
  mesh: THREE.Object3D; roll?: THREE.Object3D; spin?: THREE.Object3D; bob?: number;
  suck?: { max: number; text: string }; eat?: boolean; pop?: number; text?: string;
}
export interface Jets { area: Rect; y: number; every: number; warn: number; n: number; power: number; text: string; t?: number; list?: { x: number; z: number; t: number }[] }
export interface Hot { rect: Rect; top: number; on: number; off: number; rate: number; text: string; glow: THREE.MeshStandardMaterial[]; t?: number; active?: boolean; heat?: number }
export interface Lift { block: Block; mesh: THREE.Object3D; low: number; high: number; speed: number; wait: number; t?: number; dir?: number; y?: number }
export interface Water { rect: Rect; surf: number; color: number; mesh?: THREE.Mesh; tex?: THREE.CanvasTexture; wave?: { every: number; dur: number; fx: number; fz: number; force: number; text: string; t?: number; on?: number } }
export interface Spinner { x: number; z: number; r: number; top: number; w: number; mesh: THREE.Object3D }

/** Somewhere a slime can be soaked up / crawl into and hide (sponge, bottle): it leaves when it pushes. */
export interface HoldSpot {
  x: number; y: number; z: number;
  /** How it comes back out, given the direction it wants to leave in. */
  exit: (dx: number, dz: number, s: Slime) => Exit;
  /** Seconds the player must push before it lets go; bots leave on their own after a few seconds. */
  charge?: number;
  maxT?: number;
  inDur?: number;
  text?: string;
  outText?: string;
}
export interface Held { spot: HoldSpot; t: number; charge: number; auto: number; phase: 'in' | 'held'; ox: Float32Array; oy: Float32Array; oz: Float32Array; scale0: number }
/** Soap bubbles that drift up from `spawns` to `targets`, carrying any small slime they swallow. */
export interface BubbleField { spawns: [number, number, number][]; targets: [number, number, number][]; every: number; r: number; maxMass: number; max?: number; text: string; t?: number }
interface Bubble { age: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; r: number; life: number; tx: number; ty: number; tz: number; rider: Slime | null; offs: Float32Array; charge: number; mesh: THREE.Mesh; f: BubbleField; ph: number }
/** Bots can't see a slime whose centre is in here (foam, tall grass...). */
export interface HideZone { x: number; z: number; r: number; y0: number; y1: number }

interface Ride {
  phase: 'in' | 'pipe'; t: number; inDur: number; pipeDur: number;
  cx: number; cy: number; cz: number; depth: number;
  ox: Float32Array; oz: Float32Array; oy: Float32Array; scale0: number; exit: Exit;
}

export class Kit {
  readonly group = new THREE.Group();
  events: GimmickEvent[] = [];
  food: FoodHooks | null = null;
  time = 0;
  holes: Hole[] = []; pads: Pad[] = []; winds: Wind[] = []; belts: Belt[] = []; dispensers: Dispenser[] = [];
  roamers: Roamer[] = []; jets: Jets[] = []; hots: Hot[] = []; lifts: Lift[] = []; waters: Water[] = []; spinners: Spinner[] = [];
  /** Map-specific logic: (dt, slimes this client moves, every slime). */
  updates: ((dt: number, live: Slime[], all: Slime[]) => void)[] = [];
  renders: ((dt: number) => void)[] = [];
  cool = new Map<Slime, number>();
  held = new Map<Slime, Held>();
  bubbleFields: BubbleField[] = [];
  bubbles: Bubble[] = [];
  hideZones: HideZone[] = [];
  private bubbleMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0, metalness: 0, transmission: 1, thickness: 0.05, ior: 1.1,
    iridescence: 1, iridescenceIOR: 1.35, iridescenceThicknessRange: [150, 700], transparent: true, opacity: 0.6, depthWrite: false,
    clearcoat: 1, clearcoatRoughness: 0,
  });
  private bubbleGeo = new THREE.SphereGeometry(1, 28, 20);
  private bounceCool = new Map<Slime, number>();
  private hurtCool = new Map<Slime, number>();
  private climbCool = new Map<Slime, number>();
  private rides = new Map<Slime, Ride>();
  private swirls: THREE.Mesh[] = [];
  private splash: THREE.InstancedMesh;
  private parts: { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; r: number; g: number }[] = [];
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v3 = new THREE.Vector3();
  private s3 = new THREE.Vector3();
  private swirlTex: THREE.CanvasTexture;
  private grateMat: THREE.MeshStandardMaterial;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    this.splash = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0xd8f0ff, roughness: 0.1, transparent: true, opacity: 0.8 }), 160);
    this.splash.frustumCulled = false;
    this.group.add(this.splash);
    this.swirlTex = new THREE.CanvasTexture(swirlCanvas());
    this.grateMat = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(grateCanvas()), metalness: 0.6, roughness: 0.35 });
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
    const seen = new Set<unknown>();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!seen.has(m.geometry)) { seen.add(m.geometry); m.geometry.dispose(); }
      for (const mt of Array.isArray(m.material) ? m.material : [m.material]) {
        if (seen.has(mt)) continue;
        seen.add(mt);
        for (const v of Object.values(mt)) if (v instanceof THREE.Texture) v.dispose();
        mt.dispose();
      }
    });
    for (const s of this.rides.keys()) { s.transitT = 0; s.hidden = false; }
    for (const s of this.held.keys()) { s.transitT = 0; s.hidden = false; }
    for (const b of this.bubbles) if (b.rider) b.rider.transitT = 0;
    this.bubbleMat.dispose(); this.bubbleGeo.dispose();
  }

  // ------------------------------------------------------------ drawing helpers

  mat(color: number, rough = 0.5, metal = 0, emissive = 0): THREE.MeshStandardMaterial {
    const k = `${color}/${rough}/${metal}/${emissive}`;
    let m = this.mats.get(k);
    if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, emissive }); this.mats.set(k, m); }
    return m;
  }
  add<T extends THREE.Object3D>(o: T, x = 0, y = 0, z = 0, shadow = true): T {
    o.position.set(x, y, z);
    o.traverse((c) => { if ((c as THREE.Mesh).isMesh) { (c as THREE.Mesh).castShadow = shadow; (c as THREE.Mesh).receiveShadow = true; } });
    this.group.add(o);
    return o;
  }
  rbox(w: number, h: number, d: number, m: THREE.Material | number, rad = 0.25): THREE.Mesh {
    const mt = typeof m === 'number' ? this.mat(m) : m;
    return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(rad, w / 2.2, h / 2.2, d / 2.2)), mt);
  }
  /** Rounded box spanning a rect from y0 to y1. */
  slabAt(r: Rect, y0: number, y1: number, m: THREE.Material | number, rad = 0.25, shadow = true): THREE.Mesh {
    return this.add(this.rbox(r[1] - r[0], y1 - y0, r[3] - r[2], m, rad), (r[0] + r[1]) / 2, (y0 + y1) / 2, (r[2] + r[3]) / 2, shadow);
  }
  cyl(r: number, h: number, m: THREE.Material | number, seg = 24, r2 = r): THREE.Mesh {
    return new THREE.Mesh(new THREE.CylinderGeometry(r, r2, h, seg), typeof m === 'number' ? this.mat(m) : m);
  }
  ball(r: number, m: THREE.Material | number, seg = 20): THREE.Mesh {
    return new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.max(8, seg * 0.7 | 0)), typeof m === 'number' ? this.mat(m) : m);
  }
  /** A rounded plate with an optional rounded hole, from y = bottom up to y = top. */
  slab(outer: number[], hole: number[] | null, bottom: number, top: number, m: THREE.Material | number, bev = 0.12): THREE.Mesh {
    const rr = (x0: number, x1: number, z0: number, z1: number, r: number, p: THREE.Path) => {
      p.moveTo(x0 + r, z0); p.lineTo(x1 - r, z0); p.quadraticCurveTo(x1, z0, x1, z0 + r);
      p.lineTo(x1, z1 - r); p.quadraticCurveTo(x1, z1, x1 - r, z1);
      p.lineTo(x0 + r, z1); p.quadraticCurveTo(x0, z1, x0, z1 - r);
      p.lineTo(x0, z0 + r); p.quadraticCurveTo(x0, z0, x0 + r, z0);
      return p;
    };
    const sh = rr(outer[0], outer[1], outer[2], outer[3], outer[4], new THREE.Shape()) as THREE.Shape;
    if (hole) sh.holes.push(rr(hole[0], hole[1], hole[2], hole[3], hole[4], new THREE.Path()));
    const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.01, top - bottom - bev * 2), bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: 3, curveSegments: 10 });
    const mesh = new THREE.Mesh(g, typeof m === 'number' ? this.mat(m) : m);
    mesh.rotation.x = Math.PI / 2; // shape y -> world z, extrusion -> world -y
    return this.add(mesh, 0, top - bev, 0);
  }
  /** A canvas-textured label/screen lying flat or standing. */
  canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d')!);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  // ------------------------------------------------------------ registration

  hole(h: Hole) {
    this.holes.push(h);
    if (h.hidden) return;
    const g = this.cyl(h.r, 0.05, this.grateMat, 28); this.add(g, h.x, h.y + 0.03, h.z, false);
    const w = new THREE.Mesh(new THREE.CircleGeometry(h.r * 1.5, 32), new THREE.MeshBasicMaterial({ map: this.swirlTex, transparent: true, opacity: 0.6, depthWrite: false }));
    w.rotation.x = -Math.PI / 2; w.position.set(h.x, h.y + 0.07, h.z); this.group.add(w); this.swirls.push(w);
  }
  pad(p: Pad) { this.pads.push(p); }
  belt(b: Belt) { this.belts.push(b); }
  dispenser(d: Dispenser) { d.t = 0; d.squash = 0; this.dispensers.push(d); }
  roamer(r: Roamer) {
    r.x ??= (r.area[0] + r.area[1]) / 2; r.z ??= (r.area[2] + r.area[3]) / 2; r.a ??= Math.random() * 6.28; r.turnT ??= 2;
    this.roamers.push(r); this.group.add(r.mesh);
  }
  jetField(j: Jets) { j.t = j.every; j.list = []; this.jets.push(j); }
  hot(h: Hot) { h.t = h.off * Math.random(); h.active = false; h.heat = 0; this.hots.push(h); }
  lift(l: Lift) { l.t = l.wait; l.dir = 1; l.y = l.low; this.lifts.push(l); this.setLift(l, l.low); }
  spinner(s: Spinner) { this.spinners.push(s); }
  wind(w: Wind) {
    w.t = w.off; w.active = false;
    const n = 30;
    w.streaks = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.05, 0.05), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }), n);
    w.streaks.frustumCulled = false;
    w.sp = Array.from({ length: n }, () => this.newStreak(w, true));
    this.group.add(w.streaks);
    this.winds.push(w);
  }
  water(w: Water) {
    const [x0, x1, z0, z1] = w.rect;
    w.tex = new THREE.CanvasTexture(rippleCanvas());
    w.tex.wrapS = w.tex.wrapT = THREE.RepeatWrapping; w.tex.repeat.set((x1 - x0) / 10, (z1 - z0) / 10);
    w.mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0),
      new THREE.MeshStandardMaterial({ color: w.color, map: w.tex, transparent: true, opacity: 0.62, roughness: 0.05, metalness: 0.1, depthWrite: false }));
    w.mesh.rotation.x = -Math.PI / 2; w.mesh.position.set((x0 + x1) / 2, w.surf, (z0 + z1) / 2); w.mesh.renderOrder = 2;
    this.group.add(w.mesh);
    if (w.wave) { w.wave.t = w.wave.every; w.wave.on = 0; }
    this.waters.push(w);
  }

  bubbleField(f: BubbleField) { f.t = f.every * 0.3; this.bubbleFields.push(f); }
  hide(z: HideZone) { this.hideZones.push(z); }

  /** Soak a slime up into a hiding spot. */
  hold(s: Slime, spot: HoldSpot) {
    if (this.held.has(s) || this.rides.has(s)) return;
    const ox = new Float32Array(N), oy = new Float32Array(N), oz = new Float32Array(N);
    for (let i = 0; i < N; i++) { ox[i] = s.x[i * 3]; oy[i] = s.x[i * 3 + 1]; oz[i] = s.x[i * 3 + 2]; }
    this.held.set(s, { spot, t: 0, charge: 0, auto: 2 + Math.random() * 4, phase: 'in', ox, oy, oz, scale0: s.scale });
    s.transitT = 999; s.inS = 0;
    if (spot.text) this.events.push({ text: spot.text, who: s });
  }
  /** Who is in this spot right now (for drawing eyes poking out etc.). */
  heldAt(spot: HoldSpot) { const r: [Slime, Held][] = []; for (const e of this.held) if (e[1].spot === spot && e[1].phase === 'held') r.push(e); return r; }

  private updateHolds(dt: number) {
    for (const [s, h] of this.held) {
      if (!s.alive) { this.held.delete(s); s.transitT = 0; s.hidden = false; continue; }
      h.t += dt;
      s.transitT = 999; s.conceal = true;
      const sp = h.spot;
      if (h.phase === 'in') {
        const u = Math.min(1, h.t / (sp.inDur ?? 0.4)), e = u * u;
        for (let i = 0; i < N; i++) {
          const o = i * 3;
          s.x[o] = h.ox[i] + (sp.x - h.ox[i]) * e;
          s.x[o + 1] = h.oy[i] + (sp.y - h.oy[i]) * e;
          s.x[o + 2] = h.oz[i] + (sp.z - h.oz[i]) * e;
        }
        s.scale = h.scale0 * (1 - 0.7 * e);
        s.computeCOM();
        if (u >= 1) { h.phase = 'held'; h.t = 0; s.hidden = true; }
        continue;
      }
      s.com[0] = sp.x; s.com[1] = sp.y; s.com[2] = sp.z;
      const me = s.isPlayer && !s.remote;
      if (me) { if (s.inS > 0.3 && h.t > 0.35) h.charge += dt; else h.charge = Math.max(0, h.charge - dt * 2); }
      else h.charge = Math.min(1, h.t / h.auto) * (sp.charge ?? 0.4);
      const go = me ? h.charge >= (sp.charge ?? 0.4) : h.t >= h.auto;
      if (!go && h.t < (sp.maxT ?? 12)) continue;
      let dx = me ? s.inX : Math.random() * 2 - 1, dz = me ? s.inZ : Math.random() * 2 - 1;
      const l = Math.hypot(dx, dz);
      if (l < 1e-3) { dx = s.dirX; dz = s.dirZ; } else { dx /= l; dz /= l; }
      this.held.delete(s);
      s.scale = h.scale0;
      this.emerge(s, sp.exit(dx, dz, s));
      if (sp.outText) this.events.push({ text: sp.outText, who: s });
    }
  }

  private updateBubbles(dt: number, live: Slime[]) {
    for (const f of this.bubbleFields) {
      f.t! -= dt;
      if (f.t! > 0) continue;
      f.t = f.every * (0.7 + Math.random() * 0.6);
      if (this.bubbles.filter((b) => b.f === f).length >= (f.max ?? 6)) continue;
      const [x, y, z] = f.spawns[Math.random() * f.spawns.length | 0];
      const [tx, ty, tz] = f.targets[Math.random() * f.targets.length | 0];
      const mesh = new THREE.Mesh(this.bubbleGeo, this.bubbleMat);
      mesh.renderOrder = 3;
      this.group.add(mesh);
      const dl = Math.hypot(tx - x, tz - z) || 1;
      this.bubbles.push({ age: 0, x, y, z, vx: (tx - x) / dl * 1.6, vy: 0.1, vz: (tz - z) / dl * 1.6, r: f.r * (0.85 + Math.random() * 0.3), life: 10, tx, ty, tz, rider: null, offs: new Float32Array(N * 3), charge: 0, mesh, f, ph: Math.random() * 6.28 });
    }
    for (let k = this.bubbles.length - 1; k >= 0; k--) {
      const b = this.bubbles[k];
      b.life -= dt; b.age += dt;
      // drift out low for a moment (so slimes on the floor can be caught), rise, then glide over, then glide over to the target and settle onto it
      const dx = b.tx - b.x, dz = b.tz - b.z, dh = Math.hypot(dx, dz) || 1;
      const up = b.age < 1.6 && !b.rider ? 0.15 : b.y < b.ty + 1.5 && dh > 2 ? (b.rider ? 2.6 : 1.8) : (b.ty + b.r * 0.4 - b.y) * 1.2;
      const hs = b.age < 1.6 && !b.rider ? 1.6 : b.y > b.ty - 2 ? Math.min(b.rider ? 4.2 : 2.6, dh * 0.9) : 0.5;
      const wob = Math.sin(this.time * 1.7 + b.ph) * 0.6;
      b.vx += (dx / dh * hs + wob * dz / dh - b.vx) * Math.min(1, dt * 1.5);
      b.vz += (dz / dh * hs - wob * dx / dh - b.vz) * Math.min(1, dt * 1.5);
      b.vy += (up - b.vy) * Math.min(1, dt * 2);
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      const arrived = dh < 0.9 && Math.abs(b.y - b.ty - b.r * 0.4) < 0.8;
      if (!b.rider) {
        for (const s of live) {
          if (s.targetMass > b.f.maxMass || this.cool.has(s) || this.held.has(s)) continue;
          if (Math.hypot(s.com[0] - b.x, s.com[1] - b.y, s.com[2] - b.z) > b.r + s.radius * 0.3) continue;
          b.rider = s; s.transitT = 999; s.inS = 0;
          let md = 1e-3;
          for (let i = 0; i < N; i++) md = Math.max(md, Math.hypot(s.x[i * 3] - s.com[0], s.x[i * 3 + 1] - s.com[1], s.x[i * 3 + 2] - s.com[2]));
          const kk = Math.min(1, b.r * 0.55 / md);
          for (let i = 0; i < N * 3; i++) b.offs[i] = (s.x[i] - s.com[i % 3]) * kk;
          b.life = Math.max(b.life, 6 + Math.hypot(b.tx - b.x, b.tz - b.z) / 3.2);
          this.events.push({ text: b.f.text, who: s });
          break;
        }
      }
      const r = b.rider;
      let pop = arrived || b.life <= 0;
      if (r) {
        if (!r.alive) { b.rider = null; r.transitT = 0; }
        else {
          const w = Math.sin(this.time * 6 + b.ph) * 0.08;
          for (let i = 0; i < N; i++) {
            const o = i * 3;
            r.x[o] = b.x + b.offs[o] * (1 + w); r.x[o + 1] = b.y - b.r * 0.12 + b.offs[o + 1] * (1 - w); r.x[o + 2] = b.z + b.offs[o + 2] * (1 + w);
            r.v[o] = r.v[o + 1] = r.v[o + 2] = 0;
          }
          r.computeCOM();
          r.conceal = false;
          if (r.isPlayer && !r.remote) { if (r.inS > 0.5) b.charge += dt; else b.charge = 0; if (b.charge > 0.4) pop = true; }
        }
      }
      if (!pop) continue;
      this.burst(b.x, b.y, b.z, 14, 3, 2, 0.1, 6);
      if (b.rider) {
        const s = b.rider;
        this.emerge(s, exitAt(b.x, b.z, b.y - b.r * 0.3, 0, 0.5, 0));
        this.cool.set(s, 1.5);
      }
      this.group.remove(b.mesh);
      this.bubbles.splice(k, 1);
    }
  }

  private setLift(l: Lift, y: number) {
    l.y = y;
    l.block.cy = y - l.block.hy;
    l.mesh.position.y = y;
  }
  private newStreak(w: Wind, any = false) {
    const [x0, x1, z0, z1] = w.zone;
    const fx = Math.sign(w.fx), fz = Math.sign(w.fz);
    let x = x0 + Math.random() * (x1 - x0), z = z0 + Math.random() * (z1 - z0);
    if (!any) { if (fx) x = fx > 0 ? x0 : x1; if (fz) z = fz > 0 ? z0 : z1; }
    return { x, y: w.y0 + 0.3 + Math.random() * (w.y1 - w.y0 - 0.3), z, s: 11 + Math.random() * 7 };
  }

  burst(x: number, y: number, z: number, n: number, speed: number, up: number, r = 0.12, g = 14) {
    for (let i = 0; i < n; i++) {
      if (this.parts.length >= 160) this.parts.shift();
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.6);
      this.parts.push({ x, y, z, vx: Math.cos(a) * s, vy: up * (0.6 + Math.random() * 0.6), vz: Math.sin(a) * s, life: 0.7 + Math.random() * 0.5, r: r * (0.6 + Math.random() * 0.8), g });
    }
  }

  /** Start the suck-down: the body spirals into (cx, cz) and sinks through the hole, then rides the pipe. */
  ride(s: Slime, cx: number, cy: number, cz: number, exit: Exit, keep = 1, inDur = 0.55, pipeDur = 0.9) {
    const ox = new Float32Array(N), oz = new Float32Array(N), oy = new Float32Array(N);
    for (let i = 0; i < N; i++) { ox[i] = s.x[i * 3] - cx; oy[i] = s.x[i * 3 + 1]; oz[i] = s.x[i * 3 + 2] - cz; }
    s.transitT = inDur + pipeDur;
    s.hidden = false;
    s.inS = 0;
    s.targetMass = Math.max(MIN_MASS * 1.3, s.targetMass * keep);
    this.rides.set(s, { phase: 'in', t: 0, inDur, pipeDur, cx, cy, cz, depth: 0.9 * s.scale + 0.6, ox, oz, oy, scale0: s.scale, exit });
  }

  private emerge(s: Slime, e: Exit) {
    const y = groundBelow(e.x, e.z, e.my + 1);
    s.spawn(e.x, y, e.z, s.targetMass, Math.atan2(e.vx, e.vz));
    if (e.vy > 9) s.launchT = 0.8; // geysers may throw higher than a slime could ever jump
    this.cool.set(s, HOLE_COOL);
    // start squeezed into the pipe mouth; the body's own springs push it back out (a squirt, not a pop)
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      s.x[o] = e.mx + (s.x[o] - e.x) * 0.2;
      s.x[o + 1] = Math.max(y + 0.05, e.my + (s.x[o + 1] - y - 0.5) * 0.2);
      s.x[o + 2] = e.mz + (s.x[o + 2] - e.z) * 0.2;
      s.v[o] = e.vx * (0.8 + Math.random() * 0.4); s.v[o + 1] = e.vy; s.v[o + 2] = e.vz * (0.8 + Math.random() * 0.4);
    }
    s.computeCOM();
    s.transitT = 0; s.hidden = false;
    this.burst(e.mx, e.my + 0.2, e.mz, 18, 4, 5);
  }

  private updateRides(dt: number) {
    for (const [s, r] of this.rides) {
      if (!s.alive) { this.rides.delete(s); s.transitT = 0; s.hidden = false; continue; }
      r.t += dt;
      s.transitT = Math.max(0.01, r.inDur + r.pipeDur - r.t);
      if (r.phase === 'in') {
        const u = Math.min(1, r.t / r.inDur), e = u * u;
        for (let i = 0; i < N; i++) {
          const o = i * 3;
          const a = Math.atan2(r.oz[i], r.ox[i]) + e * 9;
          const rad = Math.hypot(r.ox[i], r.oz[i]) * Math.pow(1 - e, 1.3);
          s.x[o] = r.cx + Math.cos(a) * rad;
          s.x[o + 2] = r.cz + Math.sin(a) * rad;
          s.x[o + 1] = r.oy[i] + (r.cy - r.depth - r.oy[i]) * e;
        }
        s.scale = r.scale0 * (1 - 0.55 * e);
        s.computeCOM();
        if (Math.random() < 0.4) this.burst(r.cx, r.cy + 0.05, r.cz, 1, 1, 1.4, 0.08);
        if (u >= 1) { r.phase = 'pipe'; s.hidden = true; r.t = r.inDur; }
      } else {
        const u = ease(Math.min(1, (r.t - r.inDur) / r.pipeDur));
        s.com[0] = r.cx + (r.exit.x - r.cx) * u;
        s.com[2] = r.cz + (r.exit.z - r.cz) * u;
        s.com[1] = r.cy - r.depth + (r.exit.my - r.cy + r.depth) * u;
        if (u >= 1) { this.rides.delete(s); this.emerge(s, r.exit); }
      }
    }
  }

  /** Fixed-step update. `own` is true for slimes this client simulates. */
  update(dt: number, slimes: Slime[], own: (s: Slime) => boolean) {
    this.time += dt;
    this.updateRides(dt);
    this.updateHolds(dt);
    const live = slimes.filter((s) => s.alive && s.transitT <= 0 && own(s));
    for (const s of live) {
      s.conceal = false;
      for (const z of this.hideZones) if (Math.hypot(s.com[0] - z.x, s.com[2] - z.z) < z.r && s.com[1] > z.y0 && s.com[1] < z.y1) { s.conceal = true; break; }
    }
    this.updateBubbles(dt, live);
    for (const m of [this.cool, this.bounceCool, this.hurtCool, this.climbCool]) for (const [s, t] of m) { if (t <= dt) m.delete(s); else m.set(s, t - dt); }

    // lifts first, so slimes ride them this step
    for (const l of this.lifts) {
      if (l.t! > 0) { l.t! -= dt; continue; }
      let y = l.y! + l.dir! * l.speed * dt;
      if (y >= l.high) { y = l.high; l.dir = -1; l.t = l.wait; }
      else if (y <= l.low) { y = l.low; l.dir = 1; l.t = l.wait; }
      const dy = y - l.y!;
      this.setLift(l, y);
      // carry whoever stands on it (going down too: no free fall off a sinking floor)
      const b = l.block;
      for (const s of live) for (let i = 0; i < N; i++) {
        const o = i * 3;
        if (Math.abs(s.x[o] - b.cx) < b.hx && Math.abs(s.x[o + 2] - b.cz) < b.hz && Math.abs(s.x[o + 1] - s.nodeR - (y - dy)) < 0.35) {
          s.x[o + 1] += dy; if (dy > 0) s.v[o + 1] = Math.max(s.v[o + 1], dy / dt);
        }
      }
    }

    for (const s of live) {
      if (s.transitT > 0 || this.cool.has(s)) continue;
      for (const h of this.holes) {
        if (Math.hypot(s.com[0] - h.x, s.com[2] - h.z) > h.r + 0.25 * s.radius || s.com[1] > h.y + s.radius + 0.6 || s.com[1] < h.y - 1.5) continue;
        this.ride(s, h.x, h.y, h.z, { ...h.exit }, h.keep ?? 1, h.inDur ?? 0.55, h.pipeDur ?? 0.9);
        this.events.push({ text: h.text, who: s });
        break;
      }
    }

    for (const p of this.pads) {
      for (const s of live) {
        if (this.bounceCool.has(s) || s.transitT > 0) continue;
        if (!inRect(s.com[0], s.com[2], p.rect) || s.com[1] > p.top + s.radius * 1.3 + 0.3 || s.com[1] < p.top - 1) continue;
        const k = Math.min(1.15, Math.pow(s.scale, 0.1));
        for (let i = 0; i < N; i++) { const o = i * 3; s.v[o] = p.vx; s.v[o + 1] = p.vy * k; s.v[o + 2] = p.vz; }
        s.launchT = 0.9;
        this.bounceCool.set(s, 1);
        p.squash = 1;
        this.burst(s.com[0], p.top + 0.2, s.com[2], 10, 3, 4, 0.12);
        this.events.push({ text: p.text, who: s });
      }
    }

    for (const d of this.dispensers) {
      d.t! -= dt;
      if (d.t! > 0) continue;
      const [x0, x1, z0, z1] = d.rect;
      for (const s of live) {
        const m = s.radius + 0.4;
        if (s.com[0] < x0 - m || s.com[0] > x1 + m || s.com[2] < z0 - m || s.com[2] > z1 + m || s.com[1] > d.top + s.radius + 1 || s.com[1] < d.top - 6) continue;
        d.t = d.cool; d.squash = 1;
        this.food?.drop(d.nozzle[0], d.nozzle[1], d.n, d.dx, d.dz);
        this.burst(d.nozzle[0], groundBelow(d.nozzle[0], d.nozzle[1], d.top + 1) + 0.5, d.nozzle[1], 12, 3, 3, 0.16);
        this.events.push({ text: d.text, who: s });
        break;
      }
    }

    for (const b of this.belts) {
      for (const s of live) {
        if (!inRect(s.com[0], s.com[2], b.rect, s.radius)) continue;
        for (let i = 0; i < N; i++) {
          const o = i * 3;
          if (!inRect(s.x[o], s.x[o + 2], b.rect)) continue;
          const g = groundBelow(s.x[o], s.x[o + 2], s.x[o + 1] + 0.2);
          if (s.x[o + 1] - s.nodeR - g > 0.35) continue;
          s.v[o] += (b.vx - s.v[o]) * Math.min(1, 7 * dt);
          s.v[o + 2] += (b.vz - s.v[o + 2]) * Math.min(1, 7 * dt);
          if (b.lift) s.v[o + 1] = Math.max(s.v[o + 1], b.lift);
        }
      }
    }

    for (const sp of this.spinners) {
      for (const s of live) {
        if (Math.hypot(s.com[0] - sp.x, s.com[2] - sp.z) > sp.r + s.radius) continue;
        for (let i = 0; i < N; i++) {
          const o = i * 3, dx = s.x[o] - sp.x, dz = s.x[o + 2] - sp.z;
          if (dx * dx + dz * dz > sp.r * sp.r || Math.abs(s.x[o + 1] - s.nodeR - sp.top) > 0.4) continue;
          s.v[o] += (-dz * sp.w - s.v[o]) * Math.min(1, 5 * dt);
          s.v[o + 2] += (dx * sp.w - s.v[o + 2]) * Math.min(1, 5 * dt);
        }
      }
    }

    for (const w of this.winds) {
      w.t! -= dt;
      if (w.t! <= 0) { w.active = !w.active; w.t = w.active ? w.on : w.off; if (w.active && w.text) this.events.push({ text: w.text, who: null }); }
      if (!w.active) continue;
      for (const s of live) {
        if (!inRect(s.com[0], s.com[2], w.zone) || s.com[1] < w.y0 - 0.5 || s.com[1] > w.y1) continue;
        const a = w.force / Math.pow(s.scale, 0.7);
        for (let i = 0; i < N; i++) { s.v[i * 3] += a * w.fx * dt; s.v[i * 3 + 2] += a * w.fz * dt; }
      }
    }

    for (const h of this.hots) {
      h.t! -= dt;
      if (h.t! <= 0) { h.active = !h.active; h.t = h.active ? h.on : h.off; }
      if (!h.active) continue;
      for (const s of live) {
        if (!inRect(s.com[0], s.com[2], h.rect) || s.com[1] > h.top + s.radius + 0.6 || s.com[1] < h.top - 0.5) continue;
        s.targetMass = Math.max(MIN_MASS * 1.2, s.targetMass - h.rate * dt);
        if (Math.random() < 0.3) this.burst(s.com[0], h.top + 0.3, s.com[2], 1, 0.6, 3, 0.18, -2);
        if (!this.hurtCool.has(s)) {
          this.hurtCool.set(s, 1.2);
          for (let i = 0; i < N; i++) s.v[i * 3 + 1] += 6;
          this.events.push({ text: h.text, who: s });
        }
      }
    }

    for (const j of this.jets) {
      j.t! -= dt;
      if (j.t! <= 0) {
        j.t = j.every * (0.7 + Math.random() * 0.6);
        const [x0, x1, z0, z1] = j.area;
        for (let k = 0; k < j.n; k++) j.list!.push({ x: x0 + 1 + Math.random() * (x1 - x0 - 2), z: z0 + 1 + Math.random() * (z1 - z0 - 2), t: j.warn });
      }
      for (let k = j.list!.length - 1; k >= 0; k--) {
        const jet = j.list![k];
        jet.t -= dt;
        if (jet.t > 0) { if (Math.random() < 0.6) this.burst(jet.x, j.y + 0.05, jet.z, 1, 0.4, 1.2, 0.07); continue; }
        for (const s of live) {
          const dx = s.com[0] - jet.x, dz = s.com[2] - jet.z, d = Math.hypot(dx, dz);
          if (d > 1.6 + s.radius * 0.6 || s.com[1] > j.y + 2.2) continue;
          const kk = 1 / Math.pow(s.scale, 0.5);
          const ox = d > 1e-3 ? dx / d : 0, oz = d > 1e-3 ? dz / d : 0;
          for (let i = 0; i < N; i++) { const o = i * 3; s.v[o] += ox * 3 * kk; s.v[o + 1] += j.power * kk; s.v[o + 2] += oz * 3 * kk; }
          s.launchT = 0.6;
          this.events.push({ text: j.text, who: s });
        }
        this.burst(jet.x, j.y + 0.1, jet.z, 18, 2.5, 8, 0.14);
        j.list!.splice(k, 1);
      }
    }

    if (this.waters.length) for (const s of live) s.swim = 0;
    for (const w of this.waters) this.updateWater(w, dt, live);

    for (const r of this.roamers) this.updateRoamer(r, dt, live);

    for (const f of this.updates) f(dt, live, slimes);
  }

  private updateWater(w: Water, dt: number, live: Slime[]) {
    let fx = 0, fz = 0;
    if (w.wave) {
      const wv = w.wave;
      wv.t! -= dt;
      if (wv.t! <= 0) { wv.t = wv.every; wv.on = wv.dur; this.events.push({ text: wv.text, who: null }); }
      if (wv.on! > 0) { wv.on! -= dt; const k = Math.sin(Math.PI * (1 - wv.on! / wv.dur)); fx = wv.fx * wv.force * k; fz = wv.fz * wv.force * k; }
    }
    for (const s of live) {
      if (!inRect(s.com[0], s.com[2], w.rect, s.radius) || s.com[1] > w.surf + s.radius * 2) continue;
      let wet = 0;
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        const depth = w.surf - (s.x[o + 1] - s.nodeR * 0.3);
        if (depth <= 0 || !inRect(s.x[o], s.x[o + 2], w.rect)) continue;
        wet++;
        // buoyancy beats gravity: goo floats with its top just out of the water
        s.v[o + 1] += (24 + 30 * Math.min(depth, 1.2)) * dt;
        s.v[o + 1] *= 1 - Math.min(1, 3.5 * dt);
        s.v[o] *= 1 - Math.min(1, 0.9 * dt); s.v[o + 2] *= 1 - Math.min(1, 0.9 * dt);
        s.v[o] += fx * dt; s.v[o + 2] += fz * dt;
      }
      if (wet / N > 0.25) s.swim = 1;
      // climbing out: a swimmer pushing against the pool edge gets heaved onto the deck
      if (s.swim && s.inS > 0.3 && !this.climbCool.has(s)) {
        const reach = s.radius + 1.2;
        const ax = s.com[0] + s.dirX * reach, az = s.com[2] + s.dirZ * reach;
        const g = groundBelow(ax, az, w.surf + 3);
        if (!inRect(ax, az, w.rect) && g > w.surf - 1 && g < w.surf + 3) {
          this.climbCool.set(s, 0.9);
          for (let i = 0; i < N; i++) { const o = i * 3; s.v[o] = s.dirX * 4.5; s.v[o + 1] = 7 + (g - w.surf) * 2.2; s.v[o + 2] = s.dirZ * 4.5; }
          s.launchT = 0.5;
          this.burst(s.com[0], w.surf, s.com[2], 8, 2, 3);
        }
      }
    }
  }

  private updateRoamer(r: Roamer, dt: number, live: Slime[]) {
    const [ax0, ax1, az0, az1] = r.area;
    r.turnT! -= dt;
    const nx = r.x! + Math.sin(r.a!) * r.speed * dt, nz = r.z! + Math.cos(r.a!) * r.speed * dt;
    const ahead = groundBelow(nx + Math.sin(r.a!) * r.r, nz + Math.cos(r.a!) * r.r, r.y + 3);
    const blocked = nx < ax0 + r.r || nx > ax1 - r.r || nz < az0 + r.r || nz > az1 - r.r || ahead > r.y + 0.6;
    if (blocked || r.turnT! <= 0) { r.a! += (blocked ? 2 : 0.6) + Math.random() * 1.6 * (Math.random() < 0.5 ? -1 : 1); r.turnT = 3 + Math.random() * 4; }
    else { r.x = nx; r.z = nz; }
    const fx = Math.sin(r.a!), fz = Math.cos(r.a!);
    for (const s of live) {
      const dx = s.com[0] - r.x!, dz = s.com[2] - r.z!, d = Math.hypot(dx, dz);
      if (d > r.r + s.radius + 0.5 || s.com[1] > r.y + r.h + s.radius || s.com[1] < r.y - 2) continue;
      if (r.suck && s.targetMass < r.suck.max && d < r.r * 0.9 && !this.cool.has(s) && dx * fx + dz * fz > 0) {
        this.ride(s, r.x!, r.y + 0.4, r.z!, { x: r.x! - fx * (r.r + 2.2), z: r.z! - fz * (r.r + 2.2), mx: r.x! - fx * r.r, my: r.y + 0.5, mz: r.z! - fz * r.r, vx: -fx * 9, vy: 4, vz: -fz * 9 }, 0.92, 0.35, 0.6);
        this.events.push({ text: r.suck.text, who: s });
        continue;
      }
      let hit = false;
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        const ex = s.x[o] - r.x!, ez = s.x[o + 2] - r.z!, e = Math.hypot(ex, ez), R = r.r + s.nodeR;
        if (e < R && e > 1e-3 && s.x[o + 1] < r.y + r.h + 0.6) {
          s.v[o] += (ex / e * (R - e) * r.push + fx * r.speed * 0.6) * dt * 4;
          s.v[o + 2] += (ez / e * (R - e) * r.push + fz * r.speed * 0.6) * dt * 4;
          hit = true;
        }
      }
      if (hit && r.pop && !this.bounceCool.has(s)) {
        this.bounceCool.set(s, 1.2);
        for (let i = 0; i < N; i++) { const o = i * 3; s.v[o] += dx / (d || 1) * r.pop * 0.6; s.v[o + 1] += r.pop; s.v[o + 2] += dz / (d || 1) * r.pop * 0.6; }
        if (r.text) this.events.push({ text: r.text, who: s });
      }
    }
    if (r.eat && this.food) {
      const ps = this.food.pellets;
      for (let i = 0; i < ps.length; i++) if (ps[i].alive && Math.hypot(ps[i].x - r.x!, ps[i].z - r.z!) < r.r) this.food.eat(i);
    }
  }

  /** Per-frame visuals. */
  render(dt: number) {
    for (const w of this.swirls) w.rotation.z -= dt * 1.6;
    for (const p of this.pads) if (p.mesh) {
      p.squash = Math.max(0, (p.squash ?? 0) - dt * 4);
      p.mesh.scale.set(1 + 0.06 * p.squash, 1 - 0.35 * p.squash, 1 + 0.06 * p.squash);
    }
    for (const d of this.dispensers) if (d.mesh) {
      d.squash = Math.max(0, d.squash! - dt * 1.5);
      d.mesh.scale.set(1, 1 - 0.35 * d.squash, 1 + 0.1 * d.squash);
    }
    for (const b of this.belts) if (b.mesh) { const t = (b.mesh.material as THREE.MeshStandardMaterial).map; if (t) t.offset.y -= dt * Math.hypot(b.vx, b.vz) / 1.2; }
    for (const sp of this.spinners) sp.mesh.rotation.y += sp.w * dt;
    for (const h of this.hots) {
      h.heat! += ((h.active ? 1 : 0) - h.heat!) * Math.min(1, dt * 3);
      for (const m of h.glow) m.emissiveIntensity = 0.1 + 1.6 * h.heat!;
      if (h.active && Math.random() < 0.25) {
        const [x0, x1, z0, z1] = h.rect;
        this.burst(x0 + Math.random() * (x1 - x0), h.top + 0.2, z0 + Math.random() * (z1 - z0), 1, 0.3, 2.5, 0.2, -1.5);
      }
    }
    for (const w of this.winds) {
      const sm = w.streaks!.material as THREE.MeshBasicMaterial;
      sm.opacity += ((w.active ? 0.45 : 0) - sm.opacity) * Math.min(1, dt * 6);
      if (w.fan) w.fan.rotation.z += dt * (w.active ? 30 : 1);
      const yaw = Math.atan2(-w.fz, w.fx);
      for (let i = 0; i < w.sp!.length; i++) {
        const p = w.sp![i];
        p.x += p.s * dt * w.fx; p.z += p.s * dt * w.fz;
        if (!inRect(p.x, p.z, w.zone, 0.1)) w.sp![i] = this.newStreak(w);
        this.q.setFromAxisAngle(this.v3.set(0, 1, 0), yaw);
        this.m4.compose(this.v3.set(p.x, p.y, p.z), this.q, this.s3.set(1, 1, 1));
        w.streaks!.setMatrixAt(i, this.m4);
      }
      w.streaks!.instanceMatrix.needsUpdate = true;
    }
    for (const w of this.waters) if (w.tex) { w.tex.offset.x += dt * 0.03; w.tex.offset.y += dt * 0.02; }
    for (const r of this.roamers) {
      r.mesh.position.set(r.x!, r.y + (r.bob ? r.bob * Math.sin(this.time * 3 + r.r) : 0), r.z!);
      r.mesh.rotation.y = r.a!;
      if (r.roll) r.roll.rotation.x += dt * r.speed / Math.max(0.5, r.r);
      if (r.spin) r.spin.rotation.y += dt * 14;
    }
    for (const b of this.bubbles) {
      const w = 1 + Math.sin(this.time * 4 + b.ph) * 0.04;
      b.mesh.position.set(b.x, b.y, b.z);
      b.mesh.scale.set(b.r * w, b.r / w, b.r * w);
    }
    for (const f of this.renders) f(dt);

    let n = 0;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) { this.parts.splice(i, 1); continue; }
      p.vy -= p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    }
    this.q.identity();
    for (const p of this.parts) {
      const r = p.r * Math.min(1, p.life * 2);
      this.m4.compose(this.v3.set(p.x, p.y, p.z), this.q, this.s3.set(r, r, r));
      this.splash.setMatrixAt(n++, this.m4);
    }
    this.splash.count = n;
    this.splash.instanceMatrix.needsUpdate = true;
  }
}

function swirlCanvas() {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(S / 2, S / 2, 3, S / 2, S / 2, S * 0.5);
  gr.addColorStop(0, 'rgba(10,20,30,.85)'); gr.addColorStop(0.55, 'rgba(60,120,160,.35)'); gr.addColorStop(1, 'rgba(160,220,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 2.5;
  for (let arm = 0; arm < 4; arm++) {
    g.beginPath();
    for (let t = 0; t < 1; t += 0.02) {
      const a = arm * Math.PI / 2 + t * 5, r = 3 + t * S * 0.45;
      const x = S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r;
      if (t === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  return c;
}

function grateCanvas() {
  const S = 64, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c3ccd4'; g.fillRect(0, 0, S, S);
  g.fillStyle = '#1b1f24';
  for (let i = 1; i < 8; i++) g.fillRect(7, i * 8 - 2, S - 14, 3);
  return c;
}

function rippleCanvas() {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(160,200,230,.55)'; g.lineWidth = 3;
  for (let i = 0; i < 9; i++) {
    g.beginPath();
    const y = (i * 37) % S, x = (i * 71) % S;
    g.ellipse(x, y, 22 + (i % 3) * 8, 7, 0.3 * i, 0, Math.PI * 1.3);
    g.stroke();
  }
  return c;
}
