/**
 * 실시간 20Hz 게임 공통 유틸리티 (가상 조이스틱, D-Pad, 키보드 입력, 보간, SHA-256 커밋 해시)
 * - 텍스트 입력창 포커스 중 키보드 가로채기 방지
 * - 모바일 터치 버튼 pointercancel / blur 시 방향키 고착 방지
 * - 캔버스/조이스틱 이미지 인식(길게 누르기·드래그) 원천 차단
 */

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

export async function sha256Hex(text) {
  if (window.crypto && window.crypto.subtle) {
    const data = new TextEncoder().encode(text);
    const hashBuf = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function randomSalt() {
  if (window.crypto && window.crypto.getRandomValues) {
    const arr = new Uint8Array(8);
    window.crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export class SnapshotInterpolator {
  constructor(tickMs = 50) {
    this.tickMs = tickMs;
    this.prev = null;
    this.curr = null;
    this.receivedAt = 0;
  }

  push(snapshot) {
    this.prev = this.curr || snapshot;
    this.curr = snapshot;
    this.receivedAt = performance.now();
  }

  getAlpha() {
    if (!this.curr) return 1;
    return clamp((performance.now() - this.receivedAt) / this.tickMs, 0, 1);
  }

  reset() {
    this.prev = null;
    this.curr = null;
    this.receivedAt = 0;
  }
}

function isTypingElement(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export function createArcadeControls({
  container,
  mode = 'joystick', // 'joystick' | 'dpad' | 'leftright'
  actionLabel = null,
  onAction = null,
  onDirection = null,
}) {
  const keys = new Set();
  let joyX = 0;
  let joyY = 0;
  let destroyed = false;

  const onKeyDown = (e) => {
    if (isTypingElement(e.target) || isTypingElement(document.activeElement)) return;
    const k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
      e.preventDefault();
    }
    keys.add(k);

    if (onDirection) {
      if (k === 'arrowup' || k === 'w') onDirection(0, -1);
      else if (k === 'arrowdown' || k === 's') onDirection(0, 1);
      else if (k === 'arrowleft' || k === 'a') onDirection(-1, 0);
      else if (k === 'arrowright' || k === 'd') onDirection(1, 0);
    }

    if ((k === ' ' || k === 'enter') && onAction) {
      onAction();
    }
  };

  const onKeyUp = (e) => {
    keys.delete(e.key.toLowerCase());
  };

  const onWindowBlur = () => {
    keys.clear();
    joyX = 0;
    joyY = 0;
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      onWindowBlur();
    }
  };

  window.addEventListener('keydown', onKeyDown, { passive: false });
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);

  const bar = document.createElement('div');
  bar.className = 'touch-controls-bar';
  bar.addEventListener('contextmenu', (e) => e.preventDefault());
  bar.addEventListener('dragstart', (e) => e.preventDefault());

  let joyBase = null;
  let joyKnob = null;
  let activePointerId = null;

  const updateJoyFromPoint = (clientX, clientY) => {
    if (!joyBase || !joyKnob) return;
    const rect = joyBase.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const ratio = dist > maxR ? maxR / dist : 1;
    const nx = (dx * ratio) / maxR;
    const ny = (dy * ratio) / maxR;
    joyX = Math.abs(nx) < 0.08 ? 0 : nx;
    joyY = Math.abs(ny) < 0.08 ? 0 : ny;
    joyKnob.style.transform = `translate(${dx * ratio}px, ${dy * ratio}px)`;
  };

  const resetJoy = () => {
    activePointerId = null;
    joyX = 0;
    joyY = 0;
    if (joyKnob) joyKnob.style.transform = 'translate(0px, 0px)';
  };

  if (mode === 'joystick') {
    joyBase = document.createElement('div');
    joyBase.className = 'virtual-joystick';
    joyBase.draggable = false;
    joyKnob = document.createElement('div');
    joyKnob.className = 'virtual-joystick-knob';
    joyKnob.draggable = false;
    joyBase.appendChild(joyKnob);

    joyBase.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activePointerId = e.pointerId;
      try {
        joyBase.setPointerCapture(e.pointerId);
      } catch {
        // 무시
      }
      updateJoyFromPoint(e.clientX, e.clientY);
    });
    joyBase.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      e.preventDefault();
      updateJoyFromPoint(e.clientX, e.clientY);
    });
    joyBase.addEventListener('pointerup', (e) => {
      if (e.pointerId === activePointerId) resetJoy();
    });
    joyBase.addEventListener('pointercancel', resetJoy);
    joyBase.addEventListener('lostpointercapture', resetJoy);

    bar.appendChild(joyBase);
  } else if (mode === 'dpad') {
    const pad = document.createElement('div');
    pad.className = 'virtual-dpad';
    const dirs = [
      { label: '▲', cls: 'dpad-up', dx: 0, dy: -1 },
      { label: '◀', cls: 'dpad-left', dx: -1, dy: 0 },
      { label: '▶', cls: 'dpad-right', dx: 1, dy: 0 },
      { label: '▼', cls: 'dpad-down', dx: 0, dy: 1 },
    ];
    dirs.forEach((d) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `dpad-btn ${d.cls}`;
      btn.textContent = d.label;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (onDirection) onDirection(d.dx, d.dy);
      });
      pad.appendChild(btn);
    });
    bar.appendChild(pad);
  } else if (mode === 'leftright') {
    const lrWrap = document.createElement('div');
    lrWrap.className = 'virtual-lr';
    const leftBtn = document.createElement('button');
    leftBtn.type = 'button';
    leftBtn.className = 'btn-secondary btn-lg lr-btn';
    leftBtn.textContent = '◀ 왼쪽';
    const rightBtn = document.createElement('button');
    rightBtn.type = 'button';
    rightBtn.className = 'btn-secondary btn-lg lr-btn';
    rightBtn.textContent = '오른쪽 ▶';

    const releaseLeft = () => {
      if (joyX < 0) joyX = 0;
    };
    const releaseRight = () => {
      if (joyX > 0) joyX = 0;
    };

    leftBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      joyX = -1;
    });
    leftBtn.addEventListener('pointerup', releaseLeft);
    leftBtn.addEventListener('pointerleave', releaseLeft);
    leftBtn.addEventListener('pointercancel', releaseLeft);

    rightBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      joyX = 1;
    });
    rightBtn.addEventListener('pointerup', releaseRight);
    rightBtn.addEventListener('pointerleave', releaseRight);
    rightBtn.addEventListener('pointercancel', releaseRight);

    lrWrap.append(leftBtn, rightBtn);
    bar.appendChild(lrWrap);
  }

  let actionBtn = null;
  if (actionLabel && onAction) {
    actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'btn-accent virtual-action-btn';
    actionBtn.textContent = actionLabel;
    actionBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onAction();
    });
    bar.appendChild(actionBtn);
  }

  container.appendChild(bar);

  return {
    getVector() {
      let kx = 0;
      let ky = 0;
      if (keys.has('arrowleft') || keys.has('a')) kx -= 1;
      if (keys.has('arrowright') || keys.has('d')) kx += 1;
      if (keys.has('arrowup') || keys.has('w')) ky -= 1;
      if (keys.has('arrowdown') || keys.has('s')) ky += 1;

      const x = kx !== 0 || ky !== 0 ? kx : joyX;
      const y = kx !== 0 || ky !== 0 ? ky : joyY;
      const len = Math.hypot(x, y);
      if (len > 1) return { x: x / len, y: y / len };
      return { x, y };
    },
    setActionCooldown(ratio, text) {
      if (!actionBtn) return;
      actionBtn.disabled = ratio > 0;
      if (text) actionBtn.textContent = text;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      bar.remove();
    },
  };
}
