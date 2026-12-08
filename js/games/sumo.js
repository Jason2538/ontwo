/**
 * 게임 플러그인 10: 스모 밀어내기 (원형 경기장 · 대시 쿨타임 · 3판 2선승 · 20Hz 호스트 권위)
 */
import { createArcadeControls, lerp, SnapshotInterpolator } from '../core/realtime.js';
import { registerGame } from './registry.js';

const SIZE = 420;
const CX = SIZE / 2;
const CY = SIZE / 2;
const RING_R = 178;
const PLAYER_R = 24;
const DASH_COOLDOWN = 2.2;

class SumoGame {
  constructor() {
    this.id = 'sumo';
    this.name = '스모 밀어내기';
    this.icon = '🤼';
    this.category = 'realtime';
    this.duration = '1~2분';
    this.networkType = 'realtime';
    this.description =
      '원형 링에서 대시와 몸싸움으로 상대를 경기장 밖으로 밀어내세요. 먼저 2라운드를 따내면 승리합니다.';
    this.controls = '모바일: 조이스틱 + 대시 버튼 / PC: WASD·방향키 + Space';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.rafId = null;
    this.lastTs = 0;
    this.syncAccum = 0;
    this.roundPause = 0;

    this.state = {
      hx: CX - 70, hy: CY, hvx: 0, hvy: 0, hCd: 0,
      gx: CX + 70, gy: CY, gvx: 0, gvy: 0, gCd: 0,
      winsH: 0, winsG: 0,
    };

    this.guestVec = { x: 0, y: 0 };
    this.guestDashQueued = false;
    this.hostDashQueued = false;
    this.interpolator = new SnapshotInterpolator(50);

    this.canvas = null;
    this.g = null;
    this.controlsHandle = null;
    this.scoreBannerEl = null;
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;
    this.syncAccum = 0;
    this.roundPause = 0;
    this.guestVec = { x: 0, y: 0 };
    this.guestDashQueued = false;
    this.hostDashQueued = false;
    this.interpolator.reset();

    this.state = {
      hx: CX - 72, hy: CY, hvx: 0, hvy: 0, hCd: 0,
      gx: CX + 72, gy: CY, gvx: 0, gvy: 0, gCd: 0,
      winsH: 0, winsG: 0,
    };

    this._buildDOM();
  }

  _buildDOM() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'turn-banner is-my-turn';
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = `3판 2선승 · 상대를 원형 링 밖으로 밀어내세요!`;
    this.scoreBannerEl = document.createElement('div');
    this.scoreBannerEl.className = 'turn-timer';
    this.scoreBannerEl.textContent = `${hostName} 0 : 0 ${guestName}`;
    banner.append(title, this.scoreBannerEl);

    const wrap = document.createElement('div');
    wrap.className = 'board-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas';
    const disp = Math.max(250, Math.min(container.clientWidth - 16, window.innerHeight - 330, SIZE));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${disp}px`;
    this.canvas.style.height = `${disp}px`;
    this.canvas.width = Math.floor(SIZE * dpr);
    this.canvas.height = Math.floor(SIZE * dpr);
    this.g = this.canvas.getContext('2d');
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    wrap.appendChild(this.canvas);

    container.append(banner, wrap);

    this.controlsHandle = createArcadeControls({
      container,
      mode: 'joystick',
      actionLabel: '대시!',
      onAction: () => {
        if (this.finished) return;
        if (this.isHost) {
          this.hostDashQueued = true;
        } else {
          this.ctx.sendEvent('sumo:dash', {}, { reliable: false });
        }
      },
    });
  }

  start() {
    this.lastTs = performance.now();
    const tick = (now) => {
      if (this.finished) return;
      const dt = Math.min(0.04, (now - this.lastTs) / 1000);
      this.lastTs = now;

      const myVec = this.controlsHandle.getVector();

      if (this.isHost) {
        this._stepPhysics(dt, myVec);
      }

      const myCd = this.isHost ? this.state.hCd : this.state.gCd;
      this.controlsHandle.setActionCooldown(
        myCd > 0 ? myCd / DASH_COOLDOWN : 0,
        myCd > 0 ? `대시 ${myCd.toFixed(1)}s` : '대시!'
      );

      this.syncAccum += dt;
      if (this.syncAccum >= 0.05) {
        this.syncAccum = 0;
        if (this.isHost) {
          this.ctx.sendEvent(
            'sumo:state',
            {
              hx: Math.round(this.state.hx),
              hy: Math.round(this.state.hy),
              gx: Math.round(this.state.gx),
              gy: Math.round(this.state.gy),
              hCd: Number(this.state.hCd.toFixed(1)),
              gCd: Number(this.state.gCd.toFixed(1)),
              wH: this.state.winsH,
              wG: this.state.winsG,
            },
            { reliable: false }
          );
        } else {
          this.ctx.sendEvent(
            'sumo:input',
            { x: Number(myVec.x.toFixed(2)), y: Number(myVec.y.toFixed(2)) },
            { reliable: false }
          );
        }
      }

      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stepPhysics(dt, hostVec) {
    const s = this.state;
    if (this.roundPause > 0) {
      this.roundPause -= dt;
      return;
    }

    s.hCd = Math.max(0, s.hCd - dt);
    s.gCd = Math.max(0, s.gCd - dt);

    const accel = 580;
    s.hvx += hostVec.x * accel * dt;
    s.hvy += hostVec.y * accel * dt;
    s.gvx += this.guestVec.x * accel * dt;
    s.gvy += this.guestVec.y * accel * dt;

    // 대시 발동
    if (this.hostDashQueued) {
      this.hostDashQueued = false;
      if (s.hCd <= 0) {
        const dx = hostVec.x !== 0 || hostVec.y !== 0 ? hostVec.x : s.gx - s.hx;
        const dy = hostVec.x !== 0 || hostVec.y !== 0 ? hostVec.y : s.gy - s.hy;
        const len = Math.hypot(dx, dy) || 1;
        s.hvx += (dx / len) * 390;
        s.hvy += (dy / len) * 390;
        s.hCd = DASH_COOLDOWN;
        this.ctx.sound.playHit();
      }
    }

    if (this.guestDashQueued) {
      this.guestDashQueued = false;
      if (s.gCd <= 0) {
        const dx = this.guestVec.x !== 0 || this.guestVec.y !== 0 ? this.guestVec.x : s.hx - s.gx;
        const dy = this.guestVec.x !== 0 || this.guestVec.y !== 0 ? this.guestVec.y : s.hy - s.gy;
        const len = Math.hypot(dx, dy) || 1;
        s.gvx += (dx / len) * 390;
        s.gvy += (dy / len) * 390;
        s.gCd = DASH_COOLDOWN;
        this.ctx.sound.playHit();
      }
    }

    const drag = Math.pow(0.91, dt * 60);
    s.hvx *= drag;
    s.hvy *= drag;
    s.gvx *= drag;
    s.gvy *= drag;

    s.hx += s.hvx * dt;
    s.hy += s.hvy * dt;
    s.gx += s.gvx * dt;
    s.gy += s.gvy * dt;

    // 두 스모 선수 충돌 & 넉백
    const dx = s.gx - s.hx;
    const dy = s.gy - s.hy;
    const dist = Math.hypot(dx, dy);
    const minDist = PLAYER_R * 2;
    if (dist > 0 && dist < minDist) {
      const nx = dx / dist;
      const ny = dy / dist;
      const overlap = (minDist - dist) * 0.52;
      s.hx -= nx * overlap;
      s.hy -= ny * overlap;
      s.gx += nx * overlap;
      s.gy += ny * overlap;

      const relVx = s.hvx - s.gvx;
      const relVy = s.hvy - s.gvy;
      const impact = relVx * nx + relVy * ny;
      if (impact > 0) {
        const push = impact * 1.15 + 110;
        s.gvx += nx * push;
        s.gvy += ny * push;
        s.hvx -= nx * push * 0.65;
        s.hvy -= ny * push * 0.65;
        this.ctx.sound.playBounce();
      }
    }

    // 링 아웃 판정
    const hOut = Math.hypot(s.hx - CX, s.hy - CY) > RING_R;
    const gOut = Math.hypot(s.gx - CX, s.gy - CY) > RING_R;
    if (hOut || gOut) {
      if (gOut && !hOut) s.winsH += 1;
      else if (hOut && !gOut) s.winsG += 1;
      this.ctx.sound.playScore();
      this._updateScoreUI(s.winsH, s.winsG);

      if (s.winsH >= 2 || s.winsG >= 2) {
        this.finished = true;
        const winner = s.winsH >= 2 ? 'host' : 'guest';
        const payload = {
          winner,
          scoreA: s.winsH,
          scoreB: s.winsG,
          reason: `링 아웃 3판 2선승 결과 ${s.winsH} : ${s.winsG}`,
        };
        this.ctx.sendEvent('sumo:finish', payload, { reliable: true });
        this.ctx.finish(payload);
        return;
      }

      // 다음 라운드 리셋
      s.hx = CX - 72; s.hy = CY; s.hvx = 0; s.hvy = 0; s.hCd = 0;
      s.gx = CX + 72; s.gy = CY; s.gvx = 0; s.gvy = 0; s.gCd = 0;
      this.roundPause = 0.85;
    }
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'sumo:input') {
      const p = event.payload;
      if (p && typeof p.x === 'number' && typeof p.y === 'number') {
        this.guestVec = { x: p.x, y: p.y };
      }
      return;
    }

    if (this.isHost && event.type === 'sumo:dash') {
      this.guestDashQueued = true;
      return;
    }

    if (!this.isHost && event.type === 'sumo:state') {
      const p = event.payload;
      if (!p) return;
      if (p.wH !== this.state.winsH || p.wG !== this.state.winsG) {
        this.ctx.sound.playScore();
      }
      this.state.winsH = p.wH;
      this.state.winsG = p.wG;
      this.state.hCd = p.hCd;
      this.state.gCd = p.gCd;
      this._updateScoreUI(p.wH, p.wG);
      this.interpolator.push(p);
      return;
    }

    if (!this.isHost && event.type === 'sumo:finish') {
      this.finished = true;
      this.ctx.finish(event.payload);
    }
  }

  _updateScoreUI(wH, wG) {
    if (this.scoreBannerEl) {
      this.scoreBannerEl.textContent = `${this.ctx.hostName} ${wH} : ${wG} ${this.ctx.guestName}`;
    }
  }

  render() {
    if (!this.g) return;
    const g = this.g;

    let { hx, hy, gx, gy } = this.state;
    if (!this.isHost && this.interpolator.curr) {
      const t = this.interpolator.getAlpha();
      hx = lerp(this.interpolator.prev.hx, this.interpolator.curr.hx, t);
      hy = lerp(this.interpolator.prev.hy, this.interpolator.curr.hy, t);
      gx = lerp(this.interpolator.prev.gx, this.interpolator.curr.gx, t);
      gy = lerp(this.interpolator.prev.gy, this.interpolator.curr.gy, t);
    }

    g.fillStyle = '#080c15';
    g.fillRect(0, 0, SIZE, SIZE);

    // 원형 스모 도효 링
    g.fillStyle = '#151e33';
    g.beginPath();
    g.arc(CX, CY, RING_R, 0, Math.PI * 2);
    g.fill();

    g.strokeStyle = '#fbbf24';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(CX, CY, RING_R, 0, Math.PI * 2);
    g.stroke();

    // 중앙선
    g.strokeStyle = 'rgba(255,255,255,0.14)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(CX, CY - 34);
    g.lineTo(CX, CY + 34);
    g.stroke();

    this._drawWrestler(g, hx, hy, '#22d3ee', 'P1');
    this._drawWrestler(g, gx, gy, '#fb7185', 'P2');
  }

  _drawWrestler(g, x, y, color, label) {
    g.save();
    g.fillStyle = color;
    g.shadowColor = color;
    g.shadowBlur = 12;
    g.beginPath();
    g.arc(x, y, PLAYER_R, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;

    g.fillStyle = '#07101d';
    g.font = '700 13px Outfit, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, x, y);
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

registerGame(new SumoGame());
