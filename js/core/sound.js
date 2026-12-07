/**
 * Web Audio API 기반 효과음 모듈 (외부 오디오 파일 없음)
 */
const STORAGE_KEY = 'duel_arena_muted';

class SoundManager {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem(STORAGE_KEY) === 'true';
  }

  ensureContext() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  isMuted() {
    return this.muted;
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem(STORAGE_KEY, String(this.muted));
    if (!this.muted) {
      this.playClick();
    }
    return this.muted;
  }

  playTone(freq, duration = 0.08, type = 'sine', gainPeak = 0.12, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playClick() {
    this.playTone(540, 0.05, 'triangle', 0.08);
  }

  playJoin() {
    this.playTone(523.25, 0.09, 'sine', 0.11, 0);
    this.playTone(659.25, 0.12, 'sine', 0.11, 0.08);
  }

  playReady(isReady) {
    if (isReady) {
      this.playTone(587.33, 0.08, 'triangle', 0.1, 0);
      this.playTone(880, 0.14, 'triangle', 0.12, 0.07);
    } else {
      this.playTone(440, 0.08, 'triangle', 0.08, 0);
      this.playTone(349.23, 0.1, 'triangle', 0.08, 0.06);
    }
  }

  playError() {
    this.playTone(220, 0.14, 'sawtooth', 0.08, 0);
    this.playTone(170, 0.18, 'sawtooth', 0.08, 0.1);
  }

  playVictory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, 0.14, 'triangle', 0.12, idx * 0.09);
    });
  }
}

export const sound = new SoundManager();
