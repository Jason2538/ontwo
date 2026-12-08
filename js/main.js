/**
 * DUEL ARENA 메인 진입점 (121종 미니게임: 2인 41종 · 3인 40종 · 4인 40종, 빠른 매칭, 종합 대결, 이모티콘·채팅)
 */
import { matchController } from './core/match.js';
import { network, normalizeMaxPlayers } from './core/network.js';
import { getRolesForMaxPlayers, roomManager } from './core/room.js';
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
import { getGameById, getGameCounts, getGames } from './games/registry.js';

const NICKNAME_STORAGE_KEY = 'duel_arena_nickname';
const THEME_STORAGE_KEY = 'duel_arena_theme';
const RANDOM_ADJECTIVES = ['번개', '스튜디오', '질풍', '전설의', '무적', '반짝', '쾌속', '은하'];
const RANDOM_NOUNS = ['여우', '호랑이', '오목왕', '펭귄', '로봇', '매', '기사', '냥이'];
const DEFAULT_GAME_BY_CAP = { 2: 'omok', 3: 'p3_sumo', 4: 'p4_hockey' };

const THEME_PRESETS = {
  apple: {
    label: '애플 스튜디오',
    eyebrow: '2인 · 3인 · 4인 실시간 멀티플레이 · 모바일 / 태블릿 / PC',
    card1: {
      src: './src/assets/images/apple_hero_arena_1796703713783.jpg',
      alt: '메이플 우드 오목판과 실버 알루미늄 에어하키가 놓인 미니멀 스튜디오 테이블',
      kicker: '2P SIGNATURE STUDIO',
      title: '정통 오목 · 초저마찰 드래그 에어하키',
      desc: '흑만 뚫린 3-3 금수(백 3-3 허용) 비자나무 오목과 드래그 전용 에어하키, 육목·쿼리도·야추·체인 리액션 등 41종의 2인 대전.',
    },
    card2: {
      src: './src/assets/images/apple_quad_party_1796703714334.jpg',
      alt: '파랑, 빨강, 오렌지, 초록 네 개의 아노다이징 퍽이 놓인 4인 프로스트 글래스 아레나',
      kicker: '3P · 4P MULTIPLAYER ARENA',
      title: '3인 트리오 40종 · 4인 쿼드 파티 40종',
      desc: '4방향 쿼드 에어하키, 스모 로얄, 나눔과 배신, 타워 쌓기, 초성 퀴즈까지 최대 4명이 끊김 없이 함께 대결합니다.',
    },
  },
  rezero: {
    label: '리제로 월광 테마',
    eyebrow: '✦ RE:ZERO 월광 에디션 · 2인 · 3인 · 4인 실시간 멀티플레이',
    card1: {
      src: './src/assets/images/rezero_hero_mansion_1796705968521.jpg',
      alt: '은빛 초승달과 얼음 결정이 빛나는 설원 저택 정원의 판타지 야경',
      kicker: 'ROZWAAL MANOR · SILVER TWILIGHT',
      title: '월광 설원 저택 · 2인 정통 대전',
      desc: '은빛 달빛과 얼음 결정이 깃든 리제로 테마에서 오목·에어하키·육목·야추 등 41종의 2인 승부를 즐겨보세요.',
    },
    card2: {
      src: './src/assets/images/rezero_quad_sanctuary_1796705970050.jpg',
      alt: '자수정, 빙결, 홍련, 황금 네 개의 원소 결정이 빛나는 밤숲 성역 결계 아레나',
      kicker: 'SANCTUARY · FOUR ELEMENTS ARENA',
      title: '성역의 결계 · 3인 트리오 & 4인 쿼드 파티',
      desc: '자수정·빙결·홍련·황금 4원소 결계 아레나에서 친구들과 최대 4인 실시간 파티 게임 80종을 펼칩니다.',
    },
  },
};

// DOM 참조
const dom = {
  brandLink: document.getElementById('brand-link'),
  navLinks: Array.from(document.querySelectorAll('.nav-link')),
  btnSoundToggle: document.getElementById('btn-sound-toggle'),
  soundIcon: document.getElementById('sound-icon'),
  soundLabel: document.getElementById('sound-label'),
  connectionNotice: document.getElementById('connection-notice'),

  themeBtns: Array.from(document.querySelectorAll('[data-theme-choice]')),
  heroEyebrow: document.getElementById('hero-eyebrow'),
  showcaseImg1: document.getElementById('showcase-img-1'),
  showcaseKicker1: document.getElementById('showcase-kicker-1'),
  showcaseTitle1: document.getElementById('showcase-title-1'),
  showcaseDesc1: document.getElementById('showcase-desc-1'),
  showcaseImg2: document.getElementById('showcase-img-2'),
  showcaseKicker2: document.getElementById('showcase-kicker-2'),
  showcaseTitle2: document.getElementById('showcase-title-2'),
  showcaseDesc2: document.getElementById('showcase-desc-2'),

  summaryTotalCount: document.getElementById('summary-total-count'),
  summarySplitLabel: document.getElementById('summary-split-label'),
  catalogHeading: document.getElementById('catalog-heading'),

  inputNickname: document.getElementById('input-nickname'),
  btnRandomNick: document.getElementById('btn-random-nick'),
  createModeBtns: [
    document.getElementById('create-mode-2p'),
    document.getElementById('create-mode-3p'),
    document.getElementById('create-mode-4p'),
  ].filter(Boolean),
  btnCreateRoom: document.getElementById('btn-create-room'),
  formJoinRoom: document.getElementById('form-join-room'),
  inputRoomCode: document.getElementById('input-room-code'),
  btnJoinRoom: document.getElementById('btn-join-room'),
  btnQuickMatch: document.getElementById('btn-quick-match'),

  catalogPlayerBtns: Array.from(document.querySelectorAll('[data-catalog-players]')),
  inputCatalogSearch: document.getElementById('input-catalog-search'),
  filterBtns: Array.from(document.querySelectorAll('.filter-btn')),

  // 방 화면 요소
  btnLeaveRoom: document.getElementById('btn-leave-room'),
  roomCapBadge: document.getElementById('room-cap-badge'),
  roomCodeDisplay: document.getElementById('room-code-display'),
  btnCopyCode: document.getElementById('btn-copy-code'),
  btnCopyLink: document.getElementById('btn-copy-link'),

  versusBoard: document.getElementById('versus-board'),
  slotHost: document.getElementById('slot-host'),
  hostEmoteSlot: document.getElementById('host-emote-slot'),
  hostPresenceText: document.getElementById('host-presence-text'),
  hostAvatar: document.getElementById('host-avatar'),
  hostName: document.getElementById('host-name'),
  hostReadyState: document.getElementById('host-ready-state'),

  vsDivider1: document.getElementById('vs-divider-1'),
  slotGuest: document.getElementById('slot-guest'),
  guestEmoteSlot: document.getElementById('guest-emote-slot'),
  guestPresenceText: document.getElementById('guest-presence-text'),
  guestAvatar: document.getElementById('guest-avatar'),
  guestName: document.getElementById('guest-name'),
  guestReadyState: document.getElementById('guest-ready-state'),

  vsDivider2: document.getElementById('vs-divider-2'),
  slotGuest2: document.getElementById('slot-guest2'),
  guest2EmoteSlot: document.getElementById('guest2-emote-slot'),
  guest2PresenceText: document.getElementById('guest2-presence-text'),
  guest2Avatar: document.getElementById('guest2-avatar'),
  guest2Name: document.getElementById('guest2-name'),
  guest2ReadyState: document.getElementById('guest2-ready-state'),

  vsDivider3: document.getElementById('vs-divider-3'),
  slotGuest3: document.getElementById('slot-guest3'),
  guest3EmoteSlot: document.getElementById('guest3-emote-slot'),
  guest3PresenceText: document.getElementById('guest3-presence-text'),
  guest3Avatar: document.getElementById('guest3-avatar'),
  guest3Name: document.getElementById('guest3-name'),
  guest3ReadyState: document.getElementById('guest3-ready-state'),

  roomStatusTitle: document.getElementById('room-heading'),
  roomStatusDesc: document.getElementById('room-status-desc'),
  btnToggleReady: document.getElementById('btn-toggle-ready'),
  btnStartMatch: document.getElementById('btn-start-match'),
  emoteBtns: Array.from(document.querySelectorAll('.emote-btn')),

  settingsLockNote: document.getElementById('settings-lock-note'),
  selectMode: document.getElementById('select-mode'),
  singleGameGroup: document.getElementById('single-game-group'),
  selectGame: document.getElementById('select-game'),
  allrounderPanel: document.getElementById('allrounder-panel'),
  allrounderCount: document.getElementById('allrounder-count'),
  allrounderGameList: document.getElementById('allrounder-game-list'),
  arRandomBtns: Array.from(document.querySelectorAll('[data-ar-random]')),
  omokRuleGroup: document.getElementById('omok-rule-group'),
  selectOmokTimeout: document.getElementById('select-omok-timeout'),
  selectedGamePreview: document.getElementById('selected-game-preview'),
  transportModeLabel: document.getElementById('transport-mode-label'),
  roomEventList: document.getElementById('room-event-list'),
  formRoomChat: document.getElementById('form-room-chat'),
  inputRoomChat: document.getElementById('input-room-chat'),
};

let selectedCreatePlayers = 2;
let activeCatalogPlayers = 2;
let activeFilter = 'all';
let catalogQuery = '';
let lastSelectGameCap = null;
let isBusy = false;
let lastEmoteSentAt = 0;

// ============================================================================
// 초기화
// ============================================================================

function init() {
  initTheme();
  initSoundUI();
  initGameCountsUI();
  initConnectionNotice();
  initNickname();
  updateCreateModeUI();
  initCatalog();
  populateGameSelect(2);
  bindEvents();
  handleInviteQueryParam();
}

function initTheme() {
  let saved = 'apple';
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'rezero' || raw === 'apple') saved = raw;
  } catch {
    saved = 'apple';
  }
  applyTheme(saved, { silent: true });
}

function applyTheme(themeId, { silent = false } = {}) {
  const safeId = themeId === 'rezero' ? 'rezero' : 'apple';
  const preset = THEME_PRESETS[safeId];

  document.documentElement.dataset.theme = safeId;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, safeId);
  } catch {
    // 저장 불가 환경 무시
  }

  dom.themeBtns.forEach((btn) => {
    const active = btn.dataset.themeChoice === safeId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  if (dom.heroEyebrow) dom.heroEyebrow.textContent = preset.eyebrow;

  if (dom.showcaseImg1) {
    dom.showcaseImg1.src = preset.card1.src;
    dom.showcaseImg1.alt = preset.card1.alt;
  }
  if (dom.showcaseKicker1) dom.showcaseKicker1.textContent = preset.card1.kicker;
  if (dom.showcaseTitle1) dom.showcaseTitle1.textContent = preset.card1.title;
  if (dom.showcaseDesc1) dom.showcaseDesc1.textContent = preset.card1.desc;

  if (dom.showcaseImg2) {
    dom.showcaseImg2.src = preset.card2.src;
    dom.showcaseImg2.alt = preset.card2.alt;
  }
  if (dom.showcaseKicker2) dom.showcaseKicker2.textContent = preset.card2.kicker;
  if (dom.showcaseTitle2) dom.showcaseTitle2.textContent = preset.card2.title;
  if (dom.showcaseDesc2) dom.showcaseDesc2.textContent = preset.card2.desc;

  if (!silent) {
    sound.playClick();
    showToast(`${preset.label}가 적용되었습니다.`, 'success', 2200);
  }
}

function initGameCountsUI() {
  const counts = getGameCounts();
  if (dom.summaryTotalCount) dom.summaryTotalCount.textContent = `${counts.total}종`;
  if (dom.summarySplitLabel) {
    dom.summarySplitLabel.textContent = `2인 ${counts.p2} · 3인 ${counts.p3} · 4인 ${counts.p4}`;
  }
  if (dom.catalogHeading) {
    dom.catalogHeading.textContent = `아레나 게임 라인업 (총 ${counts.total}종)`;
  }

  const createLabels = { 2: `2인 · ${counts.p2}종`, 3: `3인 · ${counts.p3}종`, 4: `4인 · ${counts.p4}종` };
  dom.createModeBtns.forEach((btn) => {
    const cap = normalizeMaxPlayers(btn.dataset.players);
    btn.textContent = createLabels[cap];
  });

  const catLabels = { 2: `2인 (${counts.p2})`, 3: `3인 (${counts.p3})`, 4: `4인 (${counts.p4})` };
  dom.catalogPlayerBtns.forEach((btn) => {
    const cap = normalizeMaxPlayers(btn.dataset.catalogPlayers);
    btn.textContent = catLabels[cap];
  });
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
    dom.connectionNotice.hidden = true;
    return;
  }

  dom.connectionNotice.hidden = false;

  if (cfg.code === 'NOT_CONFIGURED') {
    titleStrong.textContent = '로컬 멀티탭 테스트 모드 (친구 기기와 연결 불가)';
    textWrap.append(
      titleStrong,
      document.createTextNode(
        ' · 현재 js/config.js에 Supabase 주소와 anon 키가 비어 있어 같은 브라우저 탭끼리만 연결됩니다.'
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
    row.style.border = `1px solid ${item.ok ? 'rgba(48, 179, 87, 0.35)' : 'rgba(255, 59, 48, 0.4)'}`;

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

function updateCreateModeUI() {
  dom.createModeBtns.forEach((btn) => {
    const cap = normalizeMaxPlayers(btn.dataset.players);
    btn.classList.toggle('is-active', cap === selectedCreatePlayers);
  });
  if (!isBusy) {
    dom.btnCreateRoom.textContent = `${selectedCreatePlayers}인 새 방 만들기`;
  }
  const qLabels = {
    2: '빠른 매칭 (2인 1:1 대기열)',
    3: '빠른 매칭 (3인 1:1:1 대기열)',
    4: '빠른 매칭 (4인 1:1:1:1 대기열)',
  };
  dom.btnQuickMatch.textContent = qLabels[selectedCreatePlayers];
}

function initCatalog() {
  renderCatalogForFilter(activeFilter, activeCatalogPlayers);
}

function updateFilterCounts(players) {
  const allCount = getGames('all', players).length;
  const turnCount = getGames('turn', players).length;
  const rtCount = getGames('realtime', players).length;
  const rxCount = getGames('reaction', players).length;
  const labels = {
    all: `전체 ${allCount}`,
    turn: `턴제·두뇌 ${turnCount}`,
    realtime: `실시간·아케이드 ${rtCount}`,
    reaction: `반응·스피드 ${rxCount}`,
  };
  dom.filterBtns.forEach((btn) => {
    const key = btn.dataset.filter;
    if (labels[key]) btn.textContent = labels[key];
  });
}

function renderCatalogForFilter(filter, players = activeCatalogPlayers) {
  activeFilter = filter;
  activeCatalogPlayers = normalizeMaxPlayers(players);

  dom.catalogPlayerBtns.forEach((btn) => {
    const match = normalizeMaxPlayers(btn.dataset.catalogPlayers) === activeCatalogPlayers;
    btn.classList.toggle('is-active', match);
    btn.setAttribute('aria-selected', String(match));
  });

  updateFilterCounts(activeCatalogPlayers);

  dom.filterBtns.forEach((btn) => {
    const isMatch = btn.dataset.filter === filter;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-selected', String(isMatch));
  });

  let games = getGames(filter, activeCatalogPlayers);
  const q = catalogQuery.trim().toLowerCase();
  if (q) {
    games = games.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        g.description.toLowerCase().includes(q) ||
        g.categoryLabel.toLowerCase().includes(q)
    );
  }

  renderGameCatalog(games, (game) => {
    sound.playClick();
    const gameCap = normalizeMaxPlayers(game.players);
    const meta = document.createElement('div');
    meta.className = 'modal-meta-line';
    meta.textContent = `${gameCap}인 전용 · ${game.categoryLabel} · 예상 ${game.duration}`;

    const controls = document.createElement('p');
    controls.style.margin = '0';
    const labelStrong = document.createElement('strong');
    labelStrong.style.color = 'var(--text-primary)';
    labelStrong.textContent = '조작법: ';
    controls.append(labelStrong, document.createTextNode(game.controls));

    openModal({
      title: `${game.icon} ${game.name}`,
      bodyElements: [meta, game.description, controls],
      actions: [
        { label: '닫기', variant: 'secondary', onClick: closeModal },
        {
          label: `이 게임으로 ${gameCap}인 방 만들기`,
          variant: 'primary',
          onClick: async () => {
            closeModal();
            await createRoomWithGame(game.id, gameCap);
          },
        },
      ],
    });
  });

  if (games.length === 0) {
    const grid = document.getElementById('game-grid');
    if (grid) {
      const empty = document.createElement('div');
      empty.className = 'catalog-empty-state';
      empty.textContent = `"${catalogQuery}"와 일치하는 ${activeCatalogPlayers}인 게임이 없습니다.`;
      grid.appendChild(empty);
    }
  }
}

function populateGameSelect(maxPlayers = 2) {
  const cap = normalizeMaxPlayers(maxPlayers);
  if (lastSelectGameCap === cap) return;
  lastSelectGameCap = cap;

  dom.selectGame.innerHTML = '';
  getGames('all', cap).forEach((game) => {
    const option = document.createElement('option');
    option.value = game.id;
    option.textContent = `${game.icon} ${game.name} (${game.categoryLabel})`;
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
  dom.brandLink.addEventListener('click', (e) => {
    e.preventDefault();
    if (roomManager.getState().code) {
      confirmLeaveRoom();
    } else {
      showView('home');
    }
  });

  dom.navLinks.forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playClick();
      const target = btn.dataset.nav;

      if (roomManager.getState().code) {
        showToast('현재 방에 입장 중입니다. 이동하려면 먼저 방을 나가주세요.');
        return;
      }

      dom.navLinks.forEach((n) => n.classList.toggle('is-active', n === btn));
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

  dom.btnSoundToggle.addEventListener('click', () => {
    sound.toggleMute();
    initSoundUI();
  });

  // 아레나 테마 전환 (애플 스튜디오 / 리제로 테마)
  dom.themeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTheme = btn.dataset.themeChoice;
      if (document.documentElement.dataset.theme === nextTheme) return;
      applyTheme(nextTheme);
    });
  });

  dom.btnRandomNick.addEventListener('click', () => {
    sound.playClick();
    dom.inputNickname.value = generateRandomNickname();
  });

  // 로비 2인 / 3인 / 4인 모드 전환
  dom.createModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playClick();
      selectedCreatePlayers = normalizeMaxPlayers(btn.dataset.players);
      updateCreateModeUI();
      renderCatalogForFilter('all', selectedCreatePlayers);
    });
  });

  // 카탈로그 2인 / 3인 / 4인 탭 전환
  dom.catalogPlayerBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playClick();
      const cap = normalizeMaxPlayers(btn.dataset.catalogPlayers);
      renderCatalogForFilter('all', cap);
    });
  });

  // 카탈로그 검색
  if (dom.inputCatalogSearch) {
    dom.inputCatalogSearch.addEventListener('input', () => {
      catalogQuery = dom.inputCatalogSearch.value;
      renderCatalogForFilter(activeFilter, activeCatalogPlayers);
    });
  }

  dom.inputRoomCode.addEventListener('input', () => {
    dom.inputRoomCode.value = dom.inputRoomCode.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 5);
  });

  // 방 만들기 (선택된 2인 / 3인 / 4인 반영)
  dom.btnCreateRoom.addEventListener('click', () => {
    const defaultGame = DEFAULT_GAME_BY_CAP[selectedCreatePlayers] || 'omok';
    createRoomWithGame(defaultGame, selectedCreatePlayers);
  });

  // 방 코드로 입장 (2·3·4인 방 자동 감지)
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
      lastSelectGameCap = null;
      const roomState = await roomManager.joinRoom(code, nickname);
      sound.playJoin();
      setRoomCodeInUrl(roomState.code);
      showView('room');
      updatePingIndicator(true, null);
      renderRoom(roomState);
      showToast(`${roomState.maxPlayers}인 방 ${roomState.code}에 입장했습니다!`, 'success');
    } catch (err) {
      sound.playError();
      showToast(err.message || '방 입장에 실패했습니다.', 'error', 4200);
    } finally {
      setBusy(false);
    }
  });

  // 빠른 매칭 (2인 / 3인 / 4인 대기열)
  dom.btnQuickMatch.addEventListener('click', () => {
    if (isBusy) return;
    const nickname = getValidatedNickname();
    if (!nickname) return;

    const targetPlayers = normalizeMaxPlayers(selectedCreatePlayers);
    sound.playClick();

    const statusLine = document.createElement('p');
    statusLine.style.margin = '0';
    statusLine.textContent = `${targetPlayers}명이 모일 때까지 기다리는 중... (현재 대기자 1/${targetPlayers}명)`;

    const tipLine = document.createElement('p');
    tipLine.style.margin = '0';
    tipLine.style.fontSize = '0.84rem';
    tipLine.style.color = 'var(--text-muted)';
    tipLine.textContent = `테스트 팁: ${targetPlayers}개의 기기(또는 브라우저 ${targetPlayers}개 탭)에서 "${targetPlayers}인"을 고르고 빠른 매칭을 누르면 바로 자동 입장됩니다.`;

    openModal({
      title: `${targetPlayers}인 빠른 매칭 찾는 중...`,
      bodyElements: [statusLine, tipLine],
      onClose: () => {
        network.stopQuickMatch();
      },
      actions: [
        {
          label: '매칭 취소',
          variant: 'secondary',
          onClick: () => {
            closeModal();
            showToast('빠른 매칭을 취소했습니다.');
          },
        },
      ],
    });

    network.startQuickMatch({
      name: nickname,
      maxPlayers: targetPlayers,
      onQueueUpdate: (count) => {
        statusLine.textContent = `참가자를 찾는 중입니다... (현재 대기자 ${Math.max(1, count)}/${targetPlayers}명)`;
      },
      onMatchHost: async (opponents, notifyCode) => {
        const oppList = Array.isArray(opponents) ? opponents : [opponents];
        const names = oppList.map((o) => o?.name || '참가자').join(', ');
        statusLine.textContent = `${names}님과 매칭 완료! ${targetPlayers}인 방을 생성하는 중...`;
        try {
          clearRoomLog();
          lastSelectGameCap = null;
          const roomState = await roomManager.createRoom(nickname, {
            maxPlayers: targetPlayers,
            gameId: DEFAULT_GAME_BY_CAP[targetPlayers] || 'omok',
          });
          await notifyCode(roomState.code);
          closeModal({ silent: true });
          sound.playJoin();
          setRoomCodeInUrl(roomState.code);
          showView('room');
          updatePingIndicator(true, null);
          renderRoom(roomState);
          showToast(`${targetPlayers}인 빠른 매칭 성사! 방 ${roomState.code}에서 대결하세요.`, 'success');
        } catch (err) {
          network.stopQuickMatch();
          closeModal({ silent: true });
          sound.playError();
          showToast(err.message || '빠른 매칭 방 생성에 실패했습니다.', 'error');
        }
      },
      onMatchGuest: async (roomCode, myIdx = 0) => {
        statusLine.textContent = `매칭 성사! 방 ${roomCode}에 자동 입장하는 중...`;
        try {
          await new Promise((r) => setTimeout(r, 380 + myIdx * 420));
          clearRoomLog();
          lastSelectGameCap = null;
          let roomState;
          try {
            roomState = await roomManager.joinRoom(roomCode, nickname);
          } catch {
            await new Promise((r) => setTimeout(r, 650));
            roomState = await roomManager.joinRoom(roomCode, nickname);
          }
          closeModal({ silent: true });
          sound.playJoin();
          setRoomCodeInUrl(roomState.code);
          showView('room');
          updatePingIndicator(true, null);
          renderRoom(roomState);
          showToast(`빠른 매칭 성공! ${roomState.maxPlayers}인 방 ${roomState.code}에 입장했습니다.`, 'success');
        } catch (err) {
          closeModal({ silent: true });
          sound.playError();
          showToast(err.message || '매칭된 방 입장에 실패했습니다.', 'error');
        }
      },
      onError: (err) => {
        closeModal({ silent: true });
        sound.playError();
        showToast(err.message || '빠른 매칭 연결 오류', 'error');
      },
    });
  });

  // 게임 카테고리 필터
  dom.filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playClick();
      renderCatalogForFilter(btn.dataset.filter, activeCatalogPlayers);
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
    await copyToClipboard(link, '초대 링크를 복사했습니다. 친구들에게 붙여넣어 보내세요!');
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
      sound.stopBgm();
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
      sound.stopBgm();
      lastSelectGameCap = null;
      await roomManager.leaveRoom({ notifyRemote: true });
      showToast('방에서 나왔습니다.');
    },
  });

  // 대결 시작 (호스트)
  dom.btnStartMatch.addEventListener('click', () => {
    const state = roomManager.getState();
    if (!roomManager.canStartMatch()) return;

    if (state.mode === 'allrounder') {
      const picked = Array.isArray(state.allrounderGames) ? state.allrounderGames : [];
      if (picked.length < 3 || picked.length > 7) {
        sound.playError();
        showToast('종합 대결은 3~7개의 게임을 선택해야 시작할 수 있습니다.', 'error', 3600);
        return;
      }
    } else {
      const selectedGame = getGameById(state.gameId);
      if (!selectedGame || !selectedGame.playable) {
        sound.playError();
        showToast('선택한 게임을 실행할 수 없습니다.', 'error');
        return;
      }
    }

    try {
      showView('game');
      sound.startBgm();
      matchController.startAsHost(state, {
        omokTimeoutRule: state.omokTimeoutRule,
        allrounderGames: state.allrounderGames,
      });
    } catch (err) {
      sound.stopBgm();
      showView('room');
      sound.playError();
      showToast(err.message || '게임을 시작할 수 없습니다.', 'error');
    }
  });

  // 대기실 감정표현 이모티콘 6종
  dom.emoteBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const now = Date.now();
      if (now - lastEmoteSentAt < 400) return;
      lastEmoteSentAt = now;
      const emoji = btn.dataset.emote;
      if (emoji) roomManager.sendEmote(emoji);
    });
  });

  // 대기실 짧은 채팅 전송
  dom.formRoomChat.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = dom.inputRoomChat.value.trim();
    if (!text) return;
    roomManager.sendChat(text);
    dom.inputRoomChat.value = '';
    sound.playClick();
  });

  // 종합 대결 랜덤 3 / 5 / 7개 빠른 선택
  dom.arRandomBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const state = roomManager.getState();
      if (state.myRole !== 'host') return;
      const count = Number(btn.dataset.arRandom) || 3;
      const pool = getGames('all', state.maxPlayers)
        .filter((g) => g.playable)
        .map((g) => g.id);
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      sound.playClick();
      roomManager.updateSettings({ allrounderGames: pool.slice(0, count) });
    });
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

    if (event?.type === 'visibility_restore') {
      matchController.handleVisibilityRestore();
      return;
    }

    if (event?.type === 'remote_event' && event.envelope) {
      if (event.envelope.type === 'match:start') {
        showView('game');
        sound.startBgm();
      }
      matchController.handleRemoteEvent(event.envelope, state);
      return;
    }

    if (event?.type === 'emote') {
      sound.playClick();
      showFloatingEmote(event.role, event.emoji);
      return;
    }

    if (event?.type === 'chat') {
      if (event.role !== state.myRole) sound.playTick();
      appendChatLine(event.role, event.name, event.text);
      return;
    }

    if (event?.type === 'host_closed') {
      sound.stopBgm();
      matchController.destroy();
      sound.playError();
      lastSelectGameCap = null;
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
      sound.stopBgm();
      matchController.destroy();
      lastSelectGameCap = null;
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
          '참가자가 30초 안에 재접속하지 않아 경기가 종료되었습니다.'
        );
      } else {
        sound.playError();
        showToast(event.message, 'error');
        appendRoomLog(event.message);
      }
    } else if (event?.type === 'opponent_left') {
      if (matchController.isActive()) {
        matchController.handleOpponentDisconnectTimeout('참가자가 방을 나가 경기가 종료되었습니다.');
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

  // 브라우저/모바일 탭 닫기 전 알림 (beforeunload + pagehide 중복 방지)
  let unloadNotifiedForCode = null;
  const notifyTabExit = () => {
    const { code, myRole, myName } = roomManager.getState();
    if (!code || unloadNotifiedForCode === code) return;
    unloadNotifiedForCode = code;
    if (myRole === 'host') {
      network.send('room:host_closed', { reason: '호스트가 브라우저를 닫았습니다.' });
    } else if (myRole === 'guest' || myRole === 'guest2' || myRole === 'guest3') {
      network.send('room:guest_left', { name: myName, role: myRole });
    }
  };
  window.addEventListener('beforeunload', notifyTabExit);
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) notifyTabExit();
  });
}

// ============================================================================
// 방 화면 렌더링 (2인 / 3인 / 4인 자동 전환)
// ============================================================================

function renderPlayerSlot({
  slotEl,
  avatarEl,
  nameEl,
  readyEl,
  presenceEl,
  player,
  isSelf,
  disconnectSeconds,
  emptyTitle,
}) {
  if (!slotEl) return;
  if (player) {
    slotEl.classList.remove('is-empty');
    slotEl.classList.toggle('is-ready', Boolean(player.ready));
    avatarEl.textContent = player.name.charAt(0).toUpperCase();
    nameEl.textContent = isSelf ? `${player.name} (나)` : player.name;
    readyEl.textContent = player.ready ? '준비 완료 ✓' : '준비 대기 중';
    presenceEl.textContent = player.online
      ? '접속 중'
      : disconnectSeconds !== null
        ? `재접속 대기 ${disconnectSeconds}초`
        : '연결 끊김';
    presenceEl.className = `presence-text ${player.online ? 'is-online' : 'is-warning'}`;
  } else {
    slotEl.classList.add('is-empty');
    slotEl.classList.remove('is-ready');
    avatarEl.textContent = '?';
    nameEl.textContent = emptyTitle;
    readyEl.textContent = '방 코드나 초대 링크를 보내주세요';
    presenceEl.textContent = '대기 중';
    presenceEl.className = 'presence-text';
  }
}

function renderRoom(state) {
  const cap = normalizeMaxPlayers(state.maxPlayers);
  const roles = getRolesForMaxPlayers(cap);
  const is3P = cap === 3;
  const is4P = cap === 4;

  populateGameSelect(cap);

  dom.roomCodeDisplay.textContent = state.code || '-----';
  if (dom.roomCapBadge) {
    dom.roomCapBadge.textContent = `${cap}인 방`;
    dom.roomCapBadge.classList.toggle('is-3p', is3P);
    dom.roomCapBadge.classList.toggle('is-4p', is4P);
  }
  dom.transportModeLabel.textContent = network.getModeLabel();

  if (dom.versusBoard) {
    dom.versusBoard.classList.toggle('is-3p', is3P);
    dom.versusBoard.classList.toggle('is-4p', is4P);
  }
  if (dom.vsDivider1) dom.vsDivider1.hidden = is4P;
  if (dom.vsDivider2) dom.vsDivider2.hidden = !is3P;
  if (dom.slotGuest2) dom.slotGuest2.hidden = cap < 3;
  if (dom.vsDivider3) dom.vsDivider3.hidden = true;
  if (dom.slotGuest3) dom.slotGuest3.hidden = cap < 4;

  renderPlayerSlot({
    slotEl: dom.slotHost,
    avatarEl: dom.hostAvatar,
    nameEl: dom.hostName,
    readyEl: dom.hostReadyState,
    presenceEl: dom.hostPresenceText,
    player: state.host,
    isSelf: state.myRole === 'host',
    disconnectSeconds: state.opponentDisconnectSeconds,
    emptyTitle: '대기 중...',
  });

  renderPlayerSlot({
    slotEl: dom.slotGuest,
    avatarEl: dom.guestAvatar,
    nameEl: dom.guestName,
    readyEl: dom.guestReadyState,
    presenceEl: dom.guestPresenceText,
    player: state.guest,
    isSelf: state.myRole === 'guest',
    disconnectSeconds: state.opponentDisconnectSeconds,
    emptyTitle: '친구를 기다리는 중',
  });

  if (cap >= 3) {
    renderPlayerSlot({
      slotEl: dom.slotGuest2,
      avatarEl: dom.guest2Avatar,
      nameEl: dom.guest2Name,
      readyEl: dom.guest2ReadyState,
      presenceEl: dom.guest2PresenceText,
      player: state.guest2,
      isSelf: state.myRole === 'guest2',
      disconnectSeconds: state.opponentDisconnectSeconds,
      emptyTitle: '3번째 친구 대기 중',
    });
  }

  if (cap >= 4) {
    renderPlayerSlot({
      slotEl: dom.slotGuest3,
      avatarEl: dom.guest3Avatar,
      nameEl: dom.guest3Name,
      readyEl: dom.guest3ReadyState,
      presenceEl: dom.guest3PresenceText,
      player: state.guest3,
      isSelf: state.myRole === 'guest3',
      disconnectSeconds: state.opponentDisconnectSeconds,
      emptyTitle: '4번째 친구 대기 중',
    });
  }

  // 버튼 및 상태 메시지
  dom.btnToggleReady.textContent = state.myReady ? '준비 취소' : '준비 완료';
  dom.btnToggleReady.className = state.myReady ? 'btn-secondary btn-lg' : 'btn-primary btn-lg';

  const isHost = state.myRole === 'host';
  const onlineCount = roles.reduce((acc, r) => acc + (state[r]?.online ? 1 : 0), 0);
  const allPresent = onlineCount >= cap;
  const allReady = allPresent && roles.every((r) => Boolean(state[r]?.ready));

  const isAllrounder = state.mode === 'allrounder';
  const pickedList = Array.isArray(state.allrounderGames) ? state.allrounderGames : [];
  const selectedGameObj = getGameById(state.gameId);
  const canPlaySelected = isAllrounder
    ? pickedList.length >= 3 && pickedList.length <= 7
    : Boolean(selectedGameObj?.playable);

  dom.btnStartMatch.hidden = !isHost;
  dom.btnStartMatch.disabled = !allReady || !canPlaySelected;

  if (!allPresent) {
    dom.roomStatusTitle.textContent = `참가자 입장을 기다리고 있습니다 (${onlineCount}/${cap}명)`;
    dom.roomStatusDesc.textContent =
      '초대 링크 복사 버튼을 눌러 친구들의 폰이나 PC 브라우저에서 열어 보세요.';
  } else if (!allReady) {
    dom.roomStatusTitle.textContent = `${cap}명이 모두 입장했습니다!`;
    dom.roomStatusDesc.textContent =
      '모두 "준비 완료" 버튼을 누르면 호스트가 대결을 시작할 수 있습니다.';
  } else if (!canPlaySelected) {
    dom.roomStatusTitle.textContent = '종합 대결 게임을 3~7개 선택해 주세요';
    dom.roomStatusDesc.textContent = isHost
      ? `현재 ${pickedList.length}개 선택됨 · 3~7개 게임을 고르면 대결을 시작할 수 있습니다.`
      : '호스트가 종합 대결 게임 목록을 고르고 있습니다.';
  } else {
    dom.roomStatusTitle.textContent = `${cap}명 전원 준비 완료!`;
    dom.roomStatusDesc.textContent = isHost
      ? '"대결 시작" 버튼을 누르면 3초 카운트다운 후 바로 시작됩니다!'
      : '호스트가 대결을 시작하기를 기다리고 있습니다.';
  }

  // 방 설정 (호스트만 조작 가능)
  const validGameId =
    selectedGameObj && normalizeMaxPlayers(selectedGameObj.players) === cap
      ? state.gameId
      : DEFAULT_GAME_BY_CAP[cap] || dom.selectGame.options[0]?.value || '';

  dom.selectMode.value = state.mode;
  dom.selectGame.value = validGameId;
  dom.selectOmokTimeout.value = state.omokTimeoutRule || 'random';
  dom.selectMode.disabled = !isHost;
  dom.selectGame.disabled = !isHost;
  dom.selectOmokTimeout.disabled = !isHost;

  dom.singleGameGroup.hidden = isAllrounder;
  dom.allrounderPanel.hidden = !isAllrounder;
  dom.omokRuleGroup.hidden =
    cap !== 2
      ? true
      : isAllrounder
        ? !pickedList.includes('omok')
        : validGameId !== 'omok';
  dom.settingsLockNote.textContent = isHost ? '호스트 권한 · 변경 시 즉시 동기화' : '호스트만 변경 가능';

  if (isAllrounder) {
    renderAllrounderPicker(pickedList, isHost, cap);
    dom.selectedGamePreview.innerHTML = '';
    const titleEl = document.createElement('div');
    titleEl.className = 'preview-title';
    titleEl.textContent = `🏆 ${cap}인 종합 대결 (${pickedList.length}종 연속 승부)`;

    const metaEl = document.createElement('div');
    metaEl.className = 'preview-meta';
    metaEl.textContent = '승리 1점 · 무승부 0.5점 · 동점 시 서든데스 결승';

    const listEl = document.createElement('p');
    listEl.className = 'preview-text';
    listEl.textContent = pickedList
      .map((id, idx) => {
        const g = getGameById(id);
        return g ? `${idx + 1}. ${g.icon}${g.name}` : id;
      })
      .join('  ·  ');

    dom.selectedGamePreview.append(titleEl, metaEl, listEl);
  } else {
    const game = getGameById(validGameId);
    if (game) {
      dom.selectedGamePreview.innerHTML = '';
      const titleEl = document.createElement('div');
      titleEl.className = 'preview-title';
      titleEl.textContent = `${game.icon} ${game.name}`;

      const metaEl = document.createElement('div');
      metaEl.className = 'preview-meta';
      metaEl.textContent = `${game.players || 2}인 게임 · ${game.categoryLabel} · ${game.duration}`;

      const descEl = document.createElement('p');
      descEl.className = 'preview-text';
      descEl.textContent = game.description;

      const ctrlEl = document.createElement('p');
      ctrlEl.className = 'preview-text';
      ctrlEl.textContent = `조작: ${game.controls}`;

      dom.selectedGamePreview.append(titleEl, metaEl, descEl, ctrlEl);
    }
  }
}

function renderAllrounderPicker(pickedList, isHost, maxPlayers = 2) {
  dom.allrounderCount.textContent = `${pickedList.length} / 7 선택 (최소 3개)`;
  dom.arRandomBtns.forEach((b) => {
    b.disabled = !isHost;
  });

  dom.allrounderGameList.innerHTML = '';
  getGames('all', maxPlayers).forEach((game) => {
    const selected = pickedList.includes(game.id);
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `ar-chip${selected ? ' is-selected' : ''}`;
    chip.disabled = !isHost;
    chip.textContent = `${selected ? '✓ ' : ''}${game.icon} ${game.name}`;
    chip.addEventListener('click', () => {
      if (!isHost) return;
      let next = [...pickedList];
      if (selected) {
        next = next.filter((id) => id !== game.id);
      } else {
        if (next.length >= 7) {
          sound.playError();
          showToast('종합 대결은 최대 7개까지 선택할 수 있습니다.', 'error');
          return;
        }
        next.push(game.id);
      }
      sound.playClick();
      roomManager.updateSettings({ allrounderGames: next });
    });
    dom.allrounderGameList.appendChild(chip);
  });
}

function showFloatingEmote(role, emoji) {
  const slotMap = {
    host: dom.hostEmoteSlot,
    guest: dom.guestEmoteSlot,
    guest2: dom.guest2EmoteSlot,
    guest3: dom.guest3EmoteSlot,
  };
  const slot = slotMap[role] || dom.guestEmoteSlot;
  if (!slot) return;
  slot.innerHTML = '';
  const bubble = document.createElement('div');
  bubble.className = 'emote-bubble';
  bubble.textContent = emoji;
  slot.appendChild(bubble);
  setTimeout(() => {
    if (bubble.parentElement === slot) bubble.remove();
  }, 1900);
}

function appendChatLine(role, name, text) {
  const list = dom.roomEventList;
  if (!list) return;
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const li = document.createElement('li');
  const timeSpan = document.createElement('span');
  timeSpan.className = 'event-time';
  timeSpan.textContent = time;

  const msgWrap = document.createElement('span');
  const nameSpan = document.createElement('span');
  const validRoles = ['host', 'guest', 'guest2', 'guest3'];
  const roleCls = validRoles.includes(role) ? `is-${role}` : 'is-guest';
  nameSpan.className = `chat-msg-name ${roleCls}`;
  nameSpan.textContent = `${name}:`;
  msgWrap.append(nameSpan, document.createTextNode(` ${text}`));

  li.append(timeSpan, msgWrap);
  list.prepend(li);

  while (list.children.length > 35) {
    list.lastElementChild.remove();
  }
}

// ============================================================================
// 유틸리티
// ============================================================================

async function createRoomWithGame(gameId = 'omok', maxPlayers = 2) {
  if (isBusy) return;
  const nickname = getValidatedNickname();
  if (!nickname) return;

  const cap = normalizeMaxPlayers(maxPlayers);
  setBusy(true, '방 만드는 중...');
  try {
    clearRoomLog();
    lastSelectGameCap = null;
    const roomState = await roomManager.createRoom(nickname, { gameId, maxPlayers: cap });
    sound.playJoin();
    setRoomCodeInUrl(roomState.code);
    showView('room');
    updatePingIndicator(true, null);
    renderRoom(roomState);
    const chosen = getGameById(gameId);
    showToast(
      `${cap}인 방 ${roomState.code} 생성 완료!${chosen ? ` (${chosen.icon} ${chosen.name})` : ''}`,
      'success'
    );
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
}

function setBusy(busy, label = '') {
  isBusy = busy;
  dom.btnCreateRoom.disabled = busy;
  dom.btnJoinRoom.disabled = busy;
  dom.btnCreateRoom.textContent =
    busy && label === '방 만드는 중...'
      ? label
      : `${selectedCreatePlayers}인 새 방 만들기`;
  dom.btnJoinRoom.textContent = busy && label === '입장 중...' ? label : '방 입장';
}

function confirmLeaveRoom() {
  const isHost = roomManager.getState().myRole === 'host';
  openModal({
    title: '방에서 나가시겠습니까?',
    bodyElements: [
      isHost
        ? '호스트가 나가면 방이 닫히고 모든 참가자에게 종료 안내가 표시됩니다.'
        : '방을 나가면 로비 화면으로 돌아갑니다.',
    ],
    actions: [
      { label: '취소', variant: 'secondary', onClick: closeModal },
      {
        label: '방 나가기',
        variant: 'primary',
        onClick: async () => {
          closeModal();
          lastSelectGameCap = null;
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
