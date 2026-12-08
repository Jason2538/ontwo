/**
 * 게임 플러그인 20: 폭탄 돌리기 (Hot Potato · 숨겨진 시한폭탄 · 3개 타겟 해제 후 패스!)
 */
import { registerGame } from './registry.js';

const PADS = 9;
const TARGETS_PER_PASS = 3;

function pickDistinctTargets(count) {
  const arr = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, count);
}

class BombPassGame {
  constructor() {
    this.id = 'bombpass';
    this.name = '폭탄 돌리기';
    this.icon = '💣';
    this.category = 'reaction';
    this.duration = '30초';
    this.networkType = 'realtime';
    this.description =
      '언제 터질지 모르는 시한폭탄! 빛나는 3개 버튼을 빠르게 눌러 상대에게 폭탄을 넘기세요. 들고 있을 때 터지면 패배!';
    this.controls = '빛나는 버튼 터치/클릭 또는 숫자 키 1~9';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.holder = 'host';
    this.passCount = 0;
    this.targets = [];
    this.fuseTotalMs = 18000;
    this.startedAt = 0;
    this.heatLevel = 0; // 0(여유) ~ 3(초위험)

    this.tickTimer = null;
    this.pulseTimer = null;
    this.padBtns = [];
    this.bannerEl = null;
    this.statusEl = null;
    this.passCountEl = null;
    this.bombVisualEl = null;

    this._onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (this.finished || this.holder !== this.ctx.myRole) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 9) {
        this._tapPad(n - 1);
      }
    };
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;
    this.holder = ctx.firstTurnRole || 'host';
    this.passCount = 0;
    this.heatLevel = 0;
    this.targets = this.isHost ? pickDistinctTargets(TARGETS_PER_PASS) : [];
    this.fuseTotalMs = 13500 + Math.floor(Math.random() * 9500); // 13.5초 ~ 23초 랜덤 숨김 타이머

    this._buildDOM();
    window.addEventListener('keydown', this._onKeyDown);
  }

  _buildDOM() {
    const { container } = this.ctx;
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'bp-layout';

    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'turn-banner';
    this.statusEl = document.createElement('div');
    this.statusEl.className = 'turn-status-text';
    this.passCountEl = document.createElement('div');
    this.passCountEl.className = 'turn-timer';
    this.bannerEl.append(this.statusEl, this.passCountEl);

    this.bombVisualEl = document.createElement('div');
    this.bombVisualEl.className = 'bp-bomb-card';

    const grid = document.createElement('div');
    grid.className = 'bp-pad-grid';
    this.padBtns = [];

    for (let i = 0; i < PADS; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bp-pad-btn';
      btn.textContent = String(i + 1);
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this._tapPad(i);
      });
      grid.appendChild(btn);
      this.padBtns.push(btn);
    }

    wrap.append(this.bannerEl, this.bombVisualEl, grid);
    container.appendChild(wrap);
  }

  start() {
    this.startedAt = Date.now();
    if (this.isHost) {
      this._broadcastState();

      this.tickTimer = setInterval(() => {
        if (this.finished) return;
        const elapsed = Date.now() - this.startedAt;
        const ratio = elapsed / this.fuseTotalMs;
        const nextHeat = ratio > 0.78 ? 3 : ratio > 0.5 ? 2 : ratio > 0.25 ? 1 : 0;

        if (nextHeat !== this.heatLevel) {
          this.heatLevel = nextHeat;
          this._broadcastState();
          this.render();
        }

        if (elapsed >= this.fuseTotalMs) {
          this._explodeAsHost();
        }
      }, 120);
    }

    // 심장박동 째깍 소리 (열기가 오를수록 빨라짐)
    const schedulePulse = () => {
      if (this.finished) return;
      const delay = this.heatLevel === 3 ? 210 : this.heatLevel === 2 ? 360 : this.heatLevel === 1 ? 560 : 800;
      this.ctx.sound.playTick();
      this.pulseTimer = setTimeout(schedulePulse, delay);
    };
    this.pulseTimer = setTimeout(schedulePulse, 500);

    this.render();
  }

  _tapPad(idx) {
    if (this.finished || this.holder !== this.ctx.myRole) return;
    if (!this.targets.includes(idx)) {
      this.ctx.sound.playError();
      return;
    }

    this.targets = this.targets.filter((t) => t !== idx);
    this.ctx.sound.playHit();

    if (this.targets.length === 0) {
      // 폭탄 패스!
      if (this.isHost) {
        this._passBombTo('guest');
      } else {
        this.ctx.sendEvent('bp:pass', { passCount: this.passCount }, { reliable: true });
      }
    }
    this.render();
  }

  _passBombTo(nextRole) {
    this.holder = nextRole;
    this.passCount += 1;
    this.targets = pickDistinctTargets(TARGETS_PER_PASS);
    this.ctx.sound.playBounce();
    this._broadcastState();
    this.render();
  }

  _broadcastState() {
    this.ctx.sendEvent(
      'bp:state',
      {
        holder: this.holder,
        passCount: this.passCount,
        targets: this.targets,
        heat: this.heatLevel,
      },
      { reliable: true }
    );
  }

  _explodeAsHost() {
    if (this.finished) return;
    this.finished = true;
    this.ctx.sound.playExplode();
    const loser = this.holder;
    const winner = loser === 'host' ? 'guest' : 'host';
    const loserName = loser === 'host' ? this.ctx.hostName : this.ctx.guestName;

    const payload = {
      winner,
      scoreA: winner === 'host' ? 1 : 0,
      scoreB: winner === 'guest' ? 1 : 0,
      reason: `💥 쾅! ${this.passCount}번의 패스 끝에 ${loserName} 님 손에서 폭탄이 터졌습니다!`,
    };
    this.ctx.sendEvent('bp:explode', payload, { reliable: true });
    this.ctx.finish(payload);
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'bp:pass') {
      if (this.holder === 'guest') {
        this._passBombTo('host');
      }
      return;
    }

    if (!this.isHost && event.type === 'bp:state') {
      const p = event.payload;
      if (!p) return;
      const changedHolder = p.holder !== this.holder;
      this.holder = p.holder;
      this.passCount = p.passCount || 0;
      this.targets = Array.isArray(p.targets) ? [...p.targets] : [];
      this.heatLevel = p.heat || 0;
      if (changedHolder) this.ctx.sound.playBounce();
      this.render();
      return;
    }

    if (!this.isHost && event.type === 'bp:explode') {
      this.finished = true;
      this.ctx.sound.playExplode();
      this.ctx.finish(event.payload);
    }
  }

  render() {
    const isMine = this.holder === this.ctx.myRole;
    if (this.bannerEl) {
      this.bannerEl.className = `turn-banner${isMine ? ' is-urgent' : ''}`;
    }
    if (this.statusEl) {
      this.statusEl.textContent = isMine
        ? `💣 폭탄을 들고 있습니다! 빛나는 버튼 ${this.targets.length}개를 눌러 던지세요!`
        : `😮‍💨 ${this.ctx.opponentName} 님이 폭탄을 들고 해제 중...`;
    }
    if (this.passCountEl) {
      this.passCountEl.textContent = `패스 ${this.passCount}회`;
    }

    if (this.bombVisualEl) {
      this.bombVisualEl.className = `bp-bomb-card is-heat-${this.heatLevel}${isMine ? ' is-mine' : ''}`;
      this.bombVisualEl.innerHTML = '';

      const icon = document.createElement('div');
      icon.className = 'bp-bomb-icon';
      icon.textContent = this.finished ? '💥' : '💣';

      const text = document.createElement('div');
      text.className = 'bp-bomb-text';
      const heatMsg = ['심지 타는 중...', '점점 뜨거워집니다!', '곧 터질 것 같아요!!', '초위험! 당장 던지세요!!!'][
        this.heatLevel
      ];
      text.textContent = isMine ? `내 손에 폭탄! · ${heatMsg}` : `상대 손에 폭탄! · ${heatMsg}`;

      this.bombVisualEl.append(icon, text);
    }

    this.padBtns.forEach((btn, idx) => {
      const isTarget = isMine && this.targets.includes(idx);
      btn.className = `bp-pad-btn${isTarget ? ' is-target' : ''}`;
      btn.disabled = !isMine || this.finished;
      btn.textContent = isTarget ? '🔥' : String(idx + 1);
    });
  }

  destroy() {
    this.finished = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.pulseTimer) {
      clearTimeout(this.pulseTimer);
      this.pulseTimer = null;
    }
    window.removeEventListener('keydown', this._onKeyDown);
  }
}

registerGame(new BombPassGame());
