import * as THREE from 'three';
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js';
import { N, type Slime } from './xpbd';
import type { Ball } from './absorb';
import type { Skin } from './skins';

const RES = 30;
const ISO = 80;
const SUB = 12;

/** Wet slime: clear coat, view-dependent thickness (thin rims see-through, thick core cloudy). */
export function makeSlimeMaterial(color: number): THREE.MeshPhysicalMaterial {
  const c = new THREE.Color(color);
  const m = new THREE.MeshPhysicalMaterial({
    color: c.clone().lerp(new THREE.Color(0xffffff), 0.45),
    roughness: 0.06,
    metalness: 0,
    transmission: 0.97,                       // mostly see-through
    thickness: 1.1,
    ior: 1.34,                                // water-like
    attenuationColor: c.clone().lerp(new THREE.Color(0xffffff), 0.1),
    attenuationDistance: 0.55,                // tint builds up only in the thick core
    clearcoat: 1,
    clearcoatRoughness: 0.02,                 // sharp wet highlight
    specularIntensity: 1,
    specularColor: new THREE.Color(0xffffff),
    iridescence: 0.12,                        // faint oily sheen of mucus
    iridescenceIOR: 1.3,
    sheen: 0.35,                              // soft goo bloom at grazing angles
    sheenRoughness: 0.5,
    sheenColor: c.clone().lerp(new THREE.Color(0xffffff), 0.5),
    envMapIntensity: 1.4,
  });
  const uniforms = { uTime: { value: 0 }, uWob: { value: 0.02 } };
  m.userData.uniforms = uniforms;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    // slow, lumpy wobble of the skin in world space: reads as soft goo, not a rigid drop
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWob;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 wpW = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
        float wob = sin( wpW.x * 2.1 + uTime * 1.3 + sin( wpW.z * 1.6 + uTime * 0.7 ) )
                  * sin( wpW.z * 2.6 - uTime * 1.1 ) * 0.6
                  + sin( wpW.y * 3.4 + wpW.x * 1.2 + uTime * 1.9 ) * 0.4;
        transformed += normalize( objectNormal ) * wob * uWob;`);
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
const bubbleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.05, emissive: 0x334455, emissiveIntensity: 0.4 });
const chipGeo = new THREE.BoxGeometry(1.6, 0.8, 1.2);
const starGeo = new THREE.OctahedronGeometry(1.3);

export class SlimeSurface {
  mc: MarchingCubes;
  material: THREE.MeshPhysicalMaterial;
  eyes = new THREE.Group();
  private eyeL: THREE.Group;
  private eyeR: THREE.Group;
  private eyePos = new THREE.Vector3();
  private eyeInit = false;
  private radii = new Float32Array(N);       // uneven node sizes -> lumpy, organic outline
  private bubbles: { mesh: THREE.Mesh; node: number; k: number; ph: number; r: number }[] = [];
  private yolk: THREE.Mesh | null = null;
  private yolkSize = 0;
  private yolkPos = new THREE.Vector3();
  private time = Math.random() * 10;

  /** Everything this surface put in the scene (for render passes that must leave slimes out). */
  objects(): THREE.Object3D[] { return [this.mc, this.eyes, ...this.bubbles.map((b) => b.mesh), ...(this.yolk ? [this.yolk] : [])]; }

  constructor(scene: THREE.Scene, color: number, skin?: Skin) {
    this.material = makeSlimeMaterial(skin?.color ?? color);
    if (skin?.mat) this.material.setValues(skin.mat);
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
    for (let i = 0; i < N; i++) this.radii[i] = 0.84 + Math.random() * 0.32;
    // bits suspended in the goo: air bubbles by default, or the skin's seeds / chips / pearls / stars
    const bits = skin?.bits;
    const bitMat = bits ? new THREE.MeshStandardMaterial({ color: bits.color, roughness: 0.4, emissive: bits.emissive ?? 0, emissiveIntensity: bits.emissive ? 1.2 : 0 }) : bubbleMat;
    const geo = bits?.shape === 'chip' ? chipGeo : bits?.shape === 'star' ? starGeo : eyeGeo;
    const [d0, d1] = bits?.depth ?? [0.35, 0.7];
    for (let i = 0; i < (bits?.n ?? 7); i++) {
      const mesh = new THREE.Mesh(geo, bitMat);
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, 0);
      scene.add(mesh);
      const [a, b] = bits?.size ?? [0.025, 0.065];
      this.bubbles.push({ mesh, node: (i * 5 + 3) % N, k: d0 + Math.random() * (d1 - d0), ph: Math.random() * 6.28, r: a + Math.random() * (b - a) });
    }
    if (skin?.yolk) {
      this.yolk = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshStandardMaterial({ color: skin.yolk.color, roughness: 0.25, emissive: skin.yolk.color, emissiveIntensity: 0.15 }));
      this.yolkSize = skin.yolk.size;
      scene.add(this.yolk);
    }
  }

  update(s: Slime, dt: number, extra: Ball[] = []) {
    const body = s.alive && !s.hidden;
    this.mc.visible = body || extra.length > 0;
    this.eyes.visible = body;
    for (const b of this.bubbles) b.mesh.visible = body;
    if (this.yolk) this.yolk.visible = body;
    if (!body) this.eyeInit = false;
    this.time += dt;
    (this.material.userData.uniforms as { uTime: { value: number } }).uTime.value = this.time;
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
      rmax = 0.44 * s.scale * 1.16;
    }
    for (const b of extra) {
      x0 = Math.min(x0, b.x); x1 = Math.max(x1, b.x);
      y0 = Math.min(y0, b.y); y1 = Math.max(y1, b.y);
      z0 = Math.min(z0, b.z); z1 = Math.max(z1, b.z);
      rmax = Math.max(rmax, b.r);
    }
    const rv = 0.44 * s.scale;                // visual blob radius per node
    const margin = rmax * 1.9 + 0.1;
    const L = Math.max(x1 - x0, y1 - y0, z1 - z0) + margin * 2;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
    this.mc.position.set(cx, cy, cz);
    this.mc.scale.setScalar(L / 2);
    (this.material.userData.uniforms as { uWob: { value: number } }).uWob.value = (0.06 * s.scale + 0.015) / (L / 2);
    this.mc.reset();
    const rs = rv / L;
    const strength = rs * rs * (ISO + SUB);
    if (body) {
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        const k = this.radii[i] * this.radii[i];
        this.mc.addBall((s.x[o] - cx) / L + 0.5, (s.x[o + 1] - cy) / L + 0.5, (s.x[o + 2] - cz) / L + 0.5, strength * k, SUB);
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
    // fully inside the goo, just under the upper-front skin, seen through the clear body
    const target = new THREE.Vector3(fx + dx * rv * 0.3, Math.max(fy, ytop - rv * 0.05) + rv * 0.12, fz + dz * rv * 0.3);
    if (!this.eyeInit) { this.eyePos.copy(target); this.eyeInit = true; }
    this.eyePos.lerp(target, 1 - Math.exp(-dt * 10));
    this.eyes.position.copy(this.eyePos);
    this.eyes.rotation.set(-0.45, s.heading, 0, 'YXZ'); // look ahead, a little up
    const er = 0.14 * s.scale, sep = 0.22 * s.scale;
    this.eyeL.scale.setScalar(er); this.eyeR.scale.setScalar(er);
    this.eyeL.position.set(sep, 0, 0); this.eyeR.position.set(-sep, 0, 0);

    for (const b of this.bubbles) {
      const o = b.node * 3;
      const w = Math.sin(this.time * 0.8 + b.ph) * 0.06 * s.scale;
      b.mesh.position.set(
        s.x[o] + (s.com[0] - s.x[o]) * b.k + w,
        s.x[o + 1] + (s.com[1] - s.x[o + 1]) * b.k + Math.abs(w),
        s.x[o + 2] + (s.com[2] - s.x[o + 2]) * b.k - w,
      );
      b.mesh.scale.setScalar(b.r * s.scale);
    }
    if (this.yolk) {
      // a yolk rides low in the middle, lagging a little behind the white
      const t = new THREE.Vector3(s.com[0] - dx * rv * 0.15, s.com[1] + rv * 0.05, s.com[2] - dz * rv * 0.15);
      this.yolkPos.lerp(t, this.yolk.visible && this.yolkPos.lengthSq() > 0 ? 1 - Math.exp(-dt * 8) : 1);
      this.yolk.position.copy(this.yolkPos);
      const r = this.yolkSize * s.scale;
      this.yolk.scale.set(r, r * 0.72, r);
    }
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.mc, this.eyes);
    for (const b of this.bubbles) scene.remove(b.mesh);
    if (this.yolk) scene.remove(this.yolk);
    this.mc.geometry.dispose();
    this.material.dispose();
  }
}
