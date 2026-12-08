/**
 * 게임 플러그인 18: 두더지 잡기 대결 (Whack-a-Mole · 3x3 공유 보드 실시간 선점 · 30초)
 */
import { registerGame } from './registry.js';

const HOLES = 9;
const DURATION_SEC = 30;
const MOLE_TYPES = {
  normal: { icon: '🐹', pts: 1, label: '+1' },
  gold: { icon: '👑', pts: 3, label: '+3' },
  bomb: { icon: '💣', pts: -2, label: '-2' },
};

class WhackAMoleGame {
  constructor() {
    this.id = 'whackamole';
    this.name = '두더지 잡기';
    this.icon = '🐹';
    this.category = 'realtime';
    this.duration = '30초';
    this.networkType = 'realtime';
    this.description =
      '같은 3x3 보드에 튀어나오는 두더지(+1)와 황금 두더지(+3)를 상대보다 먼저 잡으세요! 폭탄(-2)은 피하세요.';
    this.controls = '구멍 터치/클릭 또는 숫자 키 1~9';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.timeLeft = DURATION_SEC;
    this.scores = { host: 0, guest: 0 };
    // slots[i] = null | { id, type, expiresAt }
    this.slots = Array(HOLES).fill(null);
    this.hitFlash = Array(HOLES).fill(null); // { text, role, until }
    this.moleSeq = 0;

    this.tickTimer = null;
    this.spawnTimer = null;
    this.holeBtns = [];
    this.timerEl = null;
    this.scoreEl = null;

    this._onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (this.finished) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 9) {
        this._whack(n - 1);
      }
    };
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;
    this.timeLeft = DURATION_SEC;
    this.scores = { host: 0, guest: 0 };
    this.slots = Array(HOLES).fill(null);
    this.hitFlash = Array(HOLES).fill(null);
    this.moleSeq = 0;

    this._buildDOM();
    window.addEventListener('keydown', this._onKeyDown);
  }

  _buildDOM() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'mole-layout';

    const banner = document.createElement('div');
    banner.className = 'turn-banner is-my-turn';
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = '🐹 +1 · 👑 +3 · 💣 -2 — 먼저 잡는 사람이 점수 획득!';
    this.timerEl = document.createElement('div');
    this.timerEl.className = 'turn-timer';
    this.timerEl.textContent = `${DURATION_SEC}초`;
    banner.append(title, this.timerEl);

    this.scoreEl = document.createElement('div');
    this.scoreEl.className = 'mole-score-strip';
    this.scoreEl.textContent = `${hostName} 0점  VS  0점 ${guestName}`;

    const grid = document.createElement('div');
    grid.className = 'mole-grid';
    this.holeBtns = [];

    for (let i = 0; i < HOLES; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mole-hole';
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this._whack(i);
      });
      grid.appendChild(btn);
      this.holeBtns.push(btn);
    }

    wrap.append(banner, this.scoreEl, grid);
    container.appendChild(wrap);
  }

  start() {
    if (this.isHost) {
      this._spawnWave();
      this.spawnTimer = setInterval(() => {
        if (!this.finished) this._spawnWave();
      }, 650);

      let elapsed = 0;
      this.tickTimer = setInterval(() => {
        if (this.finished) return;
        const now = Date.now();
        let changed = false;
        for (let i = 0; i < HOLES; i += 1) {
          if (this.slots[i] && now >= this.slots[i].expiresAt) {
            this.slots[i] = null;
            changed = true;
          }
        }
        elapsed += 200;
        const nextLeft = Math.max(0, DURATION_SEC - Math.floor(elapsed / 1000));
        if (nextLeft !== this.timeLeft) {
          this.timeLeft = nextLeft;
          if (this.timeLeft <= 5 && this.timeLeft > 0) this.ctx.sound.playTick();
          changed = true;
        }
        if (changed) {
          this._broadcastState();
          this.render();
        }
        if (this.timeLeft <= 0) {
          this._finishAsHost();
        }
      }, 200);
    } else {
      // 게스트 화면 플래시 정리용
      this.tickTimer = setInterval(() => {
        if (!this.finished) this.render();
      }, 150);
    }
    this.render();
  }

  _spawnWave() {
    const empty = [];
    for (let i = 0; i < HOLES; i += 1) {
      if (!this.slots[i]) empty.push(i);
    }
    if (empty.length === 0) return;

    // 동시에 최대 3~4마리 유지
    const activeCount = HOLES - empty.length;
    if (activeCount >= 4) return;

    const idx = empty[Math.floor(Math.random() * empty.length)];
    const roll = Math.random();
    const type = roll < 0.18 ? 'gold' : roll < 0.34 ? 'bomb' : 'normal';
    const ttl = type === 'gold' ? 980 : type === 'bomb' ? 1450 : 1280;
    this.moleSeq += 1;
    this.slots[idx] = {
      id: this.moleSeq,
      type,
      expiresAt: Date.now() + ttl,
    };

    this._broadcastState();
    this.render();
  }

  _whack(idx) {
    if (this.finished) return;
    const slot = this.slots[idx];
    if (!slot) return;

    if (this.isHost) {
      this._processWhack(idx, slot.id, 'host');
    } else {
      this.ctx.sendEvent('mole:whack', { idx, moleId: slot.id }, { reliable: false });
    }
  }

  _processWhack(idx, moleId, role) {
    const slot = this.slots[idx];
    if (!slot || (moleId && slot.id !== moleId)) return;

    const meta = MOLE_TYPES[slot.type] || MOLE_TYPES.normal;
    this.slots[idx] = null;
    this.scores[role] = Math.max(0, this.scores[role] + meta.pts);

    if (meta.pts > 0) this.ctx.sound.playHit();
    else this.ctx.sound.playExplode();

    this.hitFlash[idx] = {
      text: meta.label,
      role,
      until: Date.now() + 420,
    };

    this._broadcastState({ idx, text: meta.label, role });
    this.render();
  }

  _broadcastState(flash = null) {
    this.ctx.sendEvent(
      'mole:state',
      {
        slots: this.slots.map((s) => (s ? { id: s.id, type: s.type } : null)),
        sH: this.scores.host,
        sG: this.scores.guest,
        t: this.timeLeft,
        flash,
      },
      { reliable: false }
    );
  }

  _finishAsHost() {
    if (this.finished) return;
    this.finished = true;
    const winner =
      this.scores.host > this.scores.guest
        ? 'host'
        : this.scores.guest > this.scores.host
          ? 'guest'
          : 'draw';
    const payload = {
      winner,
      scoreA: this.scores.host,
      scoreB: this.scores.guest,
      reason: `30초 두더지 잡기 결과 ${this.scores.host}점 : ${this.scores.guest}점`,
    };
    this.ctx.sendEvent('mole:finish', payload, { reliable: true });
    this.ctx.finish(payload);
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'mole:whack') {
      const { idx, moleId } = event.payload || {};
      if (Number.isInteger(idx) && idx >= 0 && idx < HOLES) {
        this._processWhack(idx, moleId, 'guest');
      }
      return;
    }

    if (!this.isHost && event.type === 'mole:state') {
      const p = event.payload;
      if (!p) return;
      this.slots = Array.isArray(p.slots) ? p.slots : Array(HOLES).fill(null);
      this.scores.host = p.sH || 0;
      this.scores.guest = p.sG || 0;
      this.timeLeft = typeof p.t === 'number' ? p.t : this.timeLeft;
      if (p.flash && Number.isInteger(p.flash.idx)) {
        this.hitFlash[p.flash.idx] = {
          text: p.flash.text,
          role: p.flash.role,
          until: Date.now() + 420,
        };
        if (p.flash.text === '-2') this.ctx.sound.playExplode();
        else this.ctx.sound.playHit();
      }
      this.render();
      return;
    }

    if (!this.isHost && event.type === 'mole:finish') {
      this.finished = true;
      this.ctx.finish(event.payload);
    }
  }

  render() {
    if (this.timerEl) this.timerEl.textContent = `${this.timeLeft}초`;
    if (this.scoreEl) {
      this.scoreEl.textContent = `${this.ctx.hostName} ${this.scores.host}점  VS  ${this.scores.guest}점 ${this.ctx.guestName}`;
    }

    const now = Date.now();
    this.holeBtns.forEach((btn, idx) => {
      const slot = this.slots[idx];
      const flash = this.hitFlash[idx] && now < this.hitFlash[idx].until ? this.hitFlash[idx] : null;
      btn.className = 'mole-hole';

      if (slot) {
        const meta = MOLE_TYPES[slot.type] || MOLE_TYPES.normal;
        btn.classList.add('is-up', `is-${slot.type}`);
        btn.textContent = meta.icon;
      } else if (flash) {
        btn.classList.add(flash.role === 'host' ? 'is-flash-host' : 'is-flash-guest');
        btn.textContent = flash.text;
      } else {
        btn.textContent = String(idx + 1);
      }
    });
  }

  destroy() {
    this.finished = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.spawnTimer) {
      clearInterval(this.spawnTimer);
      this.spawnTimer = null;
    }
    window.removeEventListener('keydown', this._onKeyDown);
  }
}

registerGame(new WhackAMoleGame());
