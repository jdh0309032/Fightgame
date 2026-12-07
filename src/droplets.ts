import * as THREE from 'three';
import { groundBelow } from './arena';
import type { Slime } from './xpbd';

/** Goo droplets: flung off on hard landings and fast runs, they fly, splat flat on the floor and soak in. */
const MAX = 240;

interface Drop { x: number; y: number; z: number; vx: number; vy: number; vz: number; r: number; life: number; splat: number; rot: number }

export class Droplets {
  private mesh: THREE.InstancedMesh;
  private drops: Drop[] = [];
  private cols: THREE.Color[] = [];
  private prevVy = new Map<Slime, number>();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private e = new THREE.Euler();

  constructor(scene: THREE.Scene) {
    const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.05, transparent: true, opacity: 0.82 });
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), mat, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.count = 0;
    for (let i = 0; i < MAX; i++) this.mesh.setColorAt(i, new THREE.Color(0xffffff));
    scene.add(this.mesh);
  }

  reset() { this.drops.length = 0; this.cols.length = 0; this.prevVy.clear(); }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, r: number, color: number) {
    if (this.drops.length >= MAX) { this.drops.shift(); this.cols.shift(); }
    this.drops.push({ x, y, z, vx, vy, vz, r, life: 1.6 + Math.random() * 0.8, splat: 0, rot: Math.random() * 6.28 });
    this.cols.push(new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.25));
  }

  /** Splash out of a slime: n drops thrown outward from its rim. */
  splash(s: Slime, n: number, speed: number, up: number) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, sp = speed * (0.5 + Math.random() * 0.7);
      const rr = s.radius * 0.8;
      this.spawn(s.com[0] + Math.cos(a) * rr, s.minY + 0.25 * s.scale, s.com[2] + Math.sin(a) * rr,
        Math.cos(a) * sp + s.comV[0] * 0.3, up * (0.5 + Math.random() * 0.8), Math.sin(a) * sp + s.comV[2] * 0.3,
        (0.06 + Math.random() * 0.08) * Math.sqrt(s.scale), s.color);
    }
  }

  update(slimes: Slime[], dt: number) {
    for (const s of slimes) {
      if (!s.alive || s.hidden || s.transitT > 0) { this.prevVy.delete(s); continue; }
      const pv = this.prevVy.get(s) ?? 0;
      // hard landing: the body slaps the floor and throws a ring of drops
      if (pv < -7 && s.groundedRatio > 0.25) this.splash(s, Math.round(5 + Math.min(10, -pv * 0.5) * Math.sqrt(s.scale)), 2.5 + Math.min(4, -pv * 0.2), 3 + Math.min(4, -pv * 0.2));
      this.prevVy.set(s, s.groundedRatio > 0.25 ? 0 : s.comV[1]);
      // running fast: a drop now and then flicks off the heel
      const sp = Math.hypot(s.comV[0], s.comV[2]);
      if (sp > 4.5 && s.groundedRatio > 0.3 && Math.random() < dt * (sp - 4) * 1.6) {
        const bx = -s.dirX, bz = -s.dirZ;
        this.spawn(s.com[0] + bx * s.radius * 0.8, s.minY + 0.2 * s.scale, s.com[2] + bz * s.radius * 0.8,
          bx * 1.5 + (Math.random() - 0.5) * 2, 2 + Math.random() * 2, bz * 1.5 + (Math.random() - 0.5) * 2, (0.05 + Math.random() * 0.05) * Math.sqrt(s.scale), s.color);
      }
    }

    let n = 0;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.life -= dt;
      if (d.life <= 0) { this.drops.splice(i, 1); this.cols.splice(i, 1); continue; }
      if (d.splat === 0) {
        d.vy -= 16 * dt;
        const nx = d.x + d.vx * dt, ny = d.y + d.vy * dt, nz = d.z + d.vz * dt;
        const g = groundBelow(nx, nz, d.y + 0.05);
        if (ny - d.r * 0.3 <= g) { d.splat = 1; d.y = g + 0.01; d.x = nx; d.z = nz; d.life = Math.min(d.life, 1.4); }
        else { d.x = nx; d.y = ny; d.z = nz; }
      } else d.splat = Math.min(3, d.splat + dt * 12);
    }
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      const fade = Math.min(1, d.life * 1.5);
      if (d.splat === 0) {
        // stretched along its flight
        const sp = Math.hypot(d.vx, d.vy, d.vz) || 1;
        this.q.setFromUnitVectors(this.v.set(0, 1, 0), this.s.set(d.vx / sp, d.vy / sp, d.vz / sp));
        const st = 1 + Math.min(1.2, sp * 0.08);
        this.m.compose(this.v.set(d.x, d.y, d.z), this.q, this.s.set(d.r / Math.sqrt(st), d.r * st, d.r / Math.sqrt(st)));
      } else {
        // a flat splat that spreads a little, then soaks in
        const k = Math.min(1, d.splat);
        this.e.set(0, d.rot, 0); this.q.setFromEuler(this.e);
        const w = d.r * (1 + 0.9 * k) * fade, h = d.r * (1 - 0.75 * k) * fade;
        this.m.compose(this.v.set(d.x, d.y + h * 0.4, d.z), this.q, this.s.set(w * 1.15, h, w));
      }
      this.mesh.setMatrixAt(n, this.m);
      this.mesh.setColorAt(n, this.cols[i]);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
