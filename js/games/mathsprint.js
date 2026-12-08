/**
 * 게임 플러그인 21: 암산 스피드 (Math Sprint · 동시 출제 4지선다 · 먼저 7점 승리)
 */
import { registerGame } from './registry.js';

const TARGET_SCORE = 7;

function generateQuestion(qIndex) {
  const ops = qIndex <= 2 ? ['+', '-'] : ['+', '-', '×'];
  const op = ops[Math.floor(Math.random() * ops.length)];
  let a;
  let b;
  let answer;

  if (op === '+') {
    a = 8 + Math.floor(Math.random() * 42);
    b = 7 + Math.floor(Math.random() * 38);
    answer = a + b;
  } else if (op === '-') {
    a = 24 + Math.floor(Math.random() * 55);
    b = 6 + Math.floor(Math.random() * (a - 5));
    answer = a - b;
  } else {
    a = 3 + Math.floor(Math.random() * 11);
    b = 3 + Math.floor(Math.random() * 9);
    answer = a * b;
  }

  const optionsSet = new Set([answer]);
  while (optionsSet.size < 4) {
    const delta = (Math.random() < 0.5 ? -1 : 1) * (1 + Math.floor(Math.random() * 9));
    const cand = answer + delta;
    if (cand >= 0 && cand !== answer) optionsSet.add(cand);
  }
  const options = Array.from(optionsSet);
  for (let i = options.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }

  return {
    qIndex,
    text: `${a} ${op} ${b} = ?`,
    options,
    answer,
  };
}

class MathSprintGame {
  constructor() {
    this.id = 'mathsprint';
    this.name = '암산 스피드';
    this.icon = '🧮';
    this.category = 'reaction';
    this.duration = '30초~1분';
    this.networkType = 'realtime';
    this.description =
      '두 사람에게 동시에 나오는 사칙연산 문제를 먼저 맞히면 +1점! 먼저 7점을 달성하면 승리합니다. (오답 시 1.2초 잠금)';
    this.controls = '보기 버튼 터치/클릭 또는 숫자 키 1~4';

    this.ctx = null;
    this.isHost = true;
    this.finished = false;
    this.scores = { host: 0, guest: 0 };
    this.question = null;
    this.qIndex = 1;
    this.lockedUntil = 0;
    this.feedbackText = '';
    this.lockTimer = null;

    this._onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (this.finished || !this.question) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 4) {
        this._submitChoice(this.question.options[n - 1]);
      }
    };
  }

  init(ctx) {
    this.ctx = ctx;
    this.isHost = ctx.myRole === 'host';
    this.finished = false;
    this.scores = { host: 0, guest: 0 };
    this.qIndex = 1;
    this.lockedUntil = 0;
    this.feedbackText = '';
    this.question = this.isHost ? generateQuestion(1) : null;

    window.addEventListener('keydown', this._onKeyDown);
  }

  start() {
    if (this.isHost && this.question) {
      this._broadcastQuestion();
    }
    this.render();
  }

  _broadcastQuestion() {
    this.ctx.sendEvent(
      'math:question',
      {
        qIndex: this.question.qIndex,
        text: this.question.text,
        options: this.question.options,
        sH: this.scores.host,
        sG: this.scores.guest,
        feedback: this.feedbackText,
      },
      { reliable: true }
    );
  }

  _submitChoice(val) {
    if (this.finished || !this.question) return;
    if (Date.now() < this.lockedUntil) return;

    if (this.isHost) {
      this._evaluateAnswer(this.question.qIndex, val, 'host');
    } else {
      this.ctx.sendEvent(
        'math:answer',
        { qIndex: this.question.qIndex, value: val },
        { reliable: false }
      );
    }
  }

  _evaluateAnswer(qIndex, val, role) {
    if (this.finished || !this.question || qIndex !== this.question.qIndex) return;

    if (val === this.question.answer) {
      this.scores[role] += 1;
      const scorerName = role === 'host' ? this.ctx.hostName : this.ctx.guestName;
      this.feedbackText = `${scorerName} 정답! (${this.question.text.replace('?', String(this.question.answer))})`;
      this.ctx.sound.playScore();

      if (this.scores.host >= TARGET_SCORE || this.scores.guest >= TARGET_SCORE) {
        this.finished = true;
        const winner = this.scores.host >= TARGET_SCORE ? 'host' : 'guest';
        const payload = {
          winner,
          scoreA: this.scores.host,
          scoreB: this.scores.guest,
          reason: `암산 스피드 ${TARGET_SCORE}점 선취! (${this.scores.host} : ${this.scores.guest})`,
        };
        this.ctx.sendEvent('math:finish', payload, { reliable: true });
        this.ctx.finish(payload);
        return;
      }

      this.qIndex += 1;
      this.question = generateQuestion(this.qIndex);
      this._broadcastQuestion();
      this.render();
    } else {
      // 오답 페널티 1.2초 잠금
      if (role === 'host') {
        this._applyLocalPenalty();
      } else {
        this.ctx.sendEvent('math:wrong', { qIndex }, { reliable: false });
      }
    }
  }

  _applyLocalPenalty() {
    this.ctx.sound.playError();
    this.lockedUntil = Date.now() + 1200;
    this.feedbackText = '오답! 1.2초 동안 입력이 잠깁니다...';
    this.render();
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = setTimeout(() => {
      if (!this.finished) {
        this.lockedUntil = 0;
        this.render();
      }
    }, 1220);
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (this.isHost && event.type === 'math:answer') {
      const { qIndex, value } = event.payload || {};
      this._evaluateAnswer(qIndex, value, 'guest');
      return;
    }

    if (!this.isHost && event.type === 'math:question') {
      const p = event.payload;
      if (!p) return;
      if (p.sH !== this.scores.host || p.sG !== this.scores.guest) {
        this.ctx.sound.playScore();
      }
      this.scores.host = p.sH || 0;
      this.scores.guest = p.sG || 0;
      this.question = {
        qIndex: p.qIndex,
        text: p.text,
        options: p.options,
      };
      this.feedbackText = p.feedback || '';
      this.lockedUntil = 0;
      this.render();
      return;
    }

    if (!this.isHost && event.type === 'math:wrong') {
      this._applyLocalPenalty();
      return;
    }

    if (!this.isHost && event.type === 'math:finish') {
      this.finished = true;
      this.ctx.finish(event.payload);
    }
  }

  render() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    const isLocked = Date.now() < this.lockedUntil;

    const wrap = document.createElement('div');
    wrap.className = 'math-layout';

    const banner = document.createElement('div');
    banner.className = `turn-banner${isLocked ? ' is-urgent' : ' is-my-turn'}`;
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = `먼저 ${TARGET_SCORE}점을 얻으면 승리!`;
    const score = document.createElement('div');
    score.className = 'turn-timer';
    score.textContent = `${hostName} ${this.scores.host} : ${this.scores.guest} ${guestName}`;
    banner.append(title, score);

    const card = document.createElement('div');
    card.className = 'math-question-card';

    const qNum = document.createElement('div');
    qNum.className = 'math-q-meta';
    qNum.textContent = this.question ? `문제 #${this.question.qIndex}` : '문제 불러오는 중...';

    const expr = document.createElement('div');
    expr.className = 'math-q-expr';
    expr.textContent = this.question ? this.question.text : '...';

    const fb = document.createElement('div');
    fb.className = `math-feedback${isLocked ? ' is-err' : ''}`;
    fb.textContent = this.feedbackText || '정답을 누구보다 빠르게 누르세요!';

    card.append(qNum, expr, fb);

    const optGrid = document.createElement('div');
    optGrid.className = 'math-options-grid';

    const options = this.question?.options || ['-', '-', '-', '-'];
    options.forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'math-option-btn';
      btn.disabled = this.finished || isLocked || !this.question;

      const keyTag = document.createElement('span');
      keyTag.className = 'math-key-num';
      keyTag.textContent = String(idx + 1);

      const valText = document.createElement('span');
      valText.textContent = String(opt);

      btn.append(keyTag, valText);
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this._submitChoice(opt);
      });
      optGrid.appendChild(btn);
    });

    wrap.append(banner, card, optGrid);
    container.appendChild(wrap);
  }

  destroy() {
    this.finished = true;
    if (this.lockTimer) {
      clearTimeout(this.lockTimer);
      this.lockTimer = null;
    }
    window.removeEventListener('keydown', this._onKeyDown);
  }
}

registerGame(new MathSprintGame());
