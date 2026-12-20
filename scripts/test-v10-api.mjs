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
  cfDispatch = async (url, options) => {
    const request = new Request(url, options);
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
