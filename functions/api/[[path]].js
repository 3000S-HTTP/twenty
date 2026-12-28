/**
 * Pixelgram API — Cloudflare Pages Function.
 *
 * Runs on the Workers runtime using only D1 (SQLite) for both data and
 * uploaded images, so the whole stack fits the Workers Free plan with no
 * credit card. The JSON contract is identical to the local Node dev server
 * (../server), so the same frontend works against either backend.
 */

import { buildZip, collectExport } from '../../shared/export.js';
import { homeFeed, homeReposters } from '../_lib/home-feed.js';
import {
  newRecoveryCode, recoveryHash, findRecoveryUser, replaceRecoveryCode, resetWithCode, revokeOnPasswordUpdate,
  authLimits, authAttempt, expireAttempts, recordAttempt, authCookie, changeWithPassword,
} from '../_lib/auth.js';
import { parseHashtags, cleanHashtag, normalizeHashtag } from '../../shared/hashtags.js';
import { sanitizeWeather, postSerial, normalizeClip, MAX_CLIP_SECONDS } from '../../shared/postdna.js';
import { inspectPostVideo, inspectPostVideoRanges, resolvePostVideoMeta, MAX_POST_VIDEO_BYTES } from '../../shared/video.js';
import {
  stationPosition, stationTotalDuration, parseStationItemRef, stationItemKey,
  MAX_STATION_VIDEO_BYTES, MAX_STATION_AUDIO_BYTES, MAX_STATION_MEDIA_BYTES, MAX_STATION_UPLOAD_BYTES,
  STATION_FULL_MESSAGE, STATION_VIDEO_TOO_LARGE_MESSAGE, UPLOAD_TOO_LARGE_MESSAGE, UPLOAD_STORAGE_FAILED_MESSAGE,
  STATION_ERROR_CODES, STATION_UPLOAD_PART_BYTES, STATION_UPLOAD_SESSION_TTL_MS, MAX_STATION_COMPLETE_BYTES,
  MAX_STATION_POSTER_BYTES, STATION_UPLOAD_INVALID_MESSAGE, STATION_UPLOAD_PART_INVALID_MESSAGE,
  STATION_UPLOAD_PART_TOO_LARGE_MESSAGE, STATION_UPLOAD_INCOMPLETE_MESSAGE, STATION_UPLOAD_SIZE_MISMATCH_MESSAGE,
  STATION_UPLOAD_EXPIRED_MESSAGE, validateStationUploadDeclaration, stationUploadDeclarationError,
  stationUploadPartCount, stationUploadExpectedPartLength, decodeStationPoster,
} from '../../shared/station.js';
import {
  ONLINE_WINDOW_MS,
  ACTIVITY_TOUCH_MS,
  MAX_ID_CARD_TAGLINE,
  sanitizeTagline,
  randomPublicId,
  sessionPublicId,
  parseUserAgent,
  cloudflareLocation,
  loginAlertBody,
  sanitizeLocationInput,
  sanitizeGeoResult,
} from '../../shared/v10.js';
import {
  CREATOR_ROLE,
  USER_ROLE,
  roleFor,
  isCreatorAccount,
  REPORT_TARGETS,
  REPORT_REASONS,
  REPORT_STATUSES,
  MAX_REPORT_NOTE,
  MAX_REPORT_EVIDENCE,
  REPORT_HOURLY_LIMIT,
  REPORT_DAILY_LIMIT,
  MODERATION_ACTIONS,
  MAX_MODERATION_NOTE,
  MAX_MODERATION_REASON,
  MAX_DURATION_HOURS,
  parseDurationHours,
  reportStatusForAction,
  APPEALABLE_ACTIONS,
  APPEAL_TARGETS,
  APPEAL_STATUSES,
  FINAL_APPEAL_STATUSES,
  MAX_APPEAL_MESSAGE,
  MAX_APPEAL_DECISION,
  APPEAL_DAILY_LIMIT,
  appealTargetForAction,
  MAX_ANNOUNCEMENT_TITLE,
  MAX_ANNOUNCEMENT_BODY,
  DASHBOARD_RANGES,
  isMandatoryNotificationType,
  creatorDisplay,
  creatorHiddenSubquery,
} from '../../shared/moderation.js';
import {
  loadVapid, deliverPush, parsePushPrefs, mergePushPrefs, pushPrefsParams, normalizeLang,
  notificationPushType, messageNotification, commentNotification, friendNotification,
  testNotification, windowOfDayNotification, rollDevelopedNotification, PUSH_LANGS,
} from '../../shared/webpush.js';
import {
  tehranDayKey, addDays, windowAtForDay, isWindowPhotoLate,
  WINDOW_LATE_AFTER_MS, WINDOW_CAPTION_MAX, WINDOW_MAX_IMAGE_BYTES, WINDOW_PAGE_SIZE, WINDOW_PUSH_BATCH,
  WINDOW_DAILY_LIMIT, WINDOW_LIMIT_MESSAGE,
} from '../../shared/window.js';
import {
  FLOWER_PLANT_MAX, FLOWER_BUD_MAX, FLOWER_BLOOM_AT, FLOWER_SPECIES, FLOWER_COLORS,
  FLOWER_GARDEN_VISIBILITY, isValidFlowerSpecies, isValidFlowerColor, isValidFlowerVisibility,
  flowerBadgeSubquery, flowerBadgeFromRow, flowerBadgeFromValue, flowerClientView,
} from '../../shared/flowers.js';
import {
  ROLL_SIZE, ROLL_MAX_FRAME_BYTES, ROLL_STATUS, ROLL_ACTIVE_STATUSES,
} from '../../shared/roll.js';
import { stripImageMetadata } from '../../shared/imagestrip.js';

const SESSION_COOKIE = 'pg_session';
/* A long-lived, HttpOnly per-browser id groups the sessions that belong to one
 * device, so the account switcher can list and re-select them without storing
 * any token in JavaScript. It grants nothing on its own: a switch still needs a
 * live, unexpired session for the chosen account. */
const DEVICE_COOKIE = 'pg_device';
/* While deactivated, only these endpoints stay available so the owner can see
 * their state, switch to another account, log out, or reactivate. Everything
 * else is refused centrally. */
const DEACTIVATION_ROUTES = new Set([
  '/api/auth/me',
  '/api/auth/logout',
  '/api/me/reactivate',
  '/api/accounts',
  '/api/accounts/switch',
  '/api/accounts/remove',
]);
/* A suspended account can still manage sessions, read its own moderation
 * state, warnings and notifications, submit/view appeals, and read published
 * announcements. Every other endpoint is refused centrally. */
function suspensionRouteAllowed(method, pathname) {
  if (
    pathname === '/api/auth/me'
    || pathname === '/api/auth/logout'
    || pathname === '/api/accounts'
    || pathname === '/api/accounts/switch'
    || pathname === '/api/accounts/remove'
    || pathname === '/api/me/reactivate'
    || pathname === '/api/me/moderation'
    || pathname === '/api/appeals'
    || pathname === '/api/announcements'
    || pathname === '/api/notifications/read'
    || pathname === '/api/me/notification-categories'
    || pathname === '/api/me/sessions'
    || pathname === '/api/me/sessions/revoke-others'
  ) {
    if (pathname === '/api/me/sessions' || pathname === '/api/me/sessions/revoke-others') {
      return method === 'GET' || method === 'DELETE' || method === 'POST';
    }
    return method === 'GET' || method === 'POST';
  }
  if (/^\/api\/me\/sessions\/[A-Za-z0-9]+$/.test(pathname)) return method === 'DELETE' || method === 'POST';
  if (pathname === '/api/notifications') return method === 'GET';
  if (/^\/api\/notifications\/\d+\/(read|unread)$/.test(pathname)) return method === 'POST';
  return false;
}
/* Content-creating or content-mutating handlers refused while restricted.
 * Appeals, moderation state, notifications and settings stay reachable. */
const RESTRICTED_HANDLERS = new Set([
  'createPost', 'updatePost', 'deletePost', 'repostPost', 'unrepostPost', 'toggleLike',
  'recordPostView', 'addComment', 'toggleCommentLike', 'setCommentPin', 'deleteComment',
  'setPostComments', 'setPostVisibility', 'pinPostHome', 'unpinPostHome',
  'addCollaborators', 'respondCollaboration', 'removeCollaborator',
  'createSong', 'deleteSong', 'uploadAttachment', 'openConversation', 'openSelfChat',
  'sendMessage', 'editMessage', 'deleteMessage', 'deleteMessages', 'reactToMessage',
  'pinMessage', 'unpinMessage', 'setTyping', 'markRead', 'createReport', 'saveMessage',
  'createFavorite', 'updateFavorite', 'setFavoriteItemCover', 'setFavoriteCover',
  'votePoll', 'closePoll', 'updateCreatorStation', 'uploadStationMedia', 'deleteStationMedia',
  'uploadStationInit', 'uploadStationPart', 'uploadStationComplete', 'uploadStationCancel',
  'createWindowPhoto', 'deleteWindowPhoto',
  'createRollFrame', 'deleteRollFrame', 'discardRoll', 'publishRoll',
]);
const SESSION_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days
const DEVICE_TTL = 365 * 24 * 60 * 60 * 1000; // one year
const PBKDF2_ITERATIONS = 100000;
// D1 caps a single row (and therefore a BLOB) at 2,000,000 bytes. Uploads are
// stored in D1, so keep a little headroom for the row's other columns.
const MAX_IMAGE_BYTES = 1_800_000;
// Video Post thumbnails follow the same cap in both backends so a composer
// upload works identically on Node and Cloudflare.
const MAX_VIDEO_POSTER_BYTES = 1_800_000;
const MAX_AVATAR_BYTES = 1_800_000;
const MAX_AUDIO_BYTES = 5_000_000;
// D1 caps one row at 2 MB, so bigger clips are stored as ordered parts.
const AUDIO_PART_BYTES = 1_500_000;
// Hard ceiling for every Direct-message attachment, enforced again on the
// server after the client has optionally compressed it.
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const ATTACHMENT_KINDS = new Set(['image', 'video', 'audio', 'voice', 'videoNote', 'file']);
// A carousel is one post; 20 lets a published Roll of 20 become one film-strip
// post. The slides are inserted in a single D1 batch to stay well inside the
// free-plan subrequest limit.
const MAX_CAROUSEL_IMAGES = 20;
const MAX_PRONOUN_LENGTH = 24;
const MAX_PROFILE_LINK_LENGTH = 300;
const MAX_NOTE_LENGTH = 280;
const MAX_PINNED = 5;
/* A post may highlight at most three of its comments at the top. */
const MAX_PINNED_COMMENTS = 3;

/** Post views are counted at most once per authenticated viewer per 24 hours. */
const VIEW_WINDOW_MS = 24 * 60 * 60 * 1000;

/* Feed Control. Only these modes exist; anything else falls back to the stored
 * preference, which itself defaults to the classic latest-first feed. */
const FEED_MODES = new Set(['latest', 'friends', 'media', 'text', 'hidden_reposts', 'tagged']);
const TEMP_MUTE_HOURS = new Set([1, 8, 24, 168]);

/* Spoiler covers and collaborative posts / post context. */
const SPOILER_LABELS = new Set(['', 'spoiler', 'sensitive', 'contains', 'custom']);
const MAX_SPOILER_LABEL_TEXT = 40;
const MAX_COLLABORATORS = 10;
const MAX_CONTEXT_STORY = 1000;
const MAX_CONTEXT_PLACE = 120;

/* Long-form articles. The body is structured, safe line markup (headings,
 * quotes, lists, paragraphs with inline bold/italic/code/link) stored as plain
 * text — never HTML — and bounded so one post stays small. */
const MAX_ARTICLE_TITLE = 120;
const MAX_ARTICLE_BODY = 20000;

/* Post music: a standalone Music Post or an optional 30–45s clip on an image
 * post. Nothing here downloads or re-encodes audio on the server. */
const MAX_MUSIC_TITLE = 80;
const MAX_MUSIC_ARTIST = 80;
const MAX_MUSIC_ALBUM = 80;
const MIN_MUSIC_CLIP = 30;
const MAX_MUSIC_CLIP = MAX_CLIP_SECONDS;

/* Profile favorites: a small, ordered, optional list across seven categories.
 * Visibility is always enforced when the profile is read. The category is a
 * plain label with no schema constraint, so adding one to this set is purely
 * additive and every existing row keeps its stored category untouched. */
const FAVORITE_CATEGORIES = new Set([
  'albums', 'movies', 'documentaries', 'books', 'games', 'artists', 'quotes',
]);
const FAVORITE_VISIBILITY = new Set(['everyone', 'friends', 'only_me']);
const MAX_FAVORITES = 60;
const MAX_FAVORITE_TITLE = 120;
const MAX_FAVORITE_SUBTITLE = 120;
const MAX_FAVORITE_DETAIL = 500;

/** Normalize an article body without ever interpreting it as HTML: CRLF to LF,
 *  strip NUL and stray control characters, collapse blank runs, trim, clamp. */
function normalizeArticleBody(value) {
  const text = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
  return text.slice(0, MAX_ARTICLE_BODY);
}

/** Direct-message reaction set. Kept separate from post/comment likes, and
 *  never includes the retired "smile". */
const MESSAGE_REACTIONS = ['heart', 'star', 'sparkle', 'thumbsUp'];

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

const utf8 = new TextEncoder();

const toHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

const fromHex = (hex) => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};

function randomToken(bytes = 32) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return new Uint8Array(bits);
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, PBKDF2_ITERATIONS);
  return { salt: toHex(salt), hash: toHex(hash) };
}

async function verifyPassword(password, saltHex, hashHex) {
  if (hashHex === '!disabled') return false;
  try {
    const expected = fromHex(hashHex);
    const actual = await derive(password, fromHex(saltHex), PBKDF2_ITERATIONS);
    if (expected.length !== actual.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i += 1) diff |= expected[i] ^ actual[i];
    return diff === 0;
  } catch {
    return false;
  }
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      out[key] = part.slice(eq + 1).trim();
    }
  }
  return out;
}

function clampText(value, max) {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

function toStringId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function detectImage(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  const head6 = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'gif';
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff === 'RIFF' && webp === 'WEBP') return 'webp';
  return null;
}

const MIME_BY_EXT = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
const MIME_BY_AUDIO_EXT = { mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav', webm: 'audio/webm', aac: 'audio/aac' };
const MIME_BY_VIDEO_EXT = { mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', avi: 'video/x-msvideo' };

function detectAudio(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  if (ascii(0, 3) === 'ID3') return 'mp3';
  // MPEG audio / AAC ADTS frame sync: 1111 1111 111x xxxx.
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    return (bytes[1] & 0xf6) === 0xf0 ? 'aac' : 'mp3';
  }
  if (ascii(4, 8) === 'ftyp') return 'm4a';
  if (ascii(0, 4) === 'OggS') return 'ogg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  return null;
}

/** Sniff a video container from magic bytes. */
function detectVideo(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  if (ascii(4, 8) === 'ftyp') return 'mp4';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  if (ascii(0, 4) === 'OggS') return 'ogv';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'AVI ') return 'avi';
  return null;
}

function json(status, data, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    },
  });
}

const isHttps = (request) => new URL(request.url).protocol === 'https:';
const sessionCookie = (request, token = '') => authCookie(SESSION_COOKIE, token, token ? SESSION_TTL : 0, isHttps(request));
const deviceCookie = (request, id) => authCookie(DEVICE_COOKIE, id, DEVICE_TTL, isHttps(request));

/** Append a Set-Cookie header to a Response without disturbing any already
 *  present (a response may carry both the device and the session cookie). */
function addCookie(response, value) {
  if (value) response.headers.append('set-cookie', value);
  return response;
}

/** Read a request body with a hard byte ceiling. Oversized payloads reject with
 *  a 413 HttpError (and never buffer more than the limit). */
async function readRequestBytes(request, limit = 1024 * 1024, options = {}) {
  const declared = Number(request.headers.get('content-length'));
  const tooLarge = (size) => {
    const error = new HttpError(
      413,
      options.message || 'That request is too large.',
      options.code,
    );
    error.size = size;
    return error;
  };
  if (Number.isFinite(declared) && declared > limit) throw tooLarge(declared);
  if (!request.body) {
    if (typeof request.arrayBuffer !== 'function') return new Uint8Array(0);
    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > limit) throw tooLarge(buffer.byteLength);
    return new Uint8Array(buffer);
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      total += value.byteLength;
      if (total > limit) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw tooLarge(total);
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  if (!chunks.length) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function readJson(request, limit = 1024 * 1024, options = {}) {
  const bytes = await readRequestBytes(request, limit, options);
  if (!bytes.byteLength) return {};
  try {
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw new HttpError(400, 'Invalid request body.');
  }
}

/* ------------------------------------------------------------------ */
/* Data helpers                                                        */
/* ------------------------------------------------------------------ */

const USER_SELECT = `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u`;
const userRow = (env, id) => env.DB.prepare(`${USER_SELECT} WHERE u.id = ?`).bind(id).first();
const userByName = (env, username) =>
  env.DB.prepare(`${USER_SELECT} WHERE u.username = ? COLLATE NOCASE`).bind(username).first();

/** Uploaded keys live under /img/; seeded assets are already absolute paths. */
function mediaUrl(value) {
  if (!value) return null;
  const text = String(value);
  return text.startsWith('/') || text.startsWith('data:') || text.startsWith('http') ? text : `/img/${text}`;
}

function publicUser(row, viewerId, moderation = null, presence = null) {
  if (!row) return null;
  const creator = creatorDisplay(row.is_creator, row.creator_hidden, viewerId, row.id);
  return {
    id: row.id,
    username: row.username,
    displayName: row.deleted_at ? '' : row.display_name || row.username,
    bio: row.bio || '',
    pronouns: row.deleted_at ? '' : row.pronouns || '',
    link: row.deleted_at ? '' : row.profile_link || '',
    avatar: row.deleted_at ? null : mediaUrl(row.avatar),
    avatarCrop: row.deleted_at ? null : cropValue(row.avatar_crop),
    createdAt: row.created_at,
    isMe: viewerId === row.id,
    isCreator: creator.isCreator,
    role: creator.role,
    flowerBadge: flowerBadgeFromRow(row),
    deleted: !!row.deleted_at,
    // Privacy toggles and moderation state are only ever exposed to their owner.
    ...(viewerId === row.id ? {
      hideCreatorBadge: Number(row.creator_hidden) === 1,
      deactivated: !!row.deactivated_at,
      suspended: !!(moderation && moderation.suspension),
      restricted: !!(moderation && moderation.restriction),
      readReceipts: row.read_receipts === undefined || row.read_receipts === null
        ? true : !!Number(row.read_receipts),
      typingIndicators: row.typing_indicators === undefined || row.typing_indicators === null
        ? true : !!Number(row.typing_indicators),
      linkPreviews: row.link_previews === undefined || row.link_previews === null
        ? true : !!Number(row.link_previews),
      mentionNotifications: row.mention_notifications === undefined || row.mention_notifications === null
        ? true : !!Number(row.mention_notifications),
      ...(presence || { showOnline: true, showLastActive: true, lastActiveAt: null }),
      canPinHome: Number(row.is_creator) === 1,
    } : {}),
  };
}

/** Async moderation state for one account, read live from the additive
 *  moderation tables (absence of the tables means unrestricted). */
async function moderationStateFor(env, userId) {
  if (!userId) return { suspension: null, restriction: null };
  try {
    const result = await env.DB.prepare(
      `SELECT * FROM user_restrictions
        WHERE user_id = ? AND lifted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
        ORDER BY id DESC`,
    ).bind(userId, Date.now()).all();
    let suspension = null;
    let restriction = null;
    for (const row of result.results || []) {
      if (row.kind === 'suspension' && !suspension) suspension = row;
      if (row.kind === 'restriction' && !restriction) restriction = row;
    }
    return { suspension, restriction };
  } catch {
    return { suspension: null, restriction: null };
  }
}

/** Public user for the account's own responses, including live moderation
 *  state so the client can show warnings/restrictions/suspension immediately. */
async function selfPublicUser(env, row) {
  if (!row) return null;
  const moderation = await moderationStateFor(env, row.id);
  const presence = await presenceSettingsFor(env, row.id);
  return publicUser(row, row.id, moderation, presence);
}

/** Validate a single profile link. Returns the normalised URL, '' for empty,
 *  or null when the value is not a safe absolute http(s) URL. Rejects
 *  javascript:, data: and any other non-http(s) scheme. */
function sanitizeProfileLink(value) {
  const text = clampText(value, MAX_PROFILE_LINK_LENGTH);
  if (!text) return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname || !url.hostname.includes('.')) return null;
  return url.href;
}

/* ------------------------------------------------------------------ */
/* Non-destructive crop metadata                                       */
/* ------------------------------------------------------------------ */

const CROP_ROTATIONS = new Set([0, 90, 180, 270]);

function clampCropPart(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(max, Math.max(min, number));
}

/**
 * Validate a crop/position payload. The stored value is a tiny JSON object:
 *   { z: zoom (1..4), x/y: pan (-1..1), r: rotation (0|90|180|270) }
 * Anything malformed becomes '' (the safe "cover, centred" default). The
 * original image bytes are never touched by this.
 */
function sanitizeCrop(value) {
  if (value === undefined || value === null) return '';
  let crop = value;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return '';
    try {
      crop = JSON.parse(text);
    } catch {
      return '';
    }
  }
  if (!crop || typeof crop !== 'object') return '';
  const z = Math.round(clampCropPart(crop.z === undefined ? 1 : crop.z, 1, 4) * 1000) / 1000;
  const x = Math.round(clampCropPart(crop.x, -1, 1) * 1000) / 1000;
  const y = Math.round(clampCropPart(crop.y, -1, 1) * 1000) / 1000;
  const rawRotation = Number(crop.r);
  const r = CROP_ROTATIONS.has(rawRotation) ? rawRotation : 0;
  if (z === 1 && x === 0 && y === 0 && r === 0) return '';
  return JSON.stringify({ z, x, y, r });
}

/** Parse a stored crop for the JSON API (null when there is no crop). */
function cropValue(value) {
  if (!value) return null;
  try {
    const crop = typeof value === 'string' ? JSON.parse(value) : value;
    if (!crop || typeof crop !== 'object') return null;
    return {
      z: Number(crop.z) || 1,
      x: Number(crop.x) || 0,
      y: Number(crop.y) || 0,
      r: CROP_ROTATIONS.has(Number(crop.r)) ? Number(crop.r) : 0,
    };
  } catch {
    return null;
  }
}

/** Slides for a post: ordered post_media rows, or its single legacy image. */
function postMedia(row) {
  let list = [];
  try {
    list = JSON.parse(row.media_json || '[]');
  } catch {
    list = [];
  }
  if (!Array.isArray(list) || !list.length) {
    if (!row.image) return [];
    return [{
      id: null,
      image: mediaUrl(row.image),
      width: row.width || null,
      height: row.height || null,
      crop: cropValue(row.image_crop),
      spoiler: false,
    }];
  }
  return list
    .slice()
    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
    .map((item) => ({
      id: item.id === null || item.id === undefined ? null : Number(item.id),
      image: mediaUrl(item.image),
      width: Number(item.width) || null,
      height: Number(item.height) || null,
      crop: cropValue(item.crop),
      spoiler: !!Number(item.spoiler || 0),
    }));
}

/** Public collaborator list for a post, parsed from the aggregate JSON. */
function collaboratorsFrom(row, viewerId = null) {
  let list = [];
  try {
    list = JSON.parse(row.collaborators_json || '[]');
  } catch {
    list = [];
  }
  if (!Array.isArray(list)) return [];
  return list.map((u) => ({
    id: u.id,
    username: u.username,
    displayName: u.display_name || u.username,
    avatar: mediaUrl(u.avatar),
    avatarCrop: cropValue(u.avatar_crop),
    isCreator: creatorDisplay(u.is_creator, u.creatorHidden, viewerId, u.id).isCreator,
    flowerBadge: flowerBadgeFromValue(u.flower),
    deleted: false,
  }));
}

/** Optional "story behind this post", or null when nothing was set. */
function postContext(row) {
  const story = row.context_story || '';
  const place = row.context_place || '';
  const memoryAt = row.context_memory_at === null || row.context_memory_at === undefined
    ? null : Number(row.context_memory_at);
  const song = row.context_song_id
    ? {
      id: row.context_song_id,
      title: row.ctx_song_title || '',
      artist: row.ctx_song_artist || '',
      audio: mediaUrl(row.ctx_song_audio),
      cover: mediaUrl(row.ctx_song_cover),
    }
    : null;
  if (!story && !place && !memoryAt && !song) return null;
  return { story, place, memoryAt, song };
}

/** Optional post music, or null when the post has none. */
function postMusic(row) {
  const audio = row.music_audio ? mediaUrl(row.music_audio) : '';
  if (!audio) return null;
  return {
    title: row.music_title || '',
    artist: row.music_artist || '',
    album: row.music_album || '',
    audio,
    cover: row.music_cover ? mediaUrl(row.music_cover) : null,
    duration: row.music_duration === null || row.music_duration === undefined
      ? null : Number(row.music_duration),
    clipStart: Number(row.music_clip_start) || 0,
    clipEnd: row.music_clip_end === null || row.music_clip_end === undefined
      ? null : Number(row.music_clip_end),
    isPrimary: !!Number(row.music_is_primary || 0),
    songId: row.music_song_id || null,
  };
}

/* Home pin ---------------------------------------------------------- */

const HOME_PIN_KEY = 'home_pin';

async function homePinId(env) {
  const row = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(HOME_PIN_KEY).first();
  const id = row ? Number(row.value) : 0;
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function setHomePin(env, id) {
  await env.DB.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).bind(HOME_PIN_KEY, String(id)).run();
}

async function clearHomePin(env, id) {
  if (id === undefined || id === null) {
    await env.DB.prepare('DELETE FROM meta WHERE key = ?').bind(HOME_PIN_KEY).run();
    return;
  }
  if ((await homePinId(env)) === Number(id)) {
    await env.DB.prepare('DELETE FROM meta WHERE key = ?').bind(HOME_PIN_KEY).run();
  }
}

const canPinHome = (user) => !!user && Number(user.is_creator) === 1;

/** Server-side creator gate for every creator/moderation endpoint. Never
 *  trusts a username, role field or request body. */
function requireCreator(user, message = 'Only the creator can do that.') {
  if (!canPinHome(user)) throw new HttpError(403, message);
  return user;
}

/** SQL predicate that hides posts removed by moderation until an accepted
 *  appeal restores them. */
const livePostClause = (alias = 'p') =>
  `NOT EXISTS (SELECT 1 FROM post_removals prm WHERE prm.post_id = ${alias}.id AND prm.restored_at IS NULL)`;

async function postIsRemoved(env, postId) {
  try {
    const row = await env.DB.prepare(
      'SELECT 1 AS x FROM post_removals WHERE post_id = ? AND restored_at IS NULL LIMIT 1',
    ).bind(postId).first();
    return !!row;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Version 10.0.0: presence, ID cards, quotes and locations         */
/* ------------------------------------------------------------------ */

async function mutedEither(env, viewerId, targetId) {
  if (!viewerId || !targetId || Number(viewerId) === Number(targetId)) return false;
  return (await isMuted(env, viewerId, targetId)) || (await isMuted(env, targetId, viewerId));
}

async function presenceSettingsFor(env, userId) {
  let row = null;
  try {
    row = await env.DB.prepare(
      'SELECT show_online, show_last_active, last_active_at FROM user_presence_settings WHERE user_id = ?',
    ).bind(userId).first();
  } catch {
    // The additive table may not exist on an unmigrated database yet.
    row = null;
  }
  return {
    showOnline: row ? !!Number(row.show_online) : true,
    showLastActive: row ? !!Number(row.show_last_active) : true,
    lastActiveAt: row && row.last_active_at !== null && row.last_active_at !== undefined
      ? Number(row.last_active_at) : null,
  };
}

async function presenceViewFor(env, targetId, viewerId) {
  const target = await userRow(env, targetId);
  const self = !!viewerId && Number(viewerId) === Number(targetId);
  if (!target || target.deleted_at || target.deactivated_at) {
    return { online: self ? false : null, lastActiveAt: null };
  }
  const settings = await presenceSettingsFor(env, targetId);
  const muted = !self && viewerId ? await mutedEither(env, viewerId, targetId) : false;
  const showOnline = !muted && settings.showOnline;
  const showLastActive = !muted && settings.showLastActive;
  const online = showOnline && settings.lastActiveAt !== null
    && Date.now() - settings.lastActiveAt <= ONLINE_WINDOW_MS;
  return {
    online: showOnline ? online : null,
    lastActiveAt: showLastActive ? settings.lastActiveAt : null,
    ...(self ? { showOnline: settings.showOnline, showLastActive: settings.showLastActive } : {}),
  };
}

async function touchPresence(env, userId, token) {
  if (!userId) return;
  const stamp = Date.now();
  try {
    const row = await env.DB.prepare('SELECT last_active_at FROM user_presence_settings WHERE user_id = ?')
      .bind(userId).first();
    if (!row) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO user_presence_settings (user_id, show_online, show_last_active, last_active_at, updated_at)
         VALUES (?, 1, 1, ?, 0)`,
      ).bind(userId, stamp).run();
    } else if (!row.last_active_at || stamp - Number(row.last_active_at) >= ACTIVITY_TOUCH_MS) {
      await env.DB.prepare('UPDATE user_presence_settings SET last_active_at = ? WHERE user_id = ?')
        .bind(stamp, userId).run();
    }
    if (token) {
      await env.DB.prepare(
        `UPDATE session_meta SET last_seen_at = ?
          WHERE session_token = ? AND (last_seen_at = 0 OR last_seen_at <= ?)`,
      ).bind(stamp, token, stamp - ACTIVITY_TOUCH_MS).run();
    }
  } catch {
    // Presence tracking must never break an authenticated request.
  }
}

async function savePresenceSettings(env, userId, body, base) {
  const showOnline = typeof body.showOnline === 'boolean' ? body.showOnline : base.showOnline;
  const showLastActive = typeof body.showLastActive === 'boolean' ? body.showLastActive : base.showLastActive;
  const stamp = Date.now();
  const lastActive = base.lastActiveAt ?? stamp;
  await env.DB.prepare(
    `INSERT INTO user_presence_settings (user_id, show_online, show_last_active, last_active_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       show_online = excluded.show_online,
       show_last_active = excluded.show_last_active,
       last_active_at = COALESCE(user_presence_settings.last_active_at, excluded.last_active_at),
       updated_at = excluded.updated_at`,
  ).bind(userId, showOnline ? 1 : 0, showLastActive ? 1 : 0, lastActive, stamp).run();
  return presenceSettingsFor(env, userId);
}

async function ensureIdCard(env, userId) {
  let row = await env.DB.prepare('SELECT * FROM user_id_cards WHERE user_id = ?').bind(userId).first();
  if (row) return row;
  const stamp = Date.now();
  for (let attempt = 0; attempt < 5 && !row; attempt += 1) {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO user_id_cards (user_id, public_id, tagline, updated_at) VALUES (?, ?, ?, ?)',
    ).bind(userId, randomPublicId(), '', stamp).run();
    row = await env.DB.prepare('SELECT * FROM user_id_cards WHERE user_id = ?').bind(userId).first();
  }
  if (!row) throw new HttpError(500, 'Could not create the ID card.');
  return row;
}

function idCardPayload(target, card, viewerId) {
  const creator = creatorDisplay(target.is_creator, target.creator_hidden, viewerId, target.id);
  return {
    publicId: card.public_id,
    displayName: target.deleted_at ? '' : target.display_name || target.username,
    username: target.username,
    avatar: target.deleted_at ? null : mediaUrl(target.avatar),
    avatarCrop: target.deleted_at ? null : cropValue(target.avatar_crop),
    createdAt: Number(target.created_at) || 0,
    tagline: card.tagline || '',
    isCreator: creator.isCreator,
    role: creator.role,
    flowerBadge: flowerBadgeFromRow(target),
    profilePath: `/#/u/${encodeURIComponent(target.username)}`,
    brand: '.twenty',
    editable: !!viewerId && Number(viewerId) === Number(target.id),
  };
}

function parseQuotedPostId(value) {
  if (value === undefined || value === null || value === '' || value === 'null') return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'That post cannot be quoted.');
  return id;
}

async function validateQuotedPost(env, userId, quotedId) {
  const row = await env.DB.prepare(
    `SELECT p.id, p.user_id, u.deleted_at, u.deactivated_at,
            EXISTS(SELECT 1 FROM post_videos pv WHERE pv.post_id = p.id) AS has_video
       FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?`,
  ).bind(quotedId).first();
  if (!row || row.deleted_at || row.deactivated_at || (await postIsRemoved(env, quotedId))) {
    throw new HttpError(404, 'That post is unavailable to quote.');
  }
  if (Number(row.has_video)) {
    throw new HttpError(400, 'Video posts cannot be quoted.');
  }
  if (await mutedEither(env, userId, row.user_id)) {
    throw new HttpError(404, 'That post is unavailable to quote.');
  }
  return row;
}

function parseLocationField(value) {
  if (value === undefined) return { touched: false, location: null };
  if (value === null) return { touched: true, location: null };
  if (typeof value === 'string' && !value.trim()) return { touched: true, location: null };
  let candidate = value;
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      throw new HttpError(400, 'Choose a valid place name.');
    }
  }
  if (candidate === null || candidate === '') return { touched: true, location: null };
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new HttpError(400, 'Choose a valid place name.');
  }
  const rawLabel = String(candidate.label ?? candidate.name ?? '').trim();
  if (!rawLabel) return { touched: true, location: null };
  const location = sanitizeLocationInput(candidate);
  if (!location) throw new HttpError(400, 'Choose a valid place name.');
  return { touched: true, location };
}

async function savePostLocation(env, postId, location) {
  await env.DB.prepare('DELETE FROM post_locations WHERE post_id = ?').bind(postId).run();
  if (!location) return;
  await env.DB.prepare('INSERT INTO post_locations (post_id, label, detail, created_at) VALUES (?, ?, ?, ?)')
    .bind(postId, location.label, location.detail || '', Date.now()).run();
}

/** Optional video payload for a Video Post; null for every other post. */
function postVideo(row) {
  if (!row || !row.video_key) return null;
  const duration = Number(row.video_duration);
  return {
    url: mediaUrl(row.video_key),
    mime: row.video_mime || 'video/mp4',
    size: Number(row.video_size) || 0,
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    width: Number(row.video_width) || null,
    height: Number(row.video_height) || null,
    poster: row.image ? mediaUrl(row.image) : null,
  };
}

function postView(row, pinnedId = null, viewerId = null) {
  const media = postMedia(row);
  const rowQuote = (() => {
    if (!row.quote_json) return null;
    try {
      const raw = JSON.parse(row.quote_json);
      if (!raw || raw.quotedPostId === null || raw.quotedPostId === undefined) return null;
      if (!Number(raw.available)) return { available: false, postId: Number(raw.quotedPostId) };
      const article = raw.articleBody ? { title: raw.articleTitle || '', body: raw.articleBody } : null;
      return {
        available: true,
        post: {
          id: Number(raw.id),
          caption: raw.caption || '',
          image: mediaUrl(raw.image),
          article,
          weather: raw.weather || '',
          createdAt: Number(raw.createdAt) || 0,
          author: {
            username: raw.username || '',
            displayName: raw.displayName || raw.username || '',
        avatar: mediaUrl(raw.avatar),
        avatarCrop: cropValue(raw.avatarCrop),
        isCreator: creatorDisplay(raw.isCreator, raw.creatorHidden, viewerId, raw.userId).isCreator,
        flowerBadge: flowerBadgeFromValue(raw.flower),
      },
        },
      };
    } catch {
      return null;
    }
  })();
  // The cover is a presentation choice only. NULL means the first slide, so
  // every existing post keeps exactly the image it showed before.
  let coverIndex = 0;
  if (row.cover_media_id !== null && row.cover_media_id !== undefined) {
    const wanted = Number(row.cover_media_id);
    const found = media.findIndex((item) => item.id !== null && Number(item.id) === wanted);
    if (found >= 0) coverIndex = found;
  }
  const cover = media[coverIndex] || null;
  return {
    id: row.id,
    image: cover ? cover.image : mediaUrl(row.image),
    width: cover ? cover.width : row.width || null,
    height: cover ? cover.height : row.height || null,
    media,
    video: postVideo(row),
    coverMediaId: cover && cover.id !== null ? cover.id : null,
    coverCrop: row.cover_crop ? cropValue(row.cover_crop) : (cover ? cover.crop : null),
    caption: row.caption || '',
    weather: row.weather || '',
    editedAt: row.edited_at === null || row.edited_at === undefined ? null : Number(row.edited_at),
    editCount: row.edit_count === null || row.edit_count === undefined ? null : Number(row.edit_count),
    serial: postSerial(row.id, row.created_at),
    music: postMusic(row),
    article: row.article_body
      ? { title: row.article_title || '', body: row.article_body }
      : null,
    createdAt: row.created_at,
    commentsEnabled: row.comments_enabled === undefined || row.comments_enabled === null
      ? true
      : !!Number(row.comments_enabled),
    previewDisabled: !!Number(row.preview_disabled || 0),
    hiddenFromProfile: !!Number(row.hidden_from_profile || 0),
    pinnedHome: pinnedId !== null && Number(row.id) === Number(pinnedId),
    pollId: row.poll_id || null,
    spoiler: {
      enabled: !!Number(row.spoiler_flag || 0),
      label: SPOILER_LABELS.has(row.spoiler_label) ? row.spoiler_label : '',
      labelText: row.spoiler_label_text || '',
    },
    context: postContext(row),
    collaborators: collaboratorsFrom(row, viewerId),
    location: row.location_label ? { label: row.location_label, detail: row.location_detail || '' } : null,
    quote: rowQuote,
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      avatar: row.deleted_at ? null : mediaUrl(row.avatar),
      avatarCrop: row.deleted_at ? null : cropValue(row.avatar_crop),
      isCreator: creatorDisplay(row.is_creator, row.creator_hidden, viewerId, row.user_id).isCreator,
      flowerBadge: flowerBadgeFromRow(row),
      deleted: !!row.deleted_at,
    },
    likeCount: Number(row.like_count) || 0,
    commentCount: Number(row.comment_count) || 0,
    liked: !!row.liked,
    reposted: row.viewer_repost_note !== null && row.viewer_repost_note !== undefined,
    repostNote: row.viewer_repost_note || '',
    repostCount: Number(row.repost_count) || 0,
  };
}

function songView(row) {
  return {
    id: row.id,
    title: row.title || '',
    artist: row.artist || '',
    audio: mediaUrl(row.audio),
    cover: mediaUrl(row.cover),
    createdAt: row.created_at,
  };
}

/** A repost as it appears in a feed or profile. */
function repostView(row, viewerId = null) {
  const reposterCreator = creatorDisplay(row.reposter_is_creator, row.reposter_creator_hidden, viewerId, row.reposter_id);
  return {
    kind: 'repost',
    repostId: row.repost_id,
    note: row.repost_note || '',
    repostedAt: row.repost_at,
    reposter: {
      id: row.reposter_id,
      username: row.reposter_username,
      displayName: row.reposter_deleted_at ? '' : row.reposter_display_name || row.reposter_username,
      avatar: row.reposter_deleted_at ? null : mediaUrl(row.reposter_avatar),
      avatarCrop: row.reposter_deleted_at ? null : cropValue(row.reposter_avatar_crop),
      isCreator: reposterCreator.isCreator,
      flowerBadge: flowerBadgeFromRow(row, 'reposter_flower_json'),
      deleted: !!row.reposter_deleted_at,
    },
    post: postView(row, null, viewerId),
  };
}

/** Reaction summaries for a set of messages, one query for the whole page. */
async function reactionsForMessages(env, ids, viewerId) {
  const map = new Map();
  if (!ids.length) return map;
  const marks = ids.map(() => '?').join(',');
  const rows = await env.DB.prepare(
    `SELECT message_id, user_id, reaction FROM message_reactions WHERE message_id IN (${marks})`,
  )
    .bind(...ids)
    .all();
  for (const row of rows.results || []) {
    let entry = map.get(row.message_id);
    if (!entry) {
      entry = { counts: {}, mine: null, total: 0 };
      map.set(row.message_id, entry);
    }
    entry.counts[row.reaction] = (entry.counts[row.reaction] || 0) + 1;
    entry.total += 1;
    if (row.user_id === viewerId) entry.mine = row.reaction;
  }
  return map;
}

const emptyReactions = () => ({ counts: {}, mine: null, total: 0 });

/** The pinned messages for a conversation, newest first (max MAX_PINNED). */
async function listPinned(env, conversationId) {
  const rows = await env.DB.prepare(
    `SELECT pm.message_id, pm.pinned_by, pm.created_at AS pinned_at,
            m.sender_id, m.body, m.created_at, u.username, u.display_name, u.deleted_at,
            ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden,
            (SELECT a.kind FROM message_attachments a WHERE a.message_id = m.id) AS attachment_kind
       FROM pinned_messages pm
       JOIN messages m ON m.id = pm.message_id
       JOIN users u ON u.id = m.sender_id
      WHERE pm.conversation_id = ? AND m.conversation_id = ?
      ORDER BY pm.created_at DESC
      LIMIT ?`,
  )
    .bind(conversationId, conversationId, MAX_PINNED)
    .all();
  return (rows.results || []).map((row) => ({
    messageId: row.message_id,
    senderId: row.sender_id,
    body: row.body,
    attachmentKind: row.attachment_kind || null,
    createdAt: row.created_at,
    pinnedAt: row.pinned_at,
    pinnedBy: row.pinned_by,
    sender: {
      id: row.sender_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      flowerBadge: flowerBadgeFromRow(row),
      deleted: !!row.deleted_at,
    },
  }));
}

/* ------------------------------------------------------------------ */
/* Mentions                                                            */
/* ------------------------------------------------------------------ */

const MENTION_RE = /(^|[^\w@])@([A-Za-z0-9_]{3,20})/g;

function mentionNames(text) {
  const source = String(text || '');
  const names = new Set();
  MENTION_RE.lastIndex = 0;
  let match;
  while ((match = MENTION_RE.exec(source))) names.add(match[2].toLowerCase());
  return [...names];
}

async function usersByMentionNames(env, names) {
  if (!names.length) return [];
  const marks = names.map(() => '?').join(',');
  const result = await env.DB.prepare(
    `SELECT id, username FROM users WHERE deleted_at IS NULL AND username IN (${marks}) COLLATE NOCASE`,
  )
    .bind(...names)
    .all();
  return result.results || [];
}

async function mentionNotificationsAllowed(env, targetId, actorId) {
  const target = await env.DB.prepare('SELECT mention_notifications FROM users WHERE id = ?').bind(targetId).first();
  if (!target || Number(target.mention_notifications) === 0) return false;
  const muted = await env.DB.prepare('SELECT 1 AS x FROM mutes WHERE user_id = ? AND muted_id = ?')
    .bind(targetId, actorId)
    .first();
  return !muted;
}

/** Keep resolved mention references and mention notifications in sync. */
async function syncMentions(env, table, column, targetId, text, actorId, {
  notifyMention = true, postId = null, commentId = null, messageId = null, onlyUserIds = null,
} = {}) {
  const mentioned = await usersByMentionNames(env, mentionNames(text));
  if (table) {
    await env.DB.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).bind(targetId).run();
    for (const row of mentioned) {
      await env.DB.prepare(`INSERT OR IGNORE INTO ${table} (${column}, user_id) VALUES (?, ?)`)
        .bind(targetId, row.id)
        .run();
    }
  }
  if (!notifyMention) return;
  if (postId) await env.DB.prepare(`DELETE FROM notifications WHERE type = 'mention' AND post_id = ?`).bind(postId).run();
  if (commentId) await env.DB.prepare(`DELETE FROM notifications WHERE type = 'mention' AND comment_id = ?`).bind(commentId).run();
  if (messageId) await env.DB.prepare(`DELETE FROM notifications WHERE type = 'mention' AND message_id = ?`).bind(messageId).run();
  for (const row of mentioned) {
    if (row.id === actorId) continue;
    if (onlyUserIds && !onlyUserIds.includes(row.id)) continue;
    if (!(await mentionNotificationsAllowed(env, row.id, actorId))) continue;
    await notify(env, row.id, actorId, 'mention', { postId, commentId, messageId, body: text });
  }
}

const selectPosts = (home = false) => `
  SELECT p.*, u.username, u.display_name, u.avatar, u.avatar_crop, u.is_creator, u.deleted_at,
    ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden,
    pe.spoiler AS spoiler_flag, pe.label AS spoiler_label, pe.label_text AS spoiler_label_text,
    pcx.story AS context_story, pcx.place AS context_place, pcx.memory_at AS context_memory_at, pcx.song_id AS context_song_id,
    s.title AS ctx_song_title, s.artist AS ctx_song_artist, s.audio AS ctx_song_audio, s.cover AS ctx_song_cover,
    mu.title AS music_title, mu.artist AS music_artist, mu.album AS music_album,
    mu.audio AS music_audio, mu.cover AS music_cover, mu.duration AS music_duration,
    mu.clip_start AS music_clip_start, mu.clip_end AS music_clip_end,
    mu.source AS music_source, mu.is_primary AS music_is_primary, mu.song_id AS music_song_id,
    pl.label AS location_label, pl.detail AS location_detail,
    pv.key AS video_key, pv.mime AS video_mime, pv.size AS video_size,
    pv.duration AS video_duration, pv.width AS video_width, pv.height AS video_height,
    (SELECT json_object(
        'quotedPostId', pq.quoted_post_id,
        'available', CASE WHEN qp.id IS NOT NULL AND qu.id IS NOT NULL
          AND qu.deleted_at IS NULL AND qu.deactivated_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM post_removals prm2 WHERE prm2.post_id = qp.id AND prm2.restored_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM post_videos pvq WHERE pvq.post_id = qp.id)
          THEN 1 ELSE 0 END,
        'id', qp.id, 'caption', qp.caption, 'image', qp.image,
        'articleTitle', qp.article_title, 'articleBody', substr(qp.article_body, 1, 320),
        'weather', qp.weather, 'createdAt', qp.created_at,
        'username', qu.username, 'displayName', qu.display_name, 'avatar', qu.avatar,
        'avatarCrop', qu.avatar_crop, 'isCreator', qu.is_creator,
        'userId', qu.id, 'creatorHidden', ${creatorHiddenSubquery('qu')},
        'flower', (SELECT json_object('species', f.species, 'color', f.color, 'waterCount', f.water_count)
                     FROM user_flowers f WHERE f.user_id = qu.id AND f.moved_at IS NULL LIMIT 1))
       FROM post_quotes pq
       LEFT JOIN posts qp ON qp.id = pq.quoted_post_id
       LEFT JOIN users qu ON qu.id = qp.user_id
      WHERE pq.post_id = p.id) AS quote_json,
    (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS like_count,
    (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count,
    EXISTS(SELECT 1 FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?) AS liked,
    (SELECT note FROM reposts rp2 WHERE rp2.post_id = p.id AND rp2.user_id = ?) AS viewer_repost_note,
    ${home ? 'hp.activity_at, hp.repost_count' : '(SELECT COUNT(*) FROM reposts rp WHERE rp.post_id = p.id) AS repost_count'},
    (SELECT json_group_array(json_object(
        'id', pm.id, 'image', pm.image, 'width', pm.width, 'height', pm.height,
        'crop', pm.crop, 'position', pm.position,
        'spoiler', CASE WHEN ms.media_id IS NULL THEN 0 ELSE 1 END))
       FROM post_media pm LEFT JOIN post_media_spoilers ms ON ms.media_id = pm.id
       WHERE pm.post_id = p.id) AS media_json,
    (SELECT json_group_array(json_object(
        'id', cu.id, 'username', cu.username, 'display_name', cu.display_name,
        'avatar', cu.avatar, 'avatar_crop', cu.avatar_crop, 'is_creator', cu.is_creator,
        'creatorHidden', ${creatorHiddenSubquery('cu')},
        'flower', (SELECT json_object('species', f.species, 'color', f.color, 'waterCount', f.water_count)
                     FROM user_flowers f WHERE f.user_id = cu.id AND f.moved_at IS NULL LIMIT 1)))
       FROM post_collaborators pc JOIN users cu ON cu.id = pc.user_id
       WHERE pc.post_id = p.id AND pc.status = 'accepted' AND cu.deleted_at IS NULL) AS collaborators_json
  FROM posts p JOIN users u ON u.id = p.user_id
  LEFT JOIN post_spoilers pe ON pe.post_id = p.id
  LEFT JOIN post_contexts pcx ON pcx.post_id = p.id
  LEFT JOIN songs s ON s.id = pcx.song_id
  LEFT JOIN post_music mu ON mu.post_id = p.id
  LEFT JOIN post_locations pl ON pl.post_id = p.id
  LEFT JOIN post_videos pv ON pv.post_id = p.id
`;

const POST_SELECT = selectPosts();

/* A repost joins the reshared post with the resharer. The two leading `?`
   mirror POST_SELECT: the viewer id for `liked` and for `reposted`. */
const REPOST_SELECT = `
  SELECT r.id AS repost_id, r.note AS repost_note, r.created_at AS repost_at,
    r.user_id AS reposter_id,
    ru.username AS reposter_username, ru.display_name AS reposter_display_name,
    ru.avatar AS reposter_avatar, ru.avatar_crop AS reposter_avatar_crop, ru.is_creator AS reposter_is_creator, ru.deleted_at AS reposter_deleted_at,
    ${flowerBadgeSubquery('ru')} AS reposter_flower_json, ${creatorHiddenSubquery('ru')} AS reposter_creator_hidden,
    p.*, u.username, u.display_name, u.avatar, u.avatar_crop, u.is_creator, u.deleted_at,
    ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden,
    pe.spoiler AS spoiler_flag, pe.label AS spoiler_label, pe.label_text AS spoiler_label_text,
    pcx.story AS context_story, pcx.place AS context_place, pcx.memory_at AS context_memory_at, pcx.song_id AS context_song_id,
    s.title AS ctx_song_title, s.artist AS ctx_song_artist, s.audio AS ctx_song_audio, s.cover AS ctx_song_cover,
    mu.title AS music_title, mu.artist AS music_artist, mu.album AS music_album,
    mu.audio AS music_audio, mu.cover AS music_cover, mu.duration AS music_duration,
    mu.clip_start AS music_clip_start, mu.clip_end AS music_clip_end,
    mu.source AS music_source, mu.is_primary AS music_is_primary, mu.song_id AS music_song_id,
    pl.label AS location_label, pl.detail AS location_detail,
    pv.key AS video_key, pv.mime AS video_mime, pv.size AS video_size,
    pv.duration AS video_duration, pv.width AS video_width, pv.height AS video_height,
    (SELECT json_object(
        'quotedPostId', pq.quoted_post_id,
        'available', CASE WHEN qp.id IS NOT NULL AND qu.id IS NOT NULL
          AND qu.deleted_at IS NULL AND qu.deactivated_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM post_removals prm2 WHERE prm2.post_id = qp.id AND prm2.restored_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM post_videos pvq WHERE pvq.post_id = qp.id)
          THEN 1 ELSE 0 END,
        'id', qp.id, 'caption', qp.caption, 'image', qp.image,
        'articleTitle', qp.article_title, 'articleBody', substr(qp.article_body, 1, 320),
        'weather', qp.weather, 'createdAt', qp.created_at,
        'username', qu.username, 'displayName', qu.display_name, 'avatar', qu.avatar,
        'avatarCrop', qu.avatar_crop, 'isCreator', qu.is_creator,
        'userId', qu.id, 'creatorHidden', ${creatorHiddenSubquery('qu')},
        'flower', (SELECT json_object('species', f.species, 'color', f.color, 'waterCount', f.water_count)
                     FROM user_flowers f WHERE f.user_id = qu.id AND f.moved_at IS NULL LIMIT 1))
       FROM post_quotes pq
       LEFT JOIN posts qp ON qp.id = pq.quoted_post_id
       LEFT JOIN users qu ON qu.id = qp.user_id
      WHERE pq.post_id = p.id) AS quote_json,
    (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS like_count,
    (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count,
    EXISTS(SELECT 1 FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?) AS liked,
    (SELECT note FROM reposts rp2 WHERE rp2.post_id = p.id AND rp2.user_id = ?) AS viewer_repost_note,
    (SELECT COUNT(*) FROM reposts rp WHERE rp.post_id = p.id) AS repost_count,
    (SELECT json_group_array(json_object(
        'id', pm.id, 'image', pm.image, 'width', pm.width, 'height', pm.height,
        'crop', pm.crop, 'position', pm.position,
        'spoiler', CASE WHEN ms.media_id IS NULL THEN 0 ELSE 1 END))
       FROM post_media pm LEFT JOIN post_media_spoilers ms ON ms.media_id = pm.id
       WHERE pm.post_id = p.id) AS media_json,
    (SELECT json_group_array(json_object(
        'id', cu.id, 'username', cu.username, 'display_name', cu.display_name,
        'avatar', cu.avatar, 'avatar_crop', cu.avatar_crop, 'is_creator', cu.is_creator,
        'creatorHidden', ${creatorHiddenSubquery('cu')},
        'flower', (SELECT json_object('species', f.species, 'color', f.color, 'waterCount', f.water_count)
                     FROM user_flowers f WHERE f.user_id = cu.id AND f.moved_at IS NULL LIMIT 1)))
       FROM post_collaborators pc JOIN users cu ON cu.id = pc.user_id
       WHERE pc.post_id = p.id AND pc.status = 'accepted' AND cu.deleted_at IS NULL) AS collaborators_json
  FROM reposts r
  JOIN posts p ON p.id = r.post_id
  JOIN users u ON u.id = p.user_id
  JOIN users ru ON ru.id = r.user_id
  LEFT JOIN post_spoilers pe ON pe.post_id = p.id
  LEFT JOIN post_contexts pcx ON pcx.post_id = p.id
  LEFT JOIN songs s ON s.id = pcx.song_id
  LEFT JOIN post_music mu ON mu.post_id = p.id
  LEFT JOIN post_locations pl ON pl.post_id = p.id
  LEFT JOIN post_videos pv ON pv.post_id = p.id
`;

const CONV_SELECT = `
  SELECT c.id, c.last_message_at,
    CASE WHEN c.user_a = c.user_b THEN 1 ELSE 0 END AS is_self,
    CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END AS other_id,
    u.username, u.display_name, u.avatar, u.avatar_crop, u.is_creator, u.deleted_at,
    ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden,
    u.read_receipts AS other_read_receipts,
    u.typing_indicators AS other_typing_indicators,
    (SELECT last_read_at FROM reads r WHERE r.conversation_id = c.id AND r.user_id = u.id) AS other_last_read_at,
    (SELECT typing_until FROM typing t WHERE t.conversation_id = c.id AND t.user_id = u.id) AS other_typing_until,
    (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_body,
    (SELECT a.kind FROM message_attachments a WHERE a.message_id =
       (SELECT m.id FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1)) AS last_kind,
    (SELECT sender_id FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_sender,
    (SELECT created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_at,
    (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> ?
       AND m.created_at > COALESCE((SELECT last_read_at FROM reads r WHERE r.conversation_id = c.id AND r.user_id = ?), 0)) AS unread,
    EXISTS(SELECT 1 FROM conversation_mutes cm WHERE cm.conversation_id = c.id AND cm.user_id = ?) AS muted
  FROM conversations c
  JOIN users u ON u.id = CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END
`;

const convParams = (viewerId) => [viewerId, viewerId, viewerId, viewerId, viewerId];

/* Saved (archived) DM threads have no live counterpart. They only ever hold the
   surviving participant's own messages, so the view exposes no identity at all
   for the removed person. */
const SAVED_CONV_SELECT = `
  SELECT s.id, s.last_message_at,
    (SELECT body FROM saved_messages m WHERE m.conversation_id = s.id ORDER BY m.id DESC LIMIT 1) AS last_body,
    (SELECT a.kind FROM saved_message_attachments a WHERE a.message_id =
       (SELECT m.id FROM saved_messages m WHERE m.conversation_id = s.id ORDER BY m.id DESC LIMIT 1)) AS last_kind,
    (SELECT sender_id FROM saved_messages m WHERE m.conversation_id = s.id ORDER BY m.id DESC LIMIT 1) AS last_sender,
    (SELECT created_at FROM saved_messages m WHERE m.conversation_id = s.id ORDER BY m.id DESC LIMIT 1) AS last_at
  FROM saved_conversations s
`;

/* ------------------------------------------------------------------ */
/* Direct-message attachments                                          */
/* ------------------------------------------------------------------ */

/** Keep a human file name safe for display/storage: no path separators. */
function safeFileName(value) {
  const text = String(value || '')
    .replace(/[\u0000-\u001f\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 160);
}

function extOf(name) {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''));
  return match ? match[1].toLowerCase() : '';
}

/** Pick an extension + MIME from the real bytes, never from the client's word. */
function sniffAttachment(kind, bytes, name) {
  if (kind === 'image') {
    const ext = detectImage(bytes);
    return ext ? { ext, mime: MIME_BY_EXT[ext] } : null;
  }
  if (kind === 'video' || kind === 'videoNote') {
    const ext = detectVideo(bytes);
    return ext ? { ext, mime: MIME_BY_VIDEO_EXT[ext] } : null;
  }
  if (kind === 'audio' || kind === 'voice') {
    const ext = detectAudio(bytes);
    return ext ? { ext, mime: MIME_BY_AUDIO_EXT[ext] } : null;
  }
  const ext = extOf(name) || 'bin';
  return { ext, mime: 'application/octet-stream' };
}

/** Store an attachment. Small files stay in one uploads row; larger ones use
 *  ordered 1.5 MB parts so the D1 2 MB row cap is never reached. */
async function saveAttachment(env, buffer, ext, kind) {
  const type = kind === 'image'
    ? (MIME_BY_EXT[ext] || 'application/octet-stream')
    : kind === 'video' || kind === 'videoNote'
      ? (MIME_BY_VIDEO_EXT[ext] || 'application/octet-stream')
      : kind === 'audio' || kind === 'voice'
        ? (MIME_BY_AUDIO_EXT[ext] || 'application/octet-stream')
        : 'application/octet-stream';
  const key = `dm_${randomToken(8)}.${ext}`;
  const createdAt = Date.now();
  if (buffer.byteLength <= AUDIO_PART_BYTES) {
    await env.DB.prepare(
      'INSERT INTO uploads (key, type, size, created_at, bytes) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(key, type, buffer.byteLength, createdAt, buffer)
      .run();
    return key;
  }
  const statements = [
    env.DB.prepare(
      'INSERT INTO uploads (key, type, size, created_at, bytes) VALUES (?, ?, ?, ?, ?)',
    ).bind(key, type, buffer.byteLength, createdAt, new Uint8Array(0)),
  ];
  for (let offset = 0, part = 0; offset < buffer.byteLength; offset += AUDIO_PART_BYTES, part += 1) {
    statements.push(
      env.DB.prepare('INSERT INTO upload_parts (key, part, bytes) VALUES (?, ?, ?)')
        .bind(key, part, buffer.slice(offset, Math.min(offset + AUDIO_PART_BYTES, buffer.byteLength))),
    );
  }
  await env.DB.batch(statements);
  return key;
}

async function attachmentsForMessages(env, ids) {
  const map = new Map();
  if (!ids.length) return map;
  const marks = ids.map(() => '?').join(',');
  const result = await env.DB
    .prepare(`SELECT * FROM message_attachments WHERE message_id IN (${marks})`)
    .bind(...ids)
    .all();
  for (const row of result.results || []) map.set(row.message_id, row);
  return map;
}

function attachmentView(row) {
  if (!row) return null;
  return {
    kind: row.kind,
    url: `/img/${row.key}`,
    mime: row.mime,
    name: row.name || '',
    size: Number(row.size) || 0,
    width: row.width ? Number(row.width) : null,
    height: row.height ? Number(row.height) : null,
    duration: row.duration ? Number(row.duration) : null,
    thumb: row.thumb ? `/img/${row.thumb}` : null,
  };
}

/** Validate the client's attachment key against the uploads table and re-derive
 *  the size + MIME, so a client lie about either cannot get through. */
async function normalizeAttachment(env, input) {
  if (!input || typeof input !== 'object') return null;
  const key = String(input.key || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{3,150}$/.test(key)) return null;
  const kind = ATTACHMENT_KINDS.has(input.kind) ? input.kind : 'file';
  const stored = await env.DB.prepare('SELECT size, type FROM uploads WHERE key = ?').bind(key).first();
  if (!stored) return null;
  const size = Number(stored.size) || 0;
  if (!size || size > MAX_ATTACHMENT_BYTES) return null;
  const mime = kind === 'file' ? 'application/octet-stream' : (stored.type || 'application/octet-stream');
  const dimension = (value) => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 && number < 100000 ? Math.round(number) : null;
  };
  const duration = (() => {
    const number = Number(input.duration);
    return Number.isFinite(number) && number > 0 && number < 86400 ? Math.round(number) : null;
  })();
  return {
    kind,
    key,
    mime,
    name: safeFileName(input.name),
    size,
    width: dimension(input.width),
    height: dimension(input.height),
    duration,
    fingerprint: normalizeFingerprint(input.fingerprint),
  };
}

function conversationView(row, viewerId, presence = null) {
  const receiptsOn = row.other_read_receipts === undefined || row.other_read_receipts === null
    ? true : !!Number(row.other_read_receipts);
  const typingOn = row.other_typing_indicators === undefined || row.other_typing_indicators === null
    ? true : !!Number(row.other_typing_indicators);
  const otherCreator = creatorDisplay(row.is_creator, row.creator_hidden, viewerId, row.other_id);
  return {
    id: row.id,
    self: !!Number(row.is_self || 0),
    other: {
      id: row.other_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      avatar: row.deleted_at ? null : mediaUrl(row.avatar),
      avatarCrop: row.deleted_at ? null : cropValue(row.avatar_crop),
      isCreator: otherCreator.isCreator,
      flowerBadge: flowerBadgeFromRow(row),
      deleted: !!row.deleted_at,
      presence: row.deleted_at ? { online: null, lastActiveAt: null } : (presence || { online: null, lastActiveAt: null }),
    },
    lastMessage: row.last_body || row.last_kind
      ? { body: row.last_body || '', kind: row.last_kind || null, createdAt: row.last_at, mine: row.last_sender === viewerId }
      : null,
    unread: Number(row.unread) || 0,
    // "Seen" is only revealed when the other person shares read receipts.
    otherLastReadAt: receiptsOn ? Number(row.other_last_read_at) || 0 : 0,
    otherTyping: typingOn && row.other_typing_until ? Number(row.other_typing_until) > Date.now() : false,
    muted: !!row.muted,
    updatedAt: row.last_message_at,
  };
}

async function conversationById(env, id, viewerId) {
  const row = await env.DB.prepare(`${CONV_SELECT} WHERE c.id = ? AND (c.user_a = ? OR c.user_b = ?)`)
    .bind(...convParams(viewerId), id, viewerId, viewerId)
    .first();
  if (!row) return null;
  const presence = row.deleted_at ? { online: null, lastActiveAt: null } : await presenceViewFor(env, row.other_id, viewerId);
  return conversationView(row, viewerId, presence);
}

/* ------------------------------------------------------------------ */
/* Private self-chat ("Saved Messages")                                */
/* ------------------------------------------------------------------ */

/** The owner's private self-conversation (a 1:1 conversation whose two
 *  participants are the same account). Created lazily on first use. */
async function selfConversation(env, userId) {
  let row = await env.DB.prepare('SELECT * FROM conversations WHERE user_a = ? AND user_b = ?')
    .bind(userId, userId)
    .first();
  if (!row) {
    const at = Date.now();
    const created = await env.DB.prepare(
      'INSERT INTO conversations (user_a, user_b, created_at, last_message_at) VALUES (?, ?, ?, ?)',
    ).bind(userId, userId, at, at).run();
    row = await env.DB.prepare('SELECT * FROM conversations WHERE id = ?')
      .bind(created.meta.last_row_id)
      .first();
  }
  return row;
}

/** Pull any pre-existing saved items into the self-chat so nothing already
 *  saved becomes unreachable. Idempotent: a saved item is copied only when no
 *  message with the same source id exists yet. */
async function backfillSavedItems(env, userId, conversationId) {
  const found = await env.DB.prepare('SELECT * FROM saved_items WHERE owner_id = ?').bind(userId).all();
  const rows = found.results || [];
  if (!rows.length) return;
  let added = 0;
  for (const item of rows) {
    if (!item.source_message_id) continue;
    const existing = await env.DB.prepare(
      'SELECT 1 FROM messages WHERE conversation_id = ? AND saved_from_message_id = ? LIMIT 1',
    ).bind(conversationId, item.source_message_id).first();
    if (existing) continue;
    const created = await env.DB.prepare(
      `INSERT INTO messages
         (conversation_id, sender_id, body, forwarded_from, preview_disabled,
          poll_id, saved_from_message_id, saved_from_conversation_id, created_at)
       VALUES (?, ?, ?, ?, 0, NULL, ?, ?, ?)`,
    ).bind(
      conversationId, userId, item.body || '', item.forwarded_from || '',
      item.source_message_id, item.source_conversation_id || null,
      item.created_at || item.original_created_at || Date.now(),
    ).run();
    const messageId = created.meta.last_row_id;
    const attachment = await env.DB.prepare('SELECT * FROM saved_item_attachments WHERE item_id = ?')
      .bind(item.id)
      .first();
    if (attachment) {
      await env.DB.prepare(
        `INSERT INTO message_attachments
           (message_id, kind, key, mime, name, size, width, height, duration, thumb, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        messageId, attachment.kind, attachment.key, attachment.mime, attachment.name,
        attachment.size, attachment.width, attachment.height, attachment.duration,
        attachment.thumb, attachment.created_at || Date.now(),
      ).run();
    }
    added += 1;
  }
  if (added) await touchConversation(env, conversationId);
}

/** Return the owner's self-chat, creating it and pulling in legacy saved items. */
async function ensureSelfConversation(env, userId) {
  const row = await selfConversation(env, userId);
  await backfillSavedItems(env, userId, row.id);
  return row;
}

/** A read-only archived thread. `other` is null: the removed participant has no
 *  identity to show and must never appear as a "[deleted]" placeholder. */
function savedConversationView(row, viewerId) {
  return {
    id: row.id,
    archived: true,
    other: null,
    lastMessage: row.last_body || row.last_kind
      ? { body: row.last_body || '', kind: row.last_kind || null, createdAt: row.last_at, mine: row.last_sender === viewerId }
      : null,
    unread: 0,
    otherLastReadAt: 0,
    otherTyping: false,
    muted: false,
    updatedAt: row.last_message_at,
  };
}

async function savedConversationById(env, id, viewerId) {
  const row = await env.DB.prepare(`${SAVED_CONV_SELECT} WHERE s.id = ? AND s.owner_id = ?`)
    .bind(id, viewerId)
    .first();
  return row ? savedConversationView(row, viewerId) : null;
}

/** One query for a page of saved-thread messages, keyed by message id. */
async function savedAttachmentsForMessages(env, ids) {
  const map = new Map();
  if (!ids.length) return map;
  const marks = ids.map(() => '?').join(',');
  const result = await env.DB
    .prepare(`SELECT * FROM saved_message_attachments WHERE message_id IN (${marks})`)
    .bind(...ids)
    .all();
  for (const row of result.results || []) map.set(row.message_id, row);
  return map;
}

const messageView = (row, viewerId, reactions = emptyReactions(), attachment = null) => ({
  id: row.id,
  conversationId: row.conversation_id,
  senderId: row.sender_id,
  body: row.body,
  replyToId: row.reply_to_id || null,
  editedAt: row.edited_at || null,
  forwardedFrom: row.forwarded_from || '',
  previewDisabled: !!Number(row.preview_disabled || 0),
  pollId: row.poll_id || null,
  savedFrom: row.saved_from_message_id
    ? { messageId: row.saved_from_message_id, conversationId: row.saved_from_conversation_id || null }
    : null,
  createdAt: row.created_at,
  mine: row.sender_id === viewerId,
  reactions,
  attachment: attachmentView(attachment),
});

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

async function currentUser(request, env) {
  const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  if (!token) return { user: null, token: null };
  const session = await env.DB.prepare('SELECT * FROM sessions WHERE token = ? AND expires_at > ?')
    .bind(token, Date.now())
    .first();
  if (!session) return { user: null, token: null };
  const user = await userRow(env, session.user_id);
  if (!user || user.deleted_at) return { user: null, token: null };
  return { user, token };
}

function sessionRequestMeta(request) {
  const ua = parseUserAgent(request && request.headers ? request.headers.get('user-agent') : '');
  const location = cloudflareLocation(request && request.cf ? request.cf : null);
  return { ...ua, location };
}

async function createLoginAlert(env, userId, meta, location) {
  try {
    await env.DB.prepare(
      `INSERT INTO notifications (user_id, actor_id, type, body, created_at)
       VALUES (?, ?, 'login_alert', ?, ?)`,
    ).bind(userId, userId, loginAlertBody(meta, location), Date.now()).run();
  } catch {
    // A failed notice must never block an otherwise successful sign-in.
  }
}

/** The browser's device id from its cookie, or '' when it has none yet. */
function readDeviceId(request) {
  const value = (parseCookies(request.headers.get('cookie'))[DEVICE_COOKIE] || '').trim();
  return /^[a-f0-9]{16,64}$/.test(value) ? value : '';
}

/** The device id plus the Set-Cookie header to send when it is new. */
function ensureDevice(request) {
  const existing = readDeviceId(request);
  const id = existing || randomToken(16);
  return { id, cookie: !existing || isHttps(request) ? deviceCookie(request, id) : null };
}

async function startSession(env, userId, deviceId, request, passwordHash) {
  const token = randomToken(32);
  const stamp = Date.now();
  const meta = sessionRequestMeta(request);
  const knownDevice = !!(request && readDeviceId(request));
  let prior = [];
  try {
    const rows = await env.DB.prepare(
      `SELECT sm.browser, sm.os, sm.device_label
         FROM session_meta sm JOIN sessions s ON s.token = sm.session_token
        WHERE s.user_id = ? ORDER BY sm.created_at DESC LIMIT 50`,
    ).bind(userId).all();
    prior = rows.results || [];
  } catch {
    prior = [];
  }
  // Password verification is asynchronous. A reset may have committed since it began.
  const inserted = await env.DB.prepare(
    `INSERT INTO sessions (token, user_id, device_id, created_at, expires_at)
     SELECT ?, id, ?, ?, ? FROM users WHERE id = ? AND password_hash = ? AND deleted_at IS NULL`,
  )
    .bind(token, deviceId, stamp, stamp + SESSION_TTL, userId, passwordHash)
    .run();
  if (!inserted.meta.changes) throw new HttpError(401, 'Wrong username or password.');
  await env.DB.prepare(
    `INSERT OR REPLACE INTO session_meta
       (session_token, browser, os, device_label, login_location, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(token, meta.browser, meta.os, meta.deviceLabel, meta.location, stamp, stamp).run();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO user_presence_settings (user_id, show_online, show_last_active, last_active_at, updated_at)
     VALUES (?, 1, 1, ?, 0)`,
  ).bind(userId, stamp).run();
  await env.DB.prepare('UPDATE user_presence_settings SET last_active_at = ? WHERE user_id = ?')
    .bind(stamp, userId).run();
  if (!knownDevice && prior.length) {
    const familiar = prior.some((row) =>
      row.browser === meta.browser && row.os === meta.os && row.device_label === meta.deviceLabel);
    if (!familiar) await createLoginAlert(env, userId, meta, meta.location);
  }
  return token;
}

/* ------------------------------------------------------------------ */
/* Uploads                                                             */
/* ------------------------------------------------------------------ */

async function saveUpload(env, file, prefix, maxBytes) {
  if (!file || typeof file === 'string') throw new HttpError(400, 'Please choose an image.');
  if (file.size > maxBytes) throw new HttpError(413, 'That image is too large. Please pick one under 1.8 MB.');
  const buffer = new Uint8Array(await file.arrayBuffer());
  const ext = detectImage(buffer);
  if (!ext) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  const key = `${prefix}_${randomToken(8)}.${ext}`;
  // Images live in D1 as a BLOB, so the deployment needs no R2 (no card).
  await env.DB.prepare(
    'INSERT INTO uploads (key, type, size, created_at, bytes) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(key, MIME_BY_EXT[ext], buffer.byteLength, Date.now(), buffer)
    .run();
  return key;
}

async function saveAudio(env, file, prefix, maxBytes) {
  if (!file || typeof file === 'string') throw new HttpError(400, 'Please choose an audio file.');
  if (file.size > maxBytes) throw new HttpError(413, 'That song is too large. Please pick one under 5 MB.');
  const buffer = new Uint8Array(await file.arrayBuffer());
  const ext = detectAudio(buffer);
  if (!ext) throw new HttpError(400, 'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.');
  const key = `${prefix}_${randomToken(8)}.${ext}`;
  const type = MIME_BY_AUDIO_EXT[ext];
  const createdAt = Date.now();

  // A normal clip fits in the uploads row.
  if (buffer.byteLength <= AUDIO_PART_BYTES) {
    await env.DB.prepare(
      'INSERT INTO uploads (key, type, size, created_at, bytes) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(key, type, buffer.byteLength, createdAt, buffer)
      .run();
    return key;
  }

  // Larger clips: metadata row (empty payload) plus ordered parts. D1 batches
  // run in one transaction, so a failed upload leaves nothing behind.
  const statements = [
    env.DB.prepare(
      'INSERT INTO uploads (key, type, size, created_at, bytes) VALUES (?, ?, ?, ?, ?)',
    ).bind(key, type, buffer.byteLength, createdAt, new Uint8Array(0)),
  ];
  for (let offset = 0, part = 0; offset < buffer.byteLength; offset += AUDIO_PART_BYTES, part += 1) {
    statements.push(
      env.DB.prepare('INSERT INTO upload_parts (key, part, bytes) VALUES (?, ?, ?)')
        .bind(key, part, buffer.subarray(offset, Math.min(offset + AUDIO_PART_BYTES, buffer.byteLength))),
    );
  }
  await env.DB.batch(statements);
  return key;
}

/** Store an arbitrary binary upload in D1: one row for small files, or a
 *  metadata row plus ordered parts (one atomic batch) for larger ones. */
async function saveBinaryUpload(env, key, type, buffer) {
  const createdAt = Date.now();
  // A short clip fits in one uploads row.
  if (buffer.byteLength <= AUDIO_PART_BYTES) {
    await env.DB.prepare(
      'INSERT INTO uploads (key, type, size, created_at, bytes) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(key, type, buffer.byteLength, createdAt, buffer)
      .run();
    return key;
  }
  // Larger files: metadata row (empty payload) plus ordered parts, written in
  // one D1 batch so a failed upload leaves nothing behind. The /img function
  // and owner export both join upload_parts back together.
  const statements = [
    env.DB.prepare(
      'INSERT INTO uploads (key, type, size, created_at, bytes) VALUES (?, ?, ?, ?, ?)',
    ).bind(key, type, buffer.byteLength, createdAt, new Uint8Array(0)),
  ];
  for (let offset = 0, part = 0; offset < buffer.byteLength; offset += AUDIO_PART_BYTES, part += 1) {
    statements.push(
      env.DB.prepare('INSERT INTO upload_parts (key, part, bytes) VALUES (?, ?, ?)')
        .bind(key, part, buffer.subarray(offset, Math.min(offset + AUDIO_PART_BYTES, buffer.byteLength))),
    );
  }
  await env.DB.batch(statements);
  return key;
}

async function savePostVideoBuffer(env, buffer, info, prefix = 'postvideo') {
  const key = `${prefix}_${randomToken(8)}.${info.ext}`;
  return saveBinaryUpload(env, key, info.mime, buffer);
}

async function removeUpload(env, key) {
  if (!key) return;
  const text = String(key);
  if (text.startsWith('/') || text.startsWith('data:') || text.startsWith('http')) return;
  try {
    await env.DB.prepare('DELETE FROM upload_parts WHERE key = ?').bind(text).run();
  } catch {
    /* older databases may not have the parts table */
  }
  try {
    await env.DB.prepare('DELETE FROM uploads WHERE key = ?').bind(text).run();
  } catch {
    /* already gone */
  }
}

/* ------------------------------------------------------------------ */
/* Media tools: duplicates, health, storage                            */
/* ------------------------------------------------------------------ */

const MEDIA_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{3,150}$/;

function normalizeFingerprint(value) {
  const text = String(value || '').trim().toLowerCase();
  return /^[0-9a-f]{16,128}$/.test(text) ? text : '';
}

/** True when this key still has a stored row (its bytes exist). */
async function mediaKeyExists(env, key) {
  if (!key || !MEDIA_KEY_RE.test(String(key))) return false;
  try {
    const row = await env.DB.prepare('SELECT 1 AS x FROM uploads WHERE key = ?').bind(String(key)).first();
    return !!row;
  } catch {
    return false;
  }
}

/** True when this key is already referenced by something this account owns, so
 *  it may be reused in a new post without uploading the bytes again. */
async function ownedMediaKey(env, userId, key) {
  if (!key || !MEDIA_KEY_RE.test(String(key))) return false;
  const checks = [
    ['SELECT 1 AS x FROM post_media WHERE image = ? AND post_id IN (SELECT id FROM posts WHERE user_id = ?) LIMIT 1', [key, userId]],
    ['SELECT 1 AS x FROM posts WHERE image = ? AND user_id = ? LIMIT 1', [key, userId]],
    ['SELECT 1 AS x FROM message_attachments WHERE key = ? AND message_id IN (SELECT id FROM messages WHERE sender_id = ?) LIMIT 1', [key, userId]],
    ['SELECT 1 AS x FROM songs WHERE (audio = ? OR cover = ?) AND user_id = ? LIMIT 1', [key, key, userId]],
    ['SELECT 1 AS x FROM station_media WHERE (media_key = ? OR image_key = ?) AND user_id = ? LIMIT 1', [key, key, userId]],
    ['SELECT 1 AS x FROM users WHERE avatar = ? AND id = ? LIMIT 1', [key, userId]],
  ];
  for (const [sql, args] of checks) {
    try {
      if (await env.DB.prepare(sql).bind(...args).first()) return true;
    } catch {
      /* a missing optional table simply cannot hold a reference */
    }
  }
  return false;
}

/** Look up the viewer's own stored copies of a content hash. Account-scoped. */
async function lookupDuplicateMedia(_request, env, { user, url }) {
  const hash = normalizeFingerprint(url.searchParams.get('hash'));
  const matches = [];
  if (hash) {
    const postRows = await env.DB.prepare(
      `SELECT pm.id AS media_id, pm.image AS key, pm.width, pm.height, pm.created_at,
              p.id AS post_id, p.caption
         FROM post_media pm JOIN posts p ON p.id = pm.post_id
        WHERE p.user_id = ? AND pm.fingerprint = ?
        ORDER BY pm.id DESC LIMIT 8`,
    ).bind(user.id, hash).all();
    for (const row of postRows.results || []) {
      matches.push({
        scope: 'post', mediaId: Number(row.media_id), key: row.key,
        postId: Number(row.post_id), label: row.caption || '',
        width: row.width || null, height: row.height || null,
        createdAt: row.created_at, url: `/img/${row.key}`,
      });
    }
    const msgRows = await env.DB.prepare(
      `SELECT a.message_id, a.key, a.kind, a.size, a.width, a.height, a.created_at, m.conversation_id
         FROM message_attachments a JOIN messages m ON m.id = a.message_id
        WHERE m.sender_id = ? AND a.fingerprint = ?
        ORDER BY a.message_id DESC LIMIT 8`,
    ).bind(user.id, hash).all();
    for (const row of msgRows.results || []) {
      matches.push({
        scope: 'message', messageId: Number(row.message_id), key: row.key,
        conversationId: Number(row.conversation_id), kind: row.kind,
        size: Number(row.size) || 0, width: row.width || null, height: row.height || null,
        createdAt: row.created_at, url: `/img/${row.key}`,
      });
    }
  }
  return json(200, { hash, matches });
}

/** Read-only existence report for everything this account owns. */
async function mediaHealth(_request, env, { user }) {
  const items = [];
  const keys = new Set();
  const pushSkeleton = (item) => { items.push(item); if (item.key) keys.add(item.key); };
  const postRows = await env.DB.prepare(
    `SELECT pm.id AS media_id, pm.image AS key, pm.created_at, p.id AS post_id, p.caption
       FROM post_media pm JOIN posts p ON p.id = pm.post_id
      WHERE p.user_id = ? ORDER BY pm.id DESC LIMIT 2000`,
  ).bind(user.id).all();
  for (const row of postRows.results || []) {
    pushSkeleton({
      id: `post:${row.media_id}`, scope: 'post', kind: 'image', key: row.key,
      refId: Number(row.post_id), label: row.caption || '', createdAt: row.created_at, size: 0,
    });
  }
  const msgRows = await env.DB.prepare(
    `SELECT a.message_id, a.key, a.thumb, a.kind, a.size, a.created_at, m.conversation_id
       FROM message_attachments a JOIN messages m ON m.id = a.message_id
      WHERE m.sender_id = ? ORDER BY a.message_id DESC LIMIT 2000`,
  ).bind(user.id).all();
  for (const row of msgRows.results || []) {
    pushSkeleton({
      id: `msg:${row.message_id}`, scope: 'message', kind: row.kind || 'file', key: row.key,
      refId: Number(row.conversation_id), messageId: Number(row.message_id),
      label: '', createdAt: row.created_at, size: Number(row.size) || 0,
    });
    if (row.thumb) {
      pushSkeleton({
        id: `msgthumb:${row.message_id}`, scope: 'message-thumb', kind: 'image',
        key: row.thumb, refId: Number(row.conversation_id), messageId: Number(row.message_id),
        label: '', createdAt: row.created_at, size: Number(row.size) || 0,
      });
    }
  }
  const songRows = await env.DB.prepare(
    'SELECT id, title, audio, cover, created_at FROM songs WHERE user_id = ? ORDER BY id DESC LIMIT 500',
  ).bind(user.id).all();
  for (const row of songRows.results || []) {
    pushSkeleton({
      id: `song:${row.id}:audio`, scope: 'song', kind: 'audio', key: row.audio,
      refId: Number(row.id), label: row.title || '', createdAt: row.created_at, size: 0,
    });
    if (row.cover) {
      pushSkeleton({
        id: `song:${row.id}:cover`, scope: 'song-cover', kind: 'image', key: row.cover,
        refId: Number(row.id), label: row.title || '', createdAt: row.created_at, size: 0,
      });
    }
  }
  try {
    const stationRows = await env.DB.prepare(
      'SELECT id, kind, title, media_key, media_mime, image_key, created_at FROM station_media WHERE user_id = ? ORDER BY id DESC LIMIT 500',
    ).bind(user.id).all();
    for (const row of stationRows.results || []) {
      pushSkeleton({
        id: `station:${row.id}:media`, scope: 'station-media', kind: row.kind === 'audio' ? 'audio' : 'video',
        key: row.media_key, mime: row.media_mime || undefined, refId: Number(row.id),
        label: row.title || '', createdAt: row.created_at, size: 0,
      });
      if (row.image_key) {
        pushSkeleton({
          id: `station:${row.id}:image`, scope: 'station-image', kind: 'image', key: row.image_key,
          refId: Number(row.id), label: row.title || '', createdAt: row.created_at, size: 0,
        });
      }
    }
  } catch {
    // Pre-migration database: no Station media table yet.
  }
  // One batched lookup for the live keys, then mark each item.
  const live = new Map();
  const keyList = [...keys].filter((key) => MEDIA_KEY_RE.test(String(key)));
  for (let i = 0; i < keyList.length; i += 50) {
    const chunk = keyList.slice(i, i + 50);
    const marks = chunk.map(() => '?').join(',');
    const result = await env.DB.prepare(`SELECT key, size FROM uploads WHERE key IN (${marks})`)
      .bind(...chunk).all();
    for (const row of result.results || []) live.set(row.key, Number(row.size) || 0);
  }
  const summary = { total: items.length, ok: 0, missing: 0, invalid: 0 };
  for (const item of items) {
    const invalid = !item.key || !MEDIA_KEY_RE.test(String(item.key));
    const exists = !invalid && live.has(item.key);
    item.status = invalid ? 'invalid' : exists ? 'ok' : 'missing';
    if (exists && !item.size) item.size = live.get(item.key) || 0;
    summary[item.status] += 1;
  }
  return json(200, { checkedAt: Date.now(), summary, items });
}

/** Read-only storage breakdown by rough category; shared keys counted once. */
async function storageBreakdown(_request, env, { user }) {
  const seen = new Map();
  const counts = { images: 0, media: 0, documents: 0, other: 0 };
  const sizes = { images: 0, media: 0, documents: 0, other: 0 };
  const entries = [];
  const note = (key, category, knownSize) => {
    if (!key || seen.has(String(key))) return;
    seen.set(String(key), category);
    entries.push({ key: String(key), category, knownSize: Number(knownSize) || 0 });
  };
  const attachmentCategory = (kind) => (
    kind === 'video' || kind === 'videoNote' || kind === 'audio' || kind === 'voice' ? 'media'
      : kind === 'image' ? 'images'
        : kind === 'file' ? 'documents' : 'other'
  );
  const postRows = await env.DB.prepare(
    'SELECT image FROM post_media WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)',
  ).bind(user.id).all();
  for (const row of postRows.results || []) note(row.image, 'images');
  const msgRows = await env.DB.prepare(
    `SELECT a.kind, a.key, a.thumb, a.size FROM message_attachments a
       JOIN messages m ON m.id = a.message_id WHERE m.sender_id = ?`,
  ).bind(user.id).all();
  for (const row of msgRows.results || []) {
    note(row.key, attachmentCategory(row.kind), row.size);
    if (row.thumb) note(row.thumb, 'images');
  }
  const userRow2 = await env.DB.prepare('SELECT avatar FROM users WHERE id = ?').bind(user.id).first();
  note(userRow2 && userRow2.avatar, 'images');
  const songRows = await env.DB.prepare('SELECT audio, cover FROM songs WHERE user_id = ?').bind(user.id).all();
  for (const row of songRows.results || []) {
    note(row.audio, 'media');
    note(row.cover, 'images');
  }
  try {
    const stationRows = await env.DB.prepare(
      'SELECT media_key, image_key, media_size, image_size FROM station_media WHERE user_id = ?',
    ).bind(user.id).all();
    for (const row of stationRows.results || []) {
      note(row.media_key, 'media', row.media_size);
      note(row.image_key, 'images', row.image_size);
    }
  } catch {
    // Pre-migration database: no Station media table yet.
  }
  try {
    const windowRows = await env.DB.prepare(
      'SELECT image_key FROM window_entries WHERE user_id = ? AND deleted_at IS NULL',
    ).bind(user.id).all();
    for (const row of windowRows.results || []) note(row.image_key, 'images');
  } catch {
    // Pre-migration database: no Window of the Day tables yet.
  }
  try {
    // Every stored roll frame counts toward the account's storage, whether it
    // is still collecting, under review, or published. Keys reused by the
    // published post's media rows are deduplicated by `seen` above.
    const rollRows = await env.DB.prepare(
      'SELECT image_key FROM roll_frames WHERE user_id = ?',
    ).bind(user.id).all();
    for (const row of rollRows.results || []) note(row.image_key, 'images');
  } catch {
    // Pre-migration database: no Roll of 20 tables yet.
  }
  const live = new Map();
  const keyList = entries.map((entry) => entry.key).filter((key) => MEDIA_KEY_RE.test(key));
  for (let i = 0; i < keyList.length; i += 50) {
    const chunk = keyList.slice(i, i + 50);
    const marks = chunk.map(() => '?').join(',');
    const result = await env.DB.prepare(`SELECT key, size FROM uploads WHERE key IN (${marks})`)
      .bind(...chunk).all();
    for (const row of result.results || []) live.set(row.key, Number(row.size) || 0);
  }
  let unknownSizes = 0;
  const largest = [];
  for (const entry of entries) {
    counts[entry.category] += 1;
    const size = live.has(entry.key) ? live.get(entry.key) : entry.knownSize;
    if (!size) unknownSizes += 1;
    else largest.push({ key: entry.key, category: entry.category, size });
    sizes[entry.category] += size;
  }
  const total = { count: 0, size: 0 };
  for (const category of Object.keys(counts)) {
    total.count += counts[category];
    total.size += sizes[category];
  }
  largest.sort((a, b) => b.size - a.size);
  return json(200, { counts, sizes, total, largest: largest.slice(0, 8), unknownSizes, checkedAt: Date.now() });
}

/* ------------------------------------------------------------------ */
/* Window of the Day                                                   */
/* ------------------------------------------------------------------ */

const WINDOW_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** SQL predicate that hides window photos removed by moderation until an
 *  accepted appeal restores them. */
const liveWindowClause = (alias = 'wp') =>
  `NOT EXISTS (SELECT 1 FROM window_removals wr WHERE wr.photo_id = ${alias}.id AND wr.restored_at IS NULL)`;

const WINDOW_PHOTO_SELECT = `SELECT wp.*, u.username AS author_username, u.display_name AS author_display_name,
         u.avatar AS author_avatar, u.is_creator AS author_is_creator, u.deleted_at AS author_deleted_at,
         ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS author_creator_hidden
    FROM window_entries wp JOIN users u ON u.id = wp.user_id`;

async function windowPhotoIsRemoved(env, photoId) {
  try {
    const row = await env.DB.prepare(
      'SELECT 1 AS x FROM window_removals WHERE photo_id = ? AND restored_at IS NULL LIMIT 1',
    ).bind(photoId).first();
    return !!row;
  } catch {
    return false;
  }
}

async function getWindowDay(env, day) {
  try {
    return (await env.DB.prepare('SELECT * FROM window_days WHERE day = ?').bind(day).first()) || null;
  } catch {
    return null;
  }
}

/** Lazily create the row for one Asia/Tehran day. The random window time is
 *  picked on the first insert and never changes for that day. */
async function ensureWindowDay(env, day) {
  const existing = await getWindowDay(env, day);
  if (existing) return existing;
  const stamp = Date.now();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO window_days (day, window_at, notified_at, push_cursor, push_done, created_at)
     VALUES (?, ?, NULL, 0, 0, ?)`,
  ).bind(day, windowAtForDay(day), stamp).run();
  return getWindowDay(env, day);
}

/** Which day's window is open (or next) at `stamp`, shared by every user. */
async function activeWindowDay(env, stamp = Date.now()) {
  const today = tehranDayKey(stamp);
  const tomorrow = addDays(today, 1);
  const todayRow = await ensureWindowDay(env, today);
  const tomorrowRow = await ensureWindowDay(env, tomorrow);
  if (stamp >= Number(todayRow.window_at)) {
    return {
      day: today, open: true,
      windowAt: Number(todayRow.window_at), nextWindowAt: Number(tomorrowRow.window_at),
    };
  }
  const yesterday = addDays(today, -1);
  const yesterdayRow = await getWindowDay(env, yesterday);
  if (yesterdayRow && stamp >= Number(yesterdayRow.window_at)) {
    return {
      day: yesterday, open: true,
      windowAt: Number(yesterdayRow.window_at), nextWindowAt: Number(todayRow.window_at),
    };
  }
  return {
    day: today, open: false,
    windowAt: Number(todayRow.window_at), nextWindowAt: Number(todayRow.window_at),
  };
}

/** SQL visibility rules for a day's photos: live, not removed, active author,
 *  and (for signed-in viewers) no mute in either direction. */
function windowPhotoVisibility(day, viewerId, stamp) {
  const clauses = [
    'wp.day = ?',
    'wp.deleted_at IS NULL',
    liveWindowClause('wp'),
    'u.deleted_at IS NULL',
    'u.deactivated_at IS NULL',
    `NOT EXISTS (
       SELECT 1 FROM user_restrictions ur
        WHERE ur.user_id = wp.user_id AND ur.kind = 'suspension'
          AND ur.lifted_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > ?)
     )`,
  ];
  const params = [day, stamp];
  if (viewerId) {
    clauses.push(mutedAuthorClause('wp.user_id'));
    params.push(viewerId, stamp);
    clauses.push(
      `wp.user_id NOT IN (
         SELECT m.user_id FROM mutes m
         LEFT JOIN mute_expiries e ON e.user_id = m.user_id AND e.muted_id = m.muted_id
         WHERE m.muted_id = ? AND (e.expires_at IS NULL OR e.expires_at > ?)
       )`,
    );
    params.push(viewerId, stamp);
  }
  return { clauses, params };
}

function windowPhotoView(row, viewerId, windowAt) {
  const authorDeleted = !!row.author_deleted_at;
  const creator = creatorDisplay(row.author_is_creator, row.author_creator_hidden, viewerId, row.user_id);
  return {
    id: Number(row.id),
    day: row.day,
    image: mediaUrl(row.image_key),
    caption: row.caption || '',
    createdAt: row.created_at,
    late: windowAt !== null && windowAt !== undefined ? isWindowPhotoLate(row.created_at, windowAt) : false,
    isMine: !!viewerId && Number(viewerId) === Number(row.user_id),
    author: {
      id: Number(row.user_id),
      username: row.author_username || '',
      displayName: authorDeleted ? '' : row.author_display_name || row.author_username || '',
      avatar: authorDeleted ? null : mediaUrl(row.author_avatar),
      isCreator: creator.isCreator,
      role: creator.role,
      flowerBadge: authorDeleted ? null : flowerBadgeFromRow(row),
    },
  };
}

/** The signed-in owner's own slot for a day, including deleted/removed state. */
async function windowOwnPhotoView(env, row, windowAt) {
  const removed = await windowPhotoIsRemoved(env, row.id);
  const deleted = !!row.deleted_at;
  let removedReason = '';
  if (removed) {
    const removal = await env.DB.prepare('SELECT removed_reason FROM window_removals WHERE photo_id = ?')
      .bind(row.id).first();
    removedReason = removal ? removal.removed_reason || '' : '';
  }
  return {
    id: Number(row.id),
    day: row.day,
    status: deleted ? 'deleted' : removed ? 'removed' : 'live',
    image: (deleted || removed) ? null : mediaUrl(row.image_key),
    caption: row.caption || '',
    createdAt: row.created_at,
    late: isWindowPhotoLate(row.created_at, windowAt),
    removedReason,
  };
}

async function countVisibleWindowPhotos(env, day, viewerId, stamp) {
  const { clauses, params } = windowPhotoVisibility(day, viewerId, stamp);
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM window_entries wp JOIN users u ON u.id = wp.user_id WHERE ${clauses.join(' AND ')}`,
  ).bind(...params).first();
  return Number(row && row.n) || 0;
}

/** Quota for one account's day. `unlimited` comes only from the stored
 *  users.is_creator flag, never from a username or client value. Deleted and
 *  moderator-removed entries still count towards the daily limit. */
async function windowQuotaFor(env, userId, day) {
  const account = await env.DB.prepare('SELECT is_creator FROM users WHERE id = ?').bind(userId).first();
  const unlimited = Number(account && account.is_creator) === 1;
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM window_entries WHERE user_id = ? AND day = ?')
    .bind(userId, day).first();
  const used = Number(row && row.n) || 0;
  return {
    unlimited,
    used,
    limit: unlimited ? null : WINDOW_DAILY_LIMIT,
    remaining: unlimited ? null : Math.max(0, WINDOW_DAILY_LIMIT - used),
  };
}

async function windowStateFor(env, userId, stamp = Date.now()) {
  const active = await activeWindowDay(env, stamp);
  const mineRows = await env.DB.prepare(
    'SELECT * FROM window_entries WHERE user_id = ? AND day = ? ORDER BY id ASC',
  ).bind(userId, active.day).all();
  const quota = await windowQuotaFor(env, userId, active.day);
  const mine = [];
  for (const row of mineRows.results || []) mine.push(await windowOwnPhotoView(env, row, active.windowAt));
  const count = await countVisibleWindowPhotos(env, active.day, userId, stamp);
  return {
    serverNow: stamp,
    day: active.day,
    open: active.open,
    windowAt: active.windowAt,
    lateAfter: active.windowAt + WINDOW_LATE_AFTER_MS,
    nextWindowAt: active.nextWindowAt,
    late: active.open && isWindowPhotoLate(stamp, active.windowAt),
    mine,
    used: quota.used,
    limit: quota.limit,
    remaining: quota.remaining,
    count,
    canSubmit: active.open && (quota.unlimited || quota.used < WINDOW_DAILY_LIMIT),
  };
}

/** Tiny badge state for the Home header dot. Rides on /api/sync so the
 *  header adds no polling request of its own. Returns null on a database
 *  that has not received migration 20270102 yet. */
async function windowBadgeFor(env, userId, stamp = Date.now()) {
  try {
    const active = await activeWindowDay(env, stamp);
    const quota = await windowQuotaFor(env, userId, active.day);
    return {
      open: !!active.open,
      canSubmit: !!active.open && (quota.unlimited || quota.used < WINDOW_DAILY_LIMIT),
    };
  } catch {
    return null;
  }
}

async function getWindowState(_request, env, { user }) {
  return json(200, { window: await windowStateFor(env, user.id) });
}

async function listWindowPhotos(_request, env, { user, url }) {
  const stamp = Date.now();
  const active = await activeWindowDay(env, stamp);
  const requested = String(url.searchParams.get('day') || '');
  const day = WINDOW_DAY_RE.test(requested) ? requested : active.day;
  const dayRow = day === active.day ? { window_at: active.windowAt } : await getWindowDay(env, day);
  const windowAt = dayRow ? Number(dayRow.window_at) : null;
  const limit = Math.min(48, Math.max(1, Number(url.searchParams.get('limit')) || WINDOW_PAGE_SIZE));
  const before = Number(url.searchParams.get('before')) || null;
  const { clauses, params } = windowPhotoVisibility(day, user.id, stamp);
  if (before) {
    clauses.push('wp.id < ?');
    params.push(before);
  }
  const rows = await env.DB.prepare(
    `${WINDOW_PHOTO_SELECT}
      WHERE ${clauses.join(' AND ')}
      ORDER BY wp.id DESC LIMIT ?`,
  ).bind(...params, limit).all();
  const list = rows.results || [];
  const nextBefore = list.length === limit ? Number(list[list.length - 1].id) : null;
  const count = await countVisibleWindowPhotos(env, day, user.id, stamp);
  return json(200, {
    day,
    windowAt,
    photos: list.map((row) => windowPhotoView(row, user.id, windowAt)),
    nextBefore,
    count,
  });
}

async function getWindowPhoto(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = id ? await env.DB.prepare('SELECT * FROM window_entries WHERE id = ?').bind(id).first() : null;
  if (!row || row.deleted_at) throw new HttpError(404, 'That window photo is gone.');
  const dayRow = await getWindowDay(env, row.day);
  const windowAt = dayRow ? Number(dayRow.window_at) : null;
  const { clauses, params: queryParams } = windowPhotoVisibility(row.day, user.id, Date.now());
  clauses.push('wp.id = ?');
  queryParams.push(id);
  const visible = await env.DB.prepare(
    `${WINDOW_PHOTO_SELECT}
      WHERE ${clauses.join(' AND ')} LIMIT 1`,
  ).bind(...queryParams).first();
  if (!visible) throw new HttpError(404, 'That window photo is gone.');
  return json(200, { photo: windowPhotoView(visible, user.id, windowAt) });
}

/** Strip EXIF/GPS/text metadata, then store the photo as one uploads row. */
async function saveWindowUpload(env, bytes) {
  const stripped = stripImageMetadata(bytes);
  const ext = detectImage(stripped);
  if (!ext) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  if (stripped.byteLength > WINDOW_MAX_IMAGE_BYTES) {
    throw new HttpError(413, 'That photo is too large. Please choose one under 1.8 MB.');
  }
  const key = `window_${randomToken(8)}.${ext}`;
  await env.DB.prepare(
    'INSERT INTO uploads (key, type, size, created_at, bytes) VALUES (?, ?, ?, ?, ?)',
  ).bind(key, MIME_BY_EXT[ext], stripped.byteLength, Date.now(), stripped).run();
  return key;
}

async function createWindowPhoto(request, env, { user }) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.includes('multipart/form-data')) {
    throw new HttpError(400, 'Choose a photo from your window.');
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, 'Choose a photo from your window.');
  }
  const rawFile = form.get('image') || form.get('photo');
  const file = rawFile && typeof rawFile !== 'string' && rawFile.size > 0 ? rawFile : null;
  if (!file) throw new HttpError(400, 'Choose a photo from your window.');
  if (file.size > WINDOW_MAX_IMAGE_BYTES) {
    throw new HttpError(413, 'That photo is too large. Please choose one under 1.8 MB.');
  }
  const buffer = new Uint8Array(await file.arrayBuffer());
  if (!detectImage(buffer)) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  const caption = clampText(String(form.get('caption') ?? '').replace(/\s+/g, ' '), WINDOW_CAPTION_MAX);
  const stamp = Date.now();
  const state = await windowStateFor(env, user.id, stamp);
  if (!state.open) throw new HttpError(403, 'The window is not open right now.', 'WINDOW_CLOSED');
  if (!state.canSubmit) throw new HttpError(409, WINDOW_LIMIT_MESSAGE, 'WINDOW_LIMIT_REACHED');
  const key = await saveWindowUpload(env, buffer);
  let photoId;
  try {
    // Read the unlimited flag from users.is_creator and enforce the daily limit
    // inside this single atomic insert, so two simultaneous uploads cannot both
    // slip past the count. All rows count, including deleted/removed ones.
    const account = await env.DB.prepare('SELECT is_creator FROM users WHERE id = ?').bind(user.id).first();
    const unlimited = Number(account && account.is_creator) === 1 ? 1 : 0;
    const result = await env.DB.prepare(
      `INSERT INTO window_entries (user_id, day, image_key, caption, created_at)
       SELECT ?, ?, ?, ?, ?
        WHERE ? = 1
           OR (SELECT COUNT(*) FROM window_entries WHERE user_id = ? AND day = ?) < ?`,
    ).bind(user.id, state.day, key, caption, stamp, unlimited, user.id, state.day, WINDOW_DAILY_LIMIT).run();
    if (Number(result.meta && result.meta.changes) === 0) {
      throw new HttpError(409, WINDOW_LIMIT_MESSAGE, 'WINDOW_LIMIT_REACHED');
    }
    photoId = Number(result.meta.last_row_id);
  } catch (error) {
    await removeUpload(env, key);
    throw error;
  }
  const row = await env.DB.prepare(`${WINDOW_PHOTO_SELECT} WHERE wp.id = ?`).bind(photoId).first();
  return json(201, {
    photo: windowPhotoView(row, user.id, state.windowAt),
    window: await windowStateFor(env, user.id),
  });
}

async function deleteWindowPhoto(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = id ? await env.DB.prepare('SELECT * FROM window_entries WHERE id = ?').bind(id).first() : null;
  if (!row || row.deleted_at) throw new HttpError(404, 'That window photo is gone.');
  if (Number(row.user_id) !== Number(user.id)) throw new HttpError(403, 'That is not your window photo.');
  await env.DB.prepare('UPDATE window_entries SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
    .bind(Date.now(), id).run();
  await removeUpload(env, row.image_key);
  return json(200, { ok: true, window: await windowStateFor(env, user.id) });
}

/* ------------------------------------------------------------------ */
/* My Flower                                                           */
/* ------------------------------------------------------------------ */

async function flowerVisibilityFor(env, userId) {
  const row = await env.DB.prepare('SELECT visibility FROM flower_garden_settings WHERE user_id = ?')
    .bind(userId).first();
  return row && isValidFlowerVisibility(row.visibility)
    ? row.visibility
    : FLOWER_GARDEN_VISIBILITY.ONLY_ME;
}

async function flowerStateFor(env, userId, stamp = Date.now()) {
  const today = tehranDayKey(stamp);
  const activeRow = (await env.DB.prepare(
    'SELECT * FROM user_flowers WHERE user_id = ? AND moved_at IS NULL',
  ).bind(userId).first()) || null;
  const gardenRows = await env.DB.prepare(
    'SELECT * FROM user_flowers WHERE user_id = ? AND moved_at IS NOT NULL ORDER BY moved_at DESC, id DESC',
  ).bind(userId).all();
  return {
    today,
    active: flowerClientView(activeRow, today),
    garden: (gardenRows.results || []).map((row) => flowerClientView(row, today)),
    visibility: await flowerVisibilityFor(env, userId),
  };
}

async function getFlowerState(_request, env, { user }) {
  return json(200, { flower: await flowerStateFor(env, user.id) });
}

async function pickFlower(request, env, { user }) {
  const body = await readJson(request);
  const species = String(body.species ?? '');
  if (!isValidFlowerSpecies(species)) throw new HttpError(400, 'Choose a valid flower.', 'FLOWER_INVALID_SPECIES');
  const stamp = Date.now();
  const result = await env.DB.prepare(
    `INSERT INTO user_flowers
       (user_id, species, color, water_count, last_watered_day, planted_at, created_at, updated_at)
     SELECT ?, ?, 'natural', 0, '', ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM user_flowers WHERE user_id = ? AND moved_at IS NULL)`,
  ).bind(user.id, species, stamp, stamp, stamp, user.id).run();
  if (Number(result.meta && result.meta.changes) === 0) {
    throw new HttpError(409, 'You already have a flower growing.', 'FLOWER_ACTIVE_EXISTS');
  }
  return json(201, { flower: await flowerStateFor(env, user.id) });
}

async function waterFlower(_request, env, { user }) {
  const stamp = Date.now();
  const today = tehranDayKey(stamp);
  const result = await env.DB.prepare(
    `UPDATE user_flowers
        SET water_count = water_count + 1,
            last_watered_day = ?,
            bloomed_at = CASE WHEN water_count + 1 >= ? AND bloomed_at IS NULL THEN ? ELSE bloomed_at END,
            updated_at = ?
      WHERE user_id = ? AND moved_at IS NULL AND water_count < ? AND last_watered_day <> ?`,
  ).bind(today, FLOWER_BLOOM_AT, stamp, stamp, user.id, FLOWER_BLOOM_AT, today).run();
  if (Number(result.meta && result.meta.changes) === 0) {
    const active = await env.DB.prepare('SELECT * FROM user_flowers WHERE user_id = ? AND moved_at IS NULL')
      .bind(user.id).first();
    if (!active) throw new HttpError(404, 'You do not have a flower growing.', 'FLOWER_NONE');
    if (Number(active.water_count) >= FLOWER_BLOOM_AT) {
      throw new HttpError(409, 'This flower is already in bloom.', 'FLOWER_BLOOMED');
    }
    if (active.last_watered_day === today) {
      throw new HttpError(409, 'You already watered this flower today.', 'FLOWER_ALREADY_WATERED');
    }
    throw new HttpError(409, 'This flower cannot be watered right now.', 'FLOWER_NOT_WATERABLE');
  }
  return json(200, { flower: await flowerStateFor(env, user.id) });
}

async function setFlowerColor(request, env, { user }) {
  const body = await readJson(request);
  const color = String(body.color ?? '');
  if (!isValidFlowerColor(color)) throw new HttpError(400, 'Choose a valid colour.', 'FLOWER_INVALID_COLOR');
  const result = await env.DB.prepare(
    'UPDATE user_flowers SET color = ?, updated_at = ? WHERE user_id = ? AND moved_at IS NULL',
  ).bind(color, Date.now(), user.id).run();
  if (Number(result.meta && result.meta.changes) === 0) {
    throw new HttpError(404, 'You do not have a flower growing.', 'FLOWER_NONE');
  }
  return json(200, { flower: await flowerStateFor(env, user.id) });
}

async function moveFlowerToGarden(_request, env, { user }) {
  const stamp = Date.now();
  const result = await env.DB.prepare(
    `UPDATE user_flowers
        SET moved_at = ?, bloomed_at = COALESCE(bloomed_at, ?), updated_at = ?
      WHERE user_id = ? AND moved_at IS NULL AND water_count >= ?`,
  ).bind(stamp, stamp, stamp, user.id, FLOWER_BLOOM_AT).run();
  if (Number(result.meta && result.meta.changes) === 0) {
    const active = await env.DB.prepare('SELECT id FROM user_flowers WHERE user_id = ? AND moved_at IS NULL')
      .bind(user.id).first();
    if (!active) throw new HttpError(404, 'You do not have a flower growing.', 'FLOWER_NONE');
    throw new HttpError(409, 'This flower has not bloomed yet.', 'FLOWER_NOT_BLOOMED');
  }
  return json(200, { flower: await flowerStateFor(env, user.id) });
}

async function setGardenVisibility(request, env, { user }) {
  const body = await readJson(request);
  const visibility = String(body.visibility ?? '');
  if (!isValidFlowerVisibility(visibility)) {
    throw new HttpError(400, 'Choose a valid garden visibility.', 'GARDEN_INVALID_VISIBILITY');
  }
  await env.DB.prepare(
    `INSERT INTO flower_garden_settings (user_id, visibility, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET visibility = excluded.visibility, updated_at = excluded.updated_at`,
  ).bind(user.id, visibility, Date.now()).run();
  return json(200, { flower: await flowerStateFor(env, user.id) });
}

async function getUserGarden(_request, env, { user, params }) {
  const target = await userByName(env, params.username);
  if (!target || target.deleted_at || target.deactivated_at) {
    throw new HttpError(404, 'That profile does not exist.');
  }
  const viewerId = user ? user.id : null;
  const owner = !!viewerId && Number(viewerId) === Number(target.id);
  const visibility = await flowerVisibilityFor(env, target.id);
  if (!owner && visibility !== FLOWER_GARDEN_VISIBILITY.EVERYONE) {
    throw new HttpError(403, 'This garden is private.', 'GARDEN_PRIVATE');
  }
  const today = tehranDayKey();
  const rows = await env.DB.prepare(
    'SELECT * FROM user_flowers WHERE user_id = ? AND moved_at IS NOT NULL ORDER BY moved_at DESC, id DESC',
  ).bind(target.id).all();
  const profileModeration = owner ? await moderationStateFor(env, target.id) : null;
  const ownerPresence = owner ? await presenceSettingsFor(env, target.id) : null;
  return json(200, {
    owner: {
      ...publicUser(target, viewerId, profileModeration, ownerPresence),
      relation: await relationBetween(env, viewerId, target.id),
    },
    visibility,
    canEdit: owner,
    today,
    flowers: (rows.results || []).map((row) => flowerClientView(row, today)),
  });
}

/* ------------------------------------------------------------------ */
/* Roll of 20                                                          */
/* ------------------------------------------------------------------ */

/** D1 can hand a BLOB back as an ArrayBuffer, a typed array, or a number array. */
function bytesFromD1(value) {
  if (value == null) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value);
  return null;
}

/** The single collecting/developed roll for an account, if any. */
async function rollActiveFor(env, userId) {
  return (await env.DB.prepare(
    'SELECT * FROM rolls WHERE user_id = ? AND status IN (?, ?) ORDER BY id DESC LIMIT 1',
  ).bind(userId, ...ROLL_ACTIVE_STATUSES).first()) || null;
}

async function rollFramesFor(env, rollId) {
  const result = await env.DB.prepare(
    'SELECT * FROM roll_frames WHERE roll_id = ? ORDER BY position ASC, id ASC',
  ).bind(rollId).all();
  return result.results || [];
}

function rollFrameView(row) {
  const id = Number(row.id);
  return {
    id,
    position: Number(row.position),
    url: `/api/roll/frames/${id}/image`,
    width: row.width || null,
    height: row.height || null,
  };
}

/** The owner-only view of their latest roll. While collecting it carries ONLY
 *  the frame counter: no ids, keys, URLs or thumbnails ever leave the server
 *  before the roll is full. Once developed the owner sees every frame through
 *  the authenticated frame endpoint. A published roll is only reported while
 *  its film-strip post is still live. */
async function rollStateFor(env, userId) {
  const latest = (await env.DB.prepare(
    'SELECT * FROM rolls WHERE user_id = ? ORDER BY id DESC LIMIT 1',
  ).bind(userId).first()) || null;
  if (!latest) return { roll: null };
  if (latest.status === ROLL_STATUS.collecting) {
    const row = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM roll_frames WHERE roll_id = ?',
    ).bind(latest.id).first();
    return {
      roll: { id: Number(latest.id), status: ROLL_STATUS.collecting, count: Number(row && row.n) || 0, size: ROLL_SIZE },
    };
  }
  if (latest.status === ROLL_STATUS.developed) {
    const frames = await rollFramesFor(env, latest.id);
    return {
      roll: {
        id: Number(latest.id),
        status: ROLL_STATUS.developed,
        count: frames.length,
        size: ROLL_SIZE,
        developedAt: latest.developed_at,
        frames: frames.map(rollFrameView),
      },
    };
  }
  if (latest.status === ROLL_STATUS.published && latest.post_id) {
    let live = false;
    try {
      const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ?').bind(latest.post_id).first();
      live = !!post && Number(post.user_id) === Number(userId) && !(await postIsRemoved(env, post.id));
    } catch {
      live = false;
    }
    if (!live) return { roll: null };
    const frames = await rollFramesFor(env, latest.id);
    return {
      roll: {
        id: Number(latest.id),
        status: ROLL_STATUS.published,
        count: frames.length,
        size: ROLL_SIZE,
        publishedAt: latest.published_at,
        publishedPostId: Number(latest.post_id),
      },
    };
  }
  return { roll: null };
}

async function getRoll(_request, env, { user }) {
  try {
    return json(200, await rollStateFor(env, user.id));
  } catch (error) {
    // A database that has not received migration 20270103 yet simply has no roll.
    if (/no such table/i.test(String(error && error.message))) return json(200, { roll: null });
    throw error;
  }
}

const parseRollDim = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(20000, Math.round(n)) : null;
};

/** Strip EXIF/GPS/text metadata, then store one frame as a single uploads row. */
async function saveRollUpload(env, bytes) {
  const stripped = stripImageMetadata(bytes);
  const ext = detectImage(stripped);
  if (!ext) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  if (stripped.byteLength > ROLL_MAX_FRAME_BYTES) {
    throw new HttpError(413, 'That photo is too large. Please choose one under 1.8 MB.');
  }
  const key = `roll_${randomToken(8)}.${ext}`;
  await env.DB.prepare(
    'INSERT INTO uploads (key, type, size, created_at, bytes) VALUES (?, ?, ?, ?, ?)',
  ).bind(key, MIME_BY_EXT[ext], stripped.byteLength, Date.now(), stripped).run();
  return key;
}

async function createRollFrame(request, env, { user, url, context }) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.includes('multipart/form-data')) {
    throw new HttpError(400, 'Choose a photo to add to your roll.');
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, 'Choose a photo to add to your roll.');
  }
  const candidates = [];
  for (const name of ['image', 'photo']) {
    const value = form.get(name);
    if (value && typeof value !== 'string' && value.size > 0) candidates.push(value);
  }
  for (const value of form.values()) {
    if (value && typeof value !== 'string' && value.size > 0 && !candidates.includes(value)) {
      candidates.push(value);
    }
  }
  const file = candidates[0] || null;
  if (!file) throw new HttpError(400, 'Choose a photo to add to your roll.');
  if (file.size > ROLL_MAX_FRAME_BYTES) {
    throw new HttpError(413, 'That photo is too large. Please choose one under 1.8 MB.');
  }
  const buffer = new Uint8Array(await file.arrayBuffer());
  if (!detectImage(buffer)) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  const width = parseRollDim(form.get('width'));
  const height = parseRollDim(form.get('height'));
  const stamp = Date.now();
  let roll = await rollActiveFor(env, user.id);
  if (roll && roll.status !== ROLL_STATUS.collecting) {
    throw new HttpError(409, 'Your roll is full. Publish or discard it before starting a new one.', 'ROLL_FULL');
  }
  if (!roll) {
    try {
      const created = await env.DB.prepare(
        'INSERT INTO rolls (user_id, status, created_at, updated_at) VALUES (?, ?, ?, ?)',
      ).bind(user.id, ROLL_STATUS.collecting, stamp, stamp).run();
      roll = await env.DB.prepare('SELECT * FROM rolls WHERE id = ?').bind(Number(created.meta.last_row_id)).first();
    } catch (error) {
      // The partial unique index lost a race: use the roll that won.
      roll = await rollActiveFor(env, user.id);
      if (!roll) throw error;
      if (roll.status !== ROLL_STATUS.collecting) {
        throw new HttpError(409, 'Your roll is full. Publish or discard it before starting a new one.', 'ROLL_FULL');
      }
    }
  }
  const existing = await rollFramesFor(env, roll.id);
  if (existing.length >= ROLL_SIZE) {
    throw new HttpError(409, 'Your roll is full. Publish or discard it before starting a new one.', 'ROLL_FULL');
  }
  const key = await saveRollUpload(env, buffer);
  let frameId;
  try {
    const inserted = await env.DB.prepare(
      `INSERT INTO roll_frames (roll_id, user_id, position, image_key, width, height, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(roll.id, user.id, existing.length, key, width, height, stamp).run();
    frameId = Number(inserted.meta.last_row_id);
    await env.DB.prepare('UPDATE rolls SET updated_at = ? WHERE id = ?').bind(stamp, roll.id).run();
  } catch (error) {
    await removeUpload(env, key);
    throw error;
  }
  if (existing.length + 1 >= ROLL_SIZE && frameId) {
    const developed = await env.DB.prepare(
      'UPDATE rolls SET status = ?, developed_at = ?, updated_at = ? WHERE id = ? AND status = ?',
    ).bind(ROLL_STATUS.developed, stamp, stamp, roll.id, ROLL_STATUS.collecting).run();
    if (Number(developed.meta && developed.meta.changes)) {
      const origin = url.origin;
      const delivery = deliverTypedPush(env, user.id, 'rollDeveloped', ({ lang, origin: base }) => rollDevelopedNotification({
        rollId: roll.id,
        origin: base || origin,
        navigate: `${base || origin}/#/roll`,
        lang,
      }), { notifType: 'roll_developed', origin }).catch(() => {});
      if (context && typeof context.waitUntil === 'function') context.waitUntil(delivery);
      else await delivery;
    }
  }
  return json(201, await rollStateFor(env, user.id));
}

/** Owner-only review endpoint for a developed/published frame. Frame bytes are
 *  never reachable before the roll is full: collecting rolls, other accounts
 *  and signed-out callers all get the same 404. */
async function rollFrameImage(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = id ? await env.DB.prepare(
    `SELECT f.*, r.status AS roll_status, r.user_id AS roll_user_id
       FROM roll_frames f JOIN rolls r ON r.id = f.roll_id WHERE f.id = ?`,
  ).bind(id).first() : null;
  const allowed = row
    && Number(row.roll_user_id) === Number(user.id)
    && (row.roll_status === ROLL_STATUS.developed || row.roll_status === ROLL_STATUS.published);
  if (!allowed) throw new HttpError(404, 'That frame is not ready to view.', 'ROLL_NOT_READY');
  const upload = await env.DB.prepare('SELECT bytes FROM uploads WHERE key = ?').bind(row.image_key).first();
  const bytes = upload ? bytesFromD1(upload.bytes) : null;
  if (!bytes || !bytes.byteLength) throw new HttpError(404, 'That frame is not ready to view.', 'ROLL_NOT_READY');
  const ext = String(row.image_key).split('.').pop().toLowerCase();
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': MIME_BY_EXT[ext] || 'application/octet-stream',
      'content-length': String(bytes.byteLength),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function deleteRollFrame(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = id ? await env.DB.prepare(
    `SELECT f.*, r.status AS roll_status, r.user_id AS roll_user_id
       FROM roll_frames f JOIN rolls r ON r.id = f.roll_id WHERE f.id = ?`,
  ).bind(id).first() : null;
  if (!row || Number(row.roll_user_id) !== Number(user.id)) {
    throw new HttpError(404, 'That frame is not in your roll.', 'ROLL_FRAME_MISSING');
  }
  if (row.roll_status === ROLL_STATUS.collecting) {
    throw new HttpError(409, 'Your roll is still filling up.', 'ROLL_NOT_DEVELOPED');
  }
  if (row.roll_status === ROLL_STATUS.published) {
    throw new HttpError(409, 'A published roll cannot be changed.', 'ROLL_PUBLISHED');
  }
  if (row.roll_status !== ROLL_STATUS.developed) {
    throw new HttpError(404, 'That frame is not in your roll.', 'ROLL_FRAME_MISSING');
  }
  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM roll_frames WHERE roll_id = ?',
  ).bind(row.roll_id).first();
  if ((Number(countRow && countRow.n) || 0) <= 1) {
    throw new HttpError(409, 'Your roll needs at least one frame.', 'ROLL_EMPTY');
  }
  await env.DB.prepare('DELETE FROM roll_frames WHERE id = ? AND roll_id = ?').bind(row.id, row.roll_id).run();
  await env.DB.prepare('UPDATE rolls SET updated_at = ? WHERE id = ?').bind(Date.now(), row.roll_id).run();
  await removeUpload(env, row.image_key);
  return json(200, await rollStateFor(env, user.id));
}

async function discardRoll(_request, env, { user }) {
  const active = await rollActiveFor(env, user.id);
  if (!active) throw new HttpError(409, 'There is no active roll.', 'ROLL_NONE');
  const frames = await rollFramesFor(env, active.id);
  await env.DB.prepare('DELETE FROM roll_frames WHERE roll_id = ?').bind(active.id).run();
  await env.DB.prepare(
    'UPDATE rolls SET status = ?, updated_at = ? WHERE id = ? AND status IN (?, ?)',
  ).bind(ROLL_STATUS.discarded, Date.now(), active.id, ...ROLL_ACTIVE_STATUSES).run();
  for (const frame of frames) await removeUpload(env, frame.image_key);
  return json(200, { ok: true, roll: null });
}

async function publishRoll(_request, env, { user }) {
  const active = await rollActiveFor(env, user.id);
  if (!active) throw new HttpError(409, 'There is no active roll.', 'ROLL_NONE');
  if (active.status !== ROLL_STATUS.developed) {
    throw new HttpError(409, 'Your roll is still filling up.', 'ROLL_NOT_DEVELOPED');
  }
  const frames = await rollFramesFor(env, active.id);
  if (!frames.length) throw new HttpError(409, 'Your roll needs at least one frame.', 'ROLL_EMPTY');
  if (frames.length > MAX_CAROUSEL_IMAGES) {
    throw new HttpError(409, 'Your roll is too long to publish.');
  }
  const createdAt = Date.now();
  const cover = frames[0];
  let postId;
  try {
    const result = await env.DB.prepare(
      'INSERT INTO posts (user_id, image, width, height, image_crop, caption, article_title, article_body, comments_enabled, preview_disabled, weather, edit_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, ?)',
    ).bind(user.id, cover.image_key, cover.width || null, cover.height || null, '', '', '', '', 0, '', createdAt).run();
    postId = Number(result.meta.last_row_id);
    const claimed = await env.DB.prepare(
      'UPDATE rolls SET status = ?, published_at = ?, post_id = ?, updated_at = ? WHERE id = ? AND status = ?',
    ).bind(ROLL_STATUS.published, createdAt, postId, createdAt, active.id, ROLL_STATUS.developed).run();
    if (!Number(claimed.meta && claimed.meta.changes)) {
      throw new HttpError(409, 'Your roll is still filling up.', 'ROLL_NOT_DEVELOPED');
    }
    await env.DB.batch(frames.map((frame, position) => env.DB.prepare(
      'INSERT INTO post_media (post_id, image, width, height, crop, position, fingerprint, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(
      postId,
      frame.image_key,
      frame.width || null,
      frame.height || null,
      '',
      position,
      '',
      createdAt,
    )));
  } catch (error) {
    if (postId) {
      try {
        await env.DB.prepare(
          'UPDATE rolls SET status = ?, published_at = NULL, post_id = NULL, updated_at = ? WHERE id = ? AND post_id = ? AND status = ?',
        ).bind(ROLL_STATUS.developed, Date.now(), active.id, postId, ROLL_STATUS.published).run();
      } catch { /* ignore */ }
      try { await env.DB.prepare('DELETE FROM post_media WHERE post_id = ?').bind(postId).run(); } catch { /* ignore */ }
      try { await env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(postId).run(); } catch { /* ignore */ }
    }
    throw error;
  }
  const row = await env.DB.prepare(`${POST_SELECT} WHERE p.id = ?`).bind(user.id, user.id, postId).first();
  return json(201, { post: postView(row, null, user.id), ...(await rollStateFor(env, user.id)) });
}

/**
 * Drain one bounded batch of the daily Window of the Day push fan-out. The
 * compare-and-swap on push_cursor makes concurrent ticks safe: only the
 * invocation that reserves a slice delivers it.
 */
export async function tickWindowPush(env, { origin = '', batch = WINDOW_PUSH_BATCH } = {}) {
  const stamp = Date.now();
  let due;
  try {
    due = await env.DB.prepare(
      'SELECT * FROM window_days WHERE push_done = 0 AND window_at <= ? ORDER BY day ASC LIMIT 1',
    ).bind(stamp).first();
  } catch {
    return { processed: 0, delivered: 0, done: false };
  }
  if (!due) return { processed: 0, delivered: 0, done: false };
  const cursor = Number(due.push_cursor) || 0;
  const size = Math.max(1, Number(batch) || WINDOW_PUSH_BATCH);
  let users;
  try {
    const rows = await env.DB.prepare(
      `SELECT u.id FROM users u
        WHERE u.id > ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
          AND EXISTS (SELECT 1 FROM push_subscriptions ps WHERE ps.user_id = u.id)
        ORDER BY u.id ASC LIMIT ?`,
    ).bind(cursor, size).all();
    users = rows.results || [];
  } catch {
    return { processed: 0, delivered: 0, done: false };
  }
  const lastId = users.length ? Number(users[users.length - 1].id) : cursor;
  const exhausted = users.length < size;
  const claim = await env.DB.prepare(
    `UPDATE window_days
        SET push_cursor = ?, push_done = ?, notified_at = COALESCE(notified_at, ?)
      WHERE day = ? AND push_done = 0 AND push_cursor = ?`,
  ).bind(lastId, exhausted ? 1 : 0, stamp, due.day, cursor).run();
  if (!Number(claim.meta && claim.meta.changes)) return { processed: 0, delivered: 0, done: false, skipped: true };
  const dateKey = due.day;
  let delivered = 0;
  for (const row of users) {
    delivered += await deliverTypedPush(env, Number(row.id), 'windowOfDay', ({ lang, origin: base }) => windowOfDayNotification({
      dateKey,
      origin: base || origin,
      lang,
    }), { notifType: 'window_of_day', origin });
  }
  return { processed: users.length, delivered, done: exhausted, day: dateKey };
}

/* ------------------------------------------------------------------ */
/* Report Center + diagnostics                                         */
/* ------------------------------------------------------------------ */

async function reportPreview(env, type, id) {
  if (type === 'post') {
    const row = await env.DB.prepare('SELECT id, user_id, caption FROM posts WHERE id = ?').bind(id).first();
    return row
      ? { exists: true, ownerId: row.user_id, label: (row.caption || 'Photo post').slice(0, 140), href: `/p/${row.id}` }
      : { exists: false };
  }
  if (type === 'comment') {
    const row = await env.DB.prepare('SELECT id, user_id, body, post_id FROM comments WHERE id = ?').bind(id).first();
    return row
      ? { exists: true, ownerId: row.user_id, label: (row.body || 'Comment').slice(0, 140), href: `/p/${row.post_id}` }
      : { exists: false };
  }
  if (type === 'message') {
    const row = await env.DB.prepare('SELECT id, sender_id, body, conversation_id FROM messages WHERE id = ?').bind(id).first();
    return row
      ? {
        exists: true, ownerId: row.sender_id, label: (row.body || 'Message').slice(0, 140),
        href: `/messages/${row.conversation_id}`, conversationId: row.conversation_id,
      }
      : { exists: false };
  }
  if (type === 'user') {
    const row = await env.DB.prepare('SELECT id, username, display_name, deleted_at FROM users WHERE id = ?').bind(id).first();
    return row && !row.deleted_at
      ? { exists: true, ownerId: row.id, label: row.display_name || row.username, href: `/u/${row.username}` }
      : { exists: false };
  }
  if (type === 'window') {
    const row = await env.DB.prepare('SELECT id, user_id, caption, deleted_at FROM window_entries WHERE id = ?').bind(id).first();
    return row && !row.deleted_at
      ? { exists: true, ownerId: row.user_id, label: (row.caption || 'Window photo').slice(0, 140), href: `/window?photo=${row.id}` }
      : { exists: false };
  }
  return { exists: false };
}

async function reportEvidenceFor(env, reportId) {
  try {
    const row = await env.DB.prepare('SELECT evidence FROM report_evidence WHERE report_id = ?').bind(reportId).first();
    return row ? row.evidence || '' : '';
  } catch {
    return '';
  }
}

async function reportView(env, row, withReporter) {
  const target = await reportPreview(env, row.target_type, row.target_id);
  const view = {
    id: Number(row.id),
    targetType: row.target_type,
    targetId: Number(row.target_id),
    reason: row.reason,
    note: row.note,
    status: row.status,
    resolution: row.resolution,
    available: target.exists,
    target: target.exists ? { label: target.label, href: target.href } : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (withReporter) {
    // Reporter identity, evidence and per-report moderation history are only
    // ever returned to the signed-in creator reviewing the queue.
    const reporter = await userRow(env, row.reporter_id);
    view.reporter = reporter ? reporter.username : null;
    view.reporterName = reporter ? reporter.display_name : null;
    view.evidence = await reportEvidenceFor(env, row.id);
    const owner = target.exists ? await userRow(env, target.ownerId) : null;
    view.owner = owner && !owner.deleted_at
      ? {
        id: owner.id,
        username: owner.username,
        displayName: owner.display_name || owner.username,
        isCreator: Number(owner.is_creator) === 1,
        role: roleFor(owner),
      }
      : null;
    const actions = await env.DB.prepare(
      'SELECT id, action, note, created_at FROM moderation_actions WHERE report_id = ? ORDER BY id ASC',
    ).bind(row.id).all();
    view.actions = (actions.results || []).map((action) => ({
      id: action.id, action: action.action, note: action.note || '', createdAt: action.created_at,
    }));
  }
  return view;
}

async function checkReportRate(env, userId) {
  const stamp = Date.now();
  const hour = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at >= ?')
    .bind(userId, stamp - 60 * 60 * 1000).first();
  const day = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at >= ?')
    .bind(userId, stamp - 24 * 60 * 60 * 1000).first();
  if ((Number(hour && hour.n) || 0) >= REPORT_HOURLY_LIMIT || (Number(day && day.n) || 0) >= REPORT_DAILY_LIMIT) {
    throw new HttpError(429, 'You are reporting too quickly. Please try again later.');
  }
}

async function createReport(request, env, { user }) {
  const body = await readJson(request);
  const targetType = String(body.targetType || '');
  const targetId = toStringId(body.targetId);
  const reason = String(body.reason || '');
  const note = clampText(body.note, MAX_REPORT_NOTE);
  const evidence = clampText(body.evidence, MAX_REPORT_EVIDENCE);
  if (!REPORT_TARGETS.has(targetType) || !targetId) throw new HttpError(400, 'Choose something to report.');
  if (!REPORT_REASONS.has(reason)) throw new HttpError(400, 'Choose a reason for the report.');
  await checkReportRate(env, user.id);
  const target = await reportPreview(env, targetType, targetId);
  if (!target.exists || (targetType === 'post' && await postIsRemoved(env, targetId))
    || (targetType === 'window' && await windowPhotoIsRemoved(env, targetId))) {
    throw new HttpError(404, 'That content is no longer available.');
  }
  if (target.ownerId === user.id) throw new HttpError(400, 'You cannot report your own content.');
  if (targetType === 'message') {
    const conv = await env.DB.prepare('SELECT user_a, user_b FROM conversations WHERE id = ?').bind(target.conversationId).first();
    if (!conv || (conv.user_a !== user.id && conv.user_b !== user.id)) {
      throw new HttpError(403, 'You cannot report that message.');
    }
  }
  const existing = await env.DB.prepare(
    "SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status IN ('open', 'reviewing') LIMIT 1",
  ).bind(user.id, targetType, targetId).first();
  if (existing) {
    const row = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(existing.id).first();
    return json(200, { report: await reportView(env, row, false), duplicate: true });
  }
  const stamp = Date.now();
  const result = await env.DB.prepare(
    "INSERT INTO reports (reporter_id, target_type, target_id, reason, note, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)",
  ).bind(user.id, targetType, targetId, reason, note, stamp, stamp).run();
  const reportId = result.meta.last_row_id;
  if (evidence) {
    await env.DB.prepare('INSERT OR REPLACE INTO report_evidence (report_id, evidence, created_at) VALUES (?, ?, ?)')
      .bind(reportId, evidence, stamp).run();
  }
  const row = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(reportId).first();
  return json(201, { report: await reportView(env, row, false) });
}

async function myReports(_request, env, { user }) {
  const rows = await env.DB.prepare('SELECT * FROM reports WHERE reporter_id = ? ORDER BY id DESC LIMIT 200').bind(user.id).all();
  const list = rows.results || [];
  const open = list.filter((row) => row.status === 'open' || row.status === 'reviewing').length;
  const reports = [];
  for (const row of list) reports.push(await reportView(env, row, false));
  return json(200, { reports, open });
}

async function listReports(_request, env, { user, url }) {
  if (!canPinHome(user)) throw new HttpError(403, 'Only the creator can review reports.');
  const status = String(url.searchParams.get('status') || '');
  const query = REPORT_STATUSES.has(status)
    ? env.DB.prepare('SELECT * FROM reports WHERE status = ? ORDER BY id DESC LIMIT 300').bind(status)
    : env.DB.prepare("SELECT * FROM reports ORDER BY (status = 'open') DESC, (status = 'reviewing') DESC, id DESC LIMIT 300");
  const rows = (await query.all()).results || [];
  const reports = [];
  for (const row of rows) reports.push(await reportView(env, row, true));
  const counts = {};
  for (const id of REPORT_STATUSES) {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE status = ?').bind(id).first();
    counts[id] = Number(row && row.n) || 0;
  }
  return json(200, { reports, counts });
}

function reportStatusToken(status) {
  if (status === 'reviewing') return 'under_review';
  if (status === 'resolved') return 'resolved';
  if (status === 'dismissed') return 'dismissed';
  return 'updated';
}

async function notifyReportReporter(env, reportRow, actorId, token) {
  // The body is a fixed token translated by the client, never reporter
  // identity, evidence or a free-text moderation note.
  await notify(env, reportRow.reporter_id, actorId, 'report_update', { body: token });
}

async function reportTargetOwner(env, reportRow) {
  const target = await reportPreview(env, reportRow.target_type, reportRow.target_id);
  if (!target.exists) throw new HttpError(404, 'That content is no longer available.');
  const owner = await userRow(env, target.ownerId);
  if (!owner || owner.deleted_at) throw new HttpError(404, 'That account is no longer available.');
  return { target, owner };
}

async function insertModerationAction(env, entry) {
  const result = await env.DB.prepare(
    `INSERT INTO moderation_actions
       (moderator_id, action, target_type, target_id, user_id, report_id,
        warning_id, restriction_id, appeal_id, note, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    entry.moderatorId,
    entry.action,
    entry.targetType || '',
    entry.targetId ?? null,
    entry.userId ?? null,
    entry.reportId ?? null,
    entry.warningId ?? null,
    entry.restrictionId ?? null,
    entry.appealId ?? null,
    entry.note || '',
    JSON.stringify(entry.metadata || {}),
    entry.createdAt ?? Date.now(),
  ).run();
  return result.meta.last_row_id;
}

/** Legacy report status update (kept for old clients). It is audited and
 *  notifies the reporter, but never performs content/account actions. */
async function updateReport(request, env, { user, params }) {
  requireCreator(user, 'Only the creator can review reports.');
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'That report is gone.');
  const body = await readJson(request);
  const status = String(body.status || '');
  if (!REPORT_STATUSES.has(status)) throw new HttpError(400, 'Unknown report status.');
  const resolution = clampText(body.resolution, 500);
  const stamp = Date.now();
  const target = await reportPreview(env, row.target_type, row.target_id);
  await env.DB.batch([
    env.DB.prepare('UPDATE reports SET status = ?, resolution = ?, handled_by = ?, updated_at = ? WHERE id = ?')
      .bind(status, resolution, user.id, stamp, id),
    env.DB.prepare(
      `INSERT INTO moderation_actions
         (moderator_id, action, target_type, target_id, user_id, report_id,
          warning_id, restriction_id, appeal_id, note, metadata, created_at)
       VALUES (?, 'report_update', ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)`,
    ).bind(
      user.id, row.target_type, Number(row.target_id),
      target.exists ? target.ownerId : null, id, resolution,
      JSON.stringify({ status }), stamp,
    ),
  ]);
  await notifyReportReporter(env, row, user.id, reportStatusToken(status));
  const updated = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first();
  return json(200, { report: await reportView(env, updated, true) });
}

/** Creator moderation action on a stored report. The target is always derived
 *  from the report row, never from client-supplied ids/roles. */
async function createModerationAction(request, env, { user, params }) {
  requireCreator(user, 'Only the creator can moderate reports.');
  const id = toStringId(params.id);
  const report = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first();
  if (!report) throw new HttpError(404, 'That report is gone.');
  const body = await readJson(request);
  const action = String(body.action || '');
  if (!MODERATION_ACTIONS.has(action)) throw new HttpError(400, 'Unknown moderation action.');
  const note = clampText(body.note, MAX_MODERATION_NOTE);
  const reason = clampText(body.reason, MAX_MODERATION_REASON) || String(report.reason || '');
  const stamp = Date.now();

  let owner = null;
  const needsOwner = ['warn', 'remove_post', 'restrict', 'suspend', 'delete_account'].includes(action);
  if (needsOwner) {
    owner = (await reportTargetOwner(env, report)).owner;
    if (Number(owner.is_creator) === 1) throw new HttpError(403, 'The creator account cannot be moderated.');
    if (action === 'remove_post' && report.target_type !== 'post' && report.target_type !== 'window') {
      throw new HttpError(400, 'Only reported posts or window photos can be removed directly.');
    }
  }
  let durationHours = null;
  if (action === 'restrict' || action === 'suspend') {
    durationHours = parseDurationHours(body.durationHours);
    if (durationHours === undefined) throw new HttpError(400, 'Choose a valid duration for this action.');
  }
  if (action === 'delete_account') {
    const typed = clampText(body.confirmUsername, 40);
    if (!typed || typed.toLowerCase() !== owner.username.toLowerCase()) {
      throw new HttpError(400, 'Type the account username to confirm deletion.');
    }
  }
  if (action === 'remove_post' && report.target_type === 'post' && await postIsRemoved(env, Number(report.target_id))) {
    throw new HttpError(400, 'That post is already removed.');
  }
  if (action === 'remove_post' && report.target_type === 'window' && await windowPhotoIsRemoved(env, Number(report.target_id))) {
    throw new HttpError(400, 'That window photo is already removed.');
  }

  const reportStatus = reportStatusForAction(action);
  const resolution = clampText(note || ((action === 'under_review' || action === 'dismiss') ? '' : reason), 500);
  const metadata = {
    reportReason: report.reason,
    targetType: report.target_type,
    targetId: Number(report.target_id),
  };
  if (durationHours !== null) metadata.durationHours = durationHours;
  let warningId = null;
  let restrictionId = null;
  let actionId = null;
  let targetNotice = null;

  const writeReportAndAudit = async () => {
    await env.DB.prepare('UPDATE reports SET status = ?, resolution = ?, handled_by = ?, updated_at = ? WHERE id = ?')
      .bind(reportStatus, resolution, user.id, stamp, id).run();
    actionId = await insertModerationAction(env, {
      moderatorId: user.id,
      action,
      targetType: report.target_type,
      targetId: Number(report.target_id),
      userId: owner ? owner.id : null,
      reportId: id,
      warningId,
      restrictionId,
      note,
      metadata,
      createdAt: stamp,
    });
  };

  if (action === 'delete_account') {
    // Removes only the confirmed target account through the shared
    // transaction-safe deletion path. Audit and report rows have no FK to the
    // deleted account, so they survive permanently.
    await removeUserAccount(env, owner);
    await writeReportAndAudit();
  } else if (action === 'warn') {
    const result = await env.DB.prepare(
      'INSERT INTO user_warnings (user_id, moderator_id, report_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(owner.id, user.id, id, reason, note, stamp).run();
    warningId = result.meta.last_row_id;
    targetNotice = { userId: owner.id, type: 'moderation_warning', body: reason };
    await writeReportAndAudit();
  } else if (action === 'remove_post' && report.target_type === 'window') {
    // The bytes stay in storage but /img refuses them while the removal is
    // active, so an accepted appeal restores the exact same photo.
    await env.DB.prepare(
      `INSERT INTO window_removals (photo_id, removed_by, removed_at, removed_reason, report_id, restored_at, restored_by, restored_reason)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, '')
       ON CONFLICT(photo_id) DO UPDATE SET
         removed_by = excluded.removed_by, removed_at = excluded.removed_at,
         removed_reason = excluded.removed_reason, report_id = excluded.report_id,
         restored_at = NULL, restored_by = NULL, restored_reason = ''`,
    ).bind(Number(report.target_id), user.id, stamp, reason, id).run();
    targetNotice = { userId: owner.id, type: 'moderation_window_removed', body: reason };
    await writeReportAndAudit();
  } else if (action === 'remove_post') {
    await env.DB.prepare(
      `INSERT INTO post_removals (post_id, removed_by, removed_at, removed_reason, report_id, restored_at, restored_by, restored_reason)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, '')
       ON CONFLICT(post_id) DO UPDATE SET
         removed_by = excluded.removed_by, removed_at = excluded.removed_at,
         removed_reason = excluded.removed_reason, report_id = excluded.report_id,
         restored_at = NULL, restored_by = NULL, restored_reason = ''`,
    ).bind(Number(report.target_id), user.id, stamp, reason, id).run();
    await clearHomePin(env, Number(report.target_id));
    targetNotice = {
      userId: owner.id, type: 'moderation_post_removed', postId: Number(report.target_id), body: reason,
    };
    await writeReportAndAudit();
  } else if (action === 'restrict' || action === 'suspend') {
    const expiresAt = durationHours === null ? null : stamp + durationHours * 60 * 60 * 1000;
    const kind = action === 'restrict' ? 'restriction' : 'suspension';
    const result = await env.DB.prepare(
      `INSERT INTO user_restrictions
         (user_id, moderator_id, kind, reason, note, starts_at, expires_at, lifted_at, lifted_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
    ).bind(owner.id, user.id, kind, reason, note, stamp, expiresAt, stamp).run();
    restrictionId = result.meta.last_row_id;
    targetNotice = {
      userId: owner.id,
      type: kind === 'restriction' ? 'moderation_restricted' : 'moderation_suspended',
      body: reason,
    };
    await writeReportAndAudit();
  } else {
    await writeReportAndAudit();
  }

  // Notifications never include reporter identity or private evidence.
  const token = action === 'under_review' ? 'under_review' : action === 'dismiss' ? 'dismissed' : 'resolved';
  await notifyReportReporter(env, report, user.id, token);
  if (targetNotice) {
    await notify(env, targetNotice.userId, user.id, targetNotice.type, {
      postId: targetNotice.postId ?? null,
      body: targetNotice.body,
    });
  }
  const updated = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first();
  return json(200, {
    ok: true,
    action: { id: actionId, action, warningId, restrictionId },
    report: await reportView(env, updated, true),
  });
}

/* ------------------------------------------------------------------ */
/* User moderation state, warnings and appeals                         */
/* ------------------------------------------------------------------ */

function parseAuditMetadata(value) {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function latestAppealForAction(env, actionId) {
  return (await env.DB.prepare('SELECT * FROM appeals WHERE moderation_action_id = ? ORDER BY id DESC LIMIT 1')
    .bind(actionId).first()) || null;
}

function defaultAppealTargetId(actionRow) {
  if (actionRow.action === 'warn') return actionRow.warning_id;
  if (actionRow.action === 'restrict' || actionRow.action === 'suspend') return actionRow.restriction_id;
  if (actionRow.action === 'remove_post') return actionRow.target_id;
  return null;
}

async function actionReason(env, actionRow) {
  if (!actionRow) return '';
  if (actionRow.action === 'warn' && actionRow.warning_id) {
    const row = await env.DB.prepare('SELECT reason FROM user_warnings WHERE id = ?').bind(actionRow.warning_id).first();
    return row ? row.reason || '' : '';
  }
  if ((actionRow.action === 'restrict' || actionRow.action === 'suspend') && actionRow.restriction_id) {
    const row = await env.DB.prepare('SELECT reason FROM user_restrictions WHERE id = ?').bind(actionRow.restriction_id).first();
    return row ? row.reason || '' : '';
  }
  if (actionRow.action === 'remove_post' && actionRow.target_id) {
    if (actionRow.target_type === 'window') {
      const row = await env.DB.prepare('SELECT removed_reason FROM window_removals WHERE photo_id = ?')
        .bind(actionRow.target_id).first();
      return row ? row.removed_reason || '' : '';
    }
    const row = await env.DB.prepare('SELECT removed_reason FROM post_removals WHERE post_id = ?').bind(actionRow.target_id).first();
    return row ? row.removed_reason || '' : '';
  }
  return '';
}

async function appealView(env, row, detailed = false) {
  const view = {
    id: Number(row.id),
    userId: Number(row.user_id),
    moderationActionId: row.moderation_action_id ? Number(row.moderation_action_id) : null,
    targetType: row.target_type,
    targetId: row.target_id === null || row.target_id === undefined ? null : Number(row.target_id),
    message: row.message || '',
    status: row.status,
    decisionNote: row.decision_note || '',
    decidedAt: row.decided_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (detailed) {
    const appellant = await userRow(env, row.user_id);
    view.user = appellant
      ? {
        id: appellant.id,
        username: appellant.username,
        displayName: appellant.deleted_at ? '' : appellant.display_name || appellant.username,
        role: roleFor(appellant),
        deleted: !!appellant.deleted_at,
      }
      : null;
    const action = row.moderation_action_id
      ? await env.DB.prepare('SELECT * FROM moderation_actions WHERE id = ?').bind(row.moderation_action_id).first()
      : null;
    view.action = action
      ? {
        id: action.id,
        action: action.action,
        note: action.note || '',
        reason: await actionReason(env, action),
        reportId: action.report_id || null,
        createdAt: action.created_at,
      }
      : null;
  }
  return view;
}

async function creatorAccountRow(env) {
  try {
    return (await env.DB.prepare('SELECT * FROM users WHERE is_creator = 1 AND deleted_at IS NULL ORDER BY id ASC LIMIT 1').first()) || null;
  } catch {
    return null;
  }
}

async function listMyAppeals(_request, env, { user }) {
  const rows = await env.DB.prepare('SELECT * FROM appeals WHERE user_id = ? ORDER BY id DESC LIMIT 100').bind(user.id).all();
  const appeals = [];
  for (const row of rows.results || []) appeals.push(await appealView(env, row, false));
  return json(200, { appeals });
}

async function createAppeal(request, env, { user }) {
  const body = await readJson(request);
  const moderationActionId = toStringId(body.moderationActionId ?? body.actionId);
  const message = clampText(body.message, MAX_APPEAL_MESSAGE);
  if (!moderationActionId) throw new HttpError(400, 'That moderation decision is not available to appeal.');
  if (!message) throw new HttpError(400, 'Add a message for your appeal.');
  const stamp = Date.now();
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM appeals WHERE user_id = ? AND created_at >= ?')
    .bind(user.id, stamp - 24 * 60 * 60 * 1000).first();
  if ((Number(recent && recent.n) || 0) >= APPEAL_DAILY_LIMIT) {
    throw new HttpError(429, 'You have reached the appeal limit for today.');
  }
  const action = await env.DB.prepare('SELECT * FROM moderation_actions WHERE id = ? AND user_id = ?')
    .bind(moderationActionId, user.id).first();
  if (!action || !APPEALABLE_ACTIONS.has(action.action)) {
    throw new HttpError(404, 'That moderation decision is not available to appeal.');
  }
  const targetType = appealTargetForAction(action.action, action.target_type);
  const targetId = defaultAppealTargetId(action);
  let validTarget = false;
  if (action.action === 'warn' && targetId) {
    const row = await env.DB.prepare('SELECT id FROM user_warnings WHERE id = ? AND user_id = ?').bind(targetId, user.id).first();
    validTarget = !!row;
  } else if ((action.action === 'restrict' || action.action === 'suspend') && targetId) {
    const row = await env.DB.prepare('SELECT id, kind FROM user_restrictions WHERE id = ? AND user_id = ?').bind(targetId, user.id).first();
    validTarget = !!row && row.kind === (action.action === 'restrict' ? 'restriction' : 'suspension');
  } else if (action.action === 'remove_post' && targetId && action.target_type === 'window') {
    const row = await env.DB.prepare('SELECT photo_id FROM window_removals WHERE photo_id = ? AND restored_at IS NULL').bind(targetId).first();
    const photo = await env.DB.prepare('SELECT id FROM window_entries WHERE id = ? AND user_id = ?').bind(targetId, user.id).first();
    validTarget = !!row && !!photo;
  } else if (action.action === 'remove_post' && targetId) {
    const row = await env.DB.prepare('SELECT post_id FROM post_removals WHERE post_id = ? AND restored_at IS NULL').bind(targetId).first();
    const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ? AND user_id = ?').bind(targetId, user.id).first();
    validTarget = !!row && !!post;
  }
  if (!validTarget || !targetType || !targetId) {
    throw new HttpError(404, 'That moderation decision is not available to appeal.');
  }
  const existing = await env.DB.prepare(
    "SELECT id FROM appeals WHERE moderation_action_id = ? AND status IN ('pending', 'under_review') LIMIT 1",
  ).bind(action.id).first();
  if (existing) throw new HttpError(409, 'You already have an appeal open for that decision.');

  const result = await env.DB.prepare(
    `INSERT INTO appeals
       (user_id, moderation_action_id, target_type, target_id, message, status, decision_note, decided_by, decided_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', '', NULL, NULL, ?, ?)`,
  ).bind(user.id, action.id, targetType, targetId, message, stamp, stamp).run();
  const appealId = result.meta.last_row_id;
  await insertModerationAction(env, {
    moderatorId: user.id,
    action: 'appeal_submitted',
    targetType,
    targetId,
    userId: user.id,
    appealId,
    note: message.slice(0, MAX_MODERATION_NOTE),
    metadata: { moderationActionId: action.id },
    createdAt: stamp,
  });
  const creator = await creatorAccountRow(env);
  if (creator && creator.id !== user.id) {
    // Body is only the appeal category token; the creator opens the appeal in
    // the dashboard to read the appellant's message.
    await notify(env, creator.id, user.id, 'appeal_new', { body: targetType });
  }
  const row = await env.DB.prepare('SELECT * FROM appeals WHERE id = ?').bind(appealId).first();
  return json(201, { appeal: await appealView(env, row, false) });
}

async function myModeration(_request, env, { user }) {
  const state = await moderationStateFor(env, user.id);
  const warningRows = await env.DB.prepare('SELECT * FROM user_warnings WHERE user_id = ? ORDER BY id DESC LIMIT 100').bind(user.id).all();
  const restrictions = await env.DB.prepare('SELECT * FROM user_restrictions WHERE user_id = ? ORDER BY id DESC LIMIT 100').bind(user.id).all();
  const historyRows = await env.DB.prepare(
    `SELECT * FROM moderation_actions
      WHERE user_id = ? AND action IN ('warn', 'remove_post', 'restrict', 'suspend')
      ORDER BY id DESC LIMIT 100`,
  ).bind(user.id).all();
  const history = [];
  for (const row of historyRows.results || []) {
    const appeal = await latestAppealForAction(env, row.id);
    const appealOpen = appeal && (appeal.status === 'pending' || appeal.status === 'under_review');
    const appealAccepted = appeal && appeal.status === 'accepted';
    history.push({
      id: row.id,
      action: row.action,
      note: row.note || '',
      reason: await actionReason(env, row),
      targetType: row.target_type,
      targetId: row.target_id === null || row.target_id === undefined ? null : Number(row.target_id),
      createdAt: row.created_at,
      appealable: APPEALABLE_ACTIONS.has(row.action) && !appealOpen && !appealAccepted,
      appeal: appeal ? { id: appeal.id, status: appeal.status, decisionNote: appeal.decision_note || '' } : null,
    });
  }
  const appealRows = await env.DB.prepare('SELECT * FROM appeals WHERE user_id = ? ORDER BY id DESC LIMIT 50').bind(user.id).all();
  const appeals = [];
  for (const row of appealRows.results || []) appeals.push(await appealView(env, row, false));
  const summarize = (row) => (row ? {
    id: row.id, reason: row.reason || '', note: row.note || '',
    startsAt: row.starts_at, expiresAt: row.expires_at || null,
  } : null);
  return json(200, {
    role: roleFor(user),
    suspended: !!state.suspension,
    restricted: !!state.restriction,
    suspension: summarize(state.suspension),
    restriction: summarize(state.restriction),
    warnings: (warningRows.results || []).map((row) => ({
      id: row.id,
      reason: row.reason || '',
      note: row.note || '',
      createdAt: row.created_at,
      revokedAt: row.revoked_at || null,
      active: row.revoked_at === null || row.revoked_at === undefined,
    })),
    restrictions: (restrictions.results || []).map((row) => ({
      id: row.id,
      kind: row.kind,
      reason: row.reason || '',
      note: row.note || '',
      startsAt: row.starts_at,
      expiresAt: row.expires_at || null,
      liftedAt: row.lifted_at || null,
      active: !row.lifted_at && (row.expires_at === null || Number(row.expires_at) > Date.now()),
    })),
    history,
    appeals,
  });
}

async function listModerationAppeals(_request, env, { user, url }) {
  requireCreator(user, 'Only the creator can review appeals.');
  const status = String(url.searchParams.get('status') || '');
  const rows = APPEAL_STATUSES.has(status)
    ? await env.DB.prepare('SELECT * FROM appeals WHERE status = ? ORDER BY id DESC LIMIT 200').bind(status).all()
    : await env.DB.prepare("SELECT * FROM appeals ORDER BY (status IN ('pending', 'under_review')) DESC, id DESC LIMIT 200").all();
  const appeals = [];
  for (const row of rows.results || []) appeals.push(await appealView(env, row, true));
  const counts = {};
  for (const key of APPEAL_STATUSES) {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM appeals WHERE status = ?').bind(key).first();
    counts[key] = Number(row && row.n) || 0;
  }
  return json(200, { appeals, counts });
}

async function decideAppeal(request, env, { user, params }) {
  requireCreator(user, 'Only the creator can decide appeals.');
  const id = toStringId(params.id);
  const appeal = await env.DB.prepare('SELECT * FROM appeals WHERE id = ?').bind(id).first();
  if (!appeal) throw new HttpError(404, 'That appeal is gone.');
  if (FINAL_APPEAL_STATUSES.has(appeal.status)) {
    throw new HttpError(409, 'That appeal has already been decided.');
  }
  const body = await readJson(request);
  const decision = String(body.decision || '');
  if (decision !== 'accept' && decision !== 'reject') throw new HttpError(400, 'Choose to accept or reject this appeal.');
  const note = clampText(body.note, MAX_APPEAL_DECISION);
  const stamp = Date.now();
  const status = decision === 'accept' ? 'accepted' : 'rejected';
  const action = appeal.moderation_action_id
    ? await env.DB.prepare('SELECT * FROM moderation_actions WHERE id = ?').bind(appeal.moderation_action_id).first()
    : null;
  const targetId = appeal.target_id !== null && appeal.target_id !== undefined
    ? Number(appeal.target_id)
    : (action ? defaultAppealTargetId(action) : null);

  const statements = [];
  if (decision === 'accept' && targetId) {
    if (appeal.target_type === 'warning') {
      statements.push(env.DB.prepare('UPDATE user_warnings SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL')
        .bind(stamp, user.id, targetId));
    } else if (appeal.target_type === 'restriction' || appeal.target_type === 'suspension') {
      statements.push(env.DB.prepare('UPDATE user_restrictions SET lifted_at = ?, lifted_by = ? WHERE id = ? AND lifted_at IS NULL')
        .bind(stamp, user.id, targetId));
    } else if (appeal.target_type === 'post_removal') {
      statements.push(env.DB.prepare(
        'UPDATE post_removals SET restored_at = ?, restored_by = ?, restored_reason = ? WHERE post_id = ? AND restored_at IS NULL',
      ).bind(stamp, user.id, note, targetId));
    } else if (appeal.target_type === 'window_removal') {
      statements.push(env.DB.prepare(
        'UPDATE window_removals SET restored_at = ?, restored_by = ?, restored_reason = ? WHERE photo_id = ? AND restored_at IS NULL',
      ).bind(stamp, user.id, note, targetId));
    }
  }
  statements.push(env.DB.prepare(
    'UPDATE appeals SET status = ?, decision_note = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?',
  ).bind(status, note, user.id, stamp, stamp, id));
  statements.push(env.DB.prepare(
    `INSERT INTO moderation_actions
       (moderator_id, action, target_type, target_id, user_id, report_id,
        warning_id, restriction_id, appeal_id, note, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?)`,
  ).bind(
    user.id, status === 'accepted' ? 'appeal_accepted' : 'appeal_rejected',
    appeal.target_type, targetId, appeal.user_id, id, note,
    JSON.stringify({ moderationActionId: appeal.moderation_action_id || null, decision: status }), stamp,
  ));
  await env.DB.batch(statements);

  // appeal_update body: "<accepted|rejected>|<decision note>"
  await notify(env, appeal.user_id, user.id, 'appeal_update', { body: `${status}|${note}` });
  const updated = await env.DB.prepare('SELECT * FROM appeals WHERE id = ?').bind(id).first();
  return json(200, { ok: true, appeal: await appealView(env, updated, true) });
}

/* ------------------------------------------------------------------ */
/* Creator dashboard, own-content management and announcements          */
/* ------------------------------------------------------------------ */

function parseDashboardRange(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return { range: '30', days: 30 };
  }
  const value = String(raw);
  if (!DASHBOARD_RANGES.has(value)) throw new HttpError(400, 'Unknown dashboard range.');
  return { range: value, days: value === 'all' ? null : Number(value) };
}

async function scalar(env, sql, ...args) {
  try {
    const row = await env.DB.prepare(sql).bind(...args).first();
    return Number(row && row.n) || 0;
  } catch {
    return 0;
  }
}

async function periodMetrics(env, since, until = null) {
  const upper = until === null ? '' : ' AND created_at < ?';
  const rangeArgs = until === null ? [since] : [since, until];
  const countSince = (table) =>
    scalar(env, `SELECT COUNT(*) AS n FROM ${table} WHERE created_at >= ?${upper}`, ...rangeArgs);
  const newUsers = await scalar(env,
    `SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL AND created_at >= ?${upper}`, ...rangeArgs);
  const newPosts = await scalar(env,
    `SELECT COUNT(*) AS n FROM posts p WHERE p.created_at >= ?${upper} AND ${livePostClause('p')}`, ...rangeArgs);
  const newComments = await countSince('comments');
  const newLikes = await countSince('likes');
  const newCommentLikes = await countSince('comment_likes');
  const newReposts = await countSince('reposts');
  const newMessages = await countSince('messages');
  const newReports = await countSince('reports');
  const newViews = await scalar(env,
    `SELECT COALESCE(SUM(view_count), 0) AS n FROM post_views WHERE last_viewed_at >= ?${upper.replace('created_at', 'last_viewed_at')}`,
    ...rangeArgs);
  return {
    newUsers, newPosts, newComments, newLikes, newCommentLikes,
    newReposts, newMessages, newReports, newViews,
  };
}

async function creatorDashboard(_request, env, { user, url }) {
  requireCreator(user, 'Only the creator can view the dashboard.');
  const { range, days } = parseDashboardRange(url.searchParams.get('range'));
  const stamp = Date.now();
  const since = days === null ? 0 : stamp - days * 24 * 60 * 60 * 1000;

  const activePosts = await scalar(env, `SELECT COUNT(*) AS n FROM posts p WHERE ${livePostClause('p')}`);
  const totals = {
    users: await scalar(env, 'SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL'),
    posts: activePosts,
    comments: await scalar(env, 'SELECT COUNT(*) AS n FROM comments'),
    likes: await scalar(env, 'SELECT COUNT(*) AS n FROM likes'),
    commentLikes: await scalar(env, 'SELECT COUNT(*) AS n FROM comment_likes'),
    reposts: await scalar(env, 'SELECT COUNT(*) AS n FROM reposts'),
    messages: await scalar(env, 'SELECT COUNT(*) AS n FROM messages'),
    views: await scalar(env, 'SELECT COALESCE(SUM(view_count), 0) AS n FROM post_views'),
    removedPosts: await scalar(env, 'SELECT COUNT(*) AS n FROM post_removals WHERE restored_at IS NULL'),
    reports: await scalar(env, 'SELECT COUNT(*) AS n FROM reports'),
  };
  const period = await periodMetrics(env, since);
  let previous = null;
  if (days !== null) {
    const previousSince = since - days * 24 * 60 * 60 * 1000;
    previous = await periodMetrics(env, previousSince, since);
  }

  const audience = {
    totalUsers: totals.users,
    newUsers: period.newUsers,
    activeUsers: await scalar(env,
      `SELECT COUNT(*) AS n FROM (
         SELECT p.user_id FROM posts p WHERE p.created_at >= ? AND ${livePostClause('p')}
         UNION SELECT user_id FROM comments WHERE created_at >= ?
         UNION SELECT user_id FROM likes WHERE created_at >= ?
         UNION SELECT user_id FROM comment_likes WHERE created_at >= ?
         UNION SELECT sender_id FROM messages WHERE created_at >= ?
         UNION SELECT user_id FROM reports WHERE created_at >= ?
       )`,
      since, since, since, since, since, since),
    posters: await scalar(env, `SELECT COUNT(DISTINCT p.user_id) AS n FROM posts p WHERE p.created_at >= ? AND ${livePostClause('p')}`, since),
    commenters: await scalar(env, 'SELECT COUNT(DISTINCT user_id) AS n FROM comments WHERE created_at >= ?', since),
    engagers: await scalar(env,
      `SELECT COUNT(*) AS n FROM (
         SELECT user_id FROM likes WHERE created_at >= ?
         UNION SELECT user_id FROM comment_likes WHERE created_at >= ?
       )`, since, since),
    friends: await scalar(env, "SELECT COUNT(*) AS n FROM friendships WHERE status = 'accepted' AND created_at >= ?", since),
  };

  const topPostRows = await env.DB.prepare(
    `SELECT p.id, p.caption, p.image, p.created_at, u.username, u.display_name, u.deleted_at,
            (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes,
            (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments,
            (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) AS reposts,
            (SELECT COALESCE(SUM(v.view_count), 0) FROM post_views v WHERE v.post_id = p.id) AS views
       FROM posts p JOIN users u ON u.id = p.user_id
      WHERE p.created_at >= ? AND p.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)
        AND ${livePostClause('p')}
      ORDER BY likes DESC, comments DESC, views DESC, p.id DESC
      LIMIT 5`,
  ).bind(since).all();
  const topPosts = (topPostRows.results || []).map((row) => ({
    id: row.id,
    caption: (row.caption || '').slice(0, 140),
    image: mediaUrl(row.image),
    createdAt: row.created_at,
    author: {
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
    },
    likes: Number(row.likes) || 0,
    comments: Number(row.comments) || 0,
    reposts: Number(row.reposts) || 0,
    views: Number(row.views) || 0,
  }));

  const contributorRows = await env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.is_creator, u.deleted_at,
            (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.created_at >= ? AND ${livePostClause('p')}) AS posts,
            (SELECT COUNT(*) FROM comments c WHERE c.user_id = u.id AND c.created_at >= ?) AS comments,
            (SELECT COUNT(*) FROM likes l WHERE l.user_id = u.id AND l.created_at >= ?) AS likes
       FROM users u
      WHERE u.deleted_at IS NULL
        AND u.id IN (
          SELECT p.user_id FROM posts p WHERE p.created_at >= ? AND ${livePostClause('p')}
          UNION SELECT user_id FROM comments WHERE created_at >= ?
          UNION SELECT user_id FROM likes WHERE created_at >= ?
        )
      ORDER BY posts DESC, comments DESC, likes DESC, u.id ASC
      LIMIT 5`,
  ).bind(since, since, since, since, since, since).all();
  const topContributors = (contributorRows.results || []).map((row) => ({
    id: row.id,
    username: row.username,
    displayName: row.deleted_at ? '' : row.display_name || row.username,
    isCreator: Number(row.is_creator) === 1,
    posts: Number(row.posts) || 0,
    comments: Number(row.comments) || 0,
    likes: Number(row.likes) || 0,
  }));

  // Daily real activity series merged from the existing timestamped tables.
  const dayExpr = (column) => `strftime('%Y-%m-%d', ${column} / 1000, 'unixepoch')`;
  const seriesMap = new Map();
  const addSeries = (rows, key) => {
    for (const row of rows) {
      if (!row.day) continue;
      let entry = seriesMap.get(row.day);
      if (!entry) {
        entry = { date: row.day, users: 0, posts: 0, comments: 0, likes: 0, views: 0 };
        seriesMap.set(row.day, entry);
      }
      entry[key] = Number(row.n) || 0;
    }
  };
  const safeRows = async (sql, ...args) => {
    try {
      const result = await env.DB.prepare(sql).bind(...args).all();
      return result.results || [];
    } catch {
      return [];
    }
  };
  addSeries(await safeRows(
    `SELECT ${dayExpr('created_at')} AS day, COUNT(*) AS n FROM users WHERE deleted_at IS NULL AND created_at >= ? GROUP BY day`,
    since,
  ), 'users');
  addSeries(await safeRows(
    `SELECT ${dayExpr('p.created_at')} AS day, COUNT(*) AS n FROM posts p
      WHERE p.created_at >= ? AND ${livePostClause('p')} GROUP BY day`,
    since,
  ), 'posts');
  addSeries(await safeRows(
    `SELECT ${dayExpr('created_at')} AS day, COUNT(*) AS n FROM comments WHERE created_at >= ? GROUP BY day`,
    since,
  ), 'comments');
  addSeries(await safeRows(
    `SELECT ${dayExpr('created_at')} AS day, COUNT(*) AS n FROM likes WHERE created_at >= ? GROUP BY day`,
    since,
  ), 'likes');
  addSeries(await safeRows(
    `SELECT ${dayExpr('last_viewed_at')} AS day, COALESCE(SUM(view_count), 0) AS n FROM post_views WHERE last_viewed_at >= ? GROUP BY day`,
    since,
  ), 'views');
  const series = [...seriesMap.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const moderation = {
    reportsOpen: await scalar(env, "SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
    reportsReviewing: await scalar(env, "SELECT COUNT(*) AS n FROM reports WHERE status = 'reviewing'"),
    reportsResolved: await scalar(env, "SELECT COUNT(*) AS n FROM reports WHERE status = 'resolved'"),
    reportsDismissed: await scalar(env, "SELECT COUNT(*) AS n FROM reports WHERE status = 'dismissed'"),
    warningsActive: await scalar(env, 'SELECT COUNT(*) AS n FROM user_warnings WHERE revoked_at IS NULL'),
    restrictionsActive: await scalar(env,
      "SELECT COUNT(*) AS n FROM user_restrictions WHERE kind = 'restriction' AND lifted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
      stamp),
    suspensionsActive: await scalar(env,
      "SELECT COUNT(*) AS n FROM user_restrictions WHERE kind = 'suspension' AND lifted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
      stamp),
    appealsPending: await scalar(env, "SELECT COUNT(*) AS n FROM appeals WHERE status IN ('pending', 'under_review')"),
    actionsInRange: await scalar(env, 'SELECT COUNT(*) AS n FROM moderation_actions WHERE created_at >= ?', since),
  };

  return json(200, {
    range,
    generatedAt: stamp,
    totals,
    period,
    previous,
    audience,
    topPosts,
    topContributors,
    series,
    moderation,
  });
}

async function creatorContent(_request, env, { user }) {
  requireCreator(user, 'Only the creator can manage content.');
  const pinnedId = await homePinId(env);
  const rows = await env.DB.prepare(
    `SELECT p.*, u.username, u.display_name, u.deleted_at,
            (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes,
            (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments,
            (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) AS reposts,
            (SELECT COALESCE(SUM(v.view_count), 0) FROM post_views v WHERE v.post_id = p.id) AS views,
            pr.removed_at, pr.removed_reason, pr.restored_at,
            EXISTS(SELECT 1 FROM post_removals pr2 WHERE pr2.post_id = p.id AND pr2.restored_at IS NULL) AS removed_active
       FROM posts p JOIN users u ON u.id = p.user_id
       LEFT JOIN post_removals pr ON pr.post_id = p.id
      WHERE p.user_id = ?
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT 200`,
  ).bind(user.id).all();
  const posts = [];
  for (const row of rows.results || []) {
    const mediaCount = await scalar(env, 'SELECT COUNT(*) AS n FROM post_media WHERE post_id = ?', row.id);
    posts.push({
      id: row.id,
      caption: row.caption || '',
      articleTitle: row.article_title || '',
      image: mediaUrl(row.image),
      mediaCount,
      createdAt: row.created_at,
      hidden: !!Number(row.hidden_from_profile || 0),
      removed: !!Number(row.removed_active || 0),
      removedAt: row.removed_at || null,
      removedReason: row.removed_reason || '',
      restoredAt: row.restored_at || null,
      pinnedHome: pinnedId !== null && Number(pinnedId) === Number(row.id),
      likes: Number(row.likes) || 0,
      comments: Number(row.comments) || 0,
      reposts: Number(row.reposts) || 0,
      views: Number(row.views) || 0,
      href: `/p/${row.id}`,
    });
  }
  return json(200, {
    posts,
    summary: {
      posts: posts.length,
      hidden: posts.filter((post) => post.hidden).length,
      removed: posts.filter((post) => post.removed).length,
      likes: posts.reduce((sum, post) => sum + post.likes, 0),
      comments: posts.reduce((sum, post) => sum + post.comments, 0),
      views: posts.reduce((sum, post) => sum + post.views, 0),
    },
  });
}

const ANNOUNCEMENT_SELECT = `
  SELECT a.*, u.username, u.display_name, u.is_creator, u.deleted_at,
         ${creatorHiddenSubquery('u')} AS creator_hidden
    FROM announcements a
    LEFT JOIN users u ON u.id = a.author_id
`;

function announcementView(row, viewerId = null) {
  return {
    id: row.id,
    title: row.title || '',
    body: row.body || '',
    pinned: !!Number(row.pinned || 0),
    archived: row.archived_at !== null && row.archived_at !== undefined,
    archivedAt: row.archived_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    author: {
      id: row.author_id,
      username: row.username || '',
      displayName: row.deleted_at || !row.display_name ? (row.username || '') : row.display_name,
      isCreator: creatorDisplay(row.is_creator, row.creator_hidden, viewerId, row.author_id).isCreator,
    },
  };
}

async function listAnnouncements(_request, env, { user }) {
  const rows = await env.DB.prepare(
    `${ANNOUNCEMENT_SELECT} WHERE a.archived_at IS NULL ORDER BY a.pinned DESC, a.created_at DESC, a.id DESC LIMIT 20`,
  ).all();
  return json(200, { announcements: (rows.results || []).map((row) => announcementView(row, user ? user.id : null)) });
}

async function listCreatorAnnouncements(_request, env, { user }) {
  requireCreator(user, 'Only the creator can manage announcements.');
  const rows = await env.DB.prepare(
    `${ANNOUNCEMENT_SELECT} ORDER BY a.pinned DESC, (a.archived_at IS NULL) DESC, a.created_at DESC, a.id DESC LIMIT 100`,
  ).all();
  return json(200, { announcements: (rows.results || []).map((row) => announcementView(row, user.id)) });
}

async function createAnnouncement(request, env, { user }) {
  requireCreator(user, 'Only the creator can manage announcements.');
  const body = await readJson(request);
  const title = clampText(body.title, MAX_ANNOUNCEMENT_TITLE);
  const text = clampText(body.body, MAX_ANNOUNCEMENT_BODY);
  if (!title || !text) throw new HttpError(400, 'Add a title and message for the announcement.');
  const pinned = asBool(body.pinned) ? 1 : 0;
  const stamp = Date.now();
  const result = await env.DB.prepare(
    'INSERT INTO announcements (author_id, title, body, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(user.id, title, text, pinned, stamp, stamp).run();
  const id = result.meta.last_row_id;
  await insertModerationAction(env, {
    moderatorId: user.id, action: 'announcement_create', targetType: 'announcement', targetId: id,
    note: title, metadata: { pinned: !!pinned }, createdAt: stamp,
  });
  const row = await env.DB.prepare(`${ANNOUNCEMENT_SELECT} WHERE a.id = ?`).bind(id).first();
  return json(201, { announcement: announcementView(row, user.id) });
}

async function updateAnnouncement(request, env, { user, params }) {
  requireCreator(user, 'Only the creator can manage announcements.');
  const id = toStringId(params.id);
  const existing = await env.DB.prepare('SELECT * FROM announcements WHERE id = ?').bind(id).first();
  if (!existing) throw new HttpError(404, 'That announcement is gone.');
  const body = await readJson(request);
  let title = existing.title;
  let text = existing.body;
  let pinned = Number(existing.pinned) ? 1 : 0;
  if (body.title !== undefined) title = clampText(body.title, MAX_ANNOUNCEMENT_TITLE);
  if (body.body !== undefined) text = clampText(body.body, MAX_ANNOUNCEMENT_BODY);
  if (body.pinned !== undefined) pinned = asBool(body.pinned) ? 1 : 0;
  if (!title || !text) throw new HttpError(400, 'Add a title and message for the announcement.');
  const stamp = Date.now();
  await env.DB.prepare('UPDATE announcements SET title = ?, body = ?, pinned = ?, updated_at = ? WHERE id = ?')
    .bind(title, text, pinned, stamp, id).run();
  await insertModerationAction(env, {
    moderatorId: user.id, action: 'announcement_update', targetType: 'announcement', targetId: id,
    note: title, metadata: { pinned: !!pinned }, createdAt: stamp,
  });
  const row = await env.DB.prepare(`${ANNOUNCEMENT_SELECT} WHERE a.id = ?`).bind(id).first();
  return json(200, { announcement: announcementView(row, user.id) });
}

async function archiveAnnouncement(_request, env, { user, params }) {
  requireCreator(user, 'Only the creator can manage announcements.');
  const id = toStringId(params.id);
  const existing = await env.DB.prepare('SELECT * FROM announcements WHERE id = ?').bind(id).first();
  if (!existing) throw new HttpError(404, 'That announcement is gone.');
  if (existing.archived_at === null || existing.archived_at === undefined) {
    const stamp = Date.now();
    await env.DB.prepare('UPDATE announcements SET archived_at = ?, updated_at = ? WHERE id = ?').bind(stamp, stamp, id).run();
    await insertModerationAction(env, {
      moderatorId: user.id, action: 'announcement_archive', targetType: 'announcement', targetId: id,
      note: existing.title || '', metadata: {}, createdAt: stamp,
    });
  }
  const row = await env.DB.prepare(`${ANNOUNCEMENT_SELECT} WHERE a.id = ?`).bind(id).first();
  return json(200, { ok: true, archived: true, announcement: announcementView(row, user.id) });
}

async function moderationHistory(_request, env, { user, url }) {
  requireCreator(user, 'Only the creator can view moderation history.');
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 200));
  const action = String(url.searchParams.get('action') || '');
  const rows = action
    ? await env.DB.prepare('SELECT * FROM moderation_actions WHERE action = ? ORDER BY id DESC LIMIT ?').bind(action, limit).all()
    : await env.DB.prepare('SELECT * FROM moderation_actions ORDER BY id DESC LIMIT ?').bind(limit).all();
  const actions = [];
  for (const row of rows.results || []) {
    const moderator = await userRow(env, row.moderator_id);
    const target = row.user_id ? await userRow(env, row.user_id) : null;
    actions.push({
      id: row.id,
      action: row.action,
      targetType: row.target_type || '',
      targetId: row.target_id === null || row.target_id === undefined ? null : Number(row.target_id),
      reportId: row.report_id || null,
      userId: row.user_id || null,
      note: row.note || '',
      metadata: parseAuditMetadata(row.metadata),
      createdAt: row.created_at,
      moderator: moderator
        ? { id: moderator.id, username: moderator.username, displayName: moderator.deleted_at ? '' : moderator.display_name || moderator.username, role: roleFor(moderator) }
        : null,
      user: target
        ? { id: target.id, username: target.username, displayName: target.deleted_at ? '' : target.display_name || target.username, deleted: !!target.deleted_at, role: roleFor(target) }
        : null,
    });
  }
  return json(200, { actions });
}

/** Minimal public probe for the in-app Network Diagnostics tool. */
function publicHealth() {
  return json(200, { ok: true, time: Date.now() });
}

/** Creator-only aggregate app health. Counts and totals only. */
async function appHealth(_request, env, { user }) {
  if (!canPinHome(user)) throw new HttpError(403, 'Only the creator can view app health.');
  const count = async (sql) => Number(((await env.DB.prepare(sql).first()) || {}).n) || 0;
  const counts = {
    users: await count('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL'),
    posts: await count('SELECT COUNT(*) AS n FROM posts'),
    comments: await count('SELECT COUNT(*) AS n FROM comments'),
    messages: await count('SELECT COUNT(*) AS n FROM messages'),
    notifications: await count('SELECT COUNT(*) AS n FROM notifications'),
    openReports: await count("SELECT COUNT(*) AS n FROM reports WHERE status IN ('open', 'reviewing')"),
    uploads: await count('SELECT COUNT(*) AS n FROM uploads'),
  };
  const storageRow = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM uploads').first();
  const storage = { files: Number(storageRow && storageRow.n) || 0, bytes: Number(storageRow && storageRow.bytes) || 0 };
  // Bounded missing-media sample: compare referenced keys against the uploads
  // table in chunks. Read-only; nothing is removed.
  const sample = new Set();
  const postRows = await env.DB.prepare('SELECT image FROM post_media ORDER BY id DESC LIMIT 2000').all();
  for (const row of postRows.results || []) if (row.image) sample.add(row.image);
  const msgRows = await env.DB.prepare('SELECT key FROM message_attachments ORDER BY message_id DESC LIMIT 2000').all();
  for (const row of msgRows.results || []) if (row.key) sample.add(row.key);
  const keyList = [...sample];
  const present = new Set();
  for (let i = 0; i < keyList.length; i += 50) {
    const chunk = keyList.slice(i, i + 50);
    const marks = chunk.map(() => '?').join(',');
    const found = await env.DB.prepare(`SELECT key FROM uploads WHERE key IN (${marks})`).bind(...chunk).all();
    for (const row of found.results || []) present.add(row.key);
  }
  const missing = keyList.filter((key) => !present.has(key)).length;
  return json(200, {
    ok: true,
    checkedAt: Date.now(),
    counts,
    storage,
    media: { sampled: keyList.length, missing },
    realtime: undefined,
  });
}

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

async function signup(request, env) {
  const body = await readJson(request);
  const username = clampText(body.username, 20);
  const email = clampText(body.email, 120).toLowerCase();
  const password = String(body.password ?? '');
  const displayName = clampText(body.displayName, 40) || username;

  if (!USERNAME_RE.test(username)) throw new HttpError(400, 'Usernames use 3–20 letters, numbers or underscores.');
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Please enter a valid email address.');
  if (password.length < 8) throw new HttpError(400, 'Passwords need at least 8 characters.');

  if (await env.DB.prepare('SELECT 1 AS x FROM users WHERE username = ? COLLATE NOCASE').bind(username).first()) {
    throw new HttpError(409, 'That username is already taken.');
  }
  if (await env.DB.prepare('SELECT 1 AS x FROM users WHERE email = ? COLLATE NOCASE').bind(email).first()) {
    throw new HttpError(409, 'An account with that email already exists.');
  }

  const { salt, hash } = await hashPassword(password);
  const recoveryCode = newRecoveryCode();
  const result = await env.DB.prepare(
    `INSERT INTO users (username, email, display_name, password_hash, password_salt, recovery_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(username, email, displayName, hash, salt, await recoveryHash(recoveryCode), Date.now())
    .run();

  const id = result.meta.last_row_id;
  const device = ensureDevice(request);
  const token = await startSession(env, id, device.id, request, hash);
  const response = json(201, { recoveryCode, user: await selfPublicUser(env, await userRow(env, id)), releaseSeen: await listReleaseSeen(env, id) });
  addCookie(response, sessionCookie(request, token));
  addCookie(response, device.cookie);
  return response;
}

async function login(request, env) {
  const body = await readJson(request);
  const identifier = clampText(body.identifier, 120);
  const password = String(body.password ?? '');
  const row = await env.DB.prepare(
    `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u
      WHERE u.username = ? COLLATE NOCASE OR u.email = ? COLLATE NOCASE`,
  )
    .bind(identifier, identifier)
    .first();
  if (!row || row.deleted_at || !(await verifyPassword(password, row.password_salt, row.password_hash))) {
    throw new HttpError(401, 'Wrong username or password.');
  }
  const device = ensureDevice(request);
  const token = await startSession(env, row.id, device.id, request, row.password_hash);
  const response = json(200, { user: await selfPublicUser(env, row), releaseSeen: await listReleaseSeen(env, row.id) });
  addCookie(response, sessionCookie(request, token));
  addCookie(response, device.cookie);
  return response;
}

async function logout(request, env) {
  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies[SESSION_COOKIE];
  const deviceId = readDeviceId(request);
  if (token && deviceId) {
    const row = await env.DB.prepare('SELECT user_id FROM sessions WHERE token = ?').bind(token).first();
    if (row) {
      // Signing out ends the account on this device, so it no longer appears in
      // the switcher. Other accounts on this device are untouched.
      await env.DB.prepare('DELETE FROM sessions WHERE device_id = ? AND user_id = ?')
        .bind(deviceId, row.user_id)
        .run();
    }
  } else if (token) {
    await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  }
  return json(200, { ok: true }, { 'set-cookie': sessionCookie(request) });
}

async function me(_request, env, { user }) {
  // Cloudflare Pages Functions cannot hold an SSE stream open, so the client
  // polls here instead of probing /api/events and logging a 501.
  if (!user) return json(200, { user: null, realtime: false });
  return json(200, {
    user: await selfPublicUser(env, user),
    realtime: false,
    releaseSeen: await listReleaseSeen(env, user.id),
  });
}

/* ------------------------------------------------------------------ */
/* Multi-account switcher                                              */
/* ------------------------------------------------------------------ */

/** The public shape of one account in the device switcher. */
function accountView(row, currentId) {
  const creator = creatorDisplay(row.is_creator, row.creator_hidden, currentId, row.id);
  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.deleted_at ? '' : row.display_name || row.username,
    avatar: row.deleted_at ? null : mediaUrl(row.avatar),
    avatarCrop: row.deleted_at ? null : cropValue(row.avatar_crop),
    isCreator: creator.isCreator,
    flowerBadge: flowerBadgeFromRow(row),
    current: Number(row.id) === Number(currentId),
  };
}

/** Accounts signed in on this browser, newest first. One row per account even
 *  if it has logged in more than once on this device. */
async function listAccounts(request, env, { user }) {
  let deviceId = readDeviceId(request);
  let setDevice = null;
  const currentId = user ? user.id : null;
  // A session created before device ids existed is claimed the first time its
  // owner opens the switcher, so the current account appears immediately and
  // can be grouped with any account they add later.
  if (user) {
    if (!deviceId) {
      deviceId = randomToken(16);
      setDevice = deviceCookie(request, deviceId);
    }
    const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
    if (token) {
      await env.DB.prepare("UPDATE sessions SET device_id = ? WHERE token = ? AND device_id = ''")
        .bind(deviceId, token)
        .run();
    }
  }
  if (!deviceId) return json(200, { accounts: [], current: currentId });
  const rows = await env.DB.prepare(
    `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden, MAX(s.created_at) AS _latest
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.device_id = ? AND s.expires_at > ? AND u.deleted_at IS NULL
      GROUP BY u.id
      ORDER BY _latest DESC`,
  ).bind(deviceId, Date.now()).all();
  const response = json(200, {
    accounts: (rows.results || []).map((row) => accountView(row, currentId)),
    current: currentId,
  });
  addCookie(response, setDevice);
  return response;
}

/** Re-select a different account already signed in on this device. Only a live
 *  session tied to the same device id can be selected. */
async function switchAccount(request, env) {
  const deviceId = readDeviceId(request);
  const body = await readJson(request);
  const userId = Number(toStringId(body.userId));
  if (!deviceId || !userId) throw new HttpError(400, 'Choose an account to switch to.');
  const session = await env.DB.prepare(
    'SELECT * FROM sessions WHERE device_id = ? AND user_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1',
  ).bind(deviceId, userId, Date.now()).first();
  if (!session) throw new HttpError(401, 'That account is no longer signed in on this device.');
  const target = await userRow(env, session.user_id);
  if (!target || target.deleted_at) throw new HttpError(401, 'That account is no longer available.');
  await touchPresence(env, target.id, session.token);
  const response = json(200, {
    user: await selfPublicUser(env, target),
    releaseSeen: await listReleaseSeen(env, target.id),
  });
  addCookie(response, sessionCookie(request, session.token));
  return response;
}

/** Forget an account on this device: removes only that account's sessions for
 *  this browser. The account, its content and its other devices are untouched. */
async function removeAccount(request, env, { user }) {
  const deviceId = readDeviceId(request);
  const body = await readJson(request);
  const userId = Number(toStringId(body.userId));
  if (!deviceId || !userId) throw new HttpError(400, 'Choose an account to remove.');
  const result = await env.DB.prepare('DELETE FROM sessions WHERE device_id = ? AND user_id = ?')
    .bind(deviceId, userId)
    .run();
  const response = json(200, { ok: true, removed: Number(result.meta.changes) > 0 });
  if (user && Number(user.id) === userId) addCookie(response, sessionCookie(request));
  return response;
}

/* ------------------------------------------------------------------ */
/* Release announcements ("What's new")                                */
/* ------------------------------------------------------------------ */

const RELEASE_VERSION_MAX = 16;

async function listReleaseSeen(env, userId) {
  const rows = await env.DB.prepare(
    'SELECT version FROM release_views WHERE user_id = ? ORDER BY viewed_at DESC LIMIT 50',
  ).bind(userId).all();
  return (rows.results || []).map((row) => row.version);
}

/** Remember that an account has seen a release announcement. Idempotent. */
async function markReleaseSeen(request, env, { user }) {
  const body = await readJson(request);
  const version = clampText(body.version, RELEASE_VERSION_MAX);
  if (!version) throw new HttpError(400, 'A version is required.');
  await env.DB.prepare(
    'INSERT OR IGNORE INTO release_views (user_id, version, viewed_at) VALUES (?, ?, ?)',
  )
    .bind(user.id, version, Date.now())
    .run();
  return json(200, { ok: true, releaseSeen: await listReleaseSeen(env, user.id) });
}

/* ------------------------------------------------------------------ */
/* Account deactivation (reversible, separate from deletion)           */
/* ------------------------------------------------------------------ */

async function deactivateAccount(request, env, { user }) {
  const body = await readJson(request);
  const password = String(body.password ?? '');
  if (!(await verifyPassword(password, user.password_salt, user.password_hash))) {
    throw new HttpError(400, 'Your password is not correct.');
  }
  await env.DB.prepare('UPDATE users SET deactivated_at = ? WHERE id = ?').bind(Date.now(), user.id).run();
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
  return json(200, { ok: true, deactivated: true }, { 'set-cookie': sessionCookie(request) });
}

async function reactivateAccount(_request, env, { user }) {
  await env.DB.prepare('UPDATE users SET deactivated_at = NULL WHERE id = ?').bind(user.id).run();
  return json(200, { ok: true, user: await selfPublicUser(env, await userRow(env, user.id)) });
}

/* ------------------------------------------------------------------ */
/* Owner-only data export                                              */
/* ------------------------------------------------------------------ */

const EXPORT_TTL = 15 * 60 * 1000;
const MAX_EXPORT_BYTES = 60 * 1024 * 1024;

const exportRows = async (env, sql, params = []) =>
  (await env.DB.prepare(sql).bind(...params).all()).results || [];

async function exportBlob(env, key) {
  const single = await env.DB.prepare('SELECT bytes FROM uploads WHERE key = ?').bind(key).first();
  const asBytes = (value) => {
    if (!value) return null;
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (Array.isArray(value)) return new Uint8Array(value);
    return null;
  };
  const direct = asBytes(single && single.bytes);
  if (direct) return direct;
  const parts = await env.DB.prepare('SELECT bytes FROM upload_parts WHERE key = ? ORDER BY part')
    .bind(key)
    .all();
  const chunks = (parts.results || []).map((row) => asBytes(row.bytes)).filter(Boolean);
  if (!chunks.length) return null;
  const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (size > MAX_EXPORT_BYTES) return null;
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

function exportView(row) {
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    sizeBytes: row.size_bytes || 0,
    entryCount: row.entry_count || 0,
    downloadedAt: row.downloaded_at || null,
    error: row.error || '',
  };
}

async function createExport(_request, env, { user }) {
  const stamp = Date.now();
  await env.DB.prepare(
    "UPDATE export_jobs SET status = 'expired' WHERE user_id = ? AND status IN ('ready', 'failed') AND expires_at <= ?",
  )
    .bind(user.id, stamp)
    .run();
  await env.DB.prepare('DELETE FROM export_jobs WHERE user_id = ? AND created_at < ?')
    .bind(user.id, stamp - 7 * 24 * 60 * 60 * 1000)
    .run();
  const id = randomToken(24);
  const expiresAt = stamp + EXPORT_TTL;
  await env.DB.prepare(
    'INSERT INTO export_jobs (id, user_id, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(id, user.id, 'ready', stamp, expiresAt)
    .run();
  return json(201, {
    export: exportView({
      id, status: 'ready', created_at: stamp, expires_at: expiresAt, size_bytes: 0,
      entry_count: 0, downloaded_at: null, error: '',
    }),
  });
}

async function getExport(_request, env, { user, params }) {
  const row = await env.DB.prepare('SELECT * FROM export_jobs WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id)
    .first();
  if (!row) throw new HttpError(404, 'That export does not exist.');
  if (row.status === 'ready' && Number(row.expires_at) <= Date.now()) {
    await env.DB.prepare("UPDATE export_jobs SET status = 'expired' WHERE id = ?").bind(row.id).run();
    row.status = 'expired';
  }
  return json(200, { export: exportView(row) });
}

async function downloadExport(_request, env, { user, params }) {
  const row = await env.DB.prepare('SELECT * FROM export_jobs WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id)
    .first();
  if (!row) throw new HttpError(404, 'That export does not exist.');
  if (Number(row.expires_at) <= Date.now()) {
    await env.DB.prepare("UPDATE export_jobs SET status = 'expired' WHERE id = ?").bind(row.id).run();
    throw new HttpError(410, 'This download link expired. Request a fresh export.');
  }
  let archive;
  let count = 0;
  try {
    const { entries } = await collectExport({
      userId: user.id,
      q: (sql, values) => exportRows(env, sql, values),
      blob: (key) => exportBlob(env, key),
      maxBytes: MAX_EXPORT_BYTES,
    });
    archive = await buildZip(entries);
    count = entries.length;
    await env.DB.prepare(
      "UPDATE export_jobs SET status = 'ready', size_bytes = ?, entry_count = ?, downloaded_at = ?, error = '' WHERE id = ?",
    )
      .bind(archive.length, count, Date.now(), row.id)
      .run();
  } catch (error) {
    await env.DB.prepare("UPDATE export_jobs SET status = 'failed', error = ? WHERE id = ?")
      .bind(String(error.message || 'Export failed.').slice(0, 300), row.id)
      .run();
    throw error;
  }
  const day = new Date().toISOString().slice(0, 10);
  const filename = `twenty-${String(user.username).replace(/[^A-Za-z0-9_-]/g, '')}-${day}.zip`;
  return new Response(archive, {
    status: 200,
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${filename}"`,
      'content-length': String(archive.length),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function createRecoveryCode(request, env, { user }) {
  const body = await readJson(request);
  if (!(await verifyPassword(String(body.currentPassword ?? ''), user.password_salt, user.password_hash))) {
    throw new HttpError(400, 'Your current password is not correct.');
  }
  const recoveryCode = newRecoveryCode();
  const result = await env.DB.prepare(replaceRecoveryCode)
    .bind(await recoveryHash(recoveryCode), user.id, user.password_hash).run();
  if (!result.meta.changes) throw new HttpError(400, 'Your current password is not correct.');
  return json(200, { recoveryCode });
}

async function reset(request, env) {
  const body = await readJson(request);
  const identifier = clampText(body.identifier, 120);
  const code = clampText(body.code, 64);
  const password = String(body.password ?? '');
  if (password.length < 8) throw new HttpError(400, 'Passwords need at least 8 characters.');
  const oldHash = await recoveryHash(code);
  const row = await env.DB.prepare(findRecoveryUser).bind(identifier, identifier, oldHash).first();
  if (!row) throw new HttpError(400, 'That username or recovery code is not correct.');
  const { salt, hash } = await hashPassword(password);
  const recoveryCode = newRecoveryCode();
  const [result] = await env.DB.batch([
    env.DB.prepare(resetWithCode).bind(hash, salt, await recoveryHash(recoveryCode), row.id, oldHash),
    env.DB.prepare(revokeOnPasswordUpdate).bind(row.id, hash),
  ]);
  if (!result.meta.changes) throw new HttpError(400, 'That username or recovery code is not correct.');
  return json(200, { recoveryCode });
}

async function changePassword(request, env, { user, token }) {
  const body = await readJson(request);
  const current = String(body.currentPassword ?? '');
  const next = String(body.newPassword ?? '');
  if (!(await verifyPassword(current, user.password_salt, user.password_hash))) {
    throw new HttpError(400, 'Your current password is not correct.');
  }
  if (next.length < 8) throw new HttpError(400, 'New passwords need at least 8 characters.');
  const { salt, hash } = await hashPassword(next);
  const [result] = await env.DB.batch([
    env.DB.prepare(changeWithPassword).bind(hash, salt, user.id, user.password_hash, token, Date.now()),
    env.DB.prepare(`${revokeOnPasswordUpdate} AND token <> ?`).bind(user.id, hash, token),
  ]);
  if (!result.meta.changes) throw new HttpError(400, 'Your current password is not correct.');
  return json(200, { ok: true });
}

async function updateProfile(request, env, { user }) {
  const contentType = request.headers.get('content-type') || '';
  let fields = {};
  let avatarFile = null;

  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    avatarFile = form.get('avatar');
    for (const key of ['displayName', 'bio', 'pronouns', 'link', 'removeAvatar', 'avatarCrop']) {
      const value = form.get(key);
      if (typeof value === 'string') fields[key] = value;
    }
  } else {
    fields = await readJson(request);
  }

  const displayName = 'displayName' in fields ? clampText(fields.displayName, 40) : user.display_name;
  const bio = 'bio' in fields ? clampText(fields.bio, 200) : user.bio;

  // Optional public pronouns — never auto-assigned, '' means hidden.
  const pronouns = 'pronouns' in fields ? clampText(fields.pronouns, MAX_PRONOUN_LENGTH) : user.pronouns;

  // A single link, validated to a safe absolute http(s) URL. An invalid value
  // is rejected rather than silently dropped so the user gets feedback.
  let link = user.profile_link;
  if ('link' in fields) {
    const cleaned = sanitizeProfileLink(fields.link);
    if (cleaned === null) throw new HttpError(400, 'That profile link is not a valid http or https address.');
    link = cleaned;
  }

  let avatar = user.avatar;
  let avatarCrop = user.avatar_crop || '';
  if (avatarFile && typeof avatarFile !== 'string' && avatarFile.size > 0) {
    const saved = await saveUpload(env, avatarFile, 'av', MAX_AVATAR_BYTES);
    if (user.avatar) await removeUpload(env, user.avatar);
    avatar = saved;
    // A brand-new picture starts with a fresh crop unless one is supplied.
    avatarCrop = '';
  } else if (String(fields.removeAvatar) === 'true') {
    if (user.avatar) await removeUpload(env, user.avatar);
    avatar = null;
    avatarCrop = '';
  }
  if ('avatarCrop' in fields) avatarCrop = sanitizeCrop(fields.avatarCrop);

  await env.DB.prepare('UPDATE users SET display_name = ?, bio = ?, pronouns = ?, profile_link = ?, avatar = ?, avatar_crop = ? WHERE id = ?')
    .bind(displayName || user.username, bio, pronouns, link, avatar, avatarCrop, user.id)
    .run();
  return json(200, { user: await selfPublicUser(env, await userRow(env, user.id)) });
}

/** Availability probe for the settings form. Never exposes account details. */
async function usernameAvailable(_request, env, { user, url }) {
  const username = clampText(url.searchParams.get('username'), 20);
  if (!username) return json(200, { username, available: false, valid: false, reason: 'empty' });
  if (!USERNAME_RE.test(username)) {
    return json(200, { username, available: false, valid: false, reason: 'invalid' });
  }
  if (username.toLowerCase() === user.username.toLowerCase()) {
    return json(200, { username, available: false, valid: true, reason: 'same' });
  }
  const taken = await env.DB.prepare('SELECT 1 AS x FROM users WHERE username = ? COLLATE NOCASE')
    .bind(username)
    .first();
  return json(200, { username, available: !taken, valid: true, reason: taken ? 'taken' : 'ok' });
}

/** Rename the signed-in account in place: the user id (and everything that
 *  points at it) never changes. Uniqueness is enforced by the database and
 *  re-checked atomically so two concurrent claims cannot both win. */
async function changeUsername(request, env, { user }) {
  const body = await readJson(request);
  const username = clampText(body.username, 20);
  if (!USERNAME_RE.test(username)) {
    throw new HttpError(400, 'Usernames use 3–20 letters, numbers or underscores.');
  }
  if (username.toLowerCase() === user.username.toLowerCase()) {
    throw new HttpError(400, 'That is already your username.');
  }
  let changes = 0;
  try {
    const result = await env.DB.prepare(
      `UPDATE users SET username = ?
       WHERE id = ? AND NOT EXISTS (
         SELECT 1 FROM users WHERE username = ? COLLATE NOCASE AND id <> ?
       )`,
    )
      .bind(username, user.id, username, user.id)
      .run();
    changes = Number(result?.meta?.changes ?? result?.changes ?? 0);
  } catch (error) {
    if (/unique|constraint/i.test(String(error && error.message))) {
      throw new HttpError(409, 'That username is already taken.');
    }
    throw error;
  }
  if (changes !== 1) throw new HttpError(409, 'That username is already taken.');
  return json(200, { user: await selfPublicUser(env, await userRow(env, user.id)), previous: user.username });
}

/** Every upload key owned by this account: avatar, post media, songs, the
 *  attachments of its live messages, and the attachments of saved threads it
 *  owns (its own messages kept from someone else's earlier deletion). Captured
 *  before any rows are removed so nothing is missed. */
async function collectUserUploadKeys(env, userId) {
  const keys = new Set();
  const add = (value) => { if (value) keys.add(value); };
  const user = await env.DB.prepare('SELECT avatar FROM users WHERE id = ?').bind(userId).first();
  if (user) add(user.avatar);
  const posts = await env.DB.prepare('SELECT image FROM posts WHERE user_id = ?').bind(userId).all();
  for (const row of posts.results || []) add(row.image);
  const media = await env.DB
    .prepare('SELECT image FROM post_media WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)')
    .bind(userId)
    .all();
  for (const row of media.results || []) add(row.image);
  try {
    const videos = await env.DB
      .prepare('SELECT pv.key FROM post_videos pv JOIN posts p ON p.id = pv.post_id WHERE p.user_id = ?')
      .bind(userId)
      .all();
    for (const row of videos.results || []) add(row.key);
  } catch {
    // Table may not exist until the additive migration runs; nothing to collect.
  }
  const songs = await env.DB.prepare('SELECT audio, cover FROM songs WHERE user_id = ?').bind(userId).all();
  for (const row of songs.results || []) { add(row.audio); add(row.cover); }
  try {
    const stationRows = await env.DB.prepare('SELECT media_key, image_key FROM station_media WHERE user_id = ?').bind(userId).all();
    for (const row of stationRows.results || []) { add(row.media_key); add(row.image_key); }
  } catch {
    // Table may not exist until the additive migration runs; nothing to collect.
  }
  try {
    const sessionRows = await env.DB.prepare('SELECT storage_key FROM station_upload_sessions WHERE user_id = ?').bind(userId).all();
    for (const row of sessionRows.results || []) add(row.storage_key);
  } catch {
    // Table may not exist until the additive migration runs; nothing to collect.
  }
  try {
    const covers = await env.DB.prepare('SELECT image_key FROM favorite_category_covers WHERE user_id = ?').bind(userId).all();
    for (const row of covers.results || []) add(row.image_key);
  } catch {
    // Table may not exist until the additive migration runs; nothing to collect.
  }
  try {
    const covers = await env.DB.prepare(
      `SELECT c.image_key FROM favorite_item_covers c
       JOIN profile_favorites f ON f.id = c.favorite_id
       WHERE f.user_id = ?`,
    ).bind(userId).all();
    for (const row of covers.results || []) add(row.image_key);
  } catch {
    // Table may not exist until the additive migration runs; nothing to collect.
  }
  const live = await env.DB
    .prepare(
      `SELECT a.key, a.thumb FROM message_attachments a
        JOIN messages m ON m.id = a.message_id
       WHERE m.sender_id = ?`,
    )
    .bind(userId)
    .all();
  for (const row of live.results || []) { add(row.key); add(row.thumb); }
  const saved = await env.DB
    .prepare(
      `SELECT a.key, a.thumb FROM saved_message_attachments a
        JOIN saved_messages m ON m.id = a.message_id
        JOIN saved_conversations s ON s.id = m.conversation_id
       WHERE s.owner_id = ?`,
    )
    .bind(userId)
    .all();
  for (const row of saved.results || []) { add(row.key); add(row.thumb); }
  const savedItems = await env.DB
    .prepare('SELECT key, thumb FROM saved_item_attachments WHERE item_id IN (SELECT id FROM saved_items WHERE owner_id = ?)')
    .bind(userId)
    .all();
  for (const row of savedItems.results || []) { add(row.key); add(row.thumb); }
  try {
    const windowRows = await env.DB.prepare('SELECT image_key FROM window_entries WHERE user_id = ?').bind(userId).all();
    for (const row of windowRows.results || []) add(row.image_key);
  } catch {
    // Window tables may not exist until the additive migration runs.
  }
  try {
    const rollRows = await env.DB.prepare('SELECT image_key FROM roll_frames WHERE user_id = ?').bind(userId).all();
    for (const row of rollRows.results || []) add(row.image_key);
  } catch {
    // Roll tables may not exist until the additive migration runs.
  }
  return [...keys];
}

/** Permanently delete the signed-in account and everything it owns.
 *
 *  The account row itself is removed, so no profile, search result, post,
 *  comment, reaction, friendship or "[deleted]" placeholder survives. Before
 *  the row goes, the other participant's messages in every shared 1:1
 *  conversation are copied into the saved_conversations tables (a conversation
 *  cannot reference a deleted user row under D1's always-on foreign keys), then
 *  every live conversation involving this account is dropped. Surviving upload
 *  bytes are kept; the deleted account's owned uploads are removed once no
 *  record still references them. Requires the current password and the exact
 *  username as confirmation. */
async function deleteAccount(request, env, { user }) {
  const body = await readJson(request);
  const password = String(body.password ?? '');
  const typed = clampText(body.username, 40);
  if (user.is_creator) throw new HttpError(403, 'The creator account cannot be deleted.');
  if (!(await verifyPassword(password, user.password_salt, user.password_hash))) {
    throw new HttpError(403, 'Your current password is not correct.');
  }
  if (typed.toLowerCase() !== user.username.toLowerCase()) {
    throw new HttpError(400, 'Type your username to confirm.');
  }

  await removeUserAccount(env, user);
  return json(200, { ok: true, deleted: true }, { 'set-cookie': sessionCookie(request) });
}

/** Shared, transaction-safe permanent removal used by self-deletion and the
 *  creator's carefully confirmed account-deletion moderation action. The caller
 *  is responsible for authorization and confirmation. */
async function removeUserAccount(env, user) {
  const uploadKeys = await collectUserUploadKeys(env, user.id);
  const at = Date.now();

  // One atomic batch: archive survivors, drop the conversations, clear dangling
  // notifications, and delete the account row. D1 runs a batch in a single
  // transaction and rolls the whole thing back if any statement fails.
  const statements = [
    env.DB.prepare(
      `INSERT OR IGNORE INTO saved_conversations
         (id, owner_id, removed_id, created_at, last_message_at, saved_at)
       SELECT c.id,
              CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END,
              ?, c.created_at,
              (SELECT MAX(m.created_at) FROM messages m
                WHERE m.conversation_id = c.id AND m.sender_id <> ?),
              ?
         FROM conversations c
        WHERE (c.user_a = ? OR c.user_b = ?)
          AND EXISTS (SELECT 1 FROM messages m
                       WHERE m.conversation_id = c.id AND m.sender_id <> ?)`,
    ).bind(user.id, user.id, user.id, at, user.id, user.id, user.id),
    env.DB.prepare(
      `INSERT OR IGNORE INTO saved_messages
         (id, conversation_id, sender_id, body, reply_to_id, edited_at, forwarded_from, created_at)
       SELECT m.id, m.conversation_id, m.sender_id, m.body, m.reply_to_id,
              m.edited_at, m.forwarded_from, m.created_at
         FROM messages m
         JOIN saved_conversations s ON s.id = m.conversation_id
        WHERE m.sender_id <> ?`,
    ).bind(user.id),
    env.DB.prepare(
      `INSERT OR IGNORE INTO saved_message_attachments
         (message_id, kind, key, mime, name, size, width, height, duration, thumb, created_at)
       SELECT a.message_id, a.kind, a.key, a.mime, a.name, a.size,
              a.width, a.height, a.duration, a.thumb, a.created_at
         FROM message_attachments a
         JOIN saved_messages sm ON sm.id = a.message_id`,
    ),
    env.DB.prepare(
      `DELETE FROM notifications
        WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)
           OR comment_id IN (SELECT id FROM comments WHERE user_id = ?)`,
    ).bind(user.id, user.id),
    // Every friendship and pending friend request involving this account, one
    // direction only. The users cascade also covers this, but the explicit,
    // id-scoped delete guarantees it even if foreign keys were ever off, and
    // never touches a friendship between two other people.
    env.DB.prepare('DELETE FROM friendships WHERE requester_id = ? OR addressee_id = ?').bind(user.id, user.id),
    env.DB.prepare(
      `DELETE FROM notifications
        WHERE type IN ('friend_request', 'friend_accept')
          AND (user_id = ? OR actor_id = ?)`,
    ).bind(user.id, user.id),
    env.DB.prepare('DELETE FROM conversations WHERE user_a = ? OR user_b = ?').bind(user.id, user.id),
    // Keep other people's replies to this account's comments: deeper replies
    // keep their surviving parent (and use it as their thread root), direct
    // children detach to top level, so the comment cascade removes only the
    // account's own comments.
    env.DB.prepare(
      `UPDATE comments SET root_id = parent_id
        WHERE user_id <> ? AND parent_id IS NOT NULL
          AND parent_id NOT IN (SELECT id FROM comments WHERE user_id = ?)
          AND root_id IN (SELECT id FROM comments WHERE user_id = ?)`,
    ).bind(user.id, user.id, user.id),
    env.DB.prepare(
      `UPDATE comments SET parent_id = NULL, root_id = NULL
        WHERE user_id <> ? AND parent_id IN (SELECT id FROM comments WHERE user_id = ?)`,
    ).bind(user.id, user.id),
    // The owner's favorites are private presentation rows; drop them explicitly
    // (the users cascade also covers this) so nothing lingers if foreign keys
    // were ever disabled. Only this account's rows match.
    env.DB.prepare('DELETE FROM favorite_category_covers WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM favorite_item_covers WHERE favorite_id IN (SELECT id FROM profile_favorites WHERE user_id = ?)').bind(user.id),
    env.DB.prepare('DELETE FROM profile_favorites WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ];
  // Station tables are added by the additive 10.0.0.2 migration. Try the full
  // atomic delete first; on a pre-migration database retry without them (the
  // failed batch rolled back, so nothing was removed yet).
  const usersDelete = statements[statements.length - 1];
  const beforeUsers = statements.slice(0, -1);
  const stationDeletes = [
    env.DB.prepare('DELETE FROM station_playlist WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM station_media WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM station_upload_sessions WHERE user_id = ?').bind(user.id),
  ];
  try {
    await env.DB.batch([...beforeUsers, ...stationDeletes, usersDelete]);
  } catch (error) {
    if (!/no such table:\s*station_(playlist|media|upload_sessions)/i.test(String(error && error.message))) throw error;
    await env.DB.batch(statements);
  }

  // The account is gone; remove its owned bytes that nothing references now.
  await purgeUploads(env, uploadKeys);
}

async function searchUsers(_request, env, { user, url }) {
  const q = clampText(url.searchParams.get('q'), 40);
  const rows = q
    ? await env.DB.prepare(
        `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u
          WHERE (u.username LIKE ? OR u.display_name LIKE ?) AND u.id <> ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
          ORDER BY u.username LIMIT 20`,
      )
        .bind(`%${q}%`, `%${q}%`, user ? user.id : 0)
        .all()
    : await env.DB.prepare(
        `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u
          WHERE u.id <> ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
          ORDER BY u.id DESC LIMIT 20`,
      )
        .bind(user ? user.id : 0)
        .all();
  return json(200, { users: await withRelation(env, rows.results || [], user ? user.id : null) });
}

/** One stored favorite as returned to a client. */
function favoriteView(row) {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    subtitle: row.subtitle || '',
    detail: row.detail || '',
    visibility: row.visibility || 'everyone',
    position: row.position || 0,
  };
}

/** A profile's favorites, already filtered for the viewer. The owner always
 *  sees everything; a visitor sees public items and, only when a mutual
 *  friendship exists, friend-only items. "only_me" is never shared. */
async function favoritesFor(env, userId, viewerId) {
  const rows = await env.DB.prepare('SELECT * FROM profile_favorites WHERE user_id = ? ORDER BY position ASC, id ASC')
    .bind(userId)
    .all();
  const list = rows.results || [];
  const covers = await favoriteItemCoversFor(env, userId);
  const isFriend = viewerId === userId
    ? false
    : (await relationBetween(env, viewerId, userId)) === 'friends';
  const visible = viewerId === userId ? list : list.filter((row) => {
    const visibility = row.visibility || 'everyone';
    return visibility === 'everyone' || (visibility === 'friends' && isFriend);
  });
  return visible.map((row) => ({ ...favoriteView(row), cover: covers.get(row.id) || null }));
}

/** A profile's per-category cover images, keyed by category. Covers are
 *  presentation only, so like the favorites they are shared with every viewer. */
async function favoriteCoversFor(env, userId) {
  let rows = [];
  try {
    const result = await env.DB
      .prepare('SELECT category, image_key, crop FROM favorite_category_covers WHERE user_id = ?')
      .bind(userId)
      .all();
    rows = result.results || [];
  } catch {
    return {};
  }
  const covers = {};
  for (const row of rows) {
    covers[row.category] = { image: mediaUrl(row.image_key), key: row.image_key, crop: cropValue(row.crop) };
  }
  return covers;
}

/** Each favorite item's optional custom cover, keyed by favorite id. Covers are
 *  presentation only, so they follow the same visibility as the item itself.
 *  Read defensively: the table arrives with a purely additive migration. */
async function favoriteItemCoversFor(env, userId) {
  const map = new Map();
  let rows = [];
  try {
    const result = await env.DB
      .prepare(
        `SELECT c.favorite_id, c.image_key, c.crop
         FROM favorite_item_covers c
         JOIN profile_favorites f ON f.id = c.favorite_id
         WHERE f.user_id = ?`,
      )
      .bind(userId)
      .all();
    rows = result.results || [];
  } catch {
    // Table may not exist until the additive migration runs.
    return map;
  }
  for (const row of rows) {
    map.set(row.favorite_id, {
      image: mediaUrl(row.image_key), key: row.image_key, crop: cropValue(row.crop),
    });
  }
  return map;
}

async function getProfile(_request, env, { user, params }) {
  const target = await userByName(env, params.username);
  if (!target || target.deleted_at || target.deactivated_at) throw new HttpError(404, 'That profile does not exist.');
  const viewer = user ? user.id : null;
  const rows = await env.DB.prepare(
    `${POST_SELECT} WHERE p.hidden_from_profile = 0 AND ${livePostClause('p')} AND (
       p.user_id = ?
       OR EXISTS(SELECT 1 FROM post_collaborators pc
                 WHERE pc.post_id = p.id AND pc.user_id = ? AND pc.status = 'accepted')
     ) ORDER BY p.id DESC`,
  )
    .bind(viewer, viewer, target.id, target.id)
    .all();
  const posts = (rows.results || []).map((row) => postView(row, null, viewer));
  const repostRows = await env.DB.prepare(`${REPOST_SELECT} WHERE r.user_id = ? AND ${livePostClause('p')} ORDER BY r.id DESC LIMIT 60`)
    .bind(viewer, viewer, target.id)
    .all();
  const reposts = (repostRows.results || []).map((row) => repostView(row, viewer));
  const songRows = await env.DB.prepare('SELECT * FROM songs WHERE user_id = ? ORDER BY id DESC')
    .bind(target.id)
    .all();
  const songs = (songRows.results || []).map(songView);
  const orderRows = await env.DB.prepare('SELECT kind, item_id FROM profile_order WHERE user_id = ? ORDER BY position ASC')
    .bind(target.id)
    .all();
  const order = (orderRows.results || []).map((row) => `${row.kind}:${row.item_id}`);
  const profileModeration = viewer === target.id ? await moderationStateFor(env, target.id) : null;
  const ownerPresence = viewer === target.id ? await presenceSettingsFor(env, target.id) : null;
  const viewerMuted = viewer ? await mutedEither(env, viewer, target.id) : false;
  const card = await ensureIdCard(env, target.id);
  const gardenVisibility = await flowerVisibilityFor(env, target.id);
  const gardenCanView = (!!viewer && Number(viewer) === Number(target.id))
    || gardenVisibility === FLOWER_GARDEN_VISIBILITY.EVERYONE;
  let gardenFlowerCount = 0;
  if (gardenCanView) {
    const countRow = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM user_flowers WHERE user_id = ? AND moved_at IS NOT NULL',
    ).bind(target.id).first();
    gardenFlowerCount = Number(countRow && countRow.n) || 0;
  }
  return json(200, {
    user: {
      ...publicUser(target, viewer, profileModeration, ownerPresence),
      relation: await relationBetween(env, viewer, target.id),
      // Muting is a private relationship: only the signed-in viewer learns it.
      ...(viewer ? { muted: await isMuted(env, viewer, target.id) } : {}),
      presence: await presenceViewFor(env, target.id, viewer),
      idCard: { publicId: card.public_id, tagline: card.tagline || '' },
    },
    postCount: posts.length,
    friends: await friendCount(env, target.id),
    garden: { canView: gardenCanView, flowerCount: gardenFlowerCount },
    posts,
    reposts,
    songs,
    favorites: await favoritesFor(env, target.id, viewer),
    favoriteCovers: await favoriteCoversFor(env, target.id),
    order,
  });
}

/* ------------------------------------------------------------------ */
/* Presence privacy                                                    */
/* ------------------------------------------------------------------ */

async function getPresence(_request, env, { user }) {
  return json(200, { presence: await presenceSettingsFor(env, user.id) });
}

async function setPresence(request, env, { user }) {
  const body = await readJson(request);
  const settings = await savePresenceSettings(env, user.id, body, await presenceSettingsFor(env, user.id));
  return json(200, { presence: settings });
}

/* ------------------------------------------------------------------ */
/* Digital ID card                                                     */
/* ------------------------------------------------------------------ */

async function getIdCard(_request, env, { user, params }) {
  const target = await userByName(env, params.username);
  if (!target || target.deleted_at || target.deactivated_at) throw new HttpError(404, 'That profile does not exist.');
  const card = await ensureIdCard(env, target.id);
  return json(200, { idCard: idCardPayload(target, card, user ? user.id : null) });
}

async function getOwnIdCard(_request, env, { user }) {
  const card = await ensureIdCard(env, user.id);
  return json(200, { idCard: idCardPayload(user, card, user.id) });
}

async function updateIdCard(request, env, { user }) {
  const body = await readJson(request);
  const card = await ensureIdCard(env, user.id);
  const tagline = body.tagline !== undefined ? sanitizeTagline(body.tagline) : (card.tagline || '');
  await env.DB.prepare('UPDATE user_id_cards SET tagline = ?, updated_at = ? WHERE user_id = ?')
    .bind(tagline, Date.now(), user.id).run();
  const freshCard = await env.DB.prepare('SELECT * FROM user_id_cards WHERE user_id = ?').bind(user.id).first();
  const target = await userRow(env, user.id);
  return json(200, { idCard: idCardPayload(target, freshCard, user.id) });
}

/* ------------------------------------------------------------------ */
/* Post location search                                                */
/* ------------------------------------------------------------------ */

async function searchLocations(_request, env, { user, url }) {
  if (!user) throw new HttpError(401, 'Please sign in first.');
  const query = String(url.searchParams.get('q') || '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (query.length < 2) return json(200, { query, results: [] });
  const results = [];
  let timer = null;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 5000);
    const endpoint = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=en&format=json`;
    const response = await fetch(endpoint, { headers: { accept: 'application/json' }, signal: controller.signal });
    if (response.ok) {
      const data = await response.json();
      const seen = new Set();
      for (const item of Array.isArray(data.results) ? data.results : []) {
        const safe = sanitizeGeoResult(item);
        if (!safe) continue;
        const key = `${safe.label.toLowerCase()}|${safe.detail.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push(safe);
      }
    }
  } catch {
    // Offline, rate-limited or malformed upstream: manual entry stays available.
  } finally {
    if (timer) clearTimeout(timer);
  }
  return json(200, { query, results: results.slice(0, 6) });
}

/* ------------------------------------------------------------------ */
/* Login activity and session management                               */
/* ------------------------------------------------------------------ */

async function listSessions(_request, env, { user, token }) {
  const rows = await env.DB.prepare(
    `SELECT s.token, s.created_at, s.expires_at,
            sm.browser, sm.os, sm.device_label, sm.login_location,
            sm.last_seen_at, sm.created_at AS meta_created_at
       FROM sessions s
       LEFT JOIN session_meta sm ON sm.session_token = s.token
      WHERE s.user_id = ?
      ORDER BY COALESCE(sm.last_seen_at, s.created_at) DESC, s.created_at DESC
      LIMIT 50`,
  ).bind(user.id).all();
  const stamp = Date.now();
  const sessions = [];
  for (const row of rows.results || []) {
    const id = await sessionPublicId(row.token);
    if (!id) continue;
    sessions.push({
      id,
      current: row.token === token,
      browser: row.browser || 'Unknown',
      os: row.os || 'Unknown',
      deviceLabel: row.device_label || 'Unknown device',
      location: row.login_location || '',
      createdAt: Number(row.meta_created_at || row.created_at) || Number(row.created_at) || 0,
      lastActiveAt: Number(row.last_seen_at || row.created_at) || Number(row.created_at) || 0,
      expiresAt: Number(row.expires_at) || 0,
      status: Number(row.expires_at) > stamp ? 'active' : 'expired',
    });
  }
  return json(200, { sessions });
}

async function revokeSession(_request, env, { user, token, params }) {
  const wanted = String(params.sessionId || '').trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(wanted)) throw new HttpError(404, 'That session was not found.');
  const rows = await env.DB.prepare('SELECT token FROM sessions WHERE user_id = ?').bind(user.id).all();
  let match = null;
  for (const row of rows.results || []) {
    if ((await sessionPublicId(row.token)) === wanted) {
      match = row.token;
      break;
    }
  }
  if (!match) throw new HttpError(404, 'That session was not found.');
  if (match === token) throw new HttpError(400, 'Use Sign out to end the current session.');
  await env.DB.prepare('DELETE FROM session_meta WHERE session_token = ?').bind(match).run();
  const result = await env.DB.prepare('DELETE FROM sessions WHERE token = ? AND user_id = ?').bind(match, user.id).run();
  return json(200, {
    ok: true,
    revoked: wanted,
    revokedCount: Number(result.meta && result.meta.changes) || 0,
  });
}

async function revokeOtherSessions(_request, env, { user, token }) {
  const rows = await env.DB.prepare('SELECT token FROM sessions WHERE user_id = ? AND token <> ?')
    .bind(user.id, token || '').all();
  const tokens = (rows.results || []).map((row) => row.token);
  if (tokens.length) {
    const marks = tokens.map(() => '?').join(',');
    await env.DB.prepare(`DELETE FROM session_meta WHERE session_token IN (${marks})`).bind(...tokens).run();
  }
  const result = await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?')
    .bind(user.id, token || '').run();
  return json(200, {
    ok: true,
    revokedCount: Number(result.meta && result.meta.changes) || tokens.length,
  });
}

/* ------------------------------------------------------------------ */
/* Songs                                                               */
/* ------------------------------------------------------------------ */

/**
 * Save the owner's custom profile grid order. This only rewrites
 * `profile_order` presentation rows; it never touches posts, reposts,
 * timestamps, likes or comments. Entries the caller does not own are ignored.
 */
async function reorderProfile(request, env, { user }) {
  const body = await readJson(request);
  const raw = Array.isArray(body.order) ? body.order : Array.isArray(body.items) ? body.items : [];
  const cleaned = [];
  const seen = new Set();
  for (const entry of raw) {
    const text = String(entry || '').trim();
    const match = /^([pr]):(\d+)$/.exec(text);
    if (!match) continue;
    if (seen.has(text)) continue;
    const kind = match[1];
    const itemId = Number(match[2]);
    const table = kind === 'p' ? 'posts' : 'reposts';
    const exists = await env.DB.prepare(`SELECT 1 AS ok FROM ${table} WHERE id = ? AND user_id = ?`)
      .bind(itemId, user.id)
      .first();
    if (!exists) continue;
    seen.add(text);
    cleaned.push({ kind, itemId });
  }

  const statements = [env.DB.prepare('DELETE FROM profile_order WHERE user_id = ?').bind(user.id)];
  cleaned.forEach((item, index) => {
    statements.push(
      env.DB.prepare('INSERT INTO profile_order (user_id, kind, item_id, position) VALUES (?, ?, ?, ?)')
        .bind(user.id, item.kind, item.itemId, index),
    );
  });
  await env.DB.batch(statements);
  return json(200, { order: cleaned.map((item) => `${item.kind}:${item.itemId}`) });
}

/* ------------------------------------------------------------------ */
/* Profile favorites                                                   */
/* ------------------------------------------------------------------ */

/** Normalize a favorite body into safe, bounded fields. */
function favoriteFields(body, base = {}) {
  const category = body.category !== undefined
    ? clampText(body.category, 20).toLowerCase()
    : (base.category || '');
  if (!FAVORITE_CATEGORIES.has(category)) throw new HttpError(400, 'Unknown favorite category.');
  const title = body.title !== undefined ? clampText(body.title, MAX_FAVORITE_TITLE) : (base.title || '');
  if (!title) throw new HttpError(400, 'A favorite needs a title.');
  const subtitle = body.subtitle !== undefined
    ? clampText(body.subtitle, MAX_FAVORITE_SUBTITLE) : (base.subtitle || '');
  const detail = body.detail !== undefined
    ? clampText(body.detail, MAX_FAVORITE_DETAIL) : (base.detail || '');
  const visibility = body.visibility !== undefined && FAVORITE_VISIBILITY.has(body.visibility)
    ? body.visibility : (base.visibility || 'everyone');
  return { category, title, subtitle, detail, visibility };
}

async function createFavorite(request, env, { user }) {
  const body = await readJson(request);
  const fields = favoriteFields(body);
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_favorites WHERE user_id = ?')
    .bind(user.id)
    .first();
  if ((Number(count && count.n) || 0) >= MAX_FAVORITES) {
    throw new HttpError(400, 'You have reached the favorites limit.');
  }
  const nextRow = await env.DB.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM profile_favorites WHERE user_id = ?')
    .bind(user.id)
    .first();
  const position = Number(nextRow && nextRow.p) || 0;
  const result = await env.DB.prepare(
    `INSERT INTO profile_favorites (user_id, category, title, subtitle, detail, position, visibility, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(user.id, fields.category, fields.title, fields.subtitle, fields.detail, position, fields.visibility, Date.now())
    .run();
  const row = await env.DB.prepare('SELECT * FROM profile_favorites WHERE id = ?')
    .bind(result.meta.last_row_id)
    .first();
  return json(201, { favorite: favoriteView(row) });
}

async function updateFavorite(request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT * FROM profile_favorites WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'That favorite is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your favorite.');
  const body = await readJson(request);
  const fields = favoriteFields(body, row);
  await env.DB.prepare('UPDATE profile_favorites SET category = ?, title = ?, subtitle = ?, detail = ?, visibility = ? WHERE id = ?')
    .bind(fields.category, fields.title, fields.subtitle, fields.detail, fields.visibility, id)
    .run();
  const updated = await env.DB.prepare('SELECT * FROM profile_favorites WHERE id = ?').bind(id).first();
  return json(200, { favorite: favoriteView(updated) });
}

async function deleteFavorite(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT * FROM profile_favorites WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'That favorite is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your favorite.');
  // Drop the item's cover reference too (the favorites cascade also covers this)
  // so nothing lingers if foreign keys were ever disabled. Bytes are untouched.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM favorite_item_covers WHERE favorite_id = ?').bind(id),
    env.DB.prepare('DELETE FROM profile_favorites WHERE id = ?').bind(id),
  ]);
  return json(200, { deleted: id });
}

/** Persist the owner's custom favorites order. Only their own rows move; ids
 *  that are not theirs (or are unknown/duplicated) are ignored. */
async function reorderFavorites(request, env, { user }) {
  const body = await readJson(request);
  const raw = Array.isArray(body.order) ? body.order : Array.isArray(body.items) ? body.items : [];
  const ownedRows = await env.DB.prepare('SELECT id FROM profile_favorites WHERE user_id = ?').bind(user.id).all();
  const owned = new Set((ownedRows.results || []).map((r) => Number(r.id)));
  const seen = new Set();
  const cleaned = [];
  for (const entry of raw) {
    const id = toStringId(entry);
    if (id === null || !owned.has(id) || seen.has(id)) continue;
    seen.add(id);
    cleaned.push(id);
  }
  const statements = cleaned.map((id, index) => env.DB.prepare('UPDATE profile_favorites SET position = ? WHERE id = ? AND user_id = ?')
    .bind(index, id, user.id));
  if (statements.length) await env.DB.batch(statements);
  return json(200, { order: cleaned });
}

/* Per-category cover images. Each category owns an independent cover row;
 *  putting a new image only rewrites that one row, and removing a cover only
 *  drops the reference — the stored bytes are never deleted here, so an image
 *  shared with a post, message or another category is never destroyed. */

function favoriteCoverCategory(params) {
  const category = clampText(String((params && params.category) || ''), 20).toLowerCase();
  if (!FAVORITE_CATEGORIES.has(category)) throw new HttpError(400, 'Unknown favorite category.');
  return category;
}

async function setFavoriteCover(request, env, { user, params }) {
  const category = favoriteCoverCategory(params);
  const body = await readJson(request);
  const key = String(body.key || '').trim();
  // Trust the key only if it names a real stored upload, exactly like the
  // message-attachment path; the client uploads the bytes first.
  if (!MEDIA_KEY_RE.test(key) || !(await mediaKeyExists(env, key))) {
    throw new HttpError(400, 'Please choose a valid image.');
  }
  const crop = sanitizeCrop(body.crop);
  await env.DB.prepare(
    `INSERT INTO favorite_category_covers (user_id, category, image_key, crop, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, category) DO UPDATE SET image_key = excluded.image_key, crop = excluded.crop`,
  )
    .bind(user.id, category, key, crop, Date.now())
    .run();
  return json(200, { cover: { category, image: mediaUrl(key), key, crop: cropValue(crop) } });
}

async function deleteFavoriteCover(_request, env, { user, params }) {
  const category = favoriteCoverCategory(params);
  // Only the reference is removed; the underlying upload is intentionally kept.
  await env.DB.prepare('DELETE FROM favorite_category_covers WHERE user_id = ? AND category = ?')
    .bind(user.id, category)
    .run();
  return json(200, { deleted: category });
}

/** A single favorite item's optional custom cover. It lives in its own row
 *  (its own table, keyed by the favorite id), so it never collides with, reads
 *  from or overwrites any other item's cover, any per-category cover or the
 *  item's own original artwork. */
async function setFavoriteItemCover(request, env, { user, params }) {
  const id = toStringId(params.id);
  const favorite = await env.DB
    .prepare('SELECT id FROM profile_favorites WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first();
  if (!favorite) throw new HttpError(404, 'That favorite is gone.');
  const body = await readJson(request);
  const key = String(body.key || '').trim();
  // Trust the key only if it names a real stored upload, exactly like the
  // message-attachment path; the client uploads the bytes first.
  if (!MEDIA_KEY_RE.test(key) || !(await mediaKeyExists(env, key))) {
    throw new HttpError(400, 'Please choose a valid image.');
  }
  const crop = sanitizeCrop(body.crop);
  await env.DB.prepare(
    `INSERT INTO favorite_item_covers (favorite_id, image_key, crop, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(favorite_id) DO UPDATE SET image_key = excluded.image_key, crop = excluded.crop`,
  )
    .bind(id, key, crop, Date.now())
    .run();
  return json(200, { cover: { image: mediaUrl(key), key, crop: cropValue(crop) } });
}

async function deleteFavoriteItemCover(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const favorite = await env.DB
    .prepare('SELECT id FROM profile_favorites WHERE id = ? AND user_id = ?')
    .bind(id, user.id)
    .first();
  if (!favorite) throw new HttpError(404, 'That favorite is gone.');
  // Only the reference is removed; the underlying upload is intentionally kept.
  await env.DB.prepare('DELETE FROM favorite_item_covers WHERE favorite_id = ?').bind(id).run();
  return json(200, { deleted: id });
}

async function createSong(request, env, { user }) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.includes('multipart/form-data')) throw new HttpError(400, 'Expected an upload.');

  const form = await request.formData();
  const title = clampText(form.get('title'), 60);
  if (!title) throw new HttpError(400, 'Give your song a name.');
  const artist = clampText(form.get('artist'), 60);

  const audioFile = form.get('audio');
  const coverFile = form.get('cover');

  // A profile has one song; remember the old row so it can be replaced.
  const previousRows = await env.DB.prepare('SELECT audio, cover FROM songs WHERE user_id = ?')
    .bind(user.id)
    .all();
  const previous = previousRows.results || [];

  const audio = await saveAudio(env, audioFile, 'song', MAX_AUDIO_BYTES);
  let cover = null;
  try {
    if (coverFile && typeof coverFile !== 'string' && coverFile.size > 0) {
      cover = await saveUpload(env, coverFile, 'cover', MAX_IMAGE_BYTES);
    }
  } catch (error) {
    await removeUpload(env, audio);
    throw error;
  }

  const oldKeys = [];
  for (const row of previous) {
    if (row.audio) oldKeys.push(row.audio);
    if (row.cover) oldKeys.push(row.cover);
  }

  // One transaction: drop the previous song and its bytes, then add the new
  // one. The unique per-user index also blocks a second song.
  const statements = [];
  if (oldKeys.length) {
    const marks = oldKeys.map(() => '?').join(', ');
    statements.push(
      env.DB.prepare(`DELETE FROM upload_parts WHERE key IN (${marks})`).bind(...oldKeys),
      env.DB.prepare(`DELETE FROM uploads WHERE key IN (${marks})`).bind(...oldKeys),
    );
  }
  statements.push(
    env.DB.prepare('DELETE FROM songs WHERE user_id = ?').bind(user.id),
    env.DB.prepare(
      'INSERT INTO songs (user_id, title, artist, audio, cover, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(user.id, title, artist, audio, cover, Date.now()),
  );

  try {
    await env.DB.batch(statements);
  } catch (error) {
    // Do not leave the new audio/cover behind if the swap failed.
    await removeUpload(env, audio);
    if (cover) await removeUpload(env, cover);
    throw error;
  }

  const row = await env.DB.prepare('SELECT * FROM songs WHERE user_id = ? ORDER BY id DESC LIMIT 1')
    .bind(user.id)
    .first();
  return json(201, { song: songView(row) });
}

async function deleteSong(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT * FROM songs WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'That song is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your song.');

  // One transaction removes the song row, its cover and every audio part.
  const keys = [row.audio, row.cover].filter(Boolean);
  const marks = keys.map(() => '?').join(', ');
  const statements = [env.DB.prepare('DELETE FROM songs WHERE id = ?').bind(id)];
  if (keys.length) {
    statements.push(
      env.DB.prepare(`DELETE FROM upload_parts WHERE key IN (${marks})`).bind(...keys),
      env.DB.prepare(`DELETE FROM uploads WHERE key IN (${marks})`).bind(...keys),
    );
  }
  await env.DB.batch(statements);
  return json(200, { ok: true });
}

/* ------------------------------------------------------------------ */
/* Friends                                                             */
/* ------------------------------------------------------------------ */

/** The viewer's relationship to someone: self | none | outgoing | incoming | friends. */
async function relationBetween(env, viewerId, targetId) {
  if (!viewerId) return 'none';
  if (viewerId === targetId) return 'self';
  const row = await env.DB.prepare(
    `SELECT requester_id, status FROM friendships
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
  )
    .bind(viewerId, targetId, targetId, viewerId)
    .first();
  if (!row) return 'none';
  if (row.status === 'accepted') return 'friends';
  return row.requester_id === viewerId ? 'outgoing' : 'incoming';
}

async function friendCount(env, userId) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM friendships
     WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`,
  )
    .bind(userId, userId)
    .first();
  return Number(row.n) || 0;
}

/** Decorate a list of user rows with the viewer's relation to each, plus
 *  whether the viewer has muted them (private to the viewer). */
async function withRelation(env, rows, viewer) {
  const viewerId = viewer && typeof viewer === 'object' ? viewer.id : viewer;
  const map = new Map();
  const muted = new Set();
  if (viewerId) {
    const rels = await env.DB.prepare(
      `SELECT requester_id, addressee_id, status FROM friendships
       WHERE requester_id = ? OR addressee_id = ?`,
    )
      .bind(viewerId, viewerId)
      .all();
    for (const r of rels.results || []) {
      const other = r.requester_id === viewerId ? r.addressee_id : r.requester_id;
      map.set(other, r.status === 'accepted' ? 'friends' : r.requester_id === viewerId ? 'outgoing' : 'incoming');
    }
    const muteRows = await env.DB.prepare('SELECT muted_id FROM mutes WHERE user_id = ?')
      .bind(viewerId)
      .all();
    for (const m of muteRows.results || []) muted.add(m.muted_id);
  }
  return rows.map((row) => ({
    ...publicUser(row, viewerId),
    relation: !viewerId ? 'none' : row.id === viewerId ? 'self' : map.get(row.id) || 'none',
    muted: muted.has(row.id),
  }));
}

/** Whether the viewer has muted the given account (never exposed publicly). */
async function isMuted(env, viewerId, targetId) {
  if (!viewerId || viewerId === targetId) return false;
  const row = await env.DB.prepare(
    `SELECT 1 AS x FROM mutes m
     LEFT JOIN mute_expiries e ON e.user_id = m.user_id AND e.muted_id = m.muted_id
     WHERE m.user_id = ? AND m.muted_id = ? AND (e.expires_at IS NULL OR e.expires_at > ?)`,
  )
    .bind(viewerId, targetId, Date.now())
    .first();
  return !!row;
}

/**
 * Send a friend request, or accept one that is already waiting. Returns the
 * viewer's new relationship and the target's friend count.
 */
async function addFriend(_request, env, { user, params, context }) {
  const target = await userByName(env, params.username);
  if (!target || target.deleted_at || target.deactivated_at) throw new HttpError(404, 'That profile does not exist.');
  if (target.id === user.id) throw new HttpError(400, 'You cannot add yourself.');
  const origin = requestOriginOf(_request);

  const existing = await env.DB.prepare(
    `SELECT requester_id, status FROM friendships
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
  )
    .bind(user.id, target.id, target.id, user.id)
    .first();

  if (!existing) {
    await env.DB.prepare(
      'INSERT INTO friendships (requester_id, addressee_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(user.id, target.id, 'pending', Date.now(), Date.now())
      .run();
    await notify(env, target.id, user.id, 'friend_request', { origin, context });
  } else if (existing.status === 'pending' && existing.requester_id === target.id) {
    await env.DB.prepare('UPDATE friendships SET status = ?, updated_at = ? WHERE requester_id = ? AND addressee_id = ?')
      .bind('accepted', Date.now(), target.id, user.id)
      .run();
    await env.DB.prepare(`DELETE FROM notifications WHERE user_id = ? AND actor_id = ? AND type = 'friend_request'`)
      .bind(user.id, target.id)
      .run();
    await notify(env, target.id, user.id, 'friend_accept', { origin, context });
  }

  return json(200, {
    relation: await relationBetween(env, user.id, target.id),
    friends: await friendCount(env, target.id),
  });
}

/** Remove any friendship or pending request between the viewer and someone. */
async function removeFriend(_request, env, { user, params }) {
  const target = await userByName(env, params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  await env.DB.prepare(
    `DELETE FROM friendships
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
  )
    .bind(user.id, target.id, target.id, user.id)
    .run();
  await env.DB.prepare(
    `DELETE FROM notifications
     WHERE type IN ('friend_request', 'friend_accept')
       AND ((user_id = ? AND actor_id = ?) OR (user_id = ? AND actor_id = ?))`,
  )
    .bind(user.id, target.id, target.id, user.id)
    .run();
  return json(200, { relation: 'none', friends: await friendCount(env, target.id) });
}

/**
 * Remove a friendship by account id, without needing that account to still
 * exist. Safety net for a stale entry whose counterpart was deleted or is
 * otherwise unavailable: the profile may be gone, but the viewer can still
 * drop the relationship. Scoped to the viewer, and idempotent.
 */
async function removeFriendById(_request, env, { user, params }) {
  const targetId = toStringId(params.id);
  if (!targetId) throw new HttpError(400, 'Unknown account.');
  if (targetId === user.id) throw new HttpError(400, 'You cannot unfriend yourself.');
  await env.DB.prepare(
    `DELETE FROM friendships
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
  )
    .bind(user.id, targetId, targetId, user.id)
    .run();
  await env.DB.prepare(
    `DELETE FROM notifications
     WHERE type IN ('friend_request', 'friend_accept')
       AND ((user_id = ? AND actor_id = ?) OR (user_id = ? AND actor_id = ?))`,
  )
    .bind(user.id, targetId, targetId, user.id)
    .run();
  return json(200, {
    ok: true,
    relation: 'none',
    removedId: targetId,
    friends: await friendCount(env, targetId),
    mine: await friendCount(env, user.id),
  });
}

async function listFriends(_request, env, { user, params }) {
  const target = await userByName(env, params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  const rows = await env.DB.prepare(
    `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM friendships f JOIN users u
       ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
     WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.addressee_id = ?)
       AND u.deactivated_at IS NULL
     ORDER BY f.updated_at DESC LIMIT 500`,
  )
    .bind(target.id, target.id, target.id)
    .all();
  // Deleted accounts stay visible here on purpose: a stale friendship must be
  // removable. They are marked deleted by withRelation/publicUser.
  return json(200, { users: await withRelation(env, rows.results || [], user ? user.id : null) });
}

/** Pending friend requests aimed at the signed-in user. */
async function listFriendRequests(_request, env, { user }) {
  const rows = await env.DB.prepare(
    `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM friendships f JOIN users u ON u.id = f.requester_id
     WHERE f.addressee_id = ? AND f.status = 'pending' AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
     ORDER BY f.created_at DESC LIMIT 200`,
  )
    .bind(user.id)
    .all();
  return json(200, { users: await withRelation(env, rows.results || [], user.id) });
}

/* ------------------------------------------------------------------ */
/* Mutes                                                               */
/* ------------------------------------------------------------------ */

/** Mute someone: their posts disappear from the viewer's feed. Private, and
 *  unrelated to blocking — friendships, comments and messages are untouched. */
async function muteUser(request, env, { user, params }) {
  const target = await userByName(env, params.username);
  if (!target || target.deleted_at) throw new HttpError(404, 'That profile does not exist.');
  if (target.id === user.id) throw new HttpError(400, 'You cannot mute yourself.');
  // An optional duration makes this a temporary mute; without one it stays
  // permanent, exactly as before.
  let hours = null;
  if ((request.headers.get('content-type') || '').includes('application/json')) {
    const body = await readJson(request);
    const wanted = Number(body.hours);
    if (TEMP_MUTE_HOURS.has(wanted)) hours = wanted;
  }
  const stamp = Date.now();
  await env.DB.prepare('INSERT OR IGNORE INTO mutes (user_id, muted_id, created_at) VALUES (?, ?, ?)')
    .bind(user.id, target.id, stamp)
    .run();
  const expiresAt = hours ? stamp + hours * 60 * 60 * 1000 : null;
  if (expiresAt) {
    await env.DB.prepare(
      `INSERT INTO mute_expiries (user_id, muted_id, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id, muted_id) DO UPDATE SET expires_at = excluded.expires_at`,
    ).bind(user.id, target.id, expiresAt).run();
  } else {
    await env.DB.prepare('DELETE FROM mute_expiries WHERE user_id = ? AND muted_id = ?')
      .bind(user.id, target.id)
      .run();
  }
  return json(200, { muted: true, expiresAt });
}

/** Unmute someone; only the viewer's own record can be removed. */
async function unmuteUser(_request, env, { user, params }) {
  const target = await userByName(env, params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  await env.DB.prepare('DELETE FROM mutes WHERE user_id = ? AND muted_id = ?')
    .bind(user.id, target.id)
    .run();
  await env.DB.prepare('DELETE FROM mute_expiries WHERE user_id = ? AND muted_id = ?')
    .bind(user.id, target.id)
    .run();
  return json(200, { muted: false });
}

/** The accounts the viewer has muted, for the settings screen. Expired
 *  temporary mutes are treated as restored and simply omitted. */
async function listMutes(_request, env, { user }) {
  const rows = await env.DB.prepare(
    `SELECT u.*, e.expires_at AS mute_expires_at, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM mutes m JOIN users u ON u.id = m.muted_id
     LEFT JOIN mute_expiries e ON e.user_id = m.user_id AND e.muted_id = m.muted_id
     WHERE m.user_id = ? AND u.deleted_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > ?)
     ORDER BY m.created_at DESC LIMIT 500`,
  )
    .bind(user.id, Date.now())
    .all();
  return json(200, {
    users: (rows.results || []).map((row) => ({
      ...publicUser(row, user.id),
      mutedUntil: row.mute_expires_at || null,
    })),
  });
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

const NOTIF_SELECT = `
  SELECT n.*, u.username, u.display_name, u.avatar, u.avatar_crop, u.is_creator, u.deleted_at,
         ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden,
         p.image AS post_image, p.caption AS post_caption, sp.spoiler AS post_spoiler,
         c.post_id AS comment_post_id,
         m.conversation_id AS message_conversation_id
  FROM notifications n
  JOIN users u ON u.id = n.actor_id
  LEFT JOIN comments c ON c.id = n.comment_id
  LEFT JOIN posts p ON p.id = COALESCE(n.post_id, c.post_id)
  LEFT JOIN post_spoilers sp ON sp.post_id = p.id
  LEFT JOIN messages m ON m.id = n.message_id
`;

function notificationView(row, viewerId = null) {
  const postId = row.post_id || row.comment_post_id || null;
  const creator = creatorDisplay(row.is_creator, row.creator_hidden, viewerId, row.actor_id);
  return {
    id: row.id,
    type: row.type,
    createdAt: row.created_at,
    read: !!row.read_at,
    body: row.body || '',
    post: postId ? { id: postId, image: mediaUrl(row.post_image), caption: row.post_caption || '', spoiler: !!Number(row.post_spoiler || 0) } : null,
    commentId: row.comment_id || null,
    message: row.message_id
      ? { id: row.message_id, conversationId: row.message_conversation_id || null }
      : null,
    actor: {
      id: row.actor_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      avatar: row.deleted_at ? null : mediaUrl(row.avatar),
      avatarCrop: row.deleted_at ? null : cropValue(row.avatar_crop),
      isCreator: creator.isCreator,
      flowerBadge: flowerBadgeFromRow(row),
      deleted: !!row.deleted_at,
    },
  };
}

/** Record an activity for someone. Realtime on Pages is poll-based. */
async function notify(env, userId, actorId, type, {
  postId = null, commentId = null, messageId = null, body = null, origin = '', context = null,
} = {}) {
  if (!userId || !actorId || userId === actorId) return;
  if (!(await notificationCategoryAllowed(env, userId, type))) return;
  await env.DB.prepare(
    `INSERT INTO notifications (user_id, actor_id, type, post_id, comment_id, message_id, body, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(userId, actorId, type, postId, commentId, messageId, body, Date.now())
    .run();
  // Web Push mirrors only the activity types a person can opt into. The
  // helper re-checks type/category switches, mutes and account state, and runs
  // after the response via waitUntil whenever the runtime provides it.
  const pushType = notificationPushType(type);
  if (pushType) {
    const actor = await userRow(env, actorId);
    const actorName = actor && !actor.deleted_at
      ? (actor.display_name || actor.username || 'twenty')
      : 'twenty';
    const task = pushForActivity(env, userId, pushType, type, {
      actorId, actorName, body, postId, commentId, origin,
    }).catch(() => {});
    if (context && typeof context.waitUntil === 'function') context.waitUntil(task);
    else await task;
  }
}

async function unreadCount(env, userId) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL')
    .bind(userId)
    .first();
  return Number(row && row.n) || 0;
}

/** SQL predicate for a notification filter tab. */
function notificationFilterClause(filter) {
  if (filter === 'unread') return 'n.read_at IS NULL';
  if (filter === 'mentions') return "n.type = 'mention'";
  if (filter === 'interactions') return "n.type IN ('like','comment','reply','comment_like')";
  if (filter === 'requests') return "n.type IN ('friend_request','friend_accept','collab_invite')";
  return '';
}

/* Notification categories. A type belongs to one category; switching a
   category off only stops new notifications of that type — history is never
   hidden and nothing else changes. */
const NOTIFICATION_CATEGORIES = ['friends', 'dms', 'posts', 'comments', 'account', 'system'];
const NOTIFICATION_TYPE_CATEGORY = {
  friend_request: 'friends',
  friend_accept: 'friends',
  like: 'posts',
  comment_like: 'posts',
  collab_invite: 'posts',
  comment: 'comments',
  reply: 'comments',
  mention: 'comments',
  report_update: 'account',
  moderation_warning: 'account',
  moderation_post_removed: 'account',
  moderation_window_removed: 'account',
  moderation_restricted: 'account',
  moderation_suspended: 'account',
  appeal_new: 'account',
  appeal_update: 'account',
  login_alert: 'account',
  // Push-only activity keys: messages belong to Direct messages, while the
  // daily window and developed rolls live under Posts and reactions.
  message: 'dms',
  window_of_day: 'posts',
  roll_developed: 'posts',
};

function notificationCategoryFor(type) {
  return NOTIFICATION_TYPE_CATEGORY[type] || 'system';
}

function parseCategoryPrefs(raw) {
  const out = {};
  for (const id of NOTIFICATION_CATEGORIES) out[id] = true;
  if (!raw) return out;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const id of NOTIFICATION_CATEGORIES) {
        if (parsed[id] === false) out[id] = false;
      }
    }
  } catch {
    /* malformed value means "all on" */
  }
  return out;
}

async function notificationCategoryAllowed(env, userId, type) {
  // Account/moderation/appeal notices are mandatory and cannot be switched off.
  if (isMandatoryNotificationType(type)) return true;
  try {
    const row = await env.DB.prepare('SELECT notification_categories FROM users WHERE id = ?').bind(userId).first();
    const prefs = parseCategoryPrefs(row && row.notification_categories);
    return prefs[notificationCategoryFor(type)] !== false;
  } catch {
    return true;
  }
}

async function getNotificationCategories(_request, env, { user }) {
  return json(200, { categories: parseCategoryPrefs(user.notification_categories) });
}

async function setNotificationCategories(request, env, { user }) {
  const body = await readJson(request);
  const incoming = body && body.categories && typeof body.categories === 'object' ? body.categories : {};
  const prefs = parseCategoryPrefs(user.notification_categories);
  for (const id of NOTIFICATION_CATEGORIES) {
    if (typeof incoming[id] === 'boolean') prefs[id] = incoming[id];
  }
  await env.DB.prepare('UPDATE users SET notification_categories = ? WHERE id = ?')
    .bind(JSON.stringify(prefs), user.id)
    .run();
  return json(200, { categories: prefs });
}

/* ------------------------------------------------------------------ */
/* Web Push                                                            */
/* ------------------------------------------------------------------ */

function pushDbFor(env) {
  return {
    all: async (sql, ...params) => {
      const result = await env.DB.prepare(sql).bind(...params).all();
      return result.results || [];
    },
    run: (sql, ...params) => env.DB.prepare(sql).bind(...params).run(),
    get: (sql, ...params) => env.DB.prepare(sql).bind(...params).first(),
  };
}

function requestOriginOf(request) {
  try {
    return new URL(request.url).origin;
  } catch {
    return '';
  }
}

/** Stored push preferences for a user; missing rows fall back to safe defaults. */
async function pushPrefsFor(env, userId) {
  try {
    const row = await env.DB.prepare('SELECT * FROM push_preferences WHERE user_id = ?').bind(userId).first();
    return parsePushPrefs(row);
  } catch {
    // A database that has not run the additive migration yet still gets defaults.
    return parsePushPrefs(null);
  }
}

async function savePushPrefs(env, userId, prefs) {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO push_preferences
       (user_id, messages, comments, friends, window_of_day, roll_developed, preview, lang, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       messages = excluded.messages,
       comments = excluded.comments,
       friends = excluded.friends,
       window_of_day = excluded.window_of_day,
       roll_developed = excluded.roll_developed,
       preview = excluded.preview,
       lang = excluded.lang,
       updated_at = excluded.updated_at`,
  )
    .bind(...pushPrefsParams(userId, prefs, now))
    .run();
}

/**
 * Return the recipient's push preferences only when a push is allowed:
 * account active and not suspended, the per-type switch on, the matching
 * notification category on, no mute in either direction with the actor, and
 * (for Direct messages) the conversation not muted by the recipient.
 */
async function pushGate(env, userId, pushType, {
  actorId = null, conversationId = null, notifType = null,
} = {}) {
  if (!userId || !pushType) return null;
  try {
    const recipient = await userRow(env, userId);
    if (!recipient || recipient.deleted_at || recipient.deactivated_at) return null;
    const moderation = await moderationStateFor(env, userId);
    if (moderation && moderation.suspension) return null;
    const prefs = await pushPrefsFor(env, userId);
    if (!prefs[pushType]) return null;
    if (notifType && !(await notificationCategoryAllowed(env, userId, notifType))) return null;
    if (actorId && Number(actorId) !== Number(userId) && await mutedEither(env, userId, actorId)) return null;
    if (conversationId) {
      const muted = await env.DB.prepare(
        'SELECT 1 AS x FROM conversation_mutes WHERE conversation_id = ? AND user_id = ?',
      ).bind(conversationId, userId).first();
      if (muted) return null;
    }
    return prefs;
  } catch {
    return null;
  }
}

/** Deliver one typed push to one user. Never throws. */
async function deliverTypedPush(env, userId, pushType, buildPayload, {
  actorId = null,
  conversationId = null,
  notifType = null,
  origin = '',
} = {}) {
  try {
    const prefs = await pushGate(env, userId, pushType, { actorId, conversationId, notifType });
    if (!prefs) return 0;
    const vapid = await loadVapid(env);
    if (!vapid) return 0;
    const payload = buildPayload({ preview: prefs.preview, lang: prefs.lang, origin });
    return await deliverPush(pushDbFor(env), userId, payload, vapid);
  } catch {
    return 0;
  }
}

/** Direct message push for the recipient of a freshly stored message. */
async function pushForMessage(env, recipientId, sender, {
  conversationId, messageId, body, kind, previewDisabled, origin,
}) {
  if (!recipientId || !sender || Number(recipientId) === Number(sender.id)) return 0;
  const senderName = sender.deleted_at ? 'twenty' : (sender.display_name || sender.username || 'twenty');
  return deliverTypedPush(env, recipientId, 'messages', ({ preview, lang, origin: base }) => messageNotification({
    senderName,
    body,
    kind,
    conversationId,
    messageId,
    preview,
    previewDisabled,
    origin: base,
    lang,
  }), { actorId: sender.id, conversationId, notifType: 'message', origin });
}

/** Social push (comment/reply/mention/friend request) triggered from notify(). */
async function pushForActivity(env, userId, pushType, activityType, {
  actorId, actorName, body, postId, commentId, origin,
}) {
  return deliverTypedPush(env, userId, pushType, ({ preview, lang, origin: base }) => {
    if (pushType === 'friends') {
      return friendNotification({ actorName, actorId, kind: activityType, origin: base, lang });
    }
    return commentNotification({
      actorName,
      body,
      postId,
      commentId,
      reply: activityType === 'reply',
      mention: activityType === 'mention',
      preview,
      origin: base,
      lang,
    });
  }, { actorId, notifType: activityType, origin });
}

async function pushKey(_request, env, { user }) {
  const vapid = await loadVapid(env);
  let devices = 0;
  try {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?')
      .bind(user.id)
      .first();
    devices = Number(row && row.n) || 0;
  } catch { /* table is created by the base schema */ }
  return json(200, {
    enabled: !!vapid,
    publicKey: vapid ? vapid.publicKey : '',
    devices,
  });
}

async function pushSubscribe(request, env, { user }) {
  const body = (await readJson(request)) || {};
  const endpoint = clampText(body.endpoint, 1500);
  const keys = body.keys && typeof body.keys === 'object' ? body.keys : {};
  const p256dh = clampText(keys.p256dh, 400);
  const auth = clampText(keys.auth, 200);
  let valid = false;
  try {
    const parsed = new URL(endpoint);
    valid = parsed.protocol === 'https:' && !!p256dh && !!auth;
  } catch {
    valid = false;
  }
  if (!valid) throw new HttpError(400, 'That push subscription is not valid.');
  const ua = clampText(request.headers.get('user-agent'), 200);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at, last_used_at, fail_count)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 0)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       fail_count = 0`,
  )
    .bind(user.id, endpoint, p256dh, auth, ua, now)
    .run();
  const lang = String(body.lang || '').trim().toLowerCase();
  if (PUSH_LANGS.includes(lang)) {
    try {
      const row = await env.DB.prepare('SELECT * FROM push_preferences WHERE user_id = ?').bind(user.id).first();
      if (!row || normalizeLang(row.lang) !== lang) {
        await savePushPrefs(env, user.id, mergePushPrefs(parsePushPrefs(row), { lang }));
      }
    } catch { /* unmigrated database: default language stays English */ }
  }
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?')
    .bind(user.id)
    .first();
  return json(200, { ok: true, devices: Number(count && count.n) || 0 });
}

async function pushUnsubscribe(request, env, { user }) {
  const body = (await readJson(request)) || {};
  const endpoint = clampText(body.endpoint, 1500);
  if (!endpoint) throw new HttpError(400, 'Missing subscription endpoint.');
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?')
    .bind(endpoint, user.id)
    .run();
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?')
    .bind(user.id)
    .first();
  return json(200, { ok: true, devices: Number(count && count.n) || 0 });
}

/** Deliver a visible test notification to the caller's own devices only. */
async function pushTest(request, env, { user }) {
  const vapid = await loadVapid(env);
  if (!vapid) throw new HttpError(503, 'Notifications are not configured on this server.');
  const prefs = await pushPrefsFor(env, user.id);
  const delivered = await deliverPush(pushDbFor(env), user.id, testNotification({
    origin: requestOriginOf(request),
    lang: prefs.lang,
  }), vapid);
  return json(200, { ok: true, delivered });
}

async function getPushPreferences(_request, env, { user }) {
  return json(200, { preferences: await pushPrefsFor(env, user.id) });
}

async function setPushPreferences(request, env, { user }) {
  const body = (await readJson(request)) || {};
  const incoming = body.preferences && typeof body.preferences === 'object' ? body.preferences : body;
  const prefs = mergePushPrefs(await pushPrefsFor(env, user.id), incoming);
  await savePushPrefs(env, user.id, prefs);
  return json(200, { preferences: prefs });
}

async function notificationsPayload(env, user, url) {
  const limit = Math.min(50, Math.max(1, Number(url && url.searchParams.get('limit')) || 30));
  const filter = String((url && url.searchParams.get('filter')) || 'all');
  const q = String((url && url.searchParams.get('q')) || '').trim();
  const before = Number(url && url.searchParams.get('before')) || null;
  const clauses = ['n.user_id = ?'];
  const params = [user.id];
  const filterClause = notificationFilterClause(filter);
  if (filterClause) clauses.push(filterClause);
  if (q) {
    clauses.push('(u.username LIKE ? OR u.display_name LIKE ? OR n.body LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (before) { clauses.push('n.id < ?'); params.push(before); }
  const rows = await env.DB.prepare(`${NOTIF_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY n.id DESC LIMIT ?`)
    .bind(...params, limit)
    .all();
  const results = rows.results || [];
  const nextBefore = results.length === limit ? Number(results[results.length - 1].id) : null;
  return {
    notifications: results.map((row) => notificationView(row, user.id)),
    unread: await unreadCount(env, user.id),
    nextBefore,
  };
}

async function listNotifications(request, env, { user, url }) {
  return json(200, await notificationsPayload(env, user, url));
}

async function markNotificationsRead(request, env, { user }) {
  let ids = null;
  if ((request.headers.get('content-type') || '').includes('application/json')) {
    const body = await readJson(request);
    if (Array.isArray(body.ids)) {
      ids = body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    }
  }
  if (ids && ids.length) {
    const marks = ids.map(() => '?').join(',');
    await env.DB.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND id IN (${marks})`)
      .bind(Date.now(), user.id, ...ids)
      .run();
  } else {
    await env.DB.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL')
      .bind(Date.now(), user.id)
      .run();
  }
  return json(200, { unread: await unreadCount(env, user.id) });
}

async function markNotificationRead(_request, env, { user, params }) {
  const id = toStringId(params.id);
  await env.DB.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL')
    .bind(Date.now(), user.id, id)
    .run();
  return json(200, { unread: await unreadCount(env, user.id) });
}

/** Dismiss one notification. Removes only the notification row; the underlying
 *  post/comment/friendship is never touched. */
async function dismissNotification(_request, env, { user, params }) {
  const id = toStringId(params.id);
  await env.DB.prepare('DELETE FROM notifications WHERE user_id = ? AND id = ?')
    .bind(user.id, id)
    .run();
  return json(200, { ok: true, unread: await unreadCount(env, user.id) });
}

/** Mark one notification unread again. Only the read flag changes. */
async function markNotificationUnread(_request, env, { user, params }) {
  const id = toStringId(params.id);
  await env.DB.prepare('UPDATE notifications SET read_at = NULL WHERE user_id = ? AND id = ?')
    .bind(user.id, id)
    .run();
  return json(200, { unread: await unreadCount(env, user.id) });
}

/** Clear the signed-in person's notification history only. */
async function clearNotifications(_request, env, { user }) {
  await env.DB.prepare('DELETE FROM notifications WHERE user_id = ?').bind(user.id).run();
  return json(200, { ok: true, unread: 0 });
}

/** Mute a conversation for the signed-in user only. Membership is verified. */
async function muteConversation(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  await env.DB.prepare(
    `INSERT INTO conversation_mutes (conversation_id, user_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO NOTHING`,
  )
    .bind(id, user.id, Date.now())
    .run();
  return json(200, { muted: true });
}

async function unmuteConversation(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  await env.DB.prepare('DELETE FROM conversation_mutes WHERE conversation_id = ? AND user_id = ?')
    .bind(id, user.id)
    .run();
  return json(200, { muted: false });
}

/* ------------------------------------------------------------------ */
/* Feed Control                                                        */
/* ------------------------------------------------------------------ */

/** Stored feed preferences for a viewer, with safe defaults. */
async function feedPrefs(env, userId) {
  const row = userId
    ? await env.DB.prepare('SELECT * FROM feed_prefs WHERE user_id = ?').bind(userId).first()
    : null;
  return {
    mode: row && FEED_MODES.has(row.mode) ? row.mode : 'latest',
    showReposts: row ? !!Number(row.show_reposts) : true,
    newestFirst: row ? !!Number(row.newest_first) : true,
  };
}

/** Accounts the viewer muted, ignoring temporary mutes whose time has passed. */
const mutedAuthorClause = (expr) => `${expr} NOT IN (
  SELECT m.muted_id FROM mutes m
  LEFT JOIN mute_expiries e ON e.user_id = m.user_id AND e.muted_id = m.muted_id
  WHERE m.user_id = ? AND (e.expires_at IS NULL OR e.expires_at > ?)
)`;

/** The viewer plus their accepted friends. */
const friendAuthorClause = (expr) => `(${expr} = ? OR ${expr} IN (
  SELECT CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
  FROM friendships f
  WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.addressee_id = ?)
))`;

async function getFeedPrefs(_request, env, { user }) {
  return json(200, { prefs: await feedPrefs(env, user.id) });
}

async function setFeedPrefs(request, env, { user }) {
  const body = await readJson(request);
  const current = await feedPrefs(env, user.id);
  const mode = FEED_MODES.has(body.mode) ? body.mode : current.mode;
  const showReposts = body.showReposts === undefined ? current.showReposts : !!body.showReposts;
  const newestFirst = body.newestFirst === undefined ? current.newestFirst : !!body.newestFirst;
  await env.DB.prepare(
    `INSERT INTO feed_prefs (user_id, mode, show_reposts, newest_first, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       mode = excluded.mode, show_reposts = excluded.show_reposts,
       newest_first = excluded.newest_first, updated_at = excluded.updated_at`,
  )
    .bind(user.id, mode, showReposts ? 1 : 0, newestFirst ? 1 : 0, Date.now())
    .run();
  return json(200, { prefs: await feedPrefs(env, user.id) });
}

/** Reset only the viewer's own feed preferences (mode/toggles). Mutes stay. */
async function resetFeedPrefs(_request, env, { user }) {
  await env.DB.prepare('DELETE FROM feed_prefs WHERE user_id = ?').bind(user.id).run();
  return json(200, { prefs: await feedPrefs(env, user.id) });
}

function homeQueries(env) {
  return {
    all: async (sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results,
    selectPosts, postView, personView, livePostClause,
  };
}

async function listHomeReposters(_request, env, { user, params, url }) {
  const data = await homeReposters(homeQueries(env), {
    id: toStringId(params.id), viewer: user.id,
    mode: url.searchParams.get('mode'), cursor: parseLikesCursor(url.searchParams.get('cursor')),
  });
  if (!data) throw new HttpError(404, 'That post is gone.');
  return json(200, data);
}

async function listPosts(_request, env, { user, url }) {
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 12));
  const viewer = user ? user.id : null;
  const pinnedId = await homePinId(env);
  const stamp = Date.now();

  const prefs = await feedPrefs(env, viewer);
  const paramMode = url.searchParams.get('mode');
  const mode = FEED_MODES.has(paramMode) ? paramMode : prefs.mode;
  const tagFilter = cleanHashtag(url.searchParams.get('hashtag'));
  const repostsParam = url.searchParams.get('reposts');
  const showReposts = (repostsParam === null ? prefs.showReposts : (repostsParam !== '0' && repostsParam !== 'false'))
    && mode !== 'hidden_reposts';
  const orderParam = url.searchParams.get('order');
  const newestFirst = orderParam === null ? prefs.newestFirst : orderParam !== 'old';

  // Keep the separate hashtag stream and its existing item/cursor contract.
  if (!tagFilter) {
    return json(200, await homeFeed(homeQueries(env), {
      viewer, mode, showReposts, newestFirst, pinnedId, stamp, limit,
      before: (url.searchParams.get('before') || '').trim(), postId: toStringId(url.searchParams.get('postId')),
    }));
  }

  // Cursor is opaque: "<created_at>:<row id>"; a bare number keeps older
  // clients working.
  const rawBefore = String(url.searchParams.get('before') || '').trim();
  let cursorAt = null;
  let cursorId = null;
  if (rawBefore.includes(':')) {
    const [at, id] = rawBefore.split(':');
    cursorAt = Number(at) || 0;
    cursorId = Number(id) || 0;
  } else if (rawBefore) {
    cursorId = Number(rawBefore) || 0;
  }
  const cmp = newestFirst ? '<' : '>';
  const orderSql = newestFirst ? 'DESC' : 'ASC';
  const cursorSql = (alias) => (cursorAt !== null
    ? `(${alias}.created_at ${cmp} ? OR (${alias}.created_at = ? AND ${alias}.id ${cmp} ?))`
    : (cursorId !== null ? `${alias}.id ${cmp} ?` : ''));
  const cursorParams = cursorAt !== null ? [cursorAt, cursorAt, cursorId] : (cursorId !== null ? [cursorId] : []);

  // ---- posts ----
  const postClauses = [];
  const postParams = [viewer, viewer];
  postClauses.push('p.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)');
  postClauses.push(livePostClause('p'));
  if (viewer) {
    postClauses.push(mutedAuthorClause('p.user_id'));
    postParams.push(viewer, stamp);
  }
  if (mode === 'friends') {
    if (!viewer) {
      postClauses.push('1 = 0');
    } else {
      postClauses.push(friendAuthorClause('p.user_id'));
      postParams.push(viewer, viewer, viewer, viewer);
    }
  }
  if (mode === 'media') postClauses.push("p.image <> ''");
  if (mode === 'text') postClauses.push("p.image = ''");
  if (mode === 'tagged') postClauses.push('EXISTS (SELECT 1 FROM post_hashtags ph WHERE ph.post_id = p.id)');
  if (tagFilter) {
    postClauses.push('EXISTS (SELECT 1 FROM post_hashtags ph JOIN hashtags th ON th.id = ph.hashtag_id WHERE ph.post_id = p.id AND th.tag = ?)');
    postParams.push(tagFilter);
  }
  if (pinnedId) {
    postClauses.push('p.id <> ?');
    postParams.push(pinnedId);
  }
  const postCursor = cursorSql('p');
  if (postCursor) { postClauses.push(postCursor); postParams.push(...cursorParams); }
  const postWhere = postClauses.length ? `WHERE ${postClauses.join(' AND ')}` : '';
  const postResult = await env.DB.prepare(`${POST_SELECT} ${postWhere} ORDER BY p.created_at ${orderSql}, p.id ${orderSql} LIMIT ?`)
    .bind(...postParams, limit)
    .all();

  // ---- reposts (hidden when the viewer muted the resharer or the author) ----
  const repostClauses = [];
  const repostParams = [viewer, viewer];
  repostClauses.push('r.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)');
  repostClauses.push('p.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)');
  repostClauses.push(livePostClause('p'));
  if (viewer) {
    repostClauses.push(mutedAuthorClause('r.user_id'));
    repostParams.push(viewer, stamp);
    repostClauses.push(mutedAuthorClause('p.user_id'));
    repostParams.push(viewer, stamp);
  }
  let includeReposts = showReposts;
  if (mode === 'friends') {
    if (!viewer) includeReposts = false;
    else {
      repostClauses.push(friendAuthorClause('r.user_id'));
      repostParams.push(viewer, viewer, viewer, viewer);
    }
  }
  if (mode === 'media') repostClauses.push("p.image <> ''");
  if (mode === 'text') repostClauses.push("p.image = ''");
  if (mode === 'tagged') repostClauses.push('EXISTS (SELECT 1 FROM post_hashtags ph WHERE ph.post_id = p.id)');
  if (tagFilter) {
    repostClauses.push('EXISTS (SELECT 1 FROM post_hashtags ph JOIN hashtags th ON th.id = ph.hashtag_id WHERE ph.post_id = p.id AND th.tag = ?)');
    repostParams.push(tagFilter);
  }
  const repostCursor = cursorSql('r');
  if (repostCursor) { repostClauses.push(repostCursor); repostParams.push(...cursorParams); }
  const repostWhere = repostClauses.length ? `WHERE ${repostClauses.join(' AND ')}` : '';
  const repostResult = includeReposts
    ? await env.DB.prepare(`${REPOST_SELECT} ${repostWhere} ORDER BY r.created_at ${orderSql}, r.id ${orderSql} LIMIT ?`)
      .bind(...repostParams, limit)
      .all()
    : { results: [] };

  const items = [
    ...(postResult.results || []).map((row) => ({ at: row.created_at, sortId: row.id, view: postView(row, null, viewer) })),
    ...(repostResult.results || []).map((row) => ({ at: row.repost_at, sortId: row.repost_id, view: repostView(row, viewer) })),
  ].sort((a, b) => (newestFirst ? (b.at - a.at || b.sortId - a.sortId) : (a.at - b.at || a.sortId - b.sortId)))
    .slice(0, limit);

  const last = items[items.length - 1];
  const nextBefore = items.length === limit && last ? `${last.at}:${last.sortId}` : null;
  let pinnedView = null;
  if (!rawBefore && pinnedId && mode === 'latest' && newestFirst && showReposts) {
    const pinnedRow = await env.DB.prepare(`${POST_SELECT} WHERE p.id = ? AND ${livePostClause('p')}`)
      .bind(viewer, viewer, pinnedId)
      .first();
    if (pinnedRow) pinnedView = postView(pinnedRow, pinnedId, viewer);
  }
  return json(200, {
    posts: pinnedView ? [pinnedView, ...items.map((item) => item.view)] : items.map((item) => item.view),
    nextBefore,
    mode,
    showReposts,
    newestFirst,
  });
}

async function getPost(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare(`${POST_SELECT} WHERE p.id = ? AND ${livePostClause('p')}`)
    .bind(user ? user.id : null, user ? user.id : null, id)
    .first();
  if (!row) throw new HttpError(404, 'That post is gone.');
  return json(200, { post: postView(row, await homePinId(env), user ? user.id : null) });
}

/* ------------------------------------------------------------------ */
/* Reposts                                                             */
/* ------------------------------------------------------------------ */

/** Reshare a post, or update the note on an existing reshare. Idempotent. */
async function repostPost(request, env, { user, params }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  const body = await readJson(request);
  const note = clampText(body.note, MAX_NOTE_LENGTH);
  await env.DB.prepare(
    `INSERT INTO reposts (post_id, user_id, note, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(post_id, user_id) DO UPDATE SET note = excluded.note`,
  )
    .bind(id, user.id, note, Date.now())
    .run();
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM reposts WHERE post_id = ?').bind(id).first();
  return json(200, { reposted: true, repostCount: Number(count.n) || 0, note });
}

/** Remove the viewer's own repost; never touches the original or others'. */
async function unrepostPost(_request, env, { user, params }) {
  const id = toStringId(params.id);
  await env.DB.prepare('DELETE FROM reposts WHERE post_id = ? AND user_id = ?').bind(id, user.id).run();
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM reposts WHERE post_id = ?').bind(id).first();
  return json(200, { reposted: false, repostCount: Number(count.n) || 0 });
}

/* ------------------------------------------------------------------ */
/* Post metadata (spoilers, context, collaborators)                    */
/* ------------------------------------------------------------------ */

const asBool = (value) => {
  if (value === undefined || value === null) return false;
  if (typeof value === 'boolean') return value;
  const text = String(value);
  return text === 'true' || text === '1';
};

const asList = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const list = JSON.parse(value);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }
  return [];
};

const normalizeSpoilerLabel = (value) => (SPOILER_LABELS.has(value) ? String(value) : '');

/** A memory date: a millisecond timestamp or a plain YYYY-MM-DD date. */
function parseMemoryAt(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.floor(value) : null;
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const stamp = Date.parse(`${text}T00:00:00Z`);
    return Number.isFinite(stamp) ? stamp : null;
  }
  const num = Number(text);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : null;
}

/** Only the viewer's own uploaded song may be attached as context music. */
async function sanitizeContextSongId(env, userId, value) {
  const id = toStringId(value);
  if (!id) return null;
  const row = await env.DB.prepare('SELECT id FROM songs WHERE id = ? AND user_id = ?').bind(id, userId).first();
  return row ? row.id : null;
}

/** Invite existing users to a post. Idempotent: re-inviting a pending user is a
 *  no-op. The row stays 'pending' until the invitee accepts. */
async function inviteCollaborators(env, postId, owner, names) {
  const wanted = [];
  const seen = new Set();
  for (const raw of asList(names)) {
    const username = String(raw || '').trim().replace(/^@/, '');
    if (!username) continue;
    const key = username.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    wanted.push(username);
  }
  const invited = [];
  for (const username of wanted.slice(0, MAX_COLLABORATORS)) {
    const target = await userByName(env, username);
    if (!target || target.deleted_at || target.id === owner.id) continue;
    const result = await env.DB.prepare(
      "INSERT OR IGNORE INTO post_collaborators (post_id, user_id, status, created_at) VALUES (?, ?, 'pending', ?)",
    ).bind(postId, target.id, Date.now()).run();
    if (Number(result.meta.changes) > 0) {
      await notify(env, target.id, owner.id, 'collab_invite', { postId });
      invited.push(target.username);
    }
  }
  return invited;
}

/** Save the whole-post spoiler metadata, or clear it when nothing is set. */
async function savePostSpoiler(env, postId, spoiler, label, labelText) {
  if (!spoiler && !label && !labelText) {
    await env.DB.prepare('DELETE FROM post_spoilers WHERE post_id = ?').bind(postId).run();
    return;
  }
  await env.DB.prepare(
    `INSERT INTO post_spoilers (post_id, spoiler, label, label_text) VALUES (?, ?, ?, ?)
     ON CONFLICT(post_id) DO UPDATE SET spoiler = excluded.spoiler, label = excluded.label, label_text = excluded.label_text`,
  ).bind(postId, spoiler ? 1 : 0, label, labelText).run();
}

async function savePostContext(env, postId, story, place, memoryAt, songId) {
  if (!story && !place && !memoryAt && !songId) {
    await env.DB.prepare('DELETE FROM post_contexts WHERE post_id = ?').bind(postId).run();
    return;
  }
  await env.DB.prepare(
    `INSERT INTO post_contexts (post_id, story, place, memory_at, song_id) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(post_id) DO UPDATE SET story = excluded.story, place = excluded.place, memory_at = excluded.memory_at, song_id = excluded.song_id`,
  ).bind(postId, story, place, memoryAt, songId).run();
}

/** Normalize a music request from JSON or multipart into a plain object (no
 *  file handling). Returns null when the request carries no music at all. */
function normalizeMusicMeta(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sourceDuration = Number(raw.duration ?? raw.sourceDuration) || 0;
  const clip = normalizeClip(raw.clipStart, raw.clipEnd, sourceDuration);
  return {
    primary: !!(raw.primary || raw.isPrimary),
    songId: toStringId(raw.songId),
    title: clampText(raw.title, MAX_MUSIC_TITLE),
    artist: clampText(raw.artist, MAX_MUSIC_ARTIST),
    album: clampText(raw.album, MAX_MUSIC_ALBUM),
    clipStart: clip.start,
    clipEnd: clip.end,
    sourceDuration,
  };
}

function musicMetaFromForm(form) {
  if (String(form.get('musicPresent')) !== 'true') return null;
  return normalizeMusicMeta({
    primary: String(form.get('musicPrimary')) === 'true',
    songId: form.get('musicSongId'),
    title: form.get('musicTitle'),
    artist: form.get('musicArtist'),
    album: form.get('musicAlbum'),
    clipStart: form.get('musicClipStart'),
    clipEnd: form.get('musicClipEnd'),
    duration: form.get('musicDuration'),
  });
}

/** Turn a music request into a storable record, uploading only genuinely new
 *  bytes. Reusing the author's own profile song shares its bytes (no copy). */
async function resolvePostMusic(env, userId, meta, audioFile, coverFile, isPrimary, existing = null) {
  const created = [];
  try {
    const song = meta.songId
      ? await env.DB.prepare('SELECT * FROM songs WHERE id = ? AND user_id = ?').bind(meta.songId, userId).first()
      : null;
    let audioKey = '';
    let songId = null;
    let source = 'upload';
    let title = meta.title;
    let artist = meta.artist;

    if (audioFile && typeof audioFile !== 'string' && audioFile.size > 0) {
      audioKey = await saveAudio(env, audioFile, 'music', MAX_AUDIO_BYTES);
      created.push(audioKey);
      if (song) { if (!title) title = song.title || ''; if (!artist) artist = song.artist || ''; }
    } else if (song) {
      audioKey = song.audio;
      songId = song.id;
      source = 'profile';
      if (!title) title = song.title || '';
      if (!artist) artist = song.artist || '';
    } else if (existing && existing.audio) {
      // Metadata-only edit of an existing clip: keep its exact audio bytes.
      audioKey = existing.audio;
      songId = existing.song_id ? existing.song_id : null;
      source = existing.source || 'upload';
      if (!title) title = existing.title || '';
      if (!artist) artist = existing.artist || '';
    } else {
      throw new HttpError(400, 'Add an audio file or pick one of your songs.');
    }

    let coverKey = null;
    if (coverFile && typeof coverFile !== 'string' && coverFile.size > 0) {
      coverKey = await saveUpload(env, coverFile, 'musiccover', MAX_IMAGE_BYTES);
      created.push(coverKey);
    } else if (song && song.cover) {
      coverKey = song.cover;
    } else if (existing && existing.cover) {
      coverKey = existing.cover;
    }

    // Image-post clips are capped at 45s; standalone music keeps the full track.
    let clipStart = meta.clipStart;
    let clipEnd = meta.clipEnd;
    if (!isPrimary && meta.sourceDuration > MAX_CLIP_SECONDS) {
      if (clipEnd === null) clipEnd = clipStart + MAX_CLIP_SECONDS;
      else if (clipEnd - clipStart > MAX_CLIP_SECONDS) clipEnd = clipStart + MAX_CLIP_SECONDS;
    }

    let duration = null;
    if (clipEnd !== null) duration = Math.round((clipEnd - clipStart) * 1000) / 1000;
    else if (meta.sourceDuration > 0) duration = Math.round(meta.sourceDuration * 1000) / 1000;

    return {
      created,
      record: {
        songId,
        title,
        artist,
        album: meta.album,
        audio: audioKey,
        cover: coverKey,
        duration,
        clipStart,
        clipEnd,
        source,
        isPrimary: isPrimary ? 1 : 0,
      },
    };
  } catch (error) {
    for (const key of created) await removeUpload(env, key);
    throw error;
  }
}

async function savePostMusic(env, postId, record) {
  await env.DB.prepare(
    `INSERT INTO post_music (post_id, song_id, title, artist, album, audio, cover, duration, clip_start, clip_end, source, is_primary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(post_id) DO UPDATE SET song_id = excluded.song_id, title = excluded.title,
       artist = excluded.artist, album = excluded.album, audio = excluded.audio, cover = excluded.cover,
       duration = excluded.duration, clip_start = excluded.clip_start, clip_end = excluded.clip_end,
       source = excluded.source, is_primary = excluded.is_primary`,
  ).bind(
    postId, record.songId, record.title, record.artist, record.album, record.audio, record.cover,
    record.duration, record.clipStart, record.clipEnd, record.source, record.isPrimary, Date.now(),
  ).run();
}

/** Remove a post's music row, returning the audio/cover keys it held. */
async function removePostMusicRow(env, postId) {
  const row = await env.DB.prepare('SELECT audio, cover FROM post_music WHERE post_id = ?').bind(postId).first();
  await env.DB.prepare('DELETE FROM post_music WHERE post_id = ?').bind(postId).run();
  return row ? [row.audio, row.cover].filter(Boolean) : [];
}

/* ------------------------------------------------------------------ */
/* Collaborative posts                                                 */
/* ------------------------------------------------------------------ */

/** Collaborators of a post. Accepted collaborators are public; pending invites
 *  are visible only to the author (and to the invitee as their own status). */
async function listCollaborators(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  const viewer = user ? user.id : null;
  const isOwner = !!viewer && post.user_id === viewer;
  const rows = await env.DB.prepare(
    `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden, pc.status, pc.created_at AS invited_at
       FROM post_collaborators pc JOIN users u ON u.id = pc.user_id
      WHERE pc.post_id = ? ORDER BY pc.created_at ASC, u.id ASC`,
  ).bind(id).all();
  const collaborators = [];
  const pending = [];
  let viewerStatus = null;
  for (const row of (rows.results || [])) {
    if (row.deleted_at) continue;
    const view = publicUser(row, viewer);
    if (row.status === 'accepted') collaborators.push(view);
    else if (isOwner) pending.push(view);
    if (viewer && row.id === viewer) viewerStatus = row.status;
  }
  return json(200, { collaborators, pending, viewerStatus, canManage: isOwner });
}

async function addCollaborators(request, env, { user, params }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  if (post.user_id !== user.id) throw new HttpError(403, 'Only the author can invite collaborators.');
  const body = await readJson(request);
  const names = Array.isArray(body.usernames) ? body.usernames : (body.username ? [body.username] : []);
  const invited = await inviteCollaborators(env, id, user, names);
  return json(200, { ok: true, invited });
}

/** The author removes a collaborator/invite, or a collaborator leaves. Only the
 *  invite row is removed; the post and all engagement are never touched. */
async function removeCollaborator(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  const target = await userByName(env, params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  const isOwner = post.user_id === user.id;
  const isSelf = target.id === user.id;
  if (!isOwner && !isSelf) throw new HttpError(403, 'You cannot remove that collaborator.');
  if (target.id === post.user_id) throw new HttpError(400, 'The author cannot be removed.');
  await env.DB.prepare('DELETE FROM post_collaborators WHERE post_id = ? AND user_id = ?').bind(id, target.id).run();
  return json(200, { ok: true });
}

async function respondCollaboration(request, env, { user, params }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  const body = await readJson(request);
  if (typeof body.accept !== 'boolean') throw new HttpError(400, 'Choose to accept or decline.');
  const row = await env.DB.prepare('SELECT status FROM post_collaborators WHERE post_id = ? AND user_id = ?')
    .bind(id, user.id)
    .first();
  if (!row) throw new HttpError(404, 'You were not invited to that post.');
  if (body.accept) {
    await env.DB.prepare("UPDATE post_collaborators SET status = 'accepted', responded_at = ? WHERE post_id = ? AND user_id = ?")
      .bind(Date.now(), id, user.id)
      .run();
  } else {
    await env.DB.prepare('DELETE FROM post_collaborators WHERE post_id = ? AND user_id = ?').bind(id, user.id).run();
  }
  await env.DB.prepare("DELETE FROM notifications WHERE type = 'collab_invite' AND user_id = ? AND post_id = ?")
    .bind(user.id, id)
    .run();
  return json(200, { ok: true, status: body.accept ? 'accepted' : 'none' });
}

async function createPost(request, env, { user }) {
  const contentType = request.headers.get('content-type') || '';
  let files = [];
  let caption = '';
  let dims = [];
  let crops = [];
  let coverIndex = 0;
  let previewDisabled = false;
  let pollInput = null;
  let spoiler = false;
  let spoilerLabel = '';
  let spoilerText = '';
  let mediaSpoilers = [];
  let contextStory = '';
  let contextPlace = '';
  let contextMemoryAt = null;
  let contextSongId = null;
  let collaboratorNames = [];
  // Optional duplicate-media reuse: a per-slide manifest where a string names an
  // existing owned key to reuse and anything else means "use the next upload".
  let reuseMedia = [];
  // Optional per-slide SHA-256, stored so a later post can detect the duplicate.
  let fingerprints = [];
  // Long-form article fields; empty for every note/photo/poll.
  let articleTitle = '';
  let articleBody = '';
  // Pixel Weather mood ('' = none) and the optional Music Post / image clip.
  let weather = '';
  let musicMeta = null;
  let musicAudioFile = null;
  let musicCoverFile = null;
  let videoFile = null;
  let videoBuffer = null;
  let videoInfo = null;
  let videoMeta = null;
  let quotedPostId = null;
  let quoteTouched = false;
  let location = null;
  let locationTouched = false;

  if (contentType.includes('application/json')) {
    // Text-only note: no image. A poll carries its own content, so a caption is
    // optional when a poll is present.
    const body = await request.json().catch(() => ({}));
    pollInput = normalizePollInput(body.poll);
    caption = clampText(body.caption ?? body.note ?? body.body, 280);
    previewDisabled = !!body.previewDisabled;
    spoiler = asBool(body.spoiler);
    spoilerLabel = normalizeSpoilerLabel(body.spoilerLabel);
    spoilerText = clampText(body.spoilerLabelText, MAX_SPOILER_LABEL_TEXT);
    mediaSpoilers = asList(body.mediaSpoilers);
    contextStory = clampText(body.contextStory, MAX_CONTEXT_STORY);
    contextPlace = clampText(body.contextPlace, MAX_CONTEXT_PLACE);
    contextMemoryAt = parseMemoryAt(body.contextMemoryAt);
    contextSongId = await sanitizeContextSongId(env, user.id, body.contextSongId);
    collaboratorNames = asList(body.collaborators);
    if (body.article && typeof body.article === 'object') {
      articleTitle = clampText(body.article.title, MAX_ARTICLE_TITLE);
      articleBody = normalizeArticleBody(body.article.body ?? body.article.content);
    }
    weather = sanitizeWeather(body.weather);
    musicMeta = normalizeMusicMeta(body.music);
    if (body.quotedPostId !== undefined) {
      quotedPostId = parseQuotedPostId(body.quotedPostId);
      quoteTouched = true;
    }
    if (body.location !== undefined) {
      const parsedLocation = parseLocationField(body.location);
      locationTouched = parsedLocation.touched;
      location = parsedLocation.location;
    }
    if (!caption && !pollInput && !articleBody && !musicMeta && !quotedPostId) throw new HttpError(400, 'A note cannot be empty.');
  } else if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const gallery = form.getAll('images').filter((file) => file && typeof file !== 'string' && file.size > 0);
    const single = form.get('image');
    files = gallery.length ? gallery : (single && typeof single !== 'string' && single.size > 0 ? [single] : []);
    if (files.length > MAX_CAROUSEL_IMAGES) {
      throw new HttpError(400, `A post can hold up to ${MAX_CAROUSEL_IMAGES} photos.`);
    }
    caption = clampText(form.get('caption'), 500);
    const dimsRaw = form.get('dims');
    if (dimsRaw) {
      try {
        const parsed = JSON.parse(dimsRaw);
        if (Array.isArray(parsed)) {
          dims = parsed.map((item) => ({
            width: Number(item && item.width) || null,
            height: Number(item && item.height) || null,
          }));
        }
      } catch {
        dims = [];
      }
    }
    if (!dims.length) {
      const widths = form.getAll('width');
      const heights = form.getAll('height');
      dims = files.map((_, i) => ({
        width: Number(widths[i]) || null,
        height: Number(heights[i]) || null,
      }));
    }
    const cropsRaw = form.get('crops');
    if (cropsRaw) {
      try {
        const parsed = JSON.parse(cropsRaw);
        if (Array.isArray(parsed)) crops = parsed.map((item) => sanitizeCrop(item));
      } catch {
        crops = [];
      }
    }
    if (form.has('coverIndex')) {
      const index = Number(form.get('coverIndex'));
      if (Number.isInteger(index) && index >= 0) coverIndex = index;
    }
    if (form.has('previewDisabled')) previewDisabled = String(form.get('previewDisabled')) === 'true';
    spoiler = String(form.get('spoiler')) === 'true';
    spoilerLabel = normalizeSpoilerLabel(form.get('spoilerLabel'));
    spoilerText = clampText(form.get('spoilerLabelText'), MAX_SPOILER_LABEL_TEXT);
    if (form.has('mediaSpoilers')) mediaSpoilers = asList(form.get('mediaSpoilers'));
    contextStory = clampText(form.get('contextStory'), MAX_CONTEXT_STORY);
    contextPlace = clampText(form.get('contextPlace'), MAX_CONTEXT_PLACE);
    contextMemoryAt = parseMemoryAt(form.get('contextMemoryAt'));
    contextSongId = await sanitizeContextSongId(env, user.id, form.get('contextSongId'));
    if (form.has('collaborators')) collaboratorNames = asList(form.get('collaborators'));
    if (form.has('reuseMedia')) {
      try {
        const parsed = JSON.parse(form.get('reuseMedia'));
        if (Array.isArray(parsed)) reuseMedia = parsed.map((value) => (typeof value === 'string' ? value : ''));
      } catch {
        reuseMedia = [];
      }
    }
    if (form.has('fingerprints')) {
      try {
        const parsed = JSON.parse(form.get('fingerprints'));
        if (Array.isArray(parsed)) fingerprints = parsed.map((value) => normalizeFingerprint(value));
      } catch {
        fingerprints = [];
      }
    }
    let reusedOk = false;
    for (const value of reuseMedia) {
      if (value && (await ownedMediaKey(env, user.id, value)) && (await mediaKeyExists(env, value))) { reusedOk = true; break; }
    }
    weather = sanitizeWeather(form.get('weather'));
    musicMeta = musicMetaFromForm(form);
    musicAudioFile = form.get('musicAudio');
    musicCoverFile = form.get('musicCover');
    if (musicAudioFile && typeof musicAudioFile === 'string') musicAudioFile = null;
    if (musicCoverFile && typeof musicCoverFile === 'string') musicCoverFile = null;
    const videoFiles = form.getAll('video')
      .filter((file) => file && typeof file !== 'string');
    if (videoFiles.length) {
      // Video Posts are creator-only, decided by the signed-in account's
      // server-side flag and never by a client field or username.
      requireCreator(user, 'Only the creator can post videos.');
      if (videoFiles.length > 1) throw new HttpError(400, 'A post can hold only one video.');
      videoFile = videoFiles[0];
      if (files.length !== 1 || reuseMedia.length) throw new HttpError(400, 'A video post needs one poster image.');
      if (musicMeta || musicAudioFile || musicCoverFile) {
        throw new HttpError(400, 'Video posts cannot include a music clip.');
      }
      if (videoFile.size > MAX_POST_VIDEO_BYTES) {
        throw new HttpError(413, 'That video is too large. Please choose a file under 15 MB.');
      }
      videoBuffer = new Uint8Array(await videoFile.arrayBuffer());
      videoInfo = inspectPostVideo(videoBuffer, { name: videoFile.name, mime: videoFile.type });
      if (!videoInfo.ok) {
        throw new HttpError(videoInfo.code === 'TOO_LARGE' ? 413 : 400, videoInfo.message);
      }
      videoMeta = resolvePostVideoMeta(videoInfo, {
        duration: form.get('videoDuration'),
        width: form.get('videoWidth'),
        height: form.get('videoHeight'),
      });
      if (!videoMeta.duration) {
        throw new HttpError(400, 'Could not read the video duration. Please try another file.');
      }
    }
    if (form.get('quotedPostId') !== null) {
      quotedPostId = parseQuotedPostId(form.get('quotedPostId'));
      quoteTouched = true;
    }
    if (form.get('location') !== null) {
      const parsedLocation = parseLocationField(form.get('location'));
      locationTouched = parsedLocation.touched;
      location = parsedLocation.location;
    }
    if (!files.length && !reusedOk && !musicMeta && !quotedPostId) throw new HttpError(400, 'Please choose an image.');
  } else {
    throw new HttpError(400, 'Expected an upload.');
  }

  // Validate the quote target before storing any upload bytes. The original
  // must be live, its author available, and neither side muted.
  if (quoteTouched && quotedPostId !== null) await validateQuotedPost(env, user.id, quotedPostId);

  // Save every slide first; if any upload fails, remove the ones already saved
  // so a failed carousel never leaves orphaned bytes behind.
  const keys = [];
  let videoKey = null;
  const posterLimit = videoFile ? MAX_VIDEO_POSTER_BYTES : MAX_IMAGE_BYTES;
  try {
    for (const file of files) {
      keys.push(await saveUpload(env, file, 'post', posterLimit));
    }
    if (videoFile && videoInfo && videoBuffer) {
      videoKey = await savePostVideoBuffer(env, videoBuffer, videoInfo);
    }
  } catch (error) {
    for (const key of keys) await removeUpload(env, key);
    if (videoKey) await removeUpload(env, videoKey);
    throw error;
  }

  // Build the ordered slide list. A `reuseMedia` entry that names one of the
  // viewer's own existing files reuses those bytes instead of a fresh upload, so
  // the same picture is never stored twice. Metadata stays aligned through the
  // slide's original index. Without a manifest this is the old files-in-order
  // behaviour.
  const slides = [];
  let fileIndex = 0;
  if (reuseMedia.length) {
    for (let source = 0; source < reuseMedia.length; source += 1) {
      const reuseKey = typeof reuseMedia[source] === 'string' ? reuseMedia[source] : '';
      if (reuseKey && (await ownedMediaKey(env, user.id, reuseKey)) && (await mediaKeyExists(env, reuseKey))) {
        slides.push({ key: reuseKey, source });
      } else if (fileIndex < keys.length) {
        slides.push({ key: keys[fileIndex++], source });
      }
    }
    while (fileIndex < keys.length) slides.push({ key: keys[fileIndex++], source: slides.length });
  } else {
    for (const key of keys) slides.push({ key, source: slides.length });
  }
  if (!slides.length && (files.length || reuseMedia.length)) {
    for (const key of keys) await removeUpload(env, key);
    if (videoKey) await removeUpload(env, videoKey);
    throw new HttpError(400, 'Please choose an image.');
  }

  const cover = slides[0] ? slides[0].key : '';
  const coverDims = (slides[0] && dims[slides[0].source]) || { width: null, height: null };
  const coverCrop = (slides[0] && crops[slides[0].source]) || '';
  const createdAt = Date.now();

  // A music request with no image is a standalone Music Post; with an image it
  // is an optional clip on that post.
  let musicResolved = null;
  try {
    if (musicMeta) {
      musicResolved = await resolvePostMusic(env, user.id, musicMeta, musicAudioFile, musicCoverFile, !slides.length);
    }
  } catch (error) {
    for (const key of keys) await removeUpload(env, key);
    if (videoKey) await removeUpload(env, videoKey);
    throw error;
  }

  let postId;
  try {
    const result = await env.DB.prepare(
      'INSERT INTO posts (user_id, image, width, height, image_crop, caption, article_title, article_body, comments_enabled, preview_disabled, weather, edit_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, ?)',
    )
      .bind(user.id, cover, coverDims.width, coverDims.height, coverCrop, caption, articleTitle, articleBody, previewDisabled ? 1 : 0, weather, createdAt)
      .run();
    postId = result.meta.last_row_id;
    await syncMentions(env, 'post_mentions', 'post_id', postId, caption, user.id, { postId });
    await syncPostHashtags(env, postId, caption);
    if (slides.length) {
      await env.DB.batch(slides.map((slide, position) => env.DB.prepare(
        'INSERT INTO post_media (post_id, image, width, height, crop, position, fingerprint, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        postId,
        slide.key,
        (dims[slide.source] && dims[slide.source].width) || null,
        (dims[slide.source] && dims[slide.source].height) || null,
        crops[slide.source] || '',
        position,
        fingerprints[slide.source] || '',
        createdAt,
      )));
    }
    // The chosen cover is presentation metadata only; the slide order is
    // untouched. NULL (no explicit choice) keeps the first slide as before.
    if (coverIndex > 0) {
      const mediaRows = await env.DB.prepare(
        'SELECT id FROM post_media WHERE post_id = ? ORDER BY position ASC, id ASC',
      ).bind(postId).all();
      const chosen = (mediaRows.results || [])[coverIndex];
      if (chosen) {
        await env.DB.prepare('UPDATE posts SET cover_media_id = ? WHERE id = ?').bind(chosen.id, postId).run();
      }
    }
    if (videoKey && videoInfo && videoMeta && videoBuffer) {
      await env.DB.prepare(
        `INSERT INTO post_videos (post_id, key, mime, size, duration, width, height, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(postId, videoKey, videoInfo.mime, videoBuffer.byteLength, videoMeta.duration, videoMeta.width, videoMeta.height, createdAt)
        .run();
    }
    if (pollInput) {
      const pollId = await storePoll(env, pollInput, { ownerId: user.id, context: 'post', postId });
      await env.DB.prepare('UPDATE posts SET poll_id = ? WHERE id = ?').bind(pollId, postId).run();
    }
    await savePostSpoiler(env, postId, spoiler, spoilerLabel, spoilerText);
    const spoilerFlags = mediaSpoilers.map(asBool);
    if (spoilerFlags.some(Boolean)) {
      const mediaRows = await env.DB.prepare(
        'SELECT id FROM post_media WHERE post_id = ? ORDER BY position ASC, id ASC',
      ).bind(postId).all();
      const ids = (mediaRows.results || []).map((row) => row.id);
      const statements = ids
        .map((mediaId, index) => (spoilerFlags[index]
          ? env.DB.prepare('INSERT OR IGNORE INTO post_media_spoilers (media_id) VALUES (?)').bind(mediaId)
          : null))
        .filter(Boolean);
      if (statements.length) await env.DB.batch(statements);
    }
    await savePostContext(env, postId, contextStory, contextPlace, contextMemoryAt, contextSongId);
    if (musicResolved) await savePostMusic(env, postId, musicResolved.record);
    if (quoteTouched && quotedPostId !== null) {
      await env.DB.prepare('INSERT INTO post_quotes (post_id, quoted_post_id, created_at) VALUES (?, ?, ?)')
        .bind(postId, quotedPostId, createdAt).run();
    }
    if (locationTouched && location) await savePostLocation(env, postId, location);
    await inviteCollaborators(env, postId, user, collaboratorNames);
  } catch (error) {
    // The post row (and any media rows) must not survive a failed transaction.
    if (postId) {
      try {
        await env.DB.prepare('DELETE FROM polls WHERE post_id = ?').bind(postId).run();
      } catch {
        /* the poll may not have been created */
      }
      try {
        await env.DB.prepare('DELETE FROM post_music WHERE post_id = ?').bind(postId).run();
      } catch {
        /* the music row may not have been created */
      }
      try {
        await env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(postId).run();
      } catch {
        /* the row may not have been created */
      }
    }
    for (const key of keys) await removeUpload(env, key);
    if (videoKey) await removeUpload(env, videoKey);
    if (musicResolved) for (const key of musicResolved.created) await removeUpload(env, key);
    throw error;
  }

  const row = await env.DB.prepare(`${POST_SELECT} WHERE p.id = ?`).bind(user.id, user.id, postId).first();
  return json(201, { post: postView(row, null, user.id) });
}

async function deletePost(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first();
  if (!row || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your post.');
  const media = await env.DB.prepare('SELECT image FROM post_media WHERE post_id = ?').bind(id).all();
  const music = await env.DB.prepare('SELECT audio, cover FROM post_music WHERE post_id = ?').bind(id).first();
  const video = await env.DB.prepare('SELECT key FROM post_videos WHERE post_id = ?').bind(id).first();
  await env.DB.prepare('DELETE FROM polls WHERE post_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM post_quotes WHERE post_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM post_locations WHERE post_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM station_videos WHERE post_id = ?').bind(id).run();
  await env.DB.prepare("DELETE FROM station_playlist WHERE source = 'post' AND post_id = ?").bind(id).run();
  await env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(id).run();
  await pruneHashtags(env);
  await clearHomePin(env, id);
  const keys = new Set([
    row.image,
    ...(media.results || []).map((item) => item.image),
    music && music.audio,
    music && music.cover,
    video && video.key,
  ].filter(Boolean));
  await cleanupUploads(env, [...keys]);
  return json(200, { ok: true });
}

/* ------------------------------------------------------------------ */
/* Hashtags                                                            */
/* ------------------------------------------------------------------ */

async function upsertHashtag(env, tag, display, stamp) {
  await env.DB.prepare(
    `INSERT INTO hashtags (tag, display, created_at, last_used_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(tag) DO UPDATE SET last_used_at = excluded.last_used_at`,
  ).bind(tag, display || tag, stamp, stamp).run();
  const row = await env.DB.prepare('SELECT id FROM hashtags WHERE tag = ?').bind(tag).first();
  return row ? row.id : null;
}

async function syncPostHashtags(env, postId, caption) {
  const stamp = Date.now();
  const found = parseHashtags(caption);
  await env.DB.prepare('DELETE FROM post_hashtags WHERE post_id = ?').bind(postId).run();
  for (const { tag, display } of found) {
    const id = await upsertHashtag(env, tag, display, stamp);
    if (id) {
      await env.DB.prepare('INSERT OR IGNORE INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)')
        .bind(postId, id).run();
    }
  }
}

async function pruneHashtags(env) {
  await env.DB.prepare(
    `DELETE FROM hashtags
      WHERE id NOT IN (SELECT hashtag_id FROM post_hashtags)
        AND id NOT IN (SELECT hashtag_id FROM hashtag_follows)`,
  ).run();
}

async function hashtagByTag(env, tag) {
  return env.DB.prepare('SELECT * FROM hashtags WHERE tag = ?').bind(tag).first();
}

async function hashtagPostCount(env, hashtagId, viewer) {
  const clauses = ['ph.hashtag_id = ?'];
  const params = [hashtagId];
  clauses.push('p.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)');
  clauses.push(livePostClause('p'));
  if (viewer) {
    clauses.push(mutedAuthorClause('p.user_id'));
    params.push(viewer, Date.now());
  }
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM post_hashtags ph JOIN posts p ON p.id = ph.post_id WHERE ${clauses.join(' AND ')}`,
  ).bind(...params).first();
  return Number(row && row.n) || 0;
}

async function viewerFollowsHashtag(env, userId, hashtagId) {
  if (!userId) return false;
  const row = await env.DB.prepare('SELECT 1 AS x FROM hashtag_follows WHERE user_id = ? AND hashtag_id = ?')
    .bind(userId, hashtagId).first();
  return !!row;
}

async function hashtagView(env, row, viewer) {
  const followRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM hashtag_follows WHERE hashtag_id = ?')
    .bind(row.id).first();
  return {
    tag: row.tag,
    display: row.display || row.tag,
    postCount: row.post_count !== undefined ? Number(row.post_count) : await hashtagPostCount(env, row.id, viewer),
    followCount: Number(followRow && followRow.n) || 0,
    following: await viewerFollowsHashtag(env, viewer, row.id),
  };
}

async function trendingHashtags(env, viewer, limit) {
  const stamp = Date.now();
  const recent = stamp - 14 * 24 * 60 * 60 * 1000;
  const clauses = ['1 = 1'];
  const params = [recent];
  clauses.push('p.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)');
  clauses.push(livePostClause('p'));
  if (viewer) {
    clauses.push(mutedAuthorClause('p.user_id'));
    params.push(viewer, stamp);
  }
  const result = await env.DB.prepare(
    `SELECT h.id, h.tag, h.display, COUNT(DISTINCT p.id) AS post_count,
            COUNT(DISTINCT CASE WHEN p.created_at >= ? THEN p.id END) AS recent_count,
            MAX(p.created_at) AS last_post_at
       FROM hashtags h
       JOIN post_hashtags ph ON ph.hashtag_id = h.id
       JOIN posts p ON p.id = ph.post_id
      WHERE ${clauses.join(' AND ')}
      GROUP BY h.id
      HAVING post_count > 0
      ORDER BY recent_count DESC, post_count DESC, last_post_at DESC, h.tag ASC
      LIMIT ?`,
  ).bind(...params, limit).all();
  return result.results || [];
}

async function listTrendingHashtags(_request, env, { user, url }) {
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 12));
  const viewer = user ? user.id : null;
  const rows = await trendingHashtags(env, viewer, limit);
  const hashtags = [];
  for (const row of rows) {
    hashtags.push({
      tag: row.tag,
      display: row.display || row.tag,
      postCount: Number(row.post_count) || 0,
      following: await viewerFollowsHashtag(env, viewer, row.id),
    });
  }
  return json(200, { hashtags });
}

async function searchHashtags(_request, env, { user, url }) {
  const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 8));
  const viewer = user ? user.id : null;
  const raw = url.searchParams.get('q');
  const query = cleanHashtag(raw) || normalizeHashtag(String(raw || '').replace(/^#/, '').trim());
  const shape = async (row) => ({
    tag: row.tag, display: row.display || row.tag,
    postCount: Number(row.post_count) || 0,
    following: await viewerFollowsHashtag(env, viewer, row.id),
  });
  if (!query) {
    const rows = await trendingHashtags(env, viewer, limit);
    return json(200, { query: '', hashtags: await Promise.all(rows.map(shape)) });
  }
  const result = await env.DB.prepare(
    `SELECT h.id, h.tag, h.display,
            (SELECT COUNT(*) FROM post_hashtags ph JOIN posts p ON p.id = ph.post_id WHERE ph.hashtag_id = h.id AND ${livePostClause('p')}) AS post_count
       FROM hashtags h
      WHERE h.tag LIKE ? ESCAPE '\\'
      ORDER BY post_count DESC, h.last_used_at DESC, h.tag ASC
      LIMIT ?`,
  ).bind(`${query.replace(/[%_\\]/g, '\\$&')}%`, limit).all();
  return json(200, { query, hashtags: await Promise.all((result.results || []).map(shape)) });
}

async function getHashtag(_request, env, { user, params, url }) {
  const viewer = user ? user.id : null;
  const tag = cleanHashtag(decodeURIComponent(String(params.tag || '')));
  if (!tag) throw new HttpError(404, 'That hashtag is not valid.');
  const row = await hashtagByTag(env, tag);
  if (!row) throw new HttpError(404, 'No posts use that hashtag yet.');
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 12));
  const rawBefore = String(url.searchParams.get('before') || '').trim();
  let cursorAt = null;
  let cursorId = null;
  if (rawBefore.includes(':')) {
    const [at, id] = rawBefore.split(':');
    cursorAt = Number(at) || 0;
    cursorId = Number(id) || 0;
  } else if (rawBefore) {
    cursorId = Number(rawBefore) || 0;
  }
  const clauses = ['ph.hashtag_id = ?'];
  const paramsList = [viewer, viewer, row.id];
  clauses.push('p.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)');
  clauses.push(livePostClause('p'));
  if (viewer) {
    clauses.push(mutedAuthorClause('p.user_id'));
    paramsList.push(viewer, Date.now());
  }
  if (cursorAt !== null) {
    clauses.push('(p.created_at < ? OR (p.created_at = ? AND p.id < ?))');
    paramsList.push(cursorAt, cursorAt, cursorId);
  } else if (cursorId !== null) {
    clauses.push('p.id < ?');
    paramsList.push(cursorId);
  }
  const result = await env.DB.prepare(
    `${POST_SELECT} JOIN post_hashtags ph ON ph.post_id = p.id
      WHERE ${clauses.join(' AND ')}
      ORDER BY p.created_at DESC, p.id DESC LIMIT ?`,
  ).bind(...paramsList, limit).all();
  const items = (result.results || []).map((postRow) => postView(postRow, null, viewer));
  const last = items[items.length - 1];
  const nextBefore = items.length === limit && last ? `${last.createdAt}:${last.id}` : null;
  return json(200, { hashtag: await hashtagView(env, row, viewer), posts: items, nextBefore });
}

async function followHashtag(_request, env, { user, params }) {
  const tag = cleanHashtag(decodeURIComponent(String(params.tag || '')));
  if (!tag) throw new HttpError(404, 'That hashtag is not valid.');
  const row = await hashtagByTag(env, tag);
  if (!row) throw new HttpError(404, 'No posts use that hashtag yet.');
  await env.DB.prepare('INSERT OR IGNORE INTO hashtag_follows (user_id, hashtag_id, created_at) VALUES (?, ?, ?)')
    .bind(user.id, row.id, Date.now()).run();
  return json(200, { following: true, hashtag: await hashtagView(env, row, user.id) });
}

async function unfollowHashtag(_request, env, { user, params }) {
  const tag = cleanHashtag(decodeURIComponent(String(params.tag || '')));
  if (!tag) throw new HttpError(404, 'That hashtag is not valid.');
  const row = await hashtagByTag(env, tag);
  if (!row) throw new HttpError(404, 'No posts use that hashtag yet.');
  await env.DB.prepare('DELETE FROM hashtag_follows WHERE user_id = ? AND hashtag_id = ?').bind(user.id, row.id).run();
  await pruneHashtags(env);
  return json(200, { following: false, hashtag: await hashtagView(env, await hashtagByTag(env, tag), user.id) });
}

async function listFollowedHashtags(_request, env, { user }) {
  const result = await env.DB.prepare(
    `SELECT h.id, h.tag, h.display,
            (SELECT COUNT(*) FROM post_hashtags ph JOIN posts p ON p.id = ph.post_id WHERE ph.hashtag_id = h.id AND ${livePostClause('p')}) AS post_count
       FROM hashtag_follows f JOIN hashtags h ON h.id = f.hashtag_id
      WHERE f.user_id = ?
      ORDER BY f.created_at DESC, h.tag ASC`,
  ).bind(user.id).all();
  return json(200, {
    hashtags: (result.results || []).map((row) => ({
      tag: row.tag, display: row.display || row.tag, postCount: Number(row.post_count) || 0, following: true,
    })),
  });
}

/** Reversible profile visibility (owner only). */
async function setPostVisibility(request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT user_id FROM posts WHERE id = ?').bind(id).first();
  if (!row || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your post.');
  const body = await readJson(request);
  const hidden = !!body.hidden;
  await env.DB.prepare('UPDATE posts SET hidden_from_profile = ? WHERE id = ?')
    .bind(hidden ? 1 : 0, id)
    .run();
  return json(200, { id, hidden });
}

async function listHiddenPosts(_request, env, { user }) {
  const pinnedId = await homePinId(env);
  const rows = await env.DB.prepare(`${POST_SELECT} WHERE p.user_id = ? AND p.hidden_from_profile = 1 AND ${livePostClause('p')} ORDER BY p.id DESC`)
    .bind(user.id, user.id, user.id)
    .all();
  return json(200, { posts: (rows.results || []).map((row) => postView(row, pinnedId, user.id)) });
}

/** Saber-only Home pin. The creator flag is verified server-side; the client's
 *  username or submitted ids are never trusted. The creator may feature any
 *  user's post, not only their own. */
async function pinPostHome(_request, env, { user, params }) {
  if (!canPinHome(user)) throw new HttpError(403, 'Only the creator can pin a post to Home.');
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT id FROM posts WHERE id = ?').bind(id).first();
  if (!row || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  await setHomePin(env, id);
  return json(200, { pinned: true, id });
}

async function unpinPostHome(_request, env, { user, params }) {
  if (!canPinHome(user)) throw new HttpError(403, 'Only the creator can unpin a Home post.');
  const id = toStringId(params.id);
  await clearHomePin(env, id);
  return json(200, { pinned: false });
}

async function updatePost(request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first();
  if (!row || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your post.');
  // A Video Post's thumbnail is creator-only; refuse before storing any bytes.
  const isVideoPost = !!(await env.DB.prepare('SELECT 1 AS x FROM post_videos WHERE post_id = ?').bind(id).first());

  const contentType = request.headers.get('content-type') || '';
  let caption = row.caption || '';
  let image = row.image;
  let width = row.width;
  let height = row.height;
  let imageCrop = row.image_crop || '';
  let coverMediaId = row.cover_media_id ?? null;
  let coverCrop = row.cover_crop || '';
  let replaced = null;
  let mediaOrder = null;
  let mediaCrops = null;
  let imageCropSet = false;
  let videoPosterReplaced = false;
  let previewDisabled = !!Number(row.preview_disabled || 0);
  // Existing spoiler/context metadata, so an edit that only changes the caption
  // never disturbs it. Any provided metadata field turns `metaTouched` on.
  const existingSp = await env.DB.prepare('SELECT * FROM post_spoilers WHERE post_id = ?').bind(id).first();
  const existingCtx = await env.DB.prepare('SELECT * FROM post_contexts WHERE post_id = ?').bind(id).first();
  let spoiler = existingSp ? !!Number(existingSp.spoiler) : false;
  let spoilerLabel = existingSp ? existingSp.label || '' : '';
  let spoilerText = existingSp ? existingSp.label_text || '' : '';
  let contextStory = existingCtx ? existingCtx.story || '' : '';
  let contextPlace = existingCtx ? existingCtx.place || '' : '';
  let contextMemoryAt = existingCtx ? (existingCtx.memory_at ?? null) : null;
  let contextSongId = existingCtx ? (existingCtx.song_id ?? null) : null;
  let metaTouched = false;
  let mediaSpoilerList = null;
  // Article fields default to whatever the row already has, so a caption-only
  // edit never disturbs a long-form post; they change only when sent.
  let articleTitle = row.article_title || '';
  let articleBody = row.article_body || '';
  // Pixel Weather + post music edits. Music is only touched when the request
  // carries it, so a caption-only edit never disturbs an existing track.
  let weather = row.weather || '';
  let musicTouched = false;
  let musicMeta = null;
  let musicAudioFile = null;
  let musicCoverFile = null;
  let quoteTouched = false;
  let quotedPostId = null;
  let locationTouched = false;
  let location = null;

  const applyPresentation = async (get) => {
    const quotedValue = get('quotedPostId');
    if (quotedValue !== undefined) {
      quotedPostId = parseQuotedPostId(quotedValue);
      quoteTouched = true;
      if (quotedPostId === id) throw new HttpError(400, 'A post cannot quote itself.');
    }
    const locationValue = get('location');
    if (locationValue !== undefined) {
      const parsedLocation = parseLocationField(locationValue);
      locationTouched = parsedLocation.touched;
      location = parsedLocation.location;
    }
    const spoilerValue = get('spoiler');
    const spoilerLabelValue = get('spoilerLabel');
    const spoilerTextValue = get('spoilerLabelText');
    if (spoilerValue !== undefined || spoilerLabelValue !== undefined || spoilerTextValue !== undefined) {
      metaTouched = true;
      if (spoilerValue !== undefined) spoiler = asBool(spoilerValue);
      if (spoilerLabelValue !== undefined) spoilerLabel = normalizeSpoilerLabel(spoilerLabelValue);
      if (spoilerTextValue !== undefined) spoilerText = clampText(spoilerTextValue, MAX_SPOILER_LABEL_TEXT);
    }
    const storyValue = get('contextStory');
    const placeValue = get('contextPlace');
    const memoryValue = get('contextMemoryAt');
    const songValue = get('contextSongId');
    if (storyValue !== undefined || placeValue !== undefined || memoryValue !== undefined || songValue !== undefined) {
      metaTouched = true;
      if (storyValue !== undefined) contextStory = clampText(storyValue, MAX_CONTEXT_STORY);
      if (placeValue !== undefined) contextPlace = clampText(placeValue, MAX_CONTEXT_PLACE);
      if (memoryValue !== undefined) contextMemoryAt = parseMemoryAt(memoryValue);
      if (songValue !== undefined) contextSongId = await sanitizeContextSongId(env, user.id, songValue);
    }
    const mediaSpoilerValue = get('mediaSpoilers');
    if (mediaSpoilerValue !== undefined) mediaSpoilerList = asList(mediaSpoilerValue);
    const weatherValue = get('weather');
    if (weatherValue !== undefined) weather = sanitizeWeather(weatherValue);
    const imageCropValue = get('imageCrop');
    if (imageCropValue !== undefined) {
      imageCrop = sanitizeCrop(imageCropValue);
      imageCropSet = true;
    }
    const coverCropValue = get('coverCrop');
    if (coverCropValue !== undefined) coverCrop = sanitizeCrop(coverCropValue);
    const coverValue = get('coverMediaId');
    if (coverValue !== undefined) {
      const wanted = Number(coverValue);
      coverMediaId = coverValue === '' || coverValue === 'null' || !Number.isInteger(wanted) || wanted <= 0 ? null : wanted;
    }
    const orderValue = get('mediaOrder');
    if (orderValue) {
      try {
        const list = typeof orderValue === 'string' ? JSON.parse(orderValue) : orderValue;
        if (Array.isArray(list)) {
          mediaOrder = list.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0);
        }
      } catch {
        mediaOrder = null;
      }
    }
    const cropsValue = get('mediaCrops');
    if (cropsValue) {
      try {
        const list = typeof cropsValue === 'string' ? JSON.parse(cropsValue) : cropsValue;
        if (Array.isArray(list)) {
          mediaCrops = list
            .map((item) => ({ id: Number(item && item.id), crop: sanitizeCrop(item && item.crop) }))
            .filter((item) => Number.isInteger(item.id) && item.id > 0);
        }
      } catch {
        mediaCrops = null;
      }
    }
  };

  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const file = form.get('image');
    if (file && typeof file !== 'string' && file.size > 0) {
      if (isVideoPost) {
        requireCreator(user, 'Only the creator can change a video thumbnail.');
        replaced = await saveUpload(env, file, 'post', MAX_VIDEO_POSTER_BYTES);
        videoPosterReplaced = true;
      } else {
        replaced = await saveUpload(env, file, 'post', MAX_IMAGE_BYTES);
      }
      image = replaced;
      width = Number(form.get('width')) || null;
      height = Number(form.get('height')) || null;
    }
    if (form.has('caption')) caption = clampText(form.get('caption'), 500);
    if (form.has('previewDisabled')) previewDisabled = String(form.get('previewDisabled')) === 'true';
    await applyPresentation((key) => (form.has(key) ? form.get(key) : undefined));
    if (videoPosterReplaced) {
      // A replacement thumbnail is already framed for the video, so the old
      // thumbnail's crop must not carry over.
      imageCrop = '';
      coverCrop = '';
      coverMediaId = null;
      imageCropSet = true;
    }
    if (String(form.get('musicPresent')) === 'true') {
      musicTouched = true;
      musicMeta = musicMetaFromForm(form);
      musicAudioFile = form.get('musicAudio');
      musicCoverFile = form.get('musicCover');
      if (musicAudioFile && typeof musicAudioFile === 'string') musicAudioFile = null;
      if (musicCoverFile && typeof musicCoverFile === 'string') musicCoverFile = null;
    } else if (String(form.get('musicPresent')) === 'remove') {
      musicTouched = true;
      musicMeta = null;
    }
  } else {
    const body = await readJson(request);
    if (body.caption !== undefined) caption = clampText(body.caption, row.image ? 500 : 280);
    if (body.previewDisabled !== undefined) previewDisabled = !!body.previewDisabled;
    if (body.article !== undefined) {
      if (body.article && typeof body.article === 'object') {
        articleTitle = clampText(body.article.title, MAX_ARTICLE_TITLE);
        articleBody = normalizeArticleBody(body.article.body ?? body.article.content);
      } else {
        // Sending an explicit null clears the article, leaving a plain note.
        articleTitle = '';
        articleBody = '';
      }
    }
    await applyPresentation((key) => (key in body ? body[key] : undefined));
    if (body.music !== undefined) {
      musicTouched = true;
      musicMeta = normalizeMusicMeta(body.music);
    }
  }

  if (quoteTouched && quotedPostId !== null) await validateQuotedPost(env, user.id, quotedPostId);
  const hasMusic = musicTouched
    ? !!musicMeta
    : !!(await env.DB.prepare('SELECT 1 AS x FROM post_music WHERE post_id = ?').bind(id).first());
  const hasQuote = quoteTouched
    ? quotedPostId !== null
    : !!(await env.DB.prepare('SELECT 1 AS x FROM post_quotes WHERE post_id = ?').bind(id).first());
  const hasVideo = isVideoPost;
  if (!image && !caption && !articleBody && !hasMusic && !hasQuote && !hasVideo) throw new HttpError(400, 'A note cannot be empty.');

  const mediaRows = await env.DB.prepare('SELECT id, image FROM post_media WHERE post_id = ? ORDER BY position ASC, id ASC')
    .bind(id)
    .all();
  const media = mediaRows.results || [];
  if (replaced && media.length > 1) {
    await removeUpload(env, replaced);
    throw new HttpError(400, 'Carousel photos cannot be replaced one at a time.');
  }

  // Reordering only rewrites slide positions; post ids, timestamps and every
  // like/comment stay attached to the same post.
  if (mediaOrder && media.length && mediaOrder.length === media.length) {
    const known = new Set(media.map((item) => Number(item.id)));
    if (mediaOrder.every((value) => known.has(value))) {
      await env.DB.batch(mediaOrder.map((mediaId, index) => env.DB.prepare(
        'UPDATE post_media SET position = ? WHERE id = ? AND post_id = ?',
      ).bind(index, mediaId, id)));
    }
  }

  if (coverMediaId !== null && !media.some((item) => Number(item.id) === Number(coverMediaId))) {
    coverMediaId = null;
  }

  if (mediaCrops && media.length) {
    const known = new Set(media.map((item) => Number(item.id)));
    const updates = mediaCrops
      .filter((entry) => known.has(entry.id))
      .map((entry) => env.DB.prepare('UPDATE post_media SET crop = ? WHERE id = ? AND post_id = ?')
        .bind(entry.crop, entry.id, id));
    if (updates.length) await env.DB.batch(updates);
  }

  // The single-photo editor sends posts.image_crop only. Mirror it onto the
  // lone slide so the square grid preview (which reads the chosen slide's
  // crop) stays in sync with the full post.
  if (imageCropSet && media.length === 1 && !(mediaCrops && mediaCrops.length)) {
    await env.DB.prepare('UPDATE post_media SET crop = ? WHERE id = ? AND post_id = ?')
      .bind(imageCrop, media[0].id, id)
      .run();
  }

  const captionChanged = caption !== (row.caption || '');
  await env.DB.prepare('UPDATE posts SET image = ?, width = ?, height = ?, image_crop = ?, cover_media_id = ?, cover_crop = ?, caption = ?, article_title = ?, article_body = ?, preview_disabled = ?, weather = ?, edited_at = ? WHERE id = ?')
    .bind(image, width, height, imageCrop, coverMediaId, coverCrop, caption, articleTitle, articleBody, previewDisabled ? 1 : 0, weather, Date.now(), id)
    .run();
  // Only a real caption change advances the recorded count; a legacy NULL base
  // becomes 1 (the first tracked edit) rather than a fabricated zero.
  if (captionChanged) {
    await env.DB.prepare('UPDATE posts SET edit_count = COALESCE(edit_count, 0) + 1 WHERE id = ?').bind(id).run();
  }
  await syncMentions(env, 'post_mentions', 'post_id', id, caption, user.id, { postId: id });
  await syncPostHashtags(env, id, caption);

  if (replaced) {
    // Keep the ordered slide table in step with the legacy cover column.
    const oldKeys = new Set([row.image, ...media.map((item) => item.image)].filter(Boolean));
    await env.DB.prepare('DELETE FROM post_media WHERE post_id = ?').bind(id).run();
    await env.DB.prepare(
      'INSERT INTO post_media (post_id, image, width, height, crop, position, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    )
      .bind(id, replaced, width, height, imageCrop, Date.now())
      .run();
    await env.DB.prepare('UPDATE posts SET cover_media_id = NULL WHERE id = ?').bind(id).run();
    await cleanupUploads(env, [...oldKeys]);
  }

  if (metaTouched) {
    await savePostSpoiler(env, id, spoiler, spoilerLabel, spoilerText);
    await savePostContext(env, id, contextStory, contextPlace, contextMemoryAt, contextSongId);
  }
  if (quoteTouched) {
    await env.DB.prepare('DELETE FROM post_quotes WHERE post_id = ?').bind(id).run();
    if (quotedPostId !== null) {
      await env.DB.prepare('INSERT INTO post_quotes (post_id, quoted_post_id, created_at) VALUES (?, ?, ?)')
        .bind(id, quotedPostId, Date.now()).run();
    }
  }
  if (locationTouched) await savePostLocation(env, id, location);
  if (mediaSpoilerList) {
    await env.DB.prepare('DELETE FROM post_media_spoilers WHERE media_id IN (SELECT id FROM post_media WHERE post_id = ?)')
      .bind(id)
      .run();
    const current = await env.DB.prepare('SELECT id FROM post_media WHERE post_id = ?').bind(id).all();
    const known = new Set((current.results || []).map((item) => Number(item.id)));
    const statements = mediaSpoilerList
      .map((value) => Number(value))
      .filter((mediaId) => Number.isInteger(mediaId) && known.has(mediaId))
      .map((mediaId) => env.DB.prepare('INSERT OR IGNORE INTO post_media_spoilers (media_id) VALUES (?)').bind(mediaId));
    if (statements.length) await env.DB.batch(statements);
  }

  if (musicTouched) {
    // Resolve first (this uploads any new bytes), so a failure leaves the
    // existing track untouched. Then swap the row and clean up any upload keys
    // the old track held that nothing else references.
    const existingMusic = await env.DB.prepare('SELECT * FROM post_music WHERE post_id = ?').bind(id).first();
    const resolved = musicMeta
      ? await resolvePostMusic(env, user.id, musicMeta, musicAudioFile, musicCoverFile, !image, existingMusic)
      : null;
    const oldKeys = await removePostMusicRow(env, id);
    if (resolved) await savePostMusic(env, id, resolved.record);
    await cleanupUploads(env, oldKeys);
  }

  const updated = await env.DB.prepare(`${POST_SELECT} WHERE p.id = ?`).bind(user.id, user.id, id).first();
  return json(200, { post: postView(updated, null, user.id) });
}

async function toggleLike(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  const existing = await env.DB.prepare('SELECT 1 AS x FROM likes WHERE post_id = ? AND user_id = ?')
    .bind(id, user.id)
    .first();
  if (existing) {
    await env.DB.prepare('DELETE FROM likes WHERE post_id = ? AND user_id = ?').bind(id, user.id).run();
    await env.DB.prepare(`DELETE FROM notifications WHERE type = 'like' AND actor_id = ? AND post_id = ?`)
      .bind(user.id, id)
      .run();
  } else {
    await env.DB.prepare('INSERT INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)')
      .bind(id, user.id, Date.now())
      .run();
    await env.DB.prepare(`DELETE FROM notifications WHERE type = 'like' AND actor_id = ? AND post_id = ?`)
      .bind(user.id, id)
      .run();
    await notify(env, post.user_id, user.id, 'like', { postId: id });
  }
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?').bind(id).first();
  return json(200, { liked: !existing, likeCount: Number(count.n) });
}

/* ------------------------------------------------------------------ */
/* Post insights (owner only)                                          */
/* ------------------------------------------------------------------ */

/** Record that the signed-in viewer saw a post. The author's own views are
 *  never counted, and a viewer's count grows at most once per 24 hours. One
 *  bounded row per (post, viewer) means stray requests cannot inflate it. */
async function recordPostView(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  if (post.user_id === user.id) return json(200, { counted: false, own: true });
  const stamp = Date.now();
  const existing = await env.DB.prepare('SELECT view_count, last_viewed_at FROM post_views WHERE post_id = ? AND user_id = ?')
    .bind(id, user.id)
    .first();
  if (!existing) {
    await env.DB.prepare(
      `INSERT INTO post_views (post_id, user_id, view_count, first_viewed_at, last_viewed_at)
       VALUES (?, ?, 1, ?, ?)`,
    ).bind(id, user.id, stamp, stamp).run();
    return json(200, { counted: true });
  }
  if (stamp - Number(existing.last_viewed_at) >= VIEW_WINDOW_MS) {
    await env.DB.prepare('UPDATE post_views SET view_count = view_count + 1, last_viewed_at = ? WHERE post_id = ? AND user_id = ?')
      .bind(stamp, id, user.id)
      .run();
    return json(200, { counted: true });
  }
  // Still inside the window: no write at all, so repeated opens and automated
  // requests cost nothing and cannot inflate the counter.
  return json(200, { counted: false });
}

/** Aggregate insights for one of the viewer's own posts. Owner-only, and it
 *  only ever returns counts — never a list of who viewed. */
async function getPostInsights(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  if (post.user_id !== user.id) throw new HttpError(403, 'You can only see insights for your own posts.');
  const views = await env.DB.prepare('SELECT COALESCE(SUM(view_count), 0) AS n, COUNT(*) AS viewers FROM post_views WHERE post_id = ?').bind(id).first();
  const likes = await env.DB.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?').bind(id).first();
  const comments = await env.DB.prepare('SELECT COUNT(*) AS n FROM comments WHERE post_id = ?').bind(id).first();
  const reposts = await env.DB.prepare('SELECT COUNT(*) AS n FROM reposts WHERE post_id = ?').bind(id).first();
  return json(200, {
    insights: {
      postId: id,
      views: Number(views.n) || 0,
      viewers: Number(views.viewers) || 0,
      likes: Number(likes.n) || 0,
      comments: Number(comments.n) || 0,
      reposts: Number(reposts.n) || 0,
    },
  });
}

/* ------------------------------------------------------------------ */
/* Who liked a post                                                    */
/* ------------------------------------------------------------------ */

const LIKES_PAGE_SIZE = 30;
const MAX_LIKES_PAGE_SIZE = 60;

/** A cursor is `createdAt.userId`, the exact keyset of the last row already
 *  sent, so paging never repeats or skips a person. */
function parseLikesCursor(raw) {
  const match = /^(\d+)\.(\d+)$/.exec(String(raw || ''));
  if (!match) return null;
  return { at: Number(match[1]), id: Number(match[2]) };
}

/** One person who liked or reposted a post. Only the public identity the rest of the
 *  app already shows; never a private field or an internal row. A deleted
 *  account is still listed but marked, so the client renders it safely. */
function personView(row, viewerId = null) {
  return {
    id: row.user_id,
    username: row.username,
    displayName: row.deleted_at ? '' : row.display_name || row.username,
    avatar: row.deleted_at ? null : mediaUrl(row.avatar),
    avatarCrop: row.deleted_at ? null : cropValue(row.avatar_crop),
    isCreator: creatorDisplay(row.is_creator, row.creator_hidden, viewerId, row.user_id).isCreator,
    flowerBadge: flowerBadgeFromRow(row),
    deleted: !!row.deleted_at,
  };
}

function likeUserView(row, viewerId = null) {
  return { ...personView(row, viewerId), likedAt: Number(row.created_at) || null };
}

/** Newest-first, cursor-paginated list of the people who liked a post. */
async function listPostLikes(_request, env, { user, params, url }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  const requested = Number(url.searchParams.get('limit'));
  const limit = Number.isInteger(requested) && requested > 0
    ? Math.min(requested, MAX_LIKES_PAGE_SIZE) : LIKES_PAGE_SIZE;
  const totalRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?').bind(id).first();
  const cursor = parseLikesCursor(url.searchParams.get('cursor'));
  const where = cursor
    ? 'l.post_id = ? AND (l.created_at < ? OR (l.created_at = ? AND l.user_id < ?))'
    : 'l.post_id = ?';
  const args = cursor ? [id, cursor.at, cursor.at, cursor.id] : [id];
  const likedRows = await env.DB.prepare(
    `SELECT l.user_id, l.created_at, u.username, u.display_name, u.avatar, u.avatar_crop,
            u.is_creator, u.deleted_at, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden
       FROM likes l JOIN users u ON u.id = l.user_id
      WHERE ${where}
      ORDER BY l.created_at DESC, l.user_id DESC
      LIMIT ?`,
  ).bind(...args, limit + 1).all();
  const rows = likedRows.results || [];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const viewer = await env.DB.prepare('SELECT 1 AS x FROM likes WHERE post_id = ? AND user_id = ?').bind(id, user.id).first();
  return json(200, {
    users: page.map((row) => likeUserView(row, user.id)),
    total: Number(totalRow.n) || 0,
    viewerLiked: !!viewer,
    nextCursor: hasMore && last ? `${Number(last.created_at) || 0}.${last.user_id}` : null,
  });
}

/** The reaction types comments accept. Mirrors the Direct-message set. */
const REACTION_IDS = new Set(['heart', 'star', 'sparkle', 'thumbsUp']);

function commentReactionCounts(value) {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function commentView(row, viewerId = null) {
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id || null,
    // A top-level comment is its own thread root; replies point at the root.
    rootId: row.root_id || row.id,
    body: row.body,
    createdAt: row.created_at,
    likeCount: Number(row.like_count) || 0,
    liked: !!row.liked,
    myReaction: row.my_reaction || null,
    reactionCounts: commentReactionCounts(row.reaction_counts),
    pinned: !!Number(row.pinned || 0),
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      avatar: row.deleted_at ? null : mediaUrl(row.avatar),
      avatarCrop: row.deleted_at ? null : cropValue(row.avatar_crop),
      isCreator: creatorDisplay(row.is_creator, row.creator_hidden, viewerId, row.user_id).isCreator,
      flowerBadge: flowerBadgeFromRow(row),
      deleted: !!row.deleted_at,
    },
  };
}

const COMMENT_SELECT = `
  SELECT c.*, u.username, u.display_name, u.avatar, u.avatar_crop, u.is_creator, u.deleted_at,
    ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden,
    (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id = c.id) AS like_count,
    EXISTS(SELECT 1 FROM comment_likes cl2 WHERE cl2.comment_id = c.id AND cl2.user_id = ?) AS liked,
    (SELECT cl3.reaction FROM comment_likes cl3 WHERE cl3.comment_id = c.id AND cl3.user_id = ?) AS my_reaction,
    (SELECT json_group_object(reaction, n) FROM (
        SELECT reaction, COUNT(*) AS n FROM comment_likes WHERE comment_id = c.id GROUP BY reaction
     )) AS reaction_counts,
    EXISTS(SELECT 1 FROM pinned_comments pc WHERE pc.comment_id = c.id) AS pinned
  FROM comments c JOIN users u ON u.id = c.user_id
`;

async function listComments(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const path = await env.DB.prepare('SELECT id FROM posts WHERE id = ?').bind(id).first();
  if (!path || await postIsRemoved(env, id)) return json(200, { comments: [] });
  const rows = await env.DB.prepare(
    `${COMMENT_SELECT} WHERE c.post_id = ? ORDER BY c.id ASC`,
  )
    .bind(user ? user.id : 0, user ? user.id : 0, id)
    .all();
  return json(200, {
    comments: (rows.results || []).map((row) => commentView(row, user ? user.id : null)),
  });
}

async function addComment(request, env, { user, params, context }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id, user_id, comments_enabled FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  if (post.comments_enabled !== undefined && post.comments_enabled !== null && !Number(post.comments_enabled)) {
    throw new HttpError(403, 'Comments are disabled for this post.');
  }
  const body = await readJson(request);
  const text = clampText(body.body, 500);
  if (!text) throw new HttpError(400, 'A comment cannot be empty.');

  let parentId = null;
  let rootId = null;
  const requestedParent = toStringId(body.parentId);
  if (requestedParent) {
    const parent = await env.DB.prepare('SELECT id, user_id, post_id, root_id FROM comments WHERE id = ?')
      .bind(requestedParent)
      .first();
    if (!parent || parent.post_id !== id) throw new HttpError(404, 'That comment is gone.');
    parentId = parent.id;
    rootId = parent.root_id || parent.id;
  }

  const result = await env.DB.prepare(
    'INSERT INTO comments (post_id, user_id, parent_id, root_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(id, user.id, parentId, rootId, text, Date.now())
    .run();
  const commentId = result.meta.last_row_id;
  await syncMentions(env, 'comment_mentions', 'comment_id', commentId, text, user.id, { postId: id, commentId });

  const parent = parentId
    ? await env.DB.prepare('SELECT user_id FROM comments WHERE id = ?').bind(parentId).first()
    : null;
  const origin = requestOriginOf(request);
  await notify(env, post.user_id, user.id, parentId ? 'reply' : 'comment', {
    postId: id, commentId, body: text, origin, context,
  });
  // A reply also lets the person being answered know, without double-notifying
  // the post owner when they are the same person.
  if (parent && parent.user_id !== post.user_id) {
    await notify(env, parent.user_id, user.id, 'reply', {
      postId: id, commentId, body: text, origin, context,
    });
  }

  const row = await env.DB.prepare(`${COMMENT_SELECT} WHERE c.id = ?`)
    .bind(user.id, user.id, commentId)
    .first();
  return json(201, { comment: commentView(row, user.id) });
}

/** Live totals for one comment: count, the viewer's own reaction and the
 *  per-type breakdown. One query, no per-user scan. */
async function commentReactionSummary(env, commentId, viewerId) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n,
      (SELECT reaction FROM comment_likes WHERE comment_id = ? AND user_id = ?) AS mine,
      (SELECT json_group_object(reaction, c) FROM (
         SELECT reaction, COUNT(*) AS c FROM comment_likes WHERE comment_id = ? GROUP BY reaction
      )) AS counts
     FROM comment_likes WHERE comment_id = ?`,
  )
    .bind(commentId, viewerId, commentId, commentId)
    .first();
  return {
    likeCount: Number(row.n) || 0,
    myReaction: row.mine || null,
    reactionCounts: commentReactionCounts(row.counts),
  };
}

/** Add, change or remove the viewer's reaction to a comment. One row per user
 *  per comment; the reaction replaces the previous one. Notifies the comment
 *  author once per change (never for a self-reaction or a repeat). */
async function toggleCommentLike(request, env, { user, params }) {
  const id = toStringId(params.id);
  const comment = await env.DB.prepare('SELECT id, user_id, post_id FROM comments WHERE id = ?').bind(id).first();
  if (!comment || await postIsRemoved(env, comment.post_id)) throw new HttpError(404, 'That comment is gone.');

  // The client sends the state it wants, so retrying a request is harmless.
  let desired = null;
  let reaction = null;
  if ((request.headers.get('content-type') || '').includes('application/json')) {
    const body = await readJson(request);
    if (typeof body.liked === 'boolean') desired = body.liked;
    if (typeof body.reaction === 'string' && REACTION_IDS.has(body.reaction)) reaction = body.reaction;
  }
  const existing = await env.DB.prepare('SELECT reaction FROM comment_likes WHERE comment_id = ? AND user_id = ?')
    .bind(id, user.id)
    .first();
  const liked = desired === null ? !existing : desired;

  if (liked) {
    const next = reaction || (existing && existing.reaction) || 'heart';
    if (!existing || existing.reaction !== next) {
      await env.DB.prepare(
        `INSERT INTO comment_likes (comment_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(comment_id, user_id) DO UPDATE SET reaction = excluded.reaction, created_at = excluded.created_at`,
      )
        .bind(id, user.id, next, Date.now())
        .run();
      await env.DB.prepare(`DELETE FROM notifications WHERE type = 'comment_like' AND actor_id = ? AND comment_id = ?`)
        .bind(user.id, id)
        .run();
      await notify(env, comment.user_id, user.id, 'comment_like', { postId: comment.post_id, commentId: id });
    }
  } else if (existing) {
    await env.DB.prepare('DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?')
      .bind(id, user.id)
      .run();
    await env.DB.prepare(`DELETE FROM notifications WHERE type = 'comment_like' AND actor_id = ? AND comment_id = ?`)
      .bind(user.id, id)
      .run();
  }

  const summary = await commentReactionSummary(env, id, user.id);
  return json(200, { liked, ...summary });
}

/** Newest-first, cursor-paginated list of the people who reacted to a comment. */
async function listCommentReactions(_request, env, { params, url }) {
  const id = toStringId(params.id);
  const comment = await env.DB.prepare('SELECT id, post_id FROM comments WHERE id = ?').bind(id).first();
  if (!comment || await postIsRemoved(env, comment.post_id)) throw new HttpError(404, 'That comment is gone.');
  const requested = Number(url.searchParams.get('limit'));
  const limit = Number.isInteger(requested) && requested > 0
    ? Math.min(requested, MAX_LIKES_PAGE_SIZE) : LIKES_PAGE_SIZE;
  const totalRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM comment_likes WHERE comment_id = ?').bind(id).first();
  const cursor = parseLikesCursor(url.searchParams.get('cursor'));
  const where = cursor
    ? 'cl.comment_id = ? AND (cl.created_at < ? OR (cl.created_at = ? AND cl.user_id < ?))'
    : 'cl.comment_id = ?';
  const args = cursor ? [id, cursor.at, cursor.at, cursor.id] : [id];
  const result = await env.DB.prepare(
    `SELECT cl.user_id, cl.reaction, cl.created_at, u.username, u.display_name, u.avatar, u.avatar_crop,
            u.is_creator, u.deleted_at, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden
       FROM comment_likes cl JOIN users u ON u.id = cl.user_id
      WHERE ${where}
      ORDER BY cl.created_at DESC, cl.user_id DESC
      LIMIT ?`,
  ).bind(...args, limit + 1).all();
  const rows = result.results || [];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return json(200, {
    users: page.map((row) => ({ ...likeUserView(row, user.id), reaction: row.reaction || 'heart' })),
    total: Number(totalRow.n) || 0,
    nextCursor: hasMore && last ? `${Number(last.created_at) || 0}.${last.user_id}` : null,
  });
}

/** Pin or unpin one comment on a post. Only the post owner may do this; a
 *  collaborator is not the owner and is refused. At most MAX_PINNED_COMMENTS
 *  are kept per post, and the row points at the existing comment (never a copy). */
async function setCommentPin(request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare(
    'SELECT c.id, c.post_id, p.user_id AS post_owner FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?',
  ).bind(id).first();
  if (!row || await postIsRemoved(env, row.post_id)) throw new HttpError(404, 'That comment is gone.');
  if (row.post_owner !== user.id) throw new HttpError(403, 'Only the post owner can pin comments.');

  let desired = true;
  if ((request.headers.get('content-type') || '').includes('application/json')) {
    const body = await readJson(request);
    if (typeof body.pinned === 'boolean') desired = body.pinned;
  }

  const already = await env.DB.prepare('SELECT 1 AS x FROM pinned_comments WHERE post_id = ? AND comment_id = ?')
    .bind(row.post_id, id)
    .first();
  if (desired && !already) {
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM pinned_comments WHERE post_id = ?')
      .bind(row.post_id)
      .first();
    if (Number(count.n) >= MAX_PINNED_COMMENTS) {
      throw new HttpError(400, `You can pin at most ${MAX_PINNED_COMMENTS} comments.`);
    }
    await env.DB.prepare(
      'INSERT INTO pinned_comments (post_id, comment_id, pinned_by, created_at) VALUES (?, ?, ?, ?)',
    ).bind(row.post_id, id, user.id, Date.now()).run();
  } else if (!desired && already) {
    await env.DB.prepare('DELETE FROM pinned_comments WHERE post_id = ? AND comment_id = ?').bind(row.post_id, id).run();
  }

  const pinnedRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM pinned_comments WHERE post_id = ?')
    .bind(row.post_id)
    .first();
  return json(200, { id, pinned: desired, pinnedCount: Number(pinnedRow.n) || 0 });
}

async function deleteComment(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare(
    'SELECT c.*, p.user_id AS post_owner FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?',
  )
    .bind(id)
    .first();
  if (!row || await postIsRemoved(env, row.post_id)) throw new HttpError(404, 'That comment is gone.');
  if (row.user_id !== user.id && row.post_owner !== user.id) {
    throw new HttpError(403, 'You cannot remove that comment.');
  }

  // Collect the whole subtree explicitly: D1 databases have foreign keys on,
  // and this also covers older rows created before that was true.
  const all = await env.DB.prepare('SELECT id, parent_id FROM comments WHERE post_id = ?').bind(row.post_id).all();
  const children = new Map();
  for (const item of all.results || []) {
    if (!item.parent_id) continue;
    if (!children.has(item.parent_id)) children.set(item.parent_id, []);
    children.get(item.parent_id).push(item.id);
  }
  const doomed = [];
  const stack = [id];
  while (stack.length) {
    const current = stack.pop();
    if (doomed.includes(current)) continue;
    doomed.push(current);
    for (const child of children.get(current) || []) stack.push(child);
  }
  const marks = doomed.map(() => '?').join(', ');
  await env.DB.prepare(`DELETE FROM comment_likes WHERE comment_id IN (${marks})`).bind(...doomed).run();
  await env.DB.prepare(`DELETE FROM pinned_comments WHERE comment_id IN (${marks})`).bind(...doomed).run();
  await env.DB.prepare(`DELETE FROM notifications WHERE comment_id IN (${marks})`).bind(...doomed).run();
  await env.DB.prepare(`DELETE FROM comments WHERE id IN (${marks})`).bind(...doomed).run();
  return json(200, { ok: true, deleted: doomed });
}

async function setPostComments(request, env, { user, params }) {
  const id = toStringId(params.id);
  const post = await env.DB.prepare('SELECT id, user_id, comments_enabled FROM posts WHERE id = ?').bind(id).first();
  if (!post || await postIsRemoved(env, id)) throw new HttpError(404, 'That post is gone.');
  if (post.user_id !== user.id) throw new HttpError(403, 'Only the post owner can change this.');
  const body = await readJson(request);
  const enabled = typeof body.enabled === 'boolean' ? body.enabled : !Number(post.comments_enabled);
  await env.DB.prepare('UPDATE posts SET comments_enabled = ? WHERE id = ?').bind(enabled ? 1 : 0, id).run();
  return json(200, { commentsEnabled: enabled });
}

async function conversationsPayload(env, user) {
  const rows = await env.DB.prepare(`${CONV_SELECT} WHERE c.user_a = ? OR c.user_b = ? ORDER BY c.last_message_at DESC`)
    .bind(...convParams(user.id), user.id, user.id)
    .all();
  const savedRows = await env.DB.prepare(`${SAVED_CONV_SELECT} WHERE s.owner_id = ? ORDER BY s.last_message_at DESC`)
    .bind(user.id)
    .all();
  const pinnedRows = await env.DB.prepare('SELECT conversation_id FROM conversation_pins WHERE user_id = ?')
    .bind(user.id)
    .all();
  const pinned = new Set((pinnedRows.results || []).map((row) => Number(row.conversation_id)));
  const liveConversations = await Promise.all((rows.results || []).map(async (r) => {
    const presence = r.deleted_at ? { online: null, lastActiveAt: null } : await presenceViewFor(env, r.other_id, user.id);
    return { ...conversationView(r, user.id, presence), pinned: pinned.has(Number(r.id)) };
  }));
  const conversations = [
    ...liveConversations,
    ...(savedRows.results || []).map((r) => ({ ...savedConversationView(r, user.id), pinned: false })),
  ].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
  });
  return { conversations };
}

async function listConversations(_request, env, { user }) {
  return json(200, await conversationsPayload(env, user));
}

/** Combined poll payload: conversations, notifications and the daily Window
 *  badge in one request. */
async function syncPayload(_request, env, { user }) {
  const [conversations, notifications, window] = await Promise.all([
    conversationsPayload(env, user),
    notificationsPayload(env, user, null),
    windowBadgeFor(env, user.id),
  ]);
  return json(200, { ...conversations, ...notifications, window });
}

async function openConversation(request, env, { user }) {
  const body = await readJson(request);
  const username = clampText(body.username, 20);
  const other = await userByName(env, username);
  if (!other || other.deleted_at || other.deactivated_at) throw new HttpError(404, 'No user with that name.');
  if (other.id === user.id) {
    // Opening a chat with yourself resolves to your private Saved Messages.
    const row = await ensureSelfConversation(env, user.id);
    return json(200, { conversation: await conversationById(env, row.id, user.id) });
  }
  const a = Math.min(user.id, other.id);
  const b = Math.max(user.id, other.id);
  let row = await env.DB.prepare('SELECT id FROM conversations WHERE user_a = ? AND user_b = ?').bind(a, b).first();
  if (!row) {
    const created = await env.DB.prepare(
      'INSERT INTO conversations (user_a, user_b, created_at, last_message_at) VALUES (?, ?, ?, ?)',
    )
      .bind(a, b, Date.now(), Date.now())
      .run();
    row = { id: created.meta.last_row_id };
  }
  return json(200, { conversation: await conversationById(env, row.id, user.id) });
}

/** Open the saved-items self-chat, creating it and any legacy backfill first. */
async function openSelfChat(_request, env, { user }) {
  const row = await ensureSelfConversation(env, user.id);
  return json(200, { conversation: await conversationById(env, row.id, user.id) });
}

async function listMessages(_request, env, { user, params, url }) {
  const id = toStringId(params.id);
  let conv = await conversationById(env, id, user.id);
  const archived = !conv;
  if (archived) conv = await savedConversationById(env, id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  // The self-chat pulls in any pre-existing saved items before they are read.
  if (!archived && conv.self) await backfillSavedItems(env, user.id, id);
  const before = toStringId(url.searchParams.get('before'));
  const since = toStringId(url.searchParams.get('since'));
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
  let rows;
  let nextBefore = null;
  const table = archived ? 'saved_messages' : 'messages';
  if (since) {
    rows = await env.DB.prepare(
      `SELECT * FROM ${table} WHERE conversation_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
    )
      .bind(id, since, limit)
      .all();
  } else if (before) {
    rows = await env.DB.prepare(
      `SELECT * FROM ${table} WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT ?`,
    )
      .bind(id, before, limit)
      .all();
    (rows.results || []).reverse();
    nextBefore = rows.results?.length === limit ? rows.results[0].id : null;
  } else {
    rows = await env.DB.prepare(`SELECT * FROM ${table} WHERE conversation_id = ? ORDER BY id DESC LIMIT ?`)
      .bind(id, limit)
      .all();
    (rows.results || []).reverse();
    nextBefore = rows.results?.length === limit ? rows.results[0].id : null;
  }

  // A live conversation is marked read; a saved thread has no one to read for.
  if (!since && !archived) {
    await env.DB.prepare(
      `INSERT INTO reads (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
       ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
    )
      .bind(id, user.id, Date.now())
      .run();
  }

  const messageRows = rows.results || [];
  const ids = messageRows.map((r) => r.id);
  const reactions = archived ? new Map() : await reactionsForMessages(env, ids, user.id);
  const attachments = archived ? await savedAttachmentsForMessages(env, ids) : await attachmentsForMessages(env, ids);
  return json(200, {
    conversation: conv,
    messages: messageRows.map((r) => messageView(
      r,
      user.id,
      reactions.get(r.id) || emptyReactions(),
      attachments.get(r.id) || null,
    )),
    pinned: archived ? [] : await listPinned(env, id),
    nextBefore,
  });
}

async function sendMessage(request, env, { user, params, context }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  // A deactivated account cannot receive new messages. Existing history is kept.
  const otherId = conv.user_a === user.id ? conv.user_b : conv.user_a;
  if (otherId !== user.id) {
    const other = await userRow(env, otherId);
    if (!other || other.deleted_at || other.deactivated_at) throw new HttpError(403, 'This account is not available.');
  }
  const body = await readJson(request);
  const text = clampText(body.body, 2000);
  const attachment = await normalizeAttachment(env, body.attachment);
  if (body.attachment && !attachment) throw new HttpError(400, 'That attachment is no longer available.');
  const pollInput = normalizePollInput(body.poll);
  const forwardPollId = toStringId(body.forwardPollId);
  let sharePoll = null;
  if (forwardPollId) {
    sharePoll = await pollForViewer(env, forwardPollId, user.id);
    if (!sharePoll) throw new HttpError(404, 'That poll is no longer available.');
  }
  if (!text && !attachment && !pollInput && !sharePoll) throw new HttpError(400, 'A message cannot be empty.');
  const forwardedFrom = clampText(body.forwardedFrom, 60);
  const previewDisabled = !!body.previewDisabled;
  let replyTo = null;
  const replyToId = toStringId(body.replyTo);
  if (replyToId) {
    const target = await env.DB.prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?')
      .bind(replyToId, id)
      .first();
    if (target) replyTo = target.id;
  }
  const created = await env.DB.prepare(
    `INSERT INTO messages (conversation_id, sender_id, body, reply_to_id, forwarded_from, preview_disabled, poll_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, user.id, text, replyTo, forwardedFrom, previewDisabled ? 1 : 0, sharePoll ? Number(sharePoll.id) : null, Date.now())
    .run();
  const messageId = created.meta.last_row_id;
  if (pollInput) {
    const pollId = await storePoll(env, pollInput, { ownerId: user.id, context: 'message', messageId });
    await env.DB.prepare('UPDATE messages SET poll_id = ? WHERE id = ?').bind(pollId, messageId).run();
  }
  if (conv.user_a !== conv.user_b) {
    await syncMentions(env, 'message_mentions', 'message_id', messageId, text, user.id, {
      messageId,
      onlyUserIds: [conv.user_a, conv.user_b],
    });
  }
  let attachmentRow = null;
  if (attachment) {
    await env.DB.prepare(
      `INSERT INTO message_attachments
         (message_id, kind, key, mime, name, size, width, height, duration, thumb, fingerprint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        messageId,
        attachment.kind,
        attachment.key,
        attachment.mime,
        attachment.name,
        attachment.size,
        attachment.width,
        attachment.height,
        attachment.duration,
        null,
        attachment.fingerprint || '',
        Date.now(),
      )
      .run();
    attachmentRow = await env.DB.prepare('SELECT * FROM message_attachments WHERE message_id = ?')
      .bind(messageId)
      .first();
  }
  const row = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(messageId).first();
  await env.DB.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?').bind(row.created_at, id).run();
  await env.DB.prepare(
    `INSERT INTO reads (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
  )
    .bind(id, user.id, Date.now())
    .run();
  // Sending automatically stops the typing indicator.
  await env.DB.prepare('DELETE FROM typing WHERE conversation_id = ? AND user_id = ?').bind(id, user.id).run();

  // Server-triggered Web Push for the recipient. The message is already stored;
  // run delivery after the response via waitUntil when the runtime supports it.
  if (conv.user_a !== conv.user_b) {
    const recipientId = conv.user_a === user.id ? conv.user_b : conv.user_a;
    const task = pushForMessage(env, recipientId, user, {
      conversationId: id,
      messageId,
      body: text,
      kind: attachment ? attachment.kind : '',
      previewDisabled,
      origin: requestOriginOf(request),
    }).catch(() => {});
    if (context && typeof context.waitUntil === 'function') context.waitUntil(task);
    else await task;
  }

  return json(201, { message: messageView(row, user.id, emptyReactions(), attachmentRow) });
}

/** Store one Direct attachment. The payload is sniffed and capped at 15 MB on
 *  the server, so a spoofed size or MIME from the browser cannot get through. */
async function uploadAttachment(request, env, { user: _user }) {
  const declared = String(request.headers.get('x-file-kind') || '').trim();
  const kind = ATTACHMENT_KINDS.has(declared) ? declared : '';
  if (!kind) throw new HttpError(400, 'Unknown attachment type.');
  let name = '';
  try {
    name = safeFileName(decodeURIComponent(String(request.headers.get('x-file-name') || '')));
  } catch {
    name = safeFileName(String(request.headers.get('x-file-name') || ''));
  }
  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > MAX_ATTACHMENT_BYTES) {
    throw new HttpError(413, 'Attachments must be 15 MB or smaller.');
  }
  const raw = new Uint8Array(await request.arrayBuffer());
  if (!raw.length) throw new HttpError(400, 'The file is empty.');
  if (raw.length > MAX_ATTACHMENT_BYTES) {
    throw new HttpError(413, 'Attachments must be 15 MB or smaller.');
  }
  const sniffed = sniffAttachment(kind, raw, name);
  if (!sniffed) {
    const expected = kind === 'image'
      ? 'JPG, PNG, GIF or WEBP image'
      : kind === 'video' || kind === 'videoNote'
        ? 'MP4, WEBM, OGG or MOV video'
        : 'MP3, M4A, OGG, WAV, WEBM or AAC audio';
    throw new HttpError(400, `Please choose a valid ${expected}.`);
  }
  const key = await saveAttachment(env, raw, sniffed.ext, kind);
  return json(201, {
    key,
    url: `/img/${key}`,
    mime: sniffed.mime,
    size: raw.length,
    name,
    kind,
  });
}

async function markRead(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  await env.DB.prepare(
    `INSERT INTO reads (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
  )
    .bind(id, user.id, Date.now())
    .run();
  return json(200, { ok: true, lastReadAt: Date.now() });
}

/* ------------------------------------------------------------------ */
/* Message reactions / typing / pins / privacy                         */
/* ------------------------------------------------------------------ */

async function reactToMessage(request, env, { user, params }) {
  const id = toStringId(params.id);
  const message = await env.DB.prepare('SELECT id, conversation_id FROM messages WHERE id = ?').bind(id).first();
  if (!message) throw new HttpError(404, 'That message is gone.');
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(message.conversation_id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(403, 'Not part of this conversation.');

  const body = await readJson(request);
  const reaction = body && typeof body.reaction === 'string' ? body.reaction : '';
  if (reaction && !MESSAGE_REACTIONS.includes(reaction)) {
    throw new HttpError(400, 'Unknown reaction.');
  }
  if (reaction) {
    await env.DB.prepare(
      `INSERT INTO message_reactions (message_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET reaction = excluded.reaction`,
    )
      .bind(id, user.id, reaction, Date.now())
      .run();
  } else {
    await env.DB.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?').bind(id, user.id).run();
  }
  const summary = (await reactionsForMessages(env, [id], user.id)).get(id) || emptyReactions();
  return json(200, { messageId: id, reactions: summary });
}

async function setTyping(request, env, { user, params }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const body = await readJson(request);
  const typing = !!(body && body.typing);
  // Respect the user's privacy choice and never store any draft text.
  if (Number(user.typing_indicators) === 0) return json(200, { ok: true, typing: false });
  if (typing) {
    await env.DB.prepare(
      `INSERT INTO typing (conversation_id, user_id, typing_until) VALUES (?, ?, ?)
       ON CONFLICT(conversation_id, user_id) DO UPDATE SET typing_until = excluded.typing_until`,
    )
      .bind(id, user.id, Date.now() + 6000)
      .run();
  } else {
    await env.DB.prepare('DELETE FROM typing WHERE conversation_id = ? AND user_id = ?').bind(id, user.id).run();
  }
  return json(200, { ok: true, typing });
}

async function pinMessage(request, env, { user, params }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const body = await readJson(request);
  const messageId = toStringId(body.messageId);
  const message = messageId
    ? await env.DB.prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?').bind(messageId, id).first()
    : null;
  if (!message) throw new HttpError(404, 'That message is gone.');
  const existing = await env.DB.prepare(
    'SELECT 1 AS x FROM pinned_messages WHERE conversation_id = ? AND message_id = ?',
  )
    .bind(id, messageId)
    .first();
  if (!existing) {
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM pinned_messages WHERE conversation_id = ?')
      .bind(id)
      .first();
    if (Number(count.n) >= MAX_PINNED) throw new HttpError(400, 'You can pin up to 5 messages in a chat.');
    await env.DB.prepare(
      'INSERT INTO pinned_messages (conversation_id, message_id, pinned_by, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind(id, messageId, user.id, Date.now())
      .run();
  }
  return json(200, { pinned: await listPinned(env, id) });
}

async function unpinMessage(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const message = await env.DB.prepare('SELECT id, conversation_id FROM messages WHERE id = ?').bind(id).first();
  if (!message) throw new HttpError(404, 'That message is gone.');
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(message.conversation_id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(403, 'Not part of this conversation.');
  await env.DB.prepare('DELETE FROM pinned_messages WHERE conversation_id = ? AND message_id = ?')
    .bind(message.conversation_id, id)
    .run();
  return json(200, { pinned: await listPinned(env, message.conversation_id) });
}

/* ------------------------------------------------------------------ */
/* Chat pins, search, saved messages, mentions                          */
/* ------------------------------------------------------------------ */

async function pinChat(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  await env.DB.prepare(
    `INSERT INTO conversation_pins (user_id, conversation_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id, conversation_id) DO NOTHING`,
  ).bind(user.id, id, Date.now()).run();
  return json(200, { pinned: true });
}

async function unpinChat(_request, env, { user, params }) {
  const id = toStringId(params.id);
  await env.DB.prepare('DELETE FROM conversation_pins WHERE user_id = ? AND conversation_id = ?')
    .bind(user.id, id)
    .run();
  return json(200, { pinned: false });
}

async function searchMessages(_request, env, { user, params, url }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const q = clampText(url.searchParams.get('q'), 100);
  if (!q) return json(200, { results: [] });
  const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  const rows = await env.DB.prepare(
    `SELECT m.id, m.body, m.created_at, m.sender_id, u.username, u.display_name, u.deleted_at,
            ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden,
            a.kind AS attachment_kind, a.name AS attachment_name
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN message_attachments a ON a.message_id = m.id
      WHERE m.conversation_id = ?
        AND (m.body LIKE ? ESCAPE '\\' OR a.name LIKE ? ESCAPE '\\')
      ORDER BY m.id DESC LIMIT 100`,
  ).bind(id, like, like).all();
  return json(200, {
    results: (rows.results || []).map((row) => ({
      id: row.id,
      body: row.body || '',
      createdAt: row.created_at,
      attachmentKind: row.attachment_kind || null,
      attachmentName: row.attachment_name || '',
      sender: {
        id: row.sender_id,
        username: row.username,
        displayName: row.deleted_at ? '' : row.display_name || row.username,
        flowerBadge: flowerBadgeFromRow(row),
        deleted: !!row.deleted_at,
      },
    })),
  });
}

async function conversationMedia(_request, env, { user, params, url }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const kind = clampText(url.searchParams.get('kind'), 12);
  if (kind === 'link') {
    const rows = await env.DB.prepare(
      `SELECT id, body, created_at FROM messages
        WHERE conversation_id = ? AND (body LIKE '%http://%' OR body LIKE '%https://%')
        ORDER BY id DESC LIMIT 300`,
    ).bind(id).all();
    return json(200, {
      items: (rows.results || []).map((row) => ({ messageId: row.id, body: row.body || '', createdAt: row.created_at, attachment: null })),
    });
  }
  const allowed = new Set(['image', 'video', 'audio', 'voice', 'file']);
  const rows = await env.DB.prepare(
    `SELECT m.id, m.body, m.created_at, a.*
       FROM messages m
       JOIN message_attachments a ON a.message_id = m.id
      WHERE m.conversation_id = ?${allowed.has(kind) ? ' AND a.kind = ?' : ''}
      ORDER BY m.id DESC LIMIT 300`,
  ).bind(...(allowed.has(kind) ? [id, kind] : [id])).all();
  return json(200, {
    items: (rows.results || []).map((row) => ({
      messageId: row.id,
      body: row.body || '',
      createdAt: row.created_at,
      attachment: attachmentView(row),
    })),
  });
}

/* ------------------------------------------------------------------ */
/* Polls (one shared engine for chat messages and feed posts)          */
/* ------------------------------------------------------------------ */

const MAX_POLL_OPTIONS = 10;
const MIN_POLL_OPTIONS = 2;
const MAX_POLL_QUESTION = 500;
const MAX_POLL_OPTION_LENGTH = 200;
const MAX_POLL_DESCRIPTION = 1000;

/** Validate a poll payload from a client. Returns null when there is no poll;
 *  throws a 400 for one that is present but malformed. */
function normalizePollInput(input) {
  if (!input || typeof input !== 'object') return null;
  const question = clampText(input.question, MAX_POLL_QUESTION);
  const options = (Array.isArray(input.options) ? input.options : [])
    .map((value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, MAX_POLL_OPTIONS);
  if (!question) throw new HttpError(400, 'A poll needs a question.');
  if (options.length < MIN_POLL_OPTIONS) throw new HttpError(400, 'A poll needs at least two options.');
  const seen = new Set();
  for (const option of options) {
    if (option.length > MAX_POLL_OPTION_LENGTH) throw new HttpError(400, 'That poll option is too long.');
    const key = option.toLowerCase();
    if (seen.has(key)) throw new HttpError(400, 'Poll options must be different.');
    seen.add(key);
  }
  return {
    question,
    description: clampText(input.description, MAX_POLL_DESCRIPTION),
    options,
    anonymous: input.anonymous === false || input.anonymous === 0 ? 0 : 1,
    multiple: input.multiple ? 1 : 0,
    publicVotes: input.publicVotes ? 1 : 0,
  };
}

/** Store a poll and its options; returns the new poll id. */
async function storePoll(env, input, { ownerId, context, messageId = null, postId = null }) {
  const created = await env.DB.prepare(
    `INSERT INTO polls (owner_id, context, message_id, post_id, question, description,
        anonymous, multiple, public_votes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    ownerId, context, messageId, postId, input.question, input.description,
    input.anonymous, input.multiple, input.publicVotes, Date.now(),
  ).run();
  const pollId = created.meta.last_row_id;
  const statements = input.options.map((text, position) => env.DB
    .prepare('INSERT INTO poll_options (poll_id, position, text) VALUES (?, ?, ?)')
    .bind(pollId, position, text));
  await env.DB.batch(statements);
  return pollId;
}

/** Load a poll the viewer is allowed to see, or null. */
async function pollForViewer(env, pollId, viewerId) {
  const id = Number(pollId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const poll = await env.DB.prepare('SELECT * FROM polls WHERE id = ?').bind(id).first();
  if (!poll) return null;
  if (poll.context === 'message') {
    if (!viewerId) return null;
    const member = await env.DB.prepare(
      `SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE m.poll_id = ? AND (c.user_a = ? OR c.user_b = ?) LIMIT 1`,
    ).bind(id, viewerId, viewerId).first();
    if (!member) return null;
  } else if (poll.post_id) {
    const exists = await env.DB.prepare(`SELECT 1 FROM posts p WHERE p.id = ? AND ${livePostClause('p')}`).bind(poll.post_id).first();
    if (!exists) return null;
  }
  return poll;
}

/** Build poll result views for a set of poll ids, keyed by poll id. */
async function pollViewsFor(env, ids, viewerId) {
  const map = new Map();
  const unique = [...new Set((ids || []).map((value) => Number(value)).filter((id) => Number.isInteger(id) && id > 0))];
  if (!unique.length) return map;
  const marks = unique.map(() => '?').join(',');
  const pollsResult = await env.DB.prepare(`SELECT * FROM polls WHERE id IN (${marks})`).bind(...unique).all();
  const polls = pollsResult.results || [];
  if (!polls.length) return map;
  const optionsResult = await env.DB
    .prepare(`SELECT * FROM poll_options WHERE poll_id IN (${marks}) ORDER BY position ASC, id ASC`)
    .bind(...unique).all();
  const countsResult = await env.DB
    .prepare(`SELECT poll_id, option_id, COUNT(*) AS n FROM poll_votes WHERE poll_id IN (${marks}) GROUP BY poll_id, option_id`)
    .bind(...unique).all();
  const totalsResult = await env.DB
    .prepare(`SELECT poll_id, COUNT(DISTINCT user_id) AS n FROM poll_votes WHERE poll_id IN (${marks}) GROUP BY poll_id`)
    .bind(...unique).all();
  const mineResult = viewerId
    ? await env.DB.prepare(`SELECT poll_id, option_id FROM poll_votes WHERE poll_id IN (${marks}) AND user_id = ?`).bind(...unique, viewerId).all()
    : { results: [] };

  const publicIds = polls.filter((poll) => !Number(poll.anonymous) && Number(poll.public_votes)).map((poll) => Number(poll.id));
  const votersByOption = new Map();
  if (publicIds.length) {
    const pmarks = publicIds.map(() => '?').join(',');
    const votersResult = await env.DB.prepare(
      `SELECT v.poll_id, v.option_id, u.id AS user_id, u.username, u.display_name, u.deleted_at
         FROM poll_votes v JOIN users u ON u.id = v.user_id
        WHERE v.poll_id IN (${pmarks}) ORDER BY v.created_at ASC LIMIT 2000`,
    ).bind(...publicIds).all();
    for (const row of votersResult.results || []) {
      const key = `${row.poll_id}:${row.option_id}`;
      if (!votersByOption.has(key)) votersByOption.set(key, []);
      const list = votersByOption.get(key);
      if (list.length < 50) {
        list.push({
          id: row.user_id,
          username: row.deleted_at ? '' : row.username,
          displayName: row.deleted_at ? '' : row.display_name || row.username,
          deleted: !!row.deleted_at,
        });
      }
    }
  }

  const countMap = new Map((countsResult.results || []).map((row) => [`${row.poll_id}:${row.option_id}`, Number(row.n)]));
  const totalMap = new Map((totalsResult.results || []).map((row) => [Number(row.poll_id), Number(row.n)]));
  const mineMap = new Map();
  for (const row of mineResult.results || []) {
    const pid = Number(row.poll_id);
    if (!mineMap.has(pid)) mineMap.set(pid, new Set());
    mineMap.get(pid).add(Number(row.option_id));
  }
  const optionsByPoll = new Map();
  for (const option of optionsResult.results || []) {
    const pid = Number(option.poll_id);
    if (!optionsByPoll.has(pid)) optionsByPoll.set(pid, []);
    optionsByPoll.get(pid).push(option);
  }

  for (const poll of polls) {
    const pollId = Number(poll.id);
    const totalVotes = totalMap.get(pollId) || 0;
    const mySet = mineMap.get(pollId) || new Set();
    const anonymous = !!Number(poll.anonymous);
    const publicVotes = !anonymous && !!Number(poll.public_votes);
    map.set(pollId, {
      id: pollId,
      context: poll.context,
      messageId: poll.message_id || null,
      postId: poll.post_id || null,
      ownerId: poll.owner_id,
      question: poll.question || '',
      description: poll.description || '',
      anonymous,
      multiple: !!Number(poll.multiple),
      publicVotes,
      closed: poll.closed_at !== null && poll.closed_at !== undefined,
      createdAt: poll.created_at,
      totalVotes,
      myVotes: [...mySet],
      voted: mySet.size > 0,
      options: (optionsByPoll.get(pollId) || []).map((option) => {
        const votes = countMap.get(`${pollId}:${option.id}`) || 0;
        return {
          id: Number(option.id),
          text: option.text || '',
          votes,
          percent: totalVotes ? Math.round((votes / totalVotes) * 100) : 0,
          mine: mySet.has(Number(option.id)),
          ...(publicVotes ? { voters: votersByOption.get(`${pollId}:${option.id}`) || [] } : {}),
        };
      }),
    });
  }
  return map;
}

async function pollView(env, pollId, viewerId) {
  if (!pollId) return null;
  const map = await pollViewsFor(env, [pollId], viewerId);
  return map.get(Number(pollId)) || null;
}

/** Read one poll's results. */
async function getPoll(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const viewerId = user ? user.id : null;
  const poll = await pollForViewer(env, id, viewerId);
  if (!poll) throw new HttpError(404, 'That poll is gone.');
  const view = await pollView(env, id, viewerId);
  if (view) {
    view.canVote = !!user && !view.closed;
    view.isOwner = !!user && poll.owner_id === user.id;
  }
  return json(200, { poll: view });
}

/** Cast or change a vote, atomically and idempotently per option. */
async function votePoll(request, env, { user, params }) {
  const id = toStringId(params.id);
  const poll = await pollForViewer(env, id, user.id);
  if (!poll) throw new HttpError(404, 'That poll is gone.');
  if (poll.closed_at !== null && poll.closed_at !== undefined) {
    throw new HttpError(400, 'This poll is closed.');
  }
  const body = await readJson(request);
  const requested = Array.isArray(body.optionIds)
    ? [...new Set(body.optionIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))]
    : [];
  const validResult = await env.DB.prepare('SELECT id FROM poll_options WHERE poll_id = ?').bind(id).all();
  const valid = new Set((validResult.results || []).map((row) => Number(row.id)));
  if (requested.some((optionId) => !valid.has(optionId))) throw new HttpError(400, 'Unknown poll option.');
  if (!Number(poll.multiple) && requested.length > 1) {
    throw new HttpError(400, 'This poll allows a single answer.');
  }
  const statements = [];
  if (requested.length) {
    const marks = requested.map(() => '?').join(',');
    statements.push(
      env.DB.prepare(`DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ? AND option_id NOT IN (${marks})`)
        .bind(id, user.id, ...requested),
    );
    for (const optionId of requested) {
      statements.push(
        env.DB.prepare('INSERT OR IGNORE INTO poll_votes (poll_id, option_id, user_id, created_at) VALUES (?, ?, ?, ?)')
          .bind(id, optionId, user.id, Date.now()),
      );
    }
  } else {
    statements.push(env.DB.prepare('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?').bind(id, user.id));
  }
  await env.DB.batch(statements);
  return json(200, { poll: await pollView(env, id, user.id) });
}

/** Close a poll (its owner only). Results stay visible; voting ends. */
async function closePoll(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const poll = await env.DB.prepare('SELECT * FROM polls WHERE id = ?').bind(id).first();
  if (!poll) throw new HttpError(404, 'That poll is gone.');
  if (poll.owner_id !== user.id) throw new HttpError(403, 'That is not your poll.');
  if (poll.closed_at === null || poll.closed_at === undefined) {
    await env.DB.prepare('UPDATE polls SET closed_at = ? WHERE id = ?').bind(Date.now(), id).run();
  }
  return json(200, { poll: await pollView(env, id, user.id) });
}

function savedItemView(row, attachment) {
  return {
    id: row.id,
    body: row.body || '',
    forwardedFrom: row.forwarded_from || '',
    originalCreatedAt: row.original_created_at,
    savedAt: row.created_at,
    source: row.source_message_id
      ? {
        messageId: row.source_message_id,
        conversationId: row.source_conversation_id || null,
        senderId: row.source_sender_id || null,
        senderName: row.source_sender_name || '',
      }
      : null,
    attachment: attachmentView(attachment),
  };
}

async function listSaved(_request, env, { user }) {
  const rows = await env.DB.prepare('SELECT * FROM saved_items WHERE owner_id = ? ORDER BY id DESC LIMIT 500')
    .bind(user.id)
    .all();
  const ids = (rows.results || []).map((row) => row.id);
  const attachments = new Map();
  if (ids.length) {
    const marks = ids.map(() => '?').join(',');
    const att = await env.DB.prepare(`SELECT * FROM saved_item_attachments WHERE item_id IN (${marks})`)
      .bind(...ids)
      .all();
    for (const row of att.results || []) attachments.set(row.item_id, row);
  }
  return json(200, {
    items: (rows.results || []).map((row) => savedItemView(row, attachments.get(row.id) || null)),
  });
}

async function saveMessage(request, env, { user }) {
  const body = await readJson(request);
  const messageId = toStringId(body.messageId);
  if (!messageId) throw new HttpError(400, 'Unknown message.');
  const live = await env.DB.prepare(
    `SELECT m.*, u.username, u.display_name FROM messages m
       JOIN users u ON u.id = m.sender_id
       JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = ? AND (c.user_a = ? OR c.user_b = ?)`,
  ).bind(messageId, user.id, user.id).first();
  let source = live;
  let conversationId = live ? live.conversation_id : null;
  if (!source) {
    source = await env.DB.prepare(
      `SELECT sm.*, s.owner_id AS archive_owner FROM saved_messages sm
         JOIN saved_conversations s ON s.id = sm.conversation_id
        WHERE sm.id = ? AND s.owner_id = ?`,
    ).bind(messageId, user.id).first();
    if (source) conversationId = source.conversation_id;
  }
  if (!source) throw new HttpError(404, 'That message is not available to save.');

  const self = await selfConversation(env, user.id);
  const existing = await env.DB.prepare(
    'SELECT id FROM saved_items WHERE owner_id = ? AND source_message_id = ? ORDER BY id DESC LIMIT 1',
  ).bind(user.id, messageId).first();
  if (existing) {
    const row = await env.DB.prepare('SELECT * FROM saved_items WHERE id = ?').bind(existing.id).first();
    const attachment = await env.DB.prepare('SELECT * FROM saved_item_attachments WHERE item_id = ?').bind(existing.id).first();
    const copy = await env.DB.prepare(
      'SELECT * FROM messages WHERE conversation_id = ? AND saved_from_message_id = ? ORDER BY id DESC LIMIT 1',
    ).bind(self.id, messageId).first();
    const copyAttachment = copy
      ? await env.DB.prepare('SELECT * FROM message_attachments WHERE message_id = ?').bind(copy.id).first()
      : null;
    return json(200, {
      item: savedItemView(row, attachment || null),
      message: copy ? messageView(copy, user.id, emptyReactions(), copyAttachment || null) : null,
      duplicate: true,
    });
  }

  const attachment = await env.DB.prepare('SELECT * FROM message_attachments WHERE message_id = ?').bind(messageId).first()
    || await env.DB.prepare('SELECT * FROM saved_message_attachments WHERE message_id = ?').bind(messageId).first()
    || null;
  const senderName = source.display_name || source.username || '';
  const savedAt = Date.now();

  // 1. Put the copy into the private self-chat (the real Saved Messages inbox).
  const copyResult = await env.DB.prepare(
    `INSERT INTO messages
       (conversation_id, sender_id, body, forwarded_from, preview_disabled,
        poll_id, saved_from_message_id, saved_from_conversation_id, created_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`,
  ).bind(
    self.id, user.id, source.body || '', source.forwarded_from || '',
    source.poll_id || null, messageId, conversationId, savedAt,
  ).run();
  const copyId = copyResult.meta.last_row_id;
  if (attachment) {
    await env.DB.prepare(
      `INSERT INTO message_attachments
         (message_id, kind, key, mime, name, size, width, height, duration, thumb, fingerprint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      copyId, attachment.kind, attachment.key, attachment.mime, attachment.name, attachment.size,
      attachment.width, attachment.height, attachment.duration, attachment.thumb, attachment.fingerprint || '', savedAt,
    ).run();
  }
  await touchConversation(env, self.id);

  // 2. Keep the legacy saved_items record so nothing previously saved is lost.
  const result = await env.DB.prepare(
    `INSERT INTO saved_items
       (owner_id, source_message_id, source_conversation_id, source_sender_id, source_sender_name,
        body, forwarded_from, original_created_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    user.id, messageId, conversationId, source.sender_id || null, senderName,
    source.body || '', source.forwarded_from || '', source.created_at || 0, savedAt,
  ).run();
  const itemId = result.meta.last_row_id;
  if (attachment) {
    await env.DB.prepare(
      `INSERT INTO saved_item_attachments
         (item_id, kind, key, mime, name, size, width, height, duration, thumb, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      itemId, attachment.kind, attachment.key, attachment.mime, attachment.name, attachment.size,
      attachment.width, attachment.height, attachment.duration, attachment.thumb, savedAt,
    ).run();
  }
  const row = await env.DB.prepare('SELECT * FROM saved_items WHERE id = ?').bind(itemId).first();
  const attached = await env.DB.prepare('SELECT * FROM saved_item_attachments WHERE item_id = ?').bind(itemId).first();
  const copy = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(copyId).first();
  const copyAttachment = await env.DB.prepare('SELECT * FROM message_attachments WHERE message_id = ?').bind(copyId).first();
  return json(201, {
    item: savedItemView(row, attached || null),
    message: messageView(copy, user.id, emptyReactions(), copyAttachment || null),
  });
}

async function deleteSaved(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT id, source_message_id FROM saved_items WHERE id = ? AND owner_id = ?')
    .bind(id, user.id)
    .first();
  if (!row) throw new HttpError(404, 'That saved item is gone.');
  const attachments = await env.DB.prepare('SELECT key, thumb FROM saved_item_attachments WHERE item_id = ?')
    .bind(id)
    .all();
  await env.DB.prepare('DELETE FROM saved_items WHERE id = ?').bind(id).run();
  if (row.source_message_id) {
    const self = await selfConversation(env, user.id);
    const copiesResult = await env.DB.prepare(
      'SELECT id FROM messages WHERE conversation_id = ? AND saved_from_message_id = ?',
    ).bind(self.id, row.source_message_id).all();
    const copyIds = (copiesResult.results || []).map((entry) => Number(entry.id));
    if (copyIds.length) {
      const marks = copyIds.map(() => '?').join(',');
      const copyKeysResult = await env.DB.prepare(
        `SELECT key, thumb FROM message_attachments WHERE message_id IN (${marks})`,
      ).bind(...copyIds).all();
      const copyKeys = (copyKeysResult.results || []).flatMap((item) => [item.key, item.thumb]);
      await env.DB.prepare(`DELETE FROM messages WHERE id IN (${marks})`).bind(...copyIds).run();
      await cleanupUploads(env, copyKeys);
    }
  }
  await purgeUploads(env, (attachments.results || []).flatMap((item) => [item.key, item.thumb]));
  return json(200, { ok: true });
}

async function resolveMentions(_request, env, { url }) {
  const raw = String(url.searchParams.get('names') || '').toLowerCase();
  const names = [...new Set(raw.split(',').map((name) => name.trim()).filter((name) => /^[a-z0-9_]{3,20}$/.test(name)))].slice(0, 50);
  if (!names.length) return json(200, { users: [] });
  return json(200, { users: await usersByMentionNames(env, names) });
}

/* ------------------------------------------------------------------ */
/* Link previews (SSRF-guarded, cached)                                */
/* ------------------------------------------------------------------ */

const PREVIEW_TTL = 7 * 24 * 60 * 60 * 1000;
const PREVIEW_MAX_BYTES = 200 * 1024;
const PREVIEW_TIMEOUT = 5000;

function isPrivateIpv4(host) {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function safePreviewUrl(raw) {
  let url;
  try { url = new URL(String(raw)); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '80' && url.port !== '443') return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253) return null;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (host === 'metadata.google.internal' || host === 'metadata' || host === 'instance-data') return null;
  if (host.startsWith('[')) {
    const inner = host.slice(1, -1);
    if (inner === '::1' || inner === '::' || /^f[cd]/.test(inner) || /^fe[89ab]/.test(inner)) return null;
  } else if (/^[0-9.]+$/.test(host)) {
    if (isPrivateIpv4(host)) return null;
  } else if (/^0x|^[0-9]+$/.test(host)) {
    return null;
  }
  url.hash = '';
  return url;
}

function htmlDecode(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&nbsp;/gi, ' ');
}
const stripTags = (text) => String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function metaContent(html, patterns) {
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match) {
      const value = stripTags(htmlDecode(match[1] || match[2] || '')).slice(0, 300);
      if (value) return value;
    }
  }
  return '';
}

function parsePreview(html, baseUrl) {
  const absolute = (value) => {
    if (!value) return '';
    try {
      const url = new URL(htmlDecode(value), baseUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      return url.href;
    } catch { return ''; }
  };
  const title = metaContent(html, [
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i,
    /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:title["']/i,
    /<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']*)["']/i,
    /<title[^>]*>([\s\S]*?)<\/title>/i,
  ]);
  const description = metaContent(html, [
    /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i,
    /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:description["']/i,
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i,
    /<meta[^>]+name=["']twitter:description["'][^>]+content=["']([^"']*)["']/i,
  ]);
  const siteName = metaContent(html, [
    /<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']*)["']/i,
    /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:site_name["']/i,
  ]);
  const image = absolute(metaContent(html, [
    /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']*)["']/i,
    /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:image(?::secure_url)?["']/i,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']*)["']/i,
  ]));
  let favicon = absolute(metaContent(html, [
    /<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']*)["']/i,
    /<link[^>]+href=["']([^"']*)["'][^>]+rel=["'][^"']*icon[^"']*["']/i,
  ]));
  if (!favicon) {
    try { favicon = `${new URL(baseUrl).origin}/favicon.ico`; } catch { favicon = ''; }
  }
  return { title, description, siteName, image, favicon };
}

async function readCappedText(response, limit) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    return text.slice(0, limit);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (size < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value.slice(0, limit - size);
    chunks.push(chunk);
    size += chunk.length;
  }
  try { await reader.cancel(); } catch { /* already closed */ }
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder('utf-8').decode(merged);
}

async function fetchPreviewMetadata(startUrl) {
  let current = startUrl;
  for (let hop = 0; hop < 4; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PREVIEW_TIMEOUT);
    let response;
    try {
      response = await fetch(current.href, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'twenty-link-preview (+https://twenty-20.pages.dev)',
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        },
      });
    } finally {
      clearTimeout(timer);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      const next = location ? safePreviewUrl(new URL(location, current).href) : null;
      if (!next) return null;
      current = next;
      continue;
    }
    if (!response.ok) return null;
    const type = (response.headers.get('content-type') || '').toLowerCase();
    if (!type.includes('text/html') && !type.includes('application/xhtml')) return null;
    const html = await readCappedText(response, PREVIEW_MAX_BYTES);
    return { ...parsePreview(html, current.href), finalUrl: current.href };
  }
  return null;
}

async function linkPreview(_request, env, { url }) {
  const target = safePreviewUrl(url.searchParams.get('url'));
  if (!target) throw new HttpError(400, 'That link cannot be previewed.');
  const key = target.href;
  const cached = await env.DB.prepare('SELECT * FROM link_previews WHERE url_key = ?').bind(key).first();
  if (cached && Date.now() - Number(cached.fetched_at) < PREVIEW_TTL) {
    return json(200, {
      url: cached.url,
      ok: !!Number(cached.ok),
      title: cached.title || '',
      description: cached.description || '',
      siteName: cached.site_name || '',
      image: cached.image || '',
      favicon: cached.favicon || '',
    });
  }
  let meta = null;
  try { meta = await fetchPreviewMetadata(target); } catch { meta = null; }
  const record = {
    url: target.href,
    ok: meta ? 1 : 0,
    title: meta ? meta.title : '',
    description: meta ? meta.description : '',
    siteName: meta ? meta.siteName : '',
    image: meta ? meta.image : '',
    favicon: meta ? meta.favicon : '',
  };
  await env.DB.prepare(
    `INSERT INTO link_previews (url_key, url, ok, title, description, site_name, image, favicon, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(url_key) DO UPDATE SET
       url = excluded.url, ok = excluded.ok, title = excluded.title,
       description = excluded.description, site_name = excluded.site_name,
       image = excluded.image, favicon = excluded.favicon, fetched_at = excluded.fetched_at`,
  ).bind(key, record.url, record.ok, record.title, record.description, record.siteName, record.image, record.favicon, Date.now()).run();
  return json(200, { ...record, ok: !!record.ok });
}

/* Cached website icons served from our own origin (no hotlink blocks). */

const ICON_TTL = 30 * 24 * 60 * 60 * 1000;
const ICON_MAX_BYTES = 128 * 1024;

async function readCappedBytes(response, limit) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buffer = new Uint8Array(await response.arrayBuffer());
    return buffer.slice(0, limit);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (size < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value.slice(0, limit - size);
    chunks.push(chunk);
    size += chunk.length;
  }
  try { await reader.cancel(); } catch { /* already closed */ }
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
  return merged;
}

function sniffIconType(buf) {
  const ext = detectImage(buf);
  if (ext && MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
  if (buf && buf.length >= 4 && buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return 'image/x-icon';
  return null;
}

async function fetchIconBytes(startUrl) {
  let current = startUrl;
  for (let hop = 0; hop < 4; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PREVIEW_TIMEOUT);
    let response;
    try {
      response = await fetch(current.href, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'twenty-link-preview (+https://twenty-20.pages.dev)',
          accept: 'image/png,image/jpeg,image/gif,image/webp,image/x-icon,image/vnd.microsoft.icon,*/*;q=0.1',
        },
      });
    } finally {
      clearTimeout(timer);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      const next = location ? safePreviewUrl(new URL(location, current).href) : null;
      if (!next) return null;
      current = next;
      continue;
    }
    if (!response.ok) return null;
    const declared = (response.headers.get('content-type') || '').toLowerCase();
    if (declared && !declared.includes('image/') && !declared.includes('application/octet-stream')) return null;
    const bytes = await readCappedBytes(response, ICON_MAX_BYTES);
    if (!bytes.length || bytes.length > ICON_MAX_BYTES) return null;
    const type = sniffIconType(bytes);
    if (!type) return null;
    return { bytes, type };
  }
  return null;
}

async function linkIcon(_request, env, { url }) {
  const target = safePreviewUrl(url.searchParams.get('url'));
  if (!target) throw new HttpError(400, 'That icon cannot be loaded.');
  const key = target.href;
  const cached = await env.DB.prepare('SELECT * FROM link_icons WHERE url_key = ?').bind(key).first();
  if (cached && Date.now() - Number(cached.fetched_at) < ICON_TTL) {
    return new Response(cached.bytes, {
      status: 200,
      headers: { 'content-type': cached.type, 'cache-control': 'public, max-age=604800', 'x-content-type-options': 'nosniff' },
    });
  }
  let icon = null;
  try { icon = await fetchIconBytes(target); } catch { icon = null; }
  if (!icon) {
    // 204 (not 404): the client image still errors and falls back to the
    // monogram, but the browser logs no "failed to load resource" noise.
    return new Response(null, {
      status: 204,
      headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    });
  }
  await env.DB.prepare(
    `INSERT INTO link_icons (url_key, type, size, bytes, fetched_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(url_key) DO UPDATE SET type = excluded.type, size = excluded.size,
       bytes = excluded.bytes, fetched_at = excluded.fetched_at`,
  ).bind(key, icon.type, icon.bytes.length, icon.bytes.buffer, Date.now()).run();
  return new Response(icon.bytes.buffer, {
    status: 200,
    headers: { 'content-type': icon.type, 'cache-control': 'public, max-age=604800', 'x-content-type-options': 'nosniff' },
  });
}

async function setCreatorBadgeVisibility(request, env, { user }) {
  if (!isCreatorAccount(user)) throw new HttpError(403, 'Only the creator can do that.');
  const body = await readJson(request);
  if (typeof body.hide !== 'boolean') {
    throw new HttpError(400, 'Choose whether to hide the creator badge.', 'CREATOR_BADGE_INVALID');
  }
  const hide = body.hide ? 1 : 0;
  await env.DB.prepare(
    `INSERT INTO user_creator_settings (user_id, hide_creator_badge, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET hide_creator_badge = excluded.hide_creator_badge, updated_at = excluded.updated_at`,
  ).bind(user.id, hide, Date.now()).run();
  const row = await userRow(env, user.id);
  return json(200, {
    ok: true,
    hideCreatorBadge: !!hide,
    user: await selfPublicUser(env, row),
  });
}

async function setPrivacy(request, env, { user }) {
  const body = await readJson(request);
  const readReceipts = typeof body.readReceipts === 'boolean' ? body.readReceipts : Number(user.read_receipts) !== 0;
  const typingIndicators = typeof body.typingIndicators === 'boolean'
    ? body.typingIndicators : Number(user.typing_indicators) !== 0;
  const linkPreviews = typeof body.linkPreviews === 'boolean'
    ? body.linkPreviews : Number(user.link_previews) !== 0;
  const mentionNotifications = typeof body.mentionNotifications === 'boolean'
    ? body.mentionNotifications : Number(user.mention_notifications) !== 0;
  await env.DB.prepare(
    `UPDATE users
        SET read_receipts = ?, typing_indicators = ?, link_previews = ?, mention_notifications = ?
      WHERE id = ?`,
  )
    .bind(
      readReceipts ? 1 : 0,
      typingIndicators ? 1 : 0,
      linkPreviews ? 1 : 0,
      mentionNotifications ? 1 : 0,
      user.id,
    )
    .run();
  if (!typingIndicators) await env.DB.prepare('DELETE FROM typing WHERE user_id = ?').bind(user.id).run();
  // Presence switches live in privacy settings too; an update may carry either
  // or both independent controls, leaving anything omitted untouched.
  if (typeof body.showOnline === 'boolean' || typeof body.showLastActive === 'boolean') {
    await savePresenceSettings(env, user.id, body, await presenceSettingsFor(env, user.id));
  }
  return json(200, {
    user: await selfPublicUser(env, await userRow(env, user.id)),
    presence: await presenceSettingsFor(env, user.id),
  });
}

/** Upload keys referenced by messages about to be deleted. */
async function attachmentKeysForMessages(env, ids) {
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  try {
    const result = await env.DB
      .prepare(`SELECT key, thumb FROM message_attachments WHERE message_id IN (${marks})`)
      .bind(...ids)
      .all();
    return (result.results || []).flatMap((row) => [row.key, row.thumb]);
  } catch {
    return [];
  }
}

/** True when any live or saved record still points at this upload key, so a
 *  forwarded copy keeps working after the original is removed. */
async function uploadReferenced(env, key) {
  if (!key) return true;
  const queries = [
    ['SELECT 1 AS x FROM message_attachments WHERE key = ? OR thumb = ? LIMIT 1', [key, key]],
    ['SELECT 1 AS x FROM saved_message_attachments WHERE key = ? OR thumb = ? LIMIT 1', [key, key]],
    ['SELECT 1 AS x FROM saved_item_attachments WHERE key = ? OR thumb = ? LIMIT 1', [key, key]],
    ['SELECT 1 AS x FROM posts WHERE image = ? LIMIT 1', [key]],
    ['SELECT 1 AS x FROM post_media WHERE image = ? LIMIT 1', [key]],
    ['SELECT 1 AS x FROM post_music WHERE audio = ? OR cover = ? LIMIT 1', [key, key]],
    ['SELECT 1 AS x FROM post_videos WHERE key = ? LIMIT 1', [key]],
    ['SELECT 1 AS x FROM songs WHERE audio = ? OR cover = ? LIMIT 1', [key, key]],
    ['SELECT 1 AS x FROM station_media WHERE media_key = ? OR image_key = ? LIMIT 1', [key, key]],
    ['SELECT 1 AS x FROM users WHERE avatar = ? LIMIT 1', [key]],
    ['SELECT 1 AS x FROM favorite_category_covers WHERE image_key = ? LIMIT 1', [key]],
    ['SELECT 1 AS x FROM favorite_item_covers WHERE image_key = ? LIMIT 1', [key]],
    ['SELECT 1 AS x FROM window_entries WHERE image_key = ? AND deleted_at IS NULL LIMIT 1', [key]],
    // A published roll's frames are owned by the post that reused their keys;
    // once that post is deleted the bytes must be allowed to go too.
    ['SELECT 1 AS x FROM roll_frames f JOIN rolls r ON r.id = f.roll_id WHERE f.image_key = ? AND r.status <> \'published\' LIMIT 1', [key]],
  ];
  for (const [sql, args] of queries) {
    try {
      if (await env.DB.prepare(sql).bind(...args).first()) return true;
    } catch {
      // A table added by a newer migration may not exist yet; absence means it
      // cannot be holding a reference.
    }
  }
  // An in-progress resumable Station upload still owns its pending parts.
  try {
    const pending = await env.DB.prepare(
      "SELECT 1 AS x FROM station_upload_sessions WHERE storage_key = ? AND status = 'uploading' LIMIT 1",
    ).bind(key).first();
    if (pending) return true;
  } catch {
    /* session table not migrated yet */
  }
  return false;
}

/** Delete each upload only when no remaining record still references it, so
 *  a forwarded copy survives deletion of the original. */
async function cleanupUploads(env, keys) {
  for (const key of new Set(keys)) {
    if (!(await uploadReferenced(env, key))) await removeUpload(env, key);
  }
}

/** Of the given keys, the ones no table references any more. */
async function filterUnreferencedUploads(env, keys) {
  const candidates = [...new Set(keys.filter(Boolean))];
  const unreferenced = [];
  const CHUNK = 50;
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const chunk = candidates.slice(i, i + CHUNK);
    const marks = chunk.map(() => '?').join(',');
    const referenced = new Set();
    const queries = [
      `SELECT key AS k FROM message_attachments WHERE key IN (${marks})`,
      `SELECT thumb AS k FROM message_attachments WHERE thumb IN (${marks})`,
      `SELECT key AS k FROM saved_message_attachments WHERE key IN (${marks})`,
      `SELECT thumb AS k FROM saved_message_attachments WHERE thumb IN (${marks})`,
      `SELECT key AS k FROM saved_item_attachments WHERE key IN (${marks})`,
      `SELECT thumb AS k FROM saved_item_attachments WHERE thumb IN (${marks})`,
      `SELECT image AS k FROM posts WHERE image IN (${marks})`,
      `SELECT image AS k FROM post_media WHERE image IN (${marks})`,
      `SELECT audio AS k FROM post_music WHERE audio IN (${marks})`,
      `SELECT cover AS k FROM post_music WHERE cover IN (${marks})`,
      `SELECT key AS k FROM post_videos WHERE key IN (${marks})`,
      `SELECT audio AS k FROM songs WHERE audio IN (${marks})`,
      `SELECT cover AS k FROM songs WHERE cover IN (${marks})`,
      `SELECT media_key AS k FROM station_media WHERE media_key IN (${marks})`,
      `SELECT image_key AS k FROM station_media WHERE image_key IN (${marks})`,
      `SELECT avatar AS k FROM users WHERE avatar IN (${marks})`,
      `SELECT storage_key AS k FROM station_upload_sessions WHERE status = 'uploading' AND storage_key IN (${marks})`,
    ];
    for (const sql of queries) {
      let result;
      try {
        result = await env.DB.prepare(sql).bind(...chunk).all();
      } catch {
        continue;
      }
      for (const row of result.results || []) if (row.k) referenced.add(row.k);
    }
    for (const key of chunk) if (!referenced.has(key)) unreferenced.push(key);
  }
  return unreferenced;
}

/** Remove every unreferenced upload among `keys`, in bounded batches. */
async function purgeUploads(env, keys) {
  const unreferenced = await filterUnreferencedUploads(env, keys);
  const CHUNK = 50;
  for (let i = 0; i < unreferenced.length; i += CHUNK) {
    const chunk = unreferenced.slice(i, i + CHUNK);
    const marks = chunk.map(() => '?').join(',');
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM uploads WHERE key IN (${marks})`).bind(...chunk),
      env.DB.prepare(`DELETE FROM upload_parts WHERE key IN (${marks})`).bind(...chunk),
    ]);
  }
}

async function editMessage(request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'That message is gone.');
  if (row.sender_id !== user.id) throw new HttpError(403, 'That is not your message.');
  const body = await readJson(request);
  const text = clampText(body.body, 2000);
  if (!text) throw new HttpError(400, 'A message cannot be empty.');
  await env.DB.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?')
    .bind(text, Date.now(), id)
    .run();
  const conv = await env.DB.prepare('SELECT user_a, user_b FROM conversations WHERE id = ?')
    .bind(row.conversation_id)
    .first();
  await syncMentions(env, 'message_mentions', 'message_id', id, text, user.id, {
    messageId: id,
    onlyUserIds: conv ? [conv.user_a, conv.user_b] : null,
  });
  const updated = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
  const reactions = (await reactionsForMessages(env, [Number(id)], user.id)).get(Number(id)) || emptyReactions();
  const attachment = await env.DB.prepare('SELECT * FROM message_attachments WHERE message_id = ?')
    .bind(id)
    .first();
  return json(200, { message: messageView(updated, user.id, reactions, attachment || null) });
}

/** Delete polls that no longer have any message reference. */
async function cleanupPollsForMessages(env, messageIds) {
  if (!messageIds.length) return;
  const marks = messageIds.map(() => '?').join(',');
  const found = await env.DB.prepare(
    `SELECT DISTINCT poll_id FROM messages WHERE id IN (${marks}) AND poll_id IS NOT NULL`,
  ).bind(...messageIds).all();
  const pollIds = (found.results || []).map((row) => Number(row.poll_id));
  for (const pollId of pollIds) {
    const stillUsed = await env.DB.prepare('SELECT 1 FROM messages WHERE poll_id = ? LIMIT 1').bind(pollId).first();
    const isPostPoll = await env.DB.prepare('SELECT 1 FROM polls WHERE id = ? AND post_id IS NOT NULL').bind(pollId).first();
    if (!stillUsed && !isPostPoll) await env.DB.prepare('DELETE FROM polls WHERE id = ?').bind(pollId).run();
  }
}

async function deleteMessage(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const row = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'That message is gone.');
  if (row.sender_id !== user.id) throw new HttpError(403, 'That is not your message.');
  const keys = await attachmentKeysForMessages(env, [Number(id)]);
  await env.DB.prepare(`DELETE FROM notifications WHERE type = 'mention' AND message_id = ?`).bind(Number(id)).run();
  await env.DB.prepare('DELETE FROM messages WHERE id = ?').bind(id).run();
  await cleanupPollsForMessages(env, [Number(id)]);
  await cleanupUploads(env, keys);
  await touchConversation(env, row.conversation_id);
  return json(200, { ok: true });
}

async function deleteMessages(request, env, { user }) {
  const body = await readJson(request);
  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.map((value) => Number(value)).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200)
    : [];
  if (!ids.length) throw new HttpError(400, 'Nothing to delete.');
  const marks = ids.map(() => '?').join(',');
  const rows = await env.DB.prepare(`SELECT id, conversation_id, sender_id FROM messages WHERE id IN (${marks})`)
    .bind(...ids)
    .all();
  const mine = (rows.results || []).filter((row) => row.sender_id === user.id);
  if (!mine.length) throw new HttpError(403, 'You can only delete your own messages.');
  const ownIds = mine.map((row) => row.id);
  const keys = await attachmentKeysForMessages(env, ownIds);
  await env.DB.prepare(`DELETE FROM notifications WHERE type = 'mention' AND message_id IN (${ownIds.map(() => '?').join(',')})`)
    .bind(...ownIds)
    .run();
  await env.DB.prepare(`DELETE FROM messages WHERE id IN (${ownIds.map(() => '?').join(',')})`)
    .bind(...ownIds)
    .run();
  await cleanupPollsForMessages(env, ownIds);
  await cleanupUploads(env, keys);
  for (const conversationId of new Set(mine.map((row) => row.conversation_id))) {
    await touchConversation(env, conversationId);
  }
  return json(200, { deleted: ownIds });
}

async function deleteConversation(_request, env, { user, params }) {
  const id = toStringId(params.id);
  const conv = await env.DB.prepare('SELECT id, user_a, user_b FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .bind(id, user.id, user.id)
    .first();
  if (!conv) {
    // An archived thread belongs entirely to its surviving owner.
    const saved = await env.DB.prepare('SELECT id FROM saved_conversations WHERE id = ? AND owner_id = ?')
      .bind(id, user.id)
      .first();
    if (!saved) throw new HttpError(404, 'Conversation not found.');
    let keys = [];
    try {
      const attached = await env.DB.prepare(
        `SELECT a.key, a.thumb FROM saved_message_attachments a
          JOIN saved_messages m ON m.id = a.message_id
         WHERE m.conversation_id = ?`,
      )
        .bind(id)
        .all();
      keys = (attached.results || []).flatMap((row) => [row.key, row.thumb]);
    } catch {
      /* table may not exist on very old databases */
    }
    await env.DB.prepare('DELETE FROM saved_conversations WHERE id = ?').bind(id).run();
    await purgeUploads(env, keys);
    return json(200, { ok: true });
  }
  // Saved Messages is a permanent, private self-chat: deleting it would erase
  // the saved copies and the legacy saved items behind them.
  if (conv.user_a === conv.user_b) {
    throw new HttpError(400, 'Saved Messages cannot be deleted.');
  }
  let keys = [];
  try {
    const attached = await env.DB.prepare(
      `SELECT a.key, a.thumb FROM message_attachments a
       JOIN messages m ON m.id = a.message_id
       WHERE m.conversation_id = ?`,
    )
      .bind(id)
      .all();
    keys = (attached.results || []).flatMap((row) => [row.key, row.thumb]);
  } catch {
    /* table may not exist on very old databases */
  }
  await env.DB.prepare(`DELETE FROM notifications WHERE type = 'mention' AND message_id IN (SELECT id FROM messages WHERE conversation_id = ?)`).bind(id).run();
  const pollFound = await env.DB.prepare('SELECT id FROM messages WHERE conversation_id = ? AND poll_id IS NOT NULL').bind(id).all();
  const pollMessageIds = (pollFound.results || []).map((row) => Number(row.id));
  await env.DB.prepare('DELETE FROM messages WHERE conversation_id = ?').bind(id).run();
  await cleanupPollsForMessages(env, pollMessageIds);
  await purgeUploads(env, keys);
  await env.DB.prepare('DELETE FROM reads WHERE conversation_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM conversations WHERE id = ?').bind(id).run();
  return json(200, { ok: true });
}

/** Keep a conversation's ordering timestamp in step after messages change. */
async function touchConversation(env, conversationId) {
  const last = await env.DB.prepare('SELECT created_at FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1')
    .bind(conversationId)
    .first();
  if (last) {
    await env.DB.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?')
      .bind(last.created_at, conversationId)
      .run();
  }
}

/* ------------------------------------------------------------------ */
/* Profile Station (creator Video Posts loop)                          */
/* ------------------------------------------------------------------ */

/** The single creator account. Authorization always uses the server-side
 *  `is_creator` flag, never a username or client field. */
async function creatorAccount(env) {
  return env.DB.prepare(
    `SELECT u.*, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u WHERE u.is_creator = 1 AND u.deleted_at IS NULL ORDER BY u.id ASC LIMIT 1`,
  ).first();
}

async function stationSettingsFor(env, userId) {
  try {
    return await env.DB.prepare('SELECT * FROM station_settings WHERE user_id = ?').bind(userId).first();
  } catch {
    // Pre-migration database: the Station simply behaves as never configured.
    return null;
  }
}

/** One uploaded Station video or audio track (never a post). */
function stationMediaView(row) {
  const duration = Number(row.duration);
  return {
    id: Number(row.id),
    kind: row.kind === 'audio' ? 'audio' : 'video',
    source: 'media',
    title: row.title || '',
    artist: row.artist || '',
    url: mediaUrl(row.media_key),
    poster: row.image_key ? mediaUrl(row.image_key) : null,
    image: row.image_key ? mediaUrl(row.image_key) : null,
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    width: Number(row.width) || null,
    height: Number(row.height) || null,
    mime: row.media_mime || (row.kind === 'audio' ? 'audio/mpeg' : 'video/mp4'),
    size: Number(row.media_size) || 0,
    createdAt: row.created_at,
  };
}

/** One mixed-playlist item wrapping a creator video post. */
function stationPostItemView(row, position) {
  const video = stationVideoView(row);
  return {
    key: `post:${video.id}`,
    source: 'post',
    kind: 'video',
    id: Number(video.id),
    postId: Number(video.id),
    title: row.caption || '',
    artist: '',
    caption: row.caption || '',
    url: video.url,
    poster: video.poster,
    image: video.poster,
    duration: video.duration,
    width: video.width,
    height: video.height,
    mime: video.mime,
    size: video.size,
    createdAt: video.createdAt,
    position,
  };
}

/** One mixed-playlist item wrapping an uploaded Station media row. */
function stationMediaItemView(row, position) {
  const media = stationMediaView(row);
  return {
    ...media,
    key: `media:${media.id}`,
    mediaId: media.id,
    caption: media.title,
    position,
  };
}

const STATION_PLAYLIST_SQL = `
  SELECT sp.source AS playlist_source, sp.position AS playlist_position,
         p.id AS post_row_id, p.user_id AS post_user_id, p.caption, p.image, p.width, p.height,
         p.created_at AS post_created_at, p.hidden_from_profile,
         EXISTS (SELECT 1 FROM post_removals prm WHERE prm.post_id = p.id AND prm.restored_at IS NULL) AS post_removed,
         pv.key AS video_key, pv.mime AS video_mime, pv.size AS video_size,
         pv.duration AS video_duration, pv.width AS video_width, pv.height AS video_height,
         sm.id AS media_row_id, sm.kind AS media_kind, sm.media_key, sm.media_mime, sm.media_size,
         sm.duration AS media_duration, sm.width AS media_width, sm.height AS media_height,
         sm.image_key, sm.title AS media_title, sm.artist AS media_artist, sm.created_at AS media_created_at
    FROM station_playlist sp
    LEFT JOIN posts p ON sp.source = 'post' AND p.id = sp.post_id
    LEFT JOIN post_videos pv ON pv.post_id = p.id
    LEFT JOIN station_media sm ON sp.source = 'media' AND sm.id = sp.media_id
   WHERE sp.user_id = ?
   ORDER BY sp.position ASC, sp.id ASC`;

/** Returns null when the additive playlist table has not been migrated yet. */
async function stationPlaylistRows(env, userId) {
  try {
    const result = await env.DB.prepare(STATION_PLAYLIST_SQL).bind(userId).all();
    return result.results || [];
  } catch {
    return null;
  }
}

function stationItemsFromRows(rows, ownerId, forViewer) {
  const items = [];
  for (const row of rows) {
    if (row.playlist_source === 'post') {
      if (!row.post_row_id || !row.video_key) continue;
      if (Number(row.post_user_id) !== Number(ownerId)) continue;
      if (Number(row.post_removed || 0)) continue;
      if (forViewer && Number(row.hidden_from_profile || 0)) continue;
      items.push(stationPostItemView({
        id: row.post_row_id,
        caption: row.caption,
        image: row.image,
        width: row.width,
        height: row.height,
        created_at: row.post_created_at,
        video_key: row.video_key,
        video_mime: row.video_mime,
        video_size: row.video_size,
        video_duration: row.video_duration,
        video_width: row.video_width,
        video_height: row.video_height,
      }, items.length));
    } else if (row.playlist_source === 'media') {
      if (!row.media_row_id || !row.media_key) continue;
      items.push(stationMediaItemView({
        id: row.media_row_id,
        kind: row.media_kind,
        title: row.media_title,
        artist: row.media_artist,
        media_key: row.media_key,
        media_mime: row.media_mime,
        media_size: row.media_size,
        duration: row.media_duration,
        width: row.media_width,
        height: row.media_height,
        image_key: row.image_key,
        created_at: row.media_created_at,
      }, items.length));
    }
  }
  return items;
}

async function stationUsedBytes(env, userId) {
  let used = 0;
  try {
    const row = await env.DB.prepare(
      'SELECT COALESCE(SUM(media_size + image_size), 0) AS used FROM station_media WHERE user_id = ?',
    ).bind(userId).first();
    used += Number(row && row.used) || 0;
  } catch {
    /* table may not exist before the additive migration */
  }
  // Active resumable uploads reserve their declared size so concurrent uploads
  // cannot overrun the Station quota. Expired sessions are purged lazily.
  try {
    const reserved = await env.DB.prepare(
      `SELECT COALESCE(SUM(size), 0) AS reserved FROM station_upload_sessions
        WHERE user_id = ? AND status = 'uploading' AND expires_at > ?`,
    ).bind(userId, Date.now()).first();
    used += Number(reserved && reserved.reserved) || 0;
  } catch {
    /* table may not exist before the additive migration */
  }
  return used;
}

async function creatorStationMediaRows(env, userId) {
  try {
    const result = await env.DB.prepare('SELECT * FROM station_media WHERE user_id = ? ORDER BY id DESC')
      .bind(userId).all();
    return result.results || [];
  } catch {
    return [];
  }
}

function stationVideoView(row) {
  const duration = Number(row.video_duration);
  return {
    id: row.id,
    url: mediaUrl(row.video_key),
    poster: row.image ? mediaUrl(row.image) : null,
    caption: row.caption || '',
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    width: Number(row.video_width) || Number(row.width) || null,
    height: Number(row.video_height) || Number(row.height) || null,
    mime: row.video_mime || 'video/mp4',
    size: Number(row.video_size) || 0,
    createdAt: row.created_at,
  };
}

async function creatorStationVideos(env, userId) {
  const result = await env.DB.prepare(
    `SELECT p.id, p.caption, p.image, p.width, p.height, p.created_at, p.hidden_from_profile,
            pv.key AS video_key, pv.mime AS video_mime, pv.size AS video_size,
            pv.duration AS video_duration, pv.width AS video_width, pv.height AS video_height
       FROM posts p
       JOIN post_videos pv ON pv.post_id = p.id
      WHERE p.user_id = ? AND ${livePostClause('p')}
      ORDER BY p.id DESC`,
  ).bind(userId).all();
  return result.results || [];
}

/** Pre-migration fallback: ordered station_videos selection as post items. */
async function legacyStationItemsFor(env, owner, viewerId) {
  const result = await env.DB.prepare(
    `SELECT p.id, p.caption, p.image, p.width, p.height, p.created_at,
            pv.key AS video_key, pv.mime AS video_mime, pv.size AS video_size,
            pv.duration AS video_duration, pv.width AS video_width, pv.height AS video_height
       FROM station_videos sv
       JOIN posts p ON p.id = sv.post_id
       JOIN post_videos pv ON pv.post_id = p.id
      WHERE sv.user_id = ? AND p.user_id = ? AND p.hidden_from_profile = 0
        AND ${livePostClause('p')}
      ORDER BY sv.position ASC, p.id ASC`,
  ).bind(owner.id, owner.id).all();
  return (result.results || []).map((row, position) => stationPostItemView(row, position));
}

/** Ordered mixed Station playlist for one creator, filtered for the viewer. */
async function stationItemsForViewer(env, owner, viewerId) {
  if (!owner || owner.deleted_at || owner.deactivated_at) return [];
  if (viewerId && (await mutedEither(env, viewerId, owner.id))) return [];
  const rows = await stationPlaylistRows(env, owner.id);
  if (rows === null) return legacyStationItemsFor(env, owner, viewerId);
  return stationItemsFromRows(rows, owner.id, true);
}

/** Legacy `videos` array shape kept for older clients: post videos only. */
function legacyStationVideos(items) {
  return items
    .filter((item) => item.source === 'post')
    .map((item) => ({
      id: item.id,
      url: item.url,
      poster: item.poster,
      caption: item.caption,
      duration: item.duration,
      width: item.width,
      height: item.height,
      mime: item.mime,
      size: item.size,
      createdAt: item.createdAt,
    }));
}

async function stationPayloadForViewer(env, viewer) {
  const owner = await creatorAccount(env);
  const stamp = Date.now();
  if (!owner) {
    return { serverTime: stamp, startedAt: null, enabled: false, owner: null, videos: [], items: [], totalDuration: 0 };
  }
  const settings = await stationSettingsFor(env, owner.id);
  const items = await stationItemsForViewer(env, owner, viewer.id);
  const videos = legacyStationVideos(items);
  const totalDuration = stationTotalDuration(items.map((item) => item.duration));
  return {
    serverTime: stamp,
    startedAt: settings && settings.started_at !== null && settings.started_at !== undefined
      ? Number(settings.started_at) : null,
    enabled: !!(settings && Number(settings.enabled)),
    owner: {
      username: owner.username,
      displayName: owner.display_name || owner.username,
      avatar: mediaUrl(owner.avatar),
      isCreator: creatorDisplay(true, owner.creator_hidden, viewer ? viewer.id : null, owner.id).isCreator,
    },
    videos,
    items,
    totalDuration,
  };
}

async function getStation(_request, env, { user }) {
  return json(200, await stationPayloadForViewer(env, user));
}

async function creatorStationPayload(env, user) {
  const settings = await stationSettingsFor(env, user.id);
  const rows = await stationPlaylistRows(env, user.id);
  let items;
  if (rows === null) {
    // Pre-migration database: only the legacy station_videos selection exists.
    let legacyIds = [];
    try {
      const selectedRows = await env.DB.prepare(
        `SELECT sv.post_id
           FROM station_videos sv
           JOIN posts p ON p.id = sv.post_id
           JOIN post_videos pv ON pv.post_id = p.id
          WHERE sv.user_id = ? AND p.user_id = ? AND ${livePostClause('p')}
          ORDER BY sv.position ASC, p.id ASC`,
      ).bind(user.id, user.id).all();
      legacyIds = (selectedRows.results || []).map((row) => Number(row.post_id));
    } catch {
      legacyIds = [];
    }
    items = [];
    for (const id of legacyIds) {
      const row = await env.DB.prepare(
        `SELECT p.id, p.caption, p.image, p.width, p.height, p.created_at,
                pv.key AS video_key, pv.mime AS video_mime, pv.size AS video_size,
                pv.duration AS video_duration, pv.width AS video_width, pv.height AS video_height
           FROM posts p JOIN post_videos pv ON pv.post_id = p.id
          WHERE p.id = ? AND p.user_id = ? AND ${livePostClause('p')}`,
      ).bind(id, user.id).first();
      if (row) items.push(stationPostItemView(row, items.length));
    }
  } else {
    items = stationItemsFromRows(rows, user.id, false);
  }
  const selectedPostIds = items.filter((item) => item.source === 'post').map((item) => item.id);
  const selectedMediaIds = items.filter((item) => item.source === 'media').map((item) => item.id);
  const selectedPostSet = new Set(selectedPostIds);
  const selectedMediaSet = new Set(selectedMediaIds);
  const videos = (await creatorStationVideos(env, user.id)).map((row) => ({
    ...stationVideoView(row),
    hiddenFromProfile: !!Number(row.hidden_from_profile || 0),
    selected: selectedPostSet.has(Number(row.id)),
  }));
  const media = (await creatorStationMediaRows(env, user.id)).map((row) => ({
    ...stationMediaView(row),
    inPlaylist: selectedMediaSet.has(Number(row.id)),
  }));
  const usedBytes = await stationUsedBytes(env, user.id);
  return {
    serverTime: Date.now(),
    enabled: !!(settings && Number(settings.enabled)),
    startedAt: settings && settings.started_at !== null && settings.started_at !== undefined
      ? Number(settings.started_at) : null,
    updatedAt: settings ? Number(settings.updated_at) || 0 : 0,
    videos,
    media,
    items,
    playlist: items,
    selectedPostIds,
    selectedMediaIds,
    usedBytes,
    maxBytes: MAX_STATION_MEDIA_BYTES,
    remainingBytes: Math.max(0, MAX_STATION_MEDIA_BYTES - usedBytes),
  };
}

async function getCreatorStation(_request, env, { user }) {
  requireCreator(user);
  return json(200, await creatorStationPayload(env, user));
}

async function updateCreatorStation(request, env, { user }) {
  requireCreator(user);
  const body = await readJson(request);
  const enabledProvided = body.enabled !== undefined;
  if (enabledProvided && typeof body.enabled !== 'boolean') {
    throw new HttpError(400, 'Station enabled must be true or false.');
  }
  const rawItems = body.items !== undefined ? body.items : body.playlist;
  const itemsProvided = rawItems !== undefined;
  const rawPostIds = body.postIds !== undefined ? body.postIds : body.videos;
  const postIdsProvided = !itemsProvided && rawPostIds !== undefined;
  const seen = new Set();
  let entries = null;

  if (itemsProvided) {
    if (!Array.isArray(rawItems)) throw new HttpError(400, 'Station items must be a list.');
    entries = [];
    for (const value of rawItems) {
      const ref = parseStationItemRef(value);
      if (!ref) throw new HttpError(400, 'That item is not available for the Station.');
      const key = stationItemKey(ref.source, ref.id);
      if (seen.has(key)) continue;
      seen.add(key);
      if (ref.source === 'post') {
        const row = await env.DB.prepare(
          `SELECT p.id FROM posts p
             JOIN post_videos pv ON pv.post_id = p.id
             JOIN users u ON u.id = p.user_id
            WHERE p.id = ? AND p.user_id = ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
              AND ${livePostClause('p')}`,
        ).bind(ref.id, user.id).first();
        if (!row) throw new HttpError(400, 'That video is not available for the Station.');
        entries.push({ kind: 'video', source: 'post', postId: ref.id, mediaId: null });
      } else {
        let row = null;
        try {
          row = await env.DB.prepare('SELECT id, kind FROM station_media WHERE id = ? AND user_id = ?')
            .bind(ref.id, user.id).first();
        } catch {
          row = null;
        }
        if (!row) throw new HttpError(400, 'That item is not available for the Station.');
        entries.push({
          kind: row.kind === 'audio' ? 'audio' : 'video',
          source: 'media', postId: null, mediaId: ref.id,
        });
      }
    }
  } else if (postIdsProvided) {
    if (!Array.isArray(rawPostIds)) throw new HttpError(400, 'Station videos must be a list.');
    entries = [];
    for (const value of rawPostIds) {
      const id = Number(value);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'That video is not available for the Station.');
      if (seen.has(id)) continue;
      seen.add(id);
      const row = await env.DB.prepare(
        `SELECT p.id FROM posts p
           JOIN post_videos pv ON pv.post_id = p.id
           JOIN users u ON u.id = p.user_id
          WHERE p.id = ? AND p.user_id = ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
            AND ${livePostClause('p')}`,
      ).bind(id, user.id).first();
      if (!row) throw new HttpError(400, 'That video is not available for the Station.');
      entries.push({ kind: 'video', source: 'post', postId: id, mediaId: null });
    }
  }

  const stamp = Date.now();
  const current = await stationSettingsFor(env, user.id);
  const nextEnabled = enabledProvided ? body.enabled : !!(current && Number(current.enabled));
  let nextStartedAt = current && current.started_at !== null && current.started_at !== undefined
    ? Number(current.started_at) : null;
  if (nextEnabled) {
    if (!current || !Number(current.enabled) || nextStartedAt === null) nextStartedAt = stamp;
  }

  const statements = [
    env.DB.prepare(
      `INSERT INTO station_settings (user_id, enabled, started_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         enabled = excluded.enabled,
         started_at = excluded.started_at,
         updated_at = excluded.updated_at`,
    ).bind(user.id, nextEnabled ? 1 : 0, nextStartedAt, stamp),
  ];
  const playlistStatements = [];
  const legacyStatements = [];
  if (entries) {
    playlistStatements.push(env.DB.prepare('DELETE FROM station_playlist WHERE user_id = ?').bind(user.id));
    entries.forEach((entry, position) => {
      playlistStatements.push(
        env.DB.prepare(
          `INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(user.id, entry.kind, entry.source, entry.postId, entry.mediaId, position, stamp),
      );
    });
    // Legacy mirror: station_videos always matches the post entries of the
    // playlist, so removing an item here also stops the backfill restoring it.
    legacyStatements.push(env.DB.prepare('DELETE FROM station_videos WHERE user_id = ?').bind(user.id));
    entries.forEach((entry, position) => {
      if (entry.source === 'post') {
        legacyStatements.push(
          env.DB.prepare('INSERT INTO station_videos (user_id, post_id, position) VALUES (?, ?, ?)')
            .bind(user.id, entry.postId, position),
        );
      }
    });
  }
  // One D1 batch is atomic: settings, playlist and the legacy mirror change
  // together. On a pre-migration database the playlist statements fail and a
  // legacy-only update is retried so existing Station controls keep working.
  try {
    await env.DB.batch([...statements, ...playlistStatements, ...legacyStatements]);
  } catch (error) {
    if (itemsProvided || playlistStatements.length === 0) throw error;
    await env.DB.batch([...statements, ...legacyStatements]);
  }
  return json(200, await creatorStationPayload(env, user));
}

/* ---- Station media library: uploads and deletes ---------------------- */

function logStationUploadFailure(stage, error, size) {
  const code = error instanceof HttpError
    ? (error.code || 'REJECTED')
    : STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED;
  const relevantSize = error instanceof HttpError && Number.isFinite(error.size)
    ? error.size
    : (Number.isFinite(size) ? size : 0);
  const entry = { stage, code, size: relevantSize };
  if (!(error instanceof HttpError)) entry.error = error && error.name ? error.name : 'Error';
  if (error instanceof HttpError && error.status < 500 && code !== STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED) {
    console.warn('[station-upload]', entry);
  } else {
    console.error('[station-upload]', entry);
  }
}

async function uploadStationMedia(request, env, { user }) {
  requireCreator(user, 'Only the creator can add Station media.');
  let stage = 'request';
  let fileBytes = 0;
  try {
    const contentType = request.headers.get('content-type') || '';
    if (!contentType.includes('multipart/form-data')) throw new HttpError(400, 'Expected an upload.');
    stage = 'read_body';
    const declaredLength = Number(request.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_STATION_UPLOAD_BYTES) {
      const error = new HttpError(413, UPLOAD_TOO_LARGE_MESSAGE, STATION_ERROR_CODES.UPLOAD_TOO_LARGE);
      error.size = declaredLength;
      throw error;
    }
    stage = 'parse';
    let form;
    try {
      form = await request.formData();
    } catch {
      throw new HttpError(400, 'Malformed upload.');
    }
    const fileOf = (name) => {
      const value = form.get(name);
      return value && typeof value !== 'string' && value.size > 0 ? value : null;
    };
    const videoFile = fileOf('video');
    const audioFile = fileOf('audio');
    const genericFile = fileOf('file') || fileOf('media');
    if (videoFile && audioFile) throw new HttpError(400, 'Upload one video or one audio track at a time.');
    let kind = videoFile ? 'video' : audioFile ? 'audio' : '';
    if (!kind && genericFile) {
      const wanted = String(form.get('kind') || '').toLowerCase();
      if (wanted !== 'video' && wanted !== 'audio') {
        throw new HttpError(400, 'Choose whether to upload a video or an audio track.');
      }
      kind = wanted;
    }
    const file = videoFile || audioFile || genericFile;
    if (!kind || !file) throw new HttpError(400, 'Please choose a video or audio file.');
    fileBytes = file.size;
    if (file.size > MAX_STATION_UPLOAD_BYTES) {
      throw new HttpError(413, UPLOAD_TOO_LARGE_MESSAGE, STATION_ERROR_CODES.UPLOAD_TOO_LARGE);
    }

    const title = clampText(form.get('title'), 80);
    const artist = clampText(form.get('artist'), 60);
    let buffer = null;
    let info = null;
    let mime = '';
    let audioExt = '';
    let duration = 0;
    let width = null;
    let height = null;

    if (kind === 'video') {
      stage = 'validate_video';
      if (file.size > MAX_STATION_VIDEO_BYTES) {
        throw new HttpError(413, STATION_VIDEO_TOO_LARGE_MESSAGE, STATION_ERROR_CODES.VIDEO_TOO_LARGE);
      }
      // Read the video bytes once, after the cheap size check, and reuse the
      // same buffer for validation and D1 part views (no extra whole-file copy).
      buffer = new Uint8Array(await file.arrayBuffer());
      if (buffer.byteLength > MAX_STATION_VIDEO_BYTES) {
        throw new HttpError(413, STATION_VIDEO_TOO_LARGE_MESSAGE, STATION_ERROR_CODES.VIDEO_TOO_LARGE);
      }
      info = inspectPostVideo(buffer, { name: file.name, mime: file.type }, {
        maxBytes: MAX_STATION_VIDEO_BYTES,
        tooLargeMessage: STATION_VIDEO_TOO_LARGE_MESSAGE,
      });
      if (!info.ok) {
        throw new HttpError(
          info.code === 'TOO_LARGE' ? 413 : 400,
          info.message,
          info.code === 'TOO_LARGE' ? STATION_ERROR_CODES.VIDEO_TOO_LARGE : STATION_ERROR_CODES.UNSUPPORTED_VIDEO,
        );
      }
      const meta = resolvePostVideoMeta(info, {
        duration: form.get('duration'), width: form.get('width'), height: form.get('height'),
      });
      duration = meta.duration || 0;
      width = meta.width || null;
      height = meta.height || null;
      mime = info.mime;
    } else {
      stage = 'validate_audio';
      if (!title) throw new HttpError(400, 'Give your track a name.');
      if (file.size > MAX_STATION_AUDIO_BYTES) {
        throw new HttpError(413, 'That audio track is too large. Please pick one under 5 MB.');
      }
      buffer = new Uint8Array(await file.arrayBuffer());
      if (buffer.byteLength > MAX_STATION_AUDIO_BYTES) {
        throw new HttpError(413, 'That audio track is too large. Please pick one under 5 MB.');
      }
      audioExt = detectAudio(buffer);
      if (!audioExt) throw new HttpError(400, 'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.');
      const seconds = Number(form.get('duration'));
      duration = Number.isFinite(seconds) && seconds > 0 && seconds <= 86400
        ? Math.round(seconds * 1000) / 1000 : 0;
      mime = MIME_BY_AUDIO_EXT[audioExt] || 'audio/mpeg';
    }

    stage = 'validate_poster';
    const posterFile = fileOf('poster') || fileOf('cover') || fileOf('image');
    let posterBytes = 0;
    if (posterFile) {
      if (posterFile.size > MAX_IMAGE_BYTES) throw new HttpError(413, 'That image is too large.');
      const posterHead = new Uint8Array(await posterFile.slice(0, 16).arrayBuffer());
      if (!detectImage(posterHead)) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
      posterBytes = posterFile.size;
    }
    stage = 'quota';
    if ((await stationUsedBytes(env, user.id)) + buffer.byteLength + posterBytes > MAX_STATION_MEDIA_BYTES) {
      throw new HttpError(413, STATION_FULL_MESSAGE, STATION_ERROR_CODES.STATION_STORAGE_FULL);
    }

    let mediaKey = null;
    let imageKey = null;
    try {
      stage = 'store_media';
      if (kind === 'video') {
        mediaKey = await savePostVideoBuffer(env, buffer, info, 'stationvideo');
      } else {
        mediaKey = await saveBinaryUpload(
          env, `stationaudio_${randomToken(8)}.${audioExt}`, MIME_BY_AUDIO_EXT[audioExt], buffer,
        );
      }
      if (posterFile) {
        stage = 'store_poster';
        imageKey = await saveUpload(env, posterFile, kind === 'audio' ? 'stationcover' : 'stationposter', MAX_IMAGE_BYTES);
      }
    } catch (error) {
      if (mediaKey) await removeUpload(env, mediaKey);
      if (imageKey) await removeUpload(env, imageKey);
      if (error instanceof HttpError) throw error;
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }

    const stamp = Date.now();
    let mediaId = 0;
    let row = null;
    try {
      stage = 'db_insert';
      const inserted = await env.DB.prepare(
        `INSERT INTO station_media
           (user_id, kind, media_key, media_mime, media_size, duration, width, height,
            image_key, image_size, title, artist, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(user.id, kind, mediaKey, mime, buffer.byteLength, duration, width, height,
        imageKey, posterBytes, title, artist, stamp).run();
      mediaId = Number(inserted && inserted.meta && inserted.meta.last_row_id) || 0;
      if (!mediaId) {
        const found = await env.DB.prepare('SELECT id FROM station_media WHERE media_key = ? AND user_id = ?')
          .bind(mediaKey, user.id).first();
        mediaId = found ? Number(found.id) : 0;
      }
      if (!mediaId) throw new Error('Station media row missing after insert');
      if (String(form.get('addToPlaylist') ?? 'true') !== 'false') {
        const last = await env.DB.prepare('SELECT COALESCE(MAX(position), -1) AS pos FROM station_playlist WHERE user_id = ?')
          .bind(user.id).first();
        await env.DB.prepare(
          `INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position, created_at)
           VALUES (?, ?, 'media', NULL, ?, ?, ?)`,
        ).bind(user.id, kind, mediaId, Number(last && last.pos) + 1, stamp).run();
      }
      row = await env.DB.prepare('SELECT * FROM station_media WHERE id = ?').bind(mediaId).first();
      if (!row) throw new Error('Station media row missing after insert');
    } catch (error) {
      try {
        if (mediaId) {
          await env.DB.prepare("DELETE FROM station_playlist WHERE user_id = ? AND source = 'media' AND media_id = ?")
            .bind(user.id, mediaId).run();
        }
      } catch { /* table may not exist */ }
      try {
        await env.DB.prepare('DELETE FROM station_media WHERE media_key = ? AND user_id = ?')
          .bind(mediaKey, user.id).run();
      } catch { /* ignore */ }
      await removeUpload(env, mediaKey);
      if (imageKey) await removeUpload(env, imageKey);
      if (error instanceof HttpError) throw error;
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }

    return json(201, { media: stationMediaView(row), station: await creatorStationPayload(env, user) });
  } catch (error) {
    logStationUploadFailure(stage, error, fileBytes);
    throw error;
  }
}

/* ---- Resumable Station uploads (chunked) ---------------------------- */

/** D1 may hand a BLOB back as an ArrayBuffer, typed array or number array. */
function d1Bytes(value) {
  if (value == null) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value);
  return null;
}

/** Remove expired resumable upload sessions for one user and their pending
 *  parts. Completed sessions hold no parts, so only the session row goes. */
async function purgeExpiredStationUploads(env, userId, stamp = Date.now(), exceptId = '') {
  try {
    await env.DB.batch([
      env.DB.prepare(
        `DELETE FROM upload_parts WHERE key IN (
           SELECT storage_key FROM station_upload_sessions
            WHERE user_id = ? AND status = 'uploading' AND expires_at <= ? AND id <> ?)`,
      ).bind(userId, stamp, exceptId),
      env.DB.prepare('DELETE FROM station_upload_sessions WHERE user_id = ? AND expires_at <= ? AND id <> ?')
        .bind(userId, stamp, exceptId),
    ]);
  } catch {
    /* table may not exist before the additive migration */
  }
}

async function loadStationUploadSession(env, user, uploadId) {
  const id = String(uploadId || '');
  if (!/^[a-f0-9]{8,64}$/.test(id)) throw new HttpError(404, 'That upload was not found.');
  let row = null;
  try {
    row = await env.DB.prepare('SELECT * FROM station_upload_sessions WHERE id = ? AND user_id = ?').bind(id, user.id).first();
  } catch {
    throw new HttpError(404, 'That upload was not found.');
  }
  if (!row) throw new HttpError(404, 'That upload was not found.');
  return row;
}

async function expireStationUploadSession(env, session) {
  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM upload_parts WHERE key = ?').bind(session.storage_key),
      env.DB.prepare('DELETE FROM station_upload_sessions WHERE id = ? AND user_id = ?').bind(session.id, session.user_id),
    ]);
  } catch {
    /* best effort */
  }
}

async function assertStationUploadActive(env, session, stamp = Date.now()) {
  if (Number(session.expires_at) <= stamp) {
    const wasUploading = session.status === 'uploading';
    await expireStationUploadSession(env, session);
    if (wasUploading) throw new HttpError(410, STATION_UPLOAD_EXPIRED_MESSAGE, STATION_ERROR_CODES.UPLOAD_EXPIRED);
    throw new HttpError(404, 'That upload was not found.');
  }
  return session;
}

/** One query: part indexes and byte lengths stored for a pending session. */
async function stationPartRows(env, session) {
  const result = await env.DB.prepare('SELECT part, length(bytes) AS len FROM upload_parts WHERE key = ? ORDER BY part')
    .bind(session.storage_key)
    .all();
  return (result.results || []).map((row) => ({ part: Number(row.part), len: Number(row.len) }));
}

function stationPartStatusFromRows(session, rows) {
  const partCount = Number(session.part_count) || 0;
  const size = Number(session.size) || 0;
  const partSize = Number(session.part_size) || STATION_UPLOAD_PART_BYTES;
  const receivedSet = new Set();
  for (const row of rows) {
    if (!Number.isInteger(row.part) || row.part < 0 || row.part >= partCount) continue;
    if (row.len === stationUploadExpectedPartLength(size, row.part, partSize)) receivedSet.add(row.part);
  }
  const received = [];
  const missing = [];
  for (let p = 0; p < partCount; p += 1) {
    if (receivedSet.has(p)) received.push(p);
    else missing.push(p);
  }
  return { received, missing, complete: partCount > 0 && missing.length === 0 };
}

function stationUploadSessionView(session, parts) {
  const view = {
    uploadId: session.id,
    kind: session.kind,
    filename: session.filename,
    size: Number(session.size) || 0,
    partSize: Number(session.part_size) || STATION_UPLOAD_PART_BYTES,
    partCount: Number(session.part_count) || 0,
    status: session.status,
    received: parts.received,
    missing: parts.missing,
    expiresAt: Number(session.expires_at) || 0,
  };
  if (session.status === 'complete' && session.media_id) view.mediaId = Number(session.media_id);
  return view;
}

/** Byte-range reader over pending parts in D1, caching only the parts a
 *  header/index walk touches (never joining or loading the whole file). */
function stationSessionRangeReader(env, session) {
  const storageKey = session.storage_key;
  const size = Number(session.size) || 0;
  const partSize = Number(session.part_size) || STATION_UPLOAD_PART_BYTES;
  const cache = new Map();
  return async (start, length) => {
    const begin = Math.max(0, Math.floor(Number(start) || 0));
    const want = Math.max(0, Math.floor(Number(length) || 0));
    if (want === 0 || begin >= size) return new Uint8Array(0);
    const end = Math.min(size, begin + want) - 1;
    const first = Math.floor(begin / partSize);
    const last = Math.floor(end / partSize);
    const wanted = [];
    for (let p = first; p <= last; p += 1) if (!cache.has(p)) wanted.push(p);
    if (wanted.length) {
      const marks = wanted.map(() => '?').join(',');
      const rows = await env.DB.prepare(
        `SELECT part, bytes FROM upload_parts WHERE key = ? AND part IN (${marks})`,
      ).bind(storageKey, ...wanted).all();
      for (const row of resultRows(rows)) {
        const bytes = d1Bytes(row.bytes);
        if (bytes) cache.set(Number(row.part), bytes);
      }
      for (const p of wanted) if (!cache.has(p)) cache.set(p, null);
    }
    const out = new Uint8Array(end - begin + 1);
    let cursor = 0;
    for (let p = first; p <= last; p += 1) {
      const chunk = cache.get(p);
      if (!chunk) continue;
      const partStart = p * partSize;
      const sliceStart = Math.max(0, begin - partStart);
      const sliceEnd = Math.min(chunk.byteLength, end - partStart + 1);
      if (sliceEnd <= sliceStart) continue;
      const piece = chunk.subarray(sliceStart, sliceEnd);
      out.set(piece, cursor);
      cursor += piece.byteLength;
    }
    return cursor === out.byteLength ? out : out.subarray(0, cursor);
  };
}

function resultRows(result) {
  return (result && result.results) || [];
}

async function uploadStationInit(request, env, { user }) {
  requireCreator(user, 'Only the creator can add Station media.');
  let stage = 'request';
  try {
    const body = await readJson(request, 64 * 1024, {
      code: STATION_ERROR_CODES.UPLOAD_TOO_LARGE,
      message: UPLOAD_TOO_LARGE_MESSAGE,
    });
    const declaration = validateStationUploadDeclaration(body);
    const rejection = stationUploadDeclarationError(declaration);
    if (rejection) throw new HttpError(rejection.status, rejection.message, rejection.code);
    const stamp = Date.now();
    await purgeExpiredStationUploads(env, user.id, stamp);
    if ((await stationUsedBytes(env, user.id)) + declaration.size > MAX_STATION_MEDIA_BYTES) {
      throw new HttpError(413, STATION_FULL_MESSAGE, STATION_ERROR_CODES.STATION_STORAGE_FULL);
    }
    stage = 'store_session';
    const id = randomToken(16);
    const storageKey = `stationtmp_${randomToken(12)}`;
    const partSize = STATION_UPLOAD_PART_BYTES;
    const partCount = stationUploadPartCount(declaration.size, partSize);
    const expiresAt = stamp + STATION_UPLOAD_SESSION_TTL_MS;
    try {
      await env.DB.prepare(
        `INSERT INTO station_upload_sessions
           (id, user_id, kind, filename, mime, size, part_size, part_count, storage_key, status, created_at, updated_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'uploading', ?, ?, ?)`,
      ).bind(id, user.id, declaration.kind, declaration.filename, declaration.mime, declaration.size,
        partSize, partCount, storageKey, stamp, stamp, expiresAt).run();
    } catch (error) {
      console.error('[station-upload]', { stage, code: STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED, error: error && error.name });
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }
    return json(201, {
      uploadId: id,
      kind: declaration.kind,
      filename: declaration.filename,
      size: declaration.size,
      partSize,
      partCount,
      status: 'uploading',
      received: [],
      missing: Array.from({ length: partCount }, (_, index) => index),
      expiresAt,
    });
  } catch (error) {
    logStationUploadFailure(stage, error, 0);
    throw error;
  }
}

async function uploadStationStatus(_request, env, { user, params }) {
  requireCreator(user, 'Only the creator can manage Station media.');
  const stamp = Date.now();
  const session = await loadStationUploadSession(env, user, params.uploadId);
  await purgeExpiredStationUploads(env, user.id, stamp, session.id);
  await assertStationUploadActive(env, session, stamp);
  const parts = stationPartStatusFromRows(session, await stationPartRows(env, session));
  return json(200, stationUploadSessionView(session, parts));
}

async function uploadStationPart(request, env, { user, params }) {
  requireCreator(user, 'Only the creator can add Station media.');
  let stage = 'session';
  try {
    const stamp = Date.now();
    const session = await loadStationUploadSession(env, user, params.uploadId);
    await purgeExpiredStationUploads(env, user.id, stamp, session.id);
    await assertStationUploadActive(env, session, stamp);
    const partCount = Number(session.part_count) || 0;
    const partSize = Number(session.part_size) || STATION_UPLOAD_PART_BYTES;
    const rawPart = String(params.part ?? '');
    const part = /^\d+$/.test(rawPart) ? Number(rawPart) : -1;
    const invalidPart = () => new HttpError(400, STATION_UPLOAD_PART_INVALID_MESSAGE, STATION_ERROR_CODES.UPLOAD_PART_INVALID);
    if (session.status !== 'uploading') throw invalidPart();
    if (!Number.isInteger(part) || part < 0 || part >= partCount) throw invalidPart();
    stage = 'read_part';
    const body = await readRequestBytes(request, STATION_UPLOAD_PART_BYTES, {
      code: STATION_ERROR_CODES.UPLOAD_PART_TOO_LARGE,
      message: STATION_UPLOAD_PART_TOO_LARGE_MESSAGE,
    });
    if (!body.byteLength) throw invalidPart();
    const expected = stationUploadExpectedPartLength(Number(session.size), part, partSize);
    if (body.byteLength !== expected) {
      if (part === partCount - 1) {
        throw new HttpError(400, STATION_UPLOAD_SIZE_MISMATCH_MESSAGE, STATION_ERROR_CODES.UPLOAD_SIZE_MISMATCH);
      }
      throw invalidPart();
    }
    stage = 'store_part';
    try {
      await env.DB.prepare(
        `INSERT INTO upload_parts (key, part, bytes) VALUES (?, ?, ?)
         ON CONFLICT(key, part) DO UPDATE SET bytes = excluded.bytes`,
      ).bind(session.storage_key, part, body).run();
    } catch (error) {
      console.error('[station-upload]', { stage, code: STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED, error: error && error.name });
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }
    return json(200, { uploadId: session.id, part, size: body.byteLength, partCount });
  } catch (error) {
    logStationUploadFailure(stage, error, 0);
    throw error;
  }
}

async function uploadStationComplete(request, env, { user, params }) {
  requireCreator(user, 'Only the creator can add Station media.');
  let stage = 'request';
  try {
    const body = await readJson(request, MAX_STATION_COMPLETE_BYTES, {
      code: STATION_ERROR_CODES.UPLOAD_TOO_LARGE,
      message: UPLOAD_TOO_LARGE_MESSAGE,
    });
    const stamp = Date.now();
    const session = await loadStationUploadSession(env, user, params.uploadId);
    await purgeExpiredStationUploads(env, user.id, stamp, session.id);
    await assertStationUploadActive(env, session, stamp);
    if (session.status === 'complete') {
      const existing = session.media_id
        ? await env.DB.prepare('SELECT * FROM station_media WHERE id = ? AND user_id = ?')
            .bind(Number(session.media_id), user.id).first()
        : null;
      if (existing) return json(200, { media: stationMediaView(existing), station: await creatorStationPayload(env, user) });
      throw new HttpError(404, 'That Station media is gone.');
    }
    const rows = await stationPartRows(env, session);
    const parts = stationPartStatusFromRows(session, rows);
    if (!parts.complete) {
      throw new HttpError(409, STATION_UPLOAD_INCOMPLETE_MESSAGE, STATION_ERROR_CODES.UPLOAD_INCOMPLETE);
    }
    const kind = session.kind === 'audio' ? 'audio' : 'video';
    const size = Number(session.size) || 0;
    const partCount = Number(session.part_count) || 0;
    const title = clampText(body.title, 80);
    const artist = clampText(body.artist, 60);
    let mime = '';
    let mediaExt = '';
    let audioExt = '';
    let duration = 0;
    let width = null;
    let height = null;
    const readRange = stationSessionRangeReader(env, session);
    if (kind === 'video') {
      stage = 'validate_video';
      const info = await inspectPostVideoRanges(readRange, size, {
        maxBytes: MAX_STATION_VIDEO_BYTES,
        tooLargeMessage: STATION_VIDEO_TOO_LARGE_MESSAGE,
      });
      if (!info.ok) {
        throw new HttpError(
          info.code === 'TOO_LARGE' ? 413 : 400,
          info.message,
          info.code === 'TOO_LARGE' ? STATION_ERROR_CODES.VIDEO_TOO_LARGE : STATION_ERROR_CODES.UNSUPPORTED_VIDEO,
        );
      }
      const meta = resolvePostVideoMeta(info, { duration: body.duration, width: body.width, height: body.height });
      duration = meta.duration || 0;
      width = meta.width || null;
      height = meta.height || null;
      mime = info.mime;
      mediaExt = info.ext;
    } else {
      stage = 'validate_audio';
      if (!title) throw new HttpError(400, 'Give your track a name.');
      const head = await readRange(0, Math.min(16, size));
      audioExt = detectAudio(head);
      if (!audioExt) throw new HttpError(400, 'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.');
      const seconds = Number(body.duration);
      duration = Number.isFinite(seconds) && seconds > 0 && seconds <= 86400 ? Math.round(seconds * 1000) / 1000 : 0;
      mime = MIME_BY_AUDIO_EXT[audioExt] || 'audio/mpeg';
    }
    stage = 'validate_poster';
    const decodedPoster = decodeStationPoster(body.poster !== undefined ? body.poster : body.cover, MAX_STATION_POSTER_BYTES);
    let posterBytes = null;
    let posterExt = '';
    let posterMime = '';
    if (!decodedPoster.empty) {
      if (decodedPoster.error === 'too_large') throw new HttpError(413, 'That image is too large.');
      if (decodedPoster.error) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
      posterExt = detectImage(decodedPoster.bytes);
      if (!posterExt) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
      posterBytes = decodedPoster.bytes;
      posterMime = MIME_BY_EXT[posterExt];
    }
    stage = 'quota';
    const posterLength = posterBytes ? posterBytes.byteLength : 0;
    // The session's own reservation is already counted in stationUsedBytes;
    // only the poster adds space beyond what this completion reserves.
    if ((await stationUsedBytes(env, user.id)) + posterLength > MAX_STATION_MEDIA_BYTES) {
      throw new HttpError(413, STATION_FULL_MESSAGE, STATION_ERROR_CODES.STATION_STORAGE_FULL);
    }
    const finalStamp = Date.now();
    const token = randomToken(8);
    const mediaKey = kind === 'video'
      ? `stationvideo_${token}.${mediaExt}`
      : `stationaudio_${token}.${audioExt}`;
    const posterKey = posterBytes
      ? `${kind === 'audio' ? 'stationcover' : 'stationposter'}_${token}.${posterExt}`
      : null;
    const addToPlaylist = !(body.addToPlaylist === false || String(body.addToPlaylist ?? 'true') === 'false');
    stage = 'db_insert';
    // Every statement is guarded by the session still being in 'uploading', so
    // a concurrent or repeated completion is a no-op and returns the existing
    // media instead of creating a second row or orphaned upload key.
    const statements = [
      env.DB.prepare(
        `UPDATE upload_parts SET key = ?
          WHERE key = ?
            AND EXISTS (SELECT 1 FROM station_upload_sessions WHERE id = ? AND status = 'uploading')`,
      ).bind(mediaKey, session.storage_key, session.id),
      env.DB.prepare(
        `INSERT INTO uploads (key, type, size, created_at, bytes)
         SELECT ?, ?, ?, ?, ?
          WHERE EXISTS (SELECT 1 FROM station_upload_sessions WHERE id = ? AND status = 'uploading')`,
      ).bind(mediaKey, mime, size, finalStamp, new Uint8Array(0), session.id),
    ];
    if (posterKey) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO uploads (key, type, size, created_at, bytes)
           SELECT ?, ?, ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM station_upload_sessions WHERE id = ? AND status = 'uploading')`,
        ).bind(posterKey, posterMime, posterLength, finalStamp, posterBytes, session.id),
      );
    }
    statements.push(
      env.DB.prepare(
        `INSERT INTO station_media
           (user_id, kind, media_key, media_mime, media_size, duration, width, height,
            image_key, image_size, title, artist, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE EXISTS (SELECT 1 FROM station_upload_sessions WHERE id = ? AND status = 'uploading')`,
      ).bind(user.id, kind, mediaKey, mime, size, duration, width, height,
        posterKey, posterLength, title, artist, finalStamp, session.id),
    );
    if (addToPlaylist) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position, created_at)
           SELECT ?, ?, 'media', NULL,
                  (SELECT id FROM station_media WHERE media_key = ? AND user_id = ?),
                  (SELECT COALESCE(MAX(position), -1) + 1 FROM station_playlist WHERE user_id = ?),
                  ?
            WHERE EXISTS (SELECT 1 FROM station_upload_sessions WHERE id = ? AND status = 'uploading')`,
        ).bind(user.id, kind, mediaKey, user.id, user.id, finalStamp, session.id),
      );
    }
    statements.push(
      env.DB.prepare(
        `UPDATE station_upload_sessions
            SET status = 'complete',
                media_id = (SELECT id FROM station_media WHERE media_key = ? AND user_id = ?),
                updated_at = ?
          WHERE id = ? AND user_id = ? AND status = 'uploading'`,
      ).bind(mediaKey, user.id, finalStamp, session.id, user.id),
    );
    try {
      await env.DB.batch(statements);
    } catch (error) {
      console.error('[station-upload]', { stage, code: STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED, error: error && error.name });
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }
    const row = await env.DB.prepare('SELECT * FROM station_media WHERE media_key = ? AND user_id = ?')
      .bind(mediaKey, user.id).first();
    if (!row) {
      // A simultaneous completion won the race and created the media row.
      const fresh = await env.DB.prepare('SELECT * FROM station_upload_sessions WHERE id = ? AND user_id = ?')
        .bind(session.id, user.id).first();
      const existing = fresh && fresh.status === 'complete' && fresh.media_id
        ? await env.DB.prepare('SELECT * FROM station_media WHERE id = ? AND user_id = ?')
            .bind(Number(fresh.media_id), user.id).first()
        : null;
      if (existing) return json(200, { media: stationMediaView(existing), station: await creatorStationPayload(env, user) });
      throw new HttpError(409, STATION_UPLOAD_INCOMPLETE_MESSAGE, STATION_ERROR_CODES.UPLOAD_INCOMPLETE);
    }
    return json(201, { media: stationMediaView(row), station: await creatorStationPayload(env, user) });
  } catch (error) {
    logStationUploadFailure(stage, error, 0);
    throw error;
  }
}

async function uploadStationCancel(_request, env, { user, params }) {
  requireCreator(user, 'Only the creator can manage Station media.');
  const session = await loadStationUploadSession(env, user, params.uploadId);
  if (session.status === 'complete') {
    // Completed uploads are real Station media; cancelling never deletes media.
    return json(200, { ok: true, complete: true });
  }
  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM upload_parts WHERE key = ?').bind(session.storage_key),
      env.DB.prepare("DELETE FROM station_upload_sessions WHERE id = ? AND user_id = ? AND status = 'uploading'")
        .bind(session.id, user.id),
    ]);
  } catch (error) {
    console.error('[station-upload]', { stage: 'cancel', code: STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED, error: error && error.name });
    throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
  }
  return json(200, { ok: true });
}

async function deleteStationMedia(_request, env, { user, params }) {
  requireCreator(user, 'Only the creator can manage Station media.');
  const id = toStringId(params.id);
  const row = id ? await env.DB.prepare('SELECT * FROM station_media WHERE id = ?').bind(id).first() : null;
  if (!row) throw new HttpError(404, 'That Station media is gone.');
  if (Number(row.user_id) !== Number(user.id)) throw new HttpError(403, 'That is not your Station media.');
  await env.DB.batch([
    env.DB.prepare("DELETE FROM station_playlist WHERE user_id = ? AND source = 'media' AND media_id = ?")
      .bind(user.id, id),
    env.DB.prepare('DELETE FROM station_media WHERE id = ?').bind(id),
  ]);
  await removeUpload(env, row.media_key);
  await removeUpload(env, row.image_key);
  return json(200, { ok: true, deleted: id, station: await creatorStationPayload(env, user) });
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

const routes = [
  ['POST', /^\/api\/auth\/signup$/, false, signup],
  ['POST', /^\/api\/auth\/login$/, false, login],
  ['POST', /^\/api\/auth\/logout$/, false, logout],
  ['GET', /^\/api\/auth\/me$/, false, me],
  ['GET', /^\/api\/me\/presence$/, true, getPresence],
  ['PUT', /^\/api\/me\/presence$/, true, setPresence],
  ['PATCH', /^\/api\/me\/presence$/, true, setPresence],
  ['GET', /^\/api\/me\/id-card$/, true, getOwnIdCard],
  ['PATCH', /^\/api\/me\/id-card$/, true, updateIdCard],
  ['GET', /^\/api\/me\/sessions$/, true, listSessions],
  ['DELETE', /^\/api\/me\/sessions\/revoke-others$/, true, revokeOtherSessions],
  ['DELETE', /^\/api\/me\/sessions$/, true, revokeOtherSessions],
  ['DELETE', /^\/api\/me\/sessions\/([A-Za-z0-9]+)$/, true, revokeSession],
  ['GET', /^\/api\/locations\/search$/, true, searchLocations],
  ['GET', /^\/api\/accounts$/, false, listAccounts],
  ['POST', /^\/api\/accounts\/switch$/, false, switchAccount],
  ['POST', /^\/api\/accounts\/remove$/, false, removeAccount],
  ['POST', /^\/api\/auth\/recovery-code$/, true, createRecoveryCode],
  ['POST', /^\/api\/auth\/reset$/, false, reset],
  ['POST', /^\/api\/auth\/password$/, true, changePassword],
  ['PATCH', /^\/api\/me$/, true, updateProfile],
  ['PATCH', /^\/api\/me\/username$/, true, changeUsername],
  ['POST', /^\/api\/me\/profile-order$/, true, reorderProfile],
  ['POST', /^\/api\/me\/favorites$/, true, createFavorite],
  ['POST', /^\/api\/me\/favorites\/order$/, true, reorderFavorites],
  ['PATCH', /^\/api\/me\/favorites\/(\d+)$/, true, updateFavorite],
  ['DELETE', /^\/api\/me\/favorites\/(\d+)$/, true, deleteFavorite],
  ['PUT', /^\/api\/me\/favorites\/(\d+)\/cover$/, true, setFavoriteItemCover],
  ['DELETE', /^\/api\/me\/favorites\/(\d+)\/cover$/, true, deleteFavoriteItemCover],
  ['PUT', /^\/api\/me\/favorite-covers\/([a-z]+)$/, true, setFavoriteCover],
  ['DELETE', /^\/api\/me\/favorite-covers\/([a-z]+)$/, true, deleteFavoriteCover],
  ['GET', /^\/api\/username\/check$/, true, usernameAvailable],
  ['DELETE', /^\/api\/me$/, true, deleteAccount],
  ['GET', /^\/api\/users$/, false, searchUsers],
  ['POST', /^\/api\/users\/([^/]+)\/friend$/, true, addFriend],
  ['DELETE', /^\/api\/users\/([^/]+)\/friend$/, true, removeFriend],
  ['DELETE', /^\/api\/friends\/(\d+)$/, true, removeFriendById],
  ['GET', /^\/api\/users\/([^/]+)\/friends$/, false, listFriends],
  ['GET', /^\/api\/users\/([^/]+)\/id-card$/, false, getIdCard],
  ['GET', /^\/api\/users\/([^/]+)$/, false, getProfile],
  ['POST', /^\/api\/users\/([^/]+)\/mute$/, true, muteUser],
  ['DELETE', /^\/api\/users\/([^/]+)\/mute$/, true, unmuteUser],
  ['GET', /^\/api\/mutes$/, true, listMutes],
  ['GET', /^\/api\/posts$/, false, listPosts],
  ['POST', /^\/api\/posts$/, true, createPost],
  ['GET', /^\/api\/posts\/(\d+)$/, false, getPost],
  ['PATCH', /^\/api\/posts\/(\d+)$/, true, updatePost],
  ['DELETE', /^\/api\/posts\/(\d+)$/, true, deletePost],
  ['POST', /^\/api\/posts\/(\d+)\/repost$/, true, repostPost],
  ['DELETE', /^\/api\/posts\/(\d+)\/repost$/, true, unrepostPost],
  ['GET', /^\/api\/posts\/(\d+)\/reposters$/, true, listHomeReposters],
  ['POST', /^\/api\/posts\/(\d+)\/like$/, true, toggleLike],
  ['POST', /^\/api\/posts\/(\d+)\/view$/, true, recordPostView],
  ['GET', /^\/api\/posts\/(\d+)\/insights$/, true, getPostInsights],
  ['GET', /^\/api\/posts\/(\d+)\/likes$/, true, listPostLikes],
  ['PATCH', /^\/api\/posts\/(\d+)\/comments$/, true, setPostComments],
  ['PATCH', /^\/api\/posts\/(\d+)\/visibility$/, true, setPostVisibility],
  ['POST', /^\/api\/posts\/(\d+)\/pin-home$/, true, pinPostHome],
  ['DELETE', /^\/api\/posts\/(\d+)\/pin-home$/, true, unpinPostHome],
  ['GET', /^\/api\/posts\/(\d+)\/comments$/, false, listComments],
  ['POST', /^\/api\/posts\/(\d+)\/comments$/, true, addComment],
  ['POST', /^\/api\/comments\/(\d+)\/like$/, true, toggleCommentLike],
  ['GET', /^\/api\/comments\/(\d+)\/reactions$/, true, listCommentReactions],
  ['POST', /^\/api\/comments\/(\d+)\/pin$/, true, setCommentPin],
  ['DELETE', /^\/api\/comments\/(\d+)$/, true, deleteComment],
  ['POST', /^\/api\/songs$/, true, createSong],
  ['DELETE', /^\/api\/songs\/(\d+)$/, true, deleteSong],
  ['GET', /^\/api\/conversations$/, true, listConversations],
  ['POST', /^\/api\/uploads$/, true, uploadAttachment],
  ['POST', /^\/api\/conversations\/self$/, true, openSelfChat],
  ['POST', /^\/api\/conversations$/, true, openConversation],
  ['DELETE', /^\/api\/conversations\/(\d+)$/, true, deleteConversation],
  ['GET', /^\/api\/conversations\/(\d+)\/messages$/, true, listMessages],
  ['POST', /^\/api\/conversations\/(\d+)\/messages$/, true, sendMessage],
  ['POST', /^\/api\/conversations\/(\d+)\/read$/, true, markRead],
  ['POST', /^\/api\/conversations\/(\d+)\/typing$/, true, setTyping],
  ['POST', /^\/api\/conversations\/(\d+)\/pin$/, true, pinMessage],
  ['POST', /^\/api\/conversations\/(\d+)\/pin-chat$/, true, pinChat],
  ['DELETE', /^\/api\/conversations\/(\d+)\/pin-chat$/, true, unpinChat],
  ['GET', /^\/api\/conversations\/(\d+)\/search$/, true, searchMessages],
  ['GET', /^\/api\/conversations\/(\d+)\/media$/, true, conversationMedia],
  ['GET', /^\/api\/saved$/, true, listSaved],
  ['POST', /^\/api\/saved$/, true, saveMessage],
  ['DELETE', /^\/api\/saved\/(\d+)$/, true, deleteSaved],
  ['GET', /^\/api\/polls\/(\d+)$/, false, getPoll],
  ['POST', /^\/api\/polls\/(\d+)\/vote$/, true, votePoll],
  ['POST', /^\/api\/polls\/(\d+)\/close$/, true, closePoll],
  ['GET', /^\/api\/mentions$/, false, resolveMentions],
  ['GET', /^\/api\/link-preview$/, true, linkPreview],
  ['GET', /^\/api\/link-icon$/, true, linkIcon],
  ['POST', /^\/api\/messages\/delete$/, true, deleteMessages],
  ['POST', /^\/api\/messages\/(\d+)\/reaction$/, true, reactToMessage],
  ['DELETE', /^\/api\/messages\/(\d+)\/pin$/, true, unpinMessage],
  ['PATCH', /^\/api\/messages\/(\d+)$/, true, editMessage],
  ['DELETE', /^\/api\/messages\/(\d+)$/, true, deleteMessage],
  ['PATCH', /^\/api\/me\/privacy$/, true, setPrivacy],
  ['PATCH', /^\/api\/me\/creator-badge$/, true, setCreatorBadgeVisibility],
  ['POST', /^\/api\/me\/deactivate$/, true, deactivateAccount],
  ['POST', /^\/api\/me\/reactivate$/, true, reactivateAccount],
  ['POST', /^\/api\/me\/exports$/, true, createExport],
  ['GET', /^\/api\/me\/exports\/([A-Za-z0-9]+)$/, true, getExport],
  ['GET', /^\/api\/me\/exports\/([A-Za-z0-9]+)\/download$/, true, downloadExport],
  ['POST', /^\/api\/me\/release-seen$/, true, markReleaseSeen],
  ['GET', /^\/api\/me\/hidden-posts$/, true, listHiddenPosts],
  ['GET', /^\/api\/friend-requests$/, true, listFriendRequests],
  ['GET', /^\/api\/me\/feed-prefs$/, true, getFeedPrefs],
  ['PUT', /^\/api\/me\/feed-prefs$/, true, setFeedPrefs],
  ['DELETE', /^\/api\/me\/feed-prefs$/, true, resetFeedPrefs],
  ['GET', /^\/api\/hashtags\/trending$/, false, listTrendingHashtags],
  ['GET', /^\/api\/hashtags\/search$/, false, searchHashtags],
  ['GET', /^\/api\/me\/hashtag-follows$/, true, listFollowedHashtags],
  ['GET', /^\/api\/hashtags\/([^/]+)$/, false, getHashtag],
  ['POST', /^\/api\/hashtags\/([^/]+)\/follow$/, true, followHashtag],
  ['DELETE', /^\/api\/hashtags\/([^/]+)\/follow$/, true, unfollowHashtag],
  ['GET', /^\/api\/sync$/, true, syncPayload],
  ['GET', /^\/api\/notifications$/, true, listNotifications],
  ['DELETE', /^\/api\/notifications$/, true, clearNotifications],
  ['POST', /^\/api\/notifications\/read$/, true, markNotificationsRead],
  ['POST', /^\/api\/notifications\/(\d+)\/read$/, true, markNotificationRead],
  ['POST', /^\/api\/notifications\/(\d+)\/unread$/, true, markNotificationUnread],
  ['DELETE', /^\/api\/notifications\/(\d+)$/, true, dismissNotification],
  ['GET', /^\/api\/me\/notification-categories$/, true, getNotificationCategories],
  ['PUT', /^\/api\/me\/notification-categories$/, true, setNotificationCategories],
  ['GET', /^\/api\/window$/, true, getWindowState],
  ['GET', /^\/api\/window\/photos$/, true, listWindowPhotos],
  ['POST', /^\/api\/window\/photos$/, true, createWindowPhoto],
  ['GET', /^\/api\/window\/photos\/(\d+)$/, true, getWindowPhoto],
  ['DELETE', /^\/api\/window\/photos\/(\d+)$/, true, deleteWindowPhoto],
  ['GET', /^\/api\/flower$/, true, getFlowerState],
  ['POST', /^\/api\/flower$/, true, pickFlower],
  ['POST', /^\/api\/flower\/water$/, true, waterFlower],
  ['PATCH', /^\/api\/flower\/color$/, true, setFlowerColor],
  ['POST', /^\/api\/flower\/move$/, true, moveFlowerToGarden],
  ['PUT', /^\/api\/flower\/garden\/visibility$/, true, setGardenVisibility],
  ['GET', /^\/api\/users\/([^/]+)\/garden$/, false, getUserGarden],
  ['GET', /^\/api\/roll$/, true, getRoll],
  ['POST', /^\/api\/roll\/frames$/, true, createRollFrame],
  ['GET', /^\/api\/roll\/frames\/(\d+)\/image$/, true, rollFrameImage],
  ['DELETE', /^\/api\/roll\/frames\/(\d+)$/, true, deleteRollFrame],
  ['POST', /^\/api\/roll\/discard$/, true, discardRoll],
  ['POST', /^\/api\/roll\/publish$/, true, publishRoll],
  ['GET', /^\/api\/push\/key$/, true, pushKey],
  ['POST', /^\/api\/push\/subscribe$/, true, pushSubscribe],
  ['POST', /^\/api\/push\/unsubscribe$/, true, pushUnsubscribe],
  ['POST', /^\/api\/push\/test$/, true, pushTest],
  ['GET', /^\/api\/push\/preferences$/, true, getPushPreferences],
  ['PUT', /^\/api\/push\/preferences$/, true, setPushPreferences],
  ['GET', /^\/api\/me\/media\/lookup$/, true, lookupDuplicateMedia],
  ['GET', /^\/api\/me\/media\/health$/, true, mediaHealth],
  ['GET', /^\/api\/me\/storage$/, true, storageBreakdown],
  ['GET', /^\/api\/health$/, false, publicHealth],
  ['GET', /^\/api\/me\/reports$/, true, myReports],
  ['GET', /^\/api\/reports$/, true, listReports],
  ['POST', /^\/api\/reports$/, true, createReport],
  ['PATCH', /^\/api\/reports\/(\d+)$/, true, updateReport],
  ['GET', /^\/api\/app\/health$/, true, appHealth],
  ['GET', /^\/api\/posts\/(\d+)\/collaborators$/, true, listCollaborators],
  ['POST', /^\/api\/posts\/(\d+)\/collaborators$/, true, addCollaborators],
  ['POST', /^\/api\/posts\/(\d+)\/collaborators\/respond$/, true, respondCollaboration],
  ['DELETE', /^\/api\/posts\/(\d+)\/collaborators\/([^/]+)$/, true, removeCollaborator],
  ['POST', /^\/api\/conversations\/(\d+)\/mute$/, true, muteConversation],
  ['DELETE', /^\/api\/conversations\/(\d+)\/mute$/, true, unmuteConversation],
  ['POST', /^\/api\/reports\/(\d+)\/actions$/, true, createModerationAction],
  ['GET', /^\/api\/me\/moderation$/, true, myModeration],
  ['GET', /^\/api\/appeals$/, true, listMyAppeals],
  ['POST', /^\/api\/appeals$/, true, createAppeal],
  ['GET', /^\/api\/moderation\/appeals$/, true, listModerationAppeals],
  ['POST', /^\/api\/moderation\/appeals\/(\d+)\/decision$/, true, decideAppeal],
  ['GET', /^\/api\/moderation\/history$/, true, moderationHistory],
  ['GET', /^\/api\/station$/, true, getStation],
  ['GET', /^\/api\/creator\/station$/, true, getCreatorStation],
  ['PUT', /^\/api\/creator\/station$/, true, updateCreatorStation],
  ['POST', /^\/api\/creator\/station\/media$/, true, uploadStationMedia],
  ['POST', /^\/api\/creator\/station\/media\/upload\/init$/, true, uploadStationInit],
  ['GET', /^\/api\/creator\/station\/media\/upload\/([a-f0-9]+)$/, true, uploadStationStatus],
  ['PUT', /^\/api\/creator\/station\/media\/upload\/([a-f0-9]+)\/part\/(\d+)$/, true, uploadStationPart],
  ['POST', /^\/api\/creator\/station\/media\/upload\/([a-f0-9]+)\/complete$/, true, uploadStationComplete],
  ['DELETE', /^\/api\/creator\/station\/media\/upload\/([a-f0-9]+)$/, true, uploadStationCancel],
  ['DELETE', /^\/api\/creator\/station\/media\/(\d+)$/, true, deleteStationMedia],
  ['GET', /^\/api\/creator\/dashboard$/, true, creatorDashboard],
  ['GET', /^\/api\/creator\/content$/, true, creatorContent],
  ['GET', /^\/api\/creator\/announcements$/, true, listCreatorAnnouncements],
  ['POST', /^\/api\/creator\/announcements$/, true, createAnnouncement],
  ['PATCH', /^\/api\/creator\/announcements\/(\d+)$/, true, updateAnnouncement],
  ['DELETE', /^\/api\/creator\/announcements\/(\d+)$/, true, archiveAnnouncement],
  ['GET', /^\/api\/announcements$/, true, listAnnouncements],
];

const PARAM_KEYS = {
  getProfile: ['username'],
  getUserGarden: ['username'],
  getIdCard: ['username'],
  deleteStationMedia: ['id'],
  uploadStationStatus: ['uploadId'],
  uploadStationPart: ['uploadId', 'part'],
  uploadStationComplete: ['uploadId'],
  uploadStationCancel: ['uploadId'],
  revokeSession: ['sessionId'],
  addFriend: ['username'],
  removeFriend: ['username'],
  removeFriendById: ['id'],
  updateFavorite: ['id'],
  deleteFavorite: ['id'],
  setFavoriteCover: ['category'],
  deleteFavoriteCover: ['category'],
  setFavoriteItemCover: ['id'],
  deleteFavoriteItemCover: ['id'],
  pinChat: ['id'],
  unpinChat: ['id'],
  searchMessages: ['id'],
  conversationMedia: ['id'],
  deleteSaved: ['id'],
  getPoll: ['id'],
  votePoll: ['id'],
  closePoll: ['id'],
  listFriends: ['username'],
  muteUser: ['username'],
  unmuteUser: ['username'],
  getPost: ['id'],
  deletePost: ['id'],
  updatePost: ['id'],
  repostPost: ['id'],
  listHomeReposters: ['id'],
  unrepostPost: ['id'],
  toggleLike: ['id'],
  recordPostView: ['id'],
  getPostInsights: ['id'],
  listPostLikes: ['id'],
  setPostComments: ['id'],
  setPostVisibility: ['id'],
  pinPostHome: ['id'],
  unpinPostHome: ['id'],
  listComments: ['id'],
  addComment: ['id'],
  toggleCommentLike: ['id'],
  listCommentReactions: ['id'],
  setCommentPin: ['id'],
  deleteComment: ['id'],
  deleteSong: ['id'],
  listMessages: ['id'],
  sendMessage: ['id'],
  markRead: ['id'],
  setTyping: ['id'],
  pinMessage: ['id'],
  deleteConversation: ['id'],
  editMessage: ['id'],
  deleteMessage: ['id'],
  reactToMessage: ['id'],
  unpinMessage: ['id'],
  muteConversation: ['id'],
  unmuteConversation: ['id'],
  markNotificationRead: ['id'],
  markNotificationUnread: ['id'],
  dismissNotification: ['id'],
  listCollaborators: ['id'],
  addCollaborators: ['id'],
  respondCollaboration: ['id'],
  removeCollaborator: ['id', 'username'],
  getExport: ['id'],
  downloadExport: ['id'],
  getHashtag: ['tag'],
  followHashtag: ['tag'],
  unfollowHashtag: ['tag'],
  updateReport: ['id'],
  createModerationAction: ['id'],
  decideAppeal: ['id'],
  updateAnnouncement: ['id'],
  archiveAnnouncement: ['id'],
  getWindowPhoto: ['id'],
  deleteWindowPhoto: ['id'],
  rollFrameImage: ['id'],
  deleteRollFrame: ['id'],
};

async function route(request, env, context) {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (request.method === 'POST' && authLimits.has(pathname)) {
    const attempt = await authAttempt(pathname, request.headers.get('CF-Connecting-IP'));
    const [, result] = await env.DB.batch([
      env.DB.prepare(expireAttempts).bind(attempt.now),
      env.DB.prepare(recordAttempt).bind(...attempt.params),
    ]);
    if (!result.meta.changes) return json(429, { error: 'Too many attempts. Please wait a moment.' });
  }

  // Drain one bounded batch of a due Window of the Day push fan-out in the
  // background after the response. Pages Functions have no cron trigger, so
  // this lazy tick plus the optional standalone cron Worker (worker/window-cron.js)
  // keep the daily fan-out moving without blocking any request.
  if (context && typeof context.waitUntil === 'function') {
    try {
      context.waitUntil(tickWindowPush(env, { origin: url.origin }).catch(() => {}));
    } catch { /* ignore */ }
  }

  // Real-time streaming is not available on Pages Functions; the client falls
  // back to polling when this responds with 501.
  if (pathname === '/api/events') {
    return json(501, { error: 'Streaming is not available on this deployment.' });
  }

  const { user, token } = await currentUser(request, env);

  // A deactivated account may only read its own state, reactivate, or log out.
  if (user && user.deactivated_at && !DEACTIVATION_ROUTES.has(pathname)) {
    return json(403, { error: 'This account is deactivated. Reactivate it to continue.' });
  }

  // A suspended account is blocked centrally from every endpoint except the
  // small allowlist needed to read its moderation state, appeal, and manage
  // sessions. Suspension state is read live from the database on every request.
  const moderation = user ? await moderationStateFor(env, user.id) : null;
  if (user && moderation.suspension && !suspensionRouteAllowed(request.method, pathname)) {
    return json(403, { error: 'This account is suspended. You can still view your moderation history and submit an appeal.' });
  }
  // Authenticated activity feeds online status/last-active. Visibility is
  // decided server-side when another viewer reads it, never by the client.
  if (user && !moderation.suspension) await touchPresence(env, user.id, token);

  for (const [method, pattern, needsAuth, handler] of routes) {
    if (request.method !== method) continue;
    const match = pattern.exec(pathname);
    if (!match) continue;
    if (needsAuth && !user) return json(401, { error: 'Please sign in first.' });
    if (user && moderation && moderation.restriction && RESTRICTED_HANDLERS.has(handler.name)) {
      return json(403, { error: 'Your account is restricted from posting or sending content right now.' });
    }
    const keys = PARAM_KEYS[handler.name] || [];
    const params = {};
    keys.forEach((key, i) => {
      params[key] = match[i + 1];
    });
    return handler(request, env, { user, token, params, url, context });
  }

  return json(404, { error: 'Not found.' });
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    return await route(request, env, context);
  } catch (error) {
    if (error instanceof HttpError) {
      const payload = { error: error.message };
      if (error.code) payload.code = error.code;
      return json(error.status, payload);
    }
    console.error('[pixelgram] api error:', error);
    return json(500, { error: 'Something went wrong on our side.' });
  }
}
