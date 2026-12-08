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

class PongGame {
  constructor() {
    this.id = 'pong';
    this.name = '퐁';
    this.icon = '🏓';
    this.category = 'realtime';
    this.duration = '1~2분';
    this.networkType = 'realtime';
    this.description =
      '패들로 공을 받아치면 속도가 점점 빨라집니다. 상대 뒤로 공을 넘겨 먼저 7점을 따내면 승리합니다.';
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
      vx: 190,
      vy: 260,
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

    this.state = {
      hx: W / 2,
      gx: W / 2,
      bx: W / 2,
      by: H / 2,
      vx: (Math.random() < 0.5 ? 1 : -1) * 165,
      vy: (ctx.firstTurnRole === 'host' ? 1 : -1) * 260,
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
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = `먼저 ${WIN_SCORE}점 승리 (아래 패들이 내 패들입니다)`;
    this.scoreBannerEl = document.createElement('div');
    this.scoreBannerEl.className = 'turn-timer';
    this.scoreBannerEl.textContent = `${hostName} 0 : 0 ${guestName}`;
    banner.append(title, this.scoreBannerEl);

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

  start() {
    this.lastTs = performance.now();
    const tick = (now) => {
      if (this.finished) return;
      const dt = Math.min(0.05, (now - this.lastTs) / 1000);
      this.lastTs = now;

      this._stepLocalInput(dt);
      if (this.isHost) {
        this._stepPhysics(dt);
      }

      this.syncAccum += dt;
      if (this.syncAccum >= 0.05) {
        // 20Hz 네트워크 송신
        this.syncAccum = 0;
        if (this.isHost) {
          this.ctx.sendEvent(
            'pong:state',
            {
              hx: Math.round(this.state.hx),
              gx: Math.round(this.state.gx),
              bx: Math.round(this.state.bx),
              by: Math.round(this.state.by),
              sH: this.state.scoreH,
              sG: this.state.scoreG,
            },
            { reliable: false }
          );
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
    // 게스트 패들 부드럽게 추적
    s.gx = lerp(s.gx, this.guestInputX, Math.min(1, dt * 22));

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

    // 공 중앙 리셋
    this.state.bx = W / 2;
    this.state.by = H / 2;
    this.state.vx = (Math.random() < 0.5 ? 1 : -1) * 165;
    this.state.vy = (scorer === 'host' ? -1 : 1) * 265;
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

  render() {
    if (!this.g) return;
    const g = this.g;

    let hx = this.state.hx;
    let gx = this.state.gx;
    let bx = this.state.bx;
    let by = this.state.by;

    if (!this.isHost && this.interpolator.curr) {
      const t = this.interpolator.getAlpha();
      const prev = this.interpolator.prev;
      const curr = this.interpolator.curr;
      hx = lerp(prev.hx, curr.hx, t);
      bx = lerp(prev.bx, curr.bx, t);
      by = lerp(prev.by, curr.by, t);
      // 게스트 본인 패들은 입력 지연 없이 로컬 즉시 반응 + 부드러운 보정
      gx = lerp(this.localPaddleX, curr.gx, 0.25);
    }

    g.save();
    g.fillStyle = '#070b14';
    g.fillRect(0, 0, W, H);

    // 게스트는 180도 회전해 자신의 패들을 아래에서 조작
    if (!this.isHost) {
      g.translate(W, H);
      g.rotate(Math.PI);
    }

    // 코트 중앙선
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 2;
    g.setLineDash([8, 8]);
    g.beginPath();
    g.moveTo(12, H / 2);
    g.lineTo(W - 12, H / 2);
    g.stroke();
    g.setLineDash([]);

    // 외곽선
    g.strokeStyle = 'rgba(34, 211, 238, 0.28)';
    g.lineWidth = 3;
    g.strokeRect(2, 2, W - 4, H - 4);

    // 호스트 패들 (시안)
    g.fillStyle = '#22d3ee';
    g.shadowColor = '#22d3ee';
    g.shadowBlur = 12;
    g.fillRect(hx - PADDLE_W / 2, HOST_Y - PADDLE_H / 2, PADDLE_W, PADDLE_H);

    // 게스트 패들 (코랄)
    g.fillStyle = '#fb7185';
    g.shadowColor = '#fb7185';
    g.shadowBlur = 12;
    g.fillRect(gx - PADDLE_W / 2, GUEST_Y - PADDLE_H / 2, PADDLE_W, PADDLE_H);

    // 공
    g.fillStyle = '#f8fafc';
    g.shadowColor = '#ffffff';
    g.shadowBlur = 14;
    g.beginPath();
    g.arc(bx, by, BALL_R, 0, Math.PI * 2);
    g.fill();

    g.restore();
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
