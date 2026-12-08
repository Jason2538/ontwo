/**
 * 4인 전용 턴제·심리·보드·파티 게임 11종 + 3인 확장 턴제·심리 게임 5종 (총 16종)
 * - 4P: p4_bombpass, p4_bidwar, p4_numberpick, p4_minority, p4_memory, p4_bingo,
 *       p4_dicebattle, p4_highcard, p4_treasure, p4_liar, p4_quadconnect
 * - 3P: p3_bingo, p3_dicebattle, p3_highcard, p3_treasure, p3_liar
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

function findWinner(map, roles) {
  let best = -Infinity;
  roles.forEach((r) => { if ((map[r] ?? -Infinity) > best) best = map[r]; });
  const top = roles.filter((r) => map[r] === best);
  return top.length === 1 ? top[0] : 'draw';
}

function scoreSummary(ctx, roles, map, unit = '점') {
  return roles.map((r) => `${ctx.getPlayerName(r)} ${map[r] ?? 0}${unit}`).join(' · ');
}

// ============================================================================
// 1. 4인 폭탄 돌리기 서바이벌 (p4_bombpass)
// ============================================================================
function createBombPass4P() {
  const ROLES = rolesFor(4);
  const EVT = 'p4_bomb';
  let ctx = null;
  let statusEl = null;
  let bombEl = null;
  let btnRow = null;
  let state = null;
  let tickTimer = null;
  let ended = false;

  function aliveRoles() {
    return ROLES.filter((r) => state.alive[r]);
  }

  function renderUI() {
    if (!statusEl || !state) return;
    const alive = aliveRoles();
    statusEl.textContent = `생존 ${alive.length}명 · 폭탄 보유: ${ctx.getPlayerName(state.holder)}`;
    const iHold = state.holder === ctx.myRole && state.alive[ctx.myRole];
    bombEl.textContent = iHold ? '💣 내 손에 폭탄! 빨리 넘기세요!' : `💣 ${ctx.getPlayerName(state.holder)} 님이 폭탄 보유 중...`;
    bombEl.className = `party-light-banner ${iHold ? 'is-stop' : 'is-warn'}`;

    btnRow.innerHTML = '';
    alive.forEach((r) => {
      if (r === ctx.myRole) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'party-choice-btn';
      b.disabled = !iHold || ended;
      b.textContent = `👉 ${ctx.getPlayerName(r)} 에게 토스!`;
      b.addEventListener('click', () => {
        if (!iHold || ended) return;
        ctx.sound.playClick();
        if (ctx.myRole === 'host') passHost('host', r);
        else ctx.sendEvent(`${EVT}:pass`, { from: ctx.myRole, to: r });
      });
      btnRow.appendChild(b);
    });
  }

  function passHost(from, to) {
    if (ended || state.holder !== from || !state.alive[to]) return;
    state.holder = to;
    ctx.sendEvent(`${EVT}:state`, state);
    renderUI();
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      const alive = {};
      ROLES.forEach((r) => { alive[r] = true; });
      state = { alive, holder: ROLES[Math.floor(Math.random() * 4)], fuse: 5 + Math.floor(Math.random() * 6), rank: {} };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      bombEl = document.createElement('div');
      bombEl.className = 'party-light-banner is-warn';
      btnRow = document.createElement('div');
      btnRow.className = 'party-choice-grid';

      wrap.append(statusEl, bombEl, btnRow);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() {
      if (ctx.myRole !== 'host') return;
      ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
      tickTimer = setInterval(() => {
        if (ended) return;
        state.fuse -= 1;
        if (state.fuse <= 0) {
          ctx.sound.playError();
          state.alive[state.holder] = false;
          const left = aliveRoles();
          if (left.length <= 1) {
            ended = true;
            clearInterval(tickTimer);
            const winner = left[0] || 'draw';
            const scores = zeroScores(ROLES);
            if (winner !== 'draw') scores[winner] = 1;
            const res = {
              winner,
              scores,
              reason: winner === 'draw' ? '동시 폭발 무승부!' : `${ctx.getPlayerName(winner)} 님이 최후의 생존자!`,
            };
            ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
            ctx.finish(res);
            return;
          }
          state.holder = left[Math.floor(Math.random() * left.length)];
          state.fuse = 4 + Math.floor(Math.random() * 6);
          ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
          renderUI();
        }
      }, 1000);
    },

    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:pass` && ctx.myRole === 'host') passHost(payload.from, payload.to);
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') { state = payload; renderUI(); }
      else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() { clearInterval(tickTimer); },
  };
}

// ============================================================================
// 2. 4인 보석 경매 심리전 (p4_bidwar)
// ============================================================================
function createBidWar4P() {
  const ROLES = rolesFor(4);
  const ROUNDS = 5;
  const EVT = 'p4_bid';
  let ctx = null;
  let statusEl = null;
  let infoEl = null;
  let controlsEl = null;
  let state = null;
  let bids = {};
  let myBid = null;
  let nextTimer = null;
  let ended = false;

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `라운드 ${state.round}/${ROUNDS} · 보석 가치 ${state.gem}점 · 보유 코인 ${state.coins[ctx.myRole]} · ${scoreSummary(ctx, ROLES, state.scores)}`;
    infoEl.textContent =
      state.phase === 'reveal'
        ? state.revealText
        : myBid !== null
          ? `${myBid}코인 입찰 완료 · 다른 참가자 대기 중...`
          : `이번 보석(${state.gem}점)에 몇 코인을 입찰할까요? (최고 단독 입찰자 획득)`;

    controlsEl.innerHTML = '';
    const myCoins = state.coins[ctx.myRole];
    const presets = [0, 1, 2, 3, 5, Math.min(8, myCoins), myCoins]
      .filter((v, i, arr) => v >= 0 && v <= myCoins && arr.indexOf(v) === i);

    presets.forEach((amt) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'party-choice-btn';
      b.disabled = ended || state.phase !== 'bid' || myBid !== null;
      b.textContent = `${amt} 코인`;
      b.addEventListener('click', () => {
        if (myBid !== null || ended) return;
        myBid = amt;
        ctx.sound.playClick();
        if (ctx.myRole === 'host') {
          bids.host = amt;
          renderUI();
          resolveHost();
        } else {
          ctx.sendEvent(`${EVT}:bid`, { role: ctx.myRole, amt }, { reliable: true });
          renderUI();
        }
      });
      controlsEl.appendChild(b);
    });
  }

  function resolveHost() {
    if (ended || Object.keys(bids).length < 4) return;
    let best = -1;
    ROLES.forEach((r) => {
      const b = Math.min(state.coins[r], Math.max(0, bids[r] || 0));
      state.coins[r] -= b;
      bids[r] = b;
      if (b > best) best = b;
    });
    const top = ROLES.filter((r) => bids[r] === best);
    const detail = ROLES.map((r) => `${ctx.getPlayerName(r)} ${bids[r]}`).join(' · ');
    if (top.length === 1 && best > 0) {
      state.scores[top[0]] += state.gem;
      state.revealText = `입찰(${detail}) → ${ctx.getPlayerName(top[0])} 님이 +${state.gem}점 낙찰!`;
    } else {
      state.revealText = `입찰(${detail}) → 공동 최고가 유찰!`;
    }
    state.phase = 'reveal';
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
          reason: winner === 'draw' ? '경매 동점 무승부!' : `${ctx.getPlayerName(winner)} 님이 최고의 경매왕!`,
        };
        ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
        ctx.finish(res);
        return;
      }
      state.round += 1;
      state.gem = 2 + Math.floor(Math.random() * 5);
      state.phase = 'bid';
      bids = {};
      myBid = null;
      ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
      renderUI();
    }, 1500);
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      bids = {};
      myBid = null;
      const coins = {};
      ROLES.forEach((r) => { coins[r] = 15; });
      state = { round: 1, gem: 3, coins, scores: zeroScores(ROLES), phase: 'bid', revealText: '' };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      infoEl = document.createElement('div');
      infoEl.className = 'party-info-line';
      controlsEl = document.createElement('div');
      controlsEl.className = 'party-choice-grid';

      wrap.append(statusEl, infoEl, controlsEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:bid` && ctx.myRole === 'host') { bids[payload.role] = payload.amt; resolveHost(); }
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        if (payload.phase === 'bid' && state.phase !== 'bid') myBid = null;
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() { clearTimeout(nextTimer); },
  };
}

// ============================================================================
// 3. 4인 유일한 최소 숫자 (p4_numberpick)
// ============================================================================
function createNumberPick4P() {
  const ROLES = rolesFor(4);
  const ROUNDS = 5;
  const EVT = 'p4_numpick';
  let ctx = null;
  let statusEl = null;
  let infoEl = null;
  let gridEl = null;
  let state = null;
  let picks = {};
  let myPick = null;
  let nextTimer = null;
  let ended = false;

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `라운드 ${state.round}/${ROUNDS} · ${scoreSummary(ctx, ROLES, state.scores)}`;
    infoEl.textContent =
      state.phase === 'reveal'
        ? state.revealText
        : myPick
          ? `숫자 ${myPick} 선택 완료 · 다른 플레이어 대기 중...`
          : '1~6 중 겹치지 않는 가장 작은 숫자를 고르면 +1점!';
    gridEl.querySelectorAll('button').forEach((b) => {
      b.disabled = ended || state.phase !== 'pick' || Boolean(myPick);
    });
  }

  function resolveHost() {
    if (ended || Object.keys(picks).length < 4) return;
    const freq = {};
    ROLES.forEach((r) => { freq[picks[r]] = (freq[picks[r]] || 0) + 1; });
    const uniqueNums = Object.keys(freq).map(Number).filter((n) => freq[n] === 1).sort((a, b) => a - b);
    const detail = ROLES.map((r) => `${ctx.getPlayerName(r)}(${picks[r]})`).join(' · ');
    if (uniqueNums.length > 0) {
      const winNum = uniqueNums[0];
      const wRole = ROLES.find((r) => picks[r] === winNum);
      state.scores[wRole] += 1;
      state.revealText = `${detail} → 유일 최소 ${winNum}! ${ctx.getPlayerName(wRole)} +1점!`;
    } else {
      state.revealText = `${detail} → 모두 겹침! 점수 없음`;
    }
    state.phase = 'reveal';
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
          reason: winner === 'draw' ? '동점 무승부!' : `${ctx.getPlayerName(winner)} 님이 숫자 심리전 우승!`,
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
    }, 1500);
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      picks = {};
      myPick = null;
      state = { round: 1, scores: zeroScores(ROLES), phase: 'pick', revealText: '' };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      infoEl = document.createElement('div');
      infoEl.className = 'party-info-line';
      gridEl = document.createElement('div');
      gridEl.className = 'party-choice-grid is-six';
      for (let n = 1; n <= 6; n += 1) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'party-choice-btn';
        b.textContent = String(n);
        b.addEventListener('click', () => {
          if (myPick || ended) return;
          myPick = n;
          ctx.sound.playClick();
          if (ctx.myRole === 'host') { picks.host = n; renderUI(); resolveHost(); }
          else { ctx.sendEvent(`${EVT}:pick`, { role: ctx.myRole, n }, { reliable: true }); renderUI(); }
        });
        gridEl.appendChild(b);
      }

      wrap.append(statusEl, infoEl, gridEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:pick` && ctx.myRole === 'host') { picks[payload.role] = payload.n; resolveHost(); }
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        if (payload.phase === 'pick' && state.phase !== 'pick') myPick = null;
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() { clearTimeout(nextTimer); },
  };
}

// ============================================================================
// 4. 4인 소수결 심리전 (p4_minority)
// ============================================================================
function createMinority4P() {
  const ROLES = rolesFor(4);
  const ROUNDS = 6;
  const EVT = 'p4_min';
  let ctx = null;
  let statusEl = null;
  let infoEl = null;
  let btnA = null;
  let btnB = null;
  let state = null;
  let picks = {};
  let myPick = null;
  let nextTimer = null;
  let ended = false;

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `라운드 ${state.round}/${ROUNDS} · ${scoreSummary(ctx, ROLES, state.scores)}`;
    infoEl.textContent =
      state.phase === 'reveal'
        ? state.revealText
        : myPick
          ? `${myPick === 'A' ? '☀️ 해' : '🌙 달'} 선택 완료 · 대기 중...`
          : '4명 중 1:3으로 혼자 소수파가 되면 +2점!';
    btnA.disabled = btnB.disabled = ended || state.phase !== 'pick' || Boolean(myPick);
  }

  function resolveHost() {
    if (ended || Object.keys(picks).length < 4) return;
    const as = ROLES.filter((r) => picks[r] === 'A');
    const bs = ROLES.filter((r) => picks[r] === 'B');
    const detail = ROLES.map((r) => `${ctx.getPlayerName(r)} ${picks[r] === 'A' ? '☀️' : '🌙'}`).join(' · ');
    if (as.length === 1) {
      state.scores[as[0]] += 2;
      state.revealText = `${detail} → 단독 소수파 ${ctx.getPlayerName(as[0])} +2점!`;
    } else if (bs.length === 1) {
      state.scores[bs[0]] += 2;
      state.revealText = `${detail} → 단독 소수파 ${ctx.getPlayerName(bs[0])} +2점!`;
    } else {
      state.revealText = `${detail} → 동률 또는 전원 일치! 점수 없음`;
    }
    state.phase = 'reveal';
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
          reason: winner === 'draw' ? '소수결 무승부!' : `${ctx.getPlayerName(winner)} 님이 소수결 심리왕!`,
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
    }, 1450);
  }

  function pick(v) {
    if (myPick || ended) return;
    myPick = v;
    ctx.sound.playClick();
    if (ctx.myRole === 'host') { picks.host = v; renderUI(); resolveHost(); }
    else { ctx.sendEvent(`${EVT}:pick`, { role: ctx.myRole, v }, { reliable: true }); renderUI(); }
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      picks = {};
      myPick = null;
      state = { round: 1, scores: zeroScores(ROLES), phase: 'pick', revealText: '' };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      infoEl = document.createElement('div');
      infoEl.className = 'party-info-line';
      const row = document.createElement('div');
      row.className = 'party-choice-grid';
      btnA = document.createElement('button');
      btnA.type = 'button';
      btnA.className = 'party-choice-btn';
      btnA.textContent = '☀️ 해 선택';
      btnA.addEventListener('click', () => pick('A'));
      btnB = document.createElement('button');
      btnB.type = 'button';
      btnB.className = 'party-choice-btn';
      btnB.textContent = '🌙 달 선택';
      btnB.addEventListener('click', () => pick('B'));
      row.append(btnA, btnB);
      wrap.append(statusEl, infoEl, row);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:pick` && ctx.myRole === 'host') { picks[payload.role] = payload.v; resolveHost(); }
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        if (payload.phase === 'pick' && state.phase !== 'pick') myPick = null;
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() { clearTimeout(nextTimer); },
  };
}

// ============================================================================
// 5. 4인 카드 짝 맞추기 (p4_memory)
// ============================================================================
function createMemory4P() {
  const ROLES = rolesFor(4);
  const EVT = 'p4_mem';
  const ICONS = ['🍎', '🍋', '🍇', '🍒', '🥝', '🍉', '⭐', '💎'];
  let ctx = null;
  let statusEl = null;
  let gridEl = null;
  let state = null;
  let lockTimer = null;
  let ended = false;

  function makeDeck() {
    return [...ICONS, ...ICONS]
      .sort(() => Math.random() - 0.5)
      .map((icon) => ({ icon, matchedBy: null }));
  }

  function renderUI() {
    if (!statusEl || !state) return;
    const isMyTurn = state.turn === ctx.myRole;
    statusEl.textContent = `${isMyTurn ? '👉 내 차례!' : `${ctx.getPlayerName(state.turn)} 차례`} · ${scoreSummary(ctx, ROLES, state.scores)}`;
    gridEl.innerHTML = '';
    state.cards.forEach((c, idx) => {
      const open = Boolean(c.matchedBy) || state.open.includes(idx);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `party-mem-card${open ? ' is-open' : ''}${c.matchedBy ? ` is-matched is-${c.matchedBy}` : ''}`;
      btn.textContent = open ? c.icon : '?';
      btn.disabled = ended || !isMyTurn || open || state.open.length >= 2;
      btn.addEventListener('click', () => {
        if (ctx.myRole === 'host') flipHost('host', idx);
        else ctx.sendEvent(`${EVT}:flip`, { role: ctx.myRole, idx }, { reliable: true });
      });
      gridEl.appendChild(btn);
    });
  }

  function flipHost(role, idx) {
    if (ended || state.turn !== role || state.open.length >= 2) return;
    if (state.cards[idx].matchedBy || state.open.includes(idx)) return;
    state.open.push(idx);
    ctx.sound.playClick();
    ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    renderUI();

    if (state.open.length === 2) {
      const [a, b] = state.open;
      if (state.cards[a].icon === state.cards[b].icon) {
        state.cards[a].matchedBy = role;
        state.cards[b].matchedBy = role;
        state.scores[role] += 1;
        state.open = [];
        ctx.sound.playScore();
        if (state.cards.every((c) => c.matchedBy)) {
          ended = true;
          const winner = findWinner(state.scores, ROLES);
          const res = {
            winner,
            scores: { ...state.scores },
            reason: winner === 'draw' ? '기억력 동점 무승부!' : `${ctx.getPlayerName(winner)} 님이 카드 짝 맞추기 우승!`,
          };
          ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
          ctx.finish(res);
          return;
        }
        ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
        renderUI();
      } else {
        lockTimer = setTimeout(() => {
          if (ended) return;
          state.open = [];
          state.turn = ROLES[(ROLES.indexOf(state.turn) + 1) % 4];
          ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
          renderUI();
        }, 720);
      }
    }
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      state = { cards: makeDeck(), open: [], turn: context.firstTurn || 'host', scores: zeroScores(ROLES) };
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      gridEl = document.createElement('div');
      gridEl.className = 'party-mem-grid';
      wrap.append(statusEl, gridEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:flip` && ctx.myRole === 'host') flipHost(payload.role, payload.idx);
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') { state = payload; renderUI(); }
      else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() { clearTimeout(lockTimer); },
  };
}

// ============================================================================
// 6. 4인 / 3인 5×5 스피드 빙고 (p4_bingo, p3_bingo)
// ============================================================================
function createBingoParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const EVT = `p${cap}_bingo`;
  let ctx = null;
  let statusEl = null;
  let boardEl = null;
  let state = null;
  let myBoard = [];
  let ended = false;

  function makeBoard() {
    return Array.from({ length: 25 }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
  }

  function countLines(board, markedSet) {
    let lines = 0;
    for (let r = 0; r < 5; r += 1) {
      if ([0, 1, 2, 3, 4].every((c) => markedSet.has(board[r * 5 + c]))) lines += 1;
    }
    for (let c = 0; c < 5; c += 1) {
      if ([0, 1, 2, 3, 4].every((r) => markedSet.has(board[r * 5 + c]))) lines += 1;
    }
    if ([0, 6, 12, 18, 24].every((i) => markedSet.has(board[i]))) lines += 1;
    if ([4, 8, 12, 16, 20].every((i) => markedSet.has(board[i]))) lines += 1;
    return lines;
  }

  function renderUI() {
    if (!statusEl || !state) return;
    const marked = new Set(state.called);
    const myLines = countLines(myBoard, marked);
    const isMyTurn = state.turn === ctx.myRole;
    statusEl.textContent = `${isMyTurn ? '👉 내 차례! 숫자를 부르세요' : `${ctx.getPlayerName(state.turn)} 차례`} · 내 빙고 ${myLines}/2줄 · 최근: ${state.lastNum ?? '-'}`;
    boardEl.innerHTML = '';
    myBoard.forEach((num) => {
      const hit = marked.has(num);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `party-bingo-cell${hit ? ' is-hit' : ''}`;
      b.textContent = String(num);
      b.disabled = ended || !isMyTurn || hit;
      b.addEventListener('click', () => {
        if (ctx.myRole === 'host') callNumHost('host', num);
        else ctx.sendEvent(`${EVT}:call`, { role: ctx.myRole, num }, { reliable: true });
      });
      boardEl.appendChild(b);
    });
  }

  function callNumHost(role, num) {
    if (ended || state.turn !== role || state.called.includes(num)) return;
    state.called.push(num);
    state.lastNum = num;
    ctx.sound.playClick();

    const marked = new Set(state.called);
    const scores = {};
    ROLES.forEach((r) => {
      scores[r] = state.boards[r] ? countLines(state.boards[r], marked) : 0;
    });
    const winners = ROLES.filter((r) => scores[r] >= 2);
    if (winners.length > 0 || state.called.length >= 25) {
      ended = true;
      const winner = winners.length === 1 ? winners[0] : findWinner(scores, ROLES);
      const res = {
        winner,
        scores,
        reason: winner === 'draw' ? '동시 2줄 빙고 무승부!' : `${ctx.getPlayerName(winner)} 님이 먼저 2줄 빙고 완성!`,
      };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
      return;
    }

    state.turn = ROLES[(ROLES.indexOf(state.turn) + 1) % ROLES.length];
    ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    renderUI();
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      myBoard = makeBoard();
      const boards = {};
      if (context.myRole === 'host') {
        ROLES.forEach((r) => { boards[r] = r === 'host' ? myBoard : makeBoard(); });
      }
      state = { boards, called: [], lastNum: null, turn: context.firstTurn || 'host' };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      boardEl = document.createElement('div');
      boardEl.className = 'party-bingo-grid';
      wrap.append(statusEl, boardEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() {
      if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:call` && ctx.myRole === 'host') callNumHost(payload.role, payload.num);
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        state = payload;
        if (state.boards?.[ctx.myRole]) myBoard = state.boards[ctx.myRole];
        renderUI();
      } else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() {},
  };
}

// ============================================================================
// 7. 4인 / 3인 주사위 배틀 (p4_dicebattle, p3_dicebattle)
// ============================================================================
function createDiceParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const ROUNDS = 5;
  const EVT = `p${cap}_dice`;
  const FACES = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

  let ctx = null;
  let statusEl = null;
  let boardEl = null;
  let rollBtn = null;
  let state = null;
  let myRolled = false;
  let rolls = {};
  let nextTimer = null;
  let ended = false;

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `라운드 ${state.round}/${ROUNDS} · ${scoreSummary(ctx, ROLES, state.scores)}`;
    boardEl.innerHTML = '';
    ROLES.forEach((r) => {
      const card = document.createElement('div');
      card.className = `party-dice-card is-${r}`;
      const nm = document.createElement('div');
      nm.className = 'party-dice-name';
      nm.textContent = ctx.getPlayerName(r);
      const val = document.createElement('div');
      val.className = 'party-dice-face';
      const d = state.lastRolls?.[r];
      val.textContent = d ? `${FACES[d[0] - 1]}${FACES[d[1] - 1]} (${d[0] + d[1]})` : (rolls[r] ? '🎲 준비됨' : '대기');
      card.append(nm, val);
      boardEl.appendChild(card);
    });
    rollBtn.disabled = ended || state.phase !== 'roll' || myRolled;
  }

  function resolveHost() {
    if (ended || Object.keys(rolls).length < ROLES.length) return;
    const sums = {};
    ROLES.forEach((r) => { sums[r] = rolls[r][0] + rolls[r][1]; });
    const maxSum = Math.max(...Object.values(sums));
    ROLES.forEach((r) => { if (sums[r] === maxSum) state.scores[r] += 1; });
    state.lastRolls = { ...rolls };
    state.phase = 'reveal';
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
          reason: winner === 'draw' ? '주사위 동점 무승부!' : `${ctx.getPlayerName(winner)} 님이 행운의 주사위 왕!`,
        };
        ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
        ctx.finish(res);
        return;
      }
      state.round += 1;
      state.phase = 'roll';
      state.lastRolls = null;
      rolls = {};
      myRolled = false;
      ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
      renderUI();
    }, 1500);
  }

  function rollMine() {
    if (myRolled || ended || state.phase !== 'roll') return;
    myRolled = true;
    const d = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
    ctx.sound.playClick();
    if (ctx.myRole === 'host') { rolls.host = d; renderUI(); resolveHost(); }
    else { ctx.sendEvent(`${EVT}:roll`, { role: ctx.myRole, d }, { reliable: true }); renderUI(); }
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      myRolled = false;
      rolls = {};
      state = { round: 1, scores: zeroScores(ROLES), phase: 'roll', lastRolls: null };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      boardEl = document.createElement('div');
      boardEl.className = 'party-dice-grid';
      rollBtn = document.createElement('button');
      rollBtn.type = 'button';
      rollBtn.className = 'btn-primary party-big-tap';
      rollBtn.textContent = '🎲 주사위 2개 굴리기!';
      rollBtn.addEventListener('click', rollMine);

      wrap.append(statusEl, boardEl, rollBtn);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:roll` && ctx.myRole === 'host') { rolls[payload.role] = payload.d; resolveHost(); }
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        if (payload.phase === 'roll' && state.phase !== 'roll') myRolled = false;
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() { clearTimeout(nextTimer); },
  };
}

// ============================================================================
// 8. 4인 / 3인 하이카드 심리전 (p4_highcard, p3_highcard)
// ============================================================================
function createHighCardParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const EVT = `p${cap}_hcard`;
  let ctx = null;
  let statusEl = null;
  let infoEl = null;
  let handEl = null;
  let state = null;
  let myHand = [1, 2, 3, 4, 5];
  let picks = {};
  let myPick = null;
  let nextTimer = null;
  let ended = false;

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `라운드 ${state.round}/5 · ${scoreSummary(ctx, ROLES, state.scores)}`;
    infoEl.textContent =
      state.phase === 'reveal'
        ? state.revealText
        : myPick
          ? `카드 [${myPick}] 제출 완료 · 대기 중...`
          : '남은 숫자 카드(1~5) 중 하나를 내세요! 단독 최고 숫자 제출자가 +1점!';
    handEl.innerHTML = '';
    myHand.forEach((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'party-choice-btn';
      b.textContent = `🃏 ${n}`;
      b.disabled = ended || state.phase !== 'pick' || Boolean(myPick);
      b.addEventListener('click', () => {
        if (myPick || ended) return;
        myPick = n;
        myHand = myHand.filter((x) => x !== n);
        ctx.sound.playClick();
        if (ctx.myRole === 'host') { picks.host = n; renderUI(); resolveHost(); }
        else { ctx.sendEvent(`${EVT}:pick`, { role: ctx.myRole, n }, { reliable: true }); renderUI(); }
      });
      handEl.appendChild(b);
    });
  }

  function resolveHost() {
    if (ended || Object.keys(picks).length < ROLES.length) return;
    const freq = {};
    ROLES.forEach((r) => { freq[picks[r]] = (freq[picks[r]] || 0) + 1; });
    const uniques = Object.keys(freq).map(Number).filter((n) => freq[n] === 1).sort((a, b) => b - a);
    const detail = ROLES.map((r) => `${ctx.getPlayerName(r)}(${picks[r]})`).join(' · ');
    if (uniques.length > 0) {
      const wRole = ROLES.find((r) => picks[r] === uniques[0]);
      state.scores[wRole] += 1;
      state.revealText = `${detail} → 단독 최고 ${uniques[0]}! ${ctx.getPlayerName(wRole)} +1점!`;
    } else {
      state.revealText = `${detail} → 모두 겹침! 무효`;
    }
    state.phase = 'reveal';
    ctx.sound.playScore();
    ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    renderUI();

    nextTimer = setTimeout(() => {
      if (ended) return;
      if (state.round >= 5) {
        ended = true;
        const winner = findWinner(state.scores, ROLES);
        const res = {
          winner,
          scores: { ...state.scores },
          reason: winner === 'draw' ? '카드 심리전 동점!' : `${ctx.getPlayerName(winner)} 님이 카드 심리전 우승!`,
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
    }, 1450);
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      myHand = [1, 2, 3, 4, 5];
      picks = {};
      myPick = null;
      state = { round: 1, scores: zeroScores(ROLES), phase: 'pick', revealText: '' };

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      infoEl = document.createElement('div');
      infoEl.className = 'party-info-line';
      handEl = document.createElement('div');
      handEl.className = 'party-choice-grid is-five';
      wrap.append(statusEl, infoEl, handEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:pick` && ctx.myRole === 'host') { picks[payload.role] = payload.n; resolveHost(); }
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        if (payload.phase === 'pick' && state.phase !== 'pick') myPick = null;
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() { clearTimeout(nextTimer); },
  };
}

// ============================================================================
// 9. 4인 / 3인 보물섬 발굴 (p4_treasure, p3_treasure)
// ============================================================================
function createTreasureParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const EVT = `p${cap}_treas`;
  let ctx = null;
  let statusEl = null;
  let gridEl = null;
  let state = null;
  let ended = false;

  function makeMap() {
    const items = ['💎', '💎', '👑', '🪙', '🪙', '🪙', '🪙', '🪙', '💣', '💣', '💣', '🪵', '🪵', '🪵', '🪵', '🪵'];
    return items.sort(() => Math.random() - 0.5).map((item) => ({ item, owner: null }));
  }

  function renderUI() {
    if (!statusEl || !state) return;
    const isMyTurn = state.turn === ctx.myRole;
    statusEl.textContent = `${isMyTurn ? '👉 내 차례! 땅을 파세요' : `${ctx.getPlayerName(state.turn)} 차례`} · ${scoreSummary(ctx, ROLES, state.scores)}`;
    gridEl.innerHTML = '';
    state.cells.forEach((cell, idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `party-mem-card${cell.owner ? ` is-open is-matched is-${cell.owner}` : ''}`;
      b.textContent = cell.owner ? cell.item : '🏝️';
      b.disabled = ended || !isMyTurn || Boolean(cell.owner);
      b.addEventListener('click', () => {
        if (ctx.myRole === 'host') digHost('host', idx);
        else ctx.sendEvent(`${EVT}:dig`, { role: ctx.myRole, idx }, { reliable: true });
      });
      gridEl.appendChild(b);
    });
  }

  function digHost(role, idx) {
    if (ended || state.turn !== role || state.cells[idx].owner) return;
    const c = state.cells[idx];
    c.owner = role;
    const pts = c.item === '👑' ? 5 : c.item === '💎' ? 3 : c.item === '🪙' ? 1 : c.item === '💣' ? -2 : 0;
    state.scores[role] += pts;
    if (pts > 0) ctx.sound.playScore();
    else if (pts < 0) ctx.sound.playError();
    else ctx.sound.playClick();

    if (state.cells.every((x) => x.owner)) {
      ended = true;
      const winner = findWinner(state.scores, ROLES);
      const res = {
        winner,
        scores: { ...state.scores },
        reason: winner === 'draw' ? '보물 발굴 동점!' : `${ctx.getPlayerName(winner)} 님이 보물섬 최고 탐험가!`,
      };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
      return;
    }

    state.turn = ROLES[(ROLES.indexOf(state.turn) + 1) % ROLES.length];
    ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    renderUI();
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      state = { cells: makeMap(), turn: context.firstTurn || 'host', scores: zeroScores(ROLES) };
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      gridEl = document.createElement('div');
      gridEl.className = 'party-mem-grid';
      wrap.append(statusEl, gridEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:dig` && ctx.myRole === 'host') digHost(payload.role, payload.idx);
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') { state = payload; renderUI(); }
      else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() {},
  };
}

// ============================================================================
// 10. 4인 / 3인 라이어 키워드 투표 (p4_liar, p3_liar)
// ============================================================================
function createLiarParty(cap = 4) {
  const ROLES = rolesFor(cap);
  const EVT = `p${cap}_liar`;
  const PAIRS = [
    ['사과', '배'], ['커피', '녹차'], ['축구', '농구'], ['고양이', '강아지'],
    ['피자', '햄버거'], ['바다', '수영장'], ['비행기', '기차'], ['겨울', '가을'],
  ];

  let ctx = null;
  let statusEl = null;
  let wordEl = null;
  let voteEl = null;
  let state = null;
  let myVote = null;
  let votes = {};
  let nextTimer = null;
  let ended = false;

  function makeRound(roundNum, scores) {
    const pair = PAIRS[Math.floor(Math.random() * PAIRS.length)];
    const liar = ROLES[Math.floor(Math.random() * ROLES.length)];
    return { round: roundNum, citizenWord: pair[0], liarWord: pair[1], liar, scores, phase: 'vote', revealText: '' };
  }

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent = `라운드 ${state.round}/3 · 라이어를 찾아 투표하세요! · ${scoreSummary(ctx, ROLES, state.scores)}`;
    const myWord = ctx.myRole === state.liar ? state.liarWord : state.citizenWord;
    wordEl.textContent = state.phase === 'reveal' ? state.revealText : `내 비밀 키워드: 「${myWord}」 (채팅/대화로 라이어를 찾으세요!)`;

    voteEl.innerHTML = '';
    ROLES.forEach((r) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'party-choice-btn';
      b.disabled = ended || state.phase !== 'vote' || Boolean(myVote) || r === ctx.myRole;
      b.textContent = `🔍 ${ctx.getPlayerName(r)} 지목`;
      b.addEventListener('click', () => {
        if (myVote || ended) return;
        myVote = r;
        ctx.sound.playClick();
        if (ctx.myRole === 'host') { votes.host = r; renderUI(); resolveHost(); }
        else { ctx.sendEvent(`${EVT}:vote`, { role: ctx.myRole, target: r }, { reliable: true }); renderUI(); }
      });
      voteEl.appendChild(b);
    });
  }

  function resolveHost() {
    if (ended || Object.keys(votes).length < ROLES.length) return;
    const tally = {};
    ROLES.forEach((r) => { tally[votes[r]] = (tally[votes[r]] || 0) + 1; });
    const maxV = Math.max(...Object.values(tally));
    const accused = ROLES.filter((r) => tally[r] === maxV);
    const caught = accused.length === 1 && accused[0] === state.liar;
    if (caught) {
      ROLES.forEach((r) => { if (r !== state.liar) state.scores[r] += 1; });
      state.revealText = `라이어(${ctx.getPlayerName(state.liar)}, 키워드:${state.liarWord}) 검거 성공! 시민 전원 +1점!`;
    } else {
      state.scores[state.liar] += 2;
      state.revealText = `라이어(${ctx.getPlayerName(state.liar)}, 키워드:${state.liarWord}) 생존 성공! 라이어 +2점!`;
    }
    state.phase = 'reveal';
    ctx.sound.playScore();
    ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    renderUI();

    nextTimer = setTimeout(() => {
      if (ended) return;
      if (state.round >= 3) {
        ended = true;
        const winner = findWinner(state.scores, ROLES);
        const res = {
          winner,
          scores: { ...state.scores },
          reason: winner === 'draw' ? '라이어 게임 동점!' : `${ctx.getPlayerName(winner)} 님이 최고의 심리 탐정!`,
        };
        ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
        ctx.finish(res);
        return;
      }
      state = makeRound(state.round + 1, state.scores);
      votes = {};
      myVote = null;
      ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
      renderUI();
    }, 2000);
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      myVote = null;
      votes = {};
      state = makeRound(1, zeroScores(ROLES));

      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      wordEl = document.createElement('div');
      wordEl.className = 'party-info-line';
      voteEl = document.createElement('div');
      voteEl.className = 'party-choice-grid';

      wrap.append(statusEl, wordEl, voteEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:vote` && ctx.myRole === 'host') { votes[payload.role] = payload.target; resolveHost(); }
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') {
        if (payload.phase === 'vote' && state.phase !== 'vote') myVote = null;
        state = payload;
        renderUI();
      } else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() { clearTimeout(nextTimer); },
  };
}

// ============================================================================
// 11. 4인 쿼드 커넥트 (p4_quadconnect — 9×7 4색 사목!)
// ============================================================================
function createQuadConnect4P() {
  const ROLES = rolesFor(4);
  const ROWS = 7;
  const COLS = 9;
  const EVT = 'p4_qconn';
  let ctx = null;
  let statusEl = null;
  let boardEl = null;
  let state = null;
  let ended = false;

  function checkWin(grid, r, c, role) {
    const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
    for (const [dr, dc] of dirs) {
      let cnt = 1;
      for (let s = 1; s < 4; s += 1) {
        if (grid[r + dr * s]?.[c + dc * s] === role) cnt += 1; else break;
      }
      for (let s = 1; s < 4; s += 1) {
        if (grid[r - dr * s]?.[c - dc * s] === role) cnt += 1; else break;
      }
      if (cnt >= 4) return true;
    }
    return false;
  }

  function renderUI() {
    if (!statusEl || !state) return;
    const isMyTurn = state.turn === ctx.myRole;
    statusEl.textContent = isMyTurn
      ? '👉 내 차례! 열을 눌러 4개를 한 줄로 연결하세요.'
      : `${ctx.getPlayerName(state.turn)} 님의 차례입니다...`;
    boardEl.innerHTML = '';
    for (let r = 0; r < ROWS; r += 1) {
      for (let c = 0; c < COLS; c += 1) {
        const owner = state.grid[r][c];
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `party-qconn-cell${owner ? ` is-${owner}` : ''}`;
        cell.disabled = ended || !isMyTurn || Boolean(state.grid[0][c]);
        cell.addEventListener('click', () => {
          if (ctx.myRole === 'host') dropHost('host', c);
          else ctx.sendEvent(`${EVT}:drop`, { role: ctx.myRole, col: c }, { reliable: true });
        });
        boardEl.appendChild(cell);
      }
    }
  }

  function dropHost(role, col) {
    if (ended || state.turn !== role || col < 0 || col >= COLS) return;
    let targetRow = -1;
    for (let r = ROWS - 1; r >= 0; r -= 1) {
      if (!state.grid[r][col]) { targetRow = r; break; }
    }
    if (targetRow === -1) return;
    state.grid[targetRow][col] = role;
    ctx.sound.playClick();

    if (checkWin(state.grid, targetRow, col, role)) {
      ended = true;
      ctx.sound.playScore();
      const scores = zeroScores(ROLES);
      scores[role] = 1;
      const res = {
        winner: role,
        scores,
        reason: `${ctx.getPlayerName(role)} 님이 4색 사목 연결 성공!`,
      };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
      return;
    }

    const full = state.grid[0].every((v) => Boolean(v));
    if (full) {
      ended = true;
      const res = { winner: 'draw', scores: zeroScores(ROLES), reason: '보드 가득 참 무승부!' };
      ctx.sendEvent(`${EVT}:end`, res, { reliable: true });
      ctx.finish(res);
      return;
    }

    state.turn = ROLES[(ROLES.indexOf(state.turn) + 1) % 4];
    ctx.sendEvent(`${EVT}:state`, state, { reliable: true });
    renderUI();
  }

  return {
    init(context) {
      ctx = context;
      ended = false;
      state = {
        grid: Array.from({ length: ROWS }, () => Array(COLS).fill(null)),
        turn: context.firstTurn || 'host',
      };
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      boardEl = document.createElement('div');
      boardEl.className = 'party-qconn-grid';
      wrap.append(statusEl, boardEl);
      ctx.container.innerHTML = '';
      ctx.container.appendChild(wrap);
      renderUI();
    },

    start() { if (ctx.myRole === 'host') ctx.sendEvent(`${EVT}:state`, state, { reliable: true }); },
    render() { renderUI(); },

    onRemoteEvent(type, payload) {
      if (type === `${EVT}:drop` && ctx.myRole === 'host') dropHost(payload.role, payload.col);
      else if (type === `${EVT}:state` && ctx.myRole !== 'host') { state = payload; renderUI(); }
      else if (type === `${EVT}:end` && !ended) { ended = true; ctx.finish(payload); }
    },
    destroy() {},
  };
}

// ============================================================================
// 레지스트리 등록 (4P 11종 + 3P 확장 5종 = 총 16종)
// ============================================================================

registerGame({
  id: 'p4_bombpass', players: 4, name: '4인 폭탄 돌리기', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '40초', icon: '💣', playable: true,
  description: '심지가 타들어가기 전에 다른 참가자에게 폭탄을 넘기세요! 최후의 1인이 우승합니다.',
  controls: '대상 플레이어 버튼 터치', create: createBombPass4P,
});

registerGame({
  id: 'p4_bidwar', players: 4, name: '4인 보석 경매전', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '1분', icon: '💎', playable: true,
  description: '15코인으로 5라운드 동안 보석에 비밀 입찰! 단독 최고가 입찰자만 점수를 챙깁니다.',
  controls: '입찰 코인 버튼 선택', create: createBidWar4P,
});

registerGame({
  id: 'p4_numberpick', players: 4, name: '4인 유일한 최소 숫자', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '45초', icon: '🔢', playable: true,
  description: '1~6 중 다른 사람과 겹치지 않으면서 가장 작은 숫자를 고르면 +1점!',
  controls: '숫자 1~6 버튼 선택', create: createNumberPick4P,
});

registerGame({
  id: 'p4_minority', players: 4, name: '4인 소수결 심리전', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '45초', icon: '⚖️', playable: true,
  description: '해와 달 중 1:3으로 혼자 소수파가 되면 +2점! 눈치 싸움의 끝판왕.',
  controls: '해 / 달 버튼 선택', create: createMinority4P,
});

registerGame({
  id: 'p4_memory', players: 4, name: '4인 카드 짝 맞추기', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '1분 30초', icon: '🎴', playable: true,
  description: '4명이 번갈아 카드를 뒤집어 짝을 맞추면 연속 턴! 가장 많은 쌍을 모으면 승리.',
  controls: '카드 터치 / 클릭', create: createMemory4P,
});

registerGame({
  id: 'p4_bingo', players: 4, name: '4인 5×5 스피드 빙고', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '1분', icon: '📋', playable: true,
  description: '각자 다른 5×5 숫자판으로 진행! 번갈아 숫자를 불러 먼저 2줄 빙고를 완성하세요.',
  controls: '빙고판 숫자 터치 / 클릭', create: () => createBingoParty(4),
});

registerGame({
  id: 'p4_dicebattle', players: 4, name: '4인 주사위 배틀', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '40초', icon: '🎲', playable: true,
  description: '매 라운드 주사위 2개를 동시에 굴려 가장 높은 합계를 낸 플레이어가 +1점!',
  controls: '주사위 굴리기 버튼 터치', create: () => createDiceParty(4),
});

registerGame({
  id: 'p4_highcard', players: 4, name: '4인 하이카드 심리전', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '45초', icon: '♠️', playable: true,
  description: '1~5 카드를 한 번씩만 사용해 겹치지 않는 최고 숫자로 라운드를 따내세요!',
  controls: '숫자 카드 1~5 선택', create: () => createHighCardParty(4),
});

registerGame({
  id: 'p4_treasure', players: 4, name: '4인 보물섬 발굴', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '1분', icon: '🏝️', playable: true,
  description: '16칸 섬을 번갈아 파내 왕관(+5)과 보석(+3)을 찾으세요! 폭탄(-2)은 조심!',
  controls: '섬 타일 터치 / 클릭', create: () => createTreasureParty(4),
});

registerGame({
  id: 'p4_liar', players: 4, name: '4인 라이어 투표', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '1분 30초', icon: '🕵️', playable: true,
  description: '1명만 다른 비밀 키워드를 받습니다! 투표로 라이어를 잡아내거나 끝까지 속이세요.',
  controls: '용의자 지목 버튼 선택', create: () => createLiarParty(4),
});

registerGame({
  id: 'p4_quadconnect', players: 4, name: '4인 쿼드 커넥트 (사목)', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '1분 30초', icon: '🔴', playable: true,
  description: '9×7 대형 보드에서 4가지 색 칩을 떨어뜨려 가로·세로·대각선 4개를 먼저 잇는 승부!',
  controls: '원하는 열 터치 / 클릭', create: createQuadConnect4P,
});

// 3인 확장 턴제·심리 5종
registerGame({
  id: 'p3_bingo', players: 3, name: '3인 5×5 스피드 빙고', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '1분', icon: '📋', playable: true,
  description: '3명이 각자의 5×5 빙고판으로 숫자를 불러 먼저 2줄을 완성하면 우승합니다!',
  controls: '빙고판 숫자 터치 / 클릭', create: () => createBingoParty(3),
});

registerGame({
  id: 'p3_dicebattle', players: 3, name: '3인 주사위 배틀', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '40초', icon: '🎲', playable: true,
  description: '5라운드 동안 주사위 2개를 굴려 매 라운드 최고 합계를 노리는 행운 대결!',
  controls: '주사위 굴리기 버튼 터치', create: () => createDiceParty(3),
});

registerGame({
  id: 'p3_highcard', players: 3, name: '3인 하이카드 심리전', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '45초', icon: '♠️', playable: true,
  description: '1~5 카드 5장으로 겹치지 않는 최고 숫자를 겨루는 3인 심리전!',
  controls: '숫자 카드 1~5 선택', create: () => createHighCardParty(3),
});

registerGame({
  id: 'p3_treasure', players: 3, name: '3인 보물섬 발굴', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '1분', icon: '🏝️', playable: true,
  description: '왕관(+5)과 보석(+3)이 숨겨진 섬에서 폭탄(-2)을 피해 가장 많은 보물을 캐내세요.',
  controls: '섬 타일 터치 / 클릭', create: () => createTreasureParty(3),
});

registerGame({
  id: 'p3_liar', players: 3, name: '3인 라이어 투표', category: 'turn', categoryLabel: '턴제·두뇌',
  duration: '1분 20초', icon: '🕵️', playable: true,
  description: '3명 중 1명만 다른 키워드! 추리와 눈치로 라이어를 지목하는 파티 추리 게임.',
  controls: '용의자 지목 버튼 선택', create: () => createLiarParty(3),
});
