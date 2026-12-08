/**
 * 게임 플러그인 5: 해전 게임 / 배틀쉽 (10x10 · 함선 5척 직접 배치 · 비밀 배치 해시 검증)
 */
import { randomSalt, sha256Hex } from '../core/realtime.js';
import { registerGame } from './registry.js';

const GRID = 10;
const SHIPS = [
  { id: 'carrier', name: '항공모함', len: 5 },
  { id: 'battleship', name: '전함', len: 4 },
  { id: 'cruiser', name: '순양함', len: 3 },
  { id: 'sub', name: '잠수함', len: 3 },
  { id: 'destroyer', name: '구축함', len: 2 },
];
const TOTAL_SHIP_CELLS = SHIPS.reduce((acc, s) => acc + s.len, 0);

class BattleshipGame {
  constructor() {
    this.id = 'battleship';
    this.name = '해전 게임';
    this.icon = '🚢';
    this.category = 'turn';
    this.duration = '2~3분';
    this.networkType = 'commit-reveal';
    this.description =
      '10x10 해역에 함선 5척을 배치하고 번갈아 포격해 상대 함대를 먼저 모두 격침시키면 승리합니다.';
    this.controls = '함선 배치(회전/랜덤 지원) 후 상대 해역 칸 터치';

    this.ctx = null;
    this.phase = 'setup'; // 'setup' | 'battle' | 'finished'
    this.orientation = 'H'; // 'H' | 'V'
    this.placedShips = []; // { id, name, len, cells: [[r,c], ...] }
    this.myBoard = []; // null or shipId
    this.myHitsReceived = new Set(); // "r,c"
    this.myMissesReceived = new Set();

    // 내가 상대 해역에 쏜 기록
    this.shotsFired = new Map(); // "r,c" -> 'hit' | 'miss' | 'sunk'
    this.myHitCount = 0;
    this.oppHitCount = 0;
    this.sunkEnemyShips = [];

    this.mySalt = '';
    this.myCommitted = false;
    this.remoteCommitHash = null;
    this.currentTurn = 'host';
    this.awaitingReply = false;
    this.lastStatusText = '';
  }

  init(ctx) {
    this.ctx = ctx;
    this.phase = 'setup';
    this.orientation = 'H';
    this.placedShips = [];
    this.myBoard = Array.from({ length: GRID }, () => Array(GRID).fill(null));
    this.myHitsReceived = new Set();
    this.myMissesReceived = new Set();
    this.shotsFired = new Map();
    this.myHitCount = 0;
    this.oppHitCount = 0;
    this.sunkEnemyShips = [];

    this.mySalt = randomSalt();
    this.myCommitted = false;
    this.remoteCommitHash = null;
    this.currentTurn = ctx.firstTurnRole || 'host';
    this.awaitingReply = false;
    this.lastStatusText = '';
  }

  start() {
    this.render();
  }

  _nextShipToPlace() {
    return SHIPS.find((s) => !this.placedShips.some((p) => p.id === s.id)) || null;
  }

  _canPlace(row, col, len, orient) {
    for (let i = 0; i < len; i += 1) {
      const r = orient === 'V' ? row + i : row;
      const c = orient === 'H' ? col + i : col;
      if (r < 0 || r >= GRID || c < 0 || c >= GRID) return false;
      if (this.myBoard[r][c] !== null) return false;
    }
    return true;
  }

  _placeShip(ship, row, col, orient) {
    if (!this._canPlace(row, col, ship.len, orient)) return false;
    const cells = [];
    for (let i = 0; i < ship.len; i += 1) {
      const r = orient === 'V' ? row + i : row;
      const c = orient === 'H' ? col + i : col;
      this.myBoard[r][c] = ship.id;
      cells.push([r, c]);
    }
    this.placedShips.push({ ...ship, cells });
    return true;
  }

  _clearShips() {
    this.placedShips = [];
    this.myBoard = Array.from({ length: GRID }, () => Array(GRID).fill(null));
  }

  _randomizeShips() {
    this._clearShips();
    for (const ship of SHIPS) {
      let placed = false;
      for (let attempt = 0; attempt < 200 && !placed; attempt += 1) {
        const orient = Math.random() < 0.5 ? 'H' : 'V';
        const r = Math.floor(Math.random() * GRID);
        const c = Math.floor(Math.random() * GRID);
        placed = this._placeShip(ship, r, c, orient);
      }
    }
    this.ctx.sound.playClick();
    this.render();
  }

  async _lockPlacement() {
    if (this.placedShips.length !== SHIPS.length || this.myCommitted) return;
    this.myCommitted = true;
    const layoutStr = JSON.stringify(this.placedShips.map((s) => [s.id, s.cells]));
    const hash = await sha256Hex(`${layoutStr}:${this.mySalt}`);
    this.ctx.sound.playReady(true);
    this.ctx.sendEvent('bs:commit', { hash });
    this._checkBattleStart();
    this.render();
  }

  _checkBattleStart() {
    if (this.myCommitted && this.remoteCommitHash && this.phase === 'setup') {
      this.phase = 'battle';
      this.ctx.sound.playJoin();
      this.render();
    }
  }

  _fireAt(r, c) {
    if (this.phase !== 'battle' || this.currentTurn !== this.ctx.myRole || this.awaitingReply) return;
    const key = `${r},${c}`;
    if (this.shotsFired.has(key)) {
      this.ctx.sound.playError();
      return;
    }
    this.awaitingReply = true;
    this.ctx.sound.playStone();
    this.ctx.sendEvent('bs:fire', { r, c });
    this.render();
  }

  onRemoteEvent(event) {
    if (this.phase === 'finished') return;

    if (event.type === 'bs:commit') {
      this.remoteCommitHash = event.payload?.hash || 'committed';
      this._checkBattleStart();
      this.render();
      return;
    }

    if (event.type === 'bs:fire') {
      const { r, c } = event.payload || {};
      if (event.role !== this.currentTurn) return;
      if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || r >= GRID || c < 0 || c >= GRID) return;

      const key = `${r},${c}`;
      const shipId = this.myBoard[r][c];
      let hit = false;
      let sunkShip = null;

      if (shipId) {
        hit = true;
        if (!this.myHitsReceived.has(key)) {
          this.myHitsReceived.add(key);
          this.oppHitCount += 1;
        }
        const ship = this.placedShips.find((s) => s.id === shipId);
        if (ship && ship.cells.every(([sr, sc]) => this.myHitsReceived.has(`${sr},${sc}`))) {
          sunkShip = { id: ship.id, name: ship.name, cells: ship.cells };
        }
        this.ctx.sound.playExplode();
      } else {
        this.myMissesReceived.add(key);
        this.ctx.sound.playDrop();
      }

      const allSunk = this.oppHitCount >= TOTAL_SHIP_CELLS;
      this.ctx.sendEvent('bs:fire_result', { r, c, hit, sunkShip, allSunk });

      if (allSunk) {
        this.phase = 'finished';
        this.render();
        const winnerName = event.role === 'host' ? this.ctx.hostName : this.ctx.guestName;
        this.ctx.finish({
          winner: event.role,
          scoreA: event.role === 'host' ? 5 : this.sunkEnemyShips.length,
          scoreB: event.role === 'guest' ? 5 : this.sunkEnemyShips.length,
          reason: `${winnerName} 님이 함선 5척을 모두 격침시켰습니다!`,
        });
      } else {
        this.lastStatusText = hit
          ? sunkShip
            ? `경고! 아군 ${sunkShip.name}이(가) 격침되었습니다!`
            : `아군 함선이 피격되었습니다 (${String.fromCharCode(65 + c)}${r + 1})`
          : `상대 포격이 빗나갔습니다 (${String.fromCharCode(65 + c)}${r + 1})`;
        this.currentTurn = this.ctx.myRole;
        this.render();
      }
      return;
    }

    if (event.type === 'bs:fire_result') {
      const { r, c, hit, sunkShip, allSunk } = event.payload || {};
      this.awaitingReply = false;
      const key = `${r},${c}`;

      if (hit) {
        this.shotsFired.set(key, 'hit');
        this.myHitCount += 1;
        if (sunkShip && Array.isArray(sunkShip.cells)) {
          this.sunkEnemyShips.push(sunkShip.name);
          sunkShip.cells.forEach(([sr, sc]) => this.shotsFired.set(`${sr},${sc}`, 'sunk'));
          this.lastStatusText = `명중! 적 ${sunkShip.name} 격침! (${this.sunkEnemyShips.length}/5)`;
          this.ctx.sound.playExplode();
        } else {
          this.lastStatusText = `명중! (${String.fromCharCode(65 + c)}${r + 1})`;
          this.ctx.sound.playHit();
        }
      } else {
        this.shotsFired.set(key, 'miss');
        this.lastStatusText = `빗나감 (${String.fromCharCode(65 + c)}${r + 1})`;
        this.ctx.sound.playDrop();
      }

      if (allSunk) {
        this.phase = 'finished';
        this.render();
        this.ctx.finish({
          winner: this.ctx.myRole,
          scoreA: this.ctx.myRole === 'host' ? 5 : this.oppHitCount,
          scoreB: this.ctx.myRole === 'guest' ? 5 : this.oppHitCount,
          reason: `${this.ctx.myName} 님이 적 함대 5척을 모두 격침시켰습니다!`,
        });
      } else {
        this.currentTurn = this.ctx.myRole === 'host' ? 'guest' : 'host';
        this.render();
      }
    }
  }

  render() {
    const { container } = this.ctx;
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'bs-layout';

    const isMyTurn =
      (this.phase === 'setup' && !this.myCommitted) ||
      (this.phase === 'battle' && this.currentTurn === this.ctx.myRole && !this.awaitingReply);

    const banner = document.createElement('div');
    banner.className = `turn-banner${isMyTurn ? ' is-my-turn' : ''}`;

    const status = document.createElement('div');
    status.className = 'turn-status-text';

    const nextShip = this._nextShipToPlace();
    if (this.phase === 'setup') {
      if (this.myCommitted) {
        status.textContent = '배치 완료! 상대방이 함선을 배치하기를 기다리는 중...';
      } else if (nextShip) {
        status.textContent = `배치할 함선: ${nextShip.name} (${nextShip.len}칸 · ${
          this.orientation === 'H' ? '가로' : '세로'
        })`;
      } else {
        status.textContent = '5척 배치 완료! "배치 확정" 버튼을 눌러 전투를 시작하세요.';
      }
    } else if (this.phase === 'battle') {
      status.textContent =
        this.currentTurn === this.ctx.myRole
          ? this.awaitingReply
            ? '포탄 착탄 확인 중...'
            : '내 포격 차례 — 오른쪽(적 해역) 칸을 터치해 발사하세요'
          : `${this.ctx.opponentName} 님의 포격을 대기 중...`;
    } else {
      status.textContent = '해전이 종료되었습니다!';
    }

    const statRight = document.createElement('div');
    statRight.className = 'turn-timer';
    statRight.textContent =
      this.phase === 'setup'
        ? `${this.placedShips.length}/5척`
        : `격침 ${this.sunkEnemyShips.length}/5`;

    banner.append(status, statRight);
    wrap.appendChild(banner);

    if (this.phase === 'setup') {
      const toolbar = document.createElement('div');
      toolbar.className = 'bs-toolbar';

      const btnRotate = document.createElement('button');
      btnRotate.type = 'button';
      btnRotate.className = 'btn-secondary btn-sm';
      btnRotate.disabled = this.myCommitted;
      btnRotate.textContent = `방향 회전 (${this.orientation === 'H' ? '가로 →' : '세로 ↓'})`;
      btnRotate.addEventListener('click', () => {
        this.orientation = this.orientation === 'H' ? 'V' : 'H';
        this.ctx.sound.playClick();
        this.render();
      });

      const btnRand = document.createElement('button');
      btnRand.type = 'button';
      btnRand.className = 'btn-secondary btn-sm';
      btnRand.disabled = this.myCommitted;
      btnRand.textContent = '랜덤 배치';
      btnRand.addEventListener('click', () => this._randomizeShips());

      const btnReset = document.createElement('button');
      btnReset.type = 'button';
      btnReset.className = 'btn-secondary btn-sm';
      btnReset.disabled = this.myCommitted;
      btnReset.textContent = '초기화';
      btnReset.addEventListener('click', () => {
        this._clearShips();
        this.ctx.sound.playClick();
        this.render();
      });

      const btnConfirm = document.createElement('button');
      btnConfirm.type = 'button';
      btnConfirm.className = 'btn-primary btn-sm';
      btnConfirm.disabled = this.myCommitted || this.placedShips.length !== SHIPS.length;
      btnConfirm.textContent = this.myCommitted ? '확정됨' : '배치 확정';
      btnConfirm.addEventListener('click', () => this._lockPlacement());

      toolbar.append(btnRotate, btnRand, btnReset, btnConfirm);
      wrap.appendChild(toolbar);

      wrap.appendChild(this._renderGrid('내 해역 (터치해서 함선 배치)', 'setup'));
    } else {
      if (this.lastStatusText) {
        const sub = document.createElement('div');
        sub.className = 'bs-sub-note';
        sub.textContent = this.lastStatusText;
        wrap.appendChild(sub);
      }

      const dual = document.createElement('div');
      dual.className = 'bs-dual-boards';
      dual.append(
        this._renderGrid('적 해역 (포격 대상)', 'enemy'),
        this._renderGrid('내 해역 (방어 현황)', 'own')
      );
      wrap.appendChild(dual);
    }

    container.appendChild(wrap);
  }

  _renderGrid(title, mode) {
    const box = document.createElement('div');
    box.className = 'bs-board-box';

    const label = document.createElement('div');
    label.className = 'bs-board-title';
    label.textContent = title;
    box.appendChild(label);

    const grid = document.createElement('div');
    grid.className = 'bs-grid';

    for (let r = 0; r < GRID; r += 1) {
      for (let c = 0; c < GRID; c += 1) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'bs-cell';
        const key = `${r},${c}`;

        if (mode === 'setup' || mode === 'own') {
          const hasShip = this.myBoard[r][c] !== null;
          if (hasShip) cell.classList.add('is-ship');
          if (this.myHitsReceived.has(key)) {
            cell.classList.add('is-hit');
            cell.textContent = '✕';
          } else if (this.myMissesReceived.has(key)) {
            cell.classList.add('is-miss');
            cell.textContent = '•';
          }

          if (mode === 'setup' && !this.myCommitted) {
            cell.addEventListener('click', () => {
              const ship = this._nextShipToPlace();
              if (!ship) return;
              if (this._placeShip(ship, r, c, this.orientation)) {
                this.ctx.sound.playStone();
                this.render();
              } else {
                this.ctx.sound.playError();
              }
            });
          } else {
            cell.disabled = true;
          }
        } else {
          // enemy radar
          const res = this.shotsFired.get(key);
          if (res === 'sunk') {
            cell.classList.add('is-sunk');
            cell.textContent = '💥';
            cell.disabled = true;
          } else if (res === 'hit') {
            cell.classList.add('is-hit');
            cell.textContent = '✕';
            cell.disabled = true;
          } else if (res === 'miss') {
            cell.classList.add('is-miss');
            cell.textContent = '•';
            cell.disabled = true;
          } else {
            cell.disabled = this.currentTurn !== this.ctx.myRole || this.awaitingReply || this.phase !== 'battle';
            cell.addEventListener('click', () => this._fireAt(r, c));
          }
        }

        grid.appendChild(cell);
      }
    }

    box.appendChild(grid);
    return box;
  }

  destroy() {}
}

registerGame(new BattleshipGame());
