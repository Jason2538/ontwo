/**
 * 화면 전환(뷰 라우터) 및 ?room=ABCDE URL 초대 링크 유틸리티
 */
const VIEW_IDS = {
  home: 'view-home',
  room: 'view-room',
  game: 'view-game',
};

let currentView = 'home';

export function showView(viewName) {
  if (!VIEW_IDS[viewName]) return;
  currentView = viewName;

  Object.entries(VIEW_IDS).forEach(([name, domId]) => {
    const el = document.getElementById(domId);
    if (!el) return;
    el.classList.toggle('is-active', name === viewName);
  });

  window.scrollTo({ top: 0, behavior: 'auto' });
}

export function getCurrentView() {
  return currentView;
}

export function getRoomCodeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room');
  if (!raw) return '';
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

export function setRoomCodeInUrl(code) {
  const url = new URL(window.location.href);
  if (code) {
    url.searchParams.set('room', code);
  } else {
    url.searchParams.delete('room');
  }
  window.history.replaceState({}, '', url.toString());
}

export function buildInviteUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.toString();
}
