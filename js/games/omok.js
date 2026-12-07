/**
 * 게임 플러그인 1: 오목 (15x15 턴제 · 양측 규칙 검증 · 제한시간 30초)
 */
import { registerGame } from './registry.js';

const BOARD_SIZE = 15;
const TURN_LIMIT_SEC = 30;
const STAR_POINTS = [
  [3, 3],
  [3, 11],
  [7, 7],
  [11, 3],
  [11, 11],
];

class OmokGame {
  constructor() {
    this.id = 'omok';
    this.name = '오목';
    this.icon = '⚫';
    this.category = 'turn';
    this.duration = '1~3분';
    this.networkType = 'turn';
    this.description =
      '15x15 오목판에서 흑(선공)과 백이 번갈아 두어 가로·세로·대각선 5목을 먼저 완성하면 승리합니다.';
    this.controls = '원하는 교차점 터치 또는 클릭 (제한시간 30초)';

    this.ctx = null;
    this.board = [];
    this.currentTurn = 'host'; // 'host' | 'guest'
    this.blackRole = 'host';
    this.turnCount = 0;
    this.lastMove = null;
    this.winLine = null;
    this.hoverCell = null;
    this.finished = false;

    this.timeLeft = TURN_LIMIT_SEC;
    this.timerId = null;

    this.canvas = null;
    this.g = null;
    this.boardPx = 480;
    this.bannerEl = null;
    this.statusEl = null;
    this.timerEl = null;

    this._onResize = () => this._resizeCanvas();
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onPointerLeave = () => {
      this.hoverCell = null;
      this.render();
    };
    this._onClick = (e) => this._handleClick(e);
  }

  init(ctx) {
    this.ctx = ctx;
    this.board = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
    this.blackRole = ctx.firstTurnRole || 'host';
    this.currentTurn = this.blackRole;
    this.turnCount = 0;
    this.lastMove = null;
    this.winLine = null;
    this.hoverCell = null;
    this.finished = false;
    this.timeLeft = TURN_LIMIT_SEC;

    this._buildDOM();
    window.addEventListener('resize', this._onResize);
  }

  start() {
    this._resizeCanvas();
    this._updateTurnUI();
    this._startTurnTimer();
  }

  _buildDOM() {
    const { container, hostName, guestName, options } = this.ctx;
    container.innerHTML = '';

    // 턴 상태 + 30초 타이머 배너
    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'turn-banner';

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'turn-status-text';

    this.timerEl = document.createElement('div');
    this.timerEl.className = 'turn-timer';
    this.timerEl.textContent = `${TURN_LIMIT_SEC}초`;

    this.bannerEl.append(this.statusEl, this.timerEl);

    // 캔버스 래퍼
    const wrap = document.createElement('div');
    wrap.className = 'board-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas';
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    this.canvas.addEventListener('click', this._onClick);
    this.g = this.canvas.getContext('2d');
    wrap.appendChild(this.canvas);

    // 하단 범례
    const helper = document.createElement('div');
    helper.className = 'board-helper-row';

    const blackName = this.blackRole === 'host' ? hostName : guestName;
    const whiteName = this.blackRole === 'host' ? guestName : hostName;
    const ruleText =
      options?.omokTimeoutRule === 'forfeit' ? '시간 초과 시 패배' : '시간 초과 시 랜덤 착수';

    const legend = document.createElement('span');
    legend.textContent = `흑(선공): ${blackName} · 백(후공): ${whiteName}`;

    const ruleSpan = document.createElement('span');
    ruleSpan.textContent = `30초 제한 · ${ruleText}`;

    helper.append(legend, ruleSpan);
    container.append(this.bannerEl, wrap, helper);
  }

  _resizeCanvas() {
    if (!this.canvas || !this.g) return;
    const parentW = this.canvas.parentElement?.clientWidth || window.innerWidth - 48;
    const vw = Math.min(parentW, 560);
    const vh = Math.max(260, window.innerHeight - 290);
    const size = Math.max(260, Math.floor(Math.min(vw, vh)));
    this.boardPx = size;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;
    this.canvas.width = Math.floor(size * dpr);
    this.canvas.height = Math.floor(size * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  _gridMetrics() {
    const pad = Math.max(18, Math.round(this.boardPx * 0.055));
    const step = (this.boardPx - pad * 2) / (BOARD_SIZE - 1);
    return { pad, step };
  }

  _coordsFromPointer(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((e.clientX - rect.left) / rect.width) * this.boardPx;
    const y = ((e.clientY - rect.top) / rect.height) * this.boardPx;
    const { pad, step } = this._gridMetrics();
    const col = Math.round((x - pad) / step);
    const row = Math.round((y - pad) / step);
    if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return null;
    return { row, col };
  }

  _handlePointerMove(e) {
    if (e.pointerType === 'touch') return;
    if (this.finished || this.currentTurn !== this.ctx.myRole) return;
    const cell = this._coordsFromPointer(e);
    if (cell && this.board[cell.row][cell.col] === 0) {
      if (!this.hoverCell || this.hoverCell.row !== cell.row || this.hoverCell.col !== cell.col) {
        this.hoverCell = cell;
        this.render();
      }
    } else if (this.hoverCell) {
      this.hoverCell = null;
      this.render();
    }
  }

  _handleClick(e) {
    if (this.finished) return;
    if (this.currentTurn !== this.ctx.myRole) {
      this.ctx.sound.playError();
      return;
    }

    const cell = this._coordsFromPointer(e);
    if (!cell) return;
    if (!this._isValidMove(cell.row, cell.col, this.ctx.myRole)) {
      this.ctx.sound.playError();
      return;
    }

    const expectedTurnIndex = this.turnCount;
    this._applyMove(cell.row, cell.col, this.ctx.myRole);
    this.ctx.sendEvent('omok:move', {
      row: cell.row,
      col: cell.col,
      turnIndex: expectedTurnIndex,
    });
  }

  // --------------------------------------------------------------------------
  // 원격 이벤트 수신 및 불법 수 양측 검증
  // --------------------------------------------------------------------------

  onRemoteEvent(event) {
    if (this.finished) return;

    if (event.type === 'omok:move') {
      const { row, col, turnIndex } = event.payload || {};
      const actor = event.role;

      // 엄격한 규칙 검증: 차례 일치 + 턴 순번 일치 + 범위/빈칸 확인
      if (actor !== this.currentTurn) return;
      if (typeof turnIndex === 'number' && turnIndex !== this.turnCount) return;
      if (!this._isValidMove(row, col, actor)) return;

      this._applyMove(row, col, actor);
      return;
    }

    if (event.type === 'omok:timeout_forfeit') {
      const actor = event.role;
      if (actor !== this.currentTurn) return;
      const winner = actor === 'host' ? 'guest' : 'host';
      this._endGame(winner, `${actor === 'host' ? this.ctx.hostName : this.ctx.guestName} 님 시간 초과`);
    }
  }

  _isValidMove(row, col, role) {
    if (role !== this.currentTurn) return false;
    if (!Number.isInteger(row) || !Number.isInteger(col)) return false;
    if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return false;
    return this.board[row][col] === 0;
  }

  _applyMove(row, col, role) {
    const stone = role === this.blackRole ? 1 : 2; // 1: 흑, 2: 백
    this.board[row][col] = stone;
    this.lastMove = { row, col, stone };
    this.hoverCell = null;
    this.turnCount += 1;
    this.ctx.sound.playStone();

    const winCells = this._findFiveInARow(row, col, stone);
    if (winCells) {
      this.winLine = winCells;
      this.render();
      const winnerName = role === 'host' ? this.ctx.hostName : this.ctx.guestName;
      this._endGame(role, `${winnerName} 님이 5목을 완성했습니다! (${this.turnCount}수)`);
      return;
    }

    if (this.turnCount >= BOARD_SIZE * BOARD_SIZE) {
      this.render();
      this._endGame('draw', '오목판이 모두 차서 무승부로 종료되었습니다.');
      return;
    }

    this.currentTurn = role === 'host' ? 'guest' : 'host';
    this._updateTurnUI();
    this._startTurnTimer();
    this.render();
  }

  _findFiveInARow(row, col, stone) {
    const dirs = [
      [0, 1],
      [1, 0],
      [1, 1],
      [1, -1],
    ];

    for (const [dr, dc] of dirs) {
      const cells = [[row, col]];

      let r = row + dr;
      let c = col + dc;
      while (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE && this.board[r][c] === stone) {
        cells.push([r, c]);
        r += dr;
        c += dc;
      }

      r = row - dr;
      c = col - dc;
      while (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE && this.board[r][c] === stone) {
        cells.unshift([r, c]);
        r -= dr;
        c -= dc;
      }

      if (cells.length >= 5) {
        return cells;
      }
    }
    return null;
  }

  _startTurnTimer() {
    this._stopTurnTimer();
    this.timeLeft = TURN_LIMIT_SEC;
    this._updateTimerDisplay();

    this.timerId = setInterval(() => {
      if (this.finished) {
        this._stopTurnTimer();
        return;
      }

      this.timeLeft -= 1;
      this._updateTimerDisplay();

      if (this.timeLeft <= 5 && this.timeLeft > 0 && this.currentTurn === this.ctx.myRole) {
        this.ctx.sound.playTick();
      }

      if (this.timeLeft <= 0) {
        this._stopTurnTimer();
        // 내 턴일 때만 타임아웃 처리를 발신해 양쪽 충돌 방지
        if (this.currentTurn === this.ctx.myRole) {
          this._handleMyTimeout();
        }
      }
    }, 1000);
  }

  _handleMyTimeout() {
    if (this.finished) return;
    if (this.ctx.options?.omokTimeoutRule === 'forfeit') {
      this.ctx.sendEvent('omok:timeout_forfeit', {});
      const winner = this.ctx.myRole === 'host' ? 'guest' : 'host';
      this._endGame(winner, `${this.ctx.myName} 님 30초 제한 시간 초과`);
      return;
    }

    // 빈 칸 중 랜덤 착수
    const emptyCells = [];
    for (let r = 0; r < BOARD_SIZE; r += 1) {
      for (let c = 0; c < BOARD_SIZE; c += 1) {
        if (this.board[r][c] === 0) emptyCells.push({ row: r, col: c });
      }
    }
    if (emptyCells.length === 0) return;

    const pick = emptyCells[Math.floor(Math.random() * emptyCells.length)];
    const expectedTurnIndex = this.turnCount;
    this._applyMove(pick.row, pick.col, this.ctx.myRole);
    this.ctx.sendEvent('omok:move', {
      row: pick.row,
      col: pick.col,
      turnIndex: expectedTurnIndex,
      autoRandom: true,
    });
  }

  _stopTurnTimer() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  _updateTurnUI() {
    if (!this.statusEl || !this.bannerEl) return;
    const isMine = this.currentTurn === this.ctx.myRole;
    const stoneLabel = this.currentTurn === this.blackRole ? '흑돌' : '백돌';
    const turnOwner =
      this.currentTurn === 'host' ? this.ctx.hostName : this.ctx.guestName;

    this.bannerEl.classList.toggle('is-my-turn', isMine);
    this.statusEl.textContent = isMine
      ? `내 차례 (${stoneLabel}) — 교차점을 눌러 착수하세요`
      : `${turnOwner} 님의 차례 (${stoneLabel}) 대기 중...`;
  }

  _updateTimerDisplay() {
    if (!this.timerEl || !this.bannerEl) return;
    this.timerEl.textContent = `${Math.max(0, this.timeLeft)}초`;
    this.bannerEl.classList.toggle('is-urgent', this.timeLeft <= 5);
  }

  _endGame(winner, reason) {
    if (this.finished) return;
    this.finished = true;
    this._stopTurnTimer();
    this.ctx.finish({
      winner,
      scoreA: winner === 'host' ? 1 : 0,
      scoreB: winner === 'guest' ? 1 : 0,
      reason,
    });
  }

  // --------------------------------------------------------------------------
  // Canvas 렌더링 (따뜻한 우드+네온 아케이드 톤)
  // --------------------------------------------------------------------------

  render() {
    if (!this.g) return;
    const g = this.g;
    const size = this.boardPx;
    const { pad, step } = this._gridMetrics();

    // 보드 배경 (깊은 다크 월넛-슬레이트 톤으로 흑·백 돌 모두 시인성 극대화)
    const grad = g.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#c89b5c');
    grad.addColorStop(1, '#a97b41');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);

    // 외곽 테두리
    g.strokeStyle = 'rgba(20, 14, 8, 0.55)';
    g.lineWidth = 2;
    g.strokeRect(pad - 6, pad - 6, size - (pad - 6) * 2, size - (pad - 6) * 2);

    // 15x15 격자선
    g.strokeStyle = 'rgba(32, 20, 8, 0.68)';
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i < BOARD_SIZE; i += 1) {
      const p = pad + i * step;
      g.moveTo(pad, p);
      g.lineTo(size - pad, p);
      g.moveTo(p, pad);
      g.lineTo(p, size - pad);
    }
    g.stroke();

    // 화점 5개
    g.fillStyle = '#251709';
    STAR_POINTS.forEach(([r, c]) => {
      g.beginPath();
      g.arc(pad + c * step, pad + r * step, Math.max(3, step * 0.11), 0, Math.PI * 2);
      g.fill();
    });

    const stoneR = step * 0.43;

    // 호버 미리보기 돌
    if (this.hoverCell && !this.finished && this.currentTurn === this.ctx.myRole) {
      const cx = pad + this.hoverCell.col * step;
      const cy = pad + this.hoverCell.row * step;
      const isBlack = this.ctx.myRole === this.blackRole;
      g.save();
      g.globalAlpha = 0.45;
      g.fillStyle = isBlack ? '#0b0e14' : '#f8fafc';
      g.beginPath();
      g.arc(cx, cy, stoneR, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    // 놓인 돌 렌더링
    for (let r = 0; r < BOARD_SIZE; r += 1) {
      for (let c = 0; c < BOARD_SIZE; c += 1) {
        const val = this.board[r][c];
        if (val === 0) continue;
        const cx = pad + c * step;
        const cy = pad + r * step;

        // 그림자
        g.fillStyle = 'rgba(0, 0, 0, 0.3)';
        g.beginPath();
        g.arc(cx + 1.5, cy + 2, stoneR, 0, Math.PI * 2);
        g.fill();

        // 입체 그라디언트 돌
        const sGrad = g.createRadialGradient(
          cx - stoneR * 0.32,
          cy - stoneR * 0.32,
          stoneR * 0.12,
          cx,
          cy,
          stoneR
        );
        if (val === 1) {
          sGrad.addColorStop(0, '#475569');
          sGrad.addColorStop(0.45, '#111827');
          sGrad.addColorStop(1, '#020617');
        } else {
          sGrad.addColorStop(0, '#ffffff');
          sGrad.addColorStop(0.75, '#e2e8f0');
          sGrad.addColorStop(1, '#94a3b8');
        }
        g.fillStyle = sGrad;
        g.beginPath();
        g.arc(cx, cy, stoneR, 0, Math.PI * 2);
        g.fill();
      }
    }

    // 마지막 착수점 표시
    if (this.lastMove) {
      const cx = pad + this.lastMove.col * step;
      const cy = pad + this.lastMove.row * step;
      g.strokeStyle = '#22d3ee';
      g.lineWidth = 2.4;
      g.beginPath();
      g.arc(cx, cy, stoneR * 0.42, 0, Math.PI * 2);
      g.stroke();
    }

    // 승리 5목 하이라이트 선
    if (this.winLine && this.winLine.length >= 5) {
      const first = this.winLine[0];
      const last = this.winLine[this.winLine.length - 1];
      g.save();
      g.strokeStyle = '#22d3ee';
      g.lineWidth = Math.max(4, step * 0.16);
      g.lineCap = 'round';
      g.shadowColor = '#22d3ee';
      g.shadowBlur = 12;
      g.beginPath();
      g.moveTo(pad + first[1] * step, pad + first[0] * step);
      g.lineTo(pad + last[1] * step, pad + last[0] * step);
      g.stroke();
      g.restore();
    }
  }

  destroy() {
    this._stopTurnTimer();
    window.removeEventListener('resize', this._onResize);
    if (this.canvas) {
      this.canvas.removeEventListener('pointermove', this._onPointerMove);
      this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
      this.canvas.removeEventListener('click', this._onClick);
    }
    this.canvas = null;
    this.g = null;
  }
}

registerGame(new OmokGame());
