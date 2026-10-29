// 앱 컨트롤러: 화면 전환, 스탯 커스텀 허브, 모드별 대전 시작
import { STAT_KEYS, STAT_INFO, STAT_TOTAL, SKILLS, UNLOCK_THRESHOLD, sanitizeStats, statSum, unlockedSkills, deriveCombat, dominantStat } from './core/stats.js';
import { SmartBot, DIFFICULTY } from './core/ai.js';
import * as store from './storage.js';
import { BODY_COLORS, DEFAULT_KEYS_2P } from './storage.js';
import { attachKeyboard, KeyboardController, TouchController, MergedController, LAYOUTS, layout2p, keyLabel, isTouchDevice } from './input.js';
import { setVolume, unlockAudio, play } from './audio.js';
import { NetClient, LockstepSession } from './net.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

let THREE_OK = true;
let BattleScene, PreviewScene, Battle;

const state = {
  screen: 'boot',
  history: [],
  battle: null,
  battleScene: null,
  lobbyPreview: null,
  customPreview: null,
  custom: null,         // 커스텀 허브 편집 상태
  local: { p1: null, p2: null },
  lastBattle: null,     // 다시 하기용
  net: null,
  online: null,
};

// ── 공통 UI ─────────────────────────────────────────────────
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}

function show(id, { push = true } = {}) {
  if (push && state.screen && state.screen !== id && !['boot', 'result', 'pause'].includes(state.screen)) state.history.push(state.screen);
  for (const s of $$('.screen')) s.classList.toggle('active', s.id === `screen-${id}`);
  state.screen = id;
  onEnter(id);
}

function back() {
  play('ui');
  const prev = state.history.pop() || 'lobby';
  if (state.screen === 'online') leaveOnlineLobby();
  show(prev, { push: false });
}

function onEnter(id) {
  if (id === 'lobby') renderLobby();
  if (id === 'records') renderRecords();
  if (id === 'settings') renderSettings();
  if (id === 'howto') renderHowto();
  if (id === 'ai') renderAi();
  if (id === 'online') renderOnline();
  if (state.lobbyPreview) state.lobbyPreview.running = id === 'lobby' && resumePreview(state.lobbyPreview);
  if (state.customPreview) state.customPreview.running = id === 'custom' && resumePreview(state.customPreview);
}

function resumePreview(p) {
  if (!p.running) { p.running = true; p.last = performance.now(); requestAnimationFrame(p.loop); }
  return true;
}

// ── 오각형 차트 ─────────────────────────────────────────────
function drawPentagon(canvas, stats) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2 + 8, R = Math.min(W, H) * 0.36;
  const pt = (i, r) => {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  };
  for (let ring = 1; ring <= 4; ring++) {
    g.beginPath();
    for (let i = 0; i < 5; i++) { const [x, y] = pt(i, (R * ring) / 4); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.closePath();
    g.strokeStyle = ring === 4 ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.12)';
    g.stroke();
  }
  // 35pt 해금선
  g.setLineDash([4, 4]);
  g.beginPath();
  for (let i = 0; i < 5; i++) { const [x, y] = pt(i, (R * UNLOCK_THRESHOLD) / 60); i ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.closePath();
  g.strokeStyle = 'rgba(255,210,63,0.45)';
  g.stroke();
  g.setLineDash([]);
  // 값 (60pt를 외곽으로 표시, 초과분은 밖으로)
  g.beginPath();
  STAT_KEYS.forEach((k, i) => { const [x, y] = pt(i, (R * Math.min(stats[k], 75)) / 60); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.closePath();
  const grd = g.createRadialGradient(cx, cy, 0, cx, cy, R);
  grd.addColorStop(0, 'rgba(62,230,255,0.25)');
  grd.addColorStop(1, 'rgba(255,62,165,0.55)');
  g.fillStyle = grd;
  g.fill();
  g.strokeStyle = '#3ee6ff';
  g.lineWidth = 2;
  g.stroke();
  g.lineWidth = 1;
  STAT_KEYS.forEach((k, i) => {
    const [x, y] = pt(i, (R * Math.min(stats[k], 75)) / 60);
    g.fillStyle = STAT_INFO[k].color;
    g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill();
    const [lx, ly] = pt(i, R + 22);
    g.font = '700 13px "Noto Sans KR", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = stats[k] >= UNLOCK_THRESHOLD ? '#ffd23f' : STAT_INFO[k].color;
    g.fillText(`${STAT_INFO[k].name} ${stats[k]}`, lx, ly);
  });
}

// ── 로비 ─────────────────────────────────────────────────────
function renderLobby() {
  const d = store.getData();
  const p = store.activePreset();
  const r = d.records.online;
  $('#lobby-name').textContent = d.profile.nickname || 'Player';
  $('#lobby-sub').innerHTML = `레이팅 <b>${r.rating}</b> · 온라인 ${r.wins}승 ${r.losses}패 · 최고 ${r.bestStreak}연승`;
  const skills = unlockedSkills(p.stats).map((s) => SKILLS[s].name).join(', ') || '없음';
  $('#lobby-preset').innerHTML = `<b>${escapeHtml(p.name)}</b><div class="mini-stats">${STAT_KEYS.map((k) => `<span style="--c:${STAT_INFO[k].color}">${STAT_INFO[k].name} ${p.stats[k]}</span>`).join('')}</div><small>스킬: ${skills}</small>`;
  if (THREE_OK) {
    if (!state.lobbyPreview) state.lobbyPreview = new PreviewScene($('#lobby-canvas'));
    state.lobbyPreview.setProfile({ stats: p.stats, color: p.color });
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ── 스탯 커스텀 허브 ─────────────────────────────────────────
/**
 * mode: 'edit' (프로필/프리셋 편집) | 'local1' | 'local2'
 */
function openCustom(mode) {
  const d = store.getData();
  const slot = mode === 'local2' ? (d.activePreset + 1) % 3 : d.activePreset;
  const preset = d.presets[slot];
  state.custom = {
    mode,
    slot,
    stats: { ...preset.stats },
    color: preset.color,
    name: mode === 'local2' ? 'Player 2' : (d.profile.nickname || 'Player'),
  };
  $('#custom-title').textContent = mode === 'edit' ? '스탯 커스터마이즈' : mode === 'local1' ? '로컬 대전 — 1P 스탯 설정' : '로컬 대전 — 2P 스탯 설정';
  $('#custom-confirm').textContent = mode === 'edit' ? '저장 후 로비로' : mode === 'local1' ? '1P 확정 → 2P 설정' : '2P 확정 → 대전 시작';
  $('#custom-name').value = state.custom.name;
  show('custom');
  if (THREE_OK && !state.customPreview) state.customPreview = new PreviewScene($('#preview-canvas'));
  buildSliders();
  renderPresetTabs();
  renderColors();
  refreshCustom();
}

function buildSliders() {
  const wrap = $('#sliders');
  wrap.innerHTML = STAT_KEYS.map((k) => `
    <div class="slider" style="--c:${STAT_INFO[k].color}">
      <label><b>${STAT_INFO[k].name}</b><small>${STAT_INFO[k].en}</small></label>
      <button class="step" data-k="${k}" data-d="-5">−</button>
      <input type="range" min="0" max="100" step="1" data-k="${k}">
      <button class="step" data-k="${k}" data-d="5">+</button>
      <output data-k="${k}"></output>
    </div>`).join('');
  for (const inp of $$('input[type=range]', wrap)) {
    inp.addEventListener('input', () => setStat(inp.dataset.k, Number(inp.value)));
  }
  for (const b of $$('.step', wrap)) {
    b.addEventListener('click', () => setStat(b.dataset.k, state.custom.stats[b.dataset.k] + Number(b.dataset.d)));
  }
}

function setStat(k, v) {
  const s = state.custom.stats;
  const others = statSum(s) - s[k];
  s[k] = Math.max(0, Math.min(STAT_TOTAL - others, Math.round(v)));
  refreshCustom();
}

function renderPresetTabs() {
  const d = store.getData();
  const c = state.custom;
  $('#preset-tabs').innerHTML = d.presets.map((p, i) => `<button class="tab ${i === c.slot ? 'on' : ''}" data-slot="${i}">${escapeHtml(p.name)}</button>`).join('');
  for (const b of $$('#preset-tabs .tab')) {
    b.addEventListener('click', () => {
      play('ui');
      c.slot = Number(b.dataset.slot);
      const p = store.getData().presets[c.slot];
      c.stats = { ...p.stats };
      c.color = p.color;
      renderPresetTabs();
      renderColors();
      refreshCustom();
    });
  }
}

function renderColors() {
  $('#colors').innerHTML = BODY_COLORS.map((col) => `<button class="swatch ${col === state.custom.color ? 'on' : ''}" style="background:${col}" data-col="${col}" aria-label="피부색 ${col}"></button>`).join('');
  for (const b of $$('#colors .swatch')) {
    b.addEventListener('click', () => { state.custom.color = b.dataset.col; renderColors(); refreshCustom(true); });
  }
}

let previewTimer = 0;
function refreshCustom(immediate = false) {
  const c = state.custom;
  const s = c.stats;
  for (const k of STAT_KEYS) {
    const inp = $(`#sliders input[data-k=${k}]`);
    inp.value = s[k];
    inp.style.setProperty('--p', `${s[k]}%`);
    inp.closest('.slider').classList.toggle('unlocked', s[k] >= UNLOCK_THRESHOLD);
    $(`#sliders output[data-k=${k}]`).textContent = s[k];
  }
  const remain = STAT_TOTAL - statSum(s);
  $('#remain').textContent = remain;
  $('#remain').parentElement.classList.toggle('zero', remain === 0);
  drawPentagon($('#pentagon'), s);

  const unlocked = unlockedSkills(s);
  const slotKeys = c.mode === 'local1' ? ['R', 'T', 'Y'] : c.mode === 'local2' ? ['N4/K', 'N5/L', 'N6/;'] : ['U', 'I', 'O'];
  $('#skill-list').innerHTML = Object.entries(SKILLS).map(([id, sk]) => {
    const on = unlocked.includes(id);
    const slot = unlocked.indexOf(id);
    const need = Math.max(0, UNLOCK_THRESHOLD - s[sk.stat]);
    return `<div class="skill ${on ? 'on' : ''}" style="--c:${STAT_INFO[sk.stat].color}">
      <div><b>${sk.name}</b> <small>${sk.en}</small></div>
      <div class="skill-meta">${on ? `<kbd>${slotKeys[slot]}</kbd> 활성화` : `${STAT_INFO[sk.stat].name} ${need}pt 더 필요`}</div>
      <p>${SKILL_DESC[id]}</p>
    </div>`;
  }).join('');

  const cb = deriveCombat(s);
  const pct = (v) => `${v >= 1 ? '+' : ''}${Math.round((v - 1) * 100)}%`;
  $('#combat-summary').innerHTML = `
    <div class="kv"><span>펀치/잡기 데미지</span><b>${pct(cb.punchMul * cb.attackMul)}</b></div>
    <div class="kv"><span>킥 데미지</span><b>${pct(cb.kickMul * cb.attackMul)}</b></div>
    <div class="kv"><span>특수기 파워</span><b>${pct(cb.specialMul * cb.attackMul)}</b></div>
    <div class="kv"><span>이동 속도</span><b>${pct(cb.walkSpeed / 0.05)}</b></div>
    <div class="kv"><span>경직 프레임</span><b>${Math.round((cb.frameMul - 1) * 100)}%</b></div>
    <div class="kv"><span>받는 데미지</span><b>${Math.round((cb.damageTaken - 1) * 100)}%</b></div>
    <div class="kv"><span>점프력</span><b>${pct(cb.jumpVel / 0.2)}</b></div>
    <div class="kv"><span>밀림 저항</span><b>${Math.round(cb.pushResist * 100)}%</b></div>`;

  $('#custom-name-row').style.display = c.mode === 'local1' ? 'none' : '';
  if (THREE_OK && state.customPreview) {
    clearTimeout(previewTimer);
    const apply = () => state.customPreview.setProfile({ stats: { ...s }, color: c.color });
    if (immediate) apply(); else previewTimer = setTimeout(apply, 40);
  }
}

const SKILL_DESC = {
  crushing: '시전은 느리지만 상대 가드를 파괴하는 묵직한 펀치. (가드 붕괴 + 다운)',
  earthquake: '지면을 차올려 넓은 하단 충격파를 발사. 앉아 가드로만 막을 수 있음.',
  phantom: '무적 상태로 상대를 통과해 뒤로 돌아가는 기습 대시.',
  iron: '슈퍼아머 자세. 공격을 경직 없이 받아낸 뒤 즉시 반격. (잡기에는 무력)',
  wave: '전방으로 에너지 투사체를 날려 원거리를 견제. 공격 스탯에 비례해 강화.',
};

function confirmCustom() {
  play('ui');
  const c = state.custom;
  const d = store.getData();
  const name = store.sanitizeName($('#custom-name').value) || (c.mode === 'local2' ? 'Player 2' : 'Player');
  if (statSum(c.stats) < STAT_TOTAL) {
    if (!confirm(`포인트가 ${STAT_TOTAL - statSum(c.stats)}pt 남았습니다. 그대로 진행할까요?`)) return;
  }
  if (c.mode === 'edit') {
    d.profile.nickname = name;
    d.presets[c.slot] = { ...d.presets[c.slot], stats: sanitizeStats(c.stats), color: c.color };
    d.activePreset = c.slot;
    store.save();
    toast('저장되었습니다');
    state.history = [];
    show('lobby', { push: false });
    return;
  }
  const profile = { name: c.mode === 'local1' ? (d.profile.nickname || 'Player 1') : name, stats: sanitizeStats(c.stats), color: c.color };
  if (c.mode === 'local1') {
    state.local.p1 = profile;
    openCustom('local2');
  } else {
    state.local.p2 = profile;
    startLocal();
  }
}

function savePreset() {
  play('ui');
  const c = state.custom;
  const d = store.getData();
  const cur = d.presets[c.slot];
  const name = prompt('프리셋 이름 (최대 12자)', cur.name);
  if (name === null) return;
  d.presets[c.slot] = { name: store.sanitizeName(name) || cur.name, stats: sanitizeStats(c.stats), color: c.color };
  if (c.mode === 'edit') d.activePreset = c.slot;
  store.save();
  renderPresetTabs();
  toast(`프리셋 ${c.slot + 1}에 저장했습니다`);
}

// ── 대전 공통 ────────────────────────────────────────────────
function useTouch() {
  const s = store.getData().settings.showTouch;
  return s === 'on' || (s === 'auto' && isTouchDevice());
}

function ensureBattleScene() {
  if (!state.battleScene) state.battleScene = new BattleScene($('#battle-canvas'));
  return state.battleScene;
}

function enterBattleView(pausable) {
  for (const s of $$('.screen')) s.classList.remove('active');
  state.screen = 'battle';
  document.body.classList.add('in-battle');
  $('#pause-btn').classList.remove('hidden');
  $('#pause-btn').dataset.pausable = pausable ? '1' : '0';
  if (state.lobbyPreview) state.lobbyPreview.running = false;
  if (state.customPreview) state.customPreview.running = false;
}

function leaveBattleView() {
  document.body.classList.remove('in-battle');
  $('#pause-btn').classList.add('hidden');
  if (state.battle) { state.battle.stop(); state.battle = null; }
  state.touch = null;
}

function makeSoloController(withTouch) {
  const kb = new KeyboardController(LAYOUTS.solo);
  if (!withTouch) return kb;
  const tp = new TouchController($('#touchpad'), store.getData().settings.touchOpacity);
  state.touch = tp;
  return new MergedController([kb, tp]);
}

function runBattle(cfg) {
  if (!THREE_OK) { toast('3D 렌더러를 불러오지 못했습니다'); return; }
  unlockAudio();
  leaveBattleView();
  state.lastBattle = cfg;
  const scene = ensureBattleScene();
  enterBattleView(cfg.pausable);
  scene.resize();
  // 컨트롤러는 이전 대전 정리 후 생성 (터치패드 DOM 공유)
  const controllers = cfg.controllers();
  const battle = new Battle({
    scene,
    hud: $('#hud'),
    profiles: cfg.profiles,
    controllers,
    online: cfg.online || null,
    localSide: cfg.localSide ?? 0,
    localPlayers: cfg.localPlayers || 1,
    guides: cfg.guides || null,
    skillKeys: cfg.skillKeys,
    pausable: cfg.pausable,
    onPauseToggle: (p) => {
      if (p) show('pause', { push: false });
      else { $('#screen-pause').classList.remove('active'); state.screen = 'battle'; }
    },
    onEnd: (res) => cfg.onEnd(res),
  });
  state.battle = battle;
  $('#hud').classList.toggle('touch', !!state.touch);
  if (state.touch) {
    const me = battle.m.fighters[cfg.localSide ?? 0];
    state.touch.setSkills(me.c.skills, Object.fromEntries(Object.entries(SKILLS).map(([k, v]) => [k, v.name])));
    const tick = () => {
      if (state.battle !== battle || !state.touch) return;
      state.touch.updateCooldowns(battle.m.fighters[cfg.localSide ?? 0], SKILLS);
      requestAnimationFrame(tick);
    };
    tick();
  }
}

function showResult(title, detailHtml, again) {
  leaveBattleView();
  $('#result-title').textContent = title;
  $('#result-detail').innerHTML = detailHtml;
  $('#result-again').onclick = () => { play('ui'); $('#screen-result').classList.remove('active'); again(); };
  $('#result-lobby').onclick = () => { play('ui'); state.history = []; leaveOnlineLobby(); show('lobby', { push: false }); };
  for (const s of $$('.screen')) s.classList.toggle('active', s.id === 'screen-result');
  state.screen = 'result';
}

function resultTable(res) {
  const rounds = res.rounds.map((r, i) => `<span class="rd-${r.winner}">R${i + 1}: ${r.winner >= 0 ? res.names[r.winner] : '무승부'} ${r.reason === 'time' ? '(TIME)' : r.reason === 'ko' ? '(KO)' : ''}</span>`).join('');
  return `<div class="score">${escapeHtml(res.names[0])} <b>${res.wins[0]} : ${res.wins[1]}</b> ${escapeHtml(res.names[1])}</div>
    <div class="rounds">${rounds}</div>
    <div class="kv"><span>적중 / 가드</span><b>${res.stats[0].hits}/${res.stats[0].blocks} · ${res.stats[1].hits}/${res.stats[1].blocks}</b></div>
    <div class="kv"><span>총 데미지</span><b>${res.stats[0].damage} · ${res.stats[1].damage}</b></div>`;
}

// ── 로컬 2인 대전 ───────────────────────────────────────────
function startLocal() {
  const keys = store.getData().settings.keys2p;
  const l1 = LAYOUTS.p1, l2 = layout2p(keys);
  const p1 = state.local.p1, p2 = state.local.p2;
  const go = () => runBattle({
    profiles: [p1, p2],
    controllers: () => [new KeyboardController(l1), new KeyboardController(l2)],
    guides: [l1, l2],
    localPlayers: 2,
    skillKeys: [['R', 'T', 'Y'], [keyLabel(keys.s1), keyLabel(keys.s2), keyLabel(keys.s3)]],
    pausable: true,
    onEnd: (res) => {
      store.recordLocal(res.winner);
      const title = res.winner >= 0 ? `${res.names[res.winner]} (${res.winner ? '2P' : '1P'}) 승리!` : '무승부';
      const rec = store.getData().records.local;
      showResult(title, resultTable(res) + `<p class="muted">로컬 누적: 1P ${rec.p1Wins}승 · 2P ${rec.p2Wins}승 (${rec.matches}경기)</p>`, go);
    },
  });
  go();
}

// ── AI 대전 ──────────────────────────────────────────────────
const BOT_BUILDS = {
  upper:   { upper: 45, lower: 15, agility: 10, defense: 15, attack: 15 },
  agility: { upper: 15, lower: 15, agility: 40, defense: 10, attack: 20 },
  defense: { upper: 20, lower: 20, agility: 5,  defense: 40, attack: 15 },
  attack:  { upper: 15, lower: 10, agility: 20, defense: 15, attack: 40 },
  lower:   { upper: 10, lower: 40, agility: 25, defense: 10, attack: 15 },
};
// 플레이어 주력 스탯 → 상성 빌드
const COUNTER_BUILD = {
  upper:   { upper: 0,  lower: 30, agility: 35, defense: 0,  attack: 35 },
  agility: { upper: 35, lower: 25, agility: 0,  defense: 40, attack: 0 },
  defense: { upper: 40, lower: 0,  agility: 25, defense: 0,  attack: 35 },
  lower:   { upper: 30, lower: 0,  agility: 35, defense: 0,  attack: 35 },
  attack:  { upper: 30, lower: 0,  agility: 35, defense: 35, attack: 0 },
};

function botStats(kind, playerStats) {
  if (kind === 'counter') return { ...COUNTER_BUILD[dominantStat(playerStats)] };
  if (kind === 'random') {
    const s = { upper: 0, lower: 0, agility: 0, defense: 0, attack: 0 };
    for (let i = 0; i < 20; i++) s[STAT_KEYS[Math.floor(Math.random() * 5)]] += 5;
    return s;
  }
  return { ...BOT_BUILDS[kind] };
}

function renderAi() {
  const r = store.getData().records.ai;
  for (const el of $$('[data-clear]')) {
    const n = r[el.dataset.clear];
    el.textContent = n ? `클리어 ${n}회` : '미클리어';
    el.classList.toggle('on', n > 0);
  }
}

function startAi(diff) {
  unlockAudio();
  const me = store.myProfile();
  const kind = $('#ai-build').value;
  const go = () => {
    const bot = { name: `BOT·${DIFFICULTY[diff].label}`, stats: botStats(kind, me.stats), color: '#9aa7b8' };
    runBattle({
      profiles: [me, bot],
      controllers: () => [makeSoloController(useTouch()), new SmartBot(1, diff, (Date.now() & 0xffff) + 1)],
      skillKeys: [useTouch() ? ['S1', 'S2', 'S3'] : ['U', 'I', 'O'], ['', '', '']],
      pausable: true,
      onEnd: (res) => {
        const won = res.winner === 0;
        store.recordAi(diff, won);
        showResult(won ? `${DIFFICULTY[diff].label} 클리어!` : res.winner === 1 ? '패배…' : '무승부', resultTable(res), go);
      },
    });
  };
  go();
}

// ── 온라인 ───────────────────────────────────────────────────
function renderOnline() {
  $('#my-rating').textContent = store.getData().records.online.rating;
}

function setOnlineStatus(text, { cancel = false, code = null } = {}) {
  $('#online-status').textContent = text;
  $('#online-cancel').classList.toggle('hidden', !cancel);
  const rd = $('#room-display');
  rd.classList.toggle('hidden', !code);
  if (code) rd.innerHTML = `룸 코드 <b>${code}</b><small>친구에게 코드를 알려주세요</small>`;
}

async function ensureNet() {
  if (state.net && state.net.connected) return state.net;
  const net = new NetClient();
  const d = store.getData();
  setOnlineStatus('서버 연결 중…');
  try {
    await net.connect(NetClient.defaultUrl(d.settings.serverUrl), { profile: store.myProfile(), rating: d.records.online.rating });
  } catch {
    setOnlineStatus('서버에 연결할 수 없습니다. (npm start 로 서버를 실행하거나 환경설정에서 서버 주소를 지정하세요)');
    return null;
  }
  state.net = net;
  net.on('close', () => {
    if (state.net === net) state.net = null;
    if (state.online && state.battle) {
      // 대전 중 서버 끊김
      const o = state.online;
      state.online = null;
      showResult('연결 끊김', '<p class="muted">서버와의 연결이 끊어졌습니다. 이 경기는 기록되지 않습니다.</p>', () => show('online'));
      void o;
    } else if (state.screen === 'online') setOnlineStatus('서버 연결이 끊어졌습니다.');
  });
  net.on('queueStatus', (m) => setOnlineStatus(`상대 찾는 중… ${m.secs}초 (대기 ${m.waiting}명 · 접속 ${m.online}명)`, { cancel: true }));
  net.on('roomCreated', (m) => setOnlineStatus('친구의 참가를 기다리는 중…', { cancel: true, code: m.code }));
  net.on('error', (m) => { toast(m.msg); setOnlineStatus(m.msg); });
  net.on('match', (m) => startOnlineMatch(net, m));
  return net;
}

async function quickMatch() {
  play('ui');
  const net = await ensureNet();
  if (!net) return;
  net.send({ t: 'hello', profile: store.myProfile(), rating: store.getData().records.online.rating });
  net.send({ t: 'queue' });
  state.onlineMode = 'quick';
  setOnlineStatus('상대 찾는 중…', { cancel: true });
}

async function createRoom() {
  play('ui');
  const net = await ensureNet();
  if (!net) return;
  net.send({ t: 'hello', profile: store.myProfile(), rating: store.getData().records.online.rating });
  net.send({ t: 'createRoom' });
  state.onlineMode = 'room';
}

async function joinRoom() {
  play('ui');
  const code = $('#room-code').value.trim().toUpperCase();
  if (code.length < 4) { toast('룸 코드를 입력하세요'); return; }
  const net = await ensureNet();
  if (!net) return;
  net.send({ t: 'hello', profile: store.myProfile(), rating: store.getData().records.online.rating });
  net.send({ t: 'joinRoom', code });
  state.onlineMode = 'room';
  setOnlineStatus(`룸 ${code} 참가 중…`);
}

function cancelOnline() {
  play('ui');
  state.net?.send({ t: 'cancel' });
  setOnlineStatus('취소했습니다.');
}

function leaveOnlineLobby() {
  if (state.net && !state.battle) state.net.send({ t: 'cancel' });
}

function startOnlineMatch(net, msg) {
  const side = msg.side;
  const meP = { name: msg.me.name, stats: msg.me.stats, color: msg.me.color };
  const oppP = { name: msg.opp.name, stats: msg.opp.stats, color: msg.opp.color };
  const profiles = side === 0 ? [meP, oppP] : [oppP, meP];
  const session = new LockstepSession(net, side, 4);
  const controllers = () => {
    const ctrl = makeSoloController(useTouch());
    return side === 0 ? [ctrl, null] : [null, ctrl];
  };
  const oppRating = msg.opp.rating || 1000;
  let finished = false;
  state.online = { session, side, oppRating };
  const finish = (won, title, extra = '') => {
    if (finished) return;
    finished = true;
    const before = store.getData().records.online.rating;
    store.recordOnline(won, oppRating);
    const after = store.getData().records.online.rating;
    net.send({ t: 'leave' });
    state.online = null;
    const again = () => {
      show('online', { push: false });
      if (state.onlineMode === 'quick') quickMatch();
    };
    showResult(title, extra + `<p class="rating">레이팅 ${before} → <b>${after}</b> (${after - before >= 0 ? '+' : ''}${after - before})</p>`, again);
  };
  net.on('oppLeft', () => {
    if (state.battle && !finished) finish(true, '상대가 나갔습니다 — 승리', '<p class="muted">상대의 연결이 끊어져 부전승 처리되었습니다.</p>');
  });
  toast(`매칭 성공! vs ${msg.opp.name} (${oppRating})`);
  runBattle({
    profiles,
    controllers,
    online: session,
    localSide: side,
    skillKeys: side === 0 ? [useTouch() ? ['S1', 'S2', 'S3'] : ['U', 'I', 'O'], ['', '', '']] : [['', '', ''], useTouch() ? ['S1', 'S2', 'S3'] : ['U', 'I', 'O']],
    pausable: false,
    onEnd: (res) => {
      const won = res.winner === side;
      finish(won, won ? '승리!' : res.winner === -1 ? '무승부' : '패배', resultTable(res));
    },
  });
  state.onlineForfeit = () => finish(false, '기권패');
}

// ── 일시정지 ────────────────────────────────────────────────
function togglePause() {
  const b = state.battle;
  if (!b) return;
  if (state.online) {
    // 온라인은 멈출 수 없음 → 기권 확인
    if (confirm('대전에서 나가면 패배로 기록됩니다. 나갈까요?')) state.onlineForfeit?.();
    return;
  }
  b.setPaused(!b.paused);
}

function quitBattle() {
  play('ui');
  $('#screen-pause').classList.remove('active');
  leaveBattleView();
  state.history = [];
  show('lobby', { push: false });
}

// ── 전적 / 설정 / 조작법 ─────────────────────────────────────
function renderRecords() {
  const r = store.getData().records;
  const o = r.online;
  const rate = o.wins + o.losses ? Math.round((o.wins / (o.wins + o.losses)) * 100) : 0;
  $('#records').innerHTML = `
    <div class="panel"><h3>온라인 멀티</h3>
      <div class="big">${o.wins}승 ${o.losses}패 <small>승률 ${rate}%</small></div>
      <div class="kv"><span>레이팅</span><b>${o.rating}</b></div>
      <div class="kv"><span>현재 연승</span><b>${o.streak}</b></div>
      <div class="kv"><span>최고 연승</span><b>${o.bestStreak}</b></div></div>
    <div class="panel"><h3>로컬 1v1</h3>
      <div class="big">${r.local.matches}경기</div>
      <div class="kv"><span>1P 승리</span><b>${r.local.p1Wins}</b></div>
      <div class="kv"><span>2P 승리</span><b>${r.local.p2Wins}</b></div></div>
    <div class="panel"><h3>AI 대전 클리어</h3>
      <div class="big">${r.ai.played}전</div>
      ${Object.keys(DIFFICULTY).map((k) => `<div class="kv"><span>${DIFFICULTY[k].label}</span><b>${r.ai[k] ? `${r.ai[k]}회 클리어` : '-'}</b></div>`).join('')}</div>`;
}

const KEY_ACTIONS = [
  ['up', '점프'], ['down', '하단 가드'], ['left', '왼쪽'], ['right', '오른쪽'],
  ['punch', '펀치'], ['kick', '킥'], ['grab', '잡기'], ['s1', '스킬 1'], ['s2', '스킬 2'], ['s3', '스킬 3'],
];

function renderSettings() {
  const s = store.getData().settings;
  $('#set-volume').value = Math.round(s.volume * 100);
  $('#set-volume-v').textContent = `${Math.round(s.volume * 100)}%`;
  $('#set-opacity').value = Math.round(s.touchOpacity * 100);
  $('#set-opacity-v').textContent = `${Math.round(s.touchOpacity * 100)}%`;
  $('#set-touch').value = s.showTouch;
  $('#set-server').value = s.serverUrl;
  $('#keymap').innerHTML = KEY_ACTIONS.map(([a, label]) => `<div class="keyrow"><span>${label}</span><button class="btn small key" data-action="${a}">${keyLabel(s.keys2p[a])}</button></div>`).join('');
  for (const b of $$('#keymap .key')) {
    b.addEventListener('click', () => {
      b.textContent = '키 입력…';
      b.classList.add('wait');
      const onKey = (e) => {
        e.preventDefault();
        window.removeEventListener('keydown', onKey, true);
        if (e.code !== 'Escape') {
          s.keys2p[b.dataset.action] = e.code;
          store.save();
        }
        renderSettings();
      };
      window.addEventListener('keydown', onKey, true);
    });
  }
}

function bindSettings() {
  const s = () => store.getData().settings;
  $('#set-volume').addEventListener('input', (e) => { s().volume = e.target.value / 100; setVolume(s().volume); $('#set-volume-v').textContent = `${e.target.value}%`; store.save(); });
  $('#set-volume').addEventListener('change', () => play('ui'));
  $('#set-opacity').addEventListener('input', (e) => { s().touchOpacity = e.target.value / 100; $('#set-opacity-v').textContent = `${e.target.value}%`; store.save(); });
  $('#set-touch').addEventListener('change', (e) => { s().showTouch = e.target.value; store.save(); });
  $('#set-server').addEventListener('change', (e) => { s().serverUrl = e.target.value.trim(); store.save(); state.net?.close(); state.net = null; });
  $('#keys-reset').addEventListener('click', () => { s().keys2p = { ...DEFAULT_KEYS_2P }; store.save(); renderSettings(); });
  $('#reset-data').addEventListener('click', () => {
    if (!confirm('닉네임, 프리셋, 전적, 설정이 모두 삭제됩니다. 계속할까요?')) return;
    localStorage.removeItem('statchanger.save.v1');
    location.reload();
  });
}

function renderHowto() {
  const keys = store.getData().settings.keys2p;
  const k2 = (a) => keyLabel(keys[a]);
  $('#howto').innerHTML = `
    <div class="panel"><h3>싱글 / 온라인 (PC)</h3>
      <table><tr><td>이동 / 점프 / 하단가드</td><td><kbd>A</kbd><kbd>D</kbd> / <kbd>W</kbd> / <kbd>S</kbd></td></tr>
      <tr><td>대시 / 백대시</td><td><kbd>Shift</kbd>+<kbd>A</kbd>/<kbd>D</kbd> 또는 연타</td></tr>
      <tr><td>펀치 / 킥 / 잡기</td><td><kbd>J</kbd> <kbd>K</kbd> <kbd>L</kbd></td></tr>
      <tr><td>특수기</td><td><kbd>U</kbd> <kbd>I</kbd> <kbd>O</kbd></td></tr>
      <tr><td>일시정지</td><td><kbd>Esc</kbd></td></tr></table></div>
    <div class="panel"><h3>로컬 2인 대전</h3>
      <table><tr><th></th><th>1P</th><th>2P</th></tr>
      <tr><td>이동/점프/가드</td><td><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></td><td><kbd>${k2('up')}</kbd><kbd>${k2('left')}</kbd><kbd>${k2('down')}</kbd><kbd>${k2('right')}</kbd></td></tr>
      <tr><td>대시/백대시</td><td><kbd>A</kbd>/<kbd>D</kbd> 연타</td><td><kbd>${k2('left')}</kbd>/<kbd>${k2('right')}</kbd> 연타</td></tr>
      <tr><td>펀치/킥/잡기</td><td><kbd>F</kbd><kbd>G</kbd><kbd>H</kbd></td><td><kbd>${k2('punch')}</kbd><kbd>${k2('kick')}</kbd><kbd>${k2('grab')}</kbd> (<kbd>I</kbd><kbd>O</kbd><kbd>P</kbd>)</td></tr>
      <tr><td>특수기</td><td><kbd>R</kbd><kbd>T</kbd><kbd>Y</kbd></td><td><kbd>${k2('s1')}</kbd><kbd>${k2('s2')}</kbd><kbd>${k2('s3')}</kbd> (<kbd>K</kbd><kbd>L</kbd><kbd>;</kbd>)</td></tr></table></div>
    <div class="panel"><h3>모바일 / 태블릿</h3>
      <p>좌측 가상 스틱: 8방향 이동·점프·가드, 빠르게 스와이프하면 대시.<br>우측 버튼: P(펀치) K(킥) G(잡기) + 해금 스킬 (쿨타임 표시)</p></div>
    <div class="panel"><h3>전투 시스템</h3>
      <ul>
        <li><b>서서 가드</b>(상대 반대 방향 입력): 상단·중단 방어 / <b>앉아 가드</b>(아래 입력): 하단·중단 방어</li>
        <li>선 펀치는 상단 공격 — 앉은 상대에게는 빗나갑니다. 앉아 킥은 하단, 점프 공격은 중단(앉아 가드 불가).</li>
        <li><b>잡기</b>는 가드 불가. 잡힌 직후 잡기 버튼으로 풀 수 있습니다.</li>
        <li>공격 적중 시 펀치 → 킥 → 스킬로 <b>캔슬 콤보</b>가 가능합니다.</li>
        <li>3판 2선승제, 라운드당 99초. 시간 종료 시 남은 체력 비율이 높은 쪽이 승리.</li>
        <li>스탯 35pt 이상 투자 시 전용 특수기가 해금됩니다.</li>
      </ul></div>`;
}

// ── 초기화 ───────────────────────────────────────────────────
function bindUi() {
  for (const b of $$('[data-back]')) b.addEventListener('click', back);
  for (const b of $$('[data-go]')) {
    b.addEventListener('click', () => {
      play('ui');
      unlockAudio();
      const go = b.dataset.go;
      if (go === 'custom') openCustom('edit');
      else if (go === 'local') { state.local = { p1: null, p2: null }; openCustom('local1'); }
      else show(go);
    });
  }
  $('#first-name-ok').addEventListener('click', () => {
    const n = store.sanitizeName($('#first-name').value);
    if (!n) { toast('닉네임을 입력하세요'); return; }
    store.getData().profile.nickname = n;
    store.save();
    unlockAudio();
    show('lobby', { push: false });
  });
  $('#first-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#first-name-ok').click(); });
  $('#custom-confirm').addEventListener('click', confirmCustom);
  $('#custom-save').addEventListener('click', savePreset);
  $('#stat-reset').addEventListener('click', () => { for (const k of STAT_KEYS) state.custom.stats[k] = 0; refreshCustom(); });
  $('#stat-even').addEventListener('click', () => { for (const k of STAT_KEYS) state.custom.stats[k] = 20; refreshCustom(); });
  $('#stat-random').addEventListener('click', () => {
    const s = { upper: 0, lower: 0, agility: 0, defense: 0, attack: 0 };
    for (let i = 0; i < 20; i++) s[STAT_KEYS[Math.floor(Math.random() * 5)]] += 5;
    state.custom.stats = s;
    refreshCustom();
  });
  for (const c of $$('[data-diff]')) c.addEventListener('click', () => { play('ui'); startAi(c.dataset.diff); });
  $('#quick-match').addEventListener('click', quickMatch);
  $('#create-room').addEventListener('click', createRoom);
  $('#join-room').addEventListener('click', joinRoom);
  $('#room-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
  $('#online-cancel').addEventListener('click', cancelOnline);
  $('#pause-btn').addEventListener('click', togglePause);
  $('#pause-resume').addEventListener('click', () => state.battle?.setPaused(false));
  $('#pause-quit').addEventListener('click', quitBattle);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (state.battle && (state.screen === 'battle' || state.screen === 'pause')) { e.preventDefault(); togglePause(); }
      else if (!['lobby', 'boot', 'name', 'result'].includes(state.screen) && !document.querySelector('.key.wait')) back();
    }
  });
  bindSettings();
}

async function boot() {
  attachKeyboard();
  bindUi();
  const d = store.load();
  setVolume(d.settings.volume);
  try {
    ({ BattleScene, PreviewScene } = await import('./renderer.js'));
    ({ Battle } = await import('./battle.js'));
  } catch (e) {
    console.error(e);
    THREE_OK = false;
    $('.boot-msg').textContent = '3D 엔진을 불러오지 못했습니다. npm install 후 npm start 로 실행해 주세요.';
    return;
  }
  if (!d.profile.nickname) show('name', { push: false });
  else show('lobby', { push: false });
  // 개발용 핸들
  window.__statchanger = { state, store };
}

boot();
