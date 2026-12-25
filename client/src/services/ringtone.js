/**
 * Web Audio API Ringtone & Ringback Engine for Hams PWA
 * Zero external audio files needed — works offline and unlocks cleanly on first tap.
 */

let audioCtx = null;
let ringInterval = null;
let vibrateInterval = null;
let activeMode = null; // 'incoming' | 'outgoing' | null

function getCtx() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

// Unlock AudioContext on first user interaction so incoming calls can ring immediately
export function primeAudioEngine() {
  const unlock = () => {
    const ctx = getCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function playNote(ctx, freq, startOffset, duration, peakGain = 0.18, type = 'sine') {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

// Warm WhatsApp-like melodic double-chime ringtone
function playIncomingCycle() {
  const ctx = getCtx();
  if (!ctx) return;
  // Pattern: pleasant harmonic chime pair (E5 -> G#5 -> B5, then repeat softly)
  playNote(ctx, 659.25, 0.0, 0.24, 0.2, 'sine');
  playNote(ctx, 830.61, 0.14, 0.26, 0.18, 'sine');
  playNote(ctx, 987.77, 0.28, 0.38, 0.16, 'triangle');

  playNote(ctx, 659.25, 0.72, 0.24, 0.18, 'sine');
  playNote(ctx, 830.61, 0.86, 0.26, 0.16, 'sine');
  playNote(ctx, 1174.66, 1.0, 0.45, 0.15, 'triangle');
}

// Subtle authentic phone ringback tone for the caller ("toot... toot...")
function playOutgoingCycle() {
  const ctx = getCtx();
  if (!ctx) return;
  playNote(ctx, 425, 0.0, 0.95, 0.07, 'sine');
  playNote(ctx, 450, 0.0, 0.95, 0.05, 'sine');
}

export function startIncomingRing() {
  if (activeMode === 'incoming') return;
  stopAllTones();
  activeMode = 'incoming';

  playIncomingCycle();
  ringInterval = setInterval(playIncomingCycle, 2400);

  if (navigator.vibrate) {
    navigator.vibrate([450, 220, 450, 1200]);
    vibrateInterval = setInterval(() => {
      navigator.vibrate?.([450, 220, 450, 1200]);
    }, 2400);
  }
}

export function startOutgoingRingback() {
  if (activeMode === 'outgoing') return;
  stopAllTones();
  activeMode = 'outgoing';

  playOutgoingCycle();
  ringInterval = setInterval(playOutgoingCycle, 3200);
}

export function stopAllTones() {
  activeMode = null;
  if (ringInterval) {
    clearInterval(ringInterval);
    ringInterval = null;
  }
  if (vibrateInterval) {
    clearInterval(vibrateInterval);
    vibrateInterval = null;
  }
  if (navigator.vibrate) {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }
}
