/**
 * 실시간 네트워크 통신 모듈
 * - 운영 모드: Supabase Realtime (Broadcast + Presence) 중심 + PostgreSQL rooms 테이블 보조
 *   (SQL 테이블이나 RLS가 아직 안 돼 있어도 Realtime Broadcast/Presence만으로 1대1 방이 동작하도록 보강)
 * - 미설정 테스트 모드: 같은 브라우저 두 탭에서 테스트 가능한 BroadcastChannel 폴백
 *
 * 공통 이벤트 메시지 규격:
 * { type, seq, ordered, senderId, role, ts, payload }
 */
import { CONFIG, validateSupabaseConfig } from '../config.js';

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
    this.configCheck = validateSupabaseConfig();
    this.hasSdk = Boolean(window.supabase && typeof window.supabase.createClient === 'function');
    this.mode = this.configCheck.ok && this.hasSdk ? 'supabase' : 'local';

    this.supabase = null;
    this.dbAvailable = this.mode === 'supabase';
    this.lastDbWarning = null;

    this.channel = null;
    this.localChannel = null;
    this.localPresenceMap = new Map();
    this.localHeartbeatTimer = null;

    this.roomCode = null;
    this.playerId = getOrCreatePlayerId();
    this.connId = null;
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
      onVisibilityRestore: () => {},
    };

    if (this.mode === 'supabase') {
      this.supabase = window.supabase.createClient(
        this.configCheck.url,
        this.configCheck.anonKey,
        {
          realtime: {
            params: {
              eventsPerSecond: 25,
            },
          },
        }
      );
    }

    this._bindMobileRecovery();
  }

  _bindMobileRecovery() {
    // 모바일에서 카톡으로 초대 링크를 보내고 브라우저로 돌아왔을 때 WebSocket/Presence 자동 복구
    const recover = () => {
      if (document.visibilityState === 'hidden') return;
      if (!this.roomCode || !this.presencePayload) return;

      this.updatePresence({}).catch(() => {});
      this.handlers.onVisibilityRestore();
    };

    document.addEventListener('visibilitychange', recover);
    window.addEventListener('online', recover);
  }

  getMode() {
    return this.mode;
  }

  getConfigCheck() {
    return this.configCheck;
  }

  getModeLabel() {
    if (this.mode === 'supabase') {
      return this.dbAvailable ? 'Supabase 실시간 + DB' : 'Supabase 실시간 연결';
    }
    return '로컬 2탭 테스트 모드';
  }

  getPlayerId() {
    return this.playerId;
  }

  setHandlers(handlers) {
    this.handlers = { ...this.handlers, ...handlers };
  }

  // --------------------------------------------------------------------------
  // 방 DB 관리 (보조 저장소: SQL/RLS 문제가 있어도 실시간 방은 멈추지 않음)
  // --------------------------------------------------------------------------

  async cleanupStaleRooms() {
    if (this.mode === 'supabase') {
      try {
        await this.supabase.rpc('cleanup_stale_rooms');
      } catch {
        // 정리 RPC 미설치 시 무시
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

  async createRoomRecord({ code, hostName, gameId, mode, maxPlayers = 2 }) {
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
      max_players: maxPlayers === 3 ? 3 : CONFIG.MAX_PLAYERS,
    };

    if (this.mode === 'supabase') {
      try {
        const { data, error } = await this.supabase
          .from('rooms')
          .insert(record)
          .select()
          .single();

        if (!error && data) {
          this.dbAvailable = true;
          this.lastDbWarning = null;
          return { record: data, persisted: true };
        }

        // 코드 중복(23505)만 재발급을 위해 throw
        if (error && error.code === '23505') {
          throw new Error('DUPLICATE_CODE');
        }

        // 테이블 미생성 / RLS 오류 등에서는 실시간 채널 전용 모드로 안전 폴백
        this.dbAvailable = false;
        this.lastDbWarning = this._friendlyError(error);
        console.warn('[DUEL ARENA] rooms 테이블 저장 건너뜀 (실시간 모드로 계속 진행):', error?.message);
        return { record, persisted: false, warning: this.lastDbWarning };
      } catch (err) {
        if (err.message === 'DUPLICATE_CODE') throw err;
        this.dbAvailable = false;
        this.lastDbWarning = this._friendlyError(err);
        return { record, persisted: false, warning: this.lastDbWarning };
      }
    }

    const rooms = this._readLocalRooms();
    if (rooms[code]) {
      throw new Error('DUPLICATE_CODE');
    }
    const nowIso = new Date().toISOString();
    rooms[code] = { ...record, created_at: nowIso, updated_at: nowIso };
    this._writeLocalRooms(rooms);
    return { record: rooms[code], persisted: true };
  }

  async getRoomRecord(code) {
    if (this.mode === 'supabase') {
      try {
        const { data, error } = await this.supabase
          .from('rooms')
          .select('*')
          .eq('code', code)
          .maybeSingle();

        if (error) {
          this.dbAvailable = false;
          this.lastDbWarning = this._friendlyError(error);
          return null;
        }
        this.dbAvailable = true;
        return data;
      } catch {
        this.dbAvailable = false;
        return null;
      }
    }

    const rooms = this._readLocalRooms();
    return rooms[code] || null;
  }

  async updateRoomRecord(code, patch) {
    if (this.mode === 'supabase') {
      if (!this.dbAvailable) return;
      try {
        await this.supabase.from('rooms').update(patch).eq('code', code);
      } catch {
        // 보조 DB 갱신 실패는 실시간 진행을 막지 않음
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

  async connectRoomChannel({ code, role, name, ready = false, maxPlayers = 2, trackImmediately = true }) {
    await this.disconnectRoomChannel();

    this.roomCode = code;
    this.connId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    this.role = role;
    this.outSeq = 0;
    this.lastSeqBySender.clear();
    this.presencePayload = trackImmediately
      ? {
          playerId: this.playerId,
          role,
          name,
          ready,
          maxPlayers,
          joinedAt: Date.now(),
        }
      : null;

    if (this.mode === 'supabase') {
      await this._connectSupabaseChannel(code, trackImmediately);
    } else {
      this._connectLocalChannel(code, trackImmediately);
    }

    this._startPingLoop();
  }

  getCurrentPresenceParticipants() {
    if (this.mode === 'supabase' && this.channel) {
      return this._extractSupabaseParticipants(this.channel.presenceState());
    }
    if (this.mode === 'local') {
      return Array.from(this.localPresenceMap.values());
    }
    return [];
  }

  async trackSelf({ role, name, ready = false, maxPlayers = 2 }) {
    this.role = role;
    this.presencePayload = {
      playerId: this.playerId,
      role,
      name,
      ready,
      maxPlayers,
      joinedAt: Date.now(),
    };
    await this.updatePresence({});
  }

  async updatePresence(patch) {
    if (!this.presencePayload) return;
    this.presencePayload = { ...this.presencePayload, ...patch };

    if (this.mode === 'supabase' && this.channel) {
      try {
        await this.channel.track(this.presencePayload);
      } catch {
        // 재연결 직전 track 오류는 다음 sync 시 복구
      }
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
      connId: this.connId,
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
  // 빠른 매칭 대기열 (Supabase Realtime Presence / 로컬 BroadcastChannel)
  // --------------------------------------------------------------------------

  startQuickMatch({ name, maxPlayers = 2, onMatchHost, onMatchGuest, onQueueUpdate, onError }) {
    this.stopQuickMatch();

    const targetCount = maxPlayers === 3 ? 3 : 2;
    const myId = this.playerId;
    const myJoinedAt = Date.now();
    let matched = false;

    const checkGroup = (entries, broadcastMatch) => {
      if (matched || entries.length < targetCount) {
        if (onQueueUpdate) onQueueUpdate(entries.length, targetCount);
        return;
      }
      const sorted = [...entries].sort((a, b) => {
        if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
        return String(a.playerId).localeCompare(String(b.playerId));
      });

      const group = sorted.slice(0, targetCount);
      const leader = group[0];
      const followers = group.slice(1);

      if (leader.playerId === myId && followers.every((f) => f.playerId !== myId)) {
        matched = true;
        onMatchHost(followers, (roomCode) => {
          broadcastMatch({
            hostId: myId,
            targetIds: followers.map((f) => f.playerId),
            roomCode,
            maxPlayers: targetCount,
          });
          this.stopQuickMatch();
        });
      }
    };

    const handleMatchedPayload = (payload) => {
      if (matched || !payload || !payload.roomCode) return;
      const targets = Array.isArray(payload.targetIds)
        ? payload.targetIds
        : payload.targetId
          ? [payload.targetId]
          : [];
      const myIdx = targets.indexOf(myId);
      if (myIdx !== -1) {
        matched = true;
        this.stopQuickMatch();
        onMatchGuest(payload.roomCode, myIdx);
      }
    };

    if (this.mode === 'supabase' && this.supabase) {
      const ch = this.supabase.channel(`arena:quickmatch:${targetCount}p`, {
        config: {
          broadcast: { self: false, ack: false },
          presence: { key: myId },
        },
      });

      this._qmChannel = ch;

      ch.on('broadcast', { event: 'qm_matched' }, ({ payload }) => {
        handleMatchedPayload(payload);
      });

      ch.on('presence', { event: 'sync' }, () => {
        const entries = this._extractSupabaseParticipants(ch.presenceState());
        checkGroup(entries, (msg) => {
          ch.send({ type: 'broadcast', event: 'qm_matched', payload: msg });
        });
      });

      ch.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await ch.track({ playerId: myId, name, joinedAt: myJoinedAt });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          this.stopQuickMatch();
          if (onError) onError(new Error('빠른 매칭 대기열 연결에 실패했습니다.'));
        }
      });
      return;
    }

    // 로컬 탭 테스트 모드
    const bc = new BroadcastChannel(`duel_arena_quickmatch_${targetCount}p`);
    this._qmLocalChannel = bc;
    const peers = new Map();
    peers.set(myId, { playerId: myId, name, joinedAt: myJoinedAt });

    bc.onmessage = (e) => {
      const msg = e.data;
      if (!msg || matched) return;
      if (msg.kind === 'qm_hello') {
        peers.set(msg.state.playerId, msg.state);
        bc.postMessage({ kind: 'qm_ack', state: { playerId: myId, name, joinedAt: myJoinedAt } });
        checkGroup(Array.from(peers.values()), (m) => bc.postMessage({ kind: 'qm_matched', payload: m }));
      } else if (msg.kind === 'qm_ack') {
        peers.set(msg.state.playerId, msg.state);
        checkGroup(Array.from(peers.values()), (m) => bc.postMessage({ kind: 'qm_matched', payload: m }));
      } else if (msg.kind === 'qm_matched') {
        handleMatchedPayload(msg.payload);
      }
    };

    bc.postMessage({ kind: 'qm_hello', state: { playerId: myId, name, joinedAt: myJoinedAt } });
  }

  stopQuickMatch() {
    if (this._qmChannel && this.supabase) {
      this._qmChannel.untrack().catch(() => {});
      this.supabase.removeChannel(this._qmChannel).catch(() => {});
      this._qmChannel = null;
    }
    if (this._qmLocalChannel) {
      this._qmLocalChannel.close();
      this._qmLocalChannel = null;
    }
  }

  // --------------------------------------------------------------------------
  // 1클릭 연결 상태 자가 진단 (GitHub Pages 배포 점검용)
  // --------------------------------------------------------------------------

  async runDiagnostics() {
    const items = [];
    const cfg = validateSupabaseConfig();

    items.push({
      label: '1. Supabase 키 설정 (js/config.js)',
      ok: cfg.ok,
      detail: cfg.ok ? `설정 완료 (${cfg.url})` : cfg.message,
    });

    items.push({
      label: '2. Supabase 라이브러리 로드',
      ok: this.hasSdk,
      detail: this.hasSdk
        ? '정상 로드됨'
        : 'CDN 스크립트를 불러오지 못했습니다. 네트워크/방화벽을 확인해 주세요.',
    });

    if (!cfg.ok || !this.hasSdk || !this.supabase) {
      items.push({
        label: '3. 실시간 서버 연결 (Realtime)',
        ok: false,
        detail: 'js/config.js에 Supabase URL과 anon 키를 먼저 입력해야 다른 기기와 연결됩니다.',
      });
      return items;
    }

    // 3. Realtime WebSocket 실제 접속 테스트
    const startMs = Date.now();
    const realtimeResult = await new Promise((resolve) => {
      const testName = `diag:${this.playerId.slice(0, 8)}:${Date.now()}`;
      const ch = this.supabase.channel(testName);
      let done = false;

      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        this.supabase.removeChannel(ch).catch(() => {});
        resolve({
          ok: false,
          detail: '실시간 서버 응답 시간 초과 (6초). Supabase 프로젝트가 일시 중지(Paused) 상태인지 확인해 주세요.',
        });
      }, 6000);

      ch.subscribe((status) => {
        if (done) return;
        if (status === 'SUBSCRIBED') {
          done = true;
          clearTimeout(timer);
          const elapsed = Date.now() - startMs;
          this.supabase.removeChannel(ch).catch(() => {});
          resolve({ ok: true, detail: `연결 성공 (${elapsed}ms)` });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          done = true;
          clearTimeout(timer);
          this.supabase.removeChannel(ch).catch(() => {});
          resolve({
            ok: false,
            detail: `연결 실패 (${status}). Project URL과 anon 키가 같은 프로젝트의 값인지 확인해 주세요.`,
          });
        }
      });
    });

    items.push({
      label: '3. 실시간 서버 연결 (Realtime)',
      ok: realtimeResult.ok,
      detail: realtimeResult.detail,
    });

    // 4. rooms 테이블 확인
    try {
      const { error } = await this.supabase.from('rooms').select('code').limit(1);
      if (error) {
        items.push({
          label: '4. 방 DB 테이블 (rooms)',
          ok: false,
          detail: `${this._friendlyError(error)} (단, 3번이 성공이면 실시간 방 기능은 동작합니다)`,
        });
      } else {
        items.push({
          label: '4. 방 DB 테이블 (rooms)',
          ok: true,
          detail: '정상 조회됨',
        });
      }
    } catch (err) {
      items.push({
        label: '4. 방 DB 테이블 (rooms)',
        ok: false,
        detail: this._friendlyError(err),
      });
    }

    return items;
  }

  // --------------------------------------------------------------------------
  // 내부 구현: Supabase Realtime
  // --------------------------------------------------------------------------

  _extractSupabaseParticipants(rawState) {
    const participants = [];
    Object.values(rawState || {}).forEach((entries) => {
      if (Array.isArray(entries) && entries.length > 0) {
        participants.push(entries[entries.length - 1]);
      }
    });
    return participants;
  }

  _connectSupabaseChannel(code, trackImmediately) {
    return new Promise((resolve, reject) => {
      let settled = false;

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(
            new Error(
              'Supabase 실시간 서버 연결 시간이 초과되었습니다. 프로젝트 상태와 URL/키를 확인해 주세요.'
            )
          );
        }
      }, 8000);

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
        const participants = this._extractSupabaseParticipants(channel.presenceState());
        this.handlers.onPresenceSync(participants);
      });

      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          try {
            if (trackImmediately && this.presencePayload) {
              await channel.track(this.presencePayload);
            }
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              resolve();
            }
          } catch (err) {
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              reject(err);
            }
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          const err = new Error('실시간 서버 연결에 실패했습니다. 네트워크 상태와 Supabase 키를 확인해 주세요.');
          this.handlers.onConnectionError(err);
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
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

  _connectLocalChannel(code, trackImmediately) {
    const bc = new BroadcastChannel(`duel_arena_room_${code}`);
    this.localChannel = bc;
    this.localPresenceMap.clear();

    if (trackImmediately && this.presencePayload) {
      this.localPresenceMap.set(this.playerId, {
        ...this.presencePayload,
        lastSeen: Date.now(),
      });
    }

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
        if (this.presencePayload) {
          bc.postMessage({
            kind: 'presence:upsert',
            state: this.presencePayload,
          });
        }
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

    if (trackImmediately && this.presencePayload) {
      bc.postMessage({
        kind: 'presence:hello',
        state: this.presencePayload,
      });
      this._emitLocalPresence();
    } else {
      bc.postMessage({ kind: 'presence:hello', state: null });
    }

    this.localHeartbeatTimer = setInterval(() => {
      if (!this.localChannel) return;
      if (this.presencePayload) {
        this.localPresenceMap.set(this.playerId, {
          ...this.presencePayload,
          lastSeen: Date.now(),
        });
        this.localChannel.postMessage({
          kind: 'presence:upsert',
          state: this.presencePayload,
        });
      }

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

    if (envelope.ordered !== false && typeof envelope.seq === 'number') {
      const senderKey = `${envelope.senderId}:${envelope.connId || 'default'}`;
      const prevSeq = this.lastSeqBySender.get(senderKey) || 0;
      if (envelope.seq <= prevSeq) {
        return;
      }
      this.lastSeqBySender.set(senderKey, envelope.seq);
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
    if (msg.includes('relation "public.rooms" does not exist') || msg.includes('Could not find the table')) {
      return 'Supabase에 rooms 테이블이 아직 생성되지 않았습니다.';
    }
    if (msg.includes('row-level security')) {
      return 'Supabase RLS 정책에 의해 DB 쓰기가 차단되었습니다.';
    }
    return msg || '네트워크 오류가 발생했습니다.';
  }
}

export const network = new NetworkManager();
