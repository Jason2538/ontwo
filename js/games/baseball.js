/**
 * 게임 플러그인 4: 숫자야구 (중복 없는 3자리 · SHA-256 커밋-공개로 비밀 숫자 보호)
 */
import { randomSalt, sha256Hex } from '../core/realtime.js';
import { registerGame } from './registry.js';

function isValidDigits(str) {
  if (!/^\d{3}$/.test(str)) return false;
  return new Set(str.split('')).size === 3;
}

function generateRandomDigits() {
  const pool = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
  let out = '';
  for (let i = 0; i < 3; i += 1) {
    const idx = Math.floor(Math.random() * pool.length);
    out += pool.splice(idx, 1)[0];
  }
  return out;
}

function evaluateGuess(secret, guess) {
  let strikes = 0;
  let balls = 0;
  for (let i = 0; i < 3; i += 1) {
    if (guess[i] === secret[i]) strikes += 1;
    else if (secret.includes(guess[i])) balls += 1;
  }
  return { strikes, balls };
}

class BaseballGame {
  constructor() {
    this.id = 'baseball';
    this.name = '숫자야구';
    this.icon = '⚾';
    this.category = 'turn';
    this.duration = '1~3분';
    this.networkType = 'commit-reveal';
    this.description =
      '중복 없는 비밀 3자리 숫자를 정하고 번갈아 추리합니다. 상대 숫자는 암호화되어 숨겨지며 먼저 3스트라이크를 기록하면 승리합니다.';
    this.controls = '화면 숫자 버튼 또는 키보드로 3자리 입력';

    this.ctx = null;
    this.phase = 'setup'; // 'setup' | 'playing' | 'finished'
    this.mySecret = '';
    this.mySalt = '';
    this.myCommitted = false;
    this.remoteCommitHash = null;
    this.currentTurn = 'host';
    this.awaitingResult = false;
    this.myGuesses = [];
    this.oppGuesses = [];
    this.inputBuf = '';
    this.pendingWinner = null;

    this._onKeyDown = (e) => this._handleKeyDown(e);
  }

  init(ctx) {
    this.ctx = ctx;
    this.phase = 'setup';
    this.mySecret = '';
    this.mySalt = randomSalt();
    this.myCommitted = false;
    this.remoteCommitHash = null;
    this.currentTurn = ctx.firstTurnRole || 'host';
    this.awaitingResult = false;
    this.myGuesses = [];
    this.oppGuesses = [];
    this.inputBuf = '';
    this.pendingWinner = null;

    window.addEventListener('keydown', this._onKeyDown);
  }

  start() {
    this.render();
  }

  _handleKeyDown(e) {
    if (this.phase === 'finished') return;
    if (this.phase === 'setup' && this.myCommitted) return;
    if (this.phase === 'playing' && (this.currentTurn !== this.ctx.myRole || this.awaitingResult)) {
      return;
    }

    if (/^[0-9]$/.test(e.key)) {
      this._pressDigit(e.key);
    } else if (e.key === 'Backspace') {
      this._pressBack();
    } else if (e.key === 'Enter') {
      this._pressSubmit();
    }
  }

  _pressDigit(d) {
    if (this.inputBuf.length >= 3 || this.inputBuf.includes(d)) {
      this.ctx.sound.playError();
      return;
    }
    this.ctx.sound.playClick();
    this.inputBuf += d;
    this.render();
  }

  _pressBack() {
    if (!this.inputBuf) return;
    this.ctx.sound.playClick();
    this.inputBuf = this.inputBuf.slice(0, -1);
    this.render();
  }

  async _pressSubmit() {
    if (!isValidDigits(this.inputBuf)) {
      this.ctx.sound.playError();
      return;
    }

    if (this.phase === 'setup') {
      this.mySecret = this.inputBuf;
      this.myCommitted = true;
      this.inputBuf = '';
      const hash = await sha256Hex(`${this.mySecret}:${this.mySalt}`);
      this.ctx.sound.playReady(true);
      this.ctx.sendEvent('bb:commit', { hash });
      this._checkBothCommitted();
      this.render();
      return;
    }

    if (this.phase === 'playing' && this.currentTurn === this.ctx.myRole && !this.awaitingResult) {
      const guess = this.inputBuf;
      this.inputBuf = '';
      this.awaitingResult = true;
      this.ctx.sound.playStone();
      this.ctx.sendEvent('bb:guess', { guess });
      this.render();
    }
  }

  _checkBothCommitted() {
    if (this.myCommitted && this.remoteCommitHash && this.phase === 'setup') {
      this.phase = 'playing';
      this.ctx.sound.playJoin();
      this.render();
    }
  }

  async onRemoteEvent(event) {
    if (this.phase === 'finished') return;

    if (event.type === 'bb:commit') {
      this.remoteCommitHash = event.payload?.hash || 'committed';
      this._checkBothCommitted();
      this.render();
      return;
    }

    if (event.type === 'bb:guess') {
      const guess = String(event.payload?.guess || '');
      if (!isValidDigits(guess) || event.role !== this.currentTurn) return;

      const { strikes, balls } = evaluateGuess(this.mySecret, guess);
      this.oppGuesses.unshift({ guess, strikes, balls });

      const revealPayload = strikes === 3 ? { secret: this.mySecret, salt: this.mySalt } : null;
      this.ctx.sendEvent('bb:result', { guess, strikes, balls, reveal: revealPayload });

      if (strikes === 3) {
        this.phase = 'finished';
        this.render();
        const winnerName = event.role === 'host' ? this.ctx.hostName : this.ctx.guestName;
        this.ctx.finish({
          winner: event.role,
          scoreA: event.role === 'host' ? 1 : 0,
          scoreB: event.role === 'guest' ? 1 : 0,
          reason: `${winnerName} 님이 ${this.oppGuesses.length}번 만에 비밀 숫자(${this.mySecret})를 맞혔습니다!`,
        });
      } else {
        this.currentTurn = this.ctx.myRole;
        this.ctx.sound.playClick();
        this.render();
      }
      return;
    }

    if (event.type === 'bb:result') {
      const { guess, strikes, balls, reveal } = event.payload || {};
      this.awaitingResult = false;
      this.myGuesses.unshift({ guess, strikes, balls });

      if (strikes === 3) {
        let verifiedText = '';
        if (reveal?.secret && reveal?.salt && this.remoteCommitHash) {
          const check = await sha256Hex(`${reveal.secret}:${reveal.salt}`);
          verifiedText = check === this.remoteCommitHash ? ' (해시 검증 완료)' : '';
        }
        this.phase = 'finished';
        this.render();
        this.ctx.finish({
          winner: this.ctx.myRole,
          scoreA: this.ctx.myRole === 'host' ? 1 : 0,
          scoreB: this.ctx.myRole === 'guest' ? 1 : 0,
          reason: `${this.ctx.myName} 님이 ${this.myGuesses.length}번 만에 정답(${guess})을 맞혔습니다!${verifiedText}`,
        });
      } else {
        this.currentTurn = this.ctx.myRole === 'host' ? 'guest' : 'host';
        this.ctx.sound.playDrop();
        this.render();
      }
    }
  }

  render() {
    const { container } = this.ctx;
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'bb-layout';

    // 상단 상태 배너
    const banner = document.createElement('div');
    const isMyTurn =
      (this.phase === 'setup' && !this.myCommitted) ||
      (this.phase === 'playing' && this.currentTurn === this.ctx.myRole && !this.awaitingResult);
    banner.className = `turn-banner${isMyTurn ? ' is-my-turn' : ''}`;

    const status = document.createElement('div');
    status.className = 'turn-status-text';

    if (this.phase === 'setup') {
      status.textContent = this.myCommitted
        ? `내 비밀 숫자(${this.mySecret}) 잠금 완료! 상대방 설정 대기 중...`
        : '중복 없는 비밀 3자리 숫자를 정하세요 (상대에게 비공개)';
    } else if (this.phase === 'playing') {
      status.textContent =
        this.currentTurn === this.ctx.myRole
          ? this.awaitingResult
            ? '판정 확인 중...'
            : '내 추리 차례 — 상대의 3자리 숫자를 입력해 보세요'
          : `${this.ctx.opponentName} 님이 내 숫자를 추리 중입니다...`;
    } else {
      status.textContent = '승부가 결정되었습니다!';
    }

    const secretBadge = document.createElement('div');
    secretBadge.className = 'turn-timer';
    secretBadge.textContent = this.mySecret ? `내 숫자: ${this.mySecret}` : '비밀 미설정';

    banner.append(status, secretBadge);
    wrap.appendChild(banner);

    // 입력 디스플레이 + 숫자 패드
    const padCard = document.createElement('div');
    padCard.className = 'bb-pad-card';

    const slots = document.createElement('div');
    slots.className = 'bb-digit-slots';
    for (let i = 0; i < 3; i += 1) {
      const box = document.createElement('div');
      box.className = `bb-digit-box${this.inputBuf[i] ? ' is-filled' : ''}`;
      box.textContent = this.inputBuf[i] || '•';
      slots.appendChild(box);
    }
    padCard.appendChild(slots);

    const keypad = document.createElement('div');
    keypad.className = 'bb-keypad';
    const disabled = !isMyTurn;

    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '랜덤', '0', '←'].forEach((label) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-secondary bb-key-btn';
      btn.textContent = label;
      btn.disabled = disabled || (label === '랜덤' && this.phase !== 'setup') || this.inputBuf.includes(label);
      btn.addEventListener('click', () => {
        if (label === '←') this._pressBack();
        else if (label === '랜덤') {
          this.inputBuf = generateRandomDigits();
          this.ctx.sound.playClick();
          this.render();
        } else {
          this._pressDigit(label);
        }
      });
      keypad.appendChild(btn);
    });
    padCard.appendChild(keypad);

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'btn-primary btn-lg';
    submitBtn.style.width = '100%';
    submitBtn.textContent = this.phase === 'setup' ? '비밀 숫자 확정 (암호화)' : '이 숫자로 추리하기';
    submitBtn.disabled = disabled || !isValidDigits(this.inputBuf);
    submitBtn.addEventListener('click', () => this._pressSubmit());
    padCard.appendChild(submitBtn);

    // 기록표 (내 추리 기록 / 상대 추리 기록)
    const historyGrid = document.createElement('div');
    historyGrid.className = 'bb-history-grid';

    const buildHistory = (titleText, list) => {
      const col = document.createElement('div');
      col.className = 'bb-history-col';
      const h = document.createElement('h4');
      h.className = 'bb-history-title';
      h.textContent = `${titleText} (${list.length}회)`;
      col.appendChild(h);

      const ul = document.createElement('ul');
      ul.className = 'bb-history-list';
      if (list.length === 0) {
        const li = document.createElement('li');
        li.className = 'bb-history-empty';
        li.textContent = '아직 기록 없음';
        ul.appendChild(li);
      } else {
        list.forEach((item, idx) => {
          const li = document.createElement('li');
          const num = document.createElement('span');
          num.className = 'bb-hist-guess';
          num.textContent = `#${list.length - idx}  ${item.guess}`;
          const res = document.createElement('span');
          res.className = 'bb-hist-res';
          res.textContent =
            item.strikes === 0 && item.balls === 0
              ? 'OUT'
              : `${item.strikes}S ${item.balls}B`;
          if (item.strikes === 3) res.style.color = 'var(--accent-emerald)';
          li.append(num, res);
          ul.appendChild(li);
        });
      }
      col.appendChild(ul);
      return col;
    };

    historyGrid.append(
      buildHistory('내 추리 기록', this.myGuesses),
      buildHistory(`${this.ctx.opponentName}의 추리`, this.oppGuesses)
    );

    const bodyGrid = document.createElement('div');
    bodyGrid.className = 'bb-main-grid';
    bodyGrid.append(padCard, historyGrid);

    wrap.appendChild(bodyGrid);
    container.appendChild(wrap);
  }

  destroy() {
    window.removeEventListener('keydown', this._onKeyDown);
  }
}

registerGame(new BaseballGame());
