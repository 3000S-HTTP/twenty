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
export const STATION_FULL_MESSAGE = 'The Station is full. It can hold up to 100 MB of media; remove something first.';
export const STATION_VIDEO_TOO_LARGE_MESSAGE = 'That video is too large. Please choose a file under 25 MB.';
export const UPLOAD_TOO_LARGE_MESSAGE = 'That upload is too large for the server. Please choose a smaller file.';
export const UPLOAD_STORAGE_FAILED_MESSAGE = 'The upload could not be stored right now. Please try again.';

/** Structured API error codes shared by the Station upload endpoints. */
export const STATION_ERROR_CODES = {
  VIDEO_TOO_LARGE: 'VIDEO_TOO_LARGE',
  STATION_STORAGE_FULL: 'STATION_STORAGE_FULL',
  UNSUPPORTED_VIDEO: 'UNSUPPORTED_VIDEO',
  UPLOAD_TOO_LARGE: 'UPLOAD_TOO_LARGE',
  UPLOAD_STORAGE_FAILED: 'UPLOAD_STORAGE_FAILED',
};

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
