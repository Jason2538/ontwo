/**
 * 방 관리 모듈 (방 생성, 5자리 코드 발급, 2인 정원 검증, Presence 동기화, 준비 완료)
 */
import { CONFIG } from '../config.js';
import { network } from './network.js';

export function generateRoomCode() {
  const chars = CONFIG.ROOM_CODE_CHARS;
  const array = new Uint8Array(CONFIG.ROOM_CODE_LENGTH);
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    window.crypto.getRandomValues(array);
  } else {
    for (let i = 0; i < array.length; i += 1) {
      array[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < CONFIG.ROOM_CODE_LENGTH; i += 1) {
    code += chars[array[i] % chars.length];
  }
  return code;
}

class RoomManager {
  constructor() {
    this.state = this._initialState();
    this.listeners = new Set();
    this.reconnectTimer = null;
    this.reconnectDeadline = null;
    this.knownOpponentId = null;

    network.setHandlers({
      onEvent: (envelope) => this._onRemoteEvent(envelope),
      onPresenceSync: (participants) => this._onPresenceSync(participants),
      onPing: (ms) => this._emit({ type: 'ping', ms }),
      onConnectionError: (err) => this._emit({ type: 'error', message: err.message }),
    });
  }

  _initialState() {
    return {
      code: null,
      myRole: null, // 'host' | 'guest'
      myName: '',
      myReady: false,
      gameId: 'omok',
      mode: 'single',
      host: null, // { playerId, name, ready, online }
      guest: null, // { playerId, name, ready, online }
      opponentDisconnectSeconds: null,
    };
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _emit(extra = null) {
    const snapshot = this.getState();
    this.listeners.forEach((fn) => fn(snapshot, extra));
  }

  getState() {
    return {
      ...this.state,
      host: this.state.host ? { ...this.state.host } : null,
      guest: this.state.guest ? { ...this.state.guest } : null,
    };
  }

  // --------------------------------------------------------------------------
  // 방 만들기 (호스트)
  // --------------------------------------------------------------------------

  async createRoom(nickname, { gameId = 'omok', mode = 'single' } = {}) {
    let record = null;
    let lastError = null;

    // 코드 충돌 시 최대 5회 재발급
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = generateRoomCode();
      try {
        record = await network.createRoomRecord({
          code,
          hostName: nickname,
          gameId,
          mode,
        });
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!record) {
      throw lastError || new Error('방을 생성할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }

    this._clearReconnectTimer();
    this.knownOpponentId = null;
    this.state = {
      ...this._initialState(),
      code: record.code,
      myRole: 'host',
      myName: nickname,
      myReady: false,
      gameId: record.game_id,
      mode: record.mode,
      host: {
        playerId: network.getPlayerId(),
        name: nickname,
        ready: false,
        online: true,
      },
      guest: null,
    };

    await network.connectRoomChannel({
      code: record.code,
      role: 'host',
      name: nickname,
      ready: false,
    });

    this._emit({ type: 'log', message: `방 ${record.code}을(를) 생성했습니다.` });
    return this.getState();
  }

  // --------------------------------------------------------------------------
  // 방 코드로 입장 (게스트) — 2인 제한 및 가득 찬 방 안내
  // --------------------------------------------------------------------------

  async joinRoom(rawCode, nickname) {
    const code = rawCode.trim().toUpperCase();
    if (code.length !== CONFIG.ROOM_CODE_LENGTH) {
      throw new Error('5자리 방 코드를 정확히 입력해 주세요.');
    }

    const existing = await network.getRoomRecord(code);
    if (!existing || existing.status === 'closed') {
      throw new Error('존재하지 않거나 이미 닫힌 방입니다. 코드를 다시 확인해 주세요.');
    }

    const myId = network.getPlayerId();
    const isRejoiningHost = existing.host_id === myId;
    const isRejoiningGuest = existing.guest_id === myId;

    // 3번째 사람 차단
    if (!isRejoiningHost && !isRejoiningGuest && existing.guest_id) {
      throw new Error('가득 찬 방입니다. (최대 2명까지 입장 가능)');
    }

    let role = 'guest';
    let roomRecord = existing;

    if (isRejoiningHost) {
      role = 'host';
    } else if (!isRejoiningGuest) {
      const claimed = await network.claimGuestSlot(code, nickname);
      if (!claimed) {
        throw new Error('가득 찬 방입니다. 다른 친구가 먼저 입장했습니다.');
      }
      roomRecord = claimed;
    }

    this._clearReconnectTimer();
    this.knownOpponentId = role === 'host' ? roomRecord.guest_id : roomRecord.host_id;

    this.state = {
      ...this._initialState(),
      code: roomRecord.code,
      myRole: role,
      myName: nickname,
      myReady: false,
      gameId: roomRecord.game_id || 'omok',
      mode: roomRecord.mode || 'single',
      host: {
        playerId: roomRecord.host_id,
        name: roomRecord.host_name,
        ready: false,
        online: role === 'host',
      },
      guest: roomRecord.guest_id
        ? {
            playerId: roomRecord.guest_id,
            name: role === 'guest' ? nickname : roomRecord.guest_name,
            ready: false,
            online: role === 'guest',
          }
        : null,
    };

    await network.connectRoomChannel({
      code: roomRecord.code,
      role,
      name: nickname,
      ready: false,
    });

    // 게스트가 들어오면 호스트에게 현재 방 설정 동기화를 요청
    if (role === 'guest') {
      network.send('room:sync_request', { name: nickname });
    }

    this._emit({ type: 'log', message: `방 ${roomRecord.code}에 입장했습니다.` });
    return this.getState();
  }

  // --------------------------------------------------------------------------
  // 준비 완료 토글 & 설정 변경
  // --------------------------------------------------------------------------

  async toggleReady() {
    if (!this.state.code) return;
    const nextReady = !this.state.myReady;
    this.state.myReady = nextReady;

    if (this.state.myRole === 'host' && this.state.host) {
      this.state.host.ready = nextReady;
    } else if (this.state.myRole === 'guest' && this.state.guest) {
      this.state.guest.ready = nextReady;
    }

    await network.updatePresence({ ready: nextReady });
    network.send('room:ready', { ready: nextReady });

    this._emit({
      type: 'ready_changed',
      isSelf: true,
      ready: nextReady,
      message: nextReady ? '준비 완료로 전환했습니다.' : '준비를 취소했습니다.',
    });
  }

  async updateSettings({ gameId, mode }) {
    if (!this.state.code || this.state.myRole !== 'host') return;

    if (gameId) this.state.gameId = gameId;
    if (mode) this.state.mode = mode;

    // 설정이 바뀌면 양쪽 준비 상태를 안전하게 초기화할지 유지할지 -> 1단계에서는 즉시 브로드캐스트 동기화
    network.send('room:settings', {
      gameId: this.state.gameId,
      mode: this.state.mode,
    });

    await network.updateRoomRecord(this.state.code, {
      game_id: this.state.gameId,
      mode: this.state.mode,
    });

    this._emit({ type: 'log', message: '방 설정을 변경하여 상대에게 반영했습니다.' });
  }

  canStartMatch() {
    return Boolean(
      this.state.myRole === 'host' &&
        this.state.host?.online &&
        this.state.guest?.online &&
        this.state.host?.ready &&
        this.state.guest?.ready
    );
  }

  // --------------------------------------------------------------------------
  // 방 나가기 (호스트가 나가면 게스트에게 먼저 알린 뒤 방 닫기)
  // --------------------------------------------------------------------------

  async leaveRoom({ notifyRemote = true } = {}) {
    const { code, myRole } = this.state;
    this._clearReconnectTimer();

    if (code && notifyRemote) {
      if (myRole === 'host') {
        network.send('room:host_closed', { reason: '호스트가 방을 나갔습니다.' });
        await network.updateRoomRecord(code, { status: 'closed' });
      } else if (myRole === 'guest') {
        network.send('room:guest_left', { name: this.state.myName });
        await network.updateRoomRecord(code, { guest_id: null, guest_name: null });
      }
    }

    await network.disconnectRoomChannel();
    this.knownOpponentId = null;
    this.state = this._initialState();
    this._emit({ type: 'left' });
  }

  // --------------------------------------------------------------------------
  // Presence 및 원격 이벤트 수신 처리
  // --------------------------------------------------------------------------

  _onPresenceSync(participants) {
    if (!this.state.code) return;

    const hostPresence = participants.find((p) => p.role === 'host') || null;
    const guestPresence = participants.find((p) => p.role === 'guest') || null;

    const prevGuestOnline = Boolean(this.state.guest?.online);
    const prevHostOnline = Boolean(this.state.host?.online);

    if (hostPresence) {
      this.state.host = {
        playerId: hostPresence.playerId,
        name: hostPresence.name,
        ready: Boolean(hostPresence.ready),
        online: true,
      };
    } else if (this.state.host) {
      this.state.host.online = false;
    }

    if (guestPresence) {
      this.state.guest = {
        playerId: guestPresence.playerId,
        name: guestPresence.name,
        ready: Boolean(guestPresence.ready),
        online: true,
      };
    } else if (this.state.guest) {
      this.state.guest.online = false;
    }

    // 상대 입장/이탈 감지
    if (this.state.myRole === 'host') {
      if (!prevGuestOnline && guestPresence) {
        this.knownOpponentId = guestPresence.playerId;
        this._clearReconnectTimer();
        // 새로 입장한 게스트에게 현재 설정 전송
        network.send('room:settings', {
          gameId: this.state.gameId,
          mode: this.state.mode,
        });
        this._emit({
          type: 'opponent_joined',
          message: `${guestPresence.name} 님이 방에 입장했습니다!`,
        });
        return;
      }

      if (prevGuestOnline && !guestPresence && this.knownOpponentId) {
        this._startOpponentDisconnectTimer('게스트');
      }
    } else if (this.state.myRole === 'guest') {
      if (!prevHostOnline && hostPresence) {
        this.knownOpponentId = hostPresence.playerId;
        this._clearReconnectTimer();
        this._emit({
          type: 'opponent_joined',
          message: `호스트 ${hostPresence.name} 님과 연결되었습니다.`,
        });
        return;
      }

      if (prevHostOnline && !hostPresence && this.knownOpponentId) {
        this._startOpponentDisconnectTimer('호스트');
      }
    }

    this._emit();
  }

  _onRemoteEvent(envelope) {
    const { type, role, payload } = envelope;

    switch (type) {
      case 'room:ready': {
        const ready = Boolean(payload?.ready);
        if (role === 'host' && this.state.host) {
          this.state.host.ready = ready;
        } else if (role === 'guest' && this.state.guest) {
          this.state.guest.ready = ready;
        }
        const actor = role === 'host' ? this.state.host?.name : this.state.guest?.name;
        this._emit({
          type: 'ready_changed',
          isSelf: false,
          ready,
          message: `${actor || '상대방'} 님이 ${ready ? '준비 완료' : '준비 취소'}했습니다.`,
        });
        break;
      }

      case 'room:settings': {
        if (role !== 'host') return;
        if (payload?.gameId) this.state.gameId = payload.gameId;
        if (payload?.mode) this.state.mode = payload.mode;
        this._emit({
          type: 'log',
          message: '호스트가 게임/모드 설정을 변경했습니다.',
        });
        break;
      }

      case 'room:sync_request': {
        if (this.state.myRole === 'host') {
          network.send('room:settings', {
            gameId: this.state.gameId,
            mode: this.state.mode,
          });
          network.send('room:ready', { ready: this.state.myReady });
        }
        break;
      }

      case 'room:guest_left': {
        if (this.state.myRole === 'host') {
          this._clearReconnectTimer();
          this.knownOpponentId = null;
          this.state.guest = null;
          this._emit({
            type: 'opponent_left',
            message: `${payload?.name || '게스트'} 님이 방을 나갔습니다.`,
          });
        }
        break;
      }

      case 'room:host_closed': {
        if (this.state.myRole === 'guest') {
          this._clearReconnectTimer();
          this._emit({
            type: 'host_closed',
            message: payload?.reason || '호스트가 방을 닫았습니다.',
          });
        }
        break;
      }

      default:
        // 2단계부터 game:* 이벤트를 현재 실행 중인 게임 플러그인에 전달합니다.
        this._emit({ type: 'remote_event', envelope });
        break;
    }
  }

  _startOpponentDisconnectTimer(roleLabel) {
    this._clearReconnectTimer();
    this.reconnectDeadline = Date.now() + CONFIG.RECONNECT_GRACE_MS;
    this.state.opponentDisconnectSeconds = Math.ceil(CONFIG.RECONNECT_GRACE_MS / 1000);
    this._emit({
      type: 'log',
      message: `${roleLabel} 연결이 끊어졌습니다. 30초 동안 재접속을 기다립니다.`,
    });

    this.reconnectTimer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((this.reconnectDeadline - Date.now()) / 1000));
      this.state.opponentDisconnectSeconds = remaining;

      if (remaining <= 0) {
        this._clearReconnectTimer();
        if (this.state.myRole === 'host') {
          this.state.guest = null;
          this.knownOpponentId = null;
          network.updateRoomRecord(this.state.code, { guest_id: null, guest_name: null });
          this._emit({
            type: 'opponent_timeout',
            message: '상대방이 30초 안에 돌아오지 않아 대기 상태가 초기화되었습니다.',
          });
        } else {
          this._emit({
            type: 'host_closed',
            message: '호스트와의 연결이 30초 이상 끊어져 방이 종료되었습니다.',
          });
        }
        return;
      }
      this._emit();
    }, 1000);
  }

  _clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectDeadline = null;
    this.state.opponentDisconnectSeconds = null;
  }
}

export const roomManager = new RoomManager();
