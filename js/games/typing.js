/**
 * 게임 플러그인 14: 타자 대결 (동일 한글 문장 5개 선착순 · 실시간 오타 하이라이트)
 */
import { registerGame } from './registry.js';

const SENTENCE_BANK = [
  '번개처럼 빠른 손가락으로 승리를 쟁취하자',
  '오늘 밤 아레나의 진짜 주인공은 바로 나다',
  '오타 없이 정확하게 치는 사람이 마지막에 웃는다',
  '친구와 함께하는 온라인 미니게임이 제일 재미있다',
  '집중력을 잃지 말고 끝까지 침착하게 입력해 보자',
  '작은 실수 하나가 승부를 가를 수 있으니 조심하자',
  '네온 불빛 아래에서 펼쳐지는 짜릿한 일대일 대결',
  '빠른 속도도 중요하지만 정확한 맞춤법이 핵심이다',
  '포기하지 않는 도전자에게 승리의 영광이 돌아간다',
  '키보드와 스마트폰 어디서든 최강의 실력을 보여주자',
  '바람처럼 스쳐 가는 찰나의 순간을 놓치지 말자',
  '다섯 문장을 가장 먼저 완성하는 사람이 챔피언이다',
  '긴장되는 순간일수록 호흡을 고르고 천천히 쳐보자',
  '최고의 라이벌이 있어야 게임이 더욱 흥미진진하다',
  '화려한 역전극을 만들기 위해 손끝에 힘을 모아보자',
];

function pickFiveSentences() {
  const copy = [...SENTENCE_BANK];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, 5);
}

class TypingGame {
  constructor() {
    this.id = 'typing';
    this.name = '타자 대결';
    this.icon = '⌨️';
    this.category = 'reaction';
    this.duration = '1~2분';
    this.networkType = 'realtime';
    this.description =
      '같은 한글 문장 5개를 오타 없이 가장 먼저 정확하게 입력하는 쪽이 승리합니다.';
    this.controls = '입력창에 문장을 그대로 입력 (완료 시 자동 다음 문장)';

    this.ctx = null;
    this.sentences = null;
    this.myIndex = 0;
    this.oppIndex = 0;
    this.startedAt = 0;
    this.finished = false;

    this.promptEl = null;
    this.inputEl = null;
    this.progressEl = null;
    this.typoEl = null;
  }

  init(ctx) {
    this.ctx = ctx;
    this.sentences = null;
    this.myIndex = 0;
    this.oppIndex = 0;
    this.startedAt = Date.now();
    this.finished = false;

    this._buildDOM();
  }

  start() {
    if (this.ctx.myRole === 'host') {
      this.sentences = pickFiveSentences();
      this.ctx.sendEvent('tp:sentences', { sentences: this.sentences }, { reliable: true });
      this._renderPrompt('');
      setTimeout(() => this.inputEl?.focus(), 60);
    }
  }

  _buildDOM() {
    const { container } = this.ctx;
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'tp-layout';

    const banner = document.createElement('div');
    banner.className = 'turn-banner is-my-turn';
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = '한글 문장 5개를 오타 없이 먼저 완성하세요!';
    this.progressEl = document.createElement('div');
    this.progressEl.className = 'turn-timer';
    this.progressEl.textContent = '나 0/5 · 상대 0/5';
    banner.append(title, this.progressEl);

    const card = document.createElement('div');
    card.className = 'tp-card';

    this.promptEl = document.createElement('div');
    this.promptEl.className = 'tp-prompt';
    this.promptEl.textContent = '문장을 불러오는 중...';

    this.typoEl = document.createElement('div');
    this.typoEl.className = 'tp-typo-hint';
    this.typoEl.textContent = '아래 칸에 위 문장을 정확히 입력하세요.';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.className = 'text-input tp-input';
    this.inputEl.placeholder = '여기에 입력...';
    this.inputEl.autocomplete = 'off';
    this.inputEl.spellcheck = false;

    // 복사-붙여넣기 부정행위 방지
    this.inputEl.addEventListener('paste', (e) => {
      e.preventDefault();
      this.ctx.sound.playError();
    });

    this.inputEl.addEventListener('input', () => this._handleInput());

    card.append(this.promptEl, this.inputEl, this.typoEl);
    wrap.append(banner, card);
    container.appendChild(wrap);
  }

  _handleInput() {
    if (this.finished || !this.sentences) return;
    const target = this.sentences[this.myIndex] || '';
    const typed = this.inputEl.value;

    this._renderPrompt(typed);

    if (typed === target) {
      this.myIndex += 1;
      this.inputEl.value = '';
      this.ctx.sound.playScore();
      this._updateProgressUI();

      if (this.myIndex >= this.sentences.length) {
        this.finished = true;
        const elapsedSec = ((Date.now() - this.startedAt) / 1000).toFixed(1);
        this.ctx.sendEvent('tp:done', { elapsedSec }, { reliable: true });
        this.ctx.finish({
          winner: this.ctx.myRole,
          scoreA: this.ctx.myRole === 'host' ? 5 : this.oppIndex,
          scoreB: this.ctx.myRole === 'guest' ? 5 : this.oppIndex,
          reason: `${this.ctx.myName} 님이 5문장을 ${elapsedSec}초 만에 완주했습니다!`,
        });
      } else {
        this.ctx.sendEvent('tp:prog', { idx: this.myIndex }, { reliable: false });
        this._renderPrompt('');
      }
    }
  }

  _renderPrompt(typed) {
    if (!this.promptEl || !this.sentences) return;
    const target = this.sentences[this.myIndex] || '';
    this.promptEl.innerHTML = '';

    let hasTypo = false;
    for (let i = 0; i < target.length; i += 1) {
      const span = document.createElement('span');
      span.textContent = target[i];
      if (i < typed.length) {
        if (typed[i] === target[i]) {
          span.className = 'tp-char-ok';
        } else {
          // 한글 조합 중인 마지막 글자는 오타 경고 완화
          const isComposingTail = i === typed.length - 1;
          span.className = isComposingTail ? 'tp-char-cur' : 'tp-char-err';
          if (!isComposingTail) hasTypo = true;
        }
      }
      this.promptEl.appendChild(span);
    }

    if (typed.length > target.length) {
      hasTypo = true;
    }

    if (this.typoEl) {
      this.typoEl.textContent = hasTypo
        ? '오타가 있습니다! 빨간 글자를 수정해 주세요.'
        : `진행 중 (${this.myIndex + 1} / ${this.sentences.length} 문장)`;
      this.typoEl.style.color = hasTypo ? 'var(--accent-coral)' : 'var(--text-secondary)';
    }
  }

  _updateProgressUI() {
    if (!this.progressEl) return;
    this.progressEl.textContent = `나 ${this.myIndex}/5 · 상대 ${this.oppIndex}/5`;
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (event.type === 'tp:sentences' && Array.isArray(event.payload?.sentences)) {
      this.sentences = event.payload.sentences;
      this.startedAt = Date.now();
      this._renderPrompt('');
      setTimeout(() => this.inputEl?.focus(), 60);
      return;
    }

    if (event.type === 'tp:prog') {
      const idx = Number(event.payload?.idx) || 0;
      this.oppIndex = Math.max(this.oppIndex, idx);
      this._updateProgressUI();
      return;
    }

    if (event.type === 'tp:done') {
      this.finished = true;
      this.oppIndex = 5;
      this._updateProgressUI();
      const elapsedSec = event.payload?.elapsedSec || '?';
      const winner = event.role;
      const winnerName = winner === 'host' ? this.ctx.hostName : this.ctx.guestName;
      this.ctx.finish({
        winner,
        scoreA: winner === 'host' ? 5 : this.myIndex,
        scoreB: winner === 'guest' ? 5 : this.myIndex,
        reason: `${winnerName} 님이 5문장을 ${elapsedSec}초 만에 먼저 완주했습니다!`,
      });
    }
  }

  render() {}

  destroy() {
    this.finished = true;
  }
}

registerGame(new TypingGame());
