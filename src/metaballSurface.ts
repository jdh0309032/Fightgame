import * as THREE from 'three';
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js';
import { N, type Slime } from './xpbd';
import type { Ball } from './absorb';

const RES = 30;
const ISO = 80;
const SUB = 12;

/** Wet slime: clear coat, view-dependent thickness (thin rims see-through, thick core cloudy). */
export function makeSlimeMaterial(color: number): THREE.MeshPhysicalMaterial {
  const c = new THREE.Color(color);
  const m = new THREE.MeshPhysicalMaterial({
    color: c.clone().lerp(new THREE.Color(0xffffff), 0.45),
    roughness: 0.035,
    metalness: 0,
    transmission: 0.97,                       // mostly see-through
    thickness: 1.1,
    ior: 1.34,                                // water-like
    attenuationColor: c.clone().lerp(new THREE.Color(0xffffff), 0.1),
    attenuationDistance: 0.75,                // tint builds up only in the thick core
    clearcoat: 1,
    clearcoatRoughness: 0.02,                 // sharp wet highlight
    specularIntensity: 1,
    specularColor: new THREE.Color(0xffffff),
    iridescence: 0.12,                        // faint oily sheen of mucus
    iridescenceIOR: 1.3,
    envMapIntensity: 1.4,
  });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <transmission_fragment>',
      THREE.ShaderChunk.transmission_fragment.replace(
        'material.thickness = thickness;',
        'material.thickness = thickness * ( 0.03 + 0.97 * pow( saturate( dot( normal, geometryViewDir ) ), 1.6 ) );',
      ),
    );
  };
  return m;
}

const eyeWhite = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15 });
const eyePupil = new THREE.MeshStandardMaterial({ color: 0x0a0a10, roughness: 0.1 });
const eyeGeo = new THREE.SphereGeometry(1, 20, 14);

export class SlimeSurface {
  mc: MarchingCubes;
  material: THREE.MeshPhysicalMaterial;
  eyes = new THREE.Group();
  private eyeL: THREE.Group;
  private eyeR: THREE.Group;
  private eyePos = new THREE.Vector3();
  private eyeInit = false;

  constructor(scene: THREE.Scene, color: number) {
    this.material = makeSlimeMaterial(color);
    this.mc = new MarchingCubes(RES, this.material, false, false, 24000);
    this.mc.isolation = ISO;
    this.mc.castShadow = true;
    this.mc.frustumCulled = false;
    scene.add(this.mc);
    const mkEye = () => {
      const g = new THREE.Group();
      const w = new THREE.Mesh(eyeGeo, eyeWhite);
      const p = new THREE.Mesh(eyeGeo, eyePupil);
      p.scale.setScalar(0.52); p.position.z = 0.6;
      g.add(w, p);
      this.eyes.add(g);
      return g;
    };
    this.eyeL = mkEye(); this.eyeR = mkEye();
    scene.add(this.eyes);
  }

  update(s: Slime, dt: number, extra: Ball[] = []) {
    const body = s.alive;
    this.mc.visible = body || extra.length > 0;
    this.eyes.visible = body;
    if (!body) this.eyeInit = false;
    if (!this.mc.visible) return;

    // per-slime bounding cube (no global grid); grows to cover strands flowing in or out
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    let rmax = 0;
    if (body) {
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        x0 = Math.min(x0, s.x[o]); x1 = Math.max(x1, s.x[o]);
        y0 = Math.min(y0, s.x[o + 1]); y1 = Math.max(y1, s.x[o + 1]);
        z0 = Math.min(z0, s.x[o + 2]); z1 = Math.max(z1, s.x[o + 2]);
      }
      rmax = 0.5 * s.scale;
    }
    for (const b of extra) {
      x0 = Math.min(x0, b.x); x1 = Math.max(x1, b.x);
      y0 = Math.min(y0, b.y); y1 = Math.max(y1, b.y);
      z0 = Math.min(z0, b.z); z1 = Math.max(z1, b.z);
      rmax = Math.max(rmax, b.r);
    }
    const rv = 0.5 * s.scale;                 // visual blob radius per node
    const margin = rmax * 1.9 + 0.1;
    const L = Math.max(x1 - x0, y1 - y0, z1 - z0) + margin * 2;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
    this.mc.position.set(cx, cy, cz);
    this.mc.scale.setScalar(L / 2);
    this.mc.reset();
    const rs = rv / L;
    const strength = rs * rs * (ISO + SUB);
    if (body) {
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        this.mc.addBall((s.x[o] - cx) / L + 0.5, (s.x[o + 1] - cy) / L + 0.5, (s.x[o + 2] - cz) / L + 0.5, strength, SUB);
      }
    }
    for (const b of extra) {
      const rb = b.r / L;
      this.mc.addBall((b.x - cx) / L + 0.5, (b.y - cy) / L + 0.5, (b.z - cz) / L + 0.5, rb * rb * (ISO + SUB), SUB);
    }
    this.mc.update();
    this.material.thickness = 1.1 * s.scale;
    if (!body) return;

    // eyes: half-buried in the front-most dense part of the body
    const dx = s.dirX, dz = s.dirZ;
    let fx = 0, fy = 0, fz = 0, wsum = 0, ytop = -Infinity;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      const f = (s.x[o] - s.com[0]) * dx + (s.x[o + 2] - s.com[2]) * dz;
      const w = Math.exp(f * 3 / s.scale);
      fx += s.x[o] * w; fy += s.x[o + 1] * w; fz += s.x[o + 2] * w; wsum += w;
      if (f > -0.1 * s.scale) ytop = Math.max(ytop, s.x[o + 1]);
    }
    fx /= wsum; fy /= wsum; fz /= wsum;
    // sit on the upper-front skin so they read from the high chase camera
    const target = new THREE.Vector3(fx + dx * rv * 0.7, Math.max(fy + rv * 0.6, ytop + rv * 0.95), fz + dz * rv * 0.7);
    if (!this.eyeInit) { this.eyePos.copy(target); this.eyeInit = true; }
    this.eyePos.lerp(target, 1 - Math.exp(-dt * 14));
    this.eyes.position.copy(this.eyePos);
    this.eyes.rotation.set(-0.75, s.heading, 0, 'YXZ'); // pupils tilt up toward the high camera
    const er = 0.2 * s.scale, sep = 0.3 * s.scale;
    this.eyeL.scale.setScalar(er); this.eyeR.scale.setScalar(er);
    this.eyeL.position.set(sep, 0, 0); this.eyeR.position.set(-sep, 0, 0);
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.mc, this.eyes);
    this.mc.geometry.dispose();
    this.material.dispose();
  }
}
