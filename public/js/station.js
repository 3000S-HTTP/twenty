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
 * Used on the creator's profile (with the owner controls) and as a Home feed
 * section (viewers only, hidden when the Station is off or empty).
 */
import { el, icon, clear, toast, timeAgo, openModal, confirmDialog } from './ui.js';
import { api } from './api.js';
import { state, navigate } from './store.js';
import { t, formatNumber } from './i18n.js';
import { formatVideoClock, fileLooksLikeHevc } from './post-video.js';
import { stopPlayback as stopMusicPlayback } from './music.js';
import { compressAudio, probeMedia, formatBytes, CompressionError } from './media.js';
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
const MAX_STATION_VIDEO_BYTES = 15 * 1024 * 1024;
const MAX_STATION_AUDIO_BYTES = 5_000_000;
const MAX_STATION_MEDIA_BYTES = 100 * 1024 * 1024;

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

/** Probe a local video file in the browser for duration, size and a poster. */
function probeStationVideo(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.preload = 'auto';
    probe.muted = true;
    probe.playsInline = true;
    probe.setAttribute('playsinline', '');
    probe.setAttribute('webkit-playsinline', '');
    probe.src = url;
    let settled = false;
    let captureTimer = null;
    let capture = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (captureTimer) clearTimeout(captureTimer);
      try { probe.removeAttribute('src'); probe.load(); } catch { /* ignore */ }
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
      fn(value);
    };
    const fail = () => finish(reject, new Error(t('video.errDecode')));
    const timer = setTimeout(fail, 25000);
    probe.addEventListener('error', fail, { once: true });
    probe.addEventListener('loadedmetadata', () => {
      const duration = Number(probe.duration);
      if (!Number.isFinite(duration) || duration <= 0 || duration > 86400) { fail(); return; }
      const width = Number(probe.videoWidth) || null;
      const height = Number(probe.videoHeight) || null;
      capture = () => {
        try {
          const baseW = width || 1280;
          const baseH = height || 720;
          const scale = Math.min(1, 960 / Math.max(baseW, baseH));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(2, Math.round(baseW * scale));
          canvas.height = Math.max(2, Math.round(baseH * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(probe, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => {
            if (!blob) { fail(); return; }
            finish(resolve, { duration, width, height, posterBlob: blob });
          }, 'image/jpeg', 0.82);
        } catch {
          fail();
        }
      };
      const target = Math.min(Math.max(duration * 0.1, 0.05), Math.max(0, duration - 0.02), 1.5);
      probe.addEventListener('seeked', capture, { once: true });
      captureTimer = setTimeout(() => { if (capture && !settled) capture(); }, 1200);
      try { probe.currentTime = target; } catch { capture(); }
    }, { once: true });
  });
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

  /* ---- viewer player (per twenty-station-player.html) ---- */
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
    class: 'st-video', playsInline: true, preload: 'metadata', muted: true,
    'aria-label': t('station.playerAria'),
  });
  videoEl.muted = true;
  videoEl.defaultMuted = true;
  videoEl.setAttribute('muted', '');
  videoEl.setAttribute('playsinline', '');
  videoEl.setAttribute('webkit-playsinline', '');
  const audioEl = el('audio', { class: 'st-audio', preload: 'metadata', muted: true });
  audioEl.muted = true;

  const screen = el('div', { class: 'screen' },
    videoEl,
    el('b', { text: t('station.videoBadge') }),
  );
  const tapBtn = el('button', { class: 'st-tap', type: 'button', hidden: true, text: t('station.tapToPlay') });
  const msgText = el('span', { class: 'st-msg-text', text: t('video.unavailable') });
  const msgBox = el('div', { class: 'st-msg', hidden: true, role: 'status' }, icon('video', 'sm'), msgText);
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
  let activeKind = '';
  let muted = true;
  let blocked = false;
  let errored = false;
  let errorRetryTimer = null;
  let syncTimer = null;
  let tickTimer = null;
  let refreshing = null;
  let queueSignature = '';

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
    const playing = !!media && !media.paused && !media.ended && !errored;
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
    const image = item && (item.kind === 'audio' ? (item.poster || item.image) : (item.poster || item.image));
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
    const signature = `${items.map((item) => item.key).join(',')}|${safeIndex}`;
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

  const paintNow = (pos) => {
    if (!payload || !items.length) return;
    const safeIndex = Math.max(0, Math.min(items.length - 1, pos && pos.index >= 0 ? pos.index : index));
    const item = items[safeIndex];
    if (!item) return;
    const kind = item.kind === 'audio' ? 'audio' : 'video';
    if (currentKey !== item.key || activeKind !== kind) {
      index = safeIndex;
      paintItemInfo(item);
      paintQueue(safeIndex);
    }
    const media = activeMedia();
    const offsetSeconds = pos && Number.isFinite(pos.offset)
      ? pos.offset
      : (media ? Number(media.currentTime) || 0 : 0);
    paintProgress(item, offsetSeconds);
  };

  const haltMedia = () => {
    for (const media of [videoEl, audioEl]) {
      try { media.pause(); } catch { /* ignore */ }
      try { media.removeAttribute('src'); media.load(); } catch { /* ignore */ }
    }
    videoEl.removeAttribute('poster');
    index = -1;
    currentKey = null;
    activeKind = '';
    errored = false;
    blocked = false;
    queueSignature = '';
    root.classList.remove('playing', 'is-error', 'is-blocked');
    msgBox.hidden = true;
    tapBtn.hidden = true;
  };

  const safePlay = () => {
    if (disposed || blocked || document.hidden) return;
    const media = activeMedia();
    if (!media || !media.getAttribute('src') || errored) return;
    const attempt = media.play();
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch(() => {
        if (disposed || media.error || !media.paused) return;
        if (activeMedia() !== media) return;
        // Autoplay blocked: show a tap-to-play affordance over the stage.
        blocked = true;
        tapBtn.hidden = false;
        root.classList.add('is-blocked');
        syncPlayingClass();
      });
    }
  };

  const loadCurrent = (pos) => {
    const item = items[pos.index];
    if (!item) return;
    const kind = item.kind === 'audio' ? 'audio' : 'video';
    const target = kind === 'video' ? videoEl : audioEl;
    const other = kind === 'video' ? audioEl : videoEl;
    try { other.pause(); } catch { /* ignore */ }
    try { other.removeAttribute('src'); other.load(); } catch { /* ignore */ }
    index = pos.index;
    currentKey = item.key;
    activeKind = kind;
    errored = false;
    blocked = false;
    msgBox.hidden = true;
    tapBtn.hidden = true;
    root.classList.remove('is-error', 'is-blocked');
    root.classList.toggle('video', kind === 'video');
    root.classList.toggle('audio', kind === 'audio');
    paintItemInfo(item);
    paintQueue(pos.index);
    if (kind === 'video') {
      videoEl.poster = item.poster || item.image || '';
      videoEl.src = item.url;
      try { videoEl.load(); } catch { /* ignore */ }
    } else {
      audioEl.src = item.url;
      try { audioEl.load(); } catch { /* ignore */ }
    }
    applyMuted();
    const onReady = () => {
      if (disposed || currentKey !== item.key) return;
      const fresh = computePosition();
      const targetOffset = fresh && fresh.index === index ? fresh.offset : pos.offset;
      const limit = Number.isFinite(target.duration) && target.duration > 0
        ? Math.max(0, target.duration - 0.05)
        : Math.max(0, (Number(item.duration) || 0) - 0.05);
      try { target.currentTime = Math.max(0, Math.min(targetOffset, limit)); } catch { /* ignore */ }
      paintNow(fresh || pos);
      safePlay();
      syncPlayingClass();
    };
    if (target.readyState >= 1) onReady();
    else target.addEventListener('loadedmetadata', onReady, { once: true });
    paintNow(pos);
    syncPlayingClass();
  };

  const requestPlay = () => {
    blocked = false;
    tapBtn.hidden = true;
    root.classList.remove('is-blocked');
    applyClock({ forceSeek: true });
    safePlay();
    syncPlayingClass();
  };

  const applyClock = ({ forceSeek = false } = {}) => {
    if (!payload || !payload.enabled || !items.length) return;
    const pos = computePosition();
    if (!pos || pos.index < 0) return;
    const item = items[pos.index];
    if (!item) return;
    const kind = item.kind === 'audio' ? 'audio' : 'video';
    if (currentKey !== item.key || activeKind !== kind) {
      loadCurrent(pos);
      return;
    }
    if (errored) { syncPlayingClass(); return; }
    paintNow(pos);
    const media = activeMedia();
    if (media && media.readyState >= 1) {
      const drift = Math.abs((media.currentTime || 0) - pos.offset);
      if ((forceSeek || drift > DRIFT_LIMIT) && !media.seeking) {
        const limit = Number.isFinite(media.duration) && media.duration > 0
          ? Math.max(0, media.duration - 0.05)
          : Math.max(0, (Number(item.duration) || 0) - 0.05);
        try { media.currentTime = Math.max(0, Math.min(pos.offset, limit)); } catch { /* ignore */ }
      }
    }
    if (media && media.paused && !blocked && !document.hidden) safePlay();
    syncPlayingClass();
  };

  const tick = () => {
    if (disposed || document.hidden) return;
    if (!payload || !payload.enabled || !items.length) return;
    const pos = computePosition();
    if (!pos || pos.index < 0) return;
    const item = items[pos.index];
    if (!item) return;
    const kind = item.kind === 'audio' ? 'audio' : 'video';
    if (currentKey !== item.key || activeKind !== kind) {
      loadCurrent(pos);
      return;
    }
    if (errored) { syncPlayingClass(); return; }
    paintNow(pos);
    const media = activeMedia();
    if (media && media.readyState >= 1) {
      const drift = (media.currentTime || 0) - pos.offset;
      if (!media.seeking && Math.abs(drift) > DRIFT_LIMIT) {
        const limit = Number.isFinite(media.duration) && media.duration > 0
          ? Math.max(0, media.duration - 0.05)
          : Math.max(0, (Number(item.duration) || 0) - 0.05);
        try { media.currentTime = Math.max(0, Math.min(pos.offset, limit)); } catch { /* ignore */ }
      }
    }
    if (media && media.paused && !blocked) safePlay();
    syncPlayingClass();
  };

  const onMediaError = (media, kind) => {
    if (!media.getAttribute('src')) return;
    errored = true;
    root.classList.add('is-error');
    msgText.textContent = kind === 'audio' ? t('songs.playError') : t('video.unavailable');
    msgBox.hidden = false;
    syncPlayingClass();
    // The media may have been deleted or hidden while tuned in; resync soon so
    // the Station moves on to the next available item.
    if (!errorRetryTimer) {
      errorRetryTimer = window.setTimeout(() => {
        errorRetryTimer = null;
        if (!disposed && errored) refresh();
      }, 1500);
    }
  };

  for (const [media, kind] of [[videoEl, 'video'], [audioEl, 'audio']]) {
    media.addEventListener('play', syncPlayingClass);
    media.addEventListener('playing', () => { syncPlayingClass(); if (payload && payload.enabled) { const pos = computePosition(); if (pos) paintNow(pos); } });
    media.addEventListener('pause', syncPlayingClass);
    media.addEventListener('waiting', syncPlayingClass);
    media.addEventListener('ended', () => { if (!disposed) { applyClock({ forceSeek: true }); syncPlayingClass(); } });
    media.addEventListener('timeupdate', () => {
      if (disposed || errored || !payload || !payload.enabled || !items.length) return;
      const pos = computePosition();
      if (pos) paintNow(pos);
      syncPlayingClass();
    });
    media.addEventListener('error', () => onMediaError(media, kind));
  }

  soundBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    muted = !muted;
    if (!muted) claimSound();
    applyMuted();
  });
  tapBtn.addEventListener('click', (event) => { event.stopPropagation(); requestPlay(); });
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
        // Visitors never see a disabled Station section.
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

  const setHidden = (node, hidden) => { node.hidden = hidden; };

  /* ---- server sync (clock + visibility + removed media) ---- */
  const refresh = async ({ silent = true } = {}) => {
    if (disposed) return;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const sentAt = Date.now();
        const data = await api.station();
        const receivedAt = Date.now();
        if (disposed) return;
        const prevKeys = items.map((item) => item.key).join(',');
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
        const changed = keys !== prevKeys || data.startedAt !== prevStarted || data.enabled !== prevEnabled;
        renderStage({ forceSeek: changed });
      } catch (error) {
        if (disposed) return;
        if (error && error.status === 401) {
          haltMedia();
          clear(root);
          root.hidden = true;
          return;
        }
        if (!silent && error) toast(error.message, 'error');
      } finally {
        refreshing = null;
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
      uploading: null,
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
        el('span', { class: 'station-row-caption', dir: 'auto', text: panelMediaTitle(media) }),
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
        class: 'icon-btn plain danger', type: 'button', disabled: panel.busy || !!panel.uploading,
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
        el('span', { class: 'station-row-caption', dir: 'auto', text: itemTitle({ caption: video.caption }) }),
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

    const uploadVideoFile = async (file) => {
      if (!panel || panel.busy || panel.uploading) return;
      const name = String(file.name || 'video');
      const lower = name.toLowerCase();
      const ext = lower.includes('.') ? lower.split('.').pop() : '';
      const type = String(file.type || '').toLowerCase();
      panel.error = '';
      if (!file.size) { panel.error = t('video.errEmpty'); paintPanel(); return; }
      if (file.size > MAX_STATION_VIDEO_BYTES) { panel.error = t('video.errTooLarge'); paintPanel(); return; }
      const mp4 = ext === 'mp4' || type === 'video/mp4';
      const webm = ext === 'webm' || type === 'video/webm';
      const mov = ext === 'mov' || ext === 'qt' || type === 'video/quicktime';
      if (!mp4 && !webm && !mov) { panel.error = t('video.errType'); paintPanel(); return; }
      panel.uploading = { kind: 'video', name, percent: 0 };
      paintPanel();
      try {
        if (await fileLooksLikeHevc(file)) throw new Error(t('video.errHevc'));
        if (disposed) return;
        const info = await probeStationVideo(file);
        if (disposed) return;
        const form = new FormData();
        form.append('video', file, mov ? 'station.mov' : webm ? 'station.webm' : 'station.mp4');
        form.append('title', name.replace(/\.[^.]+$/, '').slice(0, 80));
        if (info.posterBlob) form.append('poster', info.posterBlob, 'poster.jpg');
        if (info.duration) form.append('duration', String(info.duration));
        if (info.width) form.append('width', String(info.width));
        if (info.height) form.append('height', String(info.height));
        const result = await api.uploadStationMedia(form, (ratio) => {
          if (!panel || !panel.uploading) return;
          panel.uploading.percent = Math.min(100, Math.round((ratio || 0) * 100));
          const node = panelSlot.querySelector('.station-upload-progress-text');
          if (node) node.textContent = t('station.uploading', { percent: formatNumber(panel.uploading.percent) });
        });
        if (disposed) return;
        panel.uploading = null;
        applyUploadResult(result);
        paintPanel();
        toast(t('station.uploaded'), 'success');
        await refresh({ silent: true });
      } catch (error) {
        if (disposed) return;
        panel.uploading = null;
        panel.error = error && error.message ? error.message : t('video.errDecode');
        paintPanel();
      }
    };

    const openStationAudioUpload = () => {
      if (!panel || panel.busy || panel.uploading) return;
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
      let audioDuration = 0;
      let controller = null;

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
          save.disabled = true;
          cancelBtn.textContent = t('action.cancel');
          const original = save.textContent;
          save.textContent = t('songs.uploading');
          errorBox.replaceChildren();

          let audioBlob = audioFile;
          let audioName = audioFile.name || 'track';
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
              form.append('cover', coverBlob, coverFile.name || 'cover');
            }
            progressWrap.style.display = '';
            progressBar.style.width = '0%';
            progressStatus.textContent = t('station.uploading', { percent: formatNumber(0) });
            const result = await api.uploadStationMedia(form, (ratio) => {
              const percent = Math.min(100, Math.round((ratio || 0) * 100));
              progressBar.style.width = `${percent}%`;
              progressStatus.textContent = t('station.uploading', { percent: formatNumber(percent) });
            });
            if (disposed) return;
            toast(t('station.uploaded'), 'success');
            close();
            if (panel) {
              applyUploadResult(result);
              paintPanel();
            }
            await refresh({ silent: true });
          } catch (error) {
            if (error && error.name === 'AbortError') fail(t('songs.compressionCancelled'));
            else if (error instanceof CompressionError) fail(t('songs.compressionFailed'));
            else fail(error && error.message ? error.message : t('songs.compressionFailed'));
            busy = false;
            save.disabled = false;
            save.textContent = original;
            progressWrap.style.display = 'none';
            controller = null;
          }
        });

        box.appendChild(el('div', { class: 'modal-actions' }, cancelBtn, save));
        if (window.matchMedia('(pointer: fine)').matches) setTimeout(() => titleInput.focus(), 0);
      });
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
      const uploading = panel.uploading;
      const locked = panel.busy || !!uploading;
      const videoInput = el('input', {
        type: 'file', accept: 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.qt',
        class: 'sr-only', 'aria-label': t('station.uploadVideo'), tabindex: '-1',
      });
      videoInput.addEventListener('change', () => {
        const file = videoInput.files && videoInput.files[0];
        if (file) uploadVideoFile(file);
      });
      const uploadRow = el('div', { class: 'station-upload' },
        el('p', { class: 'hint', text: t('station.uploadHint') }),
        el('div', { class: 'station-upload-actions' },
          el('button', {
            class: 'btn sm', type: 'button', disabled: locked,
            onClick: () => { if (!locked) videoInput.click(); },
          }, icon('video', 'sm'), t('station.uploadVideo')),
          el('button', {
            class: 'btn sm', type: 'button', disabled: locked,
            onClick: () => { if (!locked) openStationAudioUpload(); },
          }, icon('music', 'sm'), t('station.uploadAudio')),
          videoInput,
        ),
      );
      if (uploading) {
        uploadRow.appendChild(el('div', { class: 'station-upload-progress', role: 'status' },
          el('span', { class: 'spinner sm', 'aria-hidden': 'true' }),
          el('span', {
            class: 'station-upload-progress-text',
            text: t('station.uploading', { percent: formatNumber(uploading.percent || 0) }),
          }),
          el('span', { class: 'station-upload-progress-name', dir: 'auto', text: uploading.name || '' }),
        ));
      }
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
