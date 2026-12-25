/**
 * Single-track audio controller and clip-window helpers.
 *
 * Kept free of UI and editor imports so the floating music player (mounted by
 * the app shell) can load it without pulling in the audio compressor or the
 * trim editor.
 */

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
export function stopCurrentAudio() {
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

export function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** The playable window of a track: `clipEnd` is an absolute source offset. */
export function clipWindow(music) {
  const startAt = Math.max(0, Number(music && music.clipStart) || 0);
  const rawEnd = music && music.clipEnd !== null && music.clipEnd !== undefined && music.clipEnd !== ''
    ? Number(music.clipEnd) : null;
  const endAt = rawEnd !== null && Number.isFinite(rawEnd) && rawEnd > startAt ? rawEnd : null;
  return { startAt, endAt };
}

/** Seconds left in the window before metadata arrives. */
export function storedWindowLength(music, startAt, endAt) {
  if (endAt !== null) return Math.max(0, endAt - startAt);
  const stored = positiveNumber(music && music.duration);
  return stored ? Math.max(0, stored - startAt) : 0;
}

/**
 * One lazy <audio> controller shared by the profile song, Music Post players
 * and image-post clips. It reports real media events only:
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
