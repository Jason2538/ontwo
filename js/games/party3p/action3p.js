/**
 * 3인 전용 액션/아케이드 게임 5종
 * 6. p3_snake (3인 트론 뱀 대결)
 * 7. p3_whack (3인 두더지 쟁탈전)
 * 8. p3_taprace (3인 100m 달리기)
 * 9. p3_redlight (무궁화 꽃이 피었습니다)
 * 10. p3_bombpass (3인 시한폭탄 돌리기)
 */
import { registerGame } from '../registry.js';
import { createArcadeControls } from '../../core/realtime.js';

const ROLES = ['host', 'guest', 'guest2'];
const COLORS = { host: '#22d3ee', guest: '#fb7185', guest2: '#fbbf24' };

function findWinnerByScore(scores) {
  let best = -Infinity;
  ROLES.forEach((r) => {
    if (scores[r] > best) best = scores[r];
  });
  const top = ROLES.filter((r) => scores[r] === best);
  return top.length === 1 ? top[0] : 'draw';
}

// ============================================================================
// 6. 3인 트론 뱀 대결 (p3_snake)
// ============================================================================
function createP3Snake() {
  const COLS = 24;
  const ROWS = 20;
  const CELL = 20;
  const W = COLS * CELL;
  const H = ROWS * CELL;

  let ctx = null;
  let canvas = null;
  let g = null;
  let statusBar = null;
  let controls = null;
  let tickTimer = null;
  let state = null;
  let ended = false;

  function randomFood(snakes) {
    for (let t = 0; t < 80; t += 1) {
      const fx = Math.floor(Math.random() * COLS);
      const fy = Math.floor(Math.random() * ROWS);
      const occupied = ROLES.some((r) => snakes[r].body.some((seg) => seg.x === fx && seg.y === fy));
      if (!occupied) return { x: fx, y: fy };
    }
    return { x: 12, y: 10 };
  }

  function setDir(role, dx, dy) {
    const s = state?.snakes?.[role];
    if (!s || !s.alive) return;
    if (s.dir.x === -dx && s.dir.y === -dy) return;
    s.nextDir = { x: dx, y: dy };
  }

  function stepHost() {
    if (ended) return;
    const nextHeads = {};
    ROLES.forEach((r) => {
      const s = state.snakes[r];
      if (!s.alive) return;
      s.dir = { ...s.nextDir };
      nextHeads[r] = { x: s.body[0].x + s.dir.x, y: s.body[0].y + s.dir.y };
    });

    // 충돌 판정
    const crashed = new Set();
    ROLES.forEach((r) => {
      const s = state.snakes[r];
      if (!s.alive) return;
      const nh = nextHeads[r];
      if (nh.x < 0 || nh.x >= COLS || nh.y < 0 || nh.y >= ROWS) {
        crashed.add(r);
        return;
      }
      for (const other of ROLES) {
        const os = state.snakes[other];
        if (!os.alive) continue;
        if (os.body.some((seg) => seg.x === nh.x && seg.y === nh.y)) {
          crashed.add(r);
          return;
        }
        if (other !== r && nextHeads[other] && nextHeads[other].x === nh.x && nextHeads[other].y === nh.y) {
          crashed.add(r);
          crashed.add(other);
        }
      }
    });

    crashed.forEach((r) => {
      state.snakes[r].alive = false;
      ctx.sound.playError();
    });

    let ate = false;
    ROLES.forEach((r) => {
      const s = state.snakes[r];
      if (!s.alive) return;
      const nh = nextHeads[r];
      s.body.unshift(nh);
      if (nh.x === state.food.x && nh.y === state.food.y) {
        ate = true;
        s.eaten += 1;
        ctx.sound.playScore();
      } else {
        s.body.pop();
      }
    });
    if (ate) state.food = randomFood(state.snakes);

    ctx.sendEvent('p3_snake:state', state, { reliable: false });
    draw();

    const alive = ROLES.filter((r) => state.snakes[r].alive);
    if (alive.length <= 1) {
      ended = true;
      const winner = alive.length === 1 ? alive[0] : 'draw';
      const scores = {
        host: state.snakes.host.body.length,
        guest: state.snakes.guest.body.length,
        guest2: state.snakes.guest2.body.length,
      };
      const res = {
        winner,
        scores,
        reason:
          winner === 'draw'
            ? '동시 충돌! 무승부로 종료되었습니다.'
            : `${ctx.getPlayerName(winner)} 님이 최후의 네온 뱀으로 생존!`,
      };
      ctx.sendEvent('p3_snake:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function draw() {
    if (!g || !state) return;
    g.fillStyle = '#070b15';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,0.04)';
    for (let x = 0; x <= COLS; x += 1) {
      g.beginPath(); g.moveTo(x * CELL, 0); g.lineTo(x * CELL, H); g.stroke();
    }
    for (let y = 0; y <= ROWS; y += 1) {
      g.beginPath(); g.moveTo(0, y * CELL); g.lineTo(W, y * CELL); g.stroke();
    }

    // 먹이
    g.fillStyle = '#34d399';
    g.beginPath();
    g.arc(state.food.x * CELL + CELL / 2, state.food.y * CELL + CELL / 2, 7, 0, Math.PI * 2);
    g.fill();

    ROLES.forEach((r) => {
      const s = state.snakes[r];
      s.body.forEach((seg, idx) => {
        g.fillStyle = s.alive ? COLORS[r] : 'rgba(148,163,184,0.35)';
        g.globalAlpha = idx === 0 ? 1 : 0.78;
        g.fillRect(seg.x * CELL + 2, seg.y * CELL + 2, CELL - 4, CELL - 4);
      });
      g.globalAlpha = 1;
    });

    if (statusBar) {
      statusBar.textContent = ROLES.map(
        (r) => `${ctx.getPlayerName(r)} ${state.snakes[r].alive ? `길이 ${state.snakes[r].body.length}` : '탈락'}`
      ).join(' · ');
    }
  }

  return {
    id: 'p3_snake',
    name: '3인 트론 뱀 대결',
    icon: '🐍',
    players: 3,
    category: 'realtime',
    categoryLabel: '실시간·아케이드',
    duration: '1분',
    description: '한 보드에서 3마리 네온 뱀이 먹이를 먹고 자라며 대결합니다. 벽이나 상대 몸통을 피해 최후의 1인이 되세요!',
    controls: 'WASD/방향키 또는 화면 D-패드',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusBar = document.createElement('div');
      statusBar.className = 'arcade-status-bar';
      statusBar.textContent = '3인 뱀 대결 준비 완료';
      canvas = document.createElement('canvas');
      canvas.className = 'arcade-canvas';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.aspectRatio = `${W} / ${H}`;
      g = canvas.getContext('2d');
      g.scale(dpr, dpr);
      wrap.append(statusBar, canvas);
      ctx.container.appendChild(wrap);

      state = {
        snakes: {
          host: { body: [{ x: 4, y: 5 }, { x: 3, y: 5 }, { x: 2, y: 5 }], dir: { x: 1, y: 0 }, nextDir: { x: 1, y: 0 }, alive: true, eaten: 0 },
          guest: { body: [{ x: 19, y: 5 }, { x: 20, y: 5 }, { x: 21, y: 5 }], dir: { x: -1, y: 0 }, nextDir: { x: -1, y: 0 }, alive: true, eaten: 0 },
          guest2: { body: [{ x: 12, y: 16 }, { x: 12, y: 17 }, { x: 12, y: 18 }], dir: { x: 0, y: -1 }, nextDir: { x: 0, y: -1 }, alive: true, eaten: 0 },
        },
        food: { x: 12, y: 9 },
      };

      controls = createArcadeControls({
        container: wrap,
        mode: 'dpad',
        onDirection: (dx, dy) => {
          if (ended) return;
          if (ctx.myRole === 'host') setDir('host', dx, dy);
          else ctx.sendEvent('p3_snake:dir', { dx, dy }, { reliable: false });
        },
      });
    },
    start() {
      draw();
      if (ctx.myRole === 'host') {
        tickTimer = setInterval(stepHost, 145);
      }
    },
    render() {
      draw();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_snake:dir' && ctx.myRole === 'host') {
        setDir(ev.role, ev.payload?.dx || 0, ev.payload?.dy || 0);
      } else if (ev.type === 'p3_snake:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        draw();
      } else if (ev.type === 'p3_snake:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (tickTimer) clearInterval(tickTimer);
      controls?.destroy();
    },
  };
}

// ============================================================================
// 7. 3인 두더지 쟁탈전 (p3_whack)
// ============================================================================
function createP3Whack() {
  const DURATION = 30;
  let ctx = null;
  let statusEl = null;
  let holeBtns = [];
  let keyHandler = null;
  let tickTimer = null;
  let state = null;
  let ended = false;

  function spawnMoles() {
    const now = Date.now();
    state.holes.forEach((h, i) => {
      if (h.kind && now >= h.expiresAt) {
        state.holes[i] = { kind: null, expiresAt: 0, claimedBy: null };
      }
    });
    const active = state.holes.filter((h) => h.kind).length;
    if (active < 3 && Math.random() < 0.72) {
      const empties = state.holes.map((h, i) => (h.kind ? -1 : i)).filter((i) => i >= 0);
      if (empties.length > 0) {
        const idx = empties[Math.floor(Math.random() * empties.length)];
        const roll = Math.random();
        const kind = roll < 0.17 ? 'gold' : roll < 0.34 ? 'bomb' : 'mole';
        state.holes[idx] = { kind, expiresAt: now + 950 + Math.random() * 650, claimedBy: null };
      }
    }
  }

  function processHit(role, idx) {
    if (ended || idx < 0 || idx >= 9) return;
    const h = state.holes[idx];
    if (!h || !h.kind) return;
    if (h.kind === 'mole') {
      state.scores[role] += 1;
      ctx.sound.playTick();
    } else if (h.kind === 'gold') {
      state.scores[role] += 3;
      ctx.sound.playScore();
    } else if (h.kind === 'bomb') {
      state.scores[role] = Math.max(0, state.scores[role] - 2);
      ctx.sound.playError();
    }
    state.holes[idx] = { kind: null, expiresAt: 0, claimedBy: role };
    ctx.sendEvent('p3_whack:state', state, { reliable: false });
    renderBoard();
  }

  function renderBoard() {
    if (!state) return;
    if (statusEl) {
      statusEl.textContent =
        `⏱ ${Math.ceil(state.timeLeft)}초 · ` +
        ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}점`).join(' · ');
    }
    holeBtns.forEach((btn, idx) => {
      const h = state.holes[idx];
      btn.className = `whack-hole${h.kind ? ` is-${h.kind}` : ''}`;
      btn.textContent = h.kind === 'mole' ? '🐹' : h.kind === 'gold' ? '🌟' : h.kind === 'bomb' ? '💣' : String(idx + 1);
    });
  }

  return {
    id: 'p3_whack',
    name: '3인 두더지 쟁탈전',
    icon: '🐹',
    players: 3,
    category: 'realtime',
    categoryLabel: '실시간·아케이드',
    duration: '30초',
    description: '3명이 같은 3×3 두더지 판을 실시간으로 공유! 일반(+1)과 황금 두더지(+3)를 먼저 클릭하고 폭탄(-2)은 피하세요.',
    controls: '구멍 터치/클릭 또는 숫자키 1~9',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      state = {
        timeLeft: DURATION,
        scores: { host: 0, guest: 0, guest2: 0 },
        holes: Array.from({ length: 9 }, () => ({ kind: null, expiresAt: 0, claimedBy: null })),
      };
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'whack-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      const grid = document.createElement('div');
      grid.className = 'whack-grid';
      holeBtns = [];
      for (let i = 0; i < 9; i += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'whack-hole';
        btn.textContent = String(i + 1);
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          if (ended) return;
          if (ctx.myRole === 'host') processHit('host', i);
          else ctx.sendEvent('p3_whack:hit', { idx: i }, { reliable: false });
        });
        holeBtns.push(btn);
        grid.appendChild(btn);
      }
      wrap.append(statusEl, grid);
      ctx.container.appendChild(wrap);

      keyHandler = (e) => {
        if (ended) return;
        const tag = (e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        const num = Number(e.key);
        if (num >= 1 && num <= 9) {
          if (ctx.myRole === 'host') processHit('host', num - 1);
          else ctx.sendEvent('p3_whack:hit', { idx: num - 1 }, { reliable: false });
        }
      };
      window.addEventListener('keydown', keyHandler);
    },
    start() {
      renderBoard();
      if (ctx.myRole === 'host') {
        tickTimer = setInterval(() => {
          if (ended) return;
          state.timeLeft = Math.max(0, state.timeLeft - 0.25);
          spawnMoles();
          ctx.sendEvent('p3_whack:state', state, { reliable: false });
          renderBoard();
          if (state.timeLeft <= 0) {
            ended = true;
            const winner = findWinnerByScore(state.scores);
            const summary = ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}점`).join(' · ');
            const res = {
              winner,
              scores: { ...state.scores },
              reason: winner === 'draw' ? `동점 무승부! (${summary})` : `${ctx.getPlayerName(winner)} 두더지 헌터 우승! (${summary})`,
            };
            ctx.sendEvent('p3_whack:end', res, { reliable: true });
            ctx.finish(res);
          }
        }, 250);
      }
    },
    render() {
      renderBoard();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_whack:hit' && ctx.myRole === 'host') {
        processHit(ev.role, ev.payload?.idx);
      } else if (ev.type === 'p3_whack:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        renderBoard();
      } else if (ev.type === 'p3_whack:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (tickTimer) clearInterval(tickTimer);
      if (keyHandler) window.removeEventListener('keydown', keyHandler);
    },
  };
}

// ============================================================================
// 8. 3인 100m 달리기 (p3_taprace)
// ============================================================================
function createP3TapRace() {
  const TARGET = 60;
  let ctx = null;
  let laneFills = {};
  let laneLabels = {};
  let statusEl = null;
  let keyHandler = null;
  let counts = null;
  let ended = false;

  function renderTrack() {
    if (!counts) return;
    ROLES.forEach((r) => {
      const pct = Math.min(100, Math.round((counts[r] / TARGET) * 100));
      if (laneFills[r]) laneFills[r].style.width = `${pct}%`;
      if (laneLabels[r]) {
        laneLabels[r].textContent = `${ctx.getPlayerName(r)}${r === ctx.myRole ? '(나)' : ''} · ${pct}m`;
      }
    });
  }

  function registerTap(role) {
    if (ended) return;
    counts[role] += 1;
    renderTrack();
    if (ctx.myRole === 'host') {
      ctx.sendEvent('p3_taprace:sync', { counts }, { reliable: false });
      if (counts[role] >= TARGET) {
        ended = true;
        const res = {
          winner: role,
          scores: { ...counts },
          reason: `${ctx.getPlayerName(role)} 님이 100m 결승선 1등 돌파!`,
        };
        ctx.sendEvent('p3_taprace:end', res, { reliable: true });
        ctx.finish(res);
      }
    }
  }

  function doMyTap() {
    if (ended) return;
    ctx.sound.playTick();
    if (ctx.myRole === 'host') {
      registerTap('host');
    } else {
      counts[ctx.myRole] += 1;
      renderTrack();
      ctx.sendEvent('p3_taprace:tap', {}, { reliable: false });
    }
  }

  return {
    id: 'p3_taprace',
    name: '3인 100m 달리기',
    icon: '🏃',
    players: 3,
    category: 'realtime',
    categoryLabel: '실시간·아케이드',
    duration: '15초',
    description: '3개 레인에서 동시에 출발! 광클·연타로 누구보다 빠르게 100m 결승선을 먼저 통과하세요.',
    controls: '달리기 버튼 연타 또는 Space바 연타',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      counts = { host: 0, guest: 0, guest2: 0 };
      laneFills = {};
      laneLabels = {};

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'p3-lane-wrap';

      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      statusEl.textContent = `목표 100m (${TARGET}회 연타) — 출발!`;

      const track = document.createElement('div');
      track.className = 'p3-track';

      ROLES.forEach((r) => {
        const lane = document.createElement('div');
        lane.className = 'p3-lane';
        const lbl = document.createElement('div');
        lbl.className = 'p3-lane-label';
        lbl.style.color = COLORS[r];
        const barBg = document.createElement('div');
        barBg.className = 'p3-lane-bar';
        const fill = document.createElement('div');
        fill.className = 'p3-lane-fill';
        fill.style.background = COLORS[r];
        fill.style.width = '0%';
        const runner = document.createElement('span');
        runner.className = 'p3-runner-icon';
        runner.textContent = '🏃';
        fill.appendChild(runner);
        barBg.appendChild(fill);
        lane.append(lbl, barBg);
        track.appendChild(lane);
        laneFills[r] = fill;
        laneLabels[r] = lbl;
      });

      const tapBtn = document.createElement('button');
      tapBtn.type = 'button';
      tapBtn.className = 'btn-primary btn-lg p3-big-tap-btn';
      tapBtn.textContent = '🏃 연타해서 질주! (Space)';
      tapBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        doMyTap();
      });

      wrap.append(statusEl, track, tapBtn);
      ctx.container.appendChild(wrap);

      keyHandler = (e) => {
        const tag = (e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          doMyTap();
        }
      };
      window.addEventListener('keydown', keyHandler);
    },
    start() {
      renderTrack();
    },
    render() {
      renderTrack();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_taprace:tap' && ctx.myRole === 'host') {
        registerTap(ev.role);
      } else if (ev.type === 'p3_taprace:sync' && ctx.myRole !== 'host') {
        counts = { ...ev.payload.counts };
        renderTrack();
      } else if (ev.type === 'p3_taprace:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (keyHandler) window.removeEventListener('keydown', keyHandler);
    },
  };
}

// ============================================================================
// 9. 무궁화 꽃이 피었습니다 (p3_redlight)
// ============================================================================
function createP3RedLight() {
  let ctx = null;
  let signalEl = null;
  let laneFills = {};
  let laneLabels = {};
  let phaseTimer = null;
  let keyHandler = null;
  let state = null;
  let ended = false;

  function renderUI() {
    if (!state) return;
    if (signalEl) {
      signalEl.className = `p3-signal-box is-${state.light}`;
      signalEl.textContent =
        state.light === 'green'
          ? '🟢 초록불! 지금 달리세요!'
          : state.light === 'yellow'
            ? '🟡 곧 돌아봅니다... 멈출 준비!'
            : '🔴 빨간불! 움직이면 출발선 복귀!';
    }
    ROLES.forEach((r) => {
      const pct = Math.min(100, Math.round(state.pos[r]));
      if (laneFills[r]) laneFills[r].style.width = `${pct}%`;
      if (laneLabels[r]) {
        laneLabels[r].textContent = `${ctx.getPlayerName(r)}${r === ctx.myRole ? '(나)' : ''} · ${pct}%`;
      }
    });
  }

  function schedulePhase() {
    if (ended || ctx.myRole !== 'host') return;
    let delay = 1400;
    if (state.light === 'green') {
      delay = 1400 + Math.random() * 1900;
      phaseTimer = setTimeout(() => {
        if (ended) return;
        state.light = 'yellow';
        ctx.sound.playTick();
        ctx.sendEvent('p3_rl:state', state, { reliable: false });
        renderUI();
        schedulePhase();
      }, delay);
    } else if (state.light === 'yellow') {
      phaseTimer = setTimeout(() => {
        if (ended) return;
        state.light = 'red';
        ctx.sound.playError();
        ctx.sendEvent('p3_rl:state', state, { reliable: false });
        renderUI();
        schedulePhase();
      }, 600);
    } else {
      delay = 1300 + Math.random() * 1300;
      phaseTimer = setTimeout(() => {
        if (ended) return;
        state.light = 'green';
        ctx.sound.playScore();
        ctx.sendEvent('p3_rl:state', state, { reliable: false });
        renderUI();
        schedulePhase();
      }, delay);
    }
  }

  function applyStep(role) {
    if (ended) return;
    if (state.light === 'red') {
      state.pos[role] = 0;
      ctx.sound.playError();
    } else {
      state.pos[role] = Math.min(100, state.pos[role] + 4.8);
      ctx.sound.playTick();
    }
    ctx.sendEvent('p3_rl:state', state, { reliable: false });
    renderUI();
    if (state.pos[role] >= 100) {
      ended = true;
      const scores = {
        host: Math.round(state.pos.host),
        guest: Math.round(state.pos.guest),
        guest2: Math.round(state.pos.guest2),
      };
      const res = {
        winner: role,
        scores,
        reason: `${ctx.getPlayerName(role)} 님이 무궁화 결승선 1등 터치!`,
      };
      ctx.sendEvent('p3_rl:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function triggerMove() {
    if (ended) return;
    if (ctx.myRole === 'host') applyStep('host');
    else ctx.sendEvent('p3_rl:step', {}, { reliable: false });
  }

  return {
    id: 'p3_redlight',
    name: '무궁화 꽃이 피었습니다',
    icon: '🚦',
    players: 3,
    category: 'reaction',
    categoryLabel: '반응·타이밍',
    duration: '30초',
    description: '초록불일 때만 전진하고 빨간불엔 즉시 멈추세요! 빨간불에 움직이면 0% 출발선으로 되돌아갑니다. 먼저 100% 도달 시 우승!',
    controls: '전진 버튼 터치 또는 Space바',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      state = { light: 'green', pos: { host: 0, guest: 0, guest2: 0 } };
      laneFills = {};
      laneLabels = {};

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'p3-lane-wrap';

      signalEl = document.createElement('div');
      signalEl.className = 'p3-signal-box is-green';

      const track = document.createElement('div');
      track.className = 'p3-track';
      ROLES.forEach((r) => {
        const lane = document.createElement('div');
        lane.className = 'p3-lane';
        const lbl = document.createElement('div');
        lbl.className = 'p3-lane-label';
        lbl.style.color = COLORS[r];
        const barBg = document.createElement('div');
        barBg.className = 'p3-lane-bar';
        const fill = document.createElement('div');
        fill.className = 'p3-lane-fill';
        fill.style.background = COLORS[r];
        fill.style.width = '0%';
        barBg.appendChild(fill);
        lane.append(lbl, barBg);
        track.appendChild(lane);
        laneFills[r] = fill;
        laneLabels[r] = lbl;
      });

      const moveBtn = document.createElement('button');
      moveBtn.type = 'button';
      moveBtn.className = 'btn-primary btn-lg p3-big-tap-btn';
      moveBtn.textContent = '👣 한 걸음 전진! (Space)';
      moveBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        triggerMove();
      });

      wrap.append(signalEl, track, moveBtn);
      ctx.container.appendChild(wrap);

      keyHandler = (e) => {
        const tag = (e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          triggerMove();
        }
      };
      window.addEventListener('keydown', keyHandler);
    },
    start() {
      renderUI();
      if (ctx.myRole === 'host') schedulePhase();
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_rl:step' && ctx.myRole === 'host') {
        applyStep(ev.role);
      } else if (ev.type === 'p3_rl:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        renderUI();
      } else if (ev.type === 'p3_rl:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (phaseTimer) clearTimeout(phaseTimer);
      if (keyHandler) window.removeEventListener('keydown', keyHandler);
    },
  };
}

// ============================================================================
// 10. 3인 시한폭탄 돌리기 (p3_bombpass)
// ============================================================================
function createP3BombPass() {
  let ctx = null;
  let statusEl = null;
  let padBtns = [];
  let fuseTimer = null;
  let state = null;
  let ended = false;

  function pickTargets() {
    const arr = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr.slice(0, 3);
  }

  function nextAliveRole(fromRole) {
    const alive = ROLES.filter((r) => state.alive[r]);
    if (alive.length <= 1) return alive[0] || fromRole;
    const idx = alive.indexOf(fromRole);
    return alive[(idx + 1) % alive.length];
  }

  function startFuseHost() {
    if (fuseTimer) clearTimeout(fuseTimer);
    const ms = 5200 + Math.random() * 4800;
    fuseTimer = setTimeout(() => {
      if (ended) return;
      const boomRole = state.holder;
      state.alive[boomRole] = false;
      ctx.sound.playError();
      const survivors = ROLES.filter((r) => state.alive[r]);
      if (survivors.length <= 1) {
        ended = true;
        const winner = survivors[0] || 'draw';
        const scores = {
          host: state.alive.host ? 1 : 0,
          guest: state.alive.guest ? 1 : 0,
          guest2: state.alive.guest2 ? 1 : 0,
        };
        const res = {
          winner,
          scores,
          reason: `${ctx.getPlayerName(boomRole)} 폭탄 폭발! 최후 생존자 ${ctx.getPlayerName(winner)} 우승!`,
        };
        ctx.sendEvent('p3_bomb:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        state.holder = survivors[Math.floor(Math.random() * survivors.length)];
        state.targets = pickTargets();
        state.banner = `💥 ${ctx.getPlayerName(boomRole)} 탈락! 남은 2명 결승전!`;
        ctx.sendEvent('p3_bomb:state', state, { reliable: true });
        renderUI();
        startFuseHost();
      }
    }, ms);
  }

  function handlePadPress(role, idx) {
    if (ended || state.holder !== role) return;
    const pos = state.targets.indexOf(idx);
    if (pos === -1) {
      ctx.sound.playError();
      return;
    }
    state.targets.splice(pos, 1);
    ctx.sound.playTick();
    if (state.targets.length === 0) {
      state.holder = nextAliveRole(role);
      state.targets = pickTargets();
      state.passes += 1;
      state.banner = '';
      ctx.sound.playScore();
    }
    ctx.sendEvent('p3_bomb:state', state, { reliable: false });
    renderUI();
  }

  function renderUI() {
    if (!state || !statusEl) return;
    const isMine = state.holder === ctx.myRole;
    const aliveText = ROLES.map((r) => `${ctx.getPlayerName(r)}${state.alive[r] ? '' : '(탈락)'}`).join(' · ');
    statusEl.textContent =
      (state.banner ? `${state.banner} | ` : '') +
      (isMine
        ? `💣 폭탄이 나에게! 빛나는 패드 ${state.targets.length}개 터치!`
        : `💣 폭탄 보유: ${ctx.getPlayerName(state.holder)} · ${aliveText}`);

    padBtns.forEach((btn, idx) => {
      const isTarget = isMine && state.targets.includes(idx);
      btn.className = `bomb-pad${isTarget ? ' is-target' : ''}`;
      btn.disabled = !isMine;
      btn.textContent = isTarget ? '⚡' : '·';
    });
  }

  return {
    id: 'p3_bombpass',
    name: '3인 시한폭탄 돌리기',
    icon: '💣',
    players: 3,
    category: 'reaction',
    categoryLabel: '반응·서바이벌',
    duration: '30초',
    description: '언제 터질지 모르는 시한폭탄! 폭탄을 받으면 빛나는 패드 3개를 빠르게 눌러 다음 생존자에게 넘기세요. 최후의 1인이 우승!',
    controls: '빛나는 패드 터치/클릭',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      state = {
        holder: ctx.firstTurnRole || 'host',
        alive: { host: true, guest: true, guest2: true },
        targets: pickTargets(),
        passes: 0,
        banner: '',
      };

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'whack-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      const grid = document.createElement('div');
      grid.className = 'whack-grid';
      padBtns = [];
      for (let i = 0; i < 9; i += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bomb-pad';
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          if (ended) return;
          if (ctx.myRole === 'host') handlePadPress('host', i);
          else ctx.sendEvent('p3_bomb:pad', { idx: i }, { reliable: false });
        });
        padBtns.push(btn);
        grid.appendChild(btn);
      }
      wrap.append(statusEl, grid);
      ctx.container.appendChild(wrap);
    },
    start() {
      renderUI();
      if (ctx.myRole === 'host') {
        ctx.sendEvent('p3_bomb:state', state, { reliable: true });
        startFuseHost();
      }
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_bomb:pad' && ctx.myRole === 'host') {
        handlePadPress(ev.role, ev.payload?.idx);
      } else if (ev.type === 'p3_bomb:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        renderUI();
      } else if (ev.type === 'p3_bomb:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (fuseTimer) clearTimeout(fuseTimer);
    },
  };
}

registerGame(createP3Snake());
registerGame(createP3Whack());
registerGame(createP3TapRace());
registerGame(createP3RedLight());
registerGame(createP3BombPass());
