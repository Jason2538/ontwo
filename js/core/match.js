/**
 * 매치 컨트롤러 (단판 / 3판 2선승 / 5판 3선승 / 종합 대결 올라운더 + 동점 서든데스 + 결과 폭죽 + 재대결)
 */
import { network } from './network.js';
import { sound } from './sound.js';
import { showToast } from './ui.js';
import { getGameById } from '../games/registry.js';

const MODE_META = {
  single: { label: '단판 승부', targetWins: 1 },
  bo3: { label: '3판 2선승', targetWins: 2 },
  bo5: { label: '5판 3선승', targetWins: 3 },
  allrounder: { label: '종합 대결', targetWins: null },
};

const SUDDEN_DEATH_POOL = ['reaction', 'rps', 'mathsprint'];

function formatScore(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

class MatchController {
  constructor() {
    this.stageEl = document.getElementById('game-stage');
    this.session = null;
    this.activePlugin = null;
    this.countdownTimer = null;
    this.fireworksRaf = null;

    this.pendingGameEvents = [];
    this.pendingAcks = new Map();
    this.processedEventIds = new Set();

    this.callbacks = {
      onReturnToRoom: () => {},
      onLeaveRoom: () => {},
    };
  }

  setCallbacks(callbacks) {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  isActive() {
    return Boolean(this.session);
  }

  _sendReliable(type, payload, ackId) {
    this._clearAck(ackId);
    const wrapped = { ...payload, _ackId: ackId };
    network.send(type, wrapped, { ordered: false });

    let attempts = 1;
    const timer = setInterval(() => {
      if (!this.session || attempts >= 5) {
        this._clearAck(ackId);
        return;
      }
      attempts += 1;
      network.send(type, wrapped, { ordered: false });
    }, 850);

    this.pendingAcks.set(ackId, timer);
  }

  _clearAck(ackId) {
    const timer = this.pendingAcks.get(ackId);
    if (timer) {
      clearInterval(timer);
      this.pendingAcks.delete(ackId);
    }
  }

  _clearAllAcks() {
    for (const timer of this.pendingAcks.values()) {
      clearInterval(timer);
    }
    this.pendingAcks.clear();
  }

  _sendAck(ackId) {
    if (!ackId) return;
    network.send('match:ack', { ackId }, { ordered: false });
  }

  // --------------------------------------------------------------------------
  // 매치 시작 (호스트)
  // --------------------------------------------------------------------------

  startAsHost(roomState, options = {}) {
    const modeKey = MODE_META[roomState.mode] ? roomState.mode : 'single';
    let gameQueue = [roomState.gameId];

    if (modeKey === 'allrounder') {
      const selected = Array.isArray(options.allrounderGames) ? options.allrounderGames : [];
      if (selected.length < 3 || selected.length > 7) {
        throw new Error('종합 대결은 3~7개의 게임을 선택해야 합니다.');
      }
      gameQueue = [...selected];
    }

    const firstGame = getGameById(gameQueue[0]);
    if (!firstGame || !firstGame.playable) {
      throw new Error('플레이할 수 없는 게임이 포함되어 있습니다.');
    }

    const matchId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const firstTurn = Math.random() < 0.5 ? 'host' : 'guest';

    const payload = {
      matchId,
      gameId: gameQueue[0],
      gameQueue,
      mode: modeKey,
      firstTurn,
      omokTimeoutRule: options.omokTimeoutRule || 'random',
      hostName: roomState.host?.name || '호스트',
      guestName: roomState.guest?.name || '게스트',
    };

    network.updateRoomRecord(roomState.code, { status: 'playing' });
    this._beginSession(roomState, payload);
    this._sendReliable('match:start', payload, `start:${matchId}`);
  }

  // --------------------------------------------------------------------------
  // 원격 매치/게임 이벤트 수신
  // --------------------------------------------------------------------------

  handleRemoteEvent(envelope, roomState) {
    const { type, payload } = envelope;

    if (type === 'match:ack') {
      if (payload?.ackId) this._clearAck(payload.ackId);
      return true;
    }

    if (type === 'match:start') {
      this._sendAck(payload?._ackId);
      if (roomState.myRole !== 'guest') return true;
      if (this.session && this.session.matchId === payload?.matchId) return true;
      this._beginSession(roomState, payload);
      return true;
    }

    if (!this.session) return false;

    if (type === 'match:next_round') {
      this._sendAck(payload?._ackId);
      if (payload?.matchId !== this.session.matchId) return true;
      if (this.session.round >= payload.round) return true;

      this.session.round = payload.round;
      this.session.firstTurn = payload.firstTurn;
      this.session.hostScore = payload.hostScore;
      this.session.guestScore = payload.guestScore;
      this.session.isSuddenDeath = Boolean(payload.isSuddenDeath);

      if (payload.gameId) {
        const nextGame = getGameById(payload.gameId);
        if (nextGame) this.session.game = nextGame;
      }

      this._startRoundCountdown(payload.bannerNote || null);
      return true;
    }

    if (type === 'match:abort_to_room') {
      showToast(payload?.message || '상대방이 대기실로 돌아갔습니다.');
      this.destroy();
      this.callbacks.onReturnToRoom();
      return true;
    }

    if (type === 'match:rematch_vote') {
      if (payload?.matchId !== this.session.matchId) return true;
      this.session.remoteRematch = true;
      this._updateRematchUI();
      this._checkRematchReady(roomState);
      return true;
    }

    if (type === 'game:event') {
      this._sendAck(payload?._ackId);

      if (payload?.matchId !== this.session.matchId) return true;
      if (payload?.round < this.session.round) return true;

      const eventId = payload?._ackId || `${payload?.round}:${envelope.senderId}:${envelope.seq}`;
      if (this.processedEventIds.has(eventId)) return true;

      const gameEvent = {
        type: payload.eventType,
        payload: payload.data,
        role: envelope.role,
        senderId: envelope.senderId,
        seq: envelope.seq,
        round: payload.round,
        eventId,
      };

      if (
        !this.activePlugin ||
        this.session.phase === 'countdown' ||
        payload.round > this.session.round
      ) {
        this.pendingGameEvents.push(gameEvent);
        return true;
      }

      this.processedEventIds.add(eventId);
      if (typeof this.activePlugin.onRemoteEvent === 'function') {
        this.activePlugin.onRemoteEvent(gameEvent);
      }
      return true;
    }

    return false;
  }

  handleOpponentDisconnectTimeout(reasonText) {
    if (!this.session || this.session.phase === 'result') return;
    const winner = this.session.myRole;
    this._finishMatch({
      winner,
      scoreA: this.session.hostScore + (winner === 'host' ? 1 : 0),
      scoreB: this.session.guestScore + (winner === 'guest' ? 1 : 0),
      reason: reasonText || '상대방 접속 종료 (30초 초과)',
    });
  }

  // --------------------------------------------------------------------------
  // 세션 초기화 및 라운드 진행
  // --------------------------------------------------------------------------

  _beginSession(roomState, config) {
    this.destroy();

    const modeInfo = MODE_META[config.mode] || MODE_META.single;
    const queue =
      Array.isArray(config.gameQueue) && config.gameQueue.length > 0
        ? config.gameQueue
        : [config.gameId];
    const game = getGameById(queue[0]);
    if (!game || !game.playable) return;

    this.session = {
      matchId: config.matchId,
      roomCode: roomState.code,
      myRole: roomState.myRole,
      hostName: config.hostName || roomState.host?.name || '호스트',
      guestName: config.guestName || roomState.guest?.name || '게스트',
      game,
      gameQueue: queue,
      modeKey: config.mode,
      modeLabel: modeInfo.label,
      targetWins: modeInfo.targetWins,
      omokTimeoutRule: config.omokTimeoutRule || 'random',
      round: 1,
      isSuddenDeath: false,
      firstTurn: config.firstTurn || 'host',
      hostScore: 0,
      guestScore: 0,
      startedAt: Date.now(),
      phase: 'countdown',
      roundSettled: false,
      myRematch: false,
      remoteRematch: false,
      eventCounter: 0,
      roomStateRef: roomState,
    };

    this._renderShell();
    this._startRoundCountdown();
  }

  _renderShell() {
    if (!this.stageEl || !this.session) return;
    const s = this.session;

    this.stageEl.innerHTML = '';

    const hud = document.createElement('div');
    hud.className = 'match-hud';

    const left = document.createElement('div');
    left.className = 'match-hud-left';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn-secondary btn-sm';
    backBtn.textContent = '← 대기실';
    backBtn.addEventListener('click', () => {
      sound.playClick();
      if (this.session && this.session.phase !== 'result') {
        network.send('match:abort_to_room', {
          message: `${s.myRole === 'host' ? s.hostName : s.guestName} 님이 대결을 종료하고 대기실로 이동했습니다.`,
        });
      }
      this.destroy();
      this.callbacks.onReturnToRoom();
    });

    const titleBlock = document.createElement('div');
    titleBlock.className = 'match-title-block';

    const nameEl = document.createElement('div');
    nameEl.className = 'match-game-name';
    nameEl.id = 'hud-game-name';
    nameEl.textContent = `${s.game.icon} ${s.game.name}`;

    const modeEl = document.createElement('div');
    modeEl.className = 'match-mode-meta';
    modeEl.id = 'hud-round-meta';
    modeEl.textContent = `${s.modeLabel} · ${s.round}라운드`;

    titleBlock.append(nameEl, modeEl);
    left.append(backBtn, titleBlock);

    const scoreboard = document.createElement('div');
    scoreboard.className = 'match-scoreboard';

    const hostEl = document.createElement('div');
    hostEl.className = 'score-player is-host';
    const hostNameSpan = document.createElement('span');
    hostNameSpan.className = 'score-player-name';
    hostNameSpan.textContent = s.myRole === 'host' ? `${s.hostName}(나)` : s.hostName;
    hostEl.append(hostNameSpan);

    const scoreNum = document.createElement('div');
    scoreNum.className = 'score-numbers';
    scoreNum.id = 'hud-score-numbers';
    scoreNum.textContent = `${formatScore(s.hostScore)} : ${formatScore(s.guestScore)}`;

    const guestEl = document.createElement('div');
    guestEl.className = 'score-player is-guest';
    const guestNameSpan = document.createElement('span');
    guestNameSpan.className = 'score-player-name';
    guestNameSpan.textContent = s.myRole === 'guest' ? `${s.guestName}(나)` : s.guestName;
    guestEl.append(guestNameSpan);

    scoreboard.append(hostEl, scoreNum, guestEl);

    const rightMeta = document.createElement('div');
    rightMeta.className = 'match-mode-meta';
    rightMeta.textContent = `방 ${s.roomCode}`;

    hud.append(left, scoreboard, rightMeta);

    const canvasShell = document.createElement('div');
    canvasShell.className = 'match-canvas-shell';
    canvasShell.id = 'match-canvas-shell';

    this.stageEl.append(hud, canvasShell);
  }

  _updateHud() {
    if (!this.session) return;
    const s = this.session;
    const nameEl = document.getElementById('hud-game-name');
    const roundMeta = document.getElementById('hud-round-meta');
    const scoreNum = document.getElementById('hud-score-numbers');

    if (nameEl) {
      nameEl.textContent = `${s.game.icon} ${s.game.name}`;
    }
    if (roundMeta) {
      if (s.isSuddenDeath) {
        roundMeta.textContent = '종합 대결 · 동점 서든데스 결승!';
      } else if (s.modeKey === 'allrounder') {
        roundMeta.textContent = `종합 대결 · ${s.round} / ${s.gameQueue.length} 게임`;
      } else {
        roundMeta.textContent = `${s.modeLabel} · ${s.round}라운드 (먼저 ${s.targetWins}승)`;
      }
    }
    if (scoreNum) {
      scoreNum.textContent = `${formatScore(s.hostScore)} : ${formatScore(s.guestScore)}`;
    }
  }

  _startRoundCountdown(bannerNote = null) {
    if (!this.session) return;
    this._clearTimersAndPlugin();
    this.session.phase = 'countdown';
    this.session.roundSettled = false;
    this._updateHud();

    const shell = document.getElementById('match-canvas-shell');
    if (!shell) return;
    shell.innerHTML = '';

    const s = this.session;
    const firstPlayerName = s.firstTurn === 'host' ? s.hostName : s.guestName;

    const card = document.createElement('div');
    card.className = 'countdown-card';

    const kicker = document.createElement('div');
    kicker.className = 'countdown-kicker';
    kicker.textContent =
      bannerNote ||
      (s.isSuddenDeath
        ? '⚡ 동점 서든데스 최종 결승!'
        : s.modeKey === 'allrounder'
          ? `종합 대결 · ${s.round} / ${s.gameQueue.length}번째 게임`
          : `${s.modeLabel} · ${s.round}라운드 준비`);

    const title = document.createElement('h2');
    title.className = 'countdown-title';
    title.textContent = `${s.game.icon} ${s.game.name}`;

    const num = document.createElement('div');
    num.className = 'countdown-number';
    num.textContent = '3';

    const rule = document.createElement('p');
    rule.className = 'countdown-rule';
    rule.textContent = s.game.description;

    const firstTurnText = document.createElement('div');
    firstTurnText.className = 'countdown-kicker';
    firstTurnText.textContent =
      s.game.category === 'turn'
        ? `이번 라운드 선공: ${firstPlayerName}${s.firstTurn === s.myRole ? ' (나)' : ''}`
        : `분류: ${s.game.categoryLabel} · 예상 ${s.game.duration}`;

    const ctrl = document.createElement('div');
    ctrl.className = 'countdown-controls';
    ctrl.textContent = `조작법: ${s.game.controls}`;

    card.append(kicker, title, num, firstTurnText, rule, ctrl);
    shell.appendChild(card);

    let count = 3;
    sound.playCountdown(count);

    this.countdownTimer = setInterval(() => {
      count -= 1;
      if (count > 0) {
        num.textContent = String(count);
        sound.playCountdown(count);
      } else {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
        sound.playCountdown(0);
        this._mountAndStartPlugin();
      }
    }, 1000);
  }

  _mountAndStartPlugin() {
    if (!this.session) return;
    const shell = document.getElementById('match-canvas-shell');
    if (!shell) return;
    shell.innerHTML = '';

    const s = this.session;
    s.phase = 'playing';
    s.roundSettled = false;

    const plugin = s.game;
    this.activePlugin = plugin;

    const ctx = {
      container: shell,
      roomCode: s.roomCode,
      myRole: s.myRole,
      myName: s.myRole === 'host' ? s.hostName : s.guestName,
      opponentName: s.myRole === 'host' ? s.guestName : s.hostName,
      hostName: s.hostName,
      guestName: s.guestName,
      roundNumber: s.round,
      firstTurnRole: s.firstTurn,
      options: {
        omokTimeoutRule: s.omokTimeoutRule,
      },
      sound,
      sendEvent: (eventType, data = {}, { reliable = true } = {}) => {
        if (!this.session) return;
        this.session.eventCounter += 1;
        const payload = {
          matchId: this.session.matchId,
          round: this.session.round,
          eventType,
          data,
        };
        if (reliable) {
          const ackId = `ev:${this.session.matchId}:${this.session.round}:${this.session.myRole}:${this.session.eventCounter}`;
          this._sendReliable('game:event', payload, ackId);
        } else {
          network.send('game:event', payload, { ordered: false });
        }
      },
      finish: (result) => this._onRoundFinished(result),
    };

    plugin.init(ctx);
    plugin.start();
    plugin.render();
    this._flushPendingGameEvents();
  }

  _flushPendingGameEvents() {
    if (!this.session || !this.activePlugin || this.pendingGameEvents.length === 0) return;

    const currentRound = this.session.round;
    const remaining = [];

    for (const ev of this.pendingGameEvents) {
      if (ev.round === currentRound) {
        if (!this.processedEventIds.has(ev.eventId)) {
          this.processedEventIds.add(ev.eventId);
          if (typeof this.activePlugin.onRemoteEvent === 'function') {
            this.activePlugin.onRemoteEvent(ev);
          }
        }
      } else if (ev.round > currentRound) {
        remaining.push(ev);
      }
    }
    this.pendingGameEvents = remaining;
  }

  _onRoundFinished(result) {
    if (!this.session || this.session.roundSettled) return;
    this.session.roundSettled = true;

    const s = this.session;
    const winner = result?.winner || 'draw';
    const reason = result?.reason || '경기 종료';

    if (s.modeKey === 'allrounder') {
      if (winner === 'host') s.hostScore += 1;
      else if (winner === 'guest') s.guestScore += 1;
      else {
        s.hostScore += 0.5;
        s.guestScore += 0.5;
      }
    } else {
      if (winner === 'host') s.hostScore += 1;
      else if (winner === 'guest') s.guestScore += 1;
    }

    this._updateHud();

    // 종료 조건 판단
    let matchOver = false;
    let triggerSuddenDeath = false;

    if (s.modeKey === 'allrounder') {
      if (s.isSuddenDeath) {
        // 서든데스에서 승부가 갈리면 종료, 또 비기면 한 판 더
        if (winner !== 'draw') {
          matchOver = true;
        } else {
          triggerSuddenDeath = true;
        }
      } else if (s.round >= s.gameQueue.length) {
        if (s.hostScore !== s.guestScore) {
          matchOver = true;
        } else {
          triggerSuddenDeath = true;
        }
      }
    } else {
      matchOver =
        s.modeKey === 'single' ||
        s.hostScore >= s.targetWins ||
        s.guestScore >= s.targetWins;
    }

    if (matchOver) {
      const finalWinner =
        s.hostScore > s.guestScore
          ? 'host'
          : s.guestScore > s.hostScore
            ? 'guest'
            : winner;

      const finalReason =
        s.modeKey === 'allrounder'
          ? s.isSuddenDeath
            ? `서든데스 결승 승리! (${reason})`
            : `종합 대결 ${s.gameQueue.length}종 합산 점수 ${formatScore(s.hostScore)} : ${formatScore(s.guestScore)}`
          : reason;

      setTimeout(() => {
        if (!this.session || this.session.matchId !== s.matchId) return;
        this._finishMatch({
          winner: finalWinner,
          scoreA: s.hostScore,
          scoreB: s.guestScore,
          reason: finalReason,
        });
      }, 1100);
      return;
    }

    // 다음 라운드 / 다음 게임 / 서든데스 진행
    s.phase = 'between';
    const winnerName =
      winner === 'host' ? s.hostName : winner === 'guest' ? s.guestName : '무승부';

    showToast(
      triggerSuddenDeath
        ? '종합 점수 동점! 서든데스 결승전으로 넘어갑니다!'
        : winner === 'draw'
          ? `${s.round}라운드 무승부! 다음 대결을 준비합니다.`
          : `${s.round}라운드 ${winnerName} 승리! (${formatScore(s.hostScore)} : ${formatScore(s.guestScore)})`,
      triggerSuddenDeath ? 'info' : winner === s.myRole ? 'success' : 'info',
      2600
    );

    if (s.myRole === 'host') {
      setTimeout(() => {
        if (!this.session || this.session.matchId !== s.matchId) return;
        s.round += 1;
        s.firstTurn = s.firstTurn === 'host' ? 'guest' : 'host';

        let nextGameId = s.game.id;
        let bannerNote = `${s.round - 1}라운드 결과: ${
          winnerName === '무승부' ? '무승부' : `${winnerName} 승`
        } · 다음 라운드`;

        if (triggerSuddenDeath) {
          s.isSuddenDeath = true;
          nextGameId = SUDDEN_DEATH_POOL[Math.floor(Math.random() * SUDDEN_DEATH_POOL.length)];
          bannerNote = `⚡ 동점 (${formatScore(s.hostScore)}:${formatScore(s.guestScore)}) 서든데스 결승!`;
        } else if (s.modeKey === 'allrounder') {
          nextGameId = s.gameQueue[s.round - 1] || s.game.id;
          bannerNote = `종합 대결 ${s.round} / ${s.gameQueue.length} · 현재 ${formatScore(s.hostScore)} : ${formatScore(s.guestScore)}`;
        }

        const nextGame = getGameById(nextGameId);
        if (nextGame) s.game = nextGame;

        this._sendReliable(
          'match:next_round',
          {
            matchId: s.matchId,
            round: s.round,
            firstTurn: s.firstTurn,
            hostScore: s.hostScore,
            guestScore: s.guestScore,
            gameId: nextGameId,
            isSuddenDeath: s.isSuddenDeath,
            bannerNote,
          },
          `next:${s.matchId}:${s.round}`
        );
        this._startRoundCountdown(bannerNote);
      }, 1900);
    }
  }

  // --------------------------------------------------------------------------
  // 최종 결과 화면 + 폭죽 + 재대결
  // --------------------------------------------------------------------------

  _finishMatch({ winner, scoreA, scoreB, reason }) {
    if (!this.session) return;
    this._clearTimersAndPlugin();
    this._clearAllAcks();

    const s = this.session;
    s.phase = 'result';
    s.myRematch = false;
    s.remoteRematch = false;

    const elapsedSec = Math.max(1, Math.round((Date.now() - s.startedAt) / 1000));
    const minutes = Math.floor(elapsedSec / 60);
    const seconds = elapsedSec % 60;
    const durationText = minutes > 0 ? `${minutes}분 ${seconds}초` : `${seconds}초`;

    const isWin = winner === s.myRole;
    const isDraw = winner === 'draw';

    if (isWin) sound.playVictory();
    else if (!isDraw) sound.playDefeat();
    else sound.playJoin();

    if (s.myRole === 'host') {
      network.updateRoomRecord(s.roomCode, { status: 'waiting' });
    }

    const shell = document.getElementById('match-canvas-shell');
    if (!shell) return;
    shell.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'result-card';

    const fwCanvas = document.createElement('canvas');
    fwCanvas.className = 'fireworks-canvas';
    card.appendChild(fwCanvas);

    const content = document.createElement('div');
    content.className = 'result-content';

    const outcome = document.createElement('h2');
    outcome.className = `result-outcome ${isDraw ? 'is-draw' : isWin ? 'is-win' : 'is-lose'}`;
    outcome.textContent =
      s.modeKey === 'allrounder'
        ? isDraw
          ? '종합 무승부!'
          : isWin
            ? '종합 챔피언 등극!'
            : '종합 대결 패배!'
        : isDraw
          ? '무승부!'
          : isWin
            ? '승리했습니다!'
            : '아쉬운 패배!';

    const reasonEl = document.createElement('p');
    reasonEl.className = 'result-reason';
    reasonEl.textContent = reason;

    const scoreBox = document.createElement('div');
    scoreBox.className = 'result-score-box';

    const hostCol = document.createElement('div');
    hostCol.className = 'result-player-col';
    const hostLabel = document.createElement('span');
    hostLabel.className = 'result-player-label';
    hostLabel.textContent = '호스트 · P1';
    const hostName = document.createElement('span');
    hostName.className = 'result-player-name';
    hostName.style.color = 'var(--accent-cyan)';
    hostName.textContent = s.hostName;
    hostCol.append(hostLabel, hostName);

    const bigScore = document.createElement('div');
    bigScore.className = 'result-score-big';
    bigScore.textContent = `${formatScore(scoreA)} : ${formatScore(scoreB)}`;

    const guestCol = document.createElement('div');
    guestCol.className = 'result-player-col';
    const guestLabel = document.createElement('span');
    guestLabel.className = 'result-player-label';
    guestLabel.textContent = '게스트 · P2';
    const guestName = document.createElement('span');
    guestName.className = 'result-player-name';
    guestName.style.color = 'var(--accent-coral)';
    guestName.textContent = s.guestName;
    guestCol.append(guestLabel, guestName);

    scoreBox.append(hostCol, bigScore, guestCol);

    const stats = document.createElement('div');
    stats.className = 'result-stats-row';
    stats.textContent =
      s.modeKey === 'allrounder'
        ? `🏆 종합 대결 (${s.gameQueue.length}종${s.isSuddenDeath ? ' + 서든데스' : ''}) · 소요 ${durationText}`
        : `${s.game.icon} ${s.game.name} · ${s.modeLabel} · 총 ${s.round}라운드 · 소요 ${durationText}`;

    const rematchNote = document.createElement('p');
    rematchNote.className = 'rematch-note';
    rematchNote.id = 'result-rematch-note';

    const actions = document.createElement('div');
    actions.className = 'result-actions';

    const btnRematch = document.createElement('button');
    btnRematch.type = 'button';
    btnRematch.id = 'btn-result-rematch';
    btnRematch.className = 'btn-primary btn-lg';
    btnRematch.textContent = '재대결';
    btnRematch.addEventListener('click', () => {
      if (!this.session || this.session.myRematch) return;
      sound.playReady(true);
      this.session.myRematch = true;
      network.send('match:rematch_vote', { matchId: this.session.matchId }, { ordered: false });
      this._updateRematchUI();
      this._checkRematchReady(this.session.roomStateRef);
    });

    const btnOtherGame = document.createElement('button');
    btnOtherGame.type = 'button';
    btnOtherGame.className = 'btn-secondary btn-lg';
    btnOtherGame.textContent = '다른 게임';
    btnOtherGame.addEventListener('click', () => {
      sound.playClick();
      this.destroy();
      this.callbacks.onReturnToRoom();
    });

    const btnLeave = document.createElement('button');
    btnLeave.type = 'button';
    btnLeave.className = 'btn-secondary btn-lg';
    btnLeave.textContent = '나가기';
    btnLeave.addEventListener('click', () => {
      sound.playClick();
      this.destroy();
      this.callbacks.onLeaveRoom();
    });

    actions.append(btnRematch, btnOtherGame, btnLeave);
    content.append(outcome, reasonEl, scoreBox, stats, rematchNote, actions);
    card.appendChild(content);
    shell.appendChild(card);

    if (isWin && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this._startFireworks(fwCanvas);
    }
  }

  _updateRematchUI() {
    if (!this.session) return;
    const note = document.getElementById('result-rematch-note');
    const btn = document.getElementById('btn-result-rematch');
    if (!note || !btn) return;

    if (this.session.myRematch && !this.session.remoteRematch) {
      btn.disabled = true;
      btn.textContent = '상대 수락 대기 중...';
      note.textContent = '재대결을 요청했습니다. 상대방이 수락하면 바로 시작합니다.';
    } else if (!this.session.myRematch && this.session.remoteRematch) {
      btn.textContent = '재대결 수락하기';
      note.textContent = '상대방이 재대결을 요청했습니다!';
    }
  }

  _checkRematchReady(roomState) {
    if (!this.session) return;
    if (this.session.myRematch && this.session.remoteRematch) {
      if (this.session.myRole === 'host') {
        const latestState = {
          ...roomState,
          gameId: this.session.gameQueue[0],
          mode: this.session.modeKey,
        };
        this.startAsHost(latestState, {
          omokTimeoutRule: this.session.omokTimeoutRule,
          allrounderGames: this.session.gameQueue,
        });
      }
    }
  }

  _startFireworks(canvas) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    canvas.height = Math.max(300, Math.floor(rect.height * dpr));
    ctx.scale(dpr, dpr);

    const w = rect.width || 500;
    const h = rect.height || 360;
    const colors = ['#22D3EE', '#FB7185', '#FBBF24', '#34D399', '#A78BFA'];
    const particles = [];

    const spawnBurst = (cx, cy) => {
      const color = colors[Math.floor(Math.random() * colors.length)];
      for (let i = 0; i < 28; i += 1) {
        const angle = (Math.PI * 2 * i) / 28 + Math.random() * 0.2;
        const speed = 1.6 + Math.random() * 3.4;
        particles.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 1,
          decay: 0.015 + Math.random() * 0.015,
          color,
          size: 2.2 + Math.random() * 2,
        });
      }
    };

    spawnBurst(w * 0.28, h * 0.32);
    spawnBurst(w * 0.72, h * 0.28);
    setTimeout(() => {
      if (this.session?.phase === 'result') spawnBurst(w * 0.5, h * 0.22);
    }, 550);

    let frameCount = 0;
    const loop = () => {
      frameCount += 1;
      ctx.clearRect(0, 0, w, h);

      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.045;
        p.life -= p.decay;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (particles.length > 0 && frameCount < 240) {
        this.fireworksRaf = requestAnimationFrame(loop);
      } else {
        this.fireworksRaf = null;
      }
    };

    this.fireworksRaf = requestAnimationFrame(loop);
  }

  _clearTimersAndPlugin() {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.fireworksRaf) {
      cancelAnimationFrame(this.fireworksRaf);
      this.fireworksRaf = null;
    }
    if (this.activePlugin && typeof this.activePlugin.destroy === 'function') {
      try {
        this.activePlugin.destroy();
      } catch {
        // 정리 오류 무시
      }
      this.activePlugin = null;
    }
  }

  destroy() {
    this._clearTimersAndPlugin();
    this._clearAllAcks();
    this.pendingGameEvents = [];
    this.processedEventIds.clear();
    this.session = null;
    if (this.stageEl) {
      this.stageEl.innerHTML = '';
    }
  }
}

export const matchController = new MatchController();
