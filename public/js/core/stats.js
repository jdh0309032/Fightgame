// 100pt 스탯 시스템: 스탯 → 전투 수치 / 해금 스킬 변환 (순수 함수, 서버·테스트에서도 사용)

export const STAT_KEYS = ['upper', 'lower', 'agility', 'defense', 'attack'];
export const STAT_TOTAL = 100;
export const UNLOCK_THRESHOLD = 35;

export const STAT_INFO = {
  upper:   { name: '상체', en: 'Upper Body', color: '#ff7a45' },
  lower:   { name: '하체', en: 'Lower Body', color: '#ffd23f' },
  agility: { name: '민첩', en: 'Agility',    color: '#3ee6ff' },
  defense: { name: '방어', en: 'Defense',    color: '#9aa7b8' },
  attack:  { name: '공격', en: 'Attack',     color: '#ff3ea5' },
};

export const SKILLS = {
  crushing:   { stat: 'upper',   name: '암쇄권',      en: 'Crushing Strike', cooldown: 360 },
  earthquake: { stat: 'lower',   name: '지진파 킥',   en: 'Earthquake Kick', cooldown: 420 },
  phantom:    { stat: 'agility', name: '순보',        en: 'Phantom Dash',    cooldown: 300 },
  iron:       { stat: 'defense', name: '철벽 카운터', en: 'Iron Counter',    cooldown: 480 },
  wave:       { stat: 'attack',  name: '에너지 파동', en: 'Energy Wave',     cooldown: 300 },
};

export const DEFAULT_STATS = { upper: 20, lower: 20, agility: 20, defense: 20, attack: 20 };

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

/** 임의 입력을 합계 100 이하의 정수 스탯으로 정규화 */
export function sanitizeStats(raw) {
  const s = {};
  let sum = 0;
  for (const k of STAT_KEYS) {
    s[k] = clampInt(raw?.[k], 0, STAT_TOTAL);
    sum += s[k];
  }
  // 초과분은 큰 스탯부터 깎는다
  while (sum > STAT_TOTAL) {
    const k = STAT_KEYS.reduce((a, b) => (s[b] > s[a] ? b : a));
    s[k]--;
    sum--;
  }
  return s;
}

export function statSum(s) {
  return STAT_KEYS.reduce((a, k) => a + (s[k] || 0), 0);
}

/** 슬롯 순서(R/T/Y)에 배치되는 해금 스킬 목록 */
export function unlockedSkills(s) {
  return Object.keys(SKILLS).filter((id) => (s[SKILLS[id].stat] || 0) >= UNLOCK_THRESHOLD);
}

/** 스탯 → 전투 파라미터 */
export function deriveCombat(raw) {
  const s = sanitizeStats(raw);
  const u = s.upper, l = s.lower, a = s.agility, d = s.defense, t = s.attack;
  return {
    stats: s,
    maxHp: 1000,
    punchMul: 1 + u * 0.012,           // 펀치/잡기 데미지
    grabMul: 1 + (u * 0.008 + l * 0.004),
    kickMul: 1 + l * 0.012,
    attackMul: 1 + t * 0.007,          // 모든 공격 기본 배율
    specialMul: 1 + t * 0.012,         // 특수기·투사체 파워
    upperReach: u * 0.006,             // 상체 공격 판정 확대 (월드 단위)
    upperHitboxScale: 1 + u * 0.006,
    walkSpeed: 0.050 + a * 0.0006,     // 프레임당 이동량
    dashSpeed: 0.17 + a * 0.0016,
    jumpVel: 0.20 + l * 0.0011,
    pushResist: Math.min(0.6, l * 0.007),
    frameMul: 1 - Math.min(0.4, a * 0.0045), // 선/후경직 단축
    damageTaken: 1 - Math.min(0.45, d * 0.005),
    blockstunMul: 1 - Math.min(0.45, d * 0.006),
    chipTaken: 1 - Math.min(0.6, d * 0.008),
    skills: unlockedSkills(s),
  };
}

/** 봇 분석용: 가장 투자된 스탯 */
export function dominantStat(raw) {
  const s = sanitizeStats(raw);
  return STAT_KEYS.reduce((a, b) => (s[b] > s[a] ? b : a));
}
