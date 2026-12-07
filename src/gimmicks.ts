import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TOILET, SINK, VANITY, TUB, SHOWER, FLOOR_DRAIN, DRYER, DOOR, TP_ROLL, TRASH, PUMP, CUP, ROOM, groundBelow } from './arena';

const WATER_SX = 1.25, WATER_SZ = 2.3; // water surface radii in the bowl
import { loadModel } from './assets';
import { Slime, N, MIN_MASS } from './xpbd';

/**
 * Bathroom gimmicks:
 *  - toilet flush: the red pedal swirls the bowl; whatever is in it spirals down, rides the pipe
 *    (losing some goo) and squirts up out of the shower drain
 *  - sink drain: a small slime that reaches the basin drain is sucked down and squeezes out of the pipe under the vanity
 *  - jacuzzi jets fling slimes in the tub; a rubber duck drifts around and shoves them
 *  - shower rain flattens and jostles anything in the booth
 *  - hair dryer gusts sweep across the middle of the room
 * Only slimes this client simulates are moved; remote ones are driven by their owners.
 */

const FLUSH_ARM = 0.35, FLUSH_SWIRL = 1.6, FLUSH_COOL = 6;
const FLUSH_KEEP = 0.75;          // share of goo that survives the trip
const SINK_MAX_MASS = 6;          // 1.5 L: anything bigger won't fit the drain
const JET_EVERY = 4.5, JET_WARN = 0.8;
const DRYER_ON = 4.5, DRYER_OFF = 3.5;
const RAIN_ON = 5, RAIN_OFF = 6;

/** Where and how a pipe spits a slime back out. */
type Exit = { x: number; z: number; mx: number; my: number; mz: number; vx: number; vy: number; vz: number };
interface Ride {
  phase: 'in' | 'pipe';
  t: number; inDur: number; pipeDur: number;
  cx: number; cy: number; cz: number; depth: number;
  ox: Float32Array; oz: Float32Array; oy: Float32Array;
  scale0: number;
  exit: Exit;
}
export type GimmickEvent = { text: string; who: Slime | null };

const inRect = (x: number, z: number, r: readonly number[], m = 0) => x > r[0] - m && x < r[1] + m && z > r[2] - m && z < r[3] + m;
const ease = (u: number) => u * u * (3 - 2 * u);

export class Gimmicks {
  events: GimmickEvent[] = [];
  flushState: 'idle' | 'armed' | 'swirl' | 'cool' = 'idle';
  private flushT = 0;
  private rides = new Map<Slime, Ride>();
  private jetT = JET_EVERY;
  private jets: { x: number; z: number; t: number }[] = [];
  private dryerT = 0;
  dryerOn = false;
  private rainT = RAIN_OFF;
  rainOn = false;
  private drift = new Map<Slime, [number, number]>();
  private duck = { x: 16.5, z: -34.2, vx: 0.8, vz: 0.5, yaw: 0 };
  private time = 0;

  // visuals
  private water: THREE.Mesh;
  private waterTex: THREE.CanvasTexture;
  private pedal: THREE.Mesh;
  private fanBlades: THREE.Object3D;
  private duckMesh: THREE.Object3D;
  private streaks: THREE.InstancedMesh;
  private streakPos: { x: number; y: number; z: number; s: number }[] = [];
  private rain: THREE.InstancedMesh;
  private rainPos: { x: number; y: number; z: number }[] = [];
  private splash: THREE.InstancedMesh;
  private parts: { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; r: number }[] = [];
  private foam: THREE.InstancedMesh;
  private foamPos: { x: number; z: number; r: number; ph: number }[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v3 = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const chrome = new THREE.MeshStandardMaterial({ color: 0xd2ad6a, metalness: 1, roughness: 0.22 }); // brushed brass
    const porcelain = new THREE.MeshPhysicalMaterial({ color: 0xfbfcfd, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.2 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x23272d, roughness: 0.6, metalness: 0.4 });
    const add = (o: THREE.Object3D, shadow = true) => {
      o.traverse((c) => { if ((c as THREE.Mesh).isMesh) { (c as THREE.Mesh).castShadow = shadow; (c as THREE.Mesh).receiveShadow = true; } });
      scene.add(o); return o;
    };
    const cyl = (r: number, h: number, mat: THREE.Material, seg = 28, r2 = r) => new THREE.Mesh(new THREE.CylinderGeometry(r, r2, h, seg), mat);
    const rbox = (w: number, h: number, d: number, mat: THREE.Material, rad = 0.2) =>
      new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(rad, w / 2.2, h / 2.2, d / 2.2)), mat);

    // ---------------- toilet
    const [tcx, tcz] = TOILET.center;
    const bowl = new THREE.Group();
    // a moulded bowl: outer skin, rolled rim and the funnel down to the water
    const prof = [[0.62, 0], [0.8, 0.25], [0.93, 0.9], [1, 1.7], [1.0, 1.95], [0.96, 2.05], [0.86, 2.06], [0.62, 1.85], [0.5, 1.2], [0.42, 0.62]]
      .map(([r, y]) => new THREE.Vector2(r, y));
    const shell = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), porcelain);
    const [ox0, ox1, oz0, oz1] = TOILET.outer;
    shell.scale.set((ox1 - ox0) / 2, TOILET.rimY / 2.06, (oz1 - oz0) / 2); // elongated bowl, rim at 40 cm
    bowl.add(shell);
    const seat = new THREE.Mesh(new THREE.TorusGeometry(1, 0.13, 14, 48), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.25, clearcoat: 0.6 }));
    seat.rotation.x = Math.PI / 2; seat.scale.set((ox1 - ox0) / 2 - 0.25, (oz1 - oz0) / 2 - 0.35, 1); seat.position.y = TOILET.rimY + 0.1;
    bowl.add(seat);
    bowl.position.set(tcx, 0, (oz0 + oz1) / 2);
    add(bowl);
    const lid = rbox(ox1 - ox0 - 0.3, (oz1 - oz0) * 0.85, 0.3, porcelain, 0.3); // open, leaning on the tank
    lid.position.set(tcx, TOILET.rimY + (oz1 - oz0) * 0.42, oz1 - 0.35); lid.rotation.x = -0.12;
    add(lid);
    const tankLid = rbox(5.4, 0.35, ROOM.z - oz1 + 0.2, porcelain, 0.15); tankLid.position.set(tcx, TOILET.tankTop + 0.15, (oz1 + ROOM.z) / 2); add(tankLid);
    const lever = cyl(0.1, 1, chrome); lever.rotation.z = Math.PI / 2; lever.position.set(tcx + 2.2, TOILET.tankTop - 1, oz1 - 0.1); add(lever);
    // swirling water
    this.waterTex = new THREE.CanvasTexture(swirlCanvas());
    this.waterTex.center.set(0.5, 0.5);
    this.waterTex.colorSpace = THREE.SRGBColorSpace;
    this.water = new THREE.Mesh(new THREE.CircleGeometry(1, 48),
      new THREE.MeshStandardMaterial({ map: this.waterTex, transparent: true, opacity: 0.88, roughness: 0.04, envMapIntensity: 1.5 }));
    this.water.rotation.x = -Math.PI / 2; this.water.scale.set(WATER_SX, WATER_SZ, 1);
    this.water.position.set(tcx, TOILET.waterY + 0.02, tcz);
    scene.add(this.water);
    // flush pedal
    const [px0, px1, pz0, pz1] = TOILET.pedal;
    const plate = cyl(1.0, 0.08, dark); plate.position.set((px0 + px1) / 2, 0.04, (pz0 + pz1) / 2); add(plate, false);
    this.pedal = cyl(0.78, 0.24, new THREE.MeshStandardMaterial({ color: 0xff3b46, roughness: 0.3, emissive: 0x500008 }));
    this.pedal.position.set((px0 + px1) / 2, 0.16, (pz0 + pz1) / 2);
    add(this.pedal);
    // brush holder
    const holder = cyl(0.7, 3.8, new THREE.MeshStandardMaterial({ color: 0x1d1f22, metalness: 0.6, roughness: 0.35 }), 28, 0.6); holder.position.set(-18.5, 1.9, 36.3); add(holder);
    const brush = cyl(0.1, 2.4, chrome); brush.position.set(-18.4, 4.8, 36.3); brush.rotation.z = 0.12; add(brush);

    // ---------------- vanity, sink, mirror
    const grateMat = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(grateCanvas()), metalness: 0.9, roughness: 0.3 });
    const grate = (x: number, y: number, z: number, r: number) => { const g = cyl(r, 0.04, grateMat, 32); g.position.set(x, y, z); add(g, false); };
    grate(FLOOR_DRAIN[0], 0.03, FLOOR_DRAIN[1], 1.0);
    grate(SINK.drain[0], SINK.floorY + 0.02, SINK.drain[1], 0.5);
    const tap = cyl(0.17, 2.2, chrome); tap.position.set(SINK.drain[0], SINK.topY + 1.1, 37.4); add(tap);
    const spout = cyl(0.12, 1.5, chrome); spout.rotation.x = Math.PI / 2; spout.position.set(SINK.drain[0], SINK.topY + 2.1, 36.7); add(spout);
    for (const dx of [-1.3, 1.3]) { const h = cyl(0.22, 0.5, chrome); h.position.set(SINK.drain[0] + dx, SINK.topY + 0.25, 37.4); add(h); }
    // cabinet doors + the drain pipe poking out under the basin
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: 0.45 });
    const dh = SINK.topY - 0.7 - SINK.underY - 0.2, dy = (SINK.topY - 0.7 + SINK.underY) / 2;
    for (const [x0, x1] of [[VANITY[0] + 0.3, SINK.drain[0] - 0.1], [SINK.drain[0] + 0.1, VANITY[1] - 0.3]]) {
      const d = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, dh, 0.08), doorMat); d.position.set((x0 + x1) / 2, dy, VANITY[2] - 0.03); scene.add(d);
      const k = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 0.12), chrome); k.position.set((x0 + x1) / 2, dy + dh / 2 - 0.4, VANITY[2] - 0.12); scene.add(k);
    }
    const pipe = cyl(0.45, 2.4, chrome); pipe.rotation.x = Math.PI / 2; pipe.position.set(SINK.outlet[0], 0.55, SINK.outlet[1] + 1.2); add(pipe);
    const riser = cyl(0.32, SINK.underY - 0.5, chrome); riser.position.set(SINK.outlet[0], (SINK.underY + 0.5) / 2, SINK.outlet[1] + 2.3); add(riser);
    const pipeRing = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.08, 8, 24), chrome); pipeRing.position.set(SINK.outlet[0], 0.55, SINK.outlet[1] - 0.1); add(pipeRing);
    // soap pump and toothbrush cup on the counter
    const pump = cyl(PUMP.r, PUMP.h, new THREE.MeshPhysicalMaterial({ color: 0x6b4a2b, roughness: 0.1, transmission: 0.4, thickness: 0.6 }));
    pump.position.set(PUMP.x, SINK.topY + PUMP.h / 2, PUMP.z); add(pump);
    const pumpTop = cyl(0.12, 0.6, chrome); pumpTop.position.set(PUMP.x, SINK.topY + PUMP.h + 0.3, PUMP.z); add(pumpTop);
    const nozzle = cyl(0.07, 0.5, chrome); nozzle.rotation.x = Math.PI / 2; nozzle.position.set(PUMP.x, SINK.topY + PUMP.h + 0.55, PUMP.z - 0.25); add(nozzle);
    const cup = cyl(CUP.r, CUP.h, new THREE.MeshPhysicalMaterial({ color: 0x1d1f22, roughness: 0.2, clearcoat: 1 }), 24, CUP.r * 0.85);
    cup.position.set(CUP.x, SINK.topY + CUP.h / 2, CUP.z); add(cup);
    for (const [c, a] of [[0x3fa9ff, 0.2], [0xff5d8f, -0.25]] as const) {
      const tb = cyl(0.06, 1.9, new THREE.MeshStandardMaterial({ color: c })); tb.position.set(CUP.x + a * 0.6, SINK.topY + CUP.h + 0.4, CUP.z); tb.rotation.z = a * 0.8; add(tb);
    }

    // ---------------- tub: faucet, foam, rubber duck
    const tubTap = cyl(0.25, 2.2, chrome); tubTap.rotation.x = Math.PI / 2; tubTap.position.set((TUB.inner[0] + TUB.inner[1]) / 2, TUB.rimY + 0.9, TUB.outer[2] + 0.6); add(tubTap);
    const fr = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, transparent: true, opacity: 0.85 });
    const nf = 70;
    this.foam = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), fr, nf);
    for (let i = 0; i < nf; i++) {
      const side = i % 4, u = Math.random();
      const [x0, x1, z0, z1] = TUB.inner;
      const x = side < 2 ? x0 + u * (x1 - x0) : side === 2 ? x0 + 0.3 : x1 - 0.3;
      const z = side === 0 ? z0 + 0.3 : side === 1 ? z1 - 0.3 : z0 + u * (z1 - z0);
      this.foamPos.push({ x, z, r: 0.3 + Math.random() * 0.5, ph: Math.random() * 6.28 });
    }
    scene.add(this.foam);
    this.duckMesh = new THREE.Group();
    const stand = makeDuck();
    this.duckMesh.add(stand);
    add(this.duckMesh);
    loadModel('duck').then((o) => { o.scale.setScalar(10); this.duckMesh.remove(stand); this.duckMesh.add(o); }).catch(() => {});

    // ---------------- shower booth
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xcfeaf5, roughness: 0.05, transparent: true, opacity: 0.22, metalness: 0, side: THREE.DoubleSide, depthWrite: false });
    const g1 = new THREE.Mesh(new THREE.PlaneGeometry(8, SHOWER.glassH), glass); g1.rotation.y = Math.PI / 2; g1.position.set(-18, SHOWER.glassH / 2, -34); scene.add(g1);
    const g2 = new THREE.Mesh(new THREE.PlaneGeometry(8, SHOWER.glassH), glass); g2.position.set(-26, SHOWER.glassH / 2, -26); scene.add(g2);
    for (const [x, z] of [[-18, -30], [-18, -38], [-22, -26], [-30, -26]]) { const post = cyl(0.1, SHOWER.glassH, chrome, 10); post.position.set(x, SHOWER.glassH / 2, z); add(post); }
    const showerPipe = cyl(0.12, 21, chrome); showerPipe.position.set(-ROOM.x + 0.2, 10.5, SHOWER.head[1]); add(showerPipe);
    const head = cyl(1.5, 0.2, chrome, 32); head.position.set(SHOWER.head[0] + 2.4, 21, SHOWER.head[1]); add(head);
    const arm = cyl(0.1, 2.6, chrome); arm.rotation.z = Math.PI / 2; arm.position.set(-ROOM.x + 1.3, 21.1, SHOWER.head[1]); add(arm);
    const nr = 120;
    this.rain = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 0.6, 0.04), new THREE.MeshBasicMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0.6 }), nr);
    this.rain.frustumCulled = false;
    for (let i = 0; i < nr; i++) this.rainPos.push(this.newDrop(true));
    scene.add(this.rain);

    // ---------------- toilet roll, trash can, laundry basket heap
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
    const tail = new THREE.Mesh(new THREE.PlaneGeometry(len * 0.9, 3), new THREE.MeshStandardMaterial({ color: 0xfbfbf6, roughness: 0.9, side: THREE.DoubleSide }));
    tail.rotation.x = -Math.PI / 2; tail.position.set((TP_ROLL.x0 + TP_ROLL.x1) / 2, 0.02, TP_ROLL.z - 2.2); scene.add(tail);
    const can = cyl(TRASH.r, TRASH.h, new THREE.MeshStandardMaterial({ color: 0x1d1f22, metalness: 0.7, roughness: 0.35 }), 32, TRASH.r * 0.9);
    can.position.set(TRASH.x, TRASH.h / 2, TRASH.z); add(can);
    const canLid = cyl(TRASH.r * 1.03, 0.25, chrome, 32); canLid.position.set(TRASH.x, TRASH.h + 0.1, TRASH.z); add(canLid);

    // ---------------- hair dryer lying on the floor, nozzle toward -x
    const dryer = new THREE.Group();
    const shellMat = new THREE.MeshPhysicalMaterial({ color: 0xe8e2da, roughness: 0.3, clearcoat: 0.8 });
    const body = cyl(0.8, 2.4, shellMat); body.rotation.z = Math.PI / 2; dryer.add(body);
    const noz = cyl(0.45, 1, shellMat, 24, 0.68); noz.rotation.z = -Math.PI / 2; noz.position.x = -1.6; dryer.add(noz);
    const handle = cyl(0.38, 2, shellMat); handle.position.set(0.4, -0.3, 1); handle.rotation.x = -Math.PI / 2.3; dryer.add(handle);
    this.fanBlades = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.3, 0.25), dark); this.fanBlades.position.x = 1.22; dryer.add(this.fanBlades);
    dryer.scale.setScalar(0.55); dryer.position.set(DRYER.at[0], 0.45, DRYER.at[1]);
    add(dryer);
    const ns = 34;
    this.streaks = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.04, 0.04), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 }), ns);
    this.streaks.frustumCulled = false;
    for (let i = 0; i < ns; i++) this.streakPos.push(this.newStreak(true));
    scene.add(this.streaks);

    // ---------------- room decor: door, towel rack, frosted window
    const door = new THREE.Mesh(new THREE.PlaneGeometry(DOOR.w, DOOR.h), new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: 0.45 }));
    door.rotation.y = Math.PI / 2; door.position.set(-ROOM.x + 0.03, DOOR.h / 2, DOOR.z); scene.add(door);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), chrome); knob.position.set(-ROOM.x + 0.2, 10, DOOR.z - DOOR.w / 2 + 0.8); scene.add(knob);
    const rack = cyl(0.12, 7, chrome); rack.rotation.x = Math.PI / 2; rack.position.set(ROOM.x - 0.25, 13, 11); scene.add(rack);
    const towel = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 8), new THREE.MeshStandardMaterial({ color: 0xe9e2d6, roughness: 0.95, side: THREE.DoubleSide }));
    towel.rotation.y = -Math.PI / 2; towel.position.set(ROOM.x - 0.3, 9, 11); scene.add(towel);

    // ---------------- splash / bubble particles
    this.splash = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xbfe6ff, roughness: 0.05, transparent: true, opacity: 0.75 }), 120);
    this.splash.frustumCulled = false;
    scene.add(this.splash);
  }

  private newStreak(any = false) {
    const [x0, x1, z0, z1] = DRYER.zone;
    return { x: any ? x0 + Math.random() * (x1 - x0) : x1 - 0.5, y: 0.3 + Math.random() * 1.8, z: z0 + 0.3 + Math.random() * (z1 - z0 - 0.6), s: 11 + Math.random() * 7 };
  }
  private newDrop(any = false) {
    const [x0, x1, z0, z1] = SHOWER.area;
    return { x: x0 + 0.5 + Math.random() * (x1 - x0 - 1), y: any ? Math.random() * 20 : 20.5, z: z0 + 0.5 + Math.random() * (z1 - z0 - 1) };
  }

  private burst(x: number, y: number, z: number, n: number, speed: number, up: number, r = 0.12) {
    for (let i = 0; i < n; i++) {
      if (this.parts.length >= 120) this.parts.shift();
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.6);
      this.parts.push({ x, y, z, vx: Math.cos(a) * s, vy: up * (0.6 + Math.random() * 0.6), vz: Math.sin(a) * s, life: 0.7 + Math.random() * 0.5, r: r * (0.6 + Math.random() * 0.8) });
    }
  }

  /** Start the suck-down: the body spirals into (cx, cz) and sinks through the hole, then rides the pipe. */
  private ride(s: Slime, cx: number, cy: number, cz: number, exit: Exit, keep: number, inDur: number, pipeDur: number) {
    const ox = new Float32Array(N), oz = new Float32Array(N), oy = new Float32Array(N);
    for (let i = 0; i < N; i++) { ox[i] = s.x[i * 3] - cx; oy[i] = s.x[i * 3 + 1]; oz[i] = s.x[i * 3 + 2] - cz; }
    s.transitT = inDur + pipeDur;
    s.hidden = false;
    s.inS = 0;
    s.targetMass = Math.max(MIN_MASS * 1.3, s.targetMass * keep);
    this.rides.set(s, { phase: 'in', t: 0, inDur, pipeDur, cx, cy, cz, depth: 0.9 * s.scale + 0.6, ox, oz, oy, scale0: s.scale, exit });
  }

  private emerge(s: Slime, e: Exit) {
    const y = groundBelow(e.x, e.z, 4);
    s.spawn(e.x, y, e.z, s.targetMass, Math.atan2(e.vx, e.vz));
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
          const a = Math.atan2(r.oz[i], r.ox[i]) + e * 9;           // spiral in
          const rad = Math.hypot(r.ox[i], r.oz[i]) * Math.pow(1 - e, 1.3);
          s.x[o] = r.cx + Math.cos(a) * rad;
          s.x[o + 2] = r.cz + Math.sin(a) * rad;
          s.x[o + 1] = r.oy[i] + (r.cy - r.depth - r.oy[i]) * e;    // and down through the hole
        }
        s.scale = r.scale0 * (1 - 0.55 * e);
        s.computeCOM();
        if (Math.random() < 0.4) this.burst(r.cx, r.cy + 0.05, r.cz, 1, 1, 1.4, 0.08);
        if (u >= 1) { r.phase = 'pipe'; s.hidden = true; r.t = r.inDur; }
      } else {
        // invisible in the pipe: glide the camera target from the hole to the exit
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
    const live = slimes.filter((s) => s.alive && s.transitT <= 0 && own(s));

    // ---- toilet flush
    const [tcx, tcz] = TOILET.center;
    const inBowl = (s: Slime) => inRect(s.com[0], s.com[2], TOILET.bowl, 0.4) && s.com[1] < TOILET.rimY + 0.5;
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
        const k = 1 - this.flushT / FLUSH_SWIRL; // the whirl speeds up
        for (const s of live) {
          if (!inBowl(s)) continue;
          for (let i = 0; i < N; i++) {
            const o = i * 3;
            const dx = s.x[o] - tcx, dz = s.x[o + 2] - tcz, d = Math.hypot(dx, dz) || 1;
            s.v[o] += (-dx / d * (6 + 10 * k) + -dz / d * (10 + 14 * k)) * dt;
            s.v[o + 2] += (-dz / d * (6 + 10 * k) + dx / d * (10 + 14 * k)) * dt;
          }
        }
        if (Math.random() < 0.6) this.burst(tcx + (Math.random() - 0.5) * 2.4, TOILET.waterY + 0.1, tcz + (Math.random() - 0.5) * 3.6, 1, 1.2, 1.5, 0.08);
        if (this.flushT <= 0) {
          for (const s of live) {
            if (!inBowl(s)) continue;
            const a = Math.random() * Math.PI * 2;
            this.ride(s, tcx, TOILET.waterY, tcz, {
              x: FLOOR_DRAIN[0], z: FLOOR_DRAIN[1], mx: FLOOR_DRAIN[0], my: 0.25, mz: FLOOR_DRAIN[1],
              vx: Math.cos(a) * 2.5, vy: 9, vz: Math.sin(a) * 2.5,
            }, FLUSH_KEEP, 0.7, 1.1);
            this.events.push({ text: '🌀 변기에 휩쓸림…', who: s });
          }
          this.burst(tcx, TOILET.waterY + 0.2, tcz, 16, 2, 3);
          this.flushState = 'cool'; this.flushT = FLUSH_COOL;
        }
      } else if (this.flushState === 'cool' && this.flushT <= 0) this.flushState = 'idle';
    }

    // ---- sink drain -> pipe -> under the vanity
    for (const s of live) {
      if (s.transitT > 0) continue;
      const d = Math.hypot(s.com[0] - SINK.drain[0], s.com[2] - SINK.drain[1]);
      if (d < 0.8 && s.com[1] < SINK.floorY + 1.2 && s.targetMass < SINK_MAX_MASS) {
        this.ride(s, SINK.drain[0], SINK.floorY, SINK.drain[1], {
          x: SINK.outlet[0], z: SINK.outlet[1] - 1.2, mx: SINK.outlet[0], my: 0.55, mz: SINK.outlet[1] - 0.2,
          vx: (Math.random() - 0.5) * 1.5, vy: 2, vz: -7,
        }, 1, 0.5, 0.65);
        this.events.push({ text: '🚰 배수구로 쏙!', who: s });
      }
    }

    // ---- jacuzzi jets in the tub
    this.jetT -= dt;
    if (this.jetT <= 0) {
      this.jetT = JET_EVERY * (0.7 + Math.random() * 0.6);
      const [x0, x1, z0, z1] = TUB.inner;
      for (let k = 0; k < 3; k++) this.jets.push({ x: x0 + 1 + Math.random() * (x1 - x0 - 2), z: z0 + 1 + Math.random() * (z1 - z0 - 2), t: JET_WARN });
    }
    for (let j = this.jets.length - 1; j >= 0; j--) {
      const jet = this.jets[j];
      jet.t -= dt;
      if (jet.t > 0) { if (Math.random() < 0.6) this.burst(jet.x, TUB.floorY + 0.05, jet.z, 1, 0.4, 1.2, 0.07); continue; }
      for (const s of live) {
        const dx = s.com[0] - jet.x, dz = s.com[2] - jet.z, d = Math.hypot(dx, dz);
        if (d > 1.5 + s.radius * 0.6 || s.com[1] > TUB.floorY + 1.8) continue;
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

    // ---- rubber duck: drifts around the tub, shoving whatever it bumps into
    const dk = this.duck;
    dk.vx += (Math.random() - 0.5) * dt * 2; dk.vz += (Math.random() - 0.5) * dt * 2;
    const sp = Math.hypot(dk.vx, dk.vz) || 1; dk.vx = dk.vx / sp * 1.1; dk.vz = dk.vz / sp * 1.1;
    dk.x += dk.vx * dt; dk.z += dk.vz * dt;
    const [ux0, ux1, uz0, uz1] = TUB.inner;
    if (dk.x < ux0 + 1.2 || dk.x > ux1 - 1.2) { dk.vx *= -1; dk.x = Math.min(ux1 - 1.2, Math.max(ux0 + 1.2, dk.x)); }
    if (dk.z < uz0 + 1.2 || dk.z > uz1 - 1.2) { dk.vz *= -1; dk.z = Math.min(uz1 - 1.2, Math.max(uz0 + 1.2, dk.z)); }
    for (const s of live) {
      if (Math.abs(s.com[0] - dk.x) > 4 || Math.abs(s.com[2] - dk.z) > 4) continue;
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        const dx = s.x[o] - dk.x, dz = s.x[o + 2] - dk.z, d = Math.hypot(dx, dz), R = 1.2 + s.nodeR;
        if (d < R && d > 1e-3 && s.x[o + 1] < TUB.floorY + 2) { s.v[o] += dx / d * (R - d) * 30 * dt; s.v[o + 2] += dz / d * (R - d) * 30 * dt; }
      }
    }

    // ---- shower rain: flattens and jostles anything in the booth
    this.rainT -= dt;
    if (this.rainT <= 0) { this.rainOn = !this.rainOn; this.rainT = this.rainOn ? RAIN_ON : RAIN_OFF; if (this.rainOn) this.events.push({ text: '🚿 샤워 시작', who: null }); }
    if (this.rainOn) {
      for (const s of live) {
        if (!inRect(s.com[0], s.com[2], SHOWER.area) || s.com[1] > 4) continue;
        let dr = this.drift.get(s);
        if (!dr || Math.random() < dt * 1.5) { const a = Math.random() * 6.28; dr = [Math.cos(a), Math.sin(a)]; this.drift.set(s, dr); }
        for (let i = 0; i < N; i++) {
          const o = i * 3;
          if (s.x[o + 1] > s.com[1]) s.v[o + 1] -= 14 * dt;
          s.v[o] += dr[0] * 5 * dt; s.v[o + 2] += dr[1] * 5 * dt;
        }
      }
    }

    // ---- hair dryer gusts
    this.dryerT -= dt;
    if (this.dryerT <= 0) { this.dryerOn = !this.dryerOn; this.dryerT = this.dryerOn ? DRYER_ON : DRYER_OFF; }
    if (this.dryerOn) {
      const [x0, x1] = DRYER.zone;
      for (const s of live) {
        if (!inRect(s.com[0], s.com[2], DRYER.zone) || s.com[1] > 2.8) continue;
        const near = 1 - Math.max(0, (x1 - s.com[0]) / (x1 - x0)) * 0.6; // weaker far from the nozzle
        const a = 26 * near / Math.pow(s.scale, 0.7) * DRYER.dir;
        for (let i = 0; i < N; i++) s.v[i * 3] += a * dt;
      }
    }
  }

  /** Per-frame visuals. */
  render(dt: number) {
    const swirling = this.flushState === 'swirl';
    this.waterTex.rotation += dt * (swirling ? 6 + 6 * (1 - this.flushT / FLUSH_SWIRL) : this.flushState === 'armed' ? 2 : 0.15);
    const dip = swirling ? Math.sin(Math.min(1, 1 - this.flushT / FLUSH_SWIRL) * Math.PI) : 0;
    this.water.position.y = TOILET.waterY + 0.02 - 0.1 * dip;
    this.water.scale.set(WATER_SX * (1 - 0.15 * dip), WATER_SZ * (1 - 0.15 * dip), 1);
    this.pedal.position.y = this.flushState === 'idle' ? 0.16 : 0.06;

    this.fanBlades.rotation.x += dt * (this.dryerOn ? 40 : 0);
    const sm = this.streaks.material as THREE.MeshBasicMaterial;
    sm.opacity += ((this.dryerOn ? 0.45 : 0) - sm.opacity) * Math.min(1, dt * 6);
    for (let i = 0; i < this.streakPos.length; i++) {
      const p = this.streakPos[i];
      p.x += p.s * dt * DRYER.dir;
      if (p.x < DRYER.zone[0]) this.streakPos[i] = this.newStreak();
      this.m.makeTranslation(p.x, p.y, p.z);
      this.streaks.setMatrixAt(i, this.m);
    }
    this.streaks.instanceMatrix.needsUpdate = true;

    const rm = this.rain.material as THREE.MeshBasicMaterial;
    rm.opacity += ((this.rainOn ? 0.6 : 0) - rm.opacity) * Math.min(1, dt * 5);
    for (let i = 0; i < this.rainPos.length; i++) {
      const p = this.rainPos[i];
      p.y -= 30 * dt;
      if (p.y < 0.1) { if (this.rainOn && Math.random() < 0.15) this.burst(p.x, 0.05, p.z, 1, 0.6, 1.2, 0.05); this.rainPos[i] = this.newDrop(); }
      this.m.makeTranslation(p.x, p.y, p.z);
      this.rain.setMatrixAt(i, this.m);
    }
    this.rain.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.foamPos.length; i++) {
      const f = this.foamPos[i];
      const r = f.r * (1 + 0.08 * Math.sin(this.time * 1.5 + f.ph));
      this.m.makeScale(r, r * 0.7, r).setPosition(f.x, TUB.floorY + r * 0.4, f.z);
      this.foam.setMatrixAt(i, this.m);
    }
    this.foam.instanceMatrix.needsUpdate = true;

    const dk = this.duck;
    const yaw = Math.atan2(dk.vx, dk.vz);
    this.duckMesh.position.set(dk.x, TUB.floorY + 0.05 + 0.06 * Math.sin(this.time * 3), dk.z);
    this.duckMesh.rotation.set(0.05 * Math.sin(this.time * 2.3), yaw, 0.05 * Math.sin(this.time * 1.7));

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
      this.m.compose(this.v3.set(p.x, p.y, p.z), this.q, new THREE.Vector3(r, r, r));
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
    if (s.x[o + 1] < 0.8 && inRect(s.x[o], s.x[o + 2], r)) return true;
  }
  return false;
}

function makeDuck() {
  const g = new THREE.Group();
  const yellow = new THREE.MeshPhysicalMaterial({ color: 0xffd23f, roughness: 0.3, clearcoat: 0.7 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), yellow); body.scale.set(1.1, 0.75, 1.4); body.position.y = 0.6; g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.6, 20, 14), yellow); head.position.set(0, 1.5, 0.8); g.add(head);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.5, 12), new THREE.MeshStandardMaterial({ color: 0xff8a1f })); beak.rotation.x = Math.PI / 2; beak.position.set(0, 1.4, 1.45); g.add(beak);
  for (const x of [-0.25, 0.25]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), new THREE.MeshStandardMaterial({ color: 0x111111 })); e.position.set(x, 1.65, 1.3); g.add(e); }
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.6, 12), yellow); tail.rotation.x = -Math.PI / 2.6; tail.position.set(0, 1, -1.3); g.add(tail);
  return g;
}

function swirlCanvas() {
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(S / 2, S / 2, 6, S / 2, S / 2, S * 0.5);
  gr.addColorStop(0, '#174f86'); gr.addColorStop(1, '#a3dcf5');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 3;
  for (let arm = 0; arm < 4; arm++) {
    g.beginPath();
    for (let t = 0; t < 1; t += 0.02) {
      const a = arm * Math.PI / 2 + t * 5, r = 6 + t * S * 0.45;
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
