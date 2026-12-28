/** Thin fetch wrapper around the twenty API. */

import { localizeError } from './i18n.js';

export class ApiError extends Error {
  constructor(message, status, code = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request(method, path, body, options = {}) {
  const init = { method, credentials: 'same-origin', headers: {} };
  if (options.signal) init.signal = options.signal;
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    if (options.signal && options.signal.aborted) {
      const abort = new ApiError('Upload cancelled.', 0);
      abort.name = 'AbortError';
      throw abort;
    }
    throw new ApiError(localizeError('You appear to be offline.'), 0);
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    throw new ApiError(localizeError(data.error || 'Something went wrong.', data.code), response.status, data.code || '');
  }
  return data;
}

const qs = (params) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

/** Upload with real progress events (fetch cannot report upload progress). */
function uploadWithProgress(path, form, onProgress, options = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(options.method || 'POST', path);
    xhr.withCredentials = true;
    if (Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) xhr.timeout = options.timeoutMs;
    if (options.headers) {
      for (const [name, value] of Object.entries(options.headers)) {
        if (value !== undefined && value !== null) {
          try { xhr.setRequestHeader(name, String(value)); } catch { /* ignore */ }
        }
      }
    }
    let settled = false;
    const succeed = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const failWith = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const failure = (message, status = 0, code = '') => new ApiError(localizeError(message, code), status, code);
    const abortError = () => {
      const error = new ApiError('Upload cancelled.', 0);
      error.name = 'AbortError';
      return error;
    };
    const signal = options.signal;
    if (signal && signal.aborted) {
      failWith(abortError());
      return;
    }
    let uploadFinished = false;
    const markUploadFinished = () => {
      if (uploadFinished || settled) return;
      uploadFinished = true;
      if (typeof options.onProcessing === 'function') options.onProcessing();
      else if (onProgress) onProgress(1);
    };
    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable || !onProgress) return;
      const ratio = event.loaded / event.total;
      if (ratio >= 1) {
        markUploadFinished();
        return;
      }
      onProgress(ratio);
    });
    xhr.upload.addEventListener('load', markUploadFinished);
    xhr.addEventListener('load', () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) succeed(data);
      else {
        const fallback = xhr.status === 413
          ? { error: 'That upload is too large for the server. Please choose a smaller file.', code: 'UPLOAD_TOO_LARGE' }
          : { error: 'Something went wrong.', code: '' };
        failWith(failure(data.error || fallback.error, xhr.status, data.code || fallback.code));
      }
    });
    xhr.addEventListener('error', () => failWith(failure('You appear to be offline.')));
    xhr.addEventListener('timeout', () => failWith(failure('The upload timed out. Please try again.', 0, 'UPLOAD_TIMEOUT')));
    xhr.addEventListener('abort', () => failWith(abortError()));
    if (signal) {
      const onAbort = () => {
        try { xhr.abort(); } catch { /* ignore */ }
        failWith(abortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      xhr.addEventListener('loadend', () => signal.removeEventListener('abort', onAbort));
    }
    try {
      xhr.send(form);
    } catch (error) {
      failWith(failure(error?.message || 'Something went wrong.'));
    }
  });
}

/* ---- Resumable (chunked) Station uploads ----------------------------- */

const STATION_PART_BYTES = 1024 * 1024;
const STATION_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
const STATION_AUDIO_MAX_BYTES = 5_000_000;
const STATION_POSTER_MAX_BYTES = 1_800_000;
const STATION_PART_RETRIES = 3;
const STATION_COMPLETE_RETRIES = 2;
const STATION_RETRY_BASE_MS = 500;
const STATION_PART_TIMEOUT_MS = 180000;
const STATION_VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'qt', 'webm']);
const STATION_AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'ogg', 'wav', 'webm', 'aac']);
/** Resumable sessions kept in memory so the UI Retry button resumes from the
 *  last good chunk instead of starting over (the server still owns the parts). */
const activeStationSessions = new Map();

function stationAbortError() {
  const error = new ApiError('Upload cancelled.', 0);
  error.name = 'AbortError';
  return error;
}

function throwIfStationAborted(signal) {
  if (signal && signal.aborted) throw stationAbortError();
}

function stationSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(stationAbortError()); return; }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(stationAbortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function stationError(message, status = 0, code = '') {
  return new ApiError(localizeError(message, code), status, code);
}

function isRetryableStationError(error) {
  if (!error || error.name === 'AbortError') return false;
  const status = Number(error.status) || 0;
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

async function stationFileFingerprint(file) {
  try {
    const edge = 4096;
    const head = new Uint8Array(await file.slice(0, edge).arrayBuffer());
    const tail = file.size > edge
      ? new Uint8Array(await file.slice(Math.max(0, file.size - edge)).arrayBuffer())
      : new Uint8Array(0);
    let hash = 2166136261;
    for (const bytes of [head, tail]) {
      for (let i = 0; i < bytes.length; i += 1) {
        hash ^= bytes[i];
        hash = Math.imul(hash, 16777619);
      }
    }
    return `${(hash >>> 0).toString(16)}:${head.length + tail.length}`;
  } catch {
    return '';
  }
}

async function sniffStationVideo(file) {
  try {
    const bytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    for (let i = 0; i + 4 <= Math.min(bytes.length, 32); i += 1) {
      if (bytes[i] === 0x66 && bytes[i + 1] === 0x74 && bytes[i + 2] === 0x79 && bytes[i + 3] === 0x70) return 'mp4';
    }
    if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
    return '';
  } catch {
    return null;
  }
}

async function sniffStationAudio(file) {
  try {
    const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (bytes.length < 12) return '';
    const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
    if (ascii(0, 3) === 'ID3') return 'mp3';
    if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
      return (bytes[1] & 0xf6) === 0xf0 ? 'aac' : 'mp3';
    }
    if (ascii(4, 8) === 'ftyp') return 'm4a';
    if (ascii(0, 4) === 'OggS') return 'ogg';
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
    return '';
  } catch {
    return null;
  }
}

function stationBlobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(stationError('Please choose a JPG, PNG, GIF or WEBP image.', 400, 'UPLOAD_INVALID'));
    reader.onabort = () => reject(stationAbortError());
    reader.readAsDataURL(blob);
  });
}

function normalizeStationSession(data) {
  const partSize = Number(data && data.partSize) || STATION_PART_BYTES;
  const size = Number(data && data.size) || 0;
  const partCount = Number(data && data.partCount) || (size > 0 ? Math.ceil(size / partSize) : 0);
  const received = new Set();
  if (data && Array.isArray(data.received)) {
    for (const value of data.received) {
      const part = Number(value);
      if (Number.isInteger(part) && part >= 0 && part < partCount) received.add(part);
    }
  }
  return {
    uploadId: String((data && data.uploadId) || ''),
    kind: String((data && data.kind) || ''),
    filename: String((data && data.filename) || ''),
    size,
    partSize,
    partCount,
    status: String((data && data.status) || 'uploading'),
    received,
    expiresAt: Number(data && data.expiresAt) || 0,
  };
}

function stationPartLength(session, part) {
  return part === session.partCount - 1 ? session.size - part * session.partSize : session.partSize;
}

/** Cheap checks (type, magic bytes, size, quota, poster) before any media
 *  bytes are sent to the server. Codec checks already ran while selecting a
 *  video (probeStationVideo / fileLooksLikeHevc). */
async function prepareStationUpload(form, options = {}) {
  const videoEntry = form.get('video');
  const audioEntry = form.get('audio');
  const videoFile = videoEntry && typeof videoEntry !== 'string' ? videoEntry : null;
  const audioFile = audioEntry && typeof audioEntry !== 'string' ? audioEntry : null;
  if (videoFile && audioFile) throw stationError('Upload one video or one audio track at a time.', 400, 'UPLOAD_INVALID');
  const kindField = String(form.get('kind') || '').trim().toLowerCase();
  if (kindField && kindField !== 'video' && kindField !== 'audio') {
    throw stationError('Choose whether to upload a video or an audio track.', 400, 'UPLOAD_INVALID');
  }
  const kind = kindField || (videoFile ? 'video' : audioFile ? 'audio' : '');
  const file = kind === 'video' ? videoFile : audioFile;
  if (!kind || !file) {
    throw stationError(kind === 'audio' ? 'Choose an audio file.' : 'Please choose a video or audio file.', 400, 'UPLOAD_INVALID');
  }
  if (!file.size) {
    throw stationError(
      kind === 'video'
        ? 'That video file could not be read. Please choose an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.'
        : 'Choose an audio file.',
      400,
      kind === 'video' ? 'UNSUPPORTED_VIDEO' : 'UPLOAD_INVALID',
    );
  }
  const filename = String(file.name || (kind === 'video' ? 'video.mp4' : 'audio.mp3')).replace(/\u0000/g, '').trim().slice(0, 255);
  const ext = filename.includes('.') ? filename.split('.').pop().toLowerCase() : '';
  const rawMime = String(file.type || '').split(';')[0].trim().toLowerCase();
  const genericMime = !rawMime || rawMime === 'application/octet-stream';
  if (kind === 'video') {
    const containerMessage = 'Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.';
    if (!STATION_VIDEO_EXTENSIONS.has(ext)) throw stationError(containerMessage, 400, 'UNSUPPORTED_VIDEO');
    if (!genericMime && !rawMime.startsWith('video/')) throw stationError(containerMessage, 400, 'UNSUPPORTED_VIDEO');
    if (file.size > STATION_VIDEO_MAX_BYTES) {
      throw stationError('That video is too large. Please choose a file under 25 MB.', 413, 'VIDEO_TOO_LARGE');
    }
    const container = await sniffStationVideo(file);
    if (container === '') throw stationError(containerMessage, 400, 'UNSUPPORTED_VIDEO');
  } else {
    const audioMessage = 'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.';
    if (!STATION_AUDIO_EXTENSIONS.has(ext)) throw stationError(audioMessage, 400, 'UPLOAD_INVALID');
    if (!genericMime && !rawMime.startsWith('audio/') && rawMime !== 'application/ogg') {
      throw stationError(audioMessage, 400, 'UPLOAD_INVALID');
    }
    if (file.size > STATION_AUDIO_MAX_BYTES) {
      throw stationError('That audio track is too large. Please pick one under 5 MB.', 413, 'AUDIO_TOO_LARGE');
    }
    const sniffed = await sniffStationAudio(file);
    if (sniffed === '') throw stationError(audioMessage, 400, 'UPLOAD_INVALID');
  }
  let poster = '';
  let posterBytes = 0;
  const posterEntry = form.get('poster') || form.get('cover');
  if (posterEntry && typeof posterEntry !== 'string' && posterEntry.size) {
    if (posterEntry.size > STATION_POSTER_MAX_BYTES) {
      throw stationError('That image is too large.', 413, 'UPLOAD_TOO_LARGE');
    }
    poster = await stationBlobToDataUrl(posterEntry);
    if (!/^data:image\//i.test(poster)) throw stationError('Please choose a JPG, PNG, GIF or WEBP image.', 400, 'UPLOAD_INVALID');
    posterBytes = posterEntry.size;
  }
  const remaining = Number(options.remainingBytes);
  if (Number.isFinite(remaining) && remaining >= 0 && file.size + posterBytes > remaining) {
    throw stationError('The Station is full. It can hold up to 100 MB of media; remove something first.', 413, 'STATION_STORAGE_FULL');
  }
  const fingerprint = await stationFileFingerprint(file);
  return {
    kind,
    file,
    filename,
    mime: file.type || '',
    poster,
    resumeKey: `${kind}|${filename}|${file.size}|${rawMime}|${fingerprint}`,
    metadata: buildStationCompleteBody(form, poster),
  };
}

function buildStationCompleteBody(form, poster) {
  const body = {};
  const title = form.get('title');
  const artist = form.get('artist');
  if (title !== null && title !== undefined) body.title = String(title).slice(0, 80);
  if (artist !== null && artist !== undefined) body.artist = String(artist).slice(0, 60);
  for (const field of ['duration', 'width', 'height']) {
    const raw = form.get(field);
    const value = Number(raw);
    if (raw !== null && raw !== '' && Number.isFinite(value) && value > 0) body[field] = value;
  }
  const playlist = form.get('addToPlaylist');
  if (playlist === 'false' || playlist === '0') body.addToPlaylist = false;
  if (poster) body.poster = poster;
  return body;
}

async function putStationPart(uploadId, part, blob, onPartProgress, options = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= STATION_PART_RETRIES; attempt += 1) {
    throwIfStationAborted(options.signal);
    try {
      await uploadWithProgress(
        `/api/creator/station/media/upload/${encodeURIComponent(uploadId)}/part/${part}`,
        blob,
        onPartProgress,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          signal: options.signal,
          timeoutMs: STATION_PART_TIMEOUT_MS,
        },
      );
      return;
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      lastError = error;
      if (!isRetryableStationError(error) || attempt === STATION_PART_RETRIES) throw error;
      await stationSleep(STATION_RETRY_BASE_MS * (2 ** attempt), options.signal);
    }
  }
  throw lastError;
}

async function completeStationUpload(uploadId, body, signal) {
  const path = `/api/creator/station/media/upload/${encodeURIComponent(uploadId)}/complete`;
  let lastError = null;
  for (let attempt = 0; attempt <= STATION_COMPLETE_RETRIES; attempt += 1) {
    throwIfStationAborted(signal);
    try {
      return await request('POST', path, body, signal ? { signal } : {});
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      lastError = error;
      if (!isRetryableStationError(error) || attempt === STATION_COMPLETE_RETRIES) throw error;
      await stationSleep(STATION_RETRY_BASE_MS * (2 ** attempt), signal);
    }
  }
  throw lastError;
}

async function cancelStationUploadQuietly(uploadId) {
  if (!uploadId) return;
  try {
    await request('DELETE', `/api/creator/station/media/upload/${encodeURIComponent(uploadId)}`);
  } catch {
    /* The session may already be gone or expired; nothing else to do. */
  }
}

async function uploadStationMediaChunked(form, onProgress, options = {}) {
  const signal = options.signal;
  let session = null;
  let resumeKey = '';
  const report = (ratio) => {
    if (typeof onProgress !== 'function') return;
    const value = Math.max(0, Math.min(1, Number(ratio) || 0));
    onProgress(value);
  };
  try {
    const prepared = await prepareStationUpload(form, options);
    throwIfStationAborted(signal);
    resumeKey = prepared.resumeKey;
    const requestOptions = signal ? { signal } : {};
    const statusPath = (uploadId) => `/api/creator/station/media/upload/${encodeURIComponent(uploadId)}`;
    const saved = activeStationSessions.get(resumeKey);
    if (saved && saved.uploadId) {
      try {
        const status = await request('GET', statusPath(saved.uploadId), undefined, requestOptions);
        const sameFile = status
          && status.uploadId === saved.uploadId
          && Number(status.size) === prepared.file.size
          && (status.kind || prepared.kind) === prepared.kind
          && String(status.filename || prepared.filename) === prepared.filename;
        if (sameFile) session = normalizeStationSession(status);
        else activeStationSessions.delete(resumeKey);
      } catch (error) {
        if (error && error.name === 'AbortError') throw error;
        if (error && (error.status === 404 || error.status === 410)) {
          activeStationSessions.delete(resumeKey);
        } else {
          throw error;
        }
      }
    }
    if (!session) {
      const created = await request('POST', '/api/creator/station/media/upload/init', {
        kind: prepared.kind,
        filename: prepared.filename,
        type: prepared.mime,
        size: prepared.file.size,
      }, requestOptions);
      session = normalizeStationSession(created);
      if (!session.uploadId) throw stationError('The upload could not be stored right now. Please try again.', 500, 'UPLOAD_STORAGE_FAILED');
      activeStationSessions.set(resumeKey, { uploadId: session.uploadId });
    }
    // Progress starts from the parts already stored (a resumed upload jumps
    // straight to the last good chunk).
    let completedBytes = 0;
    for (const part of session.received) {
      if (part >= 0 && part < session.partCount) completedBytes += stationPartLength(session, part);
    }
    if (session.size > 0) report(completedBytes / session.size);
    let lastCompleteError = null;
    for (let pass = 0; pass < 3; pass += 1) {
      if (session.status !== 'complete') {
        const missing = [];
        for (let part = 0; part < session.partCount; part += 1) {
          if (!session.received.has(part)) missing.push(part);
        }
        for (const part of missing) {
          throwIfStationAborted(signal);
          const length = stationPartLength(session, part);
          const start = part * session.partSize;
          const blob = prepared.file.slice(start, start + length);
          await putStationPart(session.uploadId, part, blob, (ratio) => {
            const loaded = completedBytes + length * Math.max(0, Math.min(1, Number(ratio) || 0));
            report(session.size > 0 ? loaded / session.size : 0);
          }, { signal });
          session.received.add(part);
          completedBytes += length;
          report(session.size > 0 ? completedBytes / session.size : 0);
        }
      }
      throwIfStationAborted(signal);
      if (typeof options.onProcessing === 'function') options.onProcessing();
      try {
        const result = await completeStationUpload(session.uploadId, prepared.metadata, signal);
        if (resumeKey) activeStationSessions.delete(resumeKey);
        report(1);
        return result;
      } catch (error) {
        if (error && error.name === 'AbortError') throw error;
        lastCompleteError = error;
        if (error && error.code === 'UPLOAD_INCOMPLETE' && pass < 2) {
          // The server says another part is missing; resync from status and
          // send only the parts it still needs.
          const fresh = await request('GET', statusPath(session.uploadId), undefined, requestOptions);
          const next = normalizeStationSession(fresh);
          if (next.uploadId) session = next;
          continue;
        }
        const status = Number(error && error.status) || 0;
        if (status === 400 || status === 404 || status === 410 || status === 413 || status === 422) {
          if (resumeKey) activeStationSessions.delete(resumeKey);
          await cancelStationUploadQuietly(session.uploadId);
        }
        throw error;
      }
    }
    throw lastCompleteError
      || stationError('The upload is incomplete. Retry to send the remaining parts.', 409, 'UPLOAD_INCOMPLETE');
  } catch (error) {
    if (error && error.name === 'AbortError') {
      if (resumeKey) activeStationSessions.delete(resumeKey);
      if (session && session.uploadId) await cancelStationUploadQuietly(session.uploadId);
    }
    throw error;
  }
}

export const api = {
  me: () => request('GET', '/api/auth/me'),
  accounts: () => request('GET', '/api/accounts'),
  switchAccount: (userId) => request('POST', '/api/accounts/switch', { userId }),
  removeAccount: (userId) => request('POST', '/api/accounts/remove', { userId }),
  signup: (data) => request('POST', '/api/auth/signup', data),
  login: (data) => request('POST', '/api/auth/login', data),
  logout: () => request('POST', '/api/auth/logout'),
  createRecoveryCode: ({ currentPassword }) => request('POST', '/api/auth/recovery-code', { currentPassword }),
  reset: ({ identifier, code, password }) => request('POST', '/api/auth/reset', { identifier, code, password }),
  changePassword: (data) => request('POST', '/api/auth/password', data),
  updateProfile: (form) => request('PATCH', '/api/me', form),
  setCreatorBadgeHidden: (hide) => request('PATCH', '/api/me/creator-badge', { hide: !!hide }),
  setPrivacy: (data) => request('PATCH', '/api/me/privacy', data),
  markReleaseSeen: (version) => request('POST', '/api/me/release-seen', { version }),
  checkUsername: (username) => request('GET', `/api/username/check${qs({ username })}`),
  changeUsername: (username) => request('PATCH', '/api/me/username', { username }),
  reorderProfile: (order) => request('POST', '/api/me/profile-order', { order }),
  createFavorite: (data) => request('POST', '/api/me/favorites', data),
  updateFavorite: (id, data) => request('PATCH', `/api/me/favorites/${id}`, data),
  deleteFavorite: (id) => request('DELETE', `/api/me/favorites/${id}`),
  reorderFavorites: (order) => request('POST', '/api/me/favorites/order', { order }),
  setFavoriteCover: (category, data) => request('PUT', `/api/me/favorite-covers/${category}`, data),
  deleteFavoriteCover: (category) => request('DELETE', `/api/me/favorite-covers/${category}`),
  setFavoriteItemCover: (id, data) => request('PUT', `/api/me/favorites/${id}/cover`, data),
  deleteFavoriteItemCover: (id) => request('DELETE', `/api/me/favorites/${id}/cover`),
  deleteAccount: (data) => request('DELETE', '/api/me', data),
  deactivateAccount: (password) => request('POST', '/api/me/deactivate', { password }),
  reactivateAccount: () => request('POST', '/api/me/reactivate'),
  requestExport: () => request('POST', '/api/me/exports'),
  exportStatus: (id) => request('GET', `/api/me/exports/${id}`),
  exportDownload: async (id) => {
    let response;
    try {
      response = await fetch(`/api/me/exports/${id}/download`, { credentials: 'same-origin' });
    } catch {
      throw new ApiError(localizeError('You appear to be offline.'), 0);
    }
    if (!response.ok) {
      let data = {};
      try { data = await response.json(); } catch { data = {}; }
      throw new ApiError(localizeError(data.error || 'Something went wrong.'), response.status);
    }
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition') || '';
    const match = /filename="([^"]+)"/.exec(disposition);
    return { blob, filename: match ? match[1] : 'twenty-export.zip' };
  },

  searchUsers: (q) => request('GET', `/api/users${qs({ q })}`),
  profile: (username) => request('GET', `/api/users/${encodeURIComponent(username)}`),
  addFriend: (username) => request('POST', `/api/users/${encodeURIComponent(username)}/friend`),
  removeFriend: (username) => request('DELETE', `/api/users/${encodeURIComponent(username)}/friend`),
  removeFriendById: (id) => request('DELETE', `/api/friends/${Number(id)}`),
  friends: (username) => request('GET', `/api/users/${encodeURIComponent(username)}/friends`),
  friendRequests: () => request('GET', '/api/friend-requests'),
  muteUser: (username, hours) => request('POST', `/api/users/${encodeURIComponent(username)}/mute`, hours ? { hours } : undefined),
  unmuteUser: (username) => request('DELETE', `/api/users/${encodeURIComponent(username)}/mute`),
  mutes: () => request('GET', '/api/mutes'),
  feedPrefs: () => request('GET', '/api/me/feed-prefs'),
  setFeedPrefs: (data) => request('PUT', '/api/me/feed-prefs', data),
  resetFeedPrefs: () => request('DELETE', '/api/me/feed-prefs'),
  trendingHashtags: (limit) => request('GET', `/api/hashtags/trending${qs({ limit })}`),
  searchHashtags: (query, limit) => request('GET', `/api/hashtags/search${qs({ q: query, limit })}`),
  hashtag: (tag, params) => request('GET', `/api/hashtags/${encodeURIComponent(tag)}${qs(params)}`),
  followHashtag: (tag) => request('POST', `/api/hashtags/${encodeURIComponent(tag)}/follow`),
  unfollowHashtag: (tag) => request('DELETE', `/api/hashtags/${encodeURIComponent(tag)}/follow`),
  hashtagFollows: () => request('GET', '/api/me/hashtag-follows'),
  notifications: (params) => request('GET', `/api/notifications${qs(params)}`),
  markNotificationsRead: (ids) => request('POST', '/api/notifications/read', Array.isArray(ids) ? { ids } : {}),
  markNotificationRead: (id) => request('POST', `/api/notifications/${Number(id)}/read`),
  markNotificationUnread: (id) => request('POST', `/api/notifications/${Number(id)}/unread`),
  dismissNotification: (id) => request('DELETE', `/api/notifications/${Number(id)}`),
  clearNotifications: () => request('DELETE', '/api/notifications'),
  notificationCategories: () => request('GET', '/api/me/notification-categories'),
  setNotificationCategories: (categories) => request('PUT', '/api/me/notification-categories', { categories }),
  pushKey: () => request('GET', '/api/push/key'),
  pushSubscribe: (subscription, lang) => request('POST', '/api/push/subscribe', {
    endpoint: subscription.endpoint,
    keys: subscription.keys,
    lang,
  }),
  pushUnsubscribe: (endpoint) => request('POST', '/api/push/unsubscribe', { endpoint }),
  pushTest: () => request('POST', '/api/push/test'),
  pushPreferences: () => request('GET', '/api/push/preferences'),
  setPushPreferences: (preferences) => request('PUT', '/api/push/preferences', { preferences }),

  lookupMedia: (hash) => request('GET', `/api/me/media/lookup${qs({ hash })}`),
  mediaHealth: () => request('GET', '/api/me/media/health'),
  storage: () => request('GET', '/api/me/storage'),

  health: () => request('GET', '/api/health'),
  myReports: () => request('GET', '/api/me/reports'),
  createReport: (data) => request('POST', '/api/reports', data),
  reports: (status) => request('GET', `/api/reports${qs({ status })}`),
  updateReport: (id, data) => request('PATCH', `/api/reports/${Number(id)}`, data),
  moderateReport: (id, data) => request('POST', `/api/reports/${Number(id)}/actions`, data),
  myModeration: () => request('GET', '/api/me/moderation'),
  appeals: () => request('GET', '/api/appeals'),
  createAppeal: (data) => request('POST', '/api/appeals', data),
  moderationAppeals: (status) => request('GET', `/api/moderation/appeals${qs({ status })}`),
  decideAppeal: (id, data) => request('POST', `/api/moderation/appeals/${Number(id)}/decision`, data),
  moderationHistory: (params) => request('GET', `/api/moderation/history${qs(params)}`),
  creatorDashboard: (range) => request('GET', `/api/creator/dashboard${qs({ range })}`),
  creatorContent: () => request('GET', '/api/creator/content'),
  station: () => request('GET', '/api/station'),
  creatorStation: () => request('GET', '/api/creator/station'),
  updateCreatorStation: (data) => request('PUT', '/api/creator/station', data),
  uploadStationMedia: (form, onProgress, options = {}) =>
    uploadStationMediaChunked(form, onProgress, options),
  deleteStationMedia: (id) => request('DELETE', `/api/creator/station/media/${Number(id)}`),
  creatorAnnouncements: () => request('GET', '/api/creator/announcements'),
  createAnnouncement: (data) => request('POST', '/api/creator/announcements', data),
  updateAnnouncement: (id, data) => request('PATCH', `/api/creator/announcements/${Number(id)}`, data),
  archiveAnnouncement: (id) => request('DELETE', `/api/creator/announcements/${Number(id)}`),
  announcements: () => request('GET', '/api/announcements'),
  appHealth: () => request('GET', '/api/app/health'),

  windowState: () => request('GET', '/api/window'),
  windowPhotos: (params) => request('GET', `/api/window/photos${qs(params)}`),
  windowPhoto: (id) => request('GET', `/api/window/photos/${Number(id)}`),
  createWindowPhoto: (form) => request('POST', '/api/window/photos', form),
  deleteWindowPhoto: (id) => request('DELETE', `/api/window/photos/${Number(id)}`),

  flowerState: () => request('GET', '/api/flower'),
  pickFlower: (species) => request('POST', '/api/flower', { species }),
  waterFlower: () => request('POST', '/api/flower/water'),
  setFlowerColor: (color) => request('PATCH', '/api/flower/color', { color }),
  moveFlowerToGarden: () => request('POST', '/api/flower/move'),
  setGardenVisibility: (visibility) => request('PUT', '/api/flower/garden/visibility', { visibility }),
  garden: (username) => request('GET', `/api/users/${encodeURIComponent(username)}/garden`),

  rollState: () => request('GET', '/api/roll'),
  createRollFrame: (form) => request('POST', '/api/roll/frames', form),
  deleteRollFrame: (id) => request('DELETE', `/api/roll/frames/${Number(id)}`),
  discardRoll: () => request('POST', '/api/roll/discard'),
  publishRoll: () => request('POST', '/api/roll/publish'),

  feed: ({ before, limit, mode, reposts, order, hashtag, postId } = {}) => request('GET', `/api/posts${qs({ before, limit, mode, reposts, order, hashtag, postId })}`),
  postReposters: (id, params) => request('GET', `/api/posts/${id}/reposters${qs(params)}`),
  post: (id) => request('GET', `/api/posts/${id}`),
  createPost: (form) => request('POST', '/api/posts', form),
  createPostWithProgress: (form, onProgress, options = {}) =>
    uploadWithProgress('/api/posts', form, onProgress, { method: 'POST', signal: options.signal }),
  updateProfileWithProgress: (form, onProgress, options = {}) =>
    uploadWithProgress('/api/me', form, onProgress, { method: 'PATCH', signal: options.signal }),
  createNote: (caption, previewDisabled, meta) => request('POST', '/api/posts', { caption, previewDisabled: !!previewDisabled, ...(meta || {}) }),
  createArticle: (article, meta) => request('POST', '/api/posts', { article, ...(meta || {}) }),
  createPollPost: (poll, meta) => request('POST', '/api/posts', { poll, ...(meta || {}) }),
  editPost: (id, data) => request('PATCH', `/api/posts/${id}`, data),
  deletePost: (id) => request('DELETE', `/api/posts/${id}`),
  setPostVisibility: (id, hidden) => request('PATCH', `/api/posts/${id}/visibility`, { hidden: !!hidden }),
  hiddenPosts: () => request('GET', '/api/me/hidden-posts'),
  collaborators: (id) => request('GET', `/api/posts/${id}/collaborators`),
  addCollaborators: (id, usernames) => request('POST', `/api/posts/${id}/collaborators`, { usernames }),
  respondCollaboration: (id, accept) => request('POST', `/api/posts/${id}/collaborators/respond`, { accept: !!accept }),
  removeCollaborator: (id, username) => request('DELETE', `/api/posts/${id}/collaborators/${encodeURIComponent(username)}`),
  pinHome: (id) => request('POST', `/api/posts/${id}/pin-home`),
  unpinHome: (id) => request('DELETE', `/api/posts/${id}/pin-home`),
  uploadSong: (form) => request('POST', '/api/songs', form),
  deleteSong: (id) => request('DELETE', `/api/songs/${id}`),
  like: (id) => request('POST', `/api/posts/${id}/like`),
  recordView: (id) => request('POST', `/api/posts/${id}/view`),
  insights: (id) => request('GET', `/api/posts/${id}/insights`),
  postLikes: (id, params) => request('GET', `/api/posts/${id}/likes${qs(params)}`),
  getPresence: () => request('GET', '/api/me/presence'),
  setPresence: (data) => request('PUT', '/api/me/presence', data),
  getIdCard: () => request('GET', '/api/me/id-card'),
  updateIdCard: (data) => request('PATCH', '/api/me/id-card', data),
  userIdCard: (username) => request('GET', `/api/users/${encodeURIComponent(username)}/id-card`),
  searchLocations: (q) => request('GET', `/api/locations/search${qs({ q })}`),
  sessions: () => request('GET', '/api/me/sessions'),
  revokeSession: (id) => request('DELETE', `/api/me/sessions/${encodeURIComponent(id)}`),
  revokeOtherSessions: () => request('DELETE', '/api/me/sessions/revoke-others'),
  repost: (id, note) => request('POST', `/api/posts/${id}/repost`, { note }),
  unrepost: (id) => request('DELETE', `/api/posts/${id}/repost`),
  setComments: (id, enabled) => request('PATCH', `/api/posts/${id}/comments`, { enabled }),
  comments: (id) => request('GET', `/api/posts/${id}/comments`),
  addComment: (id, body, parentId) => request('POST', `/api/posts/${id}/comments`, parentId ? { body, parentId } : { body }),
  likeComment: (id, liked, reaction) => request('POST', `/api/comments/${id}/like`, reaction ? { liked, reaction } : { liked }),
  commentReactions: (id, params) => request('GET', `/api/comments/${id}/reactions${qs(params)}`),
  pinComment: (id, pinned) => request('POST', `/api/comments/${id}/pin`, { pinned }),
  deleteComment: (id) => request('DELETE', `/api/comments/${id}`),

  conversations: () => request('GET', '/api/conversations'),
  sync: () => request('GET', '/api/sync'),
  openConversation: (username) => request('POST', '/api/conversations', { username }),
  openSelfChat: () => request('POST', '/api/conversations/self'),
  deleteConversation: (id) => request('DELETE', `/api/conversations/${id}`),
  messages: (id, params) => request('GET', `/api/conversations/${id}/messages${qs(params)}`),
  sendMessage: (id, payload) => request('POST', `/api/conversations/${id}/messages`, payload),
  reactMessage: (id, reaction) => request('POST', `/api/messages/${id}/reaction`, { reaction }),
  pinMessage: (convId, messageId) => request('POST', `/api/conversations/${convId}/pin`, { messageId }),
  unpinMessage: (id) => request('DELETE', `/api/messages/${id}/pin`),
  typing: (id, typing) => request('POST', `/api/conversations/${id}/typing`, { typing }),
  editMessage: (id, body) => request('PATCH', `/api/messages/${id}`, { body }),
  deleteMessage: (id) => request('DELETE', `/api/messages/${id}`),
  deleteMessages: (ids) => request('POST', '/api/messages/delete', { ids }),
  markRead: (id) => request('POST', `/api/conversations/${id}/read`),
  muteConversation: (id) => request('POST', `/api/conversations/${id}/mute`),
  unmuteConversation: (id) => request('DELETE', `/api/conversations/${id}/mute`),
  pinChat: (id) => request('POST', `/api/conversations/${id}/pin-chat`),
  unpinChat: (id) => request('DELETE', `/api/conversations/${id}/pin-chat`),
  searchMessages: (id, q) => request('GET', `/api/conversations/${id}/search${qs({ q })}`),
  conversationMedia: (id, kind) => request('GET', `/api/conversations/${id}/media${qs({ kind })}`),
  savedMessages: () => request('GET', '/api/saved'),
  saveMessage: (messageId) => request('POST', '/api/saved', { messageId }),
  deleteSaved: (id) => request('DELETE', `/api/saved/${id}`),
  poll: (id) => request('GET', `/api/polls/${id}`),
  votePoll: (id, optionIds) => request('POST', `/api/polls/${id}/vote`, { optionIds }),
  closePoll: (id) => request('POST', `/api/polls/${id}/close`),
  resolveMentions: (names) => request('GET', `/api/mentions${qs({ names: names.join(',') })}`),
  linkPreview: (url) => request('GET', `/api/link-preview${qs({ url })}`),
};
