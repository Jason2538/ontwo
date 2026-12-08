/**
 * 게임 플러그인 13: 반응속도 대결 (RTT 보정 + 로컬 정밀 반응시간 비교 · 조기 터치 반칙패)
 */
import { registerGame } from './registry.js';

class ReactionGame {
  constructor() {
    this.id = 'reaction';
    this.name = '반응속도 대결';
    this.icon = '⚡';
    this.category = 'reaction';
    this.duration = '30초';
    this.networkType = 'realtime';
    this.description =
      '화면이 빨간색에서 초록색으로 바뀌는 순간 가장 먼저 터치하세요! 너무 일찍 누르면 즉시 반칙패입니다.';
    this.controls = '화면 패드 터치/클릭 또는 스페이스바';

    this.ctx = null;
    this.isHost = true;
    this.phase = 'syncing'; // 'syncing' | 'wait' | 'go' | 'tapped' | 'done'
    this.greenAtPerf = 0;
    this.myReactionMs = null;
    this.oppReactionMs = null;
    this.greenTimer = null;
    this.resolveTimer = null;
    this.halfRttMs = 30;
    this.pingSentAt = 0;

    this._onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        this._handleTap();
      }
    };
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.phase = 'syncing';
    this.greenAtPerf = 0;
    this.myReactionMs = null;
    this.oppReactionMs = null;
    this.halfRttMs = 30;
    this.pingSentAt = 0;

    window.addEventListener('keydown', this._onKeyDown, { passive: false });
  }

  start() {
    this.render();
    if (this.isHost) {
      // 지연 시간(RTT) 측정 후 양쪽 화면이 최대한 동시에 초록색으로 변하도록 스케줄링
      this.pingSentAt = performance.now();
      this.ctx.sendEvent('rx:ping', { t: this.pingSentAt }, { reliable: false });
      this.greenTimer = setTimeout(() => {
        if (this.phase === 'syncing') this._hostStartRound(30);
      }, 650);
    }
  }

  _hostStartRound(halfRtt) {
    if (this.phase !== 'syncing') return;
    if (this.greenTimer) {
      clearTimeout(this.greenTimer);
      this.greenTimer = null;
    }
    const delayMs = Math.round(2200 + Math.random() * 2800);
    const guestDelayMs = Math.max(1500, Math.round(delayMs - halfRtt));

    this.ctx.sendEvent('rx:schedule', { delayMs: guestDelayMs }, { reliable: true });
    this._scheduleGreen(delayMs);
  }

  _scheduleGreen(delayMs) {
    this.phase = 'wait';
    this.render();
    this.greenTimer = setTimeout(() => {
      if (this.phase !== 'wait') return;
      this.phase = 'go';
      this.greenAtPerf = performance.now();
      this.ctx.sound.playCountdown(0);
      this.render();
    }, delayMs);
  }

  _handleTap() {
    if (this.phase === 'syncing' || this.phase === 'tapped' || this.phase === 'done') return;

    if (this.phase === 'wait') {
      // 너무 일찍 누름 → 즉시 반칙패!
      this.phase = 'done';
      this._clearTimers();
      this.ctx.sound.playError();
      this.ctx.sendEvent('rx:foul', {}, { reliable: true });
      this.render();
      const winner = this.ctx.myRole === 'host' ? 'guest' : 'host';
      this.ctx.finish({
        winner,
        scoreA: winner === 'host' ? 1 : 0,
        scoreB: winner === 'guest' ? 1 : 0,
        reason: `${this.ctx.myName} 님이 신호 전에 눌러 반칙패했습니다!`,
      });
      return;
    }

    if (this.phase === 'go') {
      const elapsed = Math.max(1, Math.round(performance.now() - this.greenAtPerf));
      this.myReactionMs = elapsed;
      this.phase = 'tapped';
      this.ctx.sound.playHit();
      this.ctx.sendEvent('rx:tap', { ms: elapsed }, { reliable: true });
      this.render();
      this._checkComparison();
    }
  }

  onRemoteEvent(event) {
    if (this.phase === 'done') return;

    if (!this.isHost && event.type === 'rx:ping') {
      this.ctx.sendEvent('rx:pong', { t: event.payload?.t }, { reliable: false });
      return;
    }

    if (this.isHost && event.type === 'rx:pong') {
      const rtt = Math.max(10, Math.min(400, performance.now() - this.pingSentAt));
      this.halfRttMs = Math.round(rtt / 2);
      this._hostStartRound(this.halfRttMs);
      return;
    }

    if (!this.isHost && event.type === 'rx:schedule') {
      const delayMs = Number(event.payload?.delayMs) || 2500;
      this._scheduleGreen(delayMs);
      return;
    }

    if (event.type === 'rx:foul') {
      this.phase = 'done';
      this._clearTimers();
      this.render();
      const winner = this.ctx.myRole;
      this.ctx.finish({
        winner,
        scoreA: winner === 'host' ? 1 : 0,
        scoreB: winner === 'guest' ? 1 : 0,
        reason: `${this.ctx.opponentName} 님이 너무 일찍 눌러 반칙패했습니다!`,
      });
      return;
    }

    if (event.type === 'rx:tap') {
      const ms = Number(event.payload?.ms);
      if (Number.isFinite(ms)) {
        this.oppReactionMs = Math.max(1, Math.round(ms));
        this._checkComparison();
        this.render();
      }
    }
  }

  _checkComparison() {
    if (this.phase === 'done') return;

    // 양쪽 모두 탭했으면 정확한 ms 비교 (서버 시간차 보정 완료)
    if (this.myReactionMs !== null && this.oppReactionMs !== null) {
      this._finalizeComparison();
      return;
    }

    // 한쪽만 먼저 탭한 경우 상대방도 1.5초 안에 탭할 수 있게 대기 후 판정
    if (this.myReactionMs !== null && !this.resolveTimer) {
      this.resolveTimer = setTimeout(() => {
        if (this.phase !== 'done') this._finalizeComparison();
      }, 1500);
    }
  }

  _finalizeComparison() {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this._clearTimers();

    const hostMs = this.isHost ? this.myReactionMs : this.oppReactionMs;
    const guestMs = this.isHost ? this.oppReactionMs : this.myReactionMs;

    let winner = 'draw';
    if (hostMs !== null && guestMs === null) winner = 'host';
    else if (guestMs !== null && hostMs === null) winner = 'guest';
    else if (hostMs !== null && guestMs !== null) {
      if (hostMs < guestMs) winner = 'host';
      else if (guestMs < hostMs) winner = 'guest';
    }

    const hText = hostMs !== null ? `${hostMs}ms` : '미반응';
    const gText = guestMs !== null ? `${guestMs}ms` : '미반응';

    this.ctx.finish({
      winner,
      scoreA: hostMs ?? 9999,
      scoreB: guestMs ?? 9999,
      reason: `반응 속도 비교 (시간차 보정) — ${this.ctx.hostName} ${hText} vs ${this.ctx.guestName} ${gText}`,
    });
  }

  render() {
    const { container } = this.ctx;
    container.innerHTML = '';

    const pad = document.createElement('button');
    pad.type = 'button';
    pad.className = `rx-pad is-${this.phase}`;

    const big = document.createElement('div');
    big.className = 'rx-big-text';

    const sub = document.createElement('div');
    sub.className = 'rx-sub-text';

    if (this.phase === 'syncing') {
      big.textContent = '신호 동기화 중...';
      sub.textContent = '네트워크 지연 시간을 보정하고 있습니다.';
    } else if (this.phase === 'wait') {
      big.textContent = '기다리세요...';
      sub.textContent = '초록색으로 바뀔 때 바로 터치! (지금 누르면 반칙패)';
    } else if (this.phase === 'go') {
      big.textContent = '지금 터치!!';
      sub.textContent = '최대한 빠르게 누르세요! (터치 / SPACE)';
    } else if (this.phase === 'tapped') {
      big.textContent = `${this.myReactionMs} ms`;
      sub.textContent = '상대방의 기록과 공정 비교 중...';
    } else {
      big.textContent = '판정 완료';
      sub.textContent = '결과 화면으로 이동합니다.';
    }

    pad.append(big, sub);
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this._handleTap();
    });

    container.appendChild(pad);
  }

  _clearTimers() {
    if (this.greenTimer) {
      clearTimeout(this.greenTimer);
      this.greenTimer = null;
    }
    if (this.resolveTimer) {
      clearTimeout(this.resolveTimer);
      this.resolveTimer = null;
    }
  }

  destroy() {
    this._clearTimers();
    window.removeEventListener('keydown', this._onKeyDown);
  }
}

registerGame(new ReactionGame());
