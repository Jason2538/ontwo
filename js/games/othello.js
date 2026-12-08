/**
 * 게임 플러그인 3: 오델로 / 리버시 (8x8 · 뒤집기 · 자동 패스 · 양측 규칙 검증)
 */
import { registerGame } from './registry.js';

const SIZE = 8;
const TURN_LIMIT_SEC = 30;
const DIRS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

class OthelloGame {
  constructor() {
    this.id = 'othello';
    this.name = '오델로';
    this.icon = '⚪';
    this.category = 'turn';
    this.duration = '2~3분';
    this.networkType = 'turn';
    this.description =
      '8x8 보드에서 상대 돌을 사이에 끼워 내 색으로 뒤집습니다. 둘 곳이 없으면 자동 패스되며 최종 돌이 많은 쪽이 승리합니다.';
    this.controls = '가능한 칸(점 표시) 터치 또는 클릭';

    this.ctx = null;
    this.board = [];
    this.blackRole = 'host';
    this.currentTurn = 'host';
    this.turnCount = 0;
    this.lastMove = null;
    this.finished = false;
    this.timeLeft = TURN_LIMIT_SEC;
    this.timerId = null;

    this.canvas = null;
    this.g = null;
    this.boardPx = 440;
    this.bannerEl = null;
    this.statusEl = null;
    this.timerEl = null;
    this.countEl = null;

    this._onResize = () => this._resizeCanvas();
    this._onClick = (e) => this._handleClick(e);
  }

  init(ctx) {
    this.ctx = ctx;
    this.board = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
    this.board[3][3] = 2;
    this.board[3][4] = 1;
    this.board[4][3] = 1;
    this.board[4][4] = 2;

    this.blackRole = ctx.firstTurnRole || 'host';
    this.currentTurn = this.blackRole;
    this.turnCount = 0;
    this.lastMove = null;
    this.finished = false;
    this.timeLeft = TURN_LIMIT_SEC;

    this._buildDOM();
    window.addEventListener('resize', this._onResize);
  }

  start() {
    this._resizeCanvas();
    this._updateUI();
    this._startTurnTimer();
  }

  _buildDOM() {
    const { container } = this.ctx;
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
    this.canvas.addEventListener('click', this._onClick);
    this.g = this.canvas.getContext('2d');
    wrap.appendChild(this.canvas);

    const helper = document.createElement('div');
    helper.className = 'board-helper-row';
    this.countEl = document.createElement('span');
    const hint = document.createElement('span');
    hint.textContent = '빛나는 점이 표시된 칸에만 둘 수 있습니다';
    helper.append(this.countEl, hint);

    container.append(this.bannerEl, wrap, helper);
  }

  _resizeCanvas() {
    if (!this.canvas || !this.g) return;
    const parentW = this.canvas.parentElement?.clientWidth || window.innerWidth - 48;
    const size = Math.max(260, Math.floor(Math.min(parentW, window.innerHeight - 290, 500)));
    this.boardPx = size;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;
    this.canvas.width = Math.floor(size * dpr);
    this.canvas.height = Math.floor(size * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  _stoneForRole(role) {
    return role === this.blackRole ? 1 : 2;
  }

  _getFlips(row, col, stone) {
    if (row < 0 || row >= SIZE || col < 0 || col >= SIZE || this.board[row][col] !== 0) {
      return [];
    }
    const opp = stone === 1 ? 2 : 1;
    const total = [];

    for (const [dr, dc] of DIRS) {
      const line = [];
      let r = row + dr;
      let c = col + dc;
      while (r >= 0 && r < SIZE && c >= 0 && c < SIZE && this.board[r][c] === opp) {
        line.push([r, c]);
        r += dr;
        c += dc;
      }
      if (line.length > 0 && r >= 0 && r < SIZE && c >= 0 && c < SIZE && this.board[r][c] === stone) {
        total.push(...line);
      }
    }
    return total;
  }

  _getValidMoves(role) {
    const stone = this._stoneForRole(role);
    const moves = [];
    for (let r = 0; r < SIZE; r += 1) {
      for (let c = 0; c < SIZE; c += 1) {
        const flips = this._getFlips(r, c, stone);
        if (flips.length > 0) moves.push({ row: r, col: c, flips });
      }
    }
    return moves;
  }

  _handleClick(e) {
    if (this.finished || this.currentTurn !== this.ctx.myRole) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    const col = Math.floor(((e.clientX - rect.left) / rect.width) * SIZE);
    const row = Math.floor(((e.clientY - rect.top) / rect.height) * SIZE);
    const stone = this._stoneForRole(this.ctx.myRole);
    const flips = this._getFlips(row, col, stone);
    if (flips.length === 0) {
      this.ctx.sound.playError();
      return;
    }

    const expectedTurn = this.turnCount;
    this._applyMove(row, col, this.ctx.myRole, flips);
    this.ctx.sendEvent('oth:move', { row, col, turnIndex: expectedTurn });
  }

  onRemoteEvent(event) {
    if (this.finished || event.type !== 'oth:move') return;
    const { row, col, turnIndex } = event.payload || {};
    const actor = event.role;
    if (actor !== this.currentTurn) return;
    if (typeof turnIndex === 'number' && turnIndex !== this.turnCount) return;

    const stone = this._stoneForRole(actor);
    const flips = this._getFlips(row, col, stone);
    if (flips.length === 0) return;

    this._applyMove(row, col, actor, flips);
  }

  _applyMove(row, col, role, flips) {
    const stone = this._stoneForRole(role);
    this.board[row][col] = stone;
    flips.forEach(([fr, fc]) => {
      this.board[fr][fc] = stone;
    });
    this.lastMove = { row, col };
    this.turnCount += 1;
    this.ctx.sound.playStone();

    const nextRole = role === 'host' ? 'guest' : 'host';
    const nextMoves = this._getValidMoves(nextRole);
    const sameMoves = this._getValidMoves(role);

    if (nextMoves.length > 0) {
      this.currentTurn = nextRole;
      this._updateUI();
      this._startTurnTimer();
      this.render();
      return;
    }

    if (sameMoves.length > 0) {
      // 상대 둘 곳이 없어 자동 패스
      this.currentTurn = role;
      const skippedName = nextRole === 'host' ? this.ctx.hostName : this.ctx.guestName;
      this._updateUI(`${skippedName} 님은 둘 곳이 없어 자동 패스되었습니다!`);
      this._startTurnTimer();
      this.render();
      return;
    }

    // 양쪽 모두 둘 곳이 없거나 판이 가득 참 → 돌 개수 비교
    this.finished = true;
    this._stopTurnTimer();
    this.render();

    const { black, white } = this._countStones();
    const hostCount = this.blackRole === 'host' ? black : white;
    const guestCount = this.blackRole === 'guest' ? black : white;

    const winner = hostCount > guestCount ? 'host' : guestCount > hostCount ? 'guest' : 'draw';
    const reason =
      winner === 'draw'
        ? `최종 돌 개수 동점 (${hostCount} : ${guestCount})`
        : `최종 돌 개수 ${hostCount} : ${guestCount}`;

    this.ctx.finish({ winner, scoreA: hostCount, scoreB: guestCount, reason });
  }

  _countStones() {
    let black = 0;
    let white = 0;
    for (let r = 0; r < SIZE; r += 1) {
      for (let c = 0; c < SIZE; c += 1) {
        if (this.board[r][c] === 1) black += 1;
        else if (this.board[r][c] === 2) white += 1;
      }
    }
    return { black, white };
  }

  _startTurnTimer() {
    this._stopTurnTimer();
    this.timeLeft = TURN_LIMIT_SEC;
    this._updateTimerUI();

    this.timerId = setInterval(() => {
      if (this.finished) {
        this._stopTurnTimer();
        return;
      }
      this.timeLeft -= 1;
      this._updateTimerUI();

      if (this.timeLeft <= 5 && this.timeLeft > 0 && this.currentTurn === this.ctx.myRole) {
        this.ctx.sound.playTick();
      }
      if (this.timeLeft <= 0) {
        this._stopTurnTimer();
        if (this.currentTurn === this.ctx.myRole) {
          const moves = this._getValidMoves(this.ctx.myRole);
          if (moves.length > 0) {
            const pick = moves[Math.floor(Math.random() * moves.length)];
            const expectedTurn = this.turnCount;
            this._applyMove(pick.row, pick.col, this.ctx.myRole, pick.flips);
            this.ctx.sendEvent('oth:move', {
              row: pick.row,
              col: pick.col,
              turnIndex: expectedTurn,
            });
          }
        }
      }
    }, 1000);
  }

  _stopTurnTimer() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  _updateTimerUI() {
    if (!this.timerEl || !this.bannerEl) return;
    this.timerEl.textContent = `${Math.max(0, this.timeLeft)}초`;
    this.bannerEl.classList.toggle('is-urgent', this.timeLeft <= 5);
  }

  _updateUI(passNote = null) {
    if (!this.statusEl || !this.bannerEl || !this.countEl) return;
    const { black, white } = this._countStones();
    const blackName = this.blackRole === 'host' ? this.ctx.hostName : this.ctx.guestName;
    const whiteName = this.blackRole === 'host' ? this.ctx.guestName : this.ctx.hostName;
    this.countEl.textContent = `흑(${blackName}) ${black} : 백(${whiteName}) ${white}`;

    const isMine = this.currentTurn === this.ctx.myRole;
    const colorName = this.currentTurn === this.blackRole ? '흑돌' : '백돌';
    const owner = this.currentTurn === 'host' ? this.ctx.hostName : this.ctx.guestName;

    this.bannerEl.classList.toggle('is-my-turn', isMine);
    this.statusEl.textContent = passNote
      ? passNote
      : isMine
        ? `내 차례 (${colorName}) — 뒤집을 칸을 선택하세요`
        : `${owner} 님의 차례 (${colorName}) 대기 중...`;
  }

  render() {
    if (!this.g) return;
    const g = this.g;
    const size = this.boardPx;
    const cell = size / SIZE;

    // 딥 에메랄드 펠트 보드
    g.fillStyle = '#0d4a36';
    g.fillRect(0, 0, size, size);

    g.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    g.lineWidth = 1;
    for (let i = 0; i <= SIZE; i += 1) {
      const p = i * cell;
      g.beginPath();
      g.moveTo(p, 0);
      g.lineTo(p, size);
      g.moveTo(0, p);
      g.lineTo(size, p);
      g.stroke();
    }

    // 내 차례일 때 합법 수 표시
    if (!this.finished && this.currentTurn === this.ctx.myRole) {
      const validMoves = this._getValidMoves(this.ctx.myRole);
      validMoves.forEach(({ row, col }) => {
        const cx = (col + 0.5) * cell;
        const cy = (row + 0.5) * cell;
        g.fillStyle = 'rgba(34, 211, 238, 0.35)';
        g.beginPath();
        g.arc(cx, cy, cell * 0.16, 0, Math.PI * 2);
        g.fill();
      });
    }

    // 돌 그리기
    const rDisc = cell * 0.39;
    for (let r = 0; r < SIZE; r += 1) {
      for (let c = 0; c < SIZE; c += 1) {
        const val = this.board[r][c];
        if (val === 0) continue;
        const cx = (c + 0.5) * cell;
        const cy = (r + 0.5) * cell;

        g.fillStyle = 'rgba(0,0,0,0.32)';
        g.beginPath();
        g.arc(cx + 1.5, cy + 2, rDisc, 0, Math.PI * 2);
        g.fill();

        const grad = g.createRadialGradient(cx - rDisc * 0.3, cy - rDisc * 0.3, rDisc * 0.1, cx, cy, rDisc);
        if (val === 1) {
          grad.addColorStop(0, '#475569');
          grad.addColorStop(0.5, '#0f172a');
          grad.addColorStop(1, '#020617');
        } else {
          grad.addColorStop(0, '#ffffff');
          grad.addColorStop(0.75, '#e2e8f0');
          grad.addColorStop(1, '#94a3b8');
        }
        g.fillStyle = grad;
        g.beginPath();
        g.arc(cx, cy, rDisc, 0, Math.PI * 2);
        g.fill();
      }
    }

    if (this.lastMove) {
      const cx = (this.lastMove.col + 0.5) * cell;
      const cy = (this.lastMove.row + 0.5) * cell;
      g.strokeStyle = '#22d3ee';
      g.lineWidth = 2.4;
      g.beginPath();
      g.arc(cx, cy, rDisc * 0.38, 0, Math.PI * 2);
      g.stroke();
    }
  }

  destroy() {
    this._stopTurnTimer();
    window.removeEventListener('resize', this._onResize);
    if (this.canvas) this.canvas.removeEventListener('click', this._onClick);
    this.canvas = null;
    this.g = null;
  }
}

registerGame(new OthelloGame());
