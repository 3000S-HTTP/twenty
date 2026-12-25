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

/* ------------------------------------------------------------------ */
/* One sound source at a time                                          */
/* ------------------------------------------------------------------ */
/*
 * Inline chat players (audio clips, voice notes and videos) never sound over
 * the floating music player, the Station or a post video. They coordinate
 * through the same window event the other players already use. This module
 * stays independent of the music player (media.js is also loaded by the music
 * editor for audio compression).
 */
const inlineSounds = new Set();

function registerInlineSound(node) {
  inlineSounds.add(node);
  node.addEventListener('play', () => {
    for (const other of [...inlineSounds]) {
      if (other === node) continue;
      if (!other.isConnected) { inlineSounds.delete(other); continue; }
      if (!other.paused) {
        try { other.pause(); } catch { /* ignore */ }
      }
    }
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('twenty:sound-claimed', { detail: { source: 'inline-media' } }));
      } catch { /* ignore */ }
    }
  });
  return node;
}

if (typeof window !== 'undefined') {
  window.addEventListener('twenty:sound-claimed', (event) => {
    const source = event && event.detail ? event.detail.source : null;
    if (!source || source === 'inline-media') return;
    for (const node of [...inlineSounds]) {
      if (!node.isConnected) { inlineSounds.delete(node); continue; }
      if (!node.paused) {
        try { node.pause(); } catch { /* ignore */ }
      }
    }
  });
}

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

/** Report whether this browser can reliably re-encode a video in-page.
 *  Compression needs MediaRecorder, canvas capture and an audio graph that
 *  routes the source audio into the recording without playing it aloud. */
export function videoCompressionSupport() {
  if (typeof MediaRecorder === 'undefined') return { supported: false, reason: 'mediarecorder', mime: '' };
  if (typeof HTMLCanvasElement === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    return { supported: false, reason: 'canvas', mime: '' };
  }
  const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
  if (!AC || typeof AC.prototype.createMediaElementSource !== 'function' || typeof AC.prototype.createMediaStreamDestination !== 'function') {
    return { supported: false, reason: 'audio', mime: '' };
  }
  const mime = pickVideoMime();
  if (!mime) return { supported: false, reason: 'codec', mime: '' };
  return { supported: true, reason: '', mime };
}

/** Convenience boolean for callers that only need a yes/no answer. */
export function canCompressVideo() {
  return videoCompressionSupport().supported;
}

/**
 * Re-encode a video through a canvas + MediaRecorder. The original file is
 * only read, never modified. Aspect ratio is preserved, the output is capped
 * to a balanced 720p frame (short side <= 720, long side <= 1280; smaller
 * inputs are not upscaled), and the source audio tracks are carried over.
 *
 * MediaRecorder records in real time, so the clip plays silently once while
 * being captured. `onProgress` receives `{ phase, ratio, elapsed, duration,
 * bytes }`; `signal` cancels the run and releases every resource.
 */
export async function compressVideo(file, {
  maxBytes = MAX_ATTACHMENT_BYTES,
  maxLongSide = 1280,
  maxShortSide = 720,
  fps = 30,
  onProgress,
  signal,
} = {}) {
  throwIfAborted(signal);
  const support = videoCompressionSupport();
  if (!support.supported) throw new CompressionError('unsupported', support.reason);
  const mimeType = support.mime;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url;
  video.playsInline = true;
  // Audio is routed through a MediaElementSource into the recorder only, so
  // the element itself never plays aloud while compression runs.
  video.muted = false;
  video.preload = 'auto';
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  let stream = null;
  let recorder = null;
  let raf = 0;
  let abortListener = null;
  let audioContext = null;
  let audioSource = null;

  const cleanup = () => {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (signal && abortListener) {
      try { signal.removeEventListener('abort', abortListener); } catch { /* ignore */ }
      abortListener = null;
    }
    try { video.pause(); } catch { /* ignore */ }
    try { video.removeAttribute('src'); video.load(); } catch { /* ignore */ }
    if (stream) {
      for (const track of stream.getTracks()) { try { track.stop(); } catch { /* ignore */ } }
    }
    if (audioSource) {
      try { audioSource.disconnect(); } catch { /* ignore */ }
      audioSource = null;
    }
    if (audioContext) {
      const ctx = audioContext;
      audioContext = null;
      try { if (ctx.state !== 'closed') ctx.close().catch(() => {}); } catch { /* ignore */ }
    }
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* ignore */ }
    }
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  };

  try {
    await new Promise((resolve, reject) => {
      let done = false;
      const finish = (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        video.removeEventListener('loadedmetadata', onMeta);
        video.removeEventListener('error', onErr);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (error) reject(error); else resolve();
      };
      const onMeta = () => finish(null);
      const onErr = () => finish(new CompressionError('unsupported', 'decode'));
      const onAbort = () => finish(abortError());
      const timer = setTimeout(() => finish(new CompressionError('unsupported', 'metadata')), 15000);
      if (signal) {
        if (signal.aborted) { finish(abortError()); return; }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      video.addEventListener('loadedmetadata', onMeta, { once: true });
      video.addEventListener('error', onErr, { once: true });
      try { video.load(); } catch { finish(new CompressionError('unsupported', 'load')); }
    });
    throwIfAborted(signal);

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const srcW = Number(video.videoWidth) || 0;
    const srcH = Number(video.videoHeight) || 0;
    if (!duration || !srcW || !srcH) throw new CompressionError('unsupported', 'dimensions');

    const scale = Math.min(1, maxLongSide / Math.max(srcW, srcH), maxShortSide / Math.min(srcW, srcH));
    const width = Math.max(2, Math.floor((srcW * scale) / 2) * 2);
    const height = Math.max(2, Math.floor((srcH * scale) / 2) * 2);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new CompressionError('unsupported', 'canvas');

    stream = canvas.captureStream(fps);
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) throw new CompressionError('unsupported', 'audio');
    audioContext = new AudioCtor();
    try {
      await audioContext.resume();
    } catch {
      throw new CompressionError('unsupported', 'audio');
    }
    throwIfAborted(signal);
    audioSource = audioContext.createMediaElementSource(video);
    const destination = audioContext.createMediaStreamDestination();
    audioSource.connect(destination);
    const audioTracks = destination.stream.getAudioTracks();
    for (const track of audioTracks) stream.addTrack(track);

    const audioBits = 96_000;
    const budgetBits = Math.floor((maxBytes * 8 * 0.9) / Math.max(0.5, duration)) - (audioTracks.length ? audioBits : 0);
    const videoBitsPerSecond = Math.max(200_000, Math.min(1_500_000, budgetBits));
    const recorderOptions = { mimeType, videoBitsPerSecond };
    if (audioTracks.length) recorderOptions.audioBitsPerSecond = audioBits;
    recorder = new MediaRecorder(stream, recorderOptions);

    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    let stopReason = '';
    let resolveOutcome = null;
    let rejectOutcome = null;
    const outcome = new Promise((resolve, reject) => {
      resolveOutcome = resolve;
      rejectOutcome = reject;
    });
    const stopWith = (reason, error) => {
      if (settled) return;
      settled = true;
      stopReason = reason;
      if (recorder.state !== 'inactive') {
        try { recorder.stop(); } catch { /* ignore */ }
      }
      if (error) rejectOutcome(error); else resolveOutcome();
    };
    let recorderStarted = false;
    const recorderStopped = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => {
        if (!settled) {
          settled = true;
          stopReason = 'error';
          rejectOutcome(new CompressionError('failed'));
        }
        reject(new CompressionError('failed'));
      };
    });
    recorderStopped.catch(() => {});
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) {
        chunks.push(event.data);
        totalBytes += event.data.size;
        if (totalBytes > maxBytes && !settled) {
          stopWith('too-large', new CompressionError('too-large', String(totalBytes)));
        }
      }
    };

    let lastProgressAt = 0;
    const reportProgress = (force = false) => {
      if (!onProgress) return;
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      if (!force && now - lastProgressAt < 120) return;
      lastProgressAt = now;
      onProgress({
        phase: 'compress',
        ratio: Math.min(0.99, Math.max(0, (Number(video.currentTime) || 0) / duration)),
        elapsed: Number(video.currentTime) || 0,
        duration,
        bytes: totalBytes,
      });
    };
    const draw = () => {
      if (settled) return;
      try { context.drawImage(video, 0, 0, width, height); } catch { /* frame not ready */ }
      reportProgress();
      if (!video.ended) raf = requestAnimationFrame(draw);
    };
    const onAbort = () => stopWith('abort', abortError());
    if (signal) {
      if (signal.aborted) stopWith('abort', abortError());
      else {
        abortListener = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }
    const onEnded = () => { if (!settled) stopWith('done'); };
    const onVideoError = () => { if (!settled) stopWith('error', new CompressionError('failed')); };
    video.addEventListener('ended', onEnded, { once: true });
    video.addEventListener('error', onVideoError, { once: true });
    const timeout = setTimeout(() => {
      if (!settled) stopWith('error', new CompressionError('failed'));
    }, Math.max(15000, (duration + 15) * 1000));

    try {
      if (!settled) {
        // Prime the audio graph and decoder, then rewind to the first frame so
        // the recording starts from the very beginning of the clip.
        await video.play();
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (settled) {
          // aborted while priming
        } else {
          video.pause();
          try { video.currentTime = 0; } catch { /* ignore */ }
          await new Promise((resolve) => {
            let done = false;
            const finishSeek = () => { if (done) return; done = true; clearTimeout(t); resolve(); };
            const t = setTimeout(finishSeek, 700);
            video.addEventListener('seeked', finishSeek, { once: true });
          });
        }
      }
      if (!settled) {
        recorderStarted = true;
        recorder.start(500);
        await video.play();
        draw();
      }
      await outcome;
    } finally {
      clearTimeout(timeout);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('error', onVideoError);
      if (abortListener && signal) {
        try { signal.removeEventListener('abort', abortListener); } catch { /* ignore */ }
        abortListener = null;
      }
    }
    if (recorderStarted) {
      try { await recorderStopped; } catch { /* error already surfaced above */ }
    }
    if (stopReason === 'abort') throw abortError();
    if (stopReason === 'too-large') throw new CompressionError('too-large', String(totalBytes));
    if (stopReason === 'error') throw new CompressionError('failed');
    const blob = new Blob(chunks, { type: mimeType.split(';')[0] });
    if (!blob.size) throw new CompressionError('failed');
    if (blob.size > maxBytes) throw new CompressionError('too-large', String(blob.size));
    onProgress?.({ phase: 'compress', ratio: 1, elapsed: duration, duration, bytes: blob.size });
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
      mime: mimeType,
      hasAudio: audioTracks.length > 0,
    };
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    if (error instanceof CompressionError) throw error;
    throw new CompressionError('failed');
  } finally {
    cleanup();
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

/**
 * Video-note recorder.
 *
 * The camera preview mirrors the front camera like a selfie view, and the
 * recording is composed through a canvas so the saved file carries the same
 * mirrored orientation (the rear camera stays unmirrored). Composing through
 * the canvas also lets the user flip cameras mid-recording: only the camera
 * track is replaced, while the recorder keeps writing one continuous file and
 * the elapsed time is untouched. Browsers without canvas capture fall back to
 * recording the camera stream directly and keep the flip button disabled
 * while recording, so the result is still one playable video.
 */
export class VideoRecorder {
  constructor() {
    this.videoEl = null;
    this.cameraStream = null;
    this.videoTrack = null;
    this.audioTrack = null;
    this.recordStream = null;
    this.recorder = null;
    this.canvas = null;
    this.context = null;
    this.canvasStream = null;
    this.drawTimer = 0;
    this.chunks = [];
    this.startedAt = 0;
    this.active = false;
    this.facing = 'user';
    this.mimeType = '';
    this.cancelled = false;
  }

  get mirrored() {
    return this.facing === 'user';
  }

  /** Mid-recording switching needs the canvas pipeline; direct camera
   *  recording cannot swap tracks without breaking the file. */
  get canSwitchDuringRecording() {
    return !this.active || !!this.canvasStream;
  }

  async acquire(facing, withAudio) {
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: withAudio ? { echoCancellation: true, noiseSuppression: true } : false,
    });
  }

  async start(videoEl) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new CompressionError('unsupported');
    }
    this.mimeType = recorderMime('video');
    if (!this.mimeType) throw new CompressionError('unsupported');
    this.cancelled = false;
    if (this.videoEl) this.release();
    if (videoEl) this.videoEl = videoEl;
    let stream;
    try {
      stream = await this.acquire(this.facing, true);
    } catch (error) {
      if (error && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
        throw new CompressionError('denied');
      }
      throw new CompressionError('unsupported');
    }
    if (this.cancelled) {
      for (const track of stream.getTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      throw new CompressionError('cancelled');
    }
    this.adopt(stream, this.facing, true);
    await this.preview();
  }

  /** Point the preview element at the current camera and mirror it only for
   *  the front camera, so preview and recording agree. */
  adopt(stream, facing, tookAudio) {
    const video = stream.getVideoTracks()[0] || null;
    const audio = tookAudio ? (stream.getAudioTracks()[0] || null) : null;
    for (const track of stream.getTracks()) {
      if (track !== video && track !== audio) {
        try { track.stop(); } catch { /* ignore */ }
      }
    }
    if (audio) this.audioTrack = audio;
    this.videoTrack = video;
    this.facing = facing;
    const tracks = [];
    if (video) tracks.push(video);
    if (this.audioTrack) tracks.push(this.audioTrack);
    this.cameraStream = tracks.length ? new MediaStream(tracks) : stream;
    if (this.videoEl) {
      this.videoEl.srcObject = this.cameraStream;
      this.videoEl.muted = true;
      this.videoEl.playsInline = true;
      this.videoEl.classList.toggle('is-mirrored', facing === 'user');
    }
  }

  async preview() {
    if (!this.videoEl) return;
    try { await this.videoEl.play(); } catch { /* autoplay can be blocked */ }
  }

  async flip(videoEl) {
    if (videoEl) this.videoEl = videoEl;
    const next = this.facing === 'user' ? 'environment' : 'user';
    const withAudio = !this.audioTrack;
    // Phones cannot keep two cameras open, so release the old lens before
    // asking for the other one. The canvas keeps the recording alive.
    if (this.videoTrack) {
      try { this.videoTrack.stop(); } catch { /* ignore */ }
      this.videoTrack = null;
    }
    let stream = null;
    try {
      stream = await this.acquire(next, withAudio);
    } catch (error) {
      // Put the previous camera back so a failed flip never leaves a dark
      // recorder. The captured footage so far is untouched.
      if (this.cancelled) throw new CompressionError('cancelled');
      let restored = null;
      try { restored = await this.acquire(this.facing, withAudio); } catch { /* ignore */ }
      if (restored) {
        this.adopt(restored, this.facing, withAudio);
        await this.preview();
      }
      throw error;
    }
    if (this.cancelled) {
      for (const track of stream.getTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      throw new CompressionError('cancelled');
    }
    this.adopt(stream, next, withAudio);
    await this.preview();
  }

  startRecording() {
    if (!this.videoTrack || !this.videoEl) return;
    this.chunks = [];
    this.startedAt = performance.now();
    const canvas = document.createElement('canvas');
    canvas.width = this.videoEl.videoWidth || 1280;
    canvas.height = this.videoEl.videoHeight || 720;
    const context = canvas.getContext('2d');
    const captured = !!(context && typeof canvas.captureStream === 'function');
    let stream = this.cameraStream;
    if (captured) {
      this.canvas = canvas;
      this.context = context;
      // Paint a first frame immediately; some browsers emit no frame from a
      // canvas stream until its bitmap has changed at least once.
      context.fillStyle = '#000';
      context.fillRect(0, 0, canvas.width, canvas.height);
      this.canvasStream = canvas.captureStream(30);
      stream = new MediaStream();
      const video = this.canvasStream.getVideoTracks()[0];
      if (video) stream.addTrack(video);
      if (this.audioTrack) stream.addTrack(this.audioTrack);
      this.drawFrame();
      this.drawTimer = setInterval(() => this.drawFrame(), 33);
    } else {
      this.canvas = null;
      this.context = null;
      this.canvasStream = null;
    }
    this.recordStream = stream;
    this.recorder = new MediaRecorder(stream, {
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

  /** Paint the current camera frame into the canvas, mirrored for the front
   *  camera. Cover-fit keeps the aspect ratio when the other lens reports a
   *  different frame size mid-recording. A timer drives the draws instead of
   *  requestAnimationFrame so recording keeps advancing when the tab is in the
   *  background. */
  drawFrame() {
    if (!this.canvas || !this.context) return;
    const video = this.videoEl;
    const width = this.canvas.width;
    const height = this.canvas.height;
    if (video && video.readyState >= 2 && video.videoWidth && video.videoHeight) {
      const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
      const drawWidth = video.videoWidth * scale;
      const drawHeight = video.videoHeight * scale;
      const x = (width - drawWidth) / 2;
      const y = (height - drawHeight) / 2;
      try {
        this.context.save();
        if (this.mirrored) {
          this.context.translate(width, 0);
          this.context.scale(-1, 1);
        }
        this.context.drawImage(video, x, y, drawWidth, drawHeight);
        this.context.restore();
      } catch {
        // A frame can briefly be unavailable right after a camera flip; the
        // next tick picks it up.
      }
    }
  }

  stopDrawing() {
    if (this.drawTimer) {
      clearInterval(this.drawTimer);
      this.drawTimer = 0;
    }
    if (this.canvasStream) {
      for (const track of this.canvasStream.getVideoTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
    }
  }

  elapsed() {
    return this.active ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  async stop() {
    if (!this.recorder || !this.active) return null;
    const duration = Math.max(0.1, this.elapsed());
    const mime = this.recorder.mimeType || this.mimeType;
    this.active = false;
    const blob = await new Promise((resolve) => {
      this.recorder.addEventListener('stop', () => {
        resolve(new Blob(this.chunks, { type: mime || 'video/webm' }));
      }, { once: true });
      try { this.recorder.stop(); } catch { resolve(null); }
    });
    this.stopDrawing();
    this.release();
    if (!blob || !blob.size) return null;
    const mimeBase = String(mime || blob.type || 'video/webm').split(';')[0];
    const ext = mimeBase.includes('mp4') ? 'mp4' : 'webm';
    return { blob, duration, ext, type: mimeBase, name: `video-note-${Date.now()}.${ext}` };
  }

  cancel() {
    this.cancelled = true;
    this.active = false;
    this.stopDrawing();
    if (this.recorder && this.recorder.state !== 'inactive') {
      try { this.recorder.stop(); } catch { /* ignore */ }
    }
    this.release();
  }

  release() {
    this.stopDrawing();
    const tracks = new Set();
    for (const stream of [this.cameraStream, this.recordStream, this.canvasStream]) {
      if (!stream) continue;
      for (const track of stream.getTracks()) tracks.add(track);
    }
    if (this.videoTrack) tracks.add(this.videoTrack);
    if (this.audioTrack) tracks.add(this.audioTrack);
    for (const track of tracks) {
      try { track.stop(); } catch { /* ignore */ }
    }
    if (this.videoEl && this.videoEl.srcObject) this.videoEl.srcObject = null;
    this.cameraStream = null;
    this.recordStream = null;
    this.canvasStream = null;
    this.videoTrack = null;
    this.audioTrack = null;
    this.recorder = null;
    this.canvas = null;
    this.context = null;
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

/** Drag / keyboard seeking that works in both LTR and RTL layouts. */
function bindSeek(track, getDuration, onSeek) {
  const setFromClientX = (clientX) => {
    const duration = getDuration();
    if (!duration) return;
    const rect = track.getBoundingClientRect();
    if (!rect.width) return;
    const rtl = getComputedStyle(track).direction === 'rtl';
    let ratio = (clientX - rect.left) / rect.width;
    if (rtl) ratio = 1 - ratio;
    onSeek(Math.max(0, Math.min(1, ratio)) * duration);
  };
  let dragging = false;
  track.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    dragging = true;
    try { track.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    setFromClientX(event.clientX);
  });
  track.addEventListener('pointermove', (event) => {
    if (dragging) setFromClientX(event.clientX);
  });
  const end = (event) => {
    dragging = false;
    try { track.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
  };
  track.addEventListener('pointerup', end);
  track.addEventListener('pointercancel', end);
  track.addEventListener('keydown', (event) => {
    const duration = getDuration();
    if (!duration) return;
    const step = event.shiftKey ? 10 : 5;
    const current = Number(track.getAttribute('aria-valuenow')) || 0;
    let next = current;
    if (event.key === 'ArrowRight') next = current + step;
    else if (event.key === 'ArrowLeft') next = current - step;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = duration;
    else return;
    event.preventDefault();
    onSeek(Math.max(0, Math.min(duration, next)));
  });
}

/**
 * Inline audio player. Regular audio clips keep the compact row; voice notes
 * get their own pixel-art card: square play key, block waveform that fills as
 * it plays, and a pixel seek track.
 */
export function audioPlayer(attachment) {
  if (attachment.kind === 'voice') return voicePlayer(attachment);
  const box = el('div', { class: 'msg-audio' });
  const audio = registerInlineSound(el('audio', { preload: 'metadata', src: attachment.url }));
  const play = el('button', { class: 'audio-play', type: 'button', 'aria-label': t('messages.play') }, icon('play', 'sm'));
  const time = el('span', { class: 'audio-time', dir: 'ltr', text: `0:00 / ${formatDuration(attachment.duration || 0)}` });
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
  const speeds = [1, 1.5, 2];
  speed.addEventListener('click', () => {
    const next = speeds[(speeds.indexOf(audio.playbackRate) + 1) % speeds.length];
    audio.playbackRate = next;
    speed.textContent = `${next}x`;
  });
  box.append(play, time, speed, download);
  queueMicrotask(paint);
  return box;
}

/** Pixel-art card used only for voice messages. */
function voicePlayer(attachment) {
  const box = el('div', { class: 'voice-msg' });
  const audio = registerInlineSound(el('audio', { preload: 'metadata', src: attachment.url }));
  const levelCount = 30;
  const levels = pseudoWave(attachment.url || attachment.name || 'voice', levelCount);
  const wave = el('div', {
    class: 'voice-wave', role: 'slider', tabindex: '0',
    'aria-label': t('messages.seek'), 'aria-valuemin': '0', 'aria-valuemax': '0', 'aria-valuenow': '0',
  });
  const blocks = levels.map((level, index) => {
    const bar = el('span', { class: 'voice-bar', style: { '--h': `${Math.round(level * 100)}%` } });
    bar.dataset.index = String(index);
    wave.appendChild(bar);
    return bar;
  });
  const play = el('button', {
    class: 'voice-play', type: 'button', 'aria-label': t('messages.play'),
  }, icon('play', 'sm'));
  const time = el('span', { class: 'voice-time', text: '0:00' });
  const total = el('span', { class: 'voice-total', text: formatDuration(attachment.duration || 0) });
  const speed = el('button', { class: 'voice-speed', type: 'button', text: '1x', title: t('messages.speed') });
  const download = el('a', {
    class: 'voice-dl', href: attachment.url, download: attachment.name || '',
    title: t('messages.download'), 'aria-label': t('messages.download'),
  }, icon('download', 'sm'));
  const track = el('div', { class: 'voice-track', 'aria-hidden': 'true' }, el('span', { class: 'voice-fill' }));

  const durationOf = () => (Number.isFinite(audio.duration) && audio.duration > 0
    ? audio.duration
    : (attachment.duration || 0));
  const paint = () => {
    const duration = durationOf();
    const ratio = duration ? Math.min(1, audio.currentTime / duration) : 0;
    time.textContent = formatDuration(audio.currentTime);
    if (duration) total.textContent = formatDuration(duration);
    wave.setAttribute('aria-valuemax', String(Math.round(duration)));
    wave.setAttribute('aria-valuenow', String(Math.round(audio.currentTime)));
    wave.style.setProperty('--p', `${ratio * 100}%`);
    track.firstChild.style.width = `${ratio * 100}%`;
    const cursor = ratio * levelCount;
    blocks.forEach((bar, index) => bar.classList.toggle('is-played', index < cursor));
    play.replaceChildren(icon(audio.paused ? 'play' : 'pause', 'sm'));
    play.setAttribute('aria-label', t(audio.paused ? 'messages.play' : 'messages.pause'));
    box.classList.toggle('is-playing', !audio.paused);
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
  bindSeek(wave, durationOf, (seconds) => { audio.currentTime = seconds; paint(); });
  const speeds = [1, 1.5, 2];
  speed.addEventListener('click', () => {
    const next = speeds[(speeds.indexOf(audio.playbackRate) + 1) % speeds.length];
    audio.playbackRate = next;
    speed.textContent = `${next}x`;
  });

  box.appendChild(el('div', { class: 'voice-inner' },
    play,
    el('div', { class: 'voice-body' },
      el('div', { class: 'voice-top' }, wave, el('span', { class: 'voice-mic', 'aria-hidden': 'true' }, icon('mic', 'sm'))),
      track,
      el('div', { class: 'voice-meta' }, time, total, speed, download),
    ),
  ));
  queueMicrotask(paint);
  return box;
}

/**
 * Video player. Regular clips keep native controls; video messages get the
 * dedicated 1:1 pixel frame with custom play, seek and fullscreen controls.
 * The source file is never scaled or cropped on disk — only the frame crops it.
 */
export function videoPlayer(attachment, { note = false } = {}) {
  if (note) return videoNote(attachment);
  const box = el('div', { class: 'msg-video' });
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
  registerInlineSound(video);
  box.appendChild(video);
  return box;
}

/** Dedicated square video-note frame with pixel chrome. */
function videoNote(attachment) {
  const box = el('div', { class: 'video-note' });
  const frame = el('div', { class: 'vn-frame' });
  const video = el('video', {
    class: 'vn-video', src: attachment.url, playsInline: true, preload: 'metadata',
    'aria-label': kindLabel(attachment.kind),
  });
  if (attachment.thumb) video.poster = attachment.thumb;
  registerInlineSound(video);
  const mark = el('span', { class: 'vn-mark', 'aria-hidden': 'true' }, icon('camera', 'sm'));
  const fullBtn = el('button', {
    class: 'vn-full', type: 'button', 'aria-label': t('messages.fullscreen'), title: t('messages.fullscreen'),
  }, icon('fullscreen', 'sm'));
  const playBtn = el('button', {
    class: 'vn-play', type: 'button', 'aria-label': t('messages.play'),
  }, icon('play', 'sm'));
  const track = el('div', {
    class: 'vn-track', role: 'slider', tabindex: '0',
    'aria-label': t('messages.seek'), 'aria-valuemin': '0', 'aria-valuemax': '0', 'aria-valuenow': '0',
  }, el('span', { class: 'vn-fill' }));
  const time = el('span', { class: 'vn-time', text: formatDuration(attachment.duration || 0) });

  const durationOf = () => (Number.isFinite(video.duration) && video.duration > 0
    ? video.duration
    : (attachment.duration || 0));
  const paint = () => {
    const duration = durationOf();
    const ratio = duration ? Math.min(1, video.currentTime / duration) : 0;
    track.firstChild.style.width = `${ratio * 100}%`;
    track.setAttribute('aria-valuemax', String(Math.round(duration)));
    track.setAttribute('aria-valuenow', String(Math.round(video.currentTime)));
    time.textContent = formatDuration(video.currentTime || attachment.duration || 0);
    box.classList.toggle('is-playing', !video.paused);
    playBtn.replaceChildren(icon(video.paused ? 'play' : 'pause', 'sm'));
    playBtn.setAttribute('aria-label', t(video.paused ? 'messages.play' : 'messages.pause'));
  };

  const toggle = async () => {
    if (video.paused) {
      try { await video.play(); } catch { /* autoplay blocked */ }
    } else {
      video.pause();
    }
    paint();
  };
  playBtn.addEventListener('click', (event) => { event.stopPropagation(); toggle(); });
  video.addEventListener('click', toggle);
  video.addEventListener('play', paint);
  video.addEventListener('pause', paint);
  video.addEventListener('timeupdate', paint);
  video.addEventListener('loadedmetadata', paint);
  video.addEventListener('ended', () => { video.currentTime = 0; paint(); });
  bindSeek(track, durationOf, (seconds) => { video.currentTime = seconds; paint(); });
  fullBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    const target = video;
    if (typeof target.requestFullscreen === 'function') {
      target.requestFullscreen().catch(() => {});
    } else if (typeof target.webkitEnterFullscreen === 'function') {
      target.webkitEnterFullscreen();
    }
  });

  frame.append(video, el('div', { class: 'vn-top' }, mark, fullBtn), playBtn,
    el('div', { class: 'vn-bottom' }, track, time));
  box.appendChild(frame);
  queueMicrotask(paint);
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