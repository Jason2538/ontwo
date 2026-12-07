/**
 * 실시간 네트워크 통신 모듈
 * - 운영 모드: Supabase (PostgreSQL rooms 테이블 + Realtime Broadcast & Presence)
 * - 미설정 테스트 모드: 같은 브라우저 두 탭에서 즉시 테스트 가능한 BroadcastChannel 폴백
 *
 * 공통 이벤트 메시지 규격:
 * { type, seq, senderId, role, ts, payload }
 */
import { CONFIG, isSupabaseConfigured } from '../config.js';

const LOCAL_ROOMS_STORAGE_KEY = 'duel_arena_local_rooms_v1';
const PLAYER_ID_KEY = 'duel_arena_player_id';

export function getOrCreatePlayerId() {
  let id = sessionStorage.getItem(PLAYER_ID_KEY);
  if (!id) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      id = window.crypto.randomUUID();
    } else {
      id = `p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    sessionStorage.setItem(PLAYER_ID_KEY, id);
  }
  return id;
}

class NetworkManager {
  constructor() {
    this.mode = isSupabaseConfigured() && window.supabase ? 'supabase' : 'local';
    this.supabase = null;
    this.channel = null;
    this.localChannel = null;
    this.localPresenceMap = new Map();
    this.localHeartbeatTimer = null;

    this.roomCode = null;
    this.playerId = getOrCreatePlayerId();
    this.role = null;
    this.presencePayload = null;

    // 이벤트 중복 및 순서 꼬임 방지용 시퀀스 카운터
    this.outSeq = 0;
    this.lastSeqBySender = new Map();

    // 핑 측정용 타이머
    this.pingTimer = null;
    this.pingMs = null;

    // 외부 콜백
    this.handlers = {
      onEvent: () => {},
      onPresenceSync: () => {},
      onPing: () => {},
      onConnectionError: () => {},
    };

    if (this.mode === 'supabase') {
      this.supabase = window.supabase.createClient(
        CONFIG.SUPABASE_URL,
        CONFIG.SUPABASE_ANON_KEY,
        {
          realtime: {
            params: {
              eventsPerSecond: 25,
            },
          },
        }
      );
    }
  }

  getMode() {
    return this.mode;
  }

  getModeLabel() {
    return this.mode === 'supabase'
      ? 'Supabase 실시간 연결'
      : '로컬 2탭 테스트 모드';
  }

  getPlayerId() {
    return this.playerId;
  }

  setHandlers(handlers) {
    this.handlers = { ...this.handlers, ...handlers };
  }

  // --------------------------------------------------------------------------
  // 방 DB 관리 (Supabase rooms 테이블 / 미설정 시 localStorage)
  // --------------------------------------------------------------------------

  async cleanupStaleRooms() {
    if (this.mode === 'supabase') {
      try {
        await this.supabase.rpc('cleanup_stale_rooms');
      } catch {
        // 정리 RPC 실패는 치명적이지 않으므로 조용히 넘어갑니다.
      }
      return;
    }

    const rooms = this._readLocalRooms();
    const now = Date.now();
    let changed = false;
    Object.keys(rooms).forEach((code) => {
      const r = rooms[code];
      const age = now - new Date(r.updated_at).getTime();
      if (
        (r.status === 'waiting' && !r.guest_id && age > CONFIG.STALE_ROOM_MS) ||
        age > 3 * 60 * 60_000
      ) {
        delete rooms[code];
        changed = true;
      }
    });
    if (changed) this._writeLocalRooms(rooms);
  }

  async createRoomRecord({ code, hostName, gameId, mode }) {
    await this.cleanupStaleRooms();

    const record = {
      code,
      host_id: this.playerId,
      host_name: hostName,
      guest_id: null,
      guest_name: null,
      status: 'waiting',
      game_id: gameId,
      mode,
      max_players: CONFIG.MAX_PLAYERS,
    };

    if (this.mode === 'supabase') {
      const { data, error } = await this.supabase
        .from('rooms')
        .insert(record)
        .select()
        .single();
      if (error) throw new Error(this._friendlyError(error));
      return data;
    }

    const rooms = this._readLocalRooms();
    if (rooms[code]) {
      throw new Error('중복된 방 코드입니다. 다시 시도해 주세요.');
    }
    const nowIso = new Date().toISOString();
    rooms[code] = { ...record, created_at: nowIso, updated_at: nowIso };
    this._writeLocalRooms(rooms);
    return rooms[code];
  }

  async getRoomRecord(code) {
    if (this.mode === 'supabase') {
      const { data, error } = await this.supabase
        .from('rooms')
        .select('*')
        .eq('code', code)
        .maybeSingle();
      if (error) throw new Error(this._friendlyError(error));
      return data;
    }

    const rooms = this._readLocalRooms();
    return rooms[code] || null;
  }

  async claimGuestSlot(code, guestName) {
    if (this.mode === 'supabase') {
      const { data, error } = await this.supabase
        .from('rooms')
        .update({
          guest_id: this.playerId,
          guest_name: guestName,
        })
        .eq('code', code)
        .is('guest_id', null)
        .eq('status', 'waiting')
        .select()
        .maybeSingle();

      if (error) throw new Error(this._friendlyError(error));
      return data;
    }

    const rooms = this._readLocalRooms();
    const room = rooms[code];
    if (!room || room.status !== 'waiting' || room.guest_id) return null;
    room.guest_id = this.playerId;
    room.guest_name = guestName;
    room.updated_at = new Date().toISOString();
    this._writeLocalRooms(rooms);
    return room;
  }

  async updateRoomRecord(code, patch) {
    if (this.mode === 'supabase') {
      const { error } = await this.supabase
        .from('rooms')
        .update(patch)
        .eq('code', code);
      if (error) {
        console.warn('방 정보 갱신 경고:', error.message);
      }
      return;
    }

    const rooms = this._readLocalRooms();
    if (!rooms[code]) return;
    rooms[code] = {
      ...rooms[code],
      ...patch,
      updated_at: new Date().toISOString(),
    };
    this._writeLocalRooms(rooms);
  }

  // --------------------------------------------------------------------------
  // 실시간 채널 연결 (Broadcast + Presence)
  // --------------------------------------------------------------------------

  async connectRoomChannel({ code, role, name, ready = false }) {
    await this.disconnectRoomChannel();

    this.roomCode = code;
    this.role = role;
    this.outSeq = 0;
    this.lastSeqBySender.clear();
    this.presencePayload = {
      playerId: this.playerId,
      role,
      name,
      ready,
      joinedAt: Date.now(),
    };

    if (this.mode === 'supabase') {
      await this._connectSupabaseChannel(code);
    } else {
      this._connectLocalChannel(code);
    }

    this._startPingLoop();
  }

  async updatePresence(patch) {
    if (!this.presencePayload) return;
    this.presencePayload = { ...this.presencePayload, ...patch };

    if (this.mode === 'supabase' && this.channel) {
      await this.channel.track(this.presencePayload);
    } else if (this.mode === 'local' && this.localChannel) {
      this.localPresenceMap.set(this.playerId, {
        ...this.presencePayload,
        lastSeen: Date.now(),
      });
      this._emitLocalPresence();
      this.localChannel.postMessage({
        kind: 'presence:upsert',
        state: this.presencePayload,
      });
    }
  }

  send(type, payload = {}, { ordered = true } = {}) {
    if (!this.roomCode) return;

    this.outSeq += 1;
    const envelope = {
      type,
      seq: this.outSeq,
      ordered,
      senderId: this.playerId,
      role: this.role,
      ts: Date.now(),
      payload,
    };

    if (this.mode === 'supabase' && this.channel) {
      this.channel.send({
        type: 'broadcast',
        event: 'arena_event',
        payload: envelope,
      });
    } else if (this.mode === 'local' && this.localChannel) {
      this.localChannel.postMessage({
        kind: 'broadcast',
        envelope,
      });
    }
  }

  async disconnectRoomChannel() {
    this._stopPingLoop();
    this.roomCode = null;
    this.role = null;
    this.presencePayload = null;
    this.lastSeqBySender.clear();

    if (this.channel && this.supabase) {
      try {
        await this.channel.untrack();
        await this.supabase.removeChannel(this.channel);
      } catch {
        // 종료 시 에러 무시
      }
      this.channel = null;
    }

    if (this.localHeartbeatTimer) {
      clearInterval(this.localHeartbeatTimer);
      this.localHeartbeatTimer = null;
    }

    if (this.localChannel) {
      try {
        this.localChannel.postMessage({
          kind: 'presence:leave',
          playerId: this.playerId,
        });
        this.localChannel.close();
      } catch {
        // 종료 시 에러 무시
      }
      this.localChannel = null;
    }
    this.localPresenceMap.clear();
  }

  // --------------------------------------------------------------------------
  // 내부 구현: Supabase Realtime
  // --------------------------------------------------------------------------

  _connectSupabaseChannel(code) {
    return new Promise((resolve, reject) => {
      let settled = false;

      const channel = this.supabase.channel(`room:${code}`, {
        config: {
          broadcast: { self: false, ack: false },
          presence: { key: this.playerId },
        },
      });

      channel.on('broadcast', { event: 'arena_event' }, ({ payload }) => {
        this._handleIncomingEnvelope(payload);
      });

      channel.on('presence', { event: 'sync' }, () => {
        const rawState = channel.presenceState();
        const participants = [];
        Object.values(rawState).forEach((entries) => {
          if (Array.isArray(entries) && entries.length > 0) {
            participants.push(entries[entries.length - 1]);
          }
        });
        this.handlers.onPresenceSync(participants);
      });

      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          try {
            await channel.track(this.presencePayload);
            if (!settled) {
              settled = true;
              resolve();
            }
          } catch (err) {
            if (!settled) {
              settled = true;
              reject(err);
            }
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          const err = new Error('실시간 서버 연결에 실패했습니다. 네트워크 상태를 확인해 주세요.');
          this.handlers.onConnectionError(err);
          if (!settled) {
            settled = true;
            reject(err);
          }
        }
      });

      this.channel = channel;
    });
  }

  // --------------------------------------------------------------------------
  // 내부 구현: 로컬 2탭 테스트용 BroadcastChannel
  // --------------------------------------------------------------------------

  _connectLocalChannel(code) {
    const bc = new BroadcastChannel(`duel_arena_room_${code}`);
    this.localChannel = bc;
    this.localPresenceMap.clear();
    this.localPresenceMap.set(this.playerId, {
      ...this.presencePayload,
      lastSeen: Date.now(),
    });

    bc.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.kind === 'broadcast') {
        this._handleIncomingEnvelope(msg.envelope);
      } else if (msg.kind === 'presence:hello') {
        if (msg.state && msg.state.playerId) {
          this.localPresenceMap.set(msg.state.playerId, {
            ...msg.state,
            lastSeen: Date.now(),
          });
          this._emitLocalPresence();
        }
        // 새로 온 상대에게 내 현재 상태도 즉시 회신
        bc.postMessage({
          kind: 'presence:upsert',
          state: this.presencePayload,
        });
      } else if (msg.kind === 'presence:upsert') {
        if (msg.state && msg.state.playerId) {
          this.localPresenceMap.set(msg.state.playerId, {
            ...msg.state,
            lastSeen: Date.now(),
          });
          this._emitLocalPresence();
        }
      } else if (msg.kind === 'presence:leave') {
        if (msg.playerId) {
          this.localPresenceMap.delete(msg.playerId);
          this._emitLocalPresence();
        }
      }
    };

    bc.postMessage({
      kind: 'presence:hello',
      state: this.presencePayload,
    });
    this._emitLocalPresence();

    // 탭 강제 종료 감지용 하트비트
    this.localHeartbeatTimer = setInterval(() => {
      if (!this.presencePayload || !this.localChannel) return;
      this.localPresenceMap.set(this.playerId, {
        ...this.presencePayload,
        lastSeen: Date.now(),
      });
      this.localChannel.postMessage({
        kind: 'presence:upsert',
        state: this.presencePayload,
      });

      const now = Date.now();
      let removed = false;
      for (const [pid, info] of this.localPresenceMap.entries()) {
        if (pid !== this.playerId && now - info.lastSeen > 6000) {
          this.localPresenceMap.delete(pid);
          removed = true;
        }
      }
      if (removed) this._emitLocalPresence();
    }, 2000);
  }

  _emitLocalPresence() {
    const participants = Array.from(this.localPresenceMap.values());
    this.handlers.onPresenceSync(participants);
  }

  // --------------------------------------------------------------------------
  // 공통 이벤트 검증 (seq 중복·역순 방지 + Ping/Pong 측정)
  // --------------------------------------------------------------------------

  _handleIncomingEnvelope(envelope) {
    if (!envelope || !envelope.type || envelope.senderId === this.playerId) {
      return;
    }

    // 내부 핑 측정 이벤트
    if (envelope.type === 'net:ping') {
      this.send('net:pong', { sentAt: envelope.payload?.sentAt }, { ordered: false });
      return;
    }

    if (envelope.type === 'net:pong') {
      const sentAt = envelope.payload?.sentAt;
      if (typeof sentAt === 'number') {
        const rtt = Math.max(1, Math.round(Date.now() - sentAt));
        this.pingMs = rtt;
        this.handlers.onPing(rtt);
      }
      return;
    }

    // 순서 보장이 필요한 이벤트는 seq 중복/역순 차단
    if (envelope.ordered !== false && typeof envelope.seq === 'number') {
      const prevSeq = this.lastSeqBySender.get(envelope.senderId) || 0;
      if (envelope.seq <= prevSeq) {
        return;
      }
      this.lastSeqBySender.set(envelope.senderId, envelope.seq);
    }

    this.handlers.onEvent(envelope);
  }

  _startPingLoop() {
    this._stopPingLoop();
    this.pingTimer = setInterval(() => {
      if (!this.roomCode) return;
      this.send('net:ping', { sentAt: Date.now() }, { ordered: false });
    }, CONFIG.PING_INTERVAL_MS);
  }

  _stopPingLoop() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.pingMs = null;
  }

  // --------------------------------------------------------------------------
  // 로컬 저장소 헬퍼 & 친절한 에러 메시지 변환
  // --------------------------------------------------------------------------

  _readLocalRooms() {
    try {
      const raw = localStorage.getItem(LOCAL_ROOMS_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  _writeLocalRooms(rooms) {
    try {
      localStorage.setItem(LOCAL_ROOMS_STORAGE_KEY, JSON.stringify(rooms));
    } catch {
      // 스토리지 오류 무시
    }
  }

  _friendlyError(error) {
    const msg = String(error?.message || error || '');
    if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
      return 'Supabase 서버에 연결할 수 없습니다. SUPABASE_URL과 인터넷 연결을 확인해 주세요.';
    }
    if (msg.includes('relation "public.rooms" does not exist')) {
      return 'Supabase에 rooms 테이블이 없습니다. 1단계 SQL을 SQL Editor에서 실행해 주세요.';
    }
    if (msg.includes('row-level security')) {
      return 'Supabase RLS 정책에 의해 차단되었습니다. schema.sql의 정책을 다시 실행해 주세요.';
    }
    return msg || '네트워크 오류가 발생했습니다.';
  }
}

export const network = new NetworkManager();
