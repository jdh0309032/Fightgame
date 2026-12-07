import { Slime, N } from './xpbd';
import { connectLan } from './lanRoom';

/**
 * Realtime play over the artifact `room` capability.
 * Everything rides on presence (absolute state, ~15 Hz):
 *  - every client simulates and broadcasts its own slime; the oldest client also runs the bots
 *  - other clients' slimes are kinematic proxies (render + collide)
 *  - losses are judged by the victim's owner and announced as hits addressed to the winner
 *  - pellets are seeded by (index, generation); the highest generation seen wins
 * Without a room (opened outside claude.ai, or not admitted) the game is simply solo.
 */

export interface NetHooks {
  locals(): Slime[];
  bots: Slime[];
  addProxy(id: string, name: string, color: number): Slime | null;
  removeProxy(s: Slime): void;
  setBotsLocal(local: boolean): void;
  onHit(from: Slime | undefined, to: Slime, amount: number, whole: boolean): void;
  pelletGens: number[];
  onPelletGen(i: number, gen: number): void;
}

interface Hit { seq: number; from: string; to: string; amt: number; whole: boolean; t: number }
interface ProxyRec { s: Slime; peer: string }

/* minimal shape of the room namespace we use */
interface RoomPeer { peer: string; kind: string; sameTab: boolean; presence: Readonly<Record<string, unknown>> }
interface RoomNs {
  presence(patch: Record<string, unknown>): Promise<void>;
  peers(): readonly RoomPeer[];
  onConnection(h: (ok: boolean) => void, e?: (err: unknown) => void): () => void;
  onPeers(h: (c: unknown) => void, e?: (err: { code: string }) => void): () => void;
}

const SEND_EVERY = 1 / 15;
const MAX_PROXIES = 10;
const q = (v: number) => Math.round(v * 100);
const num = (v: unknown, lo: number, hi: number, d = 0) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;

export class Net {
  room: RoomNs | null = null;
  online = false;
  /** Why we're solo, for the HUD: '' when fine. */
  status = '확인 중';
  isHost = true;
  others = 0;
  /** Only players on the same map see each other. */
  map = '';
  readonly since = Date.now();
  private hitSeq = 0;
  private hits: Hit[] = [];
  private seen = new Map<string, number>();
  private lastPres = new Map<string, unknown>();
  private proxies = new Map<string, ProxyRec>();
  private sendT = 0;
  private clock = 0;

  constructor(private h: NetHooks) {}

  async start() {
    const c = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude;
    if (!c?.use) { await this.startLan(); return; }
    let room: RoomNs | null = null;
    try { room = (await c.use('room')) as RoomNs | null; } catch { room = null; }
    if (!room) { this.status = '멀티 미지원 화면'; return; }
    this.room = room;
    this.status = '';
    room.onConnection((ok) => { this.online = ok; }, (e) => { this.status = '연결 거부 ' + ((e as { code?: string })?.code ?? ''); });
    room.onPeers(() => {}, (e) => { this.status = '끊김 ' + (e?.code ?? ''); this.room = null; this.online = false; this.dropAll(); });
  }

  /** Outside claude.ai: try the same-Wi-Fi relay served next to the page (server/lan.mjs). */
  private async startLan() {
    if (!/^https?:$/.test(location.protocol)) { this.status = '파일로 열림'; return; }
    const room = await connectLan(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    if (!room) { this.status = '같은 와이파이 서버 없음'; return; }
    this.room = room;
    this.status = '';
    room.onConnection((ok) => { this.online = ok; });
  }

  /** Our slime lost mass to a remote winner: tell its owner. */
  sendHit(from: Slime, to: Slime, amount: number, whole: boolean) {
    this.hits.push({ seq: ++this.hitSeq, from: from.id, to: to.id, amt: amount, whole, t: this.clock });
  }

  findProxy(id: string) { return this.proxies.get(id)?.s; }

  tick(dt: number) {
    this.clock += dt;
    const room = this.room;
    if (!room) return;
    const all = room.peers().filter((p) => p.kind === 'viewer');
    const me = all.find((p) => p.sameTab);
    const others = all.filter((p) => !p.sameTab && p.presence && p.presence.v === 1 && p.presence.map === this.map);
    this.others = others.length;

    // host = oldest page here (ties by peer label); it owns the bots
    let host: RoomPeer | undefined = me;
    let hs = this.since;
    for (const p of others) {
      const s = num(p.presence.since, 0, 1e15, 1e15);
      if (s < hs || (s === hs && host && p.peer < host.peer)) { hs = s; host = p; }
    }
    const nowHost = !host || host === me;
    if (nowHost !== this.isHost) { this.isHost = nowHost; this.h.setBotsLocal(nowHost); }

    // read others
    const live = new Set<string>();
    for (const p of others) {
      const pres = p.presence;
      const fresh = this.lastPres.get(p.peer) !== pres;
      this.lastPres.set(p.peer, pres);
      const list = Array.isArray(pres.s) ? pres.s : [];
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const id = typeof r.i === 'string' ? r.i.slice(0, 16) : '';
        if (!id) continue;
        let s: Slime | undefined;
        const bot = this.h.bots.find((b) => b.id === id);
        if (bot) {
          if (this.isHost || p !== host) continue; // only the host drives bots
          s = bot;
        } else {
          live.add(id);
          s = this.proxies.get(id)?.s;
          if (!s) {
            if (this.proxies.size >= MAX_PROXIES) continue;
            const name = typeof r.n === 'string' ? r.n.slice(0, 12) : '?';
            const made = this.h.addProxy(id, name, num(r.c, 0, 0xffffff, 0xffffff) | 0);
            if (!made) continue;
            s = made;
            this.proxies.set(id, { s, peer: p.peer });
          }
          if (typeof r.n === 'string') s.name = r.n.slice(0, 12);
        }
        if (fresh) this.applyState(s, r);
      }
      if (fresh) this.readPellets(pres.pg);
      if (fresh) this.readHits(p.peer, pres.h);
    }
    for (const [id, rec] of this.proxies) if (!live.has(id)) { this.h.removeProxy(rec.s); this.proxies.delete(id); }
    for (const k of [...this.seen.keys()]) if (!others.some((p) => p.peer === k)) { this.seen.delete(k); this.lastPres.delete(k); }

    // broadcast
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = SEND_EVERY;
      this.hits = this.hits.filter((x) => this.clock - x.t < 4).slice(-12);
      room.presence({
        v: 1,
        map: this.map,
        since: this.since,
        s: this.h.locals().map(encode),
        pg: this.h.pelletGens,
        h: this.hits.map((x) => [x.seq, x.from, x.to, Math.round(x.amt * 1000), x.whole ? 1 : 0]),
      }).catch((e: { code?: string }) => { this.status = '전송 실패 ' + (e?.code ?? ''); });
    }
  }

  private applyState(s: Slime, r: Record<string, unknown>) {
    const alive = r.a === 1;
    const wasAlive = s.alive;
    s.alive = alive;
    s.targetMass = num(r.m, 50, 60000, 1000) / 1000;
    s.heading = num(r.h, -1000, 1000) / 100;
    s.respawnT = num(r.r, 0, 1000) / 100;
    const xs = r.x;
    if (alive && Array.isArray(xs) && xs.length === N * 3) {
      for (let k = 0; k < N * 3; k++) s.net[k] = num(xs[k], -9000, 9000) / 100;
      const vv = Array.isArray(r.u) ? r.u : [];
      for (let k = 0; k < 3; k++) s.netV[k] = num(vv[k], -3000, 3000) / 100;
      s.netAt = performance.now() / 1000;
      if (!wasAlive) s.snapRemote();
    }
  }

  private readPellets(pg: unknown) {
    if (!Array.isArray(pg)) return;
    const gens = this.h.pelletGens;
    for (let i = 0; i < gens.length && i < pg.length; i++) {
      const g = num(pg[i], 0, 1e9) | 0;
      if (g > gens[i]) this.h.onPelletGen(i, g);
    }
  }

  private readHits(peer: string, list: unknown) {
    if (!Array.isArray(list)) return;
    const first = !this.seen.has(peer);
    let last = this.seen.get(peer) ?? 0;
    let max = last;
    const mine = this.h.locals();
    for (const e of list) {
      if (!Array.isArray(e) || e.length < 5) continue;
      const seq = num(e[0], 0, 1e12) | 0;
      max = Math.max(max, seq);
      if (first || seq <= last) continue;
      const to = mine.find((m) => m.id === e[2]);
      if (!to) continue;
      const fromId = typeof e[1] === 'string' ? e[1] : '';
      const from = this.proxies.get(fromId)?.s ?? this.h.bots.find((b) => b.id === fromId);
      this.h.onHit(from, to, num(e[3], 0, 60000) / 1000, e[4] === 1);
    }
    last = max;
    this.seen.set(peer, last);
  }

  private dropAll() {
    for (const rec of this.proxies.values()) this.h.removeProxy(rec.s);
    this.proxies.clear();
    if (!this.isHost) { this.isHost = true; this.h.setBotsLocal(true); }
    this.others = 0;
  }
}

function encode(s: Slime) {
  const o: Record<string, unknown> = {
    i: s.id, n: s.name, c: s.color, a: s.alive && !s.hidden ? 1 : 0,
    m: Math.round(s.targetMass * 1000), h: q(s.heading % (Math.PI * 2)), r: q(s.respawnT),
  };
  if (s.alive && !s.hidden) {
    const xs = new Array(N * 3);
    for (let k = 0; k < N * 3; k++) xs[k] = q(s.x[k]);
    o.x = xs;
    o.u = [q(s.comV[0]), q(s.comV[1]), q(s.comV[2])];
  }
  return o;
}
