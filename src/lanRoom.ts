/**
 * Same-Wi-Fi play: a room-shaped wrapper over the LAN relay in server/lan.mjs.
 * Mirrors the parts of the artifact `room` API that net.ts uses, so the game code is identical.
 */
interface LanPeer { peer: string; kind: 'viewer'; sameTab: boolean; presence: Readonly<Record<string, unknown>> }

export function connectLan(url: string): Promise<LanRoom | null> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    try { ws = new WebSocket(url); } catch { resolve(null); return; }
    const t = setTimeout(() => { ws.close(); resolve(null); }, 3000);
    ws.onopen = () => { clearTimeout(t); resolve(new LanRoom(url, ws)); };
    ws.onerror = () => { clearTimeout(t); resolve(null); };
  });
}

export class LanRoom {
  private me = '';
  private mine: Record<string, unknown> = {};
  private others = new Map<string, Readonly<Record<string, unknown>>>();
  private snap: readonly LanPeer[] | null = null;
  private ok = false;
  private connHandlers: ((ok: boolean) => void)[] = [];
  private sendQueued = false;

  constructor(private url: string, ws: WebSocket) { this.attach(ws); }

  private ws: WebSocket | null = null;
  private attach(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (e) => {
      let m: { t?: string; peer?: string; p?: unknown };
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (typeof m.peer !== 'string') return;
      if (m.t === 'hello') { this.me = m.peer; this.setOk(true); this.flush(); }
      else if (m.t === 'p' && m.p && typeof m.p === 'object') this.others.set(m.peer, Object.freeze(m.p as Record<string, unknown>));
      else if (m.t === 'left') this.others.delete(m.peer);
      this.snap = null;
    };
    ws.onclose = () => {
      this.setOk(false);
      this.others.clear(); this.snap = null;
      setTimeout(() => {
        try { this.attach(new WebSocket(this.url)); } catch { /* retry on next close */ }
      }, 2000);
    };
  }

  private setOk(v: boolean) {
    if (v === this.ok) return;
    this.ok = v;
    for (const h of this.connHandlers) h(v);
  }

  private flush() {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(this.mine));
  }

  presence(patch: Record<string, unknown>): Promise<void> {
    this.mine = { ...this.mine, ...patch };
    this.snap = null;
    if (!this.sendQueued) {
      this.sendQueued = true;
      queueMicrotask(() => { this.sendQueued = false; this.flush(); });
    }
    return Promise.resolve();
  }

  peers(): readonly LanPeer[] {
    if (!this.snap) {
      const list: LanPeer[] = [{ peer: this.me || 'me', kind: 'viewer', sameTab: true, presence: Object.freeze({ ...this.mine }) }];
      for (const [peer, presence] of this.others) list.push({ peer, kind: 'viewer', sameTab: false, presence });
      this.snap = Object.freeze(list);
    }
    return this.snap;
  }

  onConnection(h: (ok: boolean) => void) {
    this.connHandlers.push(h);
    queueMicrotask(() => h(this.ok));
    return () => { this.connHandlers = this.connHandlers.filter((x) => x !== h); };
  }

  onPeers() { return () => {}; }
}
