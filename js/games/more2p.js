/**
 * 2인 전용 확장 게임 2탄 10종 (기존 31종 + 10종 = 총 41종)
 * 1. gomoku_6      — 육목 (Connect6, 15×15, 매 턴 2수 착수)
 * 2. ult_ttt       — 울티메이트 틱택토 (9개 미니 보드 전략전)
 * 3. quoridor_mini — 미니 쿼리도 (5×5 이동 & 미로 벽 설치)
 * 4. yacht_dice    — 야추 다이스 (주사위 5개 · 6족보 대결)
 * 5. darts_duel    — 스피드 다트 (X·Y 조준 멈추기 5발 합산)
 * 6. sliding_race  — 3×3 슬라이딩 퍼즐 레이스 (동일 시드 8-퍼즐)
 * 7. chain_react   — 체인 리액션 (6×6 임계 연쇄 폭발)
 * 8. highlow_poker — 하이로우 블러프 카드 (5라운드 더블 배팅)
 * 9. symbol_duel   — 도블 스피드 짝찾기 (공통 심볼 7점 선승)
 * 10. maze_sprint  — 네온 미로 탈출 레이스 (동일 미로 선탈출)
 */
import { registerGame } from './registry.js';

function other2P(role) {
  return role === 'host' ? 'guest' : 'host';
}

function isEditableTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function seededRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ============================================================================
// 1. 육목 (Connect6) — gomoku_6
// ============================================================================
function createConnect6() {
  const N = 15;
  const AXES = [[0, 1], [1, 0], [1, 1], [1, -1]];
  let ctx = null;
  let board = [];
  let turn = 'host';
  let blackRole = 'host';
  let stonesLeft = 1; // 흑 선공 1수, 이후 매 턴 2수
  let lastMoves = [];
  let winLine = null;
  let hover = null;
  let ended = false;
  let canvas = null;
  let g = null;
  let boardPx = 440;
  let statusEl = null;

  const onResize = () => resize();

  function resize() {
    if (!canvas || !g) return;
    const parentW = canvas.parentElement?.clientWidth || window.innerWidth - 48;
    const size = Math.max(260, Math.floor(Math.min(parentW, 520, Math.max(260, window.innerHeight - 280))));
    boardPx = size;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    canvas.width = Math.floor(size * dpr);
    canvas.height = Math.floor(size * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function metrics() {
    const pad = Math.max(18, Math.round(boardPx * 0.055));
    const step = (boardPx - pad * 2) / (N - 1);
    return { pad, step };
  }

  function findSix(r, c, stone) {
    for (const [dr, dc] of AXES) {
      const cells = [[r, c]];
      for (const dir of [-1, 1]) {
        let nr = r + dr * dir;
        let nc = c + dc * dir;
        while (nr >= 0 && nr < N && nc >= 0 && nc < N && board[nr][nc] === stone) {
          cells.push([nr, nc]);
          nr += dr * dir;
          nc += dc * dir;
        }
      }
      if (cells.length >= 6) return cells;
    }
    return null;
  }

  function isFull() {
    for (let r = 0; r < N; r += 1) {
      for (let c = 0; c < N; c += 1) {
        if (board[r][c] === 0) return false;
      }
    }
    return true;
  }

  function updateStatus() {
    if (!statusEl) return;
    const stoneLabel = turn === blackRole ? '흑돌' : '백돌';
    if (ended) {
      statusEl.textContent = '육목 경기 종료';
      return;
    }
    statusEl.textContent =
      turn === ctx.myRole
        ? `내 차례 (${stoneLabel}) · 남은 착수 ${stonesLeft}수`
        : `${ctx.getPlayerName(turn)} 님의 차례 (${stoneLabel} · ${stonesLeft}수 남음)`;
  }

  function applyMove(r, c, role, emit) {
    if (ended || turn !== role || r < 0 || r >= N || c < 0 || c >= N || board[r][c] !== 0) return;
    const stone = role === blackRole ? 1 : 2;
    board[r][c] = stone;
    lastMoves = [[r, c], ...lastMoves].slice(0, 2);
    ctx.sound.playStone();
    if (emit) ctx.sendEvent('c6:move', { r, c }, { reliable: true });

    const line = findSix(r, c, stone);
    if (line) {
      winLine = line;
      ended = true;
      updateStatus();
      draw();
      ctx.finish({
        winner: role,
        scoreA: role === 'host' ? 1 : 0,
        scoreB: role === 'guest' ? 1 : 0,
        reason: `${ctx.getPlayerName(role)} 님이 6목을 완성했습니다!`,
      });
      return;
    }
    if (isFull()) {
      ended = true;
      updateStatus();
      draw();
      ctx.finish({ winner: 'draw', scoreA: 0, scoreB: 0, reason: '모든 교차점이 채워져 무승부입니다.' });
      return;
    }

    stonesLeft -= 1;
    if (stonesLeft <= 0) {
      turn = other2P(role);
      stonesLeft = 2;
    }
    updateStatus();
    draw();
  }

  function draw() {
    if (!g) return;
    const { pad, step } = metrics();
    const grad = g.createLinearGradient(0, 0, boardPx, boardPx);
    grad.addColorStop(0, '#e9c891');
    grad.addColorStop(1, '#cf9f5d');
    g.fillStyle = grad;
    g.fillRect(0, 0, boardPx, boardPx);

    g.strokeStyle = 'rgba(42, 26, 10, 0.72)';
    g.lineWidth = 1;
    for (let i = 0; i < N; i += 1) {
      const p = pad + i * step;
      g.beginPath();
      g.moveTo(pad, p);
      g.lineTo(boardPx - pad, p);
      g.stroke();
      g.beginPath();
      g.moveTo(p, pad);
      g.lineTo(p, boardPx - pad);
      g.stroke();
    }

    // 화점
    g.fillStyle = '#36210c';
    for (const [sr, sc] of [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]]) {
      g.beginPath();
      g.arc(pad + sc * step, pad + sr * step, Math.max(2.5, step * 0.11), 0, Math.PI * 2);
      g.fill();
    }

    // 호버 프리뷰
    if (!ended && hover && turn === ctx.myRole && board[hover.r][hover.c] === 0) {
      const cx = pad + hover.c * step;
      const cy = pad + hover.r * step;
      g.save();
      g.globalAlpha = 0.45;
      g.fillStyle = ctx.myRole === blackRole ? '#111827' : '#ffffff';
      g.beginPath();
      g.arc(cx, cy, step * 0.42, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    // 돌 렌더
    for (let r = 0; r < N; r += 1) {
      for (let c = 0; c < N; c += 1) {
        const s = board[r][c];
        if (!s) continue;
        const cx = pad + c * step;
        const cy = pad + r * step;
        const rad = step * 0.44;
        const sg = g.createRadialGradient(cx - rad * 0.3, cy - rad * 0.3, rad * 0.1, cx, cy, rad);
        if (s === 1) {
          sg.addColorStop(0, '#4b5563');
          sg.addColorStop(1, '#090d16');
        } else {
          sg.addColorStop(0, '#ffffff');
          sg.addColorStop(1, '#cbd5e1');
        }
        g.fillStyle = sg;
        g.beginPath();
        g.arc(cx, cy, rad, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = s === 1 ? 'rgba(0,0,0,0.4)' : 'rgba(15,23,42,0.28)';
        g.lineWidth = 1;
        g.stroke();
      }
    }

    // 최근 착수 마크
    lastMoves.forEach(([r, c], idx) => {
      const cx = pad + c * step;
      const cy = pad + r * step;
      g.fillStyle = idx === 0 ? '#ef4444' : '#f59e0b';
      g.beginPath();
      g.arc(cx, cy, Math.max(3, step * 0.14), 0, Math.PI * 2);
      g.fill();
    });

    if (winLine) {
      g.strokeStyle = '#10b981';
      g.lineWidth = Math.max(4, step * 0.18);
      for (const [r, c] of winLine) {
        g.beginPath();
        g.arc(pad + c * step, pad + r * step, step * 0.46, 0, Math.PI * 2);
        g.stroke();
      }
    }
  }

  function pointerCell(e) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const x = ((e.clientX - rect.left) / rect.width) * boardPx;
    const y = ((e.clientY - rect.top) / rect.height) * boardPx;
    const { pad, step } = metrics();
    const c = Math.round((x - pad) / step);
    const r = Math.round((y - pad) / step);
    if (r < 0 || r >= N || c < 0 || c >= N) return null;
    return { r, c };
  }

  return {
    init(context) {
      ctx = context;
      board = Array.from({ length: N }, () => Array(N).fill(0));
      blackRole = ctx.firstTurnRole || 'host';
      turn = blackRole;
      stonesLeft = 1;
      lastMoves = [];
      winLine = null;
      hover = null;
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      const cWrap = document.createElement('div');
      cWrap.className = 'board-canvas-wrap';
      canvas = document.createElement('canvas');
      canvas.className = 'game-board-canvas';
      canvas.draggable = false;
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      canvas.addEventListener('dragstart', (e) => e.preventDefault());
      canvas.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch' || ended || turn !== ctx.myRole) return;
        hover = pointerCell(e);
        draw();
      });
      canvas.addEventListener('pointerleave', () => { hover = null; draw(); });
      canvas.addEventListener('click', (e) => {
        if (ended || turn !== ctx.myRole) { ctx.sound.playError(); return; }
        const cell = pointerCell(e);
        if (!cell || board[cell.r][cell.c] !== 0) { ctx.sound.playError(); return; }
        applyMove(cell.r, cell.c, ctx.myRole, true);
      });
      g = canvas.getContext('2d');
      cWrap.appendChild(canvas);
      const help = document.createElement('div');
      help.className = 'board-helper-row';
      help.textContent = '규칙: 첫 흑돌만 1수 · 이후 모든 턴 2수씩 착수 · 6목 선완성 승리';
      wrap.append(statusEl, cWrap, help);
      ctx.container.appendChild(wrap);
      window.addEventListener('resize', onResize);
    },
    start() { resize(); updateStatus(); draw(); },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended || ev.type !== 'c6:move') return;
      applyMove(ev.payload?.r, ev.payload?.c, ev.role, false);
    },
    destroy() {
      ended = true;
      window.removeEventListener('resize', onResize);
    },
  };
}

// ============================================================================
// 2. 울티메이트 틱택토 (ult_ttt)
// ============================================================================
function createUltimateTTT() {
  const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  let ctx = null;
  let boards = []; // 9x9
  let macro = []; // 0 | 1(host) | 2(guest) | 3(draw)
  let turn = 'host';
  let activeSub = -1; // -1이면 아무 미니보드나 가능
  let ended = false;
  let statusEl = null;
  let gridEl = null;

  function check3(arr) {
    for (const [a, b, c] of LINES) {
      if (arr[a] && arr[a] !== 3 && arr[a] === arr[b] && arr[b] === arr[c]) return arr[a];
    }
    if (arr.every((v) => v !== 0)) return 3;
    return 0;
  }

  function renderUI() {
    if (!statusEl || !gridEl) return;
    const isMine = turn === ctx.myRole;
    const mark = turn === 'host' ? '✕' : '○';
    statusEl.textContent = ended
      ? '울티메이트 틱택토 종료'
      : isMine
        ? `내 차례 (${mark}) · ${activeSub === -1 ? '원하는 보드에 착수!' : `${activeSub + 1}번 강조 보드에 착수!`}`
        : `${ctx.getPlayerName(turn)} 님 차례 (${mark}) 대기 중...`;

    gridEl.innerHTML = '';
    for (let b = 0; b < 9; b += 1) {
      const subEl = document.createElement('div');
      const isPlayable = !ended && isMine && macro[b] === 0 && (activeSub === -1 || activeSub === b);
      subEl.className = `uttt-sub${isPlayable ? ' is-active' : ''}${macro[b] === 1 ? ' is-won-p1' : macro[b] === 2 ? ' is-won-p2' : macro[b] === 3 ? ' is-won-draw' : ''}`;
      if (macro[b] === 1 || macro[b] === 2) {
        const badge = document.createElement('div');
        badge.className = 'uttt-sub-win';
        badge.textContent = macro[b] === 1 ? '✕' : '○';
        subEl.appendChild(badge);
      } else {
        for (let c = 0; c < 9; c += 1) {
          const btn = document.createElement('button');
          btn.type = 'button';
          const v = boards[b][c];
          btn.className = `uttt-cell${v === 1 ? ' is-p1' : v === 2 ? ' is-p2' : ''}`;
          btn.textContent = v === 1 ? '✕' : v === 2 ? '○' : '';
          btn.disabled = !isPlayable || v !== 0;
          btn.addEventListener('click', () => play(b, c, ctx.myRole, true));
          subEl.appendChild(btn);
        }
      }
      gridEl.appendChild(subEl);
    }
  }

  function play(b, c, role, emit) {
    if (ended || turn !== role) return;
    if (b < 0 || b > 8 || c < 0 || c > 8) return;
    if (macro[b] !== 0 || boards[b][c] !== 0) return;
    if (activeSub !== -1 && activeSub !== b) return;

    const val = role === 'host' ? 1 : 2;
    boards[b][c] = val;
    ctx.sound.playStone();
    if (emit) ctx.sendEvent('uttt:move', { b, c }, { reliable: true });

    const subRes = check3(boards[b]);
    if (subRes) macro[b] = subRes;

    const macroRes = check3(macro);
    if (macroRes) {
      ended = true;
      renderUI();
      const winner = macroRes === 1 ? 'host' : macroRes === 2 ? 'guest' : 'draw';
      ctx.finish({
        winner,
        scoreA: macro.filter((x) => x === 1).length,
        scoreB: macro.filter((x) => x === 2).length,
        reason: winner === 'draw' ? '대보드가 무승부로 마감되었습니다.' : `${ctx.getPlayerName(winner)} 님이 대보드 3줄을 완성했습니다!`,
      });
      return;
    }

    activeSub = macro[c] === 0 ? c : -1;
    turn = other2P(role);
    renderUI();
  }

  return {
    init(context) {
      ctx = context;
      boards = Array.from({ length: 9 }, () => Array(9).fill(0));
      macro = Array(9).fill(0);
      turn = ctx.firstTurnRole || 'host';
      activeSub = -1;
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      gridEl = document.createElement('div');
      gridEl.className = 'uttt-macro';
      wrap.append(statusEl, gridEl);
      ctx.container.appendChild(wrap);
    },
    start() { renderUI(); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended || ev.type !== 'uttt:move') return;
      play(ev.payload?.b, ev.payload?.c, ev.role, false);
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 3. 미니 쿼리도 (quoridor_mini) — 5×5 이동 + 벽 설치 (BFS 경로 보장)
// ============================================================================
function createQuoridorMini() {
  const N = 5;
  let ctx = null;
  let pos = null;
  let wallsLeft = null;
  let hWalls = []; // (N-1)x(N) 가로 벽: r과 r+1 사이
  let vWalls = []; // (N)x(N-1) 세로 벽: c와 c+1 사이
  let turn = 'host';
  let mode = 'move'; // 'move' | 'hwall' | 'vwall'
  let ended = false;
  let statusEl = null;
  let modeRow = null;
  let boardEl = null;

  function blocked(r1, c1, r2, c2) {
    if (r2 === r1 + 1 && c2 === c1) return hWalls[r1][c1];
    if (r2 === r1 - 1 && c2 === c1) return hWalls[r2][c1];
    if (c2 === c1 + 1 && r2 === r1) return vWalls[r1][c1];
    if (c2 === c1 - 1 && r2 === r1) return vWalls[r1][c2];
    return true;
  }

  function canReachGoal(role) {
    const goalR = role === 'host' ? 0 : N - 1;
    const start = pos[role];
    const vis = Array.from({ length: N }, () => Array(N).fill(false));
    const q = [[start.r, start.c]];
    vis[start.r][start.c] = true;
    while (q.length) {
      const [r, c] = q.shift();
      if (r === goalR) return true;
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= N || nc < 0 || nc >= N || vis[nr][nc]) continue;
        if (blocked(r, c, nr, nc)) continue;
        vis[nr][nc] = true;
        q.push([nr, nc]);
      }
    }
    return false;
  }

  function validMoves(role) {
    const me = pos[role];
    const opp = pos[other2P(role)];
    const out = [];
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nr = me.r + dr;
      const nc = me.c + dc;
      if (nr < 0 || nr >= N || nc < 0 || nc >= N || blocked(me.r, me.c, nr, nc)) continue;
      if (nr === opp.r && nc === opp.c) {
        // 상대 말 뛰어넘기
        const jr = nr + dr;
        const jc = nc + dc;
        if (jr >= 0 && jr < N && jc >= 0 && jc < N && !blocked(nr, nc, jr, jc)) {
          out.push([jr, jc]);
        }
      } else {
        out.push([nr, nc]);
      }
    }
    return out;
  }

  function applyAction(act, role, emit) {
    if (ended || turn !== role) return;
    if (act.kind === 'move') {
      const ok = validMoves(role).some(([r, c]) => r === act.r && c === act.c);
      if (!ok) return;
      pos[role] = { r: act.r, c: act.c };
      ctx.sound.playStone();
    } else if (act.kind === 'hwall' || act.kind === 'vwall') {
      if (wallsLeft[role] <= 0) return;
      const { r, c } = act;
      if (act.kind === 'hwall') {
        if (r < 0 || r >= N - 1 || c < 0 || c >= N || hWalls[r][c]) return;
        hWalls[r][c] = true;
        if (!canReachGoal('host') || !canReachGoal('guest')) {
          hWalls[r][c] = false;
          ctx.sound.playError();
          return;
        }
      } else {
        if (r < 0 || r >= N || c < 0 || c >= N - 1 || vWalls[r][c]) return;
        vWalls[r][c] = true;
        if (!canReachGoal('host') || !canReachGoal('guest')) {
          vWalls[r][c] = false;
          ctx.sound.playError();
          return;
        }
      }
      wallsLeft[role] -= 1;
      ctx.sound.playClick();
    }

    if (emit) ctx.sendEvent('qmini:act', act, { reliable: true });

    const goalR = role === 'host' ? 0 : N - 1;
    if (pos[role].r === goalR) {
      ended = true;
      renderUI();
      ctx.finish({
        winner: role,
        scoreA: role === 'host' ? 1 : 0,
        scoreB: role === 'guest' ? 1 : 0,
        reason: `${ctx.getPlayerName(role)} 님이 상대 진영 끝에 먼저 도착했습니다!`,
      });
      return;
    }

    turn = other2P(role);
    mode = 'move';
    renderUI();
  }

  function renderUI() {
    if (!statusEl || !boardEl || !modeRow) return;
    const isMine = turn === ctx.myRole;
    statusEl.textContent = ended
      ? '미니 쿼리도 종료'
      : isMine
        ? `내 차례 · 남은 벽 ${wallsLeft[ctx.myRole]}개 (${ctx.myRole === 'host' ? '파랑: 맨 위 도달' : '빨강: 맨 아래 도달'})`
        : `${ctx.getPlayerName(turn)} 님 차례 (벽 ${wallsLeft[turn]}개 남음)`;

    modeRow.innerHTML = '';
    [
      { id: 'move', label: '말 이동' },
      { id: 'hwall', label: `가로 벽 설치 (${wallsLeft[ctx.myRole]})` },
      { id: 'vwall', label: `세로 벽 설치 (${wallsLeft[ctx.myRole]})` },
    ].forEach((m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn-secondary btn-sm${mode === m.id ? ' is-selected' : ''}`;
      b.textContent = m.label;
      b.disabled = ended || !isMine || (m.id !== 'move' && wallsLeft[ctx.myRole] <= 0);
      b.addEventListener('click', () => { mode = m.id; renderUI(); });
      modeRow.appendChild(b);
    });

    const moves = isMine && mode === 'move' ? validMoves(ctx.myRole) : [];
    boardEl.innerHTML = '';
    for (let r = 0; r < N; r += 1) {
      for (let c = 0; c < N; c += 1) {
        const cell = document.createElement('button');
        cell.type = 'button';
        const isHost = pos.host.r === r && pos.host.c === c;
        const isGuest = pos.guest.r === r && pos.guest.c === c;
        const canStep = moves.some(([mr, mc]) => mr === r && mc === c);
        const wallB = r < N - 1 && hWalls[r][c];
        const wallR = c < N - 1 && vWalls[r][c];
        cell.className = `qmini-cell${canStep ? ' is-step' : ''}${wallB ? ' has-hb' : ''}${wallR ? ' has-vr' : ''}`;
        cell.textContent = isHost ? '🔵' : isGuest ? '🔴' : r === 0 ? '▲' : r === N - 1 ? '▼' : '';
        cell.disabled = ended || !isMine || (mode === 'move' && !canStep);
        cell.addEventListener('click', () => {
          if (!isMine || ended) return;
          if (mode === 'move') applyAction({ kind: 'move', r, c }, ctx.myRole, true);
          else if (mode === 'hwall') applyAction({ kind: 'hwall', r: Math.min(r, N - 2), c }, ctx.myRole, true);
          else if (mode === 'vwall') applyAction({ kind: 'vwall', r, c: Math.min(c, N - 2) }, ctx.myRole, true);
        });
        boardEl.appendChild(cell);
      }
    }
  }

  return {
    init(context) {
      ctx = context;
      pos = { host: { r: N - 1, c: 2 }, guest: { r: 0, c: 2 } };
      wallsLeft = { host: 5, guest: 5 };
      hWalls = Array.from({ length: N - 1 }, () => Array(N).fill(false));
      vWalls = Array.from({ length: N }, () => Array(N - 1).fill(false));
      turn = ctx.firstTurnRole || 'host';
      mode = 'move';
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      modeRow = document.createElement('div');
      modeRow.className = 'qmini-modes';
      boardEl = document.createElement('div');
      boardEl.className = 'qmini-grid';
      const tip = document.createElement('div');
      tip.className = 'board-helper-row';
      tip.textContent = '가로 벽은 클릭한 칸 아래쪽, 세로 벽은 오른쪽에 설치됩니다 (완전 봉쇄 불가)';
      wrap.append(statusEl, modeRow, boardEl, tip);
      ctx.container.appendChild(wrap);
    },
    start() { renderUI(); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended || ev.type !== 'qmini:act') return;
      applyAction(ev.payload, ev.role, false);
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 4. 야추 다이스 (yacht_dice) — 주사위 5개, 턴당 3회 굴리기, 6개 족보
// ============================================================================
function createYachtDice() {
  const CATS = [
    { id: 'chance', label: '초이스 (합계)', score: (d) => d.reduce((a, b) => a + b, 0) },
    { id: 'three', label: '트리플 (3개+)', score: (d) => hasCount(d, 3) ? d.reduce((a, b) => a + b, 0) + 5 : 0 },
    { id: 'four', label: '포카드 (4개+)', score: (d) => hasCount(d, 4) ? d.reduce((a, b) => a + b, 0) + 12 : 0 },
    { id: 'fh', label: '풀하우스 (3+2)', score: (d) => isFH(d) ? 28 : 0 },
    { id: 'straight', label: '스트레이트 (4연속+)', score: (d) => isStraight(d) ? 32 : 0 },
    { id: 'yacht', label: '야추 (5동일)', score: (d) => hasCount(d, 5) ? 50 : 0 },
  ];
  const FACES = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

  function counts(d) {
    const m = {};
    d.forEach((v) => { m[v] = (m[v] || 0) + 1; });
    return Object.values(m).sort((a, b) => b - a);
  }
  function hasCount(d, n) { return counts(d)[0] >= n; }
  function isFH(d) { const c = counts(d); return c[0] === 3 && c[1] === 2; }
  function isStraight(d) {
    const s = Array.from(new Set(d)).sort((a, b) => a - b);
    let run = 1;
    for (let i = 1; i < s.length; i += 1) {
      if (s[i] === s[i - 1] + 1) { run += 1; if (run >= 4) return true; }
      else run = 1;
    }
    return false;
  }

  let ctx = null;
  let turn = 'host';
  let dice = [1, 2, 3, 4, 5];
  let held = [false, false, false, false, false];
  let rollsLeft = 3;
  let sheet = null;
  let ended = false;
  let statusEl = null;
  let diceEl = null;
  let rollBtn = null;
  let tableEl = null;

  function totalOf(role) {
    return Object.values(sheet[role]).reduce((a, b) => a + b, 0);
  }

  function rollDice() {
    if (ended || turn !== ctx.myRole || rollsLeft <= 0) return;
    dice = dice.map((v, i) => (held[i] ? v : 1 + Math.floor(Math.random() * 6)));
    rollsLeft -= 1;
    ctx.sound.playClick();
    ctx.sendEvent('yacht:roll', { dice, held, rollsLeft }, { reliable: true });
    renderUI();
  }

  function pickCategory(catId, role, emit) {
    if (ended || turn !== role || rollsLeft === 3 || sheet[role][catId] !== undefined) return;
    const cat = CATS.find((c) => c.id === catId);
    if (!cat) return;
    sheet[role][catId] = cat.score(dice);
    ctx.sound.playScore();
    if (emit) ctx.sendEvent('yacht:pick', { catId, dice }, { reliable: true });

    const doneAll = Object.keys(sheet.host).length >= CATS.length && Object.keys(sheet.guest).length >= CATS.length;
    if (doneAll) {
      ended = true;
      renderUI();
      const sA = totalOf('host');
      const sB = totalOf('guest');
      const winner = sA > sB ? 'host' : sB > sA ? 'guest' : 'draw';
      ctx.finish({ winner, scoreA: sA, scoreB: sB, reason: `야추 최종 점수 ${sA} : ${sB}` });
      return;
    }

    turn = other2P(role);
    held = [false, false, false, false, false];
    rollsLeft = 3;
    renderUI();
  }

  function renderUI() {
    if (!statusEl || !diceEl || !tableEl || !rollBtn) return;
    const isMine = turn === ctx.myRole;
    statusEl.textContent = `${ctx.hostName} ${totalOf('host')}점 vs ${ctx.guestName} ${totalOf('guest')}점 · ${isMine ? `내 차례 (굴리기 ${rollsLeft}회)` : `${ctx.getPlayerName(turn)} 님 차례`}`;

    diceEl.innerHTML = '';
    dice.forEach((v, idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `yacht-die${held[idx] ? ' is-held' : ''}`;
      b.textContent = rollsLeft === 3 ? '🎲' : FACES[v];
      b.disabled = ended || !isMine || rollsLeft === 3;
      b.title = '클릭하여 고정/해제';
      b.addEventListener('click', () => {
        held[idx] = !held[idx];
        ctx.sound.playClick();
        renderUI();
      });
      diceEl.appendChild(b);
    });

    rollBtn.disabled = ended || !isMine || rollsLeft <= 0;
    rollBtn.textContent = rollsLeft === 3 ? '주사위 굴리기 (3회 남음)' : `남은 주사위 다시 굴리기 (${rollsLeft}회)`;

    tableEl.innerHTML = '';
    CATS.forEach((cat) => {
      const row = document.createElement('div');
      row.className = 'yacht-row';
      const mine = sheet[ctx.myRole][cat.id];
      const opp = sheet[other2P(ctx.myRole)][cat.id];
      const preview = rollsLeft < 3 && isMine && mine === undefined ? cat.score(dice) : null;

      const name = document.createElement('span');
      name.className = 'yacht-cat-name';
      name.textContent = cat.label;

      const oppVal = document.createElement('span');
      oppVal.className = 'yacht-opp-val';
      oppVal.textContent = `상대: ${opp !== undefined ? `${opp}점` : '-'}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn-secondary btn-sm${mine !== undefined ? ' is-locked' : ''}`;
      btn.textContent = mine !== undefined ? `${mine}점 확정` : preview !== null ? `+${preview}점 기록` : '대기';
      btn.disabled = ended || !isMine || rollsLeft === 3 || mine !== undefined;
      btn.addEventListener('click', () => pickCategory(cat.id, ctx.myRole, true));

      row.append(name, oppVal, btn);
      tableEl.appendChild(row);
    });
  }

  return {
    init(context) {
      ctx = context;
      turn = ctx.firstTurnRole || 'host';
      dice = [1, 2, 3, 4, 5];
      held = [false, false, false, false, false];
      rollsLeft = 3;
      sheet = { host: {}, guest: {} };
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      diceEl = document.createElement('div');
      diceEl.className = 'yacht-dice-row';
      rollBtn = document.createElement('button');
      rollBtn.type = 'button';
      rollBtn.className = 'btn-primary btn-lg';
      rollBtn.addEventListener('click', rollDice);
      tableEl = document.createElement('div');
      tableEl.className = 'yacht-table';
      wrap.append(statusEl, diceEl, rollBtn, tableEl);
      ctx.container.appendChild(wrap);
    },
    start() { renderUI(); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'yacht:roll' && ev.role === turn) {
        dice = ev.payload.dice || dice;
        held = ev.payload.held || held;
        rollsLeft = ev.payload.rollsLeft ?? rollsLeft;
        renderUI();
      } else if (ev.type === 'yacht:pick' && ev.role === turn) {
        if (ev.payload.dice) dice = ev.payload.dice;
        rollsLeft = Math.min(rollsLeft, 2);
        pickCategory(ev.payload.catId, ev.role, false);
      }
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 5. 스피드 다트 (darts_duel) — X/Y 조준선 멈추기 5발 합산
// ============================================================================
function createDartsDuel() {
  const MAX_DARTS = 5;
  let ctx = null;
  let canvas = null;
  let g = null;
  let statusEl = null;
  let actionBtn = null;
  let rafId = null;
  let phase = 'aimX'; // 'aimX' | 'aimY' | 'done'
  let aimX = 0.5;
  let aimY = 0.5;
  let t = 0;
  let myThrows = [];
  let myScore = 0;
  let scores = { host: null, guest: null };
  let liveScores = { host: 0, guest: 0 };
  let ended = false;

  function scoreFromXY(nx, ny) {
    const dx = nx - 0.5;
    const dy = ny - 0.5;
    const dist = Math.hypot(dx, dy);
    if (dist <= 0.055) return 50; // Bullseye
    if (dist <= 0.13) return 30;
    if (dist <= 0.23) return 20;
    if (dist <= 0.34) return 10;
    if (dist <= 0.44) return 5;
    return 0;
  }

  function draw() {
    if (!g) return;
    const W = 320;
    const H = 320;
    const cx = W / 2;
    const cy = H / 2;
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#0f172a';
    g.fillRect(0, 0, W, H);

    const rings = [
      [0.44, '#334155'],
      [0.34, '#f8fafc'],
      [0.23, '#0ea5e9'],
      [0.13, '#f59e0b'],
      [0.055, '#ef4444'],
    ];
    rings.forEach(([r, col]) => {
      g.fillStyle = col;
      g.beginPath();
      g.arc(cx, cy, r * W, 0, Math.PI * 2);
      g.fill();
    });

    // 이전 다트
    myThrows.forEach((d) => {
      g.fillStyle = '#10b981';
      g.beginPath();
      g.arc(d.x * W, d.y * H, 5.5, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.5;
      g.stroke();
    });

    // 조준선
    if (phase !== 'done') {
      g.strokeStyle = '#38bdf8';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(aimX * W, 0);
      g.lineTo(aimX * W, H);
      g.stroke();

      if (phase === 'aimY') {
        g.strokeStyle = '#fb7185';
        g.beginPath();
        g.moveTo(0, aimY * H);
        g.lineTo(W, aimY * H);
        g.stroke();
      }
    }
  }

  function loop() {
    if (ended) return;
    t += 0.045;
    if (phase === 'aimX') aimX = 0.5 + Math.sin(t * 1.45) * 0.44;
    else if (phase === 'aimY') aimY = 0.5 + Math.sin(t * 1.65) * 0.44;
    draw();
    rafId = requestAnimationFrame(loop);
  }

  function updateUI() {
    if (!statusEl || !actionBtn) return;
    statusEl.textContent = `${ctx.hostName} ${liveScores.host}점 vs ${ctx.guestName} ${liveScores.guest}점 · 내 투구 ${myThrows.length}/${MAX_DARTS}`;
    if (phase === 'aimX') {
      actionBtn.textContent = '1단계: 가로 조준선 고정!';
      actionBtn.disabled = ended;
    } else if (phase === 'aimY') {
      actionBtn.textContent = '2단계: 세로 조준 후 다트 발사! 🎯';
      actionBtn.disabled = ended;
    } else {
      actionBtn.textContent = '5발 완료! 상대방 투구 대기 중...';
      actionBtn.disabled = true;
    }
  }

  function tryFinishHost() {
    if (ctx.myRole !== 'host' || ended) return;
    if (scores.host === null || scores.guest === null) return;
    const sA = scores.host;
    const sB = scores.guest;
    const winner = sA > sB ? 'host' : sB > sA ? 'guest' : 'draw';
    const res = { winner, scoreA: sA, scoreB: sB, reason: `스피드 다트 5발 합계 ${sA} : ${sB}` };
    ctx.sendEvent('dart:end', res, { reliable: true });
    ended = true;
    ctx.finish(res);
  }

  function tap() {
    if (ended || phase === 'done') return;
    if (phase === 'aimX') {
      phase = 'aimY';
      ctx.sound.playClick();
    } else if (phase === 'aimY') {
      const pts = scoreFromXY(aimX, aimY);
      myThrows.push({ x: aimX, y: aimY, pts });
      myScore += pts;
      liveScores[ctx.myRole] = myScore;
      ctx.sound.playScore();
      ctx.sendEvent('dart:prog', { score: myScore }, { reliable: false });
      if (myThrows.length >= MAX_DARTS) {
        phase = 'done';
        scores[ctx.myRole] = myScore;
        ctx.sendEvent('dart:done', { score: myScore }, { reliable: true });
        tryFinishHost();
      } else {
        phase = 'aimX';
      }
    }
    updateUI();
  }

  return {
    init(context) {
      ctx = context;
      phase = 'aimX';
      aimX = 0.5;
      aimY = 0.5;
      t = Math.random() * 6;
      myThrows = [];
      myScore = 0;
      scores = { host: null, guest: null };
      liveScores = { host: 0, guest: 0 };
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      canvas = document.createElement('canvas');
      canvas.className = 'game-board-canvas';
      canvas.width = 320;
      canvas.height = 320;
      canvas.style.width = '300px';
      canvas.style.height = '300px';
      canvas.draggable = false;
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      canvas.addEventListener('dragstart', (e) => e.preventDefault());
      canvas.addEventListener('click', tap);
      g = canvas.getContext('2d');
      actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'btn-primary btn-lg';
      actionBtn.addEventListener('click', tap);
      wrap.append(statusEl, canvas, actionBtn);
      ctx.container.appendChild(wrap);
    },
    start() {
      updateUI();
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'dart:prog') {
        liveScores[ev.role] = ev.payload.score;
        updateUI();
      } else if (ev.type === 'dart:done') {
        liveScores[ev.role] = ev.payload.score;
        scores[ev.role] = ev.payload.score;
        updateUI();
        tryFinishHost();
      } else if (ev.type === 'dart:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
    },
  };
}

// ============================================================================
// 6. 3×3 슬라이딩 퍼즐 레이스 (sliding_race)
// ============================================================================
function createSlidingRace() {
  const GOAL = [1, 2, 3, 4, 5, 6, 7, 8, 0];
  let ctx = null;
  let tiles = [];
  let moves = 0;
  let oppCorrect = 0;
  let ended = false;
  let statusEl = null;
  let gridEl = null;

  function makeSolvable(seed) {
    const rng = seededRng(seed);
    const arr = [...GOAL];
    let blank = 8;
    // 45번 유효 이동으로 항상 풀기 가능한 셔플 생성
    for (let i = 0; i < 45; i += 1) {
      const r = Math.floor(blank / 3);
      const c = blank % 3;
      const nb = [];
      if (r > 0) nb.push(blank - 3);
      if (r < 2) nb.push(blank + 3);
      if (c > 0) nb.push(blank - 1);
      if (c < 2) nb.push(blank + 1);
      const pick = nb[Math.floor(rng() * nb.length)];
      [arr[blank], arr[pick]] = [arr[pick], arr[blank]];
      blank = pick;
    }
    if (arr.every((v, i) => v === GOAL[i])) [arr[7], arr[8]] = [arr[8], arr[7]];
    return arr;
  }

  function countCorrect(arr) {
    let n = 0;
    for (let i = 0; i < 8; i += 1) if (arr[i] === i + 1) n += 1;
    return n;
  }

  function renderUI() {
    if (!statusEl || !gridEl) return;
    const mine = countCorrect(tiles);
    statusEl.textContent = `내 진행 ${mine}/8 (${moves}회 이동) · 상대 진행 ${oppCorrect}/8`;
    gridEl.innerHTML = '';
    tiles.forEach((v, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `slide-tile${v === 0 ? ' is-blank' : v === idx + 1 ? ' is-ok' : ''}`;
      btn.textContent = v === 0 ? '' : String(v);
      btn.disabled = ended || v === 0;
      btn.addEventListener('click', () => slide(idx));
      gridEl.appendChild(btn);
    });
  }

  function slide(idx) {
    if (ended) return;
    const blank = tiles.indexOf(0);
    const r1 = Math.floor(idx / 3);
    const c1 = idx % 3;
    const r2 = Math.floor(blank / 3);
    const c2 = blank % 3;
    if (Math.abs(r1 - r2) + Math.abs(c1 - c2) !== 1) return;

    [tiles[idx], tiles[blank]] = [tiles[blank], tiles[idx]];
    moves += 1;
    ctx.sound.playClick();
    const ok = countCorrect(tiles);
    ctx.sendEvent('slide:prog', { ok, moves }, { reliable: false });
    renderUI();

    if (ok === 8 && tiles[8] === 0) {
      ended = true;
      const res = {
        winner: ctx.myRole,
        scoreA: ctx.myRole === 'host' ? 8 : oppCorrect,
        scoreB: ctx.myRole === 'guest' ? 8 : oppCorrect,
        reason: `${ctx.getPlayerName(ctx.myRole)} 님이 ${moves}회 이동으로 슬라이딩 퍼즐을 완성했습니다!`,
      };
      ctx.sendEvent('slide:win', res, { reliable: true });
      ctx.finish(res);
    }
  }

  return {
    init(context) {
      ctx = context;
      moves = 0;
      oppCorrect = 0;
      ended = false;
      tiles = makeSolvable(12345);

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      gridEl = document.createElement('div');
      gridEl.className = 'slide-grid';
      wrap.append(statusEl, gridEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        const seed = Math.floor(Math.random() * 1000000) + 7;
        tiles = makeSolvable(seed);
        ctx.sendEvent('slide:seed', { seed }, { reliable: true });
      }
      renderUI();
    },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'slide:seed' && ctx.myRole !== 'host') {
        tiles = makeSolvable(ev.payload.seed);
        moves = 0;
        renderUI();
      } else if (ev.type === 'slide:prog') {
        oppCorrect = ev.payload.ok || 0;
        renderUI();
      } else if (ev.type === 'slide:win') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 7. 체인 리액션 (chain_react) — 6×6 임계 연쇄 폭발 전략 보드
// ============================================================================
function createChainReaction() {
  const N = 6;
  let ctx = null;
  let cells = [];
  let turn = 'host';
  let turnsPlayed = 0;
  let ended = false;
  let statusEl = null;
  let gridEl = null;

  function cap(r, c) {
    const edgeR = r === 0 || r === N - 1;
    const edgeC = c === 0 || c === N - 1;
    if (edgeR && edgeC) return 2;
    if (edgeR || edgeC) return 3;
    return 4;
  }

  function countOwner(owner) {
    let total = 0;
    for (let r = 0; r < N; r += 1) {
      for (let c = 0; c < N; c += 1) {
        if (cells[r][c].owner === owner) total += cells[r][c].count;
      }
    }
    return total;
  }

  function explodeAll(owner) {
    let safety = 0;
    while (safety < 260) {
      safety += 1;
      const burst = [];
      for (let r = 0; r < N; r += 1) {
        for (let c = 0; c < N; c += 1) {
          if (cells[r][c].count >= cap(r, c)) burst.push([r, c]);
        }
      }
      if (burst.length === 0) break;
      for (const [r, c] of burst) {
        cells[r][c].count -= cap(r, c);
        if (cells[r][c].count <= 0) {
          cells[r][c].count = 0;
          cells[r][c].owner = null;
        }
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
          cells[nr][nc].owner = owner;
          cells[nr][nc].count += 1;
        }
      }
      if (turnsPlayed >= 2 && countOwner(other2P(owner)) === 0) break;
    }
  }

  function play(r, c, role, emit) {
    if (ended || turn !== role) return;
    if (cells[r][c].owner && cells[r][c].owner !== role) return;
    cells[r][c].owner = role;
    cells[r][c].count += 1;
    turnsPlayed += 1;
    explodeAll(role);
    ctx.sound.playStone();
    if (emit) ctx.sendEvent('cr:move', { r, c }, { reliable: true });

    const sA = countOwner('host');
    const sB = countOwner('guest');
    if (turnsPlayed >= 2 && (sA === 0 || sB === 0)) {
      ended = true;
      renderUI();
      const winner = sA > 0 ? 'host' : 'guest';
      ctx.finish({
        winner,
        scoreA: sA,
        scoreB: sB,
        reason: `${ctx.getPlayerName(winner)} 님이 연쇄 폭발로 보드를 완전히 장악했습니다!`,
      });
      return;
    }

    turn = other2P(role);
    renderUI();
  }

  function renderUI() {
    if (!statusEl || !gridEl) return;
    const isMine = turn === ctx.myRole;
    statusEl.textContent = `${ctx.hostName}(파랑 ${countOwner('host')}) vs ${ctx.guestName}(빨강 ${countOwner('guest')}) · ${isMine ? '내 차례' : '상대 차례'}`;
    gridEl.innerHTML = '';
    for (let r = 0; r < N; r += 1) {
      for (let c = 0; c < N; c += 1) {
        const cell = cells[r][c];
        const btn = document.createElement('button');
        btn.type = 'button';
        const locked = ended || !isMine || (cell.owner !== null && cell.owner !== ctx.myRole);
        btn.className = `cr-cell${cell.owner === 'host' ? ' is-p1' : cell.owner === 'guest' ? ' is-p2' : ''}`;
        btn.textContent = cell.count > 0 ? '●'.repeat(Math.min(cell.count, 4)) : '';
        btn.disabled = locked;
        btn.addEventListener('click', () => play(r, c, ctx.myRole, true));
        gridEl.appendChild(btn);
      }
    }
  }

  return {
    init(context) {
      ctx = context;
      cells = Array.from({ length: N }, () => Array.from({ length: N }, () => ({ owner: null, count: 0 })));
      turn = ctx.firstTurnRole || 'host';
      turnsPlayed = 0;
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      gridEl = document.createElement('div');
      gridEl.className = 'cr-grid';
      const tip = document.createElement('div');
      tip.className = 'board-helper-row';
      tip.textContent = '모서리 2개 · 변 3개 · 중앙 4개 도달 시 폭발하며 인접한 상대 구슬을 흡수합니다!';
      wrap.append(statusEl, gridEl, tip);
      ctx.container.appendChild(wrap);
    },
    start() { renderUI(); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended || ev.type !== 'cr:move') return;
      play(ev.payload.r, ev.payload.c, ev.role, false);
    },
    destroy() { ended = true; },
  };
}

// ============================================================================
// 8. 하이로우 블러프 카드 (highlow_poker) — 5라운드 카드 1~7 + 더블 배팅
// ============================================================================
function createHighLowPoker() {
  const MAX_ROUNDS = 5;
  let ctx = null;
  let round = 1;
  let hand = [1, 2, 3, 4, 5, 6, 7];
  let scores = { host: 0, guest: 0 };
  let picks = {};
  let doubleMode = false;
  let myPick = null;
  let revealText = '';
  let nextTimer = null;
  let ended = false;
  let statusEl = null;
  let infoEl = null;
  let cardsEl = null;
  let dblBtn = null;

  function beginRound(r) {
    round = r;
    picks = {};
    myPick = null;
    doubleMode = false;
    revealText = `라운드 ${round}/${MAX_ROUNDS} — 비밀 카드를 한 장 내세요 (더블은 승점 2배, 패배 시 상대 +1!)`;
    renderUI();
  }

  function tryResolveHost() {
    if (ctx.myRole !== 'host' || ended) return;
    if (!picks.host || !picks.guest) return;
    const h = picks.host;
    const g = picks.guest;
    let msg = `${ctx.hostName} [${h.card}${h.dbl ? '×2' : ''}] vs ${ctx.guestName} [${g.card}${g.dbl ? '×2' : ''}] — `;
    if (h.card > g.card) {
      const pts = (h.dbl ? 2 : 1) + (g.dbl ? 1 : 0);
      scores.host += pts;
      msg += `${ctx.hostName} +${pts}점!`;
    } else if (g.card > h.card) {
      const pts = (g.dbl ? 2 : 1) + (h.dbl ? 1 : 0);
      scores.guest += pts;
      msg += `${ctx.guestName} +${pts}점!`;
    } else {
      msg += '무승부!';
    }
    revealText = msg;
    ctx.sendEvent('hlp:reveal', { scores, revealText }, { reliable: true });
    renderUI();

    nextTimer = setTimeout(() => {
      if (ended) return;
      if (round >= MAX_ROUNDS) {
        ended = true;
        const winner = scores.host > scores.guest ? 'host' : scores.guest > scores.host ? 'guest' : 'draw';
        const res = { winner, scoreA: scores.host, scoreB: scores.guest, reason: `블러프 카드 최종 점수 ${scores.host} : ${scores.guest}` };
        ctx.sendEvent('hlp:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        ctx.sendEvent('hlp:next', { round: round + 1 }, { reliable: true });
        beginRound(round + 1);
      }
    }, 1700);
  }

  function renderUI() {
    if (!statusEl || !infoEl || !cardsEl || !dblBtn) return;
    statusEl.textContent = `라운드 ${round}/${MAX_ROUNDS} · ${ctx.hostName} ${scores.host}점 vs ${ctx.guestName} ${scores.guest}점`;
    infoEl.textContent = revealText;
    dblBtn.textContent = doubleMode ? '🔥 더블 배팅 ON (승리 ×2)' : '더블 배팅 OFF (누르면 ×2)';
    dblBtn.className = doubleMode ? 'btn-accent btn-sm' : 'btn-secondary btn-sm';
    dblBtn.disabled = ended || myPick !== null;

    cardsEl.innerHTML = '';
    hand.forEach((card) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'party-choice-btn';
      b.textContent = `🃏 ${card}`;
      b.disabled = ended || myPick !== null;
      b.addEventListener('click', () => {
        if (ended || myPick !== null) return;
        myPick = { card, dbl: doubleMode };
        hand = hand.filter((x) => x !== card);
        picks[ctx.myRole] = myPick;
        revealText = `카드 ${card}${doubleMode ? ' (더블!)' : ''} 제출 완료! 상대방 선택 대기 중...`;
        ctx.sound.playClick();
        ctx.sendEvent('hlp:pick', myPick, { reliable: true });
        renderUI();
        tryResolveHost();
      });
      cardsEl.appendChild(b);
    });
  }

  return {
    init(context) {
      ctx = context;
      round = 1;
      hand = [1, 2, 3, 4, 5, 6, 7];
      scores = { host: 0, guest: 0 };
      picks = {};
      myPick = null;
      doubleMode = false;
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      infoEl = document.createElement('div');
      infoEl.className = 'party-light-banner';
      dblBtn = document.createElement('button');
      dblBtn.type = 'button';
      dblBtn.addEventListener('click', () => {
        if (myPick !== null || ended) return;
        doubleMode = !doubleMode;
        ctx.sound.playClick();
        renderUI();
      });
      cardsEl = document.createElement('div');
      cardsEl.className = 'party-choice-grid is-five';
      wrap.append(statusEl, infoEl, dblBtn, cardsEl);
      ctx.container.appendChild(wrap);
    },
    start() { beginRound(1); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'hlp:pick') {
        picks[ev.role] = ev.payload;
        tryResolveHost();
      } else if (ev.type === 'hlp:reveal' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        revealText = ev.payload.revealText;
        renderUI();
      } else if (ev.type === 'hlp:next' && ctx.myRole !== 'host') {
        beginRound(ev.payload.round);
      } else if (ev.type === 'hlp:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (nextTimer) clearTimeout(nextTimer);
      nextTimer = null;
    },
  };
}

// ============================================================================
// 9. 도블 스피드 짝찾기 (symbol_duel) — 두 카드 공통 이모지 1개 먼저 클릭 (7점 선승)
// ============================================================================
function createSymbolDuel() {
  const POOL = ['🍎', '⚡', '🔥', '💎', '🚀', '🌙', '⭐', '🍀', '🎯', '👑', '🦊', '🐳', '🍒', '🎸', '🧩', '🌈', '❄️', '🦋'];
  const TARGET = 7;
  let ctx = null;
  let scores = { host: 0, guest: 0 };
  let roundId = 0;
  let cardA = [];
  let cardB = [];
  let common = '';
  let locked = false;
  let ended = false;
  let nextTimer = null;
  let statusEl = null;
  let boardEl = null;

  function makeRound() {
    const shuffled = [...POOL].sort(() => Math.random() - 0.5);
    const match = shuffled[0];
    const left = [match, ...shuffled.slice(1, 6)].sort(() => Math.random() - 0.5);
    const right = [match, ...shuffled.slice(6, 11)].sort(() => Math.random() - 0.5);
    return { roundId: roundId + 1, cardA: left, cardB: right, common: match };
  }

  function applyRound(data) {
    roundId = data.roundId;
    cardA = data.cardA;
    cardB = data.cardB;
    common = data.common;
    locked = false;
    renderUI();
  }

  function handleAnswerHost(role, sym, rId) {
    if (ended || locked || rId !== roundId) return;
    if (sym !== common) return;
    locked = true;
    scores[role] += 1;
    ctx.sound.playScore();
    ctx.sendEvent('sym:score', { scores, winner: role, sym }, { reliable: true });
    renderUI(`${ctx.getPlayerName(role)} 님 정답 (${sym}) +1!`);

    if (scores[role] >= TARGET) {
      ended = true;
      const res = {
        winner: role,
        scoreA: scores.host,
        scoreB: scores.guest,
        reason: `${ctx.getPlayerName(role)} 님이 공통 심볼 ${TARGET}개를 먼저 찾았습니다!`,
      };
      ctx.sendEvent('sym:end', res, { reliable: true });
      ctx.finish(res);
      return;
    }

    nextTimer = setTimeout(() => {
      if (ended) return;
      const nxt = makeRound();
      ctx.sendEvent('sym:round', nxt, { reliable: true });
      applyRound(nxt);
    }, 850);
  }

  function renderUI(note = '') {
    if (!statusEl || !boardEl) return;
    statusEl.textContent = note || `${ctx.hostName} ${scores.host} : ${scores.guest} ${ctx.guestName} · 두 카드에 공통으로 있는 이모지 1개를 터치!`;
    boardEl.innerHTML = '';

    [cardA, cardB].forEach((card, cIdx) => {
      const box = document.createElement('div');
      box.className = 'sym-card-box';
      const title = document.createElement('div');
      title.className = 'sym-card-title';
      title.textContent = cIdx === 0 ? '카드 A' : '카드 B';
      const grid = document.createElement('div');
      grid.className = 'sym-card-grid';
      card.forEach((sym) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sym-btn';
        b.textContent = sym;
        b.disabled = ended || locked;
        b.addEventListener('click', () => {
          if (ended || locked) return;
          if (sym !== common) {
            ctx.sound.playError();
            return;
          }
          if (ctx.myRole === 'host') handleAnswerHost('host', sym, roundId);
          else ctx.sendEvent('sym:pick', { sym, roundId }, { reliable: true });
        });
        grid.appendChild(b);
      });
      box.append(title, grid);
      boardEl.appendChild(box);
    });
  }

  return {
    init(context) {
      ctx = context;
      scores = { host: 0, guest: 0 };
      roundId = 0;
      locked = false;
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      boardEl = document.createElement('div');
      boardEl.className = 'sym-dual-wrap';
      wrap.append(statusEl, boardEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        const first = makeRound();
        ctx.sendEvent('sym:round', first, { reliable: true });
        applyRound(first);
      }
    },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'sym:round' && ctx.myRole !== 'host') {
        applyRound(ev.payload);
      } else if (ev.type === 'sym:pick' && ctx.myRole === 'host') {
        handleAnswerHost(ev.role, ev.payload.sym, ev.payload.roundId);
      } else if (ev.type === 'sym:score' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        locked = true;
        ctx.sound.playScore();
        renderUI(`${ctx.getPlayerName(ev.payload.winner)} 님 정답 (${ev.payload.sym}) +1!`);
      } else if (ev.type === 'sym:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (nextTimer) clearTimeout(nextTimer);
      nextTimer = null;
    },
  };
}

// ============================================================================
// 10. 네온 미로 탈출 레이스 (maze_sprint) — 동일 생성 미로, 먼저 탈출구 도달
// ============================================================================
function createMazeSprint() {
  const COLS = 11;
  const ROWS = 11;
  let ctx = null;
  let maze = []; // 1=wall, 0=path
  let pos = { host: { r: 1, c: 1 }, guest: { r: 1, c: 1 } };
  let ended = false;
  let canvas = null;
  let g = null;
  let statusEl = null;

  function genMaze(seed) {
    const rng = seededRng(seed);
    const grid = Array.from({ length: ROWS }, () => Array(COLS).fill(1));
    function carve(r, c) {
      grid[r][c] = 0;
      const dirs = [[-2, 0], [2, 0], [0, -2], [0, 2]].sort(() => rng() - 0.5);
      for (const [dr, dc] of dirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr > 0 && nr < ROWS - 1 && nc > 0 && nc < COLS - 1 && grid[nr][nc] === 1) {
          grid[r + dr / 2][c + dc / 2] = 0;
          carve(nr, nc);
        }
      }
    }
    carve(1, 1);
    grid[ROWS - 2][COLS - 2] = 0;
    return grid;
  }

  function step(dr, dc) {
    if (ended) return;
    const cur = pos[ctx.myRole];
    const nr = cur.r + dr;
    const nc = cur.c + dc;
    if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || maze[nr][nc] === 1) return;
    pos[ctx.myRole] = { r: nr, c: nc };
    ctx.sound.playClick();
    ctx.sendEvent('maze:pos', pos[ctx.myRole], { reliable: false });
    draw();

    if (nr === ROWS - 2 && nc === COLS - 2) {
      ended = true;
      const res = {
        winner: ctx.myRole,
        scoreA: ctx.myRole === 'host' ? 1 : 0,
        scoreB: ctx.myRole === 'guest' ? 1 : 0,
        reason: `${ctx.getPlayerName(ctx.myRole)} 님이 미로를 먼저 탈출했습니다! 🏁`,
      };
      ctx.sendEvent('maze:win', res, { reliable: true });
      ctx.finish(res);
    }
  }

  const onKeyDown = (e) => {
    if (ended || isEditableTarget(e.target)) return;
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') { e.preventDefault(); step(-1, 0); }
    else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { e.preventDefault(); step(1, 0); }
    else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { e.preventDefault(); step(0, -1); }
    else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { e.preventDefault(); step(0, 1); }
  };

  function draw() {
    if (!g) return;
    const cell = 28;
    const W = COLS * cell;
    const H = ROWS * cell;
    g.clearRect(0, 0, W, H);
    for (let r = 0; r < ROWS; r += 1) {
      for (let c = 0; c < COLS; c += 1) {
        g.fillStyle = maze[r][c] === 1 ? '#1e293b' : '#f1f5f9';
        g.fillRect(c * cell, r * cell, cell, cell);
      }
    }
    // 도착점
    g.fillStyle = '#10b981';
    g.fillRect((COLS - 2) * cell + 3, (ROWS - 2) * cell + 3, cell - 6, cell - 6);

    // 플레이어
    const drawDot = (p, color, off) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(p.c * cell + cell / 2 + off, p.r * cell + cell / 2 + off, cell * 0.3, 0, Math.PI * 2);
      g.fill();
    };
    drawDot(pos.host, '#0284c7', -2);
    drawDot(pos.guest, '#e11d48', 2);

    if (statusEl) {
      statusEl.textContent = `파랑(${ctx.hostName}) vs 빨강(${ctx.guestName}) · 초록 탈출구에 먼저 도착하세요!`;
    }
  }

  return {
    init(context) {
      ctx = context;
      maze = genMaze(2025);
      pos = { host: { r: 1, c: 1 }, guest: { r: 1, c: 1 } };
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      canvas = document.createElement('canvas');
      canvas.className = 'game-board-canvas';
      canvas.width = COLS * 28;
      canvas.height = ROWS * 28;
      canvas.style.width = '308px';
      canvas.style.height = '308px';
      canvas.draggable = false;
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      canvas.addEventListener('dragstart', (e) => e.preventDefault());
      g = canvas.getContext('2d');

      const pad = document.createElement('div');
      pad.className = 'maze-dpad';
      [
        ['▲', -1, 0],
        ['◀', 0, -1],
        ['▼', 1, 0],
        ['▶', 0, 1],
      ].forEach(([lbl, dr, dc]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn-secondary maze-dir-btn';
        b.textContent = lbl;
        b.addEventListener('click', () => step(dr, dc));
        pad.appendChild(b);
      });

      wrap.append(statusEl, canvas, pad);
      ctx.container.appendChild(wrap);
      window.addEventListener('keydown', onKeyDown);
    },
    start() {
      if (ctx.myRole === 'host') {
        const seed = Math.floor(Math.random() * 999999) + 11;
        maze = genMaze(seed);
        ctx.sendEvent('maze:seed', { seed }, { reliable: true });
      }
      draw();
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'maze:seed' && ctx.myRole !== 'host') {
        maze = genMaze(ev.payload.seed);
        pos = { host: { r: 1, c: 1 }, guest: { r: 1, c: 1 } };
        draw();
      } else if (ev.type === 'maze:pos') {
        pos[ev.role] = ev.payload;
        draw();
      } else if (ev.type === 'maze:win') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      window.removeEventListener('keydown', onKeyDown);
    },
  };
}

// ============================================================================
// 2인 확장 10종 일괄 등록
// ============================================================================
registerGame({
  id: 'gomoku_6', players: 2, name: '육목 (Connect6)', icon: '⚪', category: 'turn',
  duration: '2~4분', networkType: 'turn',
  description: '흑 선공 1수 후 매 턴 2수씩 두어 가로·세로·대각선 6목을 먼저 완성하면 승리하는 초고속 전략 보드!',
  controls: '교차점 터치 / 클릭 (매 턴 2수 착수)',
  create: createConnect6,
});

registerGame({
  id: 'ult_ttt', players: 2, name: '울티메이트 틱택토', icon: '⊞', category: 'turn',
  duration: '2~4분', networkType: 'turn',
  description: '9개의 3×3 미니 보드 전략전! 내가 둔 칸의 위치가 상대의 다음 착수 보드를 결정합니다.',
  controls: '강조된 미니 보드 칸 터치 / 클릭',
  create: createUltimateTTT,
});

registerGame({
  id: 'quoridor_mini', players: 2, name: '미니 쿼리도', icon: '🧱', category: 'turn',
  duration: '2~3분', networkType: 'turn',
  description: '말을 이동하거나 벽 5개를 전략적으로 설치해 상대를 막고 반대편 끝줄에 먼저 도착하세요!',
  controls: '이동/벽 모드 선택 후 칸 터치',
  create: createQuoridorMini,
});

registerGame({
  id: 'yacht_dice', players: 2, name: '야추 다이스', icon: '🎲', category: 'turn',
  duration: '2~3분', networkType: 'turn',
  description: '주사위 5개를 최대 3번 굴리고 원하는 눈을 고정해 풀하우스·스트레이트·야추 족보를 채우세요!',
  controls: '주사위 클릭 고정 후 족보 선택',
  create: createYachtDice,
});

registerGame({
  id: 'darts_duel', players: 2, name: '스피드 다트', icon: '🎯', category: 'realtime',
  duration: '40초', networkType: 'realtime',
  description: '움직이는 가로·세로 조준선을 정확한 타이밍에 멈춰 불스아이(50점)를 노리는 5발 다트 대결!',
  controls: '화면 또는 발사 버튼 2연속 터치',
  create: createDartsDuel,
});

registerGame({
  id: 'sliding_race', players: 2, name: '3×3 슬라이딩 퍼즐', icon: '🧩', category: 'realtime',
  duration: '1분', networkType: 'realtime',
  description: '똑같이 섞인 1~8 숫자 타일을 빈칸으로 밀어 먼저 완성하면 승리하는 두뇌 스피드 레이스!',
  controls: '빈칸 옆 타일 터치 / 클릭',
  create: createSlidingRace,
});

registerGame({
  id: 'chain_react', players: 2, name: '체인 리액션', icon: '💥', category: 'turn',
  duration: '1~3분', networkType: 'turn',
  description: '구슬이 임계치에 도달하면 사방으로 연쇄 폭발하며 상대 구슬을 흡수합니다! 상대를 전멸시키세요.',
  controls: '빈칸 또는 내 구슬 칸 터치',
  create: createChainReaction,
});

registerGame({
  id: 'highlow_poker', players: 2, name: '블러프 하이로우 카드', icon: '🃏', category: 'turn',
  duration: '1분', networkType: 'turn',
  description: '1~7 숫자 카드와 승점 2배 더블 배팅으로 5라운드 심리전을 펼치는 미니 포커 대결!',
  controls: '더블 배팅 여부 + 숫자 카드 선택',
  create: createHighLowPoker,
});

registerGame({
  id: 'symbol_duel', players: 2, name: '도블 스피드 짝찾기', icon: '🔍', category: 'reaction',
  duration: '45초', networkType: 'realtime',
  description: '두 장의 카드에 공통으로 숨어 있는 단 하나의 이모지를 상대보다 빨리 찾아 7점을 선취하세요!',
  controls: '공통 이모지 즉시 터치 / 클릭',
  create: createSymbolDuel,
});

registerGame({
  id: 'maze_sprint', players: 2, name: '네온 미로 탈출', icon: '🏁', category: 'realtime',
  duration: '45초', networkType: 'realtime',
  description: '똑같이 생성된 랜덤 미로에서 방향키 또는 버튼으로 가장 빠르게 초록 탈출구에 도착하세요!',
  controls: 'WASD / 방향키 또는 화면 방향 버튼',
  create: createMazeSprint,
});
