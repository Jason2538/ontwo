/**
 * 게임 플러그인 6: 카드 짝 맞추기 (공유 4x5 보드 · 맞추면 한 번 더 · 다득점 승)
 */
import { registerGame } from './registry.js';

const SYMBOLS = ['🚀', '⚡', '💎', '🔥', '🌙', '🎯', '👑', '🍀', '🦊', '🎸'];

function shuffleDeck() {
  const deck = [...SYMBOLS, ...SYMBOLS];
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

class MemoryGame {
  constructor() {
    this.id = 'memory';
    this.name = '카드 짝 맞추기';
    this.icon = '🃏';
    this.category = 'turn';
    this.duration = '1~2분';
    this.networkType = 'turn';
    this.description =
      '같은 20장 보드를 공유하며 번갈아 두 장씩 뒤집습니다. 짝을 맞추면 한 번 더 기회가 주어지며 더 많이 맞힌 쪽이 승리합니다.';
    this.controls = '뒤집을 카드 터치 또는 클릭';

    this.ctx = null;
    this.deck = null;
    this.matched = new Set();
    this.flipped = []; // 최대 2개 인덱스
    this.locked = false;
    this.currentTurn = 'host';
    this.scores = { host: 0, guest: 0 };
    this.statusNote = '';
    this.finished = false;
    this.flipBackTimer = null;
  }

  init(ctx) {
    this.ctx = ctx;
    this.deck = null;
    this.matched = new Set();
    this.flipped = [];
    this.locked = false;
    this.currentTurn = ctx.firstTurnRole || 'host';
    this.scores = { host: 0, guest: 0 };
    this.statusNote = '';
    this.finished = false;
  }

  start() {
    if (this.ctx.myRole === 'host') {
      this.deck = shuffleDeck();
      this.ctx.sendEvent('mem:deck', { deck: this.deck });
    }
    this.render();
  }

  _selectCard(idx) {
    if (this.finished || this.locked || !this.deck) return;
    if (this.currentTurn !== this.ctx.myRole) {
      this.ctx.sound.playError();
      return;
    }
    if (this.matched.has(idx) || this.flipped.includes(idx)) return;

    this._applyFlip(idx, this.ctx.myRole);
    this.ctx.sendEvent('mem:flip', { idx });
  }

  onRemoteEvent(event) {
    if (this.finished) return;

    if (event.type === 'mem:deck' && Array.isArray(event.payload?.deck)) {
      this.deck = event.payload.deck;
      this.render();
      return;
    }

    if (event.type === 'mem:flip') {
      const idx = event.payload?.idx;
      if (event.role !== this.currentTurn) return;
      if (!this.deck || !Number.isInteger(idx) || idx < 0 || idx >= this.deck.length) return;
      if (this.matched.has(idx) || this.flipped.includes(idx)) return;

      // 이전 불일치 타이머가 살짝 남아있다면 즉시 닫고 진행
      if (this.flipBackTimer) {
        clearTimeout(this.flipBackTimer);
        this.flipBackTimer = null;
        this.flipped = [];
        this.locked = false;
      }

      this._applyFlip(idx, event.role);
    }
  }

  _applyFlip(idx, role) {
    this.flipped.push(idx);
    this.ctx.sound.playClick();
    this.render();

    if (this.flipped.length < 2) return;

    const [a, b] = this.flipped;
    const isMatch = this.deck[a] === this.deck[b];

    if (isMatch) {
      this.matched.add(a);
      this.matched.add(b);
      this.flipped = [];
      this.scores[role] += 1;
      const actorName = role === 'host' ? this.ctx.hostName : this.ctx.guestName;
      this.statusNote = `${actorName} 님 짝 성공! 한 번 더!`;
      this.ctx.sound.playScore();
      this.render();

      if (this.matched.size >= this.deck.length) {
        this.finished = true;
        const winner =
          this.scores.host > this.scores.guest
            ? 'host'
            : this.scores.guest > this.scores.host
              ? 'guest'
              : 'draw';
        this.ctx.finish({
          winner,
          scoreA: this.scores.host,
          scoreB: this.scores.guest,
          reason: `최종 맞힌 짝 ${this.scores.host} : ${this.scores.guest}`,
        });
      }
    } else {
      this.locked = true;
      this.statusNote = '아쉽네요! 차례가 넘어갑니다.';
      this.render();

      this.flipBackTimer = setTimeout(() => {
        this.flipBackTimer = null;
        this.flipped = [];
        this.locked = false;
        this.currentTurn = role === 'host' ? 'guest' : 'host';
        this.statusNote = '';
        this.render();
      }, 850);
    }
  }

  render() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'mem-layout';

    const isMine = this.currentTurn === this.ctx.myRole && !this.locked && Boolean(this.deck);
    const banner = document.createElement('div');
    banner.className = `turn-banner${isMine ? ' is-my-turn' : ''}`;

    const status = document.createElement('div');
    status.className = 'turn-status-text';
    if (!this.deck) {
      status.textContent = '카드 보드를 동기화하는 중...';
    } else if (this.statusNote) {
      status.textContent = this.statusNote;
    } else {
      const owner = this.currentTurn === 'host' ? hostName : guestName;
      status.textContent = isMine
        ? '내 차례 — 카드 두 장을 뒤집어 짝을 맞추세요'
        : `${owner} 님의 차례입니다...`;
    }

    const scoreEl = document.createElement('div');
    scoreEl.className = 'turn-timer';
    scoreEl.textContent = `${this.scores.host} : ${this.scores.guest}`;

    banner.append(status, scoreEl);
    wrap.appendChild(banner);

    const grid = document.createElement('div');
    grid.className = 'mem-grid';

    const count = this.deck ? this.deck.length : 20;
    for (let i = 0; i < count; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isUp = this.matched.has(i) || this.flipped.includes(i);
      btn.className = `mem-card${isUp ? ' is-flipped' : ''}${this.matched.has(i) ? ' is-matched' : ''}`;
      btn.textContent = isUp && this.deck ? this.deck[i] : '?';
      btn.disabled = !isMine || isUp;
      btn.addEventListener('click', () => this._selectCard(i));
      grid.appendChild(btn);
    }

    wrap.appendChild(grid);
    container.appendChild(wrap);
  }

  destroy() {
    if (this.flipBackTimer) {
      clearTimeout(this.flipBackTimer);
      this.flipBackTimer = null;
    }
  }
}

registerGame(new MemoryGame());
