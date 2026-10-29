// 대전 세션: 고정 스텝 루프, 입력 컨트롤러, HUD, 효과음, 렌더 연결
import { createMatch, step, checksum, FPS, ROUND_FRAMES, WINS_NEEDED } from './core/sim.js';
import { SKILLS, STAT_KEYS, STAT_INFO } from './core/stats.js';
import { playEvents, play } from './audio.js';
import { keyLabel } from './input.js';

const DT = 1 / FPS;

export class Battle {
  /**
   * opts: {
   *   scene: BattleScene, hud: HTMLElement, profiles: [p1, p2],
   *   controllers: [ctrl|null, ctrl|null]  (poll() → bits / think(m) for AI)
   *   online: LockstepSession | null, localSide: 0|1 (온라인 시 로컬 입력이 들어갈 쪽)
   *   guides: [layoutLabels|null, layoutLabels|null]  (로컬 2P 조작 가이드)
   *   pausable, onEnd(result), onPauseToggle(paused)
   * }
   */
  constructor(opts) {
    this.o = opts;
    this.scene = opts.scene;
    this.m = createMatch(opts.profiles[0], opts.profiles[1]);
    this.scene.setFighters(opts.profiles);
    this.acc = 0;
    this.last = performance.now();
    this.running = true;
    this.paused = false;
    this.ended = false;
    this.endTimer = 0;
    this.hpShown = [1, 1];
    this.hpLag = [1, 1];
    this.hud = new Hud(opts.hud, this.m, opts);
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  setPaused(p) {
    if (!this.o.pausable || this.ended) return;
    this.paused = p;
    this.o.onPauseToggle?.(p);
  }

  pollInput(i) {
    const c = this.o.controllers[i];
    if (!c) return 0;
    if (c.think) return c.think(this.m);
    return c.poll();
  }

  stepOnce(events) {
    const m = this.m;
    if (this.o.online) {
      const local = this.pollInput(this.o.localSide);
      const pairs = this.o.online.tick(local);
      for (const pair of pairs) {
        step(m, pair);
        events.push(...m.events);
        if (m.frame % 60 === 0) this.o.online.reportChecksum(m.frame, checksum(m));
      }
      return;
    }
    const inputs = [this.pollInput(0), this.pollInput(1)];
    step(m, inputs);
    events.push(...m.events);
  }

  loop(now) {
    if (!this.running) return;
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (dt > 0.25) dt = 0.25;
    const events = [];
    if (!this.paused) {
      this.acc += dt;
      let n = 0;
      while (this.acc >= DT && n < 5) {
        this.stepOnce(events);
        this.acc -= DT;
        n++;
      }
      if (n === 5) this.acc = 0;
    }
    if (events.length) {
      this.scene.handleEvents(events);
      playEvents(events);
      this.hud.handleEvents(events);
    }
    this.scene.render(this.m, this.paused ? 0 : dt);
    this.hud.update(this.m, this.o.online);

    if (this.m.phase === 'matchEnd' && !this.ended) {
      this.endTimer += dt;
      if (this.endTimer > 2.2) {
        this.ended = true;
        this.o.onEnd?.(this.result());
      }
    }
    requestAnimationFrame(this.loop);
  }

  result() {
    const m = this.m;
    return {
      winner: m.winner,
      wins: [...m.wins],
      rounds: m.roundResults,
      names: m.fighters.map((f) => f.name),
      stats: m.fighters.map((f) => ({ ...f.stats })),
    };
  }

  stop() {
    this.running = false;
    this.hud.dispose();
    for (const c of this.o.controllers) c?.dispose?.();
    this.o.online?.dispose();
  }
}

// ── HUD ───────────────────────────────────────────────────────
class Hud {
  constructor(root, m, opts) {
    this.root = root;
    this.opts = opts;
    root.classList.add('show');
    const side = (i) => `
      <div class="hud-side hud-p${i + 1}">
        <div class="hud-name"><span class="tag">${i ? '2P' : '1P'}</span><span class="nm"></span></div>
        <div class="hp"><div class="hp-lag"></div><div class="hp-fill"></div></div>
        <div class="wins">${Array.from({ length: WINS_NEEDED }, () => '<i></i>').join('')}</div>
        <div class="combo"></div>
      </div>`;
    root.innerHTML = `
      <div class="hud-top">
        ${side(0)}
        <div class="hud-timer"><div class="t">99</div><div class="rd">ROUND 1</div></div>
        ${side(1)}
      </div>
      <div class="hud-center"><div class="announce"></div><div class="sub"></div></div>
      <div class="hud-bottom">
        <div class="hud-skills hud-skills-p1"></div>
        <div class="hud-net"></div>
        <div class="hud-skills hud-skills-p2"></div>
      </div>
      <div class="hud-guides"></div>`;
    this.els = {
      names: root.querySelectorAll('.nm'),
      fills: root.querySelectorAll('.hp-fill'),
      lags: root.querySelectorAll('.hp-lag'),
      wins: [...root.querySelectorAll('.wins')].map((w) => w.querySelectorAll('i')),
      combos: root.querySelectorAll('.combo'),
      timer: root.querySelector('.hud-timer .t'),
      round: root.querySelector('.hud-timer .rd'),
      announce: root.querySelector('.announce'),
      sub: root.querySelector('.hud-center .sub'),
      skills: [root.querySelector('.hud-skills-p1'), root.querySelector('.hud-skills-p2')],
      net: root.querySelector('.hud-net'),
      guides: root.querySelector('.hud-guides'),
    };
    m.fighters.forEach((f, i) => { this.els.names[i].textContent = f.name; });
    this.lag = [1, 1];
    this.comboT = [0, 0];
    this.announceT = 0;
    this.buildSkills(m);
    this.buildGuides();
    this.lastSec = 99;
  }

  buildSkills(m) {
    const keys = this.opts.skillKeys || [['S1', 'S2', 'S3'], ['S1', 'S2', 'S3']];
    m.fighters.forEach((f, i) => {
      const el = this.els.skills[i];
      const stats = STAT_KEYS.map((k) => `<span style="--c:${STAT_INFO[k].color};--v:${f.c.stats[k]}" title="${STAT_INFO[k].name} ${f.c.stats[k]}"><b></b></span>`).join('');
      const skills = f.c.skills.map((sk, slot) => `
        <div class="sk" data-skill="${sk}" style="--c:${STAT_INFO[SKILLS[sk].stat].color}">
          <div class="cd"></div><div class="sk-name">${SKILLS[sk].name}</div>${keys[i][slot] ? `<kbd>${keys[i][slot]}</kbd>` : ''}
        </div>`).join('');
      el.innerHTML = `<div class="statbar">${stats}</div><div class="sks">${skills || '<div class="sk none">해금 스킬 없음</div>'}</div>`;
    });
    this.skillEls = this.els.skills.map((el) => el.querySelectorAll('.sk[data-skill]'));
  }

  buildGuides() {
    const g = this.opts.guides;
    if (!g) { this.els.guides.innerHTML = ''; return; }
    const html = g.map((lay, i) => {
      if (!lay) return '<div></div>';
      const k = (a) => `<kbd>${lay[a].map(keyLabel).join('/')}</kbd>`;
      return `<div class="guide guide-p${i + 1}">
        <div><span>이동</span>${k('up')}${k('left')}${k('down')}${k('right')}</div>
        <div><span>펀치</span>${k('punch')}<span>킥</span>${k('kick')}<span>잡기</span>${k('grab')}</div>
        <div><span>스킬</span>${k('s1')}${k('s2')}${k('s3')}<span>대시</span><kbd>←← / →→</kbd></div>
      </div>`;
    }).join('');
    this.els.guides.innerHTML = html;
  }

  say(text, sub = '', dur = 1.2, cls = '') {
    const a = this.els.announce;
    a.textContent = text;
    a.className = 'announce show ' + cls;
    this.els.sub.textContent = sub;
    this.announceT = dur;
  }

  handleEvents(events) {
    const m = this.lastM;
    for (const e of events) {
      if (e.type === 'roundStart') this.say(`ROUND ${e.round}`, m && m.wins.some((w) => w === WINS_NEEDED - 1) ? '' : '', 1.4);
      if (e.type === 'fight') this.say('FIGHT!', '', 0.9, 'fight');
      if (e.type === 'ko') this.say('K.O.', '', 2.2, 'ko');
      if (e.type === 'roundEnd' && e.reason === 'time') this.say('TIME', '', 2, 'ko');
      if (e.type === 'roundEnd' && e.reason === 'double') this.say('DOUBLE K.O.', '', 2, 'ko');
      if (e.type === 'matchEnd') {
        const name = e.winner >= 0 && m ? m.fighters[e.winner].name : '';
        this.say(e.winner >= 0 ? `${name} WIN` : 'DRAW', '', 3, 'win');
        play(e.winner === (this.opts.localSide ?? 0) || this.opts.localPlayers === 2 ? 'win' : 'lose');
      }
      if (e.type === 'guardbreak') this.flashSub('GUARD BREAK!');
      if (e.type === 'tech') this.flashSub('잡기 풀기!');
      if (e.type === 'armor') this.flashSub('철벽 카운터!');
      if (e.type === 'hit' && e.combo >= 2) {
        const el = this.els.combos[e.by];
        el.innerHTML = `<b>${e.combo}</b> HIT COMBO`;
        el.classList.add('show');
        this.comboT[e.by] = 1.4;
      }
    }
  }

  flashSub(text) {
    if (this.announceT > 0.3 && this.els.announce.textContent) return;
    this.say('', text, 0.8);
    this.els.announce.className = 'announce';
    this.els.sub.classList.add('flash');
    setTimeout(() => this.els.sub.classList.remove('flash'), 600);
  }

  update(m, online) {
    this.lastM = m;
    const dt = 1 / 60;
    m.fighters.forEach((f, i) => {
      const r = Math.max(0, f.hp / f.c.maxHp);
      this.els.fills[i].style.transform = `scaleX(${r})`;
      this.els.fills[i].classList.toggle('low', r < 0.3);
      if (this.lag[i] > r) this.lag[i] = Math.max(r, this.lag[i] - dt * (f.state === 'hitstun' ? 0.05 : 0.6));
      else this.lag[i] = r;
      this.els.lags[i].style.transform = `scaleX(${this.lag[i]})`;
      this.els.wins[i].forEach((pip, k) => pip.classList.toggle('on', m.wins[i] > k));
      if (this.comboT[i] > 0) { this.comboT[i] -= dt; if (this.comboT[i] <= 0) this.els.combos[i].classList.remove('show'); }
      // 쿨타임
      this.skillEls[i].forEach((el) => {
        const sk = el.dataset.skill;
        const ratio = f.cooldowns[sk] / SKILLS[sk].cooldown;
        el.querySelector('.cd').style.transform = `scaleY(${Math.max(0, ratio)})`;
        el.classList.toggle('ready', ratio <= 0);
      });
    });
    const sec = Math.ceil(m.timer / FPS);
    this.els.timer.textContent = String(Math.max(0, Math.min(99, sec)));
    this.els.timer.classList.toggle('low', sec <= 10 && m.phase === 'fight');
    this.els.round.textContent = `ROUND ${m.round}`;
    if (this.announceT > 0) {
      this.announceT -= dt;
      if (this.announceT <= 0) { this.els.announce.className = 'announce'; this.els.sub.textContent = ''; }
    }
    if (online) {
      const waiting = online.stall > 20;
      this.els.net.innerHTML = `<span class="${waiting ? 'warn' : ''}">${waiting ? '상대 입력 대기 중…' : `PING ${Math.round(online.ping)}ms`}</span>${online.desync ? '<span class="warn">동기화 오류</span>' : ''}`;
    }
    void ROUND_FRAMES;
  }

  dispose() {
    this.root.classList.remove('show');
    this.root.innerHTML = '';
  }
}
