/**
 * 게임 플러그인 2: 커넥트4 / 사목 떨어뜨리기 (7x6 턴제 · 낙하 애니메이션 · 터치/키보드)
 */
import { registerGame } from './registry.js';

const COLS = 7;
const ROWS = 6;
const TURN_LIMIT_SEC = 30;

class Connect4Game {
  constructor() {
    this.id = 'connect4';
    this.name = '커넥트4';
    this.icon = '🔴';
    this.category = 'turn';
    this.duration = '1~2분';
    this.networkType = 'turn';
    this.description =
      '7x6 보드에 디스크를 떨어뜨려 가로·세로·대각선으로 4개를 먼저 연결하면 승리합니다.';
    this.controls = '열 터치/클릭 또는 방향키(←/→) + 스페이스바';

    this.ctx = null;
    this.board = [];
    this.currentTurn = 'host';
    this.turnCount = 0;
    this.selectedCol = 3;
    this.winCells = null;
    this.lastMove = null;
    this.finished = false;

    this.fallingDisc = null; // { col, targetRow, role, y, vy }
    this.animRaf = null;
    this.timeLeft = TURN_LIMIT_SEC;
    this.timerId = null;

    this.canvas = null;
    this.g = null;
    this.canvasW = 520;
    this.canvasH = 446;
    this.bannerEl = null;
    this.statusEl = null;
    this.timerEl = null;
    this.colButtons = [];

    this._onResize = () => this._resizeCanvas();
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onClick = (e) => this._handleCanvasClick(e);
    this._onKeyDown = (e) => this._handleKeyDown(e);
  }

  init(ctx) {
    this.ctx = ctx;
    this.board = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
    this.currentTurn = ctx.firstTurnRole || 'host';
    this.turnCount = 0;
    this.selectedCol = 3;
    this.winCells = null;
    this.lastMove = null;
    this.finished = false;
    this.fallingDisc = null;
    this.timeLeft = TURN_LIMIT_SEC;

    this._buildDOM();
    window.addEventListener('resize', this._onResize);
    window.addEventListener('keydown', this._onKeyDown);
  }

  start() {
    this._resizeCanvas();
    this._updateTurnUI();
    this._startTurnTimer();
  }

  _buildDOM() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    // 턴 배너
    this.bannerEl = document.createElement('div');
    this.bannerEl.className = 'turn-banner';

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'turn-status-text';

    this.timerEl = document.createElement('div');
    this.timerEl.className = 'turn-timer';
    this.timerEl.textContent = `${TURN_LIMIT_SEC}초`;

    this.bannerEl.append(this.statusEl, this.timerEl);

    // 캔버스
    const wrap = document.createElement('div');
    wrap.className = 'board-canvas-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas';
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('click', this._onClick);
    this.g = this.canvas.getContext('2d');
    wrap.appendChild(this.canvas);

    // 모바일/태블릿용 큰 열 선택 버튼 1~7
    const colBar = document.createElement('div');
    colBar.className = 'c4-mobile-bar';
    this.colButtons = [];

    for (let c = 0; c < COLS; c += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'c4-col-btn';
      btn.textContent = String(c + 1);
      btn.setAttribute('aria-label', `${c + 1}번 열에 떨어뜨리기`);
      btn.addEventListener('click', () => {
        this.selectedCol = c;
        this._tryMyDrop(c);
      });
      colBar.appendChild(btn);
      this.colButtons.push(btn);
    }

    // 하단 범례
    const helper = document.createElement('div');
    helper.className = 'board-helper-row';

    const legend = document.createElement('span');
    legend.textContent = `시안(P1): ${hostName} · 코랄(P2): ${guestName}`;

    const hint = document.createElement('span');
    hint.textContent = 'PC: ←/→ + Space · 모바일: 보드 또는 숫자 버튼 터치';

    helper.append(legend, hint);
    container.append(this.bannerEl, wrap, colBar, helper);
  }

  _resizeCanvas() {
    if (!this.canvas || !this.g) return;
    const parentW = this.canvas.parentElement?.clientWidth || window.innerWidth - 40;
    const maxW = Math.min(parentW, 560);
    const maxH = Math.max(240, window.innerHeight - 330);
    const ratio = ROWS / COLS;

    let w = maxW;
    let h = Math.round(w * ratio);
    if (h > maxH) {
      h = maxH;
      w = Math.round(h / ratio);
    }

    this.canvasW = Math.max(260, w);
    this.canvasH = Math.max(222, h);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${this.canvasW}px`;
    this.canvas.style.height = `${this.canvasH}px`;
    this.canvas.width = Math.floor(this.canvasW * dpr);
    this.canvas.height = Math.floor(this.canvasH * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  _colFromPointer(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0) return this.selectedCol;
    const x = e.clientX - rect.left;
    const col = Math.floor((x / rect.width) * COLS);
    return Math.max(0, Math.min(COLS - 1, col));
  }

  _handlePointerMove(e) {
    if (e.pointerType === 'touch') return;
    if (this.finished || this.currentTurn !== this.ctx.myRole) return;
    const col = this._colFromPointer(e);
    if (col !== this.selectedCol) {
      this.selectedCol = col;
      this._syncColButtons();
      this.render();
    }
  }

  _handleCanvasClick(e) {
    const col = this._colFromPointer(e);
    this.selectedCol = col;
    this._tryMyDrop(col);
  }

  _handleKeyDown(e) {
    const tag = (e.target?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if (this.finished || this.currentTurn !== this.ctx.myRole) return;

    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      this.selectedCol = (this.selectedCol + COLS - 1) % COLS;
      this._syncColButtons();
      this.render();
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      this.selectedCol = (this.selectedCol + 1) % COLS;
      this._syncColButtons();
      this.render();
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      this._tryMyDrop(this.selectedCol);
    }
  }

  _tryMyDrop(col) {
    if (this.finished || this.fallingDisc) return;
    if (this.currentTurn !== this.ctx.myRole) {
      this.ctx.sound.playError();
      return;
    }

    const row = this._findAvailableRow(col);
    if (row === -1) {
      this.ctx.sound.playError();
      return;
    }

    const expectedTurnIndex = this.turnCount;
    this._startDropAnimation(col, row, this.ctx.myRole);
    this.ctx.sendEvent('c4:drop', {
      col,
      turnIndex: expectedTurnIndex,
    });
  }

  // --------------------------------------------------------------------------
  // 원격 이벤트 수신 & 양측 규칙 검증
  // --------------------------------------------------------------------------

  onRemoteEvent(event) {
    if (this.finished) return;

    if (event.type === 'c4:drop') {
      // 이전 디스크 낙하 애니메이션이 아직 끝나는 중이면 먼저 착지 완료시켜 차례 꼬임 방지
      if (this.fallingDisc) {
        this._finalizeDrop(this.fallingDisc);
        if (this.finished) return;
      }

      const { col, turnIndex } = event.payload || {};
      const actor = event.role;

      if (actor !== this.currentTurn) return;
      if (typeof turnIndex === 'number' && turnIndex !== this.turnCount) return;
      if (!Number.isInteger(col) || col < 0 || col >= COLS) return;

      const row = this._findAvailableRow(col);
      if (row === -1) return;

      this._startDropAnimation(col, row, actor);
    }
  }

  _findAvailableRow(col) {
    for (let r = ROWS - 1; r >= 0; r -= 1) {
      if (this.board[r][col] === 0) return r;
    }
    return -1;
  }

  _startDropAnimation(col, targetRow, role) {
    this._stopTurnTimer();
    const cellH = this.canvasH / ROWS;
    const targetY = (targetRow + 0.5) * cellH;

    this.fallingDisc = {
      col,
      targetRow,
      role,
      y: -cellH * 0.4,
      targetY,
      vy: 0,
      bounced: false,
    };

    const step = () => {
      const d = this.fallingDisc;
      if (!d) return;

      d.vy += Math.max(1.8, cellH * 0.042);
      d.y += d.vy;

      if (d.y >= d.targetY) {
        if (!d.bounced && d.vy > 6) {
          d.y = d.targetY;
          d.vy = -d.vy * 0.24;
          d.bounced = true;
          this.ctx.sound.playDrop();
        } else {
          d.y = d.targetY;
          this.animRaf = null;
          this._finalizeDrop(d);
          return;
        }
      }

      this.render();
      this.animRaf = requestAnimationFrame(step);
    };

    this.animRaf = requestAnimationFrame(step);
  }

  _finalizeDrop(disc) {
    this.fallingDisc = null;
    if (this.animRaf) {
      cancelAnimationFrame(this.animRaf);
      this.animRaf = null;
    }

    const val = disc.role === 'host' ? 1 : 2;
    this.board[disc.targetRow][disc.col] = val;
    this.lastMove = { row: disc.targetRow, col: disc.col };
    this.turnCount += 1;

    if (!disc.bounced) {
      this.ctx.sound.playDrop();
    }

    const win = this._checkWin(disc.targetRow, disc.col, val);
    if (win) {
      this.winCells = win;
      this.finished = true;
      this._syncColButtons();
      this.render();
      const winnerName = disc.role === 'host' ? this.ctx.hostName : this.ctx.guestName;
      this.ctx.finish({
        winner: disc.role,
        scoreA: disc.role === 'host' ? 1 : 0,
        scoreB: disc.role === 'guest' ? 1 : 0,
        reason: `${winnerName} 님이 4개를 먼저 연결했습니다! (${this.turnCount}수)`,
      });
      return;
    }

    if (this.turnCount >= ROWS * COLS) {
      this.finished = true;
      this._syncColButtons();
      this.render();
      this.ctx.finish({
        winner: 'draw',
        scoreA: 0,
        scoreB: 0,
        reason: '모든 칸이 채워져 무승부로 종료되었습니다.',
      });
      return;
    }

    this.currentTurn = disc.role === 'host' ? 'guest' : 'host';
    this._updateTurnUI();
    this._startTurnTimer();
    this.render();
  }

  _checkWin(row, col, val) {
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
      while (r >= 0 && r < ROWS && c >= 0 && c < COLS && this.board[r][c] === val) {
        cells.push([r, c]);
        r += dr;
        c += dc;
      }

      r = row - dr;
      c = col - dc;
      while (r >= 0 && r < ROWS && c >= 0 && c < COLS && this.board[r][c] === val) {
        cells.unshift([r, c]);
        r -= dr;
        c -= dc;
      }

      if (cells.length >= 4) return cells;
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
        if (this.currentTurn === this.ctx.myRole) {
          const validCols = [];
          for (let c = 0; c < COLS; c += 1) {
            if (this._findAvailableRow(c) !== -1) validCols.push(c);
          }
          if (validCols.length > 0) {
            const pick = validCols[Math.floor(Math.random() * validCols.length)];
            this._tryMyDrop(pick);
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

  _updateTurnUI() {
    if (!this.statusEl || !this.bannerEl) return;
    const isMine = this.currentTurn === this.ctx.myRole;
    const owner = this.currentTurn === 'host' ? this.ctx.hostName : this.ctx.guestName;
    const colorLabel = this.currentTurn === 'host' ? '시안' : '코랄';

    this.bannerEl.classList.toggle('is-my-turn', isMine);
    this.statusEl.textContent = isMine
      ? `내 차례 (${colorLabel}) — 열을 선택해 디스크를 떨어뜨리세요`
      : `${owner} 님의 차례 (${colorLabel}) 대기 중...`;

    this._syncColButtons();
  }

  _syncColButtons() {
    const isMine = this.currentTurn === this.ctx.myRole && !this.finished;
    this.colButtons.forEach((btn, idx) => {
      const full = this._findAvailableRow(idx) === -1;
      btn.disabled = !isMine || full;
      btn.classList.toggle('is-selected', isMine && !full && idx === this.selectedCol);
    });
  }

  _updateTimerDisplay() {
    if (!this.timerEl || !this.bannerEl) return;
    this.timerEl.textContent = `${Math.max(0, this.timeLeft)}초`;
    this.bannerEl.classList.toggle('is-urgent', this.timeLeft <= 5);
  }

  // --------------------------------------------------------------------------
  // Canvas 렌더링
  // --------------------------------------------------------------------------

  render() {
    if (!this.g) return;
    const g = this.g;
    const w = this.canvasW;
    const h = this.canvasH;
    const cellW = w / COLS;
    const cellH = h / ROWS;
    const discR = Math.min(cellW, cellH) * 0.39;

    // 1. 깊은 백그라운드
    g.fillStyle = '#0b1220';
    g.fillRect(0, 0, w, h);

    // 선택 열 하이라이트
    if (!this.finished && this.currentTurn === this.ctx.myRole && !this.fallingDisc) {
      g.fillStyle = 'rgba(34, 211, 238, 0.08)';
      g.fillRect(this.selectedCol * cellW, 0, cellW, h);
    }

    // 2. 떨어지는 중인 디스크 (보드 프레임 뒤에 그려 구멍 사이로 내려가는 느낌 구현)
    if (this.fallingDisc) {
      const cx = (this.fallingDisc.col + 0.5) * cellW;
      this._drawDisc(g, cx, this.fallingDisc.y, discR, this.fallingDisc.role === 'host' ? 1 : 2);
    }

    // 3. 이미 착지한 디스크들
    for (let r = 0; r < ROWS; r += 1) {
      for (let c = 0; c < COLS; c += 1) {
        const val = this.board[r][c];
        if (val === 0) continue;
        const cx = (c + 0.5) * cellW;
        const cy = (r + 0.5) * cellH;
        this._drawDisc(g, cx, cy, discR, val);
      }
    }

    // 4. 네온 아케이드 보드 전면 프레임 (구멍 뚫기)
    g.save();
    g.fillStyle = '#182848';
    g.beginPath();
    g.rect(0, 0, w, h);
    for (let r = 0; r < ROWS; r += 1) {
      for (let c = 0; c < COLS; c += 1) {
        const cx = (c + 0.5) * cellW;
        const cy = (r + 0.5) * cellH;
        g.moveTo(cx + discR, cy);
        g.arc(cx, cy, discR, 0, Math.PI * 2, true);
      }
    }
    g.fill('evenodd');

    // 슬롯 림 테두리
    g.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    g.lineWidth = 1.5;
    for (let r = 0; r < ROWS; r += 1) {
      for (let c = 0; c < COLS; c += 1) {
        const cx = (c + 0.5) * cellW;
        const cy = (r + 0.5) * cellH;
        g.beginPath();
        g.arc(cx, cy, discR, 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.restore();

    // 마지막 착수 마커
    if (this.lastMove) {
      const cx = (this.lastMove.col + 0.5) * cellW;
      const cy = (this.lastMove.row + 0.5) * cellH;
      g.strokeStyle = '#ffffff';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(cx, cy, discR * 0.35, 0, Math.PI * 2);
      g.stroke();
    }

    // 승리 4개 하이라이트
    if (this.winCells) {
      g.save();
      g.strokeStyle = '#fbbf24';
      g.lineWidth = 4;
      g.shadowColor = '#fbbf24';
      g.shadowBlur = 12;
      this.winCells.forEach(([r, c]) => {
        const cx = (c + 0.5) * cellW;
        const cy = (r + 0.5) * cellH;
        g.beginPath();
        g.arc(cx, cy, discR * 0.92, 0, Math.PI * 2);
        g.stroke();
      });
      g.restore();
    }
  }

  _drawDisc(g, cx, cy, r, val) {
    const grad = g.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    if (val === 1) {
      grad.addColorStop(0, '#67e8f9');
      grad.addColorStop(0.65, '#22d3ee');
      grad.addColorStop(1, '#0e7490');
    } else {
      grad.addColorStop(0, '#fda4af');
      grad.addColorStop(0.65, '#fb7185');
      grad.addColorStop(1, '#be123c');
    }
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cy, r * 0.98, 0, Math.PI * 2);
    g.fill();
  }

  destroy() {
    this._stopTurnTimer();
    if (this.animRaf) {
      cancelAnimationFrame(this.animRaf);
      this.animRaf = null;
    }
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('keydown', this._onKeyDown);
    if (this.canvas) {
      this.canvas.removeEventListener('pointermove', this._onPointerMove);
      this.canvas.removeEventListener('click', this._onClick);
    }
    this.canvas = null;
    this.g = null;
  }
}

registerGame(new Connect4Game());
