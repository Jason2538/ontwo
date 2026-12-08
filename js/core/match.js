/**
 * 매치 컨트롤러 (2인 · 3인 · 4인 완전 통합)
 * - 단판 / 3판2선승 / 5판3선승 / 종합대결 + 동점 서든데스 + 누적 점수 재대결 + 폭죽
 * - 게임 캔버스/요소가 브라우저에서 이미지로 오인(길게 누르기 저장/드래그)되는 현상 원천 차단
 * - 메모리 누수 없는 이벤트 중복 필터 & 안정적 2/3/4인 ACK 동기화
 */
import { network, normalizeMaxPlayers } from './network.js';
import { getRolesForMaxPlayers } from './room.js';
import { sound } from './sound.js';
import { showToast } from './ui.js';
import { getGameById } from '../games/registry.js';

const MODE_META = {
  single: { label: '단판 승부', targetWins: 1 },
  bo3: { label: '3판 2선승', targetWins: 2 },
  bo5: { label: '5판 3선승', targetWins: 3 },
  allrounder: { label: '종합 대결', targetWins: null },
};

const SUDDEN_DEATH_POOL_BY_CAP = {
  2: ['reaction', 'rps', 'mathsprint'],
  3: ['p3_reaction', 'p3_mathsprint', 'p3_oddman'],
  4: ['p4_reaction', 'p4_mathsprint', 'p4_minority'],
};

const PLAYER_COLORS = {
  host: '#0071E3',
  guest: '#FF3B30',
  guest2: '#FF9500',
  guest3: '#30B357',
};

const CANVAS_PLAYER_COLORS = {
  host: '#38BDF8',
  guest: '#FB7185',
  guest2: '#FBBF24',
  guest3: '#34D399',
};

const ROLE_LABELS = {
  host: '호스트 · P1',
  guest: '게스트 · P2',
  guest2: '게스트 · P3',
  guest3: '게스트 · P4',
};

function formatScore(n) {
  const num = Number(n) || 0;
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}

function emptyScoreMap() {
  return { host: 0, guest: 0, guest2: 0, guest3: 0 };
}

function isEditableTarget(target) {
  if (!target) return false;
  const tag = (target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

class MatchController {
  constructor() {
    this.stageEl = typeof document !== 'undefined' ? document.getElementById('game-stage') : null;
    this.session = null;
    this.activePlugin = null;
    this.countdownTimer = null;
    this.countdownEndAt = 0;
    this._countdownTick = null;
    this.roundTransitionTimer = null;
    this.fireworksTimer = null;
    this.fireworksRaf = null;

    this.pendingGameEvents = [];
    this.pendingAcks = new Map();
    this.pendingAckByReplaceKey = new Map();
    this.lastStateSeqByKey = new Map();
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

  handleVisibilityRestore() {
    if (!this.session) return;
    if (this.session.phase === 'countdown' && typeof this._countdownTick === 'function') {
      this._countdownTick();
    }
  }

  _rememberEventId(eventId) {
    this.processedEventIds.add(eventId);
    if (this.processedEventIds.size > 600) {
      const oldest = this.processedEventIds.values().next().value;
      if (oldest !== undefined) this.processedEventIds.delete(oldest);
    }
  }

  _sendReliable(type, payload, ackId, { replaceKey = null } = {}) {
    if (replaceKey) {
      const prevAckId = this.pendingAckByReplaceKey.get(replaceKey);
      if (prevAckId && prevAckId !== ackId) {
        this._clearAck(prevAckId);
      }
      this.pendingAckByReplaceKey.set(replaceKey, ackId);
    }
    this._clearAck(ackId);
    const wrapped = { ...payload, _ackId: ackId };
    network.send(type, wrapped, { ordered: false });

    const expectedPeers = this.session ? Math.max(1, this.session.maxPlayers - 1) : 1;
    let attempts = 1;
    const ackedRoles = new Set();

    const timer = setInterval(() => {
      if (!this.session || attempts >= 5) {
        this._clearAck(ackId);
        return;
      }
      attempts += 1;
      network.send(type, wrapped, { ordered: false });
    }, 800);

    this.pendingAcks.set(ackId, { timer, ackedRoles, expectedPeers, replaceKey });
  }

  _handleAck(ackId, fromRole) {
    const entry = this.pendingAcks.get(ackId);
    if (!entry) return;
    if (fromRole) {
      entry.ackedRoles.add(fromRole);
    }
    if (!fromRole || entry.ackedRoles.size >= entry.expectedPeers) {
      this._clearAck(ackId);
    }
  }

  _clearAck(ackId) {
    const entry = this.pendingAcks.get(ackId);
    if (entry) {
      clearInterval(entry.timer);
      if (entry.replaceKey && this.pendingAckByReplaceKey.get(entry.replaceKey) === ackId) {
        this.pendingAckByReplaceKey.delete(entry.replaceKey);
      }
      this.pendingAcks.delete(ackId);
    }
  }

  _clearAllAcks() {
    for (const entry of this.pendingAcks.values()) {
      clearInterval(entry.timer);
    }
    this.pendingAcks.clear();
    this.pendingAckByReplaceKey.clear();
  }

  _sendAck(ackId, roleOverride = null) {
    if (!ackId) return;
    const fromRole = roleOverride || this.session?.myRole || null;
    network.send('match:ack', { ackId, fromRole }, { ordered: false });
  }

  // --------------------------------------------------------------------------
  // 브라우저 이미지 인식(길게 누르기 저장 / 드래그 / 텍스트 선택) 원천 차단
  // --------------------------------------------------------------------------

  _hardenStageContainer(shell) {
    if (!shell || shell.dataset.antiDragBound === '1') return;
    shell.dataset.antiDragBound = '1';

    shell.addEventListener('contextmenu', (e) => {
      if (!isEditableTarget(e.target)) {
        e.preventDefault();
      }
    });

    shell.addEventListener('dragstart', (e) => {
      e.preventDefault();
    });

    shell.addEventListener('selectstart', (e) => {
      if (!isEditableTarget(e.target)) {
        e.preventDefault();
      }
    });
  }

  _hardenMountedElements(shell) {
    if (!shell) return;
    shell.querySelectorAll('canvas, img, svg').forEach((el) => {
      el.setAttribute('draggable', 'false');
      if (el.style) {
        el.style.webkitUserDrag = 'none';
        el.style.webkitTouchCallout = 'none';
        el.style.userSelect = 'none';
        el.style.webkitUserSelect = 'none';
        if (el.tagName === 'CANVAS') {
          el.style.touchAction = 'none';
        }
      }
    });
  }

  // --------------------------------------------------------------------------
  // 매치 시작 (호스트)
  // --------------------------------------------------------------------------

  startAsHost(roomState, options = {}) {
    const maxPlayers = normalizeMaxPlayers(roomState.maxPlayers);
    const roles = getRolesForMaxPlayers(maxPlayers);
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
    const firstTurn = roles[Math.floor(Math.random() * roles.length)];
    const carry = options.carryScore || { ...emptyScoreMap(), draws: 0, streak: 1 };

    const payload = {
      matchId,
      maxPlayers,
      gameId: gameQueue[0],
      gameQueue,
      mode: modeKey,
      firstTurn,
      omokTimeoutRule: options.omokTimeoutRule || 'random',
      hostName: roomState.host?.name || '호스트',
      guestName: roomState.guest?.name || '게스트 P2',
      guest2Name: maxPlayers >= 3 ? roomState.guest2?.name || '게스트 P3' : '',
      guest3Name: maxPlayers >= 4 ? roomState.guest3?.name || '게스트 P4' : '',
      carryScore: {
        host: Number(carry.host) || 0,
        guest: Number(carry.guest) || 0,
        guest2: Number(carry.guest2) || 0,
        guest3: Number(carry.guest3) || 0,
        draws: Number(carry.draws) || 0,
        streak: Number(carry.streak) || 1,
      },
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
      if (payload?.ackId) this._handleAck(payload.ackId, payload.fromRole || envelope.role);
      return true;
    }

    if (type === 'match:start') {
      this._sendAck(payload?._ackId, roomState.myRole);
      if (roomState.myRole === 'host') return true;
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
      if (payload.scores) {
        this.session.scores = {
          host: Number(payload.scores.host) || 0,
          guest: Number(payload.scores.guest) || 0,
          guest2: Number(payload.scores.guest2) || 0,
          guest3: Number(payload.scores.guest3) || 0,
        };
      } else {
        this.session.scores.host = Number(payload.hostScore) || 0;
        this.session.scores.guest = Number(payload.guestScore) || 0;
      }
      this.session.isSuddenDeath = Boolean(payload.isSuddenDeath);

      if (payload.gameId) {
        const nextGame = getGameById(payload.gameId);
        if (nextGame) this.session.game = nextGame;
      }

      this._startRoundCountdown(payload.bannerNote || null);
      return true;
    }

    if (type === 'match:abort_to_room') {
      showToast(payload?.message || '참가자가 대기실로 돌아갔습니다.');
      this.destroy();
      this.callbacks.onReturnToRoom();
      return true;
    }

    if (type === 'match:rematch_vote') {
      if (payload?.matchId !== this.session.matchId) return true;
      const voterRole = payload?.role || envelope.role;
      if (voterRole) {
        this.session.rematchVotes.add(voterRole);
      }
      this._updateRematchUI();
      this._checkRematchReady(roomState);
      return true;
    }

    if (type === 'game:event') {
      if (payload?._ackId) {
        this._sendAck(payload._ackId);
      }

      if (payload?.matchId !== this.session.matchId) return true;
      if (payload?.round < this.session.round) return true;

      const eventId = payload?._ackId || `${payload?.round}:${envelope.senderId}:${envelope.seq}`;
      if (payload?._ackId && this.processedEventIds.has(eventId)) return true;

      // 상태 스냅샷 역순 재전송(오래된 상태가 최신 상태를 덮어쓰는 현상) 차단
      const evType = String(payload?.eventType || '');
      if (
        typeof payload?._evSeq === 'number' &&
        (evType.endsWith(':state') || evType.endsWith(':sync'))
      ) {
        const stateKey = `${payload.round}:${envelope.senderId}:${evType}`;
        const prevStateSeq = this.lastStateSeqByKey.get(stateKey) || 0;
        if (payload._evSeq <= prevStateSeq) {
          return true;
        }
        this.lastStateSeqByKey.set(stateKey, payload._evSeq);
      }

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
        if (this.pendingGameEvents.length > 120) {
          this.pendingGameEvents.shift();
        }
        this.pendingGameEvents.push(gameEvent);
        return true;
      }

      if (payload?._ackId) {
        this._rememberEventId(eventId);
      }
      if (typeof this.activePlugin.onRemoteEvent === 'function') {
        try {
          this.activePlugin.onRemoteEvent(gameEvent);
        } catch (err) {
          console.warn('[DUEL ARENA] 원격 이벤트 처리 경고:', err);
        }
      }
      return true;
    }

    return false;
  }

  handleOpponentDisconnectTimeout(reasonText) {
    if (!this.session || this.session.phase === 'result') return;
    const s = this.session;
    const winner = s.myRole;
    const roundAdd = emptyScoreMap();
    roundAdd[winner] = 1;
    this._finishMatch({
      winner,
      scores: {
        host: s.scores.host + roundAdd.host,
        guest: s.scores.guest + roundAdd.guest,
        guest2: s.scores.guest2 + roundAdd.guest2,
        guest3: s.scores.guest3 + roundAdd.guest3,
      },
      reason: reasonText || '참가자 접속 종료 (30초 초과)',
    });
  }

  // --------------------------------------------------------------------------
  // 세션 초기화 및 라운드 진행
  // --------------------------------------------------------------------------

  _beginSession(roomState, config) {
    this.destroy();

    // config.maxPlayers를 단일 진실 공급원으로 사용 (이전 방 상태 누수 원천 차단)
    const maxPlayers = normalizeMaxPlayers(config.maxPlayers ?? roomState.maxPlayers);
    const roles = getRolesForMaxPlayers(maxPlayers);
    const modeInfo = MODE_META[config.mode] || MODE_META.single;
    const queue =
      Array.isArray(config.gameQueue) && config.gameQueue.length > 0
        ? config.gameQueue
        : [config.gameId];
    const game = getGameById(queue[0]);
    if (!game || !game.playable) return;

    const carry = config.carryScore || {};
    const carryScores = {
      host: Number(carry.host) || 0,
      guest: Number(carry.guest) || 0,
      guest2: Number(carry.guest2) || 0,
      guest3: Number(carry.guest3) || 0,
    };
    const carryDraws = Number(carry.draws) || 0;
    const streak = Math.max(1, Number(carry.streak) || 1);

    const playerNames = {
      host: config.hostName || roomState.host?.name || '호스트',
      guest: config.guestName || roomState.guest?.name || '게스트 P2',
      guest2: config.guest2Name || roomState.guest2?.name || '게스트 P3',
      guest3: config.guest3Name || roomState.guest3?.name || '게스트 P4',
    };

    this.session = {
      matchId: config.matchId,
      roomCode: roomState.code,
      maxPlayers,
      roles,
      myRole: roomState.myRole,
      hostName: playerNames.host,
      guestName: playerNames.guest,
      guest2Name: playerNames.guest2,
      guest3Name: playerNames.guest3,
      playerNames,
      game,
      gameQueue: queue,
      modeKey: config.mode,
      modeLabel: modeInfo.label,
      targetWins: modeInfo.targetWins,
      omokTimeoutRule: config.omokTimeoutRule || 'random',
      round: 1,
      isSuddenDeath: false,
      firstTurn: config.firstTurn || 'host',
      scores: emptyScoreMap(),
      carryScores,
      carryDraws,
      streak,
      totalScores: { ...carryScores },
      totalDraws: carryDraws,
      startedAt: Date.now(),
      phase: 'countdown',
      roundSettled: false,
      rematchVotes: new Set(),
      eventCounter: 0,
      roomStateRef: roomState,
    };

    this._renderShell();
    this._startRoundCountdown();
  }

  _formatScoreSummary(scoreMap) {
    const s = this.session;
    if (!s) return '0 : 0';
    return s.roles.map((r) => formatScore(scoreMap[r])).join(' : ');
  }

  _renderShell() {
    if (!this.stageEl || !this.session) return;
    const s = this.session;
    const isMulti = s.maxPlayers >= 3;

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
        const myDisplay = s.playerNames[s.myRole] || '참가자';
        network.send('match:abort_to_room', {
          message: `${myDisplay} 님이 대결을 종료하고 대기실로 이동했습니다.`,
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
    scoreboard.className = `match-scoreboard${isMulti ? ` is-multi is-${s.maxPlayers}p` : ''}`;

    if (isMulti) {
      s.roles.forEach((r) => {
        const chip = document.createElement('div');
        chip.className = `score-player is-${r}`;
        const nSpan = document.createElement('span');
        nSpan.className = 'score-player-name';
        nSpan.textContent = s.myRole === r ? `${s.playerNames[r]}(나)` : s.playerNames[r];
        const vSpan = document.createElement('span');
        vSpan.className = 'score-player-val';
        vSpan.id = `hud-score-${r}`;
        vSpan.textContent = '0';
        chip.append(nSpan, vSpan);
        scoreboard.appendChild(chip);
      });
    } else {
      const hostEl = document.createElement('div');
      hostEl.className = 'score-player is-host';
      const hostNameSpan = document.createElement('span');
      hostNameSpan.className = 'score-player-name';
      hostNameSpan.textContent = s.myRole === 'host' ? `${s.hostName}(나)` : s.hostName;
      hostEl.append(hostNameSpan);

      const scoreNum = document.createElement('div');
      scoreNum.className = 'score-numbers';
      scoreNum.id = 'hud-score-numbers';
      scoreNum.textContent = '0 : 0';

      const guestEl = document.createElement('div');
      guestEl.className = 'score-player is-guest';
      const guestNameSpan = document.createElement('span');
      guestNameSpan.className = 'score-player-name';
      guestNameSpan.textContent = s.myRole === 'guest' ? `${s.guestName}(나)` : s.guestName;
      guestEl.append(guestNameSpan);

      scoreboard.append(hostEl, scoreNum, guestEl);
    }

    const rightMeta = document.createElement('div');
    rightMeta.className = 'match-mode-meta';
    rightMeta.id = 'hud-right-meta';
    rightMeta.textContent = `${s.maxPlayers}인 방 · ${s.roomCode}`;

    hud.append(left, scoreboard, rightMeta);

    const canvasShell = document.createElement('div');
    canvasShell.className = 'match-canvas-shell';
    canvasShell.id = 'match-canvas-shell';
    this._hardenStageContainer(canvasShell);

    this.stageEl.append(hud, canvasShell);
  }

  _updateHud() {
    if (!this.session) return;
    const s = this.session;
    const isMulti = s.maxPlayers >= 3;
    const nameEl = document.getElementById('hud-game-name');
    const roundMeta = document.getElementById('hud-round-meta');
    const rightMeta = document.getElementById('hud-right-meta');

    const streakPrefix = s.streak > 1 ? `재대결 ${s.streak}차전 · ` : '';

    if (nameEl) {
      nameEl.textContent = `${s.game.icon} ${s.game.name}`;
    }
    if (roundMeta) {
      if (s.isSuddenDeath) {
        roundMeta.textContent = `${streakPrefix}종합 대결 · 동점 서든데스 결승`;
      } else if (s.modeKey === 'allrounder') {
        roundMeta.textContent = `${streakPrefix}종합 대결 · ${s.round} / ${s.gameQueue.length} 게임`;
      } else if (s.modeKey === 'single') {
        roundMeta.textContent =
          s.streak > 1 ? `단판 승부 · 재대결 ${s.streak}차전 (점수 누적)` : '단판 승부 · 1라운드';
      } else {
        roundMeta.textContent = `${streakPrefix}${s.modeLabel} · ${s.round}라운드 (먼저 ${s.targetWins}승)`;
      }
    }

    const showCumulative = s.modeKey === 'single' || s.modeKey === 'allrounder';
    const displayMap = {
      host: showCumulative ? s.carryScores.host + s.scores.host : s.scores.host,
      guest: showCumulative ? s.carryScores.guest + s.scores.guest : s.scores.guest,
      guest2: showCumulative ? s.carryScores.guest2 + s.scores.guest2 : s.scores.guest2,
      guest3: showCumulative ? s.carryScores.guest3 + s.scores.guest3 : s.scores.guest3,
    };

    if (isMulti) {
      s.roles.forEach((r) => {
        const el = document.getElementById(`hud-score-${r}`);
        if (el) el.textContent = formatScore(displayMap[r]);
      });
    } else {
      const scoreNum = document.getElementById('hud-score-numbers');
      if (scoreNum) {
        scoreNum.textContent = `${formatScore(displayMap.host)} : ${formatScore(displayMap.guest)}`;
      }
    }

    if (rightMeta) {
      if (s.streak > 1 && !showCumulative) {
        const cumMap = {
          host: s.carryScores.host + s.scores.host,
          guest: s.carryScores.guest + s.scores.guest,
          guest2: s.carryScores.guest2 + s.scores.guest2,
          guest3: s.carryScores.guest3 + s.scores.guest3,
        };
        rightMeta.textContent = `누적 ${this._formatScoreSummary(cumMap)} · ${s.roomCode}`;
      } else {
        rightMeta.textContent = `${s.maxPlayers}인 방 · ${s.roomCode}`;
      }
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
    const firstPlayerName = s.playerNames[s.firstTurn] || s.hostName;

    const card = document.createElement('div');
    card.className = 'countdown-card';

    const kicker = document.createElement('div');
    kicker.className = 'countdown-kicker';
    kicker.textContent =
      bannerNote ||
      (s.isSuddenDeath
        ? '동점 서든데스 최종 결승'
        : s.streak > 1 && s.round === 1
          ? `재대결 ${s.streak}차전 · 누적 ${this._formatScoreSummary(s.carryScores)} 이어서 진행`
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
        : `${s.game.categoryLabel} · 예상 ${s.game.duration}`;

    const ctrl = document.createElement('div');
    ctrl.className = 'countdown-controls';
    ctrl.textContent = `조작법: ${s.game.controls}`;

    card.append(kicker, title, num, firstTurnText, rule, ctrl);
    shell.appendChild(card);

    let lastShown = 3;
    sound.playCountdown(3);
    this.countdownEndAt = Date.now() + 2700;

    const tick = () => {
      if (!this.session || this.session.phase !== 'countdown') return;
      const remainMs = this.countdownEndAt - Date.now();
      if (remainMs <= 0) {
        if (this.countdownTimer) {
          clearInterval(this.countdownTimer);
          this.countdownTimer = null;
        }
        this._countdownTick = null;
        sound.playCountdown(0);
        this._mountAndStartPlugin();
        return;
      }
      const nextCount = Math.min(3, Math.max(1, Math.ceil(remainMs / 900)));
      if (nextCount !== lastShown) {
        lastShown = nextCount;
        num.textContent = String(nextCount);
        sound.playCountdown(nextCount);
      }
    };

    this._countdownTick = tick;
    this.countdownTimer = setInterval(tick, 150);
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
      maxPlayers: s.maxPlayers,
      roles: [...s.roles],
      myRole: s.myRole,
      myName: s.playerNames[s.myRole] || '플레이어',
      opponentName: s.myRole === 'host' ? s.guestName : s.hostName,
      hostName: s.hostName,
      guestName: s.guestName,
      guest2Name: s.guest2Name,
      guest3Name: s.guest3Name,
      playerNames: { ...s.playerNames },
      playerColors: { ...CANVAS_PLAYER_COLORS },
      uiPlayerColors: { ...PLAYER_COLORS },
      getPlayerName: (role) => s.playerNames[role] || role,
      roundNumber: s.round,
      firstTurnRole: s.firstTurn,
      firstTurn: s.firstTurn,
      options: {
        omokTimeoutRule: s.omokTimeoutRule,
      },
      sound,
      sendEvent: (eventType, data = {}, { reliable = true } = {}) => {
        if (!this.session) return;
        this.session.eventCounter += 1;
        const evSeq = this.session.eventCounter;
        const payload = {
          matchId: this.session.matchId,
          round: this.session.round,
          eventType,
          data,
          _evSeq: evSeq,
        };
        if (reliable) {
          const isSnapshot =
            typeof eventType === 'string' &&
            (eventType.endsWith(':state') || eventType.endsWith(':sync'));
          const ackId = `ev:${this.session.matchId}:${this.session.round}:${this.session.myRole}:${evSeq}`;
          const replaceKey = isSnapshot
            ? `ev:${this.session.matchId}:${this.session.round}:${eventType}`
            : null;
          this._sendReliable('game:event', payload, ackId, { replaceKey });
        } else {
          network.send('game:event', payload, { ordered: false });
        }
      },
      finish: (result) => this._onRoundFinished(result),
    };

    try {
      plugin.init(ctx);
      this._hardenMountedElements(shell);
      plugin.start();
      plugin.render();
      this._hardenMountedElements(shell);
      this._flushPendingGameEvents();
    } catch (err) {
      console.error('[DUEL ARENA] 게임 마운트 오류:', err);
      showToast('게임을 불러오는 중 오류가 발생했습니다. 대기실로 돌아갑니다.', 'error');
      this.destroy();
      this.callbacks.onReturnToRoom();
    }
  }

  _flushPendingGameEvents() {
    if (!this.session || !this.activePlugin || this.pendingGameEvents.length === 0) return;

    const currentRound = this.session.round;
    const remaining = [];

    for (const ev of this.pendingGameEvents) {
      if (ev.round === currentRound) {
        if (!this.processedEventIds.has(ev.eventId)) {
          this._rememberEventId(ev.eventId);
          if (typeof this.activePlugin.onRemoteEvent === 'function') {
            try {
              this.activePlugin.onRemoteEvent(ev);
            } catch {
              // 무시
            }
          }
        }
      } else if (ev.round > currentRound) {
        remaining.push(ev);
      }
    }
    this.pendingGameEvents = remaining;
  }

  _getLeadingRoles(scoreMap) {
    const s = this.session;
    if (!s) return [];
    let best = -Infinity;
    s.roles.forEach((r) => {
      if (scoreMap[r] > best) best = scoreMap[r];
    });
    return s.roles.filter((r) => scoreMap[r] === best);
  }

  _onRoundFinished(result) {
    if (!this.session || this.session.roundSettled) return;
    this.session.roundSettled = true;

    const s = this.session;
    const winner = result?.winner || 'draw';
    const reason = result?.reason || '경기 종료';

    if (s.modeKey === 'allrounder') {
      if (s.roles.includes(winner)) {
        s.scores[winner] += 1;
      } else {
        s.roles.forEach((r) => {
          s.scores[r] += 0.5;
        });
      }
    } else if (s.roles.includes(winner)) {
      s.scores[winner] += 1;
    }

    this._updateHud();

    let matchOver = false;
    let triggerSuddenDeath = false;

    if (s.modeKey === 'allrounder') {
      if (s.isSuddenDeath) {
        if (s.roles.includes(winner)) {
          matchOver = true;
        } else {
          triggerSuddenDeath = true;
        }
      } else if (s.round >= s.gameQueue.length) {
        const leaders = this._getLeadingRoles(s.scores);
        if (leaders.length === 1) {
          matchOver = true;
        } else {
          triggerSuddenDeath = true;
        }
      }
    } else {
      const anyReachedTarget = s.roles.some((r) => s.scores[r] >= s.targetWins);
      matchOver = s.modeKey === 'single' || anyReachedTarget;
    }

    if (matchOver) {
      const leaders = this._getLeadingRoles(s.scores);
      const finalWinner = leaders.length === 1 ? leaders[0] : winner;

      const finalReason =
        s.modeKey === 'allrounder'
          ? s.isSuddenDeath
            ? `서든데스 결승 승리! (${reason})`
            : `종합 대결 ${s.gameQueue.length}종 합산 점수 ${this._formatScoreSummary(s.scores)}`
          : reason;

      this.roundTransitionTimer = setTimeout(() => {
        this.roundTransitionTimer = null;
        if (!this.session || this.session.matchId !== s.matchId) return;
        this._finishMatch({
          winner: finalWinner,
          scores: { ...s.scores },
          reason: finalReason,
        });
      }, 1100);
      return;
    }

    s.phase = 'between';
    const winnerName = s.roles.includes(winner) ? s.playerNames[winner] : '무승부';

    showToast(
      triggerSuddenDeath
        ? '종합 점수 동점! 서든데스 결승전으로 넘어갑니다.'
        : winner === 'draw'
          ? `${s.round}라운드 무승부! 다음 대결을 준비합니다.`
          : `${s.round}라운드 ${winnerName} 승리! (${this._formatScoreSummary(s.scores)})`,
      triggerSuddenDeath ? 'info' : winner === s.myRole ? 'success' : 'info',
      2600
    );

    if (s.myRole === 'host') {
      this.roundTransitionTimer = setTimeout(() => {
        this.roundTransitionTimer = null;
        if (!this.session || this.session.matchId !== s.matchId) return;
        s.round += 1;
        const curIdx = s.roles.indexOf(s.firstTurn);
        s.firstTurn = s.roles[(curIdx + 1) % s.roles.length];

        let nextGameId = s.game.id;
        let bannerNote = `${s.round - 1}라운드 결과: ${
          winnerName === '무승부' ? '무승부' : `${winnerName} 승`
        } · 다음 라운드`;

        if (triggerSuddenDeath) {
          s.isSuddenDeath = true;
          const pool = SUDDEN_DEATH_POOL_BY_CAP[s.maxPlayers] || SUDDEN_DEATH_POOL_BY_CAP[2];
          nextGameId = pool[Math.floor(Math.random() * pool.length)];
          bannerNote = `동점 (${this._formatScoreSummary(s.scores)}) 서든데스 결승`;
        } else if (s.modeKey === 'allrounder') {
          nextGameId = s.gameQueue[s.round - 1] || s.game.id;
          bannerNote = `종합 대결 ${s.round} / ${s.gameQueue.length} · 현재 ${this._formatScoreSummary(s.scores)}`;
        }

        const nextGame = getGameById(nextGameId);
        if (nextGame) s.game = nextGame;

        this._sendReliable(
          'match:next_round',
          {
            matchId: s.matchId,
            round: s.round,
            firstTurn: s.firstTurn,
            scores: { ...s.scores },
            hostScore: s.scores.host,
            guestScore: s.scores.guest,
            gameId: nextGameId,
            isSuddenDeath: s.isSuddenDeath,
            bannerNote,
          },
          `next:${s.matchId}:${s.round}`
        );
        this._startRoundCountdown(bannerNote);
      }, 1800);
    }
  }

  // --------------------------------------------------------------------------
  // 최종 결과 화면 + 폭죽 + 누적 점수 재대결
  // --------------------------------------------------------------------------

  _finishMatch({ winner, scores, scoreA, scoreB, reason }) {
    if (!this.session) return;
    this._clearTimersAndPlugin();
    this._clearAllAcks();

    const s = this.session;
    const isMulti = s.maxPlayers >= 3;
    s.phase = 'result';
    if (!(s.rematchVotes instanceof Set)) {
      s.rematchVotes = new Set();
    }

    const roundScores = scores || {
      host: Number(scoreA) || 0,
      guest: Number(scoreB) || 0,
      guest2: 0,
      guest3: 0,
    };

    const elapsedSec = Math.max(1, Math.round((Date.now() - s.startedAt) / 1000));
    const minutes = Math.floor(elapsedSec / 60);
    const seconds = elapsedSec % 60;
    const durationText = minutes > 0 ? `${minutes}분 ${seconds}초` : `${seconds}초`;

    const isWin = winner === s.myRole;
    const isDraw = winner === 'draw' || !s.roles.includes(winner);

    s.totalScores = {
      host: s.carryScores.host + (Number(roundScores.host) || 0),
      guest: s.carryScores.guest + (Number(roundScores.guest) || 0),
      guest2: s.carryScores.guest2 + (Number(roundScores.guest2) || 0),
      guest3: s.carryScores.guest3 + (Number(roundScores.guest3) || 0),
    };
    s.totalDraws = s.carryDraws + (isDraw ? 1 : 0);
    this._updateHud();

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
    if (isDraw) {
      outcome.textContent = s.modeKey === 'allrounder' ? '종합 무승부' : '무승부';
    } else if (isWin) {
      outcome.textContent = s.modeKey === 'allrounder' ? '종합 챔피언 등극' : '1등 승리했습니다';
    } else {
      const winnerName = s.playerNames[winner] || '우승자';
      outcome.textContent = isMulti ? `${winnerName} 님 우승` : '아쉬운 패배';
    }

    const reasonEl = document.createElement('p');
    reasonEl.className = 'result-reason';
    reasonEl.textContent = reason;

    const scoreBox = document.createElement('div');
    scoreBox.className = `result-score-box${isMulti ? ` is-multi is-${s.maxPlayers}p` : ''}`;

    if (isMulti) {
      s.roles.forEach((r) => {
        const cell = document.createElement('div');
        cell.className = `p3-score-cell${winner === r ? ' is-winner' : ''}`;

        const lbl = document.createElement('span');
        lbl.className = 'result-player-label';
        lbl.textContent = ROLE_LABELS[r];

        const nm = document.createElement('span');
        nm.className = 'result-player-name';
        nm.style.color = PLAYER_COLORS[r];
        nm.textContent = s.myRole === r ? `${s.playerNames[r]}(나)` : s.playerNames[r];

        const val = document.createElement('span');
        val.className = 'p3-score-val';
        val.textContent = `${formatScore(s.totalScores[r])}점`;

        cell.append(lbl, nm, val);
        scoreBox.appendChild(cell);
      });
    } else {
      const hostCol = document.createElement('div');
      hostCol.className = 'result-player-col';
      const hostLabel = document.createElement('span');
      hostLabel.className = 'result-player-label';
      hostLabel.textContent = '호스트 · P1';
      const hostName = document.createElement('span');
      hostName.className = 'result-player-name';
      hostName.style.color = PLAYER_COLORS.host;
      hostName.textContent = s.hostName;
      hostCol.append(hostLabel, hostName);

      const bigScore = document.createElement('div');
      bigScore.className = 'result-score-big';
      bigScore.textContent = `${formatScore(s.totalScores.host)} : ${formatScore(s.totalScores.guest)}`;

      const guestCol = document.createElement('div');
      guestCol.className = 'result-player-col';
      const guestLabel = document.createElement('span');
      guestLabel.className = 'result-player-label';
      guestLabel.textContent = '게스트 · P2';
      const guestName = document.createElement('span');
      guestName.className = 'result-player-name';
      guestName.style.color = PLAYER_COLORS.guest;
      guestName.textContent = s.guestName;
      guestCol.append(guestLabel, guestName);

      scoreBox.append(hostCol, bigScore, guestCol);
    }

    const carryBanner = document.createElement('div');
    carryBanner.className = 'result-carry-line';
    if (s.streak > 1) {
      carryBanner.textContent = `재대결 ${s.streak}차전 누적 점수 (${this._formatScoreSummary(
        s.totalScores
      )}${s.totalDraws > 0 ? ` · 무승부 ${s.totalDraws}회` : ''}) · 이번 판 ${this._formatScoreSummary(
        roundScores
      )}`;
    } else {
      carryBanner.textContent = '재대결을 누르면 현재 점수가 다음 판으로 그대로 이어집니다.';
    }

    const stats = document.createElement('div');
    stats.className = 'result-stats-row';
    stats.textContent =
      s.modeKey === 'allrounder'
        ? `${s.maxPlayers}인 종합 대결 (${s.gameQueue.length}종${s.isSuddenDeath ? ' + 서든데스' : ''}) · 소요 ${durationText}`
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
    btnRematch.textContent = '재대결 (점수 이어서)';
    btnRematch.addEventListener('click', () => {
      if (!this.session || this.session.rematchVotes.has(this.session.myRole)) return;
      sound.playReady(true);
      this.session.rematchVotes.add(this.session.myRole);
      network.send(
        'match:rematch_vote',
        { matchId: this.session.matchId, role: this.session.myRole },
        { ordered: false }
      );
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
    content.append(outcome, reasonEl, scoreBox, carryBanner, stats, rematchNote, actions);
    card.appendChild(content);
    shell.appendChild(card);

    // 먼저 결과 화면에 도달한 상대의 재대결 투표가 이미 도착해 있을 경우 즉시 반영
    this._updateRematchUI();
    this._checkRematchReady(s.roomStateRef);

    if (isWin && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this._startFireworks(fwCanvas);
    }
  }

  _updateRematchUI() {
    if (!this.session) return;
    const s = this.session;
    const note = document.getElementById('result-rematch-note');
    const btn = document.getElementById('btn-result-rematch');
    if (!note || !btn) return;

    const totalNeeded = s.roles.length;
    const votedCount = s.rematchVotes.size;
    const iVoted = s.rematchVotes.has(s.myRole);

    if (iVoted && votedCount < totalNeeded) {
      btn.disabled = true;
      btn.textContent = `재대결 수락 대기 (${votedCount}/${totalNeeded}명)`;
      note.textContent =
        '재대결을 요청했습니다. 모든 플레이어가 수락하면 현재 점수 그대로 바로 이어집니다.';
    } else if (!iVoted && votedCount > 0) {
      btn.textContent = `재대결 수락 (${votedCount}/${totalNeeded}명 · 점수 이어서)`;
      note.textContent = '다른 플레이어가 점수 이어서 재대결을 요청했습니다.';
    }
  }

  _checkRematchReady(roomState) {
    if (!this.session) return;
    const s = this.session;
    if (s.rematchVotes.size >= s.roles.length) {
      if (s.myRole === 'host') {
        const latestState = {
          ...roomState,
          maxPlayers: s.maxPlayers,
          gameId: s.gameQueue[0],
          mode: s.modeKey,
        };
        this.startAsHost(latestState, {
          omokTimeoutRule: s.omokTimeoutRule,
          allrounderGames: s.gameQueue,
          carryScore: {
            host: s.totalScores.host,
            guest: s.totalScores.guest,
            guest2: s.totalScores.guest2,
            guest3: s.totalScores.guest3,
            draws: s.totalDraws,
            streak: s.streak + 1,
          },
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
    const colors = ['#0071E3', '#FF3B30', '#FF9500', '#30B357', '#AF52DE'];
    const particles = [];

    const spawnBurst = (cx, cy) => {
      const color = colors[Math.floor(Math.random() * colors.length)];
      for (let i = 0; i < 26; i += 1) {
        const angle = (Math.PI * 2 * i) / 26 + Math.random() * 0.2;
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
    this.fireworksTimer = setTimeout(() => {
      this.fireworksTimer = null;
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

      if (particles.length > 0 && frameCount < 220) {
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
    this._countdownTick = null;
    this.countdownEndAt = 0;
    if (this.roundTransitionTimer) {
      clearTimeout(this.roundTransitionTimer);
      this.roundTransitionTimer = null;
    }
    if (this.fireworksTimer) {
      clearTimeout(this.fireworksTimer);
      this.fireworksTimer = null;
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
    this.lastStateSeqByKey.clear();
    this.session = null;
    if (this.stageEl) {
      this.stageEl.innerHTML = '';
    }
  }
}

export const matchController = new MatchController();
