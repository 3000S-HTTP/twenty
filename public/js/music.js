/**
 * Music posts and image-post clips.
 *
 * Two uses, one module:
 *   * A standalone Music Post — artwork, title, artist and a playable track.
 *   * An optional 30–45s clip attached to an image post.
 *
 * The clip is produced in the browser from audio the author already chose (a
 * file they picked, or their own profile song). The original audio is never
 * modified: trimming only decides which bytes are uploaded for this post. When
 * a source cannot be decoded (a protected or unsupported stream) trimming is
 * simply unavailable and the original is used as-is — nothing is bypassed,
 * extracted or downloaded from anywhere the browser could not already play.
 */
import { el, icon, openModal } from './ui.js';
import { t, formatNumber } from './i18n.js';
import { compressAudio, CompressionError } from './media.js';
import { onRouteCleanup } from './store.js';

export const MAX_CLIP_SECONDS = 45;
export const MIN_CLIP_SECONDS = 30;
export const DEFAULT_CLIP_SECONDS = 30;
/** Matches the server's per-upload audio ceiling; larger files are compressed
 *  with the exact same engine the profile music upload uses. */
export const MAX_AUDIO_BYTES = 5_000_000;

export function formatClock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------ */
/* Shared single-track playback                                        */
/* ------------------------------------------------------------------ */

/** Only one track plays at a time across the whole app. */
let currentAudio = null;

/** Pause whichever track is active and release the shared playback slot. */
export function stopPlayback() {
  const audio = currentAudio;
  currentAudio = null;
  if (!audio) return;
  try { audio.pause(); } catch { /* ignore */ }
}

/** Claim the single playback slot: any other track is paused first. */
function claimPlayback(audio) {
  if (currentAudio && currentAudio !== audio) {
    try { currentAudio.pause(); } catch { /* ignore */ }
  }
  currentAudio = audio;
  try {
    window.dispatchEvent(new CustomEvent('twenty:sound-claimed', { detail: { source: 'music' } }));
  } catch { /* ignore */ }
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** The playable window of a track: `clipEnd` is an absolute source offset. */
function clipWindow(music) {
  const startAt = Math.max(0, Number(music && music.clipStart) || 0);
  const rawEnd = music && music.clipEnd !== null && music.clipEnd !== undefined && music.clipEnd !== ''
    ? Number(music.clipEnd) : null;
  const endAt = rawEnd !== null && Number.isFinite(rawEnd) && rawEnd > startAt ? rawEnd : null;
  return { startAt, endAt };
}

/** Seconds left in the window before metadata arrives. */
function storedWindowLength(music, startAt, endAt) {
  if (endAt !== null) return Math.max(0, endAt - startAt);
  const stored = positiveNumber(music && music.duration);
  return stored ? Math.max(0, stored - startAt) : 0;
}

/**
 * One lazy <audio> controller shared by the profile song, Music Post players
 * and image-post chips. It reports real media events only:
 *   loading   – play requested, waiting for the first frame
 *   buffering – stalled after playback started (`waiting`)
 *   playing   – sound is advancing
 *   paused    – stopped by the listener or by another track claiming playback
 *   ended     – natural end, or a clip reached its end bound and rewound
 *   error     – the media could not be loaded or played
 * A frame loop runs only while sound is playing so the bar moves smoothly and
 * a clip stops at its exact end; `timeupdate` remains the backstop for hidden
 * tabs and reduced-motion browsers that skip frames.
 */
export function createTrackController({
  url = '', startAt = 0, endAt = null, duration = 0, preload = 'none',
  onState, onProgress, onError,
} = {}) {
  const start = Math.max(0, Number(startAt) || 0);
  const rawEnd = endAt === null || endAt === undefined || endAt === '' ? null : Number(endAt);
  const end = Number.isFinite(rawEnd) && rawEnd > start ? rawEnd : null;
  const knownDuration = positiveNumber(duration);

  let audio = null;
  let state = 'idle';
  let frame = 0;
  let pendingSeek = null;
  let pendingRatio = null;
  let notifiedError = false;
  let disposed = false;
  // Monotonic token for play requests: a stale play() promise must never
  // override a newer pause/toggle/retry/dispose decision.
  let playSeq = 0;
  const listeners = [];

  const ready = () => !!audio && audio.readyState >= 1 && positiveNumber(audio.duration) > 0;

  const totalSeconds = () => {
    if (!ready()) return end !== null ? end - start : knownDuration;
    const mediaDuration = positiveNumber(audio.duration);
    if (end !== null) return Math.max(0, Math.min(end, mediaDuration) - start);
    return Math.max(0, mediaDuration - start);
  };

  const emitProgress = () => {
    if (!onProgress) return;
    const total = totalSeconds();
    if (!ready() || !Number.isFinite(audio.currentTime)) {
      onProgress({ elapsed: 0, total, ratio: 0, ready: false });
      return;
    }
    const span = Math.max(0.001, total);
    const elapsed = clampNumber(audio.currentTime - start, 0, span);
    const ratio = clampNumber(elapsed / span, 0, 1);
    onProgress({ elapsed, total, ratio, ready: true });
  };

  const setState = (next) => {
    if (next === state) return;
    state = next;
    if (onState) onState(state);
  };

  const stopFrame = () => {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
  };

  const applySeek = (seconds) => {
    if (!audio) return;
    if (!ready()) {
      pendingSeek = seconds;
      return;
    }
    const mediaDuration = positiveNumber(audio.duration);
    const upper = end !== null ? Math.min(end, mediaDuration) : mediaDuration;
    const target = clampNumber(seconds, start, Math.max(start, upper));
    pendingSeek = null;
    pendingRatio = null;
    // Seeking to the exact media end is allowed; a paused end shows the full
    // duration and the next play request rewinds to the window start.
    try { audio.currentTime = clampNumber(target, 0, mediaDuration); } catch { /* ignore */ }
    emitProgress();
  };

  const finish = () => {
    stopFrame();
    if (audio) {
      try { audio.pause(); } catch { /* ignore */ }
      if (ready()) {
        try { audio.currentTime = start; } catch { /* ignore */ }
      }
    }
    setState('ended');
    emitProgress();
  };

  const frameStep = () => {
    frame = 0;
    if (!audio || state !== 'playing') return;
    if (end !== null && audio.currentTime >= end - 0.015) {
      finish();
      return;
    }
    emitProgress();
    frame = requestAnimationFrame(frameStep);
  };

  const startFrame = () => {
    if (frame || typeof requestAnimationFrame !== 'function') return;
    frame = requestAnimationFrame(frameStep);
  };

  const fail = (error) => {
    if (state === 'error') return;
    // A failed background metadata preload (profile song) surfaces as an inline
    // error + retry control without firing a toast while the page is only being
    // read. A failure during a real play/seek request notifies the host once.
    const attempted = state === 'loading' || state === 'buffering' || state === 'playing';
    playSeq += 1;
    stopFrame();
    setState('error');
    emitProgress();
    if (attempted && !notifiedError) {
      notifiedError = true;
      if (onError) onError(error);
    }
  };

  const ensureAudio = () => {
    if (audio || disposed || !url) return audio;
    audio = new Audio();
    audio.preload = preload;
    audio.src = url;
    const bind = (event, handler) => {
      audio.addEventListener(event, handler);
      listeners.push([event, handler]);
    };

    const live = () => !!audio && !disposed;

    bind('loadstart', () => {
      if (live()) notifiedError = false;
    });
    bind('loadedmetadata', () => {
      if (!live()) return;
      const mediaDuration = positiveNumber(audio.duration);
      if (mediaDuration) {
        if (pendingSeek !== null) {
          const target = pendingSeek;
          pendingSeek = null;
          pendingRatio = null;
          const upper = end !== null ? Math.min(end, mediaDuration) : mediaDuration;
          try {
            audio.currentTime = clampNumber(clampNumber(target, start, Math.max(start, upper)), 0, mediaDuration);
          } catch { /* ignore */ }
        } else if (pendingRatio !== null) {
          const ratio = pendingRatio;
          pendingRatio = null;
          const span = Math.max(0, Math.min(end !== null ? end : mediaDuration, mediaDuration) - start);
          try {
            audio.currentTime = clampNumber(start + ratio * span, 0, mediaDuration);
          } catch { /* ignore */ }
        }
      }
      emitProgress();
    });
    bind('durationchange', () => {
      if (live()) emitProgress();
    });
    bind('play', () => {
      if (!live()) return;
      claimPlayback(audio);
      if (state === 'idle' || state === 'paused' || state === 'ended' || state === 'error') setState('loading');
    });
    bind('playing', () => {
      if (!live()) return;
      claimPlayback(audio);
      setState('playing');
      startFrame();
      emitProgress();
    });
    bind('waiting', () => {
      if (!live() || audio.paused) return;
      if (state === 'playing') setState('buffering');
    });
    bind('pause', () => {
      if (!live()) return;
      // A newer play() request already took over; ignore the stale pause event.
      if (!audio.paused) return;
      stopFrame();
      if (state === 'playing' || state === 'buffering' || state === 'loading') setState('paused');
      emitProgress();
    });
    bind('ended', () => {
      if (!live()) return;
      stopFrame();
      if (ready()) {
        try { audio.currentTime = start; } catch { /* ignore */ }
      }
      setState('ended');
      emitProgress();
    });
    bind('timeupdate', () => {
      if (!live()) return;
      if (!audio.paused && end !== null && audio.currentTime >= end - 0.015) {
        finish();
        return;
      }
      emitProgress();
    });
    bind('seeked', () => {
      if (live()) emitProgress();
    });
    bind('error', () => {
      if (live()) fail(audio.error);
    });
    return audio;
  };

  const startPlayback = () => {
    if (disposed) return;
    if (!url) {
      if (state !== 'loading') setState('loading');
      fail(new Error('missing audio'));
      return;
    }
    const player = ensureAudio();
    if (!player) return;
    claimPlayback(player);
    notifiedError = false;
    const attempt = ++playSeq;

    const mediaDuration = ready() ? positiveNumber(player.duration) : 0;
    const upper = end !== null ? (mediaDuration ? Math.min(end, mediaDuration) : end) : (mediaDuration || Infinity);
    const outside = player.ended || player.currentTime < start - 0.05 || player.currentTime >= upper - 0.05;
    if (outside) {
      pendingRatio = null;
      if (ready()) {
        pendingSeek = null;
        try { player.currentTime = clampNumber(start, 0, mediaDuration); } catch { /* ignore */ }
      } else {
        pendingSeek = start;
      }
    }
    setState('loading');
    let result;
    try {
      result = player.play();
    } catch (error) {
      fail(error);
      return;
    }
    if (result && typeof result.then === 'function') {
      result.then(() => {
        if (disposed || attempt !== playSeq) return;
        if (state === 'loading' && !player.paused) {
          setState('playing');
          startFrame();
          emitProgress();
        }
      }).catch((error) => {
        if (error && error.name === 'AbortError') return;
        if (attempt !== playSeq) return;
        if (!disposed) fail(error);
      });
    }
  };

  const pausePlayback = () => {
    if (!audio) return;
    playSeq += 1;
    stopFrame();
    try { audio.pause(); } catch { /* ignore */ }
    if (state === 'loading' || state === 'buffering' || state === 'playing') {
      setState('paused');
      emitProgress();
    }
  };

  const retry = () => {
    if (!url) return;
    const player = ensureAudio();
    if (!player) return;
    playSeq += 1;
    stopFrame();
    pendingSeek = null;
    pendingRatio = null;
    notifiedError = false;
    try { player.pause(); } catch { /* ignore */ }
    setState('idle');
    try { player.load(); } catch { /* ignore */ }
    emitProgress();
    startPlayback();
  };

  const toggle = () => {
    if (disposed) return;
    if (state === 'error') {
      retry();
      return;
    }
    const player = ensureAudio();
    if (!player) {
      if (state !== 'error') {
        if (state !== 'loading') setState('loading');
        fail(new Error('missing audio'));
      }
      return;
    }
    if (state === 'loading' || state === 'buffering' || state === 'playing') {
      if (!player.paused) pausePlayback();
      else startPlayback();
      return;
    }
    if (player.paused || player.ended) startPlayback();
    else pausePlayback();
  };

  const seekRatio = (ratio) => {
    if (disposed || state === 'error' || !url) return;
    const clamped = clampNumber(Number(ratio) || 0, 0, 1);
    if (!audio || !ready()) {
      const player = ensureAudio();
      if (!player) return;
      pendingRatio = clamped;
      pendingSeek = null;
      // Fetch just the metadata when the listener scrubs before ever playing.
      if (player.paused && state !== 'loading' && state !== 'buffering' && player.preload !== 'metadata') {
        player.preload = 'metadata';
        try { player.load(); } catch { /* ignore */ }
      }
      // Move the host's bar immediately; the exact seek is applied on metadata.
      if (onProgress) {
        const total = totalSeconds();
        onProgress({ elapsed: clamped * total, total, ratio: clamped, ready: false });
      }
      return;
    }
    applySeek(start + clamped * totalSeconds());
  };

  const prepare = () => {
    if (disposed || !url) return;
    ensureAudio();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    playSeq += 1;
    stopFrame();
    if (!audio) return;
    const node = audio;
    audio = null;
    for (const [event, handler] of listeners.splice(0)) {
      try { node.removeEventListener(event, handler); } catch { /* ignore */ }
    }
    try { node.pause(); } catch { /* ignore */ }
    node.removeAttribute('src');
    try { node.load(); } catch { /* ignore */ }
    if (currentAudio === node) currentAudio = null;
  };

  return { prepare, toggle, seekRatio, dispose, pause: pausePlayback, state: () => state };
}

/** A safe audio mime for MediaRecorder, preferring mp4/m4a then webm/opus. */
export function pickAudioMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  for (const type of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch {
      /* ignore */
    }
  }
  return '';
}

/** Decode any browser-playable blob into an AudioBuffer + duration. */
export async function decodeAudioBlob(blob) {
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;
  const context = new AudioCtor();
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    return { buffer, duration: buffer.duration || 0 };
  } catch {
    return null;
  } finally {
    if (context.state !== 'closed') context.close().catch(() => {});
  }
}

/** Fetch a same-origin audio URL into a Blob (used for the author's own song). */
async function fetchBlob(url) {
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

/** Down-sample an AudioBuffer to `buckets` absolute peaks for the waveform. */
function peaksFor(buffer, buckets = 96) {
  const channel = buffer.getChannelData(0);
  const block = Math.max(1, Math.floor(channel.length / buckets));
  const peaks = new Array(buckets).fill(0);
  for (let b = 0; b < buckets; b += 1) {
    let sum = 0;
    const start = b * block;
    const end = Math.min(channel.length, start + block);
    for (let i = start; i < end; i += 1) sum += Math.abs(channel[i]);
    peaks[b] = end > start ? sum / (end - start) : 0;
  }
  const max = Math.max(...peaks, 0.0001);
  return peaks.map((p) => p / max);
}

function drawWaveform(canvas, peaks, startRatio, endRatio) {
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 320;
  const cssH = canvas.clientHeight || 64;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const mid = cssH / 2;
  const n = peaks.length;
  const barW = cssW / n;
  for (let i = 0; i < n; i += 1) {
    const ratio = i / n;
    const active = ratio >= startRatio && ratio <= endRatio;
    ctx.fillStyle = active ? getComputedStyle(canvas).getPropertyValue('--wave-active').trim() || '#6ee7a8'
      : getComputedStyle(canvas).getPropertyValue('--wave-idle').trim() || 'rgba(128,128,128,.45)';
    const h = Math.max(2, peaks[i] * (cssH - 8));
    ctx.fillRect(i * barW, mid - h / 2, Math.max(1, barW - 1), h);
  }
}

/** Slice a decoded buffer into a fresh AudioBuffer covering [start, end). */
async function sliceBuffer(context, buffer, start, end) {
  const rate = buffer.sampleRate;
  const from = Math.max(0, Math.floor(start * rate));
  const to = Math.min(buffer.length, Math.floor(end * rate));
  const length = Math.max(1, to - from);
  const out = context.createBuffer(buffer.numberOfChannels, length, rate);
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    out.getChannelData(c).set(buffer.getChannelData(c).subarray(from, to));
  }
  return out;
}

/** Re-encode a buffer slice to a small audio blob via MediaRecorder. */
async function encodeSlice(buffer, start, end) {
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  const mimeType = pickAudioMime();
  if (!AudioCtor || !mimeType) throw new Error('unsupported');
  const context = new AudioCtor();
  const destination = context.createMediaStreamDestination();
  const sliced = await sliceBuffer(context, buffer, start, end);
  const source = context.createBufferSource();
  source.buffer = sliced;
  source.connect(destination);
  const recorder = new MediaRecorder(destination.stream, { mimeType, audioBitsPerSecond: 64000 });
  const chunks = [];
  recorder.ondataavailable = (event) => { if (event.data && event.data.size) chunks.push(event.data); };
  const finished = new Promise((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType.split(';')[0] }));
    recorder.onerror = () => reject(new Error('failed'));
  });
  const cleanup = () => {
    try { source.stop(); } catch { /* ignore */ }
    if (context.state !== 'closed') context.close().catch(() => {});
    if (recorder.state !== 'inactive') { try { recorder.stop(); } catch { /* ignore */ } }
  };
  try {
    await context.resume();
    recorder.start(500);
    source.start(0);
    await new Promise((resolve) => {
      source.onended = resolve;
      setTimeout(resolve, (sliced.duration + 3) * 1000);
    });
    if (recorder.state !== 'inactive') recorder.stop();
    const blob = await finished;
    cleanup();
    if (!blob || !blob.size) throw new Error('failed');
    const ext = mimeType.startsWith('audio/mp4') ? 'm4a' : 'webm';
    return { blob, ext, type: blob.type || mimeType };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * Open the in-app trim editor.
 *
 * Accepts either a `file` the author picked or a same-origin `url` (their own
 * profile song). Resolves to `{ start, end, duration, blob, trimmed, fileName }`
 * or `null` on cancel. When decoding is impossible it resolves to
 * `{ unsupported: true }` so the caller can offer "use the audio as-is".
 */
export function openTrimEditor({ file = null, url = null, fileName = 'clip', initial = null, title = '' } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
    openModal((box, close) => {

      box.appendChild(el('div', { class: 'modal-head' },
        el('h2', {}, icon('music', 'sm'), ' ', title || t('music.trimTitle'))));

      const loader = el('p', { class: 'hint', text: t('music.loading') });
      const stage = el('div', { class: 'trim-editor' });
      box.appendChild(stage);
      stage.appendChild(loader);

      const errorBox = el('div');
      box.appendChild(errorBox);

      (async () => {
        let blob = file;
        if (!blob && url) blob = await fetchBlob(url);
        if (!blob) {
          finish({ unsupported: true });
          close();
          return;
        }
        const decoded = await decodeAudioBlob(blob);
        if (!decoded || !decoded.duration) {
          finish({ unsupported: true });
          close();
          return;
        }
        const { buffer, duration: sourceDuration } = decoded;
        buildTrimUi(blob, sourceDuration, buffer, fileName, box, stage, resolve, finish, close, initial);
      })();

      const cancel = el('button', { class: 'btn btn-ghost', type: 'button', onClick: () => { finish(null); close(); } }, t('action.cancel'));
      box.appendChild(el('div', { class: 'modal-actions' }, cancel));
    }, { onClose: () => finish(null) });
  });
}

function buildTrimUi(blob, sourceDuration, buffer, fileName, box, stage, resolve, finish, close, initial) {
  // Selection state, clamped to the source and to the 30–45s window.
  const clamp = (start, end) => {
    const maxLen = Math.min(MAX_CLIP_SECONDS, sourceDuration);
    let len = end - start;
    if (!Number.isFinite(start) || start < 0) start = 0;
    if (len < MIN_CLIP_SECONDS && sourceDuration >= MIN_CLIP_SECONDS) len = MIN_CLIP_SECONDS;
    if (len > maxLen) len = maxLen;
    if (start + len > sourceDuration) start = Math.max(0, sourceDuration - len);
    len = Math.min(len, sourceDuration - start);
    return { start, end: start + len };
  };

  let sel;
  if (initial && initial.clipEnd) {
    sel = clamp(Number(initial.clipStart) || 0, Number(initial.clipEnd));
  } else {
    sel = clamp(0, Math.min(DEFAULT_CLIP_SECONDS, sourceDuration));
  }

  const canvas = el('canvas', { class: 'trim-wave', width: '640', height: '64' });
  const overlay = el('div', { class: 'trim-overlay' });
  const waveWrap = el('div', { class: 'trim-wave-wrap' }, canvas, overlay);

  const startLabel = el('span', { class: 'trim-clock' });
  const endLabel = el('span', { class: 'trim-clock' });
  const lengthLabel = el('span', { class: 'trim-length' });

  const startRange = el('input', { type: 'range', class: 'trim-range', min: '0', max: String(sourceDuration), step: '0.1', 'aria-label': t('music.clipStart') });
  const endRange = el('input', { type: 'range', class: 'trim-range', min: '0', max: String(sourceDuration), step: '0.1', 'aria-label': t('music.clipEnd') });

  const peaks = peaksFor(buffer, 96);

  const paint = () => {
    const sr = sel.start / sourceDuration;
    const er = sel.end / sourceDuration;
    overlay.style.left = `${sr * 100}%`;
    overlay.style.right = `${(1 - er) * 100}%`;
    startRange.value = String(sel.start);
    endRange.value = String(sel.end);
    startLabel.textContent = formatClock(sel.start);
    endLabel.textContent = formatClock(sel.end);
    lengthLabel.textContent = t('music.clipLength', { seconds: formatNumber(Math.round((sel.end - sel.start) * 10) / 10) });
    drawWaveform(canvas, peaks, sr, er);
  };

  startRange.addEventListener('input', () => {
    sel = clamp(Number(startRange.value), Number(startRange.value) + Math.max(MIN_CLIP_SECONDS, sel.end - sel.start));
    paint();
  });
  endRange.addEventListener('input', () => {
    sel = clamp(sel.start, Number(endRange.value));
    paint();
  });

  // Preview the exact selection.
  let previewAudio = null;
  const playBtn = el('button', { class: 'btn sm', type: 'button' }, icon('play', 'sm'), t('music.preview'));
  const stopPreview = () => {
    if (previewAudio) { previewAudio.pause(); previewAudio = null; }
    playBtn.replaceChildren(icon('play', 'sm'), t('music.preview'));
  };
  playBtn.addEventListener('click', () => {
    if (previewAudio && !previewAudio.paused) { stopPreview(); return; }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    const context = new AudioCtor();
    context.resume().then(() => {
      const src = context.createBufferSource();
      src.buffer = buffer;
      src.connect(context.destination);
      src.start(0, sel.start, sel.end - sel.start);
      src.onended = () => { stopPreview(); context.close().catch(() => {}); };
      previewAudio = { pause: () => { try { src.stop(); } catch { /* ignore */ } }, paused: false };
      playBtn.replaceChildren(icon('pause', 'sm'), t('music.stop'));
    }).catch(() => {});
  });

  const unsupported = sourceDuration < MIN_CLIP_SECONDS;
  const note = el('p', { class: 'hint', text: unsupported ? t('music.shortSource') : t('music.trimHint') });

  stage.replaceChildren(
    waveWrap,
    el('div', { class: 'trim-row' },
      el('span', { class: 'trim-side' }, el('span', { class: 'trim-key', text: t('music.clipStart') }), startLabel),
      el('span', { class: 'trim-side' }, el('span', { class: 'trim-key', text: t('music.clipEnd') }), endLabel),
      lengthLabel),
    el('div', { class: 'trim-sliders' }, startRange, endRange),
    el('div', { class: 'row wrap', style: { gap: '.5rem' } }, playBtn),
    note,
  );
  paint();

  const confirm = el('button', { class: 'btn btn-primary', type: 'button' }, t('music.useClip'));
  confirm.addEventListener('click', async () => {
    confirm.disabled = true;
    confirm.replaceChildren(el('span', { class: 'spinner sm' }), t('action.saving'));
    try {
      const full = sel.start <= 0.05 && sel.end >= sourceDuration - 0.05;
      if (full) {
        finish({ start: 0, end: null, duration: sourceDuration, blob, trimmed: false, fileName });
      } else {
        const encoded = await encodeSlice(buffer, sel.start, sel.end);
        finish({
          start: Math.round(sel.start * 10) / 10,
          end: Math.round(sel.end * 10) / 10,
          duration: Math.round((sel.end - sel.start) * 10) / 10,
          blob: encoded.blob,
          trimmed: true,
          fileName: `${fileName.replace(/\.[^.]+$/, '')}.${encoded.ext}`,
        });
      }
      stopPreview();
      close();
    } catch {
      errorBox(confirm, box);
    }
  });

  // Replace the initial cancel-only action row with Cancel + Use clip.
  const actions = box.querySelector('.modal-actions');
  if (actions) actions.appendChild(confirm); else box.appendChild(el('div', { class: 'modal-actions' }, confirm));
}

function errorBox(button, box) {
  button.disabled = false;
  button.replaceChildren(t('music.useClip'));
  const existing = box.querySelector('.form-error');
  if (existing) existing.remove();
  box.appendChild(el('div', { class: 'form-error', text: t('music.trimFailed') }));
}

/** Read an audio blob's duration via a temporary <audio> element. */
export function probeAudioDuration(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    let done = false;
    const finish = (value) => { if (!done) { done = true; URL.revokeObjectURL(url); resolve(value); } };
    const timeout = setTimeout(() => finish(0), 5000);
    audio.addEventListener('loadedmetadata', () => { clearTimeout(timeout); finish(audio.duration || 0); });
    audio.addEventListener('error', () => { clearTimeout(timeout); finish(0); });
    audio.preload = 'metadata';
    audio.src = url;
  });
}

/**
 * The shared music composer, used both for a standalone Music Post and for the
 * optional "Add music" section on an image post.
 *
 * Returns `{ node, state, hasTrack, refresh }`. `state` is the mutable draft the
 * caller serializes; it never holds a copy of a profile song's bytes unless the
 * author explicitly trims one, in which case only the new clip is uploaded.
 */
export function buildMusicComposer({ ownSong = null, standalone = false, initial = null } = {}) {
  const state = {
    active: !!(initial && initial.active) || standalone,
    songId: (initial && initial.songId) || '',
    title: (initial && initial.title) || '',
    artist: (initial && initial.artist) || '',
    album: (initial && initial.album) || '',
    audioFile: null,
    audioName: '',
    clipStart: (initial && initial.clipStart) || 0,
    clipEnd: initial && initial.clipEnd !== undefined ? initial.clipEnd : null,
    duration: (initial && initial.duration) || 0,
    coverFile: null,
    coverUrl: (initial && initial.coverUrl) || '',
    sourceBlob: null,
    sourceName: '',
    usesProfile: !!(initial && initial.songId),
    present: !!(initial && initial.active) || standalone,
    // An existing clip that was uploaded as bytes (not referenced from a profile
    // song) has no `songId` and no in-memory file, but it is still a real track:
    // its title/artist/clip window must be re-sent when the post is edited.
    existing: !!(initial && initial.active),
  };

  const error = el('div');
  const audioInput = el('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.webm', class: 'sr-only', 'aria-label': t('music.chooseAudio') });
  const coverInput = el('input', { type: 'file', accept: 'image/*', class: 'sr-only', 'aria-label': t('music.cover') });

  // `ownSong` may be a value or a getter, since the profile loads asynchronously.
  const songOf = () => (typeof ownSong === 'function' ? ownSong() : ownSong);

  const titleInput = el('input', { type: 'text', class: 'content-input', dir: 'auto', maxlength: '80', placeholder: t('music.titlePlaceholder'), autocomplete: 'off' });
  titleInput.value = state.title;
  const artistInput = el('input', { type: 'text', class: 'content-input', dir: 'auto', maxlength: '80', placeholder: t('music.artistPlaceholder'), autocomplete: 'off' });
  artistInput.value = state.artist;
  const albumInput = el('input', { type: 'text', class: 'content-input', dir: 'auto', maxlength: '80', placeholder: t('music.albumPlaceholder'), autocomplete: 'off' });
  albumInput.value = state.album;

  const sourceNote = el('span', { class: 'file-note' });
  const clipNote = el('span', { class: 'file-note' });
  const coverThumb = el('div', { class: 'music-cover-pick' });

  const refreshCover = () => {
    coverThumb.replaceChildren(
      state.coverUrl
        ? el('img', { src: state.coverUrl, alt: '', decoding: 'async' })
        : el('span', { class: 'music-cover-empty' }, icon('music', 'sm')),
    );
  };

  const paintClip = () => {
    if (state.clipEnd !== null && state.clipEnd !== undefined) {
      clipNote.textContent = t('music.clipSet', { start: formatClock(state.clipStart), end: formatClock(state.clipEnd) });
    } else if (state.duration) {
      clipNote.textContent = t('music.fullTrack', { duration: formatClock(state.duration) });
    } else {
      clipNote.textContent = '';
    }
  };

  const setSource = async (blob, name, { useProfile = false, songId = '' } = {}) => {
    state.sourceBlob = blob;
    state.sourceName = name;
    state.audioFile = blob;
    state.audioName = name;
    state.usesProfile = useProfile;
    state.songId = songId;
    state.clipStart = 0;
    state.clipEnd = null;
    error.replaceChildren();
    sourceNote.textContent = name ? t('songs.selected', { name }) : '';
    state.duration = await probeAudioDuration(blob);
    const song = songOf();
    if (!state.title && useProfile && song) state.title = song.title || '';
    if (!state.artist && useProfile && song) state.artist = song.artist || '';
    if (!state.coverUrl && useProfile && song && song.cover) { state.coverUrl = song.cover; }
    titleInput.value = state.title;
    artistInput.value = state.artist;
    refreshCover();

    // Image-post clips are capped at 45s. When the chosen source is longer,
    // offer the trim editor immediately with a sensible 30s default so the
    // author never accidentally attaches a whole song as a "clip".
    if (!standalone && state.duration > MAX_CLIP_SECONDS) {
      const result = await openTrimEditor({
        file: state.sourceBlob,
        fileName: state.sourceName || 'clip',
        initial: { clipStart: 0, clipEnd: Math.min(DEFAULT_CLIP_SECONDS, state.duration) },
      });
      if (result && !result.unsupported) {
        state.clipStart = result.start;
        state.clipEnd = result.end;
        state.duration = result.duration;
        if (!state.usesProfile) { state.audioFile = result.blob; state.audioName = result.fileName; }
      } else if (state.duration >= MIN_CLIP_SECONDS) {
        state.clipStart = 0;
        state.clipEnd = Math.min(DEFAULT_CLIP_SECONDS, state.duration);
      }
    }
    paintClip();
    if (paintTrim) paintTrim();
  };

  audioInput.addEventListener('change', async () => {
    const file = audioInput.files && audioInput.files[0];
    if (!file) return;
    await setSource(file, file.name);
    audioInput.value = '';
  });

  const useSongBtn = el('button', { class: 'btn sm', type: 'button' }, icon('music', 'sm'), t('music.useMySong'));
  useSongBtn.addEventListener('click', async () => {
    const song = songOf();
    if (!song) return;
    useSongBtn.disabled = true;
    const blob = await fetchBlob(song.audio);
    useSongBtn.disabled = false;
    if (!blob) { error.replaceChildren(el('div', { class: 'form-error', text: t('music.sourceError') })); return; }
    await setSource(blob, song.title || t('music.profileSong'), { useProfile: true, songId: String(song.id) });
    if (song.cover) { state.coverUrl = song.cover; refreshCover(); }
  });
  const refresh = () => {
    useSongBtn.style.display = songOf() ? '' : 'none';
  };

  const trimBtn = el('button', { class: 'btn sm', type: 'button' }, icon('crop', 'sm'), t('music.trim'));
  trimBtn.addEventListener('click', async () => {
    if (!state.sourceBlob) { error.replaceChildren(el('div', { class: 'form-error', text: t('music.pickFirst') })); return; }
    const result = await openTrimEditor({
      file: state.sourceBlob,
      fileName: state.sourceName || 'clip',
      initial: state.clipEnd ? { clipStart: state.clipStart, clipEnd: state.clipEnd } : null,
    });
    if (!result) return;
    if (result.unsupported) {
      error.replaceChildren(el('div', { class: 'form-error', text: t('music.unsupported') }));
      return;
    }
    state.clipStart = result.start;
    state.clipEnd = result.end;
    state.duration = result.duration;
    // A profile song keeps its original bytes and only gains clip bounds; a
    // picked file is uploaded as the trimmed clip itself (original untouched).
    if (!state.usesProfile) {
      state.audioFile = result.blob;
      state.audioName = result.fileName;
    }
    paintClip();
  });

  coverInput.addEventListener('change', () => {
    const file = coverInput.files && coverInput.files[0];
    if (!file) return;
    state.coverFile = file;
    if (state.coverUrl && state.coverUrl.startsWith('blob:')) URL.revokeObjectURL(state.coverUrl);
    state.coverUrl = URL.createObjectURL(file);
    refreshCover();
    coverInput.value = '';
  });

  const pickAudioBtn = el('button', { class: 'btn sm', type: 'button' }, icon('upload', 'sm'), t('music.chooseAudio'));
  pickAudioBtn.addEventListener('click', () => audioInput.click());
  const pickCoverBtn = el('button', { class: 'btn sm', type: 'button' }, icon('image', 'sm'), t('music.chooseCover'));
  pickCoverBtn.addEventListener('click', () => coverInput.click());

  refreshCover();
  paintClip();
  refresh();

  const body = el('div', { class: 'music-composer-body' },
    el('div', { class: 'row wrap', style: { gap: '.4rem' } }, pickAudioBtn, useSongBtn, sourceNote),
    el('div', { class: 'row wrap', style: { gap: '.4rem' } }, trimBtn, clipNote),
    el('div', { class: 'form-grid' },
      el('div', { class: 'field' }, el('label', { text: t('music.title') }), titleInput),
      el('div', { class: 'field' }, el('label', { text: t('music.artist') }), artistInput),
      el('div', { class: 'field' }, el('label', { text: t('music.album') }), albumInput),
    ),
    el('div', { class: 'field' }, el('label', { text: t('music.cover') }),
      el('div', { class: 'row', style: { gap: '.5rem', alignItems: 'center' } }, coverThumb, pickCoverBtn)),
    error,
    audioInput,
    coverInput,
  );

  titleInput.addEventListener('input', () => { state.title = titleInput.value; });
  artistInput.addEventListener('input', () => { state.artist = artistInput.value; });
  albumInput.addEventListener('input', () => { state.album = albumInput.value; });

  let toggle = null;
  if (!standalone) {
    const check = el('input', { type: 'checkbox', class: 'switch-input' });
    check.checked = state.active;
    const paint = () => { body.style.display = state.active ? '' : 'none'; };
    check.addEventListener('change', () => { state.active = check.checked; paint(); });
    toggle = el('label', { class: 'switch-row' },
      el('span', { class: 'switch-copy' },
        el('span', { class: 'switch-title', text: t('music.add') }),
        el('span', { class: 'hint', text: t('music.addHint') })),
      el('span', { class: 'switch' }, check, el('span', { class: 'switch-track', 'aria-hidden': 'true' })));
    paint();
  }

  const node = el('div', { class: 'music-composer' }, toggle, body);

  const hasTrack = () => state.active && !!(state.songId || state.audioFile || state.existing);

  /** Append this composer's fields/files to a FormData payload. `remove` tells
   *  the server to drop any existing music (used when editing a post). */
  const appendTo = (form, { remove = false } = {}) => {
    if (remove) { form.append('musicPresent', 'remove'); return false; }
    if (!hasTrack()) { form.append('musicPresent', 'false'); return false; }
    form.append('musicPresent', 'true');
    form.append('musicPrimary', String(standalone));
    form.append('musicSongId', state.usesProfile ? state.songId : '');
    form.append('musicTitle', state.title || '');
    form.append('musicArtist', state.artist || '');
    form.append('musicAlbum', state.album || '');
    // A profile song is always referenced by id + clip bounds: its original
    // bytes are shared, never copied. Only a newly picked/encoded clip uploads
    // audio, and because those bytes *are* the selected window, the stored
    // clip starts at 0 and simply plays to the end of the uploaded file.
    const newAudio = !!state.audioFile && !state.usesProfile;
    const clipStart = newAudio ? 0 : (state.clipStart || 0);
    const clipEnd = newAudio ? null : (state.clipEnd === null || state.clipEnd === undefined ? null : state.clipEnd);
    form.append('musicClipStart', String(clipStart));
    form.append('musicClipEnd', clipEnd === null ? '' : String(clipEnd));
    form.append('musicDuration', String(state.duration || ''));
    if (newAudio) form.append('musicAudio', state.audioFile, state.audioName || 'clip');
    if (state.coverFile) form.append('musicCover', state.coverFile, 'cover');
    return true;
  };

  /** Make the pending audio small enough to upload, reusing the profile-song
   *  compression engine. Small files (the common 30–45s clip) pass untouched. */
  const prepare = async (onProgress) => {
    const newAudio = !!state.audioFile && !state.usesProfile;
    if (!newAudio || state.audioFile.size <= MAX_AUDIO_BYTES) return;
    const result = await compressAudio(state.audioFile, { maxBytes: MAX_AUDIO_BYTES, onProgress });
    if (!result || !result.blob || result.blob.size > MAX_AUDIO_BYTES) throw new CompressionError('failed');
    state.audioFile = result.blob;
    state.audioName = result.name || `clip.${result.ext || 'm4a'}`;
    if (!state.duration) state.duration = result.duration || 0;
  };

  // Trimming only makes sense while the original source is still in memory
  // (before publishing). It is for image-post clips, not full music posts.
  const paintTrim = () => { trimBtn.style.display = !standalone && state.sourceBlob ? '' : 'none'; };
  paintTrim();

  return { node, state, hasTrack, appendTo, prepare, refreshCover, refresh, paintClip };
}

/**
 * Pointer scrubbing + keyboard seeking for a progress slider. `readProgress`
 * returns the latest `{ elapsed, total }` in clip-relative seconds. The row is
 * laid out left-to-right even in RTL UI, so clientX maps straight to a ratio.
 */
export function bindSeekControl(track, controller, readProgress) {
  const seekFromPointer = (event) => {
    const rect = track.getBoundingClientRect();
    if (!rect.width) return;
    controller.seekRatio((event.clientX - rect.left) / rect.width);
  };
  let pointerId = null;
  track.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerId = event.pointerId;
    try { track.setPointerCapture(pointerId); } catch { /* ignore */ }
    seekFromPointer(event);
  });
  track.addEventListener('pointermove', (event) => {
    if (pointerId !== null && event.pointerId === pointerId) seekFromPointer(event);
  });
  const stopScrub = (event) => {
    if (pointerId === null) return;
    if (event && event.pointerId !== undefined && event.pointerId !== pointerId) return;
    try { if (track.hasPointerCapture(pointerId)) track.releasePointerCapture(pointerId); } catch { /* ignore */ }
    pointerId = null;
  };
  track.addEventListener('pointerup', stopScrub);
  track.addEventListener('pointercancel', stopScrub);
  track.addEventListener('lostpointercapture', () => { pointerId = null; });
  track.addEventListener('click', seekFromPointer);
  track.addEventListener('keydown', (event) => {
    const progress = readProgress();
    const total = progress.total;
    let ratio = null;
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowUp';
    const backward = event.key === 'ArrowLeft' || event.key === 'ArrowDown';
    if ((forward || backward) && total > 0) {
      ratio = (progress.elapsed + (forward ? 5 : -5)) / total;
    } else if (event.key === 'Home') ratio = 0;
    else if (event.key === 'End' && total > 0) ratio = 1;
    if (ratio === null) return;
    event.preventDefault();
    controller.seekRatio(ratio);
  });
}

/**
 * The compact player used on every Music Post and image-post clip. Honors the
 * stored clip window and never autoplays; only one player sounds at a time.
 * Every time readout is clip-relative: the length of what the listener hears,
 * even when the clip starts partway through the source file.
 */
export function musicPlayer(music, { compact = false, onError } = {}) {
  const data = music || {};
  const title = data.title || t('music.untitled');
  const artist = data.artist || '';
  const album = data.album || '';
  const metaText = [artist, album].filter(Boolean).join(' · ');
  const fullName = [title, artist].filter(Boolean).join(' — ');
  const { startAt, endAt } = clipWindow(data);
  const knownLength = storedWindowLength(data, startAt, endAt);

  const art = el('div', { class: `music-art${compact ? ' compact' : ''}` },
    data.cover
      ? el('img', { src: data.cover, alt: '', loading: 'lazy', decoding: 'async' })
      : el('span', { class: 'music-art-fallback' }, icon('music')),
    el('span', { class: 'music-eq', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'), el('i')),
  );

  const bar = el('span', { class: 'music-progress-bar' });
  const rail = el('span', { class: 'music-rail' }, bar);
  const track = el('span', {
    class: 'music-progress', role: 'slider', tabindex: '0',
    'aria-label': t('music.seek'), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0',
    'aria-valuetext': '0:00',
  }, rail);
  const elapsedEl = el('span', { class: 'music-time music-elapsed', text: '0:00' });
  const totalEl = el('span', { class: 'music-time music-total', text: knownLength ? formatClock(knownLength) : '' });
  const live = el('span', { class: 'sr-only', 'aria-live': 'polite' });
  const status = el('div', { class: 'music-status', hidden: true },
    icon('volumeOff', 'sm'), el('span', { class: 'music-status-text', text: t('music.playError') }));

  const infoEl = el('div', { class: 'music-info' },
    el('div', { class: 'music-heading' },
      el('span', { class: 'music-title', dir: 'auto', title }, title),
      (metaText || endAt !== null)
        ? el('span', { class: 'music-meta' },
            metaText ? el('span', { class: 'music-meta-text', dir: 'auto', title: [artist, album].filter(Boolean).join(' — ') }, metaText) : null,
            endAt !== null ? el('span', { class: 'music-tag', text: t('music.clipBadge') }) : null)
        : null,
    ),
  );

  const playBtn = el('button', {
    class: 'music-play', type: 'button',
    'aria-label': `${t('music.play')} — ${fullName}`, title: t('music.play'),
  }, icon('play'));

  const root = el('div', {
    class: `music-player${compact ? ' compact' : ''}${data.isPrimary ? ' is-post' : ''}`,
    role: 'group', 'aria-label': `${t('music.playerLabel')} — ${fullName}`, 'data-state': 'idle',
  }, art, infoEl, playBtn,
    el('div', { class: 'music-progress-row', dir: 'ltr' }, elapsedEl, track, totalEl),
    status, live);

  let progress = { elapsed: 0, total: knownLength, ratio: 0 };

  const paintProgress = (next) => {
    progress = {
      elapsed: Number.isFinite(next.elapsed) ? next.elapsed : 0,
      total: Number.isFinite(next.total) ? next.total : 0,
      ratio: Number.isFinite(next.ratio) ? next.ratio : 0,
    };
    bar.style.width = `${(progress.ratio * 100).toFixed(2)}%`;
    elapsedEl.textContent = formatClock(progress.elapsed);
    if (progress.total > 0) totalEl.textContent = formatClock(progress.total);
    track.setAttribute('aria-valuenow', String(Math.round(progress.ratio * 100)));
    track.setAttribute('aria-valuetext', progress.total > 0
      ? `${formatClock(progress.elapsed)} / ${formatClock(progress.total)}`
      : formatClock(progress.elapsed));
  };

  const paintState = (state) => {
    // `active` is the control's action: while loading or buffering the pressed
    // button would pause the pending/ongoing request. `audible` adds the
    // equalizer motion only when audio is actually advancing (or stalled while
    // already playing); CSS keys off `data-state` for that.
    const active = state === 'loading' || state === 'buffering' || state === 'playing';
    const busy = state === 'loading' || state === 'buffering';
    const failed = state === 'error';
    root.dataset.state = state;
    root.classList.toggle('is-playing', active);
    root.classList.toggle('is-busy', busy);
    root.classList.toggle('is-error', failed);
    playBtn.classList.toggle('is-playing', active);
    playBtn.classList.toggle('is-busy', busy);
    playBtn.classList.toggle('is-error', failed);
    playBtn.setAttribute('aria-busy', String(busy));
    const label = failed ? t('music.retry') : (active ? t('music.pause') : t('music.play'));
    playBtn.title = label;
    playBtn.setAttribute('aria-label', `${label} — ${fullName}`);
    if (busy) playBtn.replaceChildren(el('span', { class: 'spinner sm', 'aria-hidden': 'true' }));
    else playBtn.replaceChildren(icon(failed ? 'retry' : active ? 'pause' : 'play'));
    status.hidden = !failed;
    live.textContent = failed ? t('music.playError')
      : state === 'loading' ? t('music.stateLoading')
      : state === 'buffering' ? t('music.stateBuffering') : '';
  };

  const controller = createTrackController({
    url: data.audio || '',
    startAt,
    endAt,
    duration: knownLength,
    preload: 'none',
    onState: paintState,
    onProgress: paintProgress,
    onError: () => { if (onError) onError(); },
  });
  onRouteCleanup(() => controller.dispose());

  paintProgress(progress);
  paintState('idle');

  playBtn.addEventListener('click', () => controller.toggle());
  bindSeekControl(track, controller, () => progress);

  return root;
}

/**
 * The compact music mark shown in an image post's header, beside the username.
 * It exposes exactly two facts — the track title and the artist — plus a small
 * play/pause control, and shares the app-wide single-track guarantee with the
 * full player. Long titles and artists ellipsize; the complete text stays in
 * the chip's tooltip and the button's accessible name. While the real audio
 * loads or buffers the button shows the app's pixel loader, and a failed load
 * turns it into a retry control.
 */
export function musicHeaderChip(music, { onError } = {}) {
  const data = music || {};
  const title = data.title || t('music.untitled');
  const artist = data.artist || '';
  const full = [title, artist].filter(Boolean).join(' — ');
  const { startAt, endAt } = clipWindow(data);
  const knownLength = storedWindowLength(data, startAt, endAt);

  const playBtn = el('button', {
    class: 'music-chip-play', type: 'button',
    'aria-label': `${t('music.play')} — ${full}`, title: t('music.play'),
  }, icon('play', 'sm'));
  const live = el('span', { class: 'sr-only', 'aria-live': 'polite' });

  const chip = el('span', { class: 'music-chip', title: full, 'data-state': 'idle' },
    playBtn,
    el('span', { class: 'music-chip-text' },
      el('span', { class: 'music-chip-title', dir: 'auto', text: title }),
      artist ? el('span', { class: 'music-chip-sep', 'aria-hidden': 'true', text: '·' }) : null,
      artist ? el('span', { class: 'music-chip-artist', dir: 'auto', text: artist }) : null),
    live);

  const controller = createTrackController({
    url: data.audio || '',
    startAt,
    endAt,
    duration: knownLength,
    preload: 'none',
    onState: (state) => {
      const active = state === 'loading' || state === 'buffering' || state === 'playing';
      const busy = state === 'loading' || state === 'buffering';
      const failed = state === 'error';
      chip.dataset.state = state;
      chip.classList.toggle('is-playing', active);
      chip.classList.toggle('is-busy', busy);
      chip.classList.toggle('is-error', failed);
      playBtn.classList.toggle('is-playing', active);
      playBtn.classList.toggle('is-busy', busy);
      playBtn.classList.toggle('is-error', failed);
      playBtn.setAttribute('aria-busy', String(busy));
      const label = failed ? t('music.retry') : (active ? t('music.pause') : t('music.play'));
      playBtn.title = label;
      playBtn.setAttribute('aria-label', `${label} — ${full}`);
      if (busy) playBtn.replaceChildren(el('span', { class: 'spinner sm', 'aria-hidden': 'true' }));
      else playBtn.replaceChildren(icon(failed ? 'retry' : active ? 'pause' : 'play', 'sm'));
      live.textContent = failed ? t('music.playError')
        : state === 'loading' ? t('music.stateLoading')
        : state === 'buffering' ? t('music.stateBuffering') : '';
    },
    onError: () => { if (onError) onError(); },
  });
  onRouteCleanup(() => controller.dispose());

  playBtn.addEventListener('click', () => controller.toggle());
  return chip;
}
