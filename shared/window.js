/**
 * Shared, runtime-agnostic helpers for Window of the Day.
 *
 * Both backends (Node `server/api.js` and Cloudflare `functions/api/[[path]].js`)
 * import this file, so the daily schedule, the Tehran calendar day and the
 * "late" rule can never drift apart.
 *
 * Iran abolished daylight saving time in 2022, so Asia/Tehran is a fixed
 * UTC+03:30. Calendar days are still read through Intl with the real time zone
 * so the day key is always right, and window timestamps are built from that
 * fixed offset.
 */

export const WINDOW_TZ = 'Asia/Tehran';
export const WINDOW_TZ_OFFSET_MINUTES = 210; // UTC+03:30
export const WINDOW_OPEN_MINUTES = 10 * 60; // 10:00 Tehran
export const WINDOW_CLOSE_MINUTES = 22 * 60; // 22:00 Tehran (exclusive)
export const WINDOW_LATE_AFTER_MS = 2 * 60 * 60 * 1000;
export const WINDOW_CAPTION_MAX = 140;
export const WINDOW_MAX_IMAGE_BYTES = 1_800_000;
export const WINDOW_PAGE_SIZE = 24;
/** Regular accounts may add this many photos per daily window. The creator
 *  account is unlimited; that is always decided from users.is_creator on the
 *  server, never from a username or client value. */
export const WINDOW_DAILY_LIMIT = 5;
export const WINDOW_LIMIT_MESSAGE = 'You have reached the limit of 5 window photos for today.';
/** Users processed per push fan-out batch. Two users with the maximum eight
 *  devices each stay inside the Workers Free 50-subrequest limit even after
 *  counting the D1 reads/writes around each delivery. */
export const WINDOW_PUSH_BATCH = 2;

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: WINDOW_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** The Asia/Tehran calendar day (`YYYY-MM-DD`) for an epoch-millisecond time. */
export function tehranDayKey(ms = Date.now()) {
  const parts = formatter.formatToParts(new Date(Number(ms)));
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** The Asia/Tehran wall-clock time for an epoch-millisecond time. */
export function tehranWallClock(ms = Date.now()) {
  const parts = formatter.formatToParts(new Date(Number(ms)));
  const get = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  const hour = get('hour') % 24;
  const minute = get('minute');
  return {
    day: tehranDayKey(ms),
    hour,
    minute,
    minutes: hour * 60 + minute,
  };
}

/** Add whole calendar days to a `YYYY-MM-DD` key. */
export function addDays(day, delta) {
  const match = DAY_RE.exec(String(day));
  if (!match) throw new Error('Invalid day key');
  const stamp = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + delta * 86400000;
  const date = new Date(stamp);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** UTC epoch milliseconds for a Tehran wall-clock time on a given day. */
export function tehranWallToUtc(day, minutes) {
  const match = DAY_RE.exec(String(day));
  if (!match) throw new Error('Invalid day key');
  const midnightUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return midnightUtc - WINDOW_TZ_OFFSET_MINUTES * 60000 + minutes * 60000;
}

function randomUnit() {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    cryptoApi.getRandomValues(buf);
    return buf[0] / 0x100000000;
  }
  return Math.random();
}

/**
 * Pick the day's window time: a uniformly random minute in [10:00, 22:00)
 * Tehran. Callers must store the result once and reuse it for the whole day.
 */
export function windowAtForDay(day, random = randomUnit) {
  const span = WINDOW_CLOSE_MINUTES - WINDOW_OPEN_MINUTES;
  const unit = Math.min(0.999999999, Math.max(0, Number(random()) || 0));
  const offset = Math.floor(unit * span);
  return tehranWallToUtc(day, WINDOW_OPEN_MINUTES + offset);
}

/** A photo is late when it arrives more than two hours after its window opened. */
export function isWindowPhotoLate(createdAt, windowAt) {
  return Number(createdAt) > Number(windowAt) + WINDOW_LATE_AFTER_MS;
}

/** Human-readable Tehran clock label for a timestamp (e.g. "14:05"). */
export function tehranClockLabel(ms) {
  const clock = tehranWallClock(ms);
  return `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}`;
}
