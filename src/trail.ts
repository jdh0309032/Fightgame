import * as THREE from 'three';
import { groundTilt } from './arena';
import type { Slime } from './xpbd';

/** Glossy mucus smears left behind on the floor; they shrink and dry over a few seconds. */
const MAX = 220;
const LIFE = 4.5;

export class SlimeTrail {
  private mesh: THREE.InstancedMesh;
  private life = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private pos: { x: number; y: number; z: number; a: number; rot: number }[] = [];
  private next = 0;
  private timers = new Map<Slime, number>();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.CircleGeometry(1, 20);
    // wobbly edge so smears aren't perfect discs
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 1; i < p.count; i++) {
      const k = 1 + 0.16 * Math.sin(i * 2.3) + 0.08 * Math.sin(i * 5.1);
      p.setXY(i, p.getX(i) * k, p.getY(i) * k);
    }
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, transparent: true, opacity: 0.42, roughness: 0.05, metalness: 0,
      clearcoat: 1, clearcoatRoughness: 0.02, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    for (let i = 0; i < MAX; i++) {
      this.pos.push({ x: 0, y: -999, z: 0, a: 0, rot: 0 });
      this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, new THREE.Color(0xffffff));
    }
    scene.add(this.mesh);
  }

  reset() { this.life.fill(0); }

  update(slimes: Slime[], dt: number) {
    for (const s of slimes) {
      if (!s.alive || s.transitT > 0 || s.groundedRatio < 0.3) continue;
      const sp = Math.hypot(s.comV[0], s.comV[2]);
      let t = (this.timers.get(s) ?? 0) - dt * Math.min(1, sp / 1.2);
      if (t <= 0 && sp > 0.25) {
        t = 0.11;
        const g = groundTilt(s.com[0] - s.comV[0] * 0.08, s.com[2] - s.comV[2] * 0.08, s.com[1] + 0.3);
        if (g.y > -10) {
          const i = this.next; this.next = (this.next + 1) % MAX;
          this.pos[i] = { x: s.com[0] - s.comV[0] * 0.08, y: g.y + 0.012, z: s.com[2] - s.comV[2] * 0.08, a: g.a, rot: Math.random() * 6.28 };
          this.life[i] = LIFE;
          this.size[i] = (0.45 + Math.random() * 0.2) * s.scale;
          this.mesh.setColorAt(i, new THREE.Color(s.color).lerp(new THREE.Color(0xffffff), 0.35));
          this.mesh.instanceColor!.needsUpdate = true;
        }
      }
      this.timers.set(s, t);
    }
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) { this.m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this.m); continue; }
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / LIFE);
      const r = this.size[i] * (0.35 + 0.65 * Math.sqrt(k));
      const p = this.pos[i];
      this.e.set(-Math.PI / 2 + p.a, 0, p.rot, 'XYZ');
      this.q.setFromEuler(this.e);
      this.v.set(p.x, p.y, p.z);
      this.sc.set(r, r * 0.8, 1);
      this.m.compose(this.v, this.q, this.sc);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
