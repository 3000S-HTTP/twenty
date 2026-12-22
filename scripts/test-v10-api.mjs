/**
 * Isolated end-to-end verification of the .twenty 10.0.0 Node API.
 *
 * Copies only `server/` and `shared/` into a throwaway temp directory, boots a
 * fresh server on an ephemeral port against a brand-new SQLite database, and
 * exercises every Version 10 feature plus its privacy/authorization edges.
 * The working database and uploads directory are never touched.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { stationPosition, stationTotalDuration } from '../shared/station.js';
import { MAX_POST_VIDEO_BYTES } from '../shared/video.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = process.env.TEST_TARGET === 'cf' ? 'cf' : 'node';
const work = mkdtempSync(join(tmpdir(), 'twenty-v10-test-'));
const PORT = 39000 + Math.floor(Math.random() * 900);
const BASE = `http://127.0.0.1:${PORT}`;
const keep = process.env.KEEP_TEST_DIR === '1';

cpSync(join(ROOT, 'server'), join(work, 'server'), { recursive: true });
cpSync(join(ROOT, 'shared'), join(work, 'shared'), { recursive: true });
mkdirSync(join(work, 'public'), { recursive: true });
writeFileSync(join(work, 'public', 'index.html'), '<!doctype html><title>test</title>');
writeFileSync(join(work, 'package.json'), JSON.stringify({ private: true, type: 'module' }));

/* ------------------------------------------------------------------ */
/* Migration idempotency on a minimal pre-10 schema                    */
/* ------------------------------------------------------------------ */
{
  const migration = readFileSync(join(ROOT, 'migrations', '20261228_v10_features.sql'), 'utf8');
  const checkDb = new DatabaseSync(join(work, 'migration-check.db'));
  checkDb.exec('PRAGMA foreign_keys = ON;');
  checkDb.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
    CREATE TABLE posts (id INTEGER PRIMARY KEY, caption TEXT);
    CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER);
    INSERT INTO users (id, username) VALUES (1, 'legacy');
    INSERT INTO posts (id, caption) VALUES (1, 'legacy post');
    INSERT INTO sessions (token, user_id) VALUES ('legacy-token', 1);
  `);
  checkDb.exec(migration);
  checkDb.exec(migration);
  const tables = checkDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);
  for (const name of ['post_quotes', 'post_locations', 'user_presence_settings', 'user_id_cards', 'session_meta']) {
    assert.ok(tables.includes(name), `migration creates ${name}`);
  }
  assert.equal(checkDb.prepare('SELECT caption FROM posts WHERE id = 1').get().caption, 'legacy post');
  assert.equal(checkDb.prepare('SELECT username FROM users WHERE id = 1').get().username, 'legacy');
  assert.equal(checkDb.prepare('SELECT token FROM sessions WHERE user_id = 1').get().token, 'legacy-token');
  assert.equal(checkDb.prepare('PRAGMA foreign_key_check').all().length, 0);
  checkDb.close();
  console.log('ok  migration: additive, idempotent, existing rows preserved');
}

/* ------------------------------------------------------------------ */
/* 10.0.0.1 migration: Video Posts + Station tables                    */
/* ------------------------------------------------------------------ */
{
  const migration = readFileSync(join(ROOT, 'migrations', '20261229_video_station.sql'), 'utf8');
  const checkDb = new DatabaseSync(join(work, 'migration-video-check.db'));
  checkDb.exec('PRAGMA foreign_keys = ON;');
  checkDb.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
    CREATE TABLE posts (id INTEGER PRIMARY KEY, caption TEXT);
    INSERT INTO users (id, username) VALUES (1, 'legacy');
    INSERT INTO posts (id, caption) VALUES (1, 'legacy post');
  `);
  checkDb.exec(migration);
  checkDb.exec(migration);
  const tables = checkDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);
  for (const name of ['post_videos', 'station_settings', 'station_videos']) {
    assert.ok(tables.includes(name), `10.0.0.1 migration creates ${name}`);
  }
  const indexes = checkDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
    .all()
    .map((row) => row.name);
  for (const name of ['idx_post_videos_key', 'idx_station_videos_order']) {
    assert.ok(indexes.includes(name), `10.0.0.1 migration creates index ${name}`);
  }
  assert.equal(checkDb.prepare('SELECT caption FROM posts WHERE id = 1').get().caption, 'legacy post');
  assert.equal(checkDb.prepare('SELECT username FROM users WHERE id = 1').get().username, 'legacy');
  assert.equal(checkDb.prepare('PRAGMA foreign_key_check').all().length, 0);
  // A fresh schema.sql install carries the exact same tables and indexes.
  const fresh = new DatabaseSync(join(work, 'schema-video-check.db'));
  fresh.exec('PRAGMA foreign_keys = ON;');
  fresh.exec(readFileSync(join(ROOT, 'schema.sql'), 'utf8'));
  const freshTables = fresh
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);
  for (const name of ['post_videos', 'station_settings', 'station_videos']) {
    assert.ok(freshTables.includes(name), `schema.sql creates ${name}`);
  }
  fresh.close();
  checkDb.close();
  console.log('ok  migration 10.0.0.1: video + Station tables additive, idempotent, mirrored in schema.sql');
}

/* ------------------------------------------------------------------ */
/* Boot the isolated server or the Cloudflare handler shim             */
/* ------------------------------------------------------------------ */
let child = null;
let inspect = null;
let cfDispatch = null;

if (TARGET === 'node') {
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: work,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${serverLog}`)), 15000);
    child.stdout.on('data', (chunk) => {
      serverLog += chunk.toString();
      if (serverLog.includes('running')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => { serverLog += chunk.toString(); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited ${code}:\n${serverLog}`));
    });
  });
  let started = true;
  await ready.catch((error) => {
    console.error(error.message);
    started = false;
  });
  if (!started) process.exit(1);
  inspect = new DatabaseSync(join(work, 'data', 'pixelgram.db'));
} else {
  // Minimal D1 adapter over node:sqlite so the real Pages Function handler can
  // be exercised locally without wrangler or any remote resource.
  const db = new DatabaseSync(join(work, 'cf-test.db'));
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(readFileSync(join(ROOT, 'schema.sql'), 'utf8'));
  inspect = db;
  class D1Statement {
    constructor(sql, args = []) { this.sql = sql; this.args = args; }
    bind(...args) { return new D1Statement(this.sql, args); }
    async first() { return db.prepare(this.sql).get(...this.args) ?? null; }
    async all() { return { results: db.prepare(this.sql).all(...this.args) }; }
    async run() {
      const result = db.prepare(this.sql).run(...this.args);
      return { meta: { last_row_id: Number(result.lastInsertRowid), changes: Number(result.changes) } };
    }
  }
  const D1 = {
    prepare: (sql) => new D1Statement(sql),
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const statement of statements) out.push(await statement.run());
        db.exec('COMMIT');
        return out;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const handlerUrl = pathToFileURL(join(ROOT, 'functions', 'api', '[[path]].js')).href;
  const { onRequest } = await import(handlerUrl);
  const imgHandlerUrl = pathToFileURL(join(ROOT, 'functions', 'img', '[[path]].js')).href;
  const { onRequest: onImgRequest } = await import(imgHandlerUrl);
  cfDispatch = async (url, options) => {
    const request = new Request(url, options);
    const pathname = new URL(url).pathname;
    if (pathname.startsWith('/img/')) {
      const key = decodeURIComponent(pathname.slice('/img/'.length));
      return onImgRequest({ request, env: { DB: D1 }, params: { path: [key] } });
    }
    return onRequest({ request, env: { DB: D1 }, waitUntil() {} });
  };
}

/* ------------------------------------------------------------------ */
/* Tiny HTTP client with an isolated cookie jar                        */
/* ------------------------------------------------------------------ */
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

class Client {
  constructor(ua = DEFAULT_UA) {
    this.ua = ua;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
  }

  async call(method, path, body, extraHeaders = {}) {
    const headers = { 'user-agent': this.ua, ...extraHeaders };
    if (this.cookies.size) headers.cookie = this.cookieHeader();
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const url = `${BASE}${path}`;
    const response = cfDispatch
      ? await cfDispatch(url, { method, headers, body: payload })
      : await fetch(url, { method, headers, body: payload });
    const setCookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [];
    for (const raw of setCookies) {
      const [pair, ...attrs] = raw.split(';');
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      const expired = attrs.some((attr) => /^max-age=0$/i.test(attr.trim()));
      if (expired || !value) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    let data = null;
    const text = await response.text();
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: response.status, data };
  }

  /** Send a request and return the raw Response (for binary media, ranges and
   *  zip downloads that the JSON helper above would destroy). */
  async raw(method, path, body, extraHeaders = {}) {
    const headers = { 'user-agent': this.ua, ...extraHeaders };
    if (this.cookies.size) headers.cookie = this.cookieHeader();
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const url = `${BASE}${path}`;
    return cfDispatch
      ? cfDispatch(url, { method, headers, body: payload })
      : fetch(url, { method, headers, body: payload });
  }
}

let passed = 0;
const check = (condition, message) => {
  assert.ok(condition, message);
  passed += 1;
};

const fionaUA = 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0';
const edgeUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';

const signup = async (client, username) => {
  const res = await client.call('POST', '/api/auth/signup', {
    username,
    email: `${username}@test.local`,
    password: 'correct-horse-battery',
    displayName: username.toUpperCase(),
  });
  assert.equal(res.status, 201, `signup ${username}: ${JSON.stringify(res.data)}`);
  return res.data.user;
};

/* Real tiny media fixtures for Video Posts and Station tests. */
const POSTER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const FIXTURES = join(ROOT, 'scripts', 'fixtures', 'video');
const fixture = (name) => readFileSync(join(FIXTURES, name));
const bytesEqual = (actual, expected) => {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && a.equals(b);
};

/** Build a multipart Video Post request. `video` is raw bytes (or null). */
const videoForm = ({
  video, filename = 'clip.mp4', type = 'video/mp4', caption = 'Video post', poster = true, fields = {},
} = {}) => {
  const form = new FormData();
  form.append('caption', caption);
  if (poster) form.append('image', new Blob([POSTER_PNG], { type: 'image/png' }), 'poster.png');
  if (video !== undefined && video !== null) {
    form.append('video', new Blob([video], { type }), filename);
  }
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
  return form;
};

/** Append a valid top-level `free` box so the MP4 exceeds one D1 part. */
const paddedMp4 = (base, totalBytes) => {
  const pad = totalBytes - base.length;
  const box = Buffer.alloc(pad);
  box.writeUInt32BE(pad, 0);
  box.write('free', 4, 'ascii');
  return Buffer.concat([base, box]);
};

/** Fetch binary content (or a range of it) without JSON parsing. */
const serve = async (client, url, headers = {}, method = 'GET') => {
  const res = await client.raw(method, url, undefined, headers);
  const body = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, body };
};

try {
  const alice = new Client();
  const bob = new Client();
  const a = await signup(alice, 'v10alice');
  const b = await signup(bob, 'v10bob');
  check(a.username === 'v10alice' && b.username === 'v10bob', 'signup creates isolated accounts');

  /* --------------------- Custom status removed --------------------- */
  {
    const anon = new Client();
    const unauth = await anon.call('GET', '/api/me/status');
    check(unauth.status === 401 || unauth.status === 404, 'removed status endpoint is not exposed');
    const put = await alice.call('PUT', '/api/me/status', { text: 'Hi' });
    const del = await alice.call('DELETE', '/api/me/status');
    check(put.status === 404 && del.status === 404, 'status create/delete endpoints are gone');
    const meRes = await alice.call('GET', '/api/auth/me');
    const profileRes = await bob.call('GET', '/api/users/v10alice');
    check(!('status' in meRes.data) && !('status' in meRes.data.user), 'auth/me no longer returns custom status');
    check(!('status' in profileRes.data.user), 'profiles no longer return custom status');
  }
  console.log('ok  custom status: endpoints and profile fields removed');

  /* ----------------------- Online presence ------------------------- */
  {
    const bobView = await bob.call('GET', '/api/users/v10alice');
    check(bobView.data.user.presence.online === true, 'recently active account is shown online');
    check(typeof bobView.data.user.presence.lastActiveAt === 'number', 'last active is exposed when allowed');

    const off = await alice.call('PUT', '/api/me/presence', { showOnline: false });
    check(off.status === 200 && off.data.presence.showOnline === false, 'show online can be switched off');
    const hiddenOnline = await bob.call('GET', '/api/users/v10alice');
    check(hiddenOnline.data.user.presence.online === null, 'hidden online status is null, not spoofable');
    check(typeof hiddenOnline.data.user.presence.lastActiveAt === 'number', 'last active stays independent of online toggle');

    await alice.call('PUT', '/api/me/presence', { showLastActive: false });
    const hiddenBoth = await bob.call('GET', '/api/users/v10alice');
    check(hiddenBoth.data.user.presence.online === null && hiddenBoth.data.user.presence.lastActiveAt === null, 'both presence signals hidden independently');

    // Privacy toggles can also travel through the existing privacy endpoint.
    const viaPrivacy = await alice.call('PATCH', '/api/me/privacy', { showOnline: true, showLastActive: true });
    check(viaPrivacy.status === 200 && viaPrivacy.data.presence.showOnline === true && viaPrivacy.data.presence.showLastActive === true, 'privacy endpoint accepts presence controls');

    const conv = await bob.call('POST', '/api/conversations', { username: 'v10alice' });
    check(conv.status === 200 && conv.data.conversation.other.presence.online === true, 'conversation header includes visible presence');
    await alice.call('PUT', '/api/me/presence', { showOnline: false });
    const convHidden = await bob.call('POST', '/api/conversations', { username: 'v10alice' });
    check(convHidden.data.conversation.other.presence.online === null, 'conversation header respects hidden online status');
    const listHidden = await bob.call('GET', '/api/conversations');
    const listed = listHidden.data.conversations.find((item) => item.other.username === 'v10alice');
    check(listed && listed.other.presence.online === null, 'conversation list respects hidden online status');

    await alice.call('PUT', '/api/me/presence', { showOnline: true, showLastActive: true });
    await bob.call('POST', '/api/users/v10alice/mute');
    const mutedProfile = await bob.call('GET', '/api/users/v10alice');
    check(mutedProfile.data.user.presence.online === null && mutedProfile.data.user.presence.lastActiveAt === null, 'mute hides presence on profiles');
    const mutedList = await bob.call('GET', '/api/conversations');
    const mutedConv = mutedList.data.conversations.find((item) => item.other.username === 'v10alice');
    check(mutedConv.other.presence.online === null, 'mute hides presence in conversation lists');
    await bob.call('DELETE', '/api/users/v10alice/mute');
    const unmuted = await bob.call('GET', '/api/users/v10alice');
    check(unmuted.data.user.presence.online === true, 'presence returns after unmute');
  }
  console.log('ok  online status privacy: independent toggles, profiles, conversations, mutes');

  /* ------------------------ Digital ID card ------------------------ */
  {
    const anon = new Client();
    const cardRes = await anon.call('GET', '/api/users/v10alice/id-card');
    check(cardRes.status === 200, 'public ID card is readable');
    const card = cardRes.data.idCard;
    check(/^tw_[a-z0-9]+$/.test(card.publicId), 'public identifier is opaque and stable-shaped');
    check(card.username === 'v10alice' && card.displayName === 'V10ALICE', 'ID card shows public profile identity');
    check(Number.isFinite(card.createdAt) && card.createdAt > 0, 'ID card shows creation date');
    check(card.brand === '.twenty' && card.profilePath === '/#/u/v10alice', 'ID card carries .twenty branding and profile path');
    check(card.editable === false, 'public viewer cannot edit the ID card');
    check(!('id' in card) && !('email' in card) && !('userId' in card), 'ID card exposes no internal ids or email');
    const raw = JSON.stringify(cardRes.data);
    check(!raw.includes('@test.local') && !raw.includes('password') && !raw.includes('"userId"'), 'ID card payload contains no private data');
    const again = await alice.call('GET', '/api/me/id-card');
    check(again.data.idCard.publicId === card.publicId && again.data.idCard.editable === true, 'public identifier is stable; owner can edit');
    const profile = await anon.call('GET', '/api/users/v10alice');
    check(profile.data.user.idCard.publicId === card.publicId, 'profile embeds the same public ID card identifier');

    const longTag = '  Line one\t\n' + 'Tagline '.repeat(30);
    const updated = await alice.call('PATCH', '/api/me/id-card', { tagline: longTag });
    check(updated.status === 200, 'owner can update tagline');
    check([...updated.data.idCard.tagline].length <= 80, 'tagline is bounded to 80 characters');
    check(!updated.data.idCard.tagline.includes('\n') && !updated.data.idCard.tagline.includes('\t'), 'tagline whitespace is sanitized');
    const forged = await bob.call('PATCH', '/api/me/id-card', { tagline: 'not bob', publicId: 'tw_hacked' });
    check(forged.status === 200 && forged.data.idCard.publicId !== 'tw_hacked', 'client cannot overwrite the public identifier');
    const bobCard = await bob.call('GET', '/api/me/id-card');
    check(bobCard.data.idCard.tagline === 'not bob', 'updates only apply to own card');
    const wrongRoute = await bob.call('PATCH', '/api/users/v10alice/id-card', { tagline: 'x' });
    check(wrongRoute.status === 404, 'no route lets one user edit another user ID card');
    const missing = await anon.call('GET', '/api/users/v10nobody/id-card');
    check(missing.status === 404, 'ID card respects profile visibility (missing profile)');
  }
  console.log('ok  digital ID card: stable public id, tagline limits, auth, privacy, branding');

  /* --------------------------- Quote posts -------------------------- */
  let originalId = null;
  let quotePostId = null;
  {
    const orig = await alice.call('POST', '/api/posts', { caption: 'Original v10 quote target' });
    check(orig.status === 201, 'original note created');
    originalId = orig.data.post.id;

    const quoted = await bob.call('POST', '/api/posts', { caption: 'Look at this', quotedPostId: originalId });
    check(quoted.status === 201, 'quote post can be created');
    quotePostId = quoted.data.post.id;
    check(quoted.data.post.quote && quoted.data.post.quote.available === true, 'quote post exposes the original');
    check(quoted.data.post.quote.post.id === originalId && quoted.data.post.quote.post.author.username === 'v10alice', 'quote card carries attribution and link target');
    check(!('quote' in quoted.data.post.quote.post), 'quoted snapshot does not nest quotes recursively');

    const quoteOnly = await bob.call('POST', '/api/posts', { quotedPostId: originalId });
    check(quoteOnly.status === 201, 'quote-only post is allowed without extra caption');
    const quoteOnlyId = quoteOnly.data.post.id;

    const missingQuote = await bob.call('POST', '/api/posts', { caption: 'x', quotedPostId: 999999 });
    check(missingQuote.status === 404, 'quoting a missing post is refused');
    const badQuote = await bob.call('POST', '/api/posts', { caption: 'x', quotedPostId: 'abc' });
    check(badQuote.status === 400, 'invalid quote id is refused');

    const selfQuote = await bob.call('PATCH', `/api/posts/${quotePostId}`, { quotedPostId: quotePostId });
    check(selfQuote.status === 400, 'a post cannot quote itself on edit');
    const clearedEmpty = await bob.call('PATCH', `/api/posts/${quoteOnlyId}`, { quotedPostId: null });
    check(clearedEmpty.status === 400, 'clearing a quote with no other content is refused');
    const withCaption = await bob.call('PATCH', `/api/posts/${quotePostId}`, { caption: 'Edited quote note', quotedPostId: originalId });
    check(withCaption.status === 200 && withCaption.data.post.quote.available === true, 'quote post can be edited while keeping its quote');
    const removedQuote = await bob.call('PATCH', `/api/posts/${quotePostId}`, { quotedPostId: null });
    check(removedQuote.status === 200 && removedQuote.data.post.quote === null && removedQuote.data.post.caption === 'Edited quote note', 'quote can be removed on edit');

    const feed = await bob.call('GET', '/api/posts');
    const feedQuote = feed.data.posts.find((post) => post.id === quoteOnlyId);
    check(feedQuote && feedQuote.quote.available === true, 'feed includes quote posts');

    // Blocking (mute) either way prevents quoting.
    const orig2 = await alice.call('POST', '/api/posts', { caption: 'Second original' });
    await bob.call('POST', '/api/users/v10alice/mute');
    const mutedQuote = await bob.call('POST', '/api/posts', { caption: 'blocked', quotedPostId: orig2.data.post.id });
    check(mutedQuote.status === 404, 'muted author post cannot be quoted');
    await bob.call('DELETE', '/api/users/v10alice/mute');

    // Deleting the original keeps the quote post and marks its card unavailable.
    const del = await alice.call('DELETE', `/api/posts/${originalId}`);
    check(del.status === 200, 'original post can be deleted');
    const afterDelete = await bob.call('GET', `/api/posts/${quoteOnlyId}`);
    check(afterDelete.status === 200 && afterDelete.data.post.quote.available === false, 'quote card becomes unavailable after original deletion');
    check(afterDelete.data.post.quote.postId === originalId, 'unavailable quote still references original id for placeholder');
    const delQuote = await bob.call('DELETE', `/api/posts/${quoteOnlyId}`);
    check(delQuote.status === 200, 'quote post can still be deleted after original deletion');
    await bob.call('DELETE', `/api/posts/${quotePostId}`);
  }
  console.log('ok  quote posts: create/edit/remove, quote-only, mute block, unavailable original, delete');

  /* ------------------------ Post location tags ---------------------- */
  {
    const anon = new Client();
    const noAuth = await anon.call('GET', '/api/locations/search?q=Tehran');
    check(noAuth.status === 401, 'location search requires authentication');
    const short = await alice.call('GET', '/api/locations/search?q=T');
    check(short.status === 200 && short.data.results.length === 0, 'short location query returns no results');
    const search = await alice.call('GET', '/api/locations/search?q=Tehran');
    check(search.status === 200 && Array.isArray(search.data.results), 'location search responds safely even offline');
    for (const item of search.data.results) {
      check(!('latitude' in item) && !('longitude' in item), 'location search drops raw coordinates');
    }

    const placed = await alice.call('POST', '/api/posts', {
      caption: 'Tehran afternoon',
      location: { label: '  Tehran  ', detail: 'Tehran Province,\tIran' },
    });
    check(placed.status === 201, 'post with location can be created');
    const postId = placed.data.post.id;
    check(placed.data.post.location.label === 'Tehran' && placed.data.post.location.detail === 'Tehran Province, Iran', 'location label and detail are sanitized');
    check(!('lat' in placed.data.post.location) && !('lng' in placed.data.post.location), 'stored location exposes no coordinates');
    const fetched = await anon.call('GET', `/api/posts/${postId}`);
    check(fetched.data.post.location.label === 'Tehran', 'location is returned on post reads');

    const coords = await alice.call('POST', '/api/posts', {
      caption: 'Raw gps',
      location: { label: '35.7219, 51.3347' },
    });
    check(coords.status === 400, 'coordinate-only location is rejected');
    const extra = await alice.call('POST', '/api/posts', {
      caption: 'Extra fields',
      location: { label: 'Cafe', detail: 'Valiasr', lat: 35.7, lng: 51.3, gps: 'secret' },
    });
    check(extra.status === 201, 'location with extra client fields still saves');
    check(!('lat' in extra.data.post.location) && !('gps' in extra.data.post.location), 'extra coordinate fields are never stored or returned');

    const edited = await alice.call('PATCH', `/api/posts/${postId}`, {
      location: { label: 'Karaj', detail: 'Alborz' },
    });
    check(edited.status === 200 && edited.data.post.location.label === 'Karaj', 'location can be changed on edit');
    const removed = await alice.call('PATCH', `/api/posts/${postId}`, { location: null });
    check(removed.status === 200 && removed.data.post.location === null, 'location can be removed on edit');

    // Existing posts without location rows remain unchanged (location null).
    const plain = await alice.call('POST', '/api/posts', { caption: 'No location plain note' });
    check(plain.data.post.location === null, 'posts without location omit it cleanly');
    const legacy = anon.call('GET', '/api/posts');
    check((await legacy).data.posts.some((post) => post.location === null), 'existing-style posts remain readable without location');
  }
  console.log('ok  post location tags: search, manual entry, sanitize, reject coordinates, edit/remove');

  /* ------------------ Login activity and sessions ------------------- */
  {
    const firstList = await alice.call('GET', '/api/me/sessions');
    check(firstList.status === 200, 'session list requires auth and works for owner');
    const firstSessions = firstList.data.sessions;
    check(firstSessions.length === 1 && firstSessions[0].current === true, 'current session is flagged');
    check(firstSessions[0].browser === 'Chrome' && firstSessions[0].os === 'Windows', 'browser and OS parsed from user agent');
    check(firstSessions[0].deviceLabel === 'Chrome on Windows' && firstSessions[0].status === 'active', 'session has device label and active status');
    check(/^[a-f0-9]{24}$/.test(firstSessions[0].id), 'session id is a one-way public hash');
    const sessionRaw = JSON.stringify(firstSessions);
    check(!sessionRaw.includes('token') || !sessionRaw.includes(alice.cookies.get('pg_session')), 'session list never exposes the raw token');
    check(!('token' in firstSessions[0]) && !('ip' in firstSessions[0]), 'session rows omit tokens and IPs');

    const device2 = new Client(fionaUA);
    const login2 = await device2.call('POST', '/api/auth/login', {
      identifier: 'v10alice',
      password: 'correct-horse-battery',
    });
    check(login2.status === 200, 'second device signs in');
    const device2List = await device2.call('GET', '/api/me/sessions');
    const device2SessionId = device2List.data.sessions.find((item) => item.current).id;
    const notes = await alice.call('GET', '/api/notifications');
    const alerts = notes.data.notifications.filter((item) => item.type === 'login_alert');
    check(alerts.length === 1, 'unfamiliar login creates exactly one alert');
    check(alerts[0].body.includes('Firefox on Linux'), 'login alert names the parsed device');
    check(alerts[0].actor.username === 'v10alice', 'self-addressed alert renders safely');

    // Same browser/OS again (new device cookie) is familiar, so no new alert.
    const device3 = new Client(fionaUA);
    await device3.call('POST', '/api/auth/login', { identifier: 'v10alice', password: 'correct-horse-battery' });
    const notesAgain = await alice.call('GET', '/api/notifications');
    check(notesAgain.data.notifications.filter((item) => item.type === 'login_alert').length === 1, 'familiar browser/OS does not alert again');

    // A known device cookie never alerts even with a new browser string.
    const device4 = new Client(edgeUA);
    device4.cookies.set('pg_device', alice.cookies.get('pg_device'));
    await device4.call('POST', '/api/auth/login', { identifier: 'v10alice', password: 'correct-horse-battery' });
    check(inspect.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = 'login_alert'").get(a.id).n === 1, 'known device cookie suppresses alert');

    const list = await alice.call('GET', '/api/me/sessions');
    const sessions = list.data.sessions;
    check(sessions.length >= 4, 'all active sessions are listed');
    check(sessions.filter((item) => item.current).length === 1, 'exactly one current session');
    const otherFirefox = sessions.find((item) => !item.current && item.deviceLabel === 'Firefox on Linux');
    check(!!otherFirefox && otherFirefox.lastActiveAt > 0, 'last activity timestamp is reported');
    const lookalike = await bob.call('GET', '/api/me/sessions');
    check(lookalike.data.sessions.every((item) => !sessions.some((own) => own.id === item.id)), 'session ids are scoped per user');

    const currentId = sessions.find((item) => item.current).id;
    const killCurrent = await alice.call('DELETE', `/api/me/sessions/${currentId}`);
    check(killCurrent.status === 400, 'current session cannot be revoked through the session manager');
    const unknown = await alice.call('DELETE', '/api/me/sessions/aaaaaaaaaaaaaaaaaaaaaaaa');
    check(unknown.status === 404, 'unknown session id returns not found');
    const badId = await alice.call('DELETE', '/api/me/sessions/not-a-valid-id!');
    check(badId.status === 404, 'malformed session id is rejected');
    const bobKill = await bob.call('DELETE', `/api/me/sessions/${otherFirefox.id}`);
    check(bobKill.status === 404, 'another user cannot revoke a session by id');

    const victim = device2.cookies.get('pg_session');
    const revoke = await alice.call('DELETE', `/api/me/sessions/${device2SessionId}`);
    check(revoke.status === 200 && revoke.data.revokedCount === 1, 'individual session can be revoked');
    const victimMe = await device2.call('GET', '/api/auth/me');
    check(victimMe.status === 200 && victimMe.data.user === null, 'revoked session is invalidated immediately');
    check(!inspect.prepare('SELECT 1 AS x FROM sessions WHERE token = ?').get(victim)
      && !inspect.prepare('SELECT 1 AS x FROM session_meta WHERE session_token = ?').get(victim), 'revoked session row and metadata are deleted');

    const others = await alice.call('DELETE', '/api/me/sessions/revoke-others');
    check(others.status === 200 && others.data.revokedCount >= 2, 'all other sessions can be revoked');
    const device3Me = await device3.call('GET', '/api/auth/me');
    const device4Me = await device4.call('GET', '/api/auth/me');
    check(device3Me.data.user === null && device4Me.data.user === null, 'revoke-others invalidates every other session');
    const aliceStill = await alice.call('GET', '/api/auth/me');
    check(aliceStill.data.user && aliceStill.data.user.username === 'v10alice', 'revoke-others keeps the current session');
    const after = await alice.call('GET', '/api/me/sessions');
    check(after.data.sessions.length === 1 && after.data.sessions[0].current === true, 'only current session remains listed');

    // Alias route and logout cleanup.
    const device5 = new Client(edgeUA);
    await device5.call('POST', '/api/auth/login', { identifier: 'v10alice', password: 'correct-horse-battery' });
    const aliasRevoke = await alice.call('DELETE', '/api/me/sessions');
    check(aliasRevoke.status === 200 && aliasRevoke.data.revokedCount === 1, 'DELETE /api/me/sessions aliases revoke-others');
    const logout = await alice.call('POST', '/api/auth/logout');
    check(logout.status === 200, 'logout still works');
    const afterLogout = await alice.call('GET', '/api/auth/me');
    check(afterLogout.data.user === null, 'logged out session no longer authenticates');
  }
  console.log('ok  login activity: parsed device, alerts, list, revoke one/all, real invalidation');

  /* ------------------- Station timing math (pure) ------------------- */
  {
    const t0 = 1_700_000_000_000;
    let pos = stationPosition({ serverTime: t0, startedAt: t0, durations: [10, 20, 5] });
    check(pos.index === 0 && pos.offset === 0 && pos.position === 0 && pos.totalDuration === 35, 'station math: start of loop is video 0 at offset 0');
    pos = stationPosition({ serverTime: t0 + 12_000, startedAt: t0, durations: [10, 20, 5] });
    check(pos.index === 1 && Math.abs(pos.offset - 2) < 1e-9 && pos.position === 12, 'station math: 12s lands in the second video at 2s');
    pos = stationPosition({ serverTime: t0 + 34_500, startedAt: t0, durations: [10, 20, 5] });
    check(pos.index === 2 && Math.abs(pos.offset - 4.5) < 1e-9, 'station math: 34.5s lands in the third video at 4.5s');
    pos = stationPosition({ serverTime: t0 + 36_000, startedAt: t0, durations: [10, 20, 5] });
    check(pos.index === 0 && Math.abs(pos.offset - 1) < 1e-9 && Math.abs(pos.position - 1) < 1e-9, 'station math: loop wraps around after totalDuration');
    pos = stationPosition({ serverTime: t0 + 35_000, startedAt: t0, durations: [10, 20, 5] });
    check(pos.index === 0 && Math.abs(pos.offset) < 1e-9, 'station math: exact loop boundary wraps to the first video');
    pos = stationPosition({ serverTime: t0 + 10_000, startedAt: t0, durations: [10, 20, 5] });
    check(pos.index === 1 && pos.offset === 0, 'station math: exact video boundary advances to the next video');
    pos = stationPosition({ serverTime: t0 - 5_000, startedAt: t0, durations: [10, 20, 5] });
    check(pos.index === 0 && pos.offset === 0 && pos.elapsedMs === 0, 'station math: clock before startedAt clamps to the beginning');
    pos = stationPosition({ serverTime: t0 + 10_500, startedAt: t0, durations: [7.5] });
    check(pos.index === 0 && Math.abs(pos.offset - 3) < 1e-9 && pos.totalDuration === 7.5, 'station math: a single video loops on its own duration');
    pos = stationPosition({ serverTime: t0, startedAt: t0, durations: [] });
    check(pos.index === -1 && pos.totalDuration === 0 && pos.position === 0 && pos.offset === 0, 'station math: empty list has index -1');
    pos = stationPosition({ serverTime: t0 + 5_000, startedAt: null, durations: [10, 5] });
    check(pos.index === 0 && pos.offset === 0 && pos.totalDuration === 15, 'station math: missing startedAt falls back to the beginning');
    pos = stationPosition({ serverTime: t0 + 2_000, startedAt: t0, durations: [0, 5, 10] });
    check(pos.index === 1 && Math.abs(pos.offset - 2) < 1e-9, 'station math: zero-duration entries are skipped');
    check(stationTotalDuration([1, '2', null, -4, 3.5]) === 6.5, 'station math: totalDuration ignores invalid values');
  }
  console.log('ok  station math: loop position, boundaries, single video, empty and invalid inputs');

  /* ---------------------- Video Posts (10.0.0.1) -------------------- */
  const creator = new Client();
  let creatorUser = null;
  let vidMp4 = null;
  let vidWebm = null;
  let vidMute = null;
  let vidLive = null;
  let stationStartedAt = null;
  {
    creatorUser = await signup(creator, 'v10creator');
    // The Node dev server seeds a demo creator (Saber); make v10creator the
    // single creator for this isolated run so both backends test identically.
    inspect.prepare('UPDATE users SET is_creator = 0 WHERE is_creator = 1 AND id <> ?').run(creatorUser.id);
    inspect.prepare('UPDATE users SET is_creator = 1 WHERE id = ?').run(creatorUser.id);
    const viewer2 = new Client();
    const v2 = await signup(viewer2, 'v10viewer');
    check(v2.username === 'v10viewer' && creatorUser.username === 'v10creator', 'creator and second viewer accounts created');

    const mp4Bytes = fixture('h264-aac.mp4');
    const webmBytes = fixture('vp9-opus.webm');
    const muteBytes = fixture('h264-only.mp4');
    const liveBytes = fixture('live-noduration.webm');

    /* -- Auth and creator flag are enforced before any bytes are stored -- */
    const guestPost = await new Client().call('POST', '/api/posts', videoForm({ video: mp4Bytes, caption: 'guest' }));
    check(guestPost.status === 401, 'guest cannot create a video post');
    const bobPost = await bob.call('POST', '/api/posts', videoForm({ video: mp4Bytes, caption: 'not creator' }));
    check(bobPost.status === 403 && bobPost.data.error === 'Only the creator can post videos.', 'non-creator video upload is refused with 403');
    const viewerPost = await viewer2.call('POST', '/api/posts', videoForm({ video: mp4Bytes, caption: 'also not creator' }));
    check(viewerPost.status === 403, 'every non-creator account is refused video uploads');
    check(inspect.prepare('SELECT COUNT(*) AS n FROM post_videos').get().n === 0, 'refused video uploads store no video rows');

    /* -- Container, codec, size and shape validation with clear messages -- */
    const reject = async (label, form, status, message) => {
      const res = await creator.call('POST', '/api/posts', form);
      check(
        res.status === status && res.data && res.data.error === message,
        `video rejection: ${label} (got ${res.status} ${JSON.stringify(res.data)})`,
      );
    };
    await reject('MOV container renamed .mp4', videoForm({ video: fixture('h264-aac.mov'), filename: 'clip.mp4' }), 400,
      'MOV videos are not supported. Please upload an MP4 (H.264/AAC) or WEBM video.');
    await reject('MOV filename', videoForm({ video: fixture('h264-aac.mov'), filename: 'clip.mov', type: 'video/quicktime' }), 400,
      'MOV videos are not supported. Please upload an MP4 (H.264/AAC) or WEBM video.');
    await reject('Matroska container', videoForm({ video: fixture('vp9-opus.mkv'), filename: 'clip.mkv', type: 'video/x-matroska' }), 400,
      'Matroska (.mkv) is not supported. Please upload an MP4 (H.264/AAC) or WEBM video.');
    await reject('AVI container', videoForm({ video: fixture('h264-aac.avi'), filename: 'clip.avi', type: 'video/x-msvideo' }), 400,
      'Please upload an MP4 (H.264/AAC) or WEBM video.');
    await reject('HEVC video codec', videoForm({ video: fixture('hevc.mp4'), filename: 'hevc.mp4' }), 400,
      'Unsupported video codec. Please use H.264 in MP4 or VP8/VP9 in WEBM.');
    await reject('AV1 video codec', videoForm({ video: fixture('av1.mp4'), filename: 'av1.mp4' }), 400,
      'Unsupported video codec. Please use H.264 in MP4 or VP8/VP9 in WEBM.');
    await reject('MPEG-4 Part 2 video codec', videoForm({ video: fixture('mpeg4.mp4'), filename: 'mpeg4.mp4' }), 400,
      'Unsupported video codec. Please use H.264 in MP4 or VP8/VP9 in WEBM.');
    await reject('MP3 audio inside MP4', videoForm({ video: fixture('h264-mp3.mp4'), filename: 'mp3.mp4' }), 400,
      'Unsupported audio codec. Please use AAC in MP4 or Opus/Vorbis in WEBM.');
    await reject('random bytes', videoForm({ video: Buffer.from('this is definitely not a video container at all'), filename: 'junk.mp4' }), 400,
      'Please upload an MP4 (H.264/AAC) or WEBM video.');
    await reject('empty video file', videoForm({ video: Buffer.alloc(0), filename: 'empty.mp4' }), 400,
      'Please choose a video file.');
    await reject('missing poster image', videoForm({ video: mp4Bytes, poster: false }), 400,
      'A video post needs one poster image.');
    await reject('video with a music clip', videoForm({
      video: mp4Bytes,
      fields: { musicPresent: 'true', musicTitle: 'Clip', musicArtist: 'Tester' },
    }), 400, 'Video posts cannot include a music clip.');
    const twoVideos = videoForm({ video: mp4Bytes });
    twoVideos.append('video', new Blob([muteBytes], { type: 'video/mp4' }), 'second.mp4');
    await reject('two videos in one post', twoVideos, 400, 'A post can hold only one video.');
    await reject('video over 15 MB', videoForm({ video: Buffer.alloc(MAX_POST_VIDEO_BYTES + 1), filename: 'big.mp4' }), 413,
      'That video is too large. Please choose a file under 15 MB.');
    await reject('WebM without any duration', videoForm({ video: liveBytes, filename: 'live.webm', type: 'video/webm' }), 400,
      'Could not read the video duration. Please try another file.');
    check(inspect.prepare('SELECT COUNT(*) AS n FROM post_videos').get().n === 0, 'all rejected video uploads leave no post_videos rows');

    /* -- Accepted containers and codecs -- */
    const createdMp4 = await creator.call('POST', '/api/posts', videoForm({
      video: mp4Bytes, filename: 'clip.mp4', caption: 'Creator MP4 video',
    }));
    check(createdMp4.status === 201, `creator can upload H.264/AAC MP4 (got ${createdMp4.status} ${JSON.stringify(createdMp4.data)})`);
    const postMp4 = createdMp4.data.post;
    check(postMp4.video && postMp4.video.mime === 'video/mp4' && postMp4.video.size === mp4Bytes.length, 'MP4 video metadata is stored');
    check(postMp4.video.url.startsWith('/img/') && postMp4.video.poster.startsWith('/img/'), 'video and poster are served from /img');
    check(Math.abs(postMp4.video.duration - 2) < 0.01 && postMp4.video.width === 160 && postMp4.video.height === 120, 'MP4 duration and dimensions come from the container');
    check(postMp4.image === postMp4.video.poster && postMp4.media.length === 1, 'posts.image stays the poster frame');
    const storedMp4 = inspect.prepare('SELECT * FROM post_videos WHERE post_id = ?').get(postMp4.id);
    check(!!storedMp4 && storedMp4.mime === 'video/mp4' && Number(storedMp4.size) === mp4Bytes.length && Math.abs(Number(storedMp4.duration) - 2) < 0.01, 'post_videos row stores key, mime, size and duration');
    vidMp4 = { id: postMp4.id, url: postMp4.video.url, poster: postMp4.image, bytes: mp4Bytes, mime: 'video/mp4' };

    const createdWebm = await creator.call('POST', '/api/posts', videoForm({
      video: webmBytes, filename: 'clip.webm', type: 'video/webm', caption: 'Creator WEBM video',
    }));
    check(createdWebm.status === 201, `creator can upload VP9/Opus WEBM (got ${createdWebm.status} ${JSON.stringify(createdWebm.data)})`);
    const postWebm = createdWebm.data.post;
    check(postWebm.video && postWebm.video.mime === 'video/webm' && postWebm.video.size === webmBytes.length, 'WEBM video metadata is stored');
    check(Math.abs(postWebm.video.duration - 2.008) < 0.01, 'WEBM duration comes from the container');
    vidWebm = { id: postWebm.id, url: postWebm.video.url, poster: postWebm.image, bytes: webmBytes, mime: 'video/webm' };

    const createdMute = await creator.call('POST', '/api/posts', videoForm({
      video: muteBytes, filename: 'silent.mp4', caption: 'Silent H.264 video',
    }));
    check(createdMute.status === 201 && createdMute.data.post.video.mime === 'video/mp4', 'H.264 MP4 without an audio track is accepted');
    vidMute = { id: createdMute.data.post.id, url: createdMute.data.post.video.url, bytes: muteBytes, mime: 'video/mp4' };

    const createdLive = await creator.call('POST', '/api/posts', videoForm({
      video: liveBytes, filename: 'live.webm', type: 'video/webm', caption: 'MediaRecorder WEBM',
      fields: { videoDuration: '1.5' },
    }));
    check(createdLive.status === 201 && Math.abs(createdLive.data.post.video.duration - 1.5) < 0.001, 'WebM without container duration uses the browser-reported duration');
    vidLive = { id: createdLive.data.post.id, url: createdLive.data.post.video.url, bytes: liveBytes, mime: 'video/webm' };

    /* -- Video payload appears in feed, single post and profile -- */
    const feedRes = await bob.call('GET', '/api/posts');
    const feedVideo = feedRes.data.posts.find((post) => post.id === vidMp4.id);
    check(!!feedVideo && feedVideo.video && feedVideo.video.url === vidMp4.url, 'feed includes the video payload');
    const singleRes = await bob.call('GET', `/api/posts/${vidWebm.id}`);
    check(singleRes.status === 200 && singleRes.data.post.video.mime === 'video/webm', 'single post page includes the video payload');
    const profileRes = await bob.call('GET', '/api/users/v10creator');
    const profilePost = (profileRes.data.posts || []).find((post) => post.id === vidMp4.id);
    check(!!profilePost && !!profilePost.video, 'profile posts include the video payload');

    /* -- Media serving: full bytes, content types, HEAD, Range -- */
    const fullMp4 = await serve(bob, vidMp4.url);
    check(fullMp4.status === 200 && bytesEqual(fullMp4.body, mp4Bytes), 'full video GET returns the exact uploaded bytes');
    check((fullMp4.headers.get('content-type') || '').startsWith('video/mp4'), 'MP4 is served as video/mp4');
    check(fullMp4.headers.get('accept-ranges') === 'bytes' && (fullMp4.headers.get('cache-control') || '').includes('immutable'), 'video responses advertise byte ranges and immutable caching');
    check(fullMp4.headers.get('x-content-type-options') === 'nosniff', 'video responses carry nosniff');
    const fullWebm = await serve(bob, vidWebm.url);
    check(fullWebm.status === 200 && bytesEqual(fullWebm.body, webmBytes), 'full WEBM GET returns the exact uploaded bytes');
    check((fullWebm.headers.get('content-type') || '').startsWith('video/webm'), 'WEBM is served as video/webm');

    const total = mp4Bytes.length;
    const first100 = await serve(bob, vidMp4.url, { range: 'bytes=0-99' });
    check(first100.status === 206 && bytesEqual(first100.body, mp4Bytes.subarray(0, 100)), 'Range bytes=0-99 returns 206 with the first 100 bytes');
    check(first100.headers.get('content-range') === `bytes 0-99/${total}` && first100.headers.get('content-length') === '100', 'partial response has correct Content-Range and Content-Length');
    const openEnded = await serve(bob, vidMp4.url, { range: 'bytes=100-' });
    check(openEnded.status === 206 && bytesEqual(openEnded.body, mp4Bytes.subarray(100)) && openEnded.headers.get('content-range') === `bytes 100-${total - 1}/${total}`, 'open-ended Range returns the tail');
    const suffix = await serve(bob, vidMp4.url, { range: 'bytes=-64' });
    check(suffix.status === 206 && bytesEqual(suffix.body, mp4Bytes.subarray(total - 64)) && suffix.headers.get('content-range') === `bytes ${total - 64}-${total - 1}/${total}`, 'suffix Range returns the last bytes');
    const clamped = await serve(bob, vidMp4.url, { range: `bytes=10-${total + 500}` });
    check(clamped.status === 206 && bytesEqual(clamped.body, mp4Bytes.subarray(10)) && clamped.headers.get('content-range') === `bytes 10-${total - 1}/${total}`, 'Range end is clamped to the file size');
    const unsatisfiable = await serve(bob, vidMp4.url, { range: `bytes=${total}-` });
    check(unsatisfiable.status === 416 && unsatisfiable.headers.get('content-range') === `bytes */${total}` && unsatisfiable.body.length === 0, 'out-of-bounds Range returns 416 with Content-Range */size');
    const malformed = await serve(bob, vidMp4.url, { range: 'bytes=abc' });
    check(malformed.status === 200 && bytesEqual(malformed.body, mp4Bytes), 'malformed Range is ignored with a full 200 response');
    const head = await serve(bob, vidMp4.url, {}, 'HEAD');
    check(head.status === 200 && head.body.length === 0 && head.headers.get('content-length') === String(total) && head.headers.get('accept-ranges') === 'bytes', 'HEAD reports length and ranges without a body');
    const missingMedia = await serve(bob, '/img/no-such-video-12345.mp4');
    check(missingMedia.status === 404, 'missing media returns 404');

    /* -- A video larger than one D1 part: chunked storage and ranges -- */
    const bigBytes = paddedMp4(mp4Bytes, 1_600_000);
    const createdBig = await creator.call('POST', '/api/posts', videoForm({
      video: bigBytes, filename: 'big.mp4', caption: 'Chunked video',
    }));
    check(createdBig.status === 201 && createdBig.data.post.video.size === bigBytes.length, 'a 1.6 MB MP4 above one D1 part uploads');
    const bigPost = createdBig.data.post;
    const bigKey = inspect.prepare('SELECT key FROM post_videos WHERE post_id = ?').get(bigPost.id).key;
    if (TARGET === 'cf') {
      const parts = inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(bigKey).n;
      check(parts > 1, 'Cloudflare stores a large video as multiple ordered upload_parts');
    }
    const boundary = await serve(bob, bigPost.video.url, { range: 'bytes=1499990-1500010' });
    check(boundary.status === 206 && bytesEqual(boundary.body, bigBytes.subarray(1499990, 1500011)) && boundary.headers.get('content-range') === `bytes 1499990-1500010/${bigBytes.length}`, 'Range spanning two upload parts returns the exact bytes');
    const bigFull = await serve(bob, bigPost.video.url);
    check(bigFull.status === 200 && bytesEqual(bigFull.body, bigBytes), 'full chunked video GET reassembles every part in order');
    const bigHead = await serve(bob, bigPost.video.url, { range: 'bytes=0-9' }, 'HEAD');
    check(bigHead.status === 206 && bigHead.body.length === 0 && bigHead.headers.get('content-range') === `bytes 0-9/${bigBytes.length}`, 'HEAD with Range reports 206 and Content-Range without a body');
    const delBig = await creator.call('DELETE', `/api/posts/${bigPost.id}`);
    check(delBig.status === 200, 'chunked video post can be deleted');
    check((await serve(bob, bigPost.video.url)).status === 404, 'deleting a video post removes its video bytes');
    check(inspect.prepare('SELECT COUNT(*) AS n FROM post_videos WHERE post_id = ?').get(bigPost.id).n === 0, 'deleting a video post removes its post_videos row');
    if (TARGET === 'cf') {
      const leftParts = inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(bigKey).n;
      const leftUpload = inspect.prepare('SELECT COUNT(*) AS n FROM uploads WHERE key = ?').get(bigKey).n;
      check(leftParts === 0 && leftUpload === 0, 'Cloudflare removes every upload part when a video post is deleted');
    }

    /* -- Export includes video files -- */
    const exportCreate = await creator.call('POST', '/api/me/exports', {});
    check(exportCreate.status === 201 && exportCreate.data.export.status === 'ready', 'creator can request a data export');
    const exportDownload = await creator.raw('GET', `/api/me/exports/${exportCreate.data.export.id}/download`);
    const zipBytes = Buffer.from(await exportDownload.arrayBuffer());
    check(exportDownload.status === 200 && (exportDownload.headers.get('content-type') || '').includes('application/zip'), 'export downloads as a zip archive');
    const keyMp4 = inspect.prepare('SELECT key FROM post_videos WHERE post_id = ?').get(vidMp4.id).key;
    const keyWebm = inspect.prepare('SELECT key FROM post_videos WHERE post_id = ?').get(vidWebm.id).key;
    check(zipBytes.includes(Buffer.from(`media/${keyMp4}`)) && zipBytes.includes(Buffer.from(`media/${keyWebm}`)), 'export archive includes the video files');
    check(zipBytes.includes(Buffer.from('posts.json')) && zipBytes.includes(Buffer.from('manifest.json')), 'export archive keeps its standard entries');

    /* -- Video posts cannot be quoted -- */
    const bobQuoteVideo = await bob.call('POST', '/api/posts', { caption: 'Quote video', quotedPostId: vidMp4.id });
    check(bobQuoteVideo.status === 400 && bobQuoteVideo.data.error === 'Video posts cannot be quoted.', 'a video post cannot be quoted on create');
    const bobNote = await bob.call('POST', '/api/posts', { caption: 'Quote target note' });
    const bobNoteId = bobNote.data.post.id;
    const patchQuoteVideo = await bob.call('PATCH', `/api/posts/${bobNoteId}`, { quotedPostId: vidMp4.id });
    check(patchQuoteVideo.status === 400 && patchQuoteVideo.data.error === 'Video posts cannot be quoted.', 'a video post cannot be added as a quote on edit');
    const creatorText = await creator.call('POST', '/api/posts', { caption: 'Creator note to quote' });
    const creatorTextId = creatorText.data.post.id;
    const quotedText = await bob.call('POST', '/api/posts', { quotedPostId: creatorTextId });
    check(quotedText.status === 201 && quotedText.data.post.quote.available === true, 'plain creator post can be quoted');
    inspect.prepare('INSERT INTO post_videos (post_id, key, mime, size, duration, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(creatorTextId, 'synthetic-video.mp4', 'video/mp4', 1, 1, 160, 120, Date.now());
    const quoteAfterVideo = await bob.call('GET', `/api/posts/${quotedText.data.post.id}`);
    check(quoteAfterVideo.data.post.quote.available === false, 'quote cards mark a target carrying a video as unavailable');
    inspect.prepare('DELETE FROM post_videos WHERE post_id = ?').run(creatorTextId);
    await bob.call('DELETE', `/api/posts/${quotedText.data.post.id}`);
    await creator.call('DELETE', `/api/posts/${creatorTextId}`);
    await bob.call('DELETE', `/api/posts/${bobNoteId}`);

    /* -- Video posts participate in reporting/moderation -- */
    const reportVideo = await bob.call('POST', '/api/reports', {
      targetType: 'post', targetId: vidMp4.id, reason: 'spam', note: 'Automated video report test',
    });
    check(reportVideo.status === 201 && reportVideo.data.report && reportVideo.data.report.targetId === vidMp4.id, 'a video post can be reported for moderation');
    const reportsList = await creator.call('GET', '/api/reports');
    const reportRow = reportsList.data.reports.find((item) => item.id === reportVideo.data.report.id);
    check(!!reportRow && reportRow.target && reportRow.target.href === `/p/${vidMp4.id}`, 'video report appears in the creator moderation queue');
    const dismissReport = await creator.call('POST', `/api/reports/${reportVideo.data.report.id}/actions`, { action: 'dismiss', note: 'Test report dismissed' });
    check(dismissReport.status === 200, 'creator can resolve a video report');

    /* ------------------------ Profile Station ---------------------- */
    const guestStation = await new Client().call('GET', '/api/station');
    check(guestStation.status === 401, 'Station requires a signed-in viewer');
    const guestCreatorGet = await new Client().call('GET', '/api/creator/station');
    const guestCreatorPut = await new Client().call('PUT', '/api/creator/station', { enabled: true });
    check(guestCreatorGet.status === 401 && guestCreatorPut.status === 401, 'creator Station endpoints require auth');
    const bobCreatorGet = await bob.call('GET', '/api/creator/station');
    const bobCreatorPut = await bob.call('PUT', '/api/creator/station', { enabled: true });
    check(bobCreatorGet.status === 403 && bobCreatorPut.status === 403, 'non-creator cannot read or change Station controls');
    const viewerCreatorPut = await viewer2.call('PUT', '/api/creator/station', { postIds: [] });
    check(viewerCreatorPut.status === 403, 'another signed-in non-creator is refused Station controls');

    const initialStation = await bob.call('GET', '/api/station');
    check(initialStation.status === 200 && initialStation.data.enabled === false && initialStation.data.startedAt === null, 'Station starts disabled with no start time');
    check(Array.isArray(initialStation.data.videos) && initialStation.data.videos.length === 0 && initialStation.data.totalDuration === 0, 'disabled Station exposes no videos');
    check(initialStation.data.owner && initialStation.data.owner.username === 'v10creator' && initialStation.data.owner.isCreator === true, 'Station payload identifies the creator owner');
    check(typeof initialStation.data.serverTime === 'number' && initialStation.data.serverTime > 0, 'Station payload includes server time');

    const creatorInitial = await creator.call('GET', '/api/creator/station');
    check(creatorInitial.status === 200 && creatorInitial.data.enabled === false && creatorInitial.data.startedAt === null, 'creator Station panel starts disabled');
    const listedIds = creatorInitial.data.videos.map((video) => video.id).sort((x, y) => x - y);
    const expectedIds = [vidMp4.id, vidWebm.id, vidMute.id, vidLive.id].sort((x, y) => x - y);
    check(JSON.stringify(listedIds) === JSON.stringify(expectedIds), 'creator panel lists every live video post');
    check(creatorInitial.data.videos.every((video) => video.selected === false && typeof video.url === 'string' && typeof video.poster === 'string' && video.duration > 0), 'creator panel video rows carry poster, url, duration and selection');
    check(Array.isArray(creatorInitial.data.selectedPostIds) && creatorInitial.data.selectedPostIds.length === 0, 'creator panel starts with no selected videos');

    const badEnabled = await creator.call('PUT', '/api/creator/station', { enabled: 'yes' });
    check(badEnabled.status === 400 && badEnabled.data.error === 'Station enabled must be true or false.', 'Station rejects a non-boolean enabled flag');
    const badList = await creator.call('PUT', '/api/creator/station', { postIds: 'not-a-list' });
    check(badList.status === 400 && badList.data.error === 'Station videos must be a list.', 'Station rejects a non-list selection');
    const badVideo = await creator.call('PUT', '/api/creator/station', { postIds: [999999] });
    check(badVideo.status === 400 && badVideo.data.error === 'That video is not available for the Station.', 'Station rejects unknown video ids');
    const textOnlyPost = await creator.call('POST', '/api/posts', { caption: 'Plain note not a video' });
    const nonVideoId = textOnlyPost.data.post.id;
    const notVideo = await creator.call('PUT', '/api/creator/station', { postIds: [nonVideoId] });
    check(notVideo.status === 400 && notVideo.data.error === 'That video is not available for the Station.', 'Station rejects posts that are not videos');
    const badId = await creator.call('PUT', '/api/creator/station', { postIds: ['abc'] });
    check(badId.status === 400 && badId.data.error === 'That video is not available for the Station.', 'Station rejects malformed video ids');
    const unchanged = await creator.call('GET', '/api/creator/station');
    check(unchanged.data.enabled === false && unchanged.data.selectedPostIds.length === 0, 'failed Station updates change nothing');
    await creator.call('DELETE', `/api/posts/${nonVideoId}`);

    /* -- Enable, order, reorder, selection and clock rules -- */
    const enable = await creator.call('PUT', '/api/creator/station', { enabled: true, postIds: [vidWebm.id, vidMp4.id] });
    check(enable.status === 200 && enable.data.enabled === true && typeof enable.data.startedAt === 'number' && enable.data.startedAt > 0, 'creator can enable the Station with an ordered selection');
    check(JSON.stringify(enable.data.selectedPostIds) === JSON.stringify([vidWebm.id, vidMp4.id]), 'selected videos keep the requested order');
    stationStartedAt = enable.data.startedAt;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const viewer1 = await bob.call('GET', '/api/station');
    check(viewer1.status === 200 && viewer1.data.enabled === true && viewer1.data.startedAt === stationStartedAt, 'viewer sees the Station enabled with the same start time');
    check(JSON.stringify(viewer1.data.videos.map((video) => video.id)) === JSON.stringify([vidWebm.id, vidMp4.id]), 'viewer sees selected videos in creator order');
    check(Math.abs(viewer1.data.totalDuration - (2.008 + 2)) < 0.01, 'Station totalDuration sums video durations');
    check(viewer1.data.videos[0].url === vidWebm.url && viewer1.data.videos[0].poster === vidWebm.poster && viewer1.data.videos[0].mime === 'video/webm', 'Station video entries include playable url, poster and mime');
    check(viewer1.data.videos[1].caption === 'Creator MP4 video', 'Station video entries carry captions');
    check(viewer1.data.serverTime >= stationStartedAt, 'serverTime is at or after startedAt');

    const reorder = await creator.call('PUT', '/api/creator/station', { postIds: [vidMp4.id, vidWebm.id] });
    check(reorder.status === 200 && reorder.data.startedAt === stationStartedAt, 'reordering does not reset startedAt');
    const viewerReorder = await bob.call('GET', '/api/station');
    check(JSON.stringify(viewerReorder.data.videos.map((video) => video.id)) === JSON.stringify([vidMp4.id, vidWebm.id]), 'viewer order follows the reorder');

    const addThird = await creator.call('PUT', '/api/creator/station', { postIds: [vidMute.id, vidMp4.id, vidWebm.id] });
    check(addThird.data.startedAt === stationStartedAt && JSON.stringify(addThird.data.selectedPostIds) === JSON.stringify([vidMute.id, vidMp4.id, vidWebm.id]), 'adding a video keeps startedAt and order');
    const dedupe = await creator.call('PUT', '/api/creator/station', { postIds: [vidMp4.id, vidMp4.id, vidWebm.id] });
    check(JSON.stringify(dedupe.data.selectedPostIds) === JSON.stringify([vidMp4.id, vidWebm.id]) && dedupe.data.startedAt === stationStartedAt, 'duplicate ids are ignored without resetting the clock');
    const alias = await creator.call('PUT', '/api/creator/station', { videos: [vidWebm.id, vidMp4.id] });
    check(alias.status === 200 && JSON.stringify(alias.data.selectedPostIds) === JSON.stringify([vidWebm.id, vidMp4.id]) && alias.data.startedAt === stationStartedAt, 'videos alias accepts the same ordered list');
    const singleSel = await creator.call('PUT', '/api/creator/station', { postIds: [vidWebm.id] });
    check(singleSel.data.startedAt === stationStartedAt && JSON.stringify(singleSel.data.selectedPostIds) === JSON.stringify([vidWebm.id]), 'selection-only update keeps startedAt');
    const singleView = await bob.call('GET', '/api/station');
    check(singleView.data.videos.length === 1 && singleView.data.videos[0].id === vidWebm.id && Math.abs(singleView.data.totalDuration - 2.008) < 0.01, 'a single-video Station reports one loop');

    const emptySel = await creator.call('PUT', '/api/creator/station', { postIds: [] });
    check(emptySel.data.startedAt === stationStartedAt && emptySel.data.selectedPostIds.length === 0, 'clearing the selection keeps startedAt');
    const emptyView = await bob.call('GET', '/api/station');
    check(emptyView.data.enabled === true && emptyView.data.videos.length === 0 && emptyView.data.totalDuration === 0, 'empty Station selection is handled cleanly');

    const disable = await creator.call('PUT', '/api/creator/station', { enabled: false });
    check(disable.status === 200 && disable.data.enabled === false, 'creator can disable the Station');
    const disabledView = await bob.call('GET', '/api/station');
    check(disabledView.data.enabled === false, 'viewer sees the Station disabled');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const reenable = await creator.call('PUT', '/api/creator/station', { enabled: true, postIds: [vidMp4.id, vidWebm.id, vidMute.id] });
    check(reenable.status === 200 && reenable.data.enabled === true && reenable.data.startedAt > stationStartedAt, 're-enabling resets startedAt');
    const startedAt2 = reenable.data.startedAt;
    await new Promise((resolve) => setTimeout(resolve, 15));
    const stillEnabled = await creator.call('PUT', '/api/creator/station', { enabled: true });
    check(stillEnabled.data.startedAt === startedAt2, 'saving while already enabled does not reset startedAt');
    const viewerAfterEnable = await bob.call('GET', '/api/station');
    check(JSON.stringify(viewerAfterEnable.data.videos.map((video) => video.id)) === JSON.stringify([vidMp4.id, vidWebm.id, vidMute.id]) && viewerAfterEnable.data.startedAt === startedAt2, 'viewer sees the re-enabled Station and selection');

    /* -- Viewer filtering: hidden, muted, deleted, deactivated -- */
    const hideA = await creator.call('PATCH', `/api/posts/${vidMp4.id}/visibility`, { hidden: true });
    check(hideA.status === 200 && hideA.data.hidden === true, 'creator can hide a video post from the profile');
    const viewerHidden = await bob.call('GET', '/api/station');
    check(JSON.stringify(viewerHidden.data.videos.map((video) => video.id)) === JSON.stringify([vidWebm.id, vidMute.id]), 'Station excludes videos hidden from the profile');
    const creatorHidden = await creator.call('GET', '/api/creator/station');
    const hiddenRow = creatorHidden.data.videos.find((video) => video.id === vidMp4.id);
    check(hiddenRow && hiddenRow.hiddenFromProfile === true && hiddenRow.selected === true, 'creator panel still lists hidden selected videos with a warning flag');
    check(creatorHidden.data.selectedPostIds.includes(vidMp4.id), 'hidden selection is preserved for the creator');
    const unhideA = await creator.call('PATCH', `/api/posts/${vidMp4.id}/visibility`, { hidden: false });
    check(unhideA.status === 200, 'creator can unhide the video post');
    check((await bob.call('GET', '/api/station')).data.videos.length === 3, 'unhiding restores the video to the Station');

    await bob.call('POST', '/api/users/v10creator/mute');
    const bobMuted = await bob.call('GET', '/api/station');
    check(bobMuted.status === 200 && bobMuted.data.videos.length === 0 && bobMuted.data.totalDuration === 0 && bobMuted.data.enabled === true, 'a viewer who muted the creator sees an empty Station');
    const viewer2NotMuted = await viewer2.call('GET', '/api/station');
    check(viewer2NotMuted.data.videos.length === 3, 'other viewers are unaffected by one viewer\'s mute');
    await bob.call('DELETE', '/api/users/v10creator/mute');
    check((await bob.call('GET', '/api/station')).data.videos.length === 3, 'unmuting restores the Station');
    await creator.call('POST', '/api/users/v10bob/mute');
    check((await bob.call('GET', '/api/station')).data.videos.length === 0, 'a creator mute also hides the Station from that viewer');
    await creator.call('DELETE', '/api/users/v10bob/mute');
    check((await bob.call('GET', '/api/station')).data.videos.length === 3, 'removing the creator mute restores the Station');

    inspect.prepare('UPDATE users SET deactivated_at = ? WHERE id = ?').run(Date.now(), creatorUser.id);
    const deactivatedView = await bob.call('GET', '/api/station');
    check(deactivatedView.status === 200 && deactivatedView.data.videos.length === 0 && deactivatedView.data.totalDuration === 0, 'a deactivated creator exposes an empty Station');
    inspect.prepare('UPDATE users SET deactivated_at = NULL WHERE id = ?').run(creatorUser.id);
    check((await bob.call('GET', '/api/station')).data.videos.length === 3, 'reactivating the creator restores the Station');

    const delMute = await creator.call('DELETE', `/api/posts/${vidMute.id}`);
    check(delMute.status === 200, 'creator can delete a selected Station video');
    const afterDelete = await bob.call('GET', '/api/station');
    check(JSON.stringify(afterDelete.data.videos.map((video) => video.id)) === JSON.stringify([vidMp4.id, vidWebm.id]), 'deleted video is removed from the Station');
    check(Math.abs(afterDelete.data.totalDuration - (2 + 2.008)) < 0.01, 'totalDuration updates after a selected video is deleted');
    check((await serve(bob, vidMute.url)).status === 404, 'deleted Station video bytes are gone');
    const creatorAfterDelete = await creator.call('GET', '/api/creator/station');
    check(!creatorAfterDelete.data.selectedPostIds.includes(vidMute.id) && !creatorAfterDelete.data.videos.some((video) => video.id === vidMute.id), 'deleted video disappears from the creator panel and selection');
    check(inspect.prepare('SELECT COUNT(*) AS n FROM station_videos WHERE post_id = ?').get(vidMute.id).n === 0, 'deleting a video cascades its Station slot');

    // A Station with one video, then removal of the last selected video.
    const tempVideoRes = await creator.call('POST', '/api/posts', videoForm({ video: mp4Bytes, filename: 'temp.mp4', caption: 'Temporary station video' }));
    const tempVideoId = tempVideoRes.data.post.id;
    const onlyOne = await creator.call('PUT', '/api/creator/station', { postIds: [tempVideoId] });
    check(onlyOne.status === 200 && JSON.stringify(onlyOne.data.selectedPostIds) === JSON.stringify([tempVideoId]), 'Station can select a single video');
    const oneView = await bob.call('GET', '/api/station');
    check(oneView.data.videos.length === 1 && Math.abs(oneView.data.totalDuration - 2) < 0.01, 'single-video Station payload is valid');
    await creator.call('DELETE', `/api/posts/${tempVideoId}`);
    const noneView = await bob.call('GET', '/api/station');
    check(noneView.data.enabled === true && noneView.data.videos.length === 0 && noneView.data.totalDuration === 0 && noneView.data.startedAt === startedAt2, 'removing the last selected video leaves an empty enabled Station with the same start time');
  }
  console.log('ok  video posts: creator-only, codec/size validation, serving + ranges, chunked storage, export, quotes, moderation');
  console.log('ok  station: auth, order/selection, clock reset rules, visibility, mutes, deletes, single/empty');

  /* ------------------- Existing profile update intact --------------- */
  {
    const bobProfile = await bob.call('PATCH', '/api/me', { bio: 'Still works in v10' });
    check(bobProfile.status === 200 && bobProfile.data.user.bio === 'Still works in v10', 'existing profile editing still works');
    const privacy = await bob.call('PATCH', '/api/me/privacy', { readReceipts: false });
    check(privacy.status === 200 && privacy.data.user.readReceipts === false, 'existing privacy toggles still work');
  }

  console.log(`\nPASS ${passed} checks`);
} finally {
  inspect.close();
  if (child) child.kill();
  if (!keep) {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* windows file locks */ }
  } else {
    console.log(`kept test dir: ${work}`);
  }
}
