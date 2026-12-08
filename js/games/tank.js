/**
 * 게임 플러그인 11: 탱크 대결 (2D 탑뷰 · 장애물 · 벽 반사 포탄 · 체력 3 · 20Hz 호스트 권위)
 */
import { clamp, createArcadeControls, lerp, SnapshotInterpolator } from '../core/realtime.js';
import { registerGame } from './registry.js';

const W = 500;
const H = 360;
const TANK_R = 16;
const BULLET_R = 5;
const BULLET_SPD = 320;
const MAX_HP = 3;

const OBSTACLES = [
  { x: 150, y: 80, w: 30, h: 80 },
  { x: 320, y: 200, w: 30, h: 80 },
  { x: 225, y: 150, w: 50, h: 60 },
];

class TankGame {
  constructor() {
    this.id = 'tank';
    this.name = '탱크 대결';
    this.icon = '🛡️';
    this.category = 'realtime';
    this.duration = '1~3분';
    this.networkType = 'realtime';
    this.description =
      '장애물 사이를 누비며 벽에 최대 2번 튕기는 포탄을 발사하세요. 상대 체력 3을 먼저 모두 깎으면 승리합니다.';
    this.controls = '모바일: 조이스틱 + 발사 버튼 / PC: WASD·방향키 + Space';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.rafId = null;
    this.lastTs = 0;
    this.syncAccum = 0;

    this.state = null;
    this.guestVec = { x: 0, y: 0 };
    this.guestFireQueued = false;
    this.hostFireQueued = false;
    this.interpolator = new SnapshotInterpolator(50);

    this.canvas = null;
    this.g = null;
    this.controlsHandle = null;
    this.hpBannerEl = null;
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;
    this.syncAccum = 0;
    this.guestVec = { x: 0, y: 0 };
    this.guestFireQueued = false;
    this.hostFireQueued = false;
    this.interpolator.reset();

    this.state = {
      h: { x: 64, y: H / 2, ang: 0, hp: MAX_HP, cd: 0 },
      g: { x: W - 64, y: H / 2, ang: Math.PI, hp: MAX_HP, cd: 0 },
      bullets: [], // { x, y, vx, vy, owner, bounces }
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
    title.textContent = '이동 방향으로 포신이 회전합니다 · 포탄은 벽에 2번 반사!';
    this.hpBannerEl = document.createElement('div');
    this.hpBannerEl.className = 'turn-timer';
    this.hpBannerEl.textContent = `${hostName} ♥♥♥ : ♥♥♥ ${guestName}`;
    banner.append(title, this.hpBannerEl);

    const wrap = document.createElement('div');
    wrap.className = 'board-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas';
    const maxW = Math.min(container.clientWidth - 16, 540);
    const maxH = Math.max(220, window.innerHeight - 330);
    const scale = Math.min(maxW / W, maxH / H, 1.1);
    const dispW = Math.max(260, Math.round(W * scale));
    const dispH = Math.round((dispW / W) * H);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${dispW}px`;
    this.canvas.style.height = `${dispH}px`;
    this.canvas.width = Math.floor(W * dpr);
    this.canvas.height = Math.floor(H * dpr);
    this.g = this.canvas.getContext('2d');
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    wrap.appendChild(this.canvas);

    container.append(banner, wrap);

    this.controlsHandle = createArcadeControls({
      container,
      mode: 'joystick',
      actionLabel: '발사!',
      onAction: () => {
        if (this.finished) return;
        if (this.isHost) this.hostFireQueued = true;
        else this.ctx.sendEvent('tank:fire', {}, { reliable: false });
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

      this.syncAccum += dt;
      if (this.syncAccum >= 0.05) {
        this.syncAccum = 0;
        if (this.isHost) {
          this.ctx.sendEvent(
            'tank:state',
            {
              hx: Math.round(this.state.h.x),
              hy: Math.round(this.state.h.y),
              ha: Number(this.state.h.ang.toFixed(2)),
              hhp: this.state.h.hp,
              gx: Math.round(this.state.g.x),
              gy: Math.round(this.state.g.y),
              ga: Number(this.state.g.ang.toFixed(2)),
              ghp: this.state.g.hp,
              b: this.state.bullets.map((b) => [Math.round(b.x), Math.round(b.y), b.owner === 'host' ? 1 : 2]),
            },
            { reliable: false }
          );
        } else {
          this.ctx.sendEvent(
            'tank:input',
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

  _moveTank(tank, vec, dt) {
    tank.cd = Math.max(0, tank.cd - dt);
    if (vec.x === 0 && vec.y === 0) return;

    tank.ang = Math.atan2(vec.y, vec.x);
    const spd = 165;
    const nx = clamp(tank.x + vec.x * spd * dt, TANK_R + 6, W - TANK_R - 6);
    const ny = clamp(tank.y + vec.y * spd * dt, TANK_R + 6, H - TANK_R - 6);

    if (!this._hitsObstacle(nx, tank.y, TANK_R)) tank.x = nx;
    if (!this._hitsObstacle(tank.x, ny, TANK_R)) tank.y = ny;
  }

  _hitsObstacle(cx, cy, r) {
    return OBSTACLES.some((o) => {
      const nearestX = clamp(cx, o.x, o.x + o.w);
      const nearestY = clamp(cy, o.y, o.y + o.h);
      return Math.hypot(cx - nearestX, cy - nearestY) < r;
    });
  }

  _spawnBullet(tank, owner) {
    if (tank.cd > 0) return;
    const ownCount = this.state.bullets.filter((b) => b.owner === owner).length;
    if (ownCount >= 3) return;

    tank.cd = 0.55;
    this.state.bullets.push({
      x: tank.x + Math.cos(tank.ang) * (TANK_R + 8),
      y: tank.y + Math.sin(tank.ang) * (TANK_R + 8),
      vx: Math.cos(tank.ang) * BULLET_SPD,
      vy: Math.sin(tank.ang) * BULLET_SPD,
      owner,
      bounces: 0,
    });
    this.ctx.sound.playHit();
  }

  _stepPhysics(dt, hostVec) {
    const s = this.state;
    this._moveTank(s.h, hostVec, dt);
    this._moveTank(s.g, this.guestVec, dt);

    if (this.hostFireQueued) {
      this.hostFireQueued = false;
      this._spawnBullet(s.h, 'host');
    }
    if (this.guestFireQueued) {
      this.guestFireQueued = false;
      this._spawnBullet(s.g, 'guest');
    }

    // 포탄 업데이트
    for (let i = s.bullets.length - 1; i >= 0; i -= 1) {
      const b = s.bullets[i];
      const nextX = b.x + b.vx * dt;
      const nextY = b.y + b.vy * dt;
      let bounced = false;

      if (nextX - BULLET_R < 4 || nextX + BULLET_R > W - 4) {
        b.vx = -b.vx;
        bounced = true;
      } else if (this._hitsObstacle(nextX, b.y, BULLET_R)) {
        b.vx = -b.vx;
        bounced = true;
      } else {
        b.x = nextX;
      }

      if (nextY - BULLET_R < 4 || nextY + BULLET_R > H - 4) {
        b.vy = -b.vy;
        bounced = true;
      } else if (this._hitsObstacle(b.x, nextY, BULLET_R)) {
        b.vy = -b.vy;
        bounced = true;
      } else {
        b.y = nextY;
      }

      if (bounced) {
        b.bounces += 1;
        this.ctx.sound.playBounce();
        if (b.bounces > 2) {
          s.bullets.splice(i, 1);
          continue;
        }
      }

      // 명중 체크
      if (b.owner !== 'host' && Math.hypot(b.x - s.h.x, b.y - s.h.y) < TANK_R + BULLET_R) {
        s.bullets.splice(i, 1);
        s.h.hp = Math.max(0, s.h.hp - 1);
        this.ctx.sound.playExplode();
        this._updateHpUI(s.h.hp, s.g.hp);
        if (s.h.hp <= 0) {
          this._finishAsHost('guest');
          return;
        }
      } else if (b.owner !== 'guest' && Math.hypot(b.x - s.g.x, b.y - s.g.y) < TANK_R + BULLET_R) {
        s.bullets.splice(i, 1);
        s.g.hp = Math.max(0, s.g.hp - 1);
        this.ctx.sound.playExplode();
        this._updateHpUI(s.h.hp, s.g.hp);
        if (s.g.hp <= 0) {
          this._finishAsHost('host');
          return;
        }
      }
    }
  }

  _finishAsHost(winner) {
    this.finished = true;
    const payload = {
      winner,
      scoreA: this.state.h.hp,
      scoreB: this.state.g.hp,
      reason: `${winner === 'host' ? this.ctx.hostName : this.ctx.guestName} 님이 상대 탱크를 격파했습니다!`,
    };
    this.ctx.sendEvent('tank:finish', payload, { reliable: true });
    this.ctx.finish(payload);
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'tank:input') {
      const p = event.payload;
      if (p && typeof p.x === 'number' && typeof p.y === 'number') {
        this.guestVec = { x: p.x, y: p.y };
      }
      return;
    }

    if (this.isHost && event.type === 'tank:fire') {
      this.guestFireQueued = true;
      return;
    }

    if (!this.isHost && event.type === 'tank:state') {
      const p = event.payload;
      if (!p) return;
      if (p.hhp < this.state.h.hp || p.ghp < this.state.g.hp) {
        this.ctx.sound.playExplode();
      }
      this.state.h.hp = p.hhp;
      this.state.g.hp = p.ghp;
      this.state.bullets = (p.b || []).map(([x, y, o]) => ({
        x,
        y,
        owner: o === 1 ? 'host' : 'guest',
      }));
      this._updateHpUI(p.hhp, p.ghp);
      this.interpolator.push(p);
      return;
    }

    if (!this.isHost && event.type === 'tank:finish') {
      this.finished = true;
      this.ctx.finish(event.payload);
    }
  }

  _updateHpUI(hHp, gHp) {
    if (!this.hpBannerEl) return;
    const hearts = (n) => '♥'.repeat(n) + '♡'.repeat(MAX_HP - n);
    this.hpBannerEl.textContent = `${this.ctx.hostName} ${hearts(hHp)} : ${hearts(gHp)} ${this.ctx.guestName}`;
  }

  render() {
    if (!this.g) return;
    const g = this.g;

    let hx = this.state.h.x;
    let hy = this.state.h.y;
    let ha = this.state.h.ang;
    let gx = this.state.g.x;
    let gy = this.state.g.y;
    let ga = this.state.g.ang;

    if (!this.isHost && this.interpolator.curr) {
      const t = this.interpolator.getAlpha();
      hx = lerp(this.interpolator.prev.hx, this.interpolator.curr.hx, t);
      hy = lerp(this.interpolator.prev.hy, this.interpolator.curr.hy, t);
      ha = this.interpolator.curr.ha;
      gx = lerp(this.interpolator.prev.gx, this.interpolator.curr.gx, t);
      gy = lerp(this.interpolator.prev.gy, this.interpolator.curr.gy, t);
      ga = this.interpolator.curr.ga;
    }

    g.fillStyle = '#090e1a';
    g.fillRect(0, 0, W, H);

    // 바닥 그리드
    g.strokeStyle = 'rgba(255,255,255,0.04)';
    g.lineWidth = 1;
    for (let x = 0; x < W; x += 25) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, H);
      g.stroke();
    }
    for (let y = 0; y < H; y += 25) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
    }

    // 외곽 벽
    g.strokeStyle = 'rgba(34, 211, 238, 0.35)';
    g.lineWidth = 4;
    g.strokeRect(2, 2, W - 4, H - 4);

    // 장애물
    OBSTACLES.forEach((o) => {
      g.fillStyle = '#1e293b';
      g.fillRect(o.x, o.y, o.w, o.h);
      g.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      g.lineWidth = 2;
      g.strokeRect(o.x, o.y, o.w, o.h);
    });

    // 탱크 2대
    this._drawTank(g, hx, hy, ha, '#22d3ee');
    this._drawTank(g, gx, gy, ga, '#fb7185');

    // 포탄
    this.state.bullets.forEach((b) => {
      g.fillStyle = b.owner === 'host' ? '#67e8f9' : '#fda4af';
      g.beginPath();
      g.arc(b.x, b.y, BULLET_R, 0, Math.PI * 2);
      g.fill();
    });
  }

  _drawTank(g, x, y, ang, color) {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.fillStyle = color;
    g.fillRect(-14, -12, 28, 24);
    g.fillStyle = '#07101d';
    g.beginPath();
    g.arc(0, 0, 7, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f8fafc';
    g.fillRect(4, -3, 16, 6);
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

registerGame(new TankGame());
