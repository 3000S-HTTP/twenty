/**
 * Pure Station timing helpers shared by the Node and Cloudflare backends and
 * mirrored in the browser player.
 *
 * The Station is not a live stream: every viewer computes the same position
 * from the creator's fixed `startedAt` timestamp, the server clock and the
 * ordered video durations. No per-viewer playback state is stored.
 */

/**
 * Station media limits and mixed-playlist helpers shared by both backends.
 * Uploaded Station videos are capped at 25 MiB (separate from the 15 MB Video
 * Post limit), audio tracks keep the 5 MB song ceiling, and the creator's
 * Station library as a whole is capped at 100 MiB (media bytes + poster/cover
 * bytes). The multipart request ceiling leaves room for the largest video plus
 * a poster and multipart framing.
 */
export const MAX_STATION_VIDEO_BYTES = 25 * 1024 * 1024;
export const MAX_STATION_AUDIO_BYTES = 5_000_000;
export const MAX_STATION_MEDIA_BYTES = 100 * 1024 * 1024;
export const MAX_STATION_UPLOAD_BYTES = 36 * 1024 * 1024;
/** Resumable Station uploads send one raw binary chunk per request. */
export const STATION_UPLOAD_PART_BYTES = 1024 * 1024;
export const STATION_UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
/** Complete carries optional poster/cover as base64 plus small metadata. */
export const MAX_STATION_COMPLETE_BYTES = 3 * 1024 * 1024;
export const STATION_FULL_MESSAGE = 'The Station is full. It can hold up to 100 MB of media; remove something first.';
export const STATION_VIDEO_TOO_LARGE_MESSAGE = 'That video is too large. Please choose a file under 25 MB.';
export const STATION_AUDIO_TOO_LARGE_MESSAGE = 'That audio track is too large. Please pick one under 5 MB.';
export const UPLOAD_TOO_LARGE_MESSAGE = 'That upload is too large for the server. Please choose a smaller file.';
export const UPLOAD_STORAGE_FAILED_MESSAGE = 'The upload could not be stored right now. Please try again.';
export const STATION_UPLOAD_INVALID_MESSAGE = 'That upload is not valid. Check the file type and size and try again.';
export const STATION_UPLOAD_PART_INVALID_MESSAGE = 'That upload part is invalid. Please retry the upload.';
export const STATION_UPLOAD_PART_TOO_LARGE_MESSAGE = 'That upload part is larger than the 1 MB limit.';
export const STATION_UPLOAD_INCOMPLETE_MESSAGE = 'The upload is incomplete. Retry to send the remaining parts.';
export const STATION_UPLOAD_SIZE_MISMATCH_MESSAGE = 'The uploaded file size does not match the declared size. Please upload it again.';
export const STATION_UPLOAD_EXPIRED_MESSAGE = 'This upload has expired. Please start the upload again.';

/** Structured API error codes shared by the Station upload endpoints. */
export const STATION_ERROR_CODES = {
  VIDEO_TOO_LARGE: 'VIDEO_TOO_LARGE',
  AUDIO_TOO_LARGE: 'AUDIO_TOO_LARGE',
  STATION_STORAGE_FULL: 'STATION_STORAGE_FULL',
  UNSUPPORTED_VIDEO: 'UNSUPPORTED_VIDEO',
  UPLOAD_TOO_LARGE: 'UPLOAD_TOO_LARGE',
  UPLOAD_STORAGE_FAILED: 'UPLOAD_STORAGE_FAILED',
  UPLOAD_INVALID: 'UPLOAD_INVALID',
  UPLOAD_PART_INVALID: 'UPLOAD_PART_INVALID',
  UPLOAD_PART_TOO_LARGE: 'UPLOAD_PART_TOO_LARGE',
  UPLOAD_INCOMPLETE: 'UPLOAD_INCOMPLETE',
  UPLOAD_SIZE_MISMATCH: 'UPLOAD_SIZE_MISMATCH',
  UPLOAD_EXPIRED: 'UPLOAD_EXPIRED',
};

/** Browser declaration rules for a resumable Station upload. */
export const STATION_VIDEO_EXTENSIONS = ['mp4', 'mov', 'qt', 'webm'];
export const STATION_AUDIO_EXTENSIONS = ['mp3', 'm4a', 'ogg', 'wav', 'webm', 'aac'];
/** Station posters are decoded from the completion JSON, so keep them small
 *  enough for one D1 uploads row on both backends. */
export const MAX_STATION_POSTER_BYTES = 1_800_000;

/** Validate the cheap client declaration before any bytes are sent. */
export function validateStationUploadDeclaration(input = {}) {
  const kind = String(input.kind || '').toLowerCase();
  const filename = String(input.filename ?? '').replace(/\u0000/g, '').trim();
  const rawMime = String(input.type || input.mime || '').trim().toLowerCase();
  const size = Number(input.size);
  if (kind !== 'video' && kind !== 'audio') return { error: 'invalid' };
  if (!filename || filename.length > 255 || /[\\/]/.test(filename)) return { error: 'invalid' };
  const ext = filename.includes('.') ? filename.split('.').pop().toLowerCase() : '';
  const allowed = kind === 'video' ? STATION_VIDEO_EXTENSIONS : STATION_AUDIO_EXTENSIONS;
  if (!allowed.includes(ext)) return { error: 'container', kind };
  const mime = rawMime.split(';')[0].trim();
  const generic = !mime || mime === 'application/octet-stream';
  if (!generic && kind === 'video' && !mime.startsWith('video/')) return { error: 'container', kind };
  if (!generic && kind === 'audio' && !mime.startsWith('audio/') && mime !== 'application/ogg') return { error: 'container', kind };
  if (!Number.isFinite(size) || !Number.isInteger(size) || size <= 0) return { error: 'size' };
  if (kind === 'video' && size > MAX_STATION_VIDEO_BYTES) return { error: 'too_large', kind };
  if (kind === 'audio' && size > MAX_STATION_AUDIO_BYTES) return { error: 'too_large', kind };
  return { kind, filename, ext, mime: rawMime, size };
}

/** Map a rejected declaration to the HTTP error both backends throw. */
export function stationUploadDeclarationError(result) {
  if (!result || !result.error) return null;
  if (result.error === 'too_large') {
    return result.kind === 'video'
      ? { status: 413, message: STATION_VIDEO_TOO_LARGE_MESSAGE, code: STATION_ERROR_CODES.VIDEO_TOO_LARGE }
      : { status: 413, message: STATION_AUDIO_TOO_LARGE_MESSAGE, code: STATION_ERROR_CODES.AUDIO_TOO_LARGE };
  }
  if (result.error === 'container') {
    return result.kind === 'video'
      ? {
          status: 400,
          message: 'Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.',
          code: STATION_ERROR_CODES.UNSUPPORTED_VIDEO,
        }
      : {
          status: 400,
          message: 'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.',
          code: STATION_ERROR_CODES.UPLOAD_INVALID,
        };
  }
  return { status: 400, message: STATION_UPLOAD_INVALID_MESSAGE, code: STATION_ERROR_CODES.UPLOAD_INVALID };
}

/** Part count for an upload of `size` bytes split into `partSize` chunks. */
export function stationUploadPartCount(size, partSize = STATION_UPLOAD_PART_BYTES) {
  const total = Number(size);
  const chunk = Number(partSize);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(chunk) || chunk <= 0) return 0;
  return Math.ceil(total / chunk);
}

/** Exact byte length expected for 0-based `part`, or -1 when out of range. */
export function stationUploadExpectedPartLength(size, part, partSize = STATION_UPLOAD_PART_BYTES) {
  const total = Number(size);
  const chunk = Number(partSize);
  const index = Number(part);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(chunk) || chunk <= 0) return -1;
  if (!Number.isInteger(index) || index < 0) return -1;
  const count = Math.ceil(total / chunk);
  if (index >= count) return -1;
  return index === count - 1 ? total - index * chunk : chunk;
}

/**
 * Decode an optional poster/cover supplied with a completion request. Accepts
 * a `data:image/...;base64,...` URL or plain base64. Returns `{ empty: true }`,
 * `{ error: 'too_large' | 'invalid' }`, or `{ bytes, mime, size }`.
 */
export function decodeStationPoster(value, maxBytes = MAX_STATION_POSTER_BYTES) {
  if (value === undefined || value === null || value === '') return { empty: true };
  if (typeof value !== 'string') return { error: 'invalid' };
  const text = value.trim();
  if (!text) return { empty: true };
  let mime = '';
  let payload = text;
  if (/^data:/i.test(text)) {
    const comma = text.indexOf(',');
    if (comma < 0) return { error: 'invalid' };
    const header = text.slice(5, comma).trim().toLowerCase();
    if (!header.endsWith(';base64')) return { error: 'invalid' };
    mime = header.slice(0, -';base64'.length).trim();
    if (!mime.startsWith('image/')) return { error: 'invalid' };
    payload = text.slice(comma + 1);
  }
  payload = payload.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!payload || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload) || payload.length % 4 === 1) return { error: 'invalid' };
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  const size = Math.floor((payload.length * 3) / 4) - padding;
  if (size <= 0) return { error: 'invalid' };
  if (Number.isFinite(maxBytes) && size > maxBytes) return { error: 'too_large', size };
  try {
    const padded = payload.length % 4 === 0 ? payload : payload + '='.repeat(4 - (payload.length % 4));
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return { bytes, mime, size: bytes.byteLength };
  } catch {
    return { error: 'invalid' };
  }
}

/** Parse one mixed-playlist reference into `{ source: 'post'|'media', id }`.
 *  Accepts a post id (number or digit string), `post:12`, `media:5`, or an
 *  object like `{ source, id }`, `{ postId }`, `{ mediaId }` or `{ kind, id }`.
 *  Returns null for anything malformed. */
export function parseStationItemRef(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return { source: 'post', id: value };
  }
  if (typeof value === 'string') {
    const text = value.trim();
    const match = /^(post|media):(\d+)$/i.exec(text);
    if (match) {
      const id = Number(match[2]);
      return Number.isInteger(id) && id > 0 ? { source: match[1].toLowerCase(), id } : null;
    }
    if (/^\d+$/.test(text)) {
      const id = Number(text);
      return Number.isInteger(id) && id > 0 ? { source: 'post', id } : null;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    let source = typeof value.source === 'string' ? value.source.toLowerCase() : '';
    if (!source) {
      if (value.postId !== undefined) source = 'post';
      else if (value.mediaId !== undefined) source = 'media';
      else if (value.kind === 'post' || value.kind === 'media') source = value.kind;
    }
    const rawId = source === 'media'
      ? (value.mediaId !== undefined ? value.mediaId : value.id)
      : (value.postId !== undefined ? value.postId : value.id);
    const id = Number(rawId);
    if ((source !== 'post' && source !== 'media') || !Number.isInteger(id) || id <= 0) return null;
    return { source, id };
  }
  return null;
}

/** Stable key for one playlist entry. */
export function stationItemKey(source, id) {
  return `${source}:${Number(id)}`;
}

/** Sum the positive, finite durations (seconds) of a video list. */
export function stationTotalDuration(durations) {
  let total = 0;
  for (const value of durations || []) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

/**
 * Compute where the loop is at a given server time.
 *
 * @param {object} input
 * @param {number} input.serverTime epoch ms
 * @param {number|null|undefined} input.startedAt epoch ms
 * @param {number[]} input.durations seconds, in Station order
 * @returns {{position:number,totalDuration:number,index:number,offset:number,elapsedMs:number}}
 *   `position` and `offset` are seconds; `index` is -1 for an empty/invalid Station.
 */
export function stationPosition({ serverTime, startedAt, durations } = {}) {
  const list = Array.isArray(durations) ? durations.map((value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }) : [];
  const totalDuration = stationTotalDuration(list);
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
  // Recompute cursor for the chosen index (skips zero-duration entries cleanly).
  cursor = 0;
  for (let i = 0; i < index; i += 1) cursor += list[i];
  const offset = Math.min(Math.max(position - cursor, 0), list[index]);
  return {
    position,
    totalDuration,
    index,
    offset,
    elapsedMs,
  };
}
