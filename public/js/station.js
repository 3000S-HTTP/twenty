/**
 * Station: a synchronized loop of the creator's media (video posts, uploaded
 * Station videos and uploaded audio tracks).
 *
 * This is not a live stream. Every viewer computes the same playback position
 * from the creator's fixed `startedAt` timestamp, the server clock (estimated
 * with a clock offset from each /api/station response) and the ordered item
 * durations. Starting muted, syncing mid-program and handling media that is
 * removed or hidden while playing all follow from that one calculation.
 *
 * Station videos are fully downloaded into memory (as a Blob) before playback
 * starts: the player shows real download progress, cancels stale downloads when
 * the item changes or the view is disposed, recalculates the live position once
 * the file is ready, seeks there and only then plays. Audio tracks stream as
 * before. Used on the creator's profile (with owner controls) and as a Home
 * feed section.
 */
import { el, icon, clear, toast, timeAgo, openModal, confirmDialog } from './ui.js';
import { api } from './api.js';
import { state, navigate, on } from './store.js';
import { t, formatNumber } from './i18n.js';
import { formatVideoClock, fileLooksLikeHevc } from './post-video.js';
import { stopPlayback as stopMusicPlayback } from './music.js';
import {
  compressAudio, compressVideo, videoCompressionSupport, probeMedia, formatBytes, CompressionError,
} from './media.js';
import { optimizeImage, MAX_UPLOAD_BYTES } from './img.js';

/** Browser mirror of shared/station.js `stationPosition` (keep in sync). */
export function stationPosition({ serverTime, startedAt, durations } = {}) {
  const list = Array.isArray(durations) ? durations.map((value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }) : [];
  let totalDuration = 0;
  for (const value of list) totalDuration += value;
  if (!list.length || totalDuration <= 0) {
    return { position: 0, totalDuration: 0, index: -1, offset: 0, elapsedMs: 0 };
  }
  // null/undefined/'' must not coerce to epoch 0 and look like a valid start.
  const start = startedAt === null || startedAt === undefined || startedAt === '' ? NaN : Number(startedAt);
  const now = serverTime === null || serverTime === undefined || serverTime === '' ? NaN : Number(serverTime);
  if (!Number.isFinite(start) || !Number.isFinite(now)) {
    return { position: 0, totalDuration, index: 0, offset: 0, elapsedMs: 0 };
  }
  const elapsedMs = Math.max(0, now - start);
  const position = ((elapsedMs / 1000) % totalDuration + totalDuration) % totalDuration;
  let cursor = 0;
  let index = list.length - 1;
  for (let i = 0; i < list.length; i += 1) {
    const duration = list[i];
    if (duration <= 0) continue;
    if (position < cursor + duration) {
      index = i;
      break;
    }
    cursor += duration;
  }
  if (index < 0) index = 0;
  cursor = 0;
  for (let i = 0; i < index; i += 1) cursor += list[i];
  const offset = Math.min(Math.max(position - cursor, 0), list[index]);
  return { position, totalDuration, index, offset, elapsedMs };
}

const STATION_REFRESH_MS = 20000;
const STATION_TICK_MS = 500;
const DRIFT_LIMIT = 1.25;
const MAX_STATION_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_STATION_AUDIO_BYTES = 5_000_000;
const MAX_STATION_MEDIA_BYTES = 100 * 1024 * 1024;
/** Source ceiling when in-browser compression is available (final upload is
 *  still capped at 25 MB). Keeps memory use bounded on phones and desktops. */
const MAX_STATION_VIDEO_SOURCE_BYTES = 100 * 1024 * 1024;
const VIDEO_READY_TIMEOUT_MS = 20000;
const VIDEO_RANGE_BYTES = 1024 * 1024;
const VIDEO_RANGE_RETRIES = 3;
const VIDEO_RANGE_RETRY_BASE_MS = 400;

const PIXEL_COVER = '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true"><path fill="#1a1b3c" d="M0 0h16v16H0z"/><path fill="#f4c877" d="M9 2h4v4H9z"/><path fill="#4a3f6b" d="M0 11h3V9h3v2h2V9h3V8h3v1h2v7H0z"/><path fill="#f0875f" d="M0 13h16v1H0z"/></svg>';
const STATION_ARM = '<svg viewBox="0 0 212 212" aria-hidden="true"><g class="needle"><path d="M186 26V96L160 134" fill="none" stroke="var(--ink)" stroke-width="5" stroke-linejoin="round"/><path d="M159 126l12 8-12 19-12-8z" fill="var(--st-trim)" stroke="var(--ink)" stroke-width="2"/></g><circle cx="186" cy="26" r="13" fill="var(--card)" stroke="var(--ink)" stroke-width="3"/><circle cx="186" cy="26" r="4" fill="var(--st-trim)"/></svg>';

/* One sound source at a time: any Station that claims sound silences the
 * others, and the music player / post videos claim the same channel. */
let stationSeq = 0;
const liveStations = new Set();
if (typeof window !== 'undefined') {
  window.addEventListener('twenty:sound-claimed', (event) => {
    const source = event && event.detail ? event.detail.source : null;
    for (const instance of liveStations) {
      if (instance && instance.id !== source) instance.muteFromOutside();
    }
  });
}

function normalizeItems(payload) {
  if (payload && Array.isArray(payload.items)) return payload.items.filter(Boolean);
  // Legacy fallback: an older backend only returned `videos` (post videos).
  if (payload && Array.isArray(payload.videos)) {
    return payload.videos.map((video) => ({
      key: `post:${video.id}`,
      source: 'post',
      kind: 'video',
      id: video.id,
      postId: video.id,
      title: video.caption || '',
      artist: '',
      caption: video.caption || '',
      url: video.url,
      poster: video.poster || null,
      image: video.poster || null,
      duration: video.duration,
      width: video.width,
      height: video.height,
      mime: video.mime,
      size: video.size,
      createdAt: video.createdAt,
    }));
  }
  return [];
}

function itemTitle(item) {
  const text = String((item && (item.title || item.caption)) || '').trim();
  return text || t('station.untitled');
}

function itemSubtitle(item, owner) {
  const artist = item && item.artist ? String(item.artist).trim() : '';
  if (artist) return artist;
  if (owner && owner.username) return `@${owner.username}`;
  return '';
}

function panelMediaTitle(media) {
  const title = String((media && media.title) || '').trim();
  if (title) return title;
  return t(media && media.kind === 'audio' ? 'station.untitledTrack' : 'station.untitled');
}

/** Small helper to wait for one of several media events with timeout/abort. */
function waitForMediaEvent(target, events, { timeout = 0, signal } = {}) {
  return new Promise((resolve, reject) => {
    let timer = 0;
    const cleanup = () => {
      for (const name of events) target.removeEventListener(name, onEvent);
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onEvent = (event) => { cleanup(); resolve(event); };
    const onAbort = () => {
      cleanup();
      const error = new Error('Aborted');
      error.name = 'AbortError';
      reject(error);
    };
    for (const name of events) target.addEventListener(name, onEvent, { once: true });
    if (signal) {
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (timeout) {
      timer = setTimeout(() => {
        cleanup();
        const error = new Error('Timeout');
        error.name = 'TimeoutError';
        reject(error);
      }, timeout);
    }
  });
}

/**
 * Probe a local video File/Blob in the browser for duration, dimensions and a
 * poster frame. MediaRecorder WebM files often omit the Duration element, so
 * a far-forward seek is used to let the browser compute it from the clusters.
 */
function probeStationVideo(source, { poster = true, timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(source);
    const probe = document.createElement('video');
    probe.preload = 'auto';
    probe.muted = true;
    probe.playsInline = true;
    probe.setAttribute('playsinline', '');
    probe.setAttribute('webkit-playsinline', '');
    let settled = false;
    let timer = 0;
    let captureTimer = 0;
    let capture = null;
    const cleanup = () => {
      clearTimeout(timer);
      if (captureTimer) clearTimeout(captureTimer);
      probe.removeEventListener('loadedmetadata', onMeta);
      probe.removeEventListener('error', onErr);
      try { probe.pause(); } catch { /* ignore */ }
      try { probe.removeAttribute('src'); probe.load(); } catch { /* ignore */ }
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const fail = () => finish(reject, new Error(t('video.errDecode')));
    const onErr = () => fail();
    const onMeta = async () => {
      try {
        let duration = Number(probe.duration);
        if (!Number.isFinite(duration) || duration <= 0) {
          duration = await new Promise((res) => {
            let done = false;
            const end = (value) => {
              if (done) return;
              done = true;
              probe.removeEventListener('durationchange', check);
              probe.removeEventListener('seeked', check);
              clearTimeout(seekTimer);
              res(value);
            };
            const check = () => {
              if (Number.isFinite(probe.duration) && probe.duration > 0) end(probe.duration);
            };
            const seekTimer = setTimeout(() => end(0), 2500);
            probe.addEventListener('durationchange', check);
            probe.addEventListener('seeked', check);
            try { probe.currentTime = 1e7; } catch { end(0); }
          });
        }
        if (settled) return;
        if (!Number.isFinite(duration) || duration <= 0 || duration > 86400) { fail(); return; }
        const width = Number(probe.videoWidth) || null;
        const height = Number(probe.videoHeight) || null;
        if (!width || !height) { fail(); return; }
        if (!poster) {
          finish(resolve, { duration, width, height, posterBlob: null, mime: source.type || '' });
          return;
        }
        capture = () => {
          try {
            const scale = Math.min(1, 960 / Math.max(width, height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(2, Math.round(width * scale));
            canvas.height = Math.max(2, Math.round(height * scale));
            const ctx = canvas.getContext('2d');
            ctx.drawImage(probe, 0, 0, canvas.width, canvas.height);
            canvas.toBlob((blob) => {
              finish(resolve, { duration, width, height, posterBlob: blob || null, mime: source.type || '' });
            }, 'image/jpeg', 0.82);
          } catch {
            finish(resolve, { duration, width, height, posterBlob: null, mime: source.type || '' });
          }
        };
        const target = Math.min(Math.max(duration * 0.1, 0.05), Math.max(0, duration - 0.02), 1.5);
        probe.addEventListener('seeked', capture, { once: true });
        captureTimer = setTimeout(() => { if (capture && !settled) capture(); }, 1500);
        try { probe.currentTime = target; } catch { capture(); }
      } catch {
        fail();
      }
    };
    probe.addEventListener('loadedmetadata', onMeta, { once: true });
    probe.addEventListener('error', onErr, { once: true });
    timer = setTimeout(fail, timeoutMs);
    probe.src = url;
    try { probe.load(); } catch { fail(); }
  });
}

/** Keep a modal preview from playing over the Station or profile music. */
function wirePreviewSound(media, sourceId) {
  const claim = () => {
    if (!media || media.paused || media.muted || media.volume === 0) return;
    stopMusicPlayback();
    try {
      window.dispatchEvent(new CustomEvent('twenty:sound-claimed', { detail: { source: sourceId } }));
    } catch { /* ignore */ }
  };
  const onClaim = (event) => {
    const src = event && event.detail ? event.detail.source : null;
    if (src === sourceId) return;
    if (media && !media.paused) {
      try { media.pause(); } catch { /* ignore */ }
    }
  };
  media.addEventListener('play', claim);
  media.addEventListener('volumechange', claim);
  window.addEventListener('twenty:sound-claimed', onClaim);
  return () => {
    media.removeEventListener('play', claim);
    media.removeEventListener('volumechange', claim);
    window.removeEventListener('twenty:sound-claimed', onClaim);
  };
}

/**
 * Build the Station section. Pass a profile (`{ user }`) for the profile card,
 * or `{ context: 'home' }` for the Home feed section. Returns `{ node, dispose }`
 * or null when the section cannot appear (guest, non-creator profile).
 */
export function stationSection(source) {
  const profileUser = source && source.user ? source.user : null;
  const isHome = !profileUser && source && source.context === 'home';
  if (!state.user) return null;
  if (profileUser && !profileUser.isCreator) return null;
  const isOwner = profileUser
    ? !!(profileUser.isMe || (state.user && state.user.id === profileUser.id))
    : false;
  const showOwnerPanel = !isHome && isOwner && !(source && source.ownerControls === false);
  const id = ++stationSeq;

  const root = el('section', {
    class: `st station-section${isHome ? ' st-home' : ''}`,
    'aria-label': t('station.playerAria'),
  });
  root.hidden = true;

  /* ---- viewer player ---- */
  const head = el('div', { class: 'head' },
    el('span', { class: 'st-title', text: t('station.title') }),
    el('span', { class: 'air' }, el('i', { 'aria-hidden': 'true' }), el('span', { text: t('station.onAir') })),
  );

  const labelWrap = el('div', { class: 'label' });
  const turn = el('div', { class: 'turn', 'aria-hidden': 'true' },
    el('div', { class: 'disc' }, labelWrap),
    el('div', { class: 'shine' }),
    el('span', { class: 'arm', html: STATION_ARM }),
  );

  const videoEl = el('video', {
    class: 'st-video', playsInline: true, preload: 'auto', muted: true,
    'aria-label': t('station.playerAria'),
  });
  videoEl.muted = true;
  videoEl.defaultMuted = true;
  videoEl.setAttribute('muted', '');
  videoEl.setAttribute('playsinline', '');
  videoEl.setAttribute('webkit-playsinline', '');
  const audioEl = el('audio', { class: 'st-audio', preload: 'auto', muted: true });
  audioEl.muted = true;

  const loadText = el('span', { class: 'st-load-text', text: '' });
  const loadFill = el('span', { class: 'st-load-fill' });
  const loadBar = el('div', { class: 'st-load-track' }, loadFill);
  const loadBox = el('div', { class: 'st-load', hidden: true, role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'spinner sm', 'aria-hidden': 'true' }),
    loadText,
    loadBar,
  );

  const screen = el('div', { class: 'screen' },
    videoEl,
    el('b', { text: t('station.videoBadge') }),
    loadBox,
  );
  const tapBtn = el('button', { class: 'st-tap', type: 'button', hidden: true, text: t('station.tapToPlay') });
  const msgIcon = el('span', { class: 'st-msg-icon' }, icon('video', 'sm'));
  const msgText = el('span', { class: 'st-msg-text', text: t('video.unavailable') });
  const retryBtn = el('button', { class: 'st-retry', type: 'button', hidden: true, text: t('music.retry') });
  const msgBox = el('div', { class: 'st-msg', hidden: true, role: 'status' }, msgIcon, msgText, retryBtn);
  const stage = el('div', { class: 'stage' }, turn, screen, tapBtn, msgBox, audioEl);

  const titleEl = el('h2', { class: 'now-title' });
  const subEl = el('span', { class: 'now-artist' });
  const eqEl = el('span', { class: 'eq', 'aria-hidden': 'true' });
  for (let k = 0; k < 12; k += 1) {
    eqEl.appendChild(el('i', { style: { animationDelay: `${-((k * 7) % 11) / 10}s` } }));
  }
  const soundBtn = el('button', {
    id: 'sound', class: 'sound', type: 'button', 'aria-pressed': 'false', text: t('station.soundOn'),
  });
  const nowRow = el('div', { class: 'now' },
    el('div', { class: 'now-copy' },
      titleEl,
      el('div', { class: 'sub' }, subEl, eqEl),
    ),
    soundBtn,
  );

  const elapsedEl = el('span', { class: 'el', text: '0:00' });
  const fillEl = el('div', { class: 'fill' });
  const railEl = el('div', {
    class: 'rail', role: 'progressbar', 'aria-label': t('station.programPosition'),
    'aria-valuemin': '0', 'aria-valuemax': '0', 'aria-valuenow': '0',
  }, fillEl);
  const durationEl = el('span', { class: 'du', text: '0:00' });
  const barEl = el('div', { class: 'bar' }, elapsedEl, railEl, durationEl);

  const peekEl = el('bdi', { id: 'peek', text: '' });
  const queueList = el('ol', { class: 'st-list' });
  const queue = el('details', { class: 'queue' },
    el('summary', {},
      el('span', { class: 'queue-label', text: t('station.upNext') }),
      peekEl,
      el('b', { 'aria-hidden': 'true', text: '▾' }),
    ),
    queueList,
  );

  const player = el('div', { class: 'st-player' }, head, stage, nowRow, barEl, queue);
  const emptyBox = el('div', { class: 'station-empty', hidden: true });
  const offBox = el('div', { class: 'station-empty', hidden: true });
  const panelSlot = el('div', { class: 'station-panel-slot' });
  root.append(player, emptyBox, offBox);
  if (showOwnerPanel) root.appendChild(panelSlot);

  let disposed = false;
  const cleanups = [];
  let payload = null;
  let items = [];
  let offset = 0;
  let index = -1;
  let currentKey = null;
  let currentUrl = '';
  let activeKind = '';
  let muted = true;
  let blocked = false;
  let errored = false;
  let errorRetries = 0;
  let errorRetryTimer = null;
  let syncTimer = null;
  let tickTimer = null;
  let refreshing = null;
  let refreshQueued = false;
  let queueSignature = '';
  let infoSignature = '';

  /* Loading state for the current video. Only the active item is fetched; the
   * rest of the playlist is never downloaded ahead of time. */
  let loadToken = 0;
  let videoAbort = null;
  let videoObjectUrl = null;
  let videoLoading = false;
  let pendingReadyToken = 0;
  let pendingReadyKind = '';
  let readyTimer = null;

  const instance = {
    id,
    muteFromOutside: () => {
      if (disposed || muted) return;
      muted = true;
      applyMuted();
    },
  };
  liveStations.add(instance);
  cleanups.push(() => liveStations.delete(instance));

  const activeMedia = () => (activeKind === 'video' ? videoEl : activeKind === 'audio' ? audioEl : null);

  const paintSound = () => {
    const label = muted ? t('station.soundOn') : t('station.soundOff');
    soundBtn.textContent = label;
    soundBtn.setAttribute('aria-label', label);
    soundBtn.title = label;
    soundBtn.setAttribute('aria-pressed', String(!muted));
    root.classList.toggle('is-muted', muted);
  };

  const applyMuted = () => {
    for (const media of [videoEl, audioEl]) {
      media.muted = muted;
      if (!muted) {
        try { media.volume = 1; } catch { /* ignore */ }
      }
    }
    paintSound();
  };

  const claimSound = () => {
    stopMusicPlayback();
    try {
      window.dispatchEvent(new CustomEvent('twenty:sound-claimed', { detail: { source: id } }));
    } catch { /* ignore */ }
  };

  const syncPlayingClass = () => {
    const media = activeMedia();
    const playing = !!media && !media.paused && !media.ended && !errored && !videoLoading;
    root.classList.toggle('playing', playing);
  };

  const computePosition = () => {
    if (!payload || !items.length) return null;
    return stationPosition({
      serverTime: Date.now() + offset,
      startedAt: payload.startedAt,
      durations: items.map((item) => item.duration),
    });
  };

  const paintLabel = (item) => {
    clear(labelWrap);
    const image = item && (item.poster || item.image);
    if (image) {
      labelWrap.appendChild(el('img', { src: image, alt: '', loading: 'lazy', decoding: 'async' }));
    } else {
      labelWrap.appendChild(el('span', { class: 'label-fallback', html: PIXEL_COVER }));
    }
  };

  const paintItemInfo = (item) => {
    const isVideo = item.kind === 'video';
    root.classList.toggle('video', isVideo);
    root.classList.toggle('audio', !isVideo);
    titleEl.title = itemTitle(item);
    titleEl.replaceChildren(el('bdi', { dir: 'auto', text: itemTitle(item) }));
    const sub = itemSubtitle(item, payload && payload.owner);
    subEl.replaceChildren(el('bdi', { dir: 'auto', text: sub }));
    subEl.hidden = !sub;
    paintLabel(item);
  };

  const paintQueue = (safeIndex) => {
    if (!items.length) return;
    const next = items[(safeIndex + 1) % items.length];
    peekEl.textContent = next ? itemTitle(next) : '';
    const signature = `${safeIndex}|${items.map((item) => `${item.key}~${item.kind}~${itemTitle(item)}~${Number(item.duration) || 0}`).join('|')}`;
    if (signature === queueSignature) return;
    queueSignature = signature;
    const rows = [];
    for (let k = 0; k < items.length; k += 1) {
      const item = items[(safeIndex + k) % items.length];
      const ic = el('span', { class: 'ic', 'aria-hidden': 'true' });
      if (item.kind === 'audio') ic.appendChild(el('span', { class: 'mini' }));
      else ic.textContent = '▶';
      const li = el('li', { class: k === 0 ? 'on' : '' },
        ic,
        el('bdi', { dir: 'auto', text: itemTitle(item) }),
        el('span', { class: 'q-dur', text: formatVideoClock(item.duration) }),
      );
      if (k === 0) li.setAttribute('aria-current', 'true');
      rows.push(li);
    }
    queueList.replaceChildren(...rows);
  };

  const paintProgress = (item, offsetSeconds) => {
    const media = activeMedia();
    let duration = Number(item.duration) > 0 ? Number(item.duration) : 0;
    if (!duration && media && Number.isFinite(media.duration) && media.duration > 0) duration = media.duration;
    const current = Math.max(0, Math.min(duration || offsetSeconds, Number(offsetSeconds) || 0));
    const ratio = duration > 0 ? Math.min(1, current / duration) : 0;
    fillEl.style.width = `${(ratio * 100).toFixed(2)}%`;
    elapsedEl.textContent = formatVideoClock(current);
    durationEl.textContent = formatVideoClock(duration);
    railEl.setAttribute('aria-valuemax', String(Math.round(duration)));
    railEl.setAttribute('aria-valuenow', String(Math.round(current)));
    railEl.setAttribute('aria-valuetext', `${formatVideoClock(current)} / ${formatVideoClock(duration)}`);
  };

  const paintLoading = (visible, percent = null, phase = 'download') => {
    if (!visible) {
      loadBox.hidden = true;
      loadBar.classList.remove('is-indeterminate');
      root.classList.remove('is-loading');
      return;
    }
    loadBox.hidden = false;
    root.classList.add('is-loading');
    if (phase === 'preparing') {
      loadText.textContent = t('station.videoPreparing');
      loadFill.style.width = '100%';
      loadBar.classList.remove('is-indeterminate');
    } else if (typeof percent === 'number' && Number.isFinite(percent)) {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      loadText.textContent = t('station.videoLoading', { percent: formatNumber(clamped) });
      loadFill.style.width = `${clamped}%`;
      loadBar.classList.remove('is-indeterminate');
    } else {
      loadText.textContent = t('station.videoLoadingUnknown');
      loadFill.style.width = '100%';
      loadBar.classList.add('is-indeterminate');
    }
  };

  const paintNow = (pos) => {
    if (!payload || !items.length) return;
    const safeIndex = Math.max(0, Math.min(items.length - 1, pos && pos.index >= 0 ? pos.index : index));
    const item = items[safeIndex];
    if (!item) return;
    index = safeIndex;
    const signature = `${item.key}|${item.kind}|${itemTitle(item)}|${itemSubtitle(item, payload.owner)}|${item.poster || item.image || ''}`;
    if (signature !== infoSignature) {
      infoSignature = signature;
      paintItemInfo(item);
    }
    paintQueue(safeIndex);
    const media = activeMedia();
    const offsetSeconds = pos && Number.isFinite(pos.offset)
      ? pos.offset
      : (media ? Number(media.currentTime) || 0 : 0);
    paintProgress(item, offsetSeconds);
  };

  const mediaLimit = (media, item) => {
    if (media && Number.isFinite(media.duration) && media.duration > 0) {
      return Math.max(0, media.duration - 0.05);
    }
    return Math.max(0, (Number(item.duration) || 0) - 0.05);
  };

  /* ---- media resource lifecycle ---- */
  const clearReadyTimer = () => {
    if (readyTimer) clearTimeout(readyTimer);
    readyTimer = null;
  };

  const abortVideoFetch = () => {
    if (videoAbort) {
      try { videoAbort.abort(); } catch { /* ignore */ }
      videoAbort = null;
    }
  };

  const revokeVideoObjectUrl = () => {
    if (videoObjectUrl) {
      try { URL.revokeObjectURL(videoObjectUrl); } catch { /* ignore */ }
      videoObjectUrl = null;
    }
  };

  const clearVideoElement = () => {
    try { videoEl.pause(); } catch { /* ignore */ }
    videoEl.removeAttribute('src');
    try { videoEl.load(); } catch { /* ignore */ }
    videoEl.removeAttribute('poster');
  };

  const clearAudioElement = () => {
    try { audioEl.pause(); } catch { /* ignore */ }
    audioEl.removeAttribute('src');
    try { audioEl.load(); } catch { /* ignore */ }
  };

  const resetMediaState = () => {
    loadToken += 1;
    abortVideoFetch();
    clearVideoElement();
    revokeVideoObjectUrl();
    clearAudioElement();
    clearReadyTimer();
    pendingReadyToken = 0;
    pendingReadyKind = '';
    videoLoading = false;
    paintLoading(false);
    index = -1;
    currentKey = null;
    currentUrl = '';
    activeKind = '';
    errored = false;
    blocked = false;
    errorRetries = 0;
    queueSignature = '';
    infoSignature = '';
    root.classList.remove('playing', 'is-error', 'is-blocked');
    msgBox.hidden = true;
    retryBtn.hidden = true;
    tapBtn.hidden = true;
  };

  const haltMedia = () => {
    if (errorRetryTimer) { clearTimeout(errorRetryTimer); errorRetryTimer = null; }
    resetMediaState();
  };

  /* ---- playback helpers ---- */
  const safePlay = (token = loadToken) => {
    if (disposed || blocked || document.hidden) return;
    if (token !== loadToken || errored || videoLoading) return;
    const media = activeMedia();
    if (!media || !media.getAttribute('src')) return;
    if (!media.paused && !media.ended) return;
    let attempt;
    try {
      attempt = media.play();
    } catch {
      return;
    }
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch((error) => {
        if (disposed || token !== loadToken) return;
        if (error && error.name === 'AbortError') return;
        if (media.error) return;
        if (!media.paused) return;
        if (activeMedia() !== media) return;
        // Muted autoplay was refused or playback needs a gesture: show the
        // tap-to-play affordance until the viewer interacts.
        blocked = true;
        tapBtn.hidden = false;
        root.classList.add('is-blocked');
        syncPlayingClass();
      });
    }
  };

  const seekToFreshPosition = (media, item, fresh) => {
    if (!media || media.readyState < 1) return false;
    const limit = mediaLimit(media, item);
    const target = Math.max(0, Math.min(Number(fresh.offset) || 0, limit));
    try { media.currentTime = target; } catch { /* ignore */ }
    return true;
  };

  const prepareVideoReady = (token) => {
    if (disposed || token !== loadToken || token !== pendingReadyToken) return;
    if (pendingReadyKind !== 'video') return;
    if (videoEl.readyState < 3) return; // wait for canplay
    pendingReadyToken = 0;
    pendingReadyKind = '';
    clearReadyTimer();
    const fresh = computePosition();
    if (!fresh || fresh.index < 0) return;
    const freshItem = items[fresh.index];
    if (!freshItem || freshItem.key !== currentKey) {
      applyClock({ forceSeek: true });
      return;
    }
    errorRetries = 0;
    videoLoading = false;
    paintLoading(false);
    seekToFreshPosition(videoEl, freshItem, fresh);
    paintNow(fresh);
    safePlay(token);
    syncPlayingClass();
  };

  const prepareAudioReady = (token) => {
    if (disposed || token !== loadToken || token !== pendingReadyToken) return;
    if (pendingReadyKind !== 'audio') return;
    if (audioEl.readyState < 1) return;
    pendingReadyToken = 0;
    pendingReadyKind = '';
    clearReadyTimer();
    const fresh = computePosition();
    if (!fresh || fresh.index < 0) return;
    const freshItem = items[fresh.index];
    if (!freshItem || freshItem.key !== currentKey) {
      applyClock({ forceSeek: true });
      return;
    }
    errorRetries = 0;
    seekToFreshPosition(audioEl, freshItem, fresh);
    paintNow(fresh);
    safePlay(token);
    syncPlayingClass();
  };

  const startReadyTimeout = (token, kind) => {
    clearReadyTimer();
    readyTimer = window.setTimeout(() => {
      readyTimer = null;
      if (disposed || token !== loadToken || token !== pendingReadyToken) return;
      pendingReadyToken = 0;
      pendingReadyKind = '';
      const media = kind === 'video' ? videoEl : audioEl;
      if (media.getAttribute('src')) {
        if (kind === 'video') { clearVideoElement(); revokeVideoObjectUrl(); }
        else clearAudioElement();
      }
      videoLoading = false;
      paintLoading(false);
      failCurrent(token, {
        code: 'timeout',
        userMessage: t(kind === 'audio' ? 'songs.playError' : 'station.videoLoadError'),
      });
    }, VIDEO_READY_TIMEOUT_MS);
  };

  const scheduleAutoRetry = () => {
    if (errorRetries >= 2 || disposed) return;
    if (errorRetryTimer) clearTimeout(errorRetryTimer);
    errorRetryTimer = window.setTimeout(() => {
      errorRetryTimer = null;
      if (disposed || !errored) return;
      errorRetries += 1;
      refresh({ silent: true });
      retryCurrent({ manual: false });
    }, 2500);
  };

  const failCurrent = (token, failure) => {
    if (disposed || token !== loadToken) return;
    abortVideoFetch();
    if (activeKind === 'video') {
      clearVideoElement();
      revokeVideoObjectUrl();
    } else if (activeKind === 'audio') {
      clearAudioElement();
    }
    clearReadyTimer();
    pendingReadyToken = 0;
    pendingReadyKind = '';
    videoLoading = false;
    paintLoading(false);
    errored = true;
    root.classList.add('is-error');
    root.classList.remove('playing');
    msgIcon.replaceChildren(icon(activeKind === 'audio' ? 'music' : 'video', 'sm'));
    msgText.textContent = (failure && failure.userMessage)
      || t(activeKind === 'audio' ? 'songs.playError' : 'station.videoLoadError');
    msgBox.hidden = false;
    retryBtn.hidden = false;
    tapBtn.hidden = true;
    root.classList.remove('is-blocked');
    syncPlayingClass();
    scheduleAutoRetry();
  };

  const retryCurrent = ({ manual = true } = {}) => {
    if (disposed) return;
    if (errorRetryTimer) { clearTimeout(errorRetryTimer); errorRetryTimer = null; }
    if (manual) errorRetries = 0;
    const fresh = computePosition();
    if (!fresh || fresh.index < 0) return;
    const item = items[fresh.index];
    if (!item) return;
    errored = false;
    blocked = false;
    msgBox.hidden = true;
    retryBtn.hidden = true;
    tapBtn.hidden = true;
    root.classList.remove('is-error', 'is-blocked');
    loadCurrent({ index: fresh.index, offset: fresh.offset }, { force: true });
  };

  const handleElementError = (kind) => {
    if (disposed) return;
    const media = kind === 'video' ? videoEl : audioEl;
    if (!media.getAttribute('src')) return;
    if (activeKind !== kind) return;
    const token = loadToken;
    failCurrent(token, {
      code: 'media',
      userMessage: t(kind === 'audio' ? 'songs.playError' : 'video.unavailable'),
    });
  };

  /* ---- item loading ---- */
  const loadAudioItem = (item, token) => {
    pendingReadyToken = token;
    pendingReadyKind = 'audio';
    startReadyTimeout(token, 'audio');
    audioEl.preload = 'auto';
    audioEl.src = item.url;
    try { audioEl.load(); } catch { /* ignore */ }
    if (audioEl.readyState >= 1) prepareAudioReady(token);
  };

  const loadVideoItem = async (item, token) => {
    videoEl.preload = 'auto';
    videoEl.poster = item.poster || item.image || '';
    videoLoading = true;
    paintLoading(true, 0);
    const controller = new AbortController();
    videoAbort = controller;
    const signal = controller.signal;
    const stale = () => disposed || token !== loadToken || signal.aborted;
    const abortError = () => {
      const error = new Error('Aborted');
      error.name = 'AbortError';
      return error;
    };
    const rangeError = (code, userMessage, retryable = true) => {
      const error = new Error(code);
      error.code = code;
      error.userMessage = userMessage;
      error.retryable = retryable;
      return error;
    };
    const wait = (ms) => new Promise((resolve, reject) => {
      if (signal.aborted) { reject(abortError()); return; }
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        reject(abortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
    const readLength = (value, required) => {
      const text = value == null ? '' : String(value).trim();
      if (!text) {
        if (required) throw rangeError('incomplete', t('station.videoLoadError'));
        return null;
      }
      if (!/^\d+$/.test(text)) throw rangeError('incomplete', t('station.videoLoadError'));
      const length = Number(text);
      if (!Number.isSafeInteger(length)) throw rangeError('incomplete', t('station.videoLoadError'));
      return length;
    };
    const parseContentRange = (value) => {
      const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(String(value || '').trim());
      if (!match) return null;
      const start = Number(match[1]);
      const end = Number(match[2]);
      const total = Number(match[3]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(total)) return null;
      if (total <= 0 || start < 0 || end < start || end >= total) return null;
      return { start, end, total };
    };
    const requestRange = async (rangeStart, rangeEnd, knownTotal, onBytes) => {
      if (stale()) throw abortError();
      const response = await fetch(item.url, {
        credentials: 'same-origin',
        signal,
        headers: { Range: `bytes=${rangeStart}-${rangeEnd}` },
      });
      if (stale()) {
        try { if (response.body && typeof response.body.cancel === 'function') await response.body.cancel(); } catch { /* ignore */ }
        throw abortError();
      }
      const cancelBody = async () => {
        try {
          if (response.body && typeof response.body.cancel === 'function') await response.body.cancel();
        } catch { /* ignore */ }
      };
      let reader = null;
      try {
        if (!response.ok) {
          if (response.status === 404) throw rangeError('missing', t('video.unavailable'), false);
          throw rangeError('network', t('station.videoLoadError'));
        }
        if (response.status !== 200 && response.status !== 206) {
          throw rangeError('network', t('station.videoLoadError'));
        }
        const encoding = String(response.headers.get('content-encoding') || '').trim().toLowerCase();
        if (encoding && encoding !== 'identity') {
          throw rangeError('incomplete', t('station.videoLoadError'));
        }
        const type = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!type.startsWith('video/')) {
          throw rangeError('type', t('station.videoLoadError'));
        }
        if (response.status === 200 && (rangeStart !== 0 || knownTotal !== null)) {
          throw rangeError('incomplete', t('station.videoLoadError'));
        }
        const declaredLength = readLength(response.headers.get('content-length'), true);
        if (declaredLength <= 0) throw rangeError('incomplete', t('station.videoLoadError'));
        let range = null;
        let expectedLength = declaredLength;
        if (response.status === 206) {
          range = parseContentRange(response.headers.get('content-range'));
          if (!range || range.start !== rangeStart || range.end > rangeEnd) {
            throw rangeError('incomplete', t('station.videoLoadError'));
          }
          if (knownTotal !== null && range.total !== knownTotal) {
            throw rangeError('incomplete', t('station.videoLoadError'));
          }
          expectedLength = range.end - range.start + 1;
          if (expectedLength <= 0 || declaredLength !== expectedLength) {
            throw rangeError('incomplete', t('station.videoLoadError'));
          }
        }
        const progressTotal = range ? range.total : declaredLength;
        const chunks = [];
        let bytes = 0;
        const onChunk = () => {
          if (typeof onBytes === 'function' && progressTotal) onBytes(bytes, progressTotal);
        };
        if (response.body && typeof response.body.getReader === 'function') {
          reader = response.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (stale()) {
              try { await reader.cancel(); } catch { /* ignore */ }
              reader = null;
              throw abortError();
            }
            if (value && value.byteLength) {
              chunks.push(value);
              bytes += value.byteLength;
              onChunk();
            }
          }
          reader = null;
        } else {
          const buffer = await response.arrayBuffer();
          if (stale()) throw abortError();
          if (buffer.byteLength) {
            chunks.push(new Uint8Array(buffer));
            bytes = buffer.byteLength;
            onChunk();
          }
        }
        if (stale()) throw abortError();
        if (!bytes || bytes !== expectedLength) {
          throw rangeError('incomplete', t('station.videoLoadError'));
        }
        if (response.status === 200 && bytes !== declaredLength) {
          throw rangeError('incomplete', t('station.videoLoadError'));
        }
        return { status: response.status, type, range, chunks, bytes };
      } catch (error) {
        if (reader) {
          try { await reader.cancel(); } catch { /* ignore */ }
        } else {
          await cancelBody();
        }
        throw error;
      }
    };
    try {
      const chunks = [];
      let received = 0;
      let total = null;
      let mediaType = '';
      let nextStart = 0;
      let done = false;
      while (!done) {
        if (stale()) return;
        const rangeEnd = nextStart + VIDEO_RANGE_BYTES - 1;
        let result = null;
        let retry = 0;
        for (;;) {
          try {
            result = await requestRange(nextStart, rangeEnd, total, (localBytes, progressTotal) => {
              if (stale()) return;
              const percent = Math.min(99, Math.floor(((received + localBytes) / progressTotal) * 100));
              paintLoading(true, percent);
            });
            break;
          } catch (error) {
            if (stale() || (error && error.name === 'AbortError')) throw abortError();
            if (error && error.retryable === false) throw error;
            if (retry >= VIDEO_RANGE_RETRIES) throw error;
            retry += 1;
            if (total) paintLoading(true, Math.min(99, Math.floor((received / total) * 100)));
            await wait(VIDEO_RANGE_RETRY_BASE_MS * (2 ** (retry - 1)));
            if (stale()) throw abortError();
          }
        }
        if (stale()) return;
        if (!mediaType) mediaType = result.type;
        if (result.status === 200) {
          for (const chunk of result.chunks) chunks.push(chunk);
          received += result.bytes;
          total = result.bytes;
          done = true;
        } else {
          const range = result.range;
          if (total === null) total = range.total;
          else if (total !== range.total) {
            throw rangeError('incomplete', t('station.videoLoadError'));
          }
          for (const chunk of result.chunks) chunks.push(chunk);
          received += result.bytes;
          const percent = total ? Math.min(99, Math.floor((received / total) * 100)) : null;
          paintLoading(true, percent);
          if (range.end >= total - 1) done = true;
          else nextStart = range.end + 1;
        }
      }
      if (stale()) return;
      if (!received || total === null || received !== total) {
        throw rangeError('incomplete', t('station.videoLoadError'));
      }
      const blob = new Blob(chunks, { type: mediaType || 'video/mp4' });
      chunks.length = 0;
      videoAbort = null;
      if (stale()) return;
      const objectUrl = URL.createObjectURL(blob);
      videoObjectUrl = objectUrl;
      paintLoading(true, 100, 'preparing');
      pendingReadyToken = token;
      pendingReadyKind = 'video';
      startReadyTimeout(token, 'video');
      videoEl.src = objectUrl;
      try { videoEl.load(); } catch { /* ignore */ }
      if (videoEl.readyState >= 3) prepareVideoReady(token);
    } catch (error) {
      if (disposed || token !== loadToken) return;
      if (error && error.name === 'AbortError') return;
      videoAbort = null;
      const failure = error && error.userMessage
        ? error
        : { code: (error && error.code) || 'network', userMessage: t('station.videoLoadError') };
      failCurrent(token, failure);
    }
  };

  const loadCurrent = (pos, { force = false } = {}) => {
    const item = items[pos.index];
    if (!item) return;
    const kind = item.kind === 'audio' ? 'audio' : 'video';
    if (!force && currentKey === item.key && currentUrl === item.url && activeKind === kind && !errored) return;
    const previousKey = currentKey;
    const token = ++loadToken;
    abortVideoFetch();
    clearVideoElement();
    revokeVideoObjectUrl();
    clearAudioElement();
    clearReadyTimer();
    pendingReadyToken = 0;
    pendingReadyKind = '';
    videoLoading = false;
    paintLoading(false);
    if (item.key !== previousKey) errorRetries = 0;
    index = pos.index;
    currentKey = item.key;
    currentUrl = item.url || '';
    activeKind = kind;
    errored = false;
    blocked = false;
    infoSignature = '';
    msgBox.hidden = true;
    retryBtn.hidden = true;
    tapBtn.hidden = true;
    root.classList.remove('is-error', 'is-blocked', 'playing');
    root.classList.toggle('video', kind === 'video');
    root.classList.toggle('audio', kind === 'audio');
    applyMuted();
    paintItemInfo(item);
    paintQueue(pos.index);
    paintNow(pos);
    if (kind === 'video') loadVideoItem(item, token);
    else loadAudioItem(item, token);
    syncPlayingClass();
  };

  const requestPlay = () => {
    if (disposed) return;
    blocked = false;
    tapBtn.hidden = true;
    root.classList.remove('is-blocked');
    applyClock({ forceSeek: true });
    if (!videoLoading && !errored) safePlay(loadToken);
    syncPlayingClass();
  };

  const applyClock = ({ forceSeek = false } = {}) => {
    if (disposed || !payload || !payload.enabled || !items.length) return;
    const pos = computePosition();
    if (!pos || pos.index < 0) return;
    const item = items[pos.index];
    if (!item) return;
    const kind = item.kind === 'audio' ? 'audio' : 'video';
    if (currentKey !== item.key || currentUrl !== item.url || activeKind !== kind) {
      loadCurrent(pos);
      return;
    }
    if (errored) { syncPlayingClass(); return; }
    paintNow(pos);
    if (videoLoading) { syncPlayingClass(); return; }
    const media = activeMedia();
    if (media && media.readyState >= 1) {
      const drift = Math.abs((media.currentTime || 0) - pos.offset);
      if ((forceSeek || drift > DRIFT_LIMIT) && !media.seeking) {
        try {
          media.currentTime = Math.max(0, Math.min(pos.offset, mediaLimit(media, item)));
        } catch { /* ignore */ }
      }
    }
    if (media && media.paused && !blocked && !document.hidden) safePlay(loadToken);
    syncPlayingClass();
  };

  const tick = () => {
    if (disposed || document.hidden) return;
    applyClock();
  };

  /* ---- single set of media event listeners (no per-load duplicates) ---- */
  videoEl.addEventListener('loadedmetadata', () => {
    if (pendingReadyToken === loadToken && pendingReadyKind === 'video' && videoEl.readyState >= 3) {
      prepareVideoReady(loadToken);
    }
  });
  videoEl.addEventListener('canplay', () => {
    if (pendingReadyToken === loadToken && pendingReadyKind === 'video') {
      prepareVideoReady(loadToken);
    }
  });
  audioEl.addEventListener('loadedmetadata', () => {
    if (pendingReadyToken === loadToken && pendingReadyKind === 'audio') {
      prepareAudioReady(loadToken);
    }
  });
  for (const [media, kind] of [[videoEl, 'video'], [audioEl, 'audio']]) {
    media.addEventListener('play', syncPlayingClass);
    media.addEventListener('playing', () => {
      syncPlayingClass();
      if (payload && payload.enabled) {
        const pos = computePosition();
        if (pos) paintNow(pos);
      }
    });
    media.addEventListener('pause', syncPlayingClass);
    media.addEventListener('waiting', syncPlayingClass);
    media.addEventListener('ended', () => {
      if (!disposed) {
        applyClock({ forceSeek: true });
        syncPlayingClass();
      }
    });
    media.addEventListener('timeupdate', () => {
      if (disposed || errored || !payload || !payload.enabled || !items.length) return;
      const pos = computePosition();
      if (pos) paintNow(pos);
      syncPlayingClass();
    });
    media.addEventListener('error', () => handleElementError(kind));
  }

  soundBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    muted = !muted;
    if (!muted) claimSound();
    applyMuted();
  });
  tapBtn.addEventListener('click', (event) => { event.stopPropagation(); requestPlay(); });
  retryBtn.addEventListener('click', (event) => { event.stopPropagation(); retryCurrent({ manual: true }); });
  stage.addEventListener('click', () => { if (blocked) requestPlay(); });

  /* ---- render states ---- */
  const paintEmpty = (node, iconName, text, action) => {
    clear(node);
    node.append(
      el('span', { class: 'station-empty-icon' }, icon(iconName)),
      el('span', { class: 'station-empty-text', text }),
      action || '',
    );
  };

  const setHidden = (node, hidden) => { node.hidden = hidden; };

  const renderStage = ({ forceSeek = false } = {}) => {
    if (!payload) return;
    const enabled = !!payload.enabled;
    const hasItems = items.length > 0;
    if (isHome) {
      // Home only shows the Station while it is on and has something to play.
      if (!enabled || !hasItems) {
        haltMedia();
        root.hidden = true;
        return;
      }
      root.hidden = false;
      setHidden(offBox, true);
      setHidden(emptyBox, true);
      setHidden(player, false);
      applyClock({ forceSeek });
      return;
    }
    if (!enabled) {
      haltMedia();
      setHidden(player, true);
      setHidden(emptyBox, true);
      if (isOwner) {
        root.hidden = false;
        setHidden(offBox, false);
        paintEmpty(offBox, 'video', t('station.offOwner'));
      } else {
        setHidden(offBox, true);
        root.hidden = true;
      }
      return;
    }
    root.hidden = false;
    setHidden(offBox, true);
    if (!hasItems) {
      haltMedia();
      setHidden(player, true);
      setHidden(emptyBox, false);
      paintEmpty(emptyBox, 'music', isOwner ? t('station.emptyOwner') : t('station.empty'));
      return;
    }
    setHidden(emptyBox, true);
    setHidden(player, false);
    applyClock({ forceSeek });
  };

  /* ---- server sync (clock + visibility + removed media) ---- */
  const refresh = ({ silent = true } = {}) => {
    if (disposed) return Promise.resolve();
    if (refreshing) {
      refreshQueued = true;
      return refreshing;
    }
    refreshing = (async () => {
      try {
        const sentAt = Date.now();
        const data = await api.station();
        const receivedAt = Date.now();
        if (disposed) return;
        const prevKeys = items.map((item) => item.key).join(',');
        const prevShape = items.map((item) => `${item.key}~${item.url}~${Number(item.duration) || 0}~${item.poster || item.image || ''}`).join('|');
        const prevStarted = payload ? payload.startedAt : undefined;
        const prevEnabled = payload ? payload.enabled : undefined;
        // Estimate the server clock at the midpoint of the request so latency
        // does not push the synchronized position ahead or behind.
        offset = Number(data.serverTime) - (sentAt + receivedAt) / 2;
        payload = data;
        items = normalizeItems(data);
        if (isHome && (!data.owner || !data.owner.isCreator)) {
          haltMedia();
          root.hidden = true;
          return;
        }
        const keys = items.map((item) => item.key).join(',');
        const shape = items.map((item) => `${item.key}~${item.url}~${Number(item.duration) || 0}~${item.poster || item.image || ''}`).join('|');
        const changed = keys !== prevKeys || shape !== prevShape || data.startedAt !== prevStarted || data.enabled !== prevEnabled;
        renderStage({ forceSeek: changed });
      } catch (error) {
        if (disposed) return;
        if (error && error.status === 401) {
          haltMedia();
          clear(root);
          root.hidden = true;
          dispose();
          return;
        }
        if (!silent && error) toast(error.message, 'error');
      } finally {
        refreshing = null;
        if (refreshQueued && !disposed) {
          refreshQueued = false;
          refresh({ silent: true });
        }
      }
    })();
    return refreshing;
  };

  const onVisibility = () => {
    if (document.hidden) {
      const media = activeMedia();
      if (media && !media.paused) {
        try { media.pause(); } catch { /* ignore */ }
      }
      syncPlayingClass();
      return;
    }
    refresh();
  };
  document.addEventListener('visibilitychange', onVisibility);
  cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));

  syncTimer = window.setInterval(() => {
    if (document.hidden || disposed) return;
    refresh();
  }, STATION_REFRESH_MS);
  tickTimer = window.setInterval(tick, STATION_TICK_MS);
  cleanups.push(() => {
    window.clearInterval(syncTimer);
    window.clearInterval(tickTimer);
    if (errorRetryTimer) window.clearTimeout(errorRetryTimer);
    errorRetryTimer = null;
    haltMedia();
  });

  /* A Video Post thumbnail edit arrives as a local event, so every Station on
     the page (profile or Home) swaps its poster without waiting for a poll. */
  let paintPanelRef = null;
  const onPostUpdated = (event) => {
    if (disposed || !event || !event.post) return;
    const id = String(event.id ?? event.post.id ?? '');
    if (!id) return;
    const hasImage = event.post.image !== undefined;
    const poster = hasImage ? (event.post.image || '') : '';
    const caption = event.post.caption;
    for (const item of items) {
      if (item.source !== 'post' || String(item.postId) !== id) continue;
      if (hasImage) { item.poster = poster || null; item.image = poster || null; }
      if (caption !== undefined) { item.caption = caption; item.title = caption; }
      if (hasImage && currentKey === item.key) videoEl.poster = poster;
    }
    if (payload && Array.isArray(payload.videos)) {
      for (const video of payload.videos) {
        if (String(video.id) !== id) continue;
        if (hasImage) video.poster = poster || null;
        if (caption !== undefined) video.caption = caption;
      }
    }
    if (panel && Array.isArray(panel.videos)) {
      for (const video of panel.videos) {
        if (String(video.id) !== id) continue;
        if (hasImage) video.poster = poster || null;
        if (caption !== undefined) video.caption = caption;
      }
      if (paintPanelRef) paintPanelRef();
    }
    infoSignature = '';
    if (payload && items.length) {
      const pos = computePosition();
      if (pos) paintNow(pos);
      else if (index >= 0) paintNow({ index, offset: Number(videoEl.currentTime) || 0 });
    }
  };
  cleanups.push(on('post:updated', onPostUpdated));
  cleanups.push(() => { paintPanelRef = null; });

  /* ---- creator controls (profile owner only) ---- */
  let panel = null;

  const applyPanelPayload = (data) => {
    if (!data) return;
    panel.enabled = !!data.enabled;
    if (data.startedAt !== undefined) panel.startedAt = data.startedAt || null;
    if (Array.isArray(data.videos)) panel.videos = data.videos;
    if (Array.isArray(data.media)) panel.media = data.media;
    const list = Array.isArray(data.items) ? data.items : (Array.isArray(data.playlist) ? data.playlist : null);
    if (list) {
      panel.playlist = list.map((item) => (typeof item === 'string' ? item : item && item.key)).filter(Boolean);
    } else {
      const postIds = Array.isArray(data.selectedPostIds) ? data.selectedPostIds : [];
      const mediaIds = Array.isArray(data.selectedMediaIds) ? data.selectedMediaIds : [];
      panel.playlist = [
        ...postIds.map((value) => `post:${Number(value)}`),
        ...mediaIds.map((value) => `media:${Number(value)}`),
      ];
    }
    if (data.usedBytes !== undefined) panel.usedBytes = Number(data.usedBytes) || 0;
    if (data.maxBytes !== undefined) panel.maxBytes = Number(data.maxBytes) || MAX_STATION_MEDIA_BYTES;
    panel.remainingBytes = data.remainingBytes !== undefined
      ? Number(data.remainingBytes)
      : Math.max(0, panel.maxBytes - panel.usedBytes);
  };

  const applyUploadResult = (result) => {
    const station = result && result.station ? result.station : {};
    if (Array.isArray(station.videos)) panel.videos = station.videos;
    if (Array.isArray(station.media)) panel.media = station.media;
    if (result && result.media) {
      const key = `media:${Number(result.media.id)}`;
      if (!panel.playlist.includes(key)) panel.playlist.push(key);
    }
    if (station.usedBytes !== undefined) panel.usedBytes = Number(station.usedBytes) || 0;
    if (station.maxBytes !== undefined) panel.maxBytes = Number(station.maxBytes) || panel.maxBytes;
    panel.remainingBytes = station.remainingBytes !== undefined
      ? Number(station.remainingBytes)
      : Math.max(0, panel.maxBytes - panel.usedBytes);
  };

  const buildOwnerPanel = async () => {
    let data;
    try {
      data = await api.creatorStation();
    } catch (error) {
      if (disposed) return;
      panelSlot.appendChild(el('div', { class: 'form-error', role: 'alert', text: error.message }));
      return;
    }
    if (disposed) return;
    panel = {
      enabled: false,
      startedAt: null,
      videos: [],
      media: [],
      playlist: [],
      usedBytes: 0,
      maxBytes: MAX_STATION_MEDIA_BYTES,
      remainingBytes: MAX_STATION_MEDIA_BYTES,
      busy: false,
      error: '',
    };
    applyPanelPayload(data);

    const mediaRow = (media, selected, position) => {
      const kind = media.kind === 'audio' ? 'audio' : 'video';
      const row = el('div', { class: `station-video-row${selected ? ' is-selected' : ''}` });
      row.appendChild(el('span', { class: 'station-row-index', text: selected ? formatNumber(position + 1) : '·' }));
      row.appendChild(media.poster
        ? el('img', { class: 'station-row-poster', src: media.poster, alt: '', loading: 'lazy', decoding: 'async' })
        : el('span', { class: `station-row-poster is-empty${kind === 'audio' ? ' is-audio' : ''}` }, icon(kind === 'audio' ? 'music' : 'video', 'sm')));
      const metaParts = [t(kind === 'audio' ? 'station.kindAudio' : 'station.kindVideo')];
      if (media.duration) metaParts.push(formatVideoClock(media.duration));
      if (media.artist) metaParts.push(media.artist);
      row.appendChild(el('span', { class: 'station-row-copy' },
        el('span', { class: 'station-row-caption', dir: 'auto', title: panelMediaTitle(media), text: panelMediaTitle(media) }),
        el('span', { class: 'station-row-meta', dir: 'auto', text: metaParts.join(' · ') }),
      ));
      const actions = el('span', { class: 'station-row-actions' });
      if (selected) {
        actions.append(
          el('button', {
            class: 'icon-btn plain', type: 'button', disabled: panel.busy || position === 0,
            'aria-label': t('station.moveUp'), title: t('station.moveUp'),
            onClick: () => moveItem(`media:${Number(media.id)}`, -1),
          }, icon('chevronUp', 'sm')),
          el('button', {
            class: 'icon-btn plain', type: 'button', disabled: panel.busy || position === panel.playlist.length - 1,
            'aria-label': t('station.moveDown'), title: t('station.moveDown'),
            onClick: () => moveItem(`media:${Number(media.id)}`, 1),
          }, icon('chevronDown', 'sm')),
          el('button', {
            class: 'icon-btn plain danger', type: 'button', disabled: panel.busy,
            'aria-label': t('station.remove'), title: t('station.remove'),
            onClick: () => removeFromPlaylist(`media:${Number(media.id)}`),
          }, icon('close', 'sm')),
        );
      } else {
        actions.appendChild(el('button', {
          class: 'btn sm', type: 'button', disabled: panel.busy,
          onClick: () => addToPlaylist(`media:${Number(media.id)}`),
        }, icon('plus', 'sm'), t('station.add')));
      }
      actions.appendChild(el('button', {
        class: 'icon-btn plain danger', type: 'button', disabled: panel.busy,
        'aria-label': t('station.deleteMedia'), title: t('station.deleteMedia'),
        onClick: () => deleteStationMedia(media),
      }, icon('trash', 'sm')));
      row.appendChild(actions);
      return row;
    };

    const postRow = (video, selected, position) => {
      const hidden = !!video.hiddenFromProfile;
      const row = el('div', { class: `station-video-row${selected ? ' is-selected' : ''}${hidden ? ' is-hidden-post' : ''}` });
      row.appendChild(el('span', { class: 'station-row-index', text: selected ? formatNumber(position + 1) : '·' }));
      row.appendChild(video.poster
        ? el('img', { class: 'station-row-poster', src: video.poster, alt: '', loading: 'lazy', decoding: 'async' })
        : el('span', { class: 'station-row-poster is-empty' }, icon('video', 'sm')));
      row.appendChild(el('span', { class: 'station-row-copy' },
        el('span', { class: 'station-row-caption', dir: 'auto', title: itemTitle({ caption: video.caption }), text: itemTitle({ caption: video.caption }) }),
        el('span', { class: 'station-row-meta', text: `${formatVideoClock(video.duration)} · ${timeAgo(video.createdAt)}` }),
        hidden ? el('span', { class: 'station-row-warn' }, icon('eyeOff', 'sm'), el('span', { text: t('station.hiddenWarning') })) : null,
      ));
      if (selected) {
        row.appendChild(el('span', { class: 'station-row-actions' },
          el('button', {
            class: 'icon-btn plain', type: 'button', disabled: panel.busy || position === 0,
            'aria-label': t('station.moveUp'), title: t('station.moveUp'),
            onClick: () => moveItem(`post:${Number(video.id)}`, -1),
          }, icon('chevronUp', 'sm')),
          el('button', {
            class: 'icon-btn plain', type: 'button', disabled: panel.busy || position === panel.playlist.length - 1,
            'aria-label': t('station.moveDown'), title: t('station.moveDown'),
            onClick: () => moveItem(`post:${Number(video.id)}`, 1),
          }, icon('chevronDown', 'sm')),
          el('button', {
            class: 'icon-btn plain danger', type: 'button', disabled: panel.busy,
            'aria-label': t('station.remove'), title: t('station.remove'),
            onClick: () => removeFromPlaylist(`post:${Number(video.id)}`),
          }, icon('close', 'sm')),
        ));
      } else {
        row.appendChild(el('button', {
          class: 'btn sm', type: 'button', disabled: panel.busy,
          onClick: () => addToPlaylist(`post:${Number(video.id)}`),
        }, icon('plus', 'sm'), t('station.add')));
      }
      return row;
    };

    const moveItem = (key, delta) => {
      const from = panel.playlist.indexOf(key);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= panel.playlist.length) return;
      const [moved] = panel.playlist.splice(from, 1);
      panel.playlist.splice(to, 0, moved);
      paintPanel();
    };
    const removeFromPlaylist = (key) => {
      panel.playlist = panel.playlist.filter((entry) => entry !== key);
      paintPanel();
    };
    const addToPlaylist = (key) => {
      if (!panel.playlist.includes(key)) panel.playlist.push(key);
      paintPanel();
    };

    const openStationAudioUpload = () => {
      if (!panel || panel.busy) return;
      const fileAccept = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.webm';
      const titleInput = el('input', {
        type: 'text', class: 'content-input', dir: 'auto', maxlength: '80',
        placeholder: t('songs.titlePlaceholder'), autocomplete: 'off',
      });
      titleInput.id = 'station-audio-title';
      const artistInput = el('input', {
        type: 'text', class: 'content-input', dir: 'auto', maxlength: '60',
        placeholder: t('songs.artistPlaceholder'), autocomplete: 'off',
      });
      artistInput.id = 'station-audio-artist';
      const audioInput = el('input', { type: 'file', accept: fileAccept, class: 'song-file', id: 'station-audio-file' });
      const coverInput = el('input', { type: 'file', accept: 'image/*', class: 'song-file', id: 'station-audio-cover' });
      const audioNote = el('span', { class: 'file-note' });
      const audioMeta = el('span', { class: 'file-note audio-meta' });
      const coverNote = el('span', { class: 'file-note' });
      const errorBox = el('div');
      const compress = el('input', { type: 'checkbox', id: 'station-audio-compress' });
      const compressRow = el('label', { class: 'switch-row', for: 'station-audio-compress' },
        el('span', { class: 'switch-copy' },
          el('span', { class: 'switch-title', text: t('songs.compress') }),
          el('span', { class: 'hint', text: t('songs.compressHint') })),
        el('span', { class: 'switch' }, compress, el('span', { class: 'switch-track', 'aria-hidden': 'true' })));
      const progressBar = el('span', { class: 'compress-progress-bar' });
      const progressStatus = el('span', { class: 'file-note' });
      const progressWrap = el('div', { class: 'compress-progress', style: { display: 'none' } }, progressBar, progressStatus);

      let busy = false;
      let closed = false;
      let audioDuration = 0;
      let controller = null;
      let uploadController = null;

      const showPicked = (input, note) => {
        const file = input.files && input.files[0];
        note.textContent = file ? t('songs.selected', { name: file.name }) : '';
      };
      coverInput.addEventListener('change', () => showPicked(coverInput, coverNote));

      audioInput.addEventListener('change', async () => {
        showPicked(audioInput, audioNote);
        errorBox.replaceChildren();
        compress.checked = false;
        audioDuration = 0;
        audioMeta.textContent = '';
        const file = audioInput.files[0];
        if (!file) return;
        audioMeta.textContent = t('songs.originalSize', { size: formatBytes(file.size) });
        try {
          const info = await probeMedia(file, 'audio');
          audioDuration = Number(info && info.duration) || 0;
        } catch {
          audioDuration = 0;
        }
        const estimate = audioDuration ? Math.min(MAX_STATION_AUDIO_BYTES, Math.round((audioDuration * 64000) / 8) + 4096) : 0;
        if (estimate) audioMeta.textContent = t('songs.sizes', { size: formatBytes(file.size), estimate: formatBytes(estimate) });
        if (file.size > MAX_STATION_AUDIO_BYTES) {
          compress.checked = true;
          audioMeta.textContent = estimate
            ? t('songs.tooLargeCompress', { size: formatBytes(file.size), estimate: formatBytes(estimate) })
            : t('songs.tooLargeHint');
        }
      });

      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('station.uploadAudio') })));
        box.appendChild(el('p', { class: 'hint', text: t('station.uploadHint') }));
        box.appendChild(el('div', { class: 'field' },
          el('label', { for: 'station-audio-title', text: t('songs.titleLabel') }),
          titleInput));
        box.appendChild(el('div', { class: 'field' },
          el('label', { for: 'station-audio-artist', text: t('songs.artistLabel') }),
          artistInput));
        box.appendChild(el('div', { class: 'field' },
          el('label', { for: 'station-audio-file', text: t('songs.audioLabel') }),
          audioInput, audioNote, audioMeta, compressRow, progressWrap));
        box.appendChild(el('div', { class: 'field' },
          el('label', { for: 'station-audio-cover', text: t('songs.coverLabel') }), coverInput, coverNote));
        box.appendChild(errorBox);

        const fail = (message) => errorBox.replaceChildren(el('div', { class: 'form-error', text: message }));
        const save = el('button', { class: 'btn btn-primary', type: 'button' }, t('station.uploadAudio'));
        const cancelBtn = el('button', { class: 'btn btn-ghost', type: 'button' }, t('action.cancel'));
        cancelBtn.addEventListener('click', () => {
          if (controller) { controller.abort(); return; }
          if (uploadController) { uploadController.abort(); return; }
          close();
        });

        save.addEventListener('click', async () => {
          if (busy) return;
          const title = titleInput.value.trim();
          const audioFile = audioInput.files[0];
          const coverFile = coverInput.files[0];
          if (!title) { fail(t('songs.needTitle')); return; }
          if (!audioFile) { fail(t('songs.needAudio')); return; }
          const useCompress = compress.checked;
          if (!useCompress && audioFile.size > MAX_STATION_AUDIO_BYTES) { fail(t('songs.tooLarge')); return; }

          busy = true;
          let phase = 'compress';
          save.disabled = true;
          const original = save.textContent;
          save.textContent = t('songs.uploading');
          errorBox.replaceChildren();

          let audioBlob = audioFile;
          let audioName = audioFile.name || 'track';
          let coverBytes = 0;
          let duration = audioDuration;
          try {
            if (useCompress) {
              progressWrap.style.display = '';
              progressBar.style.width = '0%';
              progressStatus.textContent = t('songs.compressing', { percent: formatNumber(0) });
              controller = new AbortController();
              const result = await compressAudio(audioFile, {
                maxBytes: MAX_STATION_AUDIO_BYTES,
                signal: controller.signal,
                onProgress: ({ ratio }) => {
                  const percent = Math.round((ratio || 0) * 100);
                  progressBar.style.width = `${percent}%`;
                  progressStatus.textContent = t('songs.compressing', { percent: formatNumber(percent) });
                },
              });
              audioBlob = result.blob;
              audioName = result.name || `track.${result.ext || 'm4a'}`;
              if (result.duration) duration = Number(result.duration) || duration;
              if (!audioBlob || audioBlob.size > MAX_STATION_AUDIO_BYTES) throw new CompressionError('failed');
              progressBar.style.width = '100%';
              progressStatus.textContent = t('songs.compressed', { size: formatBytes(audioBlob.size) });
            }
            controller = null;
            if (!duration) {
              try {
                const info = await probeMedia(audioBlob, 'audio');
                duration = Number(info && info.duration) || 0;
              } catch { /* duration stays 0 */ }
            }
            phase = 'upload';
            const form = new FormData();
            form.append('title', title);
            form.append('artist', artistInput.value.trim());
            form.append('audio', audioBlob, audioName);
            if (duration) form.append('duration', String(duration));
            if (coverFile && coverFile.size) {
              let coverBlob = coverFile;
              try {
                const optimized = await optimizeImage(coverFile);
                coverBlob = optimized.blob;
              } catch {
                coverBlob = coverFile;
              }
              if (coverBlob.size > MAX_UPLOAD_BYTES) throw new Error(t('songs.coverTooLarge'));
              coverBytes = coverBlob.size;
              form.append('cover', coverBlob, coverFile.name || 'cover');
            }
            if (panel && Number.isFinite(panel.remainingBytes) && audioBlob.size + coverBytes > panel.remainingBytes) {
              throw new Error(t('station.notEnoughSpace', {
                needed: formatBytes(audioBlob.size + coverBytes),
                remaining: formatBytes(Math.max(0, panel.remainingBytes)),
              }));
            }
            progressWrap.style.display = '';
            progressBar.style.width = '0%';
            progressStatus.textContent = t('station.uploading', { percent: formatNumber(0) });
            uploadController = new AbortController();
            const showProcessing = () => {
              if (closed || !uploadController) return;
              progressBar.style.width = '100%';
              progressStatus.textContent = t('station.processingAudio');
              save.textContent = t('station.processing');
            };
            const result = await api.uploadStationMedia(form, (ratio) => {
              const percent = Math.max(0, Math.min(99, Math.round((ratio || 0) * 100)));
              progressBar.style.width = `${percent}%`;
              progressStatus.textContent = t('station.uploading', { percent: formatNumber(percent) });
            }, {
              signal: uploadController.signal,
              onProcessing: showProcessing,
              remainingBytes: panel && Number.isFinite(panel.remainingBytes) ? panel.remainingBytes : undefined,
            });
            uploadController = null;
            if (closed || disposed) return;
            toast(t('station.uploaded'), 'success');
            close();
            if (panel) {
              applyUploadResult(result);
              paintPanel();
            }
            await refresh({ silent: true });
          } catch (error) {
            uploadController = null;
            controller = null;
            if (closed || disposed) return;
            if (error && error.name === 'AbortError') fail(t(phase === 'upload' ? 'station.uploadCancelled' : 'songs.compressionCancelled'));
            else if (error instanceof CompressionError) fail(t('songs.compressionFailed'));
            else fail(error && error.message ? error.message : t('songs.compressionFailed'));
            busy = false;
            save.disabled = false;
            save.textContent = original;
            progressWrap.style.display = 'none';
          }
        });

        box.appendChild(el('div', { class: 'modal-actions' }, cancelBtn, save));
        if (window.matchMedia('(pointer: fine)').matches) setTimeout(() => titleInput.focus(), 0);
      }, {
        onClose: () => {
          closed = true;
          if (controller) { try { controller.abort(); } catch { /* ignore */ } controller = null; }
          if (uploadController) { try { uploadController.abort(); } catch { /* ignore */ } uploadController = null; }
        },
      });
    };

    const openStationVideoUpload = () => {
      if (!panel || panel.busy) return;
      const support = videoCompressionSupport();
      const fileInput = el('input', {
        type: 'file', accept: 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.qt',
        class: 'sr-only', id: 'station-video-file', tabindex: '-1',
      });
      const drop = el('div', { class: 'stv-drop', role: 'button', tabindex: '0', 'aria-label': t('station.chooseVideo') },
        icon('video'),
        el('strong', { text: t('station.chooseVideo') }),
        el('small', { class: 'hint', text: t('station.chooseVideoHint') }),
      );
      const previewEl = el('video', {
        class: 'stv-preview-el', controls: true, playsInline: true, preload: 'metadata',
        'aria-label': t('station.videoPreviewAria'),
      });
      previewEl.setAttribute('playsinline', '');
      previewEl.setAttribute('webkit-playsinline', '');
      const metaName = el('bdi', { class: 'stv-meta-name', dir: 'auto' });
      const metaInfo = el('span', { class: 'stv-meta-info', dir: 'ltr' });
      const metaRow = el('div', { class: 'stv-meta' }, metaName, metaInfo);
      const changeBtn = el('button', { class: 'btn sm', type: 'button' }, icon('retry', 'sm'), t('station.changeVideo'));
      const removeBtn = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('close', 'sm'), t('station.removeVideo'));
      const titleInput = el('input', {
        type: 'text', class: 'content-input', id: 'station-video-title', dir: 'auto', maxlength: '80',
        placeholder: t('station.videoTitlePlaceholder'), autocomplete: 'off',
      });
      const titleCount = el('span', { class: 'stv-count', dir: 'ltr', text: '0/80' });
      const compressInput = el('input', { type: 'checkbox', id: 'station-video-compress' });
      const compressRow = el('label', { class: 'switch-row stv-compress-row', for: 'station-video-compress' },
        el('span', { class: 'switch-copy' },
          el('span', { class: 'switch-title', text: t('station.compressVideo') }),
          el('span', { class: 'hint', text: t('station.compressVideoHint') })),
        el('span', { class: 'switch' }, compressInput, el('span', { class: 'switch-track', 'aria-hidden': 'true' })));
      const compressWarn = el('p', { class: 'hint stv-warn', hidden: true });
      const resultText = el('span', { class: 'stv-result-text' });
      const resultNote = el('span', { class: 'hint stv-result-note', hidden: true });
      const resultBox = el('div', { class: 'stv-result', hidden: true, role: 'status' },
        icon('check', 'sm'),
        el('div', { class: 'stv-result-copy' }, resultText, resultNote),
      );
      const progressFill = el('span', { class: 'compress-progress-bar' });
      const progressText = el('span', { class: 'stv-progress-text' });
      const progressWrap = el('div', { class: 'stv-progress', hidden: true, role: 'status' },
        el('div', { class: 'stv-progress-head' }, el('span', { class: 'spinner sm', 'aria-hidden': 'true' }), progressText),
        el('div', { class: 'stv-progress-track' }, progressFill),
      );
      const errorBox = el('div', { class: 'stv-error' });
      const successMeta = el('span', { class: 'stv-success-meta' });
      const successBox = el('div', { class: 'stv-success', hidden: true, role: 'status' },
        icon('check', 'sm'),
        el('div', { class: 'stv-success-copy' },
          el('strong', { text: t('station.uploaded') }),
          successMeta,
        ),
      );
      const cancelBtn = el('button', { class: 'btn btn-ghost', type: 'button' }, t('action.cancel'));
      const useOriginalBtn = el('button', { class: 'btn', type: 'button', hidden: true }, t('station.useOriginal'));
      const saveBtn = el('button', { class: 'btn btn-primary', type: 'button' }, icon('upload', 'sm'), t('station.uploadVideo'));
      const selectedBox = el('div', { class: 'stv-selected', hidden: true },
        el('div', { class: 'stv-preview' }, previewEl),
        metaRow,
        el('div', { class: 'stv-file-actions' }, changeBtn, removeBtn),
        el('div', { class: 'field stv-title-field' },
          el('label', { for: 'station-video-title', text: t('station.videoTitleLabel') }),
          el('div', { class: 'stv-title-row' }, titleInput, titleCount)),
        el('div', { class: 'stv-compress' }, compressRow, compressWarn, resultBox),
      );

      let selected = null;
      let prepared = null;
      let busy = false;
      let probing = false;
      let closed = false;
      let done = false;
      let closeFn = null;
      let modalBox = null;
      let activeController = null;
      let previewCleanup = null;
      let selectionSeq = 0;
      let retryable = false;

      const setError = (message) => {
        errorBox.replaceChildren(message ? el('div', { class: 'form-error', role: 'alert', text: message }) : '');
      };
      const showProgress = (visible, percent = 0, text = '') => {
        progressWrap.hidden = !visible;
        if (!visible) return;
        const clamped = Math.max(0, Math.min(100, Math.round(percent || 0)));
        progressFill.style.width = `${clamped}%`;
        progressText.textContent = text;
      };
      const updateTitleCount = () => {
        titleCount.textContent = `${[...titleInput.value].length}/80`;
      };
      const invalidatePrepared = () => {
        prepared = null;
        resultBox.hidden = true;
        resultText.textContent = '';
        resultNote.hidden = true;
        resultNote.textContent = '';
        useOriginalBtn.hidden = true;
      };
      const updateCompressUi = () => {
        if (!support.supported) {
          compressInput.disabled = true;
          compressInput.checked = false;
          compressWarn.hidden = false;
          compressWarn.textContent = t('station.compressUnsupported');
          return;
        }
        compressInput.disabled = busy || probing || !selected;
        if (!selected) { compressWarn.hidden = true; return; }
        if (selected.file.size > MAX_STATION_VIDEO_BYTES) {
          compressWarn.hidden = false;
          compressWarn.textContent = t('station.compressNeeded');
        } else {
          compressWarn.hidden = true;
        }
      };
      const setBusy = (next, nextPhase = '') => {
        busy = next;
        const currentPhase = next ? nextPhase : '';
        if (modalBox) modalBox.classList.toggle('is-busy', busy);
        drop.setAttribute('aria-disabled', String(busy || probing));
        drop.classList.toggle('is-disabled', busy || probing);
        changeBtn.disabled = busy || probing;
        removeBtn.disabled = busy || probing;
        titleInput.disabled = busy;
        compressInput.disabled = busy || probing || !selected || !support.supported;
        saveBtn.disabled = busy || probing || !selected;
        if (busy) {
          const busyLabel = currentPhase === 'compress'
            ? t('station.compressing')
            : currentPhase === 'processing'
              ? t('station.processing')
              : t('songs.uploading');
          saveBtn.replaceChildren(
            el('span', { class: 'spinner sm', 'aria-hidden': 'true' }),
            el('span', { text: busyLabel }),
          );
        } else {
          const idleLabel = retryable ? t('station.retryUpload') : t('station.uploadVideo');
          saveBtn.replaceChildren(icon(retryable ? 'retry' : 'upload', 'sm'), el('span', { text: idleLabel }));
          updateCompressUi();
        }
      };

      const cleanup = () => {
        if (closed) return;
        closed = true;
        selectionSeq += 1;
        if (activeController) {
          try { activeController.abort(); } catch { /* ignore */ }
          activeController = null;
        }
        if (previewCleanup) {
          try { previewCleanup(); } catch { /* ignore */ }
          previewCleanup = null;
        }
        try { previewEl.pause(); } catch { /* ignore */ }
        try { previewEl.removeAttribute('src'); previewEl.load(); } catch { /* ignore */ }
        if (selected && selected.url) {
          try { URL.revokeObjectURL(selected.url); } catch { /* ignore */ }
          selected.url = null;
        }
      };
      const requestClose = () => {
        if (closed) return;
        cleanup();
        if (closeFn) closeFn();
      };
      const clearSelection = () => {
        if (busy) return;
        selectionSeq += 1;
        probing = false;
        if (previewCleanup) { try { previewCleanup(); } catch { /* ignore */ } previewCleanup = null; }
        try { previewEl.pause(); } catch { /* ignore */ }
        try { previewEl.removeAttribute('src'); previewEl.load(); } catch { /* ignore */ }
        if (selected && selected.url) { try { URL.revokeObjectURL(selected.url); } catch { /* ignore */ } }
        selected = null;
        retryable = false;
        invalidatePrepared();
        selectedBox.hidden = true;
        drop.hidden = false;
        titleInput.value = '';
        updateTitleCount();
        compressInput.checked = false;
        compressWarn.hidden = true;
        setError('');
        showProgress(false);
        setBusy(false);
      };

      const handleFile = async (file) => {
        if (!file || busy || probing || closed) return;
        retryable = false;
        setError('');
        const name = String(file.name || 'video');
        const lower = name.toLowerCase();
        const ext = lower.includes('.') ? lower.split('.').pop() : '';
        const type = String(file.type || '').toLowerCase();
        const mp4 = ext === 'mp4' || type === 'video/mp4';
        const webm = ext === 'webm' || type === 'video/webm';
        const mov = ext === 'mov' || ext === 'qt' || type === 'video/quicktime';
        if (!file.size) { setError(t('video.errEmpty')); return; }
        if (!mp4 && !webm && !mov) { setError(t('video.errType')); return; }
        if (file.size > MAX_STATION_VIDEO_SOURCE_BYTES) { setError(t('station.videoSourceTooLarge')); return; }
        const seq = ++selectionSeq;
        probing = true;
        setError('');
        changeBtn.disabled = true;
        drop.setAttribute('aria-disabled', 'true');
        drop.classList.add('is-disabled');
        saveBtn.disabled = true;
        updateCompressUi();
        try {
          if (await fileLooksLikeHevc(file)) throw new Error(t('video.errHevc'));
          if (seq !== selectionSeq || closed) return;
          const meta = await probeStationVideo(file);
          if (seq !== selectionSeq || closed) return;
          if (previewCleanup) { try { previewCleanup(); } catch { /* ignore */ } previewCleanup = null; }
          try { previewEl.pause(); } catch { /* ignore */ }
          if (selected && selected.url) { try { URL.revokeObjectURL(selected.url); } catch { /* ignore */ } }
          invalidatePrepared();
          const url = URL.createObjectURL(file);
          selected = { file, url, name, kind: mov ? 'mov' : webm ? 'webm' : 'mp4', meta };
          previewEl.src = url;
          const baseTitle = name.replace(/\.[^.]+$/, '').trim().slice(0, 80) || name.slice(0, 80);
          titleInput.value = baseTitle;
          updateTitleCount();
          metaName.textContent = name;
          metaInfo.textContent = `${formatVideoClock(meta.duration)} · ${meta.width}×${meta.height} · ${formatBytes(file.size)}`;
          selectedBox.hidden = false;
          drop.hidden = true;
          compressInput.checked = false;
          if (file.size > MAX_STATION_VIDEO_BYTES && support.supported) compressInput.checked = true;
          probing = false;
          setBusy(false);
          setError('');
          previewCleanup = wirePreviewSound(previewEl, `stv-preview-${id}-${seq}`);
          if (!support.supported && file.size > MAX_STATION_VIDEO_BYTES) {
            setError(t('station.compressUnsupported'));
          }
          if (window.matchMedia('(pointer: fine)').matches) {
            setTimeout(() => {
              if (!closed && document.body.contains(titleInput)) {
                titleInput.focus();
                titleInput.select();
              }
            }, 0);
          }
        } catch (error) {
          if (seq !== selectionSeq || closed) return;
          probing = false;
          setError(error && error.message ? error.message : t('video.errDecode'));
          setBusy(false);
        }
      };

      const save = async ({ useOriginal = false } = {}) => {
        if (busy || probing || closed) return;
        if (!selected) { setError(t('station.chooseVideoFirst')); return; }
        const title = titleInput.value.trim().slice(0, 80);
        if (!title) { setError(t('station.videoNeedTitle')); titleInput.focus(); return; }
        if (useOriginal) {
          compressInput.checked = false;
          invalidatePrepared();
        }
        const wantCompress = compressInput.checked;
        if (wantCompress && !support.supported) {
          setError(t('station.compressUnsupported'));
          return;
        }
        if (!wantCompress && selected.file.size > MAX_STATION_VIDEO_BYTES) {
          if (support.supported) {
            compressInput.checked = true;
            updateCompressUi();
            setError(t('station.compressNeeded'));
          } else {
            setError(t('station.compressUnsupported'));
          }
          return;
        }
        setError('');
        useOriginalBtn.hidden = true;
        try { previewEl.pause(); } catch { /* ignore */ }
        const cacheKey = `${selected.name}|${selected.file.size}|${selected.file.lastModified}|${wantCompress ? 'compress' : 'original'}`;
        let finalBlob;
        let finalName;
        let finalMeta;
        let failedPhase = '';
        try {
          if (prepared && prepared.key === cacheKey) {
            finalBlob = prepared.blob;
            finalName = prepared.name;
            finalMeta = prepared.meta;
          } else if (wantCompress) {
            failedPhase = 'compress';
            setBusy(true, 'compress');
            showProgress(true, 0, t('station.compressingVideo', { percent: formatNumber(0) }));
            const controller = new AbortController();
            activeController = controller;
            let lastPercent = -1;
            let result;
            try {
              result = await compressVideo(selected.file, {
                maxBytes: MAX_STATION_VIDEO_BYTES,
                maxLongSide: 1280,
                maxShortSide: 720,
                signal: controller.signal,
                onProgress: ({ ratio }) => {
                  if (closed || activeController !== controller) return;
                  const percent = Math.max(0, Math.min(99, Math.round((ratio || 0) * 100)));
                  if (percent === lastPercent) return;
                  lastPercent = percent;
                  showProgress(true, percent, t('station.compressingVideo', { percent: formatNumber(percent) }));
                },
              });
            } catch (error) {
              if (error instanceof CompressionError) throw error;
              if (error && error.name === 'AbortError') throw error;
              throw new CompressionError('failed');
            }
            if (closed) return;
            activeController = null;
            if (!result || !result.blob || !result.blob.size) throw new CompressionError('failed');
            if (result.blob.size > MAX_STATION_VIDEO_BYTES) throw new CompressionError('too-large', String(result.blob.size));
            let outMeta;
            try {
              outMeta = await probeStationVideo(result.blob);
            } catch {
              throw new CompressionError('failed');
            }
            if (closed) return;
            const outType = String(result.blob.type || result.type || '').split(';')[0].trim().toLowerCase();
            if (outType && !outType.startsWith('video/')) throw new CompressionError('failed');
            finalBlob = result.blob;
            finalName = result.ext === 'mp4' ? 'station.mp4' : 'station.webm';
            finalMeta = outMeta;
            prepared = { key: cacheKey, blob: finalBlob, name: finalName, meta: finalMeta };
            resultText.textContent = t('station.compressResult', {
              original: formatBytes(selected.file.size),
              result: formatBytes(finalBlob.size),
            });
            const notSmaller = finalBlob.size >= selected.file.size;
            resultNote.textContent = notSmaller ? t('station.compressNotSmaller') : '';
            resultNote.hidden = !notSmaller;
            resultBox.hidden = false;
          } else {
            finalBlob = selected.file;
            finalName = selected.kind === 'mov' ? 'station.mov' : selected.kind === 'webm' ? 'station.webm' : 'station.mp4';
            finalMeta = selected.meta;
            prepared = { key: cacheKey, blob: finalBlob, name: finalName, meta: finalMeta };
          }
          const posterBytes = finalMeta.posterBlob ? Number(finalMeta.posterBlob.size) || 0 : 0;
          const neededBytes = finalBlob.size + posterBytes;
          if (panel && Number.isFinite(panel.remainingBytes) && neededBytes > panel.remainingBytes) {
            setError(t('station.notEnoughSpace', {
              needed: formatBytes(neededBytes),
              remaining: formatBytes(Math.max(0, panel.remainingBytes)),
            }));
            setBusy(false);
            showProgress(false);
            return;
          }
          failedPhase = 'upload';
          retryable = false;
          setBusy(true, 'upload');
          const controller = new AbortController();
          activeController = controller;
          showProgress(true, 0, t('station.uploading', { percent: formatNumber(0) }));
          const form = new FormData();
          form.append('video', finalBlob, finalName);
          form.append('title', title);
          if (finalMeta.posterBlob) form.append('poster', finalMeta.posterBlob, 'poster.jpg');
          if (finalMeta.duration) form.append('duration', String(finalMeta.duration));
          if (finalMeta.width) form.append('width', String(finalMeta.width));
          if (finalMeta.height) form.append('height', String(finalMeta.height));
          let lastUpload = -1;
          const uploadResult = await api.uploadStationMedia(form, (ratio) => {
            if (closed || activeController !== controller) return;
            const percent = Math.max(0, Math.min(99, Math.round((ratio || 0) * 100)));
            if (percent === lastUpload) return;
            lastUpload = percent;
            showProgress(true, percent, t('station.uploading', { percent: formatNumber(percent) }));
          }, {
            signal: controller.signal,
            remainingBytes: panel && Number.isFinite(panel.remainingBytes) ? panel.remainingBytes : undefined,
            onProcessing: () => {
              if (closed || activeController !== controller) return;
              showProgress(true, 100, t('station.processingVideo'));
              setBusy(true, 'processing');
            },
          });
          if (closed) return;
          activeController = null;
          setBusy(false);
          toast(t('station.uploaded'), 'success');
          if (panel) {
            applyUploadResult(uploadResult);
            paintPanel();
          }
          done = true;
          const finalInfo = `${formatVideoClock(finalMeta.duration || 0)} · ${finalMeta.width || 0}×${finalMeta.height || 0} · ${formatBytes(finalBlob.size)}`;
          successMeta.textContent = wantCompress
            ? `${t('station.compressResult', { original: formatBytes(selected.file.size), result: formatBytes(finalBlob.size) })} · ${finalInfo}`
            : `${t('songs.originalSize', { size: formatBytes(finalBlob.size) })} · ${finalInfo}`;
          successBox.hidden = false;
          selectedBox.hidden = true;
          drop.hidden = true;
          progressWrap.hidden = true;
          errorBox.replaceChildren();
          cancelBtn.hidden = true;
          useOriginalBtn.hidden = true;
          saveBtn.disabled = false;
          saveBtn.replaceChildren(icon('check', 'sm'), el('span', { text: t('action.done') }));
          await refresh({ silent: true });
        } catch (error) {
          if (closed) return;
          activeController = null;
          showProgress(false);
          if (error && error.name === 'AbortError') {
            retryable = failedPhase === 'upload';
            setBusy(false);
            setError(t(failedPhase === 'compress' ? 'station.compressCancelled' : 'station.uploadCancelled'));
            return;
          }
          if (error instanceof CompressionError) {
            retryable = false;
            setBusy(false);
            if (error.code === 'unsupported') setError(t('station.compressUnsupported'));
            else if (error.code === 'too-large') setError(t('station.compressTooLarge'));
            else setError(t('station.compressFailed'));
            if (failedPhase === 'compress' && selected && selected.file.size <= MAX_STATION_VIDEO_BYTES) {
              useOriginalBtn.hidden = false;
            }
            return;
          }
          retryable = failedPhase === 'upload';
          setBusy(false);
          setError(error && error.message ? error.message : t('station.uploadFailed'));
        }
      };

      drop.addEventListener('click', () => { if (!busy && !probing) fileInput.click(); });
      drop.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (!busy && !probing) fileInput.click();
        }
      });
      drop.addEventListener('dragover', (event) => { event.preventDefault(); });
      drop.addEventListener('drop', (event) => {
        event.preventDefault();
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (file) handleFile(file);
      });
      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (file) handleFile(file);
      });
      changeBtn.addEventListener('click', () => { if (!busy && !probing) fileInput.click(); });
      removeBtn.addEventListener('click', clearSelection);
      titleInput.addEventListener('input', () => {
        updateTitleCount();
      });
      compressInput.addEventListener('change', () => {
        if (busy) return;
        invalidatePrepared();
        setError('');
        showProgress(false);
        updateCompressUi();
      });
      cancelBtn.addEventListener('click', () => {
        if (busy && activeController) {
          try { activeController.abort(); } catch { /* ignore */ }
          return;
        }
        requestClose();
      });
      useOriginalBtn.addEventListener('click', () => {
        if (busy || !selected) return;
        compressInput.checked = false;
        invalidatePrepared();
        setError('');
        save({ useOriginal: true });
      });
      saveBtn.addEventListener('click', () => {
        if (done) {
          requestClose();
          return;
        }
        save();
      });

      openModal((box, close) => {
        modalBox = box;
        box.classList.add('stv-modal');
        closeFn = close;
        box.append(
          el('div', { class: 'modal-head' },
            el('h2', { text: t('station.uploadVideo') }),
            el('button', {
              class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), title: t('action.close'),
              onClick: () => requestClose(),
            }, icon('close')),
          ),
          el('p', { class: 'hint stv-hint', text: t('station.videoUploadHint') }),
          drop,
          fileInput,
          selectedBox,
          progressWrap,
          errorBox,
          successBox,
          el('div', { class: 'modal-actions' }, cancelBtn, useOriginalBtn, saveBtn),
        );
        setBusy(false);
        updateTitleCount();
      }, { onClose: () => { cleanup(); } });
    };

    const deleteStationMedia = async (media) => {
      if (!panel || panel.busy) return;
      const ok = await confirmDialog({
        title: t('station.deleteMediaTitle'),
        message: t('station.deleteMediaMessage'),
        confirmLabel: t('action.delete'),
        cancelLabel: t('action.cancel'),
        danger: true,
      });
      if (!ok) return;
      panel.busy = true;
      panel.error = '';
      paintPanel();
      try {
        const result = await api.deleteStationMedia(media.id);
        if (disposed) return;
        panel.busy = false;
        const key = `media:${Number(media.id)}`;
        panel.media = panel.media.filter((row) => Number(row.id) !== Number(media.id));
        panel.playlist = panel.playlist.filter((entry) => entry !== key);
        const station = result && result.station ? result.station : {};
        if (station.usedBytes !== undefined) panel.usedBytes = Number(station.usedBytes) || 0;
        if (station.maxBytes !== undefined) panel.maxBytes = Number(station.maxBytes) || panel.maxBytes;
        panel.remainingBytes = station.remainingBytes !== undefined
          ? Number(station.remainingBytes)
          : Math.max(0, panel.maxBytes - panel.usedBytes);
        if (station.enabled !== undefined) panel.enabled = !!station.enabled;
        if (station.startedAt !== undefined) panel.startedAt = station.startedAt || panel.startedAt;
        paintPanel();
        toast(t('station.deleted'), 'success');
        await refresh({ silent: true });
      } catch (error) {
        if (disposed) return;
        panel.busy = false;
        panel.error = error && error.message ? error.message : '';
        paintPanel();
      }
    };

    const paintPanel = () => {
      clear(panelSlot);
      const box = el('div', { class: 'station-controls' });
      const toggle = el('button', {
        class: `station-switch${panel.enabled ? ' is-on' : ''}`, type: 'button', role: 'switch',
        'aria-checked': String(panel.enabled), 'aria-label': t('station.enabledLabel'),
      }, el('span', { class: 'station-switch-track', 'aria-hidden': 'true' }, el('span', { class: 'station-switch-thumb' })),
        el('span', { class: 'station-switch-text', text: panel.enabled ? t('station.statusOn') : t('station.statusOff') }));
      toggle.addEventListener('click', async () => {
        if (panel.busy) return;
        panel.enabled = !panel.enabled;
        paintPanel();
        // Turning the Station on/off never commits unsaved playlist edits.
        await savePanel({ includeSelection: false });
      });

      const titleRow = el('div', { class: 'station-controls-head' },
        el('h3', { class: 'station-controls-title' }, icon('gear', 'sm'), el('span', { text: t('station.controlsTitle') })),
        toggle,
      );
      box.appendChild(titleRow);
      box.appendChild(el('p', { class: 'hint', text: t('station.controlsHint') }));
      if (panel.enabled && panel.startedAt) {
        box.appendChild(el('p', { class: 'station-controls-meta' },
          icon('history', 'sm'),
          el('span', { text: t('station.startedAt', { time: timeAgo(panel.startedAt) }) }),
        ));
      }

      const usedRatio = panel.maxBytes > 0 ? Math.min(1, panel.usedBytes / panel.maxBytes) : 0;
      box.appendChild(el('div', { class: 'station-usage' },
        el('span', {
          class: 'station-usage-text',
          text: t('station.usedSpace', { used: formatBytes(panel.usedBytes), max: formatBytes(panel.maxBytes) }),
        }),
        el('div', { class: 'station-usage-track', 'aria-hidden': 'true' },
          el('span', { class: 'station-usage-fill', style: { width: `${(usedRatio * 100).toFixed(1)}%` } })),
      ));

      /* Uploads: videos and audio tracks go straight into the Station library. */
      const locked = panel.busy;
      const uploadRow = el('div', { class: 'station-upload' },
        el('p', { class: 'hint', text: t('station.uploadHint') }),
        el('div', { class: 'station-upload-actions' },
          el('button', {
            class: 'btn sm', type: 'button', disabled: locked,
            onClick: () => { if (!locked) openStationVideoUpload(); },
          }, icon('video', 'sm'), t('station.uploadVideo')),
          el('button', {
            class: 'btn sm', type: 'button', disabled: locked,
            onClick: () => { if (!locked) openStationAudioUpload(); },
          }, icon('music', 'sm'), t('station.uploadAudio')),
        ),
      );
      box.appendChild(uploadRow);

      if (panel.error) box.appendChild(el('div', { class: 'form-error', role: 'alert', text: panel.error }));

      const postMap = new Map(panel.videos.map((video) => [`post:${Number(video.id)}`, video]));
      const mediaMap = new Map(panel.media.map((media) => [`media:${Number(media.id)}`, media]));
      panel.playlist = panel.playlist.filter((key) => postMap.has(key) || mediaMap.has(key));

      const selectedList = el('div', { class: 'station-selected-list' });
      selectedList.appendChild(el('h4', { class: 'station-list-title', text: t('station.selectedTitle') }));
      if (!panel.playlist.length) {
        selectedList.appendChild(el('p', { class: 'hint', text: t('station.selectedEmpty') }));
      } else {
        panel.playlist.forEach((key, position) => {
          if (key.startsWith('post:')) selectedList.appendChild(postRow(postMap.get(key), true, position));
          else selectedList.appendChild(mediaRow(mediaMap.get(key), true, position));
        });
      }
      box.appendChild(selectedList);

      const available = [
        ...panel.videos.filter((video) => !panel.playlist.includes(`post:${Number(video.id)}`))
          .map((video) => ({ key: `post:${Number(video.id)}`, kind: 'post', data: video })),
        ...panel.media.filter((media) => !panel.playlist.includes(`media:${Number(media.id)}`))
          .map((media) => ({ key: `media:${Number(media.id)}`, kind: 'media', data: media })),
      ];
      if (available.length) {
        const addList = el('div', { class: 'station-available-list' });
        addList.appendChild(el('h4', { class: 'station-list-title', text: t('station.availableTitle') }));
        for (const entry of available) {
          if (entry.kind === 'post') addList.appendChild(postRow(entry.data, false, 0));
          else addList.appendChild(mediaRow(entry.data, false, 0));
        }
        box.appendChild(addList);
      }

      if (!panel.videos.length && !panel.media.length) {
        box.appendChild(el('div', { class: 'station-controls-empty' },
          el('p', { text: t('station.noVideos') }),
          el('button', {
            class: 'btn btn-primary sm', type: 'button',
            onClick: () => navigate('/create'),
          }, icon('video', 'sm'), t('station.createVideo')),
        ));
      }

      const saveBtn = el('button', {
        class: 'btn btn-primary', type: 'button', disabled: locked,
      }, panel.busy ? el('span', { class: 'spinner sm' }) : icon('check', 'sm'),
        el('span', { text: panel.busy ? t('station.saving') : t('station.save') }));
      saveBtn.addEventListener('click', async () => {
        if (panel.busy) return;
        await savePanel();
      });
      box.appendChild(el('div', { class: 'station-controls-actions' },
        el('span', { class: 'hint', text: t('station.saveHint') }),
        saveBtn,
      ));
      panelSlot.appendChild(box);
    };
    paintPanelRef = paintPanel;

    const savePanel = async ({ includeSelection = true } = {}) => {
      if (!panel || panel.busy) return;
      const localPlaylist = [...panel.playlist];
      panel.busy = true;
      panel.error = '';
      paintPanel();
      try {
        const requestBody = { enabled: !!panel.enabled };
        if (includeSelection) requestBody.items = localPlaylist;
        const updated = await api.updateCreatorStation(requestBody);
        if (disposed) return;
        panel.busy = false;
        applyPanelPayload(updated);
        paintPanel();
        toast(t('station.saved'), 'success');
        await refresh({ silent: true });
      } catch (error) {
        if (disposed) return;
        panel.busy = false;
        panel.error = error.message;
        paintPanel();
      }
    };

    paintPanel();
  };

  (async () => {
    await refresh({ silent: true });
    if (disposed) return;
    if (showOwnerPanel) {
      await buildOwnerPanel();
      return;
    }
    if (isHome) return;
    if (!payload || !payload.enabled) {
      dispose();
      root.remove();
    }
  })();

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const fn of cleanups.splice(0)) {
      try { fn(); } catch { /* ignore */ }
    }
  };

  return { node: root, dispose };
}
