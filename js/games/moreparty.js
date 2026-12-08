/**
 * 3인 & 4인 확장 파티 게임 20종 (3인 10종 + 4인 10종)
 * 1. splitsteal  — 나눔과 배신 (보물 분배 5라운드)
 * 2. blackjack   — 파티 블랙잭 21 (3라운드)
 * 3. emoji_hunt  — 숨은 이모지 찾기 (5라운드)
 * 4. memorynum   — 순간 숫자 기억 (5라운드)
 * 5. chosung     — 초성 스피드 퀴즈 (6라운드)
 * 6. tower       — 타이밍 타워 쌓기 (10층 정밀도)
 * 7. darts       — 파티 스피드 다트 (4발 합산)
 * 8. yacht       — 스피드 야추 롤 (4라운드)
 * 9. powerbar    — 파워 게이지 크래시 (5라운드)
 * 10. auction_box — 미스터리 박스 심리전 (5라운드)
 */
import { registerGame } from './registry.js';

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

function summaryText(ctx, roles, map, unit = '점') {
  return roles.map((r) => `${ctx.getPlayerName(r)} ${map[r] ?? 0}${unit}`).join(' · ');
}

function renderScoreBars(el, ctx, roles, scores, maxVal, unit = '점') {
  if (!el) return;
  el.innerHTML = '';
  roles.forEach((r) => {
    const val = scores[r] ?? 0;
    const pct = Math.max(4, Math.min(100, Math.round((Math.max(0, val) / Math.max(1, maxVal)) * 100)));
    const row = document.createElement('div');
    row.className = 'party-race-row';
    row.innerHTML = `
      <div class="party-race-head">
        <span class="party-role-tag is-${r}">${ctx.getPlayerName(r)}</span>
        <span class="party-race-val">${val}${unit}</span>
      </div>
      <div class="party-race-bar"><div class="party-race-fill is-${r}" style="width:${pct}%"></div></div>
    `;
    el.appendChild(row);
  });
}

// ============================================================================
// 1. 나눔과 배신 (splitsteal) — 평화 / 독식 / 방어 5라운드 심리전
// ============================================================================
function createSplitSteal(cap) {
  const ROLES = rolesFor(cap);
  const MAX_ROUNDS = 5;
  let ctx = null;
  let round = 1;
  let pot = 12;
  let scores = null;
  let picks = {};
  let myPick = null;
  let bannerText = '';
  let timer = null;
  let ended = false;
  let statusEl = null;
  let bannerEl = null;
  let barsEl = null;
  let gridEl = null;

  const CHOICES = [
    { id: 'share', label: '🤝 평화 나눔', desc: '배신자가 없으면 다 함께 크게 분배' },
    { id: 'steal', label: '🗡️ 독식 배신', desc: '혼자 배신하면 대박! 둘 이상이면 0점' },
    { id: 'guard', label: '🛡️ 안전 방어', desc: '어떤 상황에서도 안정적으로 +4점 확보' },
  ];

  function beginRound(r, nextPot) {
    round = r;
    pot = nextPot;
    picks = {};
    myPick = null;
    bannerText = `라운드 ${round}/${MAX_ROUNDS} · 황금 상자 ${pot}골드! 전략을 선택하세요.`;
    renderUI();
  }

  function resolveHost() {
    if (ctx.myRole !== 'host' || ended) return;
    if (ROLES.some((r) => !picks[r])) return;

    const sharers = ROLES.filter((r) => picks[r] === 'share');
    const stealers = ROLES.filter((r) => picks[r] === 'steal');
    const guards = ROLES.filter((r) => picks[r] === 'guard');

    guards.forEach((r) => { scores[r] += 4; });
    if (stealers.length === 1) {
      scores[stealers[0]] += pot;
      bannerText = `🗡️ ${ctx.getPlayerName(stealers[0])} 님 단독 배신 성공! +${pot}골드 독식!`;
    } else if (stealers.length >= 2) {
      bannerText = `💥 배신자 ${stealers.length}명 충돌! 배신자는 0골드!`;
      sharers.forEach((r) => { scores[r] += 3; });
    } else if (sharers.length > 0) {
      const each = Math.round(pot / sharers.length) + 2;
      sharers.forEach((r) => { scores[r] += each; });
      bannerText = `🤝 평화 협정 성공! 나눔 선택자 전원 +${each}골드!`;
    } else {
      bannerText = '🛡️ 전원 방어! 모두 +4골드!';
    }

    ctx.sendEvent('ss:reveal', { scores, bannerText }, { reliable: true });
    renderUI();

    timer = setTimeout(() => {
      if (ended) return;
      if (round >= MAX_ROUNDS) {
        ended = true;
        const winner = findWinner(scores, ROLES);
        const res = { winner, scores, reason: `최종 골드: ${summaryText(ctx, ROLES, scores, 'G')}` };
        ctx.sendEvent('ss:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        const np = 12 + round * 3;
        ctx.sendEvent('ss:next', { round: round + 1, pot: np }, { reliable: true });
        beginRound(round + 1, np);
      }
    }, 1800);
  }

  function renderUI() {
    if (!statusEl || !bannerEl || !barsEl || !gridEl) return;
    statusEl.textContent = `라운드 ${round}/${MAX_ROUNDS} · 상자 보상 ${pot}G`;
    bannerEl.textContent = bannerText;
    renderScoreBars(barsEl, ctx, ROLES, scores, 60, 'G');
    gridEl.innerHTML = '';
    CHOICES.forEach((ch) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'party-choice-btn';
      b.textContent = `${ch.label} — ${ch.desc}`;
      b.disabled = ended || myPick !== null;
      b.addEventListener('click', () => {
        if (ended || myPick !== null) return;
        myPick = ch.id;
        picks[ctx.myRole] = ch.id;
        bannerText = `${ch.label} 선택 완료! 다른 플레이어 대기 중...`;
        ctx.sound.playClick();
        ctx.sendEvent('ss:pick', { choice: ch.id }, { reliable: true });
        renderUI();
        resolveHost();
      });
      gridEl.appendChild(b);
    });
  }

  return {
    init(context) {
      ctx = context;
      scores = zeroScores(ROLES);
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      bannerEl = document.createElement('div');
      bannerEl.className = 'party-light-banner';
      barsEl = document.createElement('div');
      barsEl.className = 'party-race-tracks';
      gridEl = document.createElement('div');
      gridEl.className = 'party-choice-grid';
      wrap.append(statusEl, bannerEl, barsEl, gridEl);
      ctx.container.appendChild(wrap);
    },
    start() { beginRound(1, 12); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'ss:pick') {
        picks[ev.role] = ev.payload.choice;
        resolveHost();
      } else if (ev.type === 'ss:reveal' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        bannerText = ev.payload.bannerText;
        renderUI();
      } else if (ev.type === 'ss:next' && ctx.myRole !== 'host') {
        beginRound(ev.payload.round, ev.payload.pot);
      } else if (ev.type === 'ss:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() { ended = true; if (timer) clearTimeout(timer); timer = null; },
  };
}

// ============================================================================
// 2. 파티 블랙잭 21 (blackjack) — 3라운드 21 이하 최고 합계 경쟁
// ============================================================================
function createPartyBlackjack(cap) {
  const ROLES = rolesFor(cap);
  const MAX_ROUNDS = 3;
  let ctx = null;
  let round = 1;
  let scores = null;
  let myCards = [];
  let standing = false;
  let doneMap = {};
  let bannerText = '';
  let timer = null;
  let ended = false;
  let statusEl = null;
  let bannerEl = null;
  let cardsEl = null;
  let hitBtn = null;
  let standBtn = null;

  function drawCard() {
    const pool = [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 11];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function handSum(cards) {
    let sum = cards.reduce((a, b) => a + b, 0);
    let aces = cards.filter((c) => c === 11).length;
    while (sum > 21 && aces > 0) { sum -= 10; aces -= 1; }
    return sum;
  }

  function beginRound(r) {
    round = r;
    myCards = [drawCard(), drawCard()];
    standing = false;
    doneMap = {};
    bannerText = `라운드 ${round}/${MAX_ROUNDS} · 21에 가장 가깝게 맞추세요! (21 초과 시 버스트)`;
    renderUI();
  }

  function finishStand() {
    if (standing || ended) return;
    standing = true;
    const total = handSum(myCards);
    doneMap[ctx.myRole] = total;
    bannerText = total > 21 ? `💥 버스트 (${total})! 다른 플레이어 대기 중...` : `✋ ${total}점으로 스탠드 완료! 대기 중...`;
    ctx.sendEvent('pbj:stand', { total }, { reliable: true });
    renderUI();
    resolveHost();
  }

  function resolveHost() {
    if (ctx.myRole !== 'host' || ended) return;
    if (ROLES.some((r) => doneMap[r] === undefined)) return;

    let best = -1;
    ROLES.forEach((r) => {
      const v = doneMap[r];
      if (v <= 21 && v > best) best = v;
    });
    const winners = best >= 0 ? ROLES.filter((r) => doneMap[r] === best) : [];
    winners.forEach((r) => { scores[r] += 1; });

    const detail = ROLES.map((r) => `${ctx.getPlayerName(r)}:${doneMap[r] > 21 ? '버스트' : doneMap[r]}`).join(' · ');
    bannerText = winners.length > 0
      ? `🏆 ${winners.map((r) => ctx.getPlayerName(r)).join(', ')} 라운드 승! (${detail})`
      : `💥 전원 버스트! (${detail})`;
    ctx.sendEvent('pbj:reveal', { scores, bannerText }, { reliable: true });
    renderUI();

    timer = setTimeout(() => {
      if (ended) return;
      if (round >= MAX_ROUNDS) {
        ended = true;
        const winner = findWinner(scores, ROLES);
        const res = { winner, scores, reason: `블랙잭 최종 승점: ${summaryText(ctx, ROLES, scores, '승')}` };
        ctx.sendEvent('pbj:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        ctx.sendEvent('pbj:next', { round: round + 1 }, { reliable: true });
        beginRound(round + 1);
      }
    }, 1900);
  }

  function renderUI() {
    if (!statusEl || !bannerEl || !cardsEl || !hitBtn || !standBtn) return;
    statusEl.textContent = `라운드 ${round}/${MAX_ROUNDS} · ${summaryText(ctx, ROLES, scores, '승')}`;
    bannerEl.textContent = bannerText;
    const sum = handSum(myCards);
    cardsEl.innerHTML = `
      <div class="bj-cards-row">${myCards.map((c) => `<div class="bj-card">${c === 11 ? 'A' : c}</div>`).join('')}</div>
      <div class="bj-total">현재 합계: ${sum}${sum > 21 ? ' (버스트!)' : sum === 21 ? ' (블랙잭!)' : ''}</div>
    `;
    hitBtn.disabled = ended || standing || sum >= 21;
    standBtn.disabled = ended || standing;
  }

  return {
    init(context) {
      ctx = context;
      scores = zeroScores(ROLES);
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      bannerEl = document.createElement('div');
      bannerEl.className = 'party-light-banner';
      cardsEl = document.createElement('div');
      cardsEl.className = 'bj-area';
      const row = document.createElement('div');
      row.className = 'party-choice-grid';
      hitBtn = document.createElement('button');
      hitBtn.type = 'button';
      hitBtn.className = 'btn-primary btn-lg';
      hitBtn.textContent = '카드 더 받기 (히트)';
      hitBtn.addEventListener('click', () => {
        if (ended || standing) return;
        myCards.push(drawCard());
        ctx.sound.playClick();
        if (handSum(myCards) >= 21) finishStand();
        else renderUI();
      });
      standBtn = document.createElement('button');
      standBtn.type = 'button';
      standBtn.className = 'btn-secondary btn-lg';
      standBtn.textContent = '멈추기 (스탠드)';
      standBtn.addEventListener('click', () => {
        ctx.sound.playReady(true);
        finishStand();
      });
      row.append(hitBtn, standBtn);
      wrap.append(statusEl, bannerEl, cardsEl, row);
      ctx.container.appendChild(wrap);
    },
    start() { beginRound(1); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'pbj:stand') {
        doneMap[ev.role] = ev.payload.total;
        resolveHost();
      } else if (ev.type === 'pbj:reveal' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        bannerText = ev.payload.bannerText;
        renderUI();
      } else if (ev.type === 'pbj:next' && ctx.myRole !== 'host') {
        beginRound(ev.payload.round);
      } else if (ev.type === 'pbj:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() { ended = true; if (timer) clearTimeout(timer); timer = null; },
  };
}

// ============================================================================
// 3. 숨은 이모지 찾기 (emoji_hunt) — 5×5 격자 속 유일한 목표 이모지 최속 터치
// ============================================================================
function createEmojiHunt(cap) {
  const ROLES = rolesFor(cap);
  const MAX_ROUNDS = 5;
  const PAIRS = [
    ['😀', '😃'], ['🐶', '🐺'], ['🍎', '🍅'], ['🌙', '🍌'],
    ['⭐', '🌟'], ['🍀', '🌿'], ['🦊', '🐱'], ['💎', '🔷'],
  ];
  let ctx = null;
  let round = 1;
  let scores = null;
  let cells = [];
  let targetIdx = 0;
  let targetChar = '';
  let locked = false;
  let timer = null;
  let ended = false;
  let statusEl = null;
  let bannerEl = null;
  let gridEl = null;

  function makeRound(r) {
    const [base, odd] = PAIRS[Math.floor(Math.random() * PAIRS.length)];
    const tIdx = Math.floor(Math.random() * 25);
    const list = Array.from({ length: 25 }, (_, i) => (i === tIdx ? odd : base));
    return { round: r, list, targetIdx: tIdx, targetChar: odd };
  }

  function applyRound(d) {
    round = d.round;
    cells = d.list;
    targetIdx = d.targetIdx;
    targetChar = d.targetChar;
    locked = false;
    renderUI(`라운드 ${round}/${MAX_ROUNDS} · 숨어있는 "${targetChar}" 을 가장 빨리 누르세요!`);
  }

  function resolveHitHost(role, idx, rNum) {
    if (ended || locked || rNum !== round || idx !== targetIdx) return;
    locked = true;
    scores[role] += 1;
    ctx.sound.playScore();
    const note = `⚡ ${ctx.getPlayerName(role)} 님이 "${targetChar}" 발견! +1점`;
    ctx.sendEvent('eh:hit', { scores, note }, { reliable: true });
    renderUI(note);

    timer = setTimeout(() => {
      if (ended) return;
      if (round >= MAX_ROUNDS) {
        ended = true;
        const winner = findWinner(scores, ROLES);
        const res = { winner, scores, reason: `숨은 이모지 찾기 결과: ${summaryText(ctx, ROLES, scores)}` };
        ctx.sendEvent('eh:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        const nxt = makeRound(round + 1);
        ctx.sendEvent('eh:round', nxt, { reliable: true });
        applyRound(nxt);
      }
    }, 1100);
  }

  function renderUI(note = '') {
    if (!statusEl || !bannerEl || !gridEl) return;
    statusEl.textContent = summaryText(ctx, ROLES, scores);
    if (note) bannerEl.textContent = note;
    gridEl.innerHTML = '';
    cells.forEach((ch, idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'party-bingo-cell';
      b.style.fontSize = '1.35rem';
      b.textContent = ch;
      b.disabled = ended || locked;
      b.addEventListener('click', () => {
        if (ended || locked) return;
        if (idx !== targetIdx) { ctx.sound.playError(); return; }
        if (ctx.myRole === 'host') resolveHitHost('host', idx, round);
        else ctx.sendEvent('eh:click', { idx, round }, { reliable: true });
      });
      gridEl.appendChild(b);
    });
  }

  return {
    init(context) {
      ctx = context;
      scores = zeroScores(ROLES);
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      bannerEl = document.createElement('div');
      bannerEl.className = 'party-light-banner';
      gridEl = document.createElement('div');
      gridEl.className = 'party-bingo-grid';
      wrap.append(statusEl, bannerEl, gridEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        const first = makeRound(1);
        ctx.sendEvent('eh:round', first, { reliable: true });
        applyRound(first);
      }
    },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'eh:round' && ctx.myRole !== 'host') applyRound(ev.payload);
      else if (ev.type === 'eh:click' && ctx.myRole === 'host') resolveHitHost(ev.role, ev.payload.idx, ev.payload.round);
      else if (ev.type === 'eh:hit' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        locked = true;
        ctx.sound.playScore();
        renderUI(ev.payload.note);
      } else if (ev.type === 'eh:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() { ended = true; if (timer) clearTimeout(timer); timer = null; },
  };
}

// ============================================================================
// 4. 순간 숫자 기억 (memorynum) — 4→8자리 숫자 1.5초 암기 후 최속 정확 입력
// ============================================================================
function createMemoryNum(cap) {
  const ROLES = rolesFor(cap);
  const MAX_ROUNDS = 5;
  let ctx = null;
  let round = 1;
  let scores = null;
  let secret = '';
  let phase = 'memorize'; // 'memorize' | 'input' | 'reveal'
  let myInput = '';
  let solved = false;
  let timers = [];
  let ended = false;
  let statusEl = null;
  let displayEl = null;
  let padEl = null;

  function addTimer(fn, ms) {
    const id = setTimeout(fn, ms);
    timers.push(id);
    return id;
  }

  function clearTimers() {
    timers.forEach((id) => clearTimeout(id));
    timers = [];
  }

  function makeNum(r) {
    const len = 3 + r; // 4, 5, 6, 7, 8자리
    let s = '';
    for (let i = 0; i < len; i += 1) s += String(Math.floor(Math.random() * 10));
    return { round: r, secret: s };
  }

  function applyRound(d) {
    clearTimers();
    round = d.round;
    secret = d.secret;
    phase = 'memorize';
    myInput = '';
    solved = false;
    renderUI();
    addTimer(() => {
      if (ended || phase !== 'memorize') return;
      phase = 'input';
      renderUI();
    }, 1600);
  }

  function handleSolveHost(role, rNum) {
    if (ended || solved || rNum !== round) return;
    solved = true;
    phase = 'reveal';
    scores[role] += 1;
    ctx.sound.playScore();
    const note = `🧠 ${ctx.getPlayerName(role)} 님 정답 (${secret}) +1점!`;
    ctx.sendEvent('mn:hit', { scores, note }, { reliable: true });
    renderUI(note);

    addTimer(() => {
      if (ended) return;
      if (round >= MAX_ROUNDS) {
        ended = true;
        const winner = findWinner(scores, ROLES);
        const res = { winner, scores, reason: `순간 숫자 기억 결과: ${summaryText(ctx, ROLES, scores)}` };
        ctx.sendEvent('mn:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        const nxt = makeNum(round + 1);
        ctx.sendEvent('mn:round', nxt, { reliable: true });
        applyRound(nxt);
      }
    }, 1400);
  }

  function pressDigit(d) {
    if (ended || phase !== 'input' || solved) return;
    if (d === 'C') { myInput = ''; renderUI(); return; }
    if (myInput.length >= secret.length) return;
    myInput += d;
    ctx.sound.playClick();
    if (myInput === secret) {
      if (ctx.myRole === 'host') handleSolveHost('host', round);
      else ctx.sendEvent('mn:solve', { round }, { reliable: true });
    } else if (myInput.length === secret.length) {
      ctx.sound.playError();
      myInput = '';
    }
    renderUI();
  }

  function renderUI(note = '') {
    if (!statusEl || !displayEl || !padEl) return;
    statusEl.textContent = `라운드 ${round}/${MAX_ROUNDS} (${secret.length}자리) · ${summaryText(ctx, ROLES, scores)}`;
    if (note) {
      displayEl.textContent = note;
    } else if (phase === 'memorize') {
      displayEl.textContent = `👀 암기하세요: ${secret}`;
    } else {
      displayEl.textContent = `입력: ${myInput || '_'.repeat(secret.length)}`;
    }
    padEl.querySelectorAll('button').forEach((b) => {
      b.disabled = ended || phase !== 'input' || solved;
    });
  }

  return {
    init(context) {
      ctx = context;
      scores = zeroScores(ROLES);
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      displayEl = document.createElement('div');
      displayEl.className = 'party-light-banner';
      displayEl.style.fontFamily = 'var(--font-mono)';
      displayEl.style.letterSpacing = '0.14em';
      padEl = document.createElement('div');
      padEl.className = 'party-choice-grid is-five';
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'C'].forEach((k) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'party-choice-btn';
        b.textContent = k === 'C' ? '지우기' : k;
        b.addEventListener('click', () => pressDigit(k));
        padEl.appendChild(b);
      });
      wrap.append(statusEl, displayEl, padEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        const first = makeNum(1);
        ctx.sendEvent('mn:round', first, { reliable: true });
        applyRound(first);
      }
    },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'mn:round' && ctx.myRole !== 'host') applyRound(ev.payload);
      else if (ev.type === 'mn:solve' && ctx.myRole === 'host') handleSolveHost(ev.role, ev.payload.round);
      else if (ev.type === 'mn:hit' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        solved = true;
        phase = 'reveal';
        ctx.sound.playScore();
        renderUI(ev.payload.note);
      } else if (ev.type === 'mn:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() { ended = true; clearTimers(); },
  };
}

// ============================================================================
// 5. 초성 스피드 퀴즈 (chosung) — 6라운드 초성 매칭 최속 선택
// ============================================================================
function createChosungQuiz(cap) {
  const ROLES = rolesFor(cap);
  const MAX_ROUNDS = 6;
  const QUESTIONS = [
    { hint: 'ㅅㄱ', ans: '사과', decoys: ['수박', '딸기', '바나나', '포도', '망고'] },
    { hint: 'ㅎㄱ', ans: '한국', decoys: ['하늘', '바다', '태양', '달빛', '구름'] },
    { hint: 'ㅋㅍㅌ', ans: '컴퓨터', decoys: ['키보드', '마우스', '모니터', '스마트', '태블릿'] },
    { hint: 'ㅂㅇㄱ', ans: '비행기', decoys: ['자동차', '지하철', '기차역', '자전거', '오토바'] },
    { hint: 'ㅇㄹㅋ', ans: '아레나', decoys: ['올림픽', '경기장', '우승컵', '챔피언', '토너먼'] },
    { hint: 'ㅈㅇㄱ', ans: '지우개', decoys: ['연필통', '공책장', '교과서', '색연필', '가방끈'] },
    { hint: 'ㅎㅂㄱ', ans: '햄버거', decoys: ['피자빵', '김밥천', '떡볶이', '라면국', '치킨무'] },
    { hint: 'ㅁㄴㄱㅇ', ans: '미니게임', decoys: ['보드게임', '카드놀이', '퍼즐조각', '오목대결', '에어하키'] },
    { hint: 'ㅂㄱㅅ', ans: '번개손', decoys: ['바람돌', '천둥소리', '태풍주의', '폭풍질주', '우주선'] },
  ];
  let ctx = null;
  let round = 1;
  let scores = null;
  let current = null;
  let locked = false;
  let timer = null;
  let ended = false;
  let statusEl = null;
  let promptEl = null;
  let gridEl = null;

  function makeQ(r) {
    const q = QUESTIONS[(r * 3 + Math.floor(Math.random() * QUESTIONS.length)) % QUESTIONS.length];
    const opts = [q.ans, ...q.decoys].sort(() => Math.random() - 0.5);
    return { round: r, hint: q.hint, ans: q.ans, opts };
  }

  function applyQ(q) {
    round = q.round;
    current = q;
    locked = false;
    renderUI(`초성 [ ${q.hint} ] 에 맞는 단어를 고르세요!`);
  }

  function resolveHost(role, word, rNum) {
    if (ended || locked || rNum !== round || word !== current.ans) return;
    locked = true;
    scores[role] += 1;
    ctx.sound.playScore();
    const note = `✨ ${ctx.getPlayerName(role)} 님 정답 [${word}] +1점!`;
    ctx.sendEvent('cs:hit', { scores, note }, { reliable: true });
    renderUI(note);

    timer = setTimeout(() => {
      if (ended) return;
      if (round >= MAX_ROUNDS) {
        ended = true;
        const winner = findWinner(scores, ROLES);
        const res = { winner, scores, reason: `초성 스피드 퀴즈 결과: ${summaryText(ctx, ROLES, scores)}` };
        ctx.sendEvent('cs:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        const nxt = makeQ(round + 1);
        ctx.sendEvent('cs:q', nxt, { reliable: true });
        applyQ(nxt);
      }
    }, 1100);
  }

  function renderUI(note = '') {
    if (!statusEl || !promptEl || !gridEl || !current) return;
    statusEl.textContent = `라운드 ${round}/${MAX_ROUNDS} · ${summaryText(ctx, ROLES, scores)}`;
    if (note) promptEl.textContent = note;
    gridEl.innerHTML = '';
    current.opts.forEach((word) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'party-choice-btn';
      b.textContent = word;
      b.disabled = ended || locked;
      b.addEventListener('click', () => {
        if (ended || locked) return;
        if (word !== current.ans) { ctx.sound.playError(); return; }
        if (ctx.myRole === 'host') resolveHost('host', word, round);
        else ctx.sendEvent('cs:pick', { word, round }, { reliable: true });
      });
      gridEl.appendChild(b);
    });
  }

  return {
    init(context) {
      ctx = context;
      scores = zeroScores(ROLES);
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      promptEl = document.createElement('div');
      promptEl.className = 'party-light-banner';
      gridEl = document.createElement('div');
      gridEl.className = 'party-choice-grid is-six';
      wrap.append(statusEl, promptEl, gridEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        const q = makeQ(1);
        ctx.sendEvent('cs:q', q, { reliable: true });
        applyQ(q);
      }
    },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'cs:q' && ctx.myRole !== 'host') applyQ(ev.payload);
      else if (ev.type === 'cs:pick' && ctx.myRole === 'host') resolveHost(ev.role, ev.payload.word, ev.payload.round);
      else if (ev.type === 'cs:hit' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        locked = true;
        ctx.sound.playScore();
        renderUI(ev.payload.note);
      } else if (ev.type === 'cs:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() { ended = true; if (timer) clearTimeout(timer); timer = null; },
  };
}

// ============================================================================
// 6. 타이밍 타워 쌓기 (tower) — 10층 캔버스 스태커
// ============================================================================
function createTimingTower(cap) {
  const ROLES = rolesFor(cap);
  const MAX_FLOORS = 10;
  let ctx = null;
  let canvas = null;
  let g = null;
  let statusEl = null;
  let dropBtn = null;
  let rafId = null;
  let stack = [];
  let moving = { x: 40, w: 140, dir: 1, speed: 2.6 };
  let myScore = 0;
  let myDone = false;
  let live = null;
  let finalMap = null;
  let ended = false;

  function draw() {
    if (!g) return;
    const W = 300;
    const H = 280;
    g.fillStyle = '#0f172a';
    g.fillRect(0, 0, W, H);
    const bh = 22;
    stack.forEach((b, i) => {
      g.fillStyle = `hsl(${200 + i * 14}, 82%, 58%)`;
      g.fillRect(b.x, H - (i + 1) * bh - 8, b.w, bh - 2);
    });
    if (!myDone) {
      g.fillStyle = '#fbbf24';
      g.fillRect(moving.x, H - (stack.length + 1) * bh - 8, moving.w, bh - 2);
    }
  }

  function loop() {
    if (ended) return;
    if (!myDone) {
      moving.x += moving.dir * moving.speed;
      if (moving.x <= 10) { moving.x = 10; moving.dir = 1; }
      if (moving.x + moving.w >= 290) { moving.x = 290 - moving.w; moving.dir = -1; }
    }
    draw();
    rafId = requestAnimationFrame(loop);
  }

  function tryFinishHost() {
    if (ctx.myRole !== 'host' || ended) return;
    if (ROLES.some((r) => finalMap[r] === null)) return;
    const winner = findWinner(finalMap, ROLES);
    const res = { winner, scores: finalMap, reason: `타워 정밀도 점수: ${summaryText(ctx, ROLES, finalMap)}` };
    ctx.sendEvent('twr:end', res, { reliable: true });
    ended = true;
    ctx.finish(res);
  }

  function drop() {
    if (ended || myDone) return;
    const prev = stack[stack.length - 1];
    const left = Math.max(prev.x, moving.x);
    const right = Math.min(prev.x + prev.w, moving.x + moving.w);
    const overlap = right - left;
    if (overlap <= 4) {
      ctx.sound.playError();
      myDone = true;
    } else {
      stack.push({ x: left, w: overlap });
      myScore += Math.round(overlap / 2) + 10;
      ctx.sound.playScore();
      if (stack.length >= MAX_FLOORS + 1) myDone = true;
      else {
        moving = { x: 20, w: overlap, dir: 1, speed: Math.min(6.4, 2.7 + stack.length * 0.35) };
      }
    }
    live[ctx.myRole] = myScore;
    ctx.sendEvent('twr:prog', { score: myScore }, { reliable: false });
    if (myDone) {
      finalMap[ctx.myRole] = myScore;
      ctx.sendEvent('twr:done', { score: myScore }, { reliable: true });
      tryFinishHost();
    }
    updateUI();
  }

  function updateUI() {
    if (!statusEl || !dropBtn) return;
    statusEl.textContent = `${stack.length - 1}/${MAX_FLOORS}층 · ${summaryText(ctx, ROLES, live)}`;
    dropBtn.textContent = myDone ? '쌓기 완료! 다른 플레이어 대기 중...' : '⬇️ 지금 블록 쌓기!';
    dropBtn.disabled = ended || myDone;
  }

  return {
    init(context) {
      ctx = context;
      live = zeroScores(ROLES);
      finalMap = {};
      ROLES.forEach((r) => { finalMap[r] = null; });
      stack = [{ x: 80, w: 140 }];
      moving = { x: 20, w: 140, dir: 1, speed: 2.7 };
      myScore = 0;
      myDone = false;
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      canvas = document.createElement('canvas');
      canvas.className = 'game-board-canvas';
      canvas.width = 300;
      canvas.height = 280;
      canvas.style.width = '300px';
      canvas.style.height = '280px';
      canvas.draggable = false;
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      canvas.addEventListener('dragstart', (e) => e.preventDefault());
      canvas.addEventListener('click', drop);
      g = canvas.getContext('2d');
      dropBtn = document.createElement('button');
      dropBtn.type = 'button';
      dropBtn.className = 'btn-primary btn-lg';
      dropBtn.addEventListener('click', drop);
      wrap.append(statusEl, canvas, dropBtn);
      ctx.container.appendChild(wrap);
    },
    start() { updateUI(); rafId = requestAnimationFrame(loop); },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'twr:prog') { live[ev.role] = ev.payload.score; updateUI(); }
      else if (ev.type === 'twr:done') {
        live[ev.role] = ev.payload.score;
        finalMap[ev.role] = ev.payload.score;
        updateUI();
        tryFinishHost();
      } else if (ev.type === 'twr:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() { ended = true; if (rafId) cancelAnimationFrame(rafId); rafId = null; },
  };
}

// ============================================================================
// 7. 파티 스피드 다트 (darts) — 4발 합산 다트 대결
// ============================================================================
function createPartyDarts(cap) {
  const ROLES = rolesFor(cap);
  const MAX_DARTS = 4;
  let ctx = null;
  let canvas = null;
  let g = null;
  let statusEl = null;
  let btn = null;
  let rafId = null;
  let phase = 'aimX';
  let ax = 0.5;
  let ay = 0.5;
  let t = 0;
  let shots = [];
  let myScore = 0;
  let live = null;
  let finalMap = null;
  let ended = false;

  function ptsOf(x, y) {
    const d = Math.hypot(x - 0.5, y - 0.5);
    if (d <= 0.06) return 50;
    if (d <= 0.14) return 30;
    if (d <= 0.25) return 20;
    if (d <= 0.36) return 10;
    return 5;
  }

  function draw() {
    if (!g) return;
    const W = 280;
    const H = 280;
    g.fillStyle = '#0f172a';
    g.fillRect(0, 0, W, H);
    [[0.44, '#334155'], [0.36, '#f8fafc'], [0.25, '#0ea5e9'], [0.14, '#f59e0b'], [0.06, '#ef4444']].forEach(([r, col]) => {
      g.fillStyle = col;
      g.beginPath();
      g.arc(W / 2, H / 2, r * W, 0, Math.PI * 2);
      g.fill();
    });
    shots.forEach((s) => {
      g.fillStyle = '#10b981';
      g.beginPath();
      g.arc(s.x * W, s.y * H, 5, 0, Math.PI * 2);
      g.fill();
    });
    if (phase !== 'done') {
      g.strokeStyle = '#38bdf8';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(ax * W, 0);
      g.lineTo(ax * W, H);
      g.stroke();
      if (phase === 'aimY') {
        g.strokeStyle = '#fb7185';
        g.beginPath();
        g.moveTo(0, ay * H);
        g.lineTo(W, ay * H);
        g.stroke();
      }
    }
  }

  function loop() {
    if (ended) return;
    t += 0.048;
    if (phase === 'aimX') ax = 0.5 + Math.sin(t * 1.4) * 0.43;
    else if (phase === 'aimY') ay = 0.5 + Math.sin(t * 1.6) * 0.43;
    draw();
    rafId = requestAnimationFrame(loop);
  }

  function tryFinishHost() {
    if (ctx.myRole !== 'host' || ended) return;
    if (ROLES.some((r) => finalMap[r] === null)) return;
    const winner = findWinner(finalMap, ROLES);
    const res = { winner, scores: finalMap, reason: `파티 다트 4발 합계: ${summaryText(ctx, ROLES, finalMap)}` };
    ctx.sendEvent('pdart:end', res, { reliable: true });
    ended = true;
    ctx.finish(res);
  }

  function tap() {
    if (ended || phase === 'done') return;
    if (phase === 'aimX') { phase = 'aimY'; ctx.sound.playClick(); }
    else {
      const p = ptsOf(ax, ay);
      shots.push({ x: ax, y: ay });
      myScore += p;
      live[ctx.myRole] = myScore;
      ctx.sound.playScore();
      ctx.sendEvent('pdart:prog', { score: myScore }, { reliable: false });
      if (shots.length >= MAX_DARTS) {
        phase = 'done';
        finalMap[ctx.myRole] = myScore;
        ctx.sendEvent('pdart:done', { score: myScore }, { reliable: true });
        tryFinishHost();
      } else phase = 'aimX';
    }
    updateUI();
  }

  function updateUI() {
    if (!statusEl || !btn) return;
    statusEl.textContent = `${shots.length}/${MAX_DARTS}발 · ${summaryText(ctx, ROLES, live)}`;
    btn.textContent = phase === 'aimX' ? '1단계: 가로 고정' : phase === 'aimY' ? '2단계: 발사! 🎯' : '완료! 대기 중...';
    btn.disabled = ended || phase === 'done';
  }

  return {
    init(context) {
      ctx = context;
      live = zeroScores(ROLES);
      finalMap = {};
      ROLES.forEach((r) => { finalMap[r] = null; });
      phase = 'aimX';
      shots = [];
      myScore = 0;
      t = Math.random() * 5;
      ended = false;

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'arcade-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      canvas = document.createElement('canvas');
      canvas.className = 'game-board-canvas';
      canvas.width = 280;
      canvas.height = 280;
      canvas.style.width = '280px';
      canvas.style.height = '280px';
      canvas.draggable = false;
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      canvas.addEventListener('dragstart', (e) => e.preventDefault());
      canvas.addEventListener('click', tap);
      g = canvas.getContext('2d');
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-primary btn-lg';
      btn.addEventListener('click', tap);
      wrap.append(statusEl, canvas, btn);
      ctx.container.appendChild(wrap);
    },
    start() { updateUI(); rafId = requestAnimationFrame(loop); },
    render() { draw(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'pdart:prog') { live[ev.role] = ev.payload.score; updateUI(); }
      else if (ev.type === 'pdart:done') {
        live[ev.role] = ev.payload.score;
        finalMap[ev.role] = ev.payload.score;
        updateUI();
        tryFinishHost();
      } else if (ev.type === 'pdart:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() { ended = true; if (rafId) cancelAnimationFrame(rafId); rafId = null; },
  };
}

// ============================================================================
// 8. 스피드 야추 롤 (yacht) — 4라운드 동시 주사위 5개 + 1회 리롤
// ============================================================================
function createSpeedYacht(cap) {
  const ROLES = rolesFor(cap);
  const MAX_ROUNDS = 4;
  const FACES = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
  let ctx = null;
  let round = 1;
  let scores = null;
  let dice = [];
  let held = [false, false, false, false, false];
  let rerolled = false;
  let locked = false;
  let doneMap = {};
  let bannerText = '';
  let timer = null;
  let ended = false;
  let statusEl = null;
  let bannerEl = null;
  let diceEl = null;
  let rerollBtn = null;
  let submitBtn = null;

  function evalDice(d) {
    const sum = d.reduce((a, b) => a + b, 0);
    const m = {};
    d.forEach((v) => { m[v] = (m[v] || 0) + 1; });
    const c = Object.values(m).sort((a, b) => b - a);
    if (c[0] === 5) return { pts: 50, tag: '야추!(+50)' };
    if (c[0] === 4) return { pts: sum + 18, tag: '포카드!' };
    if (c[0] === 3 && c[1] === 2) return { pts: 30, tag: '풀하우스!' };
    if (c[0] === 3) return { pts: sum + 8, tag: '트리플!' };
    return { pts: sum, tag: '합계' };
  }

  function beginRound(r) {
    round = r;
    dice = Array.from({ length: 5 }, () => 1 + Math.floor(Math.random() * 6));
    held = [false, false, false, false, false];
    rerolled = false;
    locked = false;
    doneMap = {};
    bannerText = `라운드 ${round}/${MAX_ROUNDS} · 고정할 주사위를 누른 뒤 1회 리롤하거나 확정하세요!`;
    renderUI();
  }

  function resolveHost() {
    if (ctx.myRole !== 'host' || ended) return;
    if (ROLES.some((r) => doneMap[r] === undefined)) return;
    ROLES.forEach((r) => { scores[r] += doneMap[r].pts; });
    bannerText = ROLES.map((r) => `${ctx.getPlayerName(r)} +${doneMap[r].pts}(${doneMap[r].tag})`).join(' · ');
    ctx.sendEvent('sy:reveal', { scores, bannerText }, { reliable: true });
    renderUI();

    timer = setTimeout(() => {
      if (ended) return;
      if (round >= MAX_ROUNDS) {
        ended = true;
        const winner = findWinner(scores, ROLES);
        const res = { winner, scores, reason: `스피드 야추 최종 합산: ${summaryText(ctx, ROLES, scores)}` };
        ctx.sendEvent('sy:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        ctx.sendEvent('sy:next', { round: round + 1 }, { reliable: true });
        beginRound(round + 1);
      }
    }, 1700);
  }

  function renderUI() {
    if (!statusEl || !bannerEl || !diceEl || !rerollBtn || !submitBtn) return;
    statusEl.textContent = `라운드 ${round}/${MAX_ROUNDS} · ${summaryText(ctx, ROLES, scores)}`;
    bannerEl.textContent = bannerText;
    diceEl.innerHTML = '';
    dice.forEach((v, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `yacht-die${held[i] ? ' is-held' : ''}`;
      b.textContent = FACES[v];
      b.disabled = ended || locked || rerolled;
      b.addEventListener('click', () => {
        held[i] = !held[i];
        ctx.sound.playClick();
        renderUI();
      });
      diceEl.appendChild(b);
    });
    const ev = evalDice(dice);
    rerollBtn.disabled = ended || locked || rerolled;
    submitBtn.disabled = ended || locked;
    submitBtn.textContent = locked ? '확정 완료! 대기 중...' : `현재 조합 확정 (${ev.tag} ${ev.pts}점)`;
  }

  return {
    init(context) {
      ctx = context;
      scores = zeroScores(ROLES);
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      bannerEl = document.createElement('div');
      bannerEl.className = 'party-light-banner';
      diceEl = document.createElement('div');
      diceEl.className = 'yacht-dice-row';
      const row = document.createElement('div');
      row.className = 'party-choice-grid';
      rerollBtn = document.createElement('button');
      rerollBtn.type = 'button';
      rerollBtn.className = 'btn-secondary btn-lg';
      rerollBtn.textContent = '🎲 선택 외 리롤 (1회)';
      rerollBtn.addEventListener('click', () => {
        if (ended || locked || rerolled) return;
        dice = dice.map((v, i) => (held[i] ? v : 1 + Math.floor(Math.random() * 6)));
        rerolled = true;
        ctx.sound.playClick();
        renderUI();
      });
      submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'btn-primary btn-lg';
      submitBtn.addEventListener('click', () => {
        if (ended || locked) return;
        locked = true;
        const result = evalDice(dice);
        doneMap[ctx.myRole] = result;
        ctx.sound.playScore();
        ctx.sendEvent('sy:done', result, { reliable: true });
        renderUI();
        resolveHost();
      });
      row.append(rerollBtn, submitBtn);
      wrap.append(statusEl, bannerEl, diceEl, row);
      ctx.container.appendChild(wrap);
    },
    start() { beginRound(1); },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'sy:done') { doneMap[ev.role] = ev.payload; resolveHost(); }
      else if (ev.type === 'sy:reveal' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        bannerText = ev.payload.bannerText;
        renderUI();
      } else if (ev.type === 'sy:next' && ctx.myRole !== 'host') beginRound(ev.payload.round);
      else if (ev.type === 'sy:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() { ended = true; if (timer) clearTimeout(timer); timer = null; },
  };
}

// ============================================================================
// 9. 파워 게이지 크래시 (powerbar) — 5라운드 황금 구간 정밀 멈추기
// ============================================================================
function createPowerBar(cap) {
  const ROLES = rolesFor(cap);
  const MAX_ROUNDS = 5;
  let ctx = null;
  let round = 1;
  let scores = null;
  let pos = 50;
  let t = 0;
  let stopped = false;
  let doneMap = {};
  let rafId = null;
  let timer = null;
  let ended = false;
  let statusEl = null;
  let cursorEl = null;
  let barsEl = null;
  let stopBtn = null;

  function beginRound(r) {
    round = r;
    stopped = false;
    doneMap = {};
    t = Math.random() * 6;
    updateUI();
  }

  function loop() {
    if (ended) return;
    if (!stopped) {
      t += 0.052 + round * 0.012;
      pos = 50 + Math.sin(t * 1.45) * 48;
      if (cursorEl) cursorEl.style.left = `${pos}%`;
    }
    rafId = requestAnimationFrame(loop);
  }

  function resolveHost() {
    if (ctx.myRole !== 'host' || ended) return;
    if (ROLES.some((r) => doneMap[r] === undefined)) return;
    ROLES.forEach((r) => { scores[r] += doneMap[r]; });
    ctx.sendEvent('pb:reveal', { scores }, { reliable: true });
    updateUI();

    timer = setTimeout(() => {
      if (ended) return;
      if (round >= MAX_ROUNDS) {
        ended = true;
        const winner = findWinner(scores, ROLES);
        const res = { winner, scores, reason: `파워 게이지 누적: ${summaryText(ctx, ROLES, scores)}` };
        ctx.sendEvent('pb:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        ctx.sendEvent('pb:next', { round: round + 1 }, { reliable: true });
        beginRound(round + 1);
      }
    }, 1200);
  }

  function updateUI() {
    if (!statusEl || !barsEl || !stopBtn) return;
    statusEl.textContent = `라운드 ${round}/${MAX_ROUNDS} · 중앙 초록 구간에 정확히 멈추세요!`;
    renderScoreBars(barsEl, ctx, ROLES, scores, 500, '점');
    stopBtn.textContent = stopped ? `기록 완료 (+${doneMap[ctx.myRole] ?? 0}점) · 대기 중` : '⚡ 지금 멈추기!';
    stopBtn.disabled = ended || stopped;
  }

  return {
    init(context) {
      ctx = context;
      scores = zeroScores(ROLES);
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      const track = document.createElement('div');
      track.className = 'party-rhythm-track';
      const zone = document.createElement('div');
      zone.className = 'party-rhythm-zone';
      cursorEl = document.createElement('div');
      cursorEl.className = 'party-rhythm-cursor';
      track.append(zone, cursorEl);
      stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'btn-primary btn-lg';
      stopBtn.addEventListener('click', () => {
        if (ended || stopped) return;
        stopped = true;
        const pts = Math.max(5, Math.round(100 - Math.abs(pos - 50) * 2.1));
        doneMap[ctx.myRole] = pts;
        ctx.sound.playScore();
        ctx.sendEvent('pb:stop', { pts }, { reliable: true });
        updateUI();
        resolveHost();
      });
      barsEl = document.createElement('div');
      barsEl.className = 'party-race-tracks';
      wrap.append(statusEl, track, stopBtn, barsEl);
      ctx.container.appendChild(wrap);
    },
    start() { beginRound(1); rafId = requestAnimationFrame(loop); },
    render() { updateUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'pb:stop') { doneMap[ev.role] = ev.payload.pts; resolveHost(); }
      else if (ev.type === 'pb:reveal' && ctx.myRole !== 'host') { scores = ev.payload.scores; updateUI(); }
      else if (ev.type === 'pb:next' && ctx.myRole !== 'host') beginRound(ev.payload.round);
      else if (ev.type === 'pb:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timer) clearTimeout(timer);
      rafId = null;
      timer = null;
    },
  };
}

// ============================================================================
// 10. 미스터리 박스 심리전 (auction_box) — 4개 상자 동시 선택 (단독 독식 / 중복 분배)
// ============================================================================
function createMysteryBox(cap) {
  const ROLES = rolesFor(cap);
  const MAX_ROUNDS = 5;
  let ctx = null;
  let round = 1;
  let boxes = [];
  let scores = null;
  let picks = {};
  let myPick = null;
  let bannerText = '';
  let timer = null;
  let ended = false;
  let statusEl = null;
  let bannerEl = null;
  let barsEl = null;
  let gridEl = null;

  function makeBoxes() {
    const vals = [18, 12, 8, -4].sort(() => Math.random() - 0.5);
    return vals.map((v, i) => ({
      id: i,
      val: v,
      label: v >= 15 ? `👑 대보물 (+${v})` : v >= 10 ? `💎 보석 (+${v})` : v > 0 ? `🪙 은화 (+${v})` : `💣 함정 (${v})`,
    }));
  }

  function applyRound(r, bList) {
    round = r;
    boxes = bList;
    picks = {};
    myPick = null;
    bannerText = `라운드 ${round}/${MAX_ROUNDS} · 단독 선택 시 독식, 겹치면 나눠 갖습니다!`;
    renderUI();
  }

  function resolveHost() {
    if (ctx.myRole !== 'host' || ended) return;
    if (ROLES.some((r) => picks[r] === undefined)) return;

    const groups = [[], [], [], []];
    ROLES.forEach((r) => groups[picks[r]].push(r));
    const logs = [];
    groups.forEach((who, idx) => {
      if (who.length === 0) return;
      const box = boxes[idx];
      const share = Math.round(box.val / who.length);
      who.forEach((r) => { scores[r] += share; });
      logs.push(`${box.label}: ${who.map((r) => ctx.getPlayerName(r)).join(', ')}(${share >= 0 ? '+' : ''}${share})`);
    });

    bannerText = logs.join(' | ');
    ctx.sendEvent('mb:reveal', { scores, bannerText }, { reliable: true });
    renderUI();

    timer = setTimeout(() => {
      if (ended) return;
      if (round >= MAX_ROUNDS) {
        ended = true;
        const winner = findWinner(scores, ROLES);
        const res = { winner, scores, reason: `미스터리 박스 최종 점수: ${summaryText(ctx, ROLES, scores)}` };
        ctx.sendEvent('mb:end', res, { reliable: true });
        ctx.finish(res);
      } else {
        const nb = makeBoxes();
        ctx.sendEvent('mb:next', { round: round + 1, boxes: nb }, { reliable: true });
        applyRound(round + 1, nb);
      }
    }, 1900);
  }

  function renderUI() {
    if (!statusEl || !bannerEl || !barsEl || !gridEl) return;
    statusEl.textContent = `라운드 ${round}/${MAX_ROUNDS} · 보물 상자를 고르세요`;
    bannerEl.textContent = bannerText;
    renderScoreBars(barsEl, ctx, ROLES, scores, 65, '점');
    gridEl.innerHTML = '';
    boxes.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'party-choice-btn';
      btn.textContent = b.label;
      btn.disabled = ended || myPick !== null;
      btn.addEventListener('click', () => {
        if (ended || myPick !== null) return;
        myPick = b.id;
        picks[ctx.myRole] = b.id;
        bannerText = `${b.label} 선택 완료! 다른 플레이어 대기 중...`;
        ctx.sound.playClick();
        ctx.sendEvent('mb:pick', { id: b.id }, { reliable: true });
        renderUI();
        resolveHost();
      });
      gridEl.appendChild(btn);
    });
  }

  return {
    init(context) {
      ctx = context;
      scores = zeroScores(ROLES);
      ended = false;
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'party-panel';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      bannerEl = document.createElement('div');
      bannerEl.className = 'party-light-banner';
      barsEl = document.createElement('div');
      barsEl.className = 'party-race-tracks';
      gridEl = document.createElement('div');
      gridEl.className = 'party-choice-grid';
      wrap.append(statusEl, bannerEl, barsEl, gridEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        const nb = makeBoxes();
        ctx.sendEvent('mb:next', { round: 1, boxes: nb }, { reliable: true });
        applyRound(1, nb);
      }
    },
    render() { renderUI(); },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'mb:pick') { picks[ev.role] = ev.payload.id; resolveHost(); }
      else if (ev.type === 'mb:reveal' && ctx.myRole !== 'host') {
        scores = ev.payload.scores;
        bannerText = ev.payload.bannerText;
        renderUI();
      } else if (ev.type === 'mb:next' && ctx.myRole !== 'host') applyRound(ev.payload.round, ev.payload.boxes);
      else if (ev.type === 'mb:end') { ended = true; ctx.finish(ev.payload); }
    },
    destroy() { ended = true; if (timer) clearTimeout(timer); timer = null; },
  };
}

// ============================================================================
// 3인 10종 + 4인 10종 = 총 20종 자동 등록
// ============================================================================
const SHARED_SPECS = [
  {
    key: 'splitsteal', name: '나눔과 배신', icon: '🗡️', category: 'turn', duration: '1분',
    description: '매 라운드 평화 나눔·독식 배신·안전 방어 중 하나를 동시 선택하는 치열한 심리전!',
    controls: '전략 카드 선택', factory: createSplitSteal,
  },
  {
    key: 'blackjack', name: '파티 블랙잭 21', icon: '🃏', category: 'turn', duration: '1분',
    description: '3라운드 동안 21을 넘지 않으면서 가장 높은 카드 합계를 만드는 배짱 승부!',
    controls: '히트 / 스탠드 버튼 선택', factory: createPartyBlackjack,
  },
  {
    key: 'emoji_hunt', name: '숨은 이모지 찾기', icon: '🔎', category: 'reaction', duration: '45초',
    description: '25개의 비슷한 이모지 속에 숨은 단 하나의 다른 이모지를 가장 빨리 찾으세요!',
    controls: '목표 이모지 즉시 터치', factory: createEmojiHunt,
  },
  {
    key: 'memorynum', name: '순간 숫자 기억', icon: '🧠', category: 'reaction', duration: '1분',
    description: '1.6초 동안 스쳐 지나가는 4~8자리 숫자를 외워 가장 빨리 정확하게 입력하세요!',
    controls: '숫자 패드 터치 입력', factory: createMemoryNum,
  },
  {
    key: 'chosung', name: '초성 스피드 퀴즈', icon: '🔤', category: 'reaction', duration: '50초',
    description: '제시된 한글 초성에 해당하는 정답 단어를 6개 보기 중 가장 빠르게 골라내세요!',
    controls: '정답 단어 버튼 터치', factory: createChosungQuiz,
  },
  {
    key: 'tower', name: '타이밍 타워 쌓기', icon: '🏗️', category: 'realtime', duration: '45초',
    description: '좌우로 왕복하는 블록을 정확히 겹쳐 10층까지 가장 정밀하게 쌓아 올리는 타이밍 승부!',
    controls: '화면 또는 쌓기 버튼 터치', factory: createTimingTower,
  },
  {
    key: 'darts', name: '파티 스피드 다트', icon: '🎯', category: 'realtime', duration: '45초',
    description: '가로·세로 조준선을 정확히 멈춰 불스아이 50점을 노리는 4발 합산 다트 대결!',
    controls: '조준 버튼 2연속 터치', factory: createPartyDarts,
  },
  {
    key: 'yacht', name: '스피드 야추 롤', icon: '🎲', category: 'turn', duration: '1분',
    description: '주사위 5개와 1회 선택 리롤로 트리플·풀하우스·야추를 노리는 4라운드 대결!',
    controls: '주사위 고정 후 리롤/확정', factory: createSpeedYacht,
  },
  {
    key: 'powerbar', name: '파워 게이지 크래시', icon: '⚡', category: 'realtime', duration: '40초',
    description: '점점 빨라지는 파워 게이지를 중앙 황금 구간에 정확히 멈춰 5라운드 최고 누적점 경쟁!',
    controls: '지금 멈추기 버튼 터치', factory: createPowerBar,
  },
  {
    key: 'auction_box', name: '미스터리 박스 심리전', icon: '🎁', category: 'turn', duration: '1분',
    description: '4개의 보물·함정 상자 중 동시 선택! 혼자 고르면 독식, 겹치면 보상을 나눠 갖습니다.',
    controls: '원하는 상자 카드 터치', factory: createMysteryBox,
  },
];

[3, 4].forEach((cap) => {
  SHARED_SPECS.forEach((spec) => {
    registerGame({
      id: `p${cap}_${spec.key}`,
      players: cap,
      name: `${cap}인 ${spec.name}`,
      icon: spec.icon,
      category: spec.category,
      duration: spec.duration,
      description: spec.description,
      controls: spec.controls,
      create: () => spec.factory(cap),
    });
  });
});
