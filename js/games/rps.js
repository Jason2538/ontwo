/**
 * 게임 플러그인 15: 가위바위보 (3판 2선승 · SHA-256 커밋-공개 동시 공개 공정 구조)
 */
import { randomSalt, sha256Hex } from '../core/realtime.js';
import { registerGame } from './registry.js';

const CHOICES = [
  { id: 'scissors', label: '가위', icon: '✌️' },
  { id: 'rock', label: '바위', icon: '✊' },
  { id: 'paper', label: '보', icon: '🖐️' },
];

function judgeRps(a, b) {
  if (a === b) return 'draw';
  if (
    (a === 'rock' && b === 'scissors') ||
    (a === 'scissors' && b === 'paper') ||
    (a === 'paper' && b === 'rock')
  ) {
    return 'a';
  }
  return 'b';
}

class RpsGame {
  constructor() {
    this.id = 'rps';
    this.name = '가위바위보';
    this.icon = '✊';
    this.category = 'reaction';
    this.duration = '30초';
    this.networkType = 'commit-reveal';
    this.description =
      '암호화 커밋-공개 방식으로 공정하게 진행되는 3판 2선승 가위바위보! 양쪽 모두 선택해야 동시에 공개됩니다.';
    this.controls = '가위 / 바위 / 보 버튼 터치 또는 1·2·3 키';

    this.ctx = null;
    this.subRound = 1;
    this.wins = { host: 0, guest: 0 };
    this.myChoice = null;
    this.mySalt = '';
    this.myCommitted = false;
    this.oppCommitHash = null;
    this.oppChoice = null;
    this.revealing = false;
    this.roundOutcomeText = '';
    this.finished = false;
    this.nextTimer = null;

    this._onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (this.myCommitted || this.revealing || this.finished) return;
      if (e.key === '1') this._pick('scissors');
      else if (e.key === '2') this._pick('rock');
      else if (e.key === '3') this._pick('paper');
    };
  }

  init(ctx) {
    this.ctx = ctx;
    this.subRound = 1;
    this.wins = { host: 0, guest: 0 };
    this.finished = false;
    this._resetSubRound();
    window.addEventListener('keydown', this._onKeyDown);
  }

  _resetSubRound() {
    this.myChoice = null;
    this.mySalt = randomSalt();
    this.myCommitted = false;
    this.oppCommitHash = null;
    this.oppChoice = null;
    this.revealing = false;
    this.roundOutcomeText = '';
  }

  start() {
    this.render();
  }

  async _pick(choiceId) {
    if (this.finished || this.myCommitted || this.revealing) return;
    this.myChoice = choiceId;
    this.myCommitted = true;
    const hash = await sha256Hex(`${this.subRound}:${choiceId}:${this.mySalt}`);
    this.ctx.sound.playReady(true);
    this.ctx.sendEvent('rps:commit', { round: this.subRound, hash }, { reliable: true });
    this._trySendReveal();
    this.render();
  }

  _trySendReveal() {
    if (this.myCommitted && this.oppCommitHash && !this.revealing) {
      this.revealing = true;
      this.ctx.sendEvent(
        'rps:reveal',
        { round: this.subRound, choice: this.myChoice, salt: this.mySalt },
        { reliable: true }
      );
    }
  }

  async onRemoteEvent(event) {
    if (this.finished) return;

    if (event.type === 'rps:commit') {
      if (event.payload?.round !== this.subRound) return;
      this.oppCommitHash = event.payload.hash;
      this._trySendReveal();
      this.render();
      return;
    }

    if (event.type === 'rps:reveal') {
      if (event.payload?.round !== this.subRound) return;
      const { choice, salt } = event.payload;
      if (!['rock', 'paper', 'scissors'].includes(choice)) return;

      // 커밋 해시 무결성 검증
      if (this.oppCommitHash) {
        const expected = await sha256Hex(`${this.subRound}:${choice}:${salt}`);
        if (expected !== this.oppCommitHash) {
          this.ctx.sound.playError();
          return;
        }
      }

      this.oppChoice = choice;
      this._resolveSubRound();
    }
  }

  _resolveSubRound() {
    if (!this.myChoice || !this.oppChoice || this.finished) return;

    const res = judgeRps(this.myChoice, this.oppChoice);
    const myRole = this.ctx.myRole;
    const oppRole = myRole === 'host' ? 'guest' : 'host';

    if (res === 'a') {
      this.wins[myRole] += 1;
      this.roundOutcomeText = '이번 판 승리! 🎉';
      this.ctx.sound.playScore();
    } else if (res === 'b') {
      this.wins[oppRole] += 1;
      this.roundOutcomeText = '이번 판 패배!';
      this.ctx.sound.playError();
    } else {
      this.roundOutcomeText = '비겼습니다! 다시 선택하세요.';
      this.ctx.sound.playBounce();
    }

    this.render();

    if (this.wins.host >= 2 || this.wins.guest >= 2) {
      this.finished = true;
      const winner = this.wins.host >= 2 ? 'host' : 'guest';
      this.nextTimer = setTimeout(() => {
        this.ctx.finish({
          winner,
          scoreA: this.wins.host,
          scoreB: this.wins.guest,
          reason: `가위바위보 3판 2선승 결과 ${this.wins.host} : ${this.wins.guest}`,
        });
      }, 1200);
      return;
    }

    this.nextTimer = setTimeout(() => {
      if (this.finished) return;
      this.subRound += 1;
      this._resetSubRound();
      this.render();
    }, 1500);
  }

  render() {
    const { container, hostName, guestName } = this.ctx;
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'rps-layout';

    const banner = document.createElement('div');
    banner.className = `turn-banner${!this.myCommitted ? ' is-my-turn' : ''}`;
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = this.roundOutcomeText
      ? this.roundOutcomeText
      : !this.myCommitted
        ? `${this.subRound}번째 대결 — 낼 손을 선택하세요 (동시 공개)`
        : '선택 암호화 완료! 상대방의 선택을 기다리는 중...';
    const score = document.createElement('div');
    score.className = 'turn-timer';
    score.textContent = `${hostName} ${this.wins.host} : ${this.wins.guest} ${guestName}`;
    banner.append(title, score);

    // 대결 쇼다운 박스
    const showdown = document.createElement('div');
    showdown.className = 'rps-showdown';

    const myMeta = CHOICES.find((c) => c.id === this.myChoice);
    const oppMeta = CHOICES.find((c) => c.id === this.oppChoice);

    const makeCard = (name, icon, stateText) => {
      const box = document.createElement('div');
      box.className = 'rps-player-box';
      const n = document.createElement('div');
      n.className = 'rps-player-name';
      n.textContent = name;
      const ic = document.createElement('div');
      ic.className = 'rps-big-icon';
      ic.textContent = icon;
      const st = document.createElement('div');
      st.className = 'rps-state-text';
      st.textContent = stateText;
      box.append(n, ic, st);
      return box;
    };

    showdown.append(
      makeCard(
        `${this.ctx.myName} (나)`,
        myMeta ? myMeta.icon : '❔',
        myMeta ? `${myMeta.label} 선택됨` : '선택 대기'
      ),
      makeCard(
        this.ctx.opponentName,
        oppMeta ? oppMeta.icon : this.oppCommitHash ? '🔒' : '❔',
        oppMeta ? oppMeta.label : this.oppCommitHash ? '선택 완료 (비공개)' : '고민 중...'
      )
    );

    // 선택 버튼 3개
    const btnRow = document.createElement('div');
    btnRow.className = 'rps-choice-row';
    CHOICES.forEach((c, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `rps-choice-btn${this.myChoice === c.id ? ' is-selected' : ''}`;
      btn.disabled = this.myCommitted || this.finished;
      btn.textContent = `${c.icon} ${c.label} (${idx + 1})`;
      btn.addEventListener('click', () => this._pick(c.id));
      btnRow.appendChild(btn);
    });

    wrap.append(banner, showdown, btnRow);
    container.appendChild(wrap);
  }

  destroy() {
    this.finished = true;
    if (this.nextTimer) {
      clearTimeout(this.nextTimer);
      this.nextTimer = null;
    }
    window.removeEventListener('keydown', this._onKeyDown);
  }
}

registerGame(new RpsGame());
