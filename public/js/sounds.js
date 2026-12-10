/**
 * Pixel UI sounds.
 *
 * Every sound is synthesised live with the Web Audio API from a handful of
 * oscillators — there are no audio files, no third-party libraries and no
 * network requests, so nothing here can ever be a paid service or a remote
 * dependency. The result is a small, chip-tune palette that matches the pixel
 * look of the app.
 *
 * The preference lives in localStorage (`twenty_sounds`) and is completely
 * independent of notification delivery: turning sounds off never changes what
 * notifications are produced or delivered, and turning notifications off never
 * changes the sound preference. It stores:
 *   { enabled: boolean, volume: 0..1, sounds: { <id>: boolean } }
 *
 * Autoplay safety: browsers only allow audio to start after a real user
 * gesture. The AudioContext is created lazily and stays inert until the first
 * pointer/key event resumes it, so we never trigger an autoplay warning and
 * never play a sound from a background poll on a page the person has not
 * touched. Nothing is ever played twice within a few milliseconds, so a burst
 * of events cannot machine-gun the speakers.
 */

import { t } from './i18n.js';

const STORAGE_KEY = 'twenty_sounds';
const MIN_GAP_MS = 45;     // never repeat the same sound faster than this
const MIN_ANY_GAP_MS = 15; // tiny global floor between any two sounds

/* ------------------------------------------------------------------ */
/* The sound catalogue                                                 */
/* ------------------------------------------------------------------ */

/**
 * Each entry has a stable id, a translated label and an icon for Settings, plus
 * a `synth(ctx, out, base)` that schedules its notes starting at `base` (a
 * time in seconds on the AudioContext clock).
 */
export const SOUNDS = [
  {
    id: 'click',
    icon: 'click',
    labelKey: 'sounds.click',
    // A single short blip for taps and small confirmations.
    synth: (ctx, out, base) => blip(ctx, out, base, 660, 0.05, 'square', 0.18),
  },
  {
    id: 'nav',
    icon: 'compass',
    labelKey: 'sounds.nav',
    // A soft two-step rise for moving between screens.
    synth: (ctx, out, base) => {
      blip(ctx, out, base + 0.0, 523, 0.05, 'square', 0.14);
      blip(ctx, out, base + 0.06, 784, 0.07, 'square', 0.14);
    },
  },
  {
    id: 'like',
    icon: 'heart',
    labelKey: 'sounds.like',
    // A bright rising pair for a like.
    synth: (ctx, out, base) => {
      blip(ctx, out, base + 0.0, 740, 0.06, 'triangle', 0.22);
      blip(ctx, out, base + 0.07, 1109, 0.09, 'triangle', 0.20);
    },
  },
  {
    id: 'comment',
    icon: 'chat',
    labelKey: 'sounds.comment',
    // Three quick notes for a new comment.
    synth: (ctx, out, base) => {
      blip(ctx, out, base + 0.0, 587, 0.05, 'square', 0.16);
      blip(ctx, out, base + 0.07, 698, 0.05, 'square', 0.16);
      blip(ctx, out, base + 0.14, 880, 0.08, 'square', 0.16);
    },
  },
  {
    id: 'message',
    icon: 'send',
    labelKey: 'sounds.message',
    // A gentle incoming-message blip.
    synth: (ctx, out, base) => {
      blip(ctx, out, base + 0.0, 659, 0.07, 'triangle', 0.22);
      blip(ctx, out, base + 0.09, 988, 0.10, 'triangle', 0.18);
    },
  },
  {
    id: 'send',
    icon: 'send',
    labelKey: 'sounds.send',
    // A short downward "whoosh" for sending.
    synth: (ctx, out, base) => sweep(ctx, out, base, 880, 520, 0.12, 'sine', 0.16),
  },
  {
    id: 'notification',
    icon: 'bell',
    labelKey: 'sounds.notification',
    // A small three-note chime for a general notification.
    synth: (ctx, out, base) => {
      blip(ctx, out, base + 0.0, 784, 0.08, 'sine', 0.20);
      blip(ctx, out, base + 0.10, 988, 0.08, 'sine', 0.18);
      blip(ctx, out, base + 0.20, 1175, 0.12, 'sine', 0.16);
    },
  },
  {
    id: 'post',
    icon: 'imagePlus',
    labelKey: 'sounds.post',
    // An ascending arpeggio for a successful post.
    synth: (ctx, out, base) => {
      blip(ctx, out, base + 0.0, 523, 0.06, 'triangle', 0.18);
      blip(ctx, out, base + 0.08, 659, 0.06, 'triangle', 0.18);
      blip(ctx, out, base + 0.16, 784, 0.10, 'triangle', 0.18);
    },
  },
  {
    id: 'success',
    icon: 'check',
    labelKey: 'sounds.success',
    synth: (ctx, out, base) => {
      blip(ctx, out, base + 0.0, 659, 0.06, 'triangle', 0.16);
      blip(ctx, out, base + 0.08, 988, 0.10, 'triangle', 0.16);
    },
  },
  {
    id: 'error',
    icon: 'close',
    labelKey: 'sounds.error',
    // A low descending buzz for something going wrong.
    synth: (ctx, out, base) => sweep(ctx, out, base, 320, 150, 0.20, 'sawtooth', 0.14),
  },
  {
    id: 'toggle',
    icon: 'switch',
    labelKey: 'sounds.toggle',
    synth: (ctx, out, base) => blip(ctx, out, base, 440, 0.04, 'square', 0.14),
  },
  {
    id: 'upload',
    icon: 'upload',
    labelKey: 'sounds.upload',
    synth: (ctx, out, base) => {
      blip(ctx, out, base + 0.0, 587, 0.05, 'square', 0.14);
      blip(ctx, out, base + 0.07, 880, 0.07, 'square', 0.14);
    },
  },
];

const SOUND_IDS = SOUNDS.map((s) => s.id);
const SOUND_BY_ID = new Map(SOUNDS.map((s) => [s.id, s]));

/* ------------------------------------------------------------------ */
/* Audio primitives                                                    */
/* ------------------------------------------------------------------ */

let ctx = null;
let master = null;
let unlocked = false;
const lastPlayed = new Map();
let lastAny = 0;

function ensureContext() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
    master = null;
  }
  return ctx;
}

/** One short tone with a tiny attack/decay so it never clicks the speaker. */
function blip(audio, out, when, freq, dur, type, peak) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, when);
  const attack = 0.004;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), when + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  osc.connect(gain).connect(out);
  osc.start(when);
  osc.stop(when + dur + 0.02);
}

/** A tone whose pitch glides from `from` to `to`. */
function sweep(audio, out, when, from, to, dur, type, peak) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, when);
  osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), when + dur);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  osc.connect(gain).connect(out);
  osc.start(when);
  osc.stop(when + dur + 0.02);
}

/* ------------------------------------------------------------------ */
/* Preferences                                                         */
/* ------------------------------------------------------------------ */

function defaultPrefs() {
  const sounds = {};
  for (const id of SOUND_IDS) sounds[id] = true;
  return { enabled: true, volume: 0.6, sounds };
}

let prefs = readPrefs();

function readPrefs() {
  const base = defaultPrefs();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    const merged = { ...base };
    if (typeof parsed.enabled === 'boolean') merged.enabled = parsed.enabled;
    if (typeof parsed.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 1) {
      merged.volume = parsed.volume;
    }
    if (parsed.sounds && typeof parsed.sounds === 'object') {
      for (const id of SOUND_IDS) {
        if (typeof parsed.sounds[id] === 'boolean') merged.sounds[id] = parsed.sounds[id];
      }
    }
    return merged;
  } catch {
    return base;
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* storage can be unavailable */
  }
}

/** A copy of the current sound preference. */
export function getSoundPrefs() {
  return { enabled: prefs.enabled, volume: prefs.volume, sounds: { ...prefs.sounds } };
}

/** Whether sounds are enabled at all. */
export function soundsEnabled() {
  return prefs.enabled;
}

/** Whether one specific sound is switched on (ignoring the master switch). */
export function isSoundEnabled(id) {
  return prefs.enabled && prefs.sounds[id] !== false;
}

export function setSoundsEnabled(value) {
  prefs.enabled = !!value;
  persist();
}

export function setSoundEnabled(id, value) {
  if (!SOUND_BY_ID.has(id)) return;
  prefs.sounds[id] = !!value;
  persist();
}

export function setVolume(value) {
  const v = Number(value);
  if (!Number.isFinite(v)) return;
  prefs.volume = Math.min(1, Math.max(0, v));
  persist();
}

function effectiveVolume() {
  // A gentle curve so the slider feels natural and never gets painfully loud.
  return Math.pow(prefs.volume, 1.6) * 0.9;
}

/* ------------------------------------------------------------------ */
/* Playback                                                            */
/* ------------------------------------------------------------------ */

/**
 * Mark audio as usable. Called on the first real user gesture; harmless if the
 * browser already allows audio. Exposed so the app shell can attach it once.
 */
export function unlockAudio() {
  const audio = ensureContext();
  if (!audio) return;
  if (audio.state === 'suspended') {
    audio.resume().then(() => { unlocked = true; }).catch(() => {});
  } else {
    unlocked = true;
  }
}

/** True once a gesture has allowed audio to play in this tab. */
export function audioReady() {
  return !!ctx && unlocked && ctx.state === 'running';
}

/**
 * Play a UI sound. Safe to call from anywhere, any number of times: it is a
 * no-op before the first gesture, when sounds are off, when the specific sound
 * is off, and inside the anti-spam gap. Returns true when it actually played.
 */
export function playSound(id) {
  if (!prefs.enabled || prefs.sounds[id] === false) return false;
  if (!ctx || !unlocked || ctx.state !== 'running') return false;
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (now - lastAny < MIN_ANY_GAP_MS) return false;
  const prev = lastPlayed.get(id) || 0;
  if (now - prev < MIN_GAP_MS) return false;
  lastPlayed.set(id, now);
  lastAny = now;

  const def = SOUND_BY_ID.get(id);
  if (!def) return false;
  try {
    const gain = ctx.createGain();
    gain.gain.value = effectiveVolume();
    gain.connect(master);
    def.synth(ctx, gain, ctx.currentTime + 0.01);
    // Tidy up shortly after the longest possible note.
    setTimeout(() => { try { gain.disconnect(); } catch { /* ignore */ } }, 800);
    return true;
  } catch {
    return false;
  }
}

/**
 * Preview a sound for the Settings screen. This deliberately ignores the
 * master and per-sound switches so a person can always hear what they are
 * choosing, but it still needs a prior user gesture (the click itself is one).
 */
export function previewSound(id) {
  const def = SOUND_BY_ID.get(id);
  const audio = ensureContext();
  if (!def || !audio) return false;
  if (audio.state === 'suspended') audio.resume().catch(() => {});
  try {
    const gain = audio.createGain();
    gain.gain.value = Math.max(effectiveVolume(), 0.25);
    gain.connect(master);
    def.synth(audio, gain, audio.currentTime + 0.01);
    setTimeout(() => { try { gain.disconnect(); } catch { /* ignore */ } }, 900);
    return true;
  } catch {
    return false;
  }
}

/** Attach one-time listeners that unlock audio on the first interaction. */
export function initSounds() {
  if (typeof document === 'undefined') return;
  const onGesture = () => {
    unlockAudio();
    if (audioReady()) {
      document.removeEventListener('pointerdown', onGesture);
      document.removeEventListener('keydown', onGesture);
      document.removeEventListener('touchstart', onGesture);
    }
  };
  document.addEventListener('pointerdown', onGesture, { passive: true });
  document.addEventListener('keydown', onGesture);
  document.addEventListener('touchstart', onGesture, { passive: true });
}

/** A human label for a sound id (falls back to the id). */
export function soundLabel(id) {
  const def = SOUND_BY_ID.get(id);
  return def ? t(def.labelKey) : id;
}
