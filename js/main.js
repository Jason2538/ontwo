/**
 * DUEL ARENA 메인 진입점 (1단계: 닉네임, 방 생성/입장, 링크 공유, 준비 완료 동기화)
 */
import { matchController } from './core/match.js';
import { network } from './core/network.js';
import { roomManager } from './core/room.js';
import {
  buildInviteUrl,
  getRoomCodeFromUrl,
  setRoomCodeInUrl,
  showView,
} from './core/router.js';
import { sound } from './core/sound.js';
import {
  appendRoomLog,
  clearRoomLog,
  closeModal,
  openModal,
  renderGameCatalog,
  showToast,
  updatePingIndicator,
} from './core/ui.js';
import './games/index.js';
import { getGameById, getGames } from './games/registry.js';

const NICKNAME_STORAGE_KEY = 'duel_arena_nickname';
const RANDOM_ADJECTIVES = ['번개', '네온', '질풍', '전설의', '무적', '반짝', '쾌속', '은하'];
const RANDOM_NOUNS = ['여우', '호랑이', '오목왕', '펭귄', '로봇', '매', '기사', '냥이'];

// DOM 참조
const dom = {
  brandLink: document.getElementById('brand-link'),
  navLinks: Array.from(document.querySelectorAll('.nav-link')),
  btnSoundToggle: document.getElementById('btn-sound-toggle'),
  soundIcon: document.getElementById('sound-icon'),
  soundLabel: document.getElementById('sound-label'),
  connectionNotice: document.getElementById('connection-notice'),

  inputNickname: document.getElementById('input-nickname'),
  btnRandomNick: document.getElementById('btn-random-nick'),
  btnCreateRoom: document.getElementById('btn-create-room'),
  formJoinRoom: document.getElementById('form-join-room'),
  inputRoomCode: document.getElementById('input-room-code'),
  btnJoinRoom: document.getElementById('btn-join-room'),
  btnQuickMatch: document.getElementById('btn-quick-match'),

  filterBtns: Array.from(document.querySelectorAll('.filter-btn')),

  // 방 화면 요소
  btnLeaveRoom: document.getElementById('btn-leave-room'),
  roomCodeDisplay: document.getElementById('room-code-display'),
  btnCopyCode: document.getElementById('btn-copy-code'),
  btnCopyLink: document.getElementById('btn-copy-link'),

  slotHost: document.getElementById('slot-host'),
  hostPresenceText: document.getElementById('host-presence-text'),
  hostAvatar: document.getElementById('host-avatar'),
  hostName: document.getElementById('host-name'),
  hostReadyState: document.getElementById('host-ready-state'),

  slotGuest: document.getElementById('slot-guest'),
  guestPresenceText: document.getElementById('guest-presence-text'),
  guestAvatar: document.getElementById('guest-avatar'),
  guestName: document.getElementById('guest-name'),
  guestReadyState: document.getElementById('guest-ready-state'),

  roomStatusTitle: document.getElementById('room-heading'),
  roomStatusDesc: document.getElementById('room-status-desc'),
  btnToggleReady: document.getElementById('btn-toggle-ready'),
  btnStartMatch: document.getElementById('btn-start-match'),

  settingsLockNote: document.getElementById('settings-lock-note'),
  selectMode: document.getElementById('select-mode'),
  selectGame: document.getElementById('select-game'),
  omokRuleGroup: document.getElementById('omok-rule-group'),
  selectOmokTimeout: document.getElementById('select-omok-timeout'),
  selectedGamePreview: document.getElementById('selected-game-preview'),
  transportModeLabel: document.getElementById('transport-mode-label'),
};

let activeFilter = 'all';
let isBusy = false;

// ============================================================================
// 초기화
// ============================================================================

function init() {
  initSoundUI();
  initConnectionNotice();
  initNickname();
  initCatalog();
  initGameSelect();
  bindEvents();
  handleInviteQueryParam();
}

function initSoundUI() {
  const muted = sound.isMuted();
  dom.soundIcon.textContent = muted ? '🔇' : '🔊';
  dom.soundLabel.textContent = muted ? '음소거' : '사운드';
}

function initConnectionNotice() {
  const cfg = network.getConfigCheck();
  dom.connectionNotice.innerHTML = '';

  const textWrap = document.createElement('div');
  const titleStrong = document.createElement('strong');

  if (network.getMode() === 'supabase') {
    // 정상 설정 상태에서는 배너를 숨기되, 초대 링크 진입 시에만 깔끔하게 유지
    dom.connectionNotice.hidden = true;
    return;
  }

  dom.connectionNotice.hidden = false;

  if (cfg.code === 'NOT_CONFIGURED') {
    titleStrong.textContent = '로컬 2탭 테스트 모드 (친구 기기와 연결 불가)';
    textWrap.append(
      titleStrong,
      document.createTextNode(
        ' · 현재 js/config.js에 Supabase 주소와 anon 키가 비어 있어 같은 브라우저 탭끼리만 연결됩니다. GitHub Pages에서 친구와 붙으려면 js/config.js를 수정해 다시 올려주세요.'
      )
    );
  } else {
    titleStrong.textContent = 'Supabase 설정 오류';
    textWrap.append(titleStrong, document.createTextNode(` · ${cfg.message}`));
  }

  const diagBtn = document.createElement('button');
  diagBtn.type = 'button';
  diagBtn.className = 'btn-secondary btn-sm';
  diagBtn.textContent = '연결 상태 진단';
  diagBtn.addEventListener('click', () => runConnectionDiagnostics());

  dom.connectionNotice.append(textWrap, diagBtn);
}

async function runConnectionDiagnostics() {
  sound.playClick();
  openModal({
    title: '실시간 연결 상태 진단 중...',
    bodyElements: ['Supabase 설정과 실시간 서버(Realtime) 접속을 확인하고 있습니다.'],
    actions: [{ label: '닫기', variant: 'secondary', onClick: closeModal }],
  });

  const results = await network.runDiagnostics();
  const list = document.createElement('div');
  list.style.display = 'flex';
  list.style.flexDirection = 'column';
  list.style.gap = '10px';

  results.forEach((item) => {
    const row = document.createElement('div');
    row.style.padding = '10px 12px';
    row.style.borderRadius = '10px';
    row.style.background = 'var(--bg-input)';
    row.style.border = `1px solid ${item.ok ? 'rgba(52, 211, 153, 0.4)' : 'rgba(251, 113, 133, 0.45)'}`;

    const head = document.createElement('div');
    head.style.fontWeight = '700';
    head.style.color = item.ok ? 'var(--accent-emerald)' : 'var(--accent-coral)';
    head.textContent = `${item.ok ? '✓' : '✕'} ${item.label}`;

    const desc = document.createElement('div');
    desc.style.fontSize = '0.86rem';
    desc.style.marginTop = '4px';
    desc.style.color = 'var(--text-secondary)';
    desc.textContent = item.detail;

    row.append(head, desc);
    list.appendChild(row);
  });

  openModal({
    title: '연결 상태 진단 결과',
    bodyElements: [list],
    actions: [{ label: '확인', variant: 'primary', onClick: closeModal }],
  });
}

function initNickname() {
  const saved = localStorage.getItem(NICKNAME_STORAGE_KEY);
  dom.inputNickname.value = saved || generateRandomNickname();
}

function generateRandomNickname() {
  const adj = RANDOM_ADJECTIVES[Math.floor(Math.random() * RANDOM_ADJECTIVES.length)];
  const noun = RANDOM_NOUNS[Math.floor(Math.random() * RANDOM_NOUNS.length)];
  const num = Math.floor(10 + Math.random() * 89);
  return `${adj}${noun}${num}`;
}

function getValidatedNickname() {
  const nick = dom.inputNickname.value.trim();
  if (nick.length < 2 || nick.length > 12) {
    sound.playError();
    showToast('닉네임은 2자 이상 12자 이하로 입력해 주세요.', 'error');
    dom.inputNickname.focus();
    return null;
  }
  localStorage.setItem(NICKNAME_STORAGE_KEY, nick);
  return nick;
}

function initCatalog() {
  renderCatalogForFilter(activeFilter);
}

function renderCatalogForFilter(filter) {
  activeFilter = filter;
  dom.filterBtns.forEach((btn) => {
    const isMatch = btn.dataset.filter === filter;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-selected', String(isMatch));
  });

  renderGameCatalog(getGames(filter), (game) => {
    sound.playClick();
    const meta = document.createElement('div');
    meta.className = 'modal-meta-line';
    meta.textContent = `${game.categoryLabel} · 예상 ${game.duration} · ${
      game.playable ? '플레이 가능' : `${game.stage}단계에서 추가 예정`
    }`;

    const controls = document.createElement('p');
    controls.style.margin = '0';
    const labelStrong = document.createElement('strong');
    labelStrong.style.color = 'var(--text-primary)';
    labelStrong.textContent = '조작법: ';
    controls.append(labelStrong, document.createTextNode(game.controls));

    openModal({
      title: `${game.icon} ${game.name}`,
      bodyElements: [meta, game.description, controls],
      actions: [{ label: '닫기', variant: 'primary', onClick: closeModal }],
    });
  });
}

function initGameSelect() {
  dom.selectGame.innerHTML = '';
  getGames('all').forEach((game) => {
    const option = document.createElement('option');
    option.value = game.id;
    option.textContent = `${game.icon} ${game.name} (${game.categoryLabel} · ${
      game.playable ? '가능' : `${game.stage}단계`
    })`;
    dom.selectGame.appendChild(option);
  });
}

function handleInviteQueryParam() {
  const invitedCode = getRoomCodeFromUrl();
  if (!invitedCode) return;

  dom.inputRoomCode.value = invitedCode;
  showToast(`초대 코드 ${invitedCode}이(가) 입력되었습니다. "방 입장"을 눌러 참여하세요.`, 'success', 4200);
}

// ============================================================================
// 이벤트 바인딩
// ============================================================================

function bindEvents() {
  // 상단 브랜드 클릭
  dom.brandLink.addEventListener('click', (e) => {
    e.preventDefault();
    if (roomManager.getState().code) {
      confirmLeaveRoom();
    } else {
      showView('home');
    }
  });

  // 상단 내비게이션
  dom.navLinks.forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playClick();
      const target = btn.dataset.nav;
      dom.navLinks.forEach((n) => n.classList.toggle('is-active', n === btn));

      if (roomManager.getState().code) {
        showToast('현재 방에 입장 중입니다. 이동하려면 먼저 방을 나가주세요.');
        return;
      }

      showView('home');
      if (target === 'catalog') {
        document.getElementById('section-catalog')?.scrollIntoView({ behavior: 'smooth' });
      } else if (target === 'guide') {
        document.getElementById('section-guide')?.scrollIntoView({ behavior: 'smooth' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  });

  // 음소거 토글
  dom.btnSoundToggle.addEventListener('click', () => {
    sound.toggleMute();
    initSoundUI();
  });

  // 랜덤 닉네임
  dom.btnRandomNick.addEventListener('click', () => {
    sound.playClick();
    dom.inputNickname.value = generateRandomNickname();
  });

  // 방 코드 대문자·허용문자 자동 정리
  dom.inputRoomCode.addEventListener('input', () => {
    dom.inputRoomCode.value = dom.inputRoomCode.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 5);
  });

  // 방 만들기
  dom.btnCreateRoom.addEventListener('click', async () => {
    if (isBusy) return;
    const nickname = getValidatedNickname();
    if (!nickname) return;

    setBusy(true, '방 만드는 중...');
    try {
      clearRoomLog();
      const roomState = await roomManager.createRoom(nickname);
      sound.playJoin();
      setRoomCodeInUrl(roomState.code);
      showView('room');
      updatePingIndicator(true, null);
      renderRoom(roomState);
      showToast(`방 ${roomState.code}이(가) 생성되었습니다!`, 'success');
    } catch (err) {
      sound.playError();
      const msg = err.message || '방 생성에 실패했습니다.';
      showToast(msg, 'error', 4200);
      openModal({
        title: '방을 만들 수 없습니다',
        bodyElements: [msg],
        actions: [
          { label: '연결 상태 진단', variant: 'secondary', onClick: () => runConnectionDiagnostics() },
          { label: '확인', variant: 'primary', onClick: closeModal },
        ],
      });
    } finally {
      setBusy(false);
    }
  });

  // 방 코드로 입장
  dom.formJoinRoom.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isBusy) return;

    const nickname = getValidatedNickname();
    if (!nickname) return;

    const code = dom.inputRoomCode.value.trim().toUpperCase();
    if (code.length !== 5) {
      sound.playError();
      showToast('5자리 방 코드를 입력해 주세요.', 'error');
      dom.inputRoomCode.focus();
      return;
    }

    setBusy(true, '입장 중...');
    try {
      clearRoomLog();
      const roomState = await roomManager.joinRoom(code, nickname);
      sound.playJoin();
      setRoomCodeInUrl(roomState.code);
      showView('room');
      updatePingIndicator(true, null);
      renderRoom(roomState);
      showToast(`방 ${roomState.code}에 입장했습니다!`, 'success');
    } catch (err) {
      sound.playError();
      showToast(err.message || '방 입장에 실패했습니다.', 'error', 4200);
    } finally {
      setBusy(false);
    }
  });

  // 빠른 매칭 안내 (6단계 예정)
  dom.btnQuickMatch.addEventListener('click', () => {
    sound.playClick();
    openModal({
      title: '빠른 매칭 (6단계 예정)',
      bodyElements: [
        '빠른 매칭 대기열은 6단계(종합 대결·재대결·채팅·이모티콘)에서 추가됩니다.',
        '지금 1단계에서는 "새 방 만들기"로 5자리 코드를 발급해 친구와 바로 입장해 보세요!',
      ],
    });
  });

  // 게임 카테고리 필터
  dom.filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playClick();
      renderCatalogForFilter(btn.dataset.filter);
    });
  });

  // 방 나가기
  dom.btnLeaveRoom.addEventListener('click', () => {
    sound.playClick();
    confirmLeaveRoom();
  });

  // 방 코드 복사
  dom.btnCopyCode.addEventListener('click', async () => {
    const { code } = roomManager.getState();
    if (!code) return;
    await copyToClipboard(code, `방 코드 ${code}을(를) 복사했습니다.`);
  });

  // 초대 링크 복사
  dom.btnCopyLink.addEventListener('click', async () => {
    const { code } = roomManager.getState();
    if (!code) return;
    const link = buildInviteUrl(code);
    await copyToClipboard(link, '초대 링크를 복사했습니다. 친구에게 붙여넣어 보내세요!');
  });

  // 준비 완료 토글
  dom.btnToggleReady.addEventListener('click', async () => {
    try {
      await roomManager.toggleReady();
    } catch (err) {
      sound.playError();
      showToast(err.message || '준비 상태 변경 실패', 'error');
    }
  });

  // 매치 컨트롤러 콜백 연결
  matchController.setCallbacks({
    onReturnToRoom: async () => {
      const state = roomManager.getState();
      if (state.code) {
        await roomManager.resetMyReady();
        showView('room');
        renderRoom(roomManager.getState());
      } else {
        showView('home');
      }
    },
    onLeaveRoom: async () => {
      await roomManager.leaveRoom({ notifyRemote: true });
      showToast('방에서 나왔습니다.');
    },
  });

  // 대결 시작 (호스트 → 실제 게임 플러그인 실행)
  dom.btnStartMatch.addEventListener('click', () => {
    const state = roomManager.getState();
    if (!roomManager.canStartMatch()) return;

    const selectedGame = getGameById(state.gameId);
    if (!selectedGame || !selectedGame.playable) {
      sound.playError();
      showToast(
        `${selectedGame ? selectedGame.name : '선택한 게임'}은(는) ${
          selectedGame?.stage || '다음'
        }단계에서 추가됩니다. 지금은 오목 또는 커넥트4를 선택해 주세요!`,
        'error',
        4000
      );
      return;
    }

    if (state.mode === 'allrounder') {
      sound.playError();
      showToast('종합 대결 모드는 6단계에서 추가됩니다. 단판/3판/5판을 선택해 주세요!', 'error', 3600);
      return;
    }

    try {
      showView('game');
      matchController.startAsHost(state, {
        omokTimeoutRule: state.omokTimeoutRule,
      });
    } catch (err) {
      showView('room');
      sound.playError();
      showToast(err.message || '게임을 시작할 수 없습니다.', 'error');
    }
  });

  // 호스트 방 설정 변경
  dom.selectMode.addEventListener('change', () => {
    sound.playClick();
    roomManager.updateSettings({ mode: dom.selectMode.value });
  });

  dom.selectGame.addEventListener('change', () => {
    sound.playClick();
    roomManager.updateSettings({ gameId: dom.selectGame.value });
  });

  dom.selectOmokTimeout.addEventListener('change', () => {
    sound.playClick();
    roomManager.updateSettings({ omokTimeoutRule: dom.selectOmokTimeout.value });
  });

  // 방 상태 구독
  roomManager.subscribe((state, event) => {
    if (event?.type === 'ping') {
      updatePingIndicator(Boolean(state.code), event.ms);
      return;
    }

    if (event?.type === 'error') {
      sound.playError();
      showToast(event.message, 'error', 4000);
      return;
    }

    if (event?.type === 'remote_event' && event.envelope) {
      if (event.envelope.type === 'match:start') {
        showView('game');
      }
      matchController.handleRemoteEvent(event.envelope, state);
      return;
    }

    if (event?.type === 'host_closed') {
      matchController.destroy();
      sound.playError();
      roomManager.leaveRoom({ notifyRemote: false }).then(() => {
        setRoomCodeInUrl(null);
        updatePingIndicator(false);
        showView('home');
        openModal({
          title: '방이 종료되었습니다',
          bodyElements: [event.message],
        });
      });
      return;
    }

    if (event?.type === 'left') {
      matchController.destroy();
      setRoomCodeInUrl(null);
      updatePingIndicator(false);
      showView('home');
      return;
    }

    if (event?.type === 'opponent_joined') {
      sound.playJoin();
      showToast(event.message, 'success');
      appendRoomLog(event.message);
    } else if (event?.type === 'ready_changed') {
      sound.playReady(event.ready);
      appendRoomLog(event.message);
    } else if (event?.type === 'opponent_timeout') {
      if (matchController.isActive()) {
        matchController.handleOpponentDisconnectTimeout(
          '상대방이 30초 안에 재접속하지 않아 승리 처리되었습니다.'
        );
      } else {
        sound.playError();
        showToast(event.message, 'error');
        appendRoomLog(event.message);
      }
    } else if (event?.type === 'opponent_left') {
      if (matchController.isActive()) {
        matchController.handleOpponentDisconnectTimeout('상대방이 방을 나가 승리 처리되었습니다.');
      } else {
        sound.playError();
        showToast(event.message, 'error');
        appendRoomLog(event.message);
      }
    } else if (event?.type === 'log' && event.message) {
      appendRoomLog(event.message);
    }

    if (state.code && !matchController.isActive()) {
      renderRoom(state);
    }
  });

  // 브라우저 닫기 전 호스트/게스트 알림 시도
  window.addEventListener('beforeunload', () => {
    const { code, myRole, myName } = roomManager.getState();
    if (!code) return;
    if (myRole === 'host') {
      network.send('room:host_closed', { reason: '호스트가 브라우저를 닫았습니다.' });
    } else if (myRole === 'guest') {
      network.send('room:guest_left', { name: myName });
    }
  });
}

// ============================================================================
// 방 화면 렌더링
// ============================================================================

function renderRoom(state) {
  dom.roomCodeDisplay.textContent = state.code || '-----';
  dom.transportModeLabel.textContent = network.getModeLabel();

  // 호스트 슬롯
  if (state.host) {
    dom.slotHost.classList.remove('is-empty');
    dom.slotHost.classList.toggle('is-ready', Boolean(state.host.ready));
    dom.hostAvatar.textContent = state.host.name.charAt(0).toUpperCase();
    dom.hostName.textContent =
      state.myRole === 'host' ? `${state.host.name} (나)` : state.host.name;
    dom.hostReadyState.textContent = state.host.ready ? '준비 완료 ✓' : '준비 대기 중';
    dom.hostPresenceText.textContent = state.host.online
      ? '접속 중'
      : state.opponentDisconnectSeconds !== null
        ? `재접속 대기 ${state.opponentDisconnectSeconds}초`
        : '오프라인';
    dom.hostPresenceText.className = `presence-text ${
      state.host.online ? 'is-online' : 'is-warning'
    }`;
  }

  // 게스트 슬롯
  if (state.guest) {
    dom.slotGuest.classList.remove('is-empty');
    dom.slotGuest.classList.toggle('is-ready', Boolean(state.guest.ready));
    dom.guestAvatar.textContent = state.guest.name.charAt(0).toUpperCase();
    dom.guestName.textContent =
      state.myRole === 'guest' ? `${state.guest.name} (나)` : state.guest.name;
    dom.guestReadyState.textContent = state.guest.ready ? '준비 완료 ✓' : '준비 대기 중';
    dom.guestPresenceText.textContent = state.guest.online
      ? '접속 중'
      : state.opponentDisconnectSeconds !== null
        ? `재접속 대기 ${state.opponentDisconnectSeconds}초`
        : '연결 끊김';
    dom.guestPresenceText.className = `presence-text ${
      state.guest.online ? 'is-online' : 'is-warning'
    }`;
  } else {
    dom.slotGuest.classList.add('is-empty');
    dom.slotGuest.classList.remove('is-ready');
    dom.guestAvatar.textContent = '?';
    dom.guestName.textContent = '친구를 기다리는 중';
    dom.guestReadyState.textContent = '방 코드나 초대 링크를 보내주세요';
    dom.guestPresenceText.textContent = '대기 중';
    dom.guestPresenceText.className = 'presence-text';
  }

  // 버튼 및 상태 메시지
  dom.btnToggleReady.textContent = state.myReady ? '준비 취소' : '준비 완료';
  dom.btnToggleReady.className = state.myReady ? 'btn-secondary btn-lg' : 'btn-primary btn-lg';

  const isHost = state.myRole === 'host';
  const bothPresent = Boolean(state.host?.online && state.guest?.online);
  const bothReady = Boolean(bothPresent && state.host?.ready && state.guest?.ready);

  const selectedGameObj = getGameById(state.gameId);
  const canPlaySelected = Boolean(selectedGameObj?.playable && state.mode !== 'allrounder');

  dom.btnStartMatch.hidden = !isHost;
  dom.btnStartMatch.disabled = !bothReady || !canPlaySelected;

  if (!bothPresent) {
    dom.roomStatusTitle.textContent = '상대방 입장을 기다리고 있습니다';
    dom.roomStatusDesc.textContent =
      '초대 링크 복사 버튼을 눌러 폰이나 다른 PC 브라우저에서 열어 보세요.';
  } else if (!bothReady) {
    dom.roomStatusTitle.textContent = '두 명이 모두 입장했습니다!';
    dom.roomStatusDesc.textContent =
      '양쪽 모두 "준비 완료" 버튼을 누르면 호스트가 대결을 시작할 수 있습니다.';
  } else if (!canPlaySelected) {
    dom.roomStatusTitle.textContent = '플레이 가능한 게임을 선택해 주세요';
    dom.roomStatusDesc.textContent = isHost
      ? '현재 2단계에서는 오목과 커넥트4(단판/3판/5판)를 바로 플레이할 수 있습니다.'
      : '호스트가 플레이 가능한 게임을 선택하기를 기다리고 있습니다.';
  } else {
    dom.roomStatusTitle.textContent = '양쪽 모두 준비 완료!';
    dom.roomStatusDesc.textContent = isHost
      ? '"대결 시작" 버튼을 누르면 3초 카운트다운 후 바로 시작됩니다!'
      : '호스트가 대결을 시작하기를 기다리고 있습니다.';
  }

  // 방 설정 (호스트만 조작 가능)
  dom.selectMode.value = state.mode;
  dom.selectGame.value = state.gameId;
  dom.selectOmokTimeout.value = state.omokTimeoutRule || 'random';
  dom.selectMode.disabled = !isHost;
  dom.selectGame.disabled = !isHost;
  dom.selectOmokTimeout.disabled = !isHost;
  dom.omokRuleGroup.hidden = state.gameId !== 'omok';
  dom.settingsLockNote.textContent = isHost ? '호스트 권한 · 변경 시 즉시 동기화' : '호스트만 변경 가능';

  const game = getGameById(state.gameId);
  if (game) {
    dom.selectedGamePreview.innerHTML = '';
    const titleEl = document.createElement('div');
    titleEl.className = 'preview-title';
    titleEl.textContent = `${game.icon} ${game.name}`;

    const metaEl = document.createElement('div');
    metaEl.className = 'preview-meta';
    metaEl.textContent = `${game.categoryLabel} · ${game.duration}`;

    const descEl = document.createElement('p');
    descEl.className = 'preview-text';
    descEl.textContent = game.description;

    const ctrlEl = document.createElement('p');
    ctrlEl.className = 'preview-text';
    ctrlEl.textContent = `조작: ${game.controls}`;

    dom.selectedGamePreview.append(titleEl, metaEl, descEl, ctrlEl);
  }
}

// ============================================================================
// 유틸리티
// ============================================================================

function setBusy(busy, label = '') {
  isBusy = busy;
  dom.btnCreateRoom.disabled = busy;
  dom.btnJoinRoom.disabled = busy;
  dom.btnCreateRoom.textContent = busy && label === '방 만드는 중...' ? label : '새 방 만들기';
  dom.btnJoinRoom.textContent = busy && label === '입장 중...' ? label : '방 입장';
}

function confirmLeaveRoom() {
  const isHost = roomManager.getState().myRole === 'host';
  openModal({
    title: '방에서 나가시겠습니까?',
    bodyElements: [
      isHost
        ? '호스트가 나가면 방이 닫히고 상대방에게도 종료 안내가 표시됩니다.'
        : '방을 나가면 로비 화면으로 돌아갑니다.',
    ],
    actions: [
      { label: '취소', variant: 'secondary', onClick: closeModal },
      {
        label: '방 나가기',
        variant: 'primary',
        onClick: async () => {
          closeModal();
          await roomManager.leaveRoom({ notifyRemote: true });
          showToast('방에서 나왔습니다.');
        },
      },
    ],
  });
}

async function copyToClipboard(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    sound.playClick();
    showToast(successMsg, 'success');
  } catch {
    // 구형/권한 제한 브라우저용 폴백
    const temp = document.createElement('textarea');
    temp.value = text;
    temp.style.position = 'fixed';
    temp.style.opacity = '0';
    document.body.appendChild(temp);
    temp.select();
    try {
      document.execCommand('copy');
      sound.playClick();
      showToast(successMsg, 'success');
    } catch {
      sound.playError();
      showToast('복사에 실패했습니다. 코드를 직접 선택해 복사해 주세요.', 'error');
    }
    temp.remove();
  }
}

init();
