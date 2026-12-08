/**
 * 3인 전용 실시간 아레나 게임 5종 (20Hz 호스트 기준 + 보간 + 조이스틱/키보드)
 * 1. p3_sumo (3인 스모 배틀로얄)
 * 2. p3_meteor (3인 운석 피하기)
 * 3. p3_coinrush (네온 코인 쟁탈전)
 * 4. p3_kinghill (왕좌 쟁탈전)
 * 5. p3_tag (3인 폭탄 술래잡기)
 */
import { registerGame } from '../registry.js';
import { clamp, createArcadeControls, lerp, SnapshotInterpolator } from '../../core/realtime.js';

const ROLES = ['host', 'guest', 'guest2'];
const COLORS = { host: '#22d3ee', guest: '#fb7185', guest2: '#fbbf24' };

function createArenaDom(container, w, h, statusText) {
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'arcade-wrap';

  const statusBar = document.createElement('div');
  statusBar.className = 'arcade-status-bar';
  statusBar.textContent = statusText;

  const canvas = document.createElement('canvas');
  canvas.className = 'arcade-canvas';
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

function drawPlayerDisc(g, x, y, r, color, label, isMe, extraRingColor = null, alpha = 1) {
  g.save();
  g.globalAlpha = alpha;
  if (extraRingColor) {
    g.strokeStyle = extraRingColor;
    g.lineWidth = 4;
    g.beginPath();
    g.arc(x, y, r + 6, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = color;
  g.shadowColor = color;
  g.shadowBlur = isMe ? 16 : 8;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.shadowBlur = 0;

  if (isMe) {
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(x, y, r - 3, 0, Math.PI * 2);
    g.stroke();
  }

  g.fillStyle = '#080c17';
  g.font = '700 11px "Noto Sans KR", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label.slice(0, 4), x, y);
  g.restore();
}

function findWinnerByMap(scoreMap, roles = ROLES) {
  let best = -Infinity;
  roles.forEach((r) => {
    if (scoreMap[r] > best) best = scoreMap[r];
  });
  const top = roles.filter((r) => scoreMap[r] === best);
  return top.length === 1 ? top[0] : 'draw';
}

// ============================================================================
// 1. 3인 스모 배틀로얄 (p3_sumo)
// ============================================================================
function createP3Sumo() {
  const W = 520;
  const H = 440;
  const CX = W / 2;
  const CY = H / 2;
  const RING_R = 178;
  const PR = 20;

  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interpolator = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function makeRoundState(roundWins = { host: 0, guest: 0, guest2: 0 }, subRound = 1) {
    const players = {};
    ROLES.forEach((r, idx) => {
      const ang = -Math.PI / 2 + (idx * Math.PI * 2) / 3;
      players[r] = {
        x: CX + Math.cos(ang) * 95,
        y: CY + Math.sin(ang) * 95,
        vx: 0,
        vy: 0,
        alive: true,
        dashCd: 0,
        dashFx: 0,
      };
    });
    return { players, roundWins: { ...roundWins }, subRound, pause: 0, banner: '' };
  }

  function triggerDash(role) {
    const p = state?.players?.[role];
    if (!p || !p.alive || p.dashCd > 0) return;
    const inp = inputs[role] || { x: 0, y: 0 };
    let dx = inp.x;
    let dy = inp.y;
    if (Math.hypot(dx, dy) < 0.1) {
      dx = CX - p.x;
      dy = CY - p.y;
    }
    const len = Math.hypot(dx, dy) || 1;
    p.vx += (dx / len) * 430;
    p.vy += (dy / len) * 430;
    p.dashCd = 2.0;
    p.dashFx = 0.25;
    ctx.sound.playPaddle();
  }

  function stepHost(dt) {
    if (ended) return;
    if (state.pause > 0) {
      state.pause -= dt;
      if (state.pause <= 0) {
        state = makeRoundState(state.roundWins, state.subRound + 1);
      }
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

    // 3인 상호 충돌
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
          const overlap = PR * 2 - dist;
          a.x -= nx * overlap * 0.5;
          a.y -= ny * overlap * 0.5;
          b.x += nx * overlap * 0.5;
          b.y += ny * overlap * 0.5;
          const relVx = a.vx - b.vx;
          const relVy = a.vy - b.vy;
          const impact = Math.max(170, Math.abs(relVx * nx + relVy * ny) * 1.18);
          a.vx -= nx * impact * (b.dashFx > 0 ? 1.35 : 0.85);
          a.vy -= ny * impact * (b.dashFx > 0 ? 1.35 : 0.85);
          b.vx += nx * impact * (a.dashFx > 0 ? 1.35 : 0.85);
          b.vy += ny * impact * (a.dashFx > 0 ? 1.35 : 0.85);
          ctx.sound.playBounce();
        }
      }
    }

    // 링 아웃 판정
    ROLES.forEach((r) => {
      const p = state.players[r];
      if (!p.alive) return;
      if (Math.hypot(p.x - CX, p.y - CY) > RING_R + 4) {
        p.alive = false;
        ctx.sound.playError();
      }
    });

    const survivors = ROLES.filter((r) => state.players[r].alive);
    if (survivors.length <= 1) {
      const roundWinner = survivors.length === 1 ? survivors[0] : null;
      if (roundWinner) {
        state.roundWins[roundWinner] += 1;
        state.banner = `${ctx.getPlayerName(roundWinner)} 라운드 승리!`;
        ctx.sound.playScore();
      } else {
        state.banner = '동시 아웃! 무승부 라운드';
      }

      const champion = ROLES.find((r) => state.roundWins[r] >= 2);
      if (champion) {
        ended = true;
        const res = {
          winner: champion,
          scores: { ...state.roundWins },
          reason: `${ctx.getPlayerName(champion)} 님이 3인 스모 2승 선점!`,
        };
        ctx.sendEvent('p3_sumo:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        state.pause = 1.6;
      }
    }
  }

  function renderFrame() {
    if (!ui) return;
    const g = ui.g;
    let drawState = state;

    if (ctx.myRole !== 'host' && interpolator.curr) {
      const prev = interpolator.prev || interpolator.curr;
      const curr = interpolator.curr;
      const a = interpolator.getAlpha();
      const players = {};
      ROLES.forEach((r) => {
        players[r] = {
          ...curr.players[r],
          x: lerp(prev.players[r].x, curr.players[r].x, a),
          y: lerp(prev.players[r].y, curr.players[r].y, a),
        };
      });
      drawState = { ...curr, players };
    }

    g.fillStyle = '#070b15';
    g.fillRect(0, 0, W, H);

    // 링 배경
    const grad = g.createRadialGradient(CX, CY, 20, CX, CY, RING_R);
    grad.addColorStop(0, '#182441');
    grad.addColorStop(0.84, '#10182e');
    grad.addColorStop(1, '#261428');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(CX, CY, RING_R, 0, Math.PI * 2);
    g.fill();

    g.strokeStyle = '#fb7185';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(CX, CY, RING_R, 0, Math.PI * 2);
    g.stroke();

    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(CX, CY, RING_R * 0.52, 0, Math.PI * 2);
    g.stroke();

    if (drawState) {
      ROLES.forEach((r) => {
        const p = drawState.players[r];
        if (!p.alive) return;
        drawPlayerDisc(
          g,
          p.x,
          p.y,
          PR,
          COLORS[r],
          ctx.getPlayerName(r),
          r === ctx.myRole,
          p.dashFx > 0 ? '#ffffff' : null
        );
      });

      const myP = drawState.players[ctx.myRole];
      if (controls && myP) {
        controls.setActionCooldown(
          myP.dashCd / 2,
          myP.dashCd > 0 ? `대시 ${myP.dashCd.toFixed(1)}s` : '⚡ 대시'
        );
      }

      if (drawState.pause > 0 && drawState.banner) {
        g.fillStyle = 'rgba(7,11,21,0.75)';
        g.fillRect(60, CY - 32, W - 120, 64);
        g.fillStyle = '#ffffff';
        g.font = '700 20px "Noto Sans KR", sans-serif';
        g.textAlign = 'center';
        g.fillText(drawState.banner, CX, CY + 7);
      }

      ui.statusBar.textContent = ROLES.map(
        (r) => `${ctx.getPlayerName(r)} ${drawState.roundWins[r]}승`
      ).join(' · ') + ' (2승 우승)';
    }
  }

  return {
    id: 'p3_sumo',
    name: '3인 스모 배틀로얄',
    icon: '🤼',
    players: 3,
    category: 'realtime',
    categoryLabel: '실시간·아케이드',
    duration: '1분',
    description: '원형 경기장에서 3명이 동시에 대시로 밀어내는 서바이벌 스모! 최후의 1인이 라운드를 따내며 먼저 2승하면 우승합니다.',
    controls: 'WASD/방향키 또는 조이스틱 이동 · Space/대시 버튼',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      inputs = { host: { x: 0, y: 0 }, guest: { x: 0, y: 0 }, guest2: { x: 0, y: 0 } };
      state = makeRoundState();
      interpolator = new SnapshotInterpolator(50);
      ui = createArenaDom(ctx.container, W, H, '3인 스모 준비 중...');
      controls = createArcadeControls({
        container: ui.wrap,
        mode: 'joystick',
        actionLabel: '⚡ 대시',
        onAction: () => {
          if (ended) return;
          if (ctx.myRole === 'host') triggerDash('host');
          else ctx.sendEvent('p3_sumo:dash', {}, { reliable: false });
        },
      });
    },
    start() {
      lastTs = performance.now();
      const loop = (now) => {
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;
        const vec = controls.getVector();
        inputs[ctx.myRole] = vec;
        if (ctx.myRole === 'host') stepHost(dt);
        renderFrame();
        if (!ended) rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);

      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') {
          ctx.sendEvent('p3_sumo:state', state, { reliable: false });
        } else {
          ctx.sendEvent('p3_sumo:input', inputs[ctx.myRole], { reliable: false });
        }
      }, 50);
    },
    render() {
      renderFrame();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_sumo:input' && ctx.myRole === 'host') {
        inputs[ev.role] = { x: clamp(ev.payload?.x || 0, -1, 1), y: clamp(ev.payload?.y || 0, -1, 1) };
      } else if (ev.type === 'p3_sumo:dash' && ctx.myRole === 'host') {
        triggerDash(ev.role);
      } else if (ev.type === 'p3_sumo:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        interpolator.push(ev.payload);
      } else if (ev.type === 'p3_sumo:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      controls?.destroy();
    },
  };
}

// ============================================================================
// 2. 3인 운석 피하기 (p3_meteor)
// ============================================================================
function createP3Meteor() {
  const W = 520;
  const H = 400;
  const PR = 14;
  const MAX_TIME = 35;

  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interpolator = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function spawnMeteor(elapsed) {
    const side = Math.floor(Math.random() * 4);
    const speed = 135 + elapsed * 4.5 + Math.random() * 75;
    let x = 0;
    let y = 0;
    if (side === 0) { x = Math.random() * W; y = -18; }
    else if (side === 1) { x = W + 18; y = Math.random() * H; }
    else if (side === 2) { x = Math.random() * W; y = H + 18; }
    else { x = -18; y = Math.random() * H; }
    const tx = 80 + Math.random() * (W - 160);
    const ty = 70 + Math.random() * (H - 140);
    const len = Math.hypot(tx - x, ty - y) || 1;
    return {
      x,
      y,
      vx: ((tx - x) / len) * speed,
      vy: ((ty - y) / len) * speed,
      r: 9 + Math.random() * 10,
    };
  }

  function triggerDash(role) {
    const p = state?.players?.[role];
    if (!p || !p.alive || p.dashCd > 0) return;
    p.invuln = 0.48;
    p.dashCd = 2.6;
    const inp = inputs[role] || { x: 0, y: 0 };
    if (Math.hypot(inp.x, inp.y) > 0.1) {
      p.x = clamp(p.x + inp.x * 58, PR, W - PR);
      p.y = clamp(p.y + inp.y * 58, PR, H - PR);
    }
    ctx.sound.playPaddle();
  }

  function stepHost(dt) {
    if (ended) return;
    state.elapsed += dt;
    state.spawnAcc += dt;
    const interval = Math.max(0.2, 0.65 - state.elapsed * 0.013);
    if (state.spawnAcc >= interval) {
      state.spawnAcc = 0;
      state.meteors.push(spawnMeteor(state.elapsed));
    }

    ROLES.forEach((r) => {
      const p = state.players[r];
      if (!p.alive) return;
      const inp = inputs[r] || { x: 0, y: 0 };
      p.x = clamp(p.x + inp.x * 235 * dt, PR, W - PR);
      p.y = clamp(p.y + inp.y * 235 * dt, PR, H - PR);
      p.dashCd = Math.max(0, p.dashCd - dt);
      p.invuln = Math.max(0, p.invuln - dt);
      p.survived = state.elapsed;
    });

    for (let i = state.meteors.length - 1; i >= 0; i -= 1) {
      const m = state.meteors[i];
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.x < -40 || m.x > W + 40 || m.y < -40 || m.y > H + 40) {
        state.meteors.splice(i, 1);
        continue;
      }
      ROLES.forEach((r) => {
        const p = state.players[r];
        if (!p.alive || p.invuln > 0) return;
        if (Math.hypot(m.x - p.x, m.y - p.y) < m.r + PR - 3) {
          p.alive = false;
          ctx.sound.playError();
        }
      });
    }

    const alive = ROLES.filter((r) => state.players[r].alive);
    if (alive.length <= 1 || state.elapsed >= MAX_TIME) {
      ended = true;
      const scores = {
        host: Math.round(state.players.host.survived * 10) / 10,
        guest: Math.round(state.players.guest.survived * 10) / 10,
        guest2: Math.round(state.players.guest2.survived * 10) / 10,
      };
      const winner = alive.length === 1 ? alive[0] : 'draw';
      const reason =
        winner === 'draw'
          ? `${alive.length}명이 끝까지 생존하여 무승부!`
          : `${ctx.getPlayerName(winner)} 님이 최후의 우주 생존자! (${scores[winner]}초)`;
      const res = { winner, scores, reason };
      ctx.sendEvent('p3_meteor:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function renderFrame() {
    if (!ui) return;
    const g = ui.g;
    let ds = state;
    if (ctx.myRole !== 'host' && interpolator.curr) {
      const prev = interpolator.prev || interpolator.curr;
      const curr = interpolator.curr;
      const a = interpolator.getAlpha();
      const players = {};
      ROLES.forEach((r) => {
        players[r] = {
          ...curr.players[r],
          x: lerp(prev.players[r].x, curr.players[r].x, a),
          y: lerp(prev.players[r].y, curr.players[r].y, a),
        };
      });
      ds = { ...curr, players };
    }

    g.fillStyle = '#060a14';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(34,211,238,0.08)';
    for (let x = 40; x < W; x += 40) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    }
    for (let y = 40; y < H; y += 40) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    }

    if (ds) {
      ds.meteors.forEach((m) => {
        g.fillStyle = '#f97316';
        g.shadowColor = '#fb7185';
        g.shadowBlur = 10;
        g.beginPath();
        g.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        g.fill();
        g.shadowBlur = 0;
        g.fillStyle = '#fde68a';
        g.beginPath();
        g.arc(m.x - m.r * 0.25, m.y - m.r * 0.25, m.r * 0.35, 0, Math.PI * 2);
        g.fill();
      });

      ROLES.forEach((r) => {
        const p = ds.players[r];
        if (!p.alive) return;
        drawPlayerDisc(
          g,
          p.x,
          p.y,
          PR,
          COLORS[r],
          ctx.getPlayerName(r),
          r === ctx.myRole,
          p.invuln > 0 ? '#34d399' : null,
          p.invuln > 0 ? 0.65 : 1
        );
      });

      const myP = ds.players[ctx.myRole];
      if (controls && myP) {
        controls.setActionCooldown(
          myP.dashCd / 2.6,
          myP.dashCd > 0 ? `회피 ${myP.dashCd.toFixed(1)}s` : '🛡 무적 회피'
        );
      }

      const aliveNames = ROLES.filter((r) => ds.players[r].alive)
        .map((r) => ctx.getPlayerName(r))
        .join(', ');
      ui.statusBar.textContent = `생존 ${ds.elapsed.toFixed(1)}초 / ${MAX_TIME}초 · 남은 인원: ${aliveNames || '없음'}`;
    }
  }

  return {
    id: 'p3_meteor',
    name: '3인 운석 피하기',
    icon: '☄️',
    players: 3,
    category: 'realtime',
    categoryLabel: '실시간·아케이드',
    duration: '35초',
    description: '사방에서 쏟아지는 운석 폭풍 속에서 3명이 동시에 생존 경쟁! 무적 회피 대시를 아껴 쓰며 마지막까지 살아남으세요.',
    controls: 'WASD/방향키 또는 조이스틱 · Space/무적 회피',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      inputs = { host: { x: 0, y: 0 }, guest: { x: 0, y: 0 }, guest2: { x: 0, y: 0 } };
      state = {
        elapsed: 0,
        spawnAcc: 0,
        meteors: [],
        players: {
          host: { x: W * 0.32, y: H * 0.55, alive: true, dashCd: 0, invuln: 1.2, survived: 0 },
          guest: { x: W * 0.5, y: H * 0.38, alive: true, dashCd: 0, invuln: 1.2, survived: 0 },
          guest2: { x: W * 0.68, y: H * 0.55, alive: true, dashCd: 0, invuln: 1.2, survived: 0 },
        },
      };
      interpolator = new SnapshotInterpolator(50);
      ui = createArenaDom(ctx.container, W, H, '운석 폭풍 시작!');
      controls = createArcadeControls({
        container: ui.wrap,
        mode: 'joystick',
        actionLabel: '🛡 무적 회피',
        onAction: () => {
          if (ended) return;
          if (ctx.myRole === 'host') triggerDash('host');
          else ctx.sendEvent('p3_meteor:dash', {}, { reliable: false });
        },
      });
    },
    start() {
      lastTs = performance.now();
      const loop = (now) => {
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;
        inputs[ctx.myRole] = controls.getVector();
        if (ctx.myRole === 'host') stepHost(dt);
        renderFrame();
        if (!ended) rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p3_meteor:state', state, { reliable: false });
        else ctx.sendEvent('p3_meteor:input', inputs[ctx.myRole], { reliable: false });
      }, 50);
    },
    render() {
      renderFrame();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_meteor:input' && ctx.myRole === 'host') {
        inputs[ev.role] = { x: clamp(ev.payload?.x || 0, -1, 1), y: clamp(ev.payload?.y || 0, -1, 1) };
      } else if (ev.type === 'p3_meteor:dash' && ctx.myRole === 'host') {
        triggerDash(ev.role);
      } else if (ev.type === 'p3_meteor:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        interpolator.push(ev.payload);
      } else if (ev.type === 'p3_meteor:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      controls?.destroy();
    },
  };
}

// ============================================================================
// 3. 네온 코인 쟁탈전 (p3_coinrush)
// ============================================================================
function createP3CoinRush() {
  const W = 520;
  const H = 400;
  const PR = 16;
  const DURATION = 30;

  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interpolator = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function spawnItem() {
    const roll = Math.random();
    const kind = roll < 0.18 ? 'star' : roll < 0.34 ? 'bomb' : 'coin';
    return {
      x: 34 + Math.random() * (W - 68),
      y: 34 + Math.random() * (H - 68),
      kind,
      r: kind === 'star' ? 13 : kind === 'bomb' ? 14 : 10,
      ttl: 9,
    };
  }

  function triggerDash(role) {
    const p = state?.players?.[role];
    if (!p || p.dashCd > 0) return;
    p.boost = 0.38;
    p.dashCd = 2.0;
    ctx.sound.playPaddle();
  }

  function stepHost(dt) {
    if (ended) return;
    state.timeLeft = Math.max(0, state.timeLeft - dt);
    state.spawnAcc += dt;
    if (state.spawnAcc >= 0.65 && state.items.length < 13) {
      state.spawnAcc = 0;
      state.items.push(spawnItem());
    }

    ROLES.forEach((r) => {
      const p = state.players[r];
      const inp = inputs[r] || { x: 0, y: 0 };
      const spd = p.boost > 0 ? 390 : 230;
      p.x = clamp(p.x + inp.x * spd * dt, PR, W - PR);
      p.y = clamp(p.y + inp.y * spd * dt, PR, H - PR);
      p.boost = Math.max(0, p.boost - dt);
      p.dashCd = Math.max(0, p.dashCd - dt);
    });

    for (let i = state.items.length - 1; i >= 0; i -= 1) {
      const it = state.items[i];
      it.ttl -= dt;
      if (it.ttl <= 0) {
        state.items.splice(i, 1);
        continue;
      }
      for (const r of ROLES) {
        const p = state.players[r];
        if (Math.hypot(p.x - it.x, p.y - it.y) < PR + it.r) {
          if (it.kind === 'coin') {
            state.scores[r] += 1;
            ctx.sound.playTick();
          } else if (it.kind === 'star') {
            state.scores[r] += 3;
            ctx.sound.playScore();
          } else {
            state.scores[r] = Math.max(0, state.scores[r] - 2);
            ctx.sound.playError();
          }
          state.items.splice(i, 1);
          break;
        }
      }
    }

    if (state.timeLeft <= 0) {
      ended = true;
      const winner = findWinnerByMap(state.scores);
      const summary = ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}점`).join(' · ');
      const res = {
        winner,
        scores: { ...state.scores },
        reason: winner === 'draw' ? `공동 1등 무승부! (${summary})` : `${ctx.getPlayerName(winner)} 코인왕 등극! (${summary})`,
      };
      ctx.sendEvent('p3_coinrush:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function renderFrame() {
    if (!ui) return;
    const g = ui.g;
    let ds = state;
    if (ctx.myRole !== 'host' && interpolator.curr) {
      const prev = interpolator.prev || interpolator.curr;
      const curr = interpolator.curr;
      const a = interpolator.getAlpha();
      const players = {};
      ROLES.forEach((r) => {
        players[r] = {
          ...curr.players[r],
          x: lerp(prev.players[r].x, curr.players[r].x, a),
          y: lerp(prev.players[r].y, curr.players[r].y, a),
        };
      });
      ds = { ...curr, players };
    }

    g.fillStyle = '#080e1d';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,0.06)';
    g.strokeRect(10, 10, W - 20, H - 20);

    if (ds) {
      ds.items.forEach((it) => {
        g.save();
        if (it.kind === 'coin') {
          g.fillStyle = '#fbbf24';
          g.beginPath(); g.arc(it.x, it.y, it.r, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#78350f';
          g.font = '700 10px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText('+1', it.x, it.y);
        } else if (it.kind === 'star') {
          g.fillStyle = '#34d399';
          g.shadowColor = '#34d399'; g.shadowBlur = 12;
          g.beginPath(); g.arc(it.x, it.y, it.r, 0, Math.PI * 2); g.fill();
          g.shadowBlur = 0;
          g.fillStyle = '#064e3b';
          g.font = '800 11px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText('★3', it.x, it.y);
        } else {
          g.fillStyle = '#ef4444';
          g.beginPath(); g.arc(it.x, it.y, it.r, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#ffffff';
          g.font = '800 11px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText('💣', it.x, it.y);
        }
        g.restore();
      });

      ROLES.forEach((r) => {
        const p = ds.players[r];
        drawPlayerDisc(
          g,
          p.x,
          p.y,
          PR,
          COLORS[r],
          ctx.getPlayerName(r),
          r === ctx.myRole,
          p.boost > 0 ? '#ffffff' : null
        );
      });

      const myP = ds.players[ctx.myRole];
      if (controls && myP) {
        controls.setActionCooldown(
          myP.dashCd / 2,
          myP.dashCd > 0 ? `부스터 ${myP.dashCd.toFixed(1)}s` : '🚀 부스터'
        );
      }

      ui.statusBar.textContent =
        `⏱ ${ds.timeLeft.toFixed(1)}초 · ` +
        ROLES.map((r) => `${ctx.getPlayerName(r)} ${ds.scores[r]}점`).join(' · ');
    }
  }

  return {
    id: 'p3_coinrush',
    name: '네온 코인 쟁탈전',
    icon: '🪙',
    players: 3,
    category: 'realtime',
    categoryLabel: '실시간·아케이드',
    duration: '30초',
    description: '30초 동안 코인(+1)과 에메랄드 별(+3)을 싹쓸이하되 폭탄(-2)은 피하세요! 부스터로 상대보다 먼저 낚아채면 우승!',
    controls: 'WASD/방향키 또는 조이스틱 · Space/부스터',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      inputs = { host: { x: 0, y: 0 }, guest: { x: 0, y: 0 }, guest2: { x: 0, y: 0 } };
      state = {
        timeLeft: DURATION,
        spawnAcc: 0,
        items: [spawnItem(), spawnItem(), spawnItem(), spawnItem()],
        scores: { host: 0, guest: 0, guest2: 0 },
        players: {
          host: { x: 110, y: H / 2, boost: 0, dashCd: 0 },
          guest: { x: W / 2, y: 95, boost: 0, dashCd: 0 },
          guest2: { x: W - 110, y: H / 2, boost: 0, dashCd: 0 },
        },
      };
      interpolator = new SnapshotInterpolator(50);
      ui = createArenaDom(ctx.container, W, H, '코인 쟁탈전 시작!');
      controls = createArcadeControls({
        container: ui.wrap,
        mode: 'joystick',
        actionLabel: '🚀 부스터',
        onAction: () => {
          if (ended) return;
          if (ctx.myRole === 'host') triggerDash('host');
          else ctx.sendEvent('p3_coinrush:dash', {}, { reliable: false });
        },
      });
    },
    start() {
      lastTs = performance.now();
      const loop = (now) => {
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;
        inputs[ctx.myRole] = controls.getVector();
        if (ctx.myRole === 'host') stepHost(dt);
        renderFrame();
        if (!ended) rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p3_coinrush:state', state, { reliable: false });
        else ctx.sendEvent('p3_coinrush:input', inputs[ctx.myRole], { reliable: false });
      }, 50);
    },
    render() {
      renderFrame();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_coinrush:input' && ctx.myRole === 'host') {
        inputs[ev.role] = { x: clamp(ev.payload?.x || 0, -1, 1), y: clamp(ev.payload?.y || 0, -1, 1) };
      } else if (ev.type === 'p3_coinrush:dash' && ctx.myRole === 'host') {
        triggerDash(ev.role);
      } else if (ev.type === 'p3_coinrush:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        interpolator.push(ev.payload);
      } else if (ev.type === 'p3_coinrush:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      controls?.destroy();
    },
  };
}

// ============================================================================
// 4. 왕좌 쟁탈전 (p3_kinghill)
// ============================================================================
function createP3KingHill() {
  const W = 520;
  const H = 400;
  const PR = 18;
  const HILL_R = 64;

  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interpolator = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function triggerPulse(role) {
    const p = state?.players?.[role];
    if (!p || p.dashCd > 0) return;
    p.dashCd = 2.2;
    p.fx = 0.28;
    ctx.sound.playPaddle();
    ROLES.forEach((otherRole) => {
      if (otherRole === role) return;
      const o = state.players[otherRole];
      const dx = o.x - p.x;
      const dy = o.y - p.y;
      const dist = Math.hypot(dx, dy) || 1;
      if (dist < 110) {
        o.vx += (dx / dist) * 420;
        o.vy += (dy / dist) * 420;
        ctx.sound.playBounce();
      }
    });
  }

  function stepHost(dt) {
    if (ended) return;
    state.hillTimer -= dt;
    if (state.hillTimer <= 0) {
      state.hillTimer = 7.0;
      state.hill.x = 100 + Math.random() * (W - 200);
      state.hill.y = 95 + Math.random() * (H - 190);
      ctx.sound.playTick();
    }

    ROLES.forEach((r) => {
      const p = state.players[r];
      const inp = inputs[r] || { x: 0, y: 0 };
      p.vx += inp.x * 650 * dt;
      p.vy += inp.y * 650 * dt;
      const drag = Math.pow(0.08, dt);
      p.vx *= drag;
      p.vy *= drag;
      p.x = clamp(p.x + p.vx * dt, PR, W - PR);
      p.y = clamp(p.y + p.vy * dt, PR, H - PR);
      p.dashCd = Math.max(0, p.dashCd - dt);
      p.fx = Math.max(0, p.fx - dt);

      if (Math.hypot(p.x - state.hill.x, p.y - state.hill.y) <= HILL_R) {
        state.gauge[r] = Math.min(100, state.gauge[r] + 16.5 * dt);
      }
    });

    // 밀치기 충돌
    for (let i = 0; i < ROLES.length; i += 1) {
      for (let j = i + 1; j < ROLES.length; j += 1) {
        const a = state.players[ROLES[i]];
        const b = state.players[ROLES[j]];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < PR * 2) {
          const nx = dx / dist;
          const ny = dy / dist;
          const ov = (PR * 2 - dist) * 0.5;
          a.x -= nx * ov; a.y -= ny * ov;
          b.x += nx * ov; b.y += ny * ov;
          a.vx -= nx * 130; a.vy -= ny * 130;
          b.vx += nx * 130; b.vy += ny * 130;
        }
      }
    }

    const winner = ROLES.find((r) => state.gauge[r] >= 100);
    if (winner) {
      ended = true;
      const scores = {
        host: Math.round(state.gauge.host),
        guest: Math.round(state.gauge.guest),
        guest2: Math.round(state.gauge.guest2),
      };
      const res = {
        winner,
        scores,
        reason: `${ctx.getPlayerName(winner)} 님이 왕좌 점령 100% 달성!`,
      };
      ctx.sendEvent('p3_kinghill:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function renderFrame() {
    if (!ui) return;
    const g = ui.g;
    let ds = state;
    if (ctx.myRole !== 'host' && interpolator.curr) {
      const prev = interpolator.prev || interpolator.curr;
      const curr = interpolator.curr;
      const a = interpolator.getAlpha();
      const players = {};
      ROLES.forEach((r) => {
        players[r] = {
          ...curr.players[r],
          x: lerp(prev.players[r].x, curr.players[r].x, a),
          y: lerp(prev.players[r].y, curr.players[r].y, a),
        };
      });
      ds = { ...curr, players };
    }

    g.fillStyle = '#070c18';
    g.fillRect(0, 0, W, H);

    if (ds) {
      // 왕좌 존
      const hGrad = g.createRadialGradient(ds.hill.x, ds.hill.y, 8, ds.hill.x, ds.hill.y, HILL_R);
      hGrad.addColorStop(0, 'rgba(251, 191, 36, 0.38)');
      hGrad.addColorStop(1, 'rgba(251, 191, 36, 0.06)');
      g.fillStyle = hGrad;
      g.beginPath();
      g.arc(ds.hill.x, ds.hill.y, HILL_R, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#fbbf24';
      g.lineWidth = 3;
      g.setLineDash([8, 6]);
      g.beginPath();
      g.arc(ds.hill.x, ds.hill.y, HILL_R, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);

      g.fillStyle = '#fde68a';
      g.font = '700 18px sans-serif';
      g.textAlign = 'center';
      g.fillText('👑', ds.hill.x, ds.hill.y + 6);

      ROLES.forEach((r) => {
        const p = ds.players[r];
        if (p.fx > 0) {
          g.strokeStyle = 'rgba(255,255,255,0.65)';
          g.lineWidth = 3;
          g.beginPath();
          g.arc(p.x, p.y, PR + (0.3 - p.fx) * 260, 0, Math.PI * 2);
          g.stroke();
        }
        drawPlayerDisc(g, p.x, p.y, PR, COLORS[r], ctx.getPlayerName(r), r === ctx.myRole);
      });

      const myP = ds.players[ctx.myRole];
      if (controls && myP) {
        controls.setActionCooldown(
          myP.dashCd / 2.2,
          myP.dashCd > 0 ? `충격파 ${myP.dashCd.toFixed(1)}s` : '💥 밀어내기 충격파'
        );
      }

      ui.statusBar.textContent = ROLES.map(
        (r) => `${ctx.getPlayerName(r)} ${Math.round(ds.gauge[r])}%`
      ).join(' · ');
    }
  }

  return {
    id: 'p3_kinghill',
    name: '왕좌 쟁탈전',
    icon: '👑',
    players: 3,
    category: 'realtime',
    categoryLabel: '실시간·아케이드',
    duration: '45초',
    description: '7초마다 이동하는 황금 왕좌 구역 안에 버텨 점령 게이지 100%를 먼저 채우세요! 충격파로 상대를 튕겨낼 수 있습니다.',
    controls: 'WASD/방향키 또는 조이스틱 · Space/충격파',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      inputs = { host: { x: 0, y: 0 }, guest: { x: 0, y: 0 }, guest2: { x: 0, y: 0 } };
      state = {
        hill: { x: W / 2, y: H / 2 },
        hillTimer: 7.0,
        gauge: { host: 0, guest: 0, guest2: 0 },
        players: {
          host: { x: 90, y: 90, vx: 0, vy: 0, dashCd: 0, fx: 0 },
          guest: { x: W - 90, y: 90, vx: 0, vy: 0, dashCd: 0, fx: 0 },
          guest2: { x: W / 2, y: H - 70, vx: 0, vy: 0, dashCd: 0, fx: 0 },
        },
      };
      interpolator = new SnapshotInterpolator(50);
      ui = createArenaDom(ctx.container, W, H, '왕좌 구역을 점령하세요!');
      controls = createArcadeControls({
        container: ui.wrap,
        mode: 'joystick',
        actionLabel: '💥 충격파',
        onAction: () => {
          if (ended) return;
          if (ctx.myRole === 'host') triggerPulse('host');
          else ctx.sendEvent('p3_kinghill:pulse', {}, { reliable: false });
        },
      });
    },
    start() {
      lastTs = performance.now();
      const loop = (now) => {
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;
        inputs[ctx.myRole] = controls.getVector();
        if (ctx.myRole === 'host') stepHost(dt);
        renderFrame();
        if (!ended) rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p3_kinghill:state', state, { reliable: false });
        else ctx.sendEvent('p3_kinghill:input', inputs[ctx.myRole], { reliable: false });
      }, 50);
    },
    render() {
      renderFrame();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_kinghill:input' && ctx.myRole === 'host') {
        inputs[ev.role] = { x: clamp(ev.payload?.x || 0, -1, 1), y: clamp(ev.payload?.y || 0, -1, 1) };
      } else if (ev.type === 'p3_kinghill:pulse' && ctx.myRole === 'host') {
        triggerPulse(ev.role);
      } else if (ev.type === 'p3_kinghill:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        interpolator.push(ev.payload);
      } else if (ev.type === 'p3_kinghill:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      controls?.destroy();
    },
  };
}

// ============================================================================
// 5. 3인 폭탄 술래잡기 (p3_tag)
// ============================================================================
function createP3Tag() {
  const W = 520;
  const H = 400;
  const PR = 16;
  const DURATION = 25;

  let ctx = null;
  let ui = null;
  let controls = null;
  let rafId = null;
  let netTimer = null;
  let interpolator = null;
  let inputs = {};
  let state = null;
  let ended = false;
  let lastTs = 0;

  function triggerSprint(role) {
    const p = state?.players?.[role];
    if (!p || p.dashCd > 0) return;
    p.boost = 0.42;
    p.dashCd = 2.6;
    ctx.sound.playPaddle();
  }

  function stepHost(dt) {
    if (ended) return;
    state.timeLeft = Math.max(0, state.timeLeft - dt);
    state.transferCd = Math.max(0, state.transferCd - dt);
    state.holdTime[state.it] += dt;

    ROLES.forEach((r) => {
      const p = state.players[r];
      const inp = inputs[r] || { x: 0, y: 0 };
      const base = r === state.it ? 268 : 225;
      const spd = p.boost > 0 ? base + 145 : base;
      p.x = clamp(p.x + inp.x * spd * dt, PR, W - PR);
      p.y = clamp(p.y + inp.y * spd * dt, PR, H - PR);
      p.boost = Math.max(0, p.boost - dt);
      p.dashCd = Math.max(0, p.dashCd - dt);
    });

    if (state.transferCd <= 0) {
      const holder = state.players[state.it];
      for (const r of ROLES) {
        if (r === state.it) continue;
        const target = state.players[r];
        if (Math.hypot(holder.x - target.x, holder.y - target.y) < PR * 2 + 4) {
          state.it = r;
          state.transferCd = 0.75;
          ctx.sound.playBounce();
          break;
        }
      }
    }

    if (state.timeLeft <= 0) {
      ended = true;
      // 폭탄을 들고 있지 않은 생존자 중 폭탄 보유 시간이 가장 짧은 플레이어 우승
      const safe = ROLES.filter((r) => r !== state.it);
      safe.sort((a, b) => state.holdTime[a] - state.holdTime[b]);
      const winner = Math.abs(state.holdTime[safe[0]] - state.holdTime[safe[1]]) < 0.15 ? 'draw' : safe[0];
      const scores = {
        host: Math.round((DURATION - state.holdTime.host) * 10) / 10,
        guest: Math.round((DURATION - state.holdTime.guest) * 10) / 10,
        guest2: Math.round((DURATION - state.holdTime.guest2) * 10) / 10,
      };
      const res = {
        winner,
        scores,
        reason:
          winner === 'draw'
            ? `${ctx.getPlayerName(state.it)} 폭탄 폭발! 생존자 동률 무승부`
            : `${ctx.getPlayerName(state.it)} 폭탄 폭발! 최소 보유 ${ctx.getPlayerName(winner)} 우승!`,
      };
      ctx.sendEvent('p3_tag:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function renderFrame() {
    if (!ui) return;
    const g = ui.g;
    let ds = state;
    if (ctx.myRole !== 'host' && interpolator.curr) {
      const prev = interpolator.prev || interpolator.curr;
      const curr = interpolator.curr;
      const a = interpolator.getAlpha();
      const players = {};
      ROLES.forEach((r) => {
        players[r] = {
          ...curr.players[r],
          x: lerp(prev.players[r].x, curr.players[r].x, a),
          y: lerp(prev.players[r].y, curr.players[r].y, a),
        };
      });
      ds = { ...curr, players };
    }

    g.fillStyle = '#090d1a';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(251,113,133,0.18)';
    g.lineWidth = 2;
    g.strokeRect(12, 12, W - 24, H - 24);

    if (ds) {
      ROLES.forEach((r) => {
        const p = ds.players[r];
        const isIt = ds.it === r;
        drawPlayerDisc(
          g,
          p.x,
          p.y,
          PR,
          COLORS[r],
          ctx.getPlayerName(r),
          r === ctx.myRole,
          isIt ? '#ef4444' : p.boost > 0 ? '#ffffff' : null
        );
        if (isIt) {
          g.font = '18px sans-serif';
          g.textAlign = 'center';
          g.fillText('💣', p.x, p.y - PR - 10);
        }
      });

      const myP = ds.players[ctx.myRole];
      if (controls && myP) {
        controls.setActionCooldown(
          myP.dashCd / 2.6,
          myP.dashCd > 0 ? `질주 ${myP.dashCd.toFixed(1)}s` : '💨 질주'
        );
      }

      ui.statusBar.textContent = `💣 폭발까지 ${ds.timeLeft.toFixed(1)}초 · 현재 술래: ${ctx.getPlayerName(ds.it)}`;
    }
  }

  return {
    id: 'p3_tag',
    name: '3인 폭탄 술래잡기',
    icon: '🔥',
    players: 3,
    category: 'realtime',
    categoryLabel: '실시간·아케이드',
    duration: '25초',
    description: '25초 동안 폭탄을 떠넘기며 도망치세요! 술래는 이동 속도가 빠르며, 종료 시 폭탄을 피하고 보유 시간이 가장 적은 사람이 우승합니다.',
    controls: 'WASD/방향키 또는 조이스틱 · Space/질주',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      inputs = { host: { x: 0, y: 0 }, guest: { x: 0, y: 0 }, guest2: { x: 0, y: 0 } };
      state = {
        timeLeft: DURATION,
        it: ROLES[Math.floor(Math.random() * 3)],
        transferCd: 1.0,
        holdTime: { host: 0, guest: 0, guest2: 0 },
        players: {
          host: { x: 110, y: 120, boost: 0, dashCd: 0 },
          guest: { x: W - 110, y: 120, boost: 0, dashCd: 0 },
          guest2: { x: W / 2, y: H - 90, boost: 0, dashCd: 0 },
        },
      };
      interpolator = new SnapshotInterpolator(50);
      ui = createArenaDom(ctx.container, W, H, '폭탄 술래잡기 시작!');
      controls = createArcadeControls({
        container: ui.wrap,
        mode: 'joystick',
        actionLabel: '💨 질주',
        onAction: () => {
          if (ended) return;
          if (ctx.myRole === 'host') triggerSprint('host');
          else ctx.sendEvent('p3_tag:sprint', {}, { reliable: false });
        },
      });
    },
    start() {
      lastTs = performance.now();
      const loop = (now) => {
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;
        inputs[ctx.myRole] = controls.getVector();
        if (ctx.myRole === 'host') stepHost(dt);
        renderFrame();
        if (!ended) rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
      netTimer = setInterval(() => {
        if (ended) return;
        if (ctx.myRole === 'host') ctx.sendEvent('p3_tag:state', state, { reliable: false });
        else ctx.sendEvent('p3_tag:input', inputs[ctx.myRole], { reliable: false });
      }, 50);
    },
    render() {
      renderFrame();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_tag:input' && ctx.myRole === 'host') {
        inputs[ev.role] = { x: clamp(ev.payload?.x || 0, -1, 1), y: clamp(ev.payload?.y || 0, -1, 1) };
      } else if (ev.type === 'p3_tag:sprint' && ctx.myRole === 'host') {
        triggerSprint(ev.role);
      } else if (ev.type === 'p3_tag:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        interpolator.push(ev.payload);
      } else if (ev.type === 'p3_tag:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (netTimer) clearInterval(netTimer);
      controls?.destroy();
    },
  };
}

registerGame(createP3Sumo());
registerGame(createP3Meteor());
registerGame(createP3CoinRush());
registerGame(createP3KingHill());
registerGame(createP3Tag());
