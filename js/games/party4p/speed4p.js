/**
 * 4인 전용 반응·스피드·파티 게임 11종 + 3인 확장 스피드 게임 3종 (총 14종)
 * - 4P: p4_whack, p4_taprace, p4_redlight, p4_reaction, p4_mathsprint, p4_colortap,
 *       p4_typing, p4_stopwatch, p4_rhythm, p4_pattern, p4_highlow
 * - 3P: p3_rhythm, p3_pattern, p3_colorhunt
 */
import { registerGame } from '../registry.js';

const ALL_ROLES = ['host', 'guest', 'guest2', 'guest3'];

function rolesFor(cap) {
  return ALL_ROLES.slice(0, cap);
}

function zeroScores(roles) {
  const m = {};
  roles.forEach((r) => { m[r] = 0; });
  return m;
}

function findWinner(map, roles, lowerIsBetter = false) {
  let best = lowerIsBetter ? Infinity : -Infinity;
  roles.forEach((r) => {
    const v = map[r];
    if (typeof v !== 'number') return;
    if (lowerIsBetter ? v < best : v > best) best = v;
  });
  const top = roles.filter((r) => map[r] === best);
  return top.length === 1 ? top[0] : 'draw';
}

function scoreSummary(ctx, roles, map, unit = '점') {
  return roles.map((r) => `${ctx.getPlayerName(r)} ${map[r] ?? 0}${unit}`).join(' · ');
}

// ============================================================================
// 1. 4인 두더지 잡기 (p4_whack)
// ============================================================================
function createWhackParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const DURATION = 28;
  const HOLES = 9;
  const EVT = `p${cap}_whack`;

  let ctx = null;
  let statusEl = null;
  let cells = [];
  let state = null;
  let tickTimer = null;
  let spawnTimer = null;
  let ended = false;

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `남은 시간 ${state.timeLeft}초 · ${scoreSummary(ctx, ROLES, state.scores)}`;
    cells.forEach((btn, idx) => {
      const m = state.holes[idx];
      btn.className = 'mole-hole';
      if (m) {
        btn.classList.add('is-up');
        if (m.type === 'gold') btn.classList.add('is-gold');
        if (m.type === 'bomb') btn.classList.add('is-bomb');
        btn.textContent = m.type === 'gold' ? '👑' : m.type === 'bomb' ? '💣' : '🐹';
      } else {
        btn.textContent = '';
      }
    });
  }

  function finishHost() {
    if (ended) return;
    ended = true;
    clearInterval(tickTimer);
    clearInterval(spawnTimer);
    const winner = findWinner(state.scores, ROLES);
    const res = {
      winner,
      scores: { ...state.scores },
      reason: winner === 'draw' ? '동점 무승부!' : `${ctx.getPlayerName(winner)} 님이 두더지 왕!`,
    };
    ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
    ctx.finish(res);
  }

  function handleHit(role, idx) {
    if (ended || !ROLES.includes(role)) return;
    const m = state.holes[idx];
    if (!m) return;
    state.holes[idx] = null;
    if (m.type === 'bomb') {
      state.scores[role] = Math.max(0, state.scores[role] - 2);
      ctx.sound.playError();
    } else {
      state.scores[role] += m.type === 'gold' ? 3 : 1;
      ctx.sound.playScore();
    }
    ctx.sendEvent(`${EVT}:state`, state, { reliable: false });
    renderUI();
  }

  return {
    init(context) {
      ctx = context;
      state = { timeLeft: DURATION, scores: zeroScores(ROLES), holes: Array(HOLES).fill(null) };
      ended = false;

      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';

      const grid = document.createElement('div');
      grid.className = 'mole-grid';
      cells = [];
      for (let i = 0; i < HOLES; i += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mole-hole';
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          if (ended || !state.holes[i]) return;
          if (ctx.myRole === 'host') {
            handleHit('host', i);
          } else {
            ctx.sendEvent(`${EVT}:hit`, { role: ctx.myRole, idx: i }, { reliable: false });
          }
        });
        grid.appendChild(btn);
        cells.push(btn);
      }

      wrap.append(statusEl, grid);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() {
      if (ctx.myRole !== 'host') return;
      spawnTimer = setInterval(() => {
        if (ended) return;
        const now = Date.now();
        for (let i = 0; i < HOLES; i += 1) {
          if (state.holes[i] && state.holes[i].exp <= now) state.holes[i] = null;
        }
        const empty = [];
        for (let i = 0; i < HOLES; i += 1) if (!state.holes[i]) empty.push(i);
        if (empty.length > 0) {
          const pick = empty[Math.floor(Math.random() * empty.length)];
          const roll = Math.random();
          const type = roll < 0.16 ? 'gold' : roll < 0.3 ? 'bomb' : 'normal';
          state.holes[pick] = { type, exp: now + 1150 };
        }
        ctx.sendEvent(`${EVT}:state`, state, { reliable: false });
        renderUI();
      }, 360);

      tickTimer = setInterval(() => {
        if (ended) return;
        state.timeLeft -= 1;
        if (state.timeLeft <= 0) {
          state.timeLeft = 0;
          finishHost();
          return;
        }
        ctx.sendEvent(`${EVT}:state`, state, { reliable: false });
        renderUI();
      }, 1000);
    },

    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:hit` && ctx.myRole === 'host') {
        handleHit(payload.role, payload.idx);
      } else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        ctx.finish(payload);
      }
    },

    destroy() {
      clearInterval(tickTimer);
      clearInterval(spawnTimer);
    },
  };
}

// ============================================================================
// 2. 4인 광클 100m 질주 (p4_taprace)
// ============================================================================
function createTapRaceParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const GOAL = 55;
  const EVT = `p${cap}_taprace`;

  let ctx = null;
  let statusEl = null;
  let bars = {};
  let tapBtn = null;
  let keyHandler = null;
  let progress = zeroScores(ROLES);
  let ended = false;

  function renderUI() {
    if (!statusEl) return;
    statusEl.textContent = `목표 ${GOAL}회 연타! · ${scoreSummary(ctx, ROLES, progress, 'm')}`;
    ROLES.forEach((r) => {
      const b = bars[r];
      if (!b) return;
      const pct = Math.min(100, (progress[r] / GOAL) * 100);
      b.fill.style.width = `${pct}%`;
      b.val.textContent = `${progress[r]} / ${GOAL}`;
    });
  }

  function addTap(role) {
    if (ended || !ROLES.includes(role)) return;
    progress[role] += 1;
    ctx.sendEvent(`${EVT}:state`, progress, { reliable: false });
    renderUI();
    if (progress[role] >= GOAL) {
      ended = true;
      ctx.sound.playScore();
      const res = {
        winner: role,
        scores: { ...progress },
        reason: `${ctx.getPlayerName(role)} 님이 ${GOAL}m 결승선 1등 돌파!`,
      };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
    }
  }

  function triggerMyTap() {
    if (ended) return;
    ctx.sound.playClick();
    if (ctx.myRole === 'host') addTap('host');
    else ctx.sendEvent(`${EVT}:tap`, { role: ctx.myRole }, { reliable: false });
  }

  return {
    init(context) {
      ctx = context;
      progress = zeroScores(ROLES);
      ended = false;
      bars = {};

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';

      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';

      const trackList = document.createElement('div');
      trackList.className = 'party-race-tracks';
      ROLES.forEach((r) => {
        const row = document.createElement('div');
        row.className = 'party-race-row';
        const head = document.createElement('div');
        head.className = 'party-race-head';
        const name = document.createElement('span');
        name.className = `party-role-tag is-${r}`;
        name.textContent = ctx.getPlayerName(r) + (r === ctx.myRole ? ' (나)' : '');
        const val = document.createElement('span');
        val.className = 'party-race-val';
        head.append(name, val);

        const bar = document.createElement('div');
        bar.className = 'party-race-bar';
        const fill = document.createElement('div');
        fill.className = `party-race-fill is-${r}`;
        bar.appendChild(fill);
        row.append(head, bar);
        trackList.appendChild(row);
        bars[r] = { fill, val };
      });

      tapBtn = document.createElement('button');
      tapBtn.type = 'button';
      tapBtn.className = 'btn-primary party-big-tap';
      tapBtn.textContent = '🏃 빠르게 연타! (Space / 터치)';
      tapBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        triggerMyTap();
      });

      keyHandler = (e) => {
        const tag = (e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          triggerMyTap();
        }
      };
      window.addEventListener('keydown', keyHandler);

      wrap.append(statusEl, trackList, tapBtn);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() {},
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:tap` && ctx.myRole === 'host') {
        addTap(payload.role);
      } else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        progress = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        ctx.finish(payload);
      }
    },

    destroy() {
      if (keyHandler) window.removeEventListener('keydown', keyHandler);
    },
  };
}

// ============================================================================
// 3. 4인 무궁화 꽃이 피었습니다 (p4_redlight)
// ============================================================================
function createRedLightParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const GOAL = 100;
  const EVT = `p${cap}_redlight`;

  let ctx = null;
  let statusEl = null;
  let lightEl = null;
  let bars = {};
  let holdBtn = null;
  let keyDown = null;
  let keyUp = null;
  let blurHandler = null;
  let moving = {};
  let state = null;
  let loopTimer = null;
  let switchTimer = null;
  let ended = false;

  function renderUI() {
    if (!statusEl || !state) return;
    const isGreen = state.light === 'green';
    const isWarn = state.light === 'warn';
    lightEl.className = `party-light-banner ${isGreen ? 'is-go' : isWarn ? 'is-warn' : 'is-stop'}`;
    lightEl.textContent = isGreen
      ? '🟢 무궁화 꽃이 피었습니다... (누르고 전진!)'
      : isWarn
        ? '🟡 곧 돌아봅니다! 손 떼세요!'
        : '🔴 멈춰! 움직이면 출발선으로 복귀!';
    statusEl.textContent = scoreSummary(ctx, ROLES, state.pos, '%');
    ROLES.forEach((r) => {
      const b = bars[r];
      if (!b) return;
      b.fill.style.width = `${Math.min(100, Math.round(state.pos[r]))}%`;
      b.val.textContent = `${Math.round(state.pos[r])}%${state.caught[r] ? ' 💥적발!' : ''}`;
    });
  }

  function scheduleLightHost() {
    if (ended) return;
    if (state.light === 'green') {
      switchTimer = setTimeout(() => {
        if (ended) return;
        state.light = 'warn';
        ctx.sendEvent(`${EVT}:state`, state, { reliable: false });
        renderUI();
        switchTimer = setTimeout(() => {
          if (ended) return;
          state.light = 'red';
          ctx.sound.playTick();
          ctx.sendEvent(`${EVT}:state`, state, { reliable: false });
          renderUI();
          scheduleLightHost();
        }, 550);
      }, 1500 + Math.random() * 1600);
    } else {
      switchTimer = setTimeout(() => {
        if (ended) return;
        state.light = 'green';
        ROLES.forEach((r) => { state.caught[r] = false; });
        ctx.sendEvent(`${EVT}:state`, state, { reliable: false });
        renderUI();
        scheduleLightHost();
      }, 1100 + Math.random() * 900);
    }
  }

  function setMyMoving(active) {
    if (ended) return;
    if (ctx.myRole === 'host') {
      moving.host = active;
    } else {
      ctx.sendEvent(`${EVT}:move`, { role: ctx.myRole, active }, { reliable: false });
    }
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      moving = {};
      ROLES.forEach((r) => { moving[r] = false; });
      state = { light: 'green', pos: zeroScores(ROLES), caught: {} };
      bars = {};

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      lightEl = document.createElement('div');
      lightEl.className = 'party-light-banner is-go';

      const tracks = document.createElement('div');
      tracks.className = 'party-race-tracks';
      ROLES.forEach((r) => {
        const row = document.createElement('div');
        row.className = 'party-race-row';
        const head = document.createElement('div');
        head.className = 'party-race-head';
        const nm = document.createElement('span');
        nm.className = `party-role-tag is-${r}`;
        nm.textContent = ctx.getPlayerName(r) + (r === ctx.myRole ? ' (나)' : '');
        const val = document.createElement('span');
        val.className = 'party-race-val';
        head.append(nm, val);
        const bar = document.createElement('div');
        bar.className = 'party-race-bar';
        const fill = document.createElement('div');
        fill.className = `party-race-fill is-${r}`;
        bar.appendChild(fill);
        row.append(head, bar);
        tracks.appendChild(row);
        bars[r] = { fill, val };
      });

      holdBtn = document.createElement('button');
      holdBtn.type = 'button';
      holdBtn.className = 'btn-primary party-big-tap';
      holdBtn.textContent = '꾹 눌러서 전진 (Space 누르기)';
      holdBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); setMyMoving(true); });
      holdBtn.addEventListener('pointerup', () => setMyMoving(false));
      holdBtn.addEventListener('pointerleave', () => setMyMoving(false));
      holdBtn.addEventListener('pointercancel', () => setMyMoving(false));

      keyDown = (e) => {
        const tag = (e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          setMyMoving(true);
        }
      };
      keyUp = (e) => { if (e.code === 'Space') setMyMoving(false); };
      blurHandler = () => setMyMoving(false);
      window.addEventListener('keydown', keyDown);
      window.addEventListener('keyup', keyUp);
      window.addEventListener('blur', blurHandler);

      wrap.append(statusEl, lightEl, tracks, holdBtn);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() {
      if (ctx.myRole !== 'host') return;
      scheduleLightHost();
      loopTimer = setInterval(() => {
        if (ended) return;
        let winner = null;
        ROLES.forEach((r) => {
          if (!moving[r]) return;
          if (state.light === 'red') {
            state.pos[r] = Math.max(0, state.pos[r] - 28);
            state.caught[r] = true;
            moving[r] = false;
            ctx.sound.playError();
          } else {
            state.pos[r] = Math.min(GOAL, state.pos[r] + 2.7);
            if (state.pos[r] >= GOAL && !winner) winner = r;
          }
        });
        ctx.sendEvent(`${EVT}:state`, state, { reliable: false });
        renderUI();
        if (winner) {
          ended = true;
          clearInterval(loopTimer);
          clearTimeout(switchTimer);
          const scores = {};
          ROLES.forEach((r) => { scores[r] = Math.round(state.pos[r]); });
          const res = {
            winner,
            scores,
            reason: `${ctx.getPlayerName(winner)} 님이 무궁화 꽃 결승선 1등 도착!`,
          };
          ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
          ctx.finish(res);
        }
      }, 90);
    },

    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:move` && ctx.myRole === 'host') {
        moving[payload.role] = Boolean(payload.active);
      } else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        ctx.finish(payload);
      }
    },

    destroy() {
      clearInterval(loopTimer);
      clearTimeout(switchTimer);
      if (keyDown) window.removeEventListener('keydown', keyDown);
      if (keyUp) window.removeEventListener('keyup', keyUp);
      if (blurHandler) window.removeEventListener('blur', blurHandler);
    },
  };
}

// ============================================================================
// 4. 4인 초록불 반응속도 (p4_reaction)
// ============================================================================
function createReactionParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const EVT = `p${cap}_react`;

  let ctx = null;
  let padEl = null;
  let statusEl = null;
  let goTimer = null;
  let settleTimer = null;
  let keyHandler = null;
  let phase = 'wait';
  let goAt = 0;
  let results = {};
  let ended = false;

  function renderUI() {
    if (!padEl || !statusEl) return;
    const myRes = results[ctx.myRole];
    if (myRes?.foul) {
      padEl.className = 'reaction-pad is-foul';
      padEl.textContent = '❌ 너무 일찍 눌렀습니다! (반칙 탈락)';
    } else if (myRes && typeof myRes.ms === 'number') {
      padEl.className = 'reaction-pad is-done';
      padEl.textContent = `⚡ ${myRes.ms}ms 기록 완료! 다른 플레이어 대기 중...`;
    } else if (phase === 'go') {
      padEl.className = 'reaction-pad is-go';
      padEl.textContent = '🟢 지금 터치! (Space)';
    } else {
      padEl.className = 'reaction-pad is-wait';
      padEl.textContent = '🔴 빨간불... 초록불이 켜지면 즉시 터치!';
    }
    statusEl.textContent = ROLES.map((r) => {
      const res = results[r];
      return `${ctx.getPlayerName(r)}: ${!res ? '대기' : res.foul ? '반칙' : `${res.ms}ms`}`;
    }).join(' · ');
  }

  function finalizeHost() {
    if (ended) return;
    ended = true;
    clearTimeout(settleTimer);
    const valid = ROLES.filter((r) => results[r] && !results[r].foul);
    if (valid.length === 0) {
      const res = { winner: 'draw', scores: zeroScores(ROLES), reason: '전원 반칙 또는 미입력 무승부!' };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
      return;
    }
    valid.sort((a, b) => results[a].ms - results[b].ms);
    const winner = valid[0];
    const scores = {};
    ROLES.forEach((r) => {
      scores[r] = results[r] && !results[r].foul ? results[r].ms : 9999;
    });
    const res = {
      winner,
      scores,
      reason: `${ctx.getPlayerName(winner)} 님이 ${results[winner].ms}ms로 가장 빨랐습니다!`,
    };
    ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
    ctx.finish(res);
  }

  function checkHostFinish() {
    if (ended || ctx.myRole !== 'host') return;
    const notFouled = ROLES.filter((r) => !results[r]?.foul);
    const fouledCnt = ROLES.filter((r) => results[r]?.foul).length;
    if (notFouled.length === 1 && fouledCnt === ROLES.length - 1) {
      ended = true;
      const winner = notFouled[0];
      const scores = zeroScores(ROLES);
      scores[winner] = 1;
      const res = { winner, scores, reason: `다른 참가자 전원 반칙! ${ctx.getPlayerName(winner)} 부전승!` };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
      return;
    }
    const allSubmitted = ROLES.every((r) => Boolean(results[r]));
    const anyValid = ROLES.some((r) => results[r] && !results[r].foul);
    if (allSubmitted) finalizeHost();
    else if (anyValid && !settleTimer) settleTimer = setTimeout(finalizeHost, 1250);
  }

  function press() {
    if (ended || results[ctx.myRole]) return;
    const res = phase !== 'go' ? { foul: true } : { foul: false, ms: Math.max(40, Math.round(performance.now() - goAt)) };
    results[ctx.myRole] = res;
    if (res.foul) ctx.sound.playError();
    else ctx.sound.playScore();
    if (ctx.myRole === 'host') {
      ctx.sendEvent(`${EVT}:res`, { role: 'host', res });
      checkHostFinish();
    } else {
      ctx.sendEvent(`${EVT}:res`, { role: ctx.myRole, res });
    }
    renderUI();
  }

  return {
    init(context) {
      ctx = context;
      phase = 'wait';
      results = {};
      ended = false;
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      padEl = document.createElement('button');
      padEl.type = 'button';
      padEl.className = 'reaction-pad is-wait';
      padEl.addEventListener('pointerdown', (e) => { e.preventDefault(); press(); });
      keyHandler = (e) => {
        const tag = (e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          press();
        }
      };
      window.addEventListener('keydown', keyHandler);
      wrap.append(statusEl, padEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() {
      if (ctx.myRole !== 'host') return;
      goTimer = setTimeout(() => {
        if (ended) return;
        phase = 'go';
        goAt = performance.now();
        ctx.sendEvent(`${EVT}:go`, {}, { reliable: true });
        renderUI();
      }, 1700 + Math.random() * 2600);
    },

    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:go`) {
        phase = 'go';
        goAt = performance.now();
        renderUI();
      } else if (type === `${EVT}:res`) {
        results[payload.role] = payload.res;
        renderUI();
        if (ctx.myRole === 'host') checkHostFinish();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        ctx.finish(payload);
      }
    },

    destroy() {
      clearTimeout(goTimer);
      clearTimeout(settleTimer);
      if (keyHandler) window.removeEventListener('keydown', keyHandler);
    },
  };
}

// ============================================================================
// 5. 4인 암산 스피드 (p4_mathsprint)
// ============================================================================
function createMathParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const TARGET = 6;
  const EVT = `p${cap}_math`;

  let ctx = null;
  let statusEl = null;
  let questionEl = null;
  let optBtns = [];
  let state = null;
  let lockedUntil = 0;
  let ended = false;

  function makeProblem() {
    const ops = ['+', '-', '×'];
    const op = ops[Math.floor(Math.random() * ops.length)];
    let a; let b; let ans;
    if (op === '+') { a = 12 + Math.floor(Math.random() * 48); b = 9 + Math.floor(Math.random() * 39); ans = a + b; }
    else if (op === '-') { a = 35 + Math.floor(Math.random() * 55); b = 8 + Math.floor(Math.random() * 29); ans = a - b; }
    else { a = 4 + Math.floor(Math.random() * 9); b = 3 + Math.floor(Math.random() * 9); ans = a * b; }
    const set = new Set([ans]);
    while (set.size < 4) {
      const delta = (Math.floor(Math.random() * 9) + 1) * (Math.random() < 0.5 ? 1 : -1);
      if (ans + delta > 0) set.add(ans + delta);
    }
    const choices = Array.from(set).sort(() => Math.random() - 0.5);
    return { text: `${a} ${op} ${b} = ?`, answer: ans, choices, qid: Math.random().toString(36).slice(2, 7) };
  }

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `먼저 ${TARGET}문제! · ${scoreSummary(ctx, ROLES, state.scores)}`;
    questionEl.textContent = state.problem.text;
    optBtns.forEach((btn, i) => {
      btn.textContent = String(state.problem.choices[i]);
      btn.disabled = ended;
    });
  }

  function submitHost(role, val, qid) {
    if (ended || qid !== state.problem.qid) return;
    if (val === state.problem.answer) {
      state.scores[role] += 1;
      ctx.sound.playScore();
      if (state.scores[role] >= TARGET) {
        ended = true;
        const res = {
          winner: role,
          scores: { ...state.scores },
          reason: `${ctx.getPlayerName(role)} 님이 ${TARGET}문제 선점 우승!`,
        };
        ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
        ctx.finish(res);
        return;
      }
      state.problem = makeProblem();
      ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
      renderUI();
    }
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      lockedUntil = 0;
      state = { scores: zeroScores(ROLES), problem: makeProblem() };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      questionEl = document.createElement('div');
      questionEl.className = 'party-big-prompt';

      const grid = document.createElement('div');
      grid.className = 'party-choice-grid';
      optBtns = [];
      for (let i = 0; i < 4; i += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'party-choice-btn';
        btn.addEventListener('click', () => {
          if (ended || Date.now() < lockedUntil) return;
          const val = state.problem.choices[i];
          if (val !== state.problem.answer) {
            lockedUntil = Date.now() + 550;
            ctx.sound.playError();
            return;
          }
          if (ctx.myRole === 'host') submitHost('host', val, state.problem.qid);
          else ctx.sendEvent(`${EVT}:ans`, { role: ctx.myRole, val, qid: state.problem.qid });
        });
        grid.appendChild(btn);
        optBtns.push(btn);
      }

      wrap.append(statusEl, questionEl, grid);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() {
      if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:ans` && ctx.myRole === 'host') {
        submitHost(payload.role, payload.val, payload.qid);
      } else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        ctx.finish(payload);
      }
    },

    destroy() {},
  };
}

// ============================================================================
// 6. 4인 / 3인 색깔 착시·헌트 (p4_colortap, p3_colorhunt)
// ============================================================================
function createColorStroopParty(cap = 4, customEvt = null) {
  const ROLES = rolesFor(cap);
  const TARGET = 6;
  const EVT = customEvt || `p${cap}_color`;
  const PALETTE = [
    { name: '빨강', hex: '#FF3B30' },
    { name: '파랑', hex: '#0071E3' },
    { name: '초록', hex: '#30B357' },
    { name: '노랑', hex: '#FF9500' },
  ];

  let ctx = null;
  let statusEl = null;
  let promptEl = null;
  let btns = [];
  let state = null;
  let lockedUntil = 0;
  let ended = false;

  function makeQ() {
    const wordIdx = Math.floor(Math.random() * PALETTE.length);
    const inkIdx = Math.floor(Math.random() * PALETTE.length);
    return { wordIdx, inkIdx, qid: Math.random().toString(36).slice(2, 7) };
  }

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `글자 색깔(잉크색)을 누르세요! 먼저 ${TARGET}점 · ${scoreSummary(ctx, ROLES, state.scores)}`;
    promptEl.textContent = PALETTE[state.q.wordIdx].name;
    promptEl.style.color = PALETTE[state.q.inkIdx].hex;
  }

  function submitHost(role, idx, qid) {
    if (ended || qid !== state.q.qid) return;
    if (idx === state.q.inkIdx) {
      state.scores[role] += 1;
      ctx.sound.playScore();
      if (state.scores[role] >= TARGET) {
        ended = true;
        const res = {
          winner: role,
          scores: { ...state.scores },
          reason: `${ctx.getPlayerName(role)} 님이 색깔 착시 ${TARGET}점 우승!`,
        };
        ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
        ctx.finish(res);
        return;
      }
      state.q = makeQ();
      ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
      renderUI();
    }
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      lockedUntil = 0;
      state = { scores: zeroScores(ROLES), q: makeQ() };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      promptEl = document.createElement('div');
      promptEl.className = 'party-big-prompt';

      const grid = document.createElement('div');
      grid.className = 'party-choice-grid';
      btns = PALETTE.map((c, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'party-choice-btn';
        b.textContent = c.name;
        b.addEventListener('click', () => {
          if (ended || Date.now() < lockedUntil) return;
          if (idx !== state.q.inkIdx) {
            lockedUntil = Date.now() + 550;
            ctx.sound.playError();
            return;
          }
          if (ctx.myRole === 'host') submitHost('host', idx, state.q.qid);
          else ctx.sendEvent(`${EVT}:ans`, { role: ctx.myRole, idx, qid: state.q.qid });
        });
        grid.appendChild(b);
        return b;
      });

      wrap.append(statusEl, promptEl, grid);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:ans` && ctx.myRole === 'host') submitHost(payload.role, payload.idx, payload.qid);
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') { state = payload; renderUI(); }
      else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() {},
  };
}

// ============================================================================
// 7. 4인 타자 레이스 (p4_typing)
// ============================================================================
function createTypingParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const TARGET = 5;
  const EVT = `p${cap}_typing`;
  const WORDS = [
    '애플스튜디오', '아레나챔피언', '번개같은손놀림', '에어하키승부',
    '오목정통대결', '우승트로피', '최강스피드', '무지개빛하늘',
    '네온불빛거리', '초고속타자왕', '행운의네잎클로버', '우주정거장탐험',
    '시원한아이스티', '짜릿한역전승', '팀워크최고야',
  ];

  let ctx = null;
  let statusEl = null;
  let wordEl = null;
  let inputEl = null;
  let state = null;
  let ended = false;

  function pickWord() {
    return WORDS[Math.floor(Math.random() * WORDS.length)];
  }

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `먼저 ${TARGET}문장 완성! · ${scoreSummary(ctx, ROLES, state.scores)}`;
    wordEl.textContent = state.word;
  }

  function submitHost(role, wordId) {
    if (ended || wordId !== state.wordId) return;
    state.scores[role] += 1;
    ctx.sound.playScore();
    if (state.scores[role] >= TARGET) {
      ended = true;
      const res = {
        winner: role,
        scores: { ...state.scores },
        reason: `${ctx.getPlayerName(role)} 님이 타자 레이스 우승!`,
      };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
      return;
    }
    state.word = pickWord();
    state.wordId += 1;
    ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    if (inputEl) inputEl.value = '';
    renderUI();
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      state = { scores: zeroScores(ROLES), word: pickWord(), wordId: 1 };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      wordEl = document.createElement('div');
      wordEl.className = 'party-big-prompt';

      inputEl = document.createElement('input');
      inputEl.type = 'text';
      inputEl.className = 'text-input party-typing-input';
      inputEl.placeholder = '제시어를 정확히 입력하고 Enter!';
      inputEl.autocomplete = 'off';
      inputEl.addEventListener('input', () => {
        if (ended) return;
        if (inputEl.value.trim() === state.word) {
          const wid = state.wordId;
          inputEl.value = '';
          if (ctx.myRole === 'host') submitHost('host', wid);
          else ctx.sendEvent(`${EVT}:done`, { role: ctx.myRole, wordId: wid });
        }
      });

      wrap.append(statusEl, wordEl, inputEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
      setTimeout(() => inputEl?.focus(), 60);
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:done` && ctx.myRole === 'host') submitHost(payload.role, payload.wordId);
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        state = payload;
        if (inputEl) inputEl.value = '';
        renderUI();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        ctx.finish(payload);
      }
    },
    destroy() {},
  };
}

// ============================================================================
// 8. 4인 7.77초 블라인드 스톱워치 (p4_stopwatch)
// ============================================================================
function createStopwatchParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const TARGET = 7.77;
  const EVT = `p${cap}_stopw`;

  let ctx = null;
  let statusEl = null;
  let clockEl = null;
  let btnEl = null;
  let startAt = 0;
  let rafId = null;
  let myStopped = false;
  let picks = {};
  let ended = false;

  function renderUI() {
    if (!statusEl) return;
    statusEl.textContent = ROLES.map((r) => {
      const v = picks[r];
      return `${ctx.getPlayerName(r)}: ${typeof v === 'number' ? (ended ? `${v.toFixed(2)}초` : '멈춤✓') : '진행중'}`;
    }).join(' · ');
  }

  function checkHostFinish() {
    if (ended || ctx.myRole !== 'host') return;
    if (!ROLES.every((r) => typeof picks[r] === 'number')) return;
    ended = true;
    const diffs = {};
    ROLES.forEach((r) => { diffs[r] = Math.round(Math.abs(picks[r] - TARGET) * 100); });
    const winner = findWinner(diffs, ROLES, true);
    const res = {
      winner,
      scores: diffs,
      reason:
        winner === 'draw'
          ? '소수점까지 완벽 동점!'
          : `${ctx.getPlayerName(winner)} 님이 ${picks[winner].toFixed(2)}초 (오차 ${(diffs[winner] / 100).toFixed(2)}초) 우승!`,
    };
    ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
    ctx.finish(res);
  }

  function loop() {
    if (ended || myStopped) return;
    const sec = (performance.now() - startAt) / 1000;
    clockEl.textContent = sec < 2.4 ? `${sec.toFixed(2)}s` : '?.??s';
    rafId = requestAnimationFrame(loop);
  }

  return {
    init(context) {
      ctx = context;
      myStopped = false;
      picks = {};
      ended = false;
      startAt = performance.now();

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      clockEl = document.createElement('div');
      clockEl.className = 'party-big-prompt is-mono';
      clockEl.textContent = '0.00s';

      btnEl = document.createElement('button');
      btnEl.type = 'button';
      btnEl.className = 'btn-primary party-big-tap';
      btnEl.textContent = '⏱️ 7.77초에 맞춰 STOP!';
      btnEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (ended || myStopped) return;
        myStopped = true;
        cancelAnimationFrame(rafId);
        const val = Number(((performance.now() - startAt) / 1000).toFixed(2));
        clockEl.textContent = `내 기록: ${val.toFixed(2)}s`;
        btnEl.disabled = true;
        ctx.sound.playScore();
        picks[ctx.myRole] = val;
        ctx.sendEvent(`${EVT}:stop`, { role: ctx.myRole, val }, { reliable: true });
        renderUI();
        checkHostFinish();
      });

      wrap.append(statusEl, clockEl, btnEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() {
      startAt = performance.now();
      rafId = requestAnimationFrame(loop);
    },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:stop`) {
        picks[payload.role] = payload.val;
        renderUI();
        checkHostFinish();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        cancelAnimationFrame(rafId);
        renderUI();
        ctx.finish(payload);
      }
    },

    destroy() {
      cancelAnimationFrame(rafId);
    },
  };
}

// ============================================================================
// 9. 4인 / 3인 리듬 타이밍 배틀 (p4_rhythm, p3_rhythm)
// ============================================================================
function createRhythmParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const ROUNDS = 7;
  const EVT = `p${cap}_rhythm`;

  let ctx = null;
  let statusEl = null;
  let barFill = null;
  let tapBtn = null;
  let keyHandler = null;
  let rafId = null;
  let round = 1;
  let scores = zeroScores(ROLES);
  let pos = 0;
  let dir = 1;
  let speed = 1.45;
  let myTapped = false;
  let roundSubmitted = {};
  let ended = false;
  let lastTs = 0;

  function renderUI() {
    if (!statusEl) return;
    statusEl.textContent = `비트 ${round}/${ROUNDS} · 중앙(50%)에 맞춰 탭! · ${scoreSummary(ctx, ROLES, scores)}`;
  }

  function nextRoundHost() {
    if (ended) return;
    if (round >= ROUNDS) {
      ended = true;
      const winner = findWinner(scores, ROLES);
      const res = {
        winner,
        scores: { ...scores },
        reason: winner === 'draw' ? '리듬 동점 무승부!' : `${ctx.getPlayerName(winner)} 님이 최고의 리듬 마스터!`,
      };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
      return;
    }
    round += 1;
    speed = 1.35 + round * 0.16;
    roundSubmitted = {};
    myTapped = false;
    pos = 0;
    dir = 1;
    if (tapBtn) tapBtn.disabled = false;
    ctx.sendEvent(`${EVT}:next`, { round, speed, scores }, { reliable: true });
    renderUI();
  }

  function submitTap() {
    if (ended || myTapped) return;
    myTapped = true;
    if (tapBtn) tapBtn.disabled = true;
    const err = Math.abs(pos - 0.5);
    const pts = err < 0.05 ? 3 : err < 0.12 ? 2 : err < 0.22 ? 1 : 0;
    if (pts >= 2) ctx.sound.playScore();
    else ctx.sound.playTick();

    if (ctx.myRole === 'host') {
      scores.host += pts;
      roundSubmitted.host = true;
      renderUI();
      if (ROLES.every((r) => roundSubmitted[r])) setTimeout(nextRoundHost, 650);
    } else {
      ctx.sendEvent(`${EVT}:tap`, { role: ctx.myRole, pts, round }, { reliable: true });
    }
  }

  function loop(ts) {
    if (ended) return;
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    if (!myTapped) {
      pos += dir * speed * dt;
      if (pos >= 1) { pos = 1; dir = -1; }
      if (pos <= 0) { pos = 0; dir = 1; }
      if (barFill) barFill.style.left = `${(pos * 100).toFixed(1)}%`;
    }
    rafId = requestAnimationFrame(loop);
  }

  return {
    init(context) {
      ctx = context;
      round = 1;
      scores = zeroScores(ROLES);
      pos = 0;
      dir = 1;
      speed = 1.45;
      myTapped = false;
      roundSubmitted = {};
      ended = false;
      lastTs = 0;

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';

      const meter = document.createElement('div');
      meter.className = 'party-rhythm-track';
      const zone = document.createElement('div');
      zone.className = 'party-rhythm-zone';
      barFill = document.createElement('div');
      barFill.className = 'party-rhythm-cursor';
      meter.append(zone, barFill);

      tapBtn = document.createElement('button');
      tapBtn.type = 'button';
      tapBtn.className = 'btn-primary party-big-tap';
      tapBtn.textContent = '🎵 정확히 중앙에서 HIT! (Space)';
      tapBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); submitTap(); });

      keyHandler = (e) => {
        const tag = (e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          submitTap();
        }
      };
      window.addEventListener('keydown', keyHandler);

      wrap.append(statusEl, meter, tapBtn);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { rafId = requestAnimationFrame(loop); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:tap` && ctx.myRole === 'host' && payload.round === round) {
        if (!roundSubmitted[payload.role]) {
          roundSubmitted[payload.role] = true;
          scores[payload.role] += payload.pts;
          renderUI();
          if (ROLES.every((r) => roundSubmitted[r])) setTimeout(nextRoundHost, 650);
        }
      } else if (type === `${EVT}:next` && ctx.myRole !== 'host') {
        round = payload.round;
        speed = payload.speed;
        scores = payload.scores;
        myTapped = false;
        pos = 0;
        dir = 1;
        if (tapBtn) tapBtn.disabled = false;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        cancelAnimationFrame(rafId);
        ctx.finish(payload);
      }
    },

    destroy() {
      cancelAnimationFrame(rafId);
      if (keyHandler) window.removeEventListener('keydown', keyHandler);
    },
  };
}

// ============================================================================
// 10. 4인 / 3인 패턴 기억 배틀 (p4_pattern, p3_pattern)
// ============================================================================
function createPatternParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const TARGET = 5;
  const EVT = `p${cap}_pattern`;
  const SYMBOLS = ['🔵', '🔴', '🟡', '🟢'];

  let ctx = null;
  let statusEl = null;
  let displayEl = null;
  let btns = [];
  let state = null;
  let myStep = 0;
  let showing = false;
  let showTimers = [];
  let ended = false;

  function makeSeq(len) {
    return Array.from({ length: len }, () => Math.floor(Math.random() * 4));
  }

  function clearTimers() {
    showTimers.forEach((t) => clearTimeout(t));
    showTimers = [];
  }

  function playSequence() {
    clearTimers();
    showing = true;
    myStep = 0;
    btns.forEach((b) => { b.disabled = true; });
    displayEl.textContent = '순서를 기억하세요...';
    state.seq.forEach((symIdx, i) => {
      showTimers.push(setTimeout(() => {
        displayEl.textContent = `${i + 1}번째: ${SYMBOLS[symIdx]}`;
        ctx.sound.playTick();
      }, 450 + i * 520));
    });
    showTimers.push(setTimeout(() => {
      showing = false;
      displayEl.textContent = `지금 순서대로 ${state.seq.length}개를 누르세요!`;
      btns.forEach((b) => { b.disabled = false; });
    }, 550 + state.seq.length * 520));
  }

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `먼저 ${TARGET}점! · ${scoreSummary(ctx, ROLES, state.scores)}`;
  }

  function completeHost(role, rid) {
    if (ended || rid !== state.rid) return;
    state.scores[role] += 1;
    ctx.sound.playScore();
    if (state.scores[role] >= TARGET) {
      ended = true;
      const res = {
        winner: role,
        scores: { ...state.scores },
        reason: `${ctx.getPlayerName(role)} 님이 패턴 기억력 ${TARGET}점 우승!`,
      };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
      return;
    }
    state.rid += 1;
    state.seq = makeSeq(Math.min(6, 3 + Math.floor(state.rid / 2)));
    ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    renderUI();
    playSequence();
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      state = { scores: zeroScores(ROLES), seq: makeSeq(3), rid: 1 };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      displayEl = document.createElement('div');
      displayEl.className = 'party-big-prompt';

      const grid = document.createElement('div');
      grid.className = 'party-choice-grid';
      btns = SYMBOLS.map((sym, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'party-choice-btn';
        b.textContent = sym;
        b.addEventListener('click', () => {
          if (ended || showing) return;
          if (state.seq[myStep] === idx) {
            myStep += 1;
            ctx.sound.playClick();
            displayEl.textContent = `진행 ${myStep} / ${state.seq.length}`;
            if (myStep >= state.seq.length) {
              btns.forEach((x) => { x.disabled = true; });
              if (ctx.myRole === 'host') completeHost('host', state.rid);
              else ctx.sendEvent(`${EVT}:ok`, { role: ctx.myRole, rid: state.rid }, { reliable: true });
            }
          } else {
            myStep = 0;
            ctx.sound.playError();
            displayEl.textContent = '틀렸습니다! 처음부터 다시 누르세요.';
          }
        });
        grid.appendChild(b);
        return b;
      });

      wrap.append(statusEl, displayEl, grid);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() {
      if (ctx.myRole === 'host') {
        ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
        playSequence();
      }
    },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:ok` && ctx.myRole === 'host') completeHost(payload.role, payload.rid);
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        state = payload;
        renderUI();
        playSequence();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        clearTimers();
        ctx.finish(payload);
      }
    },
    destroy() { clearTimers(); },
  };
}

// ============================================================================
// 11. 4인 하이로우 숫자 예측 (p4_highlow)
// ============================================================================
function createHighLowParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const ROUNDS = 7;
  const EVT = `p${cap}_highlow`;

  let ctx = null;
  let statusEl = null;
  let cardEl = null;
  let infoEl = null;
  let hiBtn = null;
  let loBtn = null;
  let state = null;
  let myPick = null;
  let picks = {};
  let nextTimer = null;
  let ended = false;

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `라운드 ${state.round}/${ROUNDS} · ${scoreSummary(ctx, ROLES, state.scores)}`;
    cardEl.textContent = String(state.current);
    const locked = state.phase === 'reveal' || Boolean(myPick) || ended;
    hiBtn.disabled = locked;
    loBtn.disabled = locked;
    infoEl.textContent =
      state.phase === 'reveal'
        ? state.revealText
        : myPick
          ? `선택: ${myPick === 'hi' ? '▲ 높다(UP)' : '▼ 낮다(DOWN)'} · 다른 참가자 대기 중`
          : '다음 카드(1~13)가 현재 숫자보다 높을까 낮을까?';
  }

  function resolveHost() {
    if (ended || Object.keys(picks).length < ROLES.length) return;
    let nextNum = 1 + Math.floor(Math.random() * 13);
    while (nextNum === state.current) nextNum = 1 + Math.floor(Math.random() * 13);
    const ans = nextNum > state.current ? 'hi' : 'lo';
    const winners = [];
    ROLES.forEach((r) => {
      if (picks[r] === ans) {
        state.scores[r] += 1;
        winners.push(ctx.getPlayerName(r));
      }
    });
    state.phase = 'reveal';
    state.revealText = `다음 숫자: ${nextNum} (${ans === 'hi' ? '▲ UP' : '▼ DOWN'}) → 정답: ${winners.length ? winners.join(', ') : '없음'}`;
    state.current = nextNum;
    ctx.sound.playScore();
    ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    renderUI();

    nextTimer = setTimeout(() => {
      if (ended) return;
      if (state.round >= ROUNDS) {
        ended = true;
        const winner = findWinner(state.scores, ROLES);
        const res = {
          winner,
          scores: { ...state.scores },
          reason: winner === 'draw' ? '하이로우 동점 무승부!' : `${ctx.getPlayerName(winner)} 님이 최고의 예측가!`,
        };
        ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
        ctx.finish(res);
        return;
      }
      state.round += 1;
      state.phase = 'pick';
      picks = {};
      myPick = null;
      ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
      renderUI();
    }, 1350);
  }

  function choose(dir) {
    if (ended || myPick || state.phase !== 'pick') return;
    myPick = dir;
    ctx.sound.playClick();
    if (ctx.myRole === 'host') {
      picks.host = dir;
      renderUI();
      resolveHost();
    } else {
      ctx.sendEvent(`${EVT}:pick`, { role: ctx.myRole, dir }, { reliable: true });
      renderUI();
    }
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      myPick = null;
      picks = {};
      state = { round: 1, current: 7, scores: zeroScores(ROLES), phase: 'pick', revealText: '' };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      cardEl = document.createElement('div');
      cardEl.className = 'party-big-prompt is-mono';
      infoEl = document.createElement('div');
      infoEl.className = 'party-info-line';

      const row = document.createElement('div');
      row.className = 'party-choice-grid';
      hiBtn = document.createElement('button');
      hiBtn.type = 'button';
      hiBtn.className = 'party-choice-btn';
      hiBtn.textContent = '▲ 더 높다 (UP)';
      hiBtn.addEventListener('click', () => choose('hi'));

      loBtn = document.createElement('button');
      loBtn.type = 'button';
      loBtn.className = 'party-choice-btn';
      loBtn.textContent = '▼ 더 낮다 (DOWN)';
      loBtn.addEventListener('click', () => choose('lo'));

      row.append(hiBtn, loBtn);
      wrap.append(statusEl, cardEl, infoEl, row);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:pick` && ctx.myRole === 'host') {
        picks[payload.role] = payload.dir;
        resolveHost();
      } else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        if (payload.phase === 'pick' && state.phase !== 'pick') myPick = null;
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) {
        ended = true;
        ctx.finish(payload);
      }
    },

    destroy() { clearTimeout(nextTimer); },
  };
}

// ============================================================================
// 레지스트리 등록 (4P 11종 + 3P 확장 3종 = 총 14종)
// ============================================================================

registerGame({
  id: 'p4_whack', players: 4, name: '4인 두더지 잡기', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '30초', icon: '🐹', playable: true,
  description: '황금 두더지 +3점, 일반 +1점, 폭탄 -2점! 4명이 동시에 9개 구멍을 선점합니다.',
  controls: '구멍 터치 / 클릭', create: () => createWhackParty(4),
});

registerGame({
  id: 'p4_taprace', players: 4, name: '4인 100m 광클 질주', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '20초', icon: '🏃', playable: true,
  description: '4개 레인에서 펼쳐지는 초스피드 연타 대결! 가장 먼저 55회 돌파하면 우승합니다.',
  controls: '화면 연타 / Space 연타', create: () => createTapRaceParty(4),
});

registerGame({
  id: 'p4_redlight', players: 4, name: '4인 무궁화 꽃이 피었습니다', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '40초', icon: '🚦', playable: true,
  description: '초록불에 전진하고 빨간불에 멈추세요! 걸리면 출발선 방향으로 밀려납니다.',
  controls: '버튼 길게 누르기 / Space', create: () => createRedLightParty(4),
});

registerGame({
  id: 'p4_reaction', players: 4, name: '4인 초록불 반응속도', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '15초', icon: '⚡', playable: true,
  description: '빨간불이 초록불로 바뀌는 순간 가장 빠른 ms를 기록한 플레이어가 승리합니다.',
  controls: '화면 터치 / Space', create: () => createReactionParty(4),
});

registerGame({
  id: 'p4_mathsprint', players: 4, name: '4인 암산 스피드', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '45초', icon: '🧮', playable: true,
  description: '사칙연산 문제를 가장 먼저 맞히는 플레이어에게 +1점! 먼저 6점을 모으면 승리합니다.',
  controls: '4지선다 버튼 터치 / 클릭', create: () => createMathParty(4),
});

registerGame({
  id: 'p4_colortap', players: 4, name: '4인 색깔 착시 퀴즈', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '40초', icon: '🎨', playable: true,
  description: '단어에 속지 말고 글자의 실제 색깔을 가장 빠르게 누르세요! 먼저 6점 선점 승부.',
  controls: '색깔 버튼 터치 / 클릭', create: () => createColorStroopParty(4, 'p4_colortap'),
});

registerGame({
  id: 'p4_typing', players: 4, name: '4인 타자 레이스', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '45초', icon: '⌨️', playable: true,
  description: '제시된 한글 문장을 가장 빠르게 정확히 입력하면 +1점! 먼저 5문장 완성 시 우승.',
  controls: '키보드 / 모바일 자판 입력', create: () => createTypingParty(4),
});

registerGame({
  id: 'p4_stopwatch', players: 4, name: '4인 7.77초 스톱워치', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '15초', icon: '⏱️', playable: true,
  description: '2.4초 뒤 숫자가 숨겨집니다! 머릿속으로 세어 7.77초에 가장 가깝게 멈추세요.',
  controls: 'STOP 버튼 터치 / 클릭', create: () => createStopwatchParty(4),
});

registerGame({
  id: 'p4_rhythm', players: 4, name: '4인 리듬 타이밍 배틀', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '35초', icon: '🎵', playable: true,
  description: '좌우로 오가는 커서가 정중앙 골든존을 지나는 순간 탭! 7라운드 최고 점수 승부.',
  controls: 'HIT 버튼 / Space', create: () => createRhythmParty(4),
});

registerGame({
  id: 'p4_pattern', players: 4, name: '4인 패턴 기억 배틀', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '50초', icon: '🧩', playable: true,
  description: '깜빡이는 색깔 순서를 기억해 가장 먼저 정확히 입력하면 +1점! 먼저 5점 우승.',
  controls: '색깔 버튼 순서대로 터치', create: () => createPatternParty(4),
});

registerGame({
  id: 'p4_highlow', players: 4, name: '4인 하이로우 예측', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '40초', icon: '🃏', playable: true,
  description: '다음 숫자 카드가 지금보다 높을지(UP) 낮을지(DOWN) 7라운드 동안 맞히는 직감 승부!',
  controls: 'UP / DOWN 버튼 선택', create: () => createHighLowParty(4),
});

// 3인 확장 스피드 3종
registerGame({
  id: 'p3_rhythm', players: 3, name: '3인 리듬 타이밍 배틀', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '35초', icon: '🎵', playable: true,
  description: '움직이는 커서가 정중앙 골든존을 지나는 순간을 노려라! 3인 7라운드 타이밍 대결.',
  controls: 'HIT 버튼 / Space', create: () => createRhythmParty(3),
});

registerGame({
  id: 'p3_pattern', players: 3, name: '3인 패턴 기억 배틀', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '50초', icon: '🧩', playable: true,
  description: '제시된 색깔 시퀀스를 기억하고 3명 중 가장 먼저 완벽히 입력해 5점을 선점하세요.',
  controls: '색깔 버튼 순서대로 터치', create: () => createPatternParty(3),
});

registerGame({
  id: 'p3_colorhunt', players: 3, name: '3인 색깔 스피드 헌트', category: 'reaction', categoryLabel: '반응·스피드',
  duration: '40초', icon: '🌈', playable: true,
  description: '글자 내용이 아닌 실제 글자 색상을 3명 중 가장 빠르게 찾아 누르는 두뇌 스피드전!',
  controls: '색깔 버튼 터치 / 클릭', create: () => createColorStroopParty(3, 'p3_colorhunt'),
});
