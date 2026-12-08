/**
 * 방 관리 모듈 (방 생성, 5자리 코드 발급, 실시간 Presence 기반 2인 정원 검증, 준비 완료, 모바일 복구)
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

    // 입장 프로브(호스트 확인) 대기 핸들러
    this.pendingProbe = null;

    network.setHandlers({
      onEvent: (envelope) => this._onRemoteEvent(envelope),
      onPresenceSync: (participants) => this._onPresenceSync(participants),
      onPing: (ms) => this._emit({ type: 'ping', ms }),
      onConnectionError: (err) => this._emit({ type: 'error', message: err.message }),
      onVisibilityRestore: () => this._onVisibilityRestore(),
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
      omokTimeoutRule: 'random',
      allrounderGames: ['omok', 'pong', 'reaction', 'rps'],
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
    let created = null;
    let lastError = null;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = generateRoomCode();
      try {
        created = await network.createRoomRecord({
          code,
          hostName: nickname,
          gameId,
          mode,
        });
        break;
      } catch (err) {
        lastError = err;
        if (err.message !== 'DUPLICATE_CODE') break;
      }
    }

    if (!created || !created.record) {
      throw lastError || new Error('방을 생성할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }

    const record = created.record;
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

    try {
      await network.connectRoomChannel({
        code: record.code,
        role: 'host',
        name: nickname,
        ready: false,
        trackImmediately: true,
      });
    } catch (err) {
      this.state = this._initialState();
      throw err;
    }

    this._emit({ type: 'log', message: `방 ${record.code}을(를) 생성했습니다.` });
    if (created.warning) {
      this._emit({
        type: 'log',
        message: 'DB 테이블 없이 실시간 전용 모드로 방을 열었습니다.',
      });
    }
    return this.getState();
  }

  // --------------------------------------------------------------------------
  // 방 코드로 입장 (게스트) — 실시간 Presence + 프로브 기반 정원 검증
  // --------------------------------------------------------------------------

  async joinRoom(rawCode, nickname) {
    const code = rawCode.trim().toUpperCase();
    if (code.length !== CONFIG.ROOM_CODE_LENGTH) {
      throw new Error('5자리 방 코드를 정확히 입력해 주세요.');
    }

    const myId = network.getPlayerId();
    const dbRecord = await network.getRoomRecord(code);

    if (dbRecord && dbRecord.status === 'closed') {
      throw new Error('이미 종료된 방입니다. 새 방 코드를 받아 주세요.');
    }

    // 1) 먼저 관찰자(trackImmediately: false)로 채널에 접속해 실제 접속자와 호스트를 확인
    await network.connectRoomChannel({
      code,
      role: 'guest',
      name: nickname,
      ready: false,
      trackImmediately: false,
    });

    const probeResult = await this._probeRoom(code, nickname, dbRecord, myId);

    if (!probeResult.ok) {
      await network.disconnectRoomChannel();
      throw new Error(probeResult.message);
    }

    const role = probeResult.role || 'guest';
    this._clearReconnectTimer();

    this.state = {
      ...this._initialState(),
      code,
      myRole: role,
      myName: nickname,
      myReady: false,
      gameId: probeResult.gameId || dbRecord?.game_id || 'omok',
      mode: probeResult.mode || dbRecord?.mode || 'single',
      omokTimeoutRule: probeResult.omokTimeoutRule || 'random',
      allrounderGames: Array.isArray(probeResult.allrounderGames)
        ? [...probeResult.allrounderGames]
        : ['omok', 'pong', 'reaction', 'rps'],
      host:
        role === 'host'
          ? {
              playerId: myId,
              name: nickname,
              ready: false,
              online: true,
            }
          : {
              playerId: probeResult.hostId || dbRecord?.host_id || 'host',
              name: probeResult.hostName || dbRecord?.host_name || '호스트',
              ready: Boolean(probeResult.hostReady),
              online: Boolean(probeResult.hostOnline),
            },
      guest:
        role === 'guest'
          ? {
              playerId: myId,
              name: nickname,
              ready: false,
              online: true,
            }
          : probeResult.guestInfo || null,
    };

    this.knownOpponentId =
      role === 'host' ? this.state.guest?.playerId || null : this.state.host?.playerId || null;

    // 2) 정원 통과 후 Presence 등록 및 DB 보조 갱신
    await network.trackSelf({
      role,
      name: nickname,
      ready: false,
    });

    if (role === 'guest') {
      await network.updateRoomRecord(code, {
        guest_id: myId,
        guest_name: nickname,
      });
      network.send('room:sync_request', { name: nickname }, { ordered: false });
    }

    this._emit({ type: 'log', message: `방 ${code}에 입장했습니다.` });
    return this.getState();
  }

  _probeRoom(code, nickname, dbRecord, myId) {
    return new Promise((resolve) => {
      let finished = false;
      let retryTimer = null;

      const finish = (result) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeoutTimer);
        if (retryTimer) clearInterval(retryTimer);
        this.pendingProbe = null;
        resolve(result);
      };

      const checkPresenceSnapshot = (participants) => {
        const hostP = participants.find((p) => p.role === 'host') || null;
        const guestP = participants.find((p) => p.role === 'guest' && p.playerId !== myId) || null;

        // 이미 다른 게스트가 실시간으로 접속 중이면 3번째 사람 차단
        if (guestP && !(dbRecord && dbRecord.host_id === myId)) {
          finish({
            ok: false,
            message: '가득 찬 방입니다. (최대 2명까지 입장 가능)',
          });
          return true;
        }

        // 호스트가 실시간으로 방에 있음!
        if (hostP) {
          finish({
            ok: true,
            role: hostP.playerId === myId ? 'host' : 'guest',
            hostId: hostP.playerId,
            hostName: hostP.name,
            hostReady: Boolean(hostP.ready),
            hostOnline: true,
            gameId: dbRecord?.game_id,
            mode: dbRecord?.mode,
          });
          return true;
        }
        return false;
      };

      this.pendingProbe = {
        myId,
        onPresence: (participants) => checkPresenceSnapshot(participants),
        onReply: (payload) => {
          if (payload?.targetId && payload.targetId !== myId) return;
          if (!payload?.ok) {
            finish({
              ok: false,
              message:
                payload?.reason === 'full'
                  ? '가득 찬 방입니다. (최대 2명까지 입장 가능)'
                  : '방에 입장할 수 없습니다.',
            });
            return;
          }
          finish({
            ok: true,
            role: 'guest',
            hostId: payload.hostId,
            hostName: payload.hostName,
            hostReady: Boolean(payload.hostReady),
            hostOnline: true,
            gameId: payload.gameId,
            mode: payload.mode,
            omokTimeoutRule: payload.omokTimeoutRule,
            allrounderGames: payload.allrounderGames,
          });
        },
      };

      // 이미 Presence가 와 있을 수도 있으므로 즉시 1회 확인
      const immediate = network.getCurrentPresenceParticipants();
      if (checkPresenceSnapshot(immediate)) return;

      // 호스트에게 입장 확인 프로브 송신 (초기 지연 대비 700ms 간격 재전송)
      const sendProbe = () => {
        network.send(
          'room:join_probe',
          { requesterId: myId, name: nickname },
          { ordered: false }
        );
      };
      sendProbe();
      retryTimer = setInterval(sendProbe, 700);

      // 최대 2.8초 대기 후 판정
      const timeoutTimer = setTimeout(() => {
        // 호스트가 모바일 카톡 전환 중이라 잠깐 오프라인이지만 DB에 활성 방이 있는 경우 입장 허용
        if (dbRecord && dbRecord.status === 'waiting') {
          const isHostReturning = dbRecord.host_id === myId;
          finish({
            ok: true,
            role: isHostReturning ? 'host' : 'guest',
            hostId: dbRecord.host_id,
            hostName: dbRecord.host_name,
            hostReady: false,
            hostOnline: false,
            gameId: dbRecord.game_id,
            mode: dbRecord.mode,
          });
          return;
        }

        if (network.getMode() === 'local') {
          finish({
            ok: false,
            message:
              '방을 찾을 수 없습니다. 현재 로컬 테스트 모드라 다른 기기(친구)와 연결되지 않습니다. js/config.js에 Supabase 키를 설정해 주세요.',
          });
          return;
        }

        finish({
          ok: false,
          message:
            '존재하지 않거나 이미 닫힌 방입니다. 친구가 방 화면을 열어둔 상태인지와 5자리 코드를 확인해 주세요.',
        });
      }, 2800);
    });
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

  async resetMyReady() {
    if (!this.state.code || !this.state.myReady) return;
    this.state.myReady = false;
    if (this.state.myRole === 'host' && this.state.host) {
      this.state.host.ready = false;
    } else if (this.state.myRole === 'guest' && this.state.guest) {
      this.state.guest.ready = false;
    }
    await network.updatePresence({ ready: false });
    network.send('room:ready', { ready: false });
    this._emit();
  }

  async updateSettings({ gameId, mode, omokTimeoutRule, allrounderGames }) {
    if (!this.state.code || this.state.myRole !== 'host') return;

    if (gameId) this.state.gameId = gameId;
    if (mode) this.state.mode = mode;
    if (omokTimeoutRule) this.state.omokTimeoutRule = omokTimeoutRule;
    if (Array.isArray(allrounderGames)) this.state.allrounderGames = [...allrounderGames];

    network.send('room:settings', {
      gameId: this.state.gameId,
      mode: this.state.mode,
      omokTimeoutRule: this.state.omokTimeoutRule,
      allrounderGames: this.state.allrounderGames,
    });

    await network.updateRoomRecord(this.state.code, {
      game_id: this.state.gameId,
      mode: this.state.mode,
    });

    this._emit({ type: 'log', message: '방 설정을 변경하여 상대에게 반영했습니다.' });
  }

  sendEmote(emoji) {
    if (!this.state.code) return;
    network.send('room:emote', { emoji, name: this.state.myName }, { ordered: false });
    this._emit({ type: 'emote', role: this.state.myRole, emoji, name: this.state.myName });
  }

  sendChat(text) {
    const clean = String(text || '').trim().slice(0, 60);
    if (!this.state.code || !clean) return;
    network.send('room:chat', { text: clean, name: this.state.myName }, { ordered: false });
    this._emit({ type: 'chat', role: this.state.myRole, text: clean, name: this.state.myName });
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
    this.pendingProbe = null;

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
  // 모바일 백그라운드 복귀 자동 동기화
  // --------------------------------------------------------------------------

  _onVisibilityRestore() {
    if (!this.state.code) return;
    if (this.state.myRole === 'host') {
      network.send(
        'room:state_snapshot',
        {
          hostId: network.getPlayerId(),
          hostName: this.state.myName,
          hostReady: this.state.myReady,
          gameId: this.state.gameId,
          mode: this.state.mode,
          omokTimeoutRule: this.state.omokTimeoutRule,
          allrounderGames: this.state.allrounderGames,
        },
        { ordered: false }
      );
    } else {
      network.send('room:sync_request', { name: this.state.myName }, { ordered: false });
    }
  }

  // --------------------------------------------------------------------------
  // Presence 및 원격 이벤트 수신 처리
  // --------------------------------------------------------------------------

  _onPresenceSync(participants) {
    // 입장 프로브 진행 중이면 프로브로 전달
    if (this.pendingProbe) {
      this.pendingProbe.onPresence(participants);
      return;
    }

    if (!this.state.code) return;

    const myId = network.getPlayerId();
    const hostPresence = participants.find((p) => p.role === 'host') || null;
    const guestPresence = participants.find((p) => p.role === 'guest') || null;

    const prevGuestOnline = Boolean(this.state.guest?.online);
    const prevHostOnline = Boolean(this.state.host?.online);

    if (hostPresence) {
      this.state.host = {
        playerId: hostPresence.playerId,
        name: hostPresence.name,
        ready: hostPresence.playerId === myId ? this.state.myReady : Boolean(hostPresence.ready),
        online: true,
      };
    } else if (this.state.host && this.state.myRole !== 'host') {
      this.state.host.online = false;
    }

    if (guestPresence) {
      this.state.guest = {
        playerId: guestPresence.playerId,
        name: guestPresence.name,
        ready: guestPresence.playerId === myId ? this.state.myReady : Boolean(guestPresence.ready),
        online: true,
      };
    } else if (this.state.guest && this.state.myRole !== 'guest') {
      this.state.guest.online = false;
    }

    // 상대 입장/이탈 감지
    if (this.state.myRole === 'host') {
      if (!prevGuestOnline && guestPresence) {
        this.knownOpponentId = guestPresence.playerId;
        this._clearReconnectTimer();
        network.send(
          'room:state_snapshot',
          {
            hostId: myId,
            hostName: this.state.myName,
            hostReady: this.state.myReady,
            gameId: this.state.gameId,
            mode: this.state.mode,
            omokTimeoutRule: this.state.omokTimeoutRule,
            allrounderGames: this.state.allrounderGames,
          },
          { ordered: false }
        );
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

    // 프로브 응답 처리 (아직 방 진입 전)
    if (type === 'room:join_reply') {
      if (this.pendingProbe) {
        this.pendingProbe.onReply(payload);
      }
      return;
    }

    // 호스트가 신규 입장 프로브를 받으면 정원 확인 후 즉시 응답
    if (type === 'room:join_probe') {
      if (this.state.code && this.state.myRole === 'host') {
        const requesterId = payload?.requesterId;
        const hasOtherOnlineGuest = Boolean(
          this.state.guest?.online && this.state.guest.playerId !== requesterId
        );
        network.send(
          'room:join_reply',
          {
            targetId: requesterId,
            ok: !hasOtherOnlineGuest,
            reason: hasOtherOnlineGuest ? 'full' : null,
            hostId: network.getPlayerId(),
            hostName: this.state.myName,
            hostReady: this.state.myReady,
            gameId: this.state.gameId,
            mode: this.state.mode,
            omokTimeoutRule: this.state.omokTimeoutRule,
            allrounderGames: this.state.allrounderGames,
          },
          { ordered: false }
        );
      }
      return;
    }

    if (!this.state.code) return;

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
        if (payload?.omokTimeoutRule) this.state.omokTimeoutRule = payload.omokTimeoutRule;
        if (Array.isArray(payload?.allrounderGames)) {
          this.state.allrounderGames = [...payload.allrounderGames];
        }
        this._emit({
          type: 'log',
          message: '호스트가 게임/모드 설정을 변경했습니다.',
        });
        break;
      }

      case 'room:state_snapshot': {
        if (role !== 'host' || this.state.myRole !== 'guest') return;
        if (payload?.gameId) this.state.gameId = payload.gameId;
        if (payload?.mode) this.state.mode = payload.mode;
        if (payload?.omokTimeoutRule) this.state.omokTimeoutRule = payload.omokTimeoutRule;
        if (Array.isArray(payload?.allrounderGames)) {
          this.state.allrounderGames = [...payload.allrounderGames];
        }
        if (payload?.hostName) {
          this.state.host = {
            playerId: payload.hostId || this.state.host?.playerId || 'host',
            name: payload.hostName,
            ready: Boolean(payload.hostReady),
            online: true,
          };
          this.knownOpponentId = this.state.host.playerId;
          this._clearReconnectTimer();
        }
        this._emit();
        break;
      }

      case 'room:sync_request': {
        if (this.state.myRole === 'host') {
          network.send(
            'room:state_snapshot',
            {
              hostId: network.getPlayerId(),
              hostName: this.state.myName,
              hostReady: this.state.myReady,
              gameId: this.state.gameId,
              mode: this.state.mode,
              omokTimeoutRule: this.state.omokTimeoutRule,
              allrounderGames: this.state.allrounderGames,
            },
            { ordered: false }
          );
        }
        break;
      }

      case 'room:emote': {
        if (payload?.emoji) {
          this._emit({
            type: 'emote',
            role,
            emoji: payload.emoji,
            name: payload.name || '상대방',
          });
        }
        break;
      }

      case 'room:chat': {
        if (payload?.text) {
          this._emit({
            type: 'chat',
            role,
            text: String(payload.text).slice(0, 60),
            name: payload.name || '상대방',
          });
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
