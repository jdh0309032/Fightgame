// LocalStorage 기반 프로필 / 프리셋 / 전적 / 설정 저장
import { DEFAULT_STATS, sanitizeStats } from './core/stats.js';

const KEY = 'statchanger.save.v1';

export const DEFAULT_KEYS_2P = {
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  punch: 'Numpad1', kick: 'Numpad2', grab: 'Numpad3',
  s1: 'Numpad4', s2: 'Numpad5', s3: 'Numpad6',
};

export const BODY_COLORS = ['#e8b48a', '#c98b5e', '#8d5a3b', '#f2d0b5', '#7aa2ff', '#9be37a', '#d58cff', '#ff8f8f'];

function defaultPreset(i) {
  return { name: `프리셋 ${i + 1}`, stats: { ...DEFAULT_STATS }, color: BODY_COLORS[i % BODY_COLORS.length] };
}

function defaults() {
  return {
    version: 1,
    profile: { nickname: '' },
    presets: [0, 1, 2].map(defaultPreset),
    activePreset: 0,
    records: {
      online: { wins: 0, losses: 0, streak: 0, bestStreak: 0, rating: 1000 },
      local: { p1Wins: 0, p2Wins: 0, matches: 0 },
      ai: { normal: 0, hard: 0, nightmare: 0, played: 0 },
    },
    settings: {
      touchOpacity: 0.55,
      volume: 0.6,
      showTouch: 'auto', // auto | on | off
      keys2p: { ...DEFAULT_KEYS_2P },
      serverUrl: '',
    },
  };
}

function merge(base, data) {
  if (!data || typeof data !== 'object') return base;
  for (const k of Object.keys(base)) {
    if (!(k in data)) continue;
    const b = base[k], d = data[k];
    if (Array.isArray(b)) base[k] = Array.isArray(d) ? d : b;
    else if (b && typeof b === 'object') base[k] = merge(b, d);
    else if (typeof d === typeof b) base[k] = d;
  }
  return base;
}

let cache = null;

export function load() {
  if (cache) return cache;
  let data = null;
  try { data = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { data = null; }
  cache = merge(defaults(), data);
  cache.profile.nickname = sanitizeName(cache.profile.nickname);
  cache.presets = [0, 1, 2].map((i) => {
    const p = cache.presets[i] || defaultPreset(i);
    return {
      name: String(p.name || `프리셋 ${i + 1}`).slice(0, 12),
      stats: sanitizeStats(p.stats || DEFAULT_STATS),
      color: BODY_COLORS.includes(p.color) ? p.color : BODY_COLORS[0],
    };
  });
  if (!(cache.activePreset >= 0 && cache.activePreset < 3)) cache.activePreset = 0;
  return cache;
}

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* 저장 불가 환경 무시 */ }
}

export function sanitizeName(n) {
  return String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
}

export function getData() { return load(); }

export function activePreset() {
  const d = load();
  return d.presets[d.activePreset];
}

export function myProfile() {
  const d = load();
  const p = activePreset();
  return { name: d.profile.nickname || 'Player', stats: { ...p.stats }, color: p.color };
}

/** 온라인 결과 반영 (Elo) */
export function recordOnline(won, oppRating = 1000) {
  const r = load().records.online;
  const expected = 1 / (1 + 10 ** ((oppRating - r.rating) / 400));
  r.rating = Math.max(100, Math.round(r.rating + 32 * ((won ? 1 : 0) - expected)));
  if (won) { r.wins++; r.streak++; r.bestStreak = Math.max(r.bestStreak, r.streak); }
  else { r.losses++; r.streak = 0; }
  save();
}

export function recordLocal(winner) {
  const r = load().records.local;
  r.matches++;
  if (winner === 0) r.p1Wins++;
  if (winner === 1) r.p2Wins++;
  save();
}

export function recordAi(difficulty, won) {
  const r = load().records.ai;
  r.played++;
  if (won && difficulty in r) r[difficulty]++;
  save();
}
