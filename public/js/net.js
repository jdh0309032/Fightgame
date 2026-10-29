// 온라인 1v1: WebSocket 클라이언트 + 지연 기반 락스텝 동기화
export class NetClient {
  constructor() {
    this.ws = null;
    this.handlers = {};
    this.connected = false;
  }

  static defaultUrl(custom) {
    if (custom) return custom;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  on(type, fn) { this.handlers[type] = fn; return this; }

  connect(url, hello) {
    return new Promise((resolve, reject) => {
      let settled = false;
      try { this.ws = new WebSocket(url); } catch (e) { reject(e); return; }
      const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('timeout')); this.ws.close(); } }, 6000);
      this.ws.onopen = () => {
        this.connected = true;
        this.send({ t: 'hello', ...hello });
      };
      this.ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.t === 'welcome' && !settled) { settled = true; clearTimeout(timer); resolve(msg); }
        const h = this.handlers[msg.t];
        if (h) h(msg);
      };
      this.ws.onclose = () => {
        this.connected = false;
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error('closed')); }
        this.handlers.close?.();
      };
      this.ws.onerror = () => {};
    });
  }

  send(msg) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  close() {
    this.handlers = {};
    if (this.ws) { this.ws.onclose = null; this.ws.close(); }
    this.ws = null;
    this.connected = false;
  }
}

/**
 * 락스텝: 로컬 입력을 DELAY 프레임 뒤에 적용하도록 미리 전송하고,
 * 양쪽 입력이 모두 도착한 프레임만 시뮬레이션한다.
 */
export class LockstepSession {
  constructor(net, side, delay = 4) {
    this.net = net;
    this.side = side;
    this.delay = delay;
    this.local = new Map();
    this.remote = new Map();
    for (let f = 0; f < delay; f++) { this.local.set(f, 0); this.remote.set(f, 0); }
    this.nextSend = delay;
    this.simFrame = 0;
    this.stall = 0;
    this.remoteMax = delay - 1;
    this.remoteSums = new Map();
    this.localSums = new Map();
    this.desync = false;
    this.ping = 0;
    net.on('i', (msg) => {
      const f = msg.f | 0;
      if (f >= this.simFrame) this.remote.set(f, msg.b | 0);
      if (f > this.remoteMax) this.remoteMax = f;
    });
    net.on('s', (msg) => {
      this.remoteSums.set(msg.f, msg.h);
      this.compareSum(msg.f);
    });
    net.on('pong', (msg) => { this.ping = performance.now() - msg.ts; });
    this.pingTimer = setInterval(() => net.send({ t: 'ping', ts: performance.now() }), 2000);
  }

  compareSum(f) {
    if (this.localSums.has(f) && this.remoteSums.has(f)) {
      if (this.localSums.get(f) !== this.remoteSums.get(f)) this.desync = true;
      this.localSums.delete(f); this.remoteSums.delete(f);
    }
  }

  reportChecksum(frame, h) {
    this.localSums.set(frame, h);
    this.net.send({ t: 's', f: frame, h });
    this.compareSum(frame);
  }

  /** 60Hz 틱마다 호출 → 이번 틱에 진행할 [p1, p2] 입력 쌍 목록 */
  tick(localBits) {
    if (this.nextSend <= this.simFrame + this.delay) {
      this.local.set(this.nextSend, localBits);
      this.net.send({ t: 'i', f: this.nextSend, b: localBits });
      this.nextSend++;
    }
    const out = [];
    const behind = this.remoteMax - this.simFrame;
    const maxSteps = behind > this.delay + 2 ? 3 : 1;
    while (out.length < maxSteps && this.local.has(this.simFrame) && this.remote.has(this.simFrame)) {
      const l = this.local.get(this.simFrame), r = this.remote.get(this.simFrame);
      this.local.delete(this.simFrame); this.remote.delete(this.simFrame);
      out.push(this.side === 0 ? [l, r] : [r, l]);
      this.simFrame++;
    }
    this.stall = out.length ? 0 : this.stall + 1;
    return out;
  }

  dispose() {
    clearInterval(this.pingTimer);
  }
}
