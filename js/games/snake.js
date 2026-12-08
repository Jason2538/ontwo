/**
 * 게임 플러그인 12: 뱀 대결 / 스네이크 (공유 24x20 보드 · 호스트 권위 9Hz · 먹이 성장)
 */
import { createArcadeControls } from '../core/realtime.js';
import { registerGame } from './registry.js';

const COLS = 24;
const ROWS = 20;
const TICK_MS = 115;

class SnakeGame {
  constructor() {
    this.id = 'snake';
    this.name = '뱀 대결';
    this.icon = '🐍';
    this.category = 'realtime';
    this.duration = '1~2분';
    this.networkType = 'realtime';
    this.description =
      '같은 판에서 두 마리 뱀이 먹이를 먹고 자랍니다. 벽이나 상대 몸통, 자기 몸에 부딪히면 패배합니다.';
    this.controls = '모바일: 방향 버튼 / PC: 방향키 또는 WASD';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.tickTimer = null;

    this.state = null;
    this.hostDir = { x: 1, y: 0 };
    this.hostNextDir = { x: 1, y: 0 };
    this.guestDir = { x: -1, y: 0 };
    this.guestNextDir = { x: -1, y: 0 };

    this.canvas = null;
    this.g = null;
    this.cellSize = 20;
    this.controlsHandle = null;
    this.scoreBannerEl = null;
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;

    this.hostDir = { x: 1, y: 0 };
    this.hostNextDir = { x: 1, y: 0 };
    this.guestDir = { x: -1, y: 0 };
    this.guestNextDir = { x: -1, y: 0 };

    this.state = {
      h: [
        [5, 10],
        [4, 10],
        [3, 10],
      ],
      g: [
        [COLS - 6, 10],
        [COLS - 5, 10],
        [COLS - 4, 10],
      ],
      foods: [
        [12, 5],
        [12, 14],
      ],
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
    title.textContent = `${this.isHost ? '시안(왼쪽 출발)' : '코랄(오른쪽 출발)'} 뱀을 조종하세요`;
    this.scoreBannerEl = document.createElement('div');
    this.scoreBannerEl.className = 'turn-timer';
    this.scoreBannerEl.textContent = `${hostName} 3 : 3 ${guestName}`;
    banner.append(title, this.scoreBannerEl);

    const wrap = document.createElement('div');
    wrap.className = 'board-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas';
    const maxW = Math.min(container.clientWidth - 16, 520);
    const maxH = Math.max(220, window.innerHeight - 360);
    this.cellSize = Math.max(11, Math.floor(Math.min(maxW / COLS, maxH / ROWS)));
    const w = this.cellSize * COLS;
    const h = this.cellSize * ROWS;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.g = this.canvas.getContext('2d');
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    wrap.appendChild(this.canvas);

    container.append(banner, wrap);

    this.controlsHandle = createArcadeControls({
      container,
      mode: 'dpad',
      onDirection: (dx, dy) => {
        if (this.finished) return;
        if (this.isHost) {
          if (dx !== -this.hostDir.x || dy !== -this.hostDir.y) {
            this.hostNextDir = { x: dx, y: dy };
          }
        } else {
          this.ctx.sendEvent('snk:dir', { dx, dy }, { reliable: false });
        }
      },
    });
  }

  start() {
    this.render();
    if (this.isHost) {
      this.tickTimer = setInterval(() => this._stepHostTick(), TICK_MS);
    }
  }

  _stepHostTick() {
    if (this.finished) return;

    this.hostDir = { ...this.hostNextDir };
    this.guestDir = { ...this.guestNextDir };

    const s = this.state;
    const hHead = [s.h[0][0] + this.hostDir.x, s.h[0][1] + this.hostDir.y];
    const gHead = [s.g[0][0] + this.guestDir.x, s.g[0][1] + this.guestDir.y];

    const hEatIdx = s.foods.findIndex(([fx, fy]) => fx === hHead[0] && fy === hHead[1]);
    const gEatIdx = s.foods.findIndex(([fx, fy]) => fx === gHead[0] && fy === gHead[1]);

    const hBodyCheck = hEatIdx >= 0 ? s.h : s.h.slice(0, -1);
    const gBodyCheck = gEatIdx >= 0 ? s.g : s.g.slice(0, -1);

    const outOfBounds = ([x, y]) => x < 0 || x >= COLS || y < 0 || y >= ROWS;
    const hitsList = ([x, y], list) => list.some(([bx, by]) => bx === x && by === y);

    const headOn = hHead[0] === gHead[0] && hHead[1] === gHead[1];
    const hDead =
      headOn || outOfBounds(hHead) || hitsList(hHead, hBodyCheck) || hitsList(hHead, gBodyCheck);
    const gDead =
      headOn || outOfBounds(gHead) || hitsList(gHead, gBodyCheck) || hitsList(gHead, hBodyCheck);

    if (hDead || gDead) {
      this.finished = true;
      clearInterval(this.tickTimer);
      this.tickTimer = null;

      let winner = 'draw';
      let reason = '정면 충돌! 동시 탈락 무승부';
      if (hDead && !gDead) {
        winner = 'guest';
        reason = `${this.ctx.hostName} 님의 뱀이 충돌했습니다!`;
      } else if (gDead && !hDead) {
        winner = 'host';
        reason = `${this.ctx.guestName} 님의 뱀이 충돌했습니다!`;
      } else if (s.h.length !== s.g.length) {
        winner = s.h.length > s.g.length ? 'host' : 'guest';
        reason = `동시 충돌 — 더 긴 뱀 승리 (길이 ${s.h.length} : ${s.g.length})`;
      }

      const payload = { winner, scoreA: s.h.length, scoreB: s.g.length, reason };
      this.ctx.sendEvent('snk:finish', payload, { reliable: true });
      this.ctx.finish(payload);
      return;
    }

    s.h.unshift(hHead);
    if (hEatIdx >= 0) {
      s.foods.splice(hEatIdx, 1);
      this.ctx.sound.playScore();
    } else {
      s.h.pop();
    }

    s.g.unshift(gHead);
    const gEatAfter = s.foods.findIndex(([fx, fy]) => fx === gHead[0] && fy === gHead[1]);
    if (gEatAfter >= 0) {
      s.foods.splice(gEatAfter, 1);
      this.ctx.sound.playScore();
    } else {
      s.g.pop();
    }

    while (s.foods.length < 2) {
      s.foods.push(this._spawnFood());
    }

    this._updateScoreUI();
    this.ctx.sendEvent('snk:state', s, { reliable: false });
    this.render();
  }

  _spawnFood() {
    const occupied = new Set([
      ...this.state.h.map(([x, y]) => `${x},${y}`),
      ...this.state.g.map(([x, y]) => `${x},${y}`),
      ...this.state.foods.map(([x, y]) => `${x},${y}`),
    ]);
    for (let i = 0; i < 120; i += 1) {
      const fx = Math.floor(Math.random() * COLS);
      const fy = Math.floor(Math.random() * ROWS);
      if (!occupied.has(`${fx},${fy}`)) return [fx, fy];
    }
    return [12, 10];
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'snk:dir') {
      const { dx, dy } = event.payload || {};
      if (Math.abs(dx) + Math.abs(dy) === 1) {
        if (dx !== -this.guestDir.x || dy !== -this.guestDir.y) {
          this.guestNextDir = { x: dx, y: dy };
        }
      }
      return;
    }

    if (!this.isHost && event.type === 'snk:state') {
      if (event.payload) {
        this.state = event.payload;
        this._updateScoreUI();
        this.render();
      }
      return;
    }

    if (!this.isHost && event.type === 'snk:finish') {
      this.finished = true;
      this.ctx.finish(event.payload);
    }
  }

  _updateScoreUI() {
    if (!this.scoreBannerEl || !this.state) return;
    this.scoreBannerEl.textContent = `${this.ctx.hostName} ${this.state.h.length} : ${this.state.g.length} ${this.ctx.guestName}`;
  }

  render() {
    if (!this.g || !this.state) return;
    const g = this.g;
    const cs = this.cellSize;
    const w = cs * COLS;
    const h = cs * ROWS;

    g.fillStyle = '#080c15';
    g.fillRect(0, 0, w, h);

    g.strokeStyle = 'rgba(255,255,255,0.045)';
    g.lineWidth = 1;
    for (let x = 0; x <= COLS; x += 1) {
      g.beginPath();
      g.moveTo(x * cs, 0);
      g.lineTo(x * cs, h);
      g.stroke();
    }
    for (let y = 0; y <= ROWS; y += 1) {
      g.beginPath();
      g.moveTo(0, y * cs);
      g.lineTo(w, y * cs);
      g.stroke();
    }

    // 먹이
    this.state.foods.forEach(([fx, fy]) => {
      g.fillStyle = '#fbbf24';
      g.beginPath();
      g.arc((fx + 0.5) * cs, (fy + 0.5) * cs, cs * 0.34, 0, Math.PI * 2);
      g.fill();
    });

    // 호스트 뱀 (시안)
    this.state.h.forEach(([x, y], idx) => {
      g.fillStyle = idx === 0 ? '#67e8f9' : '#22d3ee';
      g.fillRect(x * cs + 1, y * cs + 1, cs - 2, cs - 2);
    });

    // 게스트 뱀 (코랄)
    this.state.g.forEach(([x, y], idx) => {
      g.fillStyle = idx === 0 ? '#fda4af' : '#fb7185';
      g.fillRect(x * cs + 1, y * cs + 1, cs - 2, cs - 2);
    });
  }

  destroy() {
    this.finished = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.controlsHandle) {
      this.controlsHandle.destroy();
      this.controlsHandle = null;
    }
  }
}

registerGame(new SnakeGame());
