import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TOILET, LADDER, SINK, VANITY, SPONGE, TUB, SHOWER, FLOOR_DRAIN, DRAINS, DRYER, DOOR, TP_ROLL, TRASH, PUMP, CUP, ROOM, SCALE, TOOTHPASTE, VACUUM, groundBelow } from './arena';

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

const FLUSH_ARM = 0.5, FLUSH_SWIRL = 1.4, FLUSH_COOL = 1.5;
const FLUSH_KEEP = 0.75;          // share of goo that survives the trip
const HOLE_COOL = 2.5;            // after popping out, a slime can't fall straight back into a hole
const PASTE_COOL = 7;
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
/** Pellet access for the gimmicks that eat or spill food. */
export interface FoodHooks {
  pellets: readonly { x: number; z: number; alive: boolean }[];
  eat(i: number): void;
  /** Lay n pellets in a line from (x, z) along dirX. */
  drop(x: number, z: number, n: number, dirX: number): void;
}
/** A hole in the pipe network: whatever slips in comes out at `exit`. */
interface Hole { x: number; z: number; y: number; r: number; exit: Exit; keep: number; inDur: number; pipeDur: number; text: string }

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
  food: FoodHooks | null = null;
  private holes: Hole[];
  private cool = new Map<Slime, number>();
  private bounceCool = new Map<Slime, number>();
  private pasteT = 0;
  private vac = { x: 0, z: 0, a: 0.6, turnT: 3 };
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
  private sponge!: THREE.Object3D;
  private spongeSquash = 0;
  private paste!: THREE.Object3D;
  private pasteSquash = 0;
  private scaleCtx!: CanvasRenderingContext2D;
  private scaleTex!: THREE.CanvasTexture;
  private scaleShown = -2;
  private vacMesh!: THREE.Object3D;
  private vacBrush!: THREE.Object3D;
  private swirls: THREE.Mesh[] = [];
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
    grate(FLOOR_DRAIN[0], 0.03, FLOOR_DRAIN[1], 1.3);
    grate(DRAINS.mid[0], 0.03, DRAINS.mid[1], 1.3);
    grate(DRAINS.side[0], 0.03, DRAINS.side[1], 1.3);
    grate(TUB.drain[0], TUB.floorY + 0.03, TUB.drain[1], 0.8);
    // a slow whirl over every hole so it reads as "go in here"
    const swirlTex = new THREE.CanvasTexture(swirlCanvas(true));
    for (const [x, y, z, r] of [[FLOOR_DRAIN[0], 0.07, FLOOR_DRAIN[1], 2], [DRAINS.mid[0], 0.07, DRAINS.mid[1], 2], [DRAINS.side[0], 0.07, DRAINS.side[1], 2],
      [TUB.drain[0], TUB.floorY + 0.07, TUB.drain[1], 1.3], [SINK.drain[0], SINK.floorY + 0.06, SINK.drain[1], 0.9]]) {
      const w = new THREE.Mesh(new THREE.CircleGeometry(r, 40), new THREE.MeshBasicMaterial({ map: swirlTex, transparent: true, opacity: 0.55, depthWrite: false }));
      w.rotation.x = -Math.PI / 2; w.position.set(x, y, z); scene.add(w); this.swirls.push(w);
    }
    grate(SINK.drain[0], SINK.floorY + 0.02, SINK.drain[1], 0.6);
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
    const tubTap = cyl(0.3, 2.6, chrome); tubTap.rotation.z = Math.PI / 2; tubTap.position.set(TUB.faucet[0] + 0.6, TUB.rimY + 0.9, TUB.faucet[1]); add(tubTap);
    const tubTapBase = cyl(0.45, 1.2, chrome); tubTapBase.position.set(TUB.inner[1] + 0.9, TUB.rimY + 0.5, TUB.faucet[1]); add(tubTapBase);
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
    loadModel('duck').then((o) => { o.scale.setScalar(16); this.duckMesh.remove(stand); this.duckMesh.add(o); }).catch(() => {});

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
      const ring = new THREE.Mesh(new THREE.RingGeometry(TP_ROLL.r * 0.4, TP_ROLL.r, 32), new THREE.MeshStandardMaterial({ color: 0xf0eee6, side: THREE.DoubleSide }));
      ring.rotation.y = Math.PI / 2; ring.position.set(ex, TP_ROLL.r, TP_ROLL.z); scene.add(ring);
      const core = new THREE.Mesh(new THREE.CircleGeometry(TP_ROLL.r * 0.4, 24), new THREE.MeshStandardMaterial({ color: 0x8a6a45, side: THREE.DoubleSide }));
      core.rotation.y = Math.PI / 2; core.position.set(ex + (ex < 0 ? 0.01 : -0.01), TP_ROLL.r, TP_ROLL.z); scene.add(core);
    }
    const tail = new THREE.Mesh(new THREE.PlaneGeometry(len * 0.9, 7), new THREE.MeshStandardMaterial({ color: 0xfbfbf6, roughness: 0.9, side: THREE.DoubleSide }));
    tail.rotation.x = -Math.PI / 2; tail.position.set((TP_ROLL.x0 + TP_ROLL.x1) / 2, 0.02, TP_ROLL.z - TP_ROLL.r - 3.4); scene.add(tail);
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
    dryer.scale.setScalar(1.15); dryer.position.set(DRYER.at[0], 0.92, DRYER.at[1]);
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

    // ---------------- kids' potty ladder in front of the toilet
    {
      const tread = new THREE.MeshPhysicalMaterial({ color: 0xf3efe8, roughness: 0.35, clearcoat: 0.4 });
      const rail = new THREE.MeshPhysicalMaterial({ color: 0x8fd3c7, roughness: 0.3, clearcoat: 0.5 });
      const { x0, x1, z1, tread: td, n } = LADDER;
      for (let k = 1; k <= n; k++) {
        const zc = z1 - (n - k) * td - td / 2;
        const t = rbox(x1 - x0 - 0.5, 0.22, td * 0.9, tread, 0.08); t.position.set((x0 + x1) / 2, k * 0.5 - 0.11, zc); add(t);
      }
      const len = Math.hypot(n * td, n * 0.5 + 0.6), ang = Math.atan2(n * 0.5 + 0.6, n * td);
      for (const x of [x0 + 0.15, x1 - 0.15]) {
        const r = rbox(0.3, 0.7, len, rail, 0.12);
        r.position.set(x, (n * 0.5 + 0.6) / 2 - 0.2, z1 - n * td / 2); r.rotation.x = ang; add(r);
      }
    }

    // ---------------- bath sponge trampoline
    {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const g = c.getContext('2d')!;
      g.fillStyle = '#f2c94c'; g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(150,100,10,${0.15 + Math.random() * 0.35})`; g.beginPath(); g.arc(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 3.5, 0, 7); g.fill(); }
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const [sx0, sx1, sz0, sz1] = SPONGE.rect;
      const body = rbox(sx1 - sx0, 1.4, sz1 - sz0, new THREE.MeshStandardMaterial({ map: tex, bumpMap: tex, bumpScale: 4, roughness: 1 }), 0.6);
      body.position.y = 0.7;
      const scrub = rbox(sx1 - sx0 - 0.4, 0.5, sz1 - sz0 - 0.4, new THREE.MeshStandardMaterial({ color: 0x3fa266, roughness: 1 }), 0.2);
      scrub.position.y = -0.1;
      this.sponge = new THREE.Group(); this.sponge.add(body, scrub);
      this.sponge.position.set((sx0 + sx1) / 2, -0.9, (sz0 + sz1) / 2); // mostly sunk: its top sits at SPONGE.top
      add(this.sponge);
    }

    // ---------------- toothpaste tube: squeeze it and food squirts out
    {
      const [tx0, tx1, tz0, tz1] = TOOTHPASTE.rect, h = TOOTHPASTE.top;
      const tube = new THREE.Group();
      const bodyMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 0.6 });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(1, tx1 - tx0 - 3.4, 8, 24), bodyMat);
      body.rotation.z = Math.PI / 2; body.scale.set(h / 2, 1, (tz1 - tz0) / 2); body.position.x = 0.4;
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(1.01, 1.01, 2.2, 24, 1, true), new THREE.MeshStandardMaterial({ color: 0x2f7de1, roughness: 0.4 }));
      stripe.rotation.z = Math.PI / 2; stripe.scale.set(h / 2, 1, (tz1 - tz0) / 2); stripe.position.x = 0.4;
      const crimp = new THREE.Mesh(new THREE.BoxGeometry(0.6, h * 0.2, tz1 - tz0 + 0.3), bodyMat); crimp.position.x = -(tx1 - tx0) / 2 + 0.3;
      const cap = cyl(0.55, 1, new THREE.MeshStandardMaterial({ color: 0x2f7de1, roughness: 0.3 }), 20); cap.rotation.z = Math.PI / 2; cap.position.x = (tx1 - tx0) / 2 - 0.5;
      tube.add(body, stripe, crimp, cap);
      tube.position.set((tx0 + tx1) / 2, h / 2, (tz0 + tz1) / 2);
      this.paste = tube; add(tube);
    }

    // ---------------- bathroom scale read-out
    {
      const c = document.createElement('canvas'); c.width = 256; c.height = 96;
      this.scaleCtx = c.getContext('2d')!;
      this.scaleTex = new THREE.CanvasTexture(c); this.scaleTex.colorSpace = THREE.SRGBColorSpace; this.scaleTex.flipY = false;
      const [x0, x1, z0] = SCALE.rect;
      const lcd = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.3), new THREE.MeshBasicMaterial({ map: this.scaleTex, transparent: true }));
      lcd.rotation.x = -Math.PI / 2; lcd.scale.x = -1;  lcd.position.set((x0 + x1) / 2, SCALE.top + 0.02, z0 + 1.1); scene.add(lcd);
      this.drawScale(0);
    }

    // ---------------- robot vacuum
    {
      const v = new THREE.Group();
      const shell = cyl(VACUUM.r, VACUUM.h * 0.8, new THREE.MeshPhysicalMaterial({ color: 0x23262b, roughness: 0.25, clearcoat: 1, metalness: 0.2 }), 48);
      shell.position.y = VACUUM.h * 0.45;
      const bumper = new THREE.Mesh(new THREE.TorusGeometry(VACUUM.r, 0.14, 8, 48, Math.PI), new THREE.MeshStandardMaterial({ color: 0x9aa1a9, roughness: 0.5 }));
      bumper.rotation.x = Math.PI / 2; bumper.position.y = 0.35;
      const lidar = cyl(0.8, 0.35, new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.4 }), 24); lidar.position.set(0, VACUUM.h + 0.15, -0.9);
      const led = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.6, 40), new THREE.MeshBasicMaterial({ color: 0x46e0ff })); led.rotation.x = -Math.PI / 2; led.position.y = VACUUM.h * 0.86;
      this.vacBrush = new THREE.Group();
      for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.05, 0.08), new THREE.MeshStandardMaterial({ color: 0x8b6f3e })); b.rotation.y = i * 2.09; b.position.x = 0.8; const arm = new THREE.Group(); arm.rotation.y = i * 2.09; arm.add(b); this.vacBrush.add(arm); }
      this.vacBrush.position.set(VACUUM.r * 0.7, 0.06, VACUUM.r * 0.6);
      v.add(shell, bumper, lidar, led, this.vacBrush);
      this.vacMesh = v; add(v);
      this.vac.x = (VACUUM.area[0] + VACUUM.area[1]) / 2; this.vac.z = (VACUUM.area[2] + VACUUM.area[3]) / 2;
    }

    // ---------------- the pipe network
    const up = (x: number, z: number, my: number, vx: number, vy: number, vz: number, mx = x, mz = z): Exit => ({ x, z, mx, my, mz, vx, vy, vz });
    this.holes = [
      { x: FLOOR_DRAIN[0], z: FLOOR_DRAIN[1], y: 0, r: 1.3, keep: 1, inDur: 0.55, pipeDur: 0.9, text: '🚿 배수구 → 세면대로!',
        exit: up(SINK.drain[0], SINK.drain[1], SINK.floorY + 0.1, 0, 8, -1.6) },
      { x: SINK.drain[0], z: SINK.drain[1], y: SINK.floorY, r: 0.9, keep: 1, inDur: 0.5, pipeDur: 0.65, text: '🚰 세면대 배수구로 쏙!',
        exit: up(SINK.outlet[0], SINK.outlet[1] - 1.2, 0.55, (Math.random() - 0.5) * 1.5, 2, -7, SINK.outlet[0], SINK.outlet[1] - 0.2) },
      { x: TUB.drain[0], z: TUB.drain[1], y: TUB.floorY, r: 1.2, keep: 1, inDur: 0.55, pipeDur: 0.9, text: '🛁 욕조 배수구 → 분수!',
        exit: up(DRAINS.mid[0], DRAINS.mid[1], 0.3, 0, 17, 0) },
      { x: DRAINS.mid[0], z: DRAINS.mid[1], y: 0, r: 1.3, keep: 1, inDur: 0.5, pipeDur: 0.9, text: '🕳️ 하수구 → 변기로…',
        exit: up(TOILET.center[0], TOILET.center[1], TOILET.waterY + 0.1, 0, 6, 0) },
      { x: DRAINS.side[0], z: DRAINS.side[1], y: 0, r: 1.3, keep: 1, inDur: 0.5, pipeDur: 0.9, text: '🕳️ 하수구 → 욕조 수도꼭지!',
        exit: up(TUB.faucet[0] - 1.6, TUB.faucet[1], TUB.rimY + 0.9, -7, 2, 0, TUB.faucet[0] - 0.5, TUB.faucet[1]) },
    ];

    // ---------------- splash / bubble particles
    this.splash = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xbfe6ff, roughness: 0.05, transparent: true, opacity: 0.75 }), 120);
    this.splash.frustumCulled = false;
    scene.add(this.splash);
  }

  private drawScale(mass: number) {
    this.scaleShown = mass;
    const g = this.scaleCtx;
    g.fillStyle = '#0d1a14'; g.fillRect(0, 0, 256, 96);
    g.fillStyle = mass > 0 ? '#7dffb0' : '#2f5a44';
    g.font = 'bold 58px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const ml = mass * 250;
    g.fillText(mass > 0 ? (ml >= 1000 ? (ml / 1000).toFixed(2) + 'L' : Math.round(ml) + 'ml') : '0ml', 128, 50);
    this.scaleTex.needsUpdate = true;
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
    for (const m of [this.cool, this.bounceCool]) for (const [s, t] of m) { if (t <= dt) m.delete(s); else m.set(s, t - dt); }

    // ---- toilet flush
    const [tcx, tcz] = TOILET.center;
    const inBowl = (s: Slime) => inRect(s.com[0], s.com[2], TOILET.bowl, 0.4) && s.com[1] < TOILET.rimY + 0.5;
    if (this.flushState === 'idle') {
      for (const s of live) {
        // the pedal, or simply landing in the bowl, flushes
        if (pressing(s) || (inBowl(s) && !this.cool.has(s))) {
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

    // ---- the pipe network: every drain swallows whatever slides over it and spits it out somewhere else
    for (const s of live) {
      if (s.transitT > 0 || this.cool.has(s)) continue;
      for (const h of this.holes) {
        if (Math.hypot(s.com[0] - h.x, s.com[2] - h.z) > h.r + 0.25 * s.radius || s.com[1] > h.y + s.radius + 0.6) continue;
        this.ride(s, h.x, h.y, h.z, { ...h.exit }, h.keep, h.inDur, h.pipeDur);
        this.events.push({ text: h.text, who: s });
        break;
      }
    }

    // ---- sponge trampoline: up onto the vanity
    {
      const [x0, x1, z0, z1] = SPONGE.rect;
      for (const s of live) {
        if (this.bounceCool.has(s) || s.transitT > 0) continue;
        if (s.com[0] < x0 || s.com[0] > x1 || s.com[2] < z0 || s.com[2] > z1 || s.com[1] > SPONGE.top + s.radius * 1.3 + 0.3) continue;
        const k = Math.min(1.15, Math.pow(s.scale, 0.1));
        for (let i = 0; i < N; i++) { const o = i * 3; s.v[o + 1] = 19 * k; s.v[o + 2] = 6; }
        s.launchT = 0.9;
        this.bounceCool.set(s, 1);
        this.spongeSquash = 1;
        this.burst(s.com[0], SPONGE.top + 0.2, s.com[2], 10, 3, 4, 0.12);
        this.events.push({ text: '🧽 퐁!', who: s });
      }
    }

    // ---- toothpaste tube: bump it and food squirts out
    this.pasteT -= dt;
    if (this.pasteT <= 0) {
      const [x0, x1, z0, z1] = TOOTHPASTE.rect;
      for (const s of live) {
        const m = s.radius + 0.4;
        if (s.com[0] < x0 - m || s.com[0] > x1 + m || s.com[2] < z0 - m || s.com[2] > z1 + m || s.com[1] > TOOTHPASTE.top + s.radius + 1) continue;
        this.pasteT = PASTE_COOL; this.pasteSquash = 1;
        this.food?.drop(TOOTHPASTE.nozzle[0], TOOTHPASTE.nozzle[1], 5, 1);
        this.burst(TOOTHPASTE.nozzle[0] + 0.6, 0.6, TOOTHPASTE.nozzle[1], 12, 3, 3, 0.16);
        this.events.push({ text: '🪥 치약 쭈욱! 먹이 등장', who: s });
        break;
      }
    }

    // ---- bathroom scale shows whoever stands on it
    {
      const [x0, x1, z0, z1] = SCALE.rect;
      let shown = 0;
      for (const s of slimes) if (s.alive && s.com[0] > x0 && s.com[0] < x1 && s.com[2] > z0 && s.com[2] < z1 && s.com[1] < SCALE.top + s.radius + 0.6) shown = Math.max(shown, s.mass);
      if (Math.abs(shown - this.scaleShown) > 0.01) this.drawScale(shown);
    }

    // ---- robot vacuum: wanders the open floor, shoves slimes, slurps up food and small fry
    {
      const v = this.vac, sp = 3.4, [ax0, ax1, az0, az1] = VACUUM.area;
      v.turnT -= dt;
      const nx = v.x + Math.sin(v.a) * sp * dt, nz = v.z + Math.cos(v.a) * sp * dt;
      const blocked = nx < ax0 || nx > ax1 || nz < az0 || nz > az1 ||
        groundBelow(nx + Math.sin(v.a) * VACUUM.r, nz + Math.cos(v.a) * VACUUM.r, 3) > 0.6;
      if (blocked || v.turnT <= 0) { v.a += (blocked ? 2 : 0.6) + Math.random() * 1.6 * (Math.random() < 0.5 ? -1 : 1); v.turnT = 3 + Math.random() * 4; }
      else { v.x = nx; v.z = nz; }
      const fx = Math.sin(v.a), fz = Math.cos(v.a);
      for (const s of live) {
        const dx = s.com[0] - v.x, dz = s.com[2] - v.z, d = Math.hypot(dx, dz);
        if (d > VACUUM.r + s.radius + 0.5 || s.com[1] > VACUUM.h + s.radius) continue;
        if (s.targetMass < 1.6 && d < VACUUM.r * 0.9 && !this.cool.has(s) && dx * fx + dz * fz > 0) {
          // sucked in at the front, blown out of the back
          this.ride(s, v.x, 0.4, v.z, { x: v.x - fx * (VACUUM.r + 2.2), z: v.z - fz * (VACUUM.r + 2.2), mx: v.x - fx * VACUUM.r, my: 0.5, mz: v.z - fz * VACUUM.r, vx: -fx * 9, vy: 4, vz: -fz * 9 }, 0.92, 0.35, 0.6);
          this.events.push({ text: '🤖 로봇청소기에 빨려들어감!', who: s });
          continue;
        }
        for (let i = 0; i < N; i++) {
          const o = i * 3;
          const ex = s.x[o] - v.x, ez = s.x[o + 2] - v.z, e = Math.hypot(ex, ez), R = VACUUM.r + s.nodeR;
          if (e < R && e > 1e-3 && s.x[o + 1] < VACUUM.h + 0.6) { s.v[o] += (ex / e * (R - e) * 24 + fx * sp * 0.6) * dt * 4; s.v[o + 2] += (ez / e * (R - e) * 24 + fz * sp * 0.6) * dt * 4; }
        }
      }
      if (this.food) {
        const ps = this.food.pellets;
        for (let i = 0; i < ps.length; i++) if (ps[i].alive && Math.hypot(ps[i].x - v.x, ps[i].z - v.z) < VACUUM.r) this.food.eat(i);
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
    if (dk.x < ux0 + 2.4 || dk.x > ux1 - 2.4) { dk.vx *= -1; dk.x = Math.min(ux1 - 2.4, Math.max(ux0 + 2.4, dk.x)); }
    if (dk.z < uz0 + 2.3 || dk.z > uz1 - 2.3) { dk.vz *= -1; dk.z = Math.min(uz1 - 2.3, Math.max(uz0 + 2.3, dk.z)); }
    for (const s of live) {
      if (Math.abs(s.com[0] - dk.x) > 4 || Math.abs(s.com[2] - dk.z) > 4) continue;
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        const dx = s.x[o] - dk.x, dz = s.x[o + 2] - dk.z, d = Math.hypot(dx, dz), R = 2.2 + s.nodeR;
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

    for (const w of this.swirls) w.rotation.z -= dt * 1.6;
    this.spongeSquash = Math.max(0, this.spongeSquash - dt * 4);
    this.sponge.scale.set(1 + 0.06 * this.spongeSquash, 1 - 0.35 * this.spongeSquash, 1 + 0.06 * this.spongeSquash);
    this.pasteSquash = Math.max(0, this.pasteSquash - dt * 1.5);
    this.paste.scale.set(1, 1 - 0.4 * this.pasteSquash, 1 + 0.12 * this.pasteSquash);
    this.vacMesh.position.set(this.vac.x, 0, this.vac.z);
    this.vacMesh.rotation.y = this.vac.a;
    this.vacBrush.rotation.y += dt * 14;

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

function swirlCanvas(hole = false) {
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(S / 2, S / 2, 6, S / 2, S / 2, S * 0.5);
  if (hole) { gr.addColorStop(0, 'rgba(10,20,30,.85)'); gr.addColorStop(0.55, 'rgba(60,120,160,.35)'); gr.addColorStop(1, 'rgba(160,220,255,0)'); }
  else { gr.addColorStop(0, '#174f86'); gr.addColorStop(1, '#a3dcf5'); }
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
