/**
 * 방 관리 모듈 (2인 및 3인 방 생성, 5자리 코드 발급, 실시간 Presence 정원 검증, 준비 완료, 이모티콘·채팅, 모바일 복구)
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

const DEFAULT_2P_ALLROUNDER = ['omok', 'pong', 'reaction', 'rps'];
const DEFAULT_3P_ALLROUNDER = ['p3_sumo', 'p3_whack', 'p3_reaction', 'p3_oddman'];

class RoomManager {
  constructor() {
    this.state = this._initialState();
    this.listeners = new Set();
    this.reconnectTimer = null;
    this.reconnectDeadline = null;
    this.knownOpponentIds = new Set();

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
      maxPlayers: 2, // 2 | 3
      myRole: null, // 'host' | 'guest' | 'guest2'
      myName: '',
      myReady: false,
      gameId: 'omok',
      mode: 'single',
      omokTimeoutRule: 'random',
      allrounderGames: [...DEFAULT_2P_ALLROUNDER],
      host: null, // { playerId, name, ready, online }
      guest: null, // { playerId, name, ready, online }
      guest2: null, // { playerId, name, ready, online } (3인 방 전용)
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
      allrounderGames: [...this.state.allrounderGames],
      host: this.state.host ? { ...this.state.host } : null,
      guest: this.state.guest ? { ...this.state.guest } : null,
      guest2: this.state.guest2 ? { ...this.state.guest2 } : null,
    };
  }

  // --------------------------------------------------------------------------
  // 방 만들기 (호스트 — 2인 또는 3인 선택)
  // --------------------------------------------------------------------------

  async createRoom(nickname, { gameId = null, mode = 'single', maxPlayers = 2 } = {}) {
    const cap = maxPlayers === 3 ? 3 : 2;
    const defaultGame = gameId || (cap === 3 ? 'p3_sumo' : 'omok');
    const defaultAllrounder = cap === 3 ? [...DEFAULT_3P_ALLROUNDER] : [...DEFAULT_2P_ALLROUNDER];

    let created = null;
    let lastError = null;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = generateRoomCode();
      try {
        created = await network.createRoomRecord({
          code,
          hostName: nickname,
          gameId: defaultGame,
          mode,
          maxPlayers: cap,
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
    this.knownOpponentIds.clear();

    this.state = {
      ...this._initialState(),
      code: record.code,
      maxPlayers: cap,
      myRole: 'host',
      myName: nickname,
      myReady: false,
      gameId: defaultGame,
      mode: record.mode || mode,
      allrounderGames: defaultAllrounder,
      host: {
        playerId: network.getPlayerId(),
        name: nickname,
        ready: false,
        online: true,
      },
      guest: null,
      guest2: null,
    };

    try {
      await network.connectRoomChannel({
        code: record.code,
        role: 'host',
        name: nickname,
        ready: false,
        maxPlayers: cap,
        trackImmediately: true,
      });
    } catch (err) {
      this.state = this._initialState();
      throw err;
    }

    this._emit({ type: 'log', message: `${cap}인 방 ${record.code}을(를) 생성했습니다.` });
    if (created.warning) {
      this._emit({
        type: 'log',
        message: 'DB 테이블 없이 실시간 전용 모드로 방을 열었습니다.',
      });
    }
    return this.getState();
  }

  // --------------------------------------------------------------------------
  // 방 코드로 입장 (게스트 P2 또는 P3) — 실시간 Presence + 프로브 기반 정원 검증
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

    // 1) 먼저 관찰자(trackImmediately: false)로 채널에 접속해 실제 접속자와 호스트 확인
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
    const maxPlayers = probeResult.maxPlayers === 3 ? 3 : 2;
    this._clearReconnectTimer();
    this.knownOpponentIds.clear();

    const defaultGame = maxPlayers === 3 ? 'p3_sumo' : 'omok';
    const defaultAr = maxPlayers === 3 ? [...DEFAULT_3P_ALLROUNDER] : [...DEFAULT_2P_ALLROUNDER];

    this.state = {
      ...this._initialState(),
      code,
      maxPlayers,
      myRole: role,
      myName: nickname,
      myReady: false,
      gameId: probeResult.gameId || dbRecord?.game_id || defaultGame,
      mode: probeResult.mode || dbRecord?.mode || 'single',
      omokTimeoutRule: probeResult.omokTimeoutRule || 'random',
      allrounderGames: Array.isArray(probeResult.allrounderGames)
        ? [...probeResult.allrounderGames]
        : defaultAr,
      host:
        role === 'host'
          ? { playerId: myId, name: nickname, ready: false, online: true }
          : {
              playerId: probeResult.hostId || dbRecord?.host_id || 'host',
              name: probeResult.hostName || dbRecord?.host_name || '호스트',
              ready: Boolean(probeResult.hostReady),
              online: Boolean(probeResult.hostOnline),
            },
      guest:
        role === 'guest'
          ? { playerId: myId, name: nickname, ready: false, online: true }
          : probeResult.guestInfo || null,
      guest2:
        role === 'guest2'
          ? { playerId: myId, name: nickname, ready: false, online: true }
          : probeResult.guest2Info || null,
    };

    if (this.state.host && this.state.host.playerId !== myId) {
      this.knownOpponentIds.add(this.state.host.playerId);
    }
    if (this.state.guest && this.state.guest.playerId !== myId) {
      this.knownOpponentIds.add(this.state.guest.playerId);
    }
    if (this.state.guest2 && this.state.guest2.playerId !== myId) {
      this.knownOpponentIds.add(this.state.guest2.playerId);
    }

    // 2) 정원 통과 후 Presence 등록 및 동기화 요청
    await network.trackSelf({
      role,
      name: nickname,
      ready: false,
      maxPlayers,
    });

    if (role === 'guest') {
      await network.updateRoomRecord(code, { guest_id: myId, guest_name: nickname });
    }
    if (role !== 'host') {
      network.send('room:sync_request', { name: nickname }, { ordered: false });
    }

    this._emit({
      type: 'log',
      message: `${maxPlayers}인 방 ${code}에 ${role === 'guest2' ? 'P3' : role === 'guest' ? 'P2' : 'P1'}로 입장했습니다.`,
    });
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
        const guest2P = participants.find((p) => p.role === 'guest2' && p.playerId !== myId) || null;

        if (!hostP) return false;

        const maxPlayers = hostP.maxPlayers === 3 || dbRecord?.max_players === 3 ? 3 : 2;
        if (hostP.playerId === myId) {
          finish({
            ok: true,
            role: 'host',
            maxPlayers,
            hostId: hostP.playerId,
            hostName: hostP.name,
            hostReady: Boolean(hostP.ready),
            hostOnline: true,
            guestInfo: guestP
              ? { playerId: guestP.playerId, name: guestP.name, ready: Boolean(guestP.ready), online: true }
              : null,
            guest2Info: guest2P
              ? { playerId: guest2P.playerId, name: guest2P.name, ready: Boolean(guest2P.ready), online: true }
              : null,
            gameId: dbRecord?.game_id,
            mode: dbRecord?.mode,
          });
          return true;
        }

        // 호스트에게 빈 슬롯(guest vs guest2) 배정을 받기 위해 3인 방은 reply 우선 대기,
        // 단 이미 만석이면 즉시 차단
        if (maxPlayers === 2 && guestP) {
          finish({
            ok: false,
            message: '가득 찬 방입니다. (최대 2명까지 입장 가능)',
          });
          return true;
        }
        if (maxPlayers === 3 && guestP && guest2P) {
          finish({
            ok: false,
            message: '가득 찬 방입니다. (최대 3명까지 입장 가능)',
          });
          return true;
        }

        // 2인 방이 비어 있으면 바로 입장 가능
        if (maxPlayers === 2 && !guestP) {
          finish({
            ok: true,
            role: 'guest',
            maxPlayers: 2,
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
            const cap = payload?.maxPlayers === 3 ? 3 : 2;
            finish({
              ok: false,
              message:
                payload?.reason === 'full'
                  ? `가득 찬 방입니다. (최대 ${cap}명까지 입장 가능)`
                  : '방에 입장할 수 없습니다.',
            });
            return;
          }
          finish({
            ok: true,
            role: payload.assignedRole || 'guest',
            maxPlayers: payload.maxPlayers === 3 ? 3 : 2,
            hostId: payload.hostId,
            hostName: payload.hostName,
            hostReady: Boolean(payload.hostReady),
            hostOnline: true,
            guestInfo: payload.guestInfo || null,
            guest2Info: payload.guest2Info || null,
            gameId: payload.gameId,
            mode: payload.mode,
            omokTimeoutRule: payload.omokTimeoutRule,
            allrounderGames: payload.allrounderGames,
          });
        },
      };

      const immediate = network.getCurrentPresenceParticipants();
      if (checkPresenceSnapshot(immediate)) return;

      const sendProbe = () => {
        network.send(
          'room:join_probe',
          { requesterId: myId, name: nickname },
          { ordered: false }
        );
      };
      sendProbe();
      retryTimer = setInterval(sendProbe, 650);

      const timeoutTimer = setTimeout(() => {
        // Presence에 호스트가 있지만 reply가 늦은 3인 방 폴백
        const cur = network.getCurrentPresenceParticipants();
        const hostP = cur.find((p) => p.role === 'host');
        if (hostP) {
          const maxPlayers = hostP.maxPlayers === 3 || dbRecord?.max_players === 3 ? 3 : 2;
          const guestP = cur.find((p) => p.role === 'guest' && p.playerId !== myId);
          const guest2P = cur.find((p) => p.role === 'guest2' && p.playerId !== myId);
          const assignedRole = !guestP ? 'guest' : maxPlayers === 3 && !guest2P ? 'guest2' : null;
          if (assignedRole) {
            finish({
              ok: true,
              role: assignedRole,
              maxPlayers,
              hostId: hostP.playerId,
              hostName: hostP.name,
              hostReady: Boolean(hostP.ready),
              hostOnline: true,
              guestInfo: guestP
                ? { playerId: guestP.playerId, name: guestP.name, ready: Boolean(guestP.ready), online: true }
                : null,
              guest2Info: guest2P
                ? { playerId: guest2P.playerId, name: guest2P.name, ready: Boolean(guest2P.ready), online: true }
                : null,
              gameId: dbRecord?.game_id,
              mode: dbRecord?.mode,
            });
            return;
          }
        }

        if (dbRecord && dbRecord.status === 'waiting') {
          const isHostReturning = dbRecord.host_id === myId;
          finish({
            ok: true,
            role: isHostReturning ? 'host' : 'guest',
            maxPlayers: dbRecord.max_players === 3 ? 3 : 2,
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
  // 준비 완료 토글 & 설정 변경 & 이모티콘·채팅
  // --------------------------------------------------------------------------

  async toggleReady() {
    if (!this.state.code) return;
    const nextReady = !this.state.myReady;
    this.state.myReady = nextReady;

    if (this.state[this.state.myRole]) {
      this.state[this.state.myRole].ready = nextReady;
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
    if (this.state[this.state.myRole]) {
      this.state[this.state.myRole].ready = false;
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
      maxPlayers: this.state.maxPlayers,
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
    if (this.state.myRole !== 'host') return false;
    if (!this.state.host?.online || !this.state.host?.ready) return false;
    if (!this.state.guest?.online || !this.state.guest?.ready) return false;
    if (this.state.maxPlayers === 3) {
      if (!this.state.guest2?.online || !this.state.guest2?.ready) return false;
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // 방 나가기
  // --------------------------------------------------------------------------

  async leaveRoom({ notifyRemote = true } = {}) {
    const { code, myRole } = this.state;
    this._clearReconnectTimer();
    this.pendingProbe = null;

    if (code && notifyRemote) {
      if (myRole === 'host') {
        network.send('room:host_closed', { reason: '호스트가 방을 나갔습니다.' });
        await network.updateRoomRecord(code, { status: 'closed' });
      } else {
        network.send('room:guest_left', { name: this.state.myName, role: myRole });
        if (myRole === 'guest') {
          await network.updateRoomRecord(code, { guest_id: null, guest_name: null });
        }
      }
    }

    await network.disconnectRoomChannel();
    this.knownOpponentIds.clear();
    this.state = this._initialState();
    this._emit({ type: 'left' });
  }

  _buildHostSnapshot() {
    return {
      maxPlayers: this.state.maxPlayers,
      hostId: network.getPlayerId(),
      hostName: this.state.myName,
      hostReady: this.state.myReady,
      guestInfo: this.state.guest ? { ...this.state.guest } : null,
      guest2Info: this.state.guest2 ? { ...this.state.guest2 } : null,
      gameId: this.state.gameId,
      mode: this.state.mode,
      omokTimeoutRule: this.state.omokTimeoutRule,
      allrounderGames: this.state.allrounderGames,
    };
  }

  _onVisibilityRestore() {
    if (!this.state.code) return;
    if (this.state.myRole === 'host') {
      network.send('room:state_snapshot', this._buildHostSnapshot(), { ordered: false });
    } else {
      network.send('room:sync_request', { name: this.state.myName }, { ordered: false });
    }
  }

  // --------------------------------------------------------------------------
  // Presence 및 원격 이벤트 수신 처리
  // --------------------------------------------------------------------------

  _onPresenceSync(participants) {
    if (this.pendingProbe) {
      this.pendingProbe.onPresence(participants);
      return;
    }

    if (!this.state.code) return;

    const myId = network.getPlayerId();
    const hostP = participants.find((p) => p.role === 'host') || null;
    const guestP = participants.find((p) => p.role === 'guest') || null;
    const guest2P = participants.find((p) => p.role === 'guest2') || null;

    const prevHostOnline = Boolean(this.state.host?.online);
    const prevGuestOnline = Boolean(this.state.guest?.online);
    const prevGuest2Online = Boolean(this.state.guest2?.online);

    const updateSlot = (slotKey, presence) => {
      if (presence) {
        this.state[slotKey] = {
          playerId: presence.playerId,
          name: presence.name,
          ready: presence.playerId === myId ? this.state.myReady : Boolean(presence.ready),
          online: true,
        };
      } else if (this.state[slotKey] && this.state.myRole !== slotKey) {
        this.state[slotKey].online = false;
      }
    };

    updateSlot('host', hostP);
    updateSlot('guest', guestP);
    if (this.state.maxPlayers === 3) {
      updateSlot('guest2', guest2P);
    }

    // 새 입장 감지
    const newlyJoined = [];
    if (!prevGuestOnline && guestP && guestP.playerId !== myId) {
      this.knownOpponentIds.add(guestP.playerId);
      newlyJoined.push(guestP.name);
    }
    if (this.state.maxPlayers === 3 && !prevGuest2Online && guest2P && guest2P.playerId !== myId) {
      this.knownOpponentIds.add(guest2P.playerId);
      newlyJoined.push(guest2P.name);
    }
    if (!prevHostOnline && hostP && hostP.playerId !== myId) {
      this.knownOpponentIds.add(hostP.playerId);
      newlyJoined.push(`호스트 ${hostP.name}`);
    }

    if (newlyJoined.length > 0) {
      this._clearReconnectTimer();
      if (this.state.myRole === 'host') {
        network.send('room:state_snapshot', this._buildHostSnapshot(), { ordered: false });
      }
      this._emit({
        type: 'opponent_joined',
        message: `${newlyJoined.join(', ')} 님이 방에 입장했습니다!`,
      });
      return;
    }

    // 이탈 감지
    const hostLost = this.state.myRole !== 'host' && prevHostOnline && !hostP;
    const guestLost = this.state.myRole === 'host' && prevGuestOnline && !guestP && this.state.guest;
    const guest2Lost =
      this.state.myRole === 'host' &&
      this.state.maxPlayers === 3 &&
      prevGuest2Online &&
      !guest2P &&
      this.state.guest2;

    if (hostLost) {
      this._startOpponentDisconnectTimer('호스트');
    } else if (guestLost || guest2Lost) {
      this._startOpponentDisconnectTimer(guestLost ? 'P2' : 'P3');
    }

    this._emit();
  }

  _onRemoteEvent(envelope) {
    const { type, role, payload } = envelope;

    if (type === 'room:join_reply') {
      if (this.pendingProbe) {
        this.pendingProbe.onReply(payload);
      }
      return;
    }

    // 호스트가 신규 입장 프로브를 받으면 빈 슬롯(guest / guest2) 배정
    if (type === 'room:join_probe') {
      if (this.state.code && this.state.myRole === 'host') {
        const requesterId = payload?.requesterId;
        const guestOccupied = Boolean(
          this.state.guest?.online && this.state.guest.playerId !== requesterId
        );
        const guest2Occupied = Boolean(
          this.state.guest2?.online && this.state.guest2.playerId !== requesterId
        );

        let assignedRole = null;
        if (!guestOccupied) {
          assignedRole = 'guest';
        } else if (this.state.maxPlayers === 3 && !guest2Occupied) {
          assignedRole = 'guest2';
        }

        // 동시 입장 레이스 방지를 위해 배정 직후 예약 기록
        if (assignedRole && requesterId) {
          this.state[assignedRole] = {
            playerId: requesterId,
            name: payload?.name || (assignedRole === 'guest2' ? 'P3' : 'P2'),
            ready: false,
            online: true,
          };
        }

        network.send(
          'room:join_reply',
          {
            targetId: requesterId,
            ok: Boolean(assignedRole),
            reason: assignedRole ? null : 'full',
            assignedRole,
            ...this._buildHostSnapshot(),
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
        if (this.state[role]) {
          this.state[role].ready = ready;
        }
        const actor = this.state[role]?.name || '상대방';
        this._emit({
          type: 'ready_changed',
          isSelf: false,
          ready,
          message: `${actor} 님이 ${ready ? '준비 완료' : '준비 취소'}했습니다.`,
        });
        break;
      }

      case 'room:settings': {
        if (role !== 'host') return;
        if (payload?.maxPlayers === 2 || payload?.maxPlayers === 3) {
          this.state.maxPlayers = payload.maxPlayers;
        }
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
        if (role !== 'host' || this.state.myRole === 'host') return;
        if (payload?.maxPlayers === 2 || payload?.maxPlayers === 3) {
          this.state.maxPlayers = payload.maxPlayers;
        }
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
          this._clearReconnectTimer();
        }
        if (payload?.guestInfo && this.state.myRole !== 'guest') {
          this.state.guest = { ...payload.guestInfo };
        }
        if (payload?.guest2Info && this.state.myRole !== 'guest2') {
          this.state.guest2 = { ...payload.guest2Info };
        }
        this._emit();
        break;
      }

      case 'room:sync_request': {
        if (this.state.myRole === 'host') {
          network.send('room:state_snapshot', this._buildHostSnapshot(), { ordered: false });
        }
        break;
      }

      case 'room:emote': {
        if (payload?.emoji) {
          this._emit({
            type: 'emote',
            role,
            emoji: payload.emoji,
            name: payload.name || '플레이어',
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
            name: payload.name || '플레이어',
          });
        }
        break;
      }

      case 'room:guest_left': {
        const leftRole = payload?.role || role;
        if (leftRole === 'guest' || leftRole === 'guest2') {
          this._clearReconnectTimer();
          this.state[leftRole] = null;
          this._emit({
            type: 'opponent_left',
            message: `${payload?.name || '참가자'} 님이 방을 나갔습니다.`,
          });
        }
        break;
      }

      case 'room:host_closed': {
        if (this.state.myRole !== 'host') {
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
          if (this.state.guest && !this.state.guest.online) {
            this.state.guest = null;
            network.updateRoomRecord(this.state.code, { guest_id: null, guest_name: null });
          }
          if (this.state.guest2 && !this.state.guest2.online) {
            this.state.guest2 = null;
          }
          this._emit({
            type: 'opponent_timeout',
            message: '연결이 끊긴 플레이어가 30초 안에 돌아오지 않아 빈 자리로 초기화되었습니다.',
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
