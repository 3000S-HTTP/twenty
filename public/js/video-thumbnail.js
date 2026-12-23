/**
 * Shared video-thumbnail picker for the creator composer and the published
 * post editor.
 *
 * A Video Post keeps its thumbnail in the existing `posts.image` column, so
 * this component never invents a new upload path: it produces one ready-to-send
 * JPEG blob (already compressed under the existing 1.8 MB upload cap) that the
 * caller submits as the normal `image` field.
 *
 * Three choices are offered:
 *   - Automatic frame: the default frame the composer always used.
 *   - Pick a frame:   a slider over the video plus "Use this frame".
 *   - Upload an image: JPG/PNG/WEBP, cropped to the video's aspect ratio and
 *                      baked (not stored as a destructive crop) in the browser.
 *
 * The video is only fetched when a frame-based choice is needed; opening the
 * editor on an existing post keeps the current thumbnail on screen without
 * loading any video bytes.
 */
import { el, icon, clear } from './ui.js';
import { t } from './i18n.js';
import { normalizeCrop } from './crop.js';
import { openCropEditor } from './imgedit.js';
import { MAX_UPLOAD_BYTES } from './img.js';
import { formatVideoClock } from './post-video.js';

/** Mirrors the existing image-upload limit used by the API and img.js. */
export const VIDEO_THUMB_MAX_BYTES = MAX_UPLOAD_BYTES;

const MAX_FRAME_SIDE = 1280;
const FRAME_QUALITY = 0.86;
const FALLBACK_RATIO = 16 / 9;
const ALLOWED_UPLOAD_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_UPLOAD_NAME = /\.(jpe?g|png|webp)$/i;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === 'function') canvas.toBlob((blob) => resolve(blob || null), type, quality);
    else resolve(null);
  });
}

/**
 * Re-encode a canvas as JPEG until it fits the server's upload cap. Quality is
 * lowered first, then the bitmap is gently downscaled so even noisy frames fit.
 */
async function compressCanvas(canvas) {
  const scales = [1, 0.85, 0.72, 0.6, 0.5, 0.4, 0.32];
  const qualities = [FRAME_QUALITY, 0.76, 0.66, 0.56, 0.46, 0.36];
  for (const scale of scales) {
    let source = canvas;
    let width = canvas.width;
    let height = canvas.height;
    if (scale < 1) {
      width = Math.max(2, Math.round(canvas.width * scale));
      height = Math.max(2, Math.round(canvas.height * scale));
      source = document.createElement('canvas');
      source.width = width;
      source.height = height;
      const small = source.getContext('2d');
      small.imageSmoothingEnabled = true;
      small.imageSmoothingQuality = 'high';
      small.fillStyle = '#0c0c14';
      small.fillRect(0, 0, width, height);
      small.drawImage(canvas, 0, 0, width, height);
    }
    for (const quality of qualities) {
      const blob = await canvasBlob(source, 'image/jpeg', quality);
      if (blob && blob.size <= VIDEO_THUMB_MAX_BYTES) return { blob, width, height };
    }
  }
  throw new Error('thumb-too-large');
}

function frameCanvas(video, fallbackW, fallbackH) {
  const vw = Number(video.videoWidth) || Number(fallbackW) || 1280;
  const vh = Number(video.videoHeight) || Number(fallbackH) || 720;
  const scale = Math.min(1, MAX_FRAME_SIDE / Math.max(vw, vh));
  const width = Math.max(2, Math.round(vw * scale));
  const height = Math.max(2, Math.round(vh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0c0c14';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, 0, 0, width, height);
  return canvas;
}

/** Load an uploaded image as a drawable source (keeps EXIF orientation). */
async function loadDrawable(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
    } catch { /* fall back to an <img> */ }
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
    } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('decode'));
      image.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      close: () => {},
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Output pixel dimensions matching the video's aspect ratio, capped at 1280. */
function posterDimensions(videoW, videoH) {
  const known = Number(videoW) > 0 && Number(videoH) > 0;
  const ratio = known ? Number(videoW) / Number(videoH) : FALLBACK_RATIO;
  let baseW;
  let baseH;
  if (known) {
    baseW = Number(videoW);
    baseH = Number(videoH);
  } else if (ratio >= 1) {
    baseW = MAX_FRAME_SIDE;
    baseH = Math.round(baseW / ratio);
  } else {
    baseH = MAX_FRAME_SIDE;
    baseW = Math.round(baseH * ratio);
  }
  const scale = Math.min(1, MAX_FRAME_SIDE / Math.max(baseW, baseH));
  return {
    ratio,
    width: Math.max(2, Math.round(baseW * scale)),
    height: Math.max(2, Math.round(baseH * scale)),
  };
}

/**
 * Bake the crop editor's non-destructive transform into a real JPEG whose
 * aspect ratio matches the video. This mirrors crop.js (object-fit: cover +
 * translate/rotate/scale) so what the creator saw in the editor is exactly
 * what gets uploaded.
 */
async function bakeCroppedImage(file, crop, videoW, videoH) {
  const { ratio, width: outW, height: outH } = posterDimensions(videoW, videoH);
  const drawable = await loadDrawable(file);
  try {
    if (!drawable.width || !drawable.height) throw new Error('decode');
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0c0c14';
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const c = normalizeCrop(crop);
    let scale = c.z;
    if ((c.r === 90 || c.r === 270) && ratio !== 1) scale *= Math.max(ratio, 1 / ratio);
    const spread = (scale - 1) / 2;
    const tx = c.x * spread * outW;
    const ty = c.y * spread * outH;
    const cover = Math.max(outW / drawable.width, outH / drawable.height);
    const dw = drawable.width * cover;
    const dh = drawable.height * cover;

    ctx.save();
    ctx.translate(outW / 2 + tx, outH / 2 + ty);
    ctx.rotate((c.r * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.drawImage(drawable.source, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
    return await compressCanvas(canvas);
  } finally {
    drawable.close();
  }
}

/**
 * Build the picker.
 *
 * @param {object} options
 * @param {string} options.videoUrl        object URL or /img URL for the video
 * @param {string} [options.posterUrl]     current thumbnail URL (edit mode)
 * @param {{ blob: Blob, filename?: string, width?: number, height?: number }} [options.autoPoster]
 *        already-generated automatic frame (composer)
 * @param {number} [options.duration]      video duration in seconds
 * @param {number} [options.width]         video pixel width
 * @param {number} [options.height]        video pixel height
 * @param {'auto'|'current'} [options.initialMode]
 * @param {(url: string|null) => void} [options.onPreview]
 * @returns {{
 *   node: HTMLElement,
 *   getSelection: () => { status: 'unchanged'|'pending'|'ready', message?: string, blob?: Blob, filename?: string, width?: number|null, height?: number|null },
 *   destroy: () => void,
 * }}
 */
export function buildVideoThumbnailPicker({
  videoUrl = '',
  posterUrl = '',
  autoPoster = null,
  duration: durationOption = 0,
  width: widthOption = 0,
  height: heightOption = 0,
  initialMode = autoPoster ? 'auto' : 'current',
  onPreview = null,
} = {}) {
  const videoWidth = Number(widthOption) > 0 ? Number(widthOption) : 0;
  const videoHeight = Number(heightOption) > 0 ? Number(heightOption) : 0;
  const ratio = videoWidth && videoHeight ? videoWidth / videoHeight : FALLBACK_RATIO;
  const aspectClass = ratio > 1.2 ? 'is-wide' : ratio < 0.8 ? 'is-tall' : 'is-square';
  // Edit mode starts on the thumbnail already published, so it must be able to
  // return to it after previewing an automatic frame, a picked frame or an
  // uploaded image. The composer has no published "current" thumbnail.
  const hasCurrent = !!posterUrl && !autoPoster;

  let disposed = false;
  let mode = initialMode === 'auto' ? 'auto' : 'current';
  let effectiveDuration = Number(durationOption) > 0 ? Number(durationOption) : 0;
  let errorMessage = '';

  let autoSel = null;
  let frameSel = null;
  let uploadSel = null;

  let autoBusy = false;
  let autoFailed = false;
  let frameLoading = false;
  let frameCapturing = false;
  let frameTime = null;
  let frameSeekDesired = null;
  let frameSeekRunning = false;
  let uploadBusy = false;

  let videoEl = null;
  let videoLoad = null;
  let videoQueue = Promise.resolve();

  // DOM refs used only while a rendered panel is live.
  let sliderRef = null;
  let timeRef = null;
  let frameStatusRef = null;
  let useFrameBtnRef = null;

  const root = el('div', { class: 'vtp' });

  function queueVideo(task) {
    const run = videoQueue.then(task, task);
    videoQueue = run.catch(() => {});
    return run;
  }

  function revokeSelection(sel) {
    if (sel && sel.ownedUrl && sel.url) {
      try { URL.revokeObjectURL(sel.url); } catch { /* ignore */ }
    }
  }

  function replaceSelection(kind, next) {
    if (kind === 'auto') {
      if (autoSel !== next) revokeSelection(autoSel);
      autoSel = next;
    } else if (kind === 'frame') {
      if (frameSel !== next) revokeSelection(frameSel);
      frameSel = next;
    } else {
      if (uploadSel !== next) revokeSelection(uploadSel);
      uploadSel = next;
    }
  }

  function chosenForMode() {
    if (mode === 'auto') return autoSel;
    if (mode === 'frame') return frameSel;
    if (mode === 'upload') return uploadSel;
    return null;
  }

  function notifyPreview() {
    if (disposed || typeof onPreview !== 'function') return;
    const chosen = chosenForMode();
    if (chosen && chosen.url) {
      onPreview(chosen.url);
      return;
    }
    if (mode === 'current') {
      onPreview(posterUrl || null);
      return;
    }
    const fallback = autoSel || frameSel || uploadSel;
    onPreview((fallback && fallback.url) || posterUrl || null);
  }

  /* ---------------- video loading + frame capture ---------------- */

  function getVideoEl() {
    if (videoEl) return videoEl;
    videoEl = el('video', {
      class: 'vtp-video',
      muted: true,
      playsInline: true,
      preload: 'auto',
      loop: false,
      'aria-hidden': 'true',
      tabindex: '-1',
    });
    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.setAttribute('muted', '');
    videoEl.setAttribute('playsinline', '');
    videoEl.setAttribute('webkit-playsinline', '');
    videoEl.playsInline = true;
    videoEl.addEventListener('loadedmetadata', () => {
      const d = Number(videoEl.duration);
      if (Number.isFinite(d) && d > 0) effectiveDuration = d;
    });
    if (posterUrl) videoEl.poster = posterUrl;
    return videoEl;
  }

  function loadVideo() {
    if (videoLoad) return videoLoad;
    if (!videoUrl) return Promise.reject(new Error('decode'));
    const v = getVideoEl();
    if (!v.isConnected) root.appendChild(v);
    videoLoad = new Promise((resolve, reject) => {
      if (v.readyState >= 1 && v.videoWidth) {
        resolve(v);
        return;
      }
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        v.removeEventListener('loadedmetadata', onMeta);
        v.removeEventListener('loadeddata', onMeta);
        v.removeEventListener('error', onErr);
        if (ok) {
          const d = Number(v.duration);
          if (Number.isFinite(d) && d > 0) effectiveDuration = d;
          resolve(v);
        } else {
          videoLoad = null;
          reject(new Error('decode'));
        }
      };
      const onMeta = () => done(true);
      const onErr = () => done(false);
      const timer = setTimeout(() => done(false), 25000);
      v.addEventListener('loadedmetadata', onMeta);
      v.addEventListener('loadeddata', onMeta);
      v.addEventListener('error', onErr);
      if (v.getAttribute('src') !== videoUrl) {
        v.src = videoUrl;
        try { v.load(); } catch { /* ignore */ }
      } else if (v.readyState === 0) {
        try { v.load(); } catch { /* ignore */ }
      }
      if (v.readyState >= 1 && v.videoWidth) onMeta();
    });
    return videoLoad;
  }

  function maxSeekTime() {
    const own = videoEl ? Number(videoEl.duration) : NaN;
    const total = Number.isFinite(own) && own > 0 ? own : effectiveDuration;
    return Math.max(0, (Number(total) || 0) - 0.03);
  }

  function defaultFrameTime() {
    const total = effectiveDuration || (videoEl ? Number(videoEl.duration) || 0 : 0);
    if (!(total > 0)) return 0;
    return Math.min(Math.max(total * 0.1, 0.05), Math.max(0, total - 0.02), 1.5);
  }

  function seekVideo(time) {
    const v = videoEl;
    if (!v) return Promise.resolve();
    const target = clamp(Number(time) || 0, 0, maxSeekTime());
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        v.removeEventListener('seeked', finish);
        resolve();
      };
      const timer = setTimeout(finish, 1600);
      v.addEventListener('seeked', finish, { once: true });
      const current = Number(v.currentTime) || 0;
      if (Math.abs(current - target) < 0.004) {
        if (v.readyState >= 2) { finish(); return; }
        // Nudge the decoder when the wanted time is already the current time
        // but no frame has been decoded yet.
        const nudged = Math.min(target + 0.01, maxSeekTime());
        try { v.currentTime = nudged; } catch { finish(); }
        return;
      }
      try { v.currentTime = target; } catch { finish(); }
    });
  }

  function waitDrawable(v) {
    if (v.readyState >= 2) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        v.removeEventListener('loadeddata', onData);
        v.removeEventListener('canplay', onData);
        v.removeEventListener('error', onErr);
        if (ok || v.readyState >= 2) resolve();
        else reject(new Error('decode'));
      };
      const onData = () => done(true);
      const onErr = () => done(false);
      const timer = setTimeout(() => done(v.readyState >= 2), 8000);
      v.addEventListener('loadeddata', onData);
      v.addEventListener('canplay', onData);
      v.addEventListener('error', onErr, { once: true });
    });
  }

  async function captureAt(seconds) {
    return queueVideo(async () => {
      const v = await loadVideo();
      const target = clamp(Number(seconds) || 0, 0, maxSeekTime());
      await seekVideo(target);
      await waitDrawable(v);
      const canvas = frameCanvas(v, videoWidth, videoHeight);
      return compressCanvas(canvas);
    });
  }

  /* ---------------- automatic frame ---------------- */

  function prepareAuto() {
    if (autoSel) {
      errorMessage = '';
      render();
      notifyPreview();
      return;
    }
    if (autoBusy || disposed) return;
    autoBusy = true;
    autoFailed = false;
    errorMessage = '';
    render();
    const initialTarget = defaultFrameTime();
    captureAt(initialTarget).then((captured) => {
      if (disposed) return;
      autoBusy = false;
      autoFailed = false;
      const url = URL.createObjectURL(captured.blob);
      replaceSelection('auto', {
        blob: captured.blob,
        width: captured.width,
        height: captured.height,
        filename: 'auto-frame.jpg',
        url,
        ownedUrl: true,
      });
      errorMessage = '';
      if (mode === 'auto') {
        render();
        notifyPreview();
      }
    }).catch(() => {
      if (disposed) return;
      autoBusy = false;
      autoFailed = true;
      errorMessage = t('video.thumbFailed');
      if (mode === 'auto') { render(); notifyPreview(); }
    });
  }

  /* ---------------- frame picker ---------------- */

  function requestFrameSeek(time) {
    frameSeekDesired = time;
    if (frameSeekRunning || disposed) return;
    frameSeekRunning = true;
    queueVideo(async () => {
      try {
        while (frameSeekDesired !== null && !disposed) {
          const next = frameSeekDesired;
          frameSeekDesired = null;
          const v = await loadVideo();
          await seekVideo(next);
          if (frameSeekDesired === null) await waitDrawable(v);
        }
      } catch {
        frameSeekRunning = false;
        if (!disposed && mode === 'frame') {
          errorMessage = t('video.thumbFailed');
          render();
        }
        return;
      }
      frameSeekRunning = false;
      if (frameSeekDesired !== null && !disposed) requestFrameSeek(frameSeekDesired);
    });
  }

  function enterFrame() {
    if (frameLoading || disposed) return;
    frameLoading = true;
    errorMessage = '';
    render();
    queueVideo(async () => {
      const v = await loadVideo();
      if (frameTime === null) frameTime = defaultFrameTime();
      const max = Math.max(0, (Number.isFinite(Number(v.duration)) && Number(v.duration) > 0 ? Number(v.duration) : effectiveDuration) - 0.03);
      frameTime = clamp(frameTime, 0, max);
      await seekVideo(frameTime);
      await waitDrawable(v);
    }).then(() => {
      if (disposed) return;
      frameLoading = false;
      if (mode === 'frame') render();
    }).catch(() => {
      if (disposed) return;
      frameLoading = false;
      errorMessage = t('video.thumbFailed');
      if (mode === 'frame') { render(); notifyPreview(); }
    });
  }

  function useCurrentFrame() {
    if (frameCapturing || disposed) return;
    const at = sliderRef ? Number(sliderRef.value) || 0 : (frameTime ?? defaultFrameTime());
    frameTime = at;
    frameCapturing = true;
    errorMessage = '';
    if (useFrameBtnRef) {
      useFrameBtnRef.disabled = true;
      useFrameBtnRef.replaceChildren(el('span', { class: 'spinner sm', 'aria-hidden': 'true' }), t('video.thumbCapturing'));
    }
    if (frameStatusRef) frameStatusRef.textContent = t('video.thumbCapturing');
    captureAt(at).then((captured) => {
      if (disposed) return;
      frameCapturing = false;
      const url = URL.createObjectURL(captured.blob);
      replaceSelection('frame', {
        blob: captured.blob,
        width: captured.width,
        height: captured.height,
        filename: 'frame.jpg',
        url,
        ownedUrl: true,
      });
      errorMessage = '';
      if (mode === 'frame') {
        render();
        notifyPreview();
      }
    }).catch(() => {
      if (disposed) return;
      frameCapturing = false;
      errorMessage = t('video.thumbFailed');
      if (mode === 'frame') { render(); notifyPreview(); }
    });
  }

  function onSliderInput() {
    if (!sliderRef) return;
    frameTime = Number(sliderRef.value) || 0;
    if (timeRef) timeRef.textContent = `${formatVideoClock(frameTime)} / ${formatVideoClock(currentDuration())}`;
    if (frameSel) {
      // The slider moved away from the confirmed frame: the old capture no
      // longer matches what is on screen.
      replaceSelection('frame', null);
      const previewBox = root.querySelector('.vtp-preview');
      if (previewBox) {
        const badge = previewBox.querySelector('.vtp-preview-badge');
        clear(previewBox);
        previewBox.append(getVideoEl(), badge);
      }
      notifyPreview();
    }
    if (frameStatusRef) frameStatusRef.textContent = t('video.thumbPickHint');
    requestFrameSeek(frameTime);
  }

  function currentDuration() {
    const own = videoEl ? Number(videoEl.duration) : NaN;
    const total = Number.isFinite(own) && own > 0 ? own : effectiveDuration;
    return Number(total) || 0;
  }

  /* ---------------- uploaded image ---------------- */

  async function handleUploadFile(file) {
    if (!file || uploadBusy || disposed) return;
    const type = String(file.type || '').toLowerCase();
    const name = String(file.name || '');
    const okType = ALLOWED_UPLOAD_TYPES.has(type) || (!type && ALLOWED_UPLOAD_NAME.test(name));
    if (!okType) {
      errorMessage = t('video.thumbNotImage');
      render();
      return;
    }
    uploadBusy = true;
    errorMessage = '';
    render();
    const src = URL.createObjectURL(file);
    let crop = null;
    try {
      crop = await openCropEditor({
        src,
        crop: null,
        title: t('video.thumbCropTitle'),
        ratio,
      });
    } catch {
      crop = null;
    } finally {
      URL.revokeObjectURL(src);
    }
    if (disposed) return;
    if (!crop) {
      uploadBusy = false;
      if (mode === 'upload') render();
      return;
    }
    try {
      const baked = await bakeCroppedImage(file, crop, videoWidth, videoHeight);
      if (disposed) return;
      const url = URL.createObjectURL(baked.blob);
      replaceSelection('upload', {
        blob: baked.blob,
        width: baked.width,
        height: baked.height,
        filename: 'thumbnail.jpg',
        url,
        ownedUrl: true,
      });
      uploadBusy = false;
      errorMessage = '';
      if (mode === 'upload') {
        render();
        notifyPreview();
      }
    } catch (error) {
      if (disposed) return;
      uploadBusy = false;
      errorMessage = error && error.message === 'thumb-too-large'
        ? t('video.thumbTooLarge')
        : t('video.thumbReadError');
      if (mode === 'upload') { render(); notifyPreview(); }
    }
  }

  /* ---------------- mode switching ---------------- */

  function selectMode(next) {
    if (disposed) return;
    if (next === mode) {
      if (next === 'auto' && !autoSel && !autoBusy) prepareAuto();
      else if (next === 'frame' && !frameSel && !frameLoading && !frameCapturing) enterFrame();
      return;
    }
    errorMessage = '';
    mode = next;
    if (next === 'auto') {
      prepareAuto();
    } else if (next === 'frame') {
      enterFrame();
    } else {
      render();
    }
    notifyPreview();
  }

  /* ---------------- rendering ---------------- */

  function modeHint() {
    if (mode === 'auto') return t('video.thumbAutoHint');
    if (mode === 'frame') return t('video.thumbPickHint');
    if (mode === 'upload') return t('video.thumbUploadHint');
    return t('video.thumbCurrentHint');
  }

  function render() {
    if (disposed) return;
    clear(root);
    sliderRef = null;
    timeRef = null;
    frameStatusRef = null;
    useFrameBtnRef = null;

    const badgeText = mode === 'current' ? t('video.thumbCurrent')
      : mode === 'auto' ? t('video.thumbAuto')
        : mode === 'frame' ? t('video.thumbBadgeFrame')
          : t('video.thumbBadgeUpload');

    const badge = el('span', { class: 'vtp-preview-badge', text: badgeText });
    const previewBox = el('div', {
      class: `vtp-preview ${aspectClass}`,
      style: { '--vtp-ar': String(ratio) },
    });

    if (mode === 'frame' && !frameSel) {
      const v = getVideoEl();
      previewBox.append(v, badge);
    } else {
      const src = mode === 'auto' ? ((autoSel && autoSel.url) || posterUrl || '')
        : mode === 'upload' ? ((uploadSel && uploadSel.url) || posterUrl || '')
          : mode === 'frame' ? ((frameSel && frameSel.url) || posterUrl || '')
            : (posterUrl || '');
      if (src) previewBox.append(el('img', { class: 'vtp-preview-img', src, alt: '', draggable: 'false' }), badge);
      else previewBox.append(el('div', { class: 'vtp-preview-empty' }, icon('video')), badge);
    }

    const modes = el('div', { class: 'vtp-modes', role: 'group', 'aria-label': t('video.thumbSource') });
    const modeItems = [
      { id: 'auto', icon: 'image', label: t('video.thumbAuto') },
      { id: 'frame', icon: 'video', label: t('video.thumbPick') },
      { id: 'upload', icon: 'upload', label: t('video.thumbUpload') },
    ];
    if (hasCurrent) modeItems.unshift({ id: 'current', icon: 'check', label: t('video.thumbCurrent') });
    for (const item of modeItems) {
      const active = mode === item.id;
      modes.appendChild(el('button', {
        class: `vtp-mode${active ? ' is-active' : ''}`,
        type: 'button',
        'aria-pressed': String(active),
        'data-mode': item.id,
        onClick: () => selectMode(item.id),
      }, icon(item.icon, 'sm'), el('span', { text: item.label })));
    }

    root.appendChild(el('div', { class: 'vtp-top' },
      previewBox,
      el('div', { class: 'vtp-side' }, modes, el('p', { class: 'hint vtp-hint', text: modeHint() })),
    ));

    const panel = el('div', { class: 'vtp-panel' });

    if (mode === 'auto') {
      if (autoBusy) {
        panel.append(el('div', { class: 'vtp-working' },
          el('span', { class: 'spinner sm', 'aria-hidden': 'true' }), el('span', { text: t('video.thumbWorking') })));
      } else if (autoFailed) {
        const retry = el('button', { class: 'btn sm', type: 'button', onClick: () => prepareAuto() },
          icon('retry', 'sm'), t('video.thumbRetry'));
        panel.append(el('p', { class: 'hint vtp-warn', text: t('video.thumbAutoFailed') }), el('div', { class: 'row wrap' }, retry));
      } else {
        panel.append(el('p', { class: 'hint', text: t('video.thumbAutoReady') }));
      }
    } else if (mode === 'frame') {
      if (frameLoading) {
        panel.append(el('div', { class: 'vtp-working' },
          el('span', { class: 'spinner sm', 'aria-hidden': 'true' }), el('span', { text: t('video.thumbWorking') })));
      } else {
        const total = currentDuration();
        const shownTime = frameTime === null ? defaultFrameTime() : frameTime;
        const max = Math.max(total || 1, 0.1);
        const slider = el('input', {
          type: 'range',
          class: 'vtp-slider',
          min: '0',
          max: String(max),
          step: '0.05',
          value: String(Math.min(shownTime, max)),
          dir: 'ltr',
          'aria-label': t('video.thumbSliderAria'),
        });
        const timeEl = el('span', { class: 'vtp-time', dir: 'ltr', text: `${formatVideoClock(shownTime)} / ${formatVideoClock(total)}` });
        const statusEl = el('span', {
          class: 'hint vtp-frame-status',
          text: frameSel ? t('video.thumbFrameReady') : t('video.thumbPickHint'),
        });
        const useBtn = el('button', {
          class: 'btn sm btn-primary vtp-use-frame',
          type: 'button',
          disabled: frameCapturing,
          onClick: () => useCurrentFrame(),
        }, frameCapturing
          ? [el('span', { class: 'spinner sm', 'aria-hidden': 'true' }), t('video.thumbCapturing')]
          : [icon('check', 'sm'), t('video.thumbUseFrame')]);
        slider.addEventListener('input', onSliderInput);
        slider.addEventListener('change', onSliderInput);
        panel.append(
          el('div', { class: 'vtp-frame-row' }, slider, timeEl),
          el('div', { class: 'row wrap vtp-frame-actions' }, useBtn, statusEl),
        );
        sliderRef = slider;
        timeRef = timeEl;
        frameStatusRef = statusEl;
        useFrameBtnRef = useBtn;
      }
    } else if (mode === 'upload') {
      const fileInput = el('input', {
        type: 'file',
        accept: 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp',
        class: 'sr-only',
        'aria-label': t('video.thumbChooseImage'),
      });
      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (file) handleUploadFile(file);
      });
      const chooseBtn = el('button', {
        class: 'btn sm',
        type: 'button',
        disabled: uploadBusy,
        onClick: () => { if (!uploadBusy) fileInput.click(); },
      }, icon('upload', 'sm'), t(uploadSel ? 'video.thumbChangeImage' : 'video.thumbChooseImage'));
      panel.append(
        el('div', { class: 'vtp-upload-row' }, chooseBtn, fileInput),
        el('p', { class: 'hint', text: uploadSel ? t('video.thumbUploaded') : t('video.thumbUploadHint') }),
      );
      if (uploadBusy) {
        panel.append(el('div', { class: 'vtp-working' },
          el('span', { class: 'spinner sm', 'aria-hidden': 'true' }), el('span', { text: t('video.thumbProcessing') })));
      }
    } else {
      panel.append(el('p', { class: 'hint', text: t('video.thumbCurrentHint') }));
    }

    root.appendChild(panel);

    if (errorMessage) {
      root.appendChild(el('div', { class: 'form-error vtp-error', role: 'alert', text: errorMessage }));
    }

    // Keep the single video element alive (and loading) inside the picker even
    // when the active panel does not display it.
    if (videoEl && !previewBox.contains(videoEl)) {
      root.appendChild(el('div', { class: 'vtp-loader', 'aria-hidden': 'true' }, videoEl));
    }
  }

  /* ---------------- public API ---------------- */

  function getSelection() {
    if (mode === 'current') return { status: 'unchanged' };
    if (mode === 'auto') {
      if (autoSel) {
        return {
          status: 'ready', blob: autoSel.blob, filename: autoSel.filename,
          width: autoSel.width, height: autoSel.height,
        };
      }
      return { status: 'pending', message: errorMessage || (autoBusy ? t('video.thumbWorking') : t('video.thumbNeedAuto')) };
    }
    if (mode === 'frame') {
      if (frameSel) {
        return {
          status: 'ready', blob: frameSel.blob, filename: frameSel.filename,
          width: frameSel.width, height: frameSel.height,
        };
      }
      return { status: 'pending', message: errorMessage || t('video.thumbNeedFrame') };
    }
    if (mode === 'upload') {
      if (uploadSel) {
        return {
          status: 'ready', blob: uploadSel.blob, filename: uploadSel.filename,
          width: uploadSel.width, height: uploadSel.height,
        };
      }
      return {
        status: 'pending',
        message: errorMessage || (uploadBusy ? t('video.thumbProcessing') : t('video.thumbNeedImage')),
      };
    }
    return { status: 'unchanged' };
  }

  function destroy() {
    if (disposed) return;
    // Preserve what the composer/edit dialog needs before clearing selections?
    // Callers read getSelection() before destroy, so clearing here is safe.
    disposed = true;
    for (const sel of [autoSel, frameSel, uploadSel]) revokeSelection(sel);
    autoSel = null;
    frameSel = null;
    uploadSel = null;
    if (videoEl) {
      try { videoEl.pause(); } catch { /* ignore */ }
      try { videoEl.removeAttribute('src'); videoEl.load(); } catch { /* ignore */ }
    }
    clear(root);
  }

  if (mode === 'auto' && autoPoster && autoPoster.blob) {
    const ownUrl = !autoPoster.url;
    const url = autoPoster.url || URL.createObjectURL(autoPoster.blob);
    autoSel = {
      blob: autoPoster.blob,
      width: autoPoster.width || videoWidth || null,
      height: autoPoster.height || videoHeight || null,
      filename: autoPoster.filename || 'poster.jpg',
      url,
      ownedUrl: ownUrl,
    };
  } else if (mode === 'auto') {
    mode = 'current';
  }

  render();
  notifyPreview();
  if (mode === 'auto' && !autoSel) prepareAuto();

  return { node: root, getSelection, destroy };
}
