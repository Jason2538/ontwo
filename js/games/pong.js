/**
 * 게임 플러그인 7: 퐁 / 핑퐁 (실시간 20Hz 호스트 권위 + 게스트 보간 · 먼저 7점 승리)
 * - 게스트는 화면이 180도 회전되어 양쪽 모두 항상 아래쪽 패들을 직관적으로 조작합니다.
 */
import { clamp, createArcadeControls, lerp, SnapshotInterpolator } from '../core/realtime.js';
import { registerGame } from './registry.js';

const W = 360;
const H = 520;
const PADDLE_W = 86;
const PADDLE_H = 12;
const HOST_Y = H - 30;
const GUEST_Y = 30;
const BALL_R = 8;
const WIN_SCORE = 7;
const INITIAL_SERVE_PAUSE_SEC = 0.65;
const POINT_SERVE_PAUSE_SEC = 1.45;

class PongGame {
  constructor() {
    this.id = 'pong';
    this.name = '퐁';
    this.icon = '🏓';
    this.category = 'realtime';
    this.duration = '1~2분';
    this.networkType = 'realtime';
    this.description =
      '패들로 공을 받아치면 속도가 점점 빨라집니다. 득점 후 잠깐의 준비 텀을 거쳐 다음 서브가 시작되며 먼저 7점을 따내면 승리합니다.';
    this.controls = '모바일: 화면 좌우 드래그 또는 버튼 / PC: A·D 또는 ←/→';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.rafId = null;
    this.lastTs = 0;
    this.syncAccum = 0;

    // 권위 상태 (호스트 기준 좌표계: host=아래, guest=위)
    this.state = {
      hx: W / 2,
      gx: W / 2,
      bx: W / 2,
      by: H / 2,
      vx: 0,
      vy: 0,
      pendingVx: 165,
      pendingVy: 260,
      pauseLeft: INITIAL_SERVE_PAUSE_SEC,
      pauseTotal: INITIAL_SERVE_PAUSE_SEC,
      serveDir: 1,
      lastScorer: null,
      serveSeq: 1,
      scoreH: 0,
      scoreG: 0,
    };

    this.guestInputX = W / 2;
    this.guestHasPointer = false;
    this.localPaddleX = W / 2;
    this.interpolator = new SnapshotInterpolator(50);

    this.canvas = null;
    this.g = null;
    this.controlsHandle = null;
    this.statusTextEl = null;
    this.scoreBannerEl = null;
    this.pointerActive = false;
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;
    this.lastTs = performance.now();
    this.syncAccum = 0;
    this.interpolator.reset();

    const firstDir = ctx.firstTurnRole === 'host' ? 1 : -1;
    this.state = {
      hx: W / 2,
      gx: W / 2,
      bx: W / 2,
      by: H / 2,
      vx: 0,
      vy: 0,
      pendingVx: (Math.random() < 0.5 ? 1 : -1) * 165,
      pendingVy: firstDir * 260,
      pauseLeft: INITIAL_SERVE_PAUSE_SEC,
      pauseTotal: INITIAL_SERVE_PAUSE_SEC,
      serveDir: firstDir,
      lastScorer: null,
      serveSeq: 1,
      scoreH: 0,
      scoreG: 0,
    };
    this.localPaddleX = W / 2;
    this.guestInputX = W / 2;

    this._buildDOM();
  }

  _buildDOM() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'turn-banner is-my-turn';
    this.statusTextEl = document.createElement('div');
    this.statusTextEl.className = 'turn-status-text';
    this.statusTextEl.textContent = `먼저 ${WIN_SCORE}점 승리 (아래 패들이 내 패들입니다)`;
    this.scoreBannerEl = document.createElement('div');
    this.scoreBannerEl.className = 'turn-timer';
    this.scoreBannerEl.textContent = `${hostName} 0 : 0 ${guestName}`;
    banner.append(this.statusTextEl, this.scoreBannerEl);

    const wrap = document.createElement('div');
    wrap.className = 'board-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas';
    const scale = Math.min((container.clientWidth - 16) / W, (window.innerHeight - 310) / H, 1.05);
    const dispW = Math.max(240, Math.round(W * scale));
    const dispH = Math.round((dispW / W) * H);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${dispW}px`;
    this.canvas.style.height = `${dispH}px`;
    this.canvas.width = Math.floor(W * dpr);
    this.canvas.height = Math.floor(H * dpr);
    this.g = this.canvas.getContext('2d');
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 캔버스 위 터치/마우스 직접 드래그 지원
    const updateFromClientX = (clientX) => {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      // 게스트 화면은 180도 회전이므로 논리 X는 반전
      const worldX = this.isHost ? ratio * W : (1 - ratio) * W;
      this.localPaddleX = clamp(worldX, PADDLE_W / 2 + 6, W - PADDLE_W / 2 - 6);
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      this.pointerActive = true;
      this.canvas.setPointerCapture(e.pointerId);
      updateFromClientX(e.clientX);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (this.pointerActive || e.pointerType === 'mouse') {
        updateFromClientX(e.clientX);
      }
    });
    this.canvas.addEventListener('pointerup', () => {
      this.pointerActive = false;
    });

    wrap.appendChild(this.canvas);
    container.append(banner, wrap);

    this.controlsHandle = createArcadeControls({
      container,
      mode: 'leftright',
    });
  }

  _buildStatePayload() {
    const s = this.state;
    return {
      hx: Math.round(s.hx),
      gx: Math.round(s.gx),
      bx: Math.round(s.bx),
      by: Math.round(s.by),
      sH: s.scoreH,
      sG: s.scoreG,
      pl: Math.round(s.pauseLeft * 1000),
      pt: Math.round(s.pauseTotal * 1000),
      sd: s.serveDir,
      ls: s.lastScorer,
      sq: s.serveSeq,
    };
  }

  start() {
    this.lastTs = performance.now();
    const tick = (now) => {
      if (this.finished) return;
      const dt = Math.min(0.05, (now - this.lastTs) / 1000);
      this.lastTs = now;

      this._stepLocalInput(dt);
      if (this.isHost) {
        this._stepPhysics(dt);
      } else if (this.state.pauseLeft > 0) {
        // 게스트도 60fps로 서브 대기 카운트다운이 부드럽게 줄어들도록 로컬 보간
        this.state.pauseLeft = Math.max(0, this.state.pauseLeft - dt);
      }

      this._updateStatusBanner();

      this.syncAccum += dt;
      if (this.syncAccum >= 0.05) {
        // 20Hz 네트워크 송신
        this.syncAccum = 0;
        if (this.isHost) {
          this.ctx.sendEvent('pong:state', this._buildStatePayload(), { reliable: false });
        } else {
          this.ctx.sendEvent(
            'pong:input',
            { x: Math.round(this.localPaddleX) },
            { reliable: false }
          );
        }
      }

      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stepLocalInput(dt) {
    const vec = this.controlsHandle.getVector();
    if (vec.x !== 0) {
      const dir = this.isHost ? vec.x : -vec.x;
      this.localPaddleX = clamp(
        this.localPaddleX + dir * 380 * dt,
        PADDLE_W / 2 + 6,
        W - PADDLE_W / 2 - 6
      );
    }
    if (this.isHost) {
      this.state.hx = this.localPaddleX;
    }
  }

  _stepPhysics(dt) {
    const s = this.state;
    // 게스트 패들 부드럽게 추적 (서브 준비 텀 중에도 위치 선점 가능)
    s.gx = lerp(s.gx, this.guestInputX, Math.min(1, dt * 22));

    // 다음 라운드 / 서브 시작 전 대기 텀 처리
    if (s.pauseLeft > 0) {
      s.bx = W / 2;
      s.by = H / 2;
      s.pauseLeft = Math.max(0, s.pauseLeft - dt);
      if (s.pauseLeft === 0) {
        s.vx = s.pendingVx;
        s.vy = s.pendingVy;
        this.ctx.sound.playClick();
      }
      return;
    }

    s.bx += s.vx * dt;
    s.by += s.vy * dt;

    // 좌우 벽 반사
    if (s.bx - BALL_R < 4) {
      s.bx = 4 + BALL_R;
      s.vx = Math.abs(s.vx);
      this.ctx.sound.playBounce();
    } else if (s.bx + BALL_R > W - 4) {
      s.bx = W - 4 - BALL_R;
      s.vx = -Math.abs(s.vx);
      this.ctx.sound.playBounce();
    }

    // 호스트 패들 충돌 (아래)
    if (
      s.vy > 0 &&
      s.by + BALL_R >= HOST_Y - PADDLE_H / 2 &&
      s.by - BALL_R <= HOST_Y + PADDLE_H / 2 &&
      Math.abs(s.bx - s.hx) <= PADDLE_W / 2 + BALL_R
    ) {
      const offset = (s.bx - s.hx) / (PADDLE_W / 2);
      const speed = Math.min(620, Math.hypot(s.vx, s.vy) * 1.06 + 10);
      const angle = offset * 1.05;
      s.vx = Math.sin(angle) * speed;
      s.vy = -Math.cos(angle) * speed;
      s.by = HOST_Y - PADDLE_H / 2 - BALL_R - 1;
      this.ctx.sound.playHit();
    }

    // 게스트 패들 충돌 (위)
    if (
      s.vy < 0 &&
      s.by - BALL_R <= GUEST_Y + PADDLE_H / 2 &&
      s.by + BALL_R >= GUEST_Y - PADDLE_H / 2 &&
      Math.abs(s.bx - s.gx) <= PADDLE_W / 2 + BALL_R
    ) {
      const offset = (s.bx - s.gx) / (PADDLE_W / 2);
      const speed = Math.min(620, Math.hypot(s.vx, s.vy) * 1.06 + 10);
      const angle = offset * 1.05;
      s.vx = Math.sin(angle) * speed;
      s.vy = Math.cos(angle) * speed;
      s.by = GUEST_Y + PADDLE_H / 2 + BALL_R + 1;
      this.ctx.sound.playHit();
    }

    // 득점 판정
    if (s.by < -BALL_R) {
      s.scoreH += 1;
      this._onScored('host');
    } else if (s.by > H + BALL_R) {
      s.scoreG += 1;
      this._onScored('guest');
    }
  }

  _onScored(scorer) {
    this.ctx.sound.playScore();
    this._updateScoreUI(this.state.scoreH, this.state.scoreG);

    if (this.state.scoreH >= WIN_SCORE || this.state.scoreG >= WIN_SCORE) {
      this.finished = true;
      const winner = this.state.scoreH >= WIN_SCORE ? 'host' : 'guest';
      const payload = {
        winner,
        scoreA: this.state.scoreH,
        scoreB: this.state.scoreG,
        reason: `최종 스코어 ${this.state.scoreH} : ${this.state.scoreG}`,
      };
      this.ctx.sendEvent('pong:finish', payload, { reliable: true });
      this.ctx.finish(payload);
      return;
    }

    // 공 중앙 고정 + 다음 라운드(서브) 시작 전 잠깐의 준비 텀 부여
    const nextDir = scorer === 'host' ? -1 : 1;
    this.state.bx = W / 2;
    this.state.by = H / 2;
    this.state.vx = 0;
    this.state.vy = 0;
    this.state.pendingVx = (Math.random() < 0.5 ? 1 : -1) * 165;
    this.state.pendingVy = nextDir * 265;
    this.state.serveDir = nextDir;
    this.state.lastScorer = scorer;
    this.state.pauseLeft = POINT_SERVE_PAUSE_SEC;
    this.state.pauseTotal = POINT_SERVE_PAUSE_SEC;
    this.state.serveSeq += 1;

    // 게스트에게 즉시 점수 & 서브 대기 상태 동기화
    this.ctx.sendEvent('pong:state', this._buildStatePayload(), { reliable: true });
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'pong:input') {
      const x = event.payload?.x;
      if (typeof x === 'number') {
        this.guestInputX = clamp(x, PADDLE_W / 2 + 6, W - PADDLE_W / 2 - 6);
      }
      return;
    }

    if (!this.isHost && event.type === 'pong:state') {
      const p = event.payload;
      if (!p) return;
      if (p.sH !== this.state.scoreH || p.sG !== this.state.scoreG) {
        this.ctx.sound.playScore();
      }
      this.state.scoreH = p.sH;
      this.state.scoreG = p.sG;
      this.state.pauseLeft = typeof p.pl === 'number' ? Math.max(0, p.pl / 1000) : 0;
      this.state.pauseTotal =
        typeof p.pt === 'number' && p.pt > 0 ? p.pt / 1000 : POINT_SERVE_PAUSE_SEC;
      if (p.sd === 1 || p.sd === -1) this.state.serveDir = p.sd;
      if (p.ls === 'host' || p.ls === 'guest' || p.ls === null) this.state.lastScorer = p.ls;

      // 새 라운드/서브로 리셋된 경우 보간 버퍼 초기화하여 공이 중앙에 깔끔하게 정지
      if (typeof p.sq === 'number' && p.sq !== this.state.serveSeq) {
        this.state.serveSeq = p.sq;
        this.interpolator.reset();
      }

      this._updateScoreUI(p.sH, p.sG);
      this.interpolator.push(p);
      return;
    }

    if (!this.isHost && event.type === 'pong:finish') {
      this.finished = true;
      this.ctx.finish(event.payload);
    }
  }

  _updateScoreUI(sH, sG) {
    if (!this.scoreBannerEl) return;
    this.scoreBannerEl.textContent = `${this.ctx.hostName} ${sH} : ${sG} ${this.ctx.guestName}`;
  }

  _updateStatusBanner() {
    if (!this.statusTextEl) return;
    if (this.state.pauseLeft > 0) {
      const sec = this.state.pauseLeft.toFixed(1);
      this.statusTextEl.textContent = this.state.lastScorer
        ? `다음 라운드 준비 중 (${sec}초) · 패들을 미리 움직여 대기하세요`
        : `첫 서브 준비 중 (${sec}초)`;
    } else {
      this.statusTextEl.textContent = `먼저 ${WIN_SCORE}점 승리 (아래 패들이 내 패들입니다)`;
    }
  }

  render() {
    if (!this.g) return;
    const g = this.g;
    const isRezero =
      typeof document !== 'undefined' && document.documentElement.dataset.theme === 'rezero';

    let hx = this.state.hx;
    let gx = this.state.gx;
    let bx = this.state.bx;
    let by = this.state.by;

    if (!this.isHost && this.interpolator.curr) {
      const t = this.interpolator.getAlpha();
      const prev = this.interpolator.prev;
      const curr = this.interpolator.curr;
      hx = lerp(prev.hx, curr.hx, t);
      bx = this.state.pauseLeft > 0 ? W / 2 : lerp(prev.bx, curr.bx, t);
      by = this.state.pauseLeft > 0 ? H / 2 : lerp(prev.by, curr.by, t);
      // 게스트 본인 패들은 입력 지연 없이 로컬 즉시 반응 + 부드러운 보정
      gx = lerp(this.localPaddleX, curr.gx, 0.25);
    }

    const palette = isRezero
      ? {
          bg: '#0e0a21',
          centerLine: 'rgba(196, 181, 253, 0.22)',
          border: 'rgba(167, 139, 250, 0.45)',
          host: '#a78bfa',
          guest: '#38bdf8',
          ball: '#f5f3ff',
          ballGlow: '#c4b5fd',
          arrow: '#c4b5fd',
        }
      : {
          bg: '#070b14',
          centerLine: 'rgba(255,255,255,0.12)',
          border: 'rgba(34, 211, 238, 0.28)',
          host: '#22d3ee',
          guest: '#fb7185',
          ball: '#f8fafc',
          ballGlow: '#ffffff',
          arrow: '#38bdf8',
        };

    g.save();
    g.fillStyle = palette.bg;
    g.fillRect(0, 0, W, H);

    if (isRezero) {
      const aura = g.createRadialGradient(W / 2, H / 2, 16, W / 2, H / 2, H * 0.55);
      aura.addColorStop(0, 'rgba(139, 92, 246, 0.16)');
      aura.addColorStop(1, 'rgba(14, 10, 33, 0)');
      g.fillStyle = aura;
      g.fillRect(0, 0, W, H);
    }

    // 게스트는 180도 회전해 자신의 패들을 아래에서 조작
    if (!this.isHost) {
      g.translate(W, H);
      g.rotate(Math.PI);
    }

    // 코트 중앙선
    g.strokeStyle = palette.centerLine;
    g.lineWidth = 2;
    g.setLineDash([8, 8]);
    g.beginPath();
    g.moveTo(12, H / 2);
    g.lineTo(W - 12, H / 2);
    g.stroke();
    g.setLineDash([]);

    // 외곽선
    g.strokeStyle = palette.border;
    g.lineWidth = 3;
    g.strokeRect(2, 2, W - 4, H - 4);

    // 서브 준비 텀 중: 중앙 파동 링 + 발사 방향 화살표 (회전 좌표계 내라 양쪽 모두 직관적)
    if (this.state.pauseLeft > 0) {
      const ratio = clamp(this.state.pauseLeft / Math.max(0.01, this.state.pauseTotal), 0, 1);
      const pulse = 1 + Math.sin((1 - ratio) * Math.PI * 4) * 0.12;
      g.save();
      g.strokeStyle = palette.arrow;
      g.globalAlpha = 0.55;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(W / 2, H / 2, 20 * pulse, 0, Math.PI * 2);
      g.stroke();

      // 서브 방향 화살표
      const dir = this.state.serveDir || 1;
      const tipY = H / 2 + dir * 42;
      const baseY = H / 2 + dir * 24;
      g.globalAlpha = 0.85;
      g.lineWidth = 3;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(W / 2, baseY);
      g.lineTo(W / 2, tipY);
      g.moveTo(W / 2 - 7, tipY - dir * 8);
      g.lineTo(W / 2, tipY);
      g.lineTo(W / 2 + 7, tipY - dir * 8);
      g.stroke();
      g.restore();
    }

    // 호스트 패들
    g.fillStyle = palette.host;
    g.shadowColor = palette.host;
    g.shadowBlur = 12;
    g.fillRect(hx - PADDLE_W / 2, HOST_Y - PADDLE_H / 2, PADDLE_W, PADDLE_H);

    // 게스트 패들
    g.fillStyle = palette.guest;
    g.shadowColor = palette.guest;
    g.shadowBlur = 12;
    g.fillRect(gx - PADDLE_W / 2, GUEST_Y - PADDLE_H / 2, PADDLE_W, PADDLE_H);

    // 공
    g.fillStyle = palette.ball;
    g.shadowColor = palette.ballGlow;
    g.shadowBlur = 14;
    g.beginPath();
    g.arc(bx, by, BALL_R, 0, Math.PI * 2);
    g.fill();

    g.restore();

    // 서브 준비 오버레이 배너 (회전 해제된 정방향 좌표계에 그려 게스트 글자도 정방향 표시)
    if (this.state.pauseLeft > 0) {
      const ratio = clamp(this.state.pauseLeft / Math.max(0.01, this.state.pauseTotal), 0, 1);
      const isTowardMe =
        (this.isHost && this.state.serveDir === 1) ||
        (!this.isHost && this.state.serveDir === -1);
      const scorerName =
        this.state.lastScorer === 'host'
          ? this.ctx.hostName
          : this.state.lastScorer === 'guest'
            ? this.ctx.guestName
            : null;

      const headline = scorerName ? `${scorerName} 득점!` : '라운드 시작 준비';
      const subline = `${isTowardMe ? '내 쪽으로 서브' : '상대 쪽으로 서브'} · ${this.state.pauseLeft.toFixed(1)}s`;

      g.save();
      const boxW = 248;
      const boxH = 68;
      const boxX = (W - boxW) / 2;
      const boxY = H / 2 - 118;

      g.fillStyle = isRezero ? 'rgba(20, 15, 42, 0.88)' : 'rgba(15, 23, 42, 0.86)';
      g.strokeStyle = isRezero ? 'rgba(167, 139, 250, 0.55)' : 'rgba(56, 189, 248, 0.45)';
      g.lineWidth = 1.5;
      g.beginPath();
      if (typeof g.roundRect === 'function') {
        g.roundRect(boxX, boxY, boxW, boxH, 14);
      } else {
        g.rect(boxX, boxY, boxW, boxH);
      }
      g.fill();
      g.stroke();

      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#f8fafc';
      g.font = '700 15px "Noto Sans KR", sans-serif';
      g.fillText(headline, W / 2, boxY + 23);

      g.fillStyle = isRezero ? '#c4b5fd' : '#7dd3fc';
      g.font = '600 12px "JetBrains Mono", "Noto Sans KR", sans-serif';
      g.fillText(subline, W / 2, boxY + 44);

      // 진행 바
      const barW = boxW - 32;
      const barX = boxX + 16;
      const barY = boxY + boxH - 9;
      g.fillStyle = 'rgba(255, 255, 255, 0.14)';
      g.fillRect(barX, barY, barW, 3);
      g.fillStyle = isRezero ? '#a78bfa' : '#22d3ee';
      g.fillRect(barX, barY, barW * (1 - ratio), 3);
      g.restore();
    }
  }

  destroy() {
    this.finished = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.controlsHandle) {
      this.controlsHandle.destroy();
      this.controlsHandle = null;
    }
  }
}

registerGame(new PongGame());
