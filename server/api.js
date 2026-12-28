import {
  newRecoveryCode, recoveryHash, findRecoveryUser, replaceRecoveryCode, resetWithCode, revokeOnPasswordUpdate,
  authLimits, authAttempt, expireAttempts, recordAttempt, authCookie, changeWithPassword,
} from '../functions/_lib/auth.js';
import { join, basename } from 'node:path';
import {
  writeFileSync, appendFileSync, readFileSync, unlinkSync, statSync, readdirSync,
  renameSync, mkdirSync, rmSync,
} from 'node:fs';
import { buildZip, collectExport } from '../shared/export.js';
import { homeFeed, homeReposters } from '../functions/_lib/home-feed.js';
import { parseHashtags, cleanHashtag, normalizeHashtag } from '../shared/hashtags.js';
import { sanitizeWeather, postSerial, normalizeClip, MAX_CLIP_SECONDS } from '../shared/postdna.js';
import { inspectPostVideo, inspectPostVideoRanges, resolvePostVideoMeta, MAX_POST_VIDEO_BYTES } from '../shared/video.js';
import {
  stationPosition, stationTotalDuration, parseStationItemRef, stationItemKey,
  MAX_STATION_VIDEO_BYTES, MAX_STATION_AUDIO_BYTES, MAX_STATION_MEDIA_BYTES, MAX_STATION_UPLOAD_BYTES,
  STATION_FULL_MESSAGE, STATION_VIDEO_TOO_LARGE_MESSAGE, UPLOAD_TOO_LARGE_MESSAGE, UPLOAD_STORAGE_FAILED_MESSAGE,
  STATION_ERROR_CODES, STATION_UPLOAD_PART_BYTES, STATION_UPLOAD_SESSION_TTL_MS, MAX_STATION_COMPLETE_BYTES,
  MAX_STATION_POSTER_BYTES, STATION_UPLOAD_INVALID_MESSAGE, STATION_UPLOAD_PART_INVALID_MESSAGE,
  STATION_UPLOAD_PART_TOO_LARGE_MESSAGE, STATION_UPLOAD_INCOMPLETE_MESSAGE, STATION_UPLOAD_SIZE_MISMATCH_MESSAGE,
  STATION_UPLOAD_EXPIRED_MESSAGE, validateStationUploadDeclaration, stationUploadDeclarationError,
  stationUploadPartCount, stationUploadExpectedPartLength, decodeStationPoster,
} from '../shared/station.js';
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
} from '../shared/moderation.js';
import {
  loadVapid, deliverPush, parsePushPrefs, mergePushPrefs, pushPrefsParams, normalizeLang,
  notificationPushType, messageNotification, commentNotification, friendNotification,
  testNotification, windowOfDayNotification, rollDevelopedNotification, PUSH_LANGS,
} from '../shared/webpush.js';
import {
  tehranDayKey, addDays, windowAtForDay, isWindowPhotoLate,
  WINDOW_LATE_AFTER_MS, WINDOW_CAPTION_MAX, WINDOW_MAX_IMAGE_BYTES, WINDOW_PAGE_SIZE, WINDOW_PUSH_BATCH,
  WINDOW_DAILY_LIMIT, WINDOW_LIMIT_MESSAGE,
} from '../shared/window.js';
import {
  FLOWER_PLANT_MAX, FLOWER_BUD_MAX, FLOWER_BLOOM_AT, FLOWER_SPECIES, FLOWER_COLORS,
  FLOWER_GARDEN_VISIBILITY, isValidFlowerSpecies, isValidFlowerColor, isValidFlowerVisibility,
  flowerBadgeSubquery, flowerBadgeFromRow, flowerBadgeFromValue, flowerClientView,
} from '../shared/flowers.js';
import {
  ROLL_SIZE, ROLL_MAX_FRAME_BYTES, ROLL_STATUS, ROLL_ACTIVE_STATUSES,
} from '../shared/roll.js';
import { stripImageMetadata } from '../shared/imagestrip.js';
import {
  HttpError,
  USERNAME_RE,
  EMAIL_RE,
  randomToken,
  hashPassword,
  verifyPassword,
  parseCookies,
  readJson,
  readBody,
  parseMultipart,
  detectImage,
  detectAudio,
  clampText,
  toStringId,
} from './util.js';
import { db, DATA_DIR, UPLOAD_DIR, now } from './db.js';
import * as sse from './sse.js';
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
} from '../shared/v10.js';

const SESSION_COOKIE = 'pg_session';
/* A long-lived, HttpOnly per-browser id groups the sessions that belong to one
 * device, so the account switcher can list and re-select them without storing
 * any token in JavaScript. It grants nothing on its own: a switch still needs a
 * live, unexpired session for the chosen account. */
const DEVICE_COOKIE = 'pg_device';
const SESSION_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days
const DEVICE_TTL = 365 * 24 * 60 * 60 * 1000; // one year
/* While deactivated, only these endpoints stay available so the owner can see
 * their state, log out, or reactivate. Everything else is refused centrally. */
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
  'pinMessage', 'unpinMessage', 'setTyping', 'markRead',
  'createReport', 'saveMessage', 'createFavorite', 'updateFavorite',
  'setFavoriteItemCover', 'setFavoriteCover', 'votePoll', 'closePoll',
  'updateCreatorStation', 'uploadStationMedia', 'deleteStationMedia',
  'uploadStationInit', 'uploadStationPart', 'uploadStationComplete', 'uploadStationCancel',
  'createWindowPhoto', 'deleteWindowPhoto',
  'createRollFrame', 'deleteRollFrame', 'discardRoll', 'publishRoll',
]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_POSTER_BYTES = 1_800_000;
const MAX_AVATAR_BYTES = 6 * 1024 * 1024;
const MAX_AUDIO_BYTES = 5_000_000; // Songs are stored as files on the dev server.
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // Hard cap for every Direct attachment.
const ATTACHMENT_KINDS = new Set(['image', 'video', 'audio', 'voice', 'videoNote', 'file']);
// A carousel is one post; 20 lets a published Roll of 20 become one film-strip
// post. Cloudflare batch-inserts the slides in one D1 call.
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

/* Post music: a standalone Music Post or an optional clip on an image post.
 * Titles/credits are short; a clip is 30–45s (default 30) and never longer
 * than 45s. Nothing here downloads or re-encodes on the server. */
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

/** The reaction set shared by direct messages. Deliberately mirrors the like
 *  styles (heart/star/sparkle/thumbs up) but is stored separately, and never
 *  includes the retired "smile". */
const MESSAGE_REACTIONS = ['heart', 'star', 'sparkle', 'thumbsUp'];

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const json = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
};

const USER_SELECT = `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u`;
const userRow = (id) => db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(id);
const userByName = (username) =>
  db.prepare(`${USER_SELECT} WHERE u.username = ? COLLATE NOCASE`).get(username);

/** Uploaded keys live under /img/; seeded assets are already absolute paths. */
const mediaUrl = (value) => {
  if (!value) return null;
  const text = String(value);
  return text.startsWith('/') || text.startsWith('data:') || text.startsWith('http') ? text : `/img/${text}`;
};

function publicUser(row, viewerId) {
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
    ...(viewerId === row.id ? (() => {
      const moderation = moderationStateFor(row.id);
      return {
        hideCreatorBadge: Number(row.creator_hidden) === 1,
        deactivated: !!row.deactivated_at,
        readReceipts: row.read_receipts === undefined || row.read_receipts === null
          ? true : !!Number(row.read_receipts),
        typingIndicators: row.typing_indicators === undefined || row.typing_indicators === null
          ? true : !!Number(row.typing_indicators),
        linkPreviews: row.link_previews === undefined || row.link_previews === null
          ? true : !!Number(row.link_previews),
        mentionNotifications: row.mention_notifications === undefined || row.mention_notifications === null
          ? true : !!Number(row.mention_notifications),
        ...presenceSettingsFor(row.id),
        // The stable creator identity (the Saber account) may pin Home posts.
        canPinHome: Number(row.is_creator) === 1,
        suspended: !!moderation.suspension,
        restricted: !!moderation.restriction,
      };
    })() : {}),
  };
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

/** Optional post music, or null when the post has none. Never invents data:
 *  a missing audio key means there is no track to play. */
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

/** The one active Home pin, stored as a small `meta` key (no new table). */
const HOME_PIN_KEY = 'home_pin';

function homePinId() {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(HOME_PIN_KEY);
  const id = row ? Number(row.value) : 0;
  return Number.isInteger(id) && id > 0 ? id : null;
}

function setHomePin(id) {
  db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(HOME_PIN_KEY, String(id));
}

/** Clear the pin only when it points at `id` (or unconditionally without one). */
function clearHomePin(id) {
  if (id === undefined || id === null) {
    db.prepare('DELETE FROM meta WHERE key = ?').run(HOME_PIN_KEY);
    return;
  }
  if (homePinId() === Number(id)) db.prepare('DELETE FROM meta WHERE key = ?').run(HOME_PIN_KEY);
}

/** The stable identity of the Saber account is its creator flag, not a
 *  display name or a client-supplied username. */
const canPinHome = (user) => !!user && Number(user.is_creator) === 1;

/** Server-side creator gate for every creator/moderation endpoint. Never
 *  trusts a username, role field or request body. */
function requireCreator(user, message = 'Only the creator can do that.') {
  if (!canPinHome(user)) throw new HttpError(403, message);
  return user;
}

/** The current restriction/suspension rows for one account. Both are read
 *  live from the additive moderation tables, so they survive process restarts
 *  and work identically under Node and Cloudflare. */
function moderationStateFor(userId) {
  if (!userId) return { suspension: null, restriction: null };
  try {
    const rows = db.prepare(
      `SELECT * FROM user_restrictions
        WHERE user_id = ? AND lifted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
        ORDER BY id DESC`,
    ).all(userId, now());
    let suspension = null;
    let restriction = null;
    for (const row of rows) {
      if (row.kind === 'suspension' && !suspension) suspension = row;
      if (row.kind === 'restriction' && !restriction) restriction = row;
    }
    return { suspension, restriction };
  } catch {
    // A database that has not run the additive migration yet has no rows of
    // either kind, so everyone is unrestricted rather than locked out.
    return { suspension: null, restriction: null };
  }
}

/** SQL predicate that hides posts removed by moderation until an accepted
 *  appeal restores them. Every feed/profile/post query includes it. */
const livePostClause = (alias = 'p') =>
  `NOT EXISTS (SELECT 1 FROM post_removals prm WHERE prm.post_id = ${alias}.id AND prm.restored_at IS NULL)`;

function postIsRemoved(postId) {
  const row = db
    .prepare('SELECT 1 AS x FROM post_removals WHERE post_id = ? AND restored_at IS NULL LIMIT 1')
    .get(postId);
  return !!row;
}

/* ------------------------------------------------------------------ */
/* Version 10.0.0: presence, ID cards, quotes and locations         */
/* ------------------------------------------------------------------ */

function mutedEither(viewerId, targetId) {
  if (!viewerId || !targetId || Number(viewerId) === Number(targetId)) return false;
  return isMuted(viewerId, targetId) || isMuted(targetId, viewerId);
}

function presenceSettingsFor(userId) {
  const row = db
    .prepare('SELECT show_online, show_last_active, last_active_at FROM user_presence_settings WHERE user_id = ?')
    .get(userId);
  return {
    showOnline: row ? !!Number(row.show_online) : true,
    showLastActive: row ? !!Number(row.show_last_active) : true,
    lastActiveAt: row && row.last_active_at !== null && row.last_active_at !== undefined
      ? Number(row.last_active_at) : null,
  };
}

/** Server-computed presence for one viewer. `online` is null when the owner
 *  hides it; `lastActiveAt` is null when hidden. Mutes in either direction and
 *  deleted/deactivated accounts always hide both. */
function presenceViewFor(targetId, viewerId) {
  const target = userRow(targetId);
  const self = !!viewerId && Number(viewerId) === Number(targetId);
  if (!target || target.deleted_at || target.deactivated_at) {
    return { online: self ? false : null, lastActiveAt: null };
  }
  const settings = presenceSettingsFor(targetId);
  const muted = !self && viewerId ? mutedEither(viewerId, targetId) : false;
  const showOnline = !muted && settings.showOnline;
  const showLastActive = !muted && settings.showLastActive;
  const online = showOnline && settings.lastActiveAt !== null && now() - settings.lastActiveAt <= ONLINE_WINDOW_MS;
  return {
    online: showOnline ? online : null,
    lastActiveAt: showLastActive ? settings.lastActiveAt : null,
    ...(self ? { showOnline: settings.showOnline, showLastActive: settings.showLastActive } : {}),
  };
}

/** Record the signed-in account's activity, throttled to one write per minute.
 *  The raw activity clock is always kept so switching a privacy toggle back on
 *  has an accurate last-active time; visibility is applied only when reading. */
function touchPresence(userId, token) {
  if (!userId) return;
  const stamp = now();
  const row = db.prepare('SELECT last_active_at FROM user_presence_settings WHERE user_id = ?').get(userId);
  if (!row) {
    db.prepare(
      `INSERT OR IGNORE INTO user_presence_settings (user_id, show_online, show_last_active, last_active_at, updated_at)
       VALUES (?, 1, 1, ?, 0)`,
    ).run(userId, stamp);
  } else if (!row.last_active_at || stamp - Number(row.last_active_at) >= ACTIVITY_TOUCH_MS) {
    db.prepare('UPDATE user_presence_settings SET last_active_at = ? WHERE user_id = ?').run(stamp, userId);
  }
  if (token) {
    db.prepare(
      `UPDATE session_meta SET last_seen_at = ?
        WHERE session_token = ? AND (last_seen_at = 0 OR last_seen_at <= ?)`,
    ).run(stamp, token, stamp - ACTIVITY_TOUCH_MS);
  }
}

function ensureIdCard(userId) {
  let row = db.prepare('SELECT * FROM user_id_cards WHERE user_id = ?').get(userId);
  if (row) return row;
  const stamp = now();
  for (let attempt = 0; attempt < 5 && !row; attempt += 1) {
    db.prepare(
      'INSERT OR IGNORE INTO user_id_cards (user_id, public_id, tagline, updated_at) VALUES (?, ?, ?, ?)',
    ).run(userId, randomPublicId(), '', stamp);
    row = db.prepare('SELECT * FROM user_id_cards WHERE user_id = ?').get(userId);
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

/** A post may only be quoted while it is live and its author is available.
 *  Mutes in either direction are treated like blocks and refuse the quote. */
function validateQuotedPost(userId, quotedId) {
  const row = db
    .prepare(
      `SELECT p.id, p.user_id, u.deleted_at, u.deactivated_at,
              EXISTS(SELECT 1 FROM post_videos pv WHERE pv.post_id = p.id) AS has_video
         FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?`,
    )
    .get(quotedId);
  if (!row || row.deleted_at || row.deactivated_at || postIsRemoved(quotedId)) {
    throw new HttpError(404, 'That post is unavailable to quote.');
  }
  if (Number(row.has_video)) {
    throw new HttpError(400, 'Video posts cannot be quoted.');
  }
  if (mutedEither(userId, row.user_id)) {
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
    try { candidate = JSON.parse(candidate); } catch { throw new HttpError(400, 'Choose a valid place name.'); }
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

function savePostLocation(postId, location) {
  db.prepare('DELETE FROM post_locations WHERE post_id = ?').run(postId);
  if (!location) return;
  db.prepare('INSERT INTO post_locations (post_id, label, detail, created_at) VALUES (?, ?, ?, ?)')
    .run(postId, location.label, location.detail || '', now());
}

function quoteViewFromRow(row, viewerId = null) {
  if (!row.quote_json) return null;
  let raw;
  try { raw = JSON.parse(row.quote_json); } catch { return null; }
  if (!raw || raw.quotedPostId === null || raw.quotedPostId === undefined) return null;
  if (!Number(raw.available)) return { available: false, postId: Number(raw.quotedPostId) };
  const article = raw.articleBody
    ? { title: raw.articleTitle || '', body: raw.articleBody }
    : null;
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
}

const QUOTE_JSON_SQL = `(SELECT json_object(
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
  WHERE pq.post_id = p.id) AS quote_json`;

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
    pollId: row.poll_id || null,
    spoiler: {
      enabled: !!Number(row.spoiler_flag || 0),
      label: SPOILER_LABELS.has(row.spoiler_label) ? row.spoiler_label : '',
      labelText: row.spoiler_label_text || '',
    },
    context: postContext(row),
    collaborators: collaboratorsFrom(row, viewerId),
    location: row.location_label
      ? { label: row.location_label, detail: row.location_detail || '' }
      : null,
    quote: quoteViewFromRow(row, viewerId),
    pinnedHome: pinnedId !== null && Number(row.id) === Number(pinnedId),
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      avatar: row.deleted_at ? null : mediaUrl(row.avatar),
      avatarCrop: row.deleted_at ? null : cropValue(row.avatar_crop),
      isCreator: creatorDisplay(row.is_creator, row.creator_hidden, viewerId, row.user_id).isCreator,
      role: creatorDisplay(row.is_creator, row.creator_hidden, viewerId, row.user_id).role,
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

/** A repost as it appears in a feed or profile: the resharer, an optional
 *  note, and the original post (unchanged, so its likes/comments apply). */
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
      role: reposterCreator.role,
      flowerBadge: flowerBadgeFromRow(row, 'reposter_flower_json'),
      deleted: !!row.reposter_deleted_at,
    },
    post: postView(row, null, viewerId),
  };
}

/** Build the reaction summary ({ counts, mine, total }) for a set of messages
 *  in a single query, so a whole page of chat costs one lookup. */
function reactionsForMessages(ids, viewerId) {
  const map = new Map();
  if (!ids.length) return map;
  const marks = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT message_id, user_id, reaction FROM message_reactions WHERE message_id IN (${marks})`)
    .all(...ids);
  for (const row of rows) {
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
function listPinned(conversationId) {
  return db
    .prepare(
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
    .all(conversationId, conversationId, MAX_PINNED)
    .map((row) => ({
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

/** Lowercased @names in a piece of text, without matching e-mail addresses. */
function mentionNames(text) {
  const source = String(text || '');
  const names = new Set();
  MENTION_RE.lastIndex = 0;
  let match;
  while ((match = MENTION_RE.exec(source))) names.add(match[2].toLowerCase());
  return [...names];
}

function usersByMentionNames(names) {
  if (!names.length) return [];
  const marks = names.map(() => '?').join(',');
  return db
    .prepare(`SELECT id, username FROM users WHERE deleted_at IS NULL AND username IN (${marks}) COLLATE NOCASE`)
    .all(...names);
}

/** Resolved mentions attached to one item (used so the UI can decide links). */
function mentionsFor(table, column, id) {
  return db
    .prepare(
      `SELECT u.id, u.username FROM ${table} t JOIN users u ON u.id = t.user_id
        WHERE t.${column} = ? AND u.deleted_at IS NULL ORDER BY u.username`,
    )
    .all(id)
    .map((row) => ({ id: row.id, username: row.username }));
}

function mentionNotificationsAllowed(targetId, actorId) {
  const target = db.prepare('SELECT mention_notifications FROM users WHERE id = ?').get(targetId);
  if (!target || Number(target.mention_notifications) === 0) return false;
  const muted = db.prepare('SELECT 1 AS x FROM mutes WHERE user_id = ? AND muted_id = ?').get(targetId, actorId);
  return !muted;
}

/** Keep resolved mention references and mention notifications in sync with a
 *  piece of text. Re-running replaces the item's references, so edits and
 *  duplicate requests never create duplicate notifications. */
function syncMentions(table, column, targetId, text, actorId, {
  notifyMention = true, postId = null, commentId = null, messageId = null, onlyUserIds = null,
} = {}) {
  if (table) {
    db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(targetId);
    const insert = db.prepare(`INSERT OR IGNORE INTO ${table} (${column}, user_id) VALUES (?, ?)`);
    for (const row of usersByMentionNames(mentionNames(text))) insert.run(targetId, row.id);
  }
  if (!notifyMention) return;
  if (postId) db.prepare(`DELETE FROM notifications WHERE type = 'mention' AND post_id = ?`).run(postId);
  if (commentId) db.prepare(`DELETE FROM notifications WHERE type = 'mention' AND comment_id = ?`).run(commentId);
  if (messageId) db.prepare(`DELETE FROM notifications WHERE type = 'mention' AND message_id = ?`).run(messageId);
  for (const row of usersByMentionNames(mentionNames(text))) {
    if (row.id === actorId) continue;
    if (onlyUserIds && !onlyUserIds.includes(row.id)) continue;
    if (!mentionNotificationsAllowed(row.id, actorId)) continue;
    notify(row.id, actorId, 'mention', { postId, commentId, messageId, body: text });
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
    ${QUOTE_JSON_SQL},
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

/* A repost joins the reshared post with the resharer so a feed/profile can
   render both people unambiguously. The two leading `?` mirror POST_SELECT:
   the viewer id for `liked` and for `reposted`. */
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
    ${QUOTE_JSON_SQL},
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

const CONV_PARAMS = (viewerId) => [viewerId, viewerId, viewerId, viewerId, viewerId];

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

const IMAGE_MIME = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
const AUDIO_MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav', webm: 'audio/webm', aac: 'audio/aac' };
const VIDEO_MIME = { mp4: 'video/mp4', webm: 'video/webm', webmv: 'video/webm', ogv: 'video/ogg', avi: 'video/x-msvideo' };

/** Sniff a video container from magic bytes. */
function detectVideo(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.slice(4, 8).toString('ascii') === 'ftyp') return 'mp4';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  if (buf.slice(0, 4).toString('ascii') === 'OggS') return 'ogv';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'AVI ') return 'avi';
  return null;
}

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

/** Pick an extension + MIME from the real bytes, never from the client's word.
 *  Returns null when the declared kind and the payload disagree. */
function sniffAttachment(kind, buffer, name) {
  if (kind === 'image') {
    const ext = detectImage(buffer);
    return ext ? { ext, mime: IMAGE_MIME[ext] } : null;
  }
  if (kind === 'video' || kind === 'videoNote') {
    const ext = detectVideo(buffer);
    return ext ? { ext, mime: VIDEO_MIME[ext] } : null;
  }
  if (kind === 'audio' || kind === 'voice') {
    const ext = detectAudio(buffer);
    return ext ? { ext, mime: AUDIO_MIME[ext] } : null;
  }
  // Anything else is a document. It is always served as a binary download, so
  // an uploaded HTML/SVG file can never execute in our origin.
  const ext = extOf(name) || 'bin';
  return { ext, mime: 'application/octet-stream' };
}

/** One query for a whole page of messages, keyed by message id. */
function attachmentsForMessages(ids) {
  const map = new Map();
  if (!ids.length) return map;
  const marks = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT * FROM message_attachments WHERE message_id IN (${marks})`)
    .all(...ids);
  for (const row of rows) map.set(row.message_id, row);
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

/** Validate the client's attachment reference against what really exists on
 *  disk, and re-derive the size so a lie about it can never slip through. */
function normalizeAttachment(input) {
  if (!input || typeof input !== 'object') return null;
  const key = String(input.key || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{3,150}$/.test(key)) return null;
  const kind = ATTACHMENT_KINDS.has(input.kind) ? input.kind : 'file';
  let size = 0;
  try {
    const stat = statSync(join(UPLOAD_DIR, basename(key)));
    if (!stat.isFile()) return null;
    size = stat.size;
  } catch {
    return null;
  }
  if (!size || size > MAX_ATTACHMENT_BYTES) return null;
  const ext = extOf(key);
  const mime = kind === 'file'
    ? 'application/octet-stream'
    : (IMAGE_MIME[ext] || AUDIO_MIME[ext] || VIDEO_MIME[ext] || 'application/octet-stream');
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

function saveAttachment(buffer, ext, kind) {
  // local dev serves by extension, so give WebM video its own alias
  const suffix = (kind === 'video' || kind === 'videoNote') && ext === 'webm' ? 'webmv' : ext;
  const key = `dm_${randomToken(8)}.${suffix}`;
  writeFileSync(join(UPLOAD_DIR, key), buffer);
  return key;
}

function conversationView(row, viewerId) {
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
      presence: row.deleted_at ? { online: null, lastActiveAt: null } : presenceViewFor(row.other_id, viewerId),
    },
    lastMessage: row.last_body || row.last_kind
      ? { body: row.last_body || '', kind: row.last_kind || null, createdAt: row.last_at, mine: row.last_sender === viewerId }
      : null,
    unread: Number(row.unread) || 0,
    // "Seen" is only revealed when the other person shares read receipts.
    otherLastReadAt: receiptsOn ? Number(row.other_last_read_at) || 0 : 0,
    otherTyping: typingOn && row.other_typing_until ? Number(row.other_typing_until) > now() : false,
    muted: !!row.muted,
    updatedAt: row.last_message_at,
  };
}

function conversationById(id, viewerId) {
  const row = db
    .prepare(`${CONV_SELECT} WHERE c.id = ? AND (c.user_a = ? OR c.user_b = ?)`)
    .get(...CONV_PARAMS(viewerId), id, viewerId, viewerId);
  if (!row) return null;
  return conversationView(row, viewerId);
}

/* ------------------------------------------------------------------ */
/* Private self-chat ("Saved Messages")                                */
/* ------------------------------------------------------------------ */

/** The owner's private self-conversation. It is an ordinary 1:1 conversation
 *  whose two participants are the same account, so Saved Messages needs no
 *  second user account. Created lazily on first use. */
function selfConversation(userId) {
  let row = db
    .prepare('SELECT * FROM conversations WHERE user_a = ? AND user_b = ?')
    .get(userId, userId);
  if (!row) {
    const at = now();
    const result = db
      .prepare('INSERT INTO conversations (user_a, user_b, created_at, last_message_at) VALUES (?, ?, ?, ?)')
      .run(userId, userId, at, at);
    row = db.prepare('SELECT * FROM conversations WHERE id = ?').get(Number(result.lastInsertRowid));
  }
  return row;
}

const selfConversationOf = (conversationId) => db
  .prepare('SELECT * FROM conversations WHERE id = ? AND user_a = user_b')
  .get(conversationId);

/** Bring any pre-existing saved items into the self-chat so nothing a user
 *  already saved becomes unreachable. Idempotent: a saved item is copied only
 *  when no message with the same source id already exists. Items with no source
 *  message id are left to the legacy saved-items view (they cannot be deduped). */
function backfillSavedItems(userId, conversationId) {
  const rows = db.prepare('SELECT * FROM saved_items WHERE owner_id = ?').all(userId);
  if (!rows.length) return;
  const already = db.prepare(
    'SELECT 1 FROM messages WHERE conversation_id = ? AND saved_from_message_id = ? LIMIT 1',
  );
  const insertMessage = db.prepare(
    `INSERT INTO messages
       (conversation_id, sender_id, body, forwarded_from, preview_disabled,
        poll_id, saved_from_message_id, saved_from_conversation_id, created_at)
     VALUES (?, ?, ?, ?, 0, NULL, ?, ?, ?)`,
  );
  const insertAttachment = db.prepare(
    `INSERT INTO message_attachments
       (message_id, kind, key, mime, name, size, width, height, duration, thumb, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let added = 0;
  for (const item of rows) {
    if (!item.source_message_id) continue;
    if (already.get(conversationId, item.source_message_id)) continue;
    const result = insertMessage.run(
      conversationId, userId, item.body || '', item.forwarded_from || '',
      item.source_message_id, item.source_conversation_id || null,
      item.created_at || item.original_created_at || now(),
    );
    const messageId = Number(result.lastInsertRowid);
    const attachment = db.prepare('SELECT * FROM saved_item_attachments WHERE item_id = ?').get(item.id);
    if (attachment) {
      insertAttachment.run(
        messageId, attachment.kind, attachment.key, attachment.mime, attachment.name,
        attachment.size, attachment.width, attachment.height, attachment.duration,
        attachment.thumb, attachment.created_at || now(),
      );
    }
    added += 1;
  }
  if (added) touchConversation(conversationId);
}

/** Return the owner's self-chat, creating it and pulling in any legacy saved
 *  items. Used both by the Saved Messages route and when a message is saved. */
function ensureSelfConversation(userId) {
  const row = selfConversation(userId);
  backfillSavedItems(userId, row.id);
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

function savedConversationById(id, viewerId) {
  const row = db.prepare(`${SAVED_CONV_SELECT} WHERE s.id = ? AND s.owner_id = ?`).get(id, viewerId);
  return row ? savedConversationView(row, viewerId) : null;
}

/** One query for a page of saved-thread messages, keyed by message id. */
function savedAttachmentsForMessages(ids) {
  const map = new Map();
  if (!ids.length) return map;
  const marks = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT * FROM saved_message_attachments WHERE message_id IN (${marks})`)
    .all(...ids);
  for (const row of rows) map.set(row.message_id, row);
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
/* Sessions / auth                                                     */
/* ------------------------------------------------------------------ */

function currentUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return { user: null, token: null };
  const row = db
    .prepare('SELECT * FROM sessions WHERE token = ? AND expires_at > ?')
    .get(token, now());
  if (!row) return { user: null, token: null };
  const user = userRow(row.user_id);
  if (!user || user.deleted_at) return { user: null, token: null };
  return { user, token };
}

/** Safe, coarse request metadata for login activity. The raw User-Agent is
 *  parsed into browser/OS labels and discarded; location comes only from a
 *  platform-provided `cf` object (Cloudflare), never from client headers. */
function sessionRequestMeta(req) {
  const ua = parseUserAgent(req && req.headers ? req.headers['user-agent'] : '');
  const location = cloudflareLocation(req && req.cf ? req.cf : null);
  return { ...ua, location };
}

/** Insert a self-addressed login alert directly. `notify()` ignores self
 *  actions, and an unfamiliar-login notice must always reach the account. */
function createLoginAlert(userId, meta, location) {
  try {
    const result = db
      .prepare(
        `INSERT INTO notifications (user_id, actor_id, type, body, created_at)
         VALUES (?, ?, 'login_alert', ?, ?)`,
      )
      .run(userId, userId, loginAlertBody(meta, location), now());
    const row = db.prepare(`${NOTIF_SELECT} WHERE n.id = ?`).get(Number(result.lastInsertRowid));
    if (row) sse.sendTo(userId, 'notification', { notification: notificationView(row, userId) });
  } catch {
    // A failed notice must never block an otherwise successful sign-in.
  }
}

/** Append a Set-Cookie header without disturbing any already queued on the
 *  response (one request may set both the device and the session cookie). */
function addCookie(res, value) {
  const existing = res.getHeader('set-cookie');
  if (!existing) res.setHeader('set-cookie', value);
  else res.setHeader('set-cookie', Array.isArray(existing) ? [...existing, value] : [existing, value]);
}

const isHttps = (req) => req.socket.encrypted ||
  String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
const sessionCookie = (req, token = '') => authCookie(SESSION_COOKIE, token, token ? SESSION_TTL : 0, isHttps(req));
const deviceCookie = (req, id) => authCookie(DEVICE_COOKIE, id, DEVICE_TTL, isHttps(req));

/** The browser's device id from its cookie, or '' when it has none yet. */
function readDeviceId(req) {
  const value = (parseCookies(req.headers.cookie)[DEVICE_COOKIE] || '').trim();
  return /^[a-f0-9]{16,64}$/.test(value) ? value : '';
}

function startSession(req, res, userId) {
  const token = randomToken(32);
  const existing = readDeviceId(req);
  const deviceId = existing || randomToken(16);
  const stamp = now();
  const meta = sessionRequestMeta(req);
  // Compare against the account's previous sessions before inserting this one.
  // First-ever sign-ins never alert; a known browser/OS or an existing device
  // cookie does not alert; anything else gets an in-app security notice.
  const prior = db
    .prepare(
      `SELECT sm.browser, sm.os, sm.device_label
         FROM session_meta sm JOIN sessions s ON s.token = sm.session_token
        WHERE s.user_id = ? ORDER BY sm.created_at DESC LIMIT 50`,
    )
    .all(userId);
  db.prepare('INSERT INTO sessions (token, user_id, device_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    token,
    userId,
    deviceId,
    stamp,
    stamp + SESSION_TTL,
  );
  db.prepare(
    `INSERT OR REPLACE INTO session_meta
       (session_token, browser, os, device_label, login_location, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(token, meta.browser, meta.os, meta.deviceLabel, meta.location, stamp, stamp);
  db.prepare(
    `INSERT OR IGNORE INTO user_presence_settings (user_id, show_online, show_last_active, last_active_at, updated_at)
     VALUES (?, 1, 1, ?, 0)`,
  ).run(userId, stamp);
  db.prepare('UPDATE user_presence_settings SET last_active_at = ? WHERE user_id = ?').run(stamp, userId);
  if (!existing && prior.length) {
    const familiar = prior.some((row) =>
      row.browser === meta.browser && row.os === meta.os && row.device_label === meta.deviceLabel);
    if (!familiar) createLoginAlert(userId, meta, meta.location);
  }
  // Send the session cookie first: the browser stores every Set-Cookie, and any
  // single-cookie reader still sees the session rather than the device id.
  addCookie(res, sessionCookie(req, token));
  if (!existing || isHttps(req)) addCookie(res, deviceCookie(req, deviceId));
  return token;
}

function endSession(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  const deviceId = readDeviceId(req);
  const current = token ? db.prepare('SELECT user_id FROM sessions WHERE token = ?').get(token) : null;
  if (current && deviceId) {
    // Signing out ends the account on this device, so it no longer appears in
    // the switcher. Other accounts on this device are untouched.
    db.prepare('DELETE FROM sessions WHERE device_id = ? AND user_id = ?').run(deviceId, current.user_id);
  } else if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  addCookie(res, sessionCookie(req));
}

/* ------------------------------------------------------------------ */
/* Uploads                                                             */
/* ------------------------------------------------------------------ */

function saveUpload(file, prefix, maxBytes) {
  if (!file || !file.data || file.data.length === 0) throw new HttpError(400, 'The file is empty.');
  if (file.data.length > maxBytes) throw new HttpError(413, 'That file is too large.');
  const ext = detectImage(file.data);
  if (!ext) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  const filename = `${prefix}_${randomToken(8)}.${ext}`;
  writeFileSync(join(UPLOAD_DIR, filename), file.data);
  return filename;
}

function saveAudio(file, prefix, maxBytes) {
  if (!file || !file.data || file.data.length === 0) throw new HttpError(400, 'Please choose an audio file.');
  if (file.data.length > maxBytes) throw new HttpError(413, 'That song is too large. Please pick one under 5 MB.');
  const ext = detectAudio(file.data);
  if (!ext) throw new HttpError(400, 'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.');
  const filename = `${prefix}_${randomToken(8)}.${ext}`;
  writeFileSync(join(UPLOAD_DIR, filename), file.data);
  return filename;
}

/** Persist a validated creator Video Post or Station video file. Node keeps
 *  uploads as plain files under data/uploads, just like images and audio. */
function savePostVideoFile(file, info, prefix = 'postvideo') {
  // Video WebM uses the .webmv suffix on the dev server, matching the existing
  // video-attachment convention, so /img serves it as video/webm rather than
  // audio/webm. Cloudflare stores the MIME type in the uploads row instead.
  const ext = info.ext === 'webm' ? 'webmv' : info.ext;
  const filename = `${prefix}_${randomToken(8)}.${ext}`;
  writeFileSync(join(UPLOAD_DIR, filename), file.data);
  return filename;
}

/** Audio MIME types by sniffed extension, used for Station audio rows. */
const STATION_AUDIO_MIME = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  webm: 'audio/webm',
  aac: 'audio/aac',
};

function removeUpload(filename) {
  if (!filename) return;
  const text = String(filename);
  if (text.startsWith('/') || text.startsWith('data:') || text.startsWith('http')) return;
  try {
    unlinkSync(join(UPLOAD_DIR, basename(text)));
  } catch {
    /* already gone */
  }
  if (text.startsWith('stationtmp_')) removeStationUploadDir(text);
}

/* ------------------------------------------------------------------ */
/* Media tools: duplicates, health, storage                            */
/* ------------------------------------------------------------------ */

/** A stored upload key is a short, safe filename. Anything else is invalid. */
const MEDIA_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{3,150}$/;

/** True when this key is a real file on this server and safe to reuse. */
function mediaKeyExists(key) {
  if (!key || !MEDIA_KEY_RE.test(String(key))) return false;
  try {
    return statSync(join(UPLOAD_DIR, basename(String(key)))).isFile();
  } catch {
    return false;
  }
}

/** Size in bytes of a stored upload, or 0 when unknown/missing. */
function mediaKeySize(key) {
  try {
    const stat = statSync(join(UPLOAD_DIR, basename(String(key))));
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

/** True when this key is already referenced by something this account owns, so
 *  it may be reused in a new post without uploading the bytes again. */
function ownedMediaKey(userId, key) {
  if (!key || !MEDIA_KEY_RE.test(String(key))) return false;
  const checks = [
    ['SELECT 1 FROM post_media WHERE image = ? AND post_id IN (SELECT id FROM posts WHERE user_id = ?) LIMIT 1', [key, userId]],
    ['SELECT 1 FROM posts WHERE image = ? AND user_id = ? LIMIT 1', [key, userId]],
    ['SELECT 1 FROM message_attachments WHERE key = ? AND message_id IN (SELECT id FROM messages WHERE sender_id = ?) LIMIT 1', [key, userId]],
    ['SELECT 1 FROM songs WHERE (audio = ? OR cover = ?) AND user_id = ? LIMIT 1', [key, key, userId]],
    ['SELECT 1 FROM station_media WHERE (media_key = ? OR image_key = ?) AND user_id = ? LIMIT 1', [key, key, userId]],
    ['SELECT 1 FROM users WHERE avatar = ? AND id = ? LIMIT 1', [key, userId]],
  ];
  for (const [sql, args] of checks) {
    if (db.prepare(sql).get(...args)) return true;
  }
  return false;
}

function normalizeFingerprint(value) {
  const text = String(value || '').trim().toLowerCase();
  return /^[0-9a-f]{16,128}$/.test(text) ? text : '';
}

/** Offer the viewer their own previously uploaded copies of a fingerprint.
 *  Account-scoped: only media referenced by this person's posts and messages. */
function lookupDuplicateMedia(_req, res, { user, url }) {
  const hash = normalizeFingerprint(url.searchParams.get('hash'));
  const matches = [];
  if (hash) {
    for (const row of db.prepare(
      `SELECT pm.id AS media_id, pm.image AS key, pm.width, pm.height, pm.created_at,
              p.id AS post_id, p.caption
         FROM post_media pm JOIN posts p ON p.id = pm.post_id
        WHERE p.user_id = ? AND pm.fingerprint = ?
        ORDER BY pm.id DESC LIMIT 8`,
    ).all(user.id, hash)) {
      matches.push({
        scope: 'post', mediaId: Number(row.media_id), key: row.key,
        postId: Number(row.post_id), label: row.caption || '',
        width: row.width || null, height: row.height || null,
        createdAt: row.created_at, url: `/img/${row.key}`,
      });
    }
    for (const row of db.prepare(
      `SELECT a.message_id, a.key, a.kind, a.size, a.width, a.height, a.created_at, m.conversation_id
         FROM message_attachments a JOIN messages m ON m.id = a.message_id
        WHERE m.sender_id = ? AND a.fingerprint = ?
        ORDER BY a.message_id DESC LIMIT 8`,
    ).all(user.id, hash)) {
      matches.push({
        scope: 'message', messageId: Number(row.message_id), key: row.key,
        conversationId: Number(row.conversation_id), kind: row.kind,
        size: Number(row.size) || 0, width: row.width || null, height: row.height || null,
        createdAt: row.created_at, url: `/img/${row.key}`,
      });
    }
  }
  json(res, 200, { hash, matches });
}

/** Walk everything this account owns and report whether its bytes still exist.
 *  Read-only: a missing file is reported, never deleted or altered. */
function mediaHealth(_req, res, { user }) {
  const items = [];
  const push = (item) => {
    const exists = mediaKeyExists(item.key);
    const invalid = !item.key || !MEDIA_KEY_RE.test(String(item.key));
    items.push({
      ...item,
      size: exists ? mediaKeySize(item.key) : (Number(item.size) || 0),
      status: invalid ? 'invalid' : exists ? 'ok' : 'missing',
    });
  };
  for (const row of db.prepare(
    `SELECT pm.id AS media_id, pm.image AS key, pm.created_at, p.id AS post_id, p.caption
       FROM post_media pm JOIN posts p ON p.id = pm.post_id
      WHERE p.user_id = ? ORDER BY pm.id DESC LIMIT 2000`,
  ).all(user.id)) {
    push({
      id: `post:${row.media_id}`, scope: 'post', kind: 'image', key: row.key,
      refId: Number(row.post_id), label: row.caption || '', createdAt: row.created_at,
    });
  }
  for (const row of db.prepare(
    `SELECT a.message_id, a.key, a.thumb, a.kind, a.size, a.created_at, m.conversation_id
       FROM message_attachments a JOIN messages m ON m.id = a.message_id
      WHERE m.sender_id = ? ORDER BY a.message_id DESC LIMIT 2000`,
  ).all(user.id)) {
    push({
      id: `msg:${row.message_id}`, scope: 'message', kind: row.kind || 'file', key: row.key,
      refId: Number(row.conversation_id), messageId: Number(row.message_id),
      label: '', createdAt: row.created_at,
    });
    if (row.thumb) {
      push({
        id: `msgthumb:${row.message_id}`, scope: 'message-thumb', kind: 'image',
        key: row.thumb, refId: Number(row.conversation_id), messageId: Number(row.message_id),
        label: '', createdAt: row.created_at, size: row.size || 0,
      });
    }
  }
  for (const row of db.prepare(
    'SELECT id, title, audio, cover, created_at FROM songs WHERE user_id = ? ORDER BY id DESC LIMIT 500',
  ).all(user.id)) {
    push({
      id: `song:${row.id}:audio`, scope: 'song', kind: 'audio', key: row.audio,
      refId: Number(row.id), label: row.title || '', createdAt: row.created_at,
    });
    if (row.cover) {
      push({
        id: `song:${row.id}:cover`, scope: 'song-cover', kind: 'image', key: row.cover,
        refId: Number(row.id), label: row.title || '', createdAt: row.created_at,
      });
    }
  }
  try {
    for (const row of db.prepare(
      'SELECT id, kind, title, media_key, media_mime, image_key, created_at FROM station_media WHERE user_id = ? ORDER BY id DESC LIMIT 500',
    ).all(user.id)) {
      push({
        id: `station:${row.id}:media`, scope: 'station-media', kind: row.kind === 'audio' ? 'audio' : 'video',
        key: row.media_key, mime: row.media_mime || undefined, refId: Number(row.id),
        label: row.title || '', createdAt: row.created_at,
      });
      if (row.image_key) {
        push({
          id: `station:${row.id}:image`, scope: 'station-image', kind: 'image', key: row.image_key,
          refId: Number(row.id), label: row.title || '', createdAt: row.created_at,
        });
      }
    }
  } catch {
    // Pre-migration database: no Station media table yet.
  }
  const summary = { total: items.length, ok: 0, missing: 0, invalid: 0 };
  for (const item of items) summary[item.status] += 1;
  json(res, 200, { checkedAt: now(), summary, items });
}

/** A read-only breakdown of the account's own media by rough category. Shared
 *  keys are counted once, and no storage quota is invented. */
function storageBreakdown(_req, res, { user }) {
  const seen = new Map(); // key -> category, so a reused file is counted once
  const counts = { images: 0, media: 0, documents: 0, other: 0 };
  const sizes = { images: 0, media: 0, documents: 0, other: 0 };
  const largest = [];
  let missingSize = 0;

  const add = (key, category, knownSize) => {
    if (!key || seen.has(String(key))) return;
    seen.set(String(key), category);
    counts[category] += 1;
    const size = mediaKeySize(key) || Number(knownSize) || 0;
    if (!size) missingSize += 1;
    else largest.push({ key: String(key), category, size });
    sizes[category] += size;
  };
  const attachmentCategory = (kind) => (
    kind === 'video' || kind === 'videoNote' || kind === 'audio' || kind === 'voice' ? 'media'
      : kind === 'image' ? 'images'
        : kind === 'file' ? 'documents' : 'other'
  );

  for (const row of db.prepare(
    'SELECT image FROM post_media WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)',
  ).all(user.id)) add(row.image, 'images');

  for (const row of db.prepare(
    `SELECT a.kind, a.key, a.thumb, a.size FROM message_attachments a
       JOIN messages m ON m.id = a.message_id WHERE m.sender_id = ?`,
  ).all(user.id)) {
    add(row.key, attachmentCategory(row.kind), row.size);
    if (row.thumb) add(row.thumb, 'images');
  }

  for (const row of db.prepare(
    'SELECT avatar FROM users WHERE id = ?',
  ).all(user.id)) add(row.avatar, 'images');

  for (const row of db.prepare(
    'SELECT audio, cover FROM songs WHERE user_id = ?',
  ).all(user.id)) {
    add(row.audio, 'media');
    add(row.cover, 'images');
  }

  try {
    for (const row of db.prepare(
      'SELECT media_key, image_key, media_size, image_size FROM station_media WHERE user_id = ?',
    ).all(user.id)) {
      add(row.media_key, 'media', row.media_size);
      add(row.image_key, 'images', row.image_size);
    }
  } catch {
    // Pre-migration database: no Station media table yet.
  }

  try {
    for (const row of db.prepare(
      'SELECT image_key FROM window_entries WHERE user_id = ? AND deleted_at IS NULL',
    ).all(user.id)) add(row.image_key, 'images');
  } catch {
    // Pre-migration database: no Window of the Day tables yet.
  }

  try {
    // Every stored roll frame counts toward the account's storage, whether it
    // is still collecting, under review, or published. Keys reused by the
    // published post's media rows are deduplicated by `seen` above.
    for (const row of db.prepare(
      'SELECT image_key FROM roll_frames WHERE user_id = ?',
    ).all(user.id)) add(row.image_key, 'images');
  } catch {
    // Pre-migration database: no Roll of 20 tables yet.
  }

  const total = { count: 0, size: 0 };
  for (const category of Object.keys(counts)) {
    total.count += counts[category];
    total.size += sizes[category];
  }
  largest.sort((a, b) => b.size - a.size);
  json(res, 200, {
    counts, sizes, total,
    // The biggest own files, so a large item can be inspected in one place.
    largest: largest.slice(0, 8),
    // Sizes we could not read (a missing or legacy file) are excluded rather
    // than guessed, so the number is always a floor, never an invention.
    unknownSizes: missingSize,
    checkedAt: now(),
  });
}

/* ------------------------------------------------------------------ */
/* Window of the Day                                                   */
/* ------------------------------------------------------------------ */

const WINDOW_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** SQL predicate that hides window photos removed by moderation until an
 *  accepted appeal restores them. */
const liveWindowClause = (alias = 'wp') =>
  `NOT EXISTS (SELECT 1 FROM window_removals wr WHERE wr.photo_id = ${alias}.id AND wr.restored_at IS NULL)`;

function windowPhotoIsRemoved(photoId) {
  try {
    const row = db
      .prepare('SELECT 1 AS x FROM window_removals WHERE photo_id = ? AND restored_at IS NULL LIMIT 1')
      .get(photoId);
    return !!row;
  } catch {
    return false;
  }
}

function getWindowDay(day) {
  try {
    return db.prepare('SELECT * FROM window_days WHERE day = ?').get(day) || null;
  } catch {
    return null;
  }
}

/** Lazily create the row for one Asia/Tehran day. The random window time is
 *  picked on the first insert and never changes for that day. */
function ensureWindowDay(day) {
  const existing = getWindowDay(day);
  if (existing) return existing;
  const stamp = now();
  const windowAt = windowAtForDay(day);
  db.prepare(
    `INSERT OR IGNORE INTO window_days (day, window_at, notified_at, push_cursor, push_done, created_at)
     VALUES (?, ?, NULL, 0, 0, ?)`,
  ).run(day, windowAt, stamp);
  return getWindowDay(day);
}

/** Which day's window is open (or next) at `stamp`, shared by every user.
 *  A day stays open from its window time until the next day's window time. */
function activeWindowDay(stamp = now()) {
  const today = tehranDayKey(stamp);
  const tomorrow = addDays(today, 1);
  const todayRow = ensureWindowDay(today);
  const tomorrowRow = ensureWindowDay(tomorrow);
  if (stamp >= Number(todayRow.window_at)) {
    return {
      day: today,
      open: true,
      windowAt: Number(todayRow.window_at),
      nextWindowAt: Number(tomorrowRow.window_at),
    };
  }
  const yesterday = addDays(today, -1);
  const yesterdayRow = getWindowDay(yesterday);
  if (yesterdayRow && stamp >= Number(yesterdayRow.window_at)) {
    return {
      day: yesterday,
      open: true,
      windowAt: Number(yesterdayRow.window_at),
      nextWindowAt: Number(todayRow.window_at),
    };
  }
  return {
    day: today,
    open: false,
    windowAt: Number(todayRow.window_at),
    nextWindowAt: Number(todayRow.window_at),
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

const WINDOW_PHOTO_SELECT = `SELECT wp.*, u.username AS author_username, u.display_name AS author_display_name,
         u.avatar AS author_avatar, u.is_creator AS author_is_creator, u.deleted_at AS author_deleted_at,
         ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS author_creator_hidden
    FROM window_entries wp JOIN users u ON u.id = wp.user_id`;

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
function windowOwnPhotoView(row, windowAt) {
  const removed = windowPhotoIsRemoved(row.id);
  const deleted = !!row.deleted_at;
  let removedReason = '';
  if (removed) {
    const removal = db.prepare('SELECT removed_reason FROM window_removals WHERE photo_id = ?').get(row.id);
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

function countVisibleWindowPhotos(day, viewerId, stamp) {
  const { clauses, params } = windowPhotoVisibility(day, viewerId, stamp);
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM window_entries wp JOIN users u ON u.id = wp.user_id WHERE ${clauses.join(' AND ')}`,
  ).get(...params);
  return Number(row && row.n) || 0;
}

/** Quota for one account's day. `unlimited` comes only from the stored
 *  users.is_creator flag, never from a username or client value. Deleted and
 *  moderator-removed entries still count towards the daily limit. */
function windowQuotaFor(userId, day) {
  const account = db.prepare('SELECT is_creator FROM users WHERE id = ?').get(userId);
  const unlimited = Number(account && account.is_creator) === 1;
  const row = db.prepare('SELECT COUNT(*) AS n FROM window_entries WHERE user_id = ? AND day = ?').get(userId, day);
  const used = Number(row && row.n) || 0;
  return {
    unlimited,
    used,
    limit: unlimited ? null : WINDOW_DAILY_LIMIT,
    remaining: unlimited ? null : Math.max(0, WINDOW_DAILY_LIMIT - used),
  };
}

function windowStateFor(userId, stamp = now()) {
  const active = activeWindowDay(stamp);
  const mineRows = db
    .prepare('SELECT * FROM window_entries WHERE user_id = ? AND day = ? ORDER BY id ASC')
    .all(userId, active.day);
  const quota = windowQuotaFor(userId, active.day);
  return {
    serverNow: stamp,
    day: active.day,
    open: active.open,
    windowAt: active.windowAt,
    lateAfter: active.windowAt + WINDOW_LATE_AFTER_MS,
    nextWindowAt: active.nextWindowAt,
    late: active.open && isWindowPhotoLate(stamp, active.windowAt),
    mine: mineRows.map((row) => windowOwnPhotoView(row, active.windowAt)),
    used: quota.used,
    limit: quota.limit,
    remaining: quota.remaining,
    count: countVisibleWindowPhotos(active.day, userId, stamp),
    canSubmit: active.open && (quota.unlimited || quota.used < WINDOW_DAILY_LIMIT),
  };
}

/** Tiny badge state for the Home header dot. Rides on /api/sync so the
 *  header adds no polling request of its own. Returns null on a database
 *  that has not received migration 20270102 yet. */
function windowBadgeFor(userId, stamp = now()) {
  try {
    const active = activeWindowDay(stamp);
    const quota = windowQuotaFor(userId, active.day);
    return {
      open: !!active.open,
      canSubmit: !!active.open && (quota.unlimited || quota.used < WINDOW_DAILY_LIMIT),
    };
  } catch {
    return null;
  }
}

function getWindowState(_req, res, { user }) {
  json(res, 200, { window: windowStateFor(user.id) });
}

function listWindowPhotos(_req, res, { user, url }) {
  const stamp = now();
  const active = activeWindowDay(stamp);
  const requested = String(url.searchParams.get('day') || '');
  const day = WINDOW_DAY_RE.test(requested) ? requested : active.day;
  const dayRow = day === active.day ? { window_at: active.windowAt } : getWindowDay(day);
  const windowAt = dayRow ? Number(dayRow.window_at) : null;
  const limit = Math.min(48, Math.max(1, Number(url.searchParams.get('limit')) || WINDOW_PAGE_SIZE));
  const before = Number(url.searchParams.get('before')) || null;
  const { clauses, params } = windowPhotoVisibility(day, user.id, stamp);
  if (before) {
    clauses.push('wp.id < ?');
    params.push(before);
  }
  const rows = db.prepare(
    `${WINDOW_PHOTO_SELECT}
      WHERE ${clauses.join(' AND ')}
      ORDER BY wp.id DESC LIMIT ?`,
  ).all(...params, limit);
  const nextBefore = rows.length === limit ? Number(rows[rows.length - 1].id) : null;
  json(res, 200, {
    day,
    windowAt,
    photos: rows.map((row) => windowPhotoView(row, user.id, windowAt)),
    nextBefore,
    count: countVisibleWindowPhotos(day, user.id, stamp),
  });
}

function getWindowPhoto(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = id ? db.prepare('SELECT * FROM window_entries WHERE id = ?').get(id) : null;
  if (!row || row.deleted_at) throw new HttpError(404, 'That window photo is gone.');
  const dayRow = getWindowDay(row.day);
  const windowAt = dayRow ? Number(dayRow.window_at) : null;
  const { clauses, params: queryParams } = windowPhotoVisibility(row.day, user.id, now());
  clauses.push('wp.id = ?');
  queryParams.push(id);
  const visible = db.prepare(
    `${WINDOW_PHOTO_SELECT}
      WHERE ${clauses.join(' AND ')} LIMIT 1`,
  ).get(...queryParams);
  if (!visible) throw new HttpError(404, 'That window photo is gone.');
  json(res, 200, { photo: windowPhotoView(visible, user.id, windowAt) });
}

async function createWindowPhoto(req, res, { user }) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) {
    throw new HttpError(400, 'Choose a photo from your window.');
  }
  const { buffer: raw, tooLarge } = await readUploadBody(req, WINDOW_MAX_IMAGE_BYTES + 128 * 1024);
  if (tooLarge) throw new HttpError(413, 'That photo is too large. Please choose one under 1.8 MB.');
  const parsed = parseMultipart(raw, contentType);
  const file = parsed.files.find((item) => (item.name === 'image' || item.name === 'photo') && item.data && item.data.length)
    || parsed.files.find((item) => item.data && item.data.length);
  if (!file) throw new HttpError(400, 'Choose a photo from your window.');
  if (file.data.length > WINDOW_MAX_IMAGE_BYTES) {
    throw new HttpError(413, 'That photo is too large. Please choose one under 1.8 MB.');
  }
  if (!detectImage(file.data)) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  const caption = clampText(String(parsed.fields.caption ?? '').replace(/\s+/g, ' '), WINDOW_CAPTION_MAX);
  const stamp = now();
  const state = windowStateFor(user.id, stamp);
  if (!state.open) throw new HttpError(403, 'The window is not open right now.', 'WINDOW_CLOSED');
  if (!state.canSubmit) throw new HttpError(409, WINDOW_LIMIT_MESSAGE, 'WINDOW_LIMIT_REACHED');
  // Second line of defence after the client canvas re-encode: remove EXIF/GPS
  // and text metadata containers before the bytes are stored.
  const stripped = stripImageMetadata(file.data);
  if (!detectImage(stripped)) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  const key = saveUpload({ data: Buffer.from(stripped) }, 'window', WINDOW_MAX_IMAGE_BYTES);
  let photoId;
  try {
    // Read the unlimited flag from users.is_creator and enforce the daily limit
    // inside this single atomic insert, so two simultaneous uploads cannot both
    // slip past the count. All rows count, including deleted/removed ones.
    const account = db.prepare('SELECT is_creator FROM users WHERE id = ?').get(user.id);
    const unlimited = Number(account && account.is_creator) === 1 ? 1 : 0;
    const result = db.prepare(
      `INSERT INTO window_entries (user_id, day, image_key, caption, created_at)
       SELECT ?, ?, ?, ?, ?
        WHERE ? = 1
           OR (SELECT COUNT(*) FROM window_entries WHERE user_id = ? AND day = ?) < ?`,
    ).run(user.id, state.day, key, caption, stamp, unlimited, user.id, state.day, WINDOW_DAILY_LIMIT);
    if (Number(result.changes) === 0) {
      throw new HttpError(409, WINDOW_LIMIT_MESSAGE, 'WINDOW_LIMIT_REACHED');
    }
    photoId = Number(result.lastInsertRowid);
  } catch (error) {
    removeUpload(key);
    throw error;
  }
  const row = db.prepare(`${WINDOW_PHOTO_SELECT} WHERE wp.id = ?`).get(photoId);
  json(res, 201, {
    photo: windowPhotoView(row, user.id, state.windowAt),
    window: windowStateFor(user.id),
  });
}

function deleteWindowPhoto(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = id ? db.prepare('SELECT * FROM window_entries WHERE id = ?').get(id) : null;
  if (!row || row.deleted_at) throw new HttpError(404, 'That window photo is gone.');
  if (Number(row.user_id) !== Number(user.id)) throw new HttpError(403, 'That is not your window photo.');
  db.prepare('UPDATE window_entries SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(now(), id);
  removeUpload(row.image_key);
  json(res, 200, { ok: true, window: windowStateFor(user.id) });
}

/* ------------------------------------------------------------------ */
/* My Flower                                                           */
/* ------------------------------------------------------------------ */

function flowerVisibilityFor(userId) {
  const row = db.prepare('SELECT visibility FROM flower_garden_settings WHERE user_id = ?').get(userId);
  return row && isValidFlowerVisibility(row.visibility)
    ? row.visibility
    : FLOWER_GARDEN_VISIBILITY.ONLY_ME;
}

function flowerStateFor(userId, stamp = now()) {
  const today = tehranDayKey(stamp);
  const activeRow = db
    .prepare('SELECT * FROM user_flowers WHERE user_id = ? AND moved_at IS NULL')
    .get(userId) || null;
  const gardenRows = db
    .prepare('SELECT * FROM user_flowers WHERE user_id = ? AND moved_at IS NOT NULL ORDER BY moved_at DESC, id DESC')
    .all(userId);
  return {
    today,
    active: flowerClientView(activeRow, today),
    garden: gardenRows.map((row) => flowerClientView(row, today)),
    visibility: flowerVisibilityFor(userId),
  };
}

function getFlowerState(_req, res, { user }) {
  json(res, 200, { flower: flowerStateFor(user.id) });
}

async function pickFlower(req, res, { user }) {
  const body = await readJson(req);
  const species = String(body.species ?? '');
  if (!isValidFlowerSpecies(species)) throw new HttpError(400, 'Choose a valid flower.', 'FLOWER_INVALID_SPECIES');
  const stamp = now();
  const result = db.prepare(
    `INSERT INTO user_flowers
       (user_id, species, color, water_count, last_watered_day, planted_at, created_at, updated_at)
     SELECT ?, ?, 'natural', 0, '', ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM user_flowers WHERE user_id = ? AND moved_at IS NULL)`,
  ).run(user.id, species, stamp, stamp, stamp, user.id);
  if (Number(result.changes) === 0) {
    throw new HttpError(409, 'You already have a flower growing.', 'FLOWER_ACTIVE_EXISTS');
  }
  json(res, 201, { flower: flowerStateFor(user.id) });
}

function waterFlower(_req, res, { user }) {
  const stamp = now();
  const today = tehranDayKey(stamp);
  const result = db.prepare(
    `UPDATE user_flowers
        SET water_count = water_count + 1,
            last_watered_day = ?,
            bloomed_at = CASE WHEN water_count + 1 >= ? AND bloomed_at IS NULL THEN ? ELSE bloomed_at END,
            updated_at = ?
      WHERE user_id = ? AND moved_at IS NULL AND water_count < ? AND last_watered_day <> ?`,
  ).run(today, FLOWER_BLOOM_AT, stamp, stamp, user.id, FLOWER_BLOOM_AT, today);
  if (Number(result.changes) === 0) {
    const active = db.prepare('SELECT * FROM user_flowers WHERE user_id = ? AND moved_at IS NULL').get(user.id);
    if (!active) throw new HttpError(404, 'You do not have a flower growing.', 'FLOWER_NONE');
    if (Number(active.water_count) >= FLOWER_BLOOM_AT) {
      throw new HttpError(409, 'This flower is already in bloom.', 'FLOWER_BLOOMED');
    }
    if (active.last_watered_day === today) {
      throw new HttpError(409, 'You already watered this flower today.', 'FLOWER_ALREADY_WATERED');
    }
    throw new HttpError(409, 'This flower cannot be watered right now.', 'FLOWER_NOT_WATERABLE');
  }
  json(res, 200, { flower: flowerStateFor(user.id) });
}

async function setFlowerColor(req, res, { user }) {
  const body = await readJson(req);
  const color = String(body.color ?? '');
  if (!isValidFlowerColor(color)) throw new HttpError(400, 'Choose a valid colour.', 'FLOWER_INVALID_COLOR');
  const result = db.prepare(
    'UPDATE user_flowers SET color = ?, updated_at = ? WHERE user_id = ? AND moved_at IS NULL',
  ).run(color, now(), user.id);
  if (Number(result.changes) === 0) {
    throw new HttpError(404, 'You do not have a flower growing.', 'FLOWER_NONE');
  }
  json(res, 200, { flower: flowerStateFor(user.id) });
}

function moveFlowerToGarden(_req, res, { user }) {
  const stamp = now();
  const result = db.prepare(
    `UPDATE user_flowers
        SET moved_at = ?, bloomed_at = COALESCE(bloomed_at, ?), updated_at = ?
      WHERE user_id = ? AND moved_at IS NULL AND water_count >= ?`,
  ).run(stamp, stamp, stamp, user.id, FLOWER_BLOOM_AT);
  if (Number(result.changes) === 0) {
    const active = db.prepare('SELECT id FROM user_flowers WHERE user_id = ? AND moved_at IS NULL').get(user.id);
    if (!active) throw new HttpError(404, 'You do not have a flower growing.', 'FLOWER_NONE');
    throw new HttpError(409, 'This flower has not bloomed yet.', 'FLOWER_NOT_BLOOMED');
  }
  json(res, 200, { flower: flowerStateFor(user.id) });
}

async function setGardenVisibility(req, res, { user }) {
  const body = await readJson(req);
  const visibility = String(body.visibility ?? '');
  if (!isValidFlowerVisibility(visibility)) {
    throw new HttpError(400, 'Choose a valid garden visibility.', 'GARDEN_INVALID_VISIBILITY');
  }
  db.prepare(
    `INSERT INTO flower_garden_settings (user_id, visibility, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET visibility = excluded.visibility, updated_at = excluded.updated_at`,
  ).run(user.id, visibility, now());
  json(res, 200, { flower: flowerStateFor(user.id) });
}

function getUserGarden(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target || target.deleted_at || target.deactivated_at) {
    throw new HttpError(404, 'That profile does not exist.');
  }
  const viewerId = user ? user.id : null;
  const owner = !!viewerId && Number(viewerId) === Number(target.id);
  const visibility = flowerVisibilityFor(target.id);
  if (!owner && visibility !== FLOWER_GARDEN_VISIBILITY.EVERYONE) {
    throw new HttpError(403, 'This garden is private.', 'GARDEN_PRIVATE');
  }
  const today = tehranDayKey();
  const rows = db
    .prepare('SELECT * FROM user_flowers WHERE user_id = ? AND moved_at IS NOT NULL ORDER BY moved_at DESC, id DESC')
    .all(target.id);
  json(res, 200, {
    owner: {
      ...publicUser(target, viewerId),
      relation: relationBetween(viewerId, target.id),
    },
    visibility,
    canEdit: owner,
    today,
    flowers: rows.map((row) => flowerClientView(row, today)),
  });
}

/* ------------------------------------------------------------------ */
/* Roll of 20                                                          */
/* ------------------------------------------------------------------ */

/** The single collecting/developed roll for an account, if any. */
function rollActiveFor(userId) {
  return db.prepare(
    `SELECT * FROM rolls WHERE user_id = ? AND status IN (?, ?) ORDER BY id DESC LIMIT 1`,
  ).get(userId, ...ROLL_ACTIVE_STATUSES) || null;
}

function rollFramesFor(rollId) {
  return db.prepare(
    'SELECT * FROM roll_frames WHERE roll_id = ? ORDER BY position ASC, id ASC',
  ).all(rollId);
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
function rollStateFor(userId) {
  const latest = db.prepare(
    'SELECT * FROM rolls WHERE user_id = ? ORDER BY id DESC LIMIT 1',
  ).get(userId) || null;
  if (!latest) return { roll: null };
  if (latest.status === ROLL_STATUS.collecting) {
    const count = Number(
      db.prepare('SELECT COUNT(*) AS n FROM roll_frames WHERE roll_id = ?').get(latest.id).n,
    ) || 0;
    return {
      roll: { id: Number(latest.id), status: ROLL_STATUS.collecting, count, size: ROLL_SIZE },
    };
  }
  if (latest.status === ROLL_STATUS.developed) {
    const frames = rollFramesFor(latest.id);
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
      const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(latest.post_id);
      live = !!post && Number(post.user_id) === Number(userId) && !postIsRemoved(post.id);
    } catch {
      live = false;
    }
    if (!live) return { roll: null };
    const frames = rollFramesFor(latest.id);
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

function getRoll(_req, res, { user }) {
  try {
    json(res, 200, rollStateFor(user.id));
  } catch (error) {
    // A database that has not received migration 20270103 yet simply has no roll.
    if (/no such table/i.test(String(error && error.message))) {
      json(res, 200, { roll: null });
      return;
    }
    throw error;
  }
}

const parseRollDim = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(20000, Math.round(n)) : null;
};

async function createRollFrame(req, res, { user }) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) {
    throw new HttpError(400, 'Choose a photo to add to your roll.');
  }
  const { buffer: raw, tooLarge } = await readUploadBody(req, ROLL_MAX_FRAME_BYTES + 128 * 1024);
  if (tooLarge) throw new HttpError(413, 'That photo is too large. Please choose one under 1.8 MB.');
  const parsed = parseMultipart(raw, contentType);
  const file = parsed.files.find((item) => (item.name === 'image' || item.name === 'photo') && item.data && item.data.length)
    || parsed.files.find((item) => item.data && item.data.length);
  if (!file) throw new HttpError(400, 'Choose a photo to add to your roll.');
  if (file.data.length > ROLL_MAX_FRAME_BYTES) {
    throw new HttpError(413, 'That photo is too large. Please choose one under 1.8 MB.');
  }
  if (!detectImage(file.data)) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  // Second line of defence after the client canvas re-encode: remove EXIF/GPS
  // and text metadata containers before the bytes are stored.
  const stripped = stripImageMetadata(file.data);
  if (!detectImage(stripped)) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
  const width = parseRollDim(parsed.fields.width);
  const height = parseRollDim(parsed.fields.height);
  const stamp = now();
  let roll = rollActiveFor(user.id);
  if (roll && roll.status !== ROLL_STATUS.collecting) {
    throw new HttpError(409, 'Your roll is full. Publish or discard it before starting a new one.', 'ROLL_FULL');
  }
  if (!roll) {
    try {
      const created = db.prepare(
        'INSERT INTO rolls (user_id, status, created_at, updated_at) VALUES (?, ?, ?, ?)',
      ).run(user.id, ROLL_STATUS.collecting, stamp, stamp);
      roll = db.prepare('SELECT * FROM rolls WHERE id = ?').get(Number(created.lastInsertRowid));
    } catch (error) {
      // The partial unique index lost a race: use the roll that won.
      roll = rollActiveFor(user.id);
      if (!roll) throw error;
      if (roll.status !== ROLL_STATUS.collecting) {
        throw new HttpError(409, 'Your roll is full. Publish or discard it before starting a new one.', 'ROLL_FULL');
      }
    }
  }
  const existing = rollFramesFor(roll.id);
  if (existing.length >= ROLL_SIZE) {
    throw new HttpError(409, 'Your roll is full. Publish or discard it before starting a new one.', 'ROLL_FULL');
  }
  const key = saveUpload({ data: Buffer.from(stripped) }, 'roll', ROLL_MAX_FRAME_BYTES);
  let frameId;
  try {
    const inserted = db.prepare(
      `INSERT INTO roll_frames (roll_id, user_id, position, image_key, width, height, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(roll.id, user.id, existing.length, key, width, height, stamp);
    frameId = Number(inserted.lastInsertRowid);
    db.prepare('UPDATE rolls SET updated_at = ? WHERE id = ?').run(stamp, roll.id);
  } catch (error) {
    removeUpload(key);
    throw error;
  }
  const newCount = existing.length + 1;
  if (newCount >= ROLL_SIZE && frameId) {
    const developed = db.prepare(
      'UPDATE rolls SET status = ?, developed_at = ?, updated_at = ? WHERE id = ? AND status = ?',
    ).run(ROLL_STATUS.developed, stamp, stamp, roll.id, ROLL_STATUS.collecting);
    if (Number(developed.changes)) {
      const origin = requestOrigin(req);
      // Fire-and-forget: the frame is already saved, and push delivery must not
      // hold up the response. Gating, localization and dead-endpoint pruning are
      // handled by deliverTypedPush / deliverPush.
      void deliverTypedPush(user.id, 'rollDeveloped', ({ lang, origin: base }) => rollDevelopedNotification({
        rollId: roll.id,
        origin: base || origin,
        navigate: `${base || origin}/#/roll`,
        lang,
      }), { notifType: 'roll_developed', origin }).catch(() => {});
    }
  }
  json(res, 201, rollStateFor(user.id));
}

/** Owner-only review endpoint for a developed/published frame. Frame bytes are
 *  never reachable before the roll is full: collecting rolls, other accounts
 *  and signed-out callers all get the same 404. */
function rollFrameImage(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = id
    ? db.prepare(
      `SELECT f.*, r.status AS roll_status, r.user_id AS roll_user_id
         FROM roll_frames f JOIN rolls r ON r.id = f.roll_id WHERE f.id = ?`,
    ).get(id)
    : null;
  const allowed = row
    && Number(row.roll_user_id) === Number(user.id)
    && (row.roll_status === ROLL_STATUS.developed || row.roll_status === ROLL_STATUS.published);
  if (!allowed) throw new HttpError(404, 'That frame is not ready to view.', 'ROLL_NOT_READY');
  let bytes;
  try {
    bytes = readFileSync(join(UPLOAD_DIR, basename(String(row.image_key))));
  } catch {
    throw new HttpError(404, 'That frame is not ready to view.', 'ROLL_NOT_READY');
  }
  const ext = String(row.image_key).split('.').pop().toLowerCase();
  const type = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  }[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'content-type': type,
    'content-length': bytes.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

function deleteRollFrame(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = id
    ? db.prepare(
      `SELECT f.*, r.status AS roll_status, r.user_id AS roll_user_id
         FROM roll_frames f JOIN rolls r ON r.id = f.roll_id WHERE f.id = ?`,
    ).get(id)
    : null;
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
  const count = Number(
    db.prepare('SELECT COUNT(*) AS n FROM roll_frames WHERE roll_id = ?').get(row.roll_id).n,
  ) || 0;
  if (count <= 1) {
    throw new HttpError(409, 'Your roll needs at least one frame.', 'ROLL_EMPTY');
  }
  db.prepare('DELETE FROM roll_frames WHERE id = ? AND roll_id = ?').run(row.id, row.roll_id);
  db.prepare('UPDATE rolls SET updated_at = ? WHERE id = ?').run(now(), row.roll_id);
  removeUpload(row.image_key);
  json(res, 200, rollStateFor(user.id));
}

function discardRoll(_req, res, { user }) {
  const active = rollActiveFor(user.id);
  if (!active) throw new HttpError(409, 'There is no active roll.', 'ROLL_NONE');
  const frames = rollFramesFor(active.id);
  db.prepare('DELETE FROM roll_frames WHERE roll_id = ?').run(active.id);
  db.prepare(
    'UPDATE rolls SET status = ?, updated_at = ? WHERE id = ? AND status IN (?, ?)',
  ).run(ROLL_STATUS.discarded, now(), active.id, ...ROLL_ACTIVE_STATUSES);
  for (const frame of frames) removeUpload(frame.image_key);
  json(res, 200, { ok: true, roll: null });
}

function publishRoll(_req, res, { user }) {
  const active = rollActiveFor(user.id);
  if (!active) throw new HttpError(409, 'There is no active roll.', 'ROLL_NONE');
  if (active.status !== ROLL_STATUS.developed) {
    throw new HttpError(409, 'Your roll is still filling up.', 'ROLL_NOT_DEVELOPED');
  }
  const frames = rollFramesFor(active.id);
  if (!frames.length) throw new HttpError(409, 'Your roll needs at least one frame.', 'ROLL_EMPTY');
  if (frames.length > MAX_CAROUSEL_IMAGES) {
    throw new HttpError(409, 'Your roll is too long to publish.');
  }
  const createdAt = now();
  const cover = frames[0];
  let id;
  try {
    const result = db.prepare(
      'INSERT INTO posts (user_id, image, width, height, image_crop, caption, article_title, article_body, comments_enabled, preview_disabled, weather, edit_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, ?)',
    ).run(user.id, cover.image_key, cover.width || null, cover.height || null, '', '', '', '', 0, '', createdAt);
    id = Number(result.lastInsertRowid);
    const insertMedia = db.prepare(
      'INSERT INTO post_media (post_id, image, width, height, crop, position, fingerprint, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    frames.forEach((frame, position) => {
      insertMedia.run(
        id,
        frame.image_key,
        frame.width || null,
        frame.height || null,
        '',
        position,
        '',
        createdAt,
      );
    });
    const claimed = db.prepare(
      'UPDATE rolls SET status = ?, published_at = ?, post_id = ?, updated_at = ? WHERE id = ? AND status = ?',
    ).run(ROLL_STATUS.published, createdAt, id, createdAt, active.id, ROLL_STATUS.developed);
    if (!Number(claimed.changes)) {
      throw new HttpError(409, 'Your roll is still filling up.', 'ROLL_NOT_DEVELOPED');
    }
  } catch (error) {
    if (id) {
      try { db.prepare('DELETE FROM post_media WHERE post_id = ?').run(id); } catch { /* ignore */ }
      try { db.prepare('DELETE FROM posts WHERE id = ?').run(id); } catch { /* ignore */ }
    }
    throw error;
  }
  const row = db.prepare(`${POST_SELECT} WHERE p.id = ?`).get(user.id, user.id, id);
  const post = postView(row, null, user.id);
  sse.broadcast('post', { post }, { except: user.id });
  json(res, 201, { post, ...rollStateFor(user.id) });
}

/** True when an upload belongs to a deleted or moderation-removed window photo,
 *  so the public /img route must refuse it. Moderation removals keep the bytes
 *  (blocked here) so an accepted appeal can restore the same photo. */
export function uploadIsHidden(key) {
  if (!key) return false;
  const text = String(key);
  if (text.startsWith('roll_')) {
    // Roll frames are never served from the public /img route unless their
    // roll has been published. Fail closed when the roll tables do not exist.
    try {
      const published = db.prepare(
        `SELECT 1 AS x FROM roll_frames f
           JOIN rolls r ON r.id = f.roll_id
           JOIN posts p ON p.id = r.post_id
          WHERE f.image_key = ? AND r.status = 'published'
            AND NOT EXISTS (SELECT 1 FROM post_removals pr WHERE pr.post_id = p.id AND pr.restored_at IS NULL)
          LIMIT 1`,
      ).get(text);
      return !published;
    } catch {
      return true;
    }
  }
  if (!text.startsWith('window_')) return false;
  try {
    const row = db.prepare(
      `SELECT 1 AS x FROM window_entries wp
        WHERE wp.image_key = ?
          AND (wp.deleted_at IS NOT NULL
               OR EXISTS (SELECT 1 FROM window_removals wr WHERE wr.photo_id = wp.id AND wr.restored_at IS NULL))
        LIMIT 1`,
    ).get(String(key));
    return !!row;
  } catch {
    return false;
  }
}

/**
 * Drain one bounded batch of the daily Window of the Day push fan-out.
 *
 * The first invocation that reaches a due day claims it by stamping
 * notified_at; every invocation then reserves the next slice of subscribed
 * users with a compare-and-swap on push_cursor, so two concurrent ticks can
 * never send the same user's push twice. Only users with at least one push
 * subscription are walked, and pushGate() re-checks the per-type switch,
 * notification category, account state and suspension for each one.
 */
export async function tickWindowPush({ origin = '', batch = WINDOW_PUSH_BATCH } = {}) {
  const stamp = now();
  let due;
  try {
    due = db
      .prepare('SELECT * FROM window_days WHERE push_done = 0 AND window_at <= ? ORDER BY day ASC LIMIT 1')
      .get(stamp);
  } catch {
    return { processed: 0, delivered: 0, done: false };
  }
  if (!due) return { processed: 0, delivered: 0, done: false };
  const cursor = Number(due.push_cursor) || 0;
  const size = Math.max(1, Number(batch) || WINDOW_PUSH_BATCH);
  let users;
  try {
    users = db.prepare(
      `SELECT u.id FROM users u
        WHERE u.id > ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
          AND EXISTS (SELECT 1 FROM push_subscriptions ps WHERE ps.user_id = u.id)
        ORDER BY u.id ASC LIMIT ?`,
    ).all(cursor, size);
  } catch {
    return { processed: 0, delivered: 0, done: false };
  }
  const lastId = users.length ? Number(users[users.length - 1].id) : cursor;
  const exhausted = users.length < size;
  let claim;
  try {
    claim = db.prepare(
      `UPDATE window_days
          SET push_cursor = ?, push_done = ?, notified_at = COALESCE(notified_at, ?)
        WHERE day = ? AND push_done = 0 AND push_cursor = ?`,
    ).run(lastId, exhausted ? 1 : 0, stamp, due.day, cursor);
  } catch {
    return { processed: 0, delivered: 0, done: false };
  }
  if (!Number(claim.changes)) return { processed: 0, delivered: 0, done: false, skipped: true };
  const dateKey = due.day;
  let delivered = 0;
  for (const row of users) {
    delivered += await deliverTypedPush(Number(row.id), 'windowOfDay', ({ lang, origin: base }) => windowOfDayNotification({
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

/** Resolve a (type, id) report target to a small, safe preview. The preview is
 *  derived at read time, so a later-deleted target never breaks the history. */
function reportPreview(type, id) {
  if (type === 'post') {
    const row = db.prepare('SELECT id, user_id, caption FROM posts WHERE id = ?').get(id);
    return row
      ? { exists: true, ownerId: row.user_id, label: (row.caption || 'Photo post').slice(0, 140), href: `/p/${row.id}` }
      : { exists: false };
  }
  if (type === 'comment') {
    const row = db.prepare('SELECT id, user_id, body, post_id FROM comments WHERE id = ?').get(id);
    return row
      ? { exists: true, ownerId: row.user_id, label: (row.body || 'Comment').slice(0, 140), href: `/p/${row.post_id}` }
      : { exists: false };
  }
  if (type === 'message') {
    const row = db.prepare('SELECT id, sender_id, body, conversation_id FROM messages WHERE id = ?').get(id);
    return row
      ? {
        exists: true, ownerId: row.sender_id, label: (row.body || 'Message').slice(0, 140),
        href: `/messages/${row.conversation_id}`, conversationId: row.conversation_id,
      }
      : { exists: false };
  }
  if (type === 'user') {
    const row = db.prepare('SELECT id, username, display_name, deleted_at FROM users WHERE id = ?').get(id);
    return row && !row.deleted_at
      ? { exists: true, ownerId: row.id, label: row.display_name || row.username, href: `/u/${row.username}` }
      : { exists: false };
  }
  if (type === 'window') {
    const row = db.prepare('SELECT id, user_id, caption, deleted_at FROM window_entries WHERE id = ?').get(id);
    return row && !row.deleted_at
      ? { exists: true, ownerId: row.user_id, label: (row.caption || 'Window photo').slice(0, 140), href: `/window?photo=${row.id}` }
      : { exists: false };
  }
  return { exists: false };
}

function reportEvidenceFor(reportId) {
  try {
    const row = db.prepare('SELECT evidence FROM report_evidence WHERE report_id = ?').get(reportId);
    return row ? row.evidence || '' : '';
  } catch {
    return '';
  }
}

function reportView(row, withReporter) {
  const target = reportPreview(row.target_type, row.target_id);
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
    const reporter = userRow(row.reporter_id);
    view.reporter = reporter ? reporter.username : null;
    view.reporterName = reporter ? reporter.display_name : null;
    view.evidence = reportEvidenceFor(row.id);
    const owner = target.exists ? userRow(target.ownerId) : null;
    view.owner = owner && !owner.deleted_at
      ? {
        id: owner.id,
        username: owner.username,
        displayName: owner.display_name || owner.username,
        isCreator: Number(owner.is_creator) === 1,
        role: roleFor(owner),
      }
      : null;
    view.actions = db
      .prepare('SELECT id, action, note, created_at FROM moderation_actions WHERE report_id = ? ORDER BY id ASC')
      .all(row.id)
      .map((action) => ({ id: action.id, action: action.action, note: action.note || '', createdAt: action.created_at }));
  }
  return view;
}

/** DB-backed report rate limit that works identically on Node and Cloudflare
 *  (no in-memory-only limiter can protect the hosted deployment). */
function checkReportRate(userId) {
  const stamp = now();
  const hour = db.prepare('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at >= ?')
    .get(userId, stamp - 60 * 60 * 1000);
  const day = db.prepare('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at >= ?')
    .get(userId, stamp - 24 * 60 * 60 * 1000);
  if ((Number(hour && hour.n) || 0) >= REPORT_HOURLY_LIMIT || (Number(day && day.n) || 0) >= REPORT_DAILY_LIMIT) {
    throw new HttpError(429, 'You are reporting too quickly. Please try again later.');
  }
}

async function createReport(req, res, { user }) {
  const body = await readJson(req);
  const targetType = String(body.targetType || '');
  const targetId = toStringId(body.targetId);
  const reason = String(body.reason || '');
  const note = clampText(body.note, MAX_REPORT_NOTE);
  const evidence = clampText(body.evidence, MAX_REPORT_EVIDENCE);
  if (!REPORT_TARGETS.has(targetType) || !targetId) throw new HttpError(400, 'Choose something to report.');
  if (!REPORT_REASONS.has(reason)) throw new HttpError(400, 'Choose a reason for the report.');
  checkReportRate(user.id);
  const target = reportPreview(targetType, targetId);
  if (!target.exists || (targetType === 'post' && postIsRemoved(targetId))
    || (targetType === 'window' && windowPhotoIsRemoved(targetId))) {
    throw new HttpError(404, 'That content is no longer available.');
  }
  if (target.ownerId === user.id) throw new HttpError(400, 'You cannot report your own content.');
  if (targetType === 'message') {
    const conv = db.prepare('SELECT user_a, user_b FROM conversations WHERE id = ?').get(target.conversationId);
    if (!conv || (conv.user_a !== user.id && conv.user_b !== user.id)) {
      throw new HttpError(403, 'You cannot report that message.');
    }
  }
  const existing = db.prepare(
    "SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status IN ('open', 'reviewing') LIMIT 1",
  ).get(user.id, targetType, targetId);
  if (existing) {
    const row = db.prepare('SELECT * FROM reports WHERE id = ?').get(existing.id);
    return json(res, 200, { report: reportView(row, false), duplicate: true });
  }
  const stamp = now();
  let reportId;
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = db.prepare(
      "INSERT INTO reports (reporter_id, target_type, target_id, reason, note, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)",
    ).run(user.id, targetType, targetId, reason, note, stamp, stamp);
    reportId = Number(result.lastInsertRowid);
    if (evidence) {
      db.prepare('INSERT OR REPLACE INTO report_evidence (report_id, evidence, created_at) VALUES (?, ?, ?)')
        .run(reportId, evidence, stamp);
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }
  json(res, 201, { report: reportView(db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId), false) });
}

function myReports(_req, res, { user }) {
  const rows = db.prepare('SELECT * FROM reports WHERE reporter_id = ? ORDER BY id DESC LIMIT 200').all(user.id);
  const open = rows.filter((row) => row.status === 'open' || row.status === 'reviewing').length;
  json(res, 200, { reports: rows.map((row) => reportView(row, false)), open });
}

function listReports(_req, res, { user, url }) {
  requireCreator(user, 'Only the creator can review reports.');
  const status = String(url.searchParams.get('status') || '');
  const rows = REPORT_STATUSES.has(status)
    ? db.prepare('SELECT * FROM reports WHERE status = ? ORDER BY id DESC LIMIT 300').all(status)
    : db.prepare("SELECT * FROM reports ORDER BY (status = 'open') DESC, (status = 'reviewing') DESC, id DESC LIMIT 300").all();
  const counts = {};
  for (const id of REPORT_STATUSES) {
    const row = db.prepare('SELECT COUNT(*) AS n FROM reports WHERE status = ?').get(id);
    counts[id] = Number(row.n) || 0;
  }
  json(res, 200, { reports: rows.map((row) => reportView(row, true)), counts });
}

function creatorAccountRow() {
  try {
    return db.prepare('SELECT * FROM users WHERE is_creator = 1 AND deleted_at IS NULL ORDER BY id ASC LIMIT 1').get() || null;
  } catch {
    return null;
  }
}

/** Append one row to the permanent moderation audit log. The tables are
 *  deliberately additive with no cascading foreign keys, so a later account
 *  deletion never erases the audit trail. */
function insertModerationAction(entry) {
  const result = db.prepare(
    `INSERT INTO moderation_actions
       (moderator_id, action, target_type, target_id, user_id, report_id,
        warning_id, restriction_id, appeal_id, note, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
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
    entry.createdAt ?? now(),
  );
  return Number(result.lastInsertRowid);
}

function reportStatusToken(status) {
  if (status === 'reviewing') return 'under_review';
  if (status === 'resolved') return 'resolved';
  if (status === 'dismissed') return 'dismissed';
  return 'updated';
}

function notifyReportReporter(reportRow, actorId, token) {
  // The body is a fixed token translated by the client, never reporter
  // identity, evidence or a free-text moderation note.
  notify(reportRow.reporter_id, actorId, 'report_update', { body: token });
}

function reportTargetOwner(reportRow) {
  const target = reportPreview(reportRow.target_type, reportRow.target_id);
  if (!target.exists) throw new HttpError(404, 'That content is no longer available.');
  const owner = userRow(target.ownerId);
  if (!owner || owner.deleted_at) throw new HttpError(404, 'That account is no longer available.');
  return { target, owner };
}

/** Legacy report status update (kept for old clients). It is audited and
 *  notifies the reporter, but never performs content/account actions. */
async function updateReport(req, res, { user, params }) {
  requireCreator(user, 'Only the creator can review reports.');
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'That report is gone.');
  const body = await readJson(req);
  const status = String(body.status || '');
  if (!REPORT_STATUSES.has(status)) throw new HttpError(400, 'Unknown report status.');
  const resolution = clampText(body.resolution, 500);
  const stamp = now();
  const target = reportPreview(row.target_type, row.target_id);
  db.prepare('UPDATE reports SET status = ?, resolution = ?, handled_by = ?, updated_at = ? WHERE id = ?')
    .run(status, resolution, user.id, stamp, id);
  insertModerationAction({
    moderatorId: user.id,
    action: 'report_update',
    targetType: row.target_type,
    targetId: Number(row.target_id),
    userId: target.exists ? target.ownerId : null,
    reportId: id,
    note: resolution,
    metadata: { status },
    createdAt: stamp,
  });
  notifyReportReporter(row, user.id, reportStatusToken(status));
  json(res, 200, { report: reportView(db.prepare('SELECT * FROM reports WHERE id = ?').get(id), true) });
}

/** Creator moderation action on a stored report. The target is always derived
 *  from the report row, never from client-supplied ids/roles. */
async function createModerationAction(req, res, { user, params }) {
  requireCreator(user, 'Only the creator can moderate reports.');
  const id = toStringId(params.id);
  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
  if (!report) throw new HttpError(404, 'That report is gone.');
  const body = await readJson(req);
  const action = String(body.action || '');
  if (!MODERATION_ACTIONS.has(action)) throw new HttpError(400, 'Unknown moderation action.');
  const note = clampText(body.note, MAX_MODERATION_NOTE);
  const reason = clampText(body.reason, MAX_MODERATION_REASON) || String(report.reason || '');
  const stamp = now();

  let owner = null;
  const needsOwner = ['warn', 'remove_post', 'restrict', 'suspend', 'delete_account'].includes(action);
  if (needsOwner) {
    owner = reportTargetOwner(report).owner;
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
  if (action === 'remove_post' && report.target_type === 'post' && postIsRemoved(Number(report.target_id))) {
    throw new HttpError(400, 'That post is already removed.');
  }
  if (action === 'remove_post' && report.target_type === 'window' && windowPhotoIsRemoved(Number(report.target_id))) {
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

  const writeReportAndAudit = () => {
    db.prepare('UPDATE reports SET status = ?, resolution = ?, handled_by = ?, updated_at = ? WHERE id = ?')
      .run(reportStatus, resolution, user.id, stamp, id);
    actionId = insertModerationAction({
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
    removeUserAccount(owner);
    writeReportAndAudit();
  } else {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (action === 'warn') {
        const result = db.prepare(
          'INSERT INTO user_warnings (user_id, moderator_id, report_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(owner.id, user.id, id, reason, note, stamp);
        warningId = Number(result.lastInsertRowid);
        targetNotice = { userId: owner.id, type: 'moderation_warning', body: reason };
      } else if (action === 'remove_post' && report.target_type === 'window') {
        // The bytes stay in storage but /img refuses them while the removal is
        // active, so an accepted appeal restores the exact same photo.
        db.prepare(
          `INSERT INTO window_removals (photo_id, removed_by, removed_at, removed_reason, report_id, restored_at, restored_by, restored_reason)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, '')
           ON CONFLICT(photo_id) DO UPDATE SET
             removed_by = excluded.removed_by, removed_at = excluded.removed_at,
             removed_reason = excluded.removed_reason, report_id = excluded.report_id,
             restored_at = NULL, restored_by = NULL, restored_reason = ''`,
        ).run(Number(report.target_id), user.id, stamp, reason, id);
        targetNotice = { userId: owner.id, type: 'moderation_window_removed', body: reason };
      } else if (action === 'remove_post') {
        db.prepare(
          `INSERT INTO post_removals (post_id, removed_by, removed_at, removed_reason, report_id, restored_at, restored_by, restored_reason)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, '')
           ON CONFLICT(post_id) DO UPDATE SET
             removed_by = excluded.removed_by, removed_at = excluded.removed_at,
             removed_reason = excluded.removed_reason, report_id = excluded.report_id,
             restored_at = NULL, restored_by = NULL, restored_reason = ''`,
        ).run(Number(report.target_id), user.id, stamp, reason, id);
        clearHomePin(Number(report.target_id));
        targetNotice = {
          userId: owner.id, type: 'moderation_post_removed', postId: Number(report.target_id), body: reason,
        };
      } else if (action === 'restrict' || action === 'suspend') {
        const expiresAt = durationHours === null ? null : stamp + durationHours * 60 * 60 * 1000;
        const kind = action === 'restrict' ? 'restriction' : 'suspension';
        const result = db.prepare(
          `INSERT INTO user_restrictions
             (user_id, moderator_id, kind, reason, note, starts_at, expires_at, lifted_at, lifted_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        ).run(owner.id, user.id, kind, reason, note, stamp, expiresAt, stamp);
        restrictionId = Number(result.lastInsertRowid);
        targetNotice = {
          userId: owner.id,
          type: kind === 'restriction' ? 'moderation_restricted' : 'moderation_suspended',
          body: reason,
        };
      }
      writeReportAndAudit();
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
      throw error;
    }
  }

  // Notifications never include reporter identity or private evidence.
  const token = action === 'under_review' ? 'under_review' : action === 'dismiss' ? 'dismissed' : 'resolved';
  notifyReportReporter(report, user.id, token);
  if (targetNotice) {
    notify(targetNotice.userId, user.id, targetNotice.type, {
      postId: targetNotice.postId ?? null,
      body: targetNotice.body,
    });
  }
  const updated = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
  json(res, 200, {
    ok: true,
    action: { id: actionId, action, warningId, restrictionId },
    report: reportView(updated, true),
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

function latestAppealForAction(actionId) {
  return db
    .prepare('SELECT * FROM appeals WHERE moderation_action_id = ? ORDER BY id DESC LIMIT 1')
    .get(actionId) || null;
}

function defaultAppealTargetId(actionRow) {
  if (actionRow.action === 'warn') return actionRow.warning_id;
  if (actionRow.action === 'restrict' || actionRow.action === 'suspend') return actionRow.restriction_id;
  if (actionRow.action === 'remove_post') return actionRow.target_id;
  return null;
}

function appealView(row, detailed = false) {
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
    const appellant = userRow(row.user_id);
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
      ? db.prepare('SELECT * FROM moderation_actions WHERE id = ?').get(row.moderation_action_id)
      : null;
    view.action = action
      ? {
        id: action.id,
        action: action.action,
        note: action.note || '',
        reason: actionReason(action),
        reportId: action.report_id || null,
        createdAt: action.created_at,
      }
      : null;
  }
  return view;
}

/** The human reason attached to a moderation action (warning/restriction or
 *  removal reason), looked up by its stored target reference. */
function actionReason(actionRow) {
  if (!actionRow) return '';
  if (actionRow.action === 'warn' && actionRow.warning_id) {
    const row = db.prepare('SELECT reason FROM user_warnings WHERE id = ?').get(actionRow.warning_id);
    return row ? row.reason || '' : '';
  }
  if ((actionRow.action === 'restrict' || actionRow.action === 'suspend') && actionRow.restriction_id) {
    const row = db.prepare('SELECT reason FROM user_restrictions WHERE id = ?').get(actionRow.restriction_id);
    return row ? row.reason || '' : '';
  }
  if (actionRow.action === 'remove_post' && actionRow.target_id) {
    if (actionRow.target_type === 'window') {
      const row = db.prepare('SELECT removed_reason FROM window_removals WHERE photo_id = ?').get(actionRow.target_id);
      return row ? row.removed_reason || '' : '';
    }
    const row = db.prepare('SELECT removed_reason FROM post_removals WHERE post_id = ?').get(actionRow.target_id);
    return row ? row.removed_reason || '' : '';
  }
  return '';
}

function listMyAppeals(_req, res, { user }) {
  const rows = db.prepare('SELECT * FROM appeals WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(user.id);
  json(res, 200, { appeals: rows.map((row) => appealView(row, false)) });
}

async function createAppeal(req, res, { user }) {
  const body = await readJson(req);
  const moderationActionId = toStringId(body.moderationActionId ?? body.actionId);
  const message = clampText(body.message, MAX_APPEAL_MESSAGE);
  if (!moderationActionId) throw new HttpError(400, 'That moderation decision is not available to appeal.');
  if (!message) throw new HttpError(400, 'Add a message for your appeal.');
  const stamp = now();
  const recent = db.prepare('SELECT COUNT(*) AS n FROM appeals WHERE user_id = ? AND created_at >= ?')
    .get(user.id, stamp - 24 * 60 * 60 * 1000);
  if ((Number(recent && recent.n) || 0) >= APPEAL_DAILY_LIMIT) {
    throw new HttpError(429, 'You have reached the appeal limit for today.');
  }
  const action = db.prepare('SELECT * FROM moderation_actions WHERE id = ? AND user_id = ?').get(moderationActionId, user.id);
  if (!action || !APPEALABLE_ACTIONS.has(action.action)) {
    throw new HttpError(404, 'That moderation decision is not available to appeal.');
  }
  const targetType = appealTargetForAction(action.action, action.target_type);
  const targetId = defaultAppealTargetId(action);
  let validTarget = false;
  if (action.action === 'warn' && targetId) {
    const row = db.prepare('SELECT id FROM user_warnings WHERE id = ? AND user_id = ?').get(targetId, user.id);
    validTarget = !!row;
  } else if ((action.action === 'restrict' || action.action === 'suspend') && targetId) {
    const row = db.prepare('SELECT id, kind FROM user_restrictions WHERE id = ? AND user_id = ?').get(targetId, user.id);
    validTarget = !!row && row.kind === (action.action === 'restrict' ? 'restriction' : 'suspension');
  } else if (action.action === 'remove_post' && targetId && action.target_type === 'window') {
    const row = db.prepare('SELECT photo_id FROM window_removals WHERE photo_id = ? AND restored_at IS NULL').get(targetId);
    const photo = db.prepare('SELECT id FROM window_entries WHERE id = ? AND user_id = ?').get(targetId, user.id);
    validTarget = !!row && !!photo;
  } else if (action.action === 'remove_post' && targetId) {
    const row = db.prepare('SELECT post_id FROM post_removals WHERE post_id = ? AND restored_at IS NULL').get(targetId);
    const post = db.prepare('SELECT id FROM posts WHERE id = ? AND user_id = ?').get(targetId, user.id);
    validTarget = !!row && !!post;
  }
  if (!validTarget || !targetType || !targetId) {
    throw new HttpError(404, 'That moderation decision is not available to appeal.');
  }
  const existing = db.prepare(
    "SELECT id FROM appeals WHERE moderation_action_id = ? AND status IN ('pending', 'under_review') LIMIT 1",
  ).get(action.id);
  if (existing) throw new HttpError(409, 'You already have an appeal open for that decision.');

  let appealId;
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = db.prepare(
      `INSERT INTO appeals
         (user_id, moderation_action_id, target_type, target_id, message, status, decision_note, decided_by, decided_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', '', NULL, NULL, ?, ?)`,
    ).run(user.id, action.id, targetType, targetId, message, stamp, stamp);
    appealId = Number(result.lastInsertRowid);
    insertModerationAction({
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
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }
  const creator = creatorAccountRow();
  if (creator && creator.id !== user.id) {
    // Body is only the appeal category token; the creator opens the appeal in
    // the dashboard to read the appellant's message.
    notify(creator.id, user.id, 'appeal_new', { body: targetType });
  }
  json(res, 201, { appeal: appealView(db.prepare('SELECT * FROM appeals WHERE id = ?').get(appealId), false) });
}

function myModeration(_req, res, { user }) {
  const state = moderationStateFor(user.id);
  const warnings = db
    .prepare('SELECT * FROM user_warnings WHERE user_id = ? ORDER BY id DESC LIMIT 100')
    .all(user.id)
    .map((row) => ({
      id: row.id,
      reason: row.reason || '',
      note: row.note || '',
      createdAt: row.created_at,
      revokedAt: row.revoked_at || null,
      active: row.revoked_at === null || row.revoked_at === undefined,
    }));
  const restrictions = db
    .prepare('SELECT * FROM user_restrictions WHERE user_id = ? ORDER BY id DESC LIMIT 100')
    .all(user.id)
    .map((row) => {
      const active = !row.lifted_at && (row.expires_at === null || Number(row.expires_at) > now());
      return {
        id: row.id,
        kind: row.kind,
        reason: row.reason || '',
        note: row.note || '',
        startsAt: row.starts_at,
        expiresAt: row.expires_at || null,
        liftedAt: row.lifted_at || null,
        active,
      };
    });
  const history = db
    .prepare(
      `SELECT * FROM moderation_actions
        WHERE user_id = ? AND action IN ('warn', 'remove_post', 'restrict', 'suspend')
        ORDER BY id DESC LIMIT 100`,
    )
    .all(user.id)
    .map((row) => {
      const appeal = latestAppealForAction(row.id);
      const appealOpen = appeal && (appeal.status === 'pending' || appeal.status === 'under_review');
      const appealAccepted = appeal && appeal.status === 'accepted';
      return {
        id: row.id,
        action: row.action,
        note: row.note || '',
        reason: actionReason(row),
        targetType: row.target_type,
        targetId: row.target_id === null || row.target_id === undefined ? null : Number(row.target_id),
        createdAt: row.created_at,
        appealable: APPEALABLE_ACTIONS.has(row.action) && !appealOpen && !appealAccepted,
        appeal: appeal ? { id: appeal.id, status: appeal.status, decisionNote: appeal.decision_note || '' } : null,
      };
    });
  const appeals = db
    .prepare('SELECT * FROM appeals WHERE user_id = ? ORDER BY id DESC LIMIT 50')
    .all(user.id)
    .map((row) => appealView(row, false));
  const summarize = (row) => (row ? {
    id: row.id, reason: row.reason || '', note: row.note || '',
    startsAt: row.starts_at, expiresAt: row.expires_at || null,
  } : null);
  json(res, 200, {
    role: roleFor(user),
    suspended: !!state.suspension,
    restricted: !!state.restriction,
    suspension: summarize(state.suspension),
    restriction: summarize(state.restriction),
    warnings,
    restrictions,
    history,
    appeals,
  });
}

function listModerationAppeals(_req, res, { user, url }) {
  requireCreator(user, 'Only the creator can review appeals.');
  const status = String(url.searchParams.get('status') || '');
  const rows = APPEAL_STATUSES.has(status)
    ? db.prepare('SELECT * FROM appeals WHERE status = ? ORDER BY id DESC LIMIT 200').all(status)
    : db.prepare("SELECT * FROM appeals ORDER BY (status IN ('pending', 'under_review')) DESC, id DESC LIMIT 200").all();
  const counts = {};
  for (const key of APPEAL_STATUSES) {
    const row = db.prepare('SELECT COUNT(*) AS n FROM appeals WHERE status = ?').get(key);
    counts[key] = Number(row.n) || 0;
  }
  json(res, 200, { appeals: rows.map((row) => appealView(row, true)), counts });
}

async function decideAppeal(req, res, { user, params }) {
  requireCreator(user, 'Only the creator can decide appeals.');
  const id = toStringId(params.id);
  const appeal = db.prepare('SELECT * FROM appeals WHERE id = ?').get(id);
  if (!appeal) throw new HttpError(404, 'That appeal is gone.');
  if (FINAL_APPEAL_STATUSES.has(appeal.status)) {
    throw new HttpError(409, 'That appeal has already been decided.');
  }
  const body = await readJson(req);
  const decision = String(body.decision || '');
  if (decision !== 'accept' && decision !== 'reject') throw new HttpError(400, 'Choose to accept or reject this appeal.');
  const note = clampText(body.note, MAX_APPEAL_DECISION);
  const stamp = now();
  const status = decision === 'accept' ? 'accepted' : 'rejected';
  const action = appeal.moderation_action_id
    ? db.prepare('SELECT * FROM moderation_actions WHERE id = ?').get(appeal.moderation_action_id)
    : null;
  const targetId = appeal.target_id !== null && appeal.target_id !== undefined
    ? Number(appeal.target_id)
    : (action ? defaultAppealTargetId(action) : null);

  db.exec('BEGIN IMMEDIATE');
  try {
    if (decision === 'accept' && targetId) {
      if (appeal.target_type === 'warning') {
        db.prepare('UPDATE user_warnings SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL')
          .run(stamp, user.id, targetId);
      } else if (appeal.target_type === 'restriction' || appeal.target_type === 'suspension') {
        db.prepare('UPDATE user_restrictions SET lifted_at = ?, lifted_by = ? WHERE id = ? AND lifted_at IS NULL')
          .run(stamp, user.id, targetId);
      } else if (appeal.target_type === 'post_removal') {
        db.prepare(
          'UPDATE post_removals SET restored_at = ?, restored_by = ?, restored_reason = ? WHERE post_id = ? AND restored_at IS NULL',
        ).run(stamp, user.id, note, targetId);
      } else if (appeal.target_type === 'window_removal') {
        db.prepare(
          'UPDATE window_removals SET restored_at = ?, restored_by = ?, restored_reason = ? WHERE photo_id = ? AND restored_at IS NULL',
        ).run(stamp, user.id, note, targetId);
      }
    }
    db.prepare(
      `UPDATE appeals SET status = ?, decision_note = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?`,
    ).run(status, note, user.id, stamp, stamp, id);
    insertModerationAction({
      moderatorId: user.id,
      action: status === 'accepted' ? 'appeal_accepted' : 'appeal_rejected',
      targetType: appeal.target_type,
      targetId,
      userId: appeal.user_id,
      appealId: id,
      note,
      metadata: { moderationActionId: appeal.moderation_action_id || null, decision: status },
      createdAt: stamp,
    });
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }

  // appeal_update body: "<accepted|rejected>|<decision note>"
  notify(appeal.user_id, user.id, 'appeal_update', { body: `${status}|${note}` });
  const updated = db.prepare('SELECT * FROM appeals WHERE id = ?').get(id);
  json(res, 200, { ok: true, appeal: appealView(updated, true) });
}

/** Minimal public probe for the in-app Network Diagnostics tool. Exposes no
 *  account, content or schema data — only that the API answered. */
/* ------------------------------------------------------------------ */
/* Creator dashboard, own-content management and announcements        */
/* ------------------------------------------------------------------ */

function parseDashboardRange(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return { range: '30', days: 30 };
  }
  const value = String(raw);
  if (!DASHBOARD_RANGES.has(value)) throw new HttpError(400, 'Unknown dashboard range.');
  return { range: value, days: value === 'all' ? null : Number(value) };
}

function scalar(sql, ...args) {
  try {
    const row = db.prepare(sql).get(...args);
    return Number(row && row.n) || 0;
  } catch {
    return 0;
  }
}

function periodMetrics(since, until = null) {
  const upper = until === null ? '' : ' AND created_at < ?';
  const rangeArgs = until === null ? [since] : [since, until];
  const countSince = (table) =>
    scalar(`SELECT COUNT(*) AS n FROM ${table} WHERE created_at >= ?${upper}`, ...rangeArgs);
  const newUsers = scalar(
    `SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL AND created_at >= ?${upper}`,
    ...rangeArgs,
  );
  const newPosts = scalar(
    `SELECT COUNT(*) AS n FROM posts p WHERE p.created_at >= ?${upper} AND ${livePostClause('p')}`,
    ...rangeArgs,
  );
  const newComments = countSince('comments');
  const newLikes = countSince('likes');
  const newCommentLikes = countSince('comment_likes');
  const newReposts = countSince('reposts');
  const newMessages = countSince('messages');
  const newReports = countSince('reports');
  const newViews = scalar(
    `SELECT COALESCE(SUM(view_count), 0) AS n FROM post_views WHERE last_viewed_at >= ?${upper.replace('created_at', 'last_viewed_at')}`,
    ...rangeArgs,
  );
  return {
    newUsers, newPosts, newComments, newLikes, newCommentLikes,
    newReposts, newMessages, newReports, newViews,
  };
}

function creatorDashboard(_req, res, { user, url }) {
  requireCreator(user, 'Only the creator can view the dashboard.');
  const { range, days } = parseDashboardRange(url.searchParams.get('range'));
  const stamp = now();
  const since = days === null ? 0 : stamp - days * 24 * 60 * 60 * 1000;

  const activePosts = scalar(`SELECT COUNT(*) AS n FROM posts p WHERE ${livePostClause('p')}`);
  const totals = {
    users: scalar('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL'),
    posts: activePosts,
    comments: scalar('SELECT COUNT(*) AS n FROM comments'),
    likes: scalar('SELECT COUNT(*) AS n FROM likes'),
    commentLikes: scalar('SELECT COUNT(*) AS n FROM comment_likes'),
    reposts: scalar('SELECT COUNT(*) AS n FROM reposts'),
    messages: scalar('SELECT COUNT(*) AS n FROM messages'),
    views: scalar('SELECT COALESCE(SUM(view_count), 0) AS n FROM post_views'),
    removedPosts: scalar('SELECT COUNT(*) AS n FROM post_removals WHERE restored_at IS NULL'),
    reports: scalar('SELECT COUNT(*) AS n FROM reports'),
  };
  const period = periodMetrics(since);
  let previous = null;
  if (days !== null) {
    const previousSince = since - days * 24 * 60 * 60 * 1000;
    previous = periodMetrics(previousSince, since);
  }

  const audience = {
    totalUsers: totals.users,
    newUsers: period.newUsers,
    activeUsers: scalar(
      `SELECT COUNT(*) AS n FROM (
         SELECT p.user_id FROM posts p WHERE p.created_at >= ? AND ${livePostClause('p')}
         UNION SELECT user_id FROM comments WHERE created_at >= ?
         UNION SELECT user_id FROM likes WHERE created_at >= ?
         UNION SELECT user_id FROM comment_likes WHERE created_at >= ?
         UNION SELECT sender_id FROM messages WHERE created_at >= ?
         UNION SELECT user_id FROM reports WHERE created_at >= ?
       )`,
      since, since, since, since, since, since,
    ),
    posters: scalar(`SELECT COUNT(DISTINCT p.user_id) AS n FROM posts p WHERE p.created_at >= ? AND ${livePostClause('p')}`, since),
    commenters: scalar('SELECT COUNT(DISTINCT user_id) AS n FROM comments WHERE created_at >= ?', since),
    engagers: scalar(
      `SELECT COUNT(*) AS n FROM (
         SELECT user_id FROM likes WHERE created_at >= ?
         UNION SELECT user_id FROM comment_likes WHERE created_at >= ?
       )`,
      since, since,
    ),
    friends: scalar("SELECT COUNT(*) AS n FROM friendships WHERE status = 'accepted' AND created_at >= ?", since),
  };

  const topPosts = db.prepare(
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
  ).all(since).map((row) => ({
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

  const topContributors = db.prepare(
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
  ).all(since, since, since, since, since, since).map((row) => ({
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
  const safeRows = (sql, ...args) => {
    try { return db.prepare(sql).all(...args); } catch { return []; }
  };
  addSeries(safeRows(
    `SELECT ${dayExpr('created_at')} AS day, COUNT(*) AS n FROM users WHERE deleted_at IS NULL AND created_at >= ? GROUP BY day`,
    since,
  ), 'users');
  addSeries(safeRows(
    `SELECT ${dayExpr('p.created_at')} AS day, COUNT(*) AS n FROM posts p
      WHERE p.created_at >= ? AND ${livePostClause('p')} GROUP BY day`,
    since,
  ), 'posts');
  addSeries(safeRows(
    `SELECT ${dayExpr('created_at')} AS day, COUNT(*) AS n FROM comments WHERE created_at >= ? GROUP BY day`,
    since,
  ), 'comments');
  addSeries(safeRows(
    `SELECT ${dayExpr('created_at')} AS day, COUNT(*) AS n FROM likes WHERE created_at >= ? GROUP BY day`,
    since,
  ), 'likes');
  addSeries(safeRows(
    `SELECT ${dayExpr('last_viewed_at')} AS day, COALESCE(SUM(view_count), 0) AS n FROM post_views WHERE last_viewed_at >= ? GROUP BY day`,
    since,
  ), 'views');
  const series = [...seriesMap.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const moderation = {
    reportsOpen: scalar("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
    reportsReviewing: scalar("SELECT COUNT(*) AS n FROM reports WHERE status = 'reviewing'"),
    reportsResolved: scalar("SELECT COUNT(*) AS n FROM reports WHERE status = 'resolved'"),
    reportsDismissed: scalar("SELECT COUNT(*) AS n FROM reports WHERE status = 'dismissed'"),
    warningsActive: scalar('SELECT COUNT(*) AS n FROM user_warnings WHERE revoked_at IS NULL'),
    restrictionsActive: scalar(
      "SELECT COUNT(*) AS n FROM user_restrictions WHERE kind = 'restriction' AND lifted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
      stamp,
    ),
    suspensionsActive: scalar(
      "SELECT COUNT(*) AS n FROM user_restrictions WHERE kind = 'suspension' AND lifted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
      stamp,
    ),
    appealsPending: scalar("SELECT COUNT(*) AS n FROM appeals WHERE status IN ('pending', 'under_review')"),
    actionsInRange: scalar('SELECT COUNT(*) AS n FROM moderation_actions WHERE created_at >= ?', since),
  };

  json(res, 200, {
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

function creatorContent(_req, res, { user }) {
  requireCreator(user, 'Only the creator can manage content.');
  const pinnedId = homePinId();
  const rows = db.prepare(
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
  ).all(user.id);
  const posts = rows.map((row) => ({
    id: row.id,
    caption: row.caption || '',
    articleTitle: row.article_title || '',
    image: mediaUrl(row.image),
    mediaCount: scalar('SELECT COUNT(*) AS n FROM post_media WHERE post_id = ?', row.id),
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
  }));
  json(res, 200, {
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

function listAnnouncements(_req, res, { user }) {
  const rows = db
    .prepare(`${ANNOUNCEMENT_SELECT} WHERE a.archived_at IS NULL ORDER BY a.pinned DESC, a.created_at DESC, a.id DESC LIMIT 20`)
    .all();
  json(res, 200, { announcements: rows.map((row) => announcementView(row, user ? user.id : null)) });
}

function listCreatorAnnouncements(_req, res, { user }) {
  requireCreator(user, 'Only the creator can manage announcements.');
  const rows = db
    .prepare(`${ANNOUNCEMENT_SELECT} ORDER BY a.pinned DESC, (a.archived_at IS NULL) DESC, a.created_at DESC, a.id DESC LIMIT 100`)
    .all();
  json(res, 200, { announcements: rows.map((row) => announcementView(row, user.id)) });
}

async function createAnnouncement(req, res, { user }) {
  requireCreator(user, 'Only the creator can manage announcements.');
  const body = await readJson(req);
  const title = clampText(body.title, MAX_ANNOUNCEMENT_TITLE);
  const text = clampText(body.body, MAX_ANNOUNCEMENT_BODY);
  if (!title || !text) throw new HttpError(400, 'Add a title and message for the announcement.');
  const pinned = asBool(body.pinned) ? 1 : 0;
  const stamp = now();
  let id;
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = db.prepare(
      'INSERT INTO announcements (author_id, title, body, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(user.id, title, text, pinned, stamp, stamp);
    id = Number(result.lastInsertRowid);
    insertModerationAction({
      moderatorId: user.id, action: 'announcement_create', targetType: 'announcement', targetId: id,
      note: title, metadata: { pinned: !!pinned }, createdAt: stamp,
    });
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }
  const row = db.prepare(`${ANNOUNCEMENT_SELECT} WHERE a.id = ?`).get(id);
  json(res, 201, { announcement: announcementView(row, user.id) });
}

async function updateAnnouncement(req, res, { user, params }) {
  requireCreator(user, 'Only the creator can manage announcements.');
  const id = toStringId(params.id);
  const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
  if (!existing) throw new HttpError(404, 'That announcement is gone.');
  const body = await readJson(req);
  let title = existing.title;
  let text = existing.body;
  let pinned = Number(existing.pinned) ? 1 : 0;
  if (body.title !== undefined) title = clampText(body.title, MAX_ANNOUNCEMENT_TITLE);
  if (body.body !== undefined) text = clampText(body.body, MAX_ANNOUNCEMENT_BODY);
  if (body.pinned !== undefined) pinned = asBool(body.pinned) ? 1 : 0;
  if (!title || !text) throw new HttpError(400, 'Add a title and message for the announcement.');
  const stamp = now();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE announcements SET title = ?, body = ?, pinned = ?, updated_at = ? WHERE id = ?')
      .run(title, text, pinned, stamp, id);
    insertModerationAction({
      moderatorId: user.id, action: 'announcement_update', targetType: 'announcement', targetId: id,
      note: title, metadata: { pinned: !!pinned }, createdAt: stamp,
    });
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }
  const row = db.prepare(`${ANNOUNCEMENT_SELECT} WHERE a.id = ?`).get(id);
  json(res, 200, { announcement: announcementView(row, user.id) });
}

function archiveAnnouncement(_req, res, { user, params }) {
  requireCreator(user, 'Only the creator can manage announcements.');
  const id = toStringId(params.id);
  const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
  if (!existing) throw new HttpError(404, 'That announcement is gone.');
  if (existing.archived_at === null || existing.archived_at === undefined) {
    const stamp = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE announcements SET archived_at = ?, updated_at = ? WHERE id = ?').run(stamp, stamp, id);
      insertModerationAction({
        moderatorId: user.id, action: 'announcement_archive', targetType: 'announcement', targetId: id,
        note: existing.title || '', metadata: {}, createdAt: stamp,
      });
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
      throw error;
    }
  }
  const row = db.prepare(`${ANNOUNCEMENT_SELECT} WHERE a.id = ?`).get(id);
  json(res, 200, { ok: true, archived: true, announcement: announcementView(row, user.id) });
}

function moderationHistory(_req, res, { user, url }) {
  requireCreator(user, 'Only the creator can view moderation history.');
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 200));
  const action = String(url.searchParams.get('action') || '');
  const rows = action
    ? db.prepare('SELECT * FROM moderation_actions WHERE action = ? ORDER BY id DESC LIMIT ?').all(action, limit)
    : db.prepare('SELECT * FROM moderation_actions ORDER BY id DESC LIMIT ?').all(limit);
  const actions = rows.map((row) => {
    const moderator = userRow(row.moderator_id);
    const target = row.user_id ? userRow(row.user_id) : null;
    return {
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
    };
  });
  json(res, 200, { actions });
}

/** Minimal public probe for the in-app Network Diagnostics tool. Exposes no
 *  account, content or schema data — only that the API answered. */
function publicHealth(_req, res) {
  json(res, 200, { ok: true, time: now(), uptime: Math.round(process.uptime()) });
}

/** Creator-only aggregate app health. Counts and totals only. */
function appHealth(_req, res, { user }) {
  if (!canPinHome(user)) throw new HttpError(403, 'Only the creator can view app health.');
  const count = (sql) => Number((db.prepare(sql).get() || {}).n) || 0;
  let files = 0;
  let bytes = 0;
  try {
    for (const name of readdirSync(UPLOAD_DIR)) {
      try {
        const stat = statSync(join(UPLOAD_DIR, name));
        if (stat.isFile()) { files += 1; bytes += stat.size; }
      } catch { /* skip unreadable entry */ }
    }
  } catch { /* upload dir may not exist yet */ }
  // Bounded missing-media scan: report how many of the sampled references have
  // no file. This never deletes anything and never walks unbounded history.
  let missing = 0;
  const sample = [];
  for (const row of db.prepare('SELECT image FROM post_media ORDER BY id DESC LIMIT 2000').all()) sample.push(row.image);
  for (const row of db.prepare('SELECT key FROM message_attachments ORDER BY message_id DESC LIMIT 2000').all()) sample.push(row.key);
  for (const key of sample) if (key && !mediaKeyExists(key)) missing += 1;
  const counts = {
    users: count('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL'),
    posts: count('SELECT COUNT(*) AS n FROM posts'),
    comments: count('SELECT COUNT(*) AS n FROM comments'),
    messages: count('SELECT COUNT(*) AS n FROM messages'),
    notifications: count('SELECT COUNT(*) AS n FROM notifications'),
    openReports: count("SELECT COUNT(*) AS n FROM reports WHERE status IN ('open', 'reviewing')"),
    uploads: files,
  };
  json(res, 200, {
    ok: true,
    checkedAt: now(),
    uptime: Math.round(process.uptime()),
    counts,
    storage: { files, bytes },
    media: { sampled: sample.length, missing },
    realtime: sse.clientCount ? sse.clientCount() : undefined,
  });
}

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

async function signup(req, res, ctx) {
  const body = await readJson(req);
  const username = clampText(body.username, 20);
  const email = clampText(body.email, 120).toLowerCase();
  const password = String(body.password ?? '');
  const displayName = clampText(body.displayName, 40) || username;

  if (!USERNAME_RE.test(username)) {
    throw new HttpError(400, 'Usernames use 3–20 letters, numbers or underscores.');
  }
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Please enter a valid email address.');
  if (password.length < 8) throw new HttpError(400, 'Passwords need at least 8 characters.');

  if (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(username)) {
    throw new HttpError(409, 'That username is already taken.');
  }
  if (db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(email)) {
    throw new HttpError(409, 'An account with that email already exists.');
  }

  const { salt, hash } = hashPassword(password);
  const recoveryCode = newRecoveryCode();
  const result = db
    .prepare(
      `INSERT INTO users (username, email, display_name, password_hash, password_salt, recovery_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(username, email, displayName, hash, salt, await recoveryHash(recoveryCode), now());

  const id = Number(result.lastInsertRowid);
  startSession(req, res, id);
  json(res, 201, { recoveryCode, user: publicUser(userRow(id), id), releaseSeen: listReleaseSeen(id) });
}

async function login(req, res) {
  const body = await readJson(req);
  const identifier = clampText(body.identifier, 120);
  const password = String(body.password ?? '');
  const row = db
    .prepare(`SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u WHERE u.username = ? COLLATE NOCASE OR u.email = ? COLLATE NOCASE`)
    .get(identifier, identifier);
  if (!row || row.deleted_at || !verifyPassword(password, row.password_salt, row.password_hash)) {
    throw new HttpError(401, 'Wrong username or password.');
  }
  startSession(req, res, row.id);
  json(res, 200, { user: publicUser(row, row.id), releaseSeen: listReleaseSeen(row.id) });
}

async function logout(req, res) {
  endSession(req, res);
  json(res, 200, { ok: true });
}

function me(_req, res, { user }) {
  if (!user) return json(res, 200, { user: null, realtime: true });
  json(res, 200, {
    user: publicUser(user, user.id),
    realtime: true,
    releaseSeen: listReleaseSeen(user.id),
  });
}

/* ------------------------------------------------------------------ */
/* Multi-account switcher                                              */
/* ------------------------------------------------------------------ */

/** The public shape of one account in the device switcher. Reporter/viewer
 *  identity is deliberately limited to what the header already shows. */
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
function listAccounts(req, res, { user }) {
  let deviceId = readDeviceId(req);
  // A session created before device ids existed is claimed the first time its
  // owner opens the switcher, so the current account appears immediately and
  // can be grouped with any account they add later.
  if (user) {
    if (!deviceId) {
      deviceId = randomToken(16);
      addCookie(res, deviceCookie(req, deviceId));
    }
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) {
      db.prepare("UPDATE sessions SET device_id = ? WHERE token = ? AND device_id = ''").run(deviceId, token);
    }
  }
  if (!deviceId) return json(res, 200, { accounts: [], current: user ? user.id : null });
  const rows = db.prepare(
    `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden, MAX(s.created_at) AS _latest
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.device_id = ? AND s.expires_at > ? AND u.deleted_at IS NULL
      GROUP BY u.id
      ORDER BY _latest DESC`,
  ).all(deviceId, now());
  json(res, 200, {
    accounts: rows.map((row) => accountView(row, user ? user.id : null)),
    current: user ? user.id : null,
  });
}

/** Re-select a different account that is already signed in on this device.
 *  Only a live session tied to the same device id can be selected, so this
 *  never lets one browser claim a token it was not issued. */
async function switchAccount(req, res) {
  const deviceId = readDeviceId(req);
  const body = await readJson(req);
  const userId = Number(toStringId(body.userId));
  if (!deviceId || !userId) throw new HttpError(400, 'Choose an account to switch to.');
  const session = db.prepare(
    'SELECT * FROM sessions WHERE device_id = ? AND user_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1',
  ).get(deviceId, userId, now());
  if (!session) throw new HttpError(401, 'That account is no longer signed in on this device.');
  const target = userRow(session.user_id);
  if (!target || target.deleted_at) throw new HttpError(401, 'That account is no longer available.');
  addCookie(res, sessionCookie(req, session.token));
  touchPresence(target.id, session.token);
  json(res, 200, { user: publicUser(target, target.id), releaseSeen: listReleaseSeen(target.id) });
}

/** Forget an account on this device: removes only that account's sessions for
 *  this browser. The account, its content and its other devices are untouched. */
async function removeAccount(req, res, { user }) {
  const deviceId = readDeviceId(req);
  const body = await readJson(req);
  const userId = Number(toStringId(body.userId));
  if (!deviceId || !userId) throw new HttpError(400, 'Choose an account to remove.');
  const result = db.prepare('DELETE FROM sessions WHERE device_id = ? AND user_id = ?').run(deviceId, userId);
  if (user && Number(user.id) === userId) addCookie(res, sessionCookie(req));
  json(res, 200, { ok: true, removed: Number(result.changes) > 0 });
}

/* ------------------------------------------------------------------ */
/* Release announcements ("What's new")                                */
/* ------------------------------------------------------------------ */

const RELEASE_VERSION_MAX = 16;

/** Versions whose release announcement this account already acknowledged. */
function listReleaseSeen(userId) {
  return db
    .prepare('SELECT version FROM release_views WHERE user_id = ? ORDER BY viewed_at DESC LIMIT 50')
    .all(userId)
    .map((row) => row.version);
}

/** Remember that an account has seen a release announcement. Idempotent: the
 *  (user_id, version) primary key means a repeat changes nothing. */
async function markReleaseSeen(req, res, { user }) {
  const body = await readJson(req);
  const version = clampText(body.version, RELEASE_VERSION_MAX);
  if (!version) throw new HttpError(400, 'A version is required.');
  db.prepare('INSERT OR IGNORE INTO release_views (user_id, version, viewed_at) VALUES (?, ?, ?)').run(
    user.id,
    version,
    now(),
  );
  json(res, 200, { ok: true, releaseSeen: listReleaseSeen(user.id) });
}

/* ------------------------------------------------------------------ */
/* Account deactivation (reversible, separate from deletion)           */
/* ------------------------------------------------------------------ */

/** Temporarily deactivate the account. Requires the current password, hides
 *  the account, and invalidates every session so no old token can keep acting.
 *  Nothing is deleted: posts, comments, messages, friendships and media stay. */
async function deactivateAccount(req, res, { user }) {
  const body = await readJson(req);
  const password = String(body.password ?? '');
  if (!verifyPassword(password, user.password_salt, user.password_hash)) {
    throw new HttpError(400, 'Your password is not correct.');
  }
  db.prepare('UPDATE users SET deactivated_at = ? WHERE id = ?').run(now(), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  endSession(req, res);
  json(res, 200, { ok: true, deactivated: true });
}

/** Reactivate the same account. Safe to call more than once. */
function reactivateAccount(_req, res, { user }) {
  db.prepare('UPDATE users SET deactivated_at = NULL WHERE id = ?').run(user.id);
  json(res, 200, { ok: true, user: publicUser(userRow(user.id), user.id) });
}

/* ------------------------------------------------------------------ */
/* Owner-only data export                                              */
/* ------------------------------------------------------------------ */

const EXPORT_TTL = 15 * 60 * 1000; // download links are short-lived
const MAX_EXPORT_BYTES = 60 * 1024 * 1024;

const exportRows = (sql, params = []) => db.prepare(sql).all(...params);

/** Read one of the requesting user's uploads from the dev uploads folder. */
function exportBlob(key) {
  try {
    const file = join(UPLOAD_DIR, basename(key));
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > MAX_EXPORT_BYTES) return null;
    return new Uint8Array(readFileSync(file));
  } catch {
    return null;
  }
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

function createExport(_req, res, { user }) {
  const stamp = now();
  // Lazy housekeeping: expire mistakes and drop very old job rows. The export
  // data itself is never stored, so there is nothing else to clean up.
  db.prepare(
    "UPDATE export_jobs SET status = 'expired' WHERE user_id = ? AND status IN ('ready', 'failed') AND expires_at <= ?",
  ).run(user.id, stamp);
  db.prepare('DELETE FROM export_jobs WHERE user_id = ? AND created_at < ?').run(
    user.id,
    stamp - 7 * 24 * 60 * 60 * 1000,
  );
  const id = randomToken(24);
  const expiresAt = stamp + EXPORT_TTL;
  db.prepare(
    'INSERT INTO export_jobs (id, user_id, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, user.id, 'ready', stamp, expiresAt);
  json(res, 201, {
    export: exportView({
      id, status: 'ready', created_at: stamp, expires_at: expiresAt, size_bytes: 0,
      entry_count: 0, downloaded_at: null, error: '',
    }),
  });
}

function getExport(_req, res, { user, params }) {
  const row = db.prepare('SELECT * FROM export_jobs WHERE id = ? AND user_id = ?').get(params.id, user.id);
  if (!row) throw new HttpError(404, 'That export does not exist.');
  if (row.status === 'ready' && Number(row.expires_at) <= now()) {
    db.prepare("UPDATE export_jobs SET status = 'expired' WHERE id = ?").run(row.id);
    row.status = 'expired';
  }
  json(res, 200, { export: exportView(row) });
}

async function downloadExport(_req, res, { user, params }) {
  const row = db.prepare('SELECT * FROM export_jobs WHERE id = ? AND user_id = ?').get(params.id, user.id);
  if (!row) throw new HttpError(404, 'That export does not exist.');
  if (Number(row.expires_at) <= now()) {
    db.prepare("UPDATE export_jobs SET status = 'expired' WHERE id = ?").run(row.id);
    throw new HttpError(410, 'This download link expired. Request a fresh export.');
  }
  let archive;
  let count = 0;
  try {
    const { entries } = await collectExport({
      userId: user.id,
      q: exportRows,
      blob: exportBlob,
      maxBytes: MAX_EXPORT_BYTES,
    });
    archive = await buildZip(entries);
    count = entries.length;
    db.prepare(
      "UPDATE export_jobs SET status = 'ready', size_bytes = ?, entry_count = ?, downloaded_at = ?, error = '' WHERE id = ?",
    ).run(archive.length, count, now(), row.id);
  } catch (error) {
    db.prepare("UPDATE export_jobs SET status = 'failed', error = ? WHERE id = ?").run(
      String(error.message || 'Export failed.').slice(0, 300),
      row.id,
    );
    throw error;
  }
  const day = new Date().toISOString().slice(0, 10);
  const filename = `twenty-${String(user.username).replace(/[^A-Za-z0-9_-]/g, '')}-${day}.zip`;
  res.writeHead(200, {
    'content-type': 'application/zip',
    'content-disposition': `attachment; filename="${filename}"`,
    'content-length': archive.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(Buffer.from(archive));
}

function writePassword(update, params, userId, hash, keepToken = null) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const { changes } = db.prepare(update).run(...params);
    if (changes) {
      if (keepToken) db.prepare(`${revokeOnPasswordUpdate} AND token <> ?`).run(userId, hash, keepToken);
      else db.prepare(revokeOnPasswordUpdate).run(userId, hash);
    }
    db.exec('COMMIT');
    return changes;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

async function createRecoveryCode(req, res, { user }) {
  const body = await readJson(req);
  if (!verifyPassword(String(body.currentPassword ?? ''), user.password_salt, user.password_hash)) {
    throw new HttpError(400, 'Your current password is not correct.');
  }
  const recoveryCode = newRecoveryCode();
  const result = db.prepare(replaceRecoveryCode).run(await recoveryHash(recoveryCode), user.id, user.password_hash);
  if (!result.changes) throw new HttpError(400, 'Your current password is not correct.');
  json(res, 200, { recoveryCode });
}

async function reset(req, res) {
  const body = await readJson(req);
  const identifier = clampText(body.identifier, 120);
  const code = clampText(body.code, 64);
  const password = String(body.password ?? '');
  if (password.length < 8) throw new HttpError(400, 'Passwords need at least 8 characters.');
  const oldHash = await recoveryHash(code);
  const row = db.prepare(findRecoveryUser).get(identifier, identifier, oldHash);
  if (!row) throw new HttpError(400, 'That username or recovery code is not correct.');
  const { salt, hash } = hashPassword(password);
  const recoveryCode = newRecoveryCode();
  const params = [hash, salt, await recoveryHash(recoveryCode), row.id, oldHash];
  if (!writePassword(resetWithCode, params, row.id, hash)) {
    throw new HttpError(400, 'That username or recovery code is not correct.');
  }
  json(res, 200, { recoveryCode });
}

async function changePassword(req, res, { user, token }) {
  const body = await readJson(req);
  const current = String(body.currentPassword ?? '');
  const next = String(body.newPassword ?? '');
  if (!verifyPassword(current, user.password_salt, user.password_hash)) {
    throw new HttpError(400, 'Your current password is not correct.');
  }
  if (next.length < 8) throw new HttpError(400, 'New passwords need at least 8 characters.');
  const { salt, hash } = hashPassword(next);
  const params = [hash, salt, user.id, user.password_hash, token, now()];
  if (!writePassword(changeWithPassword, params, user.id, hash, token)) {
    throw new HttpError(400, 'Your current password is not correct.');
  }
  json(res, 200, { ok: true });
}

async function updateProfile(req, res, { user }) {
  const contentType = req.headers['content-type'] || '';
  let fields = {};
  let files = [];
  if (contentType.includes('multipart/form-data')) {
    const raw = await readBody(req);
    ({ fields, files } = parseMultipart(raw, contentType));
  } else {
    fields = await readJson(req);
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
  // The previous picture is only released after the row is updated, so a key
  // still used by a post the person reused it in is never removed.
  let releasedAvatar = null;
  const avatarFile = files.find((f) => f.name === 'avatar');
  if (avatarFile && avatarFile.data.length) {
    const saved = saveUpload(avatarFile, 'av', MAX_AVATAR_BYTES);
    releasedAvatar = user.avatar || null;
    avatar = saved;
    // A brand-new picture starts with a fresh crop unless one is supplied.
    avatarCrop = '';
  } else if (String(fields.removeAvatar) === 'true') {
    releasedAvatar = user.avatar || null;
    avatar = null;
    avatarCrop = '';
  }
  if ('avatarCrop' in fields) avatarCrop = sanitizeCrop(fields.avatarCrop);

  db.prepare('UPDATE users SET display_name = ?, bio = ?, pronouns = ?, profile_link = ?, avatar = ?, avatar_crop = ? WHERE id = ?').run(
    displayName || user.username,
    bio,
    pronouns,
    link,
    avatar,
    avatarCrop,
    user.id,
  );
  if (releasedAvatar) cleanupUploads([releasedAvatar]);
  json(res, 200, { user: publicUser(userRow(user.id), user.id) });
}

/** Availability probe for the settings form. Never exposes account details. */
function usernameAvailable(_req, res, { user, url }) {
  const username = clampText(url.searchParams.get('username'), 20);
  if (!username) return json(res, 200, { username, available: false, valid: false, reason: 'empty' });
  if (!USERNAME_RE.test(username)) {
    return json(res, 200, { username, available: false, valid: false, reason: 'invalid' });
  }
  if (username.toLowerCase() === user.username.toLowerCase()) {
    return json(res, 200, { username, available: false, valid: true, reason: 'same' });
  }
  const taken = db.prepare('SELECT 1 AS x FROM users WHERE username = ? COLLATE NOCASE').get(username);
  return json(res, 200, { username, available: !taken, valid: true, reason: taken ? 'taken' : 'ok' });
}

/** Rename the signed-in account in place: the user id (and everything that
 *  points at it) never changes. Uniqueness is enforced by the database and
 *  re-checked atomically so two concurrent claims cannot both win. */
async function changeUsername(req, res, { user }) {
  const body = await readJson(req);
  const username = clampText(body.username, 20);
  if (!USERNAME_RE.test(username)) {
    throw new HttpError(400, 'Usernames use 3–20 letters, numbers or underscores.');
  }
  if (username.toLowerCase() === user.username.toLowerCase()) {
    throw new HttpError(400, 'That is already your username.');
  }
  try {
    const result = db
      .prepare(
        `UPDATE users SET username = ?
         WHERE id = ? AND NOT EXISTS (
           SELECT 1 FROM users WHERE username = ? COLLATE NOCASE AND id <> ?
         )`,
      )
      .run(username, user.id, username, user.id);
    if (result.changes !== 1) throw new HttpError(409, 'That username is already taken.');
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (/unique|constraint/i.test(String(error.message))) {
      throw new HttpError(409, 'That username is already taken.');
    }
    throw error;
  }
  json(res, 200, { user: publicUser(userRow(user.id), user.id), previous: user.username });
}

/** Every upload key owned by this account: avatar, post media, songs, the
 *  attachments of its live messages, and the attachments of saved threads it
 *  owns (its own messages kept from someone else's earlier deletion). Keys are
 *  captured before any rows are removed so nothing is missed. */
function collectUserUploadKeys(userId) {
  const keys = new Set();
  const add = (value) => { if (value) keys.add(value); };
  const user = db.prepare('SELECT avatar FROM users WHERE id = ?').get(userId);
  if (user) add(user.avatar);
  for (const row of db.prepare('SELECT image FROM posts WHERE user_id = ?').all(userId)) add(row.image);
  for (const row of db
    .prepare('SELECT image FROM post_media WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)')
    .all(userId)) add(row.image);
  for (const row of db
    .prepare('SELECT pv.key FROM post_videos pv JOIN posts p ON p.id = pv.post_id WHERE p.user_id = ?')
    .all(userId)) add(row.key);
  for (const row of db.prepare('SELECT audio, cover FROM songs WHERE user_id = ?').all(userId)) {
    add(row.audio);
    add(row.cover);
  }
  try {
    for (const row of db.prepare('SELECT media_key, image_key FROM station_media WHERE user_id = ?').all(userId)) {
      add(row.media_key);
      add(row.image_key);
    }
    for (const row of db.prepare('SELECT storage_key FROM station_upload_sessions WHERE user_id = ?').all(userId)) {
      add(row.storage_key);
    }
  } catch {
    // Tables may not exist until the additive migration runs; nothing to collect.
  }
  for (const row of db.prepare('SELECT image_key FROM favorite_category_covers WHERE user_id = ?').all(userId)) {
    add(row.image_key);
  }
  for (const row of db
    .prepare(
      `SELECT c.image_key FROM favorite_item_covers c
       JOIN profile_favorites f ON f.id = c.favorite_id
       WHERE f.user_id = ?`,
    )
    .all(userId)) {
    add(row.image_key);
  }
  for (const row of db
    .prepare(
      `SELECT a.key, a.thumb FROM message_attachments a
        JOIN messages m ON m.id = a.message_id
       WHERE m.sender_id = ?`,
    )
    .all(userId)) {
    add(row.key);
    add(row.thumb);
  }
  for (const row of db
    .prepare(
      `SELECT a.key, a.thumb FROM saved_message_attachments a
        JOIN saved_messages m ON m.id = a.message_id
        JOIN saved_conversations s ON s.id = m.conversation_id
       WHERE s.owner_id = ?`,
    )
    .all(userId)) {
    add(row.key);
    add(row.thumb);
  }
  for (const row of db
    .prepare('SELECT key, thumb FROM saved_item_attachments WHERE item_id IN (SELECT id FROM saved_items WHERE owner_id = ?)')
    .all(userId)) {
    add(row.key);
    add(row.thumb);
  }
  try {
    for (const row of db.prepare('SELECT image_key FROM window_entries WHERE user_id = ?').all(userId)) add(row.image_key);
  } catch {
    // Window tables may not exist until the additive migration runs.
  }
  try {
    for (const row of db.prepare('SELECT image_key FROM roll_frames WHERE user_id = ?').all(userId)) add(row.image_key);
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
 *  every live conversation involving this account is dropped in one step.
 *  Surviving upload bytes are kept; the deleted account's owned uploads are
 *  removed once no record still references them. Requires the current password
 *  and the exact username as confirmation. */
async function deleteAccount(req, res, { user }) {
  const body = await readJson(req);
  const password = String(body.password ?? '');
  const typed = clampText(body.username, 40);
  if (user.is_creator) throw new HttpError(403, 'The creator account cannot be deleted.');
  if (!verifyPassword(password, user.password_salt, user.password_hash)) {
    throw new HttpError(403, 'Your current password is not correct.');
  }
  if (typed.toLowerCase() !== user.username.toLowerCase()) {
    throw new HttpError(400, 'Type your username to confirm.');
  }

  removeUserAccount(user);
  addCookie(res, sessionCookie(req));
  json(res, 200, { ok: true, deleted: true });
}

/** Shared, transaction-safe permanent removal used by self-deletion and the
 *  creator's carefully confirmed account-deletion moderation action. The caller
 *  is responsible for authorization and confirmation. */
function removeUserAccount(user) {
  const uploadKeys = collectUserUploadKeys(user.id);
  const at = now();

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Keep the other participant's messages from every shared conversation,
    //    then 2. drop those conversations (which removes this account's messages
    //    and all their reactions, pins, receipts and typing rows by cascade).
    db.prepare(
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
    ).run(user.id, user.id, user.id, at, user.id, user.id, user.id);
    db.prepare(
      `INSERT OR IGNORE INTO saved_messages
         (id, conversation_id, sender_id, body, reply_to_id, edited_at, forwarded_from, created_at)
       SELECT m.id, m.conversation_id, m.sender_id, m.body, m.reply_to_id,
              m.edited_at, m.forwarded_from, m.created_at
         FROM messages m
         JOIN saved_conversations s ON s.id = m.conversation_id
        WHERE m.sender_id <> ?`,
    ).run(user.id);
    db.prepare(
      `INSERT OR IGNORE INTO saved_message_attachments
         (message_id, kind, key, mime, name, size, width, height, duration, thumb, created_at)
       SELECT a.message_id, a.kind, a.key, a.mime, a.name, a.size,
              a.width, a.height, a.duration, a.thumb, a.created_at
         FROM message_attachments a
         JOIN saved_messages sm ON sm.id = a.message_id`,
    ).run();

    // 3. Drop notifications that still point at this account's posts/comments,
    //    including ones whose recipient is someone else.
    db.prepare(
      `DELETE FROM notifications
        WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?)
           OR comment_id IN (SELECT id FROM comments WHERE user_id = ?)`,
    ).run(user.id, user.id);

    // 3b. Remove every friendship and pending friend request involving this
    //     account, in one direction only. The users cascade below also covers
    //     this, but the explicit, id-scoped delete guarantees the relationships
    //     are gone even if foreign keys were ever disabled, and it can never
    //     touch a friendship between two other people.
    db.prepare('DELETE FROM friendships WHERE requester_id = ? OR addressee_id = ?').run(user.id, user.id);
    db.prepare(
      `DELETE FROM notifications
        WHERE type IN ('friend_request', 'friend_accept')
          AND (user_id = ? OR actor_id = ?)`,
    ).run(user.id, user.id);

    // 4. Drop every live conversation involving this account.
    db.prepare('DELETE FROM conversations WHERE user_a = ? OR user_b = ?').run(user.id, user.id);

    // 4b. Keep other people's replies to this account's comments. The comment
    //     tree cascades on delete, so re-point replies that sit under one of the
    //     removed comments: deeper replies keep their surviving parent (and use
    //     it as their thread root), direct children detach to top level. Nobody
    //     else's words are removed.
    db.prepare(
      `UPDATE comments SET root_id = parent_id
        WHERE user_id <> ? AND parent_id IS NOT NULL
          AND parent_id NOT IN (SELECT id FROM comments WHERE user_id = ?)
          AND root_id IN (SELECT id FROM comments WHERE user_id = ?)`,
    ).run(user.id, user.id, user.id);
    db.prepare(
      `UPDATE comments SET parent_id = NULL, root_id = NULL
        WHERE user_id <> ? AND parent_id IN (SELECT id FROM comments WHERE user_id = ?)`,
    ).run(user.id, user.id);

    // 5. Delete the account row. Foreign-key cascades remove the rest of its
    //    content: posts and their media/likes/comments/reposts, songs, sessions,
    //    friendships, mutes, remaining notifications, profile order, favorites,
    //    push subscriptions and any saved threads it owns.
    db.prepare('DELETE FROM favorite_category_covers WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM favorite_item_covers WHERE favorite_id IN (SELECT id FROM profile_favorites WHERE user_id = ?)').run(user.id);
    db.prepare('DELETE FROM profile_favorites WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM station_playlist WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM station_media WHERE user_id = ?').run(user.id);
    try {
      db.prepare('DELETE FROM station_upload_sessions WHERE user_id = ?').run(user.id);
    } catch { /* table may not exist before the additive migration */ }
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }

  // Only now are the owned uploads unreferenced; survivors' bytes are still in
  // use by their saved threads, so cleanupUploads keeps them.
  cleanupUploads(uploadKeys);
}

function searchUsers(req, res, { user, url }) {
  const q = clampText(url.searchParams.get('q'), 40);
  const rows = q
    ? db
        .prepare(
          `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u
           WHERE (u.username LIKE ? OR u.display_name LIKE ?) AND u.id <> ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
           ORDER BY u.username LIMIT 20`,
        )
        .all(`%${q}%`, `%${q}%`, user ? user.id : 0)
    : db
        .prepare(`SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u WHERE u.id <> ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL ORDER BY u.id DESC LIMIT 20`)
        .all(user ? user.id : 0);
  json(res, 200, { users: withRelation(rows, user ? user.id : null) });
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
function favoritesFor(userId, viewerId) {
  const rows = db
    .prepare('SELECT * FROM profile_favorites WHERE user_id = ? ORDER BY position ASC, id ASC')
    .all(userId);
  const covers = favoriteItemCoversFor(userId);
  const visible = viewerId === userId ? rows : rows.filter((row) => {
    const visibility = row.visibility || 'everyone';
    return visibility === 'everyone'
      || (visibility === 'friends' && relationBetween(viewerId, userId) === 'friends');
  });
  return visible.map((row) => ({ ...favoriteView(row), cover: covers.get(row.id) || null }));
}

/** Each favorite item's optional custom cover, keyed by favorite id. Covers are
 *  presentation only, so they follow the same visibility as the item itself.
 *  Read defensively: the table arrives with a purely additive migration. */
function favoriteItemCoversFor(userId) {
  const map = new Map();
  const rows = db
    .prepare(
      `SELECT c.favorite_id, c.image_key, c.crop
       FROM favorite_item_covers c
       JOIN profile_favorites f ON f.id = c.favorite_id
       WHERE f.user_id = ?`,
    )
    .all(userId);
  for (const row of rows) {
    map.set(row.favorite_id, {
      image: mediaUrl(row.image_key), key: row.image_key, crop: cropValue(row.crop),
    });
  }
  return map;
}

/** A profile's per-category cover images, keyed by category. Covers are
 *  presentation only, so like the favorites they are shared with every viewer.
 *  Each category is independent: a cover is stored as its own row. */
function favoriteCoversFor(userId) {
  const rows = db
    .prepare('SELECT category, image_key, crop FROM favorite_category_covers WHERE user_id = ?')
    .all(userId);
  const covers = {};
  for (const row of rows) {
    covers[row.category] = { image: mediaUrl(row.image_key), key: row.image_key, crop: cropValue(row.crop) };
  }
  return covers;
}

function getProfile(req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target || target.deleted_at || target.deactivated_at) throw new HttpError(404, 'That profile does not exist.');
  const viewer = user ? user.id : null;
  const posts = db
    .prepare(
      `${POST_SELECT} WHERE p.hidden_from_profile = 0 AND ${livePostClause('p')} AND (
         p.user_id = ?
         OR EXISTS(SELECT 1 FROM post_collaborators pc
                   WHERE pc.post_id = p.id AND pc.user_id = ? AND pc.status = 'accepted')
       ) ORDER BY p.id DESC`,
    )
    .all(viewer, viewer, target.id, target.id);
  const reposts = db
    .prepare(`${REPOST_SELECT} WHERE r.user_id = ? AND ${livePostClause('p')} ORDER BY r.id DESC LIMIT 60`)
    .all(viewer, viewer, target.id)
    .map((row) => repostView(row, viewer));
  const songs = db
    .prepare('SELECT * FROM songs WHERE user_id = ? ORDER BY id DESC')
    .all(target.id)
    .map(songView);
  // Presentation-only custom grid order; stale entries are simply ignored by
  // the client when the post/repost no longer exists.
  const order = db
    .prepare('SELECT kind, item_id FROM profile_order WHERE user_id = ? ORDER BY position ASC')
    .all(target.id)
    .map((row) => `${row.kind}:${row.item_id}`);
  const viewerMuted = viewer ? mutedEither(viewer, target.id) : false;
  const card = ensureIdCard(target.id);
  const gardenVisibility = flowerVisibilityFor(target.id);
  const gardenCanView = (!!viewer && Number(viewer) === Number(target.id))
    || gardenVisibility === FLOWER_GARDEN_VISIBILITY.EVERYONE;
  const gardenFlowerCount = gardenCanView
    ? Number(db.prepare('SELECT COUNT(*) AS n FROM user_flowers WHERE user_id = ? AND moved_at IS NOT NULL').get(target.id).n) || 0
    : 0;
  json(res, 200, {
    user: {
      ...publicUser(target, viewer),
      relation: relationBetween(viewer, target.id),
      // Muting is a private relationship: only the signed-in viewer learns it.
      ...(viewer ? { muted: isMuted(viewer, target.id) } : {}),
      presence: presenceViewFor(target.id, viewer),
      idCard: { publicId: card.public_id, tagline: card.tagline || '' },
    },
    postCount: posts.length,
    friends: friendCount(target.id),
    garden: { canView: gardenCanView, flowerCount: gardenFlowerCount },
    posts: posts.map((row) => postView(row, null, viewer)),
    reposts,
    songs,
    favorites: favoritesFor(target.id, viewer),
    favoriteCovers: favoriteCoversFor(target.id),
    order,
  });
}

/* ------------------------------------------------------------------ */
/* Presence privacy                                                    */
/* ------------------------------------------------------------------ */

function getPresence(_req, res, { user }) {
  const settings = presenceSettingsFor(user.id);
  json(res, 200, {
    presence: {
      showOnline: settings.showOnline,
      showLastActive: settings.showLastActive,
      lastActiveAt: settings.lastActiveAt,
    },
  });
}

function savePresenceSettings(userId, body, base) {
  const showOnline = typeof body.showOnline === 'boolean' ? body.showOnline : base.showOnline;
  const showLastActive = typeof body.showLastActive === 'boolean' ? body.showLastActive : base.showLastActive;
  const stamp = now();
  const lastActive = base.lastActiveAt ?? stamp;
  db.prepare(
    `INSERT INTO user_presence_settings (user_id, show_online, show_last_active, last_active_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       show_online = excluded.show_online,
       show_last_active = excluded.show_last_active,
       last_active_at = COALESCE(user_presence_settings.last_active_at, excluded.last_active_at),
       updated_at = excluded.updated_at`,
  ).run(userId, showOnline ? 1 : 0, showLastActive ? 1 : 0, lastActive, stamp);
  return presenceSettingsFor(userId);
}

async function setPresence(req, res, { user }) {
  const body = await readJson(req);
  const settings = savePresenceSettings(user.id, body, presenceSettingsFor(user.id));
  json(res, 200, {
    presence: {
      showOnline: settings.showOnline,
      showLastActive: settings.showLastActive,
      lastActiveAt: settings.lastActiveAt,
    },
  });
}

/* ------------------------------------------------------------------ */
/* Digital ID card                                                     */
/* ------------------------------------------------------------------ */

function getIdCard(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target || target.deleted_at || target.deactivated_at) throw new HttpError(404, 'That profile does not exist.');
  const card = ensureIdCard(target.id);
  json(res, 200, { idCard: idCardPayload(target, card, user ? user.id : null) });
}

async function updateIdCard(req, res, { user }) {
  const body = await readJson(req);
  const card = ensureIdCard(user.id);
  const tagline = body.tagline !== undefined ? sanitizeTagline(body.tagline) : (card.tagline || '');
  db.prepare('UPDATE user_id_cards SET tagline = ?, updated_at = ? WHERE user_id = ?').run(tagline, now(), user.id);
  const freshCard = db.prepare('SELECT * FROM user_id_cards WHERE user_id = ?').get(user.id);
  const target = userRow(user.id);
  json(res, 200, { idCard: idCardPayload(target, freshCard, user.id) });
}

function getOwnIdCard(_req, res, { user }) {
  const card = ensureIdCard(user.id);
  json(res, 200, { idCard: idCardPayload(user, card, user.id) });
}

/* ------------------------------------------------------------------ */
/* Post location search                                                */
/* ------------------------------------------------------------------ */

async function searchLocations(_req, res, { user, url }) {
  if (!user) throw new HttpError(401, 'Please sign in first.');
  const query = String(url.searchParams.get('q') || '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (query.length < 2) return json(res, 200, { query, results: [] });
  const results = [];
  try {
    const endpoint = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=en&format=json`;
    const response = await fetch(endpoint, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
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
    // Offline, rate-limited or malformed upstream: the composer falls back to
    // manual place entry, so a failed search is simply an empty result list.
  }
  json(res, 200, { query, results: results.slice(0, 6) });
}

/* ------------------------------------------------------------------ */
/* Login activity and session management                               */
/* ------------------------------------------------------------------ */

async function listSessions(_req, res, { user, token }) {
  const rows = db
    .prepare(
      `SELECT s.token, s.created_at, s.expires_at,
              sm.browser, sm.os, sm.device_label, sm.login_location,
              sm.last_seen_at, sm.created_at AS meta_created_at
         FROM sessions s
         LEFT JOIN session_meta sm ON sm.session_token = s.token
        WHERE s.user_id = ?
        ORDER BY COALESCE(sm.last_seen_at, s.created_at) DESC, s.created_at DESC
        LIMIT 50`,
    )
    .all(user.id);
  const stamp = now();
  const sessions = [];
  for (const row of rows) {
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
  json(res, 200, { sessions });
}

async function revokeSession(_req, res, { user, token, params }) {
  const wanted = String(params.sessionId || '').trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(wanted)) throw new HttpError(404, 'That session was not found.');
  const rows = db.prepare('SELECT token FROM sessions WHERE user_id = ?').all(user.id);
  let match = null;
  for (const row of rows) {
    if ((await sessionPublicId(row.token)) === wanted) {
      match = row.token;
      break;
    }
  }
  if (!match) throw new HttpError(404, 'That session was not found.');
  if (match === token) throw new HttpError(400, 'Use Sign out to end the current session.');
  db.prepare('DELETE FROM session_meta WHERE session_token = ?').run(match);
  const result = db.prepare('DELETE FROM sessions WHERE token = ? AND user_id = ?').run(match, user.id);
  json(res, 200, { ok: true, revoked: wanted, revokedCount: Number(result.changes) || 0 });
}

function revokeOtherSessions(_req, res, { user, token }) {
  const rows = db.prepare('SELECT token FROM sessions WHERE user_id = ? AND token <> ?').all(user.id, token || '');
  const deleteMeta = db.prepare('DELETE FROM session_meta WHERE session_token = ?');
  for (const row of rows) deleteMeta.run(row.token);
  const result = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(user.id, token || '');
  const revoked = Number(result.changes) || rows.length;
  json(res, 200, { ok: true, revokedCount: revoked });
}

/* ------------------------------------------------------------------ */
/* Songs                                                               */
/* ------------------------------------------------------------------ */

/**
 * Save the owner's custom profile grid order. This only rewrites
 * `profile_order` presentation rows; it never touches posts, reposts,
 * timestamps, likes or comments. Entries the caller does not own are ignored.
 */
async function reorderProfile(req, res, { user }) {
  const body = await readJson(req);
  const raw = Array.isArray(body.order) ? body.order : Array.isArray(body.items) ? body.items : [];
  const postCheck = db.prepare('SELECT 1 AS ok FROM posts WHERE id = ? AND user_id = ?');
  const repostCheck = db.prepare('SELECT 1 AS ok FROM reposts WHERE id = ? AND user_id = ?');
  const cleaned = [];
  const seen = new Set();
  for (const entry of raw) {
    const text = String(entry || '').trim();
    const match = /^([pr]):(\d+)$/.exec(text);
    if (!match) continue;
    if (seen.has(text)) continue;
    const kind = match[1];
    const itemId = Number(match[2]);
    const exists = kind === 'p' ? postCheck.get(itemId, user.id) : repostCheck.get(itemId, user.id);
    if (!exists) continue;
    seen.add(text);
    cleaned.push({ kind, itemId });
  }

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM profile_order WHERE user_id = ?').run(user.id);
    const insert = db.prepare('INSERT INTO profile_order (user_id, kind, item_id, position) VALUES (?, ?, ?, ?)');
    cleaned.forEach((item, index) => insert.run(user.id, item.kind, item.itemId, index));
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }

  json(res, 200, { order: cleaned.map((item) => `${item.kind}:${item.itemId}`) });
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

async function createFavorite(req, res, { user }) {
  const body = await readJson(req);
  const fields = favoriteFields(body);
  const count = db.prepare('SELECT COUNT(*) AS n FROM profile_favorites WHERE user_id = ?').get(user.id).n;
  if (count >= MAX_FAVORITES) throw new HttpError(400, 'You have reached the favorites limit.');
  const next = db
    .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM profile_favorites WHERE user_id = ?')
    .get(user.id).p;
  const result = db
    .prepare(
      `INSERT INTO profile_favorites (user_id, category, title, subtitle, detail, position, visibility, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(user.id, fields.category, fields.title, fields.subtitle, fields.detail, Number(next) || 0, fields.visibility, now());
  const row = db.prepare('SELECT * FROM profile_favorites WHERE id = ?').get(result.lastInsertRowid);
  json(res, 201, { favorite: favoriteView(row) });
}

async function updateFavorite(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM profile_favorites WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'That favorite is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your favorite.');
  const body = await readJson(req);
  const fields = favoriteFields(body, row);
  db.prepare('UPDATE profile_favorites SET category = ?, title = ?, subtitle = ?, detail = ?, visibility = ? WHERE id = ?')
    .run(fields.category, fields.title, fields.subtitle, fields.detail, fields.visibility, id);
  json(res, 200, { favorite: favoriteView(db.prepare('SELECT * FROM profile_favorites WHERE id = ?').get(id)) });
}

async function deleteFavorite(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM profile_favorites WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'That favorite is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your favorite.');
  // Drop the item's cover reference too (the users/favorites cascade also
  // covers this) so nothing lingers if foreign keys were ever disabled. The
  // upload bytes are never touched.
  db.prepare('DELETE FROM favorite_item_covers WHERE favorite_id = ?').run(id);
  db.prepare('DELETE FROM profile_favorites WHERE id = ?').run(id);
  json(res, 200, { deleted: id });
}

/** Persist the owner's custom favorites order. Only their own rows move; ids
 *  that are not theirs (or are unknown/duplicated) are ignored. */
async function reorderFavorites(req, res, { user }) {
  const body = await readJson(req);
  const raw = Array.isArray(body.order) ? body.order : Array.isArray(body.items) ? body.items : [];
  const owned = new Set(
    db.prepare('SELECT id FROM profile_favorites WHERE user_id = ?').all(user.id).map((r) => Number(r.id)),
  );
  const seen = new Set();
  const cleaned = [];
  for (const entry of raw) {
    const id = toStringId(entry);
    if (id === null || !owned.has(id) || seen.has(id)) continue;
    seen.add(id);
    cleaned.push(id);
  }
  db.exec('BEGIN');
  try {
    const update = db.prepare('UPDATE profile_favorites SET position = ? WHERE id = ? AND user_id = ?');
    cleaned.forEach((id, index) => update.run(index, id, user.id));
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }
  json(res, 200, { order: cleaned });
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

async function setFavoriteCover(req, res, { user, params }) {
  const category = favoriteCoverCategory(params);
  const body = await readJson(req);
  const key = String(body.key || '').trim();
  // Trust the key only if it names a real stored upload, exactly like the
  // message-attachment path; the client uploads the bytes first.
  if (!MEDIA_KEY_RE.test(key) || !mediaKeyExists(key)) {
    throw new HttpError(400, 'Please choose a valid image.');
  }
  const crop = sanitizeCrop(body.crop);
  db.prepare(
    `INSERT INTO favorite_category_covers (user_id, category, image_key, crop, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, category) DO UPDATE SET image_key = excluded.image_key, crop = excluded.crop`,
  ).run(user.id, category, key, crop, now());
  json(res, 200, { cover: { category, image: mediaUrl(key), key, crop: cropValue(crop) } });
}

async function deleteFavoriteCover(req, res, { user, params }) {
  const category = favoriteCoverCategory(params);
  // Only the reference is removed; the underlying upload is intentionally kept.
  db.prepare('DELETE FROM favorite_category_covers WHERE user_id = ? AND category = ?').run(user.id, category);
  json(res, 200, { deleted: category });
}

/** A single favorite item's optional custom cover. It lives in its own row
 *  (its own table, keyed by the favorite id), so it never collides with,
 *  reads from or overwrites any other item's cover, any per-category cover or
 *  the item's own original artwork. */
async function setFavoriteItemCover(req, res, { user, params }) {
  const id = toStringId(params.id);
  const favorite = db
    .prepare('SELECT id FROM profile_favorites WHERE id = ? AND user_id = ?')
    .get(id, user.id);
  if (!favorite) throw new HttpError(404, 'That favorite is gone.');
  const body = await readJson(req);
  const key = String(body.key || '').trim();
  // Trust the key only if it names a real stored upload, exactly like the
  // message-attachment path; the client uploads the bytes first.
  if (!MEDIA_KEY_RE.test(key) || !mediaKeyExists(key)) {
    throw new HttpError(400, 'Please choose a valid image.');
  }
  const crop = sanitizeCrop(body.crop);
  db.prepare(
    `INSERT INTO favorite_item_covers (favorite_id, image_key, crop, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(favorite_id) DO UPDATE SET image_key = excluded.image_key, crop = excluded.crop`,
  ).run(id, key, crop, now());
  json(res, 200, { cover: { image: mediaUrl(key), key, crop: cropValue(crop) } });
}

async function deleteFavoriteItemCover(req, res, { user, params }) {
  const id = toStringId(params.id);
  const favorite = db
    .prepare('SELECT id FROM profile_favorites WHERE id = ? AND user_id = ?')
    .get(id, user.id);
  if (!favorite) throw new HttpError(404, 'That favorite is gone.');
  // Only the reference is removed; the underlying upload is intentionally kept.
  db.prepare('DELETE FROM favorite_item_covers WHERE favorite_id = ?').run(id);
  json(res, 200, { deleted: id });
}

async function createSong(req, res, { user }) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) throw new HttpError(400, 'Expected an upload.');

  const raw = await readBody(req, 20 * 1024 * 1024);
  const { fields, files } = parseMultipart(raw, contentType);
  const title = clampText(fields.title, 60);
  if (!title) throw new HttpError(400, 'Give your song a name.');
  const artist = clampText(fields.artist, 60);

  const audioFile = files.find((f) => f.name === 'audio');
  const coverFile = files.find((f) => f.name === 'cover');

  // A profile has one song; remember the old rows so they can be replaced.
  const previous = db.prepare('SELECT audio, cover FROM songs WHERE user_id = ?').all(user.id);

  const audio = saveAudio(audioFile, 'song', MAX_AUDIO_BYTES);
  let cover = null;
  try {
    if (coverFile && coverFile.data && coverFile.data.length) {
      cover = saveUpload(coverFile, 'cover', MAX_IMAGE_BYTES);
    }
  } catch (error) {
    removeUpload(audio);
    throw error;
  }

  let result;
  try {
    db.exec('BEGIN');
    db.prepare('DELETE FROM songs WHERE user_id = ?').run(user.id);
    result = db
      .prepare('INSERT INTO songs (user_id, title, artist, audio, cover, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(user.id, title, artist, audio, cover, now());
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    removeUpload(audio);
    if (cover) removeUpload(cover);
    throw error;
  }

  for (const old of previous) {
    removeUpload(old.audio);
    removeUpload(old.cover);
  }

  const row = db.prepare('SELECT * FROM songs WHERE id = ?').get(Number(result.lastInsertRowid));
  json(res, 201, { song: songView(row) });
}

function deleteSong(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM songs WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'That song is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your song.');
  db.prepare('DELETE FROM songs WHERE id = ?').run(id);
  removeUpload(row.audio);
  removeUpload(row.cover);
  json(res, 200, { ok: true });
}

/* ------------------------------------------------------------------ */
/* Friends                                                             */
/* ------------------------------------------------------------------ */

/** The viewer's relationship to someone: self | none | outgoing | incoming | friends. */
function relationBetween(viewerId, targetId) {
  if (!viewerId) return 'none';
  if (viewerId === targetId) return 'self';
  const row = db
    .prepare(
      `SELECT requester_id, status FROM friendships
       WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
    )
    .get(viewerId, targetId, targetId, viewerId);
  if (!row) return 'none';
  if (row.status === 'accepted') return 'friends';
  return row.requester_id === viewerId ? 'outgoing' : 'incoming';
}

const friendCount = (userId) => {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM friendships
       WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`,
    )
    .get(userId, userId);
  return Number(row.n) || 0;
};

/** Decorate a list of user rows with the viewer's relation to each, plus
 *  whether the viewer has muted them (private to the viewer). */
function withRelation(rows, viewer) {
  const viewerId = viewer && typeof viewer === 'object' ? viewer.id : viewer;
  const map = new Map();
  const muted = new Set();
  if (viewerId) {
    const rels = db
      .prepare(
        `SELECT requester_id, addressee_id, status FROM friendships
         WHERE requester_id = ? OR addressee_id = ?`,
      )
      .all(viewerId, viewerId);
    for (const r of rels) {
      const other = r.requester_id === viewerId ? r.addressee_id : r.requester_id;
      map.set(other, r.status === 'accepted' ? 'friends' : r.requester_id === viewerId ? 'outgoing' : 'incoming');
    }
    for (const m of db.prepare('SELECT muted_id FROM mutes WHERE user_id = ?').all(viewerId)) {
      muted.add(m.muted_id);
    }
  }
  return rows.map((row) => ({
    ...publicUser(row, viewerId),
    relation: !viewerId ? 'none' : row.id === viewerId ? 'self' : map.get(row.id) || 'none',
    muted: muted.has(row.id),
  }));
}

/** Whether the viewer has muted the given account (never exposed publicly). */
function isMuted(viewerId, targetId) {
  if (!viewerId || viewerId === targetId) return false;
  const row = db
    .prepare(
      `SELECT 1 AS x FROM mutes m
       LEFT JOIN mute_expiries e ON e.user_id = m.user_id AND e.muted_id = m.muted_id
       WHERE m.user_id = ? AND m.muted_id = ? AND (e.expires_at IS NULL OR e.expires_at > ?)`,
    )
    .get(viewerId, targetId, now());
  return !!row;
}

/**
 * Send a friend request, or accept one that is already waiting. Returns the
 * viewer's new relationship and the target's friend count.
 */
async function addFriend(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target || target.deleted_at || target.deactivated_at) throw new HttpError(404, 'That profile does not exist.');
  if (target.id === user.id) throw new HttpError(400, 'You cannot add yourself.');

  const existing = db
    .prepare(
      `SELECT requester_id, status FROM friendships
       WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
    )
    .get(user.id, target.id, target.id, user.id);

  if (!existing) {
    db.prepare(
      'INSERT INTO friendships (requester_id, addressee_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(user.id, target.id, 'pending', now(), now());
    notify(target.id, user.id, 'friend_request', { origin: requestOrigin(_req) });
  } else if (existing.status === 'pending' && existing.requester_id === target.id) {
    db.prepare('UPDATE friendships SET status = ?, updated_at = ? WHERE requester_id = ? AND addressee_id = ?').run(
      'accepted',
      now(),
      target.id,
      user.id,
    );
    db.prepare(`DELETE FROM notifications WHERE user_id = ? AND actor_id = ? AND type = 'friend_request'`).run(
      user.id,
      target.id,
    );
    notify(target.id, user.id, 'friend_accept', { origin: requestOrigin(_req) });
  }

  json(res, 200, { relation: relationBetween(user.id, target.id), friends: friendCount(target.id) });
}

/** Remove any friendship or pending request between the viewer and someone. */
function removeFriend(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  db.prepare(
    `DELETE FROM friendships
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
  ).run(user.id, target.id, target.id, user.id);
  db.prepare(
    `DELETE FROM notifications
     WHERE type IN ('friend_request', 'friend_accept')
       AND ((user_id = ? AND actor_id = ?) OR (user_id = ? AND actor_id = ?))`,
  ).run(user.id, target.id, target.id, user.id);
  json(res, 200, { relation: 'none', friends: friendCount(target.id) });
}

/**
 * Remove a friendship by account id, without needing that account to still
 * exist. This is the safety net for a stale entry whose counterpart was
 * deleted or is otherwise unavailable: the deleted account's profile is gone,
 * but the viewer can still drop the relationship. Scoped to the viewer, so it
 * can only ever touch a friendship the viewer is part of, and idempotent —
 * removing an already-absent relationship succeeds with no effect.
 */
function removeFriendById(_req, res, { user, params }) {
  const targetId = toStringId(params.id);
  if (!targetId) throw new HttpError(400, 'Unknown account.');
  if (targetId === user.id) throw new HttpError(400, 'You cannot unfriend yourself.');
  db.prepare(
    `DELETE FROM friendships
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
  ).run(user.id, targetId, targetId, user.id);
  db.prepare(
    `DELETE FROM notifications
     WHERE type IN ('friend_request', 'friend_accept')
       AND ((user_id = ? AND actor_id = ?) OR (user_id = ? AND actor_id = ?))`,
  ).run(user.id, targetId, targetId, user.id);
  json(res, 200, {
    ok: true,
    relation: 'none',
    removedId: targetId,
    friends: friendCount(targetId),
    mine: friendCount(user.id),
  });
}

function listFriends(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  const rows = db
    .prepare(
      `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM friendships f JOIN users u
         ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
       WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.addressee_id = ?)
         AND u.deactivated_at IS NULL
       ORDER BY f.updated_at DESC LIMIT 500`,
    )
    .all(target.id, target.id, target.id);
  // Deleted accounts stay visible here on purpose: a stale friendship must be
  // removable. They are marked deleted by withRelation/publicUser.
  json(res, 200, { users: withRelation(rows, user) });
}

/** Pending friend requests aimed at the signed-in user. */
function listFriendRequests(_req, res, { user }) {
  const rows = db
    .prepare(
      `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM friendships f JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = ? AND f.status = 'pending' AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
       ORDER BY f.created_at DESC LIMIT 200`,
    )
    .all(user.id);
  json(res, 200, { users: withRelation(rows, user) });
}

/* ------------------------------------------------------------------ */
/* Mutes                                                               */
/* ------------------------------------------------------------------ */

/** Mute someone: their posts disappear from the viewer's feed. Private, and
 *  unrelated to blocking — friendships, comments and messages are untouched. */
async function muteUser(req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target || target.deleted_at || target.deactivated_at) throw new HttpError(404, 'That profile does not exist.');
  if (target.id === user.id) throw new HttpError(400, 'You cannot mute yourself.');
  // An optional duration makes this a temporary mute; without one it stays
  // permanent, exactly as before.
  let hours = null;
  if ((req.headers['content-type'] || '').includes('application/json')) {
    const body = await readJson(req);
    const wanted = Number(body.hours);
    if (TEMP_MUTE_HOURS.has(wanted)) hours = wanted;
  }
  const stamp = now();
  db.prepare('INSERT OR IGNORE INTO mutes (user_id, muted_id, created_at) VALUES (?, ?, ?)').run(
    user.id,
    target.id,
    stamp,
  );
  const expiresAt = hours ? stamp + hours * 60 * 60 * 1000 : null;
  if (expiresAt) {
    db.prepare(
      `INSERT INTO mute_expiries (user_id, muted_id, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id, muted_id) DO UPDATE SET expires_at = excluded.expires_at`,
    ).run(user.id, target.id, expiresAt);
  } else {
    db.prepare('DELETE FROM mute_expiries WHERE user_id = ? AND muted_id = ?').run(user.id, target.id);
  }
  json(res, 200, { muted: true, expiresAt });
}

/** Unmute someone; only the viewer's own record can be removed. */
function unmuteUser(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  db.prepare('DELETE FROM mutes WHERE user_id = ? AND muted_id = ?').run(user.id, target.id);
  db.prepare('DELETE FROM mute_expiries WHERE user_id = ? AND muted_id = ?').run(user.id, target.id);
  json(res, 200, { muted: false });
}

/** The accounts the viewer has muted, for the settings screen. Expired
 *  temporary mutes are treated as restored and simply omitted. */
function listMutes(_req, res, { user }) {
  const rows = db
    .prepare(
      `SELECT u.*, e.expires_at AS mute_expires_at, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden FROM mutes m JOIN users u ON u.id = m.muted_id
       LEFT JOIN mute_expiries e ON e.user_id = m.user_id AND e.muted_id = m.muted_id
       WHERE m.user_id = ? AND u.deleted_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > ?)
       ORDER BY m.created_at DESC LIMIT 500`,
    )
    .all(user.id, now());
  json(res, 200, {
    users: rows.map((row) => ({ ...publicUser(row, user.id), mutedUntil: row.mute_expires_at || null })),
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
      role: creator.role,
      flowerBadge: flowerBadgeFromRow(row),
      deleted: !!row.deleted_at,
    },
  };
}

/** Record an activity for someone and, on the dev server, push it live. */
function notify(userId, actorId, type, {
  postId = null, commentId = null, messageId = null, body = null, origin = '',
} = {}) {
  if (!userId || !actorId || userId === actorId) return;
  // Respect the recipient's category preference: a category that is switched
  // off simply records nothing. Existing history stays exactly as it was.
  if (!notificationCategoryAllowed(userId, type)) return;
  const result = db
    .prepare(
      `INSERT INTO notifications (user_id, actor_id, type, post_id, comment_id, message_id, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(userId, actorId, type, postId, commentId, messageId, body, now());
  const row = db.prepare(`${NOTIF_SELECT} WHERE n.id = ?`).get(Number(result.lastInsertRowid));
  sse.sendTo(userId, 'notification', { notification: notificationView(row, userId) });
  // Web Push mirrors only the activity types a person can opt into. The
  // helper re-checks type/category switches, mutes and account state, and is
  // fire-and-forget so a slow push service never delays the response.
  const pushType = notificationPushType(type);
  if (pushType) {
    const actor = userRow(actorId);
    const actorName = actor && !actor.deleted_at
      ? (actor.display_name || actor.username || 'twenty')
      : 'twenty';
    pushForActivity(userId, pushType, type, {
      actorId, actorName, body, postId, commentId, origin,
    }).catch(() => {});
  }
}

function unreadCount(userId) {
  return Number(
    db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId).n,
  ) || 0;
}

/** SQL predicate for a notification filter tab. */
function notificationFilterClause(filter) {
  if (filter === 'unread') return 'n.read_at IS NULL';
  if (filter === 'mentions') return "n.type = 'mention'";
  if (filter === 'interactions') return "n.type IN ('like','comment','reply','comment_like')";
  if (filter === 'requests') return "n.type IN ('friend_request','friend_accept','collab_invite')";
  return '';
}

/* ------------------------------------------------------------------ */
/* Notification categories                                             */
/* ------------------------------------------------------------------ */

/* Each notification type belongs to exactly one category and a person can
   switch a whole category off. Switching a category off only stops *new*
   notifications of that type; existing history is never hidden, and nothing
   else (chat mutes, friendships, posts) is affected. */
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

/** Read the stored category map, always returning every category with a
 *  boolean (missing/empty means "on"). */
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
    /* A malformed value (never written by us) simply means "all on". */
  }
  return out;
}

function notificationCategoryAllowed(userId, type) {
  // Account/moderation/appeal notices are mandatory and cannot be switched off.
  if (isMandatoryNotificationType(type)) return true;
  try {
    const row = db.prepare('SELECT notification_categories FROM users WHERE id = ?').get(userId);
    const prefs = parseCategoryPrefs(row && row.notification_categories);
    return prefs[notificationCategoryFor(type)] !== false;
  } catch {
    // A schema that predates this column must never suppress notifications.
    return true;
  }
}

function getNotificationCategories(_req, res, { user }) {
  json(res, 200, { categories: parseCategoryPrefs(user.notification_categories) });
}

async function setNotificationCategories(req, res, { user }) {
  const body = await readJson(req);
  const incoming = body && body.categories && typeof body.categories === 'object' ? body.categories : {};
  const prefs = parseCategoryPrefs(user.notification_categories);
  for (const id of NOTIFICATION_CATEGORIES) {
    if (typeof incoming[id] === 'boolean') prefs[id] = incoming[id];
  }
  db.prepare('UPDATE users SET notification_categories = ? WHERE id = ?').run(JSON.stringify(prefs), user.id);
  json(res, 200, { categories: prefs });
}

/* ------------------------------------------------------------------ */
/* Web Push                                                            */
/* ------------------------------------------------------------------ */

const pushDb = {
  all: (sql, ...params) => db.prepare(sql).all(...params),
  run: (sql, ...params) => db.prepare(sql).run(...params),
  get: (sql, ...params) => db.prepare(sql).get(...params),
};

function requestOrigin(req) {
  const forwardedProto = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  const host = (req.headers && req.headers.host) || 'localhost';
  return `${forwardedProto || (req.socket && req.socket.encrypted ? 'https' : 'http')}://${host}`;
}

/** Stored push preferences for a user; missing rows fall back to safe defaults. */
function pushPrefsFor(userId) {
  try {
    return parsePushPrefs(db.prepare('SELECT * FROM push_preferences WHERE user_id = ?').get(userId));
  } catch {
    // A database that has not run the additive migration yet still gets defaults.
    return parsePushPrefs(null);
  }
}

function savePushPrefs(userId, prefs) {
  db.prepare(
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
  ).run(...pushPrefsParams(userId, prefs, now()));
}

/**
 * Return the recipient's push preferences only when a push is allowed:
 * account active and not suspended, the per-type switch on, the matching
 * notification category on, no mute in either direction with the actor, and
 * (for Direct messages) the conversation not muted by the recipient.
 */
function pushGate(userId, pushType, { actorId = null, conversationId = null, notifType = null } = {}) {
  if (!userId || !pushType) return null;
  try {
    const recipient = userRow(userId);
    if (!recipient || recipient.deleted_at || recipient.deactivated_at) return null;
    const moderation = moderationStateFor(userId);
    if (moderation && moderation.suspension) return null;
    const prefs = pushPrefsFor(userId);
    if (!prefs[pushType]) return null;
    if (notifType && !notificationCategoryAllowed(userId, notifType)) return null;
    if (actorId && Number(actorId) !== Number(userId) && mutedEither(userId, actorId)) return null;
    if (conversationId) {
      const muted = db.prepare('SELECT 1 AS x FROM conversation_mutes WHERE conversation_id = ? AND user_id = ?')
        .get(conversationId, userId);
      if (muted) return null;
    }
    return prefs;
  } catch {
    return null;
  }
}

/** Deliver one typed push to one user. Never throws. */
async function deliverTypedPush(userId, pushType, buildPayload, {
  actorId = null,
  conversationId = null,
  notifType = null,
  origin = '',
} = {}) {
  try {
    const prefs = pushGate(userId, pushType, { actorId, conversationId, notifType });
    if (!prefs) return 0;
    const vapid = await loadVapid(process.env);
    if (!vapid) return 0;
    const payload = buildPayload({ preview: prefs.preview, lang: prefs.lang, origin });
    return await deliverPush(pushDb, userId, payload, vapid);
  } catch {
    return 0;
  }
}

/** Direct message push for the recipient of a freshly stored message. */
async function pushForMessage(recipientId, sender, {
  conversationId, messageId, body, kind, previewDisabled, origin,
}) {
  if (!recipientId || !sender || Number(recipientId) === Number(sender.id)) return 0;
  const senderName = sender.deleted_at ? 'twenty' : (sender.display_name || sender.username || 'twenty');
  return deliverTypedPush(recipientId, 'messages', ({ preview, lang, origin: base }) => messageNotification({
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

/** Social push (comment/reply/friend request) triggered from notify(). */
async function pushForActivity(userId, pushType, activityType, {
  actorId, actorName, body, postId, commentId, origin,
}) {
  return deliverTypedPush(userId, pushType, ({ preview, lang, origin: base }) => {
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

async function pushKey(_req, res, { user }) {
  const vapid = await loadVapid(process.env);
  let devices = 0;
  try {
    devices = Number(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(user.id)?.n) || 0;
  } catch { /* table is created by the base schema */ }
  json(res, 200, {
    enabled: !!vapid,
    publicKey: vapid ? vapid.publicKey : '',
    devices,
  });
}

async function pushSubscribe(req, res, { user }) {
  const body = (await readJson(req)) || {};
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
  const ua = clampText(req.headers['user-agent'], 200);
  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at, last_used_at, fail_count)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 0)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       fail_count = 0`,
  ).run(user.id, endpoint, p256dh, auth, ua, now());
  const lang = String(body.lang || '').trim().toLowerCase();
  if (PUSH_LANGS.includes(lang)) {
    try {
      const row = db.prepare('SELECT * FROM push_preferences WHERE user_id = ?').get(user.id);
      if (!row || normalizeLang(row.lang) !== lang) {
        savePushPrefs(user.id, mergePushPrefs(parsePushPrefs(row), { lang }));
      }
    } catch { /* unmigrated database: default language stays English */ }
  }
  const count = db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(user.id).n;
  json(res, 200, { ok: true, devices: Number(count) || 0 });
}

async function pushUnsubscribe(req, res, { user }) {
  const body = (await readJson(req)) || {};
  const endpoint = clampText(body.endpoint, 1500);
  if (!endpoint) throw new HttpError(400, 'Missing subscription endpoint.');
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(endpoint, user.id);
  const count = db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(user.id).n;
  json(res, 200, { ok: true, devices: Number(count) || 0 });
}

/** Deliver a visible test notification to the caller's own devices only. */
async function pushTest(req, res, { user }) {
  const vapid = await loadVapid(process.env);
  if (!vapid) throw new HttpError(503, 'Notifications are not configured on this server.');
  const prefs = pushPrefsFor(user.id);
  const delivered = await deliverPush(pushDb, user.id, testNotification({
    origin: requestOrigin(req),
    lang: prefs.lang,
  }), vapid);
  json(res, 200, { ok: true, delivered });
}

function getPushPreferences(_req, res, { user }) {
  json(res, 200, { preferences: pushPrefsFor(user.id) });
}

async function setPushPreferences(req, res, { user }) {
  const body = (await readJson(req)) || {};
  const incoming = body.preferences && typeof body.preferences === 'object' ? body.preferences : body;
  const prefs = mergePushPrefs(pushPrefsFor(user.id), incoming);
  savePushPrefs(user.id, prefs);
  json(res, 200, { preferences: prefs });
}

function notificationsPayload(user, url) {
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
  const rows = db
    .prepare(`${NOTIF_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY n.id DESC LIMIT ?`)
    .all(...params, limit);
  const nextBefore = rows.length === limit ? Number(rows[rows.length - 1].id) : null;
  return {
    notifications: rows.map((row) => notificationView(row, user.id)),
    unread: unreadCount(user.id),
    nextBefore,
  };
}

function listNotifications(req, res, { user, url }) {
  json(res, 200, notificationsPayload(user, url));
}

async function markNotificationsRead(req, res, { user }) {
  let ids = null;
  if ((req.headers['content-type'] || '').includes('application/json')) {
    const body = await readJson(req);
    if (Array.isArray(body.ids)) {
      ids = body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    }
  }
  if (ids && ids.length) {
    const marks = ids.map(() => '?').join(',');
    db.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND id IN (${marks})`).run(now(), user.id, ...ids);
  } else {
    db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now(), user.id);
  }
  json(res, 200, { unread: unreadCount(user.id) });
}

function markNotificationRead(_req, res, { user, params }) {
  const id = toStringId(params.id);
  db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL').run(now(), user.id, id);
  json(res, 200, { unread: unreadCount(user.id) });
}

/** Dismiss one notification. This removes only the notification row; the
 *  underlying post/comment/friendship is never touched. */
function dismissNotification(_req, res, { user, params }) {
  const id = toStringId(params.id);
  db.prepare('DELETE FROM notifications WHERE user_id = ? AND id = ?').run(user.id, id);
  json(res, 200, { ok: true, unread: unreadCount(user.id) });
}

/** Mark one notification unread again, so history can be triaged any way the
 *  owner likes. Only the read flag changes. */
function markNotificationUnread(_req, res, { user, params }) {
  const id = toStringId(params.id);
  db.prepare('UPDATE notifications SET read_at = NULL WHERE user_id = ? AND id = ?').run(user.id, id);
  json(res, 200, { unread: unreadCount(user.id) });
}

/** Clear the signed-in person's notification history. This deletes only their
 *  own notification rows — never posts, comments, messages or friendships. */
function clearNotifications(_req, res, { user }) {
  db.prepare('DELETE FROM notifications WHERE user_id = ?').run(user.id);
  json(res, 200, { ok: true, unread: 0 });
}

/** Mute a conversation for the signed-in user only. Membership is verified. */
function muteConversation(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)').get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  db.prepare(
    `INSERT INTO conversation_mutes (conversation_id, user_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO NOTHING`,
  ).run(id, user.id, now());
  json(res, 200, { muted: true });
}

function unmuteConversation(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)').get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  db.prepare('DELETE FROM conversation_mutes WHERE conversation_id = ? AND user_id = ?').run(id, user.id);
  json(res, 200, { muted: false });
}

/* ------------------------------------------------------------------ */
/* Feed Control                                                        */
/* ------------------------------------------------------------------ */

/** Stored feed preferences for a viewer, with safe defaults. */
function feedPrefs(userId) {
  const row = userId ? db.prepare('SELECT * FROM feed_prefs WHERE user_id = ?').get(userId) : null;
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

function getFeedPrefs(_req, res, { user }) {
  json(res, 200, { prefs: feedPrefs(user.id) });
}

async function setFeedPrefs(req, res, { user }) {
  const body = await readJson(req);
  const current = feedPrefs(user.id);
  const mode = FEED_MODES.has(body.mode) ? body.mode : current.mode;
  const showReposts = body.showReposts === undefined ? current.showReposts : !!body.showReposts;
  const newestFirst = body.newestFirst === undefined ? current.newestFirst : !!body.newestFirst;
  db.prepare(
    `INSERT INTO feed_prefs (user_id, mode, show_reposts, newest_first, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       mode = excluded.mode, show_reposts = excluded.show_reposts,
       newest_first = excluded.newest_first, updated_at = excluded.updated_at`,
  ).run(user.id, mode, showReposts ? 1 : 0, newestFirst ? 1 : 0, now());
  json(res, 200, { prefs: feedPrefs(user.id) });
}

/** Reset only the viewer's own feed preferences (mode/toggles). Mutes stay. */
function resetFeedPrefs(_req, res, { user }) {
  db.prepare('DELETE FROM feed_prefs WHERE user_id = ?').run(user.id);
  json(res, 200, { prefs: feedPrefs(user.id) });
}

const homeQueries = {
  all: (sql, ...args) => db.prepare(sql).all(...args),
  selectPosts, postView, personView, livePostClause,
};

async function listHomeReposters(_req, res, { user, params, url }) {
  const data = await homeReposters(homeQueries, {
    id: toStringId(params.id), viewer: user.id,
    mode: url.searchParams.get('mode'), cursor: parseLikesCursor(url.searchParams.get('cursor')),
  });
  if (!data) throw new HttpError(404, 'That post is gone.');
  json(res, 200, data);
}

async function listPosts(req, res, { user, url }) {
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 12));
  const viewer = user ? user.id : null;
  const pinnedId = homePinId();
  const stamp = now();

  // Stored preferences act as defaults; explicit query params win so the feed
  // view can drive mode/toggles without a round-trip first.
  const prefs = feedPrefs(viewer);
  const paramMode = url.searchParams.get('mode');
  const mode = FEED_MODES.has(paramMode) ? paramMode : prefs.mode;
  // An optional single-tag scope, so a tag page can stream the same feed.
  const tagFilter = cleanHashtag(url.searchParams.get('hashtag'));
  const repostsParam = url.searchParams.get('reposts');
  const showReposts = (repostsParam === null ? prefs.showReposts : (repostsParam !== '0' && repostsParam !== 'false'))
    && mode !== 'hidden_reposts';
  const orderParam = url.searchParams.get('order');
  const newestFirst = orderParam === null ? prefs.newestFirst : orderParam !== 'old';

  // Keep the separate hashtag stream and its existing item/cursor contract.
  if (!tagFilter) {
    return json(res, 200, await homeFeed(homeQueries, {
      viewer, mode, showReposts, newestFirst, pinnedId, stamp, limit,
      before: (url.searchParams.get('before') || '').trim(), postId: toStringId(url.searchParams.get('postId')),
    }));
  }

  // Cursor is opaque to the client: "<created_at>:<row id>" for the merged
  // stream. A bare number (an older client) still means "row id below this".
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
  const postParams = [viewer, viewer]; // liked, reposted
  // Deactivated accounts keep their posts, but they are hidden from the feed.
  postClauses.push('p.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)');
  // Posts removed by moderation disappear from every feed until restored.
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
    // The pin is returned once at the top of the first page, so keep it out of
    // its chronological slot (and out of every later page) to avoid a duplicate.
    postClauses.push('p.id <> ?');
    postParams.push(pinnedId);
  }
  const postCursor = cursorSql('p');
  if (postCursor) { postClauses.push(postCursor); postParams.push(...cursorParams); }
  const postWhere = postClauses.length ? `WHERE ${postClauses.join(' AND ')}` : '';
  const postRows = db
    .prepare(`${POST_SELECT} ${postWhere} ORDER BY p.created_at ${orderSql}, p.id ${orderSql} LIMIT ?`)
    .all(...postParams, limit);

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
  const repostRows = includeReposts
    ? db.prepare(`${REPOST_SELECT} ${repostWhere} ORDER BY r.created_at ${orderSql}, r.id ${orderSql} LIMIT ?`)
      .all(...repostParams, limit)
    : [];

  const items = [
    ...postRows.map((row) => ({ at: row.created_at, sortId: row.id, view: postView(row, null, viewer) })),
    ...repostRows.map((row) => ({ at: row.repost_at, sortId: row.repost_id, view: repostView(row, viewer) })),
  ].sort((a, b) => (newestFirst ? (b.at - a.at || b.sortId - a.sortId) : (a.at - b.at || a.sortId - b.sortId)))
    .slice(0, limit);

  const last = items[items.length - 1];
  const nextBefore = items.length === limit && last ? `${last.at}:${last.sortId}` : null;
  let pinnedView = null;
  if (!rawBefore && pinnedId && mode === 'latest' && newestFirst && showReposts) {
    const pinnedRow = db.prepare(`${POST_SELECT} WHERE p.id = ? AND ${livePostClause('p')}`).get(viewer, viewer, pinnedId);
    if (pinnedRow) pinnedView = postView(pinnedRow, pinnedId, viewer);
  }
  json(res, 200, {
    posts: pinnedView ? [pinnedView, ...items.map((item) => item.view)] : items.map((item) => item.view),
    nextBefore,
    mode,
    showReposts,
    newestFirst,
  });
}

function getPost(req, res, { user, params }) {
  const id = toStringId(params.id);
  const viewer = user ? user.id : null;
  const row = db.prepare(`${POST_SELECT} WHERE p.id = ? AND ${livePostClause('p')}`).get(viewer, viewer, id);
  if (!row) throw new HttpError(404, 'That post is gone.');
  json(res, 200, { post: postView(row, homePinId(), viewer) });
}

/* ------------------------------------------------------------------ */
/* Reposts                                                             */
/* ------------------------------------------------------------------ */

/** Reshare a post, or update the note on an existing reshare. Idempotent: the
 *  unique (post, user) row makes a duplicate or simultaneous repost a no-op. */
async function repostPost(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  const body = await readJson(req);
  const note = clampText(body.note, MAX_NOTE_LENGTH);
  db.prepare(
    `INSERT INTO reposts (post_id, user_id, note, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(post_id, user_id) DO UPDATE SET note = excluded.note`,
  ).run(id, user.id, note, now());
  const countRow = db.prepare('SELECT COUNT(*) AS n FROM reposts WHERE post_id = ?').get(id);
  json(res, 200, { reposted: true, repostCount: Number(countRow.n) || 0, note });
}

/** Remove the viewer's own repost. Never touches the original post or anyone
 *  else's repost of it. */
function unrepostPost(req, res, { user, params }) {
  const id = toStringId(params.id);
  db.prepare('DELETE FROM reposts WHERE post_id = ? AND user_id = ?').run(id, user.id);
  const countRow = db.prepare('SELECT COUNT(*) AS n FROM reposts WHERE post_id = ?').get(id);
  json(res, 200, { reposted: false, repostCount: Number(countRow.n) || 0 });
}

/* ------------------------------------------------------------------ */
/* Collaborative posts                                                 */
/* ------------------------------------------------------------------ */

function collabRows(postId) {
  return db
    .prepare(
      `SELECT u.*, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden, pc.status, pc.created_at AS invited_at
         FROM post_collaborators pc JOIN users u ON u.id = pc.user_id
        WHERE pc.post_id = ? ORDER BY pc.created_at ASC, u.id ASC`,
    )
    .all(postId);
}

/** Collaborators of a post. Accepted collaborators are public; pending invites
 *  are visible only to the author (and to the invitee as their own status). */
function listCollaborators(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  const viewer = user ? user.id : null;
  const isOwner = !!viewer && post.user_id === viewer;
  const collaborators = [];
  const pending = [];
  let viewerStatus = null;
  for (const row of collabRows(id)) {
    if (row.deleted_at) continue;
    const view = publicUser(row, viewer);
    if (row.status === 'accepted') collaborators.push(view);
    else if (isOwner) pending.push(view);
    if (viewer && row.id === viewer) viewerStatus = row.status;
  }
  json(res, 200, { collaborators, pending, viewerStatus, canManage: isOwner });
}

async function addCollaborators(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  if (post.user_id !== user.id) throw new HttpError(403, 'Only the author can invite collaborators.');
  const body = await readJson(req);
  const names = Array.isArray(body.usernames) ? body.usernames : (body.username ? [body.username] : []);
  const invited = inviteCollaborators(id, user, names) || [];
  json(res, 200, { ok: true, invited });
}

/** The author removes a collaborator/invite, or a collaborator leaves. Only the
 *  invite row is removed; the post and all engagement are never touched. */
function removeCollaborator(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  const target = userByName(params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  const isOwner = post.user_id === user.id;
  const isSelf = target.id === user.id;
  if (!isOwner && !isSelf) throw new HttpError(403, 'You cannot remove that collaborator.');
  if (target.id === post.user_id) throw new HttpError(400, 'The author cannot be removed.');
  db.prepare('DELETE FROM post_collaborators WHERE post_id = ? AND user_id = ?').run(id, target.id);
  json(res, 200, { ok: true });
}

async function respondCollaboration(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  const body = await readJson(req);
  if (typeof body.accept !== 'boolean') throw new HttpError(400, 'Choose to accept or decline.');
  const row = db.prepare('SELECT status FROM post_collaborators WHERE post_id = ? AND user_id = ?').get(id, user.id);
  if (!row) throw new HttpError(404, 'You were not invited to that post.');
  if (body.accept) {
    db.prepare("UPDATE post_collaborators SET status = 'accepted', responded_at = ? WHERE post_id = ? AND user_id = ?").run(now(), id, user.id);
  } else {
    db.prepare('DELETE FROM post_collaborators WHERE post_id = ? AND user_id = ?').run(id, user.id);
  }
  db.prepare("DELETE FROM notifications WHERE type = 'collab_invite' AND user_id = ? AND post_id = ?").run(user.id, id);
  json(res, 200, { ok: true, status: body.accept ? 'accepted' : 'none' });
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
function sanitizeContextSongId(userId, value) {
  const id = toStringId(value);
  if (!id) return null;
  const row = db.prepare('SELECT id FROM songs WHERE id = ? AND user_id = ?').get(id, userId);
  return row ? row.id : null;
}

/** Invite existing users to a post. Idempotent: re-inviting a pending user is a
 *  no-op, so a double submit or a retry can never create duplicate invites. The
 *  row stays 'pending' until the invitee accepts. */
function inviteCollaborators(postId, owner, names) {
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
  wanted.slice(0, MAX_COLLABORATORS).forEach((username) => {
    const target = userByName(username);
    if (!target || target.deleted_at || target.id === owner.id) return;
    const result = db
      .prepare("INSERT OR IGNORE INTO post_collaborators (post_id, user_id, status, created_at) VALUES (?, ?, 'pending', ?)")
      .run(postId, target.id, now());
    if (Number(result.changes) > 0) {
      notify(target.id, owner.id, 'collab_invite', { postId });
      invited.push(target.username);
    }
  });
  return invited;
}

/** Save the whole-post spoiler metadata, or clear it when nothing is set. */
function savePostSpoiler(postId, spoiler, label, labelText) {
  if (!spoiler && !label && !labelText) {
    db.prepare('DELETE FROM post_spoilers WHERE post_id = ?').run(postId);
    return;
  }
  db.prepare(
    `INSERT INTO post_spoilers (post_id, spoiler, label, label_text) VALUES (?, ?, ?, ?)
     ON CONFLICT(post_id) DO UPDATE SET spoiler = excluded.spoiler, label = excluded.label, label_text = excluded.label_text`,
  ).run(postId, spoiler ? 1 : 0, label, labelText);
}

function savePostContext(postId, story, place, memoryAt, songId) {
  if (!story && !place && !memoryAt && !songId) {
    db.prepare('DELETE FROM post_contexts WHERE post_id = ?').run(postId);
    return;
  }
  db.prepare(
    `INSERT INTO post_contexts (post_id, story, place, memory_at, song_id) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(post_id) DO UPDATE SET story = excluded.story, place = excluded.place, memory_at = excluded.memory_at, song_id = excluded.song_id`,
  ).run(postId, story, place, memoryAt, songId);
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

function musicMetaFromFields(fields) {
  if (String(fields.musicPresent) !== 'true') return null;
  return normalizeMusicMeta({
    primary: String(fields.musicPrimary) === 'true',
    songId: fields.musicSongId,
    title: fields.musicTitle,
    artist: fields.musicArtist,
    album: fields.musicAlbum,
    clipStart: fields.musicClipStart,
    clipEnd: fields.musicClipEnd,
    duration: fields.musicDuration,
  });
}

/** Turn a music request into a storable record, uploading only the bytes that
 *  are genuinely new. Reusing the author's own profile song shares its bytes
 *  (no copy). Returns `{ record, created }` where `created` lists the upload
 *  keys this call made, so a later failure can remove exactly them. */
function resolvePostMusic(userId, meta, audioFile, coverFile, isPrimary, existing = null) {
  const created = [];
  try {
    const song = meta.songId
      ? db.prepare('SELECT * FROM songs WHERE id = ? AND user_id = ?').get(meta.songId, userId)
      : null;
    let audioKey = '';
    let songId = null;
    let source = 'upload';
    let title = meta.title;
    let artist = meta.artist;

    if (audioFile && audioFile.data && audioFile.data.length) {
      audioKey = saveAudio(audioFile, 'music', MAX_AUDIO_BYTES);
      created.push(audioKey);
      if (song) { if (!title) title = song.title || ''; if (!artist) artist = song.artist || ''; }
    } else if (song) {
      audioKey = song.audio;
      songId = song.id;
      source = 'profile';
      if (!title) title = song.title || '';
      if (!artist) artist = song.artist || '';
    } else if (existing && existing.audio) {
      // Editing the metadata of an already-uploaded clip sends no new bytes:
      // keep the exact audio it already owns (never re-upload or re-encode).
      audioKey = existing.audio;
      songId = existing.song_id ? existing.song_id : null;
      source = existing.source || 'upload';
      if (!title) title = existing.title || '';
      if (!artist) artist = existing.artist || '';
    } else {
      throw new HttpError(400, 'Add an audio file or pick one of your songs.');
    }

    let coverKey = null;
    if (coverFile && coverFile.data && coverFile.data.length) {
      coverKey = saveUpload(coverFile, 'musiccover', MAX_IMAGE_BYTES);
      created.push(coverKey);
    } else if (song && song.cover) {
      coverKey = song.cover;
    } else if (existing && existing.cover) {
      coverKey = existing.cover;
    }

    // An image-post clip is always at most 45s. Standalone music posts keep the
    // full track. When a longer source is attached without an explicit end, the
    // playable window is capped rather than rejecting the whole upload.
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
    // Never leave half-saved bytes behind when this call itself fails.
    for (const key of created) removeUpload(key);
    throw error;
  }
}

function savePostMusic(postId, record) {
  db.prepare(
    `INSERT INTO post_music (post_id, song_id, title, artist, album, audio, cover, duration, clip_start, clip_end, source, is_primary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(post_id) DO UPDATE SET song_id = excluded.song_id, title = excluded.title,
       artist = excluded.artist, album = excluded.album, audio = excluded.audio, cover = excluded.cover,
       duration = excluded.duration, clip_start = excluded.clip_start, clip_end = excluded.clip_end,
       source = excluded.source, is_primary = excluded.is_primary`,
  ).run(
    postId, record.songId, record.title, record.artist, record.album, record.audio, record.cover,
    record.duration, record.clipStart, record.clipEnd, record.source, record.isPrimary, now(),
  );
}

/** Remove a post's music row, returning the audio/cover keys it held so the
 *  caller can run them through the shared reference-checked cleanup. */
function removePostMusicRow(postId) {
  const row = db.prepare('SELECT audio, cover FROM post_music WHERE post_id = ?').get(postId);
  db.prepare('DELETE FROM post_music WHERE post_id = ?').run(postId);
  return row ? [row.audio, row.cover].filter(Boolean) : [];
}

async function createPost(req, res, { user }) {
  const contentType = req.headers['content-type'] || '';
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
  let videoInfo = null;
  let videoMeta = null;
  let quotedPostId = null;
  let quoteTouched = false;
  let location = null;
  let locationTouched = false;

  if (contentType.includes('application/json')) {
    // Text-only note: no image. A poll carries its own content, so a caption is
    // optional when a poll is present.
    const body = await readJson(req);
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
    contextSongId = sanitizeContextSongId(user.id, body.contextSongId);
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
    if (!caption && !pollInput && !articleBody && !musicMeta && !quotedPostId) {
      throw new HttpError(400, 'A note cannot be empty.');
    }
  } else if (contentType.includes('multipart/form-data')) {
    const raw = await readBody(req, 30 * 1024 * 1024);
    const parsed = parseMultipart(raw, contentType);
    const gallery = parsed.files.filter((file) => file.name === 'images' && file.data && file.data.length);
    const single = parsed.files.filter((file) => file.name === 'image' && file.data && file.data.length);
    files = gallery.length ? gallery : single;
    if (files.length > MAX_CAROUSEL_IMAGES) {
      throw new HttpError(400, `A post can hold up to ${MAX_CAROUSEL_IMAGES} photos.`);
    }
    caption = clampText(parsed.fields.caption, 500);
    if (parsed.fields.dims) {
      try {
        const list = JSON.parse(parsed.fields.dims);
        if (Array.isArray(list)) {
          dims = list.map((item) => ({
            width: Number(item && item.width) || null,
            height: Number(item && item.height) || null,
          }));
        }
      } catch {
        dims = [];
      }
    }
    if (!dims.length) {
      dims = files.map(() => ({
        width: Number(parsed.fields.width) || null,
        height: Number(parsed.fields.height) || null,
      }));
    }
    if (parsed.fields.crops) {
      try {
        const list = JSON.parse(parsed.fields.crops);
        if (Array.isArray(list)) crops = list.map((item) => sanitizeCrop(item));
      } catch {
        crops = [];
      }
    }
    if (parsed.fields.coverIndex !== undefined) {
      const index = Number(parsed.fields.coverIndex);
      if (Number.isInteger(index) && index >= 0) coverIndex = index;
    }
    previewDisabled = String(parsed.fields.previewDisabled) === 'true';
    spoiler = String(parsed.fields.spoiler) === 'true';
    spoilerLabel = normalizeSpoilerLabel(parsed.fields.spoilerLabel);
    spoilerText = clampText(parsed.fields.spoilerLabelText, MAX_SPOILER_LABEL_TEXT);
    if (parsed.fields.mediaSpoilers) mediaSpoilers = asList(parsed.fields.mediaSpoilers);
    contextStory = clampText(parsed.fields.contextStory, MAX_CONTEXT_STORY);
    contextPlace = clampText(parsed.fields.contextPlace, MAX_CONTEXT_PLACE);
    contextMemoryAt = parseMemoryAt(parsed.fields.contextMemoryAt);
    contextSongId = sanitizeContextSongId(user.id, parsed.fields.contextSongId);
    if (parsed.fields.collaborators) collaboratorNames = asList(parsed.fields.collaborators);
    if (parsed.fields.reuseMedia) {
      try {
        const list = JSON.parse(parsed.fields.reuseMedia);
        if (Array.isArray(list)) reuseMedia = list.map((value) => (typeof value === 'string' ? value : ''));
      } catch {
        reuseMedia = [];
      }
    }
    if (parsed.fields.fingerprints) {
      try {
        const list = JSON.parse(parsed.fields.fingerprints);
        if (Array.isArray(list)) fingerprints = list.map(normalizeFingerprint);
      } catch {
        fingerprints = [];
      }
    }
    weather = sanitizeWeather(parsed.fields.weather);
    musicMeta = musicMetaFromFields(parsed.fields);
    musicAudioFile = parsed.files.find((file) => file.name === 'musicAudio' && file.data && file.data.length) || null;
    musicCoverFile = parsed.files.find((file) => file.name === 'musicCover' && file.data && file.data.length) || null;
    const videoFiles = parsed.files.filter((file) => file.name === 'video');
    if (videoFiles.length) {
      // Video Posts are a creator-only feature. The flag comes from the signed-in
      // account row, never from the request.
      requireCreator(user, 'Only the creator can post videos.');
      if (videoFiles.length > 1) throw new HttpError(400, 'A post can hold only one video.');
      videoFile = videoFiles[0];
      if (files.length !== 1 || reuseMedia.length) throw new HttpError(400, 'A video post needs one poster image.');
      if (musicMeta || musicAudioFile || musicCoverFile) {
        throw new HttpError(400, 'Video posts cannot include a music clip.');
      }
      videoInfo = inspectPostVideo(videoFile.data || Buffer.alloc(0), { name: videoFile.filename, mime: videoFile.contentType });
      if (!videoInfo.ok) {
        throw new HttpError(videoInfo.code === 'TOO_LARGE' ? 413 : 400, videoInfo.message);
      }
      videoMeta = resolvePostVideoMeta(videoInfo, {
        duration: parsed.fields.videoDuration,
        width: parsed.fields.videoWidth,
        height: parsed.fields.videoHeight,
      });
      if (!videoMeta.duration) {
        throw new HttpError(400, 'Could not read the video duration. Please try another file.');
      }
    }
    if (parsed.fields.quotedPostId !== undefined) {
      quotedPostId = parseQuotedPostId(parsed.fields.quotedPostId);
      quoteTouched = true;
    }
    if (parsed.fields.location !== undefined) {
      const parsedLocation = parseLocationField(parsed.fields.location);
      locationTouched = parsedLocation.touched;
      location = parsedLocation.location;
    }
    const reused = reuseMedia.some((value) => value && ownedMediaKey(user.id, value) && mediaKeyExists(value));
    if (!files.length && !reused && !musicMeta && !quotedPostId) {
      throw new HttpError(400, 'Please choose an image.');
    }
  } else {
    throw new HttpError(400, 'Expected an upload.');
  }

  // Validate the quote target before storing any upload bytes. The original
  // must be live, its author available, and neither side muted.
  if (quoteTouched && quotedPostId !== null) validateQuotedPost(user.id, quotedPostId);

  const keys = [];
  let videoKey = null;
  const posterLimit = videoFile ? MAX_VIDEO_POSTER_BYTES : MAX_IMAGE_BYTES;
  try {
    for (const file of files) keys.push(saveUpload(file, 'post', posterLimit));
    if (videoFile && videoInfo) videoKey = savePostVideoFile(videoFile, videoInfo);
  } catch (error) {
    for (const key of keys) removeUpload(key);
    if (videoKey) removeUpload(videoKey);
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
    reuseMedia.forEach((entry, source) => {
      const reuseKey = typeof entry === 'string' ? entry : '';
      if (reuseKey && ownedMediaKey(user.id, reuseKey) && mediaKeyExists(reuseKey)) {
        slides.push({ key: reuseKey, source });
      } else if (fileIndex < keys.length) {
        slides.push({ key: keys[fileIndex++], source });
      }
    });
    while (fileIndex < keys.length) slides.push({ key: keys[fileIndex++], source: slides.length });
  } else {
    for (const key of keys) slides.push({ key, source: slides.length });
  }
  // A text note, article or poll legitimately has no slides. Only a request that
  // actually carried media must end up with at least one.
  if (!slides.length && (files.length || reuseMedia.length)) {
    for (const key of keys) removeUpload(key);
    if (videoKey) removeUpload(videoKey);
    throw new HttpError(400, 'Please choose an image.');
  }

  const cover = slides[0] ? slides[0].key : '';
  const coverDims = (slides[0] && dims[slides[0].source]) || { width: null, height: null };
  const coverCrop = (slides[0] && crops[slides[0].source]) || '';

  // A music request with no image is a standalone Music Post; with an image it
  // is an optional clip on that post.
  let musicResolved = null;
  try {
    if (musicMeta) {
      musicResolved = resolvePostMusic(user.id, musicMeta, musicAudioFile, musicCoverFile, !slides.length);
    }
  } catch (error) {
    for (const key of keys) removeUpload(key);
    if (videoKey) removeUpload(videoKey);
    throw error;
  }

  const createdAt = now();
  let id;
  try {
    const result = db
      .prepare('INSERT INTO posts (user_id, image, width, height, image_crop, caption, article_title, article_body, comments_enabled, preview_disabled, weather, edit_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, ?)')
      .run(user.id, cover, coverDims.width, coverDims.height, coverCrop, caption, articleTitle, articleBody, previewDisabled ? 1 : 0, weather, createdAt);
    id = Number(result.lastInsertRowid);
    syncMentions('post_mentions', 'post_id', id, caption, user.id, { postId: id });
    syncPostHashtags(id, caption);
    const insertMedia = db.prepare(
      'INSERT INTO post_media (post_id, image, width, height, crop, position, fingerprint, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const mediaIds = [];
    slides.forEach((slide, position) => {
      const source = slide.source;
      const inserted = insertMedia.run(
        id,
        slide.key,
        (dims[source] && dims[source].width) || null,
        (dims[source] && dims[source].height) || null,
        crops[source] || '',
        position,
        fingerprints[source] || '',
        createdAt,
      );
      mediaIds.push(Number(inserted.lastInsertRowid));
    });
    // The chosen cover is presentation metadata only; the slide order is
    // untouched. NULL (no explicit choice) keeps the first slide as before.
    if (coverIndex > 0 && coverIndex < mediaIds.length) {
      db.prepare('UPDATE posts SET cover_media_id = ? WHERE id = ?').run(mediaIds[coverIndex], id);
    }
    if (videoKey && videoInfo && videoMeta) {
      db.prepare(
        `INSERT INTO post_videos (post_id, key, mime, size, duration, width, height, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, videoKey, videoInfo.mime, videoFile.data.length, videoMeta.duration, videoMeta.width, videoMeta.height, createdAt);
    }
    if (pollInput) {
      const pollId = storePoll(pollInput, { ownerId: user.id, context: 'post', postId: id });
      db.prepare('UPDATE posts SET poll_id = ? WHERE id = ?').run(pollId, id);
    }
    savePostSpoiler(id, spoiler, spoilerLabel, spoilerText);
    const spoilerFlags = mediaSpoilers.map(asBool);
    mediaIds.forEach((mediaId, index) => {
      if (spoilerFlags[index]) db.prepare('INSERT OR IGNORE INTO post_media_spoilers (media_id) VALUES (?)').run(mediaId);
    });
    savePostContext(id, contextStory, contextPlace, contextMemoryAt, contextSongId);
    if (musicResolved) savePostMusic(id, musicResolved.record);
    if (quoteTouched && quotedPostId !== null) {
      db.prepare('INSERT INTO post_quotes (post_id, quoted_post_id, created_at) VALUES (?, ?, ?)')
        .run(id, quotedPostId, createdAt);
    }
    if (locationTouched && location) savePostLocation(id, location);
    inviteCollaborators(id, user, collaboratorNames);
  } catch (error) {
    if (id) {
      try { db.prepare('DELETE FROM polls WHERE post_id = ?').run(id); } catch { /* ignore */ }
      try { db.prepare('DELETE FROM post_music WHERE post_id = ?').run(id); } catch { /* ignore */ }
      try { db.prepare('DELETE FROM posts WHERE id = ?').run(id); } catch { /* ignore */ }
    }
    for (const key of keys) removeUpload(key);
    if (videoKey) removeUpload(videoKey);
    if (musicResolved) for (const key of musicResolved.created) removeUpload(key);
    throw error;
  }

  const row = db.prepare(`${POST_SELECT} WHERE p.id = ?`).get(user.id, user.id, id);
  const post = postView(row, null, user.id);
  sse.broadcast('post', { post }, { except: user.id });
  json(res, 201, { post });
}

function deletePost(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
  if (!row || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your post.');
  const media = db.prepare('SELECT image FROM post_media WHERE post_id = ?').all(id);
  const music = db.prepare('SELECT audio, cover FROM post_music WHERE post_id = ?').get(id);
  const video = db.prepare('SELECT key FROM post_videos WHERE post_id = ?').get(id);
  db.prepare('DELETE FROM polls WHERE post_id = ?').run(id);
  db.prepare('DELETE FROM post_quotes WHERE post_id = ?').run(id);
  db.prepare('DELETE FROM post_locations WHERE post_id = ?').run(id);
  db.prepare('DELETE FROM station_videos WHERE post_id = ?').run(id);
  db.prepare("DELETE FROM station_playlist WHERE source = 'post' AND post_id = ?").run(id);
  db.prepare('DELETE FROM posts WHERE id = ?').run(id);
  pruneHashtags();
  clearHomePin(id);
  const keys = new Set([
    row.image,
    ...media.map((item) => item.image),
    music && music.audio,
    music && music.cover,
    video && video.key,
  ].filter(Boolean));
  cleanupUploads([...keys]);
  json(res, 200, { ok: true });
}

/* ------------------------------------------------------------------ */
/* Hashtags                                                            */
/* ------------------------------------------------------------------ */

/** Insert or refresh a tag, returning its id. `display` is kept from the first
 *  time the tag was seen so a tag's spelling stays stable across posts. */
function upsertHashtag(tag, display, stamp) {
  db.prepare(
    `INSERT INTO hashtags (tag, display, created_at, last_used_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(tag) DO UPDATE SET last_used_at = excluded.last_used_at`,
  ).run(tag, display || tag, stamp, stamp);
  const row = db.prepare('SELECT id FROM hashtags WHERE tag = ?').get(tag);
  return row ? row.id : null;
}

/** Replace a post's tag links to match its caption. Idempotent: re-running with
 *  the same text leaves the same rows, so edits never duplicate tags. */
function syncPostHashtags(postId, caption) {
  const stamp = now();
  const found = parseHashtags(caption);
  db.prepare('DELETE FROM post_hashtags WHERE post_id = ?').run(postId);
  for (const { tag, display } of found) {
    const id = upsertHashtag(tag, display, stamp);
    if (id) db.prepare('INSERT OR IGNORE INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)').run(postId, id);
  }
}

/** Drop tags no post uses and nobody follows, so the tag table stays tidy
 *  without ever removing a tag someone still follows. */
function pruneHashtags() {
  db.prepare(
    `DELETE FROM hashtags
      WHERE id NOT IN (SELECT hashtag_id FROM post_hashtags)
        AND id NOT IN (SELECT hashtag_id FROM hashtag_follows)`,
  ).run();
}

/** A stored tag row by its normalized key. */
function hashtagByTag(tag) {
  return db.prepare('SELECT * FROM hashtags WHERE tag = ?').get(tag);
}

/** The count of posts carrying a tag that this viewer is allowed to see. */
function hashtagPostCount(hashtagId, viewer) {
  const clauses = ['ph.hashtag_id = ?'];
  const params = [hashtagId];
  clauses.push('p.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)');
  clauses.push(livePostClause('p'));
  if (viewer) {
    clauses.push(mutedAuthorClause('p.user_id'));
    params.push(viewer, now());
  }
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM post_hashtags ph JOIN posts p ON p.id = ph.post_id WHERE ${clauses.join(' AND ')}`)
    .get(...params);
  return Number(row && row.n) || 0;
}

function viewerFollowsHashtag(userId, hashtagId) {
  if (!userId) return false;
  return !!db.prepare('SELECT 1 AS x FROM hashtag_follows WHERE user_id = ? AND hashtag_id = ?').get(userId, hashtagId);
}

function hashtagView(row, viewer) {
  const followRow = db.prepare('SELECT COUNT(*) AS n FROM hashtag_follows WHERE hashtag_id = ?').get(row.id);
  return {
    tag: row.tag,
    display: row.display || row.tag,
    postCount: row.post_count !== undefined ? Number(row.post_count) : hashtagPostCount(row.id, viewer),
    followCount: Number(followRow && followRow.n) || 0,
    following: viewerFollowsHashtag(viewer, row.id),
  };
}

/** Real trending: rank by distinct posts in the last two weeks, then by total
 *  posts, then by most recently used. Only tags with at least one visible post
 *  are ever returned, so nothing is invented. */
function trendingHashtags(viewer, limit) {
  const stamp = now();
  const recent = stamp - 14 * 24 * 60 * 60 * 1000;
  const clauses = ['1 = 1'];
  // The SELECT's placeholder comes first in the statement, so bind it first.
  const params = [recent];
  clauses.push('p.user_id NOT IN (SELECT id FROM users WHERE deactivated_at IS NOT NULL)');
  clauses.push(livePostClause('p'));
  if (viewer) {
    clauses.push(mutedAuthorClause('p.user_id'));
    params.push(viewer, stamp);
  }
  const rows = db
    .prepare(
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
    )
    .all(...params, limit);
  return rows;
}

function listTrendingHashtags(_req, res, { user, url }) {
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 12));
  const viewer = user ? user.id : null;
  const rows = trendingHashtags(viewer, limit);
  json(res, 200, {
    hashtags: rows.map((row) => ({
      tag: row.tag,
      display: row.display || row.tag,
      postCount: Number(row.post_count) || 0,
      following: viewerFollowsHashtag(viewer, row.id),
    })),
  });
}

/** Type-ahead for the composer and the discovery search box. Matches the
 *  normalized tag by prefix; empty query returns trending. */
function searchHashtags(_req, res, { user, url }) {
  const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 8));
  const viewer = user ? user.id : null;
  const raw = url.searchParams.get('q');
  const query = cleanHashtag(raw) || normalizeHashtag(String(raw || '').replace(/^#/, '').trim());
  if (!query) {
    const rows = trendingHashtags(viewer, limit);
    json(res, 200, { query: '', hashtags: rows.map((row) => ({ tag: row.tag, display: row.display || row.tag, postCount: Number(row.post_count) || 0, following: viewerFollowsHashtag(viewer, row.id) })) });
    return;
  }
  const rows = db
    .prepare(
      `SELECT h.id, h.tag, h.display,
              (SELECT COUNT(*) FROM post_hashtags ph
                 JOIN posts p ON p.id = ph.post_id
                WHERE ph.hashtag_id = h.id AND ${livePostClause('p')}) AS post_count
         FROM hashtags h
        WHERE h.tag LIKE ? ESCAPE '\\'
        ORDER BY post_count DESC, h.last_used_at DESC, h.tag ASC
        LIMIT ?`,
    )
    .all(`${query.replace(/[%_\\]/g, '\\$&')}%`, limit);
  json(res, 200, {
    query,
    hashtags: rows.map((row) => ({ tag: row.tag, display: row.display || row.tag, postCount: Number(row.post_count) || 0, following: viewerFollowsHashtag(viewer, row.id) })),
  });
}

/** The discovery page for one tag: its info plus its authorized posts, newest
 *  first with the same cursor contract as the feed. */
function getHashtag(req, res, { user, params, url }) {
  const viewer = user ? user.id : null;
  const tag = cleanHashtag(decodeURIComponent(String(params.tag || '')));
  if (!tag) throw new HttpError(404, 'That hashtag is not valid.');
  const row = hashtagByTag(tag);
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
    paramsList.push(viewer, now());
  }
  if (cursorAt !== null) {
    clauses.push('(p.created_at < ? OR (p.created_at = ? AND p.id < ?))');
    paramsList.push(cursorAt, cursorAt, cursorId);
  } else if (cursorId !== null) {
    clauses.push('p.id < ?');
    paramsList.push(cursorId);
  }
  const rows = db
    .prepare(
      `${POST_SELECT} JOIN post_hashtags ph ON ph.post_id = p.id
        WHERE ${clauses.join(' AND ')}
        ORDER BY p.created_at DESC, p.id DESC LIMIT ?`,
    )
    .all(...paramsList, limit);
  const items = rows.map((postRow) => postView(postRow, null, viewer));
  const last = items[items.length - 1];
  const nextBefore = items.length === limit && last ? `${last.createdAt}:${last.id}` : null;
  json(res, 200, { hashtag: hashtagView(row, viewer), posts: items, nextBefore });
}

function followHashtag(req, res, { user, params }) {
  const tag = cleanHashtag(decodeURIComponent(String(params.tag || '')));
  if (!tag) throw new HttpError(404, 'That hashtag is not valid.');
  const row = hashtagByTag(tag);
  if (!row) throw new HttpError(404, 'No posts use that hashtag yet.');
  db.prepare('INSERT OR IGNORE INTO hashtag_follows (user_id, hashtag_id, created_at) VALUES (?, ?, ?)')
    .run(user.id, row.id, now());
  json(res, 200, { following: true, hashtag: hashtagView(row, user.id) });
}

function unfollowHashtag(req, res, { user, params }) {
  const tag = cleanHashtag(decodeURIComponent(String(params.tag || '')));
  if (!tag) throw new HttpError(404, 'That hashtag is not valid.');
  const row = hashtagByTag(tag);
  if (!row) throw new HttpError(404, 'No posts use that hashtag yet.');
  db.prepare('DELETE FROM hashtag_follows WHERE user_id = ? AND hashtag_id = ?').run(user.id, row.id);
  pruneHashtags();
  json(res, 200, { following: false, hashtag: hashtagView(hashtagByTag(tag), user.id) });
}

/** Tags the viewer follows, newest follow first. */
function listFollowedHashtags(_req, res, { user }) {
  const rows = db
    .prepare(
      `SELECT h.id, h.tag, h.display,
              (SELECT COUNT(*) FROM post_hashtags ph
                 JOIN posts p ON p.id = ph.post_id
                WHERE ph.hashtag_id = h.id AND ${livePostClause('p')}) AS post_count
         FROM hashtag_follows f JOIN hashtags h ON h.id = f.hashtag_id
        WHERE f.user_id = ?
        ORDER BY f.created_at DESC, h.tag ASC`,
    )
    .all(user.id);
  json(res, 200, {
    hashtags: rows.map((row) => ({ tag: row.tag, display: row.display || row.tag, postCount: Number(row.post_count) || 0, following: true })),
  });
}

/** Reversible profile visibility: hide/show one of the owner's posts from their
 *  profile Posts grid. The post itself, its feed presence and all engagement are
 *  untouched. */
async function setPostVisibility(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(id);
  if (!row || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your post.');
  const body = await readJson(req);
  const hidden = !!body.hidden;
  db.prepare('UPDATE posts SET hidden_from_profile = ? WHERE id = ?').run(hidden ? 1 : 0, id);
  json(res, 200, { id, hidden });
}

/** The signed-in owner's posts currently hidden from their profile Posts grid. */
function listHiddenPosts(_req, res, { user }) {
  const pinnedId = homePinId();
  const rows = db
    .prepare(`${POST_SELECT} WHERE p.user_id = ? AND p.hidden_from_profile = 1 AND ${livePostClause('p')} ORDER BY p.id DESC`)
    .all(user.id, user.id, user.id);
  json(res, 200, { posts: rows.map((row) => postView(row, pinnedId, user.id)) });
}

/** Pin a post to the top of Home. Only the verified creator (the Saber account)
 *  may pin, but the creator can feature any user's post — it is not limited to
 *  their own. The creator flag is the stable server-side identity; client
 *  usernames or submitted ids are never trusted for authorization. */
function pinPostHome(_req, res, { user, params }) {
  if (!canPinHome(user)) throw new HttpError(403, 'Only the creator can pin a post to Home.');
  const id = toStringId(params.id);
  const row = db.prepare('SELECT id FROM posts WHERE id = ?').get(id);
  if (!row || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  setHomePin(id);
  json(res, 200, { pinned: true, id });
}

function unpinPostHome(_req, res, { user, params }) {
  if (!canPinHome(user)) throw new HttpError(403, 'Only the creator can unpin a Home post.');
  const id = toStringId(params.id);
  clearHomePin(id);
  json(res, 200, { pinned: false });
}

async function updatePost(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
  if (!row || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your post.');
  // A Video Post's thumbnail is a creator-only field. Only the author who is
  // also the creator may replace it, and the check happens before any bytes
  // are stored. Caption/metadata edits by the author keep working as before.
  const isVideoPost = !!db.prepare('SELECT 1 FROM post_videos WHERE post_id = ?').get(id);

  const contentType = req.headers['content-type'] || '';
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
  const existingSp = db.prepare('SELECT * FROM post_spoilers WHERE post_id = ?').get(id);
  const existingCtx = db.prepare('SELECT * FROM post_contexts WHERE post_id = ?').get(id);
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

  const applyPresentation = (fields) => {
    if (fields.quotedPostId !== undefined) {
      quotedPostId = parseQuotedPostId(fields.quotedPostId);
      quoteTouched = true;
      if (quotedPostId === id) throw new HttpError(400, 'A post cannot quote itself.');
    }
    if (fields.location !== undefined) {
      const parsedLocation = parseLocationField(fields.location);
      locationTouched = parsedLocation.touched;
      location = parsedLocation.location;
    }
    if (fields.weather !== undefined) weather = sanitizeWeather(fields.weather);
    if (fields.spoiler !== undefined || fields.spoilerLabel !== undefined || fields.spoilerLabelText !== undefined) {
      metaTouched = true;
      if (fields.spoiler !== undefined) spoiler = asBool(fields.spoiler);
      if (fields.spoilerLabel !== undefined) spoilerLabel = normalizeSpoilerLabel(fields.spoilerLabel);
      if (fields.spoilerLabelText !== undefined) spoilerText = clampText(fields.spoilerLabelText, MAX_SPOILER_LABEL_TEXT);
    }
    if (fields.contextStory !== undefined || fields.contextPlace !== undefined
      || fields.contextMemoryAt !== undefined || fields.contextSongId !== undefined) {
      metaTouched = true;
      if (fields.contextStory !== undefined) contextStory = clampText(fields.contextStory, MAX_CONTEXT_STORY);
      if (fields.contextPlace !== undefined) contextPlace = clampText(fields.contextPlace, MAX_CONTEXT_PLACE);
      if (fields.contextMemoryAt !== undefined) contextMemoryAt = parseMemoryAt(fields.contextMemoryAt);
      if (fields.contextSongId !== undefined) contextSongId = sanitizeContextSongId(user.id, fields.contextSongId);
    }
    if (fields.mediaSpoilers !== undefined) mediaSpoilerList = asList(fields.mediaSpoilers);
    if (fields.imageCrop !== undefined) {
      imageCrop = sanitizeCrop(fields.imageCrop);
      imageCropSet = true;
    }
    if (fields.coverCrop !== undefined) coverCrop = sanitizeCrop(fields.coverCrop);
    if (fields.coverMediaId !== undefined) {
      if (fields.coverMediaId === '' || fields.coverMediaId === 'null' || Number(fields.coverMediaId) === 0) {
        coverMediaId = null;
      } else {
        const wanted = Number(fields.coverMediaId);
        coverMediaId = Number.isInteger(wanted) && wanted > 0 ? wanted : null;
      }
    }
    if (fields.mediaOrder) {
      try {
        const list = typeof fields.mediaOrder === 'string' ? JSON.parse(fields.mediaOrder) : fields.mediaOrder;
        if (Array.isArray(list)) mediaOrder = list.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0);
      } catch {
        mediaOrder = null;
      }
    }
    if (fields.mediaCrops) {
      try {
        const list = typeof fields.mediaCrops === 'string' ? JSON.parse(fields.mediaCrops) : fields.mediaCrops;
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
    const raw = await readBody(req);
    const { fields, files } = parseMultipart(raw, contentType);
    const file = files.find((f) => f.name === 'image');
    if (file && file.data && file.data.length) {
      if (isVideoPost) {
        requireCreator(user, 'Only the creator can change a video thumbnail.');
        replaced = saveUpload(file, 'post', MAX_VIDEO_POSTER_BYTES);
        videoPosterReplaced = true;
      } else {
        replaced = saveUpload(file, 'post', MAX_IMAGE_BYTES);
      }
      image = replaced;
      width = Number(fields.width) || null;
      height = Number(fields.height) || null;
    }
    if (fields.caption !== undefined) caption = clampText(fields.caption, 500);
    if (fields.previewDisabled !== undefined) previewDisabled = String(fields.previewDisabled) === 'true';
    applyPresentation(fields);
    if (videoPosterReplaced) {
      // The new thumbnail is a fresh frame/picture, so any crop chosen for the
      // previous thumbnail no longer applies. Force a reset even if the client
      // sent crop fields.
      imageCrop = '';
      coverCrop = '';
      coverMediaId = null;
      imageCropSet = true;
    }
    if (String(fields.musicPresent) === 'true') {
      musicTouched = true;
      musicMeta = musicMetaFromFields(fields);
      musicAudioFile = files.find((f) => f.name === 'musicAudio' && f.data && f.data.length) || null;
      musicCoverFile = files.find((f) => f.name === 'musicCover' && f.data && f.data.length) || null;
    } else if (String(fields.musicPresent) === 'remove') {
      musicTouched = true;
      musicMeta = null;
    }
  } else {
    const body = await readJson(req);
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
    applyPresentation(body);
    if (body.music !== undefined) {
      musicTouched = true;
      musicMeta = normalizeMusicMeta(body.music);
    }
  }

  if (quoteTouched && quotedPostId !== null) validateQuotedPost(user.id, quotedPostId);
  const hasMusic = musicTouched
    ? !!musicMeta
    : !!db.prepare('SELECT 1 FROM post_music WHERE post_id = ?').get(id);
  const hasQuote = quoteTouched
    ? quotedPostId !== null
    : !!db.prepare('SELECT 1 FROM post_quotes WHERE post_id = ?').get(id);
  const hasVideo = isVideoPost;
  if (!image && !caption && !articleBody && !hasMusic && !hasQuote && !hasVideo) throw new HttpError(400, 'A note cannot be empty.');

  const media = db.prepare('SELECT id, image FROM post_media WHERE post_id = ? ORDER BY position ASC, id ASC').all(id);
  if (replaced && media.length > 1) {
    removeUpload(replaced);
    throw new HttpError(400, 'Carousel photos cannot be replaced one at a time.');
  }

  // Reordering only rewrites slide positions; post ids, timestamps and every
  // like/comment stay attached to the same post.
  if (mediaOrder && media.length && mediaOrder.length === media.length) {
    const known = new Set(media.map((item) => Number(item.id)));
    if (mediaOrder.every((value) => known.has(value))) {
      const updatePosition = db.prepare('UPDATE post_media SET position = ? WHERE id = ? AND post_id = ?');
      mediaOrder.forEach((mediaId, index) => updatePosition.run(index, mediaId, id));
    }
  }

  if (coverMediaId !== null && !media.some((item) => Number(item.id) === Number(coverMediaId))) {
    coverMediaId = null;
  }

  if (mediaCrops && media.length) {
    const known = new Set(media.map((item) => Number(item.id)));
    const updateCrop = db.prepare('UPDATE post_media SET crop = ? WHERE id = ? AND post_id = ?');
    for (const entry of mediaCrops) {
      if (known.has(entry.id)) updateCrop.run(entry.crop, entry.id, id);
    }
  }

  // The single-photo editor sends posts.image_crop only. Mirror it onto the
  // lone slide so the square grid preview (which reads the chosen slide's
  // crop) stays in sync with the full post. Legacy posts with no slide row
  // simply update nothing here.
  if (imageCropSet && media.length === 1 && !(mediaCrops && mediaCrops.length)) {
    db.prepare('UPDATE post_media SET crop = ? WHERE id = ? AND post_id = ?').run(imageCrop, media[0].id, id);
  }

  const captionChanged = caption !== (row.caption || '');
  db.prepare('UPDATE posts SET image = ?, width = ?, height = ?, image_crop = ?, cover_media_id = ?, cover_crop = ?, caption = ?, article_title = ?, article_body = ?, preview_disabled = ?, weather = ?, edited_at = ? WHERE id = ?')
    .run(image, width, height, imageCrop, coverMediaId, coverCrop, caption, articleTitle, articleBody, previewDisabled ? 1 : 0, weather, now(), id);
  // Only a real caption change advances the recorded count, and a legacy NULL
  // base becomes 1 (the first tracked edit) rather than a fabricated zero.
  if (captionChanged) {
    db.prepare('UPDATE posts SET edit_count = COALESCE(edit_count, 0) + 1 WHERE id = ?').run(id);
  }
  syncMentions('post_mentions', 'post_id', id, caption, user.id, { postId: id });
  syncPostHashtags(id, caption);

  if (replaced) {
    const oldKeys = new Set([row.image, ...media.map((item) => item.image)].filter(Boolean));
    db.prepare('DELETE FROM post_media WHERE post_id = ?').run(id);
    db.prepare(
      'INSERT INTO post_media (post_id, image, width, height, crop, position, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    ).run(id, replaced, width, height, imageCrop, now());
    db.prepare('UPDATE posts SET cover_media_id = NULL WHERE id = ?').run(id);
    cleanupUploads([...oldKeys]);
  }

  if (metaTouched) {
    savePostSpoiler(id, spoiler, spoilerLabel, spoilerText);
    savePostContext(id, contextStory, contextPlace, contextMemoryAt, contextSongId);
  }
  if (quoteTouched) {
    db.prepare('DELETE FROM post_quotes WHERE post_id = ?').run(id);
    if (quotedPostId !== null) {
      db.prepare('INSERT INTO post_quotes (post_id, quoted_post_id, created_at) VALUES (?, ?, ?)')
        .run(id, quotedPostId, now());
    }
  }
  if (locationTouched) savePostLocation(id, location);
  if (mediaSpoilerList) {
    db.prepare('DELETE FROM post_media_spoilers WHERE media_id IN (SELECT id FROM post_media WHERE post_id = ?)').run(id);
    const currentMedia = db.prepare('SELECT id FROM post_media WHERE post_id = ?').all(id);
    const known = new Set(currentMedia.map((item) => Number(item.id)));
    for (const value of mediaSpoilerList) {
      const mediaId = Number(value);
      if (Number.isInteger(mediaId) && known.has(mediaId)) {
        db.prepare('INSERT OR IGNORE INTO post_media_spoilers (media_id) VALUES (?)').run(mediaId);
      }
    }
  }

  if (musicTouched) {
    // Resolve first (this uploads any new bytes), so a failure leaves the
    // existing track untouched. Then swap the row and clean up any upload keys
    // the old track held that nothing else references.
    const existingMusic = db.prepare('SELECT * FROM post_music WHERE post_id = ?').get(id) || null;
    const resolved = musicMeta
      ? resolvePostMusic(user.id, musicMeta, musicAudioFile, musicCoverFile, !image, existingMusic)
      : null;
    const oldKeys = removePostMusicRow(id);
    if (resolved) savePostMusic(id, resolved.record);
    cleanupUploads(oldKeys);
  }

  const updated = db.prepare(`${POST_SELECT} WHERE p.id = ?`).get(user.id, user.id, id);
  json(res, 200, { post: postView(updated, null, user.id) });
}

async function toggleLike(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  const existing = db.prepare('SELECT 1 FROM likes WHERE post_id = ? AND user_id = ?').get(id, user.id);
  if (existing) {
    db.prepare('DELETE FROM likes WHERE post_id = ? AND user_id = ?').run(id, user.id);
    db.prepare(`DELETE FROM notifications WHERE type = 'like' AND actor_id = ? AND post_id = ?`).run(user.id, id);
  } else {
    db.prepare('INSERT INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(id, user.id, now());
    db.prepare(`DELETE FROM notifications WHERE type = 'like' AND actor_id = ? AND post_id = ?`).run(user.id, id);
    notify(post.user_id, user.id, 'like', { postId: id });
  }
  const likeCount = db.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?').get(id).n;
  json(res, 200, { liked: !existing, likeCount: Number(likeCount) });
}

/* ------------------------------------------------------------------ */
/* Post insights (owner only)                                          */
/* ------------------------------------------------------------------ */

/** Record that the signed-in viewer saw a post. The author's own views are
 *  never counted, and a viewer's count grows at most once per 24 hours. One
 *  bounded row per (post, viewer) means stray requests cannot inflate it. */
async function recordPostView(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  // The author does not count toward their own insights.
  if (post.user_id === user.id) return json(res, 200, { counted: false, own: true });
  const stamp = now();
  const existing = db.prepare('SELECT view_count, last_viewed_at FROM post_views WHERE post_id = ? AND user_id = ?')
    .get(id, user.id);
  if (!existing) {
    db.prepare(
      `INSERT INTO post_views (post_id, user_id, view_count, first_viewed_at, last_viewed_at)
       VALUES (?, ?, 1, ?, ?)`,
    ).run(id, user.id, stamp, stamp);
    return json(res, 200, { counted: true });
  }
  if (stamp - Number(existing.last_viewed_at) >= VIEW_WINDOW_MS) {
    db.prepare('UPDATE post_views SET view_count = view_count + 1, last_viewed_at = ? WHERE post_id = ? AND user_id = ?')
      .run(stamp, id, user.id);
    return json(res, 200, { counted: true });
  }
  // Still inside the window: no write at all, so repeated opens and automated
  // requests cost nothing and cannot inflate the counter.
  json(res, 200, { counted: false });
}

/** Aggregate insights for one of the viewer's own posts. Owner-only, and it
 *  only ever returns counts — never a list of who viewed. */
function getPostInsights(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  if (post.user_id !== user.id) throw new HttpError(403, 'You can only see insights for your own posts.');
  const views = db.prepare('SELECT COALESCE(SUM(view_count), 0) AS n, COUNT(*) AS viewers FROM post_views WHERE post_id = ?').get(id);
  const likes = db.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?').get(id);
  const comments = db.prepare('SELECT COUNT(*) AS n FROM comments WHERE post_id = ?').get(id);
  const reposts = db.prepare('SELECT COUNT(*) AS n FROM reposts WHERE post_id = ?').get(id);
  json(res, 200, {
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
function listPostLikes(_req, res, { user, params, url }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  const requested = Number(url.searchParams.get('limit'));
  const limit = Number.isInteger(requested) && requested > 0
    ? Math.min(requested, MAX_LIKES_PAGE_SIZE) : LIKES_PAGE_SIZE;
  const total = Number(db.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?').get(id).n) || 0;
  const cursor = parseLikesCursor(url.searchParams.get('cursor'));
  const where = cursor
    ? 'l.post_id = ? AND (l.created_at < ? OR (l.created_at = ? AND l.user_id < ?))'
    : 'l.post_id = ?';
  const args = cursor ? [id, cursor.at, cursor.at, cursor.id] : [id];
  const rows = db.prepare(
    `SELECT l.user_id, l.created_at, u.username, u.display_name, u.avatar, u.avatar_crop,
            u.is_creator, u.deleted_at, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden
       FROM likes l JOIN users u ON u.id = l.user_id
      WHERE ${where}
      ORDER BY l.created_at DESC, l.user_id DESC
      LIMIT ?`,
  ).all(...args, limit + 1);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  json(res, 200, {
    users: page.map((row) => likeUserView(row, user.id)),
    total,
    viewerLiked: !!db.prepare('SELECT 1 FROM likes WHERE post_id = ? AND user_id = ?').get(id, user.id),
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

function listComments(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) {
    json(res, 200, { comments: [] });
    return;
  }
  const rows = db
    .prepare(`${COMMENT_SELECT} WHERE c.post_id = ? ORDER BY c.id ASC`)
    .all(user ? user.id : 0, user ? user.id : 0, id);
  json(res, 200, { comments: rows.map((row) => commentView(row, user ? user.id : null)) });
}

async function addComment(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id, comments_enabled FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  if (post.comments_enabled !== undefined && post.comments_enabled !== null && !Number(post.comments_enabled)) {
    throw new HttpError(403, 'Comments are disabled for this post.');
  }
  const body = await readJson(req);
  const text = clampText(body.body, 500);
  if (!text) throw new HttpError(400, 'A comment cannot be empty.');

  let parentId = null;
  let rootId = null;
  const requestedParent = toStringId(body.parentId);
  if (requestedParent) {
    const parent = db.prepare('SELECT id, user_id, post_id, root_id FROM comments WHERE id = ?').get(requestedParent);
    if (!parent || parent.post_id !== id) throw new HttpError(404, 'That comment is gone.');
    parentId = parent.id;
    rootId = parent.root_id || parent.id;
  }

  const result = db
    .prepare('INSERT INTO comments (post_id, user_id, parent_id, root_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, user.id, parentId, rootId, text, now());
  const commentId = Number(result.lastInsertRowid);
  syncMentions('comment_mentions', 'comment_id', commentId, text, user.id, { postId: id, commentId });

  const parent = parentId
    ? db.prepare('SELECT user_id FROM comments WHERE id = ?').get(parentId)
    : null;
  const origin = requestOrigin(req);
  notify(post.user_id, user.id, parentId ? 'reply' : 'comment', { postId: id, commentId, body: text, origin });
  if (parent && parent.user_id !== post.user_id) {
    notify(parent.user_id, user.id, 'reply', { postId: id, commentId, body: text, origin });
  }

  const row = db.prepare(`${COMMENT_SELECT} WHERE c.id = ?`).get(user.id, user.id, commentId);
  json(res, 201, { comment: commentView(row, user.id) });
}

/** Live totals for one comment: count, the viewer's own reaction and the
 *  per-type breakdown. One query, no per-user scan. */
function commentReactionSummary(commentId, viewerId) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n,
        (SELECT reaction FROM comment_likes WHERE comment_id = ? AND user_id = ?) AS mine,
        (SELECT json_group_object(reaction, c) FROM (
           SELECT reaction, COUNT(*) AS c FROM comment_likes WHERE comment_id = ? GROUP BY reaction
        )) AS counts
       FROM comment_likes WHERE comment_id = ?`,
    )
    .get(commentId, viewerId, commentId, commentId);
  return {
    likeCount: Number(row.n) || 0,
    myReaction: row.mine || null,
    reactionCounts: commentReactionCounts(row.counts),
  };
}

/** Add, change or remove the viewer's reaction to a comment. One row per user
 *  per comment; the reaction replaces the previous one. Notifies the comment
 *  author once per change (never for a self-reaction or a repeat). */
async function toggleCommentLike(req, res, { user, params }) {
  const id = toStringId(params.id);
  const comment = db.prepare('SELECT id, user_id, post_id FROM comments WHERE id = ?').get(id);
  if (!comment || postIsRemoved(comment.post_id)) throw new HttpError(404, 'That comment is gone.');

  let desired = null;
  let reaction = null;
  if ((req.headers['content-type'] || '').includes('application/json')) {
    const body = await readJson(req);
    if (typeof body.liked === 'boolean') desired = body.liked;
    if (typeof body.reaction === 'string' && REACTION_IDS.has(body.reaction)) reaction = body.reaction;
  }
  const existing = db.prepare('SELECT reaction FROM comment_likes WHERE comment_id = ? AND user_id = ?').get(id, user.id);
  const liked = desired === null ? !existing : desired;

  if (liked) {
    const next = reaction || (existing && existing.reaction) || 'heart';
    // A repeat of the exact same reaction changes nothing and never re-notifies.
    if (!existing || existing.reaction !== next) {
      db.prepare(
        `INSERT INTO comment_likes (comment_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(comment_id, user_id) DO UPDATE SET reaction = excluded.reaction, created_at = excluded.created_at`,
      ).run(id, user.id, next, now());
      db.prepare(`DELETE FROM notifications WHERE type = 'comment_like' AND actor_id = ? AND comment_id = ?`).run(user.id, id);
      notify(comment.user_id, user.id, 'comment_like', { postId: comment.post_id, commentId: id });
    }
  } else if (existing) {
    db.prepare('DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?').run(id, user.id);
    db.prepare(`DELETE FROM notifications WHERE type = 'comment_like' AND actor_id = ? AND comment_id = ?`).run(user.id, id);
  }

  json(res, 200, { liked, ...commentReactionSummary(id, user.id) });
}

/** Newest-first, cursor-paginated list of the people who reacted to a comment,
 *  with the reaction each one chose. Only the public identity is exposed. */
function listCommentReactions(_req, res, { user, params, url }) {
  const id = toStringId(params.id);
  const comment = db.prepare('SELECT id, post_id FROM comments WHERE id = ?').get(id);
  if (!comment || postIsRemoved(comment.post_id)) throw new HttpError(404, 'That comment is gone.');
  const requested = Number(url.searchParams.get('limit'));
  const limit = Number.isInteger(requested) && requested > 0
    ? Math.min(requested, MAX_LIKES_PAGE_SIZE) : LIKES_PAGE_SIZE;
  const total = Number(db.prepare('SELECT COUNT(*) AS n FROM comment_likes WHERE comment_id = ?').get(id).n) || 0;
  const cursor = parseLikesCursor(url.searchParams.get('cursor'));
  const where = cursor
    ? 'cl.comment_id = ? AND (cl.created_at < ? OR (cl.created_at = ? AND cl.user_id < ?))'
    : 'cl.comment_id = ?';
  const args = cursor ? [id, cursor.at, cursor.at, cursor.id] : [id];
  const rows = db.prepare(
    `SELECT cl.user_id, cl.reaction, cl.created_at, u.username, u.display_name, u.avatar, u.avatar_crop,
            u.is_creator, u.deleted_at, ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden
       FROM comment_likes cl JOIN users u ON u.id = cl.user_id
      WHERE ${where}
      ORDER BY cl.created_at DESC, cl.user_id DESC
      LIMIT ?`,
  ).all(...args, limit + 1);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  json(res, 200, {
    users: page.map((row) => ({ ...likeUserView(row, user.id), reaction: row.reaction || 'heart' })),
    total,
    nextCursor: hasMore && last ? `${last.created_at}.${last.user_id}` : null,
  });
}

function deleteComment(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db
    .prepare(
      `SELECT c.*, p.user_id AS post_owner FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?`,
    )
    .get(id);
  if (!row || postIsRemoved(row.post_id)) throw new HttpError(404, 'That comment is gone.');
  if (row.user_id !== user.id && row.post_owner !== user.id) {
    throw new HttpError(403, 'You cannot remove that comment.');
  }

  const all = db.prepare('SELECT id, parent_id FROM comments WHERE post_id = ?').all(row.post_id);
  const children = new Map();
  for (const item of all) {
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
  db.prepare(`DELETE FROM comment_likes WHERE comment_id IN (${marks})`).run(...doomed);
  db.prepare(`DELETE FROM pinned_comments WHERE comment_id IN (${marks})`).run(...doomed);
  db.prepare(`DELETE FROM notifications WHERE comment_id IN (${marks})`).run(...doomed);
  db.prepare(`DELETE FROM comments WHERE id IN (${marks})`).run(...doomed);
  json(res, 200, { ok: true, deleted: doomed });
}

/** Pin or unpin one comment on a post. Only the post owner may do this; a
 *  collaborator is not the owner and is refused. At most MAX_PINNED_COMMENTS
 *  are kept per post, and the row points at the existing comment (never a copy). */
async function setCommentPin(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db
    .prepare('SELECT c.id, c.post_id, p.user_id AS post_owner FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?')
    .get(id);
  if (!row || postIsRemoved(row.post_id)) throw new HttpError(404, 'That comment is gone.');
  if (row.post_owner !== user.id) throw new HttpError(403, 'Only the post owner can pin comments.');

  let desired = true;
  if ((req.headers['content-type'] || '').includes('application/json')) {
    const body = await readJson(req);
    if (typeof body.pinned === 'boolean') desired = body.pinned;
  }

  const already = db.prepare('SELECT 1 AS x FROM pinned_comments WHERE post_id = ? AND comment_id = ?').get(row.post_id, id);
  if (desired && !already) {
    const count = db.prepare('SELECT COUNT(*) AS n FROM pinned_comments WHERE post_id = ?').get(row.post_id).n;
    if (Number(count) >= MAX_PINNED_COMMENTS) {
      throw new HttpError(400, `You can pin at most ${MAX_PINNED_COMMENTS} comments.`);
    }
    db.prepare('INSERT INTO pinned_comments (post_id, comment_id, pinned_by, created_at) VALUES (?, ?, ?, ?)').run(
      row.post_id,
      id,
      user.id,
      now(),
    );
  } else if (!desired && already) {
    db.prepare('DELETE FROM pinned_comments WHERE post_id = ? AND comment_id = ?').run(row.post_id, id);
  }

  const pinnedCount = db.prepare('SELECT COUNT(*) AS n FROM pinned_comments WHERE post_id = ?').get(row.post_id).n;
  json(res, 200, { id, pinned: desired, pinnedCount: Number(pinnedCount) || 0 });
}

async function setPostComments(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id, comments_enabled FROM posts WHERE id = ?').get(id);
  if (!post || postIsRemoved(id)) throw new HttpError(404, 'That post is gone.');
  if (post.user_id !== user.id) throw new HttpError(403, 'Only the post owner can change this.');
  const body = await readJson(req);
  const enabled = typeof body.enabled === 'boolean' ? body.enabled : !Number(post.comments_enabled);
  db.prepare('UPDATE posts SET comments_enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
  json(res, 200, { commentsEnabled: enabled });
}

function conversationsPayload(user) {
  const rows = db
    .prepare(`${CONV_SELECT} WHERE c.user_a = ? OR c.user_b = ? ORDER BY c.last_message_at DESC`)
    .all(...CONV_PARAMS(user.id), user.id, user.id);
  const savedRows = db
    .prepare(`${SAVED_CONV_SELECT} WHERE s.owner_id = ? ORDER BY s.last_message_at DESC`)
    .all(user.id);
  const pinned = new Set(
    db.prepare('SELECT conversation_id FROM conversation_pins WHERE user_id = ?').all(user.id)
      .map((row) => Number(row.conversation_id)),
  );
  const conversations = [
    ...rows.map((r) => ({ ...conversationView(r, user.id), pinned: pinned.has(Number(r.id)) })),
    ...savedRows.map((r) => ({ ...savedConversationView(r, user.id), pinned: false })),
  ].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
  });
  return { conversations };
}

function listConversations(_req, res, { user }) {
  json(res, 200, conversationsPayload(user));
}

/** Combined poll payload: conversations, notifications and the daily Window
 *  badge in one request. */
function syncState(_req, res, { user }) {
  json(res, 200, {
    ...conversationsPayload(user),
    ...notificationsPayload(user, null),
    window: windowBadgeFor(user.id),
  });
}

async function openConversation(req, res, { user }) {
  const body = await readJson(req);
  const username = clampText(body.username, 20);
  const other = userByName(username);
  if (!other || other.deleted_at || other.deactivated_at) throw new HttpError(404, 'No user with that name.');
  if (other.id === user.id) {
    // Opening a chat with yourself resolves to your private Saved Messages.
    const row = ensureSelfConversation(user.id);
    return json(res, 200, { conversation: conversationById(row.id, user.id) });
  }
  const a = Math.min(user.id, other.id);
  const b = Math.max(user.id, other.id);
  let row = db.prepare('SELECT id FROM conversations WHERE user_a = ? AND user_b = ?').get(a, b);
  if (!row) {
    const result = db
      .prepare('INSERT INTO conversations (user_a, user_b, created_at, last_message_at) VALUES (?, ?, ?, ?)')
      .run(a, b, now(), now());
    row = { id: Number(result.lastInsertRowid) };
  }
  json(res, 200, { conversation: conversationById(row.id, user.id) });
}

/** Open the saved-items self-chat, creating it and any legacy backfill first. */
function openSelfChat(_req, res, { user }) {
  const row = ensureSelfConversation(user.id);
  json(res, 200, { conversation: conversationById(row.id, user.id) });
}

function listMessages(req, res, { user, params, url }) {
  const id = toStringId(params.id);
  let conv = conversationById(id, user.id);
  const archived = !conv;
  if (archived) conv = savedConversationById(id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  // The self-chat pulls in any pre-existing saved items before they are read.
  if (!archived && conv.self) backfillSavedItems(user.id, id);
  const before = toStringId(url.searchParams.get('before'));
  const since = toStringId(url.searchParams.get('since'));
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
  let nextBefore = null;
  let rows;
  const table = archived ? 'saved_messages' : 'messages';
  if (since) {
    // Polling for anything newer than the last message we already have.
    rows = db
      .prepare(`SELECT * FROM ${table} WHERE conversation_id = ? AND id > ? ORDER BY id ASC LIMIT ?`)
      .all(id, since, limit);
  } else if (before) {
    rows = db
      .prepare(`SELECT * FROM ${table} WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT ?`)
      .all(id, before, limit);
    rows.reverse();
    nextBefore = rows.length === limit ? rows[0].id : null;
  } else {
    rows = db
      .prepare(`SELECT * FROM ${table} WHERE conversation_id = ? ORDER BY id DESC LIMIT ?`)
      .all(id, limit);
    rows.reverse();
    nextBefore = rows.length === limit ? rows[0].id : null;
  }

  // A live conversation is marked read; a saved thread has no one to read for.
  if (!since && !archived) {
    const readAt = now();
    db.prepare(
      `INSERT INTO reads (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
       ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
    ).run(id, user.id, readAt);
    if (!conv.self && Number(user.read_receipts) !== 0) {
      sse.sendTo(conv.other.id, 'read', { conversationId: id, lastReadAt: readAt });
    }
  }

  const ids = rows.map((r) => r.id);
  const reactions = archived ? new Map() : reactionsForMessages(ids, user.id);
  const attachments = archived ? savedAttachmentsForMessages(ids) : attachmentsForMessages(ids);
  json(res, 200, {
    conversation: conv,
    messages: rows.map((r) => messageView(
      r,
      user.id,
      reactions.get(r.id) || emptyReactions(),
      attachments.get(r.id) || null,
    )),
    pinned: archived ? [] : listPinned(id),
    nextBefore,
  });
}

async function sendMessage(req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  // A deactivated account cannot receive new messages. Existing history is kept.
  const otherId = conv.user_a === user.id ? conv.user_b : conv.user_a;
  if (otherId !== user.id) {
    const other = userRow(otherId);
    if (!other || other.deleted_at || other.deactivated_at) throw new HttpError(403, 'This account is not available.');
  }
  const body = await readJson(req);
  const text = clampText(body.body, 2000);
  const attachment = normalizeAttachment(body.attachment);
  if (body.attachment && !attachment) throw new HttpError(400, 'That attachment is no longer available.');
  const pollInput = normalizePollInput(body.poll);
  const forwardPollId = toStringId(body.forwardPollId);
  let sharePoll = null;
  if (forwardPollId) {
    // Sharing an existing poll never copies its votes; the copy just points at
    // the same poll row (a read-only snapshot of the question/options).
    sharePoll = pollForViewer(forwardPollId, user.id);
    if (!sharePoll) throw new HttpError(404, 'That poll is no longer available.');
  }
  if (!text && !attachment && !pollInput && !sharePoll) throw new HttpError(400, 'A message cannot be empty.');
  const forwardedFrom = clampText(body.forwardedFrom, 60);
  const previewDisabled = !!body.previewDisabled;
  let replyTo = null;
  const replyToId = toStringId(body.replyTo);
  if (replyToId) {
    const target = db.prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?').get(replyToId, id);
    if (target) replyTo = target.id;
  }
  const result = db
    .prepare(
      `INSERT INTO messages (conversation_id, sender_id, body, reply_to_id, forwarded_from, preview_disabled, poll_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, user.id, text, replyTo, forwardedFrom, previewDisabled ? 1 : 0, sharePoll ? Number(sharePoll.id) : null, now());
  const messageId = Number(result.lastInsertRowid);
  if (pollInput) {
    const pollId = storePoll(pollInput, { ownerId: user.id, context: 'message', messageId });
    db.prepare('UPDATE messages SET poll_id = ? WHERE id = ?').run(pollId, messageId);
  }
  const isSelfChat = conv.user_a === conv.user_b;
  if (!isSelfChat) {
    syncMentions('message_mentions', 'message_id', messageId, text, user.id, {
      messageId,
      onlyUserIds: [conv.user_a, conv.user_b],
    });
  }
  let attachmentRow = null;
  if (attachment) {
    db.prepare(
      `INSERT INTO message_attachments
         (message_id, kind, key, mime, name, size, width, height, duration, thumb, fingerprint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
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
      now(),
    );
    attachmentRow = db.prepare('SELECT * FROM message_attachments WHERE message_id = ?').get(messageId);
  }
  const message = messageView(
    db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId),
    user.id,
    emptyReactions(),
    attachmentRow,
  );
  db.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?').run(message.createdAt, id);
  db.prepare(
    `INSERT INTO reads (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
  ).run(id, user.id, now());
  // Sending automatically stops the typing indicator.
  db.prepare('DELETE FROM typing WHERE conversation_id = ? AND user_id = ?').run(id, user.id);

  // A self-chat has no second participant to notify.
  if (!isSelfChat) {
    const otherId = conv.user_a === user.id ? conv.user_b : conv.user_a;
    sse.sendTo(otherId, 'message', {
      conversation: conversationById(id, otherId),
      message: { ...message, mine: false },
    });
    // Server-triggered Web Push for the recipient. The message is already
    // stored, so delivery is fire-and-forget and never delays the sender.
    pushForMessage(otherId, user, {
      conversationId: id,
      messageId,
      body: text,
      kind: attachment ? attachment.kind : '',
      previewDisabled,
      origin: requestOrigin(req),
    }).catch(() => {});
  }

  json(res, 201, { message });
}

/** Read an upload body while still draining it, so an oversized request gets a
 *  clean 413 instead of a reset socket. */
function readUploadBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve({ buffer: Buffer.concat(chunks), tooLarge, size }));
    req.on('error', reject);
  });
}

/** Store one Direct attachment. The bytes are validated by magic number and a
 *  15 MB ceiling before anything is written; the returned key is what the
 *  send-message call then references. */
async function uploadAttachment(req, res, { user }) {
  const declared = String(req.headers['x-file-kind'] || '').trim();
  const kind = ATTACHMENT_KINDS.has(declared) ? declared : '';
  if (!kind) throw new HttpError(400, 'Unknown attachment type.');
  const name = safeFileName(
    (() => {
      try {
        return decodeURIComponent(String(req.headers['x-file-name'] || ''));
      } catch {
        return String(req.headers['x-file-name'] || '');
      }
    })(),
  );
  const { buffer: raw, tooLarge } = await readUploadBody(req, MAX_ATTACHMENT_BYTES);
  if (tooLarge || raw.length > MAX_ATTACHMENT_BYTES) {
    throw new HttpError(413, 'Attachments must be 15 MB or smaller.');
  }
  if (!raw.length) throw new HttpError(400, 'The file is empty.');
  const sniffed = sniffAttachment(kind, raw, name);
  if (!sniffed) {
    const expected = kind === 'image'
      ? 'JPG, PNG, GIF or WEBP image'
      : kind === 'video' || kind === 'videoNote'
        ? 'MP4, WEBM, OGG or MOV video'
        : 'MP3, M4A, OGG, WAV, WEBM or AAC audio';
    throw new HttpError(400, `Please choose a valid ${expected}.`);
  }
  const key = saveAttachment(raw, sniffed.ext, kind);
  json(res, 201, {
    key,
    url: `/img/${key}`,
    mime: sniffed.mime,
    size: raw.length,
    name,
    kind,
  });
}

function markRead(req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db
    .prepare('SELECT id, user_a, user_b FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const readAt = now();
  db.prepare(
    `INSERT INTO reads (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
  ).run(id, user.id, readAt);
  if (Number(user.read_receipts) !== 0 && conv.user_a !== conv.user_b) {
    const otherId = conv.user_a === user.id ? conv.user_b : conv.user_a;
    sse.sendTo(otherId, 'read', { conversationId: id, lastReadAt: readAt });
  }
  json(res, 200, { ok: true, lastReadAt: readAt });
}

/* ------------------------------------------------------------------ */
/* Message reactions / typing / pins / privacy                         */
/* ------------------------------------------------------------------ */

async function reactToMessage(req, res, { user, params }) {
  const id = toStringId(params.id);
  const message = db.prepare('SELECT id, conversation_id FROM messages WHERE id = ?').get(id);
  if (!message) throw new HttpError(404, 'That message is gone.');
  const conv = db
    .prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(message.conversation_id, user.id, user.id);
  if (!conv) throw new HttpError(403, 'Not part of this conversation.');

  const body = await readJson(req);
  const reaction = body && typeof body.reaction === 'string' ? body.reaction : '';
  if (reaction && !MESSAGE_REACTIONS.includes(reaction)) {
    throw new HttpError(400, 'Unknown reaction.');
  }
  if (reaction) {
    // One reaction per person per message: setting a new one replaces the old.
    db.prepare(
      `INSERT INTO message_reactions (message_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET reaction = excluded.reaction`,
    ).run(id, user.id, reaction, now());
  } else {
    db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?').run(id, user.id);
  }

  const summary = reactionsForMessages([id], user.id).get(id) || emptyReactions();
  const otherId = conversationOther(message.conversation_id, user.id);
  if (otherId && otherId !== user.id) {
    sse.sendTo(otherId, 'message:reaction', {
      conversationId: message.conversation_id,
      messageId: id,
      reactions: summary,
    });
  }
  json(res, 200, { messageId: id, reactions: summary });
}

/** The other participant of a conversation, or null. */
function conversationOther(conversationId, viewerId) {
  const row = db.prepare('SELECT user_a, user_b FROM conversations WHERE id = ?').get(conversationId);
  if (!row) return null;
  return row.user_a === viewerId ? row.user_b : row.user_a;
}

async function setTyping(req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db
    .prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const body = await readJson(req);
  const typing = !!(body && body.typing);
  // Respect the user's privacy choice: share nothing when typing indicators
  // are turned off, and never store any draft text.
  if (Number(user.typing_indicators) === 0) {
    json(res, 200, { ok: true, typing: false });
    return;
  }
  if (typing) {
    db.prepare(
      `INSERT INTO typing (conversation_id, user_id, typing_until) VALUES (?, ?, ?)
       ON CONFLICT(conversation_id, user_id) DO UPDATE SET typing_until = excluded.typing_until`,
    ).run(id, user.id, now() + 6000);
  } else {
    db.prepare('DELETE FROM typing WHERE conversation_id = ? AND user_id = ?').run(id, user.id);
  }
  const otherId = conversationOther(id, user.id);
  if (otherId && otherId !== user.id) sse.sendTo(otherId, 'typing', { conversationId: id, typing });
  json(res, 200, { ok: true, typing });
}

async function pinMessage(req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db
    .prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const body = await readJson(req);
  const messageId = toStringId(body.messageId);
  const message = messageId
    ? db.prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?').get(messageId, id)
    : null;
  if (!message) throw new HttpError(404, 'That message is gone.');
  const existing = db
    .prepare('SELECT 1 FROM pinned_messages WHERE conversation_id = ? AND message_id = ?')
    .get(id, messageId);
  if (!existing) {
    const count = db
      .prepare('SELECT COUNT(*) AS n FROM pinned_messages WHERE conversation_id = ?')
      .get(id).n;
    if (Number(count) >= MAX_PINNED) {
      throw new HttpError(400, 'You can pin up to 5 messages in a chat.');
    }
    db.prepare(
      'INSERT INTO pinned_messages (conversation_id, message_id, pinned_by, created_at) VALUES (?, ?, ?, ?)',
    ).run(id, messageId, user.id, now());
  }
  json(res, 200, { pinned: listPinned(id) });
}

function unpinMessage(req, res, { user, params }) {
  const id = toStringId(params.id);
  const message = db.prepare('SELECT id, conversation_id FROM messages WHERE id = ?').get(id);
  if (!message) throw new HttpError(404, 'That message is gone.');
  const conv = db
    .prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(message.conversation_id, user.id, user.id);
  if (!conv) throw new HttpError(403, 'Not part of this conversation.');
  db.prepare('DELETE FROM pinned_messages WHERE conversation_id = ? AND message_id = ?')
    .run(message.conversation_id, id);
  json(res, 200, { pinned: listPinned(message.conversation_id) });
}

/* ------------------------------------------------------------------ */
/* Chat organization: pinned chats                                     */
/* ------------------------------------------------------------------ */

function pinChat(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)').get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  db.prepare(
    `INSERT INTO conversation_pins (user_id, conversation_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id, conversation_id) DO NOTHING`,
  ).run(user.id, id, now());
  json(res, 200, { pinned: true });
}

function unpinChat(_req, res, { user, params }) {
  const id = toStringId(params.id);
  db.prepare('DELETE FROM conversation_pins WHERE user_id = ? AND conversation_id = ?').run(user.id, id);
  json(res, 200, { pinned: false });
}

/* ------------------------------------------------------------------ */
/* Search inside one conversation                                      */
/* ------------------------------------------------------------------ */

function searchMessages(_req, res, { user, params, url }) {
  const id = toStringId(params.id);
  const conv = db.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)').get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const q = clampText(url.searchParams.get('q'), 100);
  if (!q) return json(res, 200, { results: [] });
  // Escape LIKE wildcards so a query is always a literal substring.
  const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  const rows = db
    .prepare(
      `SELECT m.id, m.body, m.created_at, m.sender_id, u.username, u.display_name, u.deleted_at,
              ${flowerBadgeSubquery('u')} AS flower_json, ${creatorHiddenSubquery('u')} AS creator_hidden,
              a.kind AS attachment_kind, a.name AS attachment_name
         FROM messages m
         JOIN users u ON u.id = m.sender_id
         LEFT JOIN message_attachments a ON a.message_id = m.id
        WHERE m.conversation_id = ?
          AND (m.body LIKE ? ESCAPE '\\' OR a.name LIKE ? ESCAPE '\\')
        ORDER BY m.id DESC LIMIT 100`,
    )
    .all(id, like, like);
  json(res, 200, {
    results: rows.map((row) => ({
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

/* ------------------------------------------------------------------ */
/* Media gallery for one conversation                                  */
/* ------------------------------------------------------------------ */

function conversationMedia(_req, res, { user, params, url }) {
  const id = toStringId(params.id);
  const conv = db.prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)').get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const kind = clampText(url.searchParams.get('kind'), 12);
  if (kind === 'link') {
    const rows = db
      .prepare(
        `SELECT id, body, created_at FROM messages
          WHERE conversation_id = ? AND (body LIKE '%http://%' OR body LIKE '%https://%')
          ORDER BY id DESC LIMIT 300`,
      )
      .all(id);
    return json(res, 200, {
      items: rows.map((row) => ({ messageId: row.id, body: row.body || '', createdAt: row.created_at, attachment: null })),
    });
  }
  const allowed = new Set(['image', 'video', 'audio', 'voice', 'file']);
  const rows = db
    .prepare(
      `SELECT m.id, m.body, m.created_at, a.*
         FROM messages m
         JOIN message_attachments a ON a.message_id = m.id
        WHERE m.conversation_id = ?${allowed.has(kind) ? ' AND a.kind = ?' : ''}
        ORDER BY m.id DESC LIMIT 300`,
    )
    .all(...(allowed.has(kind) ? [id, kind] : [id]));
  json(res, 200, {
    items: rows.map((row) => ({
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
function storePoll(input, { ownerId, context, messageId = null, postId = null }) {
  const result = db.prepare(
    `INSERT INTO polls (owner_id, context, message_id, post_id, question, description,
        anonymous, multiple, public_votes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ownerId, context, messageId, postId, input.question, input.description,
    input.anonymous, input.multiple, input.publicVotes, now(),
  );
  const pollId = Number(result.lastInsertRowid);
  const insertOption = db.prepare('INSERT INTO poll_options (poll_id, position, text) VALUES (?, ?, ?)');
  input.options.forEach((text, position) => insertOption.run(pollId, position, text));
  return pollId;
}

/** Load a poll the viewer is allowed to see, or null. A chat poll is visible to
 *  the participants of any conversation that holds a message pointing at it
 *  (its own or a forward/save); a post poll is as visible as the post itself. */
function pollForViewer(pollId, viewerId) {
  const id = Number(pollId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(id);
  if (!poll) return null;
  if (poll.context === 'message') {
    if (!viewerId) return null;
    const member = db.prepare(
      `SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE m.poll_id = ? AND (c.user_a = ? OR c.user_b = ?) LIMIT 1`,
    ).get(id, viewerId, viewerId);
    if (!member) return null;
  } else if (poll.post_id) {
    const exists = db.prepare(`SELECT 1 FROM posts p WHERE p.id = ? AND ${livePostClause('p')}`).get(poll.post_id);
    if (!exists) return null;
  }
  return poll;
}

/** Build poll result views for a set of poll ids, keyed by poll id. Anonymous
 *  polls expose only aggregate counts; individual voters are attached only when
 *  the poll is non-anonymous and public voting is on. */
function pollViewsFor(ids, viewerId) {
  const map = new Map();
  const unique = [...new Set((ids || []).map((value) => Number(value)).filter((id) => Number.isInteger(id) && id > 0))];
  if (!unique.length) return map;
  const marks = unique.map(() => '?').join(',');
  const polls = db.prepare(`SELECT * FROM polls WHERE id IN (${marks})`).all(...unique);
  if (!polls.length) return map;
  const options = db
    .prepare(`SELECT * FROM poll_options WHERE poll_id IN (${marks}) ORDER BY position ASC, id ASC`)
    .all(...unique);
  const counts = db
    .prepare(`SELECT poll_id, option_id, COUNT(*) AS n FROM poll_votes WHERE poll_id IN (${marks}) GROUP BY poll_id, option_id`)
    .all(...unique);
  const totals = db
    .prepare(`SELECT poll_id, COUNT(DISTINCT user_id) AS n FROM poll_votes WHERE poll_id IN (${marks}) GROUP BY poll_id`)
    .all(...unique);
  const mine = viewerId
    ? db.prepare(`SELECT poll_id, option_id FROM poll_votes WHERE poll_id IN (${marks}) AND user_id = ?`).all(...unique, viewerId)
    : [];

  // Voter identities are never returned for anonymous polls.
  const publicIds = polls.filter((poll) => !Number(poll.anonymous) && Number(poll.public_votes)).map((poll) => Number(poll.id));
  const votersByOption = new Map();
  if (publicIds.length) {
    const pmarks = publicIds.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT v.poll_id, v.option_id, u.id AS user_id, u.username, u.display_name, u.deleted_at
         FROM poll_votes v JOIN users u ON u.id = v.user_id
        WHERE v.poll_id IN (${pmarks}) ORDER BY v.created_at ASC LIMIT 2000`,
    ).all(...publicIds);
    for (const row of rows) {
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

  const countMap = new Map(counts.map((row) => [`${row.poll_id}:${row.option_id}`, Number(row.n)]));
  const totalMap = new Map(totals.map((row) => [Number(row.poll_id), Number(row.n)]));
  const mineMap = new Map();
  for (const row of mine) {
    const pid = Number(row.poll_id);
    if (!mineMap.has(pid)) mineMap.set(pid, new Set());
    mineMap.get(pid).add(Number(row.option_id));
  }
  const optionsByPoll = new Map();
  for (const option of options) {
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

function pollView(pollId, viewerId) {
  if (!pollId) return null;
  return pollViewsFor([pollId], viewerId).get(Number(pollId)) || null;
}

/** Read one poll's results. Voting eligibility is derived from the same
 *  authorization as viewing, so a non-participant can never vote. */
function getPoll(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const viewerId = user ? user.id : null;
  const poll = pollForViewer(id, viewerId);
  if (!poll) throw new HttpError(404, 'That poll is gone.');
  const view = pollView(id, viewerId) || null;
  if (view) {
    view.canVote = !!user && !view.closed;
    view.isOwner = !!user && poll.owner_id === user.id;
  }
  json(res, 200, { poll: view });
}

/** Cast or change a vote. Idempotent per option and concurrency-safe: the
 *  poll_votes primary key makes a retry a no-op, and the whole change runs in
 *  one transaction so a single-choice change cannot leave two votes behind. */
async function votePoll(req, res, { user, params }) {
  const id = toStringId(params.id);
  const poll = pollForViewer(id, user.id);
  if (!poll) throw new HttpError(404, 'That poll is gone.');
  if (poll.closed_at !== null && poll.closed_at !== undefined) {
    throw new HttpError(400, 'This poll is closed.');
  }
  const body = await readJson(req);
  const requested = Array.isArray(body.optionIds)
    ? [...new Set(body.optionIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))]
    : [];
  const valid = new Set(db.prepare('SELECT id FROM poll_options WHERE poll_id = ?').all(id).map((row) => Number(row.id)));
  if (requested.some((optionId) => !valid.has(optionId))) {
    throw new HttpError(400, 'Unknown poll option.');
  }
  if (!Number(poll.multiple) && requested.length > 1) {
    throw new HttpError(400, 'This poll allows a single answer.');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (requested.length) {
      const marks = requested.map(() => '?').join(',');
      db.prepare(`DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ? AND option_id NOT IN (${marks})`)
        .run(id, user.id, ...requested);
      const insert = db.prepare(
        'INSERT OR IGNORE INTO poll_votes (poll_id, option_id, user_id, created_at) VALUES (?, ?, ?, ?)',
      );
      for (const optionId of requested) insert.run(id, optionId, user.id, now());
    } else {
      // An empty selection clears the viewer's votes (retract).
      db.prepare('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?').run(id, user.id);
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
    throw error;
  }
  // Tell the other chat participants so results update live.
  if (poll.context === 'message') {
    const conversations = db
      .prepare('SELECT DISTINCT conversation_id FROM messages WHERE poll_id = ?')
      .all(id);
    for (const row of conversations) {
      const other = conversationOther(row.conversation_id, user.id);
      if (other && other !== user.id) sse.sendTo(other, 'poll', { pollId: Number(id), conversationId: row.conversation_id });
    }
  }
  json(res, 200, { poll: pollView(id, user.id) });
}

/** Close a poll (its owner only). Results stay visible; voting ends. */
async function closePoll(req, res, { user, params }) {
  const id = toStringId(params.id);
  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(id);
  if (!poll) throw new HttpError(404, 'That poll is gone.');
  if (poll.owner_id !== user.id) throw new HttpError(403, 'That is not your poll.');
  if (poll.closed_at === null || poll.closed_at === undefined) {
    db.prepare('UPDATE polls SET closed_at = ? WHERE id = ?').run(now(), id);
  }
  if (poll.context === 'message') {
    const conversations = db.prepare('SELECT DISTINCT conversation_id FROM messages WHERE poll_id = ?').all(id);
    for (const row of conversations) {
      const other = conversationOther(row.conversation_id, user.id);
      if (other && other !== user.id) sse.sendTo(other, 'poll', { pollId: Number(id), conversationId: row.conversation_id });
    }
  }
  json(res, 200, { poll: pollView(id, user.id) });
}

/* ------------------------------------------------------------------ */
/* Saved Messages (private to the owner)                               */
/* ------------------------------------------------------------------ */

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

function listSaved(_req, res, { user }) {
  const rows = db.prepare('SELECT * FROM saved_items WHERE owner_id = ? ORDER BY id DESC LIMIT 500').all(user.id);
  const ids = rows.map((row) => row.id);
  const attachments = new Map();
  if (ids.length) {
    const marks = ids.map(() => '?').join(',');
    for (const row of db.prepare(`SELECT * FROM saved_item_attachments WHERE item_id IN (${marks})`).all(...ids)) {
      attachments.set(row.item_id, row);
    }
  }
  json(res, 200, { items: rows.map((row) => savedItemView(row, attachments.get(row.id) || null)) });
}

async function saveMessage(req, res, { user }) {
  const body = await readJson(req);
  const messageId = toStringId(body.messageId);
  if (!messageId) throw new HttpError(400, 'Unknown message.');
  // The viewer must be a participant of the live conversation (or own the
  // archived thread) before a message can be saved.
  const live = db
    .prepare(
      `SELECT m.*, u.username, u.display_name FROM messages m
         JOIN users u ON u.id = m.sender_id
         JOIN conversations c ON c.id = m.conversation_id
        WHERE m.id = ? AND (c.user_a = ? OR c.user_b = ?)`,
    )
    .get(messageId, user.id, user.id);
  let source = live;
  let conversationId = null;
  if (live) conversationId = live.conversation_id;
  if (!source) {
    source = db
      .prepare(
        `SELECT sm.*, s.owner_id AS archive_owner FROM saved_messages sm
           JOIN saved_conversations s ON s.id = sm.conversation_id
          WHERE sm.id = ? AND s.owner_id = ?`,
      )
      .get(messageId, user.id);
    if (source) conversationId = source.conversation_id;
  }
  if (!source) throw new HttpError(404, 'That message is not available to save.');

  const self = selfConversation(user.id);
  const existing = db
    .prepare('SELECT id FROM saved_items WHERE owner_id = ? AND source_message_id = ? ORDER BY id DESC LIMIT 1')
    .get(user.id, messageId);
  if (existing) {
    const row = db.prepare('SELECT * FROM saved_items WHERE id = ?').get(existing.id);
    const attachment = db.prepare('SELECT * FROM saved_item_attachments WHERE item_id = ?').get(existing.id) || null;
    const copy = db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? AND saved_from_message_id = ? ORDER BY id DESC LIMIT 1')
      .get(self.id, messageId);
    const copyAttachment = copy
      ? db.prepare('SELECT * FROM message_attachments WHERE message_id = ?').get(copy.id) || null
      : null;
    return json(res, 200, {
      item: savedItemView(row, attachment),
      message: copy ? messageView(copy, user.id, emptyReactions(), copyAttachment) : null,
      duplicate: true,
    });
  }

  const attachment = db.prepare('SELECT * FROM message_attachments WHERE message_id = ?').get(messageId)
    || db.prepare('SELECT * FROM saved_message_attachments WHERE message_id = ?').get(messageId)
    || null;
  const senderName = source.display_name || source.username || '';
  const savedAt = now();

  // 1. Put the copy into the private self-chat. This is the real Saved Messages
  //    inbox; it reuses the ordinary message/attachment pipeline.
  const copyResult = db
    .prepare(
      `INSERT INTO messages
         (conversation_id, sender_id, body, forwarded_from, preview_disabled,
          poll_id, saved_from_message_id, saved_from_conversation_id, created_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    )
    .run(
      self.id, user.id, source.body || '', source.forwarded_from || '',
      source.poll_id || null, messageId, conversationId, savedAt,
    );
  const copyId = Number(copyResult.lastInsertRowid);
  if (attachment) {
    db.prepare(
      `INSERT INTO message_attachments
         (message_id, kind, key, mime, name, size, width, height, duration, thumb, fingerprint, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      copyId, attachment.kind, attachment.key, attachment.mime, attachment.name, attachment.size,
      attachment.width, attachment.height, attachment.duration, attachment.thumb, attachment.fingerprint || '', savedAt,
    );
  }
  touchConversation(self.id);

  // 2. Keep the legacy saved_items record so the old view and any older client
  //    still agree and nothing that was ever saved is lost.
  const result = db
    .prepare(
      `INSERT INTO saved_items
         (owner_id, source_message_id, source_conversation_id, source_sender_id, source_sender_name,
          body, forwarded_from, original_created_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      user.id, messageId, conversationId, source.sender_id || null, senderName,
      source.body || '', source.forwarded_from || '', source.created_at || 0, savedAt,
    );
  const itemId = Number(result.lastInsertRowid);
  if (attachment) {
    db.prepare(
      `INSERT INTO saved_item_attachments
         (item_id, kind, key, mime, name, size, width, height, duration, thumb, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      itemId, attachment.kind, attachment.key, attachment.mime, attachment.name, attachment.size,
      attachment.width, attachment.height, attachment.duration, attachment.thumb, savedAt,
    );
  }
  const row = db.prepare('SELECT * FROM saved_items WHERE id = ?').get(itemId);
  const attached = db.prepare('SELECT * FROM saved_item_attachments WHERE item_id = ?').get(itemId) || null;
  const copy = db.prepare('SELECT * FROM messages WHERE id = ?').get(copyId);
  const copyAttachment = db.prepare('SELECT * FROM message_attachments WHERE message_id = ?').get(copyId) || null;
  json(res, 201, {
    item: savedItemView(row, attached),
    message: messageView(copy, user.id, emptyReactions(), copyAttachment),
  });
}

function deleteSaved(_req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT id, source_message_id FROM saved_items WHERE id = ? AND owner_id = ?').get(id, user.id);
  if (!row) throw new HttpError(404, 'That saved item is gone.');
  const attachments = db.prepare('SELECT key, thumb FROM saved_item_attachments WHERE item_id = ?').all(id);
  db.prepare('DELETE FROM saved_items WHERE id = ?').run(id);
  // Remove the matching self-chat copy too, so "remove from saved" is complete.
  if (row.source_message_id) {
    const self = selfConversation(user.id);
    const copy = db
      .prepare('SELECT id FROM messages WHERE conversation_id = ? AND saved_from_message_id = ?')
      .all(self.id, row.source_message_id)
      .map((entry) => Number(entry.id));
    if (copy.length) {
      const marks = copy.map(() => '?').join(',');
      const copyKeys = db
        .prepare(`SELECT key, thumb FROM message_attachments WHERE message_id IN (${marks})`)
        .all(...copy)
        .flatMap((item) => [item.key, item.thumb]);
      db.prepare(`DELETE FROM messages WHERE id IN (${marks})`).run(...copy);
      cleanupUploads(copyKeys);
    }
  }
  cleanupUploads(attachments.flatMap((item) => [item.key, item.thumb]));
  json(res, 200, { ok: true });
}

/* ------------------------------------------------------------------ */
/* Mention resolution (public usernames only)                          */
/* ------------------------------------------------------------------ */

function resolveMentions(_req, res, { url }) {
  const raw = String(url.searchParams.get('names') || '').toLowerCase();
  const names = [...new Set(raw.split(',').map((name) => name.trim()).filter((name) => /^[a-z0-9_]{3,20}$/.test(name)))].slice(0, 50);
  if (!names.length) return json(res, 200, { users: [] });
  json(res, 200, { users: usersByMentionNames(names) });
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
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast / reserved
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
  // IPv6 literals arrive bracketed; reject loopback/link-local/unique-local.
  if (host.startsWith('[')) {
    const inner = host.slice(1, -1);
    if (inner === '::1' || inner === '::' || /^f[cd]/.test(inner) || /^fe[89ab]/.test(inner)) return null;
  } else if (/^[0-9.]+$/.test(host)) {
    if (isPrivateIpv4(host)) return null;
  } else if (/^0x|^[0-9]+$/.test(host)) {
    return null; // numeric/hex host forms are ambiguous; refuse.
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

async function linkPreview(_req, res, { url }) {
  const target = safePreviewUrl(url.searchParams.get('url'));
  if (!target) throw new HttpError(400, 'That link cannot be previewed.');
  const key = target.href;
  const cached = db.prepare('SELECT * FROM link_previews WHERE url_key = ?').get(key);
  if (cached && now() - Number(cached.fetched_at) < PREVIEW_TTL) {
    return json(res, 200, {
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
  try {
    meta = await fetchPreviewMetadata(target);
  } catch {
    meta = null;
  }
  const record = {
    url: target.href,
    ok: meta ? 1 : 0,
    title: meta ? meta.title : '',
    description: meta ? meta.description : '',
    siteName: meta ? meta.siteName : '',
    image: meta ? meta.image : '',
    favicon: meta ? meta.favicon : '',
  };
  db.prepare(
    `INSERT INTO link_previews (url_key, url, ok, title, description, site_name, image, favicon, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(url_key) DO UPDATE SET
       url = excluded.url, ok = excluded.ok, title = excluded.title,
       description = excluded.description, site_name = excluded.site_name,
       image = excluded.image, favicon = excluded.favicon, fetched_at = excluded.fetched_at`,
  ).run(key, record.url, record.ok, record.title, record.description, record.siteName, record.image, record.favicon, now());
  json(res, 200, { ...record, ok: !!record.ok });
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

/** Only raster images we can safely serve: png/jpeg/gif/webp plus ICO. */
function sniffIconType(buf) {
  const ext = detectImage(buf);
  if (ext && IMAGE_MIME[ext]) return IMAGE_MIME[ext];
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

async function linkIcon(_req, res, { url }) {
  const target = safePreviewUrl(url.searchParams.get('url'));
  if (!target) throw new HttpError(400, 'That icon cannot be loaded.');
  const key = target.href;
  const cached = db.prepare('SELECT * FROM link_icons WHERE url_key = ?').get(key);
  if (cached && now() - Number(cached.fetched_at) < ICON_TTL) {
    res.writeHead(200, {
      'content-type': cached.type, 'cache-control': 'public, max-age=604800', 'x-content-type-options': 'nosniff',
    });
    res.end(Buffer.from(cached.bytes));
    return;
  }
  let icon = null;
  try { icon = await fetchIconBytes(target); } catch { icon = null; }
  if (!icon) {
    // 204 (not 404): the client image still errors and falls back to the
    // monogram, but the browser logs no "failed to load resource" noise.
    res.writeHead(204, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end();
    return;
  }
  db.prepare(
    `INSERT INTO link_icons (url_key, type, size, bytes, fetched_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(url_key) DO UPDATE SET type = excluded.type, size = excluded.size,
       bytes = excluded.bytes, fetched_at = excluded.fetched_at`,
  ).run(key, icon.type, icon.bytes.length, Buffer.from(icon.bytes), now());
  res.writeHead(200, {
    'content-type': icon.type, 'cache-control': 'public, max-age=604800', 'x-content-type-options': 'nosniff',
  });
  res.end(Buffer.from(icon.bytes));
}

/** Creator-only display setting: hide the red creator light from other people.
 *  Permissions keep reading users.is_creator; this only masks serialized flags. */
async function setCreatorBadgeVisibility(req, res, { user }) {
  if (!isCreatorAccount(user)) throw new HttpError(403, 'Only the creator can do that.');
  const body = await readJson(req);
  if (typeof body.hide !== 'boolean') {
    throw new HttpError(400, 'Choose whether to hide the creator badge.', 'CREATOR_BADGE_INVALID');
  }
  const hide = body.hide ? 1 : 0;
  db.prepare(
    `INSERT INTO user_creator_settings (user_id, hide_creator_badge, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET hide_creator_badge = excluded.hide_creator_badge, updated_at = excluded.updated_at`,
  ).run(user.id, hide, now());
  json(res, 200, {
    ok: true,
    hideCreatorBadge: !!hide,
    user: publicUser(userRow(user.id), user.id),
  });
}

async function setPrivacy(req, res, { user }) {
  const body = await readJson(req);
  const readReceipts = typeof body.readReceipts === 'boolean' ? body.readReceipts : Number(user.read_receipts) !== 0;
  const typingIndicators = typeof body.typingIndicators === 'boolean'
    ? body.typingIndicators : Number(user.typing_indicators) !== 0;
  const linkPreviews = typeof body.linkPreviews === 'boolean'
    ? body.linkPreviews : Number(user.link_previews) !== 0;
  const mentionNotifications = typeof body.mentionNotifications === 'boolean'
    ? body.mentionNotifications : Number(user.mention_notifications) !== 0;
  db.prepare(
    `UPDATE users
        SET read_receipts = ?, typing_indicators = ?, link_previews = ?, mention_notifications = ?
      WHERE id = ?`,
  ).run(
    readReceipts ? 1 : 0,
    typingIndicators ? 1 : 0,
    linkPreviews ? 1 : 0,
    mentionNotifications ? 1 : 0,
    user.id,
  );
  if (!typingIndicators) db.prepare('DELETE FROM typing WHERE user_id = ?').run(user.id);
  // Presence switches live in privacy settings too; an update may carry either
  // or both independent controls, leaving anything omitted untouched.
  if (typeof body.showOnline === 'boolean' || typeof body.showLastActive === 'boolean') {
    savePresenceSettings(user.id, body, presenceSettingsFor(user.id));
  }
  json(res, 200, {
    user: publicUser(userRow(user.id), user.id),
    presence: presenceSettingsFor(user.id),
  });
}

async function editMessage(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'That message is gone.');
  if (row.sender_id !== user.id) throw new HttpError(403, 'That is not your message.');
  const body = await readJson(req);
  const text = clampText(body.body, 2000);
  if (!text) throw new HttpError(400, 'A message cannot be empty.');
  db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(text, now(), id);
  const conv = db.prepare('SELECT user_a, user_b FROM conversations WHERE id = ?').get(row.conversation_id);
  syncMentions('message_mentions', 'message_id', id, text, user.id, {
    messageId: id,
    onlyUserIds: conv ? [conv.user_a, conv.user_b] : null,
  });
  const reactions = reactionsForMessages([Number(id)], user.id).get(Number(id)) || emptyReactions();
  const attachment = db.prepare('SELECT * FROM message_attachments WHERE message_id = ?').get(id) || null;
  json(res, 200, {
    message: messageView(
      db.prepare('SELECT * FROM messages WHERE id = ?').get(id),
      user.id,
      reactions,
      attachment,
    ),
  });
}

/** Collected upload keys for messages about to be deleted. */
function attachmentKeysForMessages(ids) {
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  return db
    .prepare(`SELECT key, thumb FROM message_attachments WHERE message_id IN (${marks})`)
    .all(...ids)
    .flatMap((row) => [row.key, row.thumb]);
}

/** True when any live or saved record still points at this upload key, so a
 *  forwarded copy keeps working after the original is removed. */
function uploadReferenced(key) {
  if (!key) return true;
  const checks = [
    ['SELECT 1 FROM message_attachments WHERE key = ? OR thumb = ? LIMIT 1', [key, key]],
    ['SELECT 1 FROM saved_message_attachments WHERE key = ? OR thumb = ? LIMIT 1', [key, key]],
    ['SELECT 1 FROM saved_item_attachments WHERE key = ? OR thumb = ? LIMIT 1', [key, key]],
    ['SELECT 1 FROM posts WHERE image = ? LIMIT 1', [key]],
    ['SELECT 1 FROM post_media WHERE image = ? LIMIT 1', [key]],
    ['SELECT 1 FROM post_music WHERE audio = ? OR cover = ? LIMIT 1', [key, key]],
    ['SELECT 1 FROM post_videos WHERE key = ? LIMIT 1', [key]],
    ['SELECT 1 FROM songs WHERE audio = ? OR cover = ? LIMIT 1', [key, key]],
    ['SELECT 1 FROM station_media WHERE media_key = ? OR image_key = ? LIMIT 1', [key, key]],
    ['SELECT 1 FROM users WHERE avatar = ? LIMIT 1', [key]],
    ['SELECT 1 FROM favorite_category_covers WHERE image_key = ? LIMIT 1', [key]],
    ['SELECT 1 FROM favorite_item_covers WHERE image_key = ? LIMIT 1', [key]],
    ['SELECT 1 FROM window_entries WHERE image_key = ? AND deleted_at IS NULL LIMIT 1', [key]],
    // A published roll's frames are owned by the post that reused their keys;
    // once that post is deleted the bytes must be allowed to go too.
    ['SELECT 1 FROM roll_frames f JOIN rolls r ON r.id = f.roll_id WHERE f.image_key = ? AND r.status <> \'published\' LIMIT 1', [key]],
  ];
  for (const [sql, args] of checks) {
    try {
      if (db.prepare(sql).get(...args)) return true;
    } catch {
      // A table added by a newer additive migration may not exist yet.
    }
  }
  // An in-progress resumable Station upload still owns its pending parts.
  try {
    if (db.prepare("SELECT 1 FROM station_upload_sessions WHERE storage_key = ? AND status = 'uploading' LIMIT 1").get(key)) {
      return true;
    }
  } catch {
    /* session table not migrated yet */
  }
  return false;
}

/** Delete each upload only when no remaining record still references it, so
 *  a forwarded copy keeps working after the original is removed. */
function cleanupUploads(keys) {
  for (const key of new Set(keys)) {
    if (!uploadReferenced(key)) removeUpload(key);
  }
}

/** Delete polls that no longer have any message reference, so a deleted poll
 *  message (or the last forward of one) cleans up its options and votes. */
function cleanupPollsForMessages(messageIds) {
  if (!messageIds.length) return;
  const marks = messageIds.map(() => '?').join(',');
  const pollIds = db
    .prepare(`SELECT DISTINCT poll_id FROM messages WHERE id IN (${marks}) AND poll_id IS NOT NULL`)
    .all(...messageIds)
    .map((row) => Number(row.poll_id));
  for (const pollId of pollIds) {
    const stillUsed = db.prepare('SELECT 1 FROM messages WHERE poll_id = ? LIMIT 1').get(pollId);
    const isPostPoll = db.prepare('SELECT 1 FROM polls WHERE id = ? AND post_id IS NOT NULL').get(pollId);
    if (!stillUsed && !isPostPoll) db.prepare('DELETE FROM polls WHERE id = ?').run(pollId);
  }
}

function deleteMessage(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'That message is gone.');
  if (row.sender_id !== user.id) throw new HttpError(403, 'That is not your message.');
  const keys = attachmentKeysForMessages([Number(id)]);
  db.prepare('DELETE FROM messages WHERE id = ?').run(id);
  db.prepare(`DELETE FROM notifications WHERE type = 'mention' AND message_id = ?`).run(Number(id));
  cleanupPollsForMessages([Number(id)]);
  cleanupUploads(keys);
  touchConversation(row.conversation_id);
  json(res, 200, { ok: true });
}

async function deleteMessages(req, res, { user }) {
  const body = await readJson(req);
  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.map((value) => Number(value)).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200)
    : [];
  if (!ids.length) throw new HttpError(400, 'Nothing to delete.');
  const marks = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, conversation_id, sender_id FROM messages WHERE id IN (${marks})`).all(...ids);
  const mine = rows.filter((row) => row.sender_id === user.id);
  if (!mine.length) throw new HttpError(403, 'You can only delete your own messages.');
  const ownIds = mine.map((row) => row.id);
  const keys = attachmentKeysForMessages(ownIds);
  db.prepare(`DELETE FROM messages WHERE id IN (${ownIds.map(() => '?').join(',')})`).run(...ownIds);
  db.prepare(`DELETE FROM notifications WHERE type = 'mention' AND message_id IN (${ownIds.map(() => '?').join(',')})`).run(...ownIds);
  cleanupPollsForMessages(ownIds);
  cleanupUploads(keys);
  for (const conversationId of new Set(mine.map((row) => row.conversation_id))) touchConversation(conversationId);
  json(res, 200, { deleted: ownIds });
}

function deleteConversation(req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db
    .prepare('SELECT id, user_a, user_b FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(id, user.id, user.id);
  if (!conv) {
    // An archived thread belongs entirely to its surviving owner.
    const saved = db
      .prepare('SELECT id FROM saved_conversations WHERE id = ? AND owner_id = ?')
      .get(id, user.id);
    if (!saved) throw new HttpError(404, 'Conversation not found.');
    const keys = db
      .prepare(
        `SELECT a.key, a.thumb FROM saved_message_attachments a
          JOIN saved_messages m ON m.id = a.message_id
         WHERE m.conversation_id = ?`,
      )
      .all(id)
      .flatMap((row) => [row.key, row.thumb]);
    db.prepare('DELETE FROM saved_conversations WHERE id = ?').run(id);
    cleanupUploads(keys);
    json(res, 200, { ok: true });
    return;
  }
  // Saved Messages is a permanent, private self-chat: it is never deleted, so
  // the saved copies (and the legacy saved items behind them) stay reachable.
  if (conv.user_a === conv.user_b) {
    throw new HttpError(400, 'Saved Messages cannot be deleted.');
  }
  const attachments = db
    .prepare(
      `SELECT a.key, a.thumb FROM message_attachments a
       JOIN messages m ON m.id = a.message_id
       WHERE m.conversation_id = ?`,
    )
    .all(id);
  const pollMessageIds = db
    .prepare('SELECT id FROM messages WHERE conversation_id = ? AND poll_id IS NOT NULL')
    .all(id)
    .map((row) => Number(row.id));
  db.prepare(`DELETE FROM notifications WHERE type = 'mention' AND message_id IN (SELECT id FROM messages WHERE conversation_id = ?)`).run(id);
  db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
  cleanupPollsForMessages(pollMessageIds);
  cleanupUploads(attachments.flatMap((row) => [row.key, row.thumb]));
  db.prepare('DELETE FROM reads WHERE conversation_id = ?').run(id);
  db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  json(res, 200, { ok: true });
}

/** Keep a conversation's ordering timestamp in step after messages change. */
function touchConversation(conversationId) {
  const last = db
    .prepare('SELECT created_at FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1')
    .get(conversationId);
  if (last) db.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?').run(last.created_at, conversationId);
}

/* ------------------------------------------------------------------ */
/* Profile Station (creator Video Posts loop)                          */
/* ------------------------------------------------------------------ */

/** The single creator account. Authorization always uses the server-side
 *  `is_creator` flag, never a username or client field. */
function creatorAccount() {
  return db
    .prepare(`SELECT u.*, ${creatorHiddenSubquery('u')} AS creator_hidden FROM users u WHERE u.is_creator = 1 AND u.deleted_at IS NULL ORDER BY u.id ASC LIMIT 1`)
    .get() || null;
}

function stationSettingsFor(userId) {
  return db.prepare('SELECT * FROM station_settings WHERE user_id = ?').get(userId) || null;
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

/** Ordered mixed playlist joined with both possible targets. Rows whose target
 *  was deleted are filtered out by the caller. */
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

function stationPlaylistRows(userId) {
  return db.prepare(STATION_PLAYLIST_SQL).all(userId);
}

function stationUsedBytes(userId) {
  const row = db
    .prepare('SELECT COALESCE(SUM(media_size + image_size), 0) AS used FROM station_media WHERE user_id = ?')
    .get(userId);
  let used = Number(row && row.used) || 0;
  // Active resumable uploads reserve their declared size so concurrent uploads
  // cannot overrun the Station quota. Expired sessions are cleaned up lazily.
  try {
    const reserved = db
      .prepare(
        `SELECT COALESCE(SUM(size), 0) AS reserved FROM station_upload_sessions
          WHERE user_id = ? AND status = 'uploading' AND expires_at > ?`,
      )
      .get(userId, now());
    used += Number(reserved && reserved.reserved) || 0;
  } catch {
    /* table may not exist before the additive migration */
  }
  return used;
}

function creatorStationMediaRows(userId) {
  return db.prepare('SELECT * FROM station_media WHERE user_id = ? ORDER BY id DESC').all(userId);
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

/** Creator-owned live video posts, newest first, used by the control panel. */
function creatorStationVideos(userId) {
  return db
    .prepare(
      `SELECT p.id, p.caption, p.image, p.width, p.height, p.created_at, p.hidden_from_profile,
              pv.key AS video_key, pv.mime AS video_mime, pv.size AS video_size,
              pv.duration AS video_duration, pv.width AS video_width, pv.height AS video_height
         FROM posts p
         JOIN post_videos pv ON pv.post_id = p.id
        WHERE p.user_id = ? AND ${livePostClause('p')}
        ORDER BY p.id DESC`,
    )
    .all(userId);
}

/** Ordered mixed Station playlist for one creator, filtered for the viewer. */
function stationItemsForViewer(owner, viewerId) {
  if (!owner || owner.deleted_at || owner.deactivated_at) return [];
  if (viewerId && mutedEither(viewerId, owner.id)) return [];
  return stationItemsFromRows(stationPlaylistRows(owner.id), owner.id, true);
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

function stationPayloadForViewer(viewer) {
  const owner = creatorAccount();
  const stamp = now();
  if (!owner) {
    return { serverTime: stamp, startedAt: null, enabled: false, owner: null, videos: [], items: [], totalDuration: 0 };
  }
  const settings = stationSettingsFor(owner.id);
  const items = stationItemsForViewer(owner, viewer.id);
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

function getStation(_req, res, { user }) {
  json(res, 200, stationPayloadForViewer(user));
}

function creatorStationPayload(user) {
  const settings = stationSettingsFor(user.id);
  const items = stationItemsFromRows(stationPlaylistRows(user.id), user.id, false);
  const selectedPostIds = items.filter((item) => item.source === 'post').map((item) => item.id);
  const selectedMediaIds = items.filter((item) => item.source === 'media').map((item) => item.id);
  const selectedPostSet = new Set(selectedPostIds);
  const selectedMediaSet = new Set(selectedMediaIds);
  const videos = creatorStationVideos(user.id).map((row) => ({
    ...stationVideoView(row),
    hiddenFromProfile: !!Number(row.hidden_from_profile || 0),
    selected: selectedPostSet.has(Number(row.id)),
  }));
  const media = creatorStationMediaRows(user.id).map((row) => ({
    ...stationMediaView(row),
    inPlaylist: selectedMediaSet.has(Number(row.id)),
  }));
  const usedBytes = stationUsedBytes(user.id);
  return {
    serverTime: now(),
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

function getCreatorStation(_req, res, { user }) {
  requireCreator(user);
  json(res, 200, creatorStationPayload(user));
}

async function updateCreatorStation(req, res, { user }) {
  requireCreator(user);
  const body = await readJson(req);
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
        const row = db
          .prepare(
            `SELECT p.id FROM posts p
               JOIN post_videos pv ON pv.post_id = p.id
               JOIN users u ON u.id = p.user_id
              WHERE p.id = ? AND p.user_id = ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
                AND ${livePostClause('p')}`,
          )
          .get(ref.id, user.id);
        if (!row) throw new HttpError(400, 'That video is not available for the Station.');
        entries.push({ kind: 'video', source: 'post', postId: ref.id, mediaId: null });
      } else {
        const row = db
          .prepare('SELECT id, kind FROM station_media WHERE id = ? AND user_id = ?')
          .get(ref.id, user.id);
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
      const row = db
        .prepare(
          `SELECT p.id FROM posts p
             JOIN post_videos pv ON pv.post_id = p.id
             JOIN users u ON u.id = p.user_id
            WHERE p.id = ? AND p.user_id = ? AND u.deleted_at IS NULL AND u.deactivated_at IS NULL
              AND ${livePostClause('p')}`,
        )
        .get(id, user.id);
      if (!row) throw new HttpError(400, 'That video is not available for the Station.');
      entries.push({ kind: 'video', source: 'post', postId: id, mediaId: null });
    }
  }

  const stamp = now();
  const current = stationSettingsFor(user.id);
  const nextEnabled = enabledProvided ? body.enabled : !!(current && Number(current.enabled));
  let nextStartedAt = current && current.started_at !== null && current.started_at !== undefined
    ? Number(current.started_at) : null;
  if (nextEnabled) {
    if (!current || !Number(current.enabled) || nextStartedAt === null) nextStartedAt = stamp;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO station_settings (user_id, enabled, started_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         enabled = excluded.enabled,
         started_at = excluded.started_at,
         updated_at = excluded.updated_at`,
    ).run(user.id, nextEnabled ? 1 : 0, nextStartedAt, stamp);
    if (entries) {
      db.prepare('DELETE FROM station_playlist WHERE user_id = ?').run(user.id);
      const insertItem = db.prepare(
        `INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      entries.forEach((entry, position) => {
        insertItem.run(user.id, entry.kind, entry.source, entry.postId, entry.mediaId, position, stamp);
      });
      // Legacy mirror: station_videos always matches the post entries of the
      // playlist, so removing an item here also stops the backfill restoring it.
      db.prepare('DELETE FROM station_videos WHERE user_id = ?').run(user.id);
      const insertLegacy = db.prepare('INSERT INTO station_videos (user_id, post_id, position) VALUES (?, ?, ?)');
      entries.forEach((entry, position) => {
        if (entry.source === 'post') insertLegacy.run(user.id, entry.postId, position);
      });
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  }
  json(res, 200, creatorStationPayload(user));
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

async function uploadStationMedia(req, res, { user }) {
  requireCreator(user, 'Only the creator can add Station media.');
  let stage = 'request';
  let fileBytes = 0;
  try {
    const contentType = req.headers['content-type'] || '';
    if (!contentType.includes('multipart/form-data')) throw new HttpError(400, 'Expected an upload.');
    stage = 'read_body';
    const raw = await readBody(req, MAX_STATION_UPLOAD_BYTES, {
      code: STATION_ERROR_CODES.UPLOAD_TOO_LARGE,
      message: UPLOAD_TOO_LARGE_MESSAGE,
    });
    stage = 'parse';
    const { fields, files } = parseMultipart(raw, contentType);
    const fileOf = (name) => files.find((f) => f.name === name && f.data && f.data.length) || null;

    const videoFile = fileOf('video');
    const audioFile = fileOf('audio');
    const genericFile = fileOf('file') || fileOf('media');
    if (videoFile && audioFile) throw new HttpError(400, 'Upload one video or one audio track at a time.');
    let kind = videoFile ? 'video' : audioFile ? 'audio' : '';
    if (!kind && genericFile) {
      const wanted = String(fields.kind || '').toLowerCase();
      if (wanted !== 'video' && wanted !== 'audio') {
        throw new HttpError(400, 'Choose whether to upload a video or an audio track.');
      }
      kind = wanted;
    }
    const file = videoFile || audioFile || genericFile;
    if (!kind || !file) throw new HttpError(400, 'Please choose a video or audio file.');
    fileBytes = file.data.length;

    const title = clampText(fields.title, 80);
    const artist = clampText(fields.artist, 60);
    let info = null;
    let mime = '';
    let duration = 0;
    let width = null;
    let height = null;

    if (kind === 'video') {
      stage = 'validate_video';
      if (file.data.length > MAX_STATION_VIDEO_BYTES) {
        throw new HttpError(413, STATION_VIDEO_TOO_LARGE_MESSAGE, STATION_ERROR_CODES.VIDEO_TOO_LARGE);
      }
      info = inspectPostVideo(file.data, { name: file.filename, mime: file.contentType }, {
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
        duration: fields.duration, width: fields.width, height: fields.height,
      });
      duration = meta.duration || 0;
      width = meta.width || null;
      height = meta.height || null;
      mime = info.mime;
    } else {
      stage = 'validate_audio';
      if (!title) throw new HttpError(400, 'Give your track a name.');
      if (file.data.length > MAX_STATION_AUDIO_BYTES) {
        throw new HttpError(413, 'That audio track is too large. Please pick one under 5 MB.');
      }
      const ext = detectAudio(file.data);
      if (!ext) throw new HttpError(400, 'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.');
      const seconds = Number(fields.duration);
      duration = Number.isFinite(seconds) && seconds > 0 && seconds <= 86400
        ? Math.round(seconds * 1000) / 1000 : 0;
      mime = STATION_AUDIO_MIME[ext] || 'audio/mpeg';
    }

    stage = 'validate_poster';
    const posterFile = fileOf('poster') || fileOf('cover') || fileOf('image');
    let posterBytes = 0;
    if (posterFile) {
      if (posterFile.data.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'That image is too large.');
      if (!detectImage(posterFile.data)) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
      posterBytes = posterFile.data.length;
    }
    stage = 'quota';
    if (stationUsedBytes(user.id) + file.data.length + posterBytes > MAX_STATION_MEDIA_BYTES) {
      throw new HttpError(413, STATION_FULL_MESSAGE, STATION_ERROR_CODES.STATION_STORAGE_FULL);
    }

    let mediaKey = null;
    let imageKey = null;
    try {
      stage = 'store_media';
      mediaKey = kind === 'video'
        ? savePostVideoFile(file, info, 'stationvideo')
        : saveAudio(file, 'stationaudio', MAX_STATION_AUDIO_BYTES);
      if (posterFile) {
        stage = 'store_poster';
        imageKey = saveUpload(posterFile, kind === 'audio' ? 'stationcover' : 'stationposter', MAX_IMAGE_BYTES);
      }
    } catch (error) {
      if (mediaKey) removeUpload(mediaKey);
      if (imageKey) removeUpload(imageKey);
      if (error instanceof HttpError) throw error;
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }

    const stamp = now();
    let mediaId = 0;
    try {
      stage = 'db_insert';
      db.exec('BEGIN IMMEDIATE');
      const result = db
        .prepare(
          `INSERT INTO station_media
             (user_id, kind, media_key, media_mime, media_size, duration, width, height,
              image_key, image_size, title, artist, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(user.id, kind, mediaKey, mime, file.data.length, duration, width, height,
          imageKey, posterBytes, title, artist, stamp);
      mediaId = Number(result.lastInsertRowid);
      if (String(fields.addToPlaylist ?? 'true') !== 'false') {
        const last = db
          .prepare('SELECT COALESCE(MAX(position), -1) AS pos FROM station_playlist WHERE user_id = ?')
          .get(user.id);
        db.prepare(
          `INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position, created_at)
           VALUES (?, ?, 'media', NULL, ?, ?, ?)`,
        ).run(user.id, kind, mediaId, Number(last && last.pos) + 1, stamp);
      }
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      removeUpload(mediaKey);
      if (imageKey) removeUpload(imageKey);
      if (error instanceof HttpError) throw error;
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }

    const row = db.prepare('SELECT * FROM station_media WHERE id = ?').get(mediaId);
    json(res, 201, { media: stationMediaView(row), station: creatorStationPayload(user) });
  } catch (error) {
    logStationUploadFailure(stage, error, fileBytes);
    throw error;
  }
}

/* ---- Resumable Station uploads (chunked) ---------------------------- */

/** Pending parts live outside UPLOAD_DIR so partial uploads are never served. */
const STATION_PENDING_DIR = join(DATA_DIR, '.station-uploads');

function stationUploadDir(storageKey) {
  const key = String(storageKey || '');
  if (!/^stationtmp_[a-f0-9]+$/.test(key)) return null;
  return join(STATION_PENDING_DIR, key);
}

function removeStationUploadDir(storageKey) {
  const dir = stationUploadDir(storageKey);
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* already gone */
  }
}

function purgeExpiredStationUploads(userId, stamp = now(), exceptId = '') {
  let rows = [];
  try {
    rows = db
      .prepare('SELECT id, storage_key, status FROM station_upload_sessions WHERE user_id = ? AND expires_at <= ? AND id <> ?')
      .all(userId, stamp, exceptId);
  } catch {
    return;
  }
  if (!rows.length) return;
  try {
    db.prepare('DELETE FROM station_upload_sessions WHERE user_id = ? AND expires_at <= ? AND id <> ?')
      .run(userId, stamp, exceptId);
  } catch {
    return;
  }
  for (const row of rows) {
    if (row.status === 'uploading') removeStationUploadDir(row.storage_key);
  }
}

function loadStationUploadSession(user, uploadId) {
  const id = String(uploadId || '');
  if (!/^[a-f0-9]{8,64}$/.test(id)) throw new HttpError(404, 'That upload was not found.');
  let row = null;
  try {
    row = db.prepare('SELECT * FROM station_upload_sessions WHERE id = ? AND user_id = ?').get(id, user.id);
  } catch {
    throw new HttpError(404, 'That upload was not found.');
  }
  if (!row) throw new HttpError(404, 'That upload was not found.');
  return row;
}

function expireStationUploadSession(session) {
  try {
    db.prepare('DELETE FROM station_upload_sessions WHERE id = ? AND user_id = ?').run(session.id, session.user_id);
  } catch { /* ignore */ }
  removeStationUploadDir(session.storage_key);
}

function assertStationUploadActive(session, stamp = now()) {
  if (Number(session.expires_at) <= stamp) {
    const wasUploading = session.status === 'uploading';
    expireStationUploadSession(session);
    if (wasUploading) {
      throw new HttpError(410, STATION_UPLOAD_EXPIRED_MESSAGE, STATION_ERROR_CODES.UPLOAD_EXPIRED);
    }
    throw new HttpError(404, 'That upload was not found.');
  }
  return session;
}

function stationSessionPartStatus(session) {
  const dir = stationUploadDir(session.storage_key);
  const partCount = Number(session.part_count) || 0;
  const size = Number(session.size) || 0;
  const partSize = Number(session.part_size) || STATION_UPLOAD_PART_BYTES;
  let names = [];
  if (dir) {
    try { names = readdirSync(dir); } catch { names = []; }
  }
  const receivedSet = new Set();
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const part = Number(name);
    if (part < 0 || part >= partCount) continue;
    try {
      const info = statSync(join(dir, name));
      if (info.isFile() && info.size === stationUploadExpectedPartLength(size, part, partSize)) receivedSet.add(part);
    } catch {
      /* vanished mid-scan */
    }
  }
  const received = [];
  const missing = [];
  for (let p = 0; p < partCount; p += 1) {
    if (receivedSet.has(p)) received.push(p);
    else missing.push(p);
  }
  return { received, missing, complete: partCount > 0 && missing.length === 0 };
}

function stationUploadSessionView(session) {
  const parts = stationSessionPartStatus(session);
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

/** Read arbitrary byte ranges out of the pending part files, caching each part
 *  so range-based video inspection never assembles or loads the whole file. */
function stationSessionRangeReader(session) {
  const dir = stationUploadDir(session.storage_key);
  const size = Number(session.size) || 0;
  const partSize = Number(session.part_size) || STATION_UPLOAD_PART_BYTES;
  const cache = new Map();
  return (start, length) => {
    const begin = Math.max(0, Math.floor(Number(start) || 0));
    const want = Math.max(0, Math.floor(Number(length) || 0));
    if (!dir || want === 0 || begin >= size) return new Uint8Array(0);
    const end = Math.min(size, begin + want) - 1;
    const first = Math.floor(begin / partSize);
    const last = Math.floor(end / partSize);
    const out = new Uint8Array(end - begin + 1);
    let cursor = 0;
    for (let p = first; p <= last; p += 1) {
      if (!cache.has(p)) {
        let bytes = null;
        try { bytes = readFileSync(join(dir, String(p))); } catch { bytes = null; }
        cache.set(p, bytes);
      }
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

async function uploadStationInit(req, res, { user }) {
  requireCreator(user, 'Only the creator can add Station media.');
  let stage = 'request';
  try {
    const body = await readJson(req, 64 * 1024, {
      code: STATION_ERROR_CODES.UPLOAD_TOO_LARGE,
      message: UPLOAD_TOO_LARGE_MESSAGE,
    });
    const declaration = validateStationUploadDeclaration(body);
    const rejection = stationUploadDeclarationError(declaration);
    if (rejection) throw new HttpError(rejection.status, rejection.message, rejection.code);
    const stamp = now();
    purgeExpiredStationUploads(user.id, stamp);
    if (stationUsedBytes(user.id) + declaration.size > MAX_STATION_MEDIA_BYTES) {
      throw new HttpError(413, STATION_FULL_MESSAGE, STATION_ERROR_CODES.STATION_STORAGE_FULL);
    }
    stage = 'store_session';
    const id = randomToken(16);
    const storageKey = `stationtmp_${randomToken(12)}`;
    const partSize = STATION_UPLOAD_PART_BYTES;
    const partCount = stationUploadPartCount(declaration.size, partSize);
    const expiresAt = stamp + STATION_UPLOAD_SESSION_TTL_MS;
    try {
      db.prepare(
        `INSERT INTO station_upload_sessions
           (id, user_id, kind, filename, mime, size, part_size, part_count, storage_key, status, created_at, updated_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'uploading', ?, ?, ?)`,
      ).run(id, user.id, declaration.kind, declaration.filename, declaration.mime, declaration.size,
        partSize, partCount, storageKey, stamp, stamp, expiresAt);
    } catch (error) {
      console.error('[station-upload]', { stage, code: STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED, error: error && error.name });
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }
    json(res, 201, {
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

function uploadStationStatus(_req, res, { user, params }) {
  requireCreator(user, 'Only the creator can manage Station media.');
  const stamp = now();
  const session = loadStationUploadSession(user, params.uploadId);
  purgeExpiredStationUploads(user.id, stamp, session.id);
  assertStationUploadActive(session, stamp);
  json(res, 200, stationUploadSessionView(session));
}

async function uploadStationPart(req, res, { user, params }) {
  requireCreator(user, 'Only the creator can add Station media.');
  let stage = 'session';
  try {
    const stamp = now();
    const session = loadStationUploadSession(user, params.uploadId);
    purgeExpiredStationUploads(user.id, stamp, session.id);
    assertStationUploadActive(session, stamp);
    const partCount = Number(session.part_count) || 0;
    const partSize = Number(session.part_size) || STATION_UPLOAD_PART_BYTES;
    const rawPart = String(params.part ?? '');
    const part = /^\d+$/.test(rawPart) ? Number(rawPart) : -1;
    const invalidPart = () => new HttpError(400, STATION_UPLOAD_PART_INVALID_MESSAGE, STATION_ERROR_CODES.UPLOAD_PART_INVALID);
    if (session.status !== 'uploading') throw invalidPart();
    if (!Number.isInteger(part) || part < 0 || part >= partCount) throw invalidPart();
    stage = 'read_part';
    const body = await readBody(req, STATION_UPLOAD_PART_BYTES, {
      code: STATION_ERROR_CODES.UPLOAD_PART_TOO_LARGE,
      message: STATION_UPLOAD_PART_TOO_LARGE_MESSAGE,
    });
    if (!body.length) throw invalidPart();
    const expected = stationUploadExpectedPartLength(Number(session.size), part, partSize);
    if (body.length !== expected) {
      if (part === partCount - 1) {
        throw new HttpError(400, STATION_UPLOAD_SIZE_MISMATCH_MESSAGE, STATION_ERROR_CODES.UPLOAD_SIZE_MISMATCH);
      }
      throw invalidPart();
    }
    stage = 'store_part';
    const dir = stationUploadDir(session.storage_key);
    if (!dir) throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    try {
      mkdirSync(dir, { recursive: true });
      const temp = join(dir, `.${part}.${randomToken(4)}.tmp`);
      writeFileSync(temp, body);
      try {
        renameSync(temp, join(dir, String(part)));
      } catch (error) {
        try { unlinkSync(temp); } catch { /* ignore */ }
        throw error;
      }
    } catch (error) {
      console.error('[station-upload]', { stage, code: STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED, error: error && error.name });
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }
    try {
      db.prepare('UPDATE station_upload_sessions SET updated_at = ? WHERE id = ?').run(now(), session.id);
    } catch { /* best effort */ }
    json(res, 200, { uploadId: session.id, part, size: body.length, partCount });
  } catch (error) {
    logStationUploadFailure(stage, error, 0);
    throw error;
  }
}

async function uploadStationComplete(req, res, { user, params }) {
  requireCreator(user, 'Only the creator can add Station media.');
  let stage = 'request';
  try {
    const body = await readJson(req, MAX_STATION_COMPLETE_BYTES, {
      code: STATION_ERROR_CODES.UPLOAD_TOO_LARGE,
      message: UPLOAD_TOO_LARGE_MESSAGE,
    });
    const stamp = now();
    const session = loadStationUploadSession(user, params.uploadId);
    purgeExpiredStationUploads(user.id, stamp, session.id);
    assertStationUploadActive(session, stamp);
    if (session.status === 'complete') {
      const existing = session.media_id
        ? db.prepare('SELECT * FROM station_media WHERE id = ? AND user_id = ?').get(Number(session.media_id), user.id)
        : null;
      if (existing) {
        json(res, 200, { media: stationMediaView(existing), station: creatorStationPayload(user) });
        return;
      }
      throw new HttpError(404, 'That Station media is gone.');
    }
    const parts = stationSessionPartStatus(session);
    if (!parts.complete) {
      throw new HttpError(409, STATION_UPLOAD_INCOMPLETE_MESSAGE, STATION_ERROR_CODES.UPLOAD_INCOMPLETE);
    }
    const kind = session.kind === 'audio' ? 'audio' : 'video';
    const size = Number(session.size) || 0;
    const partSize = Number(session.part_size) || STATION_UPLOAD_PART_BYTES;
    const partCount = Number(session.part_count) || 0;
    const title = clampText(body.title, 80);
    const artist = clampText(body.artist, 60);
    let mime = '';
    let mediaExt = '';
    let audioExt = '';
    let duration = 0;
    let width = null;
    let height = null;
    const readRange = stationSessionRangeReader(session);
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
      mime = STATION_AUDIO_MIME[audioExt] || 'audio/mpeg';
    }
    stage = 'validate_poster';
    const decodedPoster = decodeStationPoster(body.poster !== undefined ? body.poster : body.cover, MAX_STATION_POSTER_BYTES);
    let posterBytes = null;
    let posterExt = '';
    if (!decodedPoster.empty) {
      if (decodedPoster.error === 'too_large') throw new HttpError(413, 'That image is too large.');
      if (decodedPoster.error) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
      posterExt = detectImage(decodedPoster.bytes);
      if (!posterExt) throw new HttpError(400, 'Please choose a JPG, PNG, GIF or WEBP image.');
      posterBytes = Buffer.from(decodedPoster.bytes);
    }
    stage = 'quota';
    const posterLength = posterBytes ? posterBytes.length : 0;
    // Our own reservation is already part of stationUsedBytes; adding the
    // poster is the only new space this completion consumes.
    if (stationUsedBytes(user.id) + posterLength > MAX_STATION_MEDIA_BYTES) {
      throw new HttpError(413, STATION_FULL_MESSAGE, STATION_ERROR_CODES.STATION_STORAGE_FULL);
    }
    const token = randomToken(8);
    const mediaKey = kind === 'video'
      ? `stationvideo_${token}.${mediaExt === 'webm' ? 'webmv' : mediaExt}`
      : `stationaudio_${token}.${audioExt}`;
    const posterKey = posterBytes
      ? `${kind === 'audio' ? 'stationcover' : 'stationposter'}_${token}.${posterExt}`
      : null;
    stage = 'store_media';
    let mediaWritten = false;
    let posterWritten = false;
    try {
      const dir = stationUploadDir(session.storage_key);
      const mediaPath = join(UPLOAD_DIR, mediaKey);
      writeFileSync(mediaPath, Buffer.alloc(0));
      mediaWritten = true;
      for (let p = 0; p < partCount; p += 1) {
        appendFileSync(mediaPath, readFileSync(join(dir, String(p))));
      }
      if (posterKey) {
        writeFileSync(join(UPLOAD_DIR, posterKey), posterBytes);
        posterWritten = true;
      }
    } catch (error) {
      if (mediaWritten) removeUpload(mediaKey);
      if (posterWritten) removeUpload(posterKey);
      console.error('[station-upload]', { stage, code: STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED, error: error && error.name });
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }
    const finalStamp = now();
    let mediaId = 0;
    let raceLost = false;
    let racedExistingId = 0;
    stage = 'db_insert';
    try {
      db.exec('BEGIN IMMEDIATE');
      const fresh = db.prepare('SELECT status, media_id FROM station_upload_sessions WHERE id = ? AND user_id = ?')
        .get(session.id, user.id);
      if (!fresh || fresh.status !== 'uploading') {
        // Another request completed (or cancelled) this upload first.
        db.exec('ROLLBACK');
        removeUpload(mediaKey);
        if (posterKey) removeUpload(posterKey);
        raceLost = true;
        racedExistingId = fresh && fresh.media_id ? Number(fresh.media_id) : 0;
      } else {
        const inserted = db.prepare(
          `INSERT INTO station_media
             (user_id, kind, media_key, media_mime, media_size, duration, width, height,
              image_key, image_size, title, artist, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(user.id, kind, mediaKey, mime, size, duration, width, height,
          posterKey, posterLength, title, artist, finalStamp);
        mediaId = Number(inserted.lastInsertRowid);
        const addToPlaylist = !(body.addToPlaylist === false || String(body.addToPlaylist ?? 'true') === 'false');
        if (addToPlaylist) {
          const last = db.prepare('SELECT COALESCE(MAX(position), -1) AS pos FROM station_playlist WHERE user_id = ?').get(user.id);
          db.prepare(
            `INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position, created_at)
             VALUES (?, ?, 'media', NULL, ?, ?, ?)`,
          ).run(user.id, kind, mediaId, Number(last && last.pos) + 1, finalStamp);
        }
        db.prepare('UPDATE station_upload_sessions SET status = ?, media_id = ?, updated_at = ? WHERE id = ?')
          .run('complete', mediaId, finalStamp, session.id);
        db.exec('COMMIT');
      }
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* no active transaction */ }
      removeUpload(mediaKey);
      if (posterKey) removeUpload(posterKey);
      console.error('[station-upload]', { stage, code: STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED, error: error && error.name });
      throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
    }
    if (raceLost) {
      const existing = racedExistingId
        ? db.prepare('SELECT * FROM station_media WHERE id = ? AND user_id = ?').get(racedExistingId, user.id)
        : null;
      if (!existing) throw new HttpError(409, STATION_UPLOAD_INCOMPLETE_MESSAGE, STATION_ERROR_CODES.UPLOAD_INCOMPLETE);
      json(res, 200, { media: stationMediaView(existing), station: creatorStationPayload(user) });
      return;
    }
    removeStationUploadDir(session.storage_key);
    const row = db.prepare('SELECT * FROM station_media WHERE id = ?').get(mediaId);
    json(res, 201, { media: stationMediaView(row), station: creatorStationPayload(user) });
  } catch (error) {
    logStationUploadFailure(stage, error, 0);
    throw error;
  }
}

function uploadStationCancel(_req, res, { user, params }) {
  requireCreator(user, 'Only the creator can manage Station media.');
  const session = loadStationUploadSession(user, params.uploadId);
  if (session.status === 'complete') {
    // Completed uploads are real Station media; cancelling never deletes media.
    json(res, 200, { ok: true, complete: true });
    return;
  }
  try {
    db.prepare("DELETE FROM station_upload_sessions WHERE id = ? AND user_id = ? AND status = 'uploading'")
      .run(session.id, user.id);
  } catch (error) {
    console.error('[station-upload]', { stage: 'cancel', code: STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED, error: error && error.name });
    throw new HttpError(500, UPLOAD_STORAGE_FAILED_MESSAGE, STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED);
  }
  removeStationUploadDir(session.storage_key);
  json(res, 200, { ok: true });
}

function deleteStationMedia(req, res, { user, params }) {
  requireCreator(user, 'Only the creator can manage Station media.');
  const id = toStringId(params.id);
  const row = id ? db.prepare('SELECT * FROM station_media WHERE id = ?').get(id) : null;
  if (!row) throw new HttpError(404, 'That Station media is gone.');
  if (Number(row.user_id) !== Number(user.id)) throw new HttpError(403, 'That is not your Station media.');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("DELETE FROM station_playlist WHERE user_id = ? AND source = 'media' AND media_id = ?")
      .run(user.id, id);
    db.prepare('DELETE FROM station_media WHERE id = ?').run(id);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  }
  removeUpload(row.media_key);
  removeUpload(row.image_key);
  json(res, 200, { ok: true, deleted: id, station: creatorStationPayload(user) });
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
  ['GET', /^\/api\/sync$/, true, syncState],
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

/** Main API entry point. Returns true when the request was handled. */
export async function handleApi(req, res, url) {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) return false;

  if (req.method === 'POST' && authLimits.has(pathname)) {
    // Node accepts direct connections; only Pages can trust the edge IP header.
    const attempt = await authAttempt(pathname, req.socket.remoteAddress);
    db.prepare(expireAttempts).run(attempt.now);
    if (!db.prepare(recordAttempt).run(...attempt.params).changes) {
      json(res, 429, { error: 'Too many attempts. Please wait a moment.' });
      return true;
    }
  }

  // Drain one bounded batch of a due Window of the Day push fan-out in the
  // background. The first query is a cheap indexed lookup and the work is
  // skipped entirely once the day's push is marked done.
  void tickWindowPush({ origin: requestOrigin(req) }).catch(() => {});

  const { user, token } = currentUser(req);

  // A deactivated account may only read its own state, reactivate, or log out.
  // Its sessions are cleared on deactivation; this also blocks any fresh login
  // from acting until the owner reactivates.
  if (user && user.deactivated_at && !DEACTIVATION_ROUTES.has(pathname)) {
    json(res, 403, { error: 'This account is deactivated. Reactivate it to continue.' });
    return true;
  }

  // A suspended account is blocked centrally from every endpoint except the
  // small allowlist needed to read its moderation state, appeal, and manage
  // sessions. Suspension state is read live from the database on every request.
  const moderation = user ? moderationStateFor(user.id) : null;
  if (user && moderation.suspension && !suspensionRouteAllowed(req.method, pathname)) {
    json(res, 403, { error: 'This account is suspended. You can still view your moderation history and submit an appeal.' });
    return true;
  }
  // Authenticated activity feeds online status/last-active. Visibility is
  // decided server-side when another viewer reads it, never by the client.
  if (user && !moderation.suspension) touchPresence(user.id, token);

  // Server-Sent Events stream lives outside the normal request/response cycle.
  if (pathname === '/api/events' && req.method === 'GET') {
    if (!user) {
      json(res, 401, { error: 'Sign in to listen.' });
      return true;
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    res.write(`event: ready\ndata: ${JSON.stringify({ id: user.id })}\n\n`);
    const unsubscribe = sse.subscribe(user.id, res);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* ignore */
      }
    }, 25000);
    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
    return true;
  }

  for (const [method, pattern, needsAuth, handler] of routes) {
    if (req.method !== method) continue;
    const match = pattern.exec(pathname);
    if (!match) continue;
    if (needsAuth && !user) {
      json(res, 401, { error: 'Please sign in first.' });
      return true;
    }
    if (user && moderation.restriction && RESTRICTED_HANDLERS.has(handler.name)) {
      json(res, 403, { error: 'Your account is restricted from posting or sending content right now.' });
      return true;
    }
    const keys = PARAM_KEYS[handler.name] || [];
    const params = {};
    keys.forEach((key, i) => {
      params[key] = match[i + 1];
    });
    try {
      await handler(req, res, { user, token, params, url });
    } catch (error) {
      if (error instanceof HttpError) {
        const payload = { error: error.message };
        if (error.code) payload.code = error.code;
        json(res, error.status, payload);
      } else {
        console.error('[pixelgram] api error:', error);
        json(res, 500, { error: 'Something went wrong on our side.' });
      }
    }
    return true;
  }

  json(res, 404, { error: 'Not found.' });
  return true;
}

export { publicUser, postView };
