/**
 * Profile Station: a synchronized loop of the creator's own video posts.
 *
 * This is not a live stream. Every viewer computes the same playback position
 * from the creator's fixed `startedAt` timestamp, the server clock (estimated
 * with a clock offset from each /api/station response) and the ordered video
 * durations. Starting muted, seeking mid-program and handling videos that are
 * removed or hidden while playing all follow from that one calculation.
 */
import { el, icon, clear, toast, timeAgo } from './ui.js';
import { api } from './api.js';
import { state, navigate } from './store.js';
import { t, formatNumber } from './i18n.js';
import { formatVideoClock } from './post-video.js';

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

function videoTitle(video) {
  return (video && video.caption && String(video.caption).trim()) || t('station.untitled');
}

/**
 * Build the Station section for a profile. Returns `{ node, dispose }`, or null
 * when the profile is not the creator's or the viewer is not signed in.
 */
export function stationSection(profile) {
  const user = profile && profile.user;
  if (!user || !user.isCreator || !state.user) return null;
  const isOwner = !!user.isMe || state.user.id === user.id;

  const root = el('section', { class: 'frame station-card', 'aria-label': t('station.title') });
  const head = el('div', { class: 'station-head' },
    el('h2', { class: 'station-title' }, icon('video', 'sm'), el('span', { text: t('station.title') })),
    el('span', { class: 'station-owner', text: `@${user.username}` }),
  );
  root.appendChild(head);

  const stage = el('div', { class: 'station-stage' });
  const panelSlot = el('div', { class: 'station-panel-slot' });
  root.append(stage, panelSlot);

  let disposed = false;
  const cleanups = [];
  let payload = null;
  let offset = 0;
  let index = -1;
  let currentId = null;
  let muted = true;
  let blocked = false;
  let userPaused = false;
  let errored = false;
  let errorRetryTimer = null;
  let syncTimer = null;
  let tickTimer = null;
  let refreshing = null;

  /* ---- viewer player ---- */
  const videoEl = el('video', {
    class: 'station-video', playsInline: true, preload: 'metadata', muted: true,
    'aria-label': t('station.playerAria'),
  });
  videoEl.muted = true;
  videoEl.defaultMuted = true;
  videoEl.setAttribute('muted', '');
  videoEl.setAttribute('playsinline', '');
  videoEl.setAttribute('webkit-playsinline', '');
  const bigBtn = el('button', {
    class: 'station-big', type: 'button', 'aria-label': t('video.play'), title: t('video.play'),
  }, icon('play'));
  const errorBox = el('div', { class: 'pvp-error', hidden: true, role: 'status' },
    icon('video', 'sm'), el('span', { text: t('video.unavailable') }));
  const playBtn = el('button', {
    class: 'pvp-btn station-play', type: 'button', 'aria-label': t('video.play'), title: t('video.play'),
  }, icon('play', 'sm'));
  const nowLink = el('a', { class: 'station-now', href: '#/', dir: 'auto', text: '' });
  const countEl = el('span', { class: 'station-count', dir: 'ltr', text: '' });
  const soundBtn = el('button', {
    class: 'pvp-btn station-sound', type: 'button', 'aria-label': t('station.soundOn'),
  }, icon('volumeOff', 'sm'), el('span', { class: 'station-sound-label', text: t('station.sound') }));
  const fill = el('span', { class: 'station-progress-fill' });
  const progress = el('div', { class: 'station-progress', 'aria-hidden': 'true' }, fill);
  const timeEl = el('span', { class: 'station-time', dir: 'ltr', text: '0:00 / 0:00' });
  const frame = el('div', { class: 'station-frame' },
    videoEl, bigBtn, errorBox,
    el('div', { class: 'station-bar' }, playBtn, nowLink, countEl, timeEl, soundBtn),
    progress,
  );
  const player = el('div', { class: 'station-player', hidden: true }, frame);
  const emptyBox = el('div', { class: 'station-empty', hidden: true });
  const offBox = el('div', { class: 'station-empty', hidden: true });
  stage.append(player, emptyBox, offBox);

  const setHidden = (node, hidden) => { node.hidden = hidden; };

  const paintButtons = () => {
    const playing = !videoEl.paused && !videoEl.ended;
    player.classList.toggle('is-playing', playing);
    player.classList.toggle('is-paused', !playing);
    const label = t(playing ? 'video.pause' : 'video.play');
    playBtn.replaceChildren(icon(playing ? 'pause' : 'play', 'sm'));
    playBtn.setAttribute('aria-label', label);
    playBtn.title = label;
    bigBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
    bigBtn.setAttribute('aria-label', label);
    bigBtn.title = label;
    bigBtn.classList.toggle('is-visible', !playing);
    const soundLabel = t(muted ? 'station.soundOn' : 'station.soundOff');
    soundBtn.replaceChildren(icon(muted ? 'volumeOff' : 'volume', 'sm'),
      el('span', { class: 'station-sound-label', text: t(muted ? 'station.soundOn' : 'station.soundOff') }));
    soundBtn.setAttribute('aria-label', soundLabel);
    soundBtn.title = soundLabel;
    soundBtn.setAttribute('aria-pressed', String(!muted));
    player.classList.toggle('is-muted', muted);
  };

  const applyMuted = () => {
    videoEl.muted = muted;
    if (!muted) {
      try { videoEl.volume = 1; } catch { /* ignore */ }
    }
    paintButtons();
  };

  const computePosition = () => {
    if (!payload || !payload.videos || !payload.videos.length) return null;
    return stationPosition({
      serverTime: Date.now() + offset,
      startedAt: payload.startedAt,
      durations: payload.videos.map((video) => video.duration),
    });
  };

  const paintNow = (pos) => {
    if (!payload || !payload.videos.length) return;
    const safeIndex = Math.max(0, Math.min(payload.videos.length - 1, pos ? pos.index : index));
    const video = payload.videos[safeIndex];
    if (!video) return;
    nowLink.textContent = videoTitle(video);
    nowLink.href = `#/p/${video.id}`;
    nowLink.title = videoTitle(video);
    countEl.textContent = `${formatNumber(safeIndex + 1)} / ${formatNumber(payload.videos.length)}`;
    const duration = Number(video.duration) || 0;
    const current = Math.min(duration, Math.max(0, pos ? pos.offset : (videoEl.currentTime || 0)));
    fill.style.width = `${duration > 0 ? Math.min(1, current / duration) * 100 : 0}%`;
    timeEl.textContent = `${formatVideoClock(current)} / ${formatVideoClock(duration)}`;
  };

  /** While the viewer has paused the Station, show the frame actually on screen
   *  instead of letting the label run ahead to the live clock. */
  const paintPausedFrame = () => {
    if (!payload || !payload.videos.length) return;
    paintNow({ index: Math.max(0, index), offset: Number(videoEl.currentTime) || 0 });
  };

  const safePlay = () => {
    if (disposed || blocked || userPaused) return;
    const attempt = videoEl.play();
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch(() => {
        // Autoplay blocked (or source not ready): show the tap-to-play overlay.
        if (videoEl.error) return;
        blocked = true;
        paintButtons();
      });
    }
  };

  const loadCurrent = (pos) => {
    const video = payload.videos[pos.index];
    if (!video) return;
    index = pos.index;
    currentId = video.id;
    userPaused = false;
    errored = false;
    errorBox.hidden = true;
    player.classList.remove('is-error');
    videoEl.pause();
    videoEl.poster = video.poster || '';
    videoEl.dataset.videoId = String(video.id);
    videoEl.src = video.url;
    videoEl.load();
    const seekAndPlay = () => {
      if (disposed || currentId !== video.id) return;
      const fresh = computePosition();
      const target = fresh && fresh.index === index ? fresh.offset : pos.offset;
      const limit = Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? Math.max(0, videoEl.duration - 0.05) : Math.max(0, (Number(video.duration) || 0) - 0.05);
      try { videoEl.currentTime = Math.max(0, Math.min(target, limit)); } catch { /* ignore */ }
      paintNow(fresh || pos);
      safePlay();
    };
    videoEl.addEventListener('loadedmetadata', seekAndPlay, { once: true });
    paintNow(pos);
    paintButtons();
  };

  const stopPlayback = () => {
    try { videoEl.pause(); } catch { /* ignore */ }
    try { videoEl.removeAttribute('src'); videoEl.load(); } catch { /* ignore */ }
    videoEl.removeAttribute('poster');
    delete videoEl.dataset.videoId;
    index = -1;
    currentId = null;
    errored = false;
    errorBox.hidden = true;
    player.classList.remove('is-error');
  };

  const applyClock = ({ forceSeek = false } = {}) => {
    if (!payload || !payload.enabled || !payload.videos || !payload.videos.length) return;
    const pos = computePosition();
    if (!pos || pos.index < 0) return;
    const video = payload.videos[pos.index];
    if (!video) return;
    if (currentId !== video.id || index !== pos.index) {
      loadCurrent(pos);
      return;
    }
    if (errored) return;
    if (userPaused) {
      paintPausedFrame();
      return;
    }
    paintNow(pos);
    if (videoEl.readyState >= 1) {
      const drift = Math.abs((videoEl.currentTime || 0) - pos.offset);
      if ((forceSeek || drift > DRIFT_LIMIT) && !videoEl.seeking) {
        try { videoEl.currentTime = pos.offset; } catch { /* ignore */ }
      }
    }
    if (videoEl.paused && !blocked && !document.hidden) safePlay();
  };

  const tick = () => {
    if (disposed || !payload || !payload.enabled || !payload.videos.length || document.hidden) return;
    const pos = computePosition();
    if (!pos || pos.index < 0) return;
    const video = payload.videos[pos.index];
    if (!video) return;
    if (currentId !== video.id || index !== pos.index) {
      loadCurrent(pos);
      return;
    }
    if (errored) return;
    if (userPaused) {
      paintPausedFrame();
      return;
    }
    if (videoEl.readyState >= 1) {
      const drift = (videoEl.currentTime || 0) - pos.offset;
      if (!videoEl.seeking && Math.abs(drift) > DRIFT_LIMIT) {
        const limit = Number.isFinite(videoEl.duration) && videoEl.duration > 0
          ? Math.max(0, videoEl.duration - 0.05) : Math.max(0, (Number(video.duration) || 0) - 0.05);
        try { videoEl.currentTime = Math.max(0, Math.min(pos.offset, limit)); } catch { /* ignore */ }
      }
    }
    paintNow(pos);
    if (videoEl.paused && !blocked) safePlay();
  };

  const requestPlay = () => {
    blocked = false;
    userPaused = false;
    applyClock({ forceSeek: true });
    safePlay();
    paintButtons();
  };

  const togglePlay = () => {
    if (videoEl.paused || videoEl.ended) {
      requestPlay();
    } else {
      userPaused = true;
      videoEl.pause();
      paintButtons();
    }
  };

  videoEl.addEventListener('click', togglePlay);
  bigBtn.addEventListener('click', (event) => { event.stopPropagation(); requestPlay(); });
  playBtn.addEventListener('click', (event) => { event.stopPropagation(); togglePlay(); });
  soundBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    muted = !muted;
    applyMuted();
  });
  videoEl.addEventListener('play', paintButtons);
  videoEl.addEventListener('pause', paintButtons);
  videoEl.addEventListener('ended', () => {
    userPaused = false;
    applyClock({ forceSeek: true });
    paintButtons();
  });
  videoEl.addEventListener('timeupdate', () => {
    if (!payload || !payload.enabled || !payload.videos || !payload.videos.length || errored) return;
    if (userPaused) {
      paintPausedFrame();
      return;
    }
    const pos = computePosition();
    if (pos) paintNow(pos);
  });
  videoEl.addEventListener('error', () => {
    if (!videoEl.getAttribute('src')) return;
    errored = true;
    player.classList.add('is-error');
    errorBox.hidden = false;
    paintButtons();
    // A video may have been deleted or hidden while tuned in; resync soon so
    // the Station moves on to the next available item.
    if (!errorRetryTimer) {
      errorRetryTimer = window.setTimeout(() => {
        errorRetryTimer = null;
        if (!disposed && errored) refresh();
      }, 1500);
    }
  });

  /* ---- render states ---- */
  const paintEmpty = (node, iconName, text, action) => {
    clear(node);
    node.append(el('span', { class: 'station-empty-icon' }, icon(iconName)),
      el('span', { class: 'station-empty-text', text }),
      action || '');
  };

  const renderStage = ({ forceSeek = false } = {}) => {
    if (!payload) return;
    const hasVideos = !!(payload.videos && payload.videos.length);
    if (!payload.enabled) {
      stopPlayback();
      setHidden(player, true);
      setHidden(emptyBox, true);
      if (isOwner) {
        setHidden(offBox, false);
        paintEmpty(offBox, 'video', t('station.offOwner'));
      } else {
        // Visitors never see a disabled Station section.
        root.hidden = true;
      }
      return;
    }
    root.hidden = false;
    setHidden(offBox, true);
    if (!hasVideos) {
      stopPlayback();
      setHidden(player, true);
      setHidden(emptyBox, false);
      paintEmpty(emptyBox, 'video', isOwner ? t('station.emptyOwner') : t('station.empty'));
      return;
    }
    setHidden(emptyBox, true);
    setHidden(player, false);
    applyClock({ forceSeek });
  };

  /* ---- server sync (clock + visibility + removed videos) ---- */
  const refresh = async ({ silent = true } = {}) => {
    if (disposed) return;
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const sentAt = Date.now();
        const data = await api.station();
        const receivedAt = Date.now();
        if (disposed) return;
        const prevIds = payload && Array.isArray(payload.videos)
          ? payload.videos.map((video) => video.id).join(',') : '';
        const prevStarted = payload ? payload.startedAt : undefined;
        const prevEnabled = payload ? payload.enabled : undefined;
        // Estimate the server clock at the midpoint of the request so latency
        // does not push the synchronized position ahead or behind.
        offset = Number(data.serverTime) - (sentAt + receivedAt) / 2;
        payload = data;
        const ids = (data.videos || []).map((video) => video.id).join(',');
        const changed = ids !== prevIds || data.startedAt !== prevStarted || data.enabled !== prevEnabled;
        renderStage({ forceSeek: changed });
      } catch (error) {
        if (disposed) return;
        if (error && error.status === 401) {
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
      if (!videoEl.paused) {
        try { videoEl.pause(); } catch { /* ignore */ }
      }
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
    stopPlayback();
  });

  /* ---- creator controls ---- */
  let panel = null;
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
      enabled: !!data.enabled,
      selectedIds: Array.isArray(data.selectedPostIds) ? [...data.selectedPostIds] : [],
      videos: Array.isArray(data.videos) ? data.videos : [],
      startedAt: data.startedAt || null,
      busy: false,
      error: '',
    };

    const paintPanel = () => {
      clear(panelSlot);
      const box = el('div', { class: 'station-controls' });
      const toggle = el('button', {
        class: `station-switch${panel.enabled ? ' is-on' : ''}`, type: 'button', role: 'switch',
        'aria-checked': String(panel.enabled), 'aria-label': t('station.enabledLabel'),
      }, el('span', { class: 'station-switch-track', 'aria-hidden': 'true' }, el('span', { class: 'station-switch-thumb' })),
        el('span', { class: 'station-switch-text', text: panel.enabled ? t('station.statusOn') : t('station.statusOff') }));
      const toggleSave = async () => {
        if (panel.busy) return;
        panel.enabled = !panel.enabled;
        paintPanel();
        // Turning the Station on/off never commits unsaved order/selection edits.
        await savePanel({ includeSelection: false });
      };
      toggle.addEventListener('click', toggleSave);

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

      const byId = new Map(panel.videos.map((video) => [Number(video.id), video]));
      const selectedVideos = panel.selectedIds.map((id) => byId.get(Number(id))).filter(Boolean);
      // Drop selections that no longer map to a live video.
      panel.selectedIds = selectedVideos.map((video) => Number(video.id));

      if (!panel.videos.length) {
        box.appendChild(el('div', { class: 'station-controls-empty' },
          el('p', { text: t('station.noVideos') }),
          el('button', {
            class: 'btn btn-primary sm', type: 'button',
            onClick: () => navigate('/create'),
          }, icon('video', 'sm'), t('station.createVideo')),
        ));
      } else {
        const move = (videoId, delta) => {
          const from = panel.selectedIds.indexOf(videoId);
          const to = from + delta;
          if (from < 0 || to < 0 || to >= panel.selectedIds.length) return;
          const [moved] = panel.selectedIds.splice(from, 1);
          panel.selectedIds.splice(to, 0, moved);
          paintPanel();
        };
        const remove = (videoId) => {
          panel.selectedIds = panel.selectedIds.filter((id) => id !== videoId);
          paintPanel();
        };
        const add = (videoId) => {
          if (!panel.selectedIds.includes(videoId)) panel.selectedIds.push(videoId);
          paintPanel();
        };

        const videoRow = (video, position, { selected }) => {
          const hidden = !!video.hiddenFromProfile;
          const row = el('div', { class: `station-video-row${selected ? ' is-selected' : ''}${hidden ? ' is-hidden-post' : ''}` },
            el('span', { class: 'station-row-index', text: selected ? formatNumber(position + 1) : '·' }),
            video.poster
              ? el('img', { class: 'station-row-poster', src: video.poster, alt: '', loading: 'lazy', decoding: 'async' })
              : el('span', { class: 'station-row-poster is-empty' }, icon('video', 'sm')),
            el('span', { class: 'station-row-copy' },
              el('span', { class: 'station-row-caption', dir: 'auto', text: videoTitle(video) }),
              el('span', { class: 'station-row-meta', text: `${formatVideoClock(video.duration)} · ${timeAgo(video.createdAt)}` }),
              hidden ? el('span', { class: 'station-row-warn' }, icon('eyeOff', 'sm'), el('span', { text: t('station.hiddenWarning') })) : null,
            ),
            selected
              ? el('span', { class: 'station-row-actions' },
                  el('button', {
                    class: 'icon-btn plain', type: 'button', disabled: panel.busy || position === 0,
                    'aria-label': t('station.moveUp'), title: t('station.moveUp'),
                    onClick: () => move(Number(video.id), -1),
                  }, icon('chevronUp', 'sm')),
                  el('button', {
                    class: 'icon-btn plain', type: 'button', disabled: panel.busy || position === panel.selectedIds.length - 1,
                    'aria-label': t('station.moveDown'), title: t('station.moveDown'),
                    onClick: () => move(Number(video.id), 1),
                  }, icon('chevronDown', 'sm')),
                  el('button', {
                    class: 'icon-btn plain danger', type: 'button', disabled: panel.busy,
                    'aria-label': t('station.remove'), title: t('station.remove'),
                    onClick: () => remove(Number(video.id)),
                  }, icon('close', 'sm')),
                )
              : el('button', {
                  class: 'btn sm', type: 'button', disabled: panel.busy,
                  onClick: () => add(Number(video.id)),
                }, icon('plus', 'sm'), t('station.add')),
          );
          return row;
        };

        const selectedList = el('div', { class: 'station-selected-list' });
        selectedList.appendChild(el('h4', { class: 'station-list-title', text: t('station.selectedTitle') }));
        if (!selectedVideos.length) {
          selectedList.appendChild(el('p', { class: 'hint', text: t('station.selectedEmpty') }));
        } else {
          selectedVideos.forEach((video, position) => selectedList.appendChild(videoRow(video, position, { selected: true })));
        }
        box.appendChild(selectedList);

        const unselected = panel.videos.filter((video) => !panel.selectedIds.includes(Number(video.id)));
        if (unselected.length) {
          const addList = el('div', { class: 'station-available-list' });
          addList.appendChild(el('h4', { class: 'station-list-title', text: t('station.availableTitle') }));
          unselected.forEach((video) => addList.appendChild(videoRow(video, 0, { selected: false })));
          box.appendChild(addList);
        }

        const saveBtn = el('button', {
          class: 'btn btn-primary', type: 'button', disabled: panel.busy,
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
      }
      if (panel.error) box.appendChild(el('div', { class: 'form-error', role: 'alert', text: panel.error }));
      panelSlot.appendChild(box);
    };

    const savePanel = async ({ includeSelection = true } = {}) => {
      if (!panel || panel.busy) return;
      const localSelection = [...panel.selectedIds];
      panel.busy = true;
      panel.error = '';
      paintPanel();
      try {
        const requestBody = { enabled: !!panel.enabled };
        if (includeSelection) requestBody.postIds = localSelection;
        const updated = await api.updateCreatorStation(requestBody);
        if (disposed) return;
        panel.busy = false;
        panel.enabled = !!updated.enabled;
        panel.selectedIds = includeSelection && Array.isArray(updated.selectedPostIds)
          ? [...updated.selectedPostIds] : localSelection;
        panel.videos = Array.isArray(updated.videos) ? updated.videos : panel.videos;
        panel.startedAt = updated.startedAt || panel.startedAt;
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
    if (isOwner) {
      await buildOwnerPanel();
      return;
    }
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
