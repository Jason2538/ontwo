/**
 * 게임 플러그인 8: 에어하키 (실시간 20Hz 호스트 권위 + 게스트 보간 · 먼저 5점 승리)
 */
import { clamp, createArcadeControls, lerp, SnapshotInterpolator } from '../core/realtime.js';
import { registerGame } from './registry.js';

const W = 360;
const H = 540;
const GOAL_W = 136;
const PADDLE_R = 24;
const PUCK_R = 14;
const WIN_SCORE = 5;

class AirHockeyGame {
  constructor() {
    this.id = 'airhockey';
    this.name = '에어하키';
    this.icon = '🏒';
    this.category = 'realtime';
    this.duration = '1~2분';
    this.networkType = 'realtime';
    this.description =
      '벽 반사를 활용해 퍽을 상대 골대에 밀어 넣으세요. 먼저 5점을 기록하는 쪽이 승리합니다.';
    this.controls = '모바일: 패들 직접 터치 드래그 / PC: 마우스 드래그 또는 WASD';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.rafId = null;
    this.lastTs = 0;
    this.syncAccum = 0;

    this.state = {
      hx: W / 2,
      hy: H - 75,
      hvx: 0,
      hvy: 0,
      gx: W / 2,
      gy: 75,
      gvx: 0,
      gvy: 0,
      px: W / 2,
      py: H / 2,
      pvx: 0,
      pvy: 0,
      sH: 0,
      sG: 0,
    };

    this.localTarget = { x: W / 2, y: H - 75 };
    this.guestTarget = { x: W / 2, y: 75 };
    this.interpolator = new SnapshotInterpolator(50);

    this.canvas = null;
    this.g = null;
    this.controlsHandle = null;
    this.scoreBannerEl = null;
    this.pointerDown = false;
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
      hy: H - 75,
      hvx: 0,
      hvy: 0,
      gx: W / 2,
      gy: 75,
      gvx: 0,
      gvy: 0,
      px: W / 2,
      py: H / 2,
      pvx: (Math.random() < 0.5 ? 1 : -1) * 90,
      pvy: (ctx.firstTurnRole === 'host' ? 1 : -1) * 140,
      sH: 0,
      sG: 0,
    };

    this.localTarget = this.isHost ? { x: W / 2, y: H - 75 } : { x: W / 2, y: 75 };
    this.guestTarget = { x: W / 2, y: 75 };
    this._buildDOM();
  }

  _buildDOM() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'turn-banner is-my-turn';
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = `먼저 ${WIN_SCORE}골 승리 · 내 진영에서 패들을 움직이세요`;
    this.scoreBannerEl = document.createElement('div');
    this.scoreBannerEl.className = 'turn-timer';
    this.scoreBannerEl.textContent = `${hostName} 0 : 0 ${guestName}`;
    banner.append(title, this.scoreBannerEl);

    const wrap = document.createElement('div');
    wrap.className = 'board-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas';
    const scale = Math.min((container.clientWidth - 16) / W, (window.innerHeight - 280) / H, 1.05);
    const dispW = Math.max(240, Math.round(W * scale));
    const dispH = Math.round((dispW / W) * H);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${dispW}px`;
    this.canvas.style.height = `${dispH}px`;
    this.canvas.width = Math.floor(W * dpr);
    this.canvas.height = Math.floor(H * dpr);
    this.g = this.canvas.getContext('2d');
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const movePointer = (clientX, clientY) => {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const rx = clamp((clientX - rect.left) / rect.width, 0, 1);
      const ry = clamp((clientY - rect.top) / rect.height, 0, 1);
      const wx = this.isHost ? rx * W : (1 - rx) * W;
      const wy = this.isHost ? ry * H : (1 - ry) * H;
      this.localTarget = this._clampToHalf(wx, wy, this.isHost);
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      this.pointerDown = true;
      this.canvas.setPointerCapture(e.pointerId);
      movePointer(e.clientX, e.clientY);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (this.pointerDown || e.pointerType === 'mouse') {
        movePointer(e.clientX, e.clientY);
      }
    });
    this.canvas.addEventListener('pointerup', () => {
      this.pointerDown = false;
    });

    wrap.appendChild(this.canvas);
    container.append(banner, wrap);

    // PC 키보드 지원용 (모바일에서는 캔버스 직접 드래그가 메인)
    this.controlsHandle = createArcadeControls({
      container,
      mode: 'none',
    });
  }

  _clampToHalf(x, y, isHostSide) {
    const cx = clamp(x, PADDLE_R + 6, W - PADDLE_R - 6);
    const cy = isHostSide
      ? clamp(y, H / 2 + PADDLE_R + 4, H - PADDLE_R - 8)
      : clamp(y, PADDLE_R + 8, H / 2 - PADDLE_R - 4);
    return { x: cx, y: cy };
  }

  start() {
    this.lastTs = performance.now();
    const tick = (now) => {
      if (this.finished) return;
      const dt = Math.min(0.04, (now - this.lastTs) / 1000);
      this.lastTs = now;

      const vec = this.controlsHandle.getVector();
      if (vec.x !== 0 || vec.y !== 0) {
        const dx = (this.isHost ? vec.x : -vec.x) * 380 * dt;
        const dy = (this.isHost ? vec.y : -vec.y) * 380 * dt;
        this.localTarget = this._clampToHalf(
          this.localTarget.x + dx,
          this.localTarget.y + dy,
          this.isHost
        );
      }

      if (this.isHost) {
        this._stepPhysics(dt);
      }

      this.syncAccum += dt;
      if (this.syncAccum >= 0.05) {
        this.syncAccum = 0;
        if (this.isHost) {
          this.ctx.sendEvent(
            'ah:state',
            {
              hx: Math.round(this.state.hx),
              hy: Math.round(this.state.hy),
              gx: Math.round(this.state.gx),
              gy: Math.round(this.state.gy),
              px: Math.round(this.state.px),
              py: Math.round(this.state.py),
              sH: this.state.sH,
              sG: this.state.sG,
            },
            { reliable: false }
          );
        } else {
          this.ctx.sendEvent(
            'ah:input',
            { x: Math.round(this.localTarget.x), y: Math.round(this.localTarget.y) },
            { reliable: false }
          );
        }
      }

      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stepPhysics(dt) {
    const s = this.state;

    // 패들 위치 및 속도 갱신
    const prevHx = s.hx;
    const prevHy = s.hy;
    s.hx = lerp(s.hx, this.localTarget.x, Math.min(1, dt * 26));
    s.hy = lerp(s.hy, this.localTarget.y, Math.min(1, dt * 26));
    s.hvx = (s.hx - prevHx) / Math.max(dt, 0.008);
    s.hvy = (s.hy - prevHy) / Math.max(dt, 0.008);

    const prevGx = s.gx;
    const prevGy = s.gy;
    s.gx = lerp(s.gx, this.guestTarget.x, Math.min(1, dt * 22));
    s.gy = lerp(s.gy, this.guestTarget.y, Math.min(1, dt * 22));
    s.gvx = (s.gx - prevGx) / Math.max(dt, 0.008);
    s.gvy = (s.gy - prevGy) / Math.max(dt, 0.008);

    // 퍽 이동 + 약한 마찰
    s.px += s.pvx * dt;
    s.py += s.pvy * dt;
    const friction = Math.pow(0.992, dt * 60);
    s.pvx *= friction;
    s.pvy *= friction;

    // 패들-퍽 탄성 충돌
    this._collidePaddle(s.hx, s.hy, s.hvx, s.hvy);
    this._collidePaddle(s.gx, s.gy, s.gvx, s.gvy);

    // 최대 속도 제한
    const maxSpd = 760;
    const spd = Math.hypot(s.pvx, s.pvy);
    if (spd > maxSpd) {
      s.pvx = (s.pvx / spd) * maxSpd;
      s.pvy = (s.pvy / spd) * maxSpd;
    }

    // 좌우 벽 반사
    if (s.px - PUCK_R < 6) {
      s.px = 6 + PUCK_R;
      s.pvx = Math.abs(s.pvx) * 0.94;
      this.ctx.sound.playBounce();
    } else if (s.px + PUCK_R > W - 6) {
      s.px = W - 6 - PUCK_R;
      s.pvx = -Math.abs(s.pvx) * 0.94;
      this.ctx.sound.playBounce();
    }

    // 골대 구간 체크
    const inGoalX = s.px > (W - GOAL_W) / 2 && s.px < (W + GOAL_W) / 2;

    if (s.py - PUCK_R < 6) {
      if (inGoalX) {
        if (s.py < -PUCK_R) {
          s.sH += 1;
          this._onGoal('host');
        }
      } else {
        s.py = 6 + PUCK_R;
        s.pvy = Math.abs(s.pvy) * 0.94;
        this.ctx.sound.playBounce();
      }
    } else if (s.py + PUCK_R > H - 6) {
      if (inGoalX) {
        if (s.py > H + PUCK_R) {
          s.sG += 1;
          this._onGoal('guest');
        }
      } else {
        s.py = H - 6 - PUCK_R;
        s.pvy = -Math.abs(s.pvy) * 0.94;
        this.ctx.sound.playBounce();
      }
    }
  }

  _collidePaddle(mx, my, mvx, mvy) {
    const s = this.state;
    const dx = s.px - mx;
    const dy = s.py - my;
    const dist = Math.hypot(dx, dy);
    const minDist = PADDLE_R + PUCK_R;
    if (dist > 0 && dist < minDist) {
      const nx = dx / dist;
      const ny = dy / dist;
      // 겹침 해소
      s.px = mx + nx * (minDist + 1);
      s.py = my + ny * (minDist + 1);

      const relVx = s.pvx - mvx;
      const relVy = s.pvy - mvy;
      const dot = relVx * nx + relVy * ny;
      if (dot < 0) {
        const impulse = -1.75 * dot;
        s.pvx += impulse * nx + mvx * 0.45;
        s.pvy += impulse * ny + mvy * 0.45;
        this.ctx.sound.playHit();
      }
    }
  }

  _onGoal(scorer) {
    this.ctx.sound.playScore();
    this._updateScoreUI(this.state.sH, this.state.sG);

    if (this.state.sH >= WIN_SCORE || this.state.sG >= WIN_SCORE) {
      this.finished = true;
      const winner = this.state.sH >= WIN_SCORE ? 'host' : 'guest';
      const payload = {
        winner,
        scoreA: this.state.sH,
        scoreB: this.state.sG,
        reason: `최종 스코어 ${this.state.sH} : ${this.state.sG}`,
      };
      this.ctx.sendEvent('ah:finish', payload, { reliable: true });
      this.ctx.finish(payload);
      return;
    }

    // 중앙 리셋 (실점한 쪽으로 살짝 굴려줌)
    this.state.px = W / 2;
    this.state.py = scorer === 'host' ? H * 0.36 : H * 0.64;
    this.state.pvx = 0;
    this.state.pvy = 0;
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'ah:input') {
      const { x, y } = event.payload || {};
      if (typeof x === 'number' && typeof y === 'number') {
        this.guestTarget = this._clampToHalf(x, y, false);
      }
      return;
    }

    if (!this.isHost && event.type === 'ah:state') {
      const p = event.payload;
      if (!p) return;
      if (p.sH !== this.state.sH || p.sG !== this.state.sG) {
        this.ctx.sound.playScore();
      }
      this.state.sH = p.sH;
      this.state.sG = p.sG;
      this._updateScoreUI(p.sH, p.sG);
      this.interpolator.push(p);
      return;
    }

    if (!this.isHost && event.type === 'ah:finish') {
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

    let { hx, hy, gx, gy, px, py } = this.state;
    if (!this.isHost && this.interpolator.curr) {
      const t = this.interpolator.getAlpha();
      const prev = this.interpolator.prev;
      const curr = this.interpolator.curr;
      hx = lerp(prev.hx, curr.hx, t);
      hy = lerp(prev.hy, curr.hy, t);
      px = lerp(prev.px, curr.px, t);
      py = lerp(prev.py, curr.py, t);
      gx = lerp(this.localTarget.x, curr.gx, 0.25);
      gy = lerp(this.localTarget.y, curr.gy, 0.25);
    }

    g.save();
    g.fillStyle = '#09111f';
    g.fillRect(0, 0, W, H);

    if (!this.isHost) {
      g.translate(W, H);
      g.rotate(Math.PI);
    }

    // 링크 라인
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(6, H / 2);
    g.lineTo(W - 6, H / 2);
    g.stroke();

    g.beginPath();
    g.arc(W / 2, H / 2, 48, 0, Math.PI * 2);
    g.stroke();

    // 외곽 벽 (골대 제외)
    const gx1 = (W - GOAL_W) / 2;
    const gx2 = (W + GOAL_W) / 2;
    g.strokeStyle = 'rgba(34, 211, 238, 0.4)';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(gx1, 3);
    g.lineTo(3, 3);
    g.lineTo(3, H - 3);
    g.lineTo(gx1, H - 3);
    g.moveTo(gx2, 3);
    g.lineTo(W - 3, 3);
    g.lineTo(W - 3, H - 3);
    g.lineTo(gx2, H - 3);
    g.stroke();

    // 골대 하이라이트
    g.fillStyle = 'rgba(251, 113, 133, 0.22)';
    g.fillRect(gx1, 0, GOAL_W, 8);
    g.fillStyle = 'rgba(34, 211, 238, 0.22)';
    g.fillRect(gx1, H - 8, GOAL_W, 8);

    // 호스트 패들 (시안)
    this._drawMallet(g, hx, hy, '#22d3ee');
    // 게스트 패들 (코랄)
    this._drawMallet(g, gx, gy, '#fb7185');

    // 퍽
    g.fillStyle = '#fbbf24';
    g.shadowColor = '#fbbf24';
    g.shadowBlur = 12;
    g.beginPath();
    g.arc(px, py, PUCK_R, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;

    g.restore();
  }

  _drawMallet(g, x, y, color) {
    g.fillStyle = color;
    g.shadowColor = color;
    g.shadowBlur = 12;
    g.beginPath();
    g.arc(x, y, PADDLE_R, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;

    g.strokeStyle = '#07101d';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(x, y, PADDLE_R * 0.48, 0, Math.PI * 2);
    g.stroke();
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

registerGame(new AirHockeyGame());
