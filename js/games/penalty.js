/**
 * 게임 플러그인 17: 승부차기 (Penalty Kick · 커밋-공개 심리전 · 3구씩 + 동점 서든데스)
 */
import { randomSalt, sha256Hex } from '../core/realtime.js';
import { registerGame } from './registry.js';

const ZONES = [
  { id: 'left', label: '왼쪽', icon: '↖️', x: 112 },
  { id: 'center', label: '가운데', icon: '⬆️', x: 220 },
  { id: 'right', label: '오른쪽', icon: '↗️', x: 328 },
];

const W = 440;
const H = 260;
const BASE_KICKS_PER_PLAYER = 3;

class PenaltyGame {
  constructor() {
    this.id = 'penalty';
    this.name = '승부차기';
    this.icon = '⚽';
    this.category = 'turn';
    this.duration = '1~2분';
    this.networkType = 'commit-reveal';
    this.description =
      '키커와 골키퍼를 번갈아 맡는 1대1 승부차기 심리전! 왼쪽·가운데·오른쪽을 동시에 비밀 선택해 승부합니다.';
    this.controls = '방향 버튼 터치 또는 1(좌) · 2(중앙) · 3(우) 키';

    this.ctx = null;
    this.kickIndex = 1; // 1, 2, ...
    this.kickerRole = 'host';
    this.scores = { host: 0, guest: 0 };
    this.kicksTaken = { host: 0, guest: 0 };
    this.history = { host: [], guest: [] }; // 'G' | 'X'

    this.myZone = null;
    this.mySalt = '';
    this.myCommitted = false;
    this.oppCommitHash = null;
    this.oppZone = null;
    this.revealing = false;
    this.outcomeText = '';
    this.animProgress = 0;
    this.animRaf = null;
    this.lastShot = null; // { kickZone, keepZone, isGoal }
    this.nextTimer = null;
    this.finished = false;

    this.canvas = null;
    this.g = null;

    this._onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (this.finished || this.myCommitted || this.revealing) return;
      if (e.key === '1' || e.key === 'ArrowLeft') this._pick('left');
      else if (e.key === '2' || e.key === 'ArrowUp') this._pick('center');
      else if (e.key === '3' || e.key === 'ArrowRight') this._pick('right');
    };
  }

  init(ctx) {
    this.ctx = ctx;
    this.kickIndex = 1;
    this.kickerRole = ctx.firstTurnRole || 'host';
    this.scores = { host: 0, guest: 0 };
    this.kicksTaken = { host: 0, guest: 0 };
    this.history = { host: [], guest: [] };
    this.finished = false;
    this._resetKick();
    window.addEventListener('keydown', this._onKeyDown);
  }

  _resetKick() {
    this.myZone = null;
    this.mySalt = randomSalt();
    this.myCommitted = false;
    this.oppCommitHash = null;
    this.oppZone = null;
    this.revealing = false;
    this.outcomeText = '';
    this.lastShot = null;
    this.animProgress = 0;
  }

  start() {
    this.render();
  }

  async _pick(zoneId) {
    if (this.finished || this.myCommitted || this.revealing) return;
    this.myZone = zoneId;
    this.myCommitted = true;
    const hash = await sha256Hex(`${this.kickIndex}:${zoneId}:${this.mySalt}`);
    this.ctx.sound.playReady(true);
    this.ctx.sendEvent('pk:commit', { kickIndex: this.kickIndex, hash }, { reliable: true });
    this._trySendReveal();
    this.render();
  }

  _trySendReveal() {
    if (this.myCommitted && this.oppCommitHash && !this.revealing) {
      this.revealing = true;
      this.ctx.sendEvent(
        'pk:reveal',
        { kickIndex: this.kickIndex, zone: this.myZone, salt: this.mySalt },
        { reliable: true }
      );
    }
  }

  async onRemoteEvent(event) {
    if (this.finished) return;

    if (event.type === 'pk:commit') {
      if (event.payload?.kickIndex !== this.kickIndex) return;
      this.oppCommitHash = event.payload.hash;
      this._trySendReveal();
      this.render();
      return;
    }

    if (event.type === 'pk:reveal') {
      if (event.payload?.kickIndex !== this.kickIndex) return;
      const { zone, salt } = event.payload;
      if (!['left', 'center', 'right'].includes(zone)) return;

      if (this.oppCommitHash) {
        const expected = await sha256Hex(`${this.kickIndex}:${zone}:${salt}`);
        if (expected !== this.oppCommitHash) {
          this.ctx.sound.playError();
          return;
        }
      }
      this.oppZone = zone;
      this._resolveKick();
    }
  }

  _resolveKick() {
    if (!this.myZone || !this.oppZone || this.finished) return;

    const iAmKicker = this.kickerRole === this.ctx.myRole;
    const kickZone = iAmKicker ? this.myZone : this.oppZone;
    const keepZone = iAmKicker ? this.oppZone : this.myZone;
    const isGoal = kickZone !== keepZone;

    this.kicksTaken[this.kickerRole] += 1;
    this.history[this.kickerRole].push(isGoal ? '⚽' : '❌');
    if (isGoal) {
      this.scores[this.kickerRole] += 1;
      this.outcomeText = '골인! ⚽ 완벽하게 속였습니다!';
      this.ctx.sound.playScore();
    } else {
      this.outcomeText = '슈퍼 세이브! 🧤 방향을 완벽히 읽었습니다!';
      this.ctx.sound.playBounce();
    }

    this.lastShot = { kickZone, keepZone, isGoal };
    this.render();
    this._playShotAnim();

    const winner = this._checkMatchWinner();
    if (winner) {
      this.finished = true;
      this.nextTimer = setTimeout(() => {
        this.ctx.finish({
          winner,
          scoreA: this.scores.host,
          scoreB: this.scores.guest,
          reason: `승부차기 최종 스코어 ${this.scores.host} : ${this.scores.guest}`,
        });
      }, 1450);
      return;
    }

    this.nextTimer = setTimeout(() => {
      if (this.finished) return;
      this.kickIndex += 1;
      this.kickerRole = this.kickerRole === 'host' ? 'guest' : 'host';
      this._resetKick();
      this.render();
    }, 1700);
  }

  _checkMatchWinner() {
    const hTaken = this.kicksTaken.host;
    const gTaken = this.kicksTaken.guest;
    const hScore = this.scores.host;
    const gScore = this.scores.guest;

    // 기본 3구씩 진행 중 조기 확정 체크
    if (hTaken <= BASE_KICKS_PER_PLAYER && gTaken <= BASE_KICKS_PER_PLAYER) {
      const hRem = BASE_KICKS_PER_PLAYER - hTaken;
      const gRem = BASE_KICKS_PER_PLAYER - gTaken;
      if (hScore > gScore + gRem) return 'host';
      if (gScore > hScore + hRem) return 'guest';
      if (hTaken === BASE_KICKS_PER_PLAYER && gTaken === BASE_KICKS_PER_PLAYER) {
        if (hScore > gScore) return 'host';
        if (gScore > hScore) return 'guest';
      }
      return null;
    }

    // 서든데스: 양쪽 같은 횟수를 찬 시점에 점수 차이가 나면 종료
    if (hTaken === gTaken && hScore !== gScore) {
      return hScore > gScore ? 'host' : 'guest';
    }
    return null;
  }

  _playShotAnim() {
    if (this.animRaf) cancelAnimationFrame(this.animRaf);
    const start = performance.now();
    const step = (now) => {
      this.animProgress = Math.min(1, (now - start) / 420);
      this._drawGoalScene();
      if (this.animProgress < 1) {
        this.animRaf = requestAnimationFrame(step);
      } else {
        this.animRaf = null;
      }
    };
    this.animRaf = requestAnimationFrame(step);
  }

  _drawGoalScene() {
    if (!this.g) return;
    const g = this.g;

    // 잔디 배경
    g.fillStyle = '#0c261c';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#103325';
    g.fillRect(0, 145, W, H - 145);

    // 골대 프레임 & 그물
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 1;
    for (let x = 60; x <= 380; x += 20) {
      g.beginPath();
      g.moveTo(x, 38);
      g.lineTo(x, 148);
      g.stroke();
    }
    for (let y = 38; y <= 148; y += 22) {
      g.beginPath();
      g.moveTo(60, y);
      g.lineTo(380, y);
      g.stroke();
    }

    g.strokeStyle = '#f4f7fb';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(60, 148);
    g.lineTo(60, 38);
    g.lineTo(380, 38);
    g.lineTo(380, 148);
    g.stroke();

    // 3개 구역 가이드
    ZONES.forEach((z) => {
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.beginPath();
      g.arc(z.x, 96, 28, 0, Math.PI * 2);
      g.fill();
    });

    const t = this.lastShot ? this.animProgress : 0;
    const ease = 1 - Math.pow(1 - t, 3);

    // 골키퍼 위치
    let keeperX = W / 2;
    let keeperY = 122;
    if (this.lastShot) {
      const target = ZONES.find((z) => z.id === this.lastShot.keepZone);
      if (target) {
        keeperX = W / 2 + (target.x - W / 2) * ease;
        keeperY = 122 - (target.id === 'center' ? 14 : 20) * ease;
      }
    }

    // 골키퍼 그리기
    g.fillStyle = '#fbbf24';
    g.beginPath();
    g.arc(keeperX, keeperY, 18, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#090d16';
    g.font = '700 18px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('🧤', keeperX, keeperY + 1);

    // 공 위치
    let ballX = W / 2;
    let ballY = 224;
    let ballR = 14;
    if (this.lastShot) {
      const target = ZONES.find((z) => z.id === this.lastShot.kickZone);
      if (target) {
        ballX = W / 2 + (target.x - W / 2) * ease;
        ballY = 224 + (92 - 224) * ease;
        ballR = 14 - 4 * ease;
      }
    }

    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(ballX, ballY, ballR, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#090d16';
    g.lineWidth = 2;
    g.stroke();

    if (this.lastShot && t >= 0.9) {
      g.fillStyle = this.lastShot.isGoal ? '#34d399' : '#fb7185';
      g.font = '800 26px Outfit, sans-serif';
      g.fillText(this.lastShot.isGoal ? 'GOAL!' : 'SAVED!', W / 2, 192);
    }
  }

  render() {
    const { container, hostName, guestName, myRole } = this.ctx;
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'rps-layout';

    const iAmKicker = this.kickerRole === myRole;
    const isSudden =
      this.kicksTaken.host >= BASE_KICKS_PER_PLAYER && this.kicksTaken.guest >= BASE_KICKS_PER_PLAYER;

    const banner = document.createElement('div');
    banner.className = `turn-banner${!this.myCommitted ? ' is-my-turn' : ''}`;
    const title = document.createElement('div');
    title.className = 'turn-status-text';
    title.textContent = this.outcomeText
      ? this.outcomeText
      : !this.myCommitted
        ? `${isSudden ? '⚡ 서든데스 · ' : ''}${iAmKicker ? '⚽ 내가 키커! 슛 방향을 고르세요' : '🧤 내가 골키퍼! 막을 방향을 고르세요'}`
        : '방향 선택 완료! 상대방의 선택을 기다리는 중...';

    const score = document.createElement('div');
    score.className = 'turn-timer';
    score.textContent = `${hostName} ${this.scores.host} : ${this.scores.guest} ${guestName}`;
    banner.append(title, score);

    // 킥 기록 줄
    const histRow = document.createElement('div');
    histRow.className = 'pk-history-row';
    const hLine = document.createElement('span');
    hLine.style.color = 'var(--accent-cyan)';
    hLine.textContent = `${hostName}: ${this.history.host.join(' ') || '-'}`;
    const gLine = document.createElement('span');
    gLine.style.color = 'var(--accent-coral)';
    gLine.textContent = `${guestName}: ${this.history.guest.join(' ') || '-'}`;
    histRow.append(hLine, gLine);

    // 골대 캔버스
    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'board-canvas-wrap';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-board-canvas';
    const dispW = Math.max(270, Math.min(container.clientWidth - 16, W));
    const dispH = Math.round((dispW * H) / W);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${dispW}px`;
    this.canvas.style.height = `${dispH}px`;
    this.canvas.width = Math.floor(W * dpr);
    this.canvas.height = Math.floor(H * dpr);
    this.g = this.canvas.getContext('2d');
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    canvasWrap.appendChild(this.canvas);

    // 3방향 선택 버튼
    const btnRow = document.createElement('div');
    btnRow.className = 'rps-choice-row';
    ZONES.forEach((z, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `rps-choice-btn${this.myZone === z.id ? ' is-selected' : ''}`;
      btn.disabled = this.myCommitted || this.finished;
      btn.textContent = `${z.icon} ${z.label} (${idx + 1})`;
      btn.addEventListener('click', () => this._pick(z.id));
      btnRow.appendChild(btn);
    });

    wrap.append(banner, histRow, canvasWrap, btnRow);
    container.appendChild(wrap);

    this._drawGoalScene();
  }

  destroy() {
    this.finished = true;
    if (this.nextTimer) {
      clearTimeout(this.nextTimer);
      this.nextTimer = null;
    }
    if (this.animRaf) {
      cancelAnimationFrame(this.animRaf);
      this.animRaf = null;
    }
    window.removeEventListener('keydown', this._onKeyDown);
  }
}

registerGame(new PenaltyGame());
