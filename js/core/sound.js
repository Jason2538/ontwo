/**
 * Web Audio API 기반 효과음 + 선택적 네온 아케이드 BGM 모듈 (외부 파일 없음)
 */
const STORAGE_KEY = 'duel_arena_muted';

class SoundManager {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem(STORAGE_KEY) === 'true';
    this.bgmTimer = null;
    this.bgmStep = 0;
    this.bgmEnabled = false;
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
    if (this.muted) {
      this.stopBgm();
    } else {
      this.playClick();
    }
    return this.muted;
  }

  startBgm() {
    if (this.muted || this.bgmTimer) return;
    this.bgmEnabled = true;
    // 부드러운 신스웨이브 아르페지오 루프 (낮은 볼륨으로 게임 집중 유지)
    const notes = [220, 261.63, 329.63, 392.0, 329.63, 261.63, 196.0, 246.94];
    this.bgmTimer = setInterval(() => {
      if (this.muted || document.visibilityState === 'hidden') return;
      const freq = notes[this.bgmStep % notes.length];
      this.bgmStep += 1;
      this.playTone(freq, 0.22, 'sine', 0.028);
    }, 340);
  }

  stopBgm() {
    this.bgmEnabled = false;
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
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

  playCountdown(step) {
    if (step > 0) {
      this.playTone(480, 0.09, 'triangle', 0.11);
    } else {
      this.playTone(880, 0.18, 'triangle', 0.14);
    }
  }

  playStone() {
    this.playTone(310, 0.045, 'triangle', 0.13, 0);
    this.playTone(180, 0.06, 'sine', 0.11, 0.015);
  }

  playDrop() {
    this.playTone(420, 0.05, 'sine', 0.1, 0);
    this.playTone(260, 0.08, 'triangle', 0.12, 0.04);
  }

  playHit() {
    this.playTone(660, 0.05, 'square', 0.07, 0);
    this.playTone(880, 0.07, 'triangle', 0.09, 0.03);
  }

  playBounce() {
    this.playTone(460, 0.04, 'triangle', 0.08);
  }

  playExplode() {
    this.playTone(160, 0.16, 'sawtooth', 0.12, 0);
    this.playTone(95, 0.22, 'sawtooth', 0.11, 0.06);
  }

  playScore() {
    this.playTone(587.33, 0.08, 'triangle', 0.11, 0);
    this.playTone(880, 0.14, 'triangle', 0.12, 0.08);
  }

  playTick() {
    this.playTone(720, 0.04, 'sine', 0.07);
  }

  playError() {
    this.playTone(220, 0.14, 'sawtooth', 0.08, 0);
    this.playTone(170, 0.18, 'sawtooth', 0.08, 0.1);
  }

  playVictory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, 0.15, 'triangle', 0.13, idx * 0.09);
    });
  }

  playDefeat() {
    const notes = [392.0, 349.23, 311.13, 261.63];
    notes.forEach((n, idx) => {
      this.playTone(n, 0.16, 'sine', 0.1, idx * 0.11);
    });
  }
}

export const sound = new SoundManager();
