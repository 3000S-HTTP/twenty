import { join, basename } from 'node:path';
import { writeFileSync, unlinkSync } from 'node:fs';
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
import { db, UPLOAD_DIR, now } from './db.js';
import * as sse from './sse.js';

const SESSION_COOKIE = 'pg_session';
const SESSION_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_AVATAR_BYTES = 6 * 1024 * 1024;
const MAX_AUDIO_BYTES = 5_000_000; // Songs are stored as files on the dev server.
const MAX_CAROUSEL_IMAGES = 10;
const MAX_PRONOUN_LENGTH = 24;
const MAX_PROFILE_LINK_LENGTH = 300;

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

const userRow = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const userByName = (username) =>
  db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username);

/** Uploaded keys live under /img/; seeded assets are already absolute paths. */
const mediaUrl = (value) => {
  if (!value) return null;
  const text = String(value);
  return text.startsWith('/') || text.startsWith('data:') || text.startsWith('http') ? text : `/img/${text}`;
};

function publicUser(row, viewerId) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.deleted_at ? '' : row.display_name || row.username,
    bio: row.bio || '',
    pronouns: row.deleted_at ? '' : row.pronouns || '',
    link: row.deleted_at ? '' : row.profile_link || '',
    avatar: row.deleted_at ? null : mediaUrl(row.avatar),
    createdAt: row.created_at,
    isMe: viewerId === row.id,
    isCreator: !!row.is_creator,
    deleted: !!row.deleted_at,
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

function postMedia(row) {
  let list = [];
  try {
    list = JSON.parse(row.media_json || '[]');
  } catch {
    list = [];
  }
  if (!Array.isArray(list) || !list.length) {
    if (!row.image) return [];
    return [{ image: mediaUrl(row.image), width: row.width || null, height: row.height || null }];
  }
  return list
    .slice()
    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
    .map((item) => ({
      image: mediaUrl(item.image),
      width: Number(item.width) || null,
      height: Number(item.height) || null,
    }));
}

function postView(row) {
  const media = postMedia(row);
  return {
    id: row.id,
    image: media.length ? media[0].image : mediaUrl(row.image),
    width: media.length ? media[0].width : row.width || null,
    height: media.length ? media[0].height : row.height || null,
    media,
    caption: row.caption || '',
    createdAt: row.created_at,
    commentsEnabled: row.comments_enabled === undefined || row.comments_enabled === null
      ? true
      : !!Number(row.comments_enabled),
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      avatar: row.deleted_at ? null : mediaUrl(row.avatar),
      isCreator: !!row.is_creator,
      deleted: !!row.deleted_at,
    },
    likeCount: Number(row.like_count) || 0,
    commentCount: Number(row.comment_count) || 0,
    liked: !!row.liked,
  };
}

function songView(row) {
  return {
    id: row.id,
    title: row.title || '',
    audio: mediaUrl(row.audio),
    cover: mediaUrl(row.cover),
    createdAt: row.created_at,
  };
}

const POST_SELECT = `
  SELECT p.*, u.username, u.display_name, u.avatar, u.is_creator, u.deleted_at,
    (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS like_count,
    (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count,
    EXISTS(SELECT 1 FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?) AS liked,
    (SELECT json_group_array(json_object(
        'image', pm.image, 'width', pm.width, 'height', pm.height, 'position', pm.position))
       FROM post_media pm WHERE pm.post_id = p.id) AS media_json
  FROM posts p JOIN users u ON u.id = p.user_id
`;

const CONV_SELECT = `
  SELECT c.id, c.last_message_at,
    CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END AS other_id,
    u.username, u.display_name, u.avatar, u.is_creator, u.deleted_at,
    (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_body,
    (SELECT sender_id FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_sender,
    (SELECT created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_at,
    (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> ?
       AND m.created_at > COALESCE((SELECT last_read_at FROM reads r WHERE r.conversation_id = c.id AND r.user_id = ?), 0)) AS unread
  FROM conversations c
  JOIN users u ON u.id = CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END
`;

const CONV_PARAMS = (viewerId) => [viewerId, viewerId, viewerId, viewerId];

function conversationView(row, viewerId) {
  return {
    id: row.id,
    other: {
      id: row.other_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      avatar: row.deleted_at ? null : mediaUrl(row.avatar),
      isCreator: !!row.is_creator,
      deleted: !!row.deleted_at,
    },
    lastMessage: row.last_body
      ? { body: row.last_body, createdAt: row.last_at, mine: row.last_sender === viewerId }
      : null,
    unread: Number(row.unread) || 0,
    updatedAt: row.last_message_at,
  };
}

function conversationById(id, viewerId) {
  const row = db
    .prepare(`${CONV_SELECT} WHERE c.id = ? AND (c.user_a = ? OR c.user_b = ?)`)
    .get(...CONV_PARAMS(viewerId), id, viewerId, viewerId);
  return row ? conversationView(row, viewerId) : null;
}

const messageView = (row, viewerId) => ({
  id: row.id,
  conversationId: row.conversation_id,
  senderId: row.sender_id,
  body: row.body,
  replyToId: row.reply_to_id || null,
  editedAt: row.edited_at || null,
  createdAt: row.created_at,
  mine: row.sender_id === viewerId,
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

function startSession(res, userId) {
  const token = randomToken(32);
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    userId,
    now(),
    now() + SESSION_TTL,
  );
  res.setHeader(
    'set-cookie',
    `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; Max-Age=${SESSION_TTL / 1000}; SameSite=Lax`,
  );
  return token;
}

function endSession(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('set-cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`);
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

function removeUpload(filename) {
  if (!filename) return;
  const text = String(filename);
  if (text.startsWith('/') || text.startsWith('data:') || text.startsWith('http')) return;
  try {
    unlinkSync(join(UPLOAD_DIR, basename(text)));
  } catch {
    /* already gone */
  }
}

/* ------------------------------------------------------------------ */
/* Rate limiting (best effort, in-memory)                              */
/* ------------------------------------------------------------------ */

const buckets = new Map();
function rateLimit(req, key, max, windowMs) {
  const id = `${key}:${req.socket.remoteAddress || 'local'}`;
  const t = now();
  const bucket = buckets.get(id);
  if (!bucket || bucket.reset < t) {
    buckets.set(id, { count: 1, reset: t + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > max) throw new HttpError(429, 'Too many attempts. Please wait a moment.');
}

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

async function signup(req, res, ctx) {
  rateLimit(req, 'signup', 15, 10 * 60 * 1000);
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
  const result = db
    .prepare(
      `INSERT INTO users (username, email, display_name, password_hash, password_salt, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(username, email, displayName, hash, salt, now());

  const id = Number(result.lastInsertRowid);
  startSession(res, id);
  json(res, 201, { user: publicUser(userRow(id), id) });
}

async function login(req, res) {
  rateLimit(req, 'login', 20, 10 * 60 * 1000);
  const body = await readJson(req);
  const identifier = clampText(body.identifier, 120);
  const password = String(body.password ?? '');
  const row = db
    .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE')
    .get(identifier, identifier);
  if (!row || row.deleted_at || !verifyPassword(password, row.password_salt, row.password_hash)) {
    throw new HttpError(401, 'Wrong username or password.');
  }
  startSession(res, row.id);
  json(res, 200, { user: publicUser(row, row.id) });
}

async function logout(req, res) {
  endSession(req, res);
  json(res, 200, { ok: true });
}

function me(_req, res, { user }) {
  if (!user) return json(res, 200, { user: null, realtime: true });
  json(res, 200, { user: publicUser(user, user.id), realtime: true });
}

async function forgot(req, res) {
  rateLimit(req, 'forgot', 10, 15 * 60 * 1000);
  const body = await readJson(req);
  const email = clampText(body.email, 120).toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email);
  if (row) {
    const token = randomToken(24);
    db.prepare('UPDATE users SET reset_token = ?, reset_expires = ? WHERE id = ?').run(
      token,
      now() + 60 * 60 * 1000,
      row.id,
    );
    // No mail service in this self-hosted build: the link is returned so the
    // reset flow is usable. It is also printed to the server console.
    console.log(`[pixelgram] password reset for ${row.username}: #/reset?token=${token}`);
    json(res, 200, { ok: true, token, username: row.username });
  } else {
    json(res, 200, { ok: true });
  }
}

async function reset(req, res) {
  rateLimit(req, 'reset', 15, 15 * 60 * 1000);
  const body = await readJson(req);
  const token = clampText(body.token, 128);
  const password = String(body.password ?? '');
  if (password.length < 8) throw new HttpError(400, 'Passwords need at least 8 characters.');
  const row = db
    .prepare('SELECT * FROM users WHERE reset_token = ? AND reset_expires > ?')
    .get(token, now());
  if (!row) throw new HttpError(400, 'That reset link is invalid or has expired.');
  const { salt, hash } = hashPassword(password);
  db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, reset_token = NULL, reset_expires = NULL WHERE id = ?').run(
    hash,
    salt,
    row.id,
  );
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
  startSession(res, row.id);
  json(res, 200, { user: publicUser(userRow(row.id), row.id) });
}

async function changePassword(req, res, { user }) {
  const body = await readJson(req);
  const current = String(body.currentPassword ?? '');
  const next = String(body.newPassword ?? '');
  if (!verifyPassword(current, user.password_salt, user.password_hash)) {
    throw new HttpError(400, 'Your current password is not correct.');
  }
  if (next.length < 8) throw new HttpError(400, 'New passwords need at least 8 characters.');
  const { salt, hash } = hashPassword(next);
  db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').run(hash, salt, user.id);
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
  const avatarFile = files.find((f) => f.name === 'avatar');
  if (avatarFile && avatarFile.data.length) {
    const saved = saveUpload(avatarFile, 'av', MAX_AVATAR_BYTES);
    if (user.avatar) removeUpload(user.avatar);
    avatar = saved;
  } else if (String(fields.removeAvatar) === 'true') {
    if (user.avatar) removeUpload(user.avatar);
    avatar = null;
  }

  db.prepare('UPDATE users SET display_name = ?, bio = ?, pronouns = ?, profile_link = ?, avatar = ? WHERE id = ?').run(
    displayName || user.username,
    bio,
    pronouns,
    link,
    avatar,
    user.id,
  );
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

/** Close the signed-in account without destroying its history. Sign-in stops
 *  immediately, the password is cleared and the username/email are rewritten to
 *  free them for reuse, while every post, comment and message stays and shows
 *  the author as "[deleted]". The account row is kept, so it can be restored by
 *  an administrator. */
async function deleteAccount(req, res, { user }) {
  const body = await readJson(req);
  const password = String(body.password ?? '');
  const typed = clampText(body.username, 40);
  if (user.is_creator) throw new HttpError(403, 'The creator account cannot be deleted.');
  if (user.deleted_at) throw new HttpError(400, 'This account is already closed.');
  if (!verifyPassword(password, user.password_salt, user.password_hash)) {
    throw new HttpError(403, 'Your current password is not correct.');
  }
  if (typed.toLowerCase() !== user.username.toLowerCase()) {
    throw new HttpError(400, 'Type your username to confirm.');
  }

  // A hyphen is not allowed in usernames, so these tombstones can never be
  // claimed by a real account while still freeing the original values.
  const tombstone = `deleted-${user.id}`;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE users
          SET deleted_at = ?, username = ?, email = ?,
              password_hash = '', password_salt = '',
              reset_token = NULL, reset_expires = NULL
        WHERE id = ?`,
    ).run(now(), tombstone, `${tombstone}@deleted.invalid`, user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  res.setHeader('set-cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`);
  json(res, 200, { ok: true, deleted: true });
}

function searchUsers(req, res, { user, url }) {
  const q = clampText(url.searchParams.get('q'), 40);
  const rows = q
    ? db
        .prepare(
          `SELECT * FROM users
           WHERE (username LIKE ? OR display_name LIKE ?) AND id <> ? AND deleted_at IS NULL
           ORDER BY username LIMIT 20`,
        )
        .all(`%${q}%`, `%${q}%`, user ? user.id : 0)
    : db
        .prepare('SELECT * FROM users WHERE id <> ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 20')
        .all(user ? user.id : 0);
  json(res, 200, { users: withRelation(rows, user ? user.id : null) });
}

function getProfile(req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target || target.deleted_at) throw new HttpError(404, 'That profile does not exist.');
  const viewer = user ? user.id : null;
  const posts = db
    .prepare(`${POST_SELECT} WHERE p.user_id = ? ORDER BY p.id DESC`)
    .all(viewer, target.id);
  const songs = db
    .prepare('SELECT * FROM songs WHERE user_id = ? ORDER BY id DESC')
    .all(target.id)
    .map(songView);
  json(res, 200, {
    user: {
      ...publicUser(target, viewer),
      relation: relationBetween(viewer, target.id),
      // Muting is a private relationship: only the signed-in viewer learns it.
      ...(viewer ? { muted: isMuted(viewer, target.id) } : {}),
    },
    postCount: posts.length,
    friends: friendCount(target.id),
    posts: posts.map(postView),
    songs,
  });
}

/* ------------------------------------------------------------------ */
/* Songs                                                               */
/* ------------------------------------------------------------------ */

async function createSong(req, res, { user }) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) throw new HttpError(400, 'Expected an upload.');

  const raw = await readBody(req, 20 * 1024 * 1024);
  const { fields, files } = parseMultipart(raw, contentType);
  const title = clampText(fields.title, 60);
  if (!title) throw new HttpError(400, 'Give your song a name.');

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
      .prepare('INSERT INTO songs (user_id, title, audio, cover, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(user.id, title, audio, cover, now());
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
  const row = db.prepare('SELECT 1 AS x FROM mutes WHERE user_id = ? AND muted_id = ?').get(viewerId, targetId);
  return !!row;
}

/**
 * Send a friend request, or accept one that is already waiting. Returns the
 * viewer's new relationship and the target's friend count.
 */
async function addFriend(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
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
    notify(target.id, user.id, 'friend_request');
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
    notify(target.id, user.id, 'friend_accept');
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

function listFriends(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  const rows = db
    .prepare(
      `SELECT u.* FROM friendships f JOIN users u
         ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
       WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.addressee_id = ?)
       ORDER BY f.updated_at DESC LIMIT 500`,
    )
    .all(target.id, target.id, target.id);
  json(res, 200, { users: withRelation(rows, user) });
}

/** Pending friend requests aimed at the signed-in user. */
function listFriendRequests(_req, res, { user }) {
  const rows = db
    .prepare(
      `SELECT u.* FROM friendships f JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = ? AND f.status = 'pending'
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
function muteUser(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target || target.deleted_at) throw new HttpError(404, 'That profile does not exist.');
  if (target.id === user.id) throw new HttpError(400, 'You cannot mute yourself.');
  db.prepare('INSERT OR IGNORE INTO mutes (user_id, muted_id, created_at) VALUES (?, ?, ?)').run(
    user.id,
    target.id,
    now(),
  );
  json(res, 200, { muted: true });
}

/** Unmute someone; only the viewer's own record can be removed. */
function unmuteUser(_req, res, { user, params }) {
  const target = userByName(params.username);
  if (!target) throw new HttpError(404, 'That profile does not exist.');
  db.prepare('DELETE FROM mutes WHERE user_id = ? AND muted_id = ?').run(user.id, target.id);
  json(res, 200, { muted: false });
}

/** The accounts the viewer has muted, for the settings screen. */
function listMutes(_req, res, { user }) {
  const rows = db
    .prepare(
      `SELECT u.* FROM mutes m JOIN users u ON u.id = m.muted_id
       WHERE m.user_id = ? AND u.deleted_at IS NULL
       ORDER BY m.created_at DESC LIMIT 500`,
    )
    .all(user.id);
  json(res, 200, { users: withRelation(rows, user) });
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

const NOTIF_SELECT = `
  SELECT n.*, u.username, u.display_name, u.avatar, u.is_creator, u.deleted_at,
         p.image AS post_image, p.caption AS post_caption
  FROM notifications n
  JOIN users u ON u.id = n.actor_id
  LEFT JOIN posts p ON p.id = n.post_id
`;

function notificationView(row) {
  return {
    id: row.id,
    type: row.type,
    createdAt: row.created_at,
    read: !!row.read_at,
    body: row.body || '',
    post: row.post_id ? { id: row.post_id, image: mediaUrl(row.post_image), caption: row.post_caption || '' } : null,
    actor: {
      id: row.actor_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      avatar: row.deleted_at ? null : mediaUrl(row.avatar),
      isCreator: !!row.is_creator,
      deleted: !!row.deleted_at,
    },
  };
}

/** Record an activity for someone and, on the dev server, push it live. */
function notify(userId, actorId, type, { postId = null, commentId = null, body = null } = {}) {
  if (!userId || !actorId || userId === actorId) return;
  const result = db
    .prepare(
      `INSERT INTO notifications (user_id, actor_id, type, post_id, comment_id, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(userId, actorId, type, postId, commentId, body, now());
  const row = db.prepare(`${NOTIF_SELECT} WHERE n.id = ?`).get(Number(result.lastInsertRowid));
  sse.sendTo(userId, 'notification', { notification: notificationView(row) });
}

function listNotifications(_req, res, { user }) {
  const rows = db.prepare(`${NOTIF_SELECT} WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 100`).all(user.id);
  const unread = db
    .prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL')
    .get(user.id).n;
  json(res, 200, { notifications: rows.map(notificationView), unread: Number(unread) });
}

function markNotificationsRead(_req, res, { user }) {
  db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now(), user.id);
  json(res, 200, { unread: 0 });
}

function listPosts(req, res, { user, url }) {
  const before = toStringId(url.searchParams.get('before'));
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 12));
  const viewer = user ? user.id : null;

  // A signed-in viewer never sees posts from accounts they have muted. This
  // is applied in the query so muted posts are not even counted or paged.
  const muteClause = viewer ? 'p.user_id NOT IN (SELECT muted_id FROM mutes WHERE user_id = ?)' : null;
  let rows;
  if (muteClause) {
    rows = before
      ? db.prepare(`${POST_SELECT} WHERE ${muteClause} AND p.id < ? ORDER BY p.id DESC LIMIT ?`).all(viewer, viewer, before, limit)
      : db.prepare(`${POST_SELECT} WHERE ${muteClause} ORDER BY p.id DESC LIMIT ?`).all(viewer, viewer, limit);
  } else {
    rows = before
      ? db.prepare(`${POST_SELECT} WHERE p.id < ? ORDER BY p.id DESC LIMIT ?`).all(viewer, before, limit)
      : db.prepare(`${POST_SELECT} ORDER BY p.id DESC LIMIT ?`).all(viewer, limit);
  }
  const nextBefore = rows.length === limit ? rows[rows.length - 1].id : null;
  json(res, 200, { posts: rows.map(postView), nextBefore });
}

function getPost(req, res, { user, params }) {
  const id = toStringId(params.id);
  const viewer = user ? user.id : null;
  const row = db.prepare(`${POST_SELECT} WHERE p.id = ?`).get(viewer, id);
  if (!row) throw new HttpError(404, 'That post is gone.');
  json(res, 200, { post: postView(row) });
}

async function createPost(req, res, { user }) {
  const contentType = req.headers['content-type'] || '';
  let files = [];
  let caption = '';
  let dims = [];

  if (contentType.includes('application/json')) {
    // Text-only note: no image, caption is required.
    const body = await readJson(req);
    caption = clampText(body.caption ?? body.note ?? body.body, 280);
    if (!caption) throw new HttpError(400, 'A note cannot be empty.');
  } else if (contentType.includes('multipart/form-data')) {
    const raw = await readBody(req, 30 * 1024 * 1024);
    const parsed = parseMultipart(raw, contentType);
    const gallery = parsed.files.filter((file) => file.name === 'images' && file.data && file.data.length);
    const single = parsed.files.filter((file) => file.name === 'image' && file.data && file.data.length);
    files = gallery.length ? gallery : single;
    if (!files.length) throw new HttpError(400, 'Please choose an image.');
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
  } else {
    throw new HttpError(400, 'Expected an upload.');
  }

  const keys = [];
  try {
    for (const file of files) keys.push(saveUpload(file, 'post', MAX_IMAGE_BYTES));
  } catch (error) {
    for (const key of keys) removeUpload(key);
    throw error;
  }

  const cover = keys[0] || '';
  const coverDims = dims[0] || { width: null, height: null };
  const createdAt = now();
  let id;
  try {
    const result = db
      .prepare('INSERT INTO posts (user_id, image, width, height, caption, comments_enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .run(user.id, cover, coverDims.width, coverDims.height, caption, createdAt);
    id = Number(result.lastInsertRowid);
    const insertMedia = db.prepare(
      'INSERT INTO post_media (post_id, image, width, height, position, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    keys.forEach((key, index) => {
      insertMedia.run(
        id,
        key,
        (dims[index] && dims[index].width) || null,
        (dims[index] && dims[index].height) || null,
        index,
        createdAt,
      );
    });
  } catch (error) {
    if (id) {
      try { db.prepare('DELETE FROM posts WHERE id = ?').run(id); } catch { /* ignore */ }
    }
    for (const key of keys) removeUpload(key);
    throw error;
  }

  const row = db.prepare(`${POST_SELECT} WHERE p.id = ?`).get(user.id, id);
  const post = postView(row);
  sse.broadcast('post', { post }, { except: user.id });
  json(res, 201, { post });
}

function deletePost(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'That post is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your post.');
  const media = db.prepare('SELECT image FROM post_media WHERE post_id = ?').all(id);
  db.prepare('DELETE FROM posts WHERE id = ?').run(id);
  const keys = new Set([row.image, ...media.map((item) => item.image)].filter(Boolean));
  for (const key of keys) removeUpload(key);
  json(res, 200, { ok: true });
}

async function updatePost(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'That post is gone.');
  if (row.user_id !== user.id) throw new HttpError(403, 'That is not your post.');

  const contentType = req.headers['content-type'] || '';
  let caption = row.caption || '';
  let image = row.image;
  let width = row.width;
  let height = row.height;
  let replaced = null;

  if (contentType.includes('multipart/form-data')) {
    const raw = await readBody(req);
    const { fields, files } = parseMultipart(raw, contentType);
    const file = files.find((f) => f.name === 'image');
    if (file && file.data && file.data.length) {
      replaced = saveUpload(file, 'post', MAX_IMAGE_BYTES);
      image = replaced;
      width = Number(fields.width) || null;
      height = Number(fields.height) || null;
    }
    if (fields.caption !== undefined) caption = clampText(fields.caption, 500);
  } else {
    const body = await readJson(req);
    if (body.caption !== undefined) caption = clampText(body.caption, row.image ? 500 : 280);
  }

  if (!image && !caption) throw new HttpError(400, 'A note cannot be empty.');

  const media = db.prepare('SELECT image FROM post_media WHERE post_id = ? ORDER BY position ASC, id ASC').all(id);
  if (replaced && media.length > 1) {
    removeUpload(replaced);
    throw new HttpError(400, 'Carousel photos cannot be replaced one at a time.');
  }

  db.prepare('UPDATE posts SET image = ?, width = ?, height = ?, caption = ? WHERE id = ?')
    .run(image, width, height, caption, id);

  if (replaced) {
    const oldKeys = new Set([row.image, ...media.map((item) => item.image)].filter(Boolean));
    db.prepare('DELETE FROM post_media WHERE post_id = ?').run(id);
    db.prepare(
      'INSERT INTO post_media (post_id, image, width, height, position, created_at) VALUES (?, ?, ?, ?, 0, ?)',
    ).run(id, replaced, width, height, now());
    for (const key of oldKeys) removeUpload(key);
  }

  const updated = db.prepare(`${POST_SELECT} WHERE p.id = ?`).get(user.id, id);
  json(res, 200, { post: postView(updated) });
}

async function toggleLike(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!post) throw new HttpError(404, 'That post is gone.');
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

function commentView(row) {
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id || null,
    rootId: row.root_id || row.id,
    body: row.body,
    createdAt: row.created_at,
    likeCount: Number(row.like_count) || 0,
    liked: !!row.liked,
    author: {
      id: row.user_id,
      username: row.username,
      displayName: row.deleted_at ? '' : row.display_name || row.username,
      avatar: row.deleted_at ? null : mediaUrl(row.avatar),
      isCreator: !!row.is_creator,
      deleted: !!row.deleted_at,
    },
  };
}

const COMMENT_SELECT = `
  SELECT c.*, u.username, u.display_name, u.avatar, u.is_creator, u.deleted_at,
    (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id = c.id) AS like_count,
    EXISTS(SELECT 1 FROM comment_likes cl2 WHERE cl2.comment_id = c.id AND cl2.user_id = ?) AS liked
  FROM comments c JOIN users u ON u.id = c.user_id
`;

function listComments(req, res, { user, params }) {
  const id = toStringId(params.id);
  const rows = db
    .prepare(`${COMMENT_SELECT} WHERE c.post_id = ? ORDER BY c.id ASC`)
    .all(user ? user.id : 0, id);
  json(res, 200, { comments: rows.map(commentView) });
}

async function addComment(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id, comments_enabled FROM posts WHERE id = ?').get(id);
  if (!post) throw new HttpError(404, 'That post is gone.');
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

  const parent = parentId
    ? db.prepare('SELECT user_id FROM comments WHERE id = ?').get(parentId)
    : null;
  notify(post.user_id, user.id, parentId ? 'reply' : 'comment', { postId: id, commentId, body: text });
  if (parent && parent.user_id !== post.user_id) {
    notify(parent.user_id, user.id, 'reply', { postId: id, commentId, body: text });
  }

  const row = db.prepare(`${COMMENT_SELECT} WHERE c.id = ?`).get(user.id, commentId);
  json(res, 201, { comment: commentView(row) });
}

async function toggleCommentLike(req, res, { user, params }) {
  const id = toStringId(params.id);
  const comment = db.prepare('SELECT id, user_id, post_id FROM comments WHERE id = ?').get(id);
  if (!comment) throw new HttpError(404, 'That comment is gone.');

  let desired = null;
  if ((req.headers['content-type'] || '').includes('application/json')) {
    const body = await readJson(req);
    if (typeof body.liked === 'boolean') desired = body.liked;
  }
  const existing = db.prepare('SELECT 1 FROM comment_likes WHERE comment_id = ? AND user_id = ?').get(id, user.id);
  const liked = desired === null ? !existing : desired;

  if (liked && !existing) {
    db.prepare('INSERT INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)').run(id, user.id, now());
    db.prepare(`DELETE FROM notifications WHERE type = 'comment_like' AND actor_id = ? AND comment_id = ?`).run(user.id, id);
    notify(comment.user_id, user.id, 'comment_like', { postId: comment.post_id, commentId: id });
  } else if (!liked && existing) {
    db.prepare('DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?').run(id, user.id);
    db.prepare(`DELETE FROM notifications WHERE type = 'comment_like' AND actor_id = ? AND comment_id = ?`).run(user.id, id);
  }

  const likeCount = db.prepare('SELECT COUNT(*) AS n FROM comment_likes WHERE comment_id = ?').get(id).n;
  json(res, 200, { liked, likeCount: Number(likeCount) || 0 });
}

function deleteComment(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db
    .prepare(
      `SELECT c.*, p.user_id AS post_owner FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?`,
    )
    .get(id);
  if (!row) throw new HttpError(404, 'That comment is gone.');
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
  db.prepare(`DELETE FROM notifications WHERE comment_id IN (${marks})`).run(...doomed);
  db.prepare(`DELETE FROM comments WHERE id IN (${marks})`).run(...doomed);
  json(res, 200, { ok: true, deleted: doomed });
}

async function setPostComments(req, res, { user, params }) {
  const id = toStringId(params.id);
  const post = db.prepare('SELECT id, user_id, comments_enabled FROM posts WHERE id = ?').get(id);
  if (!post) throw new HttpError(404, 'That post is gone.');
  if (post.user_id !== user.id) throw new HttpError(403, 'Only the post owner can change this.');
  const body = await readJson(req);
  const enabled = typeof body.enabled === 'boolean' ? body.enabled : !Number(post.comments_enabled);
  db.prepare('UPDATE posts SET comments_enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
  json(res, 200, { commentsEnabled: enabled });
}

function listConversations(_req, res, { user }) {
  const rows = db
    .prepare(`${CONV_SELECT} WHERE c.user_a = ? OR c.user_b = ? ORDER BY c.last_message_at DESC`)
    .all(...CONV_PARAMS(user.id), user.id, user.id);
  json(res, 200, { conversations: rows.map((r) => conversationView(r, user.id)) });
}

async function openConversation(req, res, { user }) {
  const body = await readJson(req);
  const username = clampText(body.username, 20);
  const other = userByName(username);
  if (!other) throw new HttpError(404, 'No user with that name.');
  if (other.id === user.id) throw new HttpError(400, 'You cannot message yourself.');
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

function listMessages(req, res, { user, params, url }) {
  const id = toStringId(params.id);
  const conv = conversationById(id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const before = toStringId(url.searchParams.get('before'));
  const since = toStringId(url.searchParams.get('since'));
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
  let nextBefore = null;
  let rows;
  if (since) {
    // Polling for anything newer than the last message we already have.
    rows = db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC LIMIT ?')
      .all(id, since, limit);
  } else if (before) {
    rows = db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT ?')
      .all(id, before, limit);
    rows.reverse();
    nextBefore = rows.length === limit ? rows[0].id : null;
  } else {
    rows = db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?')
      .all(id, limit);
    rows.reverse();
    nextBefore = rows.length === limit ? rows[0].id : null;
  }

  db.prepare(
    `INSERT INTO reads (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
  ).run(id, user.id, now());

  json(res, 200, {
    conversation: conv,
    messages: rows.map((r) => messageView(r, user.id)),
    nextBefore,
  });
}

async function sendMessage(req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  const body = await readJson(req);
  const text = clampText(body.body, 2000);
  if (!text) throw new HttpError(400, 'A message cannot be empty.');
  let replyTo = null;
  const replyToId = toStringId(body.replyTo);
  if (replyToId) {
    const target = db.prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?').get(replyToId, id);
    if (target) replyTo = target.id;
  }
  const result = db
    .prepare('INSERT INTO messages (conversation_id, sender_id, body, reply_to_id, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, user.id, text, replyTo, now());
  const message = messageView(
    db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(result.lastInsertRowid)),
    user.id,
  );
  db.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?').run(message.createdAt, id);
  db.prepare(
    `INSERT INTO reads (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
  ).run(id, user.id, now());

  const otherId = conv.user_a === user.id ? conv.user_b : conv.user_a;
  sse.sendTo(otherId, 'message', {
    conversation: conversationById(id, otherId),
    message: { ...message, mine: false },
  });

  json(res, 201, { message });
}

function markRead(req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db
    .prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  db.prepare(
    `INSERT INTO reads (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
  ).run(id, user.id, now());
  json(res, 200, { ok: true });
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
  json(res, 200, { message: messageView(db.prepare('SELECT * FROM messages WHERE id = ?').get(id), user.id) });
}

function deleteMessage(req, res, { user, params }) {
  const id = toStringId(params.id);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'That message is gone.');
  if (row.sender_id !== user.id) throw new HttpError(403, 'That is not your message.');
  db.prepare('DELETE FROM messages WHERE id = ?').run(id);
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
  db.prepare(`DELETE FROM messages WHERE id IN (${ownIds.map(() => '?').join(',')})`).run(...ownIds);
  for (const conversationId of new Set(mine.map((row) => row.conversation_id))) touchConversation(conversationId);
  json(res, 200, { deleted: ownIds });
}

function deleteConversation(req, res, { user, params }) {
  const id = toStringId(params.id);
  const conv = db
    .prepare('SELECT id FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)')
    .get(id, user.id, user.id);
  if (!conv) throw new HttpError(404, 'Conversation not found.');
  db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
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
/* Router                                                              */
/* ------------------------------------------------------------------ */

const routes = [
  ['POST', /^\/api\/auth\/signup$/, false, signup],
  ['POST', /^\/api\/auth\/login$/, false, login],
  ['POST', /^\/api\/auth\/logout$/, false, logout],
  ['GET', /^\/api\/auth\/me$/, false, me],
  ['POST', /^\/api\/auth\/forgot$/, false, forgot],
  ['POST', /^\/api\/auth\/reset$/, false, reset],
  ['POST', /^\/api\/auth\/password$/, true, changePassword],
  ['PATCH', /^\/api\/me$/, true, updateProfile],
  ['PATCH', /^\/api\/me\/username$/, true, changeUsername],
  ['GET', /^\/api\/username\/check$/, true, usernameAvailable],
  ['DELETE', /^\/api\/me$/, true, deleteAccount],
  ['GET', /^\/api\/users$/, false, searchUsers],
  ['POST', /^\/api\/users\/([^/]+)\/friend$/, true, addFriend],
  ['DELETE', /^\/api\/users\/([^/]+)\/friend$/, true, removeFriend],
  ['GET', /^\/api\/users\/([^/]+)\/friends$/, false, listFriends],
  ['GET', /^\/api\/users\/([^/]+)$/, false, getProfile],
  ['POST', /^\/api\/users\/([^/]+)\/mute$/, true, muteUser],
  ['DELETE', /^\/api\/users\/([^/]+)\/mute$/, true, unmuteUser],
  ['GET', /^\/api\/mutes$/, true, listMutes],
  ['GET', /^\/api\/posts$/, false, listPosts],
  ['POST', /^\/api\/posts$/, true, createPost],
  ['GET', /^\/api\/posts\/(\d+)$/, false, getPost],
  ['PATCH', /^\/api\/posts\/(\d+)$/, true, updatePost],
  ['DELETE', /^\/api\/posts\/(\d+)$/, true, deletePost],
  ['POST', /^\/api\/posts\/(\d+)\/like$/, true, toggleLike],
  ['PATCH', /^\/api\/posts\/(\d+)\/comments$/, true, setPostComments],
  ['GET', /^\/api\/posts\/(\d+)\/comments$/, false, listComments],
  ['POST', /^\/api\/posts\/(\d+)\/comments$/, true, addComment],
  ['POST', /^\/api\/comments\/(\d+)\/like$/, true, toggleCommentLike],
  ['DELETE', /^\/api\/comments\/(\d+)$/, true, deleteComment],
  ['POST', /^\/api\/songs$/, true, createSong],
  ['DELETE', /^\/api\/songs\/(\d+)$/, true, deleteSong],
  ['GET', /^\/api\/conversations$/, true, listConversations],
  ['POST', /^\/api\/conversations$/, true, openConversation],
  ['DELETE', /^\/api\/conversations\/(\d+)$/, true, deleteConversation],
  ['GET', /^\/api\/conversations\/(\d+)\/messages$/, true, listMessages],
  ['POST', /^\/api\/conversations\/(\d+)\/messages$/, true, sendMessage],
  ['POST', /^\/api\/conversations\/(\d+)\/read$/, true, markRead],
  ['POST', /^\/api\/messages\/delete$/, true, deleteMessages],
  ['PATCH', /^\/api\/messages\/(\d+)$/, true, editMessage],
  ['DELETE', /^\/api\/messages\/(\d+)$/, true, deleteMessage],
  ['GET', /^\/api\/friend-requests$/, true, listFriendRequests],
  ['GET', /^\/api\/notifications$/, true, listNotifications],
  ['POST', /^\/api\/notifications\/read$/, true, markNotificationsRead],
];

const PARAM_KEYS = {
  getProfile: ['username'],
  addFriend: ['username'],
  removeFriend: ['username'],
  listFriends: ['username'],
  muteUser: ['username'],
  unmuteUser: ['username'],
  getPost: ['id'],
  deletePost: ['id'],
  updatePost: ['id'],
  toggleLike: ['id'],
  setPostComments: ['id'],
  listComments: ['id'],
  addComment: ['id'],
  toggleCommentLike: ['id'],
  deleteComment: ['id'],
  deleteSong: ['id'],
  listMessages: ['id'],
  sendMessage: ['id'],
  markRead: ['id'],
  deleteConversation: ['id'],
  editMessage: ['id'],
  deleteMessage: ['id'],
};

/** Main API entry point. Returns true when the request was handled. */
export async function handleApi(req, res, url) {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) return false;

  const { user } = currentUser(req);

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
    const keys = PARAM_KEYS[handler.name] || [];
    const params = {};
    keys.forEach((key, i) => {
      params[key] = match[i + 1];
    });
    try {
      await handler(req, res, { user, params, url });
    } catch (error) {
      if (error instanceof HttpError) {
        json(res, error.status, { error: error.message });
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
