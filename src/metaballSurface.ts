import * as THREE from 'three';
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js';
import { N, type Slime } from './xpbd';
import type { Ball } from './absorb';
import type { Skin, Bits, BitShape } from './skins';

const RES = 30;
const ISO = 80;
const SUB = 12;

/** Wet slime: clear coat, view-dependent thickness (thin rims see-through, thick core cloudy). */
export interface GooLook { swirl?: { color: number; scale?: number; amount?: number }; bump?: number }
export function makeSlimeMaterial(color: number, look: GooLook = {}): THREE.MeshPhysicalMaterial {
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
  const uniforms = {
    uTime: { value: 0 }, uWob: { value: 0.02 }, uCenter: { value: new THREE.Vector3() }, uSize: { value: 1 },
    uCol2: { value: new THREE.Color(look.swirl?.color ?? 0xffffff) }, uSwirl: { value: look.swirl ? look.swirl.amount ?? 1 : 0 },
    uSwirlScale: { value: look.swirl?.scale ?? 1.6 }, uBump: { value: look.bump ?? 0 },
  };
  m.userData.uniforms = uniforms;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    // slow, lumpy wobble of the skin in world space: reads as soft goo, not a rigid drop
    const noise = `
      float h3( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
      float vnoise( vec3 x ) {
        vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( mix( h3( i ), h3( i + vec3( 1, 0, 0 ) ), f.x ), mix( h3( i + vec3( 0, 1, 0 ) ), h3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
                    mix( mix( h3( i + vec3( 0, 0, 1 ) ), h3( i + vec3( 1, 0, 1 ) ), f.x ), mix( h3( i + vec3( 0, 1, 1 ) ), h3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
      }
      float fbm( vec3 p ) { return 0.55 * vnoise( p ) + 0.3 * vnoise( p * 2.03 + 7.1 ) + 0.15 * vnoise( p * 4.1 + 3.3 ); }`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWob;\nvarying vec3 vGooW;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 wpW = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
        float wob = sin( wpW.x * 2.1 + uTime * 1.3 + sin( wpW.z * 1.6 + uTime * 0.7 ) )
                  * sin( wpW.z * 2.6 - uTime * 1.1 ) * 0.6
                  + sin( wpW.y * 3.4 + wpW.x * 1.2 + uTime * 1.9 ) * 0.4;
        transformed += normalize( objectNormal ) * wob * uWob;
        vGooW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform vec3 uCenter; uniform float uSize; uniform vec3 uCol2; uniform float uSwirl; uniform float uSwirlScale; uniform float uBump;
        varying vec3 vGooW;
        ${noise}`)
      // two-tone marbling that rides along with the body (avalanche / galaxy / lava)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if ( uSwirl > 0.0 ) {
          vec3 lp = ( vGooW - uCenter ) / uSize * uSwirlScale;
          float a = lp.y * 1.7 + uTime * 0.15;
          lp.xz = mat2( cos( a ), -sin( a ), sin( a ), cos( a ) ) * lp.xz;
          float m = fbm( lp + vec3( 0.0, uTime * 0.05, 0.0 ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, uCol2, smoothstep( 0.42, 0.58, m ) * uSwirl );
        }`)
      // fluffy / grainy skin (cloud, butter): normal perturbed by a small noise field
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if ( uBump > 0.0 ) {
          vec3 q = ( vGooW - uCenter ) / uSize * 9.0;
          float e = 0.12, n0 = fbm( q );
          vec3 g = vec3( fbm( q + vec3( e, 0, 0 ) ) - n0, fbm( q + vec3( 0, e, 0 ) ) - n0, fbm( q + vec3( 0, 0, e ) ) - n0 ) / e;
          vec3 gv = ( viewMatrix * vec4( g, 0.0 ) ).xyz;
          normal = normalize( normal - uBump * ( gv - dot( gv, normal ) * normal ) );
        }`);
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
const BIT_GEO: Record<BitShape, THREE.BufferGeometry> = {
  ball: new THREE.SphereGeometry(1, 12, 9),
  chip: new THREE.BoxGeometry(1.6, 0.8, 1.2),
  star: new THREE.OctahedronGeometry(1.3),
  flake: new THREE.CircleGeometry(1.2, 6),
  sprinkle: new THREE.CapsuleGeometry(0.35, 1.6, 2, 6),
  disc: new THREE.CylinderGeometry(1, 1, 0.35, 16),
  heart: heartGeo(),
};
function heartGeo() {
  const sh = new THREE.Shape();
  sh.moveTo(0, -1); sh.bezierCurveTo(-1.2, -0.2, -1.1, 0.9, -0.5, 0.9); sh.bezierCurveTo(-0.2, 0.9, 0, 0.6, 0, 0.45);
  sh.bezierCurveTo(0, 0.6, 0.2, 0.9, 0.5, 0.9); sh.bezierCurveTo(1.1, 0.9, 1.2, -0.2, 0, -1);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.35, bevelEnabled: true, bevelThickness: 0.15, bevelSize: 0.12, bevelSegments: 2 });
  g.center();
  return g;
}

interface BitSet {
  mesh: THREE.InstancedMesh; def: Bits;
  a: Uint8Array; b: Uint8Array; t: Float32Array; k: Float32Array; ph: Float32Array; r: Float32Array; rx: Float32Array; ry: Float32Array;
  base: THREE.Color[];
}

export class SlimeSurface {
  mc: MarchingCubes;
  material: THREE.MeshPhysicalMaterial;
  eyes = new THREE.Group();
  private eyeL: THREE.Group;
  private eyeR: THREE.Group;
  private eyePos = new THREE.Vector3();
  private eyeInit = false;
  private radii = new Float32Array(N);       // uneven node sizes -> lumpy, organic outline
  private bits: BitSet[] = [];
  private yolk: THREE.Mesh | null = null;
  private yolkSize = 0;
  private yolkPos = new THREE.Vector3();
  private time = Math.random() * 10;
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();
  private c = new THREE.Color();
  /** Can't see into it: eyes and bits sit on the skin instead of inside. */
  private opaque = false;

  /** Everything this surface put in the scene (for render passes that must leave slimes out). */
  objects(): THREE.Object3D[] { return [this.mc, this.eyes, ...this.bits.map((b) => b.mesh), ...(this.yolk ? [this.yolk] : [])]; }

  constructor(scene: THREE.Scene, color: number, skin?: Skin) {
    this.material = makeSlimeMaterial(skin?.color ?? color, { swirl: skin?.swirl, bump: skin?.bump });
    if (skin?.mat) this.material.setValues(skin.mat);
    this.opaque = this.material.transmission < 0.3;
    this.mc = new MarchingCubes(RES, this.material, false, false, 28000);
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
    // bits suspended in the goo: a few air bubbles by default, or the skin's glitter / beads / chips / sprinkles
    const defs: Bits[] = skin?.bits ? (Array.isArray(skin.bits) ? skin.bits : [skin.bits]) : [{ n: 7, color: 0xffffff, size: [0.025, 0.065], glow: true }];
    for (const def of defs) {
      const glow = !!def.glow;
      const mat = glow
        ? new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: def.opacity !== undefined, opacity: def.opacity ?? 1, side: THREE.DoubleSide })
        : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: def.rough ?? 0.35, metalness: def.metal ?? 0, transparent: def.opacity !== undefined, opacity: def.opacity ?? 1, side: THREE.DoubleSide });
      const mesh = new THREE.InstancedMesh(BIT_GEO[def.shape ?? 'ball'], mat, def.n);
      mesh.frustumCulled = false;
      scene.add(mesh);
      const cols = Array.isArray(def.color) ? def.color : [def.color];
      const [d0, d1] = def.depth ?? [0.35, 0.7];
      const [s0, s1] = def.size;
      const set: BitSet = {
        mesh, def, a: new Uint8Array(def.n), b: new Uint8Array(def.n), t: new Float32Array(def.n), k: new Float32Array(def.n),
        ph: new Float32Array(def.n), r: new Float32Array(def.n), rx: new Float32Array(def.n), ry: new Float32Array(def.n), base: [],
      };
      for (let i = 0; i < def.n; i++) {
        set.a[i] = (i * 5 + 3) % N; set.b[i] = (i * 11 + 7) % N; set.t[i] = Math.random();
        set.k[i] = d0 + Math.random() * (d1 - d0); set.ph[i] = Math.random() * 6.28; set.r[i] = s0 + Math.random() * (s1 - s0);
        set.rx[i] = Math.random() * 6.28; set.ry[i] = Math.random() * 6.28;
        const col = new THREE.Color(cols[i % cols.length]);
        set.base.push(col);
        mesh.setColorAt(i, col);
      }
      this.bits.push(set);
    }
    if (skin?.yolk) {
      this.yolk = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshPhysicalMaterial({ color: skin.yolk.color, roughness: 0.15, clearcoat: 1, emissive: skin.yolk.color, emissiveIntensity: 0.15 }));
      this.yolkSize = skin.yolk.size;
      scene.add(this.yolk);
    }
  }

  update(s: Slime, dt: number, extra: Ball[] = []) {
    const body = s.alive && !s.hidden;
    this.mc.visible = body || extra.length > 0;
    this.eyes.visible = body;
    for (const b of this.bits) b.mesh.visible = body;
    if (this.yolk) this.yolk.visible = body;
    if (!body) this.eyeInit = false;
    this.time += dt;
    const U = this.material.userData.uniforms as { uTime: { value: number }; uWob: { value: number }; uCenter: { value: THREE.Vector3 }; uSize: { value: number } };
    U.uTime.value = this.time;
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
    const margin = rmax * 2.2 + 0.15;          // room for the spreading skirt
    const L = Math.max(x1 - x0, y1 - y0, z1 - z0) + margin * 2;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
    this.mc.position.set(cx, cy, cz);
    this.mc.scale.setScalar(L / 2);
    U.uWob.value = (0.08 * s.scale + 0.02) / (L / 2);
    U.uCenter.value.set(s.com[0], s.com[1], s.com[2]);
    U.uSize.value = s.scale;
    this.mc.reset();
    const rs = rv / L;
    const strength = rs * rs * (ISO + SUB);
    if (body) {
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        const k = this.radii[i] * this.radii[i];
        this.mc.addBall((s.x[o] - cx) / L + 0.5, (s.x[o + 1] - cy) / L + 0.5, (s.x[o + 2] - cz) / L + 0.5, strength * k, SUB);
      }
      // liquid foot: grounded nodes spread a thin skirt outward along the floor, so the goo wets the surface
      // instead of sitting on it like a ball
      const sk = strength * 0.32;
      for (let i = 0; i < N; i++) {
        if (!s.grounded[i]) continue;
        const o = i * 3;
        const dx = s.x[o] - s.com[0], dz = s.x[o + 2] - s.com[2], d = Math.hypot(dx, dz) || 1;
        const out = rv * 0.55, fy = s.x[o + 1] - s.nodeR * 0.55;
        this.mc.addBall((s.x[o] + dx / d * out - cx) / L + 0.5, (fy - cy) / L + 0.5, (s.x[o + 2] + dz / d * out - cz) / L + 0.5, sk, SUB);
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
    const out = this.opaque ? 0.85 : 0.3;
    const target = new THREE.Vector3(fx + dx * rv * out, Math.max(fy, ytop - rv * 0.05) + rv * (this.opaque ? 0.3 : 0.12), fz + dz * rv * out);
    if (!this.eyeInit) { this.eyePos.copy(target); this.eyeInit = true; }
    this.eyePos.lerp(target, 1 - Math.exp(-dt * 10));
    this.eyes.position.copy(this.eyePos);
    this.eyes.rotation.set(-0.45, s.heading, 0, 'YXZ'); // look ahead, a little up
    const er = 0.16 * s.scale, sep = 0.24 * s.scale;
    this.eyeL.scale.setScalar(er); this.eyeR.scale.setScalar(er);
    this.eyeL.position.set(sep, 0, 0); this.eyeR.position.set(-sep, 0, 0);

    // bits ride between two nodes, pulled toward the centre by their depth, drifting slowly in the goo
    const [ccx, ccy, ccz] = s.com;
    for (const set of this.bits) {
      const { def } = set;
      for (let i = 0; i < def.n; i++) {
        const a = set.a[i] * 3, b = set.b[i] * 3, t = set.t[i], k = set.k[i];
        const w = Math.sin(this.time * 0.7 + set.ph[i]) * 0.05 * s.scale;
        const px = s.x[a] + (s.x[b] - s.x[a]) * t, py = s.x[a + 1] + (s.x[b + 1] - s.x[a + 1]) * t, pz = s.x[a + 2] + (s.x[b + 2] - s.x[a + 2]) * t;
        if (k < 0) {
          // on the skin: march out from the node (tilted up: a puddle's skin is mostly its top) until the
          // metaball field drops to the iso level, then sink the bit a little into it
          const ox = px - ccx, oz = pz - ccz, ol = Math.hypot(ox, oz) || 1;
          const nx = ox / ol * 0.55, nz = oz / ol * 0.55, ny = 0.84;
          let t = rv * 0.5;
          for (; t < rv * 2.4; t += rv * 0.1) if (this.field(s, px + nx * t, py + ny * t, pz + nz * t, rv) < ISO) break;
          const sink = set.r[i] * s.scale * (1 + k) * 2;
          this.v.set(px + nx * (t - sink), py + ny * (t - sink), pz + nz * (t - sink));
        } else this.v.set(px + (ccx - px) * k + w, Math.max(s.minY + rv * 0.25, py + (ccy - py) * k + Math.abs(w)), pz + (ccz - pz) * k - w);
        this.e.set(set.rx[i] + this.time * 0.3, set.ry[i] + this.time * 0.2, 0);
        this.q.setFromEuler(this.e);
        let r = set.r[i] * s.scale;
        if (def.twinkle) {
          const tw = Math.pow(Math.max(0, Math.sin(this.time * 2.3 + set.ph[i] * 7)), 10);
          r *= 0.8 + 0.8 * tw;
          this.c.copy(set.base[i]).multiplyScalar(0.7 + 2.2 * tw);
          set.mesh.setColorAt(i, this.c);
        }
        this.m4.compose(this.v, this.q, this.sc.set(r, r, r));
        set.mesh.setMatrixAt(i, this.m4);
      }
      set.mesh.instanceMatrix.needsUpdate = true;
      if (def.twinkle && set.mesh.instanceColor) set.mesh.instanceColor.needsUpdate = true;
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

  /** The marching-cubes field (same falloff as addBall) at a world point: the skin is where it equals ISO. */
  private field(s: Slime, x: number, y: number, z: number, rv: number) {
    let f = 0;
    for (let i = 0; i < N; i++) {
      const o = i * 3, d2 = (s.x[o] - x) ** 2 + (s.x[o + 1] - y) ** 2 + (s.x[o + 2] - z) ** 2;
      const v = rv * rv * this.radii[i] * this.radii[i] * (ISO + SUB) / (d2 + 1e-6) - SUB;
      if (v > 0) f += v;
    }
    return f;
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.mc, this.eyes);
    for (const b of this.bits) { scene.remove(b.mesh); (b.mesh.material as THREE.Material).dispose(); b.mesh.dispose(); }
    if (this.yolk) scene.remove(this.yolk);
    this.mc.geometry.dispose();
    this.material.dispose();
  }
}
