/**
 * 공통 UI 유틸리티 (토스트, 모달, 게임 그리드 렌더링, 핑 표시, 로그)
 */

const toastContainer = document.getElementById('toast-container');
const modalBackdrop = document.getElementById('modal-backdrop');
const modalTitle = document.getElementById('modal-title');
const modalBody = document.getElementById('modal-body');
const modalFooter = document.getElementById('modal-footer');
const modalCloseBtn = document.getElementById('modal-close');

let modalEscapeHandler = null;
let modalOnCloseCallback = null;
let modalCloseTimer = null;

export function showToast(message, type = 'info', durationMs = 2800) {
  if (!toastContainer) return;

  const toast = document.createElement('div');
  toast.className = `toast${type === 'error' ? ' is-error' : type === 'success' ? ' is-success' : ''}`;
  toast.textContent = message;
  toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(6px)';
    toast.style.transition = 'opacity 160ms ease, transform 160ms ease';
    setTimeout(() => toast.remove(), 180);
  }, durationMs);
}

export function openModal({ title, bodyElements = [], actions = [], onClose = null }) {
  if (!modalBackdrop) return;

  modalTitle.textContent = title;
  modalBody.innerHTML = '';
  modalFooter.innerHTML = '';
  modalOnCloseCallback = typeof onClose === 'function' ? onClose : null;

  bodyElements.forEach((el) => {
    if (typeof el === 'string') {
      const p = document.createElement('p');
      p.style.margin = '0';
      p.textContent = el;
      modalBody.appendChild(p);
    } else if (el instanceof Node) {
      modalBody.appendChild(el);
    }
  });

  if (actions.length === 0) {
    actions = [{ label: '확인', variant: 'primary', onClick: closeModal }];
  }

  actions.forEach((act) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = act.variant === 'secondary' ? 'btn-secondary' : 'btn-primary';
    btn.textContent = act.label;
    btn.addEventListener('click', () => {
      if (act.onClick) act.onClick();
    });
    modalFooter.appendChild(btn);
  });

  if (modalCloseTimer) {
    clearTimeout(modalCloseTimer);
    modalCloseTimer = null;
  }
  modalBackdrop.classList.remove('is-closing');
  modalBackdrop.hidden = false;

  if (modalEscapeHandler) {
    window.removeEventListener('keydown', modalEscapeHandler);
  }
  modalEscapeHandler = (e) => {
    if (e.key === 'Escape') closeModal();
  };
  window.addEventListener('keydown', modalEscapeHandler);
}

export function closeModal({ silent = false } = {}) {
  if (!modalBackdrop || modalBackdrop.hidden) return;
  if (modalEscapeHandler) {
    window.removeEventListener('keydown', modalEscapeHandler);
    modalEscapeHandler = null;
  }
  const cb = modalOnCloseCallback;
  modalOnCloseCallback = null;

  if (modalCloseTimer) {
    clearTimeout(modalCloseTimer);
    modalCloseTimer = null;
  }

  modalBackdrop.classList.add('is-closing');
  modalCloseTimer = setTimeout(() => {
    modalCloseTimer = null;
    modalBackdrop.classList.remove('is-closing');
    modalBackdrop.hidden = true;
  }, 150);

  if (!silent && cb) {
    cb();
  }
}

if (modalCloseBtn) {
  modalCloseBtn.addEventListener('click', () => closeModal());
}
if (modalBackdrop) {
  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) closeModal();
  });
}

/**
 * 로비 게임 카드 그리드 렌더링 (Zero-Pill 깔끔한 텍스트 메타데이터)
 */
export function renderGameCatalog(games, onCardClick) {
  const grid = document.getElementById('game-grid');
  if (!grid) return;

  grid.innerHTML = '';

  games.forEach((game, idx) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'game-card is-entering';
    card.style.setProperty('--card-idx', String(Math.min(idx, 14)));

    const head = document.createElement('div');
    head.className = 'game-card-head';

    const icon = document.createElement('span');
    icon.className = 'game-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = game.icon;

    const heading = document.createElement('div');
    heading.className = 'game-card-heading';

    const title = document.createElement('h3');
    title.className = 'game-title';
    title.textContent = game.name;

    const meta = document.createElement('div');
    meta.className = 'game-meta';
    meta.textContent = `${game.categoryLabel} · ${game.duration}`;

    heading.append(title, meta);
    head.append(icon, heading);

    const desc = document.createElement('p');
    desc.className = 'game-desc';
    desc.textContent = game.description;

    card.append(head, desc);
    card.addEventListener('click', () => onCardClick(game));
    grid.appendChild(card);
  });
}

/**
 * 구석 핑 표시기 갱신
 */
export function updatePingIndicator(visible, ms = null) {
  const el = document.getElementById('ping-indicator');
  const val = document.getElementById('ping-value');
  if (!el || !val) return;

  el.hidden = !visible;
  if (!visible) return;

  el.classList.remove('is-medium', 'is-slow');
  if (typeof ms === 'number') {
    val.textContent = `${ms} ms`;
    if (ms >= 180) {
      el.classList.add('is-slow');
    } else if (ms >= 80) {
      el.classList.add('is-medium');
    }
  } else {
    val.textContent = '-- ms';
  }
}

/**
 * 대기실 실시간 연결 로그 추가
 */
export function appendRoomLog(message) {
  const list = document.getElementById('room-event-list');
  if (!list) return;

  const li = document.createElement('li');
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');

  const timeSpan = document.createElement('span');
  timeSpan.className = 'event-time';
  timeSpan.textContent = `${hh}:${mm}:${ss}`;

  const textSpan = document.createElement('span');
  textSpan.textContent = message;

  li.append(timeSpan, textSpan);
  list.prepend(li);

  while (list.children.length > 20) {
    list.lastElementChild.remove();
  }
}

export function clearRoomLog() {
  const list = document.getElementById('room-event-list');
  if (list) list.innerHTML = '';
}
