/**
 * Direct-message media: opt-in compression, recording, upload and playback.
 *
 * Nothing here changes the user's original file. Compression always runs on a
 * copy the user explicitly asked for, and every result is measured again before
 * it is offered for sending.
 *
 * The heavy work is done lazily: image/video/audio codecs only spin up when a
 * particular attachment actually needs them, so ordinary text chat stays light.
 */

import { el, icon } from './ui.js';
import { t } from './i18n.js';

/** Hard ceiling for a single attachment, mirrored by both back ends. */
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

const MB = 1024 * 1024;

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < MB) return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`;
  return `${(value / MB).toFixed(value < 10 * MB ? 1 : 0)} MB`;
}

/** A coarse UI category from a File's MIME type. */
export function kindFromFile(file) {
  const type = String((file && file.type) || '').toLowerCase();
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  return 'file';
}

/** A spoken label for a stored attachment kind. */
export function kindLabel(kind) {
  switch (kind) {
    case 'image': return t('messages.photo');
    case 'video': return t('messages.video');
    case 'audio': return t('messages.audio');
    case 'voice': return t('messages.voice');
    case 'videoNote': return t('messages.videoNote');
    default: return t('messages.file');
  }
}

export class CompressionError extends Error {
  constructor(code, detail = '') {
    super(detail || code);
    this.name = 'CompressionError';
    this.code = code;
  }
}

function abortError() {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw abortError();
}

/* ------------------------------------------------------------------ */
/* Probing                                                             */
/* ------------------------------------------------------------------ */

/** Read natural dimensions / duration without uploading anything. */
export async function probeMedia(file, kind = kindFromFile(file)) {
  if (kind === 'image') {
    try {
      const bitmap = await createImageBitmap(file);
      const result = { width: bitmap.width, height: bitmap.height, duration: null };
      bitmap.close?.();
      return result;
    } catch {
      return { width: null, height: null, duration: null };
    }
  }
  if (kind === 'video' || kind === 'audio') {
    const url = URL.createObjectURL(file);
    try {
      const node = document.createElement(kind === 'video' ? 'video' : 'audio');
      node.preload = 'metadata';
      node.src = url;
      const meta = await new Promise((resolve) => {
        const done = () => resolve({
          width: node.videoWidth || null,
          height: node.videoHeight || null,
          duration: Number.isFinite(node.duration) && node.duration > 0 ? node.duration : null,
        });
        node.addEventListener('loadedmetadata', done, { once: true });
        node.addEventListener('error', () => resolve({ width: null, height: null, duration: null }), { once: true });
        setTimeout(() => resolve({ width: null, height: null, duration: null }), 4000);
      });
      return meta;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return { width: null, height: null, duration: null };
}

/* ------------------------------------------------------------------ */
/* Image compression                                                   */
/* ------------------------------------------------------------------ */

async function loadDrawable(file) {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
  } catch {
    // Older browsers: <img> applies EXIF orientation by itself.
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      setTimeout(reject, 10000);
    });
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  }
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), type, quality);
    } catch {
      resolve(null);
    }
  });
}

/** Re-encode an image, shrinking dimensions and quality until it fits. */
export async function compressImage(file, { maxBytes = MAX_ATTACHMENT_BYTES, onProgress, signal } = {}) {
  throwIfAborted(signal);
  const drawable = await loadDrawable(file);
  try {
    const alpha = /png|webp|gif/i.test(file.type);
    let type = alpha && typeof document !== 'undefined' ? 'image/webp' : 'image/jpeg';
    // Some engines do not know WebP output; fall back to JPEG.
    const probe = document.createElement('canvas');
    if (type === 'image/webp' && !probe.toDataURL('image/webp').startsWith('data:image/webp')) {
      type = 'image/jpeg';
    }
    let scale = Math.min(1, 2560 / Math.max(drawable.width, drawable.height));
    let quality = 0.86;
    let best = null;
    let width = drawable.width;
    let height = drawable.height;

    for (let attempt = 0; attempt < 11; attempt += 1) {
      throwIfAborted(signal);
      width = Math.max(1, Math.round(drawable.width * scale));
      height = Math.max(1, Math.round(drawable.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new CompressionError('unsupported');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      if (type === 'image/jpeg') {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(drawable.source, 0, 0, width, height);
      const blob = await canvasBlob(canvas, type, quality);
      if (!blob) throw new CompressionError('failed');
      best = blob;
      onProgress?.({
        phase: 'compress',
        ratio: Math.min(0.95, 0.2 + attempt / 11),
        size: blob.size,
        width,
        height,
      });
      if (blob.size <= maxBytes) break;
      if (quality > 0.55) quality -= 0.12;
      else scale *= 0.82;
      if (Math.min(width, height) < 320) break;
    }
    if (!best || best.size > maxBytes) throw new CompressionError('failed');
    if (width * height < drawable.width * drawable.height) {
      // Keep the (possibly lossy) downscale explicit for the caller.
    }
    const ext = type === 'image/webp' ? 'webp' : 'jpg';
    return {
      blob: best,
      width,
      height,
      ext,
      type: best.type || type,
      name: renameExt(file.name, ext),
      note: /gif/i.test(file.type) ? 'gif' : '',
    };
  } finally {
    drawable.close?.();
  }
}

function renameExt(name, ext) {
  const base = String(name || 'attachment').replace(/\.[A-Za-z0-9]{1,8}$/, '') || 'attachment';
  return `${base}.${ext}`;
}

/* ------------------------------------------------------------------ */
/* Video compression                                                   */
/* ------------------------------------------------------------------ */

function pickVideoMime() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
  ];
  if (typeof MediaRecorder === 'undefined') return '';
  return candidates.find((type) => {
    try { return MediaRecorder.isTypeSupported(type); } catch { return false; }
  }) || '';
}

/**
 * Re-encode a video through a canvas + MediaRecorder. Aspect ratio, frame rate
 * (capped) and the original audio track are preserved; only the bitrate and
 * resolution are reduced to reach the limit.
 */
export async function compressVideo(file, { maxBytes = MAX_ATTACHMENT_BYTES, onProgress, signal } = {}) {
  throwIfAborted(signal);
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) {
    throw new CompressionError('unsupported');
  }
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url;
  video.playsInline = true;
  video.muted = true;
  video.preload = 'auto';
  try {
    await new Promise((resolve, reject) => {
      video.addEventListener('loadedmetadata', resolve, { once: true });
      video.addEventListener('error', () => reject(new CompressionError('unsupported')), { once: true });
      setTimeout(() => reject(new CompressionError('unsupported')), 8000);
    });
    throwIfAborted(signal);
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (!duration) throw new CompressionError('unsupported');

    const scale = Math.min(1, 1280 / Math.max(video.videoWidth || 1280, video.videoHeight || 720));
    const width = Math.max(2, Math.round(((video.videoWidth || 1280) * scale) / 2) * 2);
    const height = Math.max(2, Math.round(((video.videoHeight || 720) * scale) / 2) * 2);
    const fps = 30;
    const budgetBits = Math.max(250_000, Math.floor((maxBytes * 8 * 0.9) / duration));
    const videoBitsPerSecond = Math.min(2_500_000, budgetBits);
    const mimeType = pickVideoMime();
    if (!mimeType) throw new CompressionError('unsupported');

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new CompressionError('unsupported');
    const stream = canvas.captureStream(fps);
    try {
      const source = video.captureStream ? video.captureStream() : video.mozCaptureStream?.();
      for (const track of source ? source.getAudioTracks() : []) stream.addTrack(track);
    } catch {
      /* silent video is still better than a refusal */
    }

    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond, audioBitsPerSecond: 64000 });
    const chunks = [];
    recorder.ondataavailable = (event) => { if (event.data && event.data.size) chunks.push(event.data); };
    const finished = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType.split(';')[0] }));
      recorder.onerror = () => reject(new CompressionError('failed'));
    });
    let raf = 0;
    let cancelled = false;
    let finishWait = null;
    const cleanup = () => {
      cancelAnimationFrame(raf);
      try { video.pause(); } catch { /* ignore */ }
      URL.revokeObjectURL(url);
      if (finishWait) { const resolve = finishWait; finishWait = null; resolve(); }
      if (recorder.state !== 'inactive') {
        try { recorder.stop(); } catch { /* ignore */ }
      }
    };
    const onAbort = () => {
      cancelled = true;
      cleanup();
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    const draw = () => {
      if (cancelled) return;
      try { context.drawImage(video, 0, 0, width, height); } catch { /* frame not ready */ }
      onProgress?.({ phase: 'compress', ratio: Math.min(0.98, (video.currentTime || 0) / duration) });
      if (!video.ended) raf = requestAnimationFrame(draw);
    };

    recorder.start(500);
    await video.play();
    draw();
    await new Promise((resolve) => {
      finishWait = resolve;
      video.addEventListener('ended', resolve, { once: true });
      setTimeout(resolve, Math.max(30_000, (duration + 30) * 1000));
    });
    if (signal) signal.removeEventListener('abort', onAbort);
    if (cancelled) throw abortError();
    if (recorder.state !== 'inactive') recorder.stop();
    const blob = await finished;
    video.pause();
    URL.revokeObjectURL(url);
    if (!blob || !blob.size) throw new CompressionError('failed');
    if (blob.size > maxBytes) throw new CompressionError('failed');
    const ext = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
    return {
      blob,
      width,
      height,
      duration,
      ext,
      type: blob.type || mimeType,
      name: renameExt(file.name, ext),
      note: '',
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    if (error && error.name === 'AbortError') throw error;
    if (error instanceof CompressionError) throw error;
    throw new CompressionError('failed');
  }
}

/* ------------------------------------------------------------------ */
/* Audio compression                                                   */
/* ------------------------------------------------------------------ */

function pickAudioMime() {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
  ];
  if (typeof MediaRecorder === 'undefined') return '';
  return candidates.find((type) => {
    try { return MediaRecorder.isTypeSupported(type); } catch { return false; }
  }) || '';
}

/**
 * Re-encode audio to a low-bitrate Opus/AAC stream. MediaRecorder can only
 * record in real time, so this plays the clip silently through an audio graph
 * while it records; the UI shows progress and offers cancellation throughout.
 */
export async function compressAudio(file, { maxBytes = MAX_ATTACHMENT_BYTES, onProgress, signal } = {}) {
  throwIfAborted(signal);
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor || typeof MediaRecorder === 'undefined') throw new CompressionError('unsupported');
  const mimeType = pickAudioMime();
  if (!mimeType) throw new CompressionError('unsupported');
  const context = new AudioCtor();
  let buffer;
  try {
    buffer = await context.decodeAudioData(await file.arrayBuffer());
  } catch {
    await context.close();
    throw new CompressionError('unsupported');
  }
  const duration = buffer.duration || 0;
  if (!duration) {
    await context.close();
    throw new CompressionError('unsupported');
  }
  const destination = context.createMediaStreamDestination();
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(destination);
  const recorder = new MediaRecorder(destination.stream, { mimeType, audioBitsPerSecond: 64000 });
  const chunks = [];
  recorder.ondataavailable = (event) => { if (event.data && event.data.size) chunks.push(event.data); };
  const finished = new Promise((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType.split(';')[0] }));
    recorder.onerror = () => reject(new CompressionError('failed'));
  });
  let timer = 0;
  let cancelled = false;
  let finishWait = null;
  const cleanup = () => {
    clearInterval(timer);
    try { source.stop(); } catch { /* ignore */ }
    if (context.state !== 'closed') context.close().catch(() => {});
    if (finishWait) { const resolve = finishWait; finishWait = null; resolve(); }
    if (recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* ignore */ }
    }
  };
  const onAbort = () => { cancelled = true; cleanup(); };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    await context.resume();
    recorder.start(500);
    source.start(0);
    timer = setInterval(() => {
      onProgress?.({ phase: 'compress', ratio: Math.min(0.98, (context.currentTime || 0) / duration) });
    }, 250);
    await new Promise((resolve) => {
      finishWait = resolve;
      source.onended = resolve;
      setTimeout(resolve, (duration + 5) * 1000);
    });
    if (signal) signal.removeEventListener('abort', onAbort);
    if (cancelled) throw abortError();
    if (recorder.state !== 'inactive') recorder.stop();
    const blob = await finished;
    cleanup();
    if (!blob || !blob.size) throw new CompressionError('failed');
    if (blob.size > maxBytes) throw new CompressionError('failed');
    const ext = mimeType.startsWith('audio/mp4') ? 'm4a' : 'webm';
    return {
      blob,
      duration,
      ext,
      type: blob.type || mimeType,
      name: renameExt(file.name, ext),
      note: '',
    };
  } catch (error) {
    cleanup();
    if (error && error.name === 'AbortError') throw error;
    if (error instanceof CompressionError) throw error;
    throw new CompressionError('failed');
  }
}

/* ------------------------------------------------------------------ */
/* Preparation + upload                                                */
/* ------------------------------------------------------------------ */

/**
 * Decide what can be sent. Files already under the limit pass through
 * untouched. Anything larger is only compressed after the caller explicitly
 * asks; documents are never guessed at.
 */
export async function prepareAttachment(file, { compress = false, onProgress, signal } = {}) {
  const kind = kindFromFile(file);
  if (!compress) {
    if (file.size <= MAX_ATTACHMENT_BYTES) {
      const meta = await probeMedia(file, kind);
      return { blob: file, kind, compressed: false, name: file.name || `attachment`, ...meta };
    }
    throw new CompressionError(kind === 'file' ? 'document' : 'needsCompression');
  }
  if (kind === 'image') {
    const result = await compressImage(file, { onProgress, signal });
    return {
      blob: result.blob,
      kind,
      compressed: true,
      name: result.name,
      width: result.width,
      height: result.height,
      duration: null,
      note: result.note,
    };
  }
  if (kind === 'video') {
    const result = await compressVideo(file, { onProgress, signal });
    return {
      blob: result.blob,
      kind,
      compressed: true,
      name: result.name,
      width: result.width,
      height: result.height,
      duration: result.duration,
      note: result.note,
    };
  }
  if (kind === 'audio') {
    const result = await compressAudio(file, { onProgress, signal });
    return {
      blob: result.blob,
      kind: 'audio',
      compressed: true,
      name: result.name,
      width: null,
      height: null,
      duration: result.duration,
      note: result.note,
    };
  }
  throw new CompressionError('document');
}

/**
 * Upload the prepared bytes. Uses XHR (not fetch) so upload progress is real.
 * Resolves to the server's stored key + authoritative size/MIME.
 */
export function uploadBlob(blob, { kind, name }, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/uploads');
    xhr.withCredentials = true;
    xhr.responseType = 'json';
    xhr.setRequestHeader('x-file-kind', kind);
    xhr.setRequestHeader('x-file-name', encodeURIComponent(name || ''));
    if (blob.type) xhr.setRequestHeader('content-type', blob.type);
    const progress = (event) => {
      if (event.lengthComputable && event.total) onProgress?.(event.loaded / event.total, event.loaded, event.total);
    };
    xhr.upload.addEventListener('progress', progress);
    xhr.addEventListener('load', () => {
      const data = xhr.response && typeof xhr.response === 'object' ? xhr.response : {};
      if (xhr.status >= 200 && xhr.status < 300 && data.key) resolve(data);
      else reject(new Error(data.error || t('messages.uploadFailed')));
    });
    xhr.addEventListener('error', () => reject(new Error(t('messages.uploadFailed'))));
    xhr.addEventListener('abort', () => {
      const error = new Error('Aborted');
      error.name = 'AbortError';
      reject(error);
    });
    if (signal) {
      const onAbort = () => xhr.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      xhr.addEventListener('loadend', () => signal.removeEventListener('abort', onAbort));
    }
    xhr.send(blob);
  });
}

/* ------------------------------------------------------------------ */
/* Voice recorder                                                      */
/* ------------------------------------------------------------------ */

function recorderMime(kind) {
  const candidates = kind === 'video'
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  if (typeof MediaRecorder === 'undefined') return '';
  return candidates.find((type) => {
    try { return MediaRecorder.isTypeSupported(type); } catch { return false; }
  }) || '';
}

export class VoiceRecorder {
  constructor() {
    this.stream = null;
    this.recorder = null;
    this.chunks = [];
    this.context = null;
    this.analyser = null;
    this.samples = null;
    this.startedAt = 0;
    this.active = false;
  }

  async start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new CompressionError('unsupported');
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      if (error && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
        throw new CompressionError('denied');
      }
      throw new CompressionError('unsupported');
    }
    const mimeType = recorderMime('audio');
    if (!mimeType) {
      for (const track of stream.getTracks()) track.stop();
      throw new CompressionError('unsupported');
    }
    this.stream = stream;
    this.chunks = [];
    this.startedAt = performance.now();
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (AudioCtor) {
      try {
        this.context = new AudioCtor();
        await this.context.resume();
        const source = this.context.createMediaStreamSource(stream);
        this.analyser = this.context.createAnalyser();
        this.analyser.fftSize = 512;
        this.samples = new Uint8Array(this.analyser.fftSize);
        source.connect(this.analyser);
      } catch {
        this.context = null;
        this.analyser = null;
      }
    }
    this.recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64000 });
    this.recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) this.chunks.push(event.data);
    };
    this.recorder.start(250);
    this.active = true;
  }

  /** 0..1 RMS level for the live waveform, or 0 when unavailable. */
  level() {
    if (!this.analyser || !this.samples) return 0;
    this.analyser.getByteTimeDomainData(this.samples);
    let sum = 0;
    for (const value of this.samples) {
      const delta = (value - 128) / 128;
      sum += delta * delta;
    }
    return Math.min(1, Math.sqrt(sum / this.samples.length) * 3.2);
  }

  elapsed() {
    return this.active ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  async stop() {
    if (!this.recorder || !this.active) return null;
    const duration = Math.max(0.1, this.elapsed());
    this.active = false;
    const blob = await new Promise((resolve) => {
      this.recorder.addEventListener('stop', () => {
        resolve(new Blob(this.chunks, { type: this.recorder.mimeType || 'audio/webm' }));
      }, { once: true });
      try { this.recorder.stop(); } catch { resolve(null); }
    });
    this.cleanup();
    if (!blob || !blob.size) return null;
    const mimeBase = String(this.recorder?.mimeType || blob.type || 'audio/webm').split(';')[0];
    const ext = mimeBase.includes('mp4') ? 'm4a' : 'webm';
    return { blob, duration, ext, type: mimeBase, name: `voice-${Date.now()}.${ext}` };
  }

  cancel() {
    this.active = false;
    if (this.recorder && this.recorder.state !== 'inactive') {
      try { this.recorder.stop(); } catch { /* ignore */ }
    }
    this.cleanup();
  }

  cleanup() {
    if (this.context && this.context.state !== 'closed') this.context.close().catch(() => {});
    this.context = null;
    this.analyser = null;
    this.samples = null;
    for (const track of this.stream ? this.stream.getTracks() : []) track.stop();
    this.stream = null;
  }
}

/* ------------------------------------------------------------------ */
/* Video-note recorder                                                 */
/* ------------------------------------------------------------------ */

export class VideoRecorder {
  constructor() {
    this.stream = null;
    this.recorder = null;
    this.chunks = [];
    this.startedAt = 0;
    this.active = false;
    this.facing = 'user';
    this.mimeType = '';
  }

  async start(videoEl) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new CompressionError('unsupported');
    }
    this.mimeType = recorderMime('video');
    if (!this.mimeType) throw new CompressionError('unsupported');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: this.facing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (error) {
      if (error && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
        throw new CompressionError('denied');
      }
      throw new CompressionError('unsupported');
    }
    this.stream = stream;
    if (videoEl) {
      videoEl.srcObject = stream;
      videoEl.muted = true;
      videoEl.playsInline = true;
      await videoEl.play().catch(() => {});
    }
  }

  async flip(videoEl) {
    if (this.active) return;
    this.facing = this.facing === 'user' ? 'environment' : 'user';
    this.release();
    await this.start(videoEl);
  }

  startRecording() {
    if (!this.stream) return;
    this.chunks = [];
    this.startedAt = performance.now();
    this.recorder = new MediaRecorder(this.stream, {
      mimeType: this.mimeType,
      videoBitsPerSecond: 1_200_000,
      audioBitsPerSecond: 64000,
    });
    this.recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) this.chunks.push(event.data);
    };
    this.recorder.start(500);
    this.active = true;
  }

  elapsed() {
    return this.active ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  async stop() {
    if (!this.recorder || !this.active) return null;
    const duration = Math.max(0.1, this.elapsed());
    this.active = false;
    const blob = await new Promise((resolve) => {
      this.recorder.addEventListener('stop', () => {
        resolve(new Blob(this.chunks, { type: this.recorder.mimeType || 'video/webm' }));
      }, { once: true });
      try { this.recorder.stop(); } catch { resolve(null); }
    });
    this.release();
    if (!blob || !blob.size) return null;
    const mimeBase = String(this.mimeType || blob.type || 'video/webm').split(';')[0];
    const ext = mimeBase.includes('mp4') ? 'mp4' : 'webm';
    return { blob, duration, ext, type: mimeBase, name: `video-note-${Date.now()}.${ext}` };
  }

  cancel() {
    this.active = false;
    if (this.recorder && this.recorder.state !== 'inactive') {
      try { this.recorder.stop(); } catch { /* ignore */ }
    }
    this.release();
  }

  release() {
    for (const track of this.stream ? this.stream.getTracks() : []) track.stop();
    this.stream = null;
  }
}

/* ------------------------------------------------------------------ */
/* Playback widgets                                                    */
/* ------------------------------------------------------------------ */

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function pseudoWave(seed, count = 34) {
  let value = 0;
  for (let i = 0; i < String(seed).length; i += 1) value = (value * 31 + String(seed).charCodeAt(i)) >>> 0;
  const bars = [];
  for (let i = 0; i < count; i += 1) {
    value = (value * 1664525 + 1013904223) >>> 0;
    bars.push(0.22 + (value % 100) / 140);
  }
  return bars;
}

/** Inline audio / voice player with seek, duration and speed control. */
export function audioPlayer(attachment) {
  const voice = attachment.kind === 'voice';
  const box = el('div', { class: `msg-audio${voice ? ' voice' : ''}` });
  const audio = el('audio', { preload: 'metadata', src: attachment.url });
  const bars = el('div', { class: 'audio-bars', 'aria-hidden': 'true' });
  const levels = pseudoWave(attachment.url || attachment.name || 'audio');
  for (const level of levels) {
    bars.appendChild(el('span', { class: 'audio-bar', style: { '--h': `${Math.round(level * 100)}%` } }));
  }
  const play = el('button', { class: 'audio-play', type: 'button', 'aria-label': t('messages.play') }, icon('play', 'sm'));
  const seek = el('input', {
    class: 'audio-seek', type: 'range', min: '0', max: '1000', value: '0',
    'aria-label': t('messages.seek'),
  });
  const time = el('span', { class: 'audio-time', text: formatDuration(attachment.duration || 0) });
  const speed = el('button', { class: 'audio-speed', type: 'button', text: '1x', title: t('messages.speed') });
  const download = el('a', {
    class: 'audio-download', href: attachment.url, download: attachment.name || '',
    title: t('messages.download'), 'aria-label': t('messages.download'),
  }, icon('download', 'sm'));

  const paint = () => {
    const duration = Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : (attachment.duration || 0);
    if (duration) time.textContent = formatDuration(audio.currentTime) + ' / ' + formatDuration(duration);
    const ratio = duration ? audio.currentTime / duration : 0;
    seek.value = String(Math.round(ratio * 1000));
    bars.style.setProperty('--progress', `${Math.round(ratio * 100)}%`);
    play.replaceChildren(icon(audio.paused ? 'play' : 'pause', 'sm'));
  };

  play.addEventListener('click', async () => {
    if (audio.paused) {
      try { await audio.play(); } catch { /* autoplay blocked */ }
    } else {
      audio.pause();
    }
    paint();
  });
  audio.addEventListener('play', paint);
  audio.addEventListener('pause', paint);
  audio.addEventListener('timeupdate', paint);
  audio.addEventListener('loadedmetadata', paint);
  audio.addEventListener('ended', () => { audio.currentTime = 0; paint(); });
  seek.addEventListener('input', () => {
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    if (duration) audio.currentTime = (Number(seek.value) / 1000) * duration;
  });
  const speeds = [1, 1.5, 2];
  speed.addEventListener('click', () => {
    const next = speeds[(speeds.indexOf(audio.playbackRate) + 1) % speeds.length];
    audio.playbackRate = next;
    speed.textContent = `${next}x`;
  });
  box.append(play, bars, seek, time, speed, download);
  queueMicrotask(paint);
  return box;
}

/** Inline video with aspect-ratio aware sizing. */
export function videoPlayer(attachment, { note = false } = {}) {
  const box = el('div', { class: `msg-video${note ? ' note' : ''}` });
  const video = el('video', {
    src: attachment.url,
    controls: true,
    playsInline: true,
    preload: 'metadata',
    'aria-label': kindLabel(attachment.kind),
  });
  if (attachment.width && attachment.height) {
    video.style.aspectRatio = `${attachment.width} / ${attachment.height}`;
  }
  if (attachment.thumb) video.poster = attachment.thumb;
  box.appendChild(video);
  return box;
}

/** Image thumbnail. The caller supplies the click-to-enlarge handler. */
export function imageThumb(attachment, onOpen) {
  const button = el('button', {
    class: 'msg-image', type: 'button',
    title: t('messages.open'), 'aria-label': t('messages.open'),
    onClick: () => onOpen?.(attachment),
  });
  const image = el('img', {
    src: attachment.url,
    alt: attachment.name || t('messages.photo'),
    loading: 'lazy',
    decoding: 'async',
  });
  if (attachment.width && attachment.height) {
    image.width = attachment.width;
    image.height = attachment.height;
  }
  button.appendChild(image);
  return button;
}

/** Document card: type is known from the stored MIME, not from a download. */
export function fileCard(attachment) {
  const name = attachment.name || t('messages.file');
  return el('a', {
    class: 'msg-file',
    href: attachment.url,
    download: attachment.name || '',
    target: '_blank',
    rel: 'noopener',
    title: t('messages.download'),
  },
    el('span', { class: 'msg-file-icon' }, icon('file', 'sm')),
    el('span', { class: 'msg-file-body' },
      el('span', { class: 'msg-file-name', text: name }),
      el('span', { class: 'msg-file-meta', text: `${kindLabel(attachment.kind)} · ${formatBytes(attachment.size)}` }),
    ),
    el('span', { class: 'msg-file-download' }, icon('download', 'sm')),
  );
}