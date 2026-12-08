/**
 * 게임 플러그인 1: 오목 (15x15 턴제 · 흑만 뚫린 3-3 금수 / 막힌 3-3·백 3-3 허용 · 카야 원목 텍스처 · 제한시간 30초)
 */
import { showToast } from '../core/ui.js';
import { registerGame } from './registry.js';

const BOARD_SIZE = 15;
const TURN_LIMIT_SEC = 30;
const WOOD_TEXTURE_URL = './src/assets/images/apple_omok_kaya_1796703715593.jpg';
const AXES = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];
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
      '15x15 오목판에서 가로·세로·대각선 5목을 먼저 완성하면 승리합니다. 흑돌만 양쪽이 뚫린 3-3(쌍삼)이 금수이며, 막힌 3-3과 백돌의 3-3은 모두 허용됩니다.';
    this.controls = '원하는 교차점 터치 또는 클릭 (흑만 뚫린 3-3 금수 · 백 3-3 허용 · 30초 제한)';

    this.ctx = null;
    this.board = [];
    this.currentTurn = 'host'; // 'host' | 'guest'
    this.blackRole = 'host';
    this.turnCount = 0;
    this.lastMove = null;
    this.winLine = null;
    this.hoverCell = null;
    this.forbiddenSet = new Set();
    this.finished = false;

    this.timeLeft = TURN_LIMIT_SEC;
    this.timerId = null;

    this.canvas = null;
    this.g = null;
    this.boardPx = 480;
    this.bannerEl = null;
    this.statusEl = null;
    this.timerEl = null;

    this.woodImg = null;
    this.woodLoaded = false;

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
    this.forbiddenSet = new Set();
    this.finished = false;
    this.timeLeft = TURN_LIMIT_SEC;

    this._loadWoodTexture();
    this._buildDOM();
    window.addEventListener('resize', this._onResize);
  }

  _loadWoodTexture() {
    if (this.woodImg) return;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (img.naturalWidth > 0) {
        this.woodLoaded = true;
        this.render();
      }
    };
    img.onerror = () => {
      this.woodLoaded = false;
    };
    img.src = WOOD_TEXTURE_URL;
    this.woodImg = img;
  }

  start() {
    this._resizeCanvas();
    this._refreshForbiddenCells();
    this._updateTurnUI();
    this._startTurnTimer();
    this.render();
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
    this.canvas.className = 'game-board-canvas omok-board-canvas';
    this.canvas.draggable = false;
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('dragstart', (e) => e.preventDefault());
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
    ruleSpan.textContent = `흑만 뚫린 3-3 금수(✕) · 막힌 3-3 및 백 3-3 허용 · ${ruleText}`;

    helper.append(legend, ruleSpan);
    container.append(this.bannerEl, wrap, helper);
  }

  _resizeCanvas() {
    if (!this.canvas || !this.g) return;
    const parentW = this.canvas.parentElement?.clientWidth || window.innerWidth - 48;
    const vw = Math.min(parentW, 580);
    const vh = Math.max(260, window.innerHeight - 280);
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
    const pad = Math.max(20, Math.round(this.boardPx * 0.06));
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

    const myStone = this.ctx.myRole === this.blackRole ? 1 : 2;
    if (this.board[cell.row][cell.col] !== 0) {
      this.ctx.sound.playError();
      return;
    }

    if (this._isForbiddenOpenDoubleThree(cell.row, cell.col, myStone)) {
      this.ctx.sound.playError();
      showToast('흑돌은 뚫린 3-3(쌍삼) 금수 자리입니다! (막힌 3-3 및 백돌 3-3은 허용)', 'error', 2600);
      return;
    }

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
  // 뚫린 3-3 (활삼 2개 이상) 판정 — 막힌 3-3은 허용, 5목 완성 시 승리 우선
  // --------------------------------------------------------------------------

  _inBounds(r, c) {
    return r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE;
  }

  /**
   * (row, col)을 포함하는 방향 (dr, dc)의 연속 돌 길이가 정확히 4이고,
   * 양쪽 끝이 모두 빈칸(0)인 '열린 4(활사: 011110)'인지 검사
   */
  _isOpenFourContaining(row, col, dr, dc, stone, requiredCell = null) {
    let r1 = row;
    let c1 = col;
    while (this._inBounds(r1 - dr, c1 - dc) && this.board[r1 - dr][c1 - dc] === stone) {
      r1 -= dr;
      c1 -= dc;
    }
    let r2 = row;
    let c2 = col;
    while (this._inBounds(r2 + dr, c2 + dc) && this.board[r2 + dr][c2 + dc] === stone) {
      r2 += dr;
      c2 += dc;
    }

    const len = Math.max(Math.abs(r2 - r1), Math.abs(c2 - c1)) + 1;
    if (len !== 4) return false;

    // 보조로 놓아본 빈칸이 이 열린 4 내부에 포함되어 있는지 확인
    if (requiredCell) {
      let found = false;
      for (let i = 0; i < len; i += 1) {
        if (r1 + dr * i === requiredCell.r && c1 + dc * i === requiredCell.c) {
          found = true;
          break;
        }
      }
      if (!found) return false;
    }

    const beforeR = r1 - dr;
    const beforeC = c1 - dc;
    const afterR = r2 + dr;
    const afterC = c2 + dc;

    const openBefore = this._inBounds(beforeR, beforeC) && this.board[beforeR][beforeC] === 0;
    const openAfter = this._inBounds(afterR, afterC) && this.board[afterR][afterC] === 0;
    return openBefore && openAfter;
  }

  /**
   * (row, col)에 stone을 두었을 때 해당 축 (dr, dc)에 '뚫린 3(활삼)'이 생성되는지 검사
   * - 이미 연속 4목 이상이면 3이 아니므로 제외 (4-3 허용)
   * - 같은 축의 빈칸 하나를 더 채워 '양쪽이 모두 빈 열린 4(011110)'를 만들 수 있으면 진정한 뚫린 3!
   * - 한쪽이라도 상대 돌이나 판 끝으로 막힌 3은 011110을 만들 수 없으므로 자동 허용됨!
   */
  _createsOpenThreeOnAxis(row, col, dr, dc, stone) {
    // 현재 연속 길이가 이미 4 이상이면 4목이지 3목이 아님
    let run = 1;
    let r = row + dr;
    let c = col + dc;
    while (this._inBounds(r, c) && this.board[r][c] === stone) {
      run += 1;
      r += dr;
      c += dc;
    }
    r = row - dr;
    c = col - dc;
    while (this._inBounds(r, c) && this.board[r][c] === stone) {
      run += 1;
      r -= dr;
      c -= dc;
    }
    if (run >= 4) return false;

    for (let d = -4; d <= 4; d += 1) {
      if (d === 0) continue;
      const nr = row + dr * d;
      const nc = col + dc * d;
      if (!this._inBounds(nr, nc) || this.board[nr][nc] !== 0) continue;

      this.board[nr][nc] = stone;
      const becomesOpenFour = this._isOpenFourContaining(row, col, dr, dc, stone, {
        r: nr,
        c: nc,
      });
      this.board[nr][nc] = 0;

      if (becomesOpenFour) return true;
    }
    return false;
  }

  /**
   * (row, col)에 stone을 두면 뚫린 3이 2개 이상 동시에 만들어지는지(쌍삼 금수) 판정
   * - 흑돌(stone === 1)에게만 적용 (백돌은 뚫린 3-3, 막힌 3-3 모두 허용)
   * - 5목이 완성되는 수는 금수보다 승리가 우선하므로 허용
   */
  _isForbiddenOpenDoubleThree(row, col, stone) {
    if (stone !== 1) return false;
    if (!this._inBounds(row, col) || this.board[row][col] !== 0) return false;

    this.board[row][col] = stone;
    if (this._findFiveInARow(row, col, stone)) {
      this.board[row][col] = 0;
      return false;
    }

    let openThreeCount = 0;
    for (const [dr, dc] of AXES) {
      if (this._createsOpenThreeOnAxis(row, col, dr, dc, stone)) {
        openThreeCount += 1;
        if (openThreeCount >= 2) break;
      }
    }

    this.board[row][col] = 0;
    return openThreeCount >= 2;
  }

  _refreshForbiddenCells() {
    this.forbiddenSet.clear();
    if (this.finished || this.currentTurn !== this.ctx?.myRole) return;
    const myStone = this.ctx.myRole === this.blackRole ? 1 : 2;
    if (myStone !== 1) return;
    for (let r = 0; r < BOARD_SIZE; r += 1) {
      for (let c = 0; c < BOARD_SIZE; c += 1) {
        if (this.board[r][c] === 0 && this._isForbiddenOpenDoubleThree(r, c, myStone)) {
          this.forbiddenSet.add(`${r},${c}`);
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 원격 이벤트 수신 및 불법 수 양측 검증
  // --------------------------------------------------------------------------

  onRemoteEvent(event) {
    if (this.finished) return;

    if (event.type === 'omok:move') {
      const { row, col, turnIndex } = event.payload || {};
      const actor = event.role;

      // 엄격한 규칙 검증: 차례 일치 + 턴 순번 일치 + 범위/빈칸/뚫린 3-3 금수 확인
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
    if (!this._inBounds(row, col)) return false;
    if (this.board[row][col] !== 0) return false;
    const stone = role === this.blackRole ? 1 : 2;
    if (this._isForbiddenOpenDoubleThree(row, col, stone)) return false;
    return true;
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
      this.forbiddenSet.clear();
      this.render();
      const winnerName = role === 'host' ? this.ctx.hostName : this.ctx.guestName;
      this._endGame(role, `${winnerName} 님이 5목을 완성했습니다! (${this.turnCount}수)`);
      return;
    }

    if (this.turnCount >= BOARD_SIZE * BOARD_SIZE) {
      this.forbiddenSet.clear();
      this.render();
      this._endGame('draw', '오목판이 모두 차서 무승부로 종료되었습니다.');
      return;
    }

    this.currentTurn = role === 'host' ? 'guest' : 'host';
    this._refreshForbiddenCells();
    this._updateTurnUI();
    this._startTurnTimer();
    this.render();
  }

  _findFiveInARow(row, col, stone) {
    for (const [dr, dc] of AXES) {
      const cells = [[row, col]];

      let r = row + dr;
      let c = col + dc;
      while (this._inBounds(r, c) && this.board[r][c] === stone) {
        cells.push([r, c]);
        r += dr;
        c += dc;
      }

      r = row - dr;
      c = col - dc;
      while (this._inBounds(r, c) && this.board[r][c] === stone) {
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

    const myStone = this.ctx.myRole === this.blackRole ? 1 : 2;
    const validCells = [];
    for (let r = 0; r < BOARD_SIZE; r += 1) {
      for (let c = 0; c < BOARD_SIZE; c += 1) {
        if (this.board[r][c] === 0 && !this._isForbiddenOpenDoubleThree(r, c, myStone)) {
          validCells.push({ row: r, col: c });
        }
      }
    }
    if (validCells.length === 0) return;

    const pick = validCells[Math.floor(Math.random() * validCells.length)];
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
    const isBlackTurn = this.currentTurn === this.blackRole;
    const stoneLabel = isBlackTurn ? '흑돌' : '백돌';
    const ruleHint = isBlackTurn ? '흑 뚫린 3-3 금수' : '백 3-3 허용';
    const turnOwner =
      this.currentTurn === 'host' ? this.ctx.hostName : this.ctx.guestName;

    this.bannerEl.classList.toggle('is-my-turn', isMine);
    this.statusEl.textContent = isMine
      ? `내 차례 (${stoneLabel}) — 교차점에 착수하세요 (${ruleHint})`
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
  // Canvas 렌더링 (실제 카야 원목 텍스처 + 광택 흑/백 바둑돌 + 금수 표시)
  // --------------------------------------------------------------------------

  render() {
    if (!this.g) return;
    const g = this.g;
    const size = this.boardPx;
    const { pad, step } = this._gridMetrics();

    // 1. 실제 생성한 카야 나무판 텍스처 (로딩 전 폴백 그라디언트 포함)
    if (this.woodLoaded && this.woodImg) {
      g.drawImage(this.woodImg, 0, 0, size, size);
      // 미세한 상단 광원 + 가장자리 깊이감
      const vignette = g.createRadialGradient(
        size * 0.42,
        size * 0.34,
        size * 0.1,
        size * 0.5,
        size * 0.5,
        size * 0.72
      );
      vignette.addColorStop(0, 'rgba(255, 244, 214, 0.08)');
      vignette.addColorStop(1, 'rgba(34, 18, 5, 0.24)');
      g.fillStyle = vignette;
      g.fillRect(0, 0, size, size);
    } else {
      const grad = g.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0, '#d5a460');
      grad.addColorStop(1, '#b5803d');
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);
    }

    // 2. 고급 원목 외곽 베젤 프레임
    g.strokeStyle = 'rgba(42, 24, 9, 0.72)';
    g.lineWidth = 4;
    g.strokeRect(2, 2, size - 4, size - 4);

    g.strokeStyle = 'rgba(28, 16, 6, 0.78)';
    g.lineWidth = 1.6;
    g.strokeRect(pad - 6, pad - 6, size - (pad - 6) * 2, size - (pad - 6) * 2);

    // 3. 15x15 먹선 격자
    g.strokeStyle = 'rgba(28, 16, 6, 0.78)';
    g.lineWidth = 1.05;
    g.beginPath();
    for (let i = 0; i < BOARD_SIZE; i += 1) {
      const p = Math.round(pad + i * step) + 0.5;
      g.moveTo(pad, p);
      g.lineTo(size - pad, p);
      g.moveTo(p, pad);
      g.lineTo(p, size - pad);
    }
    g.stroke();

    // 4. 화점 5개
    g.fillStyle = '#1f1207';
    STAR_POINTS.forEach(([r, c]) => {
      g.beginPath();
      g.arc(pad + c * step, pad + r * step, Math.max(3.2, step * 0.115), 0, Math.PI * 2);
      g.fill();
    });

    const stoneR = step * 0.44;

    // 5. 뚫린 3-3 금수 자리 표시 (내 차례에만 선명한 ✕ 마커)
    if (!this.finished && this.currentTurn === this.ctx.myRole && this.forbiddenSet.size > 0) {
      g.save();
      const markR = Math.max(5, step * 0.24);
      for (const key of this.forbiddenSet) {
        const [rStr, cStr] = key.split(',');
        const cx = pad + Number(cStr) * step;
        const cy = pad + Number(rStr) * step;
        g.fillStyle = 'rgba(220, 38, 38, 0.16)';
        g.beginPath();
        g.arc(cx, cy, markR + 3, 0, Math.PI * 2);
        g.fill();

        g.strokeStyle = '#dc2626';
        g.lineWidth = 2.2;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(cx - markR, cy - markR);
        g.lineTo(cx + markR, cy + markR);
        g.moveTo(cx + markR, cy - markR);
        g.lineTo(cx - markR, cy + markR);
        g.stroke();
      }
      g.restore();
    }

    // 6. 호버 미리보기 돌 (금수 자리는 붉은 경고 링으로 표시)
    if (this.hoverCell && !this.finished && this.currentTurn === this.ctx.myRole) {
      const cx = pad + this.hoverCell.col * step;
      const cy = pad + this.hoverCell.row * step;
      const isForbidden = this.forbiddenSet.has(`${this.hoverCell.row},${this.hoverCell.col}`);
      const isBlack = this.ctx.myRole === this.blackRole;
      g.save();
      if (isForbidden) {
        g.strokeStyle = '#ef4444';
        g.lineWidth = 2.5;
        g.beginPath();
        g.arc(cx, cy, stoneR * 0.72, 0, Math.PI * 2);
        g.stroke();
      } else {
        g.globalAlpha = 0.5;
        g.fillStyle = isBlack ? '#0b0e14' : '#ffffff';
        g.beginPath();
        g.arc(cx, cy, stoneR, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }

    // 7. 입체 광택 바둑돌 렌더링
    for (let r = 0; r < BOARD_SIZE; r += 1) {
      for (let c = 0; c < BOARD_SIZE; c += 1) {
        const val = this.board[r][c];
        if (val === 0) continue;
        const cx = pad + c * step;
        const cy = pad + r * step;

        // 부드러운 접촉 그림자
        g.save();
        g.fillStyle = 'rgba(20, 10, 2, 0.38)';
        g.beginPath();
        g.arc(cx + 1.8, cy + 2.4, stoneR * 1.01, 0, Math.PI * 2);
        g.fill();

        const sGrad = g.createRadialGradient(
          cx - stoneR * 0.34,
          cy - stoneR * 0.34,
          stoneR * 0.08,
          cx,
          cy,
          stoneR
        );
        if (val === 1) {
          sGrad.addColorStop(0, '#5a6678');
          sGrad.addColorStop(0.28, '#1e2430');
          sGrad.addColorStop(0.78, '#0b0f18');
          sGrad.addColorStop(1, '#020409');
        } else {
          sGrad.addColorStop(0, '#ffffff');
          sGrad.addColorStop(0.62, '#f1f5f9');
          sGrad.addColorStop(0.9, '#cbd5e1');
          sGrad.addColorStop(1, '#94a3b8');
        }
        g.fillStyle = sGrad;
        g.beginPath();
        g.arc(cx, cy, stoneR, 0, Math.PI * 2);
        g.fill();

        // 미세한 림 하이라이트
        g.strokeStyle = val === 1 ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.18)';
        g.lineWidth = 0.8;
        g.stroke();
        g.restore();
      }
    }

    // 8. 마지막 착수점 표시
    if (this.lastMove) {
      const cx = pad + this.lastMove.col * step;
      const cy = pad + this.lastMove.row * step;
      g.strokeStyle = '#22d3ee';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(cx, cy, stoneR * 0.42, 0, Math.PI * 2);
      g.stroke();
    }

    // 9. 승리 5목 하이라이트 선
    if (this.winLine && this.winLine.length >= 5) {
      const first = this.winLine[0];
      const last = this.winLine[this.winLine.length - 1];
      g.save();
      g.strokeStyle = '#22d3ee';
      g.lineWidth = Math.max(4.5, step * 0.17);
      g.lineCap = 'round';
      g.shadowColor = '#22d3ee';
      g.shadowBlur = 14;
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
