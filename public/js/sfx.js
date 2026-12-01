const STORAGE_KEY = 'twenty_sfx';

let ctx = null;
let enabled = readStored();

function readStored() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function getContext() {
  if (ctx) return ctx;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    ctx = new AudioCtx();
  } catch {
    return null;
  }
  return ctx;
}

function beep(freq, endFreq, duration, type = 'square', gainVal = 0.024, delay = 0) {
  const audio = getContext();
  if (!audio) return;
  if (audio.state === 'suspended') {
    audio.resume().catch(() => {});
  }
  const now = audio.currentTime + delay;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq && endFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainVal, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(now);
  osc.stop(now + duration + 0.005);
}

export function isSfxEnabled() {
  return enabled;
}

export function setSfxEnabled(next) {
  enabled = Boolean(next);
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {}
  if (enabled) playSfx('click');
}

export function playSfx(kind = 'click') {
  if (!enabled) return;
  try {
    if (kind === 'click') {
      beep(680, 460, 0.028, 'square', 0.018);
    } else if (kind === 'like') {
      beep(523, 523, 0.045, 'triangle', 0.032, 0);
      beep(784, 880, 0.065, 'square', 0.022, 0.04);
    } else if (kind === 'unlike') {
      beep(440, 320, 0.045, 'triangle', 0.024);
    } else if (kind === 'send') {
      beep(587, 587, 0.04, 'triangle', 0.028, 0);
      beep(880, 988, 0.06, 'square', 0.02, 0.038);
    } else if (kind === 'success') {
      beep(523, 523, 0.045, 'triangle', 0.026, 0);
      beep(659, 784, 0.07, 'triangle', 0.028, 0.045);
    } else if (kind === 'error') {
      beep(240, 170, 0.07, 'triangle', 0.03, 0);
      beep(190, 130, 0.08, 'triangle', 0.026, 0.065);
    } else if (kind === 'open') {
      beep(420, 580, 0.036, 'triangle', 0.02);
    }
  } catch {}
}

export function initSfx() {
  document.addEventListener('click', (event) => {
    if (!enabled) return;
    const target = event.target instanceof Element ? event.target.closest('button, .nav-item, .btn, .tab, .choice-option, .theme-option, .reaction-option, .carousel-arrow, .icon-btn, a.brand') : null;
    if (!target || target.disabled || target.dataset.sfx === 'custom') return;
    playSfx('click');
  });
}
