// Same-Wi-Fi server: serves the built game (dist/) and relays each player's state to everyone else.
// Run on one computer:  npm run lan   — then open the printed http://<this-computer>:PORT on phones/PCs on the same Wi-Fi.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT) || 8080;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error('dist/ is missing: run "npm run build" first (npm run lan does it for you).');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = path.normalize(path.join(ROOT, url === '/' ? 'index.html' : url));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(ROOT, 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });
const last = new Map(); // ws -> last presence text, replayed to newcomers
let nextId = 1;

wss.on('connection', (ws) => {
  const peer = 'p' + (nextId++).toString(36) + Math.random().toString(36).slice(2, 6);
  ws.peer = peer;
  ws.send(JSON.stringify({ t: 'hello', peer }));
  for (const [other, text] of last) if (other !== ws) ws.send(`{"t":"p","peer":"${other.peer}","p":${text}}`);
  ws.on('message', (data) => {
    const text = String(data);
    try { if (typeof JSON.parse(text) !== 'object') return; } catch { return; }
    last.set(ws, text);
    const msg = `{"t":"p","peer":"${peer}","p":${text}}`;
    for (const c of wss.clients) if (c !== ws && c.readyState === 1) c.send(msg);
  });
  ws.on('close', () => {
    last.delete(ws);
    const msg = JSON.stringify({ t: 'left', peer });
    for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  슬라임 같은 와이파이 서버 실행 중. 같은 와이파이의 폰/PC에서 아래 주소를 여세요:\n');
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`    http://${a.address}:${PORT}`);
  }
  console.log(`    (이 컴퓨터에서는 http://localhost:${PORT})\n`);
});
