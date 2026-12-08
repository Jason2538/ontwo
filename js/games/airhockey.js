/**
 * 게임 플러그인 8: 에어하키 (실시간 20Hz 호스트 권위 + 게스트 보간 · 드래그 전용 · 저마찰 활주 물리 · 실제 링크 텍스처)
 */
import { clamp, lerp, SnapshotInterpolator } from '../core/realtime.js';
import { registerGame } from './registry.js';

const W = 360;
const H = 540;
const GOAL_W = 136;
const PADDLE_R = 24;
const PUCK_R = 14;
const WIN_SCORE = 5;
const RINK_TEXTURE_URL = './src/assets/images/apple_airhockey_rink_1796703715348.jpg';

class AirHockeyGame {
  constructor() {
    this.id = 'airhockey';
    this.name = '에어하키';
    this.icon = '🏒';
    this.category = 'realtime';
    this.duration = '1~2분';
    this.networkType = 'realtime';
    this.description =
      '에어쿠션 위를 미끄러지는 퍽을 벽 반사로 튕겨 상대 골대에 넣으세요! 패들은 드래그로만 조작하며 먼저 5점 승리합니다.';
    this.controls = '내 진영에서 마우스 또는 손가락으로 패들을 누른 채 드래그 (드래그 전용)';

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
    this.scoreBannerEl = null;

    // 드래그 전용 포인터 추적
    this.pointerDown = false;
    this.activePointerId = null;

    // 실제 링크 텍스처 + 퍽 잔상/충돌 스파크
    this.rinkImg = null;
    this.rinkLoaded = false;
    this.puckTrail = [];
    this.sparks = [];
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;
    this.lastTs = performance.now();
    this.syncAccum = 0;
    this.pointerDown = false;
    this.activePointerId = null;
    this.puckTrail = [];
    this.sparks = [];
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
      pvx: (Math.random() < 0.5 ? 1 : -1) * 140,
      pvy: (ctx.firstTurnRole === 'host' ? 1 : -1) * 210,
      sH: 0,
      sG: 0,
    };

    this.localTarget = this.isHost ? { x: W / 2, y: H - 75 } : { x: W / 2, y: 75 };
    this.guestTarget = { x: W / 2, y: 75 };
    this._loadRinkTexture();
    this._buildDOM();
  }

  _loadRinkTexture() {
    if (this.rinkImg) return;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (img.naturalWidth > 0) {
        this.rinkLoaded = true;
        this.render();
      }
    };
    img.onerror = () => {
      this.rinkLoaded = false;
    };
    img.src = RINK_TEXTURE_URL;
    this.rinkImg = img;
  }

  _buildDOM() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'turn-banner is-my-turn';
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = `먼저 ${WIN_SCORE}골 승리 · 패들을 누른 채 드래그해서 치세요!`;
    this.scoreBannerEl = document.createElement('div');
    this.scoreBannerEl.className = 'turn-timer';
    this.scoreBannerEl.textContent = `${hostName} 0 : 0 ${guestName}`;
    banner.append(title, this.scoreBannerEl);

    const wrap = document.createElement('div');
    wrap.className = 'board-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas airhockey-drag-canvas';
    const scale = Math.min((container.clientWidth - 16) / W, (window.innerHeight - 250) / H, 1.12);
    const dispW = Math.max(250, Math.round(W * scale));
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

    const endDrag = (e) => {
      if (e && this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
      this.pointerDown = false;
      this.activePointerId = null;
      this.canvas?.classList.remove('is-dragging');
    };

    // 드래그 전용: 눌렀을 때(pointerdown)부터 뗄 때(pointerup)까지만 이동
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.pointerDown = true;
      this.activePointerId = e.pointerId;
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.classList.add('is-dragging');
      movePointer(e.clientX, e.clientY);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.pointerDown || e.pointerId !== this.activePointerId) return;
      e.preventDefault();
      movePointer(e.clientX, e.clientY);
    });

    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener('lostpointercapture', endDrag);

    const helper = document.createElement('div');
    helper.className = 'board-helper-row';
    const tip = document.createElement('span');
    tip.textContent = '조작: 화면(내 진영)을 누른 채 드래그해야 패들이 이동합니다 (키보드 비활성)';
    helper.appendChild(tip);

    wrap.appendChild(this.canvas);
    container.append(banner, wrap, helper);
  }

  _clampToHalf(x, y, isHostSide) {
    const cx = clamp(x, PADDLE_R + 6, W - PADDLE_R - 6);
    const cy = isHostSide
      ? clamp(y, H / 2 + PADDLE_R + 4, H - PADDLE_R - 8)
      : clamp(y, PADDLE_R + 8, H / 2 - PADDLE_R - 4);
    return { x: cx, y: cy };
  }

  _spawnSparks(x, y, color, count = 8) {
    for (let i = 0; i < count; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 140;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 1,
        color,
      });
    }
  }

  start() {
    this.lastTs = performance.now();
    const tick = (now) => {
      if (this.finished) return;
      const dt = Math.min(0.04, (now - this.lastTs) / 1000);
      this.lastTs = now;

      if (this.isHost) {
        this._stepPhysics(dt);
      }

      // 스파크 파티클 업데이트
      for (let i = this.sparks.length - 1; i >= 0; i -= 1) {
        const sp = this.sparks[i];
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.life -= dt * 3.4;
        if (sp.life <= 0) this.sparks.splice(i, 1);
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

    // 패들 위치 및 속도 갱신 (드래그에 즉각 반응)
    const prevHx = s.hx;
    const prevHy = s.hy;
    s.hx = lerp(s.hx, this.localTarget.x, Math.min(1, dt * 32));
    s.hy = lerp(s.hy, this.localTarget.y, Math.min(1, dt * 32));
    s.hvx = (s.hx - prevHx) / Math.max(dt, 0.008);
    s.hvy = (s.hy - prevHy) / Math.max(dt, 0.008);

    const prevGx = s.gx;
    const prevGy = s.gy;
    s.gx = lerp(s.gx, this.guestTarget.x, Math.min(1, dt * 26));
    s.gy = lerp(s.gy, this.guestTarget.y, Math.min(1, dt * 26));
    s.gvx = (s.gx - prevGx) / Math.max(dt, 0.008);
    s.gvy = (s.gy - prevGy) / Math.max(dt, 0.008);

    // 에어쿠션 극저마찰 활주 (속도를 훨씬 오래 유지)
    s.px += s.pvx * dt;
    s.py += s.pvy * dt;
    const airFriction = Math.pow(0.9986, dt * 60);
    s.pvx *= airFriction;
    s.pvy *= airFriction;

    // 패들-퍽 고탄성 충돌
    this._collidePaddle(s.hx, s.hy, s.hvx, s.hvy, '#22d3ee');
    this._collidePaddle(s.gx, s.gy, s.gvx, s.gvy, '#fb7185');

    // 최대 속도 제한
    const maxSpd = 940;
    const spd = Math.hypot(s.pvx, s.pvy);
    if (spd > maxSpd) {
      s.pvx = (s.pvx / spd) * maxSpd;
      s.pvy = (s.pvy / spd) * maxSpd;
    }

    // 좌우 벽 고탄성 반사 (0.985로 속도 손실 최소화)
    if (s.px - PUCK_R < 6) {
      s.px = 6 + PUCK_R;
      s.pvx = Math.abs(s.pvx) * 0.985;
      this._spawnSparks(s.px - PUCK_R, s.py, '#22d3ee', 6);
      this.ctx.sound.playBounce();
    } else if (s.px + PUCK_R > W - 6) {
      s.px = W - 6 - PUCK_R;
      s.pvx = -Math.abs(s.pvx) * 0.985;
      this._spawnSparks(s.px + PUCK_R, s.py, '#22d3ee', 6);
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
        s.pvy = Math.abs(s.pvy) * 0.985;
        this._spawnSparks(s.px, s.py - PUCK_R, '#fb7185', 6);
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
        s.pvy = -Math.abs(s.pvy) * 0.985;
        this._spawnSparks(s.px, s.py + PUCK_R, '#22d3ee', 6);
        this.ctx.sound.playBounce();
      }
    }
  }

  _collidePaddle(mx, my, mvx, mvy, sparkColor) {
    const s = this.state;
    const dx = s.px - mx;
    const dy = s.py - my;
    const dist = Math.hypot(dx, dy);
    const minDist = PADDLE_R + PUCK_R;
    if (dist > 0 && dist < minDist) {
      const nx = dx / dist;
      const ny = dy / dist;
      s.px = mx + nx * (minDist + 1.5);
      s.py = my + ny * (minDist + 1.5);

      const relVx = s.pvx - mvx;
      const relVy = s.pvy - mvy;
      const dot = relVx * nx + relVy * ny;
      if (dot < 0) {
        const impulse = -1.85 * dot;
        s.pvx += impulse * nx + mvx * 0.52;
        s.pvy += impulse * ny + mvy * 0.52;

        // 정지 패들에 살짝 닿아도 경쾌하게 튕겨나가도록 최소 반발 속도 보장
        const afterSpd = Math.hypot(s.pvx, s.pvy);
        if (afterSpd < 190) {
          s.pvx = nx * 210;
          s.pvy = ny * 210;
        }

        this._spawnSparks(mx + nx * PADDLE_R, my + ny * PADDLE_R, sparkColor, 10);
        this.ctx.sound.playHit();
      }
    }
  }

  _onGoal(scorer) {
    this.ctx.sound.playScore();
    this._updateScoreUI(this.state.sH, this.state.sG);
    this.puckTrail = [];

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

    // 중앙 리셋 (실점한 쪽으로 부드럽게 서빙)
    this.state.px = W / 2;
    this.state.py = scorer === 'host' ? H * 0.36 : H * 0.64;
    this.state.pvx = (Math.random() < 0.5 ? 1 : -1) * 45;
    this.state.pvy = scorer === 'host' ? -95 : 95;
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
        this.puckTrail = [];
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

    // 퍽 잔상 기록
    this.puckTrail.push({ x: px, y: py });
    if (this.puckTrail.length > 9) this.puckTrail.shift();

    g.save();
    if (!this.isHost) {
      g.translate(W, H);
      g.rotate(Math.PI);
    }

    // 1. Apple 스튜디오 새틴 알루미늄 마이크로 에어홀 링크 텍스처
    if (this.rinkLoaded && this.rinkImg && this.rinkImg.naturalWidth > 0) {
      const iw = this.rinkImg.naturalWidth;
      const ih = this.rinkImg.naturalHeight;
      const cropX = iw * 0.145;
      const cropY = ih * 0.095;
      g.drawImage(this.rinkImg, cropX, cropY, iw - cropX * 2, ih - cropY * 2, 0, 0, W, H);
    } else {
      const fallbackGrad = g.createLinearGradient(0, 0, 0, H);
      fallbackGrad.addColorStop(0, '#f5f6f8');
      fallbackGrad.addColorStop(0.5, '#ffffff');
      fallbackGrad.addColorStop(1, '#eceff3');
      g.fillStyle = fallbackGrad;
      g.fillRect(0, 0, W, H);
    }

    // 2. 정밀한 링크 중앙선 & 서클 마킹
    g.strokeStyle = 'rgba(0, 113, 227, 0.24)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(8, H / 2);
    g.lineTo(W - 8, H / 2);
    g.stroke();

    g.beginPath();
    g.arc(W / 2, H / 2, 48, 0, Math.PI * 2);
    g.stroke();

    g.fillStyle = 'rgba(0, 113, 227, 0.22)';
    g.beginPath();
    g.arc(W / 2, H / 2, 4.5, 0, Math.PI * 2);
    g.fill();

    // 3. 외곽 아노다이즈드 알루미늄 벽 레일 (골대 제외)
    const gx1 = (W - GOAL_W) / 2;
    const gx2 = (W + GOAL_W) / 2;
    g.strokeStyle = '#1d1d1f';
    g.lineWidth = 6;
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

    // 4. 양쪽 골대 게이트 (코랄 레드 / 애플 블루)
    const topGoalGrad = g.createLinearGradient(0, 0, 0, 20);
    topGoalGrad.addColorStop(0, 'rgba(255, 59, 48, 0.52)');
    topGoalGrad.addColorStop(1, 'rgba(255, 59, 48, 0)');
    g.fillStyle = topGoalGrad;
    g.fillRect(gx1, 0, GOAL_W, 20);
    g.fillStyle = '#FF3B30';
    g.fillRect(gx1, 0, GOAL_W, 4);

    const botGoalGrad = g.createLinearGradient(0, H, 0, H - 20);
    botGoalGrad.addColorStop(0, 'rgba(0, 113, 227, 0.52)');
    botGoalGrad.addColorStop(1, 'rgba(0, 113, 227, 0)');
    g.fillStyle = botGoalGrad;
    g.fillRect(gx1, H - 20, GOAL_W, 20);
    g.fillStyle = '#0071E3';
    g.fillRect(gx1, H - 4, GOAL_W, 4);

    // 5. 충돌 스파크
    this.sparks.forEach((sp) => {
      g.save();
      g.globalAlpha = Math.max(0, sp.life);
      g.fillStyle = sp.color === '#fbbf24' ? '#FF9500' : sp.color;
      g.beginPath();
      g.arc(sp.x, sp.y, 2.8, 0, Math.PI * 2);
      g.fill();
      g.restore();
    });

    // 6. 퍽 고속 잔상 트레일
    for (let i = 0; i < this.puckTrail.length - 1; i += 1) {
      const pt = this.puckTrail[i];
      const ratio = (i + 1) / this.puckTrail.length;
      g.save();
      g.globalAlpha = ratio * 0.22;
      g.fillStyle = '#1d1d1f';
      g.beginPath();
      g.arc(pt.x, pt.y, PUCK_R * (0.45 + ratio * 0.45), 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    // 7. 호스트 패들 (애플 블루) & 게스트 패들 (애플 코랄 레드)
    this._drawMallet(g, hx, hy, '#0071E3', '#004B9A');
    this._drawMallet(g, gx, gy, '#FF3B30', '#B91C1C');

    // 8. 정밀 매트 블랙 & 크림슨 링 퍽
    g.save();
    g.fillStyle = 'rgba(0, 0, 0, 0.22)';
    g.beginPath();
    g.arc(px + 2, py + 3, PUCK_R, 0, Math.PI * 2);
    g.fill();

    const pGrad = g.createRadialGradient(px - 4, py - 4, 2, px, py, PUCK_R);
    pGrad.addColorStop(0, '#52525B');
    pGrad.addColorStop(0.55, '#1D1D1F');
    pGrad.addColorStop(1, '#09090B');
    g.fillStyle = pGrad;
    g.beginPath();
    g.arc(px, py, PUCK_R, 0, Math.PI * 2);
    g.fill();

    g.strokeStyle = '#FF9500';
    g.lineWidth = 2.2;
    g.beginPath();
    g.arc(px, py, PUCK_R - 2.2, 0, Math.PI * 2);
    g.stroke();
    g.restore();

    g.restore();
  }

  _drawMallet(g, x, y, mainColor, rimColor) {
    g.save();
    // 소프트 스튜디오 그림자
    g.fillStyle = 'rgba(0, 0, 0, 0.22)';
    g.beginPath();
    g.arc(x + 2, y + 4, PADDLE_R, 0, Math.PI * 2);
    g.fill();

    // 외곽 스트라이커 바디
    const bodyGrad = g.createRadialGradient(x - 6, y - 6, 3, x, y, PADDLE_R);
    bodyGrad.addColorStop(0, '#ffffff');
    bodyGrad.addColorStop(0.28, mainColor);
    bodyGrad.addColorStop(1, rimColor);
    g.fillStyle = bodyGrad;
    g.beginPath();
    g.arc(x, y, PADDLE_R, 0, Math.PI * 2);
    g.fill();

    // 중앙 오목 링
    g.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(x, y, PADDLE_R * 0.58, 0, Math.PI * 2);
    g.stroke();

    // 손잡이 노브
    const knobGrad = g.createRadialGradient(x - 3, y - 3, 1, x, y, PADDLE_R * 0.36);
    knobGrad.addColorStop(0, '#ffffff');
    knobGrad.addColorStop(0.55, mainColor);
    knobGrad.addColorStop(1, rimColor);
    g.fillStyle = knobGrad;
    g.beginPath();
    g.arc(x, y, PADDLE_R * 0.36, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  destroy() {
    this.finished = true;
    this.pointerDown = false;
    this.activePointerId = null;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

registerGame(new AirHockeyGame());
