/**
 * 방 관리 모듈 (2인 · 3인 · 4인 통합 방 생성 / 무경합 슬롯 배정 / 실시간 Presence 복구)
 *
 * [해결된 핵심 버그]
 * 1. 3인/4인 방이 2명까지만 들어가지던 버그:
 *    호스트가 room:join_probe 수신 시 9초간 슬롯 예약(reservedUntil)을 유지하여
 *    게스트의 Presence track 전파 전 _onPresenceSync가 슬롯을 오프라인으로 덮어쓰는 레이스 제거.
 *    동일 playerId 재프로브는 멱등하게 기존 슬롯을 반환하며, 충돌 시 호스트가 role_reassign 자동 복구.
 * 2. 2인 방이 3인으로 잘못 인식되던 버그:
 *    기존 `hostP.maxPlayers === 3 || dbRecord?.max_players === 3` 로직 제거.
 *    항상 실시간 호스트의 maxPlayers(2|3|4)를 단일 진실 공급원(Single Source of Truth)으로 사용.
 */
import { CONFIG } from '../config.js';
import { network, normalizeMaxPlayers } from './network.js';

export const ALL_ROLES = ['host', 'guest', 'guest2', 'guest3'];

export function getRolesForMaxPlayers(maxPlayers) {
  return ALL_ROLES.slice(0, normalizeMaxPlayers(maxPlayers));
}

export function getRoleDisplayIndex(role) {
  const idx = ALL_ROLES.indexOf(role);
  return idx >= 0 ? `P${idx + 1}` : 'P?';
}

export function generateRoomCode() {
  const chars = CONFIG.ROOM_CODE_CHARS;
  const array = new Uint8Array(CONFIG.ROOM_CODE_LENGTH);
  if (typeof window !== 'undefined' && window.crypto && typeof window.crypto.getRandomValues === 'function') {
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

const DEFAULT_GAME_BY_CAP = {
  2: 'omok',
  3: 'p3_sumo',
  4: 'p4_sumo',
};

const DEFAULT_ALLROUNDER_BY_CAP = {
  2: ['omok', 'airhockey', 'reaction', 'rps'],
  3: ['p3_sumo', 'p3_whack', 'p3_reaction', 'p3_oddman'],
  4: ['p4_sumo', 'p4_whack', 'p4_reaction', 'p4_minority'],
};

const SLOT_RESERVATION_MS = 9000;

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
      maxPlayers: 2, // 2 | 3 | 4
      myRole: null, // 'host' | 'guest' | 'guest2' | 'guest3'
      myName: '',
      myReady: false,
      gameId: DEFAULT_GAME_BY_CAP[2],
      mode: 'single',
      omokTimeoutRule: 'random',
      allrounderGames: [...DEFAULT_ALLROUNDER_BY_CAP[2]],
      host: null, // { playerId, name, ready, online, reservedUntil? }
      guest: null,
      guest2: null,
      guest3: null,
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
      guest3: this.state.guest3 ? { ...this.state.guest3 } : null,
    };
  }

  _isSlotActive(slot, now = Date.now()) {
    if (!slot) return false;
    if (slot.online) return true;
    if (slot.reservedUntil && slot.reservedUntil > now) return true;
    return false;
  }

  _findRoleByPlayerId(playerId, cap = this.state.maxPlayers) {
    if (!playerId) return null;
    const roles = getRolesForMaxPlayers(cap);
    for (const r of roles) {
      if (this.state[r]?.playerId === playerId) return r;
    }
    return null;
  }

  // --------------------------------------------------------------------------
  // 방 만들기 (호스트 — 2인 / 3인 / 4인 선택)
  // --------------------------------------------------------------------------

  async createRoom(nickname, { gameId = null, mode = 'single', maxPlayers = 2 } = {}) {
    const cap = normalizeMaxPlayers(maxPlayers);
    const defaultGame = gameId || DEFAULT_GAME_BY_CAP[cap];
    const defaultAllrounder = [...DEFAULT_ALLROUNDER_BY_CAP[cap]];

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
    this.pendingProbe = null;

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
      guest3: null,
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
        message: '실시간 채널 전용 모드로 방을 열었습니다.',
      });
    }
    return this.getState();
  }

  // --------------------------------------------------------------------------
  // 방 코드로 입장 (게스트 P2 / P3 / P4) — 호스트 권위 슬롯 배정 + Presence 폴백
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

    // 1) 관찰자(trackImmediately: false)로 채널에 접속해 호스트의 실시간 maxPlayers와 빈 슬롯 배정 수신
    await network.connectRoomChannel({
      code,
      role: 'observer',
      name: nickname,
      ready: false,
      maxPlayers: 2,
      trackImmediately: false,
    });

    const probeResult = await this._probeRoom(code, nickname, dbRecord, myId);

    if (!probeResult.ok) {
      await network.disconnectRoomChannel();
      throw new Error(probeResult.message);
    }

    const maxPlayers = normalizeMaxPlayers(probeResult.maxPlayers);
    const role = probeResult.role || 'guest';
    this._clearReconnectTimer();
    this.knownOpponentIds.clear();

    const defaultGame = DEFAULT_GAME_BY_CAP[maxPlayers];
    const defaultAr = [...DEFAULT_ALLROUNDER_BY_CAP[maxPlayers]];

    const slots = probeResult.slots || {};
    const hostSlot =
      role === 'host'
        ? { playerId: myId, name: nickname, ready: false, online: true }
        : slots.host || {
            playerId: probeResult.hostId || dbRecord?.host_id || 'host',
            name: probeResult.hostName || dbRecord?.host_name || '호스트',
            ready: Boolean(probeResult.hostReady),
            online: Boolean(probeResult.hostOnline),
          };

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
      host: hostSlot,
      guest:
        role === 'guest'
          ? { playerId: myId, name: nickname, ready: false, online: true }
          : slots.guest || probeResult.guestInfo || null,
      guest2:
        maxPlayers >= 3
          ? role === 'guest2'
            ? { playerId: myId, name: nickname, ready: false, online: true }
            : slots.guest2 || probeResult.guest2Info || null
          : null,
      guest3:
        maxPlayers >= 4
          ? role === 'guest3'
            ? { playerId: myId, name: nickname, ready: false, online: true }
            : slots.guest3 || probeResult.guest3Info || null
          : null,
    };

    getRolesForMaxPlayers(maxPlayers).forEach((r) => {
      const slot = this.state[r];
      if (slot && slot.playerId && slot.playerId !== myId) {
        this.knownOpponentIds.add(slot.playerId);
      }
    });

    // 2) 배정받은 role과 정확한 maxPlayers로 Presence 등록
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
      network.send('room:sync_request', { name: nickname, role }, { ordered: false });
    }

    this._emit({
      type: 'log',
      message: `${maxPlayers}인 방 ${code}에 ${getRoleDisplayIndex(role)}로 입장했습니다.`,
    });
    return this.getState();
  }

  _probeRoom(code, nickname, dbRecord, myId) {
    return new Promise((resolve) => {
      let finished = false;
      let retryTimer = null;

      let presenceFallbackTimer = null;

      const finish = (result) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeoutTimer);
        if (retryTimer) clearInterval(retryTimer);
        if (presenceFallbackTimer) clearTimeout(presenceFallbackTimer);
        this.pendingProbe = null;
        resolve(result);
      };

      const buildFallbackFromPresence = (participants) => {
        const hostP = participants.find((p) => p.role === 'host') || null;
        if (!hostP) return null;

        // 실시간 호스트의 maxPlayers만 신뢰 (stale dbRecord가 덮어쓰는 버그 원천 차단!)
        const cap = normalizeMaxPlayers(hostP.maxPlayers);
        const activeRoles = getRolesForMaxPlayers(cap);
        const slots = {};

        activeRoles.forEach((r) => {
          const found = participants.find((p) => p.role === r && p.playerId !== myId);
          slots[r] = found
            ? { playerId: found.playerId, name: found.name, ready: Boolean(found.ready), online: true }
            : null;
        });

        if (hostP.playerId === myId) {
          return {
            ok: true,
            role: 'host',
            maxPlayers: cap,
            hostId: hostP.playerId,
            hostName: hostP.name,
            hostReady: Boolean(hostP.ready),
            hostOnline: true,
            slots,
            gameId: dbRecord?.game_id,
            mode: dbRecord?.mode,
          };
        }

        const freeRole = activeRoles.slice(1).find((r) => !slots[r]) || null;
        if (!freeRole) {
          return {
            ok: false,
            message: `가득 찬 방입니다. (최대 ${cap}명까지 입장 가능)`,
          };
        }

        return {
          ok: true,
          role: freeRole,
          maxPlayers: cap,
          hostId: hostP.playerId,
          hostName: hostP.name,
          hostReady: Boolean(hostP.ready),
          hostOnline: true,
          slots,
          gameId: dbRecord?.game_id,
          mode: dbRecord?.mode,
        };
      };

      const schedulePresenceFallbackIfHostSeen = (participants) => {
        if (finished || presenceFallbackTimer) return;
        const hostP = participants.find((p) => p.role === 'host' && p.playerId !== myId);
        if (!hostP) return;
        // 호스트가 초대 링크를 복사하고 다른 탭에 가 있더라도 1.6초 뒤 Presence로 자동 입장 허용
        presenceFallbackTimer = setTimeout(() => {
          if (finished) return;
          const cur = network.getCurrentPresenceParticipants();
          const res = buildFallbackFromPresence(cur);
          if (res) finish(res);
        }, 1600);
      };

      this.pendingProbe = {
        myId,
        onPresence: (participants) => {
          // Presence만으로 즉시 차단할 수 있는 경우는 '이미 정원이 꽉 찼을 때' 뿐!
          // 입장 슬롯 배정은 호스트의 room:join_reply를 최우선으로 기다려 2·3·4인 동시 입장 충돌을 방지합니다.
          const hostP = participants.find((p) => p.role === 'host') || null;
          if (!hostP) return;
          if (hostP.playerId === myId) {
            const res = buildFallbackFromPresence(participants);
            if (res) finish(res);
            return;
          }
          const cap = normalizeMaxPlayers(hostP.maxPlayers);
          const guestRoles = getRolesForMaxPlayers(cap).slice(1);
          const allOccupied = guestRoles.every((r) =>
            participants.some((p) => p.role === r && p.playerId !== myId)
          );
          if (allOccupied) {
            finish({
              ok: false,
              message: `가득 찬 방입니다. (최대 ${cap}명까지 입장 가능)`,
            });
            return;
          }
          schedulePresenceFallbackIfHostSeen(participants);
        },
        onReply: (payload) => {
          if (payload?.targetId && payload.targetId !== myId) return;
          const cap = normalizeMaxPlayers(payload?.maxPlayers);
          if (!payload?.ok) {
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
            maxPlayers: cap,
            hostId: payload.hostId,
            hostName: payload.hostName,
            hostReady: Boolean(payload.hostReady),
            hostOnline: true,
            slots: {
              host: {
                playerId: payload.hostId,
                name: payload.hostName,
                ready: Boolean(payload.hostReady),
                online: true,
              },
              guest: payload.guestInfo || null,
              guest2: payload.guest2Info || null,
              guest3: payload.guest3Info || null,
            },
            gameId: payload.gameId,
            mode: payload.mode,
            omokTimeoutRule: payload.omokTimeoutRule,
            allrounderGames: payload.allrounderGames,
          });
        },
      };

      const sendProbe = () => {
        network.send(
          'room:join_probe',
          { requesterId: myId, name: nickname },
          { ordered: false }
        );
      };
      sendProbe();
      retryTimer = setInterval(sendProbe, 450);

      // 이미 Presence가 채워져 있을 경우 폴백 타이머 준비
      schedulePresenceFallbackIfHostSeen(network.getCurrentPresenceParticipants());

      const timeoutTimer = setTimeout(() => {
        // 호스트 reply가 네트워크 지연으로 누락되었지만 Presence에 호스트가 살아 있는 경우 폴백
        const cur = network.getCurrentPresenceParticipants();
        const presenceFallback = buildFallbackFromPresence(cur);
        if (presenceFallback) {
          finish(presenceFallback);
          return;
        }

        if (dbRecord && dbRecord.status === 'waiting') {
          const cap = normalizeMaxPlayers(dbRecord.max_players);
          const isHostReturning = dbRecord.host_id === myId;
          finish({
            ok: true,
            role: isHostReturning ? 'host' : 'guest',
            maxPlayers: cap,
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
              '방을 찾을 수 없습니다. 로컬 테스트 모드에서는 같은 브라우저의 다른 탭에서만 연결됩니다.',
          });
          return;
        }

        finish({
          ok: false,
          message:
            '존재하지 않거나 이미 닫힌 방입니다. 친구가 방 화면을 열어둔 상태인지와 5자리 코드를 확인해 주세요.',
        });
      }, 4500);
    });
  }

  // --------------------------------------------------------------------------
  // 준비 완료 토글 & 설정 변경 & 이모티콘·채팅
  // --------------------------------------------------------------------------

  async toggleReady() {
    if (!this.state.code || !this.state.myRole) return;
    const nextReady = !this.state.myReady;
    this.state.myReady = nextReady;

    if (this.state[this.state.myRole]) {
      this.state[this.state.myRole].ready = nextReady;
    }

    await network.updatePresence({ ready: nextReady });
    network.send('room:ready', { ready: nextReady, role: this.state.myRole });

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
    network.send('room:ready', { ready: false, role: this.state.myRole });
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

    this._emit({ type: 'log', message: '방 설정을 변경하여 참가자들에게 반영했습니다.' });
  }

  sendEmote(emoji) {
    if (!this.state.code) return;
    network.send('room:emote', { emoji, name: this.state.myName, role: this.state.myRole }, { ordered: false });
    this._emit({ type: 'emote', role: this.state.myRole, emoji, name: this.state.myName });
  }

  sendChat(text) {
    const clean = String(text || '').trim().slice(0, 60);
    if (!this.state.code || !clean) return;
    network.send('room:chat', { text: clean, name: this.state.myName, role: this.state.myRole }, { ordered: false });
    this._emit({ type: 'chat', role: this.state.myRole, text: clean, name: this.state.myName });
  }

  canStartMatch() {
    if (this.state.myRole !== 'host') return false;
    const roles = getRolesForMaxPlayers(this.state.maxPlayers);
    return roles.every((r) => Boolean(this.state[r]?.online && this.state[r]?.ready));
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

  _cleanSlotForSnapshot(slot) {
    if (!slot) return null;
    return {
      playerId: slot.playerId,
      name: slot.name,
      ready: Boolean(slot.ready),
      online: Boolean(slot.online),
    };
  }

  _buildHostSnapshot() {
    const cap = normalizeMaxPlayers(this.state.maxPlayers);
    return {
      maxPlayers: cap,
      hostId: network.getPlayerId(),
      hostName: this.state.myName,
      hostReady: this.state.myReady,
      guestInfo: this._cleanSlotForSnapshot(this.state.guest),
      guest2Info: cap >= 3 ? this._cleanSlotForSnapshot(this.state.guest2) : null,
      guest3Info: cap >= 4 ? this._cleanSlotForSnapshot(this.state.guest3) : null,
      gameId: this.state.gameId,
      mode: this.state.mode,
      omokTimeoutRule: this.state.omokTimeoutRule,
      allrounderGames: [...this.state.allrounderGames],
    };
  }

  _onVisibilityRestore() {
    if (!this.state.code) return;
    if (this.state.myRole === 'host') {
      network.send('room:state_snapshot', this._buildHostSnapshot(), { ordered: false });
    } else {
      network.send('room:sync_request', { name: this.state.myName, role: this.state.myRole }, { ordered: false });
    }
    this._emit({ type: 'visibility_restore' });
  }

  // --------------------------------------------------------------------------
  // Presence 및 원격 이벤트 수신 처리 (2인 · 3인 · 4인 자동 치유)
  // --------------------------------------------------------------------------

  _onPresenceSync(participants) {
    if (this.pendingProbe) {
      this.pendingProbe.onPresence(participants);
      return;
    }

    if (!this.state.code) return;

    const myId = network.getPlayerId();
    const cap = normalizeMaxPlayers(this.state.maxPlayers);
    const activeRoles = getRolesForMaxPlayers(cap);
    const now = Date.now();

    // 역할별 Presence 그룹핑 (중복 역할 충돌 감지 포함)
    const byRole = { host: [], guest: [], guest2: [], guest3: [] };
    participants.forEach((p) => {
      if (p && byRole[p.role]) {
        byRole[p.role].push(p);
      }
    });

    // 호스트: 동일 슬롯(예: guest)에 2명이 동시에 들어온 예외 상황 자동 재배정
    if (this.state.myRole === 'host') {
      for (const r of activeRoles.slice(1)) {
        if (byRole[r].length > 1) {
          byRole[r].sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
          const extraList = byRole[r].slice(1);
          byRole[r] = [byRole[r][0]];
          extraList.forEach((extra) => {
            const freeSlot = activeRoles
              .slice(1)
              .find((cand) => byRole[cand].length === 0 && !this._isSlotActive(this.state[cand], now));
            if (freeSlot) {
              byRole[freeSlot].push({ ...extra, role: freeSlot });
              this.state[freeSlot] = {
                playerId: extra.playerId,
                name: extra.name,
                ready: Boolean(extra.ready),
                online: true,
                reservedUntil: now + SLOT_RESERVATION_MS,
              };
              network.send(
                'room:role_reassign',
                { targetId: extra.playerId, newRole: freeSlot, ...this._buildHostSnapshot() },
                { ordered: false }
              );
            }
          });
        }
      }
    }

    const prevOnline = {};
    activeRoles.forEach((r) => {
      prevOnline[r] = Boolean(this.state[r]?.online);
    });

    const newlyJoined = [];
    const lostRoles = [];

    activeRoles.forEach((r) => {
      const p = byRole[r][0] || null;
      if (p) {
        const isMe = p.playerId === myId;
        this.state[r] = {
          playerId: p.playerId,
          name: p.name,
          ready: isMe ? this.state.myReady : Boolean(p.ready),
          online: true,
          reservedUntil: 0,
        };
        if (!prevOnline[r] && !isMe) {
          this.knownOpponentIds.add(p.playerId);
          newlyJoined.push(r === 'host' ? `호스트 ${p.name}` : p.name);
        }
      } else if (this.state[r] && this.state.myRole !== r) {
        // 예약 유예 시간 내(reservedUntil)에는 오프라인으로 덮어쓰지 않음! (3인/4인 입장 레이스 완전 차단)
        if (this.state[r].reservedUntil && this.state[r].reservedUntil > now) {
          return;
        }
        this.state[r].online = false;
        if (prevOnline[r]) {
          lostRoles.push(r);
        }
      }
    });

    const anyOffline = activeRoles.some(
      (r) => this.state[r] && !this.state[r].online && r !== this.state.myRole
    );

    if (!anyOffline && this.reconnectTimer) {
      this._clearReconnectTimer();
    }

    if (newlyJoined.length > 0) {
      if (this.state.myRole === 'host') {
        network.send('room:state_snapshot', this._buildHostSnapshot(), { ordered: false });
      }
      this._emit({
        type: 'opponent_joined',
        message: `${newlyJoined.join(', ')} 님이 방에 입장했습니다!`,
      });
      return;
    }

    if (lostRoles.length > 0) {
      if (this.state.myRole !== 'host' && lostRoles.includes('host')) {
        this._startOpponentDisconnectTimer('호스트');
      } else if (this.state.myRole === 'host') {
        const lostLabels = lostRoles.map((r) => getRoleDisplayIndex(r)).join(', ');
        this._startOpponentDisconnectTimer(lostLabels);
      }
    }

    this._emit();
  }

  _onRemoteEvent(envelope) {
    const { type, role, payload } = envelope;
    const myId = network.getPlayerId();

    if (type === 'room:join_reply') {
      if (this.pendingProbe) {
        this.pendingProbe.onReply(payload);
      }
      return;
    }

    // 호스트가 동시 입장 충돌 시 게스트 역할을 자동 재배정
    if (type === 'room:role_reassign') {
      if (this.state.code && payload?.targetId === myId && payload?.newRole) {
        const prevRole = this.state.myRole;
        const newRole = payload.newRole;
        this.state.myRole = newRole;
        if (prevRole && prevRole !== newRole && this.state[prevRole]?.playerId === myId) {
          this.state[prevRole] = null;
        }
        this.state[newRole] = {
          playerId: myId,
          name: this.state.myName,
          ready: this.state.myReady,
          online: true,
        };
        network.trackSelf({
          role: newRole,
          name: this.state.myName,
          ready: this.state.myReady,
          maxPlayers: this.state.maxPlayers,
        });
        this._emit({
          type: 'log',
          message: `참가자 슬롯이 ${getRoleDisplayIndex(newRole)}로 자동 정렬되었습니다.`,
        });
      }
      return;
    }

    // 호스트가 신규 입장 프로브를 받으면 2/3/4인 정원 내 빈 슬롯을 무경합 배정
    if (type === 'room:join_probe') {
      if (this.state.code && this.state.myRole === 'host') {
        const requesterId = payload?.requesterId;
        const cap = normalizeMaxPlayers(this.state.maxPlayers);
        const guestRoles = getRolesForMaxPlayers(cap).slice(1);
        const now = Date.now();

        // 1) 이미 이 requesterId에게 배정된 슬롯이 있으면 멱등하게 재반환
        let assignedRole = this._findRoleByPlayerId(requesterId, cap);
        if (assignedRole === 'host') assignedRole = null;

        // 2) 아니면 현재 비어 있는 첫 번째 슬롯 탐색
        if (!assignedRole) {
          assignedRole =
            guestRoles.find((r) => !this._isSlotActive(this.state[r], now)) || null;
        }

        // 3) 동시 입장 레이스 방지를 위해 9초간 슬롯 예약 유지
        if (assignedRole && requesterId) {
          const prevReady =
            this.state[assignedRole]?.playerId === requesterId
              ? Boolean(this.state[assignedRole].ready)
              : false;
          this.state[assignedRole] = {
            playerId: requesterId,
            name: payload?.name || getRoleDisplayIndex(assignedRole),
            ready: prevReady,
            online: true,
            reservedUntil: now + SLOT_RESERVATION_MS,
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

        if (assignedRole) {
          this._emit();
        }
      }
      return;
    }

    if (!this.state.code) return;

    switch (type) {
      case 'room:ready': {
        const actorRole = payload?.role || role;
        const ready = Boolean(payload?.ready);
        if (actorRole && this.state[actorRole]) {
          this.state[actorRole].ready = ready;
        }
        const actor = this.state[actorRole]?.name || '상대방';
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
        if (payload?.maxPlayers) {
          this.state.maxPlayers = normalizeMaxPlayers(payload.maxPlayers);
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
        const cap = normalizeMaxPlayers(payload?.maxPlayers ?? this.state.maxPlayers);
        this.state.maxPlayers = cap;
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
        if (this.state.myRole !== 'guest') {
          this.state.guest = payload?.guestInfo ? { ...payload.guestInfo } : null;
        }
        if (cap >= 3 && this.state.myRole !== 'guest2') {
          this.state.guest2 = payload?.guest2Info ? { ...payload.guest2Info } : null;
        } else if (cap < 3) {
          this.state.guest2 = null;
        }
        if (cap >= 4 && this.state.myRole !== 'guest3') {
          this.state.guest3 = payload?.guest3Info ? { ...payload.guest3Info } : null;
        } else if (cap < 4) {
          this.state.guest3 = null;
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
            role: payload.role || role,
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
            role: payload.role || role,
            text: String(payload.text).slice(0, 60),
            name: payload.name || '플레이어',
          });
        }
        break;
      }

      case 'room:guest_left': {
        const leftRole = payload?.role || role;
        if (leftRole === 'guest' || leftRole === 'guest2' || leftRole === 'guest3') {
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
          ['guest', 'guest2', 'guest3'].forEach((r) => {
            if (this.state[r] && !this.state[r].online) {
              this.state[r] = null;
              if (r === 'guest') {
                network.updateRoomRecord(this.state.code, { guest_id: null, guest_name: null });
              }
            }
          });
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
