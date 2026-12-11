/**
 * Shared, runtime-agnostic helpers for Post DNA and Pixel Weather.
 *
 * Both the Node dev server (../server) and the Cloudflare Pages Function
 * (../functions/api) import these so a post's derived metadata is identical on
 * either backend. Nothing here reads or writes storage.
 */

/** The Pixel Weather moods. '' (empty) always means "None" and is the default. */
export const WEATHER_MOODS = Object.freeze([
  'sunny', 'rainy', 'cloudy', 'foggy', 'snowy',
  'stormy', 'windy', 'night', 'sunset', 'clear',
]);

const WEATHER_SET = new Set(WEATHER_MOODS);

/** Normalize any client value to a known mood, or '' for none/invalid. */
export function sanitizeWeather(value) {
  const key = String(value == null ? '' : value).trim().toLowerCase();
  return WEATHER_SET.has(key) ? key : '';
}

/**
 * A short, stable visual serial for a post. It is derived from the post's own
 * id and creation time but is not reversible to either, so the panel can show a
 * unique identifier without leaking the internal row id. Pure and synchronous,
 * so it runs identically on Node and Workers.
 */
export function postSerial(id, createdAt) {
  const seed = `twenty:${Number(id) || 0}:${Number(createdAt) || 0}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let g = h >>> 0;
  g = Math.imul(g ^ (g >>> 15), 0x2c1b3c6d) >>> 0;
  g = Math.imul(g ^ (g >>> 12), 0x297a2d39) >>> 0;
  g = (g ^ (g >>> 15)) >>> 0;
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  let n = g;
  for (let i = 0; i < 6; i += 1) {
    out += alphabet[n % 32];
    n = Math.floor(n / 32);
  }
  return `PX-${out}`;
}

/** Clip bounds are always at most 45s and never negative. */
export const MAX_CLIP_SECONDS = 45;

/** Clamp a numeric clip start/end pair into a safe, ordered range. */
export function normalizeClip(startValue, endValue, sourceDuration) {
  const max = Number(sourceDuration) > 0 ? Number(sourceDuration) : null;
  let start = Number(startValue);
  if (!Number.isFinite(start) || start < 0) start = 0;
  if (max !== null && start > max) start = Math.max(0, max - 1);
  let end = Number(endValue);
  if (!Number.isFinite(end) || end <= 0) end = null;
  if (end !== null) {
    if (end <= start) end = null;
    else if (end - start > MAX_CLIP_SECONDS) end = start + MAX_CLIP_SECONDS;
    if (max !== null && end > max) end = max;
  }
  return { start: Math.round(start * 1000) / 1000, end: end === null ? null : Math.round(end * 1000) / 1000 };
}
