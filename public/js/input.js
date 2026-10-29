// 키보드 / 가상 터치패드 입력 → 시뮬레이션 버튼 비트
import { BTN } from './core/sim.js';

const down = new Set();
// 폴링 전에 눌렀다 뗀 키도 최소 한 프레임은 입력되도록 지연 해제
const seen = new Set();
const pendingUp = new Set();
let attached = false;

export function attachKeyboard() {
  if (attached) return;
  attached = true;
  window.addEventListener('keydown', (e) => {
    if (isTyping(e)) return;
    if (!down.has(e.code)) seen.delete(e.code);
    down.add(e.code);
    pendingUp.delete(e.code);
    if (gameKeys.has(e.code) && activeCount > 0) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => {
    if (seen.has(e.code) || !gameKeys.has(e.code) || activeCount === 0) down.delete(e.code);
    else pendingUp.add(e.code);
  });
  window.addEventListener('blur', () => { down.clear(); pendingUp.clear(); });
}

function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}

const gameKeys = new Set();
let activeCount = 0;

/** 입력 매핑: 각 액션에 키 코드 배열 */
export const LAYOUTS = {
  solo: {
    up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'],
    dash: ['ShiftLeft', 'ShiftRight'],
    punch: ['KeyJ'], kick: ['KeyK'], grab: ['KeyL'],
    s1: ['KeyU'], s2: ['KeyI'], s3: ['KeyO'],
  },
  p1: {
    up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'],
    dash: [],
    punch: ['KeyF'], kick: ['KeyG'], grab: ['KeyH'],
    s1: ['KeyR'], s2: ['KeyT'], s3: ['KeyY'],
  },
};

/** 2P 배치: 사용자 설정 + 텐키리스 대체키 */
export function layout2p(keys) {
  return {
    up: [keys.up], down: [keys.down], left: [keys.left], right: [keys.right],
    dash: [],
    punch: uniq([keys.punch, 'KeyI']), kick: uniq([keys.kick, 'KeyO']), grab: uniq([keys.grab, 'KeyP']),
    s1: uniq([keys.s1, 'KeyK']), s2: uniq([keys.s2, 'KeyL']), s3: uniq([keys.s3, 'Semicolon']),
  };
}
const uniq = (a) => [...new Set(a.filter(Boolean))];

const ACTION_BITS = {
  up: BTN.UP, down: BTN.DOWN, left: BTN.LEFT, right: BTN.RIGHT, dash: BTN.DASH,
  punch: BTN.PUNCH, kick: BTN.KICK, grab: BTN.GRAB, s1: BTN.S1, s2: BTN.S2, s3: BTN.S3,
};

export class KeyboardController {
  constructor(layout) {
    this.layout = layout;
    for (const codes of Object.values(layout)) codes.forEach((c) => gameKeys.add(c));
    activeCount++;
  }
  poll() {
    let bits = 0;
    for (const [action, codes] of Object.entries(this.layout)) {
      for (const c of codes) {
        if (!down.has(c)) continue;
        bits |= ACTION_BITS[action];
        seen.add(c);
        if (pendingUp.has(c)) { pendingUp.delete(c); down.delete(c); }
      }
    }
    // 좌우 동시 입력은 무효
    if ((bits & BTN.LEFT) && (bits & BTN.RIGHT)) bits &= ~(BTN.LEFT | BTN.RIGHT);
    return bits;
  }
  dispose() { activeCount = Math.max(0, activeCount - 1); }
}

export function keyLabel(code) {
  if (!code) return '';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'N' + code.slice(6);
  return { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Semicolon: ';', ShiftLeft: 'Shift', ShiftRight: 'Shift', Space: 'Space', Comma: ',', Period: '.', Slash: '/' }[code] || code;
}

export function isTouchDevice() {
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

// ── 가상 터치패드 ───────────────────────────────────────────
export class TouchController {
  constructor(root, opacity = 0.55) {
    this.bits = 0;
    this.stick = 0;
    this.buttons = 0;
    this.latch = 0;
    this.dashPulse = 0;
    this.root = root;
    root.innerHTML = `
      <div class="tp-stick" data-role="stick"><div class="tp-knob"></div></div>
      <div class="tp-buttons">
        <button class="tp-btn tp-s" data-bit="${BTN.S1}" data-slot="0"><span class="cd"></span><b>S1</b></button>
        <button class="tp-btn tp-s" data-bit="${BTN.S2}" data-slot="1"><span class="cd"></span><b>S2</b></button>
        <button class="tp-btn tp-s" data-bit="${BTN.S3}" data-slot="2"><span class="cd"></span><b>S3</b></button>
        <button class="tp-btn" data-bit="${BTN.PUNCH}"><b>P</b></button>
        <button class="tp-btn" data-bit="${BTN.KICK}"><b>K</b></button>
        <button class="tp-btn" data-bit="${BTN.GRAB}"><b>G</b></button>
      </div>`;
    root.style.setProperty('--tp-opacity', opacity);
    root.classList.add('show');
    this.stickEl = root.querySelector('[data-role=stick]');
    this.knob = root.querySelector('.tp-knob');
    this.bindStick();
    this.bindButtons();
  }

  bindStick() {
    let id = null, cx = 0, cy = 0, lastX = 0, lastT = 0;
    const R = 55;
    const update = (x, y) => {
      let dx = x - cx, dy = y - cy;
      const len = Math.hypot(dx, dy);
      if (len > R) { dx *= R / len; dy *= R / len; }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      let b = 0;
      const dead = 16;
      if (dx < -dead) b |= BTN.LEFT;
      if (dx > dead) b |= BTN.RIGHT;
      if (dy < -dead * 1.6) b |= BTN.UP;
      if (dy > dead * 1.6) b |= BTN.DOWN;
      // 빠른 스와이프 → 대시
      const now = performance.now();
      const vx = (x - lastX) / Math.max(1, now - lastT);
      if (Math.abs(vx) > 1.4 && Math.abs(dx) > R * 0.6) this.dashPulse = 6;
      lastX = x; lastT = now;
      this.stick = b;
    };
    const el = this.stickEl;
    el.addEventListener('pointerdown', (e) => {
      id = e.pointerId;
      el.setPointerCapture(id);
      const r = el.getBoundingClientRect();
      cx = r.left + r.width / 2; cy = r.top + r.height / 2;
      lastX = e.clientX; lastT = performance.now();
      update(e.clientX, e.clientY);
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) update(e.clientX, e.clientY); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null; this.stick = 0;
      this.knob.style.transform = '';
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  bindButtons() {
    for (const btn of this.root.querySelectorAll('.tp-btn')) {
      const bit = Number(btn.dataset.bit);
      const on = (e) => { e.preventDefault(); this.buttons |= bit; this.latch |= bit; btn.classList.add('on'); };
      const off = () => { this.buttons &= ~bit; btn.classList.remove('on'); };
      btn.addEventListener('pointerdown', on);
      btn.addEventListener('pointerup', off);
      btn.addEventListener('pointerleave', off);
      btn.addEventListener('pointercancel', off);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  /** 스킬 버튼 라벨/쿨타임 갱신 */
  setSkills(skills, names) {
    this.root.querySelectorAll('.tp-s').forEach((b, i) => {
      const sk = skills[i];
      b.style.visibility = sk ? '' : 'hidden';
      b.querySelector('b').textContent = sk ? names[sk] : '';
    });
  }

  updateCooldowns(fighter, skillDefs) {
    this.root.querySelectorAll('.tp-s').forEach((b, i) => {
      const sk = fighter.c.skills[i];
      if (!sk) return;
      const r = fighter.cooldowns[sk] / skillDefs[sk].cooldown;
      b.querySelector('.cd').style.height = `${Math.max(0, r) * 100}%`;
    });
  }

  poll() {
    let b = this.stick | this.buttons | this.latch;
    this.latch = 0;
    if (this.dashPulse > 0) { this.dashPulse--; b |= BTN.DASH; }
    return b;
  }

  dispose() {
    this.root.classList.remove('show');
    this.root.innerHTML = '';
  }
}

/** 여러 입력원을 OR로 합친다 */
export class MergedController {
  constructor(list) { this.list = list.filter(Boolean); }
  poll() { return this.list.reduce((a, c) => a | c.poll(), 0); }
  dispose() { this.list.forEach((c) => c.dispose && c.dispose()); }
}
