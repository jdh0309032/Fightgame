import * as THREE from 'three';
import { TOILET, SINK, TUB, FLOOR_DRAIN, DRYER, TP_ROLL, groundBelow } from './arena';
import { Slime, N, MIN_MASS } from './xpbd';

/**
 * Bathroom gimmicks:
 *  - toilet flush: stepping on the red pedal swirls the bowl, then everything in it is flushed
 *    (loses some goo) and shoots out of the floor drain
 *  - sink drain: a small slime that slips into the basin drain rides the pipe down and pops out under the counter
 *  - jacuzzi jets: the soapy tub fires bubble jets that fling slimes up (sometimes out of the tub)
 *  - hair dryer: blows a gust along the near wall on a cycle
 * Only slimes this client simulates are moved; remote ones are driven by their owners.
 */

const FLUSH_ARM = 0.6, FLUSH_SWIRL = 2.4, FLUSH_COOL = 7;
const FLUSH_KEEP = 0.75;          // share of goo that survives the trip
const SINK_MAX_MASS = 6;          // 1.5 L: anything bigger won't fit the drain
const JET_EVERY = 4.5, JET_WARN = 0.8;
const DRYER_ON = 4.5, DRYER_OFF = 3.5;

type Exit = { x: number; z: number; vx: number; vy: number; vz: number };
export type GimmickEvent = { text: string; who: Slime | null };

const inRect = (x: number, z: number, r: readonly number[], m = 0) => x > r[0] - m && x < r[1] + m && z > r[2] - m && z < r[3] + m;

export class Gimmicks {
  events: GimmickEvent[] = [];
  private flushState: 'idle' | 'armed' | 'swirl' | 'cool' = 'idle';
  private flushT = 0;
  private pending = new Map<Slime, Exit>();
  private jetT = JET_EVERY;
  private jets: { x: number; z: number; t: number }[] = [];
  private dryerT = 0;
  dryerOn = false;
  private time = 0;

  // visuals
  private water: THREE.Mesh;
  private waterTex: THREE.CanvasTexture;
  private pedal: THREE.Mesh;
  private fanBlades: THREE.Object3D;
  private streaks: THREE.InstancedMesh;
  private streakPos: { x: number; y: number; z: number; s: number }[] = [];
  private splash: THREE.InstancedMesh;
  private parts: { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; r: number }[] = [];
  private foam: THREE.InstancedMesh;
  private foamPos: { x: number; z: number; r: number; ph: number }[] = [];
  private m = new THREE.Matrix4();

  constructor(scene: THREE.Scene) {
    const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe6ec, metalness: 1, roughness: 0.15 });
    const porcelain = new THREE.MeshStandardMaterial({ color: 0xf6f8fa, roughness: 0.12, envMapIntensity: 1.2 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x23272d, roughness: 0.6, metalness: 0.4 });
    const add = (o: THREE.Object3D, shadow = true) => { o.traverse((c) => { if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).castShadow = shadow; }); scene.add(o); return o; };
    const cyl = (r: number, h: number, mat: THREE.Material, seg = 24) => new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);

    // --- toilet: swirling water, seat lid, flush lever, pedal
    const [bx0, bx1, bz0, bz1] = TOILET.bowl;
    this.waterTex = new THREE.CanvasTexture(swirlCanvas());
    this.waterTex.center.set(0.5, 0.5);
    this.waterTex.colorSpace = THREE.SRGBColorSpace;
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(bx1 - bx0 - 0.1, bz1 - bz0 - 0.1),
      new THREE.MeshStandardMaterial({ map: this.waterTex, transparent: true, opacity: 0.85, roughness: 0.05, envMapIntensity: 1.4 }));
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.set((bx0 + bx1) / 2, TOILET.waterY + 0.01, (bz0 + bz1) / 2);
    scene.add(this.water);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(bx1 - bx0 + 2.2, 3.6, 0.3), porcelain);
    lid.position.set((bx0 + bx1) / 2, TOILET.rimY + 1.8, 14.35); lid.rotation.x = -0.12;
    add(lid);
    const lever = cyl(0.12, 1.2, chrome); lever.rotation.z = Math.PI / 2; lever.position.set(-5.2, 4.4, 14.5);
    add(lever);
    const [px0, px1, pz0, pz1] = TOILET.pedal;
    const plate = cyl(0.85, 0.08, dark); plate.position.set((px0 + px1) / 2, 0.04, (pz0 + pz1) / 2);
    add(plate, false);
    this.pedal = cyl(0.62, 0.22, new THREE.MeshStandardMaterial({ color: 0xff3b46, roughness: 0.35, emissive: 0x400006 }));
    this.pedal.position.set((px0 + px1) / 2, 0.15, (pz0 + pz1) / 2);
    add(this.pedal);

    // --- floor drain (flush exit) and sink outlet pipe
    const grate = (x: number, y: number, z: number, r: number) => {
      const g = cyl(r, 0.04, new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(grateCanvas()), metalness: 0.9, roughness: 0.3 }), 32);
      g.position.set(x, y, z); add(g, false);
    };
    grate(FLOOR_DRAIN[0], 0.02, FLOOR_DRAIN[1], 0.9);
    grate(SINK.drain[0], SINK.floorY + 0.02, SINK.drain[1], 0.45);
    const pipe = cyl(0.42, 1.2, chrome); pipe.rotation.x = Math.PI / 2; pipe.position.set(SINK.outlet[0], 0.5, 9 - 0.4);
    add(pipe);
    // faucet on the vanity
    const tap = cyl(0.18, 1.4, chrome); tap.position.set(SINK.drain[0], 3.9, 14.6); add(tap);
    const spout = cyl(0.14, 1.4, chrome); spout.rotation.x = Math.PI / 2; spout.position.set(SINK.drain[0], 4.55, 13.95); add(spout);
    for (const dx of [-1, 1]) { const h = cyl(0.22, 0.25, chrome); h.position.set(SINK.drain[0] + dx * 1.1, 3.35, 14.8); add(h); }
    // mirror above the vanity
    const mirror = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 4.2), new THREE.MeshStandardMaterial({ color: 0xcfdde6, metalness: 1, roughness: 0.04 }));
    mirror.position.set(7.8, 6.6, 15.97); mirror.rotation.y = Math.PI; scene.add(mirror);

    // --- tub faucet and foam
    const tubTap = cyl(0.2, 1.8, chrome); tubTap.rotation.x = Math.PI / 2; tubTap.position.set((TUB.inner[0] + TUB.inner[1]) / 2, 3, -15.3); add(tubTap);
    const fr = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, transparent: true, opacity: 0.8 });
    const nf = 46;
    this.foam = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), fr, nf);
    for (let i = 0; i < nf; i++) {
      // foam hugs the tub walls, leaving the middle to slide in
      const side = i % 4, u = Math.random();
      const [x0, x1, z0, z1] = TUB.inner;
      const x = side < 2 ? x0 + u * (x1 - x0) : side === 2 ? x0 + 0.3 : x1 - 0.3;
      const z = side === 0 ? z0 + 0.3 : side === 1 ? z1 - 0.3 : z0 + u * (z1 - z0);
      this.foamPos.push({ x, z, r: 0.25 + Math.random() * 0.4, ph: Math.random() * 6.28 });
    }
    scene.add(this.foam);

    // --- toilet paper roll (collision is a box in arena.ts)
    const len = TP_ROLL.x1 - TP_ROLL.x0;
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(TP_ROLL.r, TP_ROLL.r, len, 32, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xfbfbf6, roughness: 0.9, side: THREE.DoubleSide }));
    roll.rotation.z = Math.PI / 2; roll.position.set((TP_ROLL.x0 + TP_ROLL.x1) / 2, TP_ROLL.r, TP_ROLL.z);
    add(roll);
    for (const ex of [TP_ROLL.x0, TP_ROLL.x1]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, TP_ROLL.r, 32), new THREE.MeshStandardMaterial({ color: 0xf0eee6, side: THREE.DoubleSide }));
      ring.rotation.y = Math.PI / 2; ring.position.set(ex, TP_ROLL.r, TP_ROLL.z); scene.add(ring);
      const core = new THREE.Mesh(new THREE.CircleGeometry(0.32, 24), new THREE.MeshStandardMaterial({ color: 0x8a6a45, side: THREE.DoubleSide }));
      core.rotation.y = Math.PI / 2; core.position.set(ex + (ex < 0 ? 0.01 : -0.01), TP_ROLL.r, TP_ROLL.z); scene.add(core);
    }

    // --- hair dryer lying by the wall, nozzle along +x
    const dryer = new THREE.Group();
    const shell = new THREE.MeshStandardMaterial({ color: 0x7b5cff, roughness: 0.35 });
    const body = cyl(0.8, 2.2, shell); body.rotation.z = Math.PI / 2; dryer.add(body);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.65, 0.9, 20), shell); nozzle.rotation.z = -Math.PI / 2; nozzle.position.x = 1.5; dryer.add(nozzle);
    const handle = cyl(0.35, 1.9, shell); handle.position.set(-0.2, -0.3, -1); handle.rotation.x = Math.PI / 2.3; dryer.add(handle);
    this.fanBlades = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.3, 0.25), dark); this.fanBlades.position.x = -1.12; dryer.add(this.fanBlades);
    dryer.position.set(DRYER.at[0] + 1.1, 0.8, DRYER.at[1]);
    add(dryer);
    const ns = 26;
    this.streaks = new THREE.InstancedMesh(new THREE.BoxGeometry(1.2, 0.04, 0.04),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 }), ns);
    for (let i = 0; i < ns; i++) this.streakPos.push(this.newStreak(true));
    scene.add(this.streaks);

    // --- splash / bubble particles
    this.splash = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xbfe6ff, roughness: 0.05, transparent: true, opacity: 0.75 }), 90);
    this.splash.frustumCulled = false;
    scene.add(this.splash);
  }

  private newStreak(any = false) {
    const [x0, x1, z0, z1] = DRYER.zone;
    return { x: any ? x0 + Math.random() * (x1 - x0) : x0 + 1, y: 0.3 + Math.random() * 1.6, z: z0 + 0.3 + Math.random() * (z1 - z0 - 0.6), s: 9 + Math.random() * 6 };
  }

  private burst(x: number, y: number, z: number, n: number, speed: number, up: number, r = 0.12) {
    for (let i = 0; i < n; i++) {
      if (this.parts.length >= 90) this.parts.shift();
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.6);
      this.parts.push({ x, y, z, vx: Math.cos(a) * s, vy: up * (0.6 + Math.random() * 0.6), vz: Math.sin(a) * s, life: 0.7 + Math.random() * 0.5, r: r * (0.6 + Math.random() * 0.8) });
    }
  }

  private enter(s: Slime, t: number, exit: Exit, keep: number) {
    s.transitT = t;
    s.targetMass = Math.max(MIN_MASS * 1.3, s.targetMass * keep);
    s.mass = Math.min(s.mass, s.targetMass);
    this.pending.set(s, exit);
    s.inS = 0;
    // the camera and the bots follow the slime to where it will come out
    s.com[0] = exit.x; s.com[2] = exit.z; s.com[1] = groundBelow(exit.x, exit.z, 4);
  }

  private emerge(s: Slime, e: Exit) {
    const y = groundBelow(e.x, e.z, 4);
    s.spawn(e.x, y, e.z, s.targetMass, Math.atan2(e.vx, e.vz));
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      s.v[o] = e.vx; s.v[o + 1] = e.vy; s.v[o + 2] = e.vz;
    }
    s.transitT = 0;
    this.burst(e.x, y + 0.3, e.z, 16, 4, 6);
  }

  /** Fixed-step update. `own` is true for slimes this client simulates. */
  update(dt: number, slimes: Slime[], own: (s: Slime) => boolean) {
    this.time += dt;
    const live = slimes.filter((s) => s.alive && s.transitT <= 0 && own(s));

    // pipes in progress
    for (const [s, e] of this.pending) {
      if (!s.alive) { this.pending.delete(s); s.transitT = 0; continue; }
      s.transitT -= dt;
      if (s.transitT <= 0) { this.pending.delete(s); this.emerge(s, e); }
    }

    // ---- toilet flush
    const [bx0, bx1, bz0, bz1] = TOILET.bowl;
    const bcx = (bx0 + bx1) / 2, bcz = (bz0 + bz1) / 2;
    const inBowl = (s: Slime) => inRect(s.com[0], s.com[2], TOILET.bowl, 0.2) && s.com[1] < TOILET.rimY + 0.4;
    if (this.flushState === 'idle') {
      for (const s of live) {
        if (pressing(s)) {
          this.flushState = 'armed'; this.flushT = FLUSH_ARM;
          this.events.push({ text: '🚽 물 내림!', who: s });
          break;
        }
      }
    } else {
      this.flushT -= dt;
      if (this.flushState === 'armed' && this.flushT <= 0) { this.flushState = 'swirl'; this.flushT = FLUSH_SWIRL; }
      else if (this.flushState === 'swirl') {
        for (const s of live) {
          if (!inBowl(s)) continue;
          for (let i = 0; i < N; i++) {
            const o = i * 3;
            const dx = s.x[o] - bcx, dz = s.x[o + 2] - bcz, d = Math.hypot(dx, dz) || 1;
            s.v[o] += (-dx / d * 9 + -dz / d * 14) * dt;
            s.v[o + 2] += (-dz / d * 9 + dx / d * 14) * dt;
          }
        }
        if (Math.random() < 0.5) this.burst(bcx + (Math.random() - 0.5) * 1.6, TOILET.waterY + 0.1, bcz + (Math.random() - 0.5) * 3, 1, 1.2, 1.5, 0.08);
        if (this.flushT <= 0) {
          for (const s of live) {
            if (!inBowl(s)) continue;
            const a = Math.random() * Math.PI * 2;
            this.enter(s, 1.4, { x: FLOOR_DRAIN[0], z: FLOOR_DRAIN[1], vx: Math.cos(a) * 3, vy: 9, vz: Math.sin(a) * 3 }, FLUSH_KEEP);
            this.events.push({ text: '🌀 변기에 휩쓸림…', who: s });
          }
          this.burst(bcx, TOILET.waterY + 0.2, bcz, 14, 2, 3);
          this.flushState = 'cool'; this.flushT = FLUSH_COOL;
        }
      } else if (this.flushState === 'cool' && this.flushT <= 0) this.flushState = 'idle';
    }

    // ---- sink drain -> pipe -> under the counter
    for (const s of live) {
      if (s.transitT > 0) continue;
      const d = Math.hypot(s.com[0] - SINK.drain[0], s.com[2] - SINK.drain[1]);
      if (d < 0.75 && s.com[1] < SINK.floorY + 1.1 && s.targetMass < SINK_MAX_MASS) {
        this.burst(SINK.drain[0], SINK.floorY + 0.1, SINK.drain[1], 8, 1.5, 2, 0.08);
        this.enter(s, 0.9, { x: SINK.outlet[0], z: SINK.outlet[1], vx: (Math.random() - 0.5) * 2, vy: 2.5, vz: -7 }, 1);
        this.events.push({ text: '🚰 배수구로 쏙!', who: s });
      }
    }

    // ---- jacuzzi jets in the tub
    this.jetT -= dt;
    if (this.jetT <= 0) {
      this.jetT = JET_EVERY * (0.7 + Math.random() * 0.6);
      const [x0, x1, z0, z1] = TUB.inner;
      for (let k = 0; k < 2; k++) this.jets.push({ x: x0 + 1 + Math.random() * (x1 - x0 - 2), z: z0 + 1 + Math.random() * (z1 - z0 - 2), t: JET_WARN });
    }
    for (let j = this.jets.length - 1; j >= 0; j--) {
      const jet = this.jets[j];
      jet.t -= dt;
      if (jet.t > 0) { if (Math.random() < 0.6) this.burst(jet.x, TUB.floorY + 0.05, jet.z, 1, 0.4, 1.2, 0.07); continue; }
      for (const s of live) {
        const dx = s.com[0] - jet.x, dz = s.com[2] - jet.z, d = Math.hypot(dx, dz);
        if (d > 1.4 + s.radius * 0.6 || s.com[1] > TUB.floorY + 1.6) continue;
        const k = 1 / Math.pow(s.scale, 0.5); // big goo barely budges
        const ox = d > 1e-3 ? dx / d : 0, oz = d > 1e-3 ? dz / d : 0;
        for (let i = 0; i < N; i++) {
          const o = i * 3;
          s.v[o] += ox * 3 * k; s.v[o + 1] += 10 * k; s.v[o + 2] += oz * 3 * k;
        }
        this.events.push({ text: '🛁 거품 분사!', who: s });
      }
      this.burst(jet.x, TUB.floorY + 0.1, jet.z, 18, 2.5, 8, 0.14);
      this.jets.splice(j, 1);
    }

    // ---- hair dryer gusts
    this.dryerT -= dt;
    if (this.dryerT <= 0) { this.dryerOn = !this.dryerOn; this.dryerT = this.dryerOn ? DRYER_ON : DRYER_OFF; }
    if (this.dryerOn) {
      for (const s of live) {
        if (!inRect(s.com[0], s.com[2], DRYER.zone) || s.com[1] > 2.5) continue;
        const fall = 1 - Math.max(0, (s.com[0] - DRYER.zone[0]) / (DRYER.zone[1] - DRYER.zone[0])) * 0.6; // weaker far from the nozzle
        const a = 26 * fall / Math.pow(s.scale, 0.7);
        for (let i = 0; i < N; i++) s.v[i * 3] += a * dt;
      }
    }
  }

  /** Per-frame visuals. */
  render(dt: number) {
    const swirling = this.flushState === 'swirl';
    this.waterTex.rotation += dt * (swirling ? 7 : this.flushState === 'armed' ? 2 : 0.15);
    this.water.position.y = TOILET.waterY + 0.01 + (swirling ? -0.08 * Math.sin(Math.min(1, 1 - this.flushT / FLUSH_SWIRL) * Math.PI) : 0);
    this.pedal.position.y = this.flushState === 'idle' ? 0.15 : 0.06;

    this.fanBlades.rotation.x += dt * (this.dryerOn ? 40 : 0);
    const sm = this.streaks.material as THREE.MeshBasicMaterial;
    sm.opacity += ((this.dryerOn ? 0.45 : 0) - sm.opacity) * Math.min(1, dt * 6);
    for (let i = 0; i < this.streakPos.length; i++) {
      const p = this.streakPos[i];
      p.x += p.s * dt;
      if (p.x > DRYER.zone[1]) this.streakPos[i] = this.newStreak();
      this.m.makeTranslation(p.x, p.y, p.z);
      this.streaks.setMatrixAt(i, this.m);
    }
    this.streaks.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.foamPos.length; i++) {
      const f = this.foamPos[i];
      const r = f.r * (1 + 0.08 * Math.sin(this.time * 1.5 + f.ph));
      this.m.makeScale(r, r * 0.7, r).setPosition(f.x, TUB.floorY + r * 0.4, f.z);
      this.foam.setMatrixAt(i, this.m);
    }
    this.foam.instanceMatrix.needsUpdate = true;

    let n = 0;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) { this.parts.splice(i, 1); continue; }
      p.vy -= 14 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.02) { p.y = 0.02; p.vy *= -0.3; }
    }
    for (const p of this.parts) {
      const r = p.r * Math.min(1, p.life * 2);
      this.m.makeScale(r, r, r).setPosition(p.x, p.y, p.z);
      this.splash.setMatrixAt(n++, this.m);
    }
    this.splash.count = n;
    this.splash.instanceMatrix.needsUpdate = true;
  }
}

function pressing(s: Slime) {
  const r = TOILET.pedal;
  for (let i = 0; i < N; i++) {
    const o = i * 3;
    if (s.x[o + 1] < 0.7 && inRect(s.x[o], s.x[o + 2], r)) return true;
  }
  return false;
}

function swirlCanvas() {
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(S / 2, S / 2, 6, S / 2, S / 2, S * 0.7);
  gr.addColorStop(0, '#1f5f99'); gr.addColorStop(1, '#9bd8f3');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 3;
  for (let arm = 0; arm < 4; arm++) {
    g.beginPath();
    for (let t = 0; t < 1; t += 0.02) {
      const a = arm * Math.PI / 2 + t * 5, r = 6 + t * S * 0.5;
      const x = S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r;
      if (t === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  return c;
}

function grateCanvas() {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#b9c2c9'; g.fillRect(0, 0, S, S);
  g.fillStyle = '#15181c';
  for (let i = 1; i < 8; i++) g.fillRect(14, i * 16 - 3, S - 28, 6);
  return c;
}
