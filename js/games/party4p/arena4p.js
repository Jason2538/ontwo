/**
 * 4인 전용 실시간 아레나 8종 + 3인 확장 아레나 2종 (총 10종 실시간 캔버스 게임)
 * - 4P: p4_sumo, p4_meteor, p4_coinrush, p4_kinghill, p4_tag, p4_snake, p4_hockey(4방향 쿼드 에어하키!), p4_laserdodge
 * - 3P: p3_laserdodge, p3_gravitydrop
 */
import { registerGame } from '../registry.js';
import { clamp, createArcadeControls, lerp, SnapshotInterpolator } from '../../core/realtime.js';

const ALL_ROLES = ['host', 'guest', 'guest2', 'guest3'];
const CANVAS_COLORS = {
  host: '#0071E3',
  guest: '#FF3B30',
  guest2: '#FF9500',
  guest3: '#30B357',
};

function rolesFor(cap) {
  return ALL_ROLES.slice(0, cap);
}

function zeroScores(roles) {
  const m = {};
  roles.forEach((r) => { m[r] = 0; });
  return m;
}

function findWinner(map, roles) {
  let best = -Infinity;
  roles.forEach((r) => { if ((map[r] ?? -Infinity) > best) best = map[r]; });
  const top = roles.filter((r) => map[r] === best);
  return top.length === 1 ? top[0] : 'draw';
}

function createCanvasShell(container, w, h, text) {
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'arcade-wrap';
  const statusBar = document.createElement('div');
  statusBar.className = 'arcade-status-bar';
  statusBar.textContent = text;

  const canvas = document.createElement('canvas');
  canvas.className = 'arcade-canvas';
  canvas.draggable = false;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.aspectRatio = `${w} / ${h}`;
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);

  wrap.append(statusBar, canvas);
  container.appendChild(wrap);
  return { wrap, statusBar, canvas, g };
}

function drawDisc(g, x, y, r, color, label, isMe, ringColor = null, alpha = 1) {
  g.save();
  g.globalAlpha = alpha;
  if (ringColor) {
    g.strokeStyle = ringColor;
    g.lineWidth = 4;
    g.beginPath();
    g.arc(x, y, r + 5, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = 'rgba(0,0,0,0.22)';
  g.beginPath();
  g.arc(x + 1.5, y + 2.5, r, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();

  if (isMe) {
    g.strokeStyle = '#FFFFFF';
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(x, y, r - 2.5, 0, Math.PI * 2);
    g.stroke();
  }

  g.fillStyle = '#FFFFFF';
  g.font = '700 10px "Noto Sans KR", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(label).slice(0, 4), x, y);
  g.restore();
}

// ============================================================================
// 1. 4인 스모 배틀로얄 (p4_sumo)
// ============================================================================
function createP4Sumo() {
  const ROLES = rolesFor(4);
  const W = 520;
  const H = 440;
  const CX = W / 2;
  const CY = H / 2;
  const RING_R = 182;
  const PR = 19;

  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interp = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function makeState(wins = zeroScores(ROLES), subRound = 1) {
    const players = {};
    ROLES.forEach((r, idx) => {
      const ang = -Math.PI * 0.75 + (idx * Math.PI) / 2;
      players[r] = { x: CX + Math.cos(ang) * 96, y: CY + Math.sin(ang) * 96, vx: 0, vy: 0, alive: true, dashCd: 0, dashFx: 0 };
    });
    return { players, wins: { ...wins }, subRound, pause: 0, banner: '' };
  }

  function dash(role) {
    const p = state?.players?.[role];
    if (!p || !p.alive || p.dashCd > 0) return;
    const inp = inputs[role] || { x: 0, y: 0 };
    let dx = inp.x;
    let dy = inp.y;
    if (Math.hypot(dx, dy) < 0.1) { dx = CX - p.x; dy = CY - p.y; }
    const len = Math.hypot(dx, dy) || 1;
    p.vx += (dx / len) * 440;
    p.vy += (dy / len) * 440;
    p.dashCd = 2.0;
    p.dashFx = 0.25;
    ctx.sound.playPaddle();
  }

  function stepHost(dt) {
    if (ended) return;
    if (state.pause > 0) {
      state.pause -= dt;
      if (state.pause <= 0) state = makeState(state.wins, state.subRound + 1);
      return;
    }
    ROLES.forEach((r) => {
      const p = state.players[r];
      if (!p.alive) return;
      const inp = inputs[r] || { x: 0, y: 0 };
      p.vx += inp.x * 580 * dt;
      p.vy += inp.y * 580 * dt;
      const drag = Math.pow(0.14, dt);
      p.vx *= drag;
      p.vy *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.dashCd = Math.max(0, p.dashCd - dt);
      p.dashFx = Math.max(0, p.dashFx - dt);
    });

    for (let i = 0; i < ROLES.length; i += 1) {
      for (let j = i + 1; j < ROLES.length; j += 1) {
        const a = state.players[ROLES[i]];
        const b = state.players[ROLES[j]];
        if (!a.alive || !b.alive) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < PR * 2) {
          const nx = dx / dist;
          const ny = dy / dist;
          const ov = PR * 2 - dist;
          a.x -= nx * ov * 0.5; a.y -= ny * ov * 0.5;
          b.x += nx * ov * 0.5; b.y += ny * ov * 0.5;
          const imp = Math.max(175, Math.abs((a.vx - b.vx) * nx + (a.vy - b.vy) * ny) * 1.18);
          a.vx -= nx * imp * (b.dashFx > 0 ? 1.35 : 0.85);
          a.vy -= ny * imp * (b.dashFx > 0 ? 1.35 : 0.85);
          b.vx += nx * imp * (a.dashFx > 0 ? 1.35 : 0.85);
          b.vy += ny * imp * (a.dashFx > 0 ? 1.35 : 0.85);
          ctx.sound.playBounce();
        }
      }
    }

    ROLES.forEach((r) => {
      const p = state.players[r];
      if (p.alive && Math.hypot(p.x - CX, p.y - CY) > RING_R + 4) {
        p.alive = false;
        ctx.sound.playError();
      }
    });

    const alive = ROLES.filter((r) => state.players[r].alive);
    if (alive.length <= 1) {
      if (alive.length === 1) {
        const w = alive[0];
        state.wins[w] += 1;
        state.banner = `${ctx.getPlayerName(w)} 님 라운드 승리!`;
        ctx.sound.playScore();
        if (state.wins[w] >= 2) {
          ended = true;
          const res = { winner: w, scores: { ...state.wins }, reason: `${ctx.getPlayerName(w)} 님이 4인 스모 2승 우승!` };
          ctx.sendEvent('p4s:end', res, { reliable: true });
          ctx.finish(res);
          return;
        }
      } else {
        state.banner = '동시 링아웃!';
      }
      state.pause = 1.5;
    }
  }

  function draw() {
    if (!ui || !state) return;
    const g = ui.g;
    let cur = state;
    if (ctx.myRole !== 'host' && interp.curr) {
      const a = interp.getAlpha();
      cur = { ...interp.curr, players: {} };
      ROLES.forEach((r) => {
        const p1 = interp.prev.players[r];
        const p2 = interp.curr.players[r];
        cur.players[r] = { ...p2, x: lerp(p1.x, p2.x, a), y: lerp(p1.y, p2.y, a) };
      });
    }
    g.fillStyle = '#0F172A';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#1E293B';
    g.beginPath();
    g.arc(CX, CY, RING_R, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.lineWidth = 4;
    g.stroke();

    ROLES.forEach((r) => {
      const p = cur.players[r];
      if (!p.alive) return;
      drawDisc(g, p.x, p.y, PR, CANVAS_COLORS[r], ctx.getPlayerName(r), r === ctx.myRole, p.dashFx > 0 ? '#FFFFFF' : null);
    });

    if (cur.banner) {
      g.fillStyle = 'rgba(15,23,42,0.84)';
      g.fillRect(60, CY - 26, W - 120, 52);
      g.fillStyle = '#FFFFFF';
      g.font = '700 18px "Noto Sans KR", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(cur.banner, CX, CY);
    }

    ui.statusBar.textContent = `라운드 ${cur.subRound} (먼저 2승) · ${ROLES.map((r) => `${ctx.getPlayerName(r)} ${cur.wins[r]}`).join(' · ')}`;
  }

  function loop(ts) {
    if (ended) return;
    const dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    inputs[ctx.myRole] = controls.getVector();
    if (ctx.myRole === 'host') stepHost(dt);
    draw();
    rafId = requestAnimationFrame(loop);
  }

  return {
    id: 'p4_sumo',
    name: '4인 스모 배틀로얄',
    icon: '🤼',
    players: 4,
    category: 'realtime',
    duration: '1~2분',
    description: '4명이 원형 링에서 서로 밀어내는 배틀로얄! 대시(Space)로 상대를 링 밖으로 날리고 먼저 2승을 챙기세요.',
    controls: 'WASD / 방향키 / 조이스틱 + 대시(Space)',
    init(c) {
      ctx = c; ended = false; inputs = {}; interp = new SnapshotInterpolator(50);
      state = makeState();
      ui = createCanvasShell(ctx.container, W, H, '4인 스모 준비...');
      controls = createArcadeControls({
        container: ui.wrap,
        mode: 'joystick',
        actionLabel: '대시',
        onAction: () => {
          if (ctx.myRole === 'host') dash('host');
          else ctx.sendEvent('p4s:dash', {}, { reliable: false });
        },
      });
    },
    start() {
      lastTs = performance.now();
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p4s:snap', state, { reliable: false });
        else ctx.sendEvent('p4s:inp', inputs[ctx.myRole] || { x: 0, y: 0 }, { reliable: false });
      }, 50);
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ctx.myRole === 'host') {
        if (ev.type === 'p4s:inp') inputs[ev.role] = ev.payload;
        else if (ev.type === 'p4s:dash') dash(ev.role);
      } else if (ev.type === 'p4s:snap') {
        interp.push(ev.payload); state = ev.payload;
      } else if (ev.type === 'p4s:end') {
        ended = true; ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      if (controls) controls.destroy();
    },
  };
}

// ============================================================================
// 2. 4인 운석 서바이벌 (p4_meteor)
// ============================================================================
function createP4Meteor() {
  const ROLES = rolesFor(4);
  const W = 520;
  const H = 420;
  const PR = 14;
  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interp = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function stepHost(dt) {
    if (ended) return;
    state.elapsed += dt;
    state.spawnAcc += dt;
    const rate = Math.max(0.22, 0.72 - state.elapsed * 0.015);
    if (state.spawnAcc >= rate) {
      state.spawnAcc = 0;
      const side = Math.floor(Math.random() * 4);
      let x = 0; let y = 0;
      if (side === 0) { x = Math.random() * W; y = -16; }
      else if (side === 1) { x = W + 16; y = Math.random() * H; }
      else if (side === 2) { x = Math.random() * W; y = H + 16; }
      else { x = -16; y = Math.random() * H; }
      const tx = W * (0.2 + Math.random() * 0.6);
      const ty = H * (0.2 + Math.random() * 0.6);
      const ang = Math.atan2(ty - y, tx - x);
      const spd = 120 + state.elapsed * 4.5 + Math.random() * 60;
      state.meteors.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, r: 10 + Math.random() * 8 });
    }

    ROLES.forEach((r) => {
      const p = state.players[r];
      if (!p.alive) return;
      const inp = inputs[r] || { x: 0, y: 0 };
      p.x = clamp(p.x + inp.x * 230 * dt, PR, W - PR);
      p.y = clamp(p.y + inp.y * 230 * dt, PR, H - PR);
    });

    for (let i = state.meteors.length - 1; i >= 0; i -= 1) {
      const m = state.meteors[i];
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.x < -50 || m.x > W + 50 || m.y < -50 || m.y > H + 50) {
        state.meteors.splice(i, 1);
        continue;
      }
      ROLES.forEach((r) => {
        const p = state.players[r];
        if (p.alive && Math.hypot(p.x - m.x, p.y - m.y) < PR + m.r - 3) {
          p.alive = false;
          p.time = Number(state.elapsed.toFixed(1));
          ctx.sound.playError();
        }
      });
    }

    const alive = ROLES.filter((r) => state.players[r].alive);
    if (alive.length <= 1) {
      ended = true;
      const winner = alive.length === 1 ? alive[0] : 'draw';
      const res = {
        winner,
        reason: winner === 'draw' ? '동시 피격 무승부!' : `${ctx.getPlayerName(winner)} 님 최후의 1인 생존 (${state.elapsed.toFixed(1)}초)!`,
      };
      ctx.sendEvent('p4m:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function draw() {
    if (!ui || !state) return;
    const g = ui.g;
    let cur = state;
    if (ctx.myRole !== 'host' && interp.curr) {
      const a = interp.getAlpha();
      cur = { ...interp.curr, players: {} };
      ROLES.forEach((r) => {
        const p1 = interp.prev.players[r];
        const p2 = interp.curr.players[r];
        cur.players[r] = { ...p2, x: lerp(p1.x, p2.x, a), y: lerp(p1.y, p2.y, a) };
      });
    }
    g.fillStyle = '#0B1120';
    g.fillRect(0, 0, W, H);
    (cur.meteors || []).forEach((m) => {
      g.fillStyle = '#F97316';
      g.beginPath();
      g.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      g.fill();
    });
    ROLES.forEach((r) => {
      const p = cur.players[r];
      if (!p.alive) return;
      drawDisc(g, p.x, p.y, PR, CANVAS_COLORS[r], ctx.getPlayerName(r), r === ctx.myRole);
    });
    const aliveCnt = ROLES.filter((r) => cur.players[r].alive).length;
    ui.statusBar.textContent = `생존 ${aliveCnt}/4명 · 경과 ${cur.elapsed.toFixed(1)}초`;
  }

  function loop(ts) {
    if (ended) return;
    const dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    inputs[ctx.myRole] = controls.getVector();
    if (ctx.myRole === 'host') stepHost(dt);
    draw();
    rafId = requestAnimationFrame(loop);
  }

  return {
    id: 'p4_meteor',
    name: '4인 운석 서바이벌',
    icon: '☄️',
    players: 4,
    category: 'realtime',
    duration: '1분',
    description: '사방에서 날아오는 운석을 피해 끝까지 살아남으세요! 최후의 1인이 우승합니다.',
    controls: 'WASD / 방향키 / 조이스틱',
    init(c) {
      ctx = c; ended = false; inputs = {}; interp = new SnapshotInterpolator(50);
      const players = {};
      const pts = [[160, 140], [360, 140], [160, 280], [360, 280]];
      ROLES.forEach((r, i) => { players[r] = { x: pts[i][0], y: pts[i][1], alive: true, time: 0 }; });
      state = { players, meteors: [], elapsed: 0, spawnAcc: 0 };
      ui = createCanvasShell(ctx.container, W, H, '운석 서바이벌 시작!');
      controls = createArcadeControls({ container: ui.wrap, mode: 'joystick' });
    },
    start() {
      lastTs = performance.now();
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p4m:snap', state, { reliable: false });
        else ctx.sendEvent('p4m:inp', inputs[ctx.myRole] || { x: 0, y: 0 }, { reliable: false });
      }, 50);
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ctx.myRole === 'host' && ev.type === 'p4m:inp') inputs[ev.role] = ev.payload;
      else if (ctx.myRole !== 'host' && ev.type === 'p4m:snap') { interp.push(ev.payload); state = ev.payload; }
      else if (ev.type === 'p4m:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      if (controls) controls.destroy();
    },
  };
}

// ============================================================================
// 3. 4인 코인 대쟁탈전 (p4_coinrush)
// ============================================================================
function createP4CoinRush() {
  const ROLES = rolesFor(4);
  const W = 520;
  const H = 400;
  const PR = 16;
  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interp = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  const spawnCoin = () => ({
    x: 34 + Math.random() * (W - 68),
    y: 34 + Math.random() * (H - 68),
    val: Math.random() < 0.2 ? 3 : 1,
  });

  function stepHost(dt) {
    if (ended) return;
    state.timeLeft = Math.max(0, state.timeLeft - dt);
    ROLES.forEach((r) => {
      const p = state.players[r];
      const inp = inputs[r] || { x: 0, y: 0 };
      p.x = clamp(p.x + inp.x * 245 * dt, PR, W - PR);
      p.y = clamp(p.y + inp.y * 245 * dt, PR, H - PR);
    });
    for (let i = state.coins.length - 1; i >= 0; i -= 1) {
      const c = state.coins[i];
      for (const r of ROLES) {
        const p = state.players[r];
        if (Math.hypot(p.x - c.x, p.y - c.y) < PR + 11) {
          state.scores[r] += c.val;
          state.coins.splice(i, 1);
          state.coins.push(spawnCoin());
          ctx.sound.playScore();
          break;
        }
      }
    }
    if (state.timeLeft <= 0) {
      ended = true;
      const w = findWinner(state.scores, ROLES);
      const res = {
        winner: w,
        scores: { ...state.scores },
        reason: ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}점`).join(' · '),
      };
      ctx.sendEvent('p4c:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function draw() {
    if (!ui || !state) return;
    const g = ui.g;
    let cur = state;
    if (ctx.myRole !== 'host' && interp.curr) {
      const a = interp.getAlpha();
      cur = { ...interp.curr, players: {} };
      ROLES.forEach((r) => {
        const p1 = interp.prev.players[r];
        const p2 = interp.curr.players[r];
        cur.players[r] = { x: lerp(p1.x, p2.x, a), y: lerp(p1.y, p2.y, a) };
      });
    }
    g.fillStyle = '#0F172A';
    g.fillRect(0, 0, W, H);
    (cur.coins || []).forEach((c) => {
      g.fillStyle = c.val === 3 ? '#F43F5E' : '#FBBF24';
      g.beginPath();
      g.arc(c.x, c.y, c.val === 3 ? 11 : 8, 0, Math.PI * 2);
      g.fill();
    });
    ROLES.forEach((r) => {
      const p = cur.players[r];
      drawDisc(g, p.x, p.y, PR, CANVAS_COLORS[r], ctx.getPlayerName(r), r === ctx.myRole);
    });
    ui.statusBar.textContent = `${Math.ceil(cur.timeLeft)}초 · ${ROLES.map((r) => `${ctx.getPlayerName(r)} ${cur.scores[r]}`).join(' · ')}`;
  }

  function loop(ts) {
    if (ended) return;
    const dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    inputs[ctx.myRole] = controls.getVector();
    if (ctx.myRole === 'host') stepHost(dt);
    draw();
    rafId = requestAnimationFrame(loop);
  }

  return {
    id: 'p4_coinrush',
    name: '4인 코인 대쟁탈전',
    icon: '🪙',
    players: 4,
    category: 'realtime',
    duration: '30초',
    description: '30초 동안 황금 코인(+1)과 루비 코인(+3)을 가장 많이 모으세요!',
    controls: 'WASD / 방향키 / 조이스틱',
    init(c) {
      ctx = c; ended = false; inputs = {}; interp = new SnapshotInterpolator(50);
      const players = {};
      const pts = [[90, 90], [W - 90, 90], [90, H - 90], [W - 90, H - 90]];
      ROLES.forEach((r, i) => { players[r] = { x: pts[i][0], y: pts[i][1] }; });
      state = { players, scores: zeroScores(ROLES), coins: Array.from({ length: 8 }, spawnCoin), timeLeft: 30 };
      ui = createCanvasShell(ctx.container, W, H, '코인 대쟁탈전 시작!');
      controls = createArcadeControls({ container: ui.wrap, mode: 'joystick' });
    },
    start() {
      lastTs = performance.now();
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p4c:snap', state, { reliable: false });
        else ctx.sendEvent('p4c:inp', inputs[ctx.myRole] || { x: 0, y: 0 }, { reliable: false });
      }, 50);
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ctx.myRole === 'host' && ev.type === 'p4c:inp') inputs[ev.role] = ev.payload;
      else if (ctx.myRole !== 'host' && ev.type === 'p4c:snap') { interp.push(ev.payload); state = ev.payload; }
      else if (ev.type === 'p4c:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      if (controls) controls.destroy();
    },
  };
}

// ============================================================================
// 4. 4인 왕좌 쟁탈전 (p4_kinghill)
// ============================================================================
function createP4KingHill() {
  const ROLES = rolesFor(4);
  const W = 520;
  const H = 400;
  const PR = 17;
  const ZONE_R = 54;
  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interp = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function stepHost(dt) {
    if (ended) return;
    state.timeLeft = Math.max(0, state.timeLeft - dt);
    state.moveTimer -= dt;
    if (state.moveTimer <= 0) {
      state.moveTimer = 5.5;
      state.zone = { x: 90 + Math.random() * (W - 180), y: 80 + Math.random() * (H - 160) };
    }
    ROLES.forEach((r) => {
      const p = state.players[r];
      const inp = inputs[r] || { x: 0, y: 0 };
      p.vx = p.vx * Math.pow(0.12, dt) + inp.x * 580 * dt;
      p.vy = p.vy * Math.pow(0.12, dt) + inp.y * 580 * dt;
      p.x = clamp(p.x + p.vx * dt, PR, W - PR);
      p.y = clamp(p.y + p.vy * dt, PR, H - PR);
    });
    for (let i = 0; i < ROLES.length; i += 1) {
      for (let j = i + 1; j < ROLES.length; j += 1) {
        const a = state.players[ROLES[i]];
        const b = state.players[ROLES[j]];
        const dx = b.x - a.x; const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.01;
        if (d < PR * 2) {
          const nx = dx / d; const ny = dy / d;
          a.vx -= nx * 160; a.vy -= ny * 160;
          b.vx += nx * 160; b.vy += ny * 160;
        }
      }
    }
    ROLES.forEach((r) => {
      const p = state.players[r];
      if (Math.hypot(p.x - state.zone.x, p.y - state.zone.y) <= ZONE_R) {
        state.scores[r] = Number((state.scores[r] + dt * 10).toFixed(1));
      }
    });
    if (state.timeLeft <= 0) {
      ended = true;
      const w = findWinner(state.scores, ROLES);
      const res = {
        winner: w,
        scores: { ...state.scores },
        reason: ROLES.map((r) => `${ctx.getPlayerName(r)} ${Math.round(state.scores[r])}점`).join(' · '),
      };
      ctx.sendEvent('p4k:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function draw() {
    if (!ui || !state) return;
    const g = ui.g;
    let cur = state;
    if (ctx.myRole !== 'host' && interp.curr) {
      const a = interp.getAlpha();
      cur = { ...interp.curr, players: {} };
      ROLES.forEach((r) => {
        const p1 = interp.prev.players[r];
        const p2 = interp.curr.players[r];
        cur.players[r] = { x: lerp(p1.x, p2.x, a), y: lerp(p1.y, p2.y, a) };
      });
    }
    g.fillStyle = '#0F172A';
    g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(251, 191, 36, 0.22)';
    g.beginPath();
    g.arc(cur.zone.x, cur.zone.y, ZONE_R, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#FBBF24';
    g.lineWidth = 3;
    g.stroke();

    ROLES.forEach((r) => {
      const p = cur.players[r];
      drawDisc(g, p.x, p.y, PR, CANVAS_COLORS[r], ctx.getPlayerName(r), r === ctx.myRole);
    });
    ui.statusBar.textContent = `${Math.ceil(cur.timeLeft)}초 · ${ROLES.map((r) => `${ctx.getPlayerName(r)} ${Math.round(cur.scores[r])}`).join(' · ')}`;
  }

  function loop(ts) {
    if (ended) return;
    const dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    inputs[ctx.myRole] = controls.getVector();
    if (ctx.myRole === 'host') stepHost(dt);
    draw();
    rafId = requestAnimationFrame(loop);
  }

  return {
    id: 'p4_kinghill',
    name: '4인 왕좌 쟁탈전',
    icon: '👑',
    players: 4,
    category: 'realtime',
    duration: '30초',
    description: '이동하는 황금 구역 안에 머무르면 점수가 올라갑니다! 30초 동안 상대를 밀어내고 왕좌를 지키세요.',
    controls: 'WASD / 방향키 / 조이스틱',
    init(c) {
      ctx = c; ended = false; inputs = {}; interp = new SnapshotInterpolator(50);
      const players = {};
      const pts = [[80, 80], [W - 80, 80], [80, H - 80], [W - 80, H - 80]];
      ROLES.forEach((r, i) => { players[r] = { x: pts[i][0], y: pts[i][1], vx: 0, vy: 0 }; });
      state = { players, zone: { x: W / 2, y: H / 2 }, moveTimer: 5.5, scores: zeroScores(ROLES), timeLeft: 30 };
      ui = createCanvasShell(ctx.container, W, H, '왕좌 쟁탈전 시작!');
      controls = createArcadeControls({ container: ui.wrap, mode: 'joystick' });
    },
    start() {
      lastTs = performance.now();
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p4k:snap', state, { reliable: false });
        else ctx.sendEvent('p4k:inp', inputs[ctx.myRole] || { x: 0, y: 0 }, { reliable: false });
      }, 50);
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ctx.myRole === 'host' && ev.type === 'p4k:inp') inputs[ev.role] = ev.payload;
      else if (ctx.myRole !== 'host' && ev.type === 'p4k:snap') { interp.push(ev.payload); state = ev.payload; }
      else if (ev.type === 'p4k:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      if (controls) controls.destroy();
    },
  };
}

// ============================================================================
// 5. 4인 시한폭탄 술래잡기 (p4_tag)
// ============================================================================
function createP4Tag() {
  const ROLES = rolesFor(4);
  const W = 520;
  const H = 400;
  const PR = 17;
  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interp = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function stepHost(dt) {
    if (ended) return;
    state.bombLeft = Math.max(0, state.bombLeft - dt);
    state.cd = Math.max(0, state.cd - dt);

    ROLES.forEach((r) => {
      const p = state.players[r];
      if (!p.alive) return;
      const inp = inputs[r] || { x: 0, y: 0 };
      const spd = state.holder === r ? 265 : 225;
      p.x = clamp(p.x + inp.x * spd * dt, PR, W - PR);
      p.y = clamp(p.y + inp.y * spd * dt, PR, H - PR);
    });

    if (state.cd <= 0 && state.players[state.holder]?.alive) {
      const hp = state.players[state.holder];
      for (const r of ROLES) {
        if (r === state.holder || !state.players[r].alive) continue;
        const op = state.players[r];
        if (Math.hypot(hp.x - op.x, hp.y - op.y) < PR * 2 + 2) {
          state.holder = r;
          state.cd = 0.7;
          ctx.sound.playBounce();
          break;
        }
      }
    }

    if (state.bombLeft <= 0) {
      state.players[state.holder].alive = false;
      ctx.sound.playError();
      const alive = ROLES.filter((r) => state.players[r].alive);
      if (alive.length <= 1) {
        ended = true;
        const w = alive[0] || 'draw';
        const res = { winner: w, reason: `${ctx.getPlayerName(w)} 님이 폭탄 서바이벌 최후의 생존자!` };
        ctx.sendEvent('p4t:end', res, { reliable: true });
        ctx.finish(res);
        return;
      }
      state.holder = alive[Math.floor(Math.random() * alive.length)];
      state.bombLeft = 9 + Math.random() * 4;
      state.cd = 1.0;
    }
  }

  function draw() {
    if (!ui || !state) return;
    const g = ui.g;
    let cur = state;
    if (ctx.myRole !== 'host' && interp.curr) {
      const a = interp.getAlpha();
      cur = { ...interp.curr, players: {} };
      ROLES.forEach((r) => {
        const p1 = interp.prev.players[r];
        const p2 = interp.curr.players[r];
        cur.players[r] = { ...p2, x: lerp(p1.x, p2.x, a), y: lerp(p1.y, p2.y, a) };
      });
    }
    g.fillStyle = '#0F172A';
    g.fillRect(0, 0, W, H);
    ROLES.forEach((r) => {
      const p = cur.players[r];
      if (!p.alive) return;
      const isBomb = cur.holder === r;
      drawDisc(g, p.x, p.y, PR, CANVAS_COLORS[r], isBomb ? '💣' : ctx.getPlayerName(r), r === ctx.myRole, isBomb ? '#FF3B30' : null);
    });
    ui.statusBar.textContent = `💣 폭탄 보유: ${ctx.getPlayerName(cur.holder)} · 폭발까지 ${cur.bombLeft.toFixed(1)}초`;
  }

  function loop(ts) {
    if (ended) return;
    const dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    inputs[ctx.myRole] = controls.getVector();
    if (ctx.myRole === 'host') stepHost(dt);
    draw();
    rafId = requestAnimationFrame(loop);
  }

  return {
    id: 'p4_tag',
    name: '4인 폭탄 술래잡기',
    icon: '💣',
    players: 4,
    category: 'realtime',
    duration: '1분',
    description: '폭탄을 가진 술래는 더 빠릅니다! 몸을 부딪혀 폭탄을 넘기고 폭발이 끝날 때마다 살아남아 최후의 1인이 되세요.',
    controls: 'WASD / 방향키 / 조이스틱',
    init(c) {
      ctx = c; ended = false; inputs = {}; interp = new SnapshotInterpolator(50);
      const players = {};
      const pts = [[90, 90], [W - 90, 90], [90, H - 90], [W - 90, H - 90]];
      ROLES.forEach((r, i) => { players[r] = { x: pts[i][0], y: pts[i][1], alive: true }; });
      state = { players, holder: ROLES[Math.floor(Math.random() * 4)], bombLeft: 11, cd: 0.8 };
      ui = createCanvasShell(ctx.container, W, H, '폭탄 술래잡기 시작!');
      controls = createArcadeControls({ container: ui.wrap, mode: 'joystick' });
    },
    start() {
      lastTs = performance.now();
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p4t:snap', state, { reliable: false });
        else ctx.sendEvent('p4t:inp', inputs[ctx.myRole] || { x: 0, y: 0 }, { reliable: false });
      }, 50);
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ctx.myRole === 'host' && ev.type === 'p4t:inp') inputs[ev.role] = ev.payload;
      else if (ctx.myRole !== 'host' && ev.type === 'p4t:snap') { interp.push(ev.payload); state = ev.payload; }
      else if (ev.type === 'p4t:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      if (controls) controls.destroy();
    },
  };
}

// ============================================================================
// 6. 4인 트론 라이트사이클 (p4_snake)
// ============================================================================
function createP4Snake() {
  const ROLES = rolesFor(4);
  const COLS = 26;
  const ROWS = 20;
  const CELL = 18;
  const W = COLS * CELL;
  const H = ROWS * CELL;
  let ctx = null;
  let ui = null;
  let controls = null;
  let timer = null;
  let state = null;
  let ended = false;

  function setDir(role, dx, dy) {
    const s = state?.snakes?.[role];
    if (!s || !s.alive) return;
    if (s.dir.x === -dx && s.dir.y === -dy) return;
    s.nextDir = { x: dx, y: dy };
  }

  function stepHost() {
    if (ended) return;
    const heads = {};
    ROLES.forEach((r) => {
      const s = state.snakes[r];
      if (!s.alive) return;
      s.dir = { ...s.nextDir };
      heads[r] = { x: s.body[0].x + s.dir.x, y: s.body[0].y + s.dir.y };
    });

    const dead = new Set();
    ROLES.forEach((r) => {
      const s = state.snakes[r];
      if (!s.alive) return;
      const nh = heads[r];
      if (nh.x < 0 || nh.x >= COLS || nh.y < 0 || nh.y >= ROWS) { dead.add(r); return; }
      for (const o of ROLES) {
        const os = state.snakes[o];
        if (os.body.some((seg) => seg.x === nh.x && seg.y === nh.y)) { dead.add(r); return; }
        if (o !== r && heads[o] && heads[o].x === nh.x && heads[o].y === nh.y) { dead.add(r); dead.add(o); }
      }
    });

    dead.forEach((r) => { state.snakes[r].alive = false; ctx.sound.playError(); });
    ROLES.forEach((r) => {
      const s = state.snakes[r];
      if (!s.alive) return;
      s.body.unshift(heads[r]);
      if (s.body.length > 26) s.body.pop();
    });

    ctx.sendEvent('p4sn:snap', state, { reliable: false });
    draw();

    const alive = ROLES.filter((r) => state.snakes[r].alive);
    if (alive.length <= 1) {
      ended = true;
      clearInterval(timer);
      const w = alive[0] || 'draw';
      const res = { winner: w, reason: w === 'draw' ? '동시 충돌 무승부!' : `${ctx.getPlayerName(w)} 님 트론 최후 생존!` };
      ctx.sendEvent('p4sn:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function draw() {
    if (!ui || !state) return;
    const g = ui.g;
    g.fillStyle = '#090D16';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,0.05)';
    g.lineWidth = 1;
    for (let x = 0; x <= COLS; x += 1) { g.beginPath(); g.moveTo(x * CELL, 0); g.lineTo(x * CELL, H); g.stroke(); }
    for (let y = 0; y <= ROWS; y += 1) { g.beginPath(); g.moveTo(0, y * CELL); g.lineTo(W, y * CELL); g.stroke(); }

    ROLES.forEach((r) => {
      const s = state.snakes[r];
      g.fillStyle = s.alive ? CANVAS_COLORS[r] : 'rgba(148,163,184,0.28)';
      s.body.forEach((seg, idx) => {
        g.fillRect(seg.x * CELL + 1, seg.y * CELL + 1, CELL - 2, CELL - 2);
        if (idx === 0 && s.alive) {
          g.strokeStyle = '#FFFFFF';
          g.lineWidth = 1.5;
          g.strokeRect(seg.x * CELL + 2, seg.y * CELL + 2, CELL - 4, CELL - 4);
        }
      });
    });

    const aliveCnt = ROLES.filter((r) => state.snakes[r].alive).length;
    ui.statusBar.textContent = `생존 ${aliveCnt}/4명 · 벽과 꼬리를 피해 끝까지 살아남으세요`;
  }

  return {
    id: 'p4_snake',
    name: '4인 트론 라이트사이클',
    icon: '🐍',
    players: 4,
    category: 'realtime',
    duration: '1분',
    description: '4개 코너에서 동시 출발! 빛의 궤적을 남기며 상대를 가두고 최후까지 살아남으세요.',
    controls: 'WASD / 방향키 / D-Pad',
    init(c) {
      ctx = c; ended = false;
      state = {
        snakes: {
          host: { body: [{ x: 3, y: 3 }, { x: 2, y: 3 }], dir: { x: 1, y: 0 }, nextDir: { x: 1, y: 0 }, alive: true },
          guest: { body: [{ x: COLS - 4, y: 3 }, { x: COLS - 3, y: 3 }], dir: { x: -1, y: 0 }, nextDir: { x: -1, y: 0 }, alive: true },
          guest2: { body: [{ x: 3, y: ROWS - 4 }, { x: 2, y: ROWS - 4 }], dir: { x: 1, y: 0 }, nextDir: { x: 1, y: 0 }, alive: true },
          guest3: { body: [{ x: COLS - 4, y: ROWS - 4 }, { x: COLS - 3, y: ROWS - 4 }], dir: { x: -1, y: 0 }, nextDir: { x: -1, y: 0 }, alive: true },
        },
      };
      ui = createCanvasShell(ctx.container, W, H, '트론 라이트사이클 시작!');
      controls = createArcadeControls({
        container: ui.wrap,
        mode: 'dpad',
        onDirection: (dx, dy) => {
          if (ctx.myRole === 'host') setDir('host', dx, dy);
          else ctx.sendEvent('p4sn:dir', { dx, dy }, { reliable: false });
        },
      });
    },
    start() {
      draw();
      if (ctx.myRole === 'host') timer = setInterval(stepHost, 125);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ctx.myRole === 'host' && ev.type === 'p4sn:dir') setDir(ev.role, ev.payload.dx, ev.payload.dy);
      else if (ctx.myRole !== 'host' && ev.type === 'p4sn:snap') { state = ev.payload; draw(); }
      else if (ev.type === 'p4sn:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() {
      ended = true;
      if (timer) clearInterval(timer);
      if (controls) controls.destroy();
    },
  };
}

// ============================================================================
// 7. 4방향 쿼드 에어하키 (p4_hockey) — 4개 변을 각자 방어하는 4인 에어하키!
// ============================================================================
function createP4QuadHockey() {
  const ROLES = rolesFor(4);
  const S = 440;
  const PAD_LEN = 88;
  const PUCK_R = 11;
  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interp = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  // host: bottom, guest: top, guest2: left, guest3: right
  function resetPuck() {
    const ang = Math.random() * Math.PI * 2;
    state.puck = { x: S / 2, y: S / 2, vx: Math.cos(ang) * 230, vy: Math.sin(ang) * 230 };
  }

  function stepHost(dt) {
    if (ended) return;
    const spd = 320;
    const hInp = inputs.host || { x: 0, y: 0 };
    const gInp = inputs.guest || { x: 0, y: 0 };
    const g2Inp = inputs.guest2 || { x: 0, y: 0 };
    const g3Inp = inputs.guest3 || { x: 0, y: 0 };

    state.pos.host = clamp(state.pos.host + hInp.x * spd * dt, PAD_LEN / 2 + 12, S - PAD_LEN / 2 - 12);
    state.pos.guest = clamp(state.pos.guest + gInp.x * spd * dt, PAD_LEN / 2 + 12, S - PAD_LEN / 2 - 12);
    state.pos.guest2 = clamp(state.pos.guest2 + (g2Inp.y || g2Inp.x) * spd * dt, PAD_LEN / 2 + 12, S - PAD_LEN / 2 - 12);
    state.pos.guest3 = clamp(state.pos.guest3 + (g3Inp.y || g3Inp.x) * spd * dt, PAD_LEN / 2 + 12, S - PAD_LEN / 2 - 12);

    const pk = state.puck;
    pk.x += pk.vx * dt;
    pk.y += pk.vy * dt;

    const bounceHit = (offset, axis) => {
      const mag = Math.min(430, Math.hypot(pk.vx, pk.vy) * 1.04);
      if (axis === 'y') {
        pk.vx = clamp(pk.vx + offset * 180, -320, 320);
        pk.vy = -Math.sign(pk.vy) * Math.max(190, Math.sqrt(Math.max(10000, mag * mag - pk.vx * pk.vx)));
      } else {
        pk.vy = clamp(pk.vy + offset * 180, -320, 320);
        pk.vx = -Math.sign(pk.vx) * Math.max(190, Math.sqrt(Math.max(10000, mag * mag - pk.vy * pk.vy)));
      }
      ctx.sound.playPaddle();
    };

    const loseLife = (role) => {
      state.lives[role] = Math.max(0, state.lives[role] - 1);
      ctx.sound.playError();
      const alive = ROLES.filter((r) => state.lives[r] > 0);
      if (alive.length <= 1) {
        ended = true;
        const w = alive[0] || 'draw';
        const res = { winner: w, scores: { ...state.lives }, reason: `${ctx.getPlayerName(w)} 님 4방향 에어하키 최후의 수호자!` };
        ctx.sendEvent('p4h:end', res, { reliable: true });
        ctx.finish(res);
        return true;
      }
      resetPuck();
      return false;
    };

    // 하단 (host)
    if (pk.y > S - 22 && pk.vy > 0) {
      if (state.lives.host <= 0) { pk.y = S - 22; pk.vy = -Math.abs(pk.vy); }
      else if (Math.abs(pk.x - state.pos.host) <= PAD_LEN / 2 + PUCK_R) { pk.y = S - 22; bounceHit((pk.x - state.pos.host) / (PAD_LEN / 2), 'y'); }
      else if (pk.y > S + 8) { if (loseLife('host')) return; }
    }
    // 상단 (guest)
    if (pk.y < 22 && pk.vy < 0) {
      if (state.lives.guest <= 0) { pk.y = 22; pk.vy = Math.abs(pk.vy); }
      else if (Math.abs(pk.x - state.pos.guest) <= PAD_LEN / 2 + PUCK_R) { pk.y = 22; bounceHit((pk.x - state.pos.guest) / (PAD_LEN / 2), 'y'); }
      else if (pk.y < -8) { if (loseLife('guest')) return; }
    }
    // 좌측 (guest2)
    if (pk.x < 22 && pk.vx < 0) {
      if (state.lives.guest2 <= 0) { pk.x = 22; pk.vx = Math.abs(pk.vx); }
      else if (Math.abs(pk.y - state.pos.guest2) <= PAD_LEN / 2 + PUCK_R) { pk.x = 22; bounceHit((pk.y - state.pos.guest2) / (PAD_LEN / 2), 'x'); }
      else if (pk.x < -8) { if (loseLife('guest2')) return; }
    }
    // 우측 (guest3)
    if (pk.x > S - 22 && pk.vx > 0) {
      if (state.lives.guest3 <= 0) { pk.x = S - 22; pk.vx = -Math.abs(pk.vx); }
      else if (Math.abs(pk.y - state.pos.guest3) <= PAD_LEN / 2 + PUCK_R) { pk.x = S - 22; bounceHit((pk.y - state.pos.guest3) / (PAD_LEN / 2), 'x'); }
      else if (pk.x > S + 8) { if (loseLife('guest3')) return; }
    }
  }

  function draw() {
    if (!ui || !state) return;
    const g = ui.g;
    const cur = ctx.myRole !== 'host' && interp.curr ? interp.curr : state;
    g.fillStyle = '#F5F5F7';
    g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(0,0,0,0.1)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(S / 2, S / 2, 54, 0, Math.PI * 2);
    g.stroke();

    // 탈락한 변은 단단한 벽으로 표시, 생존 변은 패들 표시
    const drawSide = (role, isHoriz, fixedCoord) => {
      if (cur.lives[role] <= 0) {
        g.fillStyle = '#CBD5E1';
        if (isHoriz) g.fillRect(0, fixedCoord - 5, S, 10);
        else g.fillRect(fixedCoord - 5, 0, 10, S);
        return;
      }
      g.fillStyle = CANVAS_COLORS[role];
      const p = cur.pos[role];
      g.beginPath();
      if (isHoriz) g.roundRect(p - PAD_LEN / 2, fixedCoord - 6, PAD_LEN, 12, 6);
      else g.roundRect(fixedCoord - 6, p - PAD_LEN / 2, 12, PAD_LEN, 6);
      g.fill();
    };

    drawSide('host', true, S - 12);
    drawSide('guest', true, 12);
    drawSide('guest2', false, 12);
    drawSide('guest3', false, S - 12);

    g.fillStyle = '#1D1D1F';
    g.beginPath();
    g.arc(cur.puck.x, cur.puck.y, PUCK_R, 0, Math.PI * 2);
    g.fill();

    const mySideLabel = { host: '아래', guest: '위', guest2: '왼쪽', guest3: '오른쪽' }[ctx.myRole];
    ui.statusBar.textContent = `내 골대: ${mySideLabel} · 라이프 ${ROLES.map((r) => `${ctx.getPlayerName(r)} ♥${cur.lives[r]}`).join(' · ')}`;
  }

  function loop(ts) {
    if (ended) return;
    const dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    inputs[ctx.myRole] = controls.getVector();
    if (ctx.myRole === 'host') stepHost(dt);
    draw();
    rafId = requestAnimationFrame(loop);
  }

  return {
    id: 'p4_hockey',
    name: '4방향 쿼드 에어하키',
    icon: '🏒',
    players: 4,
    category: 'realtime',
    duration: '1~2분',
    description: '상·하·좌·우 4개의 골대를 각자 방어하는 4인 에어하키! 실점할 때마다 라이프(♥3)가 줄며 탈락한 면은 벽으로 바뀝니다.',
    controls: '방향키 / WASD / 조이스틱',
    init(c) {
      ctx = c; ended = false; inputs = {}; interp = new SnapshotInterpolator(50);
      state = {
        pos: { host: S / 2, guest: S / 2, guest2: S / 2, guest3: S / 2 },
        lives: { host: 3, guest: 3, guest2: 3, guest3: 3 },
        puck: { x: S / 2, y: S / 2, vx: 210, vy: 150 },
      };
      ui = createCanvasShell(ctx.container, S, S, '4방향 에어하키 시작!');
      controls = createArcadeControls({ container: ui.wrap, mode: 'joystick' });
    },
    start() {
      lastTs = performance.now();
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p4h:snap', state, { reliable: false });
        else ctx.sendEvent('p4h:inp', inputs[ctx.myRole] || { x: 0, y: 0 }, { reliable: false });
      }, 50);
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ctx.myRole === 'host' && ev.type === 'p4h:inp') inputs[ev.role] = ev.payload;
      else if (ctx.myRole !== 'host' && ev.type === 'p4h:snap') { interp.push(ev.payload); state = ev.payload; }
      else if (ev.type === 'p4h:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      if (controls) controls.destroy();
    },
  };
}

// ============================================================================
// 8 & 9. 레이저 빔 피하기 (3인 p3_laserdodge / 4인 p4_laserdodge)
// ============================================================================
function createLaserDodge(cap) {
  const ROLES = rolesFor(cap);
  const evPrefix = `p${cap}ls`;
  const W = 520;
  const H = 400;
  const PR = 14;
  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interp = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function stepHost(dt) {
    if (ended) return;
    state.elapsed += dt;
    state.spawnAcc += dt;
    const interval = Math.max(0.55, 1.35 - state.elapsed * 0.025);
    if (state.spawnAcc >= interval) {
      state.spawnAcc = 0;
      const horiz = Math.random() < 0.5;
      const pos = horiz ? 30 + Math.random() * (H - 60) : 30 + Math.random() * (W - 60);
      state.lasers.push({ horiz, pos, phase: 'warn', t: 0.95 });
    }

    ROLES.forEach((r) => {
      const p = state.players[r];
      if (!p.alive) return;
      const inp = inputs[r] || { x: 0, y: 0 };
      p.x = clamp(p.x + inp.x * 235 * dt, PR, W - PR);
      p.y = clamp(p.y + inp.y * 235 * dt, PR, H - PR);
    });

    for (let i = state.lasers.length - 1; i >= 0; i -= 1) {
      const l = state.lasers[i];
      l.t -= dt;
      if (l.phase === 'warn' && l.t <= 0) {
        l.phase = 'fire';
        l.t = 0.35;
        ctx.sound.playBounce();
      } else if (l.phase === 'fire') {
        ROLES.forEach((r) => {
          const p = state.players[r];
          if (!p.alive) return;
          const dist = l.horiz ? Math.abs(p.y - l.pos) : Math.abs(p.x - l.pos);
          if (dist < PR + 6) {
            p.alive = false;
            ctx.sound.playError();
          }
        });
        if (l.t <= 0) state.lasers.splice(i, 1);
      }
    }

    const alive = ROLES.filter((r) => state.players[r].alive);
    if (alive.length <= 1) {
      ended = true;
      const w = alive[0] || 'draw';
      const res = {
        winner: w,
        reason: w === 'draw' ? '동시 피격 무승부!' : `${ctx.getPlayerName(w)} 님 레이저 서바이벌 최후 생존!`,
      };
      ctx.sendEvent(`${evPrefix}:end`, res, { reliable: true });
      ctx.finish(res);
    }
  }

  function draw() {
    if (!ui || !state) return;
    const g = ui.g;
    let cur = state;
    if (ctx.myRole !== 'host' && interp.curr) {
      const a = interp.getAlpha();
      cur = { ...interp.curr, players: {} };
      ROLES.forEach((r) => {
        const p1 = interp.prev.players[r];
        const p2 = interp.curr.players[r];
        cur.players[r] = { ...p2, x: lerp(p1.x, p2.x, a), y: lerp(p1.y, p2.y, a) };
      });
    }
    g.fillStyle = '#0B1120';
    g.fillRect(0, 0, W, H);

    (cur.lasers || []).forEach((l) => {
      g.save();
      if (l.phase === 'warn') {
        g.strokeStyle = 'rgba(255, 59, 48, 0.45)';
        g.setLineDash([8, 6]);
        g.lineWidth = 2;
      } else {
        g.strokeStyle = '#FF3B30';
        g.lineWidth = 14;
      }
      g.beginPath();
      if (l.horiz) { g.moveTo(0, l.pos); g.lineTo(W, l.pos); }
      else { g.moveTo(l.pos, 0); g.lineTo(l.pos, H); }
      g.stroke();
      g.restore();
    });

    ROLES.forEach((r) => {
      const p = cur.players[r];
      if (!p.alive) return;
      drawDisc(g, p.x, p.y, PR, CANVAS_COLORS[r], ctx.getPlayerName(r), r === ctx.myRole);
    });
    const aliveCnt = ROLES.filter((r) => cur.players[r].alive).length;
    ui.statusBar.textContent = `생존 ${aliveCnt}/${cap}명 · 점선 경고 후 레이저가 발사됩니다!`;
  }

  function loop(ts) {
    if (ended) return;
    const dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    inputs[ctx.myRole] = controls.getVector();
    if (ctx.myRole === 'host') stepHost(dt);
    draw();
    rafId = requestAnimationFrame(loop);
  }

  return {
    id: `p${cap}_laserdodge`,
    name: `${cap}인 레이저 피하기`,
    icon: '⚡',
    players: cap,
    category: 'realtime',
    duration: '1분',
    description: '붉은 예고선이 나타난 직후 강력한 가로·세로 레이저가 발사됩니다! 최후의 1인이 될 때까지 회피하세요.',
    controls: 'WASD / 방향키 / 조이스틱',
    init(c) {
      ctx = c; ended = false; inputs = {}; interp = new SnapshotInterpolator(50);
      const players = {};
      ROLES.forEach((r, i) => {
        const ang = (i * Math.PI * 2) / cap;
        players[r] = { x: W / 2 + Math.cos(ang) * 90, y: H / 2 + Math.sin(ang) * 80, alive: true };
      });
      state = { players, lasers: [], elapsed: 0, spawnAcc: 0 };
      ui = createCanvasShell(ctx.container, W, H, `${cap}인 레이저 서바이벌!`);
      controls = createArcadeControls({ container: ui.wrap, mode: 'joystick' });
    },
    start() {
      lastTs = performance.now();
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent(`${evPrefix}:snap`, state, { reliable: false });
        else ctx.sendEvent(`${evPrefix}:inp`, inputs[ctx.myRole] || { x: 0, y: 0 }, { reliable: false });
      }, 50);
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ctx.myRole === 'host' && ev.type === `${evPrefix}:inp`) inputs[ev.role] = ev.payload;
      else if (ctx.myRole !== 'host' && ev.type === `${evPrefix}:snap`) { interp.push(ev.payload); state = ev.payload; }
      else if (ev.type === `${evPrefix}:end`) { ended = true; ctx.finish(ev.payload); }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      if (controls) controls.destroy();
    },
  };
}

// ============================================================================
// 10. 3인 별빛 캐치 (p3_gravitydrop)
// ============================================================================
function createP3GravityDrop() {
  const ROLES = rolesFor(3);
  const W = 500;
  const H = 380;
  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interp = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function stepHost(dt) {
    if (ended) return;
    state.timeLeft = Math.max(0, state.timeLeft - dt);
    state.spawnAcc += dt;
    if (state.spawnAcc >= 0.42) {
      state.spawnAcc = 0;
      const bomb = Math.random() < 0.24;
      state.items.push({ x: 26 + Math.random() * (W - 52), y: -12, vy: 155 + Math.random() * 110, bomb });
    }
    ROLES.forEach((r) => {
      const inp = inputs[r] || { x: 0 };
      state.xs[r] = clamp(state.xs[r] + inp.x * 290 * dt, 26, W - 26);
    });
    for (let i = state.items.length - 1; i >= 0; i -= 1) {
      const it = state.items[i];
      it.y += it.vy * dt;
      if (it.y > H + 16) { state.items.splice(i, 1); continue; }
      if (it.y >= H - 44 && it.y <= H - 16) {
        for (const r of ROLES) {
          if (Math.abs(state.xs[r] - it.x) < 28) {
            state.scores[r] = Math.max(0, state.scores[r] + (it.bomb ? -2 : 1));
            state.items.splice(i, 1);
            if (it.bomb) ctx.sound.playError();
            else ctx.sound.playScore();
            break;
          }
        }
      }
    }
    if (state.timeLeft <= 0) {
      ended = true;
      const w = findWinner(state.scores, ROLES);
      const res = {
        winner: w,
        scores: { ...state.scores },
        reason: ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}점`).join(' · '),
      };
      ctx.sendEvent('p3g:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function draw() {
    if (!ui || !state) return;
    const g = ui.g;
    const cur = ctx.myRole !== 'host' && interp.curr ? interp.curr : state;
    g.fillStyle = '#0F172A';
    g.fillRect(0, 0, W, H);
    (cur.items || []).forEach((it) => {
      g.fillStyle = it.bomb ? '#FF3B30' : '#FBBF24';
      g.beginPath();
      g.arc(it.x, it.y, it.bomb ? 10 : 8, 0, Math.PI * 2);
      g.fill();
    });
    ROLES.forEach((r, i) => {
      const y = H - 30 - i * 4;
      g.fillStyle = CANVAS_COLORS[r];
      g.beginPath();
      g.roundRect(cur.xs[r] - 24, y, 48, 12, 6);
      g.fill();
    });
    ui.statusBar.textContent = `${Math.ceil(cur.timeLeft)}초 · ${ROLES.map((r) => `${ctx.getPlayerName(r)} ${cur.scores[r]}`).join(' · ')}`;
  }

  function loop(ts) {
    if (ended) return;
    const dt = Math.min(0.04, (ts - lastTs) / 1000);
    lastTs = ts;
    inputs[ctx.myRole] = controls.getVector();
    if (ctx.myRole === 'host') stepHost(dt);
    draw();
    rafId = requestAnimationFrame(loop);
  }

  return {
    id: 'p3_gravitydrop',
    name: '3인 별빛 캐치',
    icon: '🌟',
    players: 3,
    category: 'realtime',
    duration: '30초',
    description: '하늘에서 떨어지는 황금 별(+1)은 받고 빨간 폭탄(-2)은 피하세요! 30초 최고 득점자가 승리합니다.',
    controls: '좌우 방향키 / A·D 또는 하단 좌우 버튼',
    init(c) {
      ctx = c; ended = false; inputs = {}; interp = new SnapshotInterpolator(50);
      state = { xs: { host: 120, guest: 250, guest2: 380 }, scores: zeroScores(ROLES), items: [], timeLeft: 30, spawnAcc: 0 };
      ui = createCanvasShell(ctx.container, W, H, '3인 별빛 캐치 시작!');
      controls = createArcadeControls({ container: ui.wrap, mode: 'leftright' });
    },
    start() {
      lastTs = performance.now();
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p3g:snap', state, { reliable: false });
        else ctx.sendEvent('p3g:inp', inputs[ctx.myRole] || { x: 0 }, { reliable: false });
      }, 50);
      rafId = requestAnimationFrame(loop);
    },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ctx.myRole === 'host' && ev.type === 'p3g:inp') inputs[ev.role] = ev.payload;
      else if (ctx.myRole !== 'host' && ev.type === 'p3g:snap') { interp.push(ev.payload); state = ev.payload; }
      else if (ev.type === 'p3g:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      if (controls) controls.destroy();
    },
  };
}

[
  createP4Sumo(),
  createP4Meteor(),
  createP4CoinRush(),
  createP4KingHill(),
  createP4Tag(),
  createP4Snake(),
  createP4QuadHockey(),
  createLaserDodge(4),
  createLaserDodge(3),
  createP3GravityDrop(),
].forEach((plugin) => registerGame(plugin));
