/**
 * 2인 전용 확장 게임 10종 (기존 21종 + 10종 = 총 31종)
 * 1. hex — 헥스 영토 연결 (7×7)
 * 2. mancala — 만칼라 보석 옮기기
 * 3. nim — 님(Nim) 돌 가져가기
 * 4. checkers — 체커 (8×8 대각선 점프 & 킹)
 * 5. minesweeper_duel — 지뢰찾기 깃발 대결 (9×9)
 * 6. colorflood — 컬러 플러드 영토전 (10×10)
 * 7. archery_duel — 바람 활쏘기 대결 (3발 합산)
 * 8. brickbreaker_vs — 벽돌깨기 스피드 배틀 (35초)
 * 9. wordchain — 끝말잇기 서바이벌
 * 10. blackjack_duel — 21 블랙잭 심리전 (5라운드)
 */
import { registerGame } from './registry.js';
import { clamp, createArcadeControls } from '../core/realtime.js';

function other2P(role) {
  return role === 'host' ? 'guest' : 'host';
}

// ============================================================================
// 1. 헥스 영토 연결 (hex)
// ============================================================================
function createHexGame() {
  const N = 7;
  let ctx = null;
  let board = [];
  let turn = 'host';
  let ended = false;
  let statusEl = null;
  let gridEl = null;

  function hasPath(role) {
    const val = role === 'host' ? 1 : 2;
    const visited = Array.from({ length: N }, () => Array(N).fill(false));
    const q = [];
    if (role === 'host') {
      // 좌(col=0) -> 우(col=N-1)
      for (let r = 0; r < N; r += 1) {
        if (board[r][0] === val) {
          visited[r][0] = true;
          q.push([r, 0]);
        }
      }
    } else {
      // 상(row=0) -> 하(row=N-1)
      for (let c = 0; c < N; c += 1) {
        if (board[0][c] === val) {
          visited[0][c] = true;
          q.push([0, c]);
        }
      }
    }
    const dirs = [[-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0]];
    while (q.length > 0) {
      const [r, c] = q.shift();
      if (role === 'host' && c === N - 1) return true;
      if (role === 'guest' && r === N - 1) return true;
      for (const [dr, dc] of dirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < N && nc >= 0 && nc < N && !visited[nr][nc] && board[nr][nc] === val) {
          visited[nr][nc] = true;
          q.push([nr, nc]);
        }
      }
    }
    return false;
  }

  function renderUI() {
    if (!statusEl || !gridEl) return;
    const isMyTurn = turn === ctx.myRole;
    statusEl.textContent = ended
      ? '경기 종료'
      : isMyTurn
        ? `내 차례 (${ctx.myRole === 'host' ? '파랑: 좌↔우 연결' : '빨강: 상↕하 연결'})`
        : `${ctx.getPlayerName(turn)} 님의 차례입니다...`;

    gridEl.innerHTML = '';
    for (let r = 0; r < N; r += 1) {
      const rowEl = document.createElement('div');
      rowEl.className = 'hex-row';
      rowEl.style.paddingLeft = `${r * 16}px`;
      for (let c = 0; c < N; c += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const v = board[r][c];
        btn.className = `hex-cell${v === 1 ? ' is-p1' : v === 2 ? ' is-p2' : ''}`;
        btn.disabled = ended || !isMyTurn || v !== 0;
        btn.textContent = v === 1 ? '●' : v === 2 ? '●' : '';
        btn.addEventListener('click', () => place(r, c, ctx.myRole, true));
        rowEl.appendChild(btn);
      }
      gridEl.appendChild(rowEl);
    }
  }

  function place(r, c, role, emit) {
    if (ended || turn !== role || board[r][c] !== 0) return;
    board[r][c] = role === 'host' ? 1 : 2;
    ctx.sound.playStone();
    if (emit) ctx.sendEvent('hex:move', { r, c }, { reliable: true });
    if (hasPath(role)) {
      ended = true;
      renderUI();
      ctx.finish({
        winner: role,
        reason: `${ctx.getPlayerName(role)} 님이 양쪽 변을 완벽히 연결했습니다!`,
      });
      return;
    }
    turn = other2P(role);
    renderUI();
  }

  return {
    id: 'hex',
    name: '헥스 영토 연결',
    icon: '🔷',
    players: 2,
    category: 'turn',
    duration: '1~2분',
    description: '7×7 마름모 보드에서 파랑(P1)은 좌↔우, 빨강(P2)은 상↕하를 자신의 타일로 먼저 연결하면 승리합니다.',
    controls: '빈 육각 타일 클릭/터치',
    init(c) {
      ctx = c;
      board = Array.from({ length: N }, () => Array(N).fill(0));
      turn = ctx.firstTurnRole || 'host';
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      gridEl = document.createElement('div');
      gridEl.className = 'hex-board';
      const legend = document.createElement('div');
      legend.className = 'board-helper-row';
      legend.textContent = `파랑(${ctx.hostName}): 왼쪽 ↔ 오른쪽 연결 · 빨강(${ctx.guestName}): 위쪽 ↕ 아래쪽 연결`;
      wrap.append(statusEl, gridEl, legend);
      ctx.container.appendChild(wrap);
    },
    start() { renderUI(); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ev.type === 'hex:move') place(ev.payload.r, ev.payload.c, ev.role, false);
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 2. 만칼라 (mancala)
// ============================================================================
function createMancalaGame() {
  // pits 0..5 = host, pit 6 = host store, pits 7..12 = guest, pit 13 = guest store
  let ctx = null;
  let pits = [];
  let turn = 'host';
  let ended = false;
  let statusEl = null;
  let boardEl = null;

  function applyMove(pitIdx, role, emit) {
    if (ended || turn !== role) return;
    const validRange = role === 'host' ? pitIdx >= 0 && pitIdx <= 5 : pitIdx >= 7 && pitIdx <= 12;
    if (!validRange || pits[pitIdx] <= 0) return;

    if (emit) ctx.sendEvent('mancala:move', { pitIdx }, { reliable: true });
    let stones = pits[pitIdx];
    pits[pitIdx] = 0;
    let cur = pitIdx;
    const oppStore = role === 'host' ? 13 : 6;
    const myStore = role === 'host' ? 6 : 13;

    while (stones > 0) {
      cur = (cur + 1) % 14;
      if (cur === oppStore) continue;
      pits[cur] += 1;
      stones -= 1;
    }

    // 마지막 구슬이 내 빈 구멍에 떨어지면 맞은편 구슬 가로채기
    const landedMySide = role === 'host' ? cur >= 0 && cur <= 5 : cur >= 7 && cur <= 12;
    if (landedMySide && pits[cur] === 1) {
      const opp = 12 - cur;
      if (pits[opp] > 0) {
        pits[myStore] += pits[opp] + 1;
        pits[opp] = 0;
        pits[cur] = 0;
        ctx.sound.playScore();
      } else {
        ctx.sound.playStone();
      }
    } else {
      ctx.sound.playStone();
    }

    const hostSideSum = pits.slice(0, 6).reduce((a, b) => a + b, 0);
    const guestSideSum = pits.slice(7, 13).reduce((a, b) => a + b, 0);
    if (hostSideSum === 0 || guestSideSum === 0) {
      pits[6] += hostSideSum;
      pits[13] += guestSideSum;
      for (let i = 0; i < 6; i += 1) pits[i] = 0;
      for (let i = 7; i < 13; i += 1) pits[i] = 0;
      ended = true;
      renderUI();
      const winner = pits[6] > pits[13] ? 'host' : pits[13] > pits[6] ? 'guest' : 'draw';
      ctx.finish({
        winner,
        reason: `최종 보석 수 ${ctx.hostName} ${pits[6]} : ${pits[13]} ${ctx.guestName}`,
      });
      return;
    }

    // 내 저장소에 딱 떨어지면 추가 턴!
    if (cur !== myStore) {
      turn = other2P(role);
    }
    renderUI();
  }

  function renderUI() {
    if (!statusEl || !boardEl) return;
    const isMyTurn = turn === ctx.myRole;
    statusEl.textContent = ended
      ? '경기 종료'
      : isMyTurn
        ? `내 차례! 내 줄의 구멍을 선택하세요 (${ctx.hostName} ${pits[6]} : ${pits[13]} ${ctx.guestName})`
        : `${ctx.getPlayerName(turn)} 님이 보석을 고르는 중...`;

    const myIsHost = ctx.myRole === 'host';
    const topIndices = myIsHost ? [12, 11, 10, 9, 8, 7] : [5, 4, 3, 2, 1, 0];
    const botIndices = myIsHost ? [0, 1, 2, 3, 4, 5] : [7, 8, 9, 10, 11, 12];
    const leftStore = myIsHost ? 13 : 6;
    const rightStore = myIsHost ? 6 : 13;

    boardEl.innerHTML = '';
    const leftEl = document.createElement('div');
    leftEl.className = 'mancala-store';
    leftEl.innerHTML = `<span class="mancala-store-lbl">상대</span><strong>${pits[leftStore]}</strong>`;

    const mid = document.createElement('div');
    mid.className = 'mancala-mid';

    const topRow = document.createElement('div');
    topRow.className = 'mancala-row';
    topIndices.forEach((idx) => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'mancala-pit is-opp';
      cell.disabled = true;
      cell.textContent = String(pits[idx]);
      topRow.appendChild(cell);
    });

    const botRow = document.createElement('div');
    botRow.className = 'mancala-row';
    botIndices.forEach((idx) => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'mancala-pit is-mine';
      cell.disabled = ended || !isMyTurn || pits[idx] <= 0;
      cell.textContent = String(pits[idx]);
      cell.addEventListener('click', () => applyMove(idx, ctx.myRole, true));
      botRow.appendChild(cell);
    });

    mid.append(topRow, botRow);

    const rightEl = document.createElement('div');
    rightEl.className = 'mancala-store is-mine';
    rightEl.innerHTML = `<span class="mancala-store-lbl">나</span><strong>${pits[rightStore]}</strong>`;

    boardEl.append(leftEl, mid, rightEl);
  }

  return {
    id: 'mancala',
    name: '만칼라',
    icon: '💎',
    players: 2,
    category: 'turn',
    duration: '1~2분',
    description: '내 구멍의 보석을 반시계 방향으로 뿌려 저장소에 모으세요. 마지막 보석이 내 저장소에 떨어지면 한 번 더, 빈 구멍에 떨어지면 맞은편을 가로챕니다.',
    controls: '아래쪽 내 구멍 클릭/터치',
    init(c) {
      ctx = c;
      pits = [4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0];
      turn = ctx.firstTurnRole || 'host';
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      boardEl = document.createElement('div');
      boardEl.className = 'mancala-board';
      wrap.append(statusEl, boardEl);
      ctx.container.appendChild(wrap);
    },
    start() { renderUI(); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ev.type === 'mancala:move') applyMove(ev.payload.pitIdx, ev.role, false);
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 3. 님(Nim) 돌 가져가기 (nim)
// ============================================================================
function createNimGame() {
  let ctx = null;
  let piles = [1, 3, 5, 7];
  let turn = 'host';
  let ended = false;
  let statusEl = null;
  let boardEl = null;

  function take(rowIdx, count, role, emit) {
    if (ended || turn !== role) return;
    if (rowIdx < 0 || rowIdx >= piles.length || count < 1 || count > piles[rowIdx]) return;
    piles[rowIdx] -= count;
    ctx.sound.playStone();
    if (emit) ctx.sendEvent('nim:take', { rowIdx, count }, { reliable: true });

    const remaining = piles.reduce((a, b) => a + b, 0);
    if (remaining === 0) {
      ended = true;
      renderUI();
      ctx.finish({
        winner: role,
        reason: `${ctx.getPlayerName(role)} 님이 마지막 돌을 가져가 승리했습니다!`,
      });
      return;
    }
    turn = other2P(role);
    renderUI();
  }

  function renderUI() {
    if (!statusEl || !boardEl) return;
    const isMyTurn = turn === ctx.myRole;
    statusEl.textContent = ended
      ? '경기 종료'
      : isMyTurn
        ? '내 차례! 한 줄에서 가져갈 돌의 개수를 선택하세요 (마지막 돌 = 승리)'
        : `${ctx.getPlayerName(turn)} 님이 고민하는 중...`;

    boardEl.innerHTML = '';
    piles.forEach((cnt, r) => {
      const row = document.createElement('div');
      row.className = 'nim-row';

      const stonesWrap = document.createElement('div');
      stonesWrap.className = 'nim-stones';
      for (let i = 0; i < cnt; i += 1) {
        const st = document.createElement('span');
        st.className = 'nim-stone';
        stonesWrap.appendChild(st);
      }
      if (cnt === 0) {
        const empty = document.createElement('span');
        empty.className = 'nim-empty';
        empty.textContent = '비어 있음';
        stonesWrap.appendChild(empty);
      }

      const btns = document.createElement('div');
      btns.className = 'nim-actions';
      for (let k = 1; k <= Math.min(cnt, 4); k += 1) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn-secondary btn-sm';
        b.disabled = ended || !isMyTurn;
        b.textContent = `-${k}`;
        b.addEventListener('click', () => take(r, k, ctx.myRole, true));
        btns.appendChild(b);
      }
      if (cnt > 4) {
        const allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.className = 'btn-secondary btn-sm';
        allBtn.disabled = ended || !isMyTurn;
        allBtn.textContent = `전부(-${cnt})`;
        allBtn.addEventListener('click', () => take(r, cnt, ctx.myRole, true));
        btns.appendChild(allBtn);
      }

      row.append(stonesWrap, btns);
      boardEl.appendChild(row);
    });
  }

  return {
    id: 'nim',
    name: '님(Nim) 돌 게임',
    icon: '🪨',
    players: 2,
    category: 'turn',
    duration: '1분',
    description: '4줄(1·3·5·7개)의 돌 더미에서 매 턴 한 줄을 골라 원하는 만큼 돌을 가져갑니다. 마지막 돌을 가져가는 사람이 승리합니다.',
    controls: '원하는 줄의 가져오기 버튼 클릭',
    init(c) {
      ctx = c;
      piles = [1, 3, 5, 7];
      turn = ctx.firstTurnRole || 'host';
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      boardEl = document.createElement('div');
      boardEl.className = 'nim-board';
      wrap.append(statusEl, boardEl);
      ctx.container.appendChild(wrap);
    },
    start() { renderUI(); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ev.type === 'nim:take') take(ev.payload.rowIdx, ev.payload.count, ev.role, false);
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 4. 체커 (checkers)
// ============================================================================
function createCheckersGame() {
  // 0 empty, 1 host man (moves up -1), 2 host king, 3 guest man (moves down +1), 4 guest king
  let ctx = null;
  let board = [];
  let turn = 'host';
  let selected = null;
  let ended = false;
  let statusEl = null;
  let gridEl = null;

  const isRolePiece = (v, role) => (role === 'host' ? v === 1 || v === 2 : v === 3 || v === 4);
  const isKing = (v) => v === 2 || v === 4;

  function getValidMovesFor(r, c, role) {
    const v = board[r][c];
    if (!isRolePiece(v, role)) return [];
    const dirs = isKing(v)
      ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
      : role === 'host'
        ? [[-1, -1], [-1, 1]]
        : [[1, -1], [1, 1]];
    const jumps = [];
    const steps = [];
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue;
      if (board[nr][nc] === 0) {
        steps.push({ r: nr, c: nc, cap: null });
      } else if (!isRolePiece(board[nr][nc], role)) {
        const jr = r + dr * 2;
        const jc = c + dc * 2;
        if (jr >= 0 && jr < 8 && jc >= 0 && jc < 8 && board[jr][jc] === 0) {
          jumps.push({ r: jr, c: jc, cap: [nr, nc] });
        }
      }
    }
    return [...jumps, ...steps];
  }

  function hasAnyMove(role) {
    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < 8; c += 1) {
        if (getValidMovesFor(r, c, role).length > 0) return true;
      }
    }
    return false;
  }

  function applyMove(fr, fc, tr, tc, role, emit) {
    if (ended || turn !== role) return;
    const moves = getValidMovesFor(fr, fc, role);
    const mv = moves.find((m) => m.r === tr && m.c === tc);
    if (!mv) return;

    let piece = board[fr][fc];
    board[fr][fc] = 0;
    if (mv.cap) {
      board[mv.cap[0]][mv.cap[1]] = 0;
      ctx.sound.playScore();
    } else {
      ctx.sound.playStone();
    }
    if (role === 'host' && tr === 0) piece = 2;
    if (role === 'guest' && tr === 7) piece = 4;
    board[tr][tc] = piece;
    selected = null;

    if (emit) ctx.sendEvent('chk:move', { fr, fc, tr, tc }, { reliable: true });

    const opp = other2P(role);
    if (!hasAnyMove(opp)) {
      ended = true;
      renderUI();
      ctx.finish({
        winner: role,
        reason: `${ctx.getPlayerName(role)} 님이 상대의 모든 말을 제압했습니다!`,
      });
      return;
    }

    turn = opp;
    renderUI();
  }

  function renderUI() {
    if (!statusEl || !gridEl) return;
    const isMyTurn = turn === ctx.myRole;
    statusEl.textContent = ended
      ? '경기 종료'
      : isMyTurn
        ? '내 차례! 내 말을 누른 뒤 이동할 칸을 선택하세요'
        : `${ctx.getPlayerName(turn)} 님의 차례입니다...`;

    const validTargets = selected ? getValidMovesFor(selected[0], selected[1], ctx.myRole) : [];
    gridEl.innerHTML = '';
    const flip = ctx.myRole === 'guest';

    for (let vr = 0; vr < 8; vr += 1) {
      for (let vc = 0; vc < 8; vc += 1) {
        const r = flip ? 7 - vr : vr;
        const c = flip ? 7 - vc : vc;
        const dark = (r + c) % 2 === 1;
        const v = board[r][c];
        const isSel = selected && selected[0] === r && selected[1] === c;
        const isTarget = validTargets.some((m) => m.r === r && m.c === c);

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `chk-cell${dark ? ' is-dark' : ' is-light'}${isSel ? ' is-selected' : ''}${isTarget ? ' is-target' : ''}`;
        cell.disabled = ended || !isMyTurn || !dark;

        if (v !== 0) {
          const disc = document.createElement('span');
          disc.className = `chk-piece${v <= 2 ? ' is-p1' : ' is-p2'}`;
          disc.textContent = isKing(v) ? '♔' : '';
          cell.appendChild(disc);
        }

        cell.addEventListener('click', () => {
          if (ended || !isMyTurn) return;
          if (isTarget && selected) {
            applyMove(selected[0], selected[1], r, c, ctx.myRole, true);
          } else if (isRolePiece(v, ctx.myRole)) {
            selected = [r, c];
            ctx.sound.playClick();
            renderUI();
          }
        });
        gridEl.appendChild(cell);
      }
    }
  }

  return {
    id: 'checkers',
    name: '체커',
    icon: '♟️',
    players: 2,
    category: 'turn',
    duration: '2~3분',
    description: '8×8 체커보드에서 대각선으로 이동하고 상대 말을 뛰어넘어 잡으세요. 끝줄에 도달하면 양방향으로 이동하는 킹(♔)이 됩니다.',
    controls: '내 말 선택 후 이동할 대각선 칸 클릭',
    init(c) {
      ctx = c;
      board = Array.from({ length: 8 }, () => Array(8).fill(0));
      for (let r = 0; r < 3; r += 1) {
        for (let c2 = 0; c2 < 8; c2 += 1) {
          if ((r + c2) % 2 === 1) board[r][c2] = 3;
        }
      }
      for (let r = 5; r < 8; r += 1) {
        for (let c2 = 0; c2 < 8; c2 += 1) {
          if ((r + c2) % 2 === 1) board[r][c2] = 1;
        }
      }
      turn = ctx.firstTurnRole || 'host';
      selected = null;
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      gridEl = document.createElement('div');
      gridEl.className = 'chk-grid';
      wrap.append(statusEl, gridEl);
      ctx.container.appendChild(wrap);
    },
    start() { renderUI(); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ev.type === 'chk:move') {
        applyMove(ev.payload.fr, ev.payload.fc, ev.payload.tr, ev.payload.tc, ev.role, false);
      }
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 5. 지뢰찾기 깃발 대결 (minesweeper_duel)
// ============================================================================
function createMinesweeperDuel() {
  const N = 9;
  const MINES = 19;
  const TARGET = 10;
  let ctx = null;
  let mines = [];
  let revealed = []; // 0 hidden, 1 opened safe, 2 found by host, 3 found by guest
  let scores = { host: 0, guest: 0 };
  let turn = 'host';
  let ready = false;
  let ended = false;
  let statusEl = null;
  let gridEl = null;

  function countAdj(r, c) {
    let n = 0;
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < N && nc >= 0 && nc < N && mines[nr][nc]) n += 1;
      }
    }
    return n;
  }

  function floodOpen(r, c) {
    const q = [[r, c]];
    while (q.length > 0) {
      const [cr, cc] = q.shift();
      if (revealed[cr][cc] !== 0 || mines[cr][cc]) continue;
      revealed[cr][cc] = 1;
      if (countAdj(cr, cc) === 0) {
        for (let dr = -1; dr <= 1; dr += 1) {
          for (let dc = -1; dc <= 1; dc += 1) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (nr >= 0 && nr < N && nc >= 0 && nc < N && revealed[nr][nc] === 0 && !mines[nr][nc]) {
              q.push([nr, nc]);
            }
          }
        }
      }
    }
  }

  function clickCell(r, c, role, emit) {
    if (ended || !ready || turn !== role || revealed[r][c] !== 0) return;
    if (emit) ctx.sendEvent('ms:pick', { r, c }, { reliable: true });

    if (mines[r][c]) {
      revealed[r][c] = role === 'host' ? 2 : 3;
      scores[role] += 1;
      ctx.sound.playScore();
      if (scores[role] >= TARGET) {
        ended = true;
        renderUI();
        ctx.finish({
          winner: role,
          reason: `${ctx.getPlayerName(role)} 님이 지뢰 ${TARGET}개를 먼저 발견했습니다!`,
        });
        return;
      }
      // 지뢰를 찾으면 연속 턴!
    } else {
      floodOpen(r, c);
      ctx.sound.playStone();
      turn = other2P(role);
    }
    renderUI();
  }

  function renderUI() {
    if (!statusEl || !gridEl) return;
    if (!ready) {
      statusEl.textContent = '지뢰밭 생성 중...';
      return;
    }
    const isMyTurn = turn === ctx.myRole;
    statusEl.textContent = ended
      ? '경기 종료'
      : `${ctx.hostName} 🚩${scores.host} : ${scores.guest}🚩 ${ctx.guestName} (먼저 ${TARGET}개) · ${
          isMyTurn ? '내 차례 (지뢰 찾으면 연속 턴!)' : `${ctx.getPlayerName(turn)} 차례`
        }`;

    gridEl.innerHTML = '';
    for (let r = 0; r < N; r += 1) {
      for (let c = 0; c < N; c += 1) {
        const st = revealed[r][c];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ms-cell${st === 1 ? ' is-open' : st === 2 ? ' is-mine-p1' : st === 3 ? ' is-mine-p2' : ''}`;
        btn.disabled = ended || !isMyTurn || st !== 0;
        if (st === 1) {
          const adj = countAdj(r, c);
          btn.textContent = adj > 0 ? String(adj) : '';
        } else if (st === 2 || st === 3) {
          btn.textContent = '💣';
        }
        btn.addEventListener('click', () => clickCell(r, c, ctx.myRole, true));
        gridEl.appendChild(btn);
      }
    }
  }

  return {
    id: 'minesweeper_duel',
    name: '지뢰찾기 깃발 대결',
    icon: '🚩',
    players: 2,
    category: 'turn',
    duration: '1~2분',
    description: '9×9 보드에 숨겨진 19개의 지뢰 중 10개를 먼저 찾아내는 대결! 지뢰를 정확히 맞히면 +1점과 연속 턴을 얻습니다.',
    controls: '의심되는 칸 클릭/터치 (숫자는 주변 지뢰 수)',
    init(c) {
      ctx = c;
      mines = Array.from({ length: N }, () => Array(N).fill(false));
      revealed = Array.from({ length: N }, () => Array(N).fill(0));
      scores = { host: 0, guest: 0 };
      turn = ctx.firstTurnRole || 'host';
      ready = false;
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      gridEl = document.createElement('div');
      gridEl.className = 'ms-grid';
      wrap.append(statusEl, gridEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        let placed = 0;
        while (placed < MINES) {
          const r = Math.floor(Math.random() * N);
          const c = Math.floor(Math.random() * N);
          if (!mines[r][c]) {
            mines[r][c] = true;
            placed += 1;
          }
        }
        ready = true;
        ctx.sendEvent('ms:init', { mines }, { reliable: true });
      }
      renderUI();
    },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ev.type === 'ms:init' && ctx.myRole !== 'host') {
        mines = ev.payload.mines;
        ready = true;
        renderUI();
      } else if (ev.type === 'ms:pick') {
        clickCell(ev.payload.r, ev.payload.c, ev.role, false);
      }
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 6. 컬러 플러드 영토전 (colorflood)
// ============================================================================
function createColorFloodGame() {
  const N = 10;
  const PALETTE = ['#0071E3', '#FF3B30', '#FF9500', '#30B357', '#AF52DE', '#1D1D1F'];
  let ctx = null;
  let grid = [];
  let turn = 'host';
  let ready = false;
  let ended = false;
  let statusEl = null;
  let boardEl = null;
  let paletteEl = null;

  function getTerritory(startR, startC) {
    const color = grid[startR][startC];
    const vis = Array.from({ length: N }, () => Array(N).fill(false));
    const q = [[startR, startC]];
    vis[startR][startC] = true;
    const cells = [];
    while (q.length > 0) {
      const [r, c] = q.shift();
      cells.push([r, c]);
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < N && nc >= 0 && nc < N && !vis[nr][nc] && grid[nr][nc] === color) {
          vis[nr][nc] = true;
          q.push([nr, nc]);
        }
      }
    }
    return cells;
  }

  function pickColor(colorIdx, role, emit) {
    if (ended || !ready || turn !== role) return;
    const hostColor = grid[N - 1][0];
    const guestColor = grid[0][N - 1];
    if (colorIdx === hostColor || colorIdx === guestColor) return;

    const myOrigin = role === 'host' ? [N - 1, 0] : [0, N - 1];
    const cells = getTerritory(myOrigin[0], myOrigin[1]);
    cells.forEach(([r, c]) => {
      grid[r][c] = colorIdx;
    });
    ctx.sound.playStone();
    if (emit) ctx.sendEvent('cf:pick', { colorIdx }, { reliable: true });

    const hCount = getTerritory(N - 1, 0).length;
    const gCount = getTerritory(0, N - 1).length;
    if (hCount >= 51 || gCount >= 51 || hCount + gCount >= N * N) {
      ended = true;
      renderUI();
      const winner = hCount > gCount ? 'host' : gCount > hCount ? 'guest' : 'draw';
      ctx.finish({
        winner,
        reason: `최종 영토 ${ctx.hostName} ${hCount}칸 : ${gCount}칸 ${ctx.guestName}`,
      });
      return;
    }

    turn = other2P(role);
    renderUI();
  }

  function renderUI() {
    if (!statusEl || !boardEl || !paletteEl) return;
    if (!ready) {
      statusEl.textContent = '보드 생성 중...';
      return;
    }
    const hCount = getTerritory(N - 1, 0).length;
    const gCount = getTerritory(0, N - 1).length;
    const isMyTurn = turn === ctx.myRole;
    statusEl.textContent = `${ctx.hostName}(좌하) ${hCount}칸 : ${gCount}칸 ${ctx.guestName}(우상) · ${
      isMyTurn ? '내 차례! 확장할 색상을 고르세요' : `${ctx.getPlayerName(turn)} 차례`
    }`;

    boardEl.innerHTML = '';
    for (let r = 0; r < N; r += 1) {
      for (let c = 0; c < N; c += 1) {
        const div = document.createElement('div');
        div.className = 'cf-cell';
        div.style.background = PALETTE[grid[r][c]];
        if (r === N - 1 && c === 0) div.textContent = 'P1';
        if (r === 0 && c === N - 1) div.textContent = 'P2';
        boardEl.appendChild(div);
      }
    }

    const hostColor = grid[N - 1][0];
    const guestColor = grid[0][N - 1];
    paletteEl.innerHTML = '';
    PALETTE.forEach((hex, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cf-swatch';
      btn.style.background = hex;
      btn.disabled = ended || !isMyTurn || idx === hostColor || idx === guestColor;
      btn.setAttribute('aria-label', `색상 ${idx + 1}`);
      btn.addEventListener('click', () => pickColor(idx, ctx.myRole, true));
      paletteEl.appendChild(btn);
    });
  }

  return {
    id: 'colorflood',
    name: '컬러 플러드 영토전',
    icon: '🎨',
    players: 2,
    category: 'turn',
    duration: '1분',
    description: '좌하(P1)와 우상(P2) 코너에서 시작해 색상을 바꿔가며 인접 타일을 흡수하세요. 먼저 과반(51칸)을 차지하면 승리합니다.',
    controls: '하단 6개 색상 버튼 중 선택',
    init(c) {
      ctx = c;
      grid = [];
      turn = ctx.firstTurnRole || 'host';
      ready = false;
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      boardEl = document.createElement('div');
      boardEl.className = 'cf-grid';
      paletteEl = document.createElement('div');
      paletteEl.className = 'cf-palette';
      wrap.append(statusEl, boardEl, paletteEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        grid = Array.from({ length: N }, () =>
          Array.from({ length: N }, () => Math.floor(Math.random() * PALETTE.length))
        );
        if (grid[N - 1][0] === grid[0][N - 1]) {
          grid[0][N - 1] = (grid[N - 1][0] + 1) % PALETTE.length;
        }
        ready = true;
        ctx.sendEvent('cf:init', { grid }, { reliable: true });
      }
      renderUI();
    },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ev.type === 'cf:init' && ctx.myRole !== 'host') {
        grid = ev.payload.grid;
        ready = true;
        renderUI();
      } else if (ev.type === 'cf:pick') {
        pickColor(ev.payload.colorIdx, ev.role, false);
      }
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 7. 바람 활쏘기 대결 (archery_duel)
// ============================================================================
function createArcheryDuel() {
  const ROUNDS = 3;
  let ctx = null;
  let round = 1;
  let wind = { x: 0, y: 0 };
  let phase = 'aimX'; // 'aimX' | 'aimY' | 'wait'
  let cursor = 0;
  let aimX = 0;
  let scores = { host: 0, guest: 0 };
  let shots = {};
  let rafId = null;
  let ended = false;
  let statusEl = null;
  let canvas = null;
  let g = null;
  let fireBtn = null;

  function setupRoundHost(rNum) {
    round = rNum;
    wind = {
      x: Number(((Math.random() - 0.5) * 0.5).toFixed(2)),
      y: Number(((Math.random() - 0.5) * 0.4).toFixed(2)),
    };
    shots = {};
    phase = 'aimX';
    ctx.sendEvent('arch:round', { round, wind }, { reliable: true });
    updateControls();
  }

  function updateControls() {
    if (!fireBtn) return;
    fireBtn.disabled = ended || phase === 'wait';
    fireBtn.textContent =
      phase === 'aimX' ? '가로 조준 확정' : phase === 'aimY' ? '화살 발사!' : '상대 발사 대기 중...';
  }

  function handleFire() {
    if (ended || phase === 'wait') return;
    if (phase === 'aimX') {
      aimX = cursor;
      phase = 'aimY';
      ctx.sound.playClick();
      updateControls();
      return;
    }
    const aimY = cursor;
    const hitX = aimX + wind.x;
    const hitY = aimY + wind.y;
    const dist = Math.hypot(hitX, hitY);
    const pts = Math.max(0, Math.min(10, Math.round(10.6 - dist * 10)));
    phase = 'wait';
    ctx.sound.playScore();
    shots[ctx.myRole] = { hitX, hitY, pts };
    ctx.sendEvent('arch:shot', { hitX, hitY, pts }, { reliable: true });
    updateControls();
    checkResolve();
  }

  function checkResolve() {
    if (ctx.myRole !== 'host' || !shots.host || !shots.guest) return;
    scores.host += shots.host.pts;
    scores.guest += shots.guest.pts;
    ctx.sendEvent('arch:result', { scores: { ...scores }, shots: { ...shots } }, { reliable: true });

    if (round >= ROUNDS) {
      ended = true;
      setTimeout(() => {
        const winner = scores.host > scores.guest ? 'host' : scores.guest > scores.host ? 'guest' : 'draw';
        const res = {
          winner,
          reason: `3발 합산 ${ctx.hostName} ${scores.host}점 : ${scores.guest}점 ${ctx.guestName}`,
        };
        ctx.sendEvent('arch:end', res, { reliable: true });
        ctx.finish(res);
      }, 1100);
    } else {
      setTimeout(() => {
        if (!ended) setupRoundHost(round + 1);
      }, 1400);
    }
  }

  function loop(ts) {
    if (ended) return;
    cursor = Math.sin(ts * (0.0028 + round * 0.0005)) * 0.92;
    draw();
    rafId = requestAnimationFrame(loop);
  }

  function draw() {
    if (!g) return;
    const W = 360;
    const H = 360;
    const CX = W / 2;
    const CY = H / 2;
    const R = 135;

    g.fillStyle = '#F5F5F7';
    g.fillRect(0, 0, W, H);

    // 과녁 동심원
    const ringColors = ['#FFFFFF', '#1D1D1F', '#0071E3', '#FF3B30', '#FFCC00'];
    ringColors.forEach((col, i) => {
      g.fillStyle = col;
      g.beginPath();
      g.arc(CX, CY, R * (1 - i * 0.19), 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.12)';
      g.lineWidth = 1;
      g.stroke();
    });

    // 조준선
    if (phase === 'aimX') {
      const lx = CX + cursor * R;
      g.strokeStyle = '#0071E3';
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(lx, 20);
      g.lineTo(lx, H - 20);
      g.stroke();
    } else if (phase === 'aimY') {
      const lx = CX + aimX * R;
      const ly = CY + cursor * R;
      g.strokeStyle = 'rgba(0,113,227,0.45)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(lx, 20);
      g.lineTo(lx, H - 20);
      g.stroke();

      g.strokeStyle = '#FF3B30';
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(20, ly);
      g.lineTo(W - 20, ly);
      g.stroke();
    }

    // 발사된 화살 표시
    ['host', 'guest'].forEach((r) => {
      const sh = shots[r];
      if (!sh) return;
      g.fillStyle = r === 'host' ? '#0071E3' : '#FF3B30';
      g.beginPath();
      g.arc(CX + sh.hitX * R, CY + sh.hitY * R, 7, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#FFFFFF';
      g.lineWidth = 2;
      g.stroke();
    });

    if (statusEl) {
      const wx = wind.x >= 0 ? `우→ ${Math.abs(wind.x * 10).toFixed(1)}` : `←좌 ${Math.abs(wind.x * 10).toFixed(1)}`;
      const wy = wind.y >= 0 ? `하↓ ${Math.abs(wind.y * 10).toFixed(1)}` : `↑상 ${Math.abs(wind.y * 10).toFixed(1)}`;
      statusEl.textContent = `${round}/${ROUNDS}발 · 바람(${wx}, ${wy}) · ${ctx.hostName} ${scores.host} : ${scores.guest} ${ctx.guestName}`;
    }
  }

  return {
    id: 'archery_duel',
    name: '바람 활쏘기 대결',
    icon: '🏹',
    players: 2,
    category: 'reaction',
    duration: '40초',
    description: '바람의 방향과 세기를 계산해 가로·세로 조준선을 정확히 멈추세요! 3발 합산 점수가 높은 쪽이 승리합니다.',
    controls: '조준 확정 / 화살 발사 버튼 클릭',
    init(c) {
      ctx = c;
      round = 1;
      scores = { host: 0, guest: 0 };
      shots = {};
      phase = 'aimX';
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      canvas = document.createElement('canvas');
      canvas.className = 'arcade-canvas';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = 360 * dpr;
      canvas.height = 360 * dpr;
      canvas.style.aspectRatio = '1 / 1';
      canvas.style.maxWidth = '360px';
      g = canvas.getContext('2d');
      g.scale(dpr, dpr);

      fireBtn = document.createElement('button');
      fireBtn.type = 'button';
      fireBtn.className = 'btn-primary btn-lg';
      fireBtn.addEventListener('click', handleFire);

      wrap.append(statusEl, canvas, fireBtn);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') setupRoundHost(1);
      updateControls();
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'arch:round' && ctx.myRole !== 'host') {
        round = ev.payload.round;
        wind = ev.payload.wind;
        shots = {};
        phase = 'aimX';
        updateControls();
      } else if (ev.type === 'arch:shot') {
        shots[ev.role] = ev.payload;
        if (ctx.myRole === 'host') checkResolve();
      } else if (ev.type === 'arch:result' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        shots = ev.payload.shots;
      } else if (ev.type === 'arch:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
    },
  };
}

// ============================================================================
// 8. 벽돌깨기 스피드 배틀 (brickbreaker_vs)
// ============================================================================
function createBrickBreakerVs() {
  const W = 400;
  const H = 440;
  const DURATION = 35;
  let ctx = null;
  let canvas = null;
  let g = null;
  let statusEl = null;
  let controls = null;
  let rafId = null;
  let syncTimer = null;
  let ended = false;
  let timeLeft = DURATION;
  let myScore = 0;
  let oppScore = 0;
  let padX = W / 2;
  let ball = { x: W / 2, y: H - 65, vx: 190, vy: -240 };
  let bricks = [];
  let lastTs = 0;

  function makeBricks() {
    const arr = [];
    const cols = 8;
    const rows = 4;
    const bw = (W - 36) / cols;
    const colors = ['#0071E3', '#30B357', '#FF9500', '#FF3B30'];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        arr.push({ x: 18 + c * bw + 2, y: 42 + r * 26, w: bw - 4, h: 20, alive: true, color: colors[r] });
      }
    }
    return arr;
  }

  function step(dt) {
    const vec = controls.getVector();
    padX = clamp(padX + vec.x * 360 * dt, 48, W - 48);

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    if (ball.x < 8) { ball.x = 8; ball.vx = Math.abs(ball.vx); ctx.sound.playBounce(); }
    if (ball.x > W - 8) { ball.x = W - 8; ball.vx = -Math.abs(ball.vx); ctx.sound.playBounce(); }
    if (ball.y < 8) { ball.y = 8; ball.vy = Math.abs(ball.vy); ctx.sound.playBounce(); }

    // 패들 충돌
    if (ball.vy > 0 && ball.y >= H - 40 && ball.y <= H - 22 && Math.abs(ball.x - padX) <= 50) {
      const hitOffset = (ball.x - padX) / 48;
      ball.vx = clamp(hitOffset * 310, -290, 290);
      ball.vy = -Math.max(245, Math.abs(ball.vy) * 1.02);
      ctx.sound.playPaddle();
    }

    // 낙하 리셋
    if (ball.y > H + 12) {
      myScore = Math.max(0, myScore - 2);
      ball = { x: padX, y: H - 65, vx: (Math.random() < 0.5 ? 1 : -1) * 180, vy: -240 };
      ctx.sound.playError();
    }

    // 벽돌 충돌
    for (const b of bricks) {
      if (!b.alive) continue;
      if (ball.x >= b.x - 6 && ball.x <= b.x + b.w + 6 && ball.y >= b.y - 6 && ball.y <= b.y + b.h + 6) {
        b.alive = false;
        ball.vy = -ball.vy;
        myScore += 1;
        ctx.sound.playScore();
        break;
      }
    }
    if (bricks.every((b) => !b.alive)) {
      myScore += 5;
      bricks = makeBricks();
    }
  }

  function draw() {
    if (!g) return;
    g.fillStyle = '#0F172A';
    g.fillRect(0, 0, W, H);

    bricks.forEach((b) => {
      if (!b.alive) return;
      g.fillStyle = b.color;
      g.beginPath();
      g.roundRect(b.x, b.y, b.w, b.h, 5);
      g.fill();
    });

    g.fillStyle = '#FFFFFF';
    g.beginPath();
    g.roundRect(padX - 44, H - 34, 88, 12, 6);
    g.fill();

    g.fillStyle = '#38BDF8';
    g.beginPath();
    g.arc(ball.x, ball.y, 8, 0, Math.PI * 2);
    g.fill();

    if (statusEl) {
      statusEl.textContent = `남은 ${Math.ceil(timeLeft)}초 · 나 ${myScore}점 vs ${ctx.opponentName} ${oppScore}점`;
    }
  }

  function loop(ts) {
    if (ended) return;
    const dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    timeLeft = Math.max(0, timeLeft - dt);
    step(dt);
    draw();

    if (timeLeft <= 0 && ctx.myRole === 'host') {
      ended = true;
      const hostSc = myScore;
      const guestSc = oppScore;
      const winner = hostSc > guestSc ? 'host' : guestSc > hostSc ? 'guest' : 'draw';
      const res = {
        winner,
        reason: `벽돌 격파 점수 ${ctx.hostName} ${hostSc} : ${guestSc} ${ctx.guestName}`,
      };
      ctx.sendEvent('bb:end', res, { reliable: true });
      ctx.finish(res);
      return;
    }
    rafId = requestAnimationFrame(loop);
  }

  return {
    id: 'brickbreaker_vs',
    name: '벽돌깨기 스피드 배틀',
    icon: '🧱',
    players: 2,
    category: 'realtime',
    duration: '35초',
    description: '35초 동안 패들로 공을 튕겨 벽돌을 더 많이 깨뜨리세요! 공을 놓치면 -2점, 한 판을 다 깨면 보너스 +5점!',
    controls: '좌우 방향키 / A·D 또는 하단 좌우 버튼',
    init(c) {
      ctx = c;
      ended = false;
      timeLeft = DURATION;
      myScore = 0;
      oppScore = 0;
      padX = W / 2;
      ball = { x: W / 2, y: H - 65, vx: 185, vy: -240 };
      bricks = makeBricks();

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      canvas = document.createElement('canvas');
      canvas.className = 'arcade-canvas';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.aspectRatio = `${W} / ${H}`;
      canvas.style.maxWidth = '400px';
      g = canvas.getContext('2d');
      g.scale(dpr, dpr);

      wrap.append(statusEl, canvas);
      ctx.container.appendChild(wrap);
      controls = createArcadeControls({ container: wrap, mode: 'leftright' });
    },
    start() {
      lastTs = performance.now();
      syncTimer = setInterval(() => {
        if (!ended) ctx.sendEvent('bb:score', { score: myScore, timeLeft }, { reliable: false });
      }, 200);
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'bb:score') {
        oppScore = ev.payload.score;
        if (ctx.myRole !== 'host') timeLeft = ev.payload.timeLeft;
      } else if (ev.type === 'bb:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (syncTimer) clearInterval(syncTimer);
      if (controls) controls.destroy();
    },
  };
}

// ============================================================================
// 9. 끝말잇기 서바이벌 (wordchain)
// ============================================================================
function createWordChainGame() {
  const STARTERS = ['사과', '바다', '구름', '별빛', '우주', '기차', '노래', '하늘'];
  const LIMIT_SEC = 10;
  let ctx = null;
  let words = [];
  let turn = 'host';
  let timeLeft = LIMIT_SEC;
  let timerId = null;
  let ended = false;
  let statusEl = null;
  let historyEl = null;
  let inputEl = null;
  let formEl = null;

  function renderUI() {
    if (!statusEl || !historyEl || !inputEl) return;
    const lastWord = words[words.length - 1] || '사과';
    const nextChar = lastWord[lastWord.length - 1];
    const isMyTurn = turn === ctx.myRole;
    statusEl.textContent = ended
      ? '경기 종료'
      : isMyTurn
        ? `내 차례 (${timeLeft}초) · "${nextChar}"(으)로 시작하는 2글자 이상 단어!`
        : `${ctx.getPlayerName(turn)} 입력 대기 (${timeLeft}초) · 제시어 "${lastWord}"`;

    historyEl.innerHTML = '';
    words.slice(-8).forEach((w, idx) => {
      const chip = document.createElement('span');
      chip.className = `wc-word${idx === words.slice(-8).length - 1 ? ' is-latest' : ''}`;
      chip.textContent = w;
      historyEl.appendChild(chip);
    });

    inputEl.disabled = ended || !isMyTurn;
    inputEl.placeholder = isMyTurn ? `"${nextChar}"(으)로 시작하는 단어 입력` : '상대 차례입니다';
    if (isMyTurn && !ended) inputEl.focus();
  }

  function startTimer() {
    if (timerId) clearInterval(timerId);
    timeLeft = LIMIT_SEC;
    timerId = setInterval(() => {
      if (ended) return;
      timeLeft -= 1;
      renderUI();
      if (timeLeft <= 0 && turn === ctx.myRole) {
        ended = true;
        clearInterval(timerId);
        const winner = other2P(ctx.myRole);
        const res = { winner, reason: `${ctx.myName} 님 시간 초과!` };
        ctx.sendEvent('wc:end', res, { reliable: true });
        ctx.finish(res);
      }
    }, 1000);
  }

  function submitWord(raw, role, emit) {
    const word = String(raw || '').trim();
    if (ended || turn !== role) return;
    const lastWord = words[words.length - 1] || '';
    const needChar = lastWord[lastWord.length - 1];

    if (word.length < 2 || word.length > 10 || !/^[가-힣]+$/.test(word)) {
      ctx.sound.playError();
      return;
    }
    if (word[0] !== needChar || words.includes(word)) {
      if (emit) {
        ended = true;
        if (timerId) clearInterval(timerId);
        const winner = other2P(role);
        const res = {
          winner,
          reason: words.includes(word)
            ? `"${word}" 중복 단어 사용으로 패배!`
            : `"${needChar}"(으)로 시작하지 않는 단어 입력!`,
        };
        ctx.sendEvent('wc:end', res, { reliable: true });
        ctx.finish(res);
      }
      return;
    }

    words.push(word);
    ctx.sound.playScore();
    if (emit) ctx.sendEvent('wc:word', { word }, { reliable: true });
    turn = other2P(role);
    startTimer();
    renderUI();
  }

  return {
    id: 'wordchain',
    name: '끝말잇기 서바이벌',
    icon: '💬',
    players: 2,
    category: 'turn',
    duration: '1~2분',
    description: '10초 안에 앞 단어의 마지막 글자로 이어지는 한글 단어(2글자 이상)를 입력하세요! 중복 단어·오답·시간초과 시 즉시 패배합니다.',
    controls: '한글 단어 입력 후 Enter 또는 전송',
    init(c) {
      ctx = c;
      words = [];
      turn = ctx.firstTurnRole || 'host';
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'math-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      historyEl = document.createElement('div');
      historyEl.className = 'wc-history';

      formEl = document.createElement('form');
      formEl.className = 'join-form';
      inputEl = document.createElement('input');
      inputEl.type = 'text';
      inputEl.className = 'text-input';
      inputEl.maxLength = 10;
      const btn = document.createElement('button');
      btn.type = 'submit';
      btn.className = 'btn-primary';
      btn.textContent = '전송';
      formEl.append(inputEl, btn);
      formEl.addEventListener('submit', (e) => {
        e.preventDefault();
        const val = inputEl.value;
        inputEl.value = '';
        submitWord(val, ctx.myRole, true);
      });

      wrap.append(statusEl, historyEl, formEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        const starter = STARTERS[Math.floor(Math.random() * STARTERS.length)];
        words = [starter];
        ctx.sendEvent('wc:init', { starter }, { reliable: true });
        startTimer();
        renderUI();
      }
    },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'wc:init' && ctx.myRole !== 'host') {
        words = [ev.payload.starter];
        startTimer();
        renderUI();
      } else if (ev.type === 'wc:word') {
        submitWord(ev.payload.word, ev.role, false);
      } else if (ev.type === 'wc:end') {
        ended = true;
        if (timerId) clearInterval(timerId);
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (timerId) clearInterval(timerId);
    },
  };
}

// ============================================================================
// 10. 21 블랙잭 심리전 (blackjack_duel)
// ============================================================================
function createBlackjackDuel() {
  const MAX_ROUNDS = 5;
  let ctx = null;
  let round = 1;
  let scores = { host: 0, guest: 0 };
  let myCards = [];
  let myStanding = false;
  let doneMap = {};
  let revealText = '';
  let ended = false;
  let statusEl = null;
  let cardsEl = null;
  let hitBtn = null;
  let standBtn = null;

  const drawCard = () => Math.min(10, Math.floor(Math.random() * 13) + 1);
  const handTotal = (cards) => {
    let sum = cards.reduce((a, b) => a + b, 0);
    let aces = cards.filter((c) => c === 1).length;
    while (aces > 0 && sum + 10 <= 21) {
      sum += 10;
      aces -= 1;
    }
    return sum;
  };

  function beginRound(rNum) {
    round = rNum;
    myCards = [drawCard(), drawCard()];
    myStanding = false;
    doneMap = {};
    revealText = '';
    renderUI();
  }

  function finishMyTurn() {
    if (myStanding || ended) return;
    myStanding = true;
    const total = handTotal(myCards);
    doneMap[ctx.myRole] = total;
    ctx.sendEvent('bj:stand', { total }, { reliable: true });
    renderUI();
    if (ctx.myRole === 'host') tryResolveHost();
  }

  function tryResolveHost() {
    if (ended || doneMap.host === undefined || doneMap.guest === undefined) return;
    const h = doneMap.host > 21 ? -1 : doneMap.host;
    const g = doneMap.guest > 21 ? -1 : doneMap.guest;
    let rw = 'draw';
    if (h > g) { scores.host += 1; rw = 'host'; }
    else if (g > h) { scores.guest += 1; rw = 'guest'; }

    revealText = `${ctx.hostName}(${doneMap.host > 21 ? '버스트' : doneMap.host}) vs ${ctx.guestName}(${doneMap.guest > 21 ? '버스트' : doneMap.guest}) → ${
      rw === 'draw' ? '무승부' : `${ctx.getPlayerName(rw)} 승!`
    }`;
    ctx.sendEvent('bj:reveal', { scores: { ...scores }, revealText }, { reliable: true });
    renderUI();

    if (round >= MAX_ROUNDS) {
      ended = true;
      setTimeout(() => {
        const winner = scores.host > scores.guest ? 'host' : scores.guest > scores.host ? 'guest' : 'draw';
        const res = {
          winner,
          reason: `5라운드 합산 ${ctx.hostName} ${scores.host} : ${scores.guest} ${ctx.guestName}`,
        };
        ctx.sendEvent('bj:end', res, { reliable: true });
        ctx.finish(res);
      }, 1400);
    } else {
      setTimeout(() => {
        if (!ended) {
          ctx.sendEvent('bj:next', { round: round + 1 }, { reliable: true });
          beginRound(round + 1);
        }
      }, 1700);
    }
  }

  function renderUI() {
    if (!statusEl || !cardsEl || !hitBtn || !standBtn) return;
    const tot = handTotal(myCards);
    statusEl.textContent = `라운드 ${round}/${MAX_ROUNDS} · ${ctx.hostName} ${scores.host} : ${scores.guest} ${ctx.guestName}`;
    cardsEl.innerHTML = '';

    const row = document.createElement('div');
    row.className = 'bj-cards-row';
    myCards.forEach((v) => {
      const c = document.createElement('div');
      c.className = 'bj-card';
      c.textContent = v === 1 ? 'A' : String(v);
      row.appendChild(c);
    });

    const totLine = document.createElement('div');
    totLine.className = 'bj-total';
    totLine.textContent = revealText || `내 합계: ${tot}${tot > 21 ? ' (버스트!)' : myStanding ? ' · 스탠드 완료' : ''}`;
    cardsEl.append(row, totLine);

    hitBtn.disabled = ended || myStanding || tot >= 21;
    standBtn.disabled = ended || myStanding;
  }

  return {
    id: 'blackjack_duel',
    name: '21 블랙잭 심리전',
    icon: '🃏',
    players: 2,
    category: 'turn',
    duration: '1분',
    description: '5라운드 동안 카드를 더 받거나(히트) 멈춰서(스탠드) 21을 넘지 않고 상대보다 높은 숫자를 만드세요.',
    controls: '카드 받기(히트) / 멈추기(스탠드) 버튼 클릭',
    init(c) {
      ctx = c;
      scores = { host: 0, guest: 0 };
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'math-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      cardsEl = document.createElement('div');
      cardsEl.className = 'bj-area';

      const btnRow = document.createElement('div');
      btnRow.className = 'p3-choice-row';
      hitBtn = document.createElement('button');
      hitBtn.type = 'button';
      hitBtn.className = 'btn-primary btn-lg';
      hitBtn.textContent = '카드 더 받기 (히트)';
      hitBtn.addEventListener('click', () => {
        if (ended || myStanding) return;
        myCards.push(drawCard());
        ctx.sound.playClick();
        if (handTotal(myCards) >= 21) {
          finishMyTurn();
        } else {
          renderUI();
        }
      });

      standBtn = document.createElement('button');
      standBtn.type = 'button';
      standBtn.className = 'btn-secondary btn-lg';
      standBtn.textContent = '멈추기 (스탠드)';
      standBtn.addEventListener('click', () => {
        ctx.sound.playReady(true);
        finishMyTurn();
      });

      btnRow.append(hitBtn, standBtn);
      wrap.append(statusEl, cardsEl, btnRow);
      ctx.container.appendChild(wrap);
    },
    start() { beginRound(1); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'bj:stand') {
        doneMap[ev.role] = ev.payload.total;
        if (ctx.myRole === 'host') tryResolveHost();
      } else if (ev.type === 'bj:reveal' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        revealText = ev.payload.revealText;
        renderUI();
      } else if (ev.type === 'bj:next' && ctx.myRole !== 'host') {
        beginRound(ev.payload.round);
      } else if (ev.type === 'bj:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() { ended = true; },
  };
}

[
  createHexGame(),
  createMancalaGame(),
  createNimGame(),
  createCheckersGame(),
  createMinesweeperDuel(),
  createColorFloodGame(),
  createArcheryDuel(),
  createBrickBreakerVs(),
  createWordChainGame(),
  createBlackjackDuel(),
].forEach((plugin) => registerGame(plugin));
