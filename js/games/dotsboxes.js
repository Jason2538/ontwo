/**
 * 게임 플러그인 16: 땅따먹기 (Dots & Boxes · 4x4 박스 · 사각형 완성 시 연속 턴 · 턴제 검증)
 */
import { registerGame } from './registry.js';

const GRID_DOTS = 5; // 5x5 점 -> 4x4 = 16개 박스
const BOXES = GRID_DOTS - 1;
const LOGICAL_SIZE = 440;
const PAD = 46;
const STEP = (LOGICAL_SIZE - PAD * 2) / BOXES;
const TURN_SECONDS = 25;

class DotsBoxesGame {
  constructor() {
    this.id = 'dotsboxes';
    this.name = '땅따먹기';
    this.icon = '🟦';
    this.category = 'turn';
    this.duration = '1~2분';
    this.networkType = 'turn';
    this.description =
      '점과 점 사이에 선을 그어 사각형을 완성하면 내 땅이 되고 한 번 더 둡니다! 연쇄 콤보로 더 많은 칸을 차지하세요.';
    this.controls = '점 사이의 빈 선 터치/클릭 (제한시간 25초)';

    this.ctx = null;
    this.hEdges = []; // [5][4] -> null | 'host' | 'guest'
    this.vEdges = []; // [4][5] -> null | 'host' | 'guest'
    this.boxes = []; // [4][4] -> null | 'host' | 'guest'
    this.scores = { host: 0, guest: 0 };
    this.currentTurn = 'host';
    this.lastEdge = null;
    this.hoverEdge = null;
    this.finished = false;
    this.timeLeft = TURN_SECONDS;
    this.timerId = null;

    this.canvas = null;
    this.g = null;
    this.bannerEl = null;
    this.statusEl = null;
    this.timerEl = null;
    this.scoreEl = null;
  }

  init(ctx) {
    this.ctx = ctx;
    this.hEdges = Array.from({ length: GRID_DOTS }, () => Array(BOXES).fill(null));
    this.vEdges = Array.from({ length: BOXES }, () => Array(GRID_DOTS).fill(null));
    this.boxes = Array.from({ length: BOXES }, () => Array(BOXES).fill(null));
    this.scores = { host: 0, guest: 0 };
    this.currentTurn = ctx.firstTurnRole || 'host';
    this.lastEdge = null;
    this.hoverEdge = null;
    this.finished = false;
    this.timeLeft = TURN_SECONDS;

    this._buildDOM();
  }

  _buildDOM() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'turn-banner';
    this.statusEl = document.createElement('div');
    this.statusEl.className = 'turn-status-text';
    this.timerEl = document.createElement('div');
    this.timerEl.className = 'turn-timer';
    this.bannerEl.append(this.statusEl, this.timerEl);

    const wrap = document.createElement('div');
    wrap.className = 'board-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas';
    const disp = Math.max(270, Math.min(container.clientWidth - 16, window.innerHeight - 280, LOGICAL_SIZE));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${disp}px`;
    this.canvas.style.height = `${disp}px`;
    this.canvas.width = Math.floor(LOGICAL_SIZE * dpr);
    this.canvas.height = Math.floor(LOGICAL_SIZE * dpr);
    this.g = this.canvas.getContext('2d');
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.finished || this.currentTurn !== this.ctx.myRole) {
        if (this.hoverEdge) {
          this.hoverEdge = null;
          this.render();
        }
        return;
      }
      const edge = this._pickEdgeFromEvent(e);
      if (
        edge?.ori !== this.hoverEdge?.ori ||
        edge?.r !== this.hoverEdge?.r ||
        edge?.c !== this.hoverEdge?.c
      ) {
        this.hoverEdge = edge;
        this.render();
      }
    });

    this.canvas.addEventListener('pointerleave', () => {
      if (this.hoverEdge) {
        this.hoverEdge = null;
        this.render();
      }
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.finished || this.currentTurn !== this.ctx.myRole) return;
      const edge = this._pickEdgeFromEvent(e);
      if (!edge) return;
      this._tryPlayLocalEdge(edge.ori, edge.r, edge.c);
    });

    wrap.appendChild(this.canvas);

    const helper = document.createElement('div');
    helper.className = 'board-helper-row';
    this.scoreEl = document.createElement('span');
    this.scoreEl.textContent = `🟦 ${hostName} 0 : 0 ${guestName} 🟥`;
    const tip = document.createElement('span');
    tip.textContent = '사각형을 닫으면 보너스 턴!';
    helper.append(this.scoreEl, tip);

    container.append(this.bannerEl, wrap, helper);
  }

  _pickEdgeFromEvent(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * LOGICAL_SIZE;
    const y = ((e.clientY - rect.top) / rect.height) * LOGICAL_SIZE;

    let best = null;
    let bestDist = 26; // 넉넉한 터치 히트 반경

    // 가로선 후보
    for (let r = 0; r < GRID_DOTS; r += 1) {
      const ey = PAD + r * STEP;
      for (let c = 0; c < BOXES; c += 1) {
        if (this.hEdges[r][c]) continue;
        const x1 = PAD + c * STEP + 10;
        const x2 = PAD + (c + 1) * STEP - 10;
        const cx = Math.max(x1, Math.min(x2, x));
        const d = Math.hypot(x - cx, y - ey);
        if (d < bestDist) {
          bestDist = d;
          best = { ori: 'h', r, c };
        }
      }
    }

    // 세로선 후보
    for (let r = 0; r < BOXES; r += 1) {
      const y1 = PAD + r * STEP + 10;
      const y2 = PAD + (r + 1) * STEP - 10;
      for (let c = 0; c < GRID_DOTS; c += 1) {
        if (this.vEdges[r][c]) continue;
        const ex = PAD + c * STEP;
        const cy = Math.max(y1, Math.min(y2, y));
        const d = Math.hypot(x - ex, y - cy);
        if (d < bestDist) {
          bestDist = d;
          best = { ori: 'v', r, c };
        }
      }
    }

    return best;
  }

  start() {
    this._resetTimer();
    this._updateStatus();
    this.render();
  }

  _resetTimer() {
    if (this.timerId) clearInterval(this.timerId);
    this.timeLeft = TURN_SECONDS;
    this._updateTimerUI();
    this.timerId = setInterval(() => {
      if (this.finished) return;
      this.timeLeft = Math.max(0, this.timeLeft - 1);
      this._updateTimerUI();
      if (this.timeLeft <= 5 && this.timeLeft > 0) this.ctx.sound.playTick();
      if (this.timeLeft === 0 && this.currentTurn === this.ctx.myRole) {
        const edge = this._findRandomOpenEdge();
        if (edge) this._tryPlayLocalEdge(edge.ori, edge.r, edge.c);
      }
    }, 1000);
  }

  _findRandomOpenEdge() {
    const open = [];
    for (let r = 0; r < GRID_DOTS; r += 1) {
      for (let c = 0; c < BOXES; c += 1) {
        if (!this.hEdges[r][c]) open.push({ ori: 'h', r, c });
      }
    }
    for (let r = 0; r < BOXES; r += 1) {
      for (let c = 0; c < GRID_DOTS; c += 1) {
        if (!this.vEdges[r][c]) open.push({ ori: 'v', r, c });
      }
    }
    if (open.length === 0) return null;
    return open[Math.floor(Math.random() * open.length)];
  }

  _tryPlayLocalEdge(ori, r, c) {
    if (!this._isValidEdge(ori, r, c)) return;
    this.hoverEdge = null;
    this._applyEdge(ori, r, c, this.ctx.myRole);
    this.ctx.sendEvent('db:edge', { ori, r, c }, { reliable: true });
  }

  onRemoteEvent(event) {
    if (this.finished || event.type !== 'db:edge') return;
    const { ori, r, c } = event.payload || {};
    if (event.role !== this.currentTurn) return;
    if (!this._isValidEdge(ori, r, c)) return;
    this._applyEdge(ori, r, c, event.role);
  }

  _isValidEdge(ori, r, c) {
    if (ori === 'h') {
      return Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < GRID_DOTS && c >= 0 && c < BOXES && !this.hEdges[r][c];
    }
    if (ori === 'v') {
      return Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < BOXES && c >= 0 && c < GRID_DOTS && !this.vEdges[r][c];
    }
    return false;
  }

  _applyEdge(ori, r, c, role) {
    if (ori === 'h') this.hEdges[r][c] = role;
    else this.vEdges[r][c] = role;

    this.lastEdge = { ori, r, c, role };

    // 새로 완성된 박스 확인
    let captured = 0;
    for (let br = 0; br < BOXES; br += 1) {
      for (let bc = 0; bc < BOXES; bc += 1) {
        if (this.boxes[br][bc]) continue;
        if (
          this.hEdges[br][bc] &&
          this.hEdges[br + 1][bc] &&
          this.vEdges[br][bc] &&
          this.vEdges[br][bc + 1]
        ) {
          this.boxes[br][bc] = role;
          this.scores[role] += 1;
          captured += 1;
        }
      }
    }

    if (captured > 0) {
      this.ctx.sound.playScore();
    } else {
      this.ctx.sound.playStone();
      this.currentTurn = role === 'host' ? 'guest' : 'host';
    }

    const total = this.scores.host + this.scores.guest;
    if (total >= BOXES * BOXES) {
      this.finished = true;
      if (this.timerId) clearInterval(this.timerId);
      this._updateStatus();
      this.render();
      const winner =
        this.scores.host > this.scores.guest
          ? 'host'
          : this.scores.guest > this.scores.host
            ? 'guest'
            : 'draw';
      this.ctx.finish({
        winner,
        scoreA: this.scores.host,
        scoreB: this.scores.guest,
        reason: `땅따먹기 최종 점령 ${this.scores.host}칸 : ${this.scores.guest}칸`,
      });
      return;
    }

    this._resetTimer();
    this._updateStatus();
    this.render();
  }

  _updateTimerUI() {
    if (this.timerEl) this.timerEl.textContent = `${this.timeLeft}초`;
    if (this.bannerEl) this.bannerEl.classList.toggle('is-urgent', this.timeLeft <= 5);
  }

  _updateStatus() {
    const isMine = this.currentTurn === this.ctx.myRole;
    if (this.bannerEl) this.bannerEl.classList.toggle('is-my-turn', isMine && !this.finished);
    if (this.statusEl) {
      this.statusEl.textContent = this.finished
        ? '경기 종료!'
        : isMine
          ? '내 차례입니다 — 빈 선을 그어 보세요'
          : `${this.ctx.opponentName} 님이 선을 고르는 중...`;
    }
    if (this.scoreEl) {
      this.scoreEl.textContent = `🟦 ${this.ctx.hostName} ${this.scores.host} : ${this.scores.guest} ${this.ctx.guestName} 🟥`;
    }
  }

  render() {
    if (!this.g) return;
    const g = this.g;

    g.fillStyle = '#0c1324';
    g.fillRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

    // 점령된 박스 칠하기
    for (let r = 0; r < BOXES; r += 1) {
      for (let c = 0; c < BOXES; c += 1) {
        const owner = this.boxes[r][c];
        const x = PAD + c * STEP;
        const y = PAD + r * STEP;
        if (owner) {
          g.fillStyle = owner === 'host' ? 'rgba(34, 211, 238, 0.24)' : 'rgba(251, 113, 133, 0.24)';
          g.fillRect(x + 4, y + 4, STEP - 8, STEP - 8);
          g.fillStyle = owner === 'host' ? '#22d3ee' : '#fb7185';
          g.font = '800 20px Outfit, sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(owner === 'host' ? 'P1' : 'P2', x + STEP / 2, y + STEP / 2);
        }
      }
    }

    // 가이드 점선 + 그어진 가로선
    for (let r = 0; r < GRID_DOTS; r += 1) {
      const y = PAD + r * STEP;
      for (let c = 0; c < BOXES; c += 1) {
        const x1 = PAD + c * STEP;
        const x2 = PAD + (c + 1) * STEP;
        const owner = this.hEdges[r][c];
        const isHover = this.hoverEdge?.ori === 'h' && this.hoverEdge.r === r && this.hoverEdge.c === c;
        const isLast = this.lastEdge?.ori === 'h' && this.lastEdge.r === r && this.lastEdge.c === c;

        g.beginPath();
        g.moveTo(x1, y);
        g.lineTo(x2, y);
        if (owner) {
          g.strokeStyle = owner === 'host' ? '#22d3ee' : '#fb7185';
          g.lineWidth = isLast ? 8 : 6;
        } else if (isHover) {
          g.strokeStyle = 'rgba(251, 191, 36, 0.78)';
          g.lineWidth = 6;
        } else {
          g.strokeStyle = 'rgba(255, 255, 255, 0.11)';
          g.lineWidth = 3;
        }
        g.lineCap = 'round';
        g.stroke();
      }
    }

    // 세로선
    for (let r = 0; r < BOXES; r += 1) {
      const y1 = PAD + r * STEP;
      const y2 = PAD + (r + 1) * STEP;
      for (let c = 0; c < GRID_DOTS; c += 1) {
        const x = PAD + c * STEP;
        const owner = this.vEdges[r][c];
        const isHover = this.hoverEdge?.ori === 'v' && this.hoverEdge.r === r && this.hoverEdge.c === c;
        const isLast = this.lastEdge?.ori === 'v' && this.lastEdge.r === r && this.lastEdge.c === c;

        g.beginPath();
        g.moveTo(x, y1);
        g.lineTo(x, y2);
        if (owner) {
          g.strokeStyle = owner === 'host' ? '#22d3ee' : '#fb7185';
          g.lineWidth = isLast ? 8 : 6;
        } else if (isHover) {
          g.strokeStyle = 'rgba(251, 191, 36, 0.78)';
          g.lineWidth = 6;
        } else {
          g.strokeStyle = 'rgba(255, 255, 255, 0.11)';
          g.lineWidth = 3;
        }
        g.lineCap = 'round';
        g.stroke();
      }
    }

    // 격자 점
    for (let r = 0; r < GRID_DOTS; r += 1) {
      for (let c = 0; c < GRID_DOTS; c += 1) {
        const x = PAD + c * STEP;
        const y = PAD + r * STEP;
        g.fillStyle = '#f4f7fb';
        g.beginPath();
        g.arc(x, y, 6.5, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  destroy() {
    this.finished = true;
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }
}

registerGame(new DotsBoxesGame());
