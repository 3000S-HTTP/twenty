/**
 * Shared, runtime-agnostic constants and pure helpers for .twenty 10.0.0.
 *
 * Both backends (Node `server/api.js` and Cloudflare `functions/api/[[path]].js`)
 * import this module so validation, privacy thresholds and browser/device
 * parsing cannot drift apart. Nothing here touches a database, reads the
 * network or trusts a client-supplied identity.
 */

/* Online status privacy ---------------------------------------------- */
/* Someone is "online" while their last authenticated activity is within this
 * window. Activity writes are throttled so ordinary requests stay read-heavy. */
export const ONLINE_WINDOW_MS = 5 * 60 * 1000;
export const ACTIVITY_TOUCH_MS = 60 * 1000;

/* Digital ID card ---------------------------------------------------- */
export const MAX_ID_CARD_TAGLINE = 80;

export function sanitizeTagline(value) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(text).slice(0, MAX_ID_CARD_TAGLINE).join('').trim();
}

/* A public identifier is a short opaque token, never a database id. */
export function randomPublicId(bytes = 10) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const data = new Uint8Array(bytes);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(data);
  } else {
    for (let i = 0; i < bytes; i += 1) data[i] = Math.floor(Math.random() * 256);
  }
  let out = 'tw_';
  for (const byte of data) out += alphabet[byte % alphabet.length];
  return out;
}

/* Public session identifier derived from the session token. Only the client
 * ever sees this hash, never the token itself; revoking matches by recomputing
 * the hash over the owner's sessions. */
export async function sessionPublicId(token) {
  if (!token) return '';
  const data = new TextEncoder().encode(String(token));
  if (!globalThis.crypto || !globalThis.crypto.subtle) return '';
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .slice(0, 12)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/* Browser / OS / device from a User-Agent string ---------------------- */
/* Deliberately conservative: unknown agents are labelled Unknown rather than
 * guessed, and the raw User-Agent is never stored or returned. */
export function parseUserAgent(value) {
  const ua = String(value || '');
  let browser = 'Unknown';
  if (/Edg(?:e|A|iOS)?\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser\//i.test(ua)) browser = 'Samsung Internet';
  else if (/FxiOS\//i.test(ua) || /Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/CriOS\//i.test(ua) || /Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Version\//i.test(ua) && /Safari\//i.test(ua)) browser = 'Safari';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  else if (/curl\//i.test(ua)) browser = 'curl';
  else if (/PostmanRuntime/i.test(ua)) browser = 'Postman';

  let os = 'Unknown';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let deviceType = 'desktop';
  if (/iPad|Tablet/i.test(ua)) deviceType = 'tablet';
  else if (/Mobi|iPhone|iPod|Android/i.test(ua)) deviceType = 'mobile';

  let deviceLabel = 'Unknown device';
  if (browser !== 'Unknown' && os !== 'Unknown') deviceLabel = `${browser} on ${os}`;
  else if (browser !== 'Unknown') deviceLabel = browser;
  else if (os !== 'Unknown') deviceLabel = os;

  return { browser, os, deviceLabel, deviceType };
}

/* Approximate login location ----------------------------------------- */
/* Cloudflare supplies coarse geography on `request.cf` (city/region/country).
 * The raw IP is never read, stored or returned. */
export function cloudflareLocation(cf) {
  if (!cf || typeof cf !== 'object') return '';
  const part = (value, max = 60) => {
    const text = String(value ?? '')
      .replace(/[\u0000-\u001F\u007F]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return Array.from(text).slice(0, max).join('');
  };
  const city = part(cf.city);
  const region = part(cf.region);
  const country = part(cf.country);
  const pieces = [];
  for (const value of [city, region, country]) {
    if (value && !pieces.includes(value)) pieces.push(value);
  }
  return pieces.join(', ').slice(0, 160);
}

export function loginAlertBody(meta, location = '') {
  const device = (meta && meta.deviceLabel) || 'Unknown device';
  const place = String(location || '').trim();
  return place ? `${device} · ${place}` : device;
}

/* Post location tags ------------------------------------------------- */
export const MAX_LOCATION_LABEL = 100;
export const MAX_LOCATION_DETAIL = 160;
const COORDINATE_ONLY_RE = /^\s*[-+]?\d{1,3}(?:\.\d+)?\s*[,;]\s*[-+]?\d{1,3}(?:\.\d+)?\s*$/;

function cleanPlacePart(value, max) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || COORDINATE_ONLY_RE.test(text)) return '';
  return Array.from(text).slice(0, max).join('').trim();
}

/**
 * Normalise a location tag. Accepts { label, detail } (or { name, detail }).
 * Only human-readable place text is kept: no coordinates, no EXIF and no raw
 * client object is ever stored. An empty/missing label yields null.
 */
export function sanitizeLocationInput(input) {
  if (input === undefined || input === null || input === '') return null;
  let value = input;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try { value = JSON.parse(trimmed); } catch { return null; }
  }
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) return null;
  const label = cleanPlacePart(value.label ?? value.name, MAX_LOCATION_LABEL);
  if (!label) return null;
  const detail = cleanPlacePart(value.detail, MAX_LOCATION_DETAIL);
  return { label, detail };
}

/** Normalise one Open-Meteo geocoding result into safe place text. */
export function sanitizeGeoResult(item) {
  if (!item || typeof item !== 'object') return null;
  const label = cleanPlacePart(item.name, MAX_LOCATION_LABEL);
  if (!label) return null;
  const pieces = [];
  for (const raw of [item.admin1, item.admin2, item.country]) {
    const part = cleanPlacePart(raw, 80);
    if (part && part !== label && !pieces.includes(part)) pieces.push(part);
  }
  const detail = pieces.join(', ').slice(0, MAX_LOCATION_DETAIL);
  const key = item.id !== undefined && item.id !== null ? String(item.id) : `${label}:${detail}`;
  return { id: `geo:${key}`.slice(0, 80), label, detail };
}
