/**
 * 게임 플러그인 9: 줄다리기 연타 (10초 제한 · 실시간 20Hz 호스트 권위)
 */
import { clamp, lerp } from '../core/realtime.js';
import { registerGame } from './registry.js';

const DURATION_SEC = 10;

class TugOfWarGame {
  constructor() {
    this.id = 'tugofwar';
    this.name = '줄다리기 연타';
    this.icon = '🪢';
    this.category = 'realtime';
    this.duration = '30초';
    this.networkType = 'realtime';
    this.description =
      '10초 동안 화면이나 스페이스바를 더 빠르게 연타하는 쪽으로 줄이 끌려옵니다. 끝까지 당기거나 시간 종료 시 유리한 쪽이 승리합니다.';
    this.controls = '모바일: 당기기 버튼 연타 / PC: 스페이스바 연타';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.rafId = null;
    this.lastTs = 0;
    this.syncAccum = 0;

    // rope: -100 (호스트 승리) ~ +100 (게스트 승리)
    this.rope = 0;
    this.displayRope = 0;
    this.timeLeft = DURATION_SEC;
    this.hostTaps = 0;
    this.guestTaps = 0;
    this.pendingGuestTaps = 0;

    this.timerEl = null;
    this.markerEl = null;
    this.hostCountEl = null;
    this.guestCountEl = null;
    this.tapBtn = null;

    this._onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        this._registerTap();
      }
    };
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;
    this.rope = 0;
    this.displayRope = 0;
    this.timeLeft = DURATION_SEC;
    this.hostTaps = 0;
    this.guestTaps = 0;
    this.pendingGuestTaps = 0;
    this.syncAccum = 0;

    this._buildDOM();
    window.addEventListener('keydown', this._onKeyDown, { passive: false });
  }

  _buildDOM() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'tug-layout';

    const banner = document.createElement('div');
    banner.className = 'turn-banner is-my-turn';
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = '최대한 빠르게 연타해서 줄을 내 쪽으로 끌어오세요!';
    this.timerEl = document.createElement('div');
    this.timerEl.className = 'turn-timer';
    this.timerEl.textContent = '10.0초';
    banner.append(title, this.timerEl);

    // 줄다리기 게이지 바
    const trackWrap = document.createElement('div');
    trackWrap.className = 'tug-track-wrap';

    const labels = document.createElement('div');
    labels.className = 'tug-labels';
    const lHost = document.createElement('span');
    lHost.style.color = 'var(--accent-cyan)';
    lHost.textContent = `◀ ${hostName} (P1)`;
    const lGuest = document.createElement('span');
    lGuest.style.color = 'var(--accent-coral)';
    lGuest.textContent = `${guestName} (P2) ▶`;
    labels.append(lHost, lGuest);

    const track = document.createElement('div');
    track.className = 'tug-track';
    const centerLine = document.createElement('div');
    centerLine.className = 'tug-center-line';
    this.markerEl = document.createElement('div');
    this.markerEl.className = 'tug-marker';
    this.markerEl.textContent = '🪢';
    track.append(centerLine, this.markerEl);

    const counters = document.createElement('div');
    counters.className = 'tug-labels';
    this.hostCountEl = document.createElement('span');
    this.hostCountEl.textContent = '0회';
    this.guestCountEl = document.createElement('span');
    this.guestCountEl.textContent = '0회';
    counters.append(this.hostCountEl, this.guestCountEl);

    trackWrap.append(labels, track, counters);

    // 대형 연타 버튼
    this.tapBtn = document.createElement('button');
    this.tapBtn.type = 'button';
    this.tapBtn.className = 'btn-primary tug-mash-btn';
    this.tapBtn.textContent = '당기기! (연타 / SPACE)';
    this.tapBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this._registerTap();
    });

    wrap.append(banner, trackWrap, this.tapBtn);
    container.appendChild(wrap);
  }

  _registerTap() {
    if (this.finished) return;
    this.ctx.sound.playClick();
    if (this.tapBtn) {
      this.tapBtn.style.transform = 'scale(0.95)';
      setTimeout(() => {
        if (this.tapBtn) this.tapBtn.style.transform = '';
      }, 60);
    }

    if (this.isHost) {
      this.hostTaps += 1;
      this.rope = clamp(this.rope - 6.2, -100, 100);
    } else {
      this.guestTaps += 1;
      this.pendingGuestTaps += 1;
      // 로컬 즉시 체감 피드백
      this.displayRope = clamp(this.displayRope + 4.2, -100, 100);
    }
  }

  start() {
    this.lastTs = performance.now();
    const tick = (now) => {
      if (this.finished) return;
      const dt = Math.min(0.05, (now - this.lastTs) / 1000);
      this.lastTs = now;

      if (this.isHost) {
        this.timeLeft = Math.max(0, this.timeLeft - dt);
        this.displayRope = lerp(this.displayRope, this.rope, Math.min(1, dt * 18));

        if (this.rope <= -100 || this.rope >= 100 || this.timeLeft <= 0) {
          this._finishAsHost();
          return;
        }
      } else {
        this.displayRope = lerp(this.displayRope, this.rope, Math.min(1, dt * 14));
      }

      this.syncAccum += dt;
      if (this.syncAccum >= 0.05) {
        this.syncAccum = 0;
        if (this.isHost) {
          this.ctx.sendEvent(
            'tug:state',
            {
              rope: Number(this.rope.toFixed(1)),
              timeLeft: Number(this.timeLeft.toFixed(2)),
              hTaps: this.hostTaps,
              gTaps: this.guestTaps,
            },
            { reliable: false }
          );
        } else if (this.pendingGuestTaps > 0) {
          const delta = this.pendingGuestTaps;
          this.pendingGuestTaps = 0;
          this.ctx.sendEvent('tug:taps', { delta }, { reliable: false });
        }
      }

      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _finishAsHost() {
    if (this.finished) return;
    this.finished = true;
    const winner = this.rope < -1 ? 'host' : this.rope > 1 ? 'guest' : 'draw';
    const ko = Math.abs(this.rope) >= 100;
    const reason = ko
      ? `압도적인 연타로 줄을 끝까지 당겼습니다! (${this.hostTaps}회 vs ${this.guestTaps}회)`
      : winner === 'draw'
        ? `10초 종료 · 완벽한 무승부 (${this.hostTaps}회 vs ${this.guestTaps}회)`
        : `10초 종료 · 총 연타 ${this.hostTaps}회 vs ${this.guestTaps}회`;

    const payload = {
      winner,
      scoreA: this.hostTaps,
      scoreB: this.guestTaps,
      reason,
    };
    this.ctx.sendEvent('tug:finish', payload, { reliable: true });
    this.ctx.finish(payload);
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'tug:taps') {
      const delta = clamp(Number(event.payload?.delta) || 0, 0, 12);
      if (delta > 0) {
        this.guestTaps += delta;
        this.rope = clamp(this.rope + delta * 6.2, -100, 100);
      }
      return;
    }

    if (!this.isHost && event.type === 'tug:state') {
      const p = event.payload;
      if (!p) return;
      this.rope = p.rope;
      this.timeLeft = p.timeLeft;
      this.hostTaps = p.hTaps;
      this.guestTaps = Math.max(this.guestTaps, p.gTaps);
      return;
    }

    if (!this.isHost && event.type === 'tug:finish') {
      this.finished = true;
      this.ctx.finish(event.payload);
    }
  }

  render() {
    if (this.timerEl) this.timerEl.textContent = `${this.timeLeft.toFixed(1)}초`;
    if (this.markerEl) {
      const pct = 50 + this.displayRope * 0.44;
      this.markerEl.style.left = `${clamp(pct, 6, 94)}%`;
    }
    if (this.hostCountEl) this.hostCountEl.textContent = `${this.hostTaps}회`;
    if (this.guestCountEl) this.guestCountEl.textContent = `${this.guestTaps}회`;
  }

  destroy() {
    this.finished = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('keydown', this._onKeyDown);
  }
}

registerGame(new TugOfWarGame());
