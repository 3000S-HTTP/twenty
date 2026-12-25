/**
 * The app's one music player: shared playback state plus the floating dock
 * that lives in the shell (under the top bar), outside every routed view.
 *
 * Music cards, image-post chips and the profile song are only controls: they
 * register themselves, mirror the global state and ask this module to start,
 * toggle or seek playback. The dock owns the only seek bar, the queue captured
 * from the page where playback started, repeat-one, "go to source" and the
 * Media Session metadata. Playback survives route changes; it stops on account
 * changes and when its source is deleted.
 */
import { el, icon } from './ui.js';
import { t } from './i18n.js';
import { state, on, navigate } from './store.js';
import {
  createTrackController, formatClock, clipWindow, storedWindowLength,
} from './track.js';

const MUSIC_SOURCE = 'music';

const player = {
  track: null,
  state: 'idle',
  progress: { elapsed: 0, total: 0, ratio: 0, ready: false },
  repeatOne: false,
  expanded: false,
  queue: [],
  queueIndex: -1,
  controller: null,
  token: 0,
};

/* Registered controls: unique instance key -> { key, track, node, onPaint, mounted }. */
const controls = new Map();
let controlSeq = 0;

/* The currently mounted dock (one at a time; rebuilt with the app shell). */
let mountedDock = null;
let dockPaint = null;
let dockProgress = null;

/* ------------------------------------------------------------------ */
/* Track descriptors                                                   */
/* ------------------------------------------------------------------ */

function rawTitle(track) {
  return String((track && track.music && track.music.title) || '').trim();
}

function trackTitle(track) {
  return rawTitle(track) || t('music.untitled');
}

function trackArtist(track) {
  return String((track && track.music && track.music.artist) || '').trim();
}

function trackFullName(track) {
  const artist = trackArtist(track);
  return artist ? `${trackTitle(track)} — ${artist}` : trackTitle(track);
}

function trackSourceLabel(track) {
  const kind = track && track.source ? track.source.kind : 'post';
  return t(kind === 'profile' ? 'music.sourceProfile' : 'music.sourcePost');
}

function normalizeTrack({ id, music, source, onError }) {
  const data = music || {};
  const { startAt, endAt } = clipWindow(data);
  const knownLength = storedWindowLength(data, startAt, endAt);
  return {
    id: String(id),
    music: data,
    url: data.audio || '',
    cover: data.cover || '',
    startAt,
    endAt,
    knownLength,
    source: {
      kind: source && source.kind === 'profile' ? 'profile' : 'post',
      path: source && source.path ? String(source.path) : '',
    },
    onError: typeof onError === 'function' ? onError : null,
  };
}

/* ------------------------------------------------------------------ */
/* Global state helpers                                               */
/* ------------------------------------------------------------------ */

function getMusicSnapshot(trackId) {
  const active = !!player.track && player.track.id === trackId;
  return {
    active,
    state: active ? player.state : 'idle',
    progress: active ? player.progress : null,
    repeatOne: player.repeatOne,
  };
}

function currentTotal(track = player.track) {
  if (!track) return 0;
  const total = player.progress && Number(player.progress.total);
  return Number.isFinite(total) && total > 0 ? total : track.knownLength;
}

function pruneControls() {
  for (const [key, entry] of controls) {
    const node = entry.node;
    if (!node) { controls.delete(key); continue; }
    if (node.isConnected) entry.mounted = true;
    else if (entry.mounted) controls.delete(key);
  }
}

/* Controls only need a repaint when their visible state changes. Progress is
   reported several times a second while audio advances, so keeping a small
   signature per control avoids rewriting every card's DOM on each frame. */
function snapshotSignature(snapshot) {
  const progress = snapshot.active && snapshot.progress ? snapshot.progress : null;
  const elapsed = progress && Number.isFinite(progress.elapsed) ? Math.floor(progress.elapsed) : 0;
  const total = progress && Number.isFinite(progress.total) ? Math.floor(progress.total) : 0;
  return `${snapshot.active ? snapshot.state : 'idle'}|${snapshot.repeatOne ? 'r' : '-'}|${elapsed}|${total}`;
}

function paintControls(force = false) {
  for (const entry of controls.values()) {
    try {
      const snapshot = getMusicSnapshot(entry.track.id);
      const signature = snapshotSignature(snapshot);
      if (!force && entry.lastSignature === signature) continue;
      entry.lastSignature = signature;
      entry.onPaint(snapshot);
    } catch { /* ignore */ }
  }
}

function paintAll() {
  pruneControls();
  paintControls();
  if (dockPaint) dockPaint();
}

/**
 * Register a music control (card, chip or profile song). The control's audio
 * is played through the single global player; `onPaint(snapshot)` is called
 * whenever playback state, progress or repeat-one changes.
 */
export function registerMusicControl({ id, music, source, node, onPaint, onError }) {
  const key = ++controlSeq;
  const track = normalizeTrack({ id, music, source, onError });
  const entry = {
    key, track, node, onPaint: typeof onPaint === 'function' ? onPaint : () => {},
    mounted: false, lastSignature: '',
  };
  controls.set(key, entry);
  const initial = getMusicSnapshot(track.id);
  entry.lastSignature = snapshotSignature(initial);
  entry.onPaint(initial);
  return {
    key,
    node,
    toggle() {
      if (player.track && player.track.id === track.id) {
        toggleCurrent();
        return;
      }
      startFromControl(entry);
    },
    refresh() {
      entry.lastSignature = '';
      paintControls();
    },
    unregister() {
      controls.delete(key);
    },
  };
}

function compareDocOrder(a, b) {
  if (a.node === b.node) return 0;
  try {
    const position = a.node.compareDocumentPosition(b.node);
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
  } catch { /* ignore */ }
  return a.key - b.key;
}

function isControlVisible(entry) {
  const node = entry.node;
  if (!node || !node.isConnected) return false;
  try {
    return typeof node.getClientRects === 'function' ? node.getClientRects().length > 0 : true;
  } catch {
    return true;
  }
}

/** Capture the songs currently on the page (DOM order) as the queue. */
function startFromControl(entry) {
  const sorted = [...controls.values()].sort(compareDocOrder);
  const queue = [];
  const seen = new Set();
  const add = (candidate) => {
    if (!candidate || !candidate.track || seen.has(candidate.track.id)) return;
    seen.add(candidate.track.id);
    queue.push(candidate.track);
  };
  for (const candidate of sorted) {
    if (candidate.key !== entry.key && !isControlVisible(candidate)) continue;
    add(candidate);
  }
  if (!seen.has(entry.track.id)) queue.push(entry.track);
  player.queue = queue;
  const index = queue.findIndex((item) => item.id === entry.track.id);
  player.queueIndex = index >= 0 ? index : 0;
  loadAndPlay(queue[player.queueIndex]);
}

/* ------------------------------------------------------------------ */
/* Playback engine                                                    */
/* ------------------------------------------------------------------ */

function playQueueIndex(index) {
  const track = player.queue[index];
  if (!track) return;
  player.queueIndex = index;
  loadAndPlay(track);
}

function loadAndPlay(track, { autoplay = true } = {}) {
  if (!track) return;
  player.token += 1;
  const token = player.token;
  if (player.controller) {
    try { player.controller.dispose(); } catch { /* ignore */ }
    player.controller = null;
  }
  player.track = track;
  player.state = 'idle';
  player.progress = { elapsed: 0, total: track.knownLength, ratio: 0, ready: false };

  updateMediaSession(track);

  const handleState = (next) => {
    if (token !== player.token) return;
    player.state = next;
    if (next === 'ended') {
      if (player.repeatOne) {
        queueMicrotask(() => {
          if (token !== player.token || player.state !== 'ended' || !player.controller) return;
          player.controller.toggle();
        });
      } else if (player.queueIndex >= 0 && player.queueIndex + 1 < player.queue.length) {
        const nextIndex = player.queueIndex + 1;
        queueMicrotask(() => {
          if (token !== player.token || player.state !== 'ended') return;
          playQueueIndex(nextIndex);
        });
      }
    }
    syncMediaPlaybackState();
    paintAll();
  };

  const controller = createTrackController({
    url: track.url,
    startAt: track.startAt,
    endAt: track.endAt,
    duration: track.knownLength,
    preload: 'metadata',
    onState: handleState,
    onProgress: (next) => {
      if (token !== player.token) return;
      player.progress = next || player.progress;
      paintControls();
      if (dockProgress) dockProgress();
      syncMediaPosition();
    },
    onError: () => {
      if (token !== player.token) return;
      if (track.onError) {
        try { track.onError(); } catch { /* ignore */ }
      }
    },
  });
  player.controller = controller;
  paintAll();
  if (autoplay) controller.toggle();
}

function toggleCurrent() {
  if (!player.track || !player.controller) return;
  player.controller.toggle();
}

function pausePlayer() {
  if (!player.track || !player.controller) return;
  if (player.state === 'playing' || player.state === 'loading' || player.state === 'buffering') {
    player.controller.pause();
  }
}

/** Pause the active music track (used when another sound source starts). */
export function stopPlayback() {
  pausePlayer();
}

function nextTrack() {
  if (!player.track) return;
  if (player.queue.length > 1) {
    const next = (player.queueIndex + 1) % player.queue.length;
    playQueueIndex(next);
    return;
  }
  // A single track restarts from its window start.
  loadAndPlay(player.track);
}

function previousTrack() {
  if (!player.track) return;
  const total = currentTotal();
  const elapsed = player.progress && Number.isFinite(player.progress.elapsed) ? player.progress.elapsed : 0;
  if (elapsed > 3 || player.queue.length <= 1) {
    if (player.controller) player.controller.seekRatio(0);
    return;
  }
  const previous = (player.queueIndex - 1 + player.queue.length) % player.queue.length;
  playQueueIndex(previous);
}

function seekToRatio(ratio) {
  if (!player.track || !player.controller || player.state === 'error') return;
  player.controller.seekRatio(ratio);
}

function seekToElapsed(seconds) {
  const total = currentTotal();
  if (!(total > 0) || !Number.isFinite(seconds)) return;
  seekToRatio(Math.min(1, Math.max(0, seconds / total)));
}

/** Close the dock and release the track (log control, delete, account change). */
export function closePlayer() {
  player.token += 1;
  if (player.controller) {
    try { player.controller.dispose(); } catch { /* ignore */ }
    player.controller = null;
  }
  player.track = null;
  player.state = 'idle';
  player.progress = { elapsed: 0, total: 0, ratio: 0, ready: false };
  player.queue = [];
  player.queueIndex = -1;
  player.repeatOne = false;
  player.expanded = false;
  updateMediaSession(null);
  paintAll();
}

/**
 * Stop and close the player if `trackId` is playing (or drop it from the
 * queue). Called when a post or song is deleted or its music is replaced.
 */
export function stopMusicFor(trackId) {
  const id = String(trackId);
  if (player.track && player.track.id === id) {
    closePlayer();
    return;
  }
  const index = player.queue.findIndex((item) => item.id === id);
  if (index >= 0) {
    player.queue.splice(index, 1);
    if (index < player.queueIndex) player.queueIndex -= 1;
    paintAll();
  }
}

/** Stop a profile song that is no longer present in the profile's song list. */
export function reconcileProfileMusic(path, songs) {
  if (!player.track || player.track.source.kind !== 'profile') return;
  if (player.track.source.path !== path) return;
  const valid = Array.isArray(songs) ? songs : [];
  if (!valid.some((song) => `song:${song.id}` === player.track.id)) closePlayer();
}

export function isRepeatOne() {
  return player.repeatOne;
}

export function setRepeatOne(next) {
  player.repeatOne = typeof next === 'boolean' ? next : !player.repeatOne;
  paintAll();
}

/* ------------------------------------------------------------------ */
/* Media Session                                                      */
/* ------------------------------------------------------------------ */

let lastPositionSyncAt = 0;

function getMediaSession() {
  try {
    return typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null;
  } catch {
    return null;
  }
}

function syncMediaPlaybackState() {
  const session = getMediaSession();
  if (!session) return;
  try {
    if (!player.track) session.playbackState = 'none';
    else if (player.state === 'playing') session.playbackState = 'playing';
    else session.playbackState = 'paused';
  } catch { /* ignore */ }
}

function syncMediaPosition(force = false) {
  const session = getMediaSession();
  if (!session || typeof session.setPositionState !== 'function') return;
  const track = player.track;
  if (!track) return;
  const total = currentTotal(track);
  if (!(total > 0)) return;
  const now = Date.now();
  if (!force && player.state === 'playing' && now - lastPositionSyncAt < 900) return;
  lastPositionSyncAt = now;
  const raw = player.progress && Number.isFinite(player.progress.elapsed) ? player.progress.elapsed : 0;
  const position = Math.min(Math.max(0, raw), total);
  try {
    session.setPositionState({ duration: total, playbackRate: 1, position });
  } catch { /* ignore */ }
}

function updateMediaSession(track) {
  const session = getMediaSession();
  if (!session) return;
  try {
    if (!track) {
      try { session.metadata = null; } catch { /* ignore */ }
      syncMediaPlaybackState();
      return;
    }
    if (typeof MediaMetadata === 'function') {
      const artwork = [];
      if (track.cover) {
        try { artwork.push({ src: new URL(track.cover, location.href).href }); } catch { /* ignore */ }
      }
      const artist = trackArtist(track);
      const album = String((track.music && track.music.album) || '').trim();
      try {
        session.metadata = new MediaMetadata({ title: trackTitle(track), artist, album, artwork });
      } catch {
        try { session.metadata = new MediaMetadata({ title: trackTitle(track), artist }); } catch { /* ignore */ }
      }
    }
  } catch { /* ignore */ }
  syncMediaPlaybackState();
  syncMediaPosition(true);
}

function initMediaSessionHandlers() {
  const session = getMediaSession();
  if (!session) return;
  const setHandler = (action, handler) => {
    try { session.setActionHandler(action, handler); } catch { /* unsupported action */ }
  };
  setHandler('play', () => {
    if (!player.track || !player.controller) return;
    if (player.state !== 'playing' && player.state !== 'loading' && player.state !== 'buffering') {
      player.controller.toggle();
    }
  });
  setHandler('pause', () => { pausePlayer(); });
  setHandler('stop', () => { closePlayer(); });
  setHandler('seekto', (details) => {
    if (details && Number.isFinite(details.seekTime)) seekToElapsed(details.seekTime);
  });
  setHandler('seekbackward', (details) => {
    const offset = details && Number.isFinite(details.seekOffset) ? details.seekOffset : 10;
    const elapsed = player.progress && Number.isFinite(player.progress.elapsed) ? player.progress.elapsed : 0;
    seekToElapsed(elapsed - offset);
  });
  setHandler('seekforward', (details) => {
    const offset = details && Number.isFinite(details.seekOffset) ? details.seekOffset : 10;
    const elapsed = player.progress && Number.isFinite(player.progress.elapsed) ? player.progress.elapsed : 0;
    seekToElapsed(elapsed + offset);
  });
  setHandler('nexttrack', () => { nextTrack(); });
  setHandler('previoustrack', () => { previousTrack(); });
}

/* ------------------------------------------------------------------ */
/* Sound coordination + account/session lifecycle                     */
/* ------------------------------------------------------------------ */

if (typeof window !== 'undefined') {
  window.addEventListener('twenty:sound-claimed', (event) => {
    const source = event && event.detail ? event.detail.source : null;
    if (!source || source === MUSIC_SOURCE) return;
    pausePlayer();
  });
}

// Signing out or switching accounts stops playback and closes the dock.
let sessionUserId = state.user ? state.user.id : null;
on('user', (user) => {
  const nextId = user ? user.id : null;
  if (nextId !== sessionUserId) {
    sessionUserId = nextId;
    closePlayer();
  }
});

/* ------------------------------------------------------------------ */
/* Floating dock                                                      */
/* ------------------------------------------------------------------ */

/**
 * Mount the floating player inside the app's top bar (outside routed views).
 * Re-mounting after a shell rebuild reuses the same global playback state.
 */
export function mountFloatingPlayer(host) {
  if (!host) return null;
  if (mountedDock) {
    try { mountedDock.destroy(); } catch { /* ignore */ }
    mountedDock = null;
  }

  const titleEl = el('span', { class: 'music-dock-title', dir: 'auto' });
  const subEl = el('span', { class: 'music-dock-sub', dir: 'auto' });
  const eqEl = el('span', { class: 'music-dock-eq', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'), el('i'));
  const infoBtn = el('button', {
    class: 'music-dock-info', type: 'button', 'aria-expanded': 'false',
    'aria-controls': 'music-dock-sheet', title: t('music.queueTitle'),
  }, el('span', { class: 'music-dock-txt' }, titleEl, subEl), eqEl);

  const deck = el('span', { class: 'music-dock-deck', 'aria-hidden': 'true' },
    el('span', { class: 'music-dock-disc' }), el('span', { class: 'music-dock-arm' }));
  const toggleBtn = el('button', { class: 'music-dock-btn music-dock-toggle', type: 'button' }, icon('play'));
  const nextBtn = el('button', { class: 'music-dock-btn music-dock-next', type: 'button' }, icon('nextTrack'));
  const closeBtn = el('button', { class: 'music-dock-btn music-dock-close', type: 'button' }, icon('close', 'sm'));
  const bar = el('div', { class: 'music-dock-bar' }, deck, infoBtn, toggleBtn, nextBtn, closeBtn);

  const elapsedEl = el('span', { class: 'music-dock-time music-dock-elapsed', dir: 'ltr', text: '0:00' });
  const totalEl = el('span', { class: 'music-dock-time music-dock-total', dir: 'ltr', text: '0:00' });
  const seekInput = el('input', {
    class: 'music-dock-seek-input', type: 'range', min: '0', max: '1000', step: '1', value: '0',
    dir: 'ltr', 'aria-label': t('music.seek'),
  });
  const seekRow = el('div', { class: 'music-dock-seek' }, elapsedEl, seekInput, totalEl);
  // While a pointer drags the thumb the audio is not chased on every pixel:
  // the time label previews the target, then one seek is applied on release.
  // Keyboard and tap (input + change without a held pointer) seek immediately.
  let scrubbing = false;
  let pendingRatio = null;

  const queueTitle = el('h4', { class: 'music-dock-sheet-title', text: t('music.queueTitle') });
  const queueEl = el('div', { class: 'music-dock-queue' });
  const repeatBtn = el('button', {
    class: 'music-dock-tool music-dock-repeat', type: 'button', 'aria-pressed': 'false',
  }, icon('repeat', 'sm'), el('span', { text: t('music.repeatOne') }));
  const sourceBtn = el('button', { class: 'music-dock-tool music-dock-source', type: 'button' },
    icon('link', 'sm'), el('span', { text: t('music.goToSource') }));
  const sheet = el('div', { class: 'music-dock-sheet', id: 'music-dock-sheet', hidden: true },
    queueTitle, queueEl, el('div', { class: 'music-dock-tools' }, repeatBtn, sourceBtn));

  const liveEl = el('span', { class: 'sr-only', 'aria-live': 'polite' });
  const playerEl = el('div', { class: 'music-dock-player' }, bar, seekRow, sheet);
  const root = el('div', {
    class: 'music-dock', id: 'music-dock', role: 'region',
    'aria-label': t('music.dockLabel'), hidden: true, dataset: { state: 'idle' },
  }, el('div', { class: 'music-dock-inner' }, playerEl, liveEl));

  infoBtn.addEventListener('click', () => {
    if (!player.track) return;
    player.expanded = !player.expanded;
    paintAll();
  });
  toggleBtn.addEventListener('click', () => { toggleCurrent(); });
  nextBtn.addEventListener('click', () => { nextTrack(); });
  closeBtn.addEventListener('click', () => { closePlayer(); });
  const previewSeek = (ratio) => {
    const clamped = Math.min(1, Math.max(0, ratio));
    const total = currentTotal();
    const elapsed = clamped * total;
    elapsedEl.textContent = formatClock(elapsed);
    seekInput.style.setProperty('--p', `${(clamped * 100).toFixed(1)}%`);
    seekInput.setAttribute('aria-valuetext', `${formatClock(elapsed)} / ${formatClock(total)}`);
  };
  const commitSeek = () => {
    const ratio = pendingRatio !== null ? pendingRatio : Number(seekInput.value) / 1000;
    pendingRatio = null;
    seekToRatio(ratio);
  };
  seekInput.addEventListener('pointerdown', (event) => {
    scrubbing = true;
    try { seekInput.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  });
  const endScrub = () => {
    if (!scrubbing) return;
    scrubbing = false;
    commitSeek();
  };
  seekInput.addEventListener('pointerup', endScrub);
  seekInput.addEventListener('pointercancel', () => { scrubbing = false; pendingRatio = null; paintAll(); });
  seekInput.addEventListener('lostpointercapture', endScrub);
  seekInput.addEventListener('input', () => {
    const ratio = Number(seekInput.value) / 1000;
    if (scrubbing) {
      pendingRatio = ratio;
      previewSeek(ratio);
      return;
    }
    pendingRatio = null;
    seekToRatio(ratio);
  });
  seekInput.addEventListener('change', () => {
    if (!scrubbing && pendingRatio === null) return;
    commitSeek();
  });
  repeatBtn.addEventListener('click', () => {
    setRepeatOne(!player.repeatOne);
  });
  sourceBtn.addEventListener('click', () => {
    const path = player.track && player.track.source ? player.track.source.path : '';
    if (!path) return;
    player.expanded = false;
    paintAll();
    navigate(path);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && player.expanded) {
      player.expanded = false;
      paintAll();
      infoBtn.focus();
    }
  });

  const paintDockProgress = () => {
    if (mountedDock && mountedDock.root !== root) return;
    const track = player.track;
    if (!track) return;
    const progress = player.progress || {};
    const total = currentTotal(track);
    const rawElapsed = Number.isFinite(progress.elapsed) ? progress.elapsed : 0;
    const elapsed = total > 0 ? Math.min(Math.max(0, rawElapsed), total) : Math.max(0, rawElapsed);
    const ratio = Number.isFinite(progress.ratio) ? Math.min(1, Math.max(0, progress.ratio)) : 0;
    totalEl.textContent = formatClock(total);
    if (!scrubbing) {
      elapsedEl.textContent = formatClock(elapsed);
      seekInput.value = String(Math.round(ratio * 1000));
      seekInput.style.setProperty('--p', `${(ratio * 100).toFixed(1)}%`);
      seekInput.setAttribute('aria-valuetext', `${formatClock(elapsed)} / ${formatClock(total)}`);
    }
    const artist = trackArtist(track);
    const label = scrubbing ? elapsedEl.textContent : formatClock(elapsed);
    subEl.textContent = `${label} · ${trackSourceLabel(track)}${artist ? ` · ${artist}` : ''}`;
  };

  const paintDock = () => {
    if (mountedDock && mountedDock.root !== root) return;
    const track = player.track;
    root.hidden = !track;
    if (!track) return;
    root.dataset.state = player.state;
    const active = player.state === 'loading' || player.state === 'buffering' || player.state === 'playing';
    const busy = player.state === 'loading' || player.state === 'buffering';
    const failed = player.state === 'error';
    const title = trackTitle(track);
    const full = trackFullName(track);

    titleEl.textContent = title;
    titleEl.title = title;
    subEl.title = full;
    infoBtn.setAttribute('aria-expanded', String(player.expanded));
    sheet.hidden = !player.expanded;

    const label = failed ? t('music.retry') : (active ? t('music.pause') : t('music.play'));
    toggleBtn.title = label;
    toggleBtn.setAttribute('aria-label', `${label} — ${full}`);
    toggleBtn.setAttribute('aria-busy', String(busy));
    toggleBtn.classList.toggle('is-playing', active);
    toggleBtn.classList.toggle('is-error', failed);
    if (busy) toggleBtn.replaceChildren(el('span', { class: 'spinner sm', 'aria-hidden': 'true' }));
    else toggleBtn.replaceChildren(icon(failed ? 'retry' : active ? 'pause' : 'play'));

    nextBtn.setAttribute('aria-label', t('music.next'));
    nextBtn.title = t('music.next');
    closeBtn.setAttribute('aria-label', t('music.closePlayer'));
    closeBtn.title = t('music.closePlayer');
    seekInput.disabled = failed;
    repeatBtn.setAttribute('aria-pressed', String(player.repeatOne));
    sourceBtn.disabled = !(track.source && track.source.path);

    queueEl.replaceChildren();
    player.queue.forEach((item, index) => {
      const current = index === player.queueIndex;
      const itemFull = trackFullName(item);
      const row = el('button', {
        class: 'music-dock-row', type: 'button',
        'aria-current': current ? 'true' : null,
        'aria-label': `${t('music.play')} — ${itemFull}`,
      },
        el('em', { 'aria-hidden': 'true', text: current ? '♪' : String(index + 1) }),
        el('span', { dir: 'auto', text: trackTitle(item) }),
        el('small', { dir: 'auto', text: trackSourceLabel(item) }));
      row.addEventListener('click', () => playQueueIndex(index));
      queueEl.appendChild(row);
    });

    liveEl.textContent = failed ? t('music.playError')
      : player.state === 'loading' ? t('music.stateLoading')
      : player.state === 'buffering' ? t('music.stateBuffering') : '';

    paintDockProgress();
  };

  const dock = {
    root,
    destroy() {
      scrubbing = false;
      pendingRatio = null;
      if (mountedDock === dock) mountedDock = null;
      if (dockPaint === paintDock) dockPaint = null;
      if (dockProgress === paintDockProgress) dockProgress = null;
      try { root.remove(); } catch { /* ignore */ }
    },
  };

  mountedDock = dock;
  dockPaint = paintDock;
  dockProgress = paintDockProgress;
  host.appendChild(root);
  paintDock();
  return root;
}

initMediaSessionHandlers();
