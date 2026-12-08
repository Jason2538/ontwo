/**
 * 게임 플러그인 19: 운석 피하기 생존 (Meteor Dodge · 20Hz 호스트 권위 · 무적 대시 · 1대1 서바이벌)
 */
import { clamp, createArcadeControls, lerp, SnapshotInterpolator } from '../core/realtime.js';
import { registerGame } from './registry.js';

const SIZE = 440;
const PLAYER_R = 14;
const DASH_CD = 2.6;
const DASH_INVULN = 0.32;

class MeteorDodgeGame {
  constructor() {
    this.id = 'meteor';
    this.name = '운석 피하기';
    this.icon = '☄️';
    this.category = 'realtime';
    this.duration = '30초~1분';
    this.networkType = 'realtime';
    this.description =
      '사방에서 쏟아지는 운석을 피해 끝까지 살아남으세요! 위기 순간엔 무적 대시로 통과할 수 있습니다.';
    this.controls = '모바일: 가상 조이스틱 + 회피 대시 / PC: WASD·방향키 + Space';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.rafId = null;
    this.lastTs = 0;
    this.syncAccum = 0;
    this.spawnAccum = 0;
    this.elapsed = 0;

    this.state = {
      hx: SIZE * 0.35, hy: SIZE * 0.5, hCd: 0, hInv: 0,
      gx: SIZE * 0.65, gy: SIZE * 0.5, gCd: 0, gInv: 0,
      meteors: [],
      elapsed: 0,
    };

    this.guestVec = { x: 0, y: 0 };
    this.hostDash = false;
    this.guestDash = false;
    this.interpolator = new SnapshotInterpolator(50);

    this.canvas = null;
    this.g = null;
    this.controlsHandle = null;
    this.timerEl = null;
    this.stars = Array.from({ length: 34 }, () => ({
      x: Math.random() * SIZE,
      y: Math.random() * SIZE,
      r: 0.8 + Math.random() * 1.5,
      a: 0.25 + Math.random() * 0.55,
    }));
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;
    this.syncAccum = 0;
    this.spawnAccum = 0;
    this.elapsed = 0;
    this.guestVec = { x: 0, y: 0 };
    this.hostDash = false;
    this.guestDash = false;
    this.interpolator.reset();

    this.state = {
      hx: SIZE * 0.34, hy: SIZE * 0.5, hCd: 0, hInv: 0,
      gx: SIZE * 0.66, gy: SIZE * 0.5, gCd: 0, gInv: 0,
      meteors: [],
      elapsed: 0,
    };

    this._buildDOM();
  }

  _buildDOM() {
    const { container } = this.ctx;
    container.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'turn-banner is-my-turn';
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = '☄️ 먼저 운석에 맞으면 패배! 끝까지 버티세요';
    this.timerEl = document.createElement('div');
    this.timerEl.className = 'turn-timer';
    this.timerEl.textContent = '0.0초';
    banner.append(title, this.timerEl);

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
      actionLabel: '무적 대시',
      onAction: () => {
        if (this.finished) return;
        if (this.isHost) this.hostDash = true;
        else this.ctx.sendEvent('mt:dash', {}, { reliable: false });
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
        this._stepHost(dt, myVec);
      }

      const myCd = this.isHost ? this.state.hCd : this.state.gCd;
      this.controlsHandle.setActionCooldown(
        myCd > 0 ? myCd / DASH_CD : 0,
        myCd > 0 ? `대시 ${myCd.toFixed(1)}s` : '무적 대시'
      );

      this.syncAccum += dt;
      if (this.syncAccum >= 0.05) {
        this.syncAccum = 0;
        if (this.isHost) {
          this.ctx.sendEvent(
            'mt:state',
            {
              hx: Math.round(this.state.hx),
              hy: Math.round(this.state.hy),
              gx: Math.round(this.state.gx),
              gy: Math.round(this.state.gy),
              hCd: Number(this.state.hCd.toFixed(1)),
              gCd: Number(this.state.gCd.toFixed(1)),
              hInv: this.state.hInv > 0 ? 1 : 0,
              gInv: this.state.gInv > 0 ? 1 : 0,
              t: Number(this.state.elapsed.toFixed(1)),
              m: this.state.meteors.map((m) => [Math.round(m.x), Math.round(m.y), Math.round(m.r)]),
            },
            { reliable: false }
          );
        } else {
          this.ctx.sendEvent(
            'mt:input',
            { x: Number(myVec.x.toFixed(2)), y: Number(myVec.y.toFixed(2)) },
            { reliable: false }
          );
        }
      }

      if (this.timerEl) {
        this.timerEl.textContent = `${this.state.elapsed.toFixed(1)}초`;
      }

      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stepHost(dt, hostVec) {
    const s = this.state;
    s.elapsed += dt;

    s.hCd = Math.max(0, s.hCd - dt);
    s.gCd = Math.max(0, s.gCd - dt);
    s.hInv = Math.max(0, s.hInv - dt);
    s.gInv = Math.max(0, s.gInv - dt);

    // 대시 발동 (짧은 무적 + 순간 이동 가속)
    if (this.hostDash) {
      this.hostDash = false;
      if (s.hCd <= 0) {
        s.hCd = DASH_CD;
        s.hInv = DASH_INVULN;
        s.hx = clamp(s.hx + hostVec.x * 54, PLAYER_R + 6, SIZE - PLAYER_R - 6);
        s.hy = clamp(s.hy + hostVec.y * 54, PLAYER_R + 6, SIZE - PLAYER_R - 6);
        this.ctx.sound.playHit();
      }
    }
    if (this.guestDash) {
      this.guestDash = false;
      if (s.gCd <= 0) {
        s.gCd = DASH_CD;
        s.gInv = DASH_INVULN;
        s.gx = clamp(s.gx + this.guestVec.x * 54, PLAYER_R + 6, SIZE - PLAYER_R - 6);
        s.gy = clamp(s.gy + this.guestVec.y * 54, PLAYER_R + 6, SIZE - PLAYER_R - 6);
        this.ctx.sound.playHit();
      }
    }

    const speed = 215;
    s.hx = clamp(s.hx + hostVec.x * speed * dt, PLAYER_R + 6, SIZE - PLAYER_R - 6);
    s.hy = clamp(s.hy + hostVec.y * speed * dt, PLAYER_R + 6, SIZE - PLAYER_R - 6);
    s.gx = clamp(s.gx + this.guestVec.x * speed * dt, PLAYER_R + 6, SIZE - PLAYER_R - 6);
    s.gy = clamp(s.gy + this.guestVec.y * speed * dt, PLAYER_R + 6, SIZE - PLAYER_R - 6);

    // 난이도 상승에 따른 운석 생성
    const spawnInterval = Math.max(0.18, 0.56 - s.elapsed * 0.011);
    this.spawnAccum += dt;
    if (this.spawnAccum >= spawnInterval && s.meteors.length < 28) {
      this.spawnAccum = 0;
      this._spawnMeteor(s.elapsed);
    }

    // 운석 이동 & 충돌 판정
    let hHit = false;
    let gHit = false;
    for (let i = s.meteors.length - 1; i >= 0; i -= 1) {
      const m = s.meteors[i];
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.x < -45 || m.x > SIZE + 45 || m.y < -45 || m.y > SIZE + 45) {
        s.meteors.splice(i, 1);
        continue;
      }
      if (s.hInv <= 0 && Math.hypot(m.x - s.hx, m.y - s.hy) < m.r + PLAYER_R - 3) {
        hHit = true;
      }
      if (s.gInv <= 0 && Math.hypot(m.x - s.gx, m.y - s.gy) < m.r + PLAYER_R - 3) {
        gHit = true;
      }
    }

    if (hHit || gHit) {
      this.finished = true;
      this.ctx.sound.playExplode();
      const winner = hHit && gHit ? 'draw' : hHit ? 'guest' : 'host';
      const sec = s.elapsed.toFixed(1);
      const payload = {
        winner,
        scoreA: winner === 'host' ? 1 : 0,
        scoreB: winner === 'guest' ? 1 : 0,
        reason:
          winner === 'draw'
            ? `${sec}초에 두 플레이어가 동시에 운석과 충돌했습니다!`
            : `${sec}초 생존 승부! ${winner === 'host' ? this.ctx.hostName : this.ctx.guestName} 님이 끝까지 살아남았습니다!`,
      };
      this.ctx.sendEvent('mt:finish', payload, { reliable: true });
      this.ctx.finish(payload);
    }
  }

  _spawnMeteor(elapsed) {
    const edge = Math.floor(Math.random() * 4);
    let x = 0;
    let y = 0;
    if (edge === 0) { x = Math.random() * SIZE; y = -20; }
    else if (edge === 1) { x = SIZE + 20; y = Math.random() * SIZE; }
    else if (edge === 2) { x = Math.random() * SIZE; y = SIZE + 20; }
    else { x = -20; y = Math.random() * SIZE; }

    // 절반은 플레이어 근처를 향해, 절반은 중앙 랜덤 조준
    const aimPlayer = Math.random() < 0.52;
    const targetX = aimPlayer
      ? (Math.random() < 0.5 ? this.state.hx : this.state.gx) + (Math.random() - 0.5) * 80
      : SIZE * (0.2 + Math.random() * 0.6);
    const targetY = aimPlayer
      ? (Math.random() < 0.5 ? this.state.hy : this.state.gy) + (Math.random() - 0.5) * 80
      : SIZE * (0.2 + Math.random() * 0.6);

    const ang = Math.atan2(targetY - y, targetX - x);
    const spd = 125 + Math.min(200, elapsed * 5.2) + Math.random() * 65;
    const r = 9 + Math.random() * 8;
    this.state.meteors.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, r });
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'mt:input') {
      const p = event.payload;
      if (p && typeof p.x === 'number' && typeof p.y === 'number') {
        this.guestVec = { x: p.x, y: p.y };
      }
      return;
    }
    if (this.isHost && event.type === 'mt:dash') {
      this.guestDash = true;
      return;
    }

    if (!this.isHost && event.type === 'mt:state') {
      const p = event.payload;
      if (!p) return;
      this.state.hCd = p.hCd;
      this.state.gCd = p.gCd;
      this.state.hInv = p.hInv ? 0.2 : 0;
      this.state.gInv = p.gInv ? 0.2 : 0;
      this.state.elapsed = p.t || this.state.elapsed;
      this.state.meteors = Array.isArray(p.m)
        ? p.m.map(([x, y, r]) => ({ x, y, r }))
        : [];
      this.interpolator.push(p);
      return;
    }

    if (!this.isHost && event.type === 'mt:finish') {
      this.finished = true;
      this.ctx.sound.playExplode();
      this.ctx.finish(event.payload);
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

    g.fillStyle = '#070b14';
    g.fillRect(0, 0, SIZE, SIZE);

    // 배경 별빛
    for (const st of this.stars) {
      g.fillStyle = `rgba(226, 232, 240, ${st.a})`;
      g.beginPath();
      g.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      g.fill();
    }

    // 외곽 경계
    g.strokeStyle = 'rgba(34, 211, 238, 0.22)';
    g.lineWidth = 3;
    g.strokeRect(4, 4, SIZE - 8, SIZE - 8);

    // 운석 렌더링
    for (const m of this.state.meteors) {
      g.save();
      g.fillStyle = '#f97316';
      g.shadowColor = '#fb923c';
      g.shadowBlur = 10;
      g.beginPath();
      g.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#fef08a';
      g.beginPath();
      g.arc(m.x - m.r * 0.22, m.y - m.r * 0.22, m.r * 0.42, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    // 플레이어 우주선
    this._drawShip(g, hx, hy, '#22d3ee', 'P1', this.state.hInv > 0);
    this._drawShip(g, gx, gy, '#fb7185', 'P2', this.state.gInv > 0);
  }

  _drawShip(g, x, y, color, label, invuln) {
    g.save();
    if (invuln) {
      g.strokeStyle = '#ffffff';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(x, y, PLAYER_R + 6, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = color;
    g.shadowColor = color;
    g.shadowBlur = 12;
    g.beginPath();
    g.arc(x, y, PLAYER_R, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;

    g.fillStyle = '#07101d';
    g.font = '800 10px Outfit, sans-serif';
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

registerGame(new MeteorDodgeGame());
