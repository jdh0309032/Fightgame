// StatChanger 서버: 정적 파일 + WebSocket 매칭(퀵매치/커스텀 룸) + 락스텝 입력 중계
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { sanitizeStats } from '../public/js/core/stats.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const THREE_DIR = path.join(ROOT, 'node_modules', 'three');
const PORT = Number(process.env.PORT) || 8080;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(base + path.sep) || p === base ? p : null;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, online: clients.size, queue: queue.length, rooms: rooms.size }));
    return;
  }
  let file;
  if (pathname.startsWith('/vendor/three/')) file = safeJoin(THREE_DIR, pathname.slice('/vendor/three/'.length));
  else {
    if (pathname.endsWith('/')) pathname += 'index.html';
    file = safeJoin(PUBLIC, pathname.slice(1));
  }
  if (!file) { res.writeHead(403); res.end(); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': pathname.startsWith('/vendor/') ? 'public, max-age=86400' : 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
});

// ── 매칭 ────────────────────────────────────────────────────
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
const clients = new Set();
let queue = [];
const rooms = new Map(); // code → client
let nextId = 1;

function send(c, msg) {
  if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg));
}

function publicProfile(c) {
  return { name: c.profile.name, stats: c.profile.stats, color: c.profile.color, rating: c.rating };
}

function sanitizeProfile(p) {
  const name = String(p?.name || 'Player').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12) || 'Player';
  const color = /^#[0-9a-fA-F]{6}$/.test(p?.color) ? p.color : '#e8b48a';
  return { name, stats: sanitizeStats(p?.stats), color };
}

function leaveQueue(c) {
  queue = queue.filter((q) => q !== c);
  if (c.roomCode) { rooms.delete(c.roomCode); c.roomCode = null; }
}

function startMatch(a, b, roomCode = null) {
  leaveQueue(a); leaveQueue(b);
  const seed = Math.floor(Math.random() * 1e9);
  a.opponent = b; b.opponent = a;
  // 0번 사이드 = 1P (왼쪽)
  send(a, { t: 'match', side: 0, seed, opp: publicProfile(b), me: publicProfile(a), roomCode });
  send(b, { t: 'match', side: 1, seed, opp: publicProfile(a), me: publicProfile(b), roomCode });
  console.log(`[match] ${a.profile.name}(${a.rating}) vs ${b.profile.name}(${b.rating})${roomCode ? ' room ' + roomCode : ''}`);
}

function endMatch(c, notify = true) {
  const o = c.opponent;
  if (!o) return;
  c.opponent = null;
  o.opponent = null;
  if (notify) send(o, { t: 'oppLeft' });
}

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

// 레이팅 기반 퀵매치: 대기 시간이 길수록 허용 폭 확대
setInterval(() => {
  const now = Date.now();
  queue = queue.filter((c) => c.ws.readyState === 1);
  const sorted = [...queue].sort((x, y) => x.rating - y.rating);
  const used = new Set();
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    if (used.has(a)) continue;
    let best = null, bestDiff = Infinity;
    for (let j = 0; j < sorted.length; j++) {
      const b = sorted[j];
      if (b === a || used.has(b)) continue;
      const diff = Math.abs(a.rating - b.rating);
      const wait = Math.min(now - a.queuedAt, now - b.queuedAt) / 1000;
      const allowed = Math.min(1500, 100 + wait * 40);
      if (diff <= allowed && diff < bestDiff) { best = b; bestDiff = diff; }
    }
    if (best) {
      used.add(a); used.add(best);
      startMatch(a, best);
    }
  }
  for (const c of queue) send(c, { t: 'queueStatus', waiting: queue.length, online: clients.size, secs: Math.floor((now - c.queuedAt) / 1000) });
}, 500);

wss.on('connection', (ws) => {
  const c = { id: nextId++, ws, profile: sanitizeProfile({}), rating: 1000, opponent: null, roomCode: null, queuedAt: 0 };
  clients.add(c);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    switch (msg.t) {
      case 'hello':
        c.profile = sanitizeProfile(msg.profile);
        c.rating = Math.max(0, Math.min(5000, Math.round(Number(msg.rating) || 1000)));
        send(c, { t: 'welcome', id: c.id, online: clients.size });
        break;
      case 'queue':
        if (c.opponent) return;
        leaveQueue(c);
        c.queuedAt = Date.now();
        queue.push(c);
        break;
      case 'cancel':
        leaveQueue(c);
        break;
      case 'createRoom': {
        if (c.opponent) return;
        leaveQueue(c);
        const code = makeCode();
        rooms.set(code, c);
        c.roomCode = code;
        send(c, { t: 'roomCreated', code });
        break;
      }
      case 'joinRoom': {
        if (c.opponent) return;
        const code = String(msg.code || '').toUpperCase().trim();
        const host = rooms.get(code);
        if (!host || host === c || host.ws.readyState !== 1) { send(c, { t: 'error', msg: '방을 찾을 수 없습니다.' }); return; }
        rooms.delete(code);
        host.roomCode = null;
        startMatch(host, c, code);
        break;
      }
      case 'i': // 입력 중계 {t:'i', f, b}
      case 's': // 체크섬 {t:'s', f, h}
        if (c.opponent) send(c.opponent, msg);
        break;
      case 'leave':
        endMatch(c);
        break;
      case 'ping':
        send(c, { t: 'pong', ts: msg.ts });
        break;
      default:
    }
  });

  ws.on('close', () => {
    clients.delete(c);
    leaveQueue(c);
    endMatch(c);
  });
});

// 끊긴 연결 정리
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`StatChanger server running → http://localhost:${PORT}`);
});
