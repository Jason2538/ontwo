/**
 * 3인 전용 턴제·심리·보드 게임 5종
 * 16. p3_oddman (3인 뒤집기 심리전)
 * 17. p3_bidwar (보석 경매 심리전)
 * 18. p3_trinity (3인 사목 빙고)
 * 19. p3_memory (3인 카드 짝 맞추기)
 * 20. p3_numberpick (유일한 최소 숫자)
 */
import { registerGame } from '../registry.js';

const ROLES = ['host', 'guest', 'guest2'];
const COLORS = { host: '#22d3ee', guest: '#fb7185', guest2: '#fbbf24' };

function findWinnerByMap(map) {
  let best = -Infinity;
  ROLES.forEach((r) => {
    if (map[r] > best) best = map[r];
  });
  const top = ROLES.filter((r) => map[r] === best);
  return top.length === 1 ? top[0] : 'draw';
}

// ============================================================================
// 16. 3인 뒤집기 심리전 (p3_oddman) — 엎어라 뒤집어라 소수파 승리
// ============================================================================
function createP3OddMan() {
  const TARGET = 3;
  let ctx = null;
  let statusEl = null;
  let revealEl = null;
  let sunBtn = null;
  let moonBtn = null;
  let state = null;
  let myPick = null;
  let picks = {};
  let nextTimer = null;
  let ended = false;

  function renderUI() {
    if (!statusEl || !state) return;
    statusEl.textContent =
      `라운드 ${state.round} (먼저 ${TARGET}점) · ` +
      ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}점`).join(' · ');

    if (state.phase === 'reveal') {
      revealEl.textContent = state.revealText;
      sunBtn.disabled = true;
      moonBtn.disabled = true;
    } else {
      const doneCnt = Object.keys(picks).length;
      revealEl.textContent = myPick
        ? `선택 완료 (${myPick === 'sun' ? '☀️ 해' : '🌙 달'}) · 다른 플레이어 대기 중 (${doneCnt}/3)`
        : '혼자 다른 쪽을 고르면 +1점! 해(☀️) 또는 달(🌙)을 선택하세요.';
      sunBtn.disabled = Boolean(myPick) || ended;
      moonBtn.disabled = Boolean(myPick) || ended;
    }
  }

  function resolveRoundHost() {
    if (ended || Object.keys(picks).length < 3) return;
    const suns = ROLES.filter((r) => picks[r] === 'sun');
    const moons = ROLES.filter((r) => picks[r] === 'moon');

    let roundWinner = null;
    if (suns.length === 1) roundWinner = suns[0];
    else if (moons.length === 1) roundWinner = moons[0];

    if (roundWinner) {
      state.scores[roundWinner] += 1;
      ctx.sound.playScore();
    } else {
      ctx.sound.playTick();
    }

    const pickDetail = ROLES.map((r) => `${ctx.getPlayerName(r)} ${picks[r] === 'sun' ? '☀️' : '🌙'}`).join(' · ');
    state.phase = 'reveal';
    state.revealText = roundWinner
      ? `${pickDetail} → 소수파 ${ctx.getPlayerName(roundWinner)} +1점!`
      : `${pickDetail} → 셋 다 일치! 점수 변동 없음`;

    ctx.sendEvent('p3_odd:state', state, { reliable: true });
    renderUI();

    const champ = ROLES.find((r) => state.scores[r] >= TARGET);
    if (champ) {
      ended = true;
      setTimeout(() => {
        const res = {
          winner: champ,
          scores: { ...state.scores },
          reason: `${ctx.getPlayerName(champ)} 님이 심리전 ${TARGET}점 선점!`,
        };
        ctx.sendEvent('p3_odd:end', res, { reliable: true });
        ctx.finish(res);
      }, 1200);
      return;
    }

    nextTimer = setTimeout(() => {
      if (ended) return;
      state.round += 1;
      state.phase = 'pick';
      state.revealText = '';
      picks = {};
      myPick = null;
      ctx.sendEvent('p3_odd:next', state, { reliable: true });
      renderUI();
    }, 1800);
  }

  function choose(side) {
    if (ended || myPick || state.phase !== 'pick') return;
    myPick = side;
    ctx.sound.playClick();
    if (ctx.myRole === 'host') {
      picks.host = side;
      renderUI();
      resolveRoundHost();
    } else {
      picks[ctx.myRole] = side;
      renderUI();
      ctx.sendEvent('p3_odd:pick', { side }, { reliable: true });
    }
  }

  return {
    id: 'p3_oddman',
    name: '3인 뒤집기 심리전',
    icon: '🖐️',
    players: 3,
    category: 'turn',
    categoryLabel: '턴제·심리전',
    duration: '40초',
    description: '동시에 ☀️(해) 또는 🌙(달)을 선택! 2대1로 갈렸을 때 혼자 다른 쪽을 고른 소수파가 +1점! 먼저 3점을 따면 우승합니다.',
    controls: '☀️ 해 또는 🌙 달 버튼 선택',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      myPick = null;
      picks = {};
      state = { round: 1, phase: 'pick', scores: { host: 0, guest: 0, guest2: 0 }, revealText: '' };

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'math-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      revealEl = document.createElement('div');
      revealEl.className = 'p3-reveal-banner';

      const row = document.createElement('div');
      row.className = 'p3-choice-row';
      sunBtn = document.createElement('button');
      sunBtn.type = 'button';
      sunBtn.className = 'p3-big-choice-btn';
      sunBtn.textContent = '☀️ 해 (앞면)';
      sunBtn.addEventListener('click', () => choose('sun'));

      moonBtn = document.createElement('button');
      moonBtn.type = 'button';
      moonBtn.className = 'p3-big-choice-btn';
      moonBtn.textContent = '🌙 달 (뒷면)';
      moonBtn.addEventListener('click', () => choose('moon'));

      row.append(sunBtn, moonBtn);
      wrap.append(statusEl, revealEl, row);
      ctx.container.appendChild(wrap);
    },
    start() {
      renderUI();
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_odd:pick' && ctx.myRole === 'host') {
        picks[ev.role] = ev.payload.side;
        renderUI();
        resolveRoundHost();
      } else if (ev.type === 'p3_odd:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        renderUI();
      } else if (ev.type === 'p3_odd:next' && ctx.myRole !== 'host') {
        state = ev.payload;
        picks = {};
        myPick = null;
        renderUI();
      } else if (ev.type === 'p3_odd:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (nextTimer) clearTimeout(nextTimer);
    },
  };
}

// ============================================================================
// 17. 보석 경매 심리전 (p3_bidwar)
// ============================================================================
function createP3BidWar() {
  const GEMS = [2, 3, 4, 5, 6];
  let ctx = null;
  let statusEl = null;
  let gemBannerEl = null;
  let sliderEl = null;
  let bidValEl = null;
  let submitBtn = null;
  let state = null;
  let bids = {};
  let myBidSubmitted = false;
  let nextTimer = null;
  let ended = false;

  function renderUI() {
    if (!state || !statusEl) return;
    const myBal = state.coins[ctx.myRole];
    statusEl.textContent = ROLES.map(
      (r) => `${ctx.getPlayerName(r)} 💎${state.gems[r]} (💰${state.coins[r]})`
    ).join(' · ');

    sliderEl.max = String(myBal);
    if (Number(sliderEl.value) > myBal) sliderEl.value = String(myBal);
    bidValEl.textContent = `내 입찰액: ${sliderEl.value} / 보유 ${myBal} 코인`;

    if (state.phase === 'reveal') {
      gemBannerEl.textContent = state.revealText;
      submitBtn.disabled = true;
      sliderEl.disabled = true;
    } else {
      const gemPt = GEMS[state.round - 1];
      gemBannerEl.textContent = myBidSubmitted
        ? `💎 ${gemPt}점 보석 경매 · 입찰 완료! 다른 참가자 대기 중...`
        : `라운드 ${state.round}/5 · 💎 ${gemPt}점 보석 경매! (단독 최고가 낙찰)`;
      submitBtn.disabled = myBidSubmitted || ended;
      sliderEl.disabled = myBidSubmitted || ended;
    }
  }

  function resolveBidHost() {
    if (ended || Object.keys(bids).length < 3) return;
    const gemPt = GEMS[state.round - 1];
    ROLES.forEach((r) => {
      const amt = Math.max(0, Math.min(state.coins[r], Math.floor(bids[r] || 0)));
      bids[r] = amt;
      state.coins[r] -= amt;
    });

    const maxBid = Math.max(bids.host, bids.guest, bids.guest2);
    const winners = ROLES.filter((r) => bids[r] === maxBid);
    const detail = ROLES.map((r) => `${ctx.getPlayerName(r)} ${bids[r]}코인`).join(' · ');

    if (winners.length === 1 && maxBid > 0) {
      state.gems[winners[0]] += gemPt;
      state.revealText = `${detail} → ${ctx.getPlayerName(winners[0])} 💎+${gemPt} 낙찰!`;
      ctx.sound.playScore();
    } else {
      state.revealText = `${detail} → 최고가 동률(또는 0원) 유찰!`;
      ctx.sound.playError();
    }

    state.phase = 'reveal';
    ctx.sendEvent('p3_bid:state', state, { reliable: true });
    renderUI();

    if (state.round >= GEMS.length) {
      ended = true;
      setTimeout(() => {
        const winner = findWinnerByMap(state.gems);
        const summary = ROLES.map((r) => `${ctx.getPlayerName(r)} 💎${state.gems[r]}`).join(' · ');
        const res = {
          winner,
          scores: { ...state.gems },
          reason:
            winner === 'draw'
              ? `보석 점수 동률 무승부! (${summary})`
              : `${ctx.getPlayerName(winner)} 님이 보석 경매왕 등극! (${summary})`,
        };
        ctx.sendEvent('p3_bid:end', res, { reliable: true });
        ctx.finish(res);
      }, 1500);
      return;
    }

    nextTimer = setTimeout(() => {
      if (ended) return;
      state.round += 1;
      state.phase = 'bid';
      state.revealText = '';
      bids = {};
      myBidSubmitted = false;
      ctx.sendEvent('p3_bid:next', state, { reliable: true });
      renderUI();
    }, 2200);
  }

  return {
    id: 'p3_bidwar',
    name: '보석 경매 심리전',
    icon: '💎',
    players: 3,
    category: 'turn',
    categoryLabel: '턴제·심리전',
    duration: '1분',
    description: '각자 100코인으로 5라운드 보석(2~6점)에 비밀 입찰! 단독 최고가를 적은 사람만 보석을 얻으며, 동률이면 유찰됩니다.',
    controls: '슬라이더로 코인 선택 후 입찰 버튼',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      bids = {};
      myBidSubmitted = false;
      state = {
        round: 1,
        phase: 'bid',
        coins: { host: 100, guest: 100, guest2: 100 },
        gems: { host: 0, guest: 0, guest2: 0 },
        revealText: '',
      };

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'math-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      gemBannerEl = document.createElement('div');
      gemBannerEl.className = 'p3-reveal-banner';

      const bidBox = document.createElement('div');
      bidBox.className = 'p3-bid-box';
      bidValEl = document.createElement('div');
      bidValEl.className = 'p3-bid-val';
      sliderEl = document.createElement('input');
      sliderEl.type = 'range';
      sliderEl.min = '0';
      sliderEl.max = '100';
      sliderEl.value = '20';
      sliderEl.className = 'p3-bid-slider';
      sliderEl.addEventListener('input', () => renderUI());

      submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'btn-primary btn-lg';
      submitBtn.textContent = '💰 비밀 입찰 확정';
      submitBtn.addEventListener('click', () => {
        if (ended || myBidSubmitted || state.phase !== 'bid') return;
        const amt = Math.max(0, Math.min(state.coins[ctx.myRole], Number(sliderEl.value) || 0));
        myBidSubmitted = true;
        ctx.sound.playClick();
        if (ctx.myRole === 'host') {
          bids.host = amt;
          renderUI();
          resolveBidHost();
        } else {
          ctx.sendEvent('p3_bid:submit', { amt }, { reliable: true });
          renderUI();
        }
      });

      bidBox.append(bidValEl, sliderEl, submitBtn);
      wrap.append(statusEl, gemBannerEl, bidBox);
      ctx.container.appendChild(wrap);
    },
    start() {
      renderUI();
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_bid:submit' && ctx.myRole === 'host') {
        bids[ev.role] = ev.payload.amt;
        resolveBidHost();
      } else if (ev.type === 'p3_bid:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        renderUI();
      } else if (ev.type === 'p3_bid:next' && ctx.myRole !== 'host') {
        state = ev.payload;
        bids = {};
        myBidSubmitted = false;
        renderUI();
      } else if (ev.type === 'p3_bid:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (nextTimer) clearTimeout(nextTimer);
    },
  };
}

// ============================================================================
// 18. 3인 사목 빙고 (p3_trinity) — 6x6 3파전 4목 연결
// ============================================================================
function createP3Trinity() {
  const N = 6;
  const MARKS = { host: '🔵', guest: '🔴', guest2: '🟡' };
  let ctx = null;
  let statusEl = null;
  let cells = [];
  let board = [];
  let turnRole = 'host';
  let ended = false;

  function checkFour(r, c, role) {
    const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (const [dr, dc] of dirs) {
      let count = 1;
      for (const s of [1, -1]) {
        let nr = r + dr * s;
        let nc = c + dc * s;
        while (nr >= 0 && nr < N && nc >= 0 && nc < N && board[nr * N + nc] === role) {
          count += 1;
          nr += dr * s;
          nc += dc * s;
        }
      }
      if (count >= 4) return true;
    }
    return false;
  }

  function applyMove(idx, role) {
    if (ended || role !== turnRole || board[idx]) return false;
    board[idx] = role;
    ctx.sound.playStone();
    const r = Math.floor(idx / N);
    const c = idx % N;

    if (checkFour(r, c, role)) {
      ended = true;
      renderUI();
      const scores = { host: 0, guest: 0, guest2: 0 };
      scores[role] = 1;
      ctx.finish({
        winner: role,
        scores,
        reason: `${ctx.getPlayerName(role)} 님이 4목 빙고 완성!`,
      });
      return true;
    }

    if (board.every(Boolean)) {
      ended = true;
      renderUI();
      ctx.finish({
        winner: 'draw',
        scores: { host: 0, guest: 0, guest2: 0 },
        reason: '36칸 모두 채워져 무승부!',
      });
      return true;
    }

    const nextIdx = (ROLES.indexOf(turnRole) + 1) % 3;
    turnRole = ROLES[nextIdx];
    renderUI();
    return true;
  }

  function renderUI() {
    if (!statusEl) return;
    const myTurn = turnRole === ctx.myRole;
    statusEl.textContent = ended
      ? '경기 종료!'
      : myTurn
        ? `${MARKS[ctx.myRole]} 내 차례입니다! 빈 칸에 놓으세요.`
        : `${MARKS[turnRole]} ${ctx.getPlayerName(turnRole)} 님의 차례...`;

    cells.forEach((btn, idx) => {
      const owner = board[idx];
      btn.textContent = owner ? MARKS[owner] : '';
      btn.className = `p3-trinity-cell${owner ? ` is-${owner}` : ''}`;
      btn.disabled = ended || Boolean(owner) || !myTurn;
    });
  }

  return {
    id: 'p3_trinity',
    name: '3인 사목 빙고',
    icon: '⭕',
    players: 3,
    category: 'turn',
    categoryLabel: '턴제·두뇌',
    duration: '1분',
    description: '6×6 보드에서 3명이 번갈아 돌을 놓습니다! 가로·세로·대각선으로 먼저 4개를 연결하면 즉시 승리합니다.',
    controls: '빈 칸 터치/클릭',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      board = Array(N * N).fill(null);
      turnRole = ctx.firstTurnRole || 'host';

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'whack-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      const grid = document.createElement('div');
      grid.className = 'p3-trinity-grid';
      cells = [];
      for (let i = 0; i < N * N; i += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'p3-trinity-cell';
        btn.addEventListener('click', () => {
          if (ended || turnRole !== ctx.myRole || board[i]) return;
          if (applyMove(i, ctx.myRole)) {
            ctx.sendEvent('p3_trin:move', { idx: i }, { reliable: true });
          }
        });
        cells.push(btn);
        grid.appendChild(btn);
      }
      wrap.append(statusEl, grid);
      ctx.container.appendChild(wrap);
    },
    start() {
      renderUI();
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_trin:move') {
        applyMove(ev.payload.idx, ev.role);
      }
    },
    destroy() {
      ended = true;
    },
  };
}

// ============================================================================
// 19. 3인 카드 짝 맞추기 (p3_memory)
// ============================================================================
function createP3Memory() {
  const SYMBOLS = ['🦊', '🐙', '🚀', '💎', '⚡', '👑', '🍕', '🎸', '🌈', '🔥'];
  let ctx = null;
  let statusEl = null;
  let cardBtns = [];
  let state = null;
  let flipTimer = null;
  let ended = false;

  function renderUI() {
    if (!state || !statusEl) return;
    const isMine = state.turn === ctx.myRole;
    statusEl.textContent =
      (isMine ? '내 차례! ' : `${ctx.getPlayerName(state.turn)} 차례 · `) +
      ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}쌍`).join(' · ');

    cardBtns.forEach((btn, idx) => {
      const matched = Boolean(state.matched[idx]);
      const flipped = state.open.includes(idx);
      btn.textContent = matched || flipped ? state.deck[idx] : '?';
      btn.className = `p3-mem-card${matched ? ' is-matched' : flipped ? ' is-open' : ''}`;
      btn.disabled = ended || !isMine || matched || flipped || state.locked;
    });
  }

  function handleFlipHost(role, idx) {
    if (ended || state.locked || role !== state.turn) return;
    if (state.matched[idx] || state.open.includes(idx)) return;
    state.open.push(idx);
    ctx.sound.playClick();
    ctx.sendEvent('p3_mem:state', state, { reliable: true });
    renderUI();

    if (state.open.length === 2) {
      state.locked = true;
      const [a, b] = state.open;
      if (state.deck[a] === state.deck[b]) {
        state.matched[a] = role;
        state.matched[b] = role;
        state.scores[role] += 1;
        ctx.sound.playScore();
        flipTimer = setTimeout(() => {
          if (ended) return;
          state.open = [];
          state.locked = false;
          ctx.sendEvent('p3_mem:state', state, { reliable: true });
          renderUI();
          if (state.matched.every(Boolean)) {
            ended = true;
            const winner = findWinnerByMap(state.scores);
            const summary = ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}쌍`).join(' · ');
            const res = {
              winner,
              scores: { ...state.scores },
              reason:
                winner === 'draw'
                  ? `카드 짝 동점 무승부! (${summary})`
                  : `${ctx.getPlayerName(winner)} 님 최다 매칭 우승! (${summary})`,
            };
            ctx.sendEvent('p3_mem:end', res, { reliable: true });
            ctx.finish(res);
          }
        }, 550);
      } else {
        ctx.sound.playError();
        flipTimer = setTimeout(() => {
          if (ended) return;
          state.open = [];
          state.locked = false;
          state.turn = ROLES[(ROLES.indexOf(state.turn) + 1) % 3];
          ctx.sendEvent('p3_mem:state', state, { reliable: true });
          renderUI();
        }, 850);
      }
    }
  }

  return {
    id: 'p3_memory',
    name: '3인 카드 짝 맞추기',
    icon: '🃏',
    players: 3,
    category: 'turn',
    categoryLabel: '턴제·두뇌',
    duration: '1분 30초',
    description: '20장(10쌍) 카드를 3명이 번갈아 뒤집습니다! 짝을 맞히면 한 번 더 기회를 얻으며, 가장 많이 맞힌 사람이 우승합니다.',
    controls: '카드 터치/클릭',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      const deck = [...SYMBOLS, ...SYMBOLS].sort(() => Math.random() - 0.5);
      state = {
        deck,
        matched: Array(20).fill(null),
        open: [],
        locked: false,
        turn: ctx.firstTurnRole || 'host',
        scores: { host: 0, guest: 0, guest2: 0 },
      };

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'whack-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      const grid = document.createElement('div');
      grid.className = 'p3-mem-grid';
      cardBtns = [];
      for (let i = 0; i < 20; i += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'p3-mem-card';
        btn.addEventListener('click', () => {
          if (ended || state.turn !== ctx.myRole || state.locked) return;
          if (ctx.myRole === 'host') handleFlipHost('host', i);
          else ctx.sendEvent('p3_mem:flip', { idx: i }, { reliable: true });
        });
        cardBtns.push(btn);
        grid.appendChild(btn);
      }
      wrap.append(statusEl, grid);
      ctx.container.appendChild(wrap);
    },
    start() {
      renderUI();
      if (ctx.myRole === 'host') ctx.sendEvent('p3_mem:state', state, { reliable: true });
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_mem:flip' && ctx.myRole === 'host') {
        handleFlipHost(ev.role, ev.payload.idx);
      } else if (ev.type === 'p3_mem:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        renderUI();
      } else if (ev.type === 'p3_mem:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (flipTimer) clearTimeout(flipTimer);
    },
  };
}

// ============================================================================
// 20. 유일한 최소 숫자 (p3_numberpick)
// ============================================================================
function createP3NumberPick() {
  const TARGET = 3;
  let ctx = null;
  let statusEl = null;
  let bannerEl = null;
  let numBtns = [];
  let state = null;
  let picks = {};
  let myPick = null;
  let nextTimer = null;
  let ended = false;

  function renderUI() {
    if (!state || !statusEl) return;
    statusEl.textContent =
      `라운드 ${state.round} (먼저 ${TARGET}점) · ` +
      ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}점`).join(' · ');

    if (state.phase === 'reveal') {
      bannerEl.textContent = state.revealText;
    } else {
      bannerEl.textContent = myPick
        ? `선택 완료 (숫자 ${myPick}) · 다른 플레이어 선택 대기 중...`
        : '1~9 중 남과 겹치지 않는 가장 작은 숫자를 골라 +1점을 따세요!';
    }

    numBtns.forEach((btn, idx) => {
      const num = idx + 1;
      btn.className = `p3-num-btn${myPick === num ? ' is-selected' : ''}`;
      btn.disabled = ended || Boolean(myPick) || state.phase !== 'pick';
    });
  }

  function resolveHost() {
    if (ended || Object.keys(picks).length < 3) return;
    const freq = {};
    ROLES.forEach((r) => {
      const v = picks[r];
      freq[v] = (freq[v] || 0) + 1;
    });

    const uniques = ROLES.filter((r) => freq[picks[r]] === 1).sort((a, b) => picks[a] - picks[b]);
    const winner = uniques.length > 0 ? uniques[0] : null;
    if (winner) {
      state.scores[winner] += 1;
      ctx.sound.playScore();
    } else {
      ctx.sound.playError();
    }

    const detail = ROLES.map((r) => `${ctx.getPlayerName(r)}(${picks[r]})`).join(' · ');
    state.phase = 'reveal';
    state.revealText = winner
      ? `${detail} → 유일 최소 숫자 ${picks[winner]}! ${ctx.getPlayerName(winner)} +1점!`
      : `${detail} → 전원 중복! 점수 없음`;

    ctx.sendEvent('p3_num:state', state, { reliable: true });
    renderUI();

    const champ = ROLES.find((r) => state.scores[r] >= TARGET);
    if (champ) {
      ended = true;
      setTimeout(() => {
        const res = {
          winner: champ,
          scores: { ...state.scores },
          reason: `${ctx.getPlayerName(champ)} 님이 숫자 심리전 ${TARGET}점 우승!`,
        };
        ctx.sendEvent('p3_num:end', res, { reliable: true });
        ctx.finish(res);
      }, 1400);
      return;
    }

    nextTimer = setTimeout(() => {
      if (ended) return;
      state.round += 1;
      state.phase = 'pick';
      state.revealText = '';
      picks = {};
      myPick = null;
      ctx.sendEvent('p3_num:next', state, { reliable: true });
      renderUI();
    }, 2000);
  }

  return {
    id: 'p3_numberpick',
    name: '유일한 최소 숫자',
    icon: '🔢',
    players: 3,
    category: 'turn',
    categoryLabel: '턴제·심리전',
    duration: '45초',
    description: '1부터 9 중 비밀 숫자 1개를 선택! 다른 사람과 겹치지 않으면서 가장 작은 숫자를 낸 사람이 +1점! 먼저 3점 우승!',
    controls: '숫자 1~9 버튼 선택',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      picks = {};
      myPick = null;
      state = { round: 1, phase: 'pick', scores: { host: 0, guest: 0, guest2: 0 }, revealText: '' };

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'whack-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      bannerEl = document.createElement('div');
      bannerEl.className = 'p3-reveal-banner';
      const grid = document.createElement('div');
      grid.className = 'p3-num-grid';
      numBtns = [];
      for (let i = 1; i <= 9; i += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'p3-num-btn';
        btn.textContent = String(i);
        btn.addEventListener('click', () => {
          if (ended || myPick || state.phase !== 'pick') return;
          myPick = i;
          ctx.sound.playClick();
          if (ctx.myRole === 'host') {
            picks.host = i;
            renderUI();
            resolveHost();
          } else {
            ctx.sendEvent('p3_num:pick', { num: i }, { reliable: true });
            renderUI();
          }
        });
        numBtns.push(btn);
        grid.appendChild(btn);
      }
      wrap.append(statusEl, bannerEl, grid);
      ctx.container.appendChild(wrap);
    },
    start() {
      renderUI();
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_num:pick' && ctx.myRole === 'host') {
        picks[ev.role] = ev.payload.num;
        resolveHost();
      } else if (ev.type === 'p3_num:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        renderUI();
      } else if (ev.type === 'p3_num:next' && ctx.myRole !== 'host') {
        state = ev.payload;
        picks = {};
        myPick = null;
        renderUI();
      } else if (ev.type === 'p3_num:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (nextTimer) clearTimeout(nextTimer);
    },
  };
}

registerGame(createP3OddMan());
registerGame(createP3BidWar());
registerGame(createP3Trinity());
registerGame(createP3Memory());
registerGame(createP3NumberPick());
