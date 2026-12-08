/**
 * 3인 전용 반응·두뇌 스피드 게임 5종
 * 11. p3_reaction (3인 초록불 반응속도)
 * 12. p3_mathsprint (3인 암산 스피드)
 * 13. p3_typing (3인 타자 레이스)
 * 14. p3_stroop (색깔 착시 퀴즈)
 * 15. p3_stopwatch (7.77초 눈감고 멈추기)
 */
import { registerGame } from '../registry.js';

const ROLES = ['host', 'guest', 'guest2'];
const COLORS = { host: '#22d3ee', guest: '#fb7185', guest2: '#fbbf24' };

// ============================================================================
// 11. 3인 초록불 반응속도 (p3_reaction)
// ============================================================================
function createP3Reaction() {
  let ctx = null;
  let padEl = null;
  let statusEl = null;
  let goTimer = null;
  let settleTimer = null;
  let keyHandler = null;
  let phase = 'wait'; // 'wait' | 'go' | 'done'
  let goAt = 0;
  let results = {}; // role -> { foul, ms }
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
      padEl.textContent = '🔴 빨간불... 초록색이 될 때까지 기다리세요!';
    }

    statusEl.textContent = ROLES.map((r) => {
      const res = results[r];
      const tag = !res ? '대기' : res.foul ? '반칙' : `${res.ms}ms`;
      return `${ctx.getPlayerName(r)}: ${tag}`;
    }).join(' · ');
  }

  function checkHostFinish() {
    if (ended || ctx.myRole !== 'host') return;
    const aliveNotFouled = ROLES.filter((r) => !results[r]?.foul);
    if (aliveNotFouled.length === 1 && ROLES.filter((r) => results[r]?.foul).length === 2) {
      ended = true;
      const winner = aliveNotFouled[0];
      const scores = { host: 0, guest: 0, guest2: 0 };
      scores[winner] = 1;
      const res = {
        winner,
        scores,
        reason: `다른 2명 반칙! ${ctx.getPlayerName(winner)} 부전승!`,
      };
      ctx.sendEvent('p3_react:end', res, { reliable: true });
      ctx.finish(res);
      return;
    }

    const validFinished = ROLES.filter((r) => results[r] && !results[r].foul);
    const allSubmitted = ROLES.every((r) => Boolean(results[r]));
    if (allSubmitted || (validFinished.length > 0 && !settleTimer)) {
      if (allSubmitted) {
        finalizeHost();
      } else if (!settleTimer) {
        settleTimer = setTimeout(finalizeHost, 1200);
      }
    }
  }

  function finalizeHost() {
    if (ended) return;
    ended = true;
    const valid = ROLES.filter((r) => results[r] && !results[r].foul);
    if (valid.length === 0) {
      const res = {
        winner: 'draw',
        scores: { host: 0, guest: 0, guest2: 0 },
        reason: '3명 모두 반칙 또는 미입력으로 무승부!',
      };
      ctx.sendEvent('p3_react:end', res, { reliable: true });
      ctx.finish(res);
      return;
    }
    valid.sort((a, b) => results[a].ms - results[b].ms);
    const winner = valid[0];
    const scores = {
      host: results.host && !results.host.foul ? results.host.ms : 9999,
      guest: results.guest && !results.guest.foul ? results.guest.ms : 9999,
      guest2: results.guest2 && !results.guest2.foul ? results.guest2.ms : 9999,
    };
    const res = {
      winner,
      scores,
      reason: `${ctx.getPlayerName(winner)} 님 ${results[winner].ms}ms로 1등 반응!`,
    };
    ctx.sendEvent('p3_react:end', res, { reliable: true });
    ctx.finish(res);
  }

  function handleMyTap() {
    if (ended || results[ctx.myRole]) return;
    if (phase === 'wait') {
      ctx.sound.playError();
      const entry = { foul: true, ms: null };
      results[ctx.myRole] = entry;
      renderUI();
      ctx.sendEvent('p3_react:tap', entry, { reliable: true });
      if (ctx.myRole === 'host') checkHostFinish();
    } else if (phase === 'go') {
      ctx.sound.playScore();
      const ms = Math.max(15, Math.round(performance.now() - goAt));
      const entry = { foul: false, ms };
      results[ctx.myRole] = entry;
      renderUI();
      ctx.sendEvent('p3_react:tap', entry, { reliable: true });
      if (ctx.myRole === 'host') checkHostFinish();
    }
  }

  return {
    id: 'p3_reaction',
    name: '3인 초록불 반응속도',
    icon: '⚡',
    players: 3,
    category: 'reaction',
    categoryLabel: '반응·스피드',
    duration: '15초',
    description: '화면이 초록색으로 바뀌는 순간 3명 중 가장 빠르게 터치하세요! 너무 일찍 누르면 즉시 반칙 탈락합니다.',
    controls: '화면 터치/클릭 또는 Space바',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      phase = 'wait';
      results = {};

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'reaction-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      padEl = document.createElement('button');
      padEl.type = 'button';
      padEl.className = 'reaction-pad is-wait';
      padEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        handleMyTap();
      });
      wrap.append(statusEl, padEl);
      ctx.container.appendChild(wrap);

      keyHandler = (e) => {
        const tag = (e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          handleMyTap();
        }
      };
      window.addEventListener('keydown', keyHandler);
    },
    start() {
      renderUI();
      if (ctx.myRole === 'host') {
        const delay = 1800 + Math.random() * 3200;
        goTimer = setTimeout(() => {
          if (ended) return;
          phase = 'go';
          goAt = performance.now();
          ctx.sound.playCountdown(0);
          ctx.sendEvent('p3_react:go', {}, { reliable: true });
          renderUI();
        }, delay);
      }
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_react:go' && ctx.myRole !== 'host') {
        phase = 'go';
        goAt = performance.now();
        ctx.sound.playCountdown(0);
        renderUI();
      } else if (ev.type === 'p3_react:tap') {
        results[ev.role] = ev.payload;
        renderUI();
        if (ctx.myRole === 'host') checkHostFinish();
      } else if (ev.type === 'p3_react:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (goTimer) clearTimeout(goTimer);
      if (settleTimer) clearTimeout(settleTimer);
      if (keyHandler) window.removeEventListener('keydown', keyHandler);
    },
  };
}

// ============================================================================
// 12. 3인 암산 스피드 (p3_mathsprint)
// ============================================================================
function createP3MathSprint() {
  const TARGET = 5;
  let ctx = null;
  let statusEl = null;
  let qEl = null;
  let choiceBtns = [];
  let lockUntil = 0;
  let state = null;
  let ended = false;

  function makeQuestion(qIndex) {
    const ops = ['+', '-', '×'];
    const op = ops[Math.floor(Math.random() * ops.length)];
    let a = 0;
    let b = 0;
    let ans = 0;
    if (op === '+') {
      a = 12 + Math.floor(Math.random() * 48);
      b = 8 + Math.floor(Math.random() * 38);
      ans = a + b;
    } else if (op === '-') {
      a = 25 + Math.floor(Math.random() * 55);
      b = 6 + Math.floor(Math.random() * 24);
      ans = a - b;
    } else {
      a = 3 + Math.floor(Math.random() * 11);
      b = 3 + Math.floor(Math.random() * 9);
      ans = a * b;
    }
    const opts = new Set([ans]);
    while (opts.size < 4) {
      const delta = (Math.floor(Math.random() * 7) + 1) * (Math.random() < 0.5 ? 1 : -1);
      if (ans + delta >= 0) opts.add(ans + delta);
    }
    const choices = Array.from(opts);
    for (let i = choices.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [choices[i], choices[j]] = [choices[j], choices[i]];
    }
    return { qIndex, text: `${a} ${op} ${b} = ?`, ans, choices };
  }

  function renderUI() {
    if (!state || !qEl) return;
    const locked = Date.now() < lockUntil;
    statusEl.textContent =
      `먼저 ${TARGET}점 우승 · ` +
      ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}점`).join(' · ');
    qEl.textContent = locked ? '❌ 오답! 1.2초 잠금 중...' : state.q.text;
    choiceBtns.forEach((btn, idx) => {
      btn.textContent = String(state.q.choices[idx]);
      btn.disabled = locked || ended;
    });
  }

  function handleAnswerHost(role, qIndex, value) {
    if (ended || qIndex !== state.q.qIndex) return;
    if (value === state.q.ans) {
      state.scores[role] += 1;
      ctx.sound.playScore();
      if (state.scores[role] >= TARGET) {
        ended = true;
        const res = {
          winner: role,
          scores: { ...state.scores },
          reason: `${ctx.getPlayerName(role)} 님이 암산 ${TARGET}문제 선점!`,
        };
        ctx.sendEvent('p3_math:end', res, { reliable: true });
        ctx.finish(res);
        return;
      }
      state.q = makeQuestion(state.q.qIndex + 1);
      ctx.sendEvent('p3_math:state', state, { reliable: true });
      renderUI();
    }
  }

  function clickChoice(idx) {
    if (ended || !state || Date.now() < lockUntil) return;
    const val = state.q.choices[idx];
    if (val !== state.q.ans) {
      ctx.sound.playError();
      lockUntil = Date.now() + 1200;
      renderUI();
      setTimeout(() => renderUI(), 1250);
      return;
    }
    if (ctx.myRole === 'host') handleAnswerHost('host', state.q.qIndex, val);
    else ctx.sendEvent('p3_math:ans', { qIndex: state.q.qIndex, val }, { reliable: true });
  }

  return {
    id: 'p3_mathsprint',
    name: '3인 암산 스피드',
    icon: '🧮',
    players: 3,
    category: 'reaction',
    categoryLabel: '반응·두뇌',
    duration: '40초',
    description: '3명에게 같은 사칙연산 문제가 동시 출제됩니다! 가장 먼저 정답을 맞히면 +1점, 먼저 5점을 따내면 우승합니다.',
    controls: '4지선다 버튼 터치/클릭',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      lockUntil = 0;
      state = {
        scores: { host: 0, guest: 0, guest2: 0 },
        q: makeQuestion(1),
      };
      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'math-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      qEl = document.createElement('div');
      qEl.className = 'math-question-box';
      const grid = document.createElement('div');
      grid.className = 'math-choices-grid';
      choiceBtns = [];
      for (let i = 0; i < 4; i += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'math-choice-btn';
        btn.addEventListener('click', () => clickChoice(i));
        choiceBtns.push(btn);
        grid.appendChild(btn);
      }
      wrap.append(statusEl, qEl, grid);
      ctx.container.appendChild(wrap);
    },
    start() {
      renderUI();
      if (ctx.myRole === 'host') {
        ctx.sendEvent('p3_math:state', state, { reliable: true });
      }
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_math:ans' && ctx.myRole === 'host') {
        handleAnswerHost(ev.role, ev.payload?.qIndex, ev.payload?.val);
      } else if (ev.type === 'p3_math:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        renderUI();
      } else if (ev.type === 'p3_math:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
    },
  };
}

// ============================================================================
// 13. 3인 타자 레이스 (p3_typing)
// ============================================================================
function createP3Typing() {
  const POOL = [
    '친구 셋이서 펼치는 짜릿한 네온 아레나 대결',
    '정확하고 빠른 손가락이 오늘의 챔피언을 만든다',
    '오타 없이 침착하게 입력하면 승리가 눈앞에 온다',
    '번개처럼 달리는 타자 실력을 지금 바로 증명하자',
    '마지막 문장까지 집중력을 잃지 않는 사람이 일등',
    '즐거운 삼파전 미니게임 파티가 지금 시작됩니다',
  ];

  let ctx = null;
  let sentences = [];
  let myIdx = 0;
  let progress = { host: 0, guest: 0, guest2: 0 };
  let laneFills = {};
  let laneLabels = {};
  let promptEl = null;
  let inputEl = null;
  let ended = false;

  function renderUI() {
    ROLES.forEach((r) => {
      const pct = Math.min(100, Math.round((progress[r] / sentences.length) * 100));
      if (laneFills[r]) laneFills[r].style.width = `${pct}%`;
      if (laneLabels[r]) {
        laneLabels[r].textContent = `${ctx.getPlayerName(r)} (${progress[r]}/${sentences.length})`;
      }
    });

    if (!promptEl) return;
    const target = sentences[myIdx] || '완료!';
    const typed = inputEl ? inputEl.value : '';
    promptEl.innerHTML = '';
    for (let i = 0; i < target.length; i += 1) {
      const sp = document.createElement('span');
      sp.textContent = target[i];
      if (i < typed.length) {
        sp.className = typed[i] === target[i] ? 'typing-ok' : 'typing-err';
      }
      promptEl.appendChild(sp);
    }
  }

  return {
    id: 'p3_typing',
    name: '3인 타자 레이스',
    icon: '⌨️',
    players: 3,
    category: 'reaction',
    categoryLabel: '반응·타자',
    duration: '45초',
    description: '같은 한글 문장 4개를 3명이 동시에 입력합니다! 오타가 즉시 표시되며 가장 먼저 완주한 사람이 1등!',
    controls: '키보드 입력 (복사/붙여넣기 차단)',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      myIdx = 0;
      progress = { host: 0, guest: 0, guest2: 0 };
      const shuffled = [...POOL].sort(() => Math.random() - 0.5);
      sentences = shuffled.slice(0, 4);
      laneFills = {};
      laneLabels = {};

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'p3-lane-wrap';

      const track = document.createElement('div');
      track.className = 'p3-track';
      ROLES.forEach((r) => {
        const lane = document.createElement('div');
        lane.className = 'p3-lane';
        const lbl = document.createElement('div');
        lbl.className = 'p3-lane-label';
        lbl.style.color = COLORS[r];
        const bg = document.createElement('div');
        bg.className = 'p3-lane-bar';
        const fill = document.createElement('div');
        fill.className = 'p3-lane-fill';
        fill.style.background = COLORS[r];
        fill.style.width = '0%';
        bg.appendChild(fill);
        lane.append(lbl, bg);
        track.appendChild(lane);
        laneFills[r] = fill;
        laneLabels[r] = lbl;
      });

      promptEl = document.createElement('div');
      promptEl.className = 'typing-prompt';

      inputEl = document.createElement('input');
      inputEl.type = 'text';
      inputEl.className = 'text-input typing-input';
      inputEl.placeholder = '위 문장을 정확히 입력하세요...';
      inputEl.autocomplete = 'off';
      inputEl.addEventListener('paste', (e) => e.preventDefault());
      inputEl.addEventListener('input', () => {
        if (ended) return;
        const target = sentences[myIdx];
        if (inputEl.value === target) {
          ctx.sound.playScore();
          myIdx += 1;
          progress[ctx.myRole] = myIdx;
          inputEl.value = '';
          ctx.sendEvent('p3_type:prog', { count: myIdx }, { reliable: true });
          if (myIdx >= sentences.length && ctx.myRole === 'host') {
            ended = true;
            const res = {
              winner: 'host',
              scores: { ...progress },
              reason: `${ctx.getPlayerName('host')} 님이 한글 문장 4개 완주 1등!`,
            };
            ctx.sendEvent('p3_type:end', res, { reliable: true });
            ctx.finish(res);
          }
        }
        renderUI();
      });

      wrap.append(track, promptEl, inputEl);
      ctx.container.appendChild(wrap);
    },
    start() {
      if (ctx.myRole === 'host') {
        ctx.sendEvent('p3_type:init', { sentences }, { reliable: true });
      }
      renderUI();
      setTimeout(() => inputEl?.focus(), 60);
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_type:init' && ctx.myRole !== 'host') {
        sentences = ev.payload.sentences;
        renderUI();
      } else if (ev.type === 'p3_type:prog') {
        progress[ev.role] = ev.payload.count;
        renderUI();
        if (ctx.myRole === 'host' && ev.payload.count >= sentences.length) {
          ended = true;
          const res = {
            winner: ev.role,
            scores: { ...progress },
            reason: `${ctx.getPlayerName(ev.role)} 님이 한글 문장 4개 완주 1등!`,
          };
          ctx.sendEvent('p3_type:end', res, { reliable: true });
          ctx.finish(res);
        }
      } else if (ev.type === 'p3_type:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
    },
  };
}

// ============================================================================
// 14. 색깔 착시 퀴즈 (p3_stroop)
// ============================================================================
function createP3Stroop() {
  const TARGET = 5;
  const PALETTE = [
    { id: 'red', label: '빨강', hex: '#fb7185' },
    { id: 'blue', label: '파랑', hex: '#38bdf8' },
    { id: 'green', label: '초록', hex: '#34d399' },
    { id: 'yellow', label: '노랑', hex: '#fbbf24' },
  ];

  let ctx = null;
  let statusEl = null;
  let wordEl = null;
  let btns = [];
  let lockUntil = 0;
  let state = null;
  let ended = false;

  function makePuzzle(qIndex) {
    const wordIdx = Math.floor(Math.random() * 4);
    let inkIdx = Math.floor(Math.random() * 4);
    if (inkIdx === wordIdx) inkIdx = (inkIdx + 1) % 4;
    return {
      qIndex,
      word: PALETTE[wordIdx].label,
      inkId: PALETTE[inkIdx].id,
      inkHex: PALETTE[inkIdx].hex,
    };
  }

  function renderUI() {
    if (!state || !wordEl) return;
    const locked = Date.now() < lockUntil;
    statusEl.textContent =
      `글자의 '색상'을 고르세요! (먼저 ${TARGET}점) · ` +
      ROLES.map((r) => `${ctx.getPlayerName(r)} ${state.scores[r]}점`).join(' · ');
    wordEl.textContent = locked ? '❌ 오답 잠금 중...' : state.q.word;
    wordEl.style.color = locked ? '#94a3b8' : state.q.inkHex;
    btns.forEach((b) => {
      b.disabled = locked || ended;
    });
  }

  function processPickHost(role, qIndex, colorId) {
    if (ended || qIndex !== state.q.qIndex) return;
    if (colorId === state.q.inkId) {
      state.scores[role] += 1;
      ctx.sound.playScore();
      if (state.scores[role] >= TARGET) {
        ended = true;
        const res = {
          winner: role,
          scores: { ...state.scores },
          reason: `${ctx.getPlayerName(role)} 님이 색깔 착시 ${TARGET}점 달성!`,
        };
        ctx.sendEvent('p3_stroop:end', res, { reliable: true });
        ctx.finish(res);
        return;
      }
      state.q = makePuzzle(state.q.qIndex + 1);
      ctx.sendEvent('p3_stroop:state', state, { reliable: true });
      renderUI();
    }
  }

  return {
    id: 'p3_stroop',
    name: '색깔 착시 퀴즈',
    icon: '🎨',
    players: 3,
    category: 'reaction',
    categoryLabel: '반응·두뇌',
    duration: '30초',
    description: '글자 뜻에 속지 말고 화면에 칠해진 "글자 색상"을 가장 빨리 누르세요! 먼저 5점을 모으면 우승합니다.',
    controls: '4색 버튼 터치/클릭',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      lockUntil = 0;
      state = { scores: { host: 0, guest: 0, guest2: 0 }, q: makePuzzle(1) };

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'math-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';
      wordEl = document.createElement('div');
      wordEl.className = 'p3-stroop-word';

      const grid = document.createElement('div');
      grid.className = 'math-choices-grid';
      btns = [];
      PALETTE.forEach((p) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'math-choice-btn';
        btn.textContent = p.label;
        btn.style.borderColor = p.hex;
        btn.addEventListener('click', () => {
          if (ended || Date.now() < lockUntil) return;
          if (p.id !== state.q.inkId) {
            ctx.sound.playError();
            lockUntil = Date.now() + 1000;
            renderUI();
            setTimeout(() => renderUI(), 1050);
            return;
          }
          if (ctx.myRole === 'host') processPickHost('host', state.q.qIndex, p.id);
          else ctx.sendEvent('p3_stroop:pick', { qIndex: state.q.qIndex, colorId: p.id }, { reliable: true });
        });
        btns.push(btn);
        grid.appendChild(btn);
      });

      wrap.append(statusEl, wordEl, grid);
      ctx.container.appendChild(wrap);
    },
    start() {
      renderUI();
      if (ctx.myRole === 'host') ctx.sendEvent('p3_stroop:state', state, { reliable: true });
    },
    render() {
      renderUI();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_stroop:pick' && ctx.myRole === 'host') {
        processPickHost(ev.role, ev.payload?.qIndex, ev.payload?.colorId);
      } else if (ev.type === 'p3_stroop:state' && ctx.myRole !== 'host') {
        state = ev.payload;
        renderUI();
      } else if (ev.type === 'p3_stroop:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
    },
  };
}

// ============================================================================
// 15. 7.77초 눈감고 멈추기 (p3_stopwatch)
// ============================================================================
function createP3Stopwatch() {
  const TARGET = 7.77;
  let ctx = null;
  let clockEl = null;
  let statusEl = null;
  let stopBtn = null;
  let rafId = null;
  let keyHandler = null;
  let startAt = 0;
  let stops = {}; // role -> sec
  let ended = false;

  function renderStatus() {
    if (!statusEl) return;
    statusEl.textContent = ROLES.map((r) => {
      const v = stops[r];
      return `${ctx.getPlayerName(r)}: ${typeof v === 'number' ? '멈춤 완료 ✓' : '측정 중...'}`;
    }).join(' · ');
  }

  function checkFinishHost() {
    if (ended || ctx.myRole !== 'host') return;
    if (ROLES.every((r) => typeof stops[r] === 'number')) {
      ended = true;
      const diffs = {};
      ROLES.forEach((r) => {
        diffs[r] = Math.abs(stops[r] - TARGET);
      });
      const sorted = [...ROLES].sort((a, b) => diffs[a] - diffs[b]);
      const winner = Math.abs(diffs[sorted[0]] - diffs[sorted[1]]) < 0.005 ? 'draw' : sorted[0];
      const summary = ROLES.map((r) => `${ctx.getPlayerName(r)} ${stops[r].toFixed(2)}초`).join(' · ');
      const scores = {
        host: Number(stops.host.toFixed(2)),
        guest: Number(stops.guest.toFixed(2)),
        guest2: Number(stops.guest2.toFixed(2)),
      };
      const res = {
        winner,
        scores,
        reason:
          winner === 'draw'
            ? `초정밀 동점! (${summary})`
            : `${ctx.getPlayerName(winner)} 님이 7.77초에 가장 근접! (${summary})`,
      };
      ctx.sendEvent('p3_sw:end', res, { reliable: true });
      ctx.finish(res);
    }
  }

  function doStop() {
    if (ended || typeof stops[ctx.myRole] === 'number') return;
    const sec = Math.round(((performance.now() - startAt) / 1000) * 100) / 100;
    stops[ctx.myRole] = sec;
    ctx.sound.playScore();
    if (stopBtn) {
      stopBtn.disabled = true;
      stopBtn.textContent = `내 기록: ${sec.toFixed(2)}초 (다른 플레이어 대기)`;
    }
    ctx.sendEvent('p3_sw:stop', { sec }, { reliable: true });
    renderStatus();
    if (ctx.myRole === 'host') checkFinishHost();
  }

  return {
    id: 'p3_stopwatch',
    name: '7.77초 눈감고 멈추기',
    icon: '⏱️',
    players: 3,
    category: 'reaction',
    categoryLabel: '반응·감각',
    duration: '15초',
    description: '스톱워치가 2.5초 후 가려집니다! 마음속으로 숫자를 세어 정확히 7.77초에 가장 가깝게 멈춘 사람이 우승합니다.',
    controls: '멈추기 버튼 클릭 또는 Space바',
    playable: true,
    init(c) {
      ctx = c;
      ended = false;
      stops = {};

      ctx.container.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'p3-stop-wrap';
      statusEl = document.createElement('div');
      statusEl.className = 'arcade-status-bar';

      const targetHint = document.createElement('div');
      targetHint.className = 'p3-stop-target';
      targetHint.textContent = '목표 시간: 7.77초 (2.5초 후 블라인드!)';

      clockEl = document.createElement('div');
      clockEl.className = 'p3-stop-clock';
      clockEl.textContent = '0.00';

      stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'btn-accent btn-lg p3-big-tap-btn';
      stopBtn.textContent = '⏱ 7.77초에 멈추기! (Space)';
      stopBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        doStop();
      });

      wrap.append(statusEl, targetHint, clockEl, stopBtn);
      ctx.container.appendChild(wrap);

      keyHandler = (e) => {
        const tag = (e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          doStop();
        }
      };
      window.addEventListener('keydown', keyHandler);
    },
    start() {
      startAt = performance.now();
      renderStatus();
      const loop = () => {
        if (ended) return;
        const sec = (performance.now() - startAt) / 1000;
        if (typeof stops[ctx.myRole] === 'number') {
          clockEl.textContent = `${stops[ctx.myRole].toFixed(2)}s`;
        } else if (sec < 2.5) {
          clockEl.textContent = `${sec.toFixed(2)}s`;
        } else {
          clockEl.textContent = '?.??s';
        }
        // 15초 초과 자동 멈춤
        if (sec >= 15 && typeof stops[ctx.myRole] !== 'number') {
          doStop();
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    },
    render() {
      renderStatus();
    },
    onRemoteEvent(ev) {
      if (ended) return;
      if (ev.type === 'p3_sw:stop') {
        stops[ev.role] = ev.payload.sec;
        renderStatus();
        if (ctx.myRole === 'host') checkFinishHost();
      } else if (ev.type === 'p3_sw:end') {
        ended = true;
        ctx.finish(ev.payload);
      }
    },
    destroy() {
      ended = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (keyHandler) window.removeEventListener('keydown', keyHandler);
    },
  };
}

registerGame(createP3Reaction());
registerGame(createP3MathSprint());
registerGame(createP3Typing());
registerGame(createP3Stroop());
registerGame(createP3Stopwatch());
