// WebAudio 합성 효과음 (외부 에셋 없음)
let ctx = null;
let master = null;
let volume = 0.6;

function ensure() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function setVolume(v) {
  volume = Math.max(0, Math.min(1, v));
  if (master) master.gain.value = volume;
}

export function unlockAudio() { ensure(); }

function noise(dur) {
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  return src;
}

function tone({ type = 'sine', f0 = 440, f1 = f0, dur = 0.15, gain = 0.3, delay = 0 }) {
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function thump(gain, freq, dur, filterF = 1200) {
  const n = noise(dur);
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = filterF;
  const g = ctx.createGain();
  g.gain.value = gain;
  n.connect(f).connect(g).connect(master);
  n.start();
  tone({ type: 'sine', f0: freq, f1: freq * 0.4, dur: dur * 1.2, gain: gain * 0.9 });
}

export function play(name, power = 1) {
  if (!ensure() || volume <= 0) return;
  switch (name) {
    case 'hit': thump(0.35 + power * 0.25, 140 + 40 / power, 0.12 + power * 0.06, 1800); break;
    case 'heavy': thump(0.7, 90, 0.3, 900); tone({ type: 'square', f0: 220, f1: 60, dur: 0.25, gain: 0.08 }); break;
    case 'block': tone({ type: 'triangle', f0: 900, f1: 500, dur: 0.08, gain: 0.18 }); thump(0.15, 300, 0.05, 3000); break;
    case 'whoosh': { const n = noise(0.12); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500; const g = ctx.createGain(); g.gain.value = 0.12; n.connect(f).connect(g).connect(master); n.start(); break; }
    case 'wave': tone({ type: 'sawtooth', f0: 300, f1: 1200, dur: 0.25, gain: 0.08 }); tone({ type: 'sine', f0: 600, f1: 200, dur: 0.35, gain: 0.15 }); break;
    case 'quake': thump(0.8, 60, 0.45, 500); break;
    case 'phantom': tone({ type: 'sine', f0: 1600, f1: 300, dur: 0.2, gain: 0.12 }); break;
    case 'armor': tone({ type: 'square', f0: 180, f1: 120, dur: 0.3, gain: 0.08 }); tone({ type: 'triangle', f0: 1400, f1: 1300, dur: 0.3, gain: 0.08 }); break;
    case 'guardbreak': tone({ type: 'sawtooth', f0: 500, f1: 80, dur: 0.4, gain: 0.15 }); thump(0.6, 100, 0.25, 2000); break;
    case 'grab': tone({ type: 'triangle', f0: 300, f1: 200, dur: 0.1, gain: 0.15 }); break;
    case 'ko': thump(0.9, 70, 0.6, 600); tone({ type: 'sawtooth', f0: 400, f1: 50, dur: 1.0, gain: 0.1 }); break;
    case 'round': tone({ type: 'square', f0: 660, dur: 0.12, gain: 0.08 }); tone({ type: 'square', f0: 880, dur: 0.2, gain: 0.08, delay: 0.14 }); break;
    case 'fight': tone({ type: 'sawtooth', f0: 440, f1: 880, dur: 0.3, gain: 0.1 }); thump(0.3, 120, 0.2); break;
    case 'ui': tone({ type: 'sine', f0: 1200, f1: 900, dur: 0.05, gain: 0.08 }); break;
    case 'tick': tone({ type: 'sine', f0: 700, dur: 0.04, gain: 0.05 }); break;
    case 'win': [523, 659, 784, 1046].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.25, gain: 0.12, delay: i * 0.12 })); break;
    case 'lose': [392, 330, 262].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.3, gain: 0.12, delay: i * 0.16 })); break;
    default:
  }
}

/** 시뮬레이션 이벤트 → 효과음 */
export function playEvents(events) {
  for (const e of events) {
    switch (e.type) {
      case 'hit': play(e.power > 90 ? 'heavy' : 'hit', Math.min(2, e.power / 60)); break;
      case 'block': play('block'); break;
      case 'guardbreak': play('guardbreak'); break;
      case 'armor': play('armor'); break;
      case 'throw': play('heavy'); break;
      case 'grab': case 'tech': play('grab'); break;
      case 'waveFire': play('wave'); break;
      case 'quakeFire': play('quake'); break;
      case 'phantom': play('phantom'); break;
      case 'jump': play('whoosh'); break;
      case 'ko': play('ko'); break;
      case 'roundStart': play('round'); break;
      case 'fight': play('fight'); break;
      default:
    }
  }
}
