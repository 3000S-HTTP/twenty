/**
 * Reusable player for creator Video Posts.
 *
 * A Video Post is a short silent-start clip: the player begins muted when it
 * scrolls into view, a tap/click on the picture toggles play and pause, and
 * the speaker button turns sound on and off. `playsinline` keeps iPhone Safari
 * from hijacking the clip into fullscreen. Controls are custom so the frame
 * matches the pixel world on every theme and in RTL.
 */
import { el, icon } from './ui.js';
import { t } from './i18n.js';
import { stopPlayback } from './music.js';

/** Quick client-side sniff for HEVC video so unsupported files get a clear
 *  message before the browser probe fails. The server still verifies every
 *  uploaded byte (H.264 video + AAC or no audio for MP4/MOV). */
export async function fileLooksLikeHevc(file) {
  try {
    const limit = 16 * 1024 * 1024;
    const slice = file.size > limit ? file.slice(0, limit) : file;
    const bytes = new Uint8Array(await slice.arrayBuffer());
    const needles = ['hvc1', 'hev1', 'hvcC', 'hevC'].map((text) => [...text].map((ch) => ch.charCodeAt(0)));
    for (let i = 0; i <= bytes.length - 4; i += 1) {
      for (const needle of needles) {
        if (bytes[i] === needle[0] && bytes[i + 1] === needle[1] && bytes[i + 2] === needle[2] && bytes[i + 3] === needle[3]) {
          return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

/** Format seconds as m:ss (or h:mm:ss for long clips). */
export function formatVideoClock(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (n) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
}

/** Every mounted post player, so starting one pauses the others in the feed. */
const mountedPlayers = new Set();

function cleanupEntry(entry) {
  try { entry.observer?.disconnect(); } catch { /* ignore */ }
  mountedPlayers.delete(entry);
  try { if (entry.videoEl && !entry.videoEl.paused) entry.videoEl.pause(); } catch { /* ignore */ }
}

/** Drop players whose feed card was removed from the document. */
function prunePlayers() {
  for (const entry of mountedPlayers) {
    if (!entry.root.isConnected) cleanupEntry(entry);
  }
}

function pauseOthers(current) {
  prunePlayers();
  for (const entry of mountedPlayers) {
    if (entry === current) continue;
    const node = entry.videoEl;
    if (node && !node.paused) {
      try { node.pause(); } catch { /* ignore */ }
    }
  }
}

/** Only one sound source in the app: when the Station or the music player
 *  claims sound, every unmuted post video goes quiet (its own button updates
 *  through the volumechange listener). */
if (typeof window !== 'undefined') {
  window.addEventListener('twenty:sound-claimed', (event) => {
    const source = event && event.detail && event.detail.source;
    if (source === 'post-video') return;
    prunePlayers();
    for (const entry of mountedPlayers) {
      const node = entry.videoEl;
      if (node && !node.muted) {
        try { node.muted = true; node.volume = 1; } catch { /* ignore */ }
      }
    }
  });
}

/**
 * Build the player for one video post.
 *
 * @param {object} video  server `post.video`: { url, poster, duration, width, height, mime }
 * @param {object} [options]
 * @param {string} [options.poster]  poster URL (usually post.image)
 * @param {string} [options.caption] caption used for the accessible name
 * @param {string} [options.className] extra class on the root
 * @param {boolean} [options.autoplay=true] muted autoplay when scrolled into view
 * @param {boolean} [options.loop=false]
 * @param {boolean} [options.compact=false] hide the big centre button
 */
export function postVideoPlayer(video, {
  poster = '', caption = '', className = '', autoplay = true, loop = false, compact = false,
} = {}) {
  if (!video || !video.url) {
    return el('div', { class: `post-video-player is-error${className ? ` ${className}` : ''}` },
      el('div', { class: 'pvp-frame' },
        el('div', { class: 'pvp-error' }, icon('video', 'sm'), el('span', { text: t('video.unavailable') })),
      ),
    );
  }

  prunePlayers();
  const root = el('div', {
    class: `post-video-player${className ? ` ${className}` : ''}`,
    dataset: { videoPlayer: '' },
  });
  const frame = el('div', { class: 'pvp-frame' });

  const videoEl = el('video', {
    class: 'pvp-video',
    src: video.url,
    playsInline: true,
    preload: 'metadata',
    loop: !!loop,
    muted: true,
    'aria-label': caption ? t('video.playerAriaWith', { caption }) : t('video.playerAria'),
  });
  videoEl.muted = true;
  videoEl.defaultMuted = true;
  videoEl.setAttribute('muted', '');
  videoEl.setAttribute('playsinline', '');
  videoEl.setAttribute('webkit-playsinline', '');
  videoEl.playsInline = true;
  if (poster || video.poster) videoEl.poster = poster || video.poster;

  const bigBtn = compact ? null : el('button', {
    class: 'pvp-big', type: 'button', 'aria-label': t('video.play'), title: t('video.play'),
  }, icon('play'));
  const errorBox = el('div', { class: 'pvp-error', hidden: true, role: 'status' },
    icon('video', 'sm'), el('span', { text: t('video.unavailable') }));
  const playBtn = el('button', {
    class: 'pvp-btn pvp-toggle', type: 'button', 'aria-label': t('video.play'), title: t('video.play'),
  }, icon('play', 'sm'));
  const fill = el('span', { class: 'pvp-fill' });
  const track = el('div', {
    class: 'pvp-track', role: 'slider', tabindex: '0', dir: 'ltr',
    'aria-label': t('video.progress'), 'aria-valuemin': '0', 'aria-valuemax': '0', 'aria-valuenow': '0',
  }, fill);
  const timeEl = el('span', { class: 'pvp-time', dir: 'ltr', text: '0:00 / 0:00' });
  const soundBtn = el('button', {
    class: 'pvp-btn pvp-sound', type: 'button', 'aria-label': t('video.unmute'), title: t('video.unmute'),
  }, icon('volumeOff', 'sm'));
  const bar = el('div', { class: 'pvp-bar' }, playBtn, track, timeEl, soundBtn);

  frame.append(videoEl, ...(bigBtn ? [bigBtn] : []), errorBox, bar);
  root.appendChild(frame);

  let userPaused = false;
  let failed = false;
  let ready = false;

  const durationOf = () => {
    const own = Number(videoEl.duration);
    if (Number.isFinite(own) && own > 0) return own;
    const meta = Number(video.duration);
    return Number.isFinite(meta) && meta > 0 ? meta : 0;
  };

  const paintPlay = () => {
    const playing = !videoEl.paused && !videoEl.ended;
    root.classList.toggle('is-playing', playing);
    root.classList.toggle('is-paused', !playing);
    const label = t(playing ? 'video.pause' : 'video.play');
    playBtn.replaceChildren(icon(playing ? 'pause' : 'play', 'sm'));
    playBtn.setAttribute('aria-label', label);
    playBtn.title = label;
    if (bigBtn) {
      bigBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
      bigBtn.setAttribute('aria-label', label);
      bigBtn.title = label;
      bigBtn.classList.toggle('is-visible', !playing && !failed);
    }
  };

  const paintSound = () => {
    const muted = videoEl.muted || videoEl.volume === 0;
    root.classList.toggle('is-muted', muted);
    const label = t(muted ? 'video.unmute' : 'video.mute');
    soundBtn.replaceChildren(icon(muted ? 'volumeOff' : 'volume', 'sm'));
    soundBtn.setAttribute('aria-label', label);
    soundBtn.title = label;
    soundBtn.setAttribute('aria-pressed', String(!muted));
  };

  const paintProgress = () => {
    const duration = durationOf();
    const current = Math.min(Number(videoEl.currentTime) || 0, duration || Infinity);
    const ratio = duration > 0 ? Math.min(1, current / duration) : 0;
    fill.style.width = `${ratio * 100}%`;
    track.setAttribute('aria-valuemax', String(Math.round(duration)));
    track.setAttribute('aria-valuenow', String(Math.round(current)));
    timeEl.textContent = `${formatVideoClock(current)} / ${formatVideoClock(duration)}`;
  };

  const play = async () => {
    if (failed) return;
    userPaused = false;
    try {
      await videoEl.play();
    } catch {
      // Autoplay policies or an unloaded source; the overlay button stays available.
      paintPlay();
    }
  };

  const toggle = () => {
    if (failed) return;
    if (videoEl.paused || videoEl.ended) {
      if (videoEl.ended) {
        try { videoEl.currentTime = 0; } catch { /* ignore */ }
      }
      play();
    } else {
      userPaused = true;
      videoEl.pause();
    }
    paintPlay();
  };

  const seekToRatio = (ratio) => {
    const duration = durationOf();
    if (!(duration > 0)) return;
    const clamped = Math.min(1, Math.max(0, ratio));
    try { videoEl.currentTime = clamped * duration; } catch { /* ignore */ }
    paintProgress();
  };

  const ratioFromPointer = (event) => {
    const rect = track.getBoundingClientRect();
    if (!rect.width) return 0;
    return (event.clientX - rect.left) / rect.width;
  };

  const onTrackPointer = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    seekToRatio(ratioFromPointer(event));
    const move = (moveEvent) => seekToRatio(ratioFromPointer(moveEvent));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  track.addEventListener('pointerdown', onTrackPointer);
  track.addEventListener('keydown', (event) => {
    const duration = durationOf();
    if (!(duration > 0)) return;
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = videoEl.currentTime + Math.max(1, duration * 0.05);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = videoEl.currentTime - Math.max(1, duration * 0.05);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = duration;
    if (next === null) return;
    event.preventDefault();
    try { videoEl.currentTime = Math.min(duration, Math.max(0, next)); } catch { /* ignore */ }
    paintProgress();
  });

  videoEl.addEventListener('click', toggle);
  bigBtn?.addEventListener('click', (event) => { event.stopPropagation(); play(); });
  playBtn.addEventListener('click', (event) => { event.stopPropagation(); toggle(); });
  soundBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    const nextMuted = !videoEl.muted;
    if (!nextMuted) {
      // Claiming sound silences the Station, profile music and other clips.
      stopPlayback();
      try {
        window.dispatchEvent(new CustomEvent('twenty:sound-claimed', { detail: { source: 'post-video' } }));
      } catch { /* ignore */ }
    }
    videoEl.muted = nextMuted;
    if (!nextMuted) {
      try { videoEl.volume = 1; } catch { /* ignore */ }
    }
    paintSound();
  });

  videoEl.addEventListener('play', () => {
    pauseOthers(entry);
    paintPlay();
  });
  videoEl.addEventListener('pause', paintPlay);
  videoEl.addEventListener('ended', () => {
    userPaused = false;
    paintPlay();
    paintProgress();
  });
  videoEl.addEventListener('timeupdate', paintProgress);
  videoEl.addEventListener('durationchange', paintProgress);
  videoEl.addEventListener('loadedmetadata', () => {
    ready = true;
    root.classList.add('is-ready');
    paintProgress();
  });
  videoEl.addEventListener('canplay', () => root.classList.add('is-ready'));
  videoEl.addEventListener('volumechange', paintSound);
  videoEl.addEventListener('error', () => {
    failed = true;
    ready = false;
    root.classList.add('is-error');
    errorBox.hidden = false;
    if (bigBtn) bigBtn.classList.remove('is-visible');
    paintPlay();
  });

  const entry = { videoEl, root, observer: null };
  mountedPlayers.add(entry);

  if (typeof IntersectionObserver === 'function') {
    const observer = new IntersectionObserver((entries) => {
      if (!root.isConnected) {
        cleanupEntry(entry);
        return;
      }
      for (const item of entries) {
        if (item.isIntersecting && item.intersectionRatio >= 0.5) {
          if (autoplay && !userPaused && !failed && !document.hidden && videoEl.paused) play();
        } else if (!videoEl.paused && item.intersectionRatio < 0.25) {
          // Scrolled away: pause quietly without marking it as a user pause.
          try { videoEl.pause(); } catch { /* ignore */ }
        }
      }
    }, { threshold: [0, 0.25, 0.5, 0.75] });
    entry.observer = observer;
    observer.observe(root);
  }

  root._pvpCleanup = () => cleanupEntry(entry);

  queueMicrotask(() => {
    paintPlay();
    paintSound();
    paintProgress();
  });
  return root;
}

/** Small play badge for profile grid tiles that carry a video. */
export function videoGridBadge() {
  return el('span', {
    class: 'grid-video-badge', role: 'img', 'aria-label': t('video.badge'),
  }, icon('play', 'sm'));
}
