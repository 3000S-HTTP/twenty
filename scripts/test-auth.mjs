// node scripts/test-auth.mjs — no external services or existing data directories.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { onRequest } from '../functions/api/[[path]].js';
import { seedDatabase } from '../server/seed.js';
import { verifyPassword } from '../server/util.js';

const source = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const schema = source('schema.sql');
const recovery = source('migrations/20270107_recovery_code.sql');
const limits = source('migrations/20270108_auth_rate_limits.sql');
const codePattern = /^[0-9a-f]{4}(?:-[0-9a-f]{4}){4}$/;
const sha = (code) => createHash('sha256').update(code.replaceAll('-', '')).digest('hex');
const snapshot = (db) => ['follows', 'conversations', 'messages', 'message_attachments', 'reads', 'uploads', 'upload_parts']
  .map((name) => db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all());
function integrity(db) {
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
}

function legacy(db) {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(schema.replace(/\s+recovery_hash TEXT,/, '').replace(/CREATE TABLE IF NOT EXISTS auth_rate_limits[^]*?expires_at\);/, ''));
  db.exec(`CREATE TABLE follows (follower INTEGER, followed INTEGER);
           INSERT INTO follows VALUES (2, 1);
           INSERT INTO users (username, email, password_hash, password_salt, created_at)
             VALUES ('legacy', 'old@example.test', 'old-hash', 'old-salt', 123);
           UPDATE users SET reset_token = 'legacy-test-value', reset_expires = 12345 WHERE id = 2;
           INSERT INTO sessions VALUES ('fixture', 2, 'device', 123, 4102444800000);
           INSERT INTO session_meta (session_token, created_at) VALUES ('fixture', 123);
           INSERT INTO conversations VALUES (1, 1, 2, 1, 3);
           INSERT INTO messages (id, conversation_id, sender_id, body, created_at)
             VALUES (1, 1, 1, 'first', 2), (2, 1, 2, 'second', 3);
           UPDATE messages SET reply_to_id = 1 WHERE id = 2;
           INSERT INTO reads VALUES (1, 2, 3);
           INSERT INTO message_attachments (message_id, key, size, created_at) VALUES (2, 'fixture.bin', 4, 3);
           INSERT INTO uploads VALUES ('fixture.bin', 'application/octet-stream', 4, 3, X'');
           INSERT INTO upload_parts VALUES ('fixture.bin', 0, X'0102'), ('fixture.bin', 1, X'00FF');`);
  return snapshot(db);
}

function verifyUpgrade(db, before) {
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 2);
  const row = db.prepare('SELECT * FROM users WHERE id = 2').get();
  assert.deepEqual([row.username, row.password_hash, row.password_salt, row.created_at, row.recovery_hash,
    row.reset_token, row.reset_expires], ['legacy', 'old-hash', 'old-salt', 123, null, null, null]);
  assert.deepEqual(Object.values(db.prepare("SELECT * FROM sessions WHERE token = 'fixture'").get()),
    ['fixture', 2, 'device', 123, 4102444800000]);
  assert.equal(db.prepare("SELECT created_at FROM session_meta WHERE session_token = 'fixture'").get().created_at, 123);
  assert.deepEqual(snapshot(db), before);
  integrity(db);
}

function testSeed(configured) {
  const db = new DatabaseSync(':memory:');
  const prev = process.env.TWENTY_CREATOR_PASSWORD;
  const log = console.log;
  const output = [];
  try {
    db.exec(schema.split('-- Built-in profile:')[0]);
    process.env.TWENTY_CREATOR_PASSWORD = configured;
    console.log = (line) => output.push(line);
    seedDatabase(db);
    const account = () => db.prepare("SELECT * FROM users WHERE username = 'Saber'").get();
    const initial = account();
    seedDatabase(db);
    db.exec("DELETE FROM meta WHERE key = 'seed_version'");
    process.env.TWENTY_CREATOR_PASSWORD = 'another-test-choice';
    seedDatabase(db);
    assert.deepEqual(account(), initial);
    assert.equal(output.length, configured ? 0 : 1);
    const password = configured || output[0].split(' ').at(-1);
    assert.ok(password.length >= 8 && verifyPassword(password, initial.password_salt, initial.password_hash));
  } finally {
    console.log = log;
    if (prev === undefined) delete process.env.TWENTY_CREATOR_PASSWORD;
    else process.env.TWENTY_CREATOR_PASSWORD = prev;
    db.close();
  }
}

function d1(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      const bind = (...args) => ({
        bind, first: () => stmt.get(...args) ?? null, all: () => ({ results: stmt.all(...args) }),
        run() {
          const { changes, lastInsertRowid } = stmt.run(...args);
          return { meta: { changes, last_row_id: lastInsertRowid } };
        },
      });
      return bind();
    },
    batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map((s) => s.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

async function exercise(db, dispatch, pages) {
  const original = snapshot(db);
  const username = 'SampleUser';
  const email = 'sample@example.test';
  const password = 'local-application-test';
  const stored = () => db.prepare('SELECT recovery_hash FROM users WHERE username = ?').get(username).recovery_hash;
  async function call(action, data, cookie = '', secure = false, ip = '192.0.2.10') {
    const headers = { 'content-type': 'application/json', cookie };
    if (pages) headers['CF-Connecting-IP'] = ip;
    else if (secure) headers['x-forwarded-proto'] = 'https';
    const response = await dispatch(`/api/auth/${action}`, {
      headers, method: data ? 'POST' : 'GET', body: JSON.stringify(data),
    }, secure);
    const cookies = response.headers.getSetCookie();
    for (const raw of cookies) {
      assert.ok(raw.includes('HttpOnly') && raw.includes('SameSite=Lax'));
      assert.equal(raw.includes('; Secure'), secure);
    }
    const body = await response.json();
    if (body.recoveryCode) {
      assert.match(body.recoveryCode, codePattern);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    assert.doesNotMatch(JSON.stringify(body), /recovery_hash|password_hash|reset_token|reset_expires/);
    return { status: response.status, body, cookies, cookie: cookies.map((raw) => raw.split(';')[0]).join('; ') };
  }
  const me = async (client) => (await call('me', undefined, client.cookie)).body.user;
  const login = (value, secure = false) => call('login', { identifier: username, password: value }, '', secure);
  const reset = (identifier, code) => call('reset', { identifier, code, password: 'replacement-test' });
  assert.equal((await call('forgot', { email })).status, 404);
  assert.equal((await call('recovery-code', { currentPassword: password })).status, 401);
  const first = await call('signup', { username, email, password });
  assert.equal(first.status, 201);
  assert.equal(first.cookies.length, 2);
  assert.ok(first.cookie.includes('pg_session=') && first.cookie.includes('pg_device='));
  const id = first.body.user.id;
  const sessionCount = () => db.prepare('SELECT count(*) n FROM sessions WHERE user_id = ?').get(id).n;
  const initial = first.body.recoveryCode;
  assert.equal(stored(), sha(initial));
  assert.ok(!JSON.stringify(await me(first)).includes(initial));
  assert.equal((await call('recovery-code', { currentPassword: 'incorrect' }, first.cookie)).status, 400);
  assert.equal(stored(), sha(initial));
  const rotate = await call('recovery-code', { currentPassword: password }, first.cookie);
  assert.equal(rotate.status, 200);
  const rotated = rotate.body.recoveryCode;
  assert.notEqual(initial, rotated);
  assert.equal(stored(), sha(rotated));
  const wrong = await reset(username, initial);
  assert.equal(wrong.status, 400);
  assert.deepEqual(wrong, await reset('missing', rotated));
  assert.deepEqual(wrong, await reset(username, 'legacy-test-value'));
  assert.equal(stored(), sha(rotated));
  const second = await login(password, true);
  assert.equal(second.status, 200);
  assert.equal(second.cookies.length, 2);
  assert.equal(sessionCount(), 2);
  const results = await Promise.all([reset(email.toUpperCase(), rotated.toUpperCase()), reset(username, rotated.replaceAll('-', ''))]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  const result = results.find((r) => r.status === 200);
  assert.equal(result.cookies.length, 0);
  assert.notEqual(result.body.recoveryCode, rotated);
  assert.equal(stored(), sha(result.body.recoveryCode));
  assert.equal(sessionCount(), 0);
  assert.equal(await me(first), null);
  assert.equal(await me(second), null);
  assert.equal((await reset(username, rotated)).status, 400);
  assert.equal((await login(password)).status, 401);
  console.log('ok  registration, one-time codes, authenticated rotation, same errors, concurrent reset, all sessions revoked');

  const current = await login('replacement-test', true);
  const other = await login('replacement-test');
  assert.equal(sessionCount(), 2);
  const change = (currentPassword) => call('password', { currentPassword, newPassword: 'changed-password' }, current.cookie, true);
  assert.equal((await change('wrong')).status, 400);
  assert.equal(sessionCount(), 2);
  assert.equal((await change('replacement-test')).status, 200);
  assert.equal(sessionCount(), 1);
  assert.equal((await me(current)).id, id);
  assert.equal(await me(other), null);
  assert.equal((await login('replacement-test')).status, 401);
  assert.equal(stored(), sha(result.body.recoveryCode));
  const signedOut = await call('logout', {}, current.cookie, true);
  assert.ok(signedOut.cookies.some((s) => s.includes('Max-Age=0')));
  assert.equal(await me(current), null);
  const signedIn = await login('changed-password');
  assert.equal((await me(signedIn)).id, id);
  console.log('ok  password change preserves current session only; HTTP, HTTPS and logout cookies');

  // Start an independent time window and check each boundary, including expiry.
  db.exec('UPDATE auth_rate_limits SET expires_at = 0');
  for (const [action, max, minutes, normal] of [['login', 20, 10, 401], ['signup', 15, 10, 400],
    ['reset', 15, 15, 400], ['recovery-code', 10, 15, 400]]) {
    const attempt = (ip) => call(action, {}, action === 'recovery-code' ? signedIn.cookie : '', false, ip);
    const start = Date.now();
    for (let i = 0; i < max; i++) assert.equal((await attempt()).status, normal, `${action} attempt ${i + 1}`);
    assert.equal((await attempt()).status, 429);
    const path = `/api/auth/${action}`;
    const row = db.prepare('SELECT * FROM auth_rate_limits WHERE action = ?').get(path);
    assert.equal(row.attempts, max);
    assert.match(row.ip_hash, /^[a-f0-9]{64}$/);
    assert.ok(row.expires_at >= start + minutes * 60000 && row.expires_at <= Date.now() + minutes * 60000);
    if (pages) assert.equal((await attempt('192.0.2.11')).status, normal);
    db.prepare('UPDATE auth_rate_limits SET expires_at = 0 WHERE action = ?').run(path);
    assert.equal((await attempt()).status, normal);
    assert.equal(db.prepare('SELECT attempts FROM auth_rate_limits WHERE action = ?').get(path).attempts, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM auth_rate_limits WHERE expires_at = 0').get().n, 0);
  }
  assert.equal(db.prepare("SELECT user_id FROM sessions WHERE token = 'fixture'").get().user_id, 2);
  assert.deepEqual(snapshot(db), original);
  integrity(db);
  console.log('ok  four rate limits, expiry cleanup, unrelated sessions, messages, attachments and integrity');
}

testSeed('configured-test-password');
testSeed('');
const ownerTool = (name) => spawnSync(process.execPath, [fileURLToPath(new URL('./recovery-code.mjs', import.meta.url)), name], { encoding: 'utf8' });
const owner = ownerTool('Saber');
assert.equal(owner.status, 0);
assert.equal(ownerTool('invalid name').status, 1);
const [notice, , sql] = owner.stdout.trim().split(/\r?\n/);
const privateCode = notice.split(' ').at(-1);
assert.match(privateCode, codePattern);
assert.ok(!sql.includes(privateCode));
console.log('ok  configured and random one-time Node seed, no overwrite, offline owner tool');

const work = mkdtempSync(join(tmpdir(), 'twenty-auth-'));
try {
  for (const dir of ['package.json', 'server', 'shared', 'functions/_lib']) {
    cpSync(new URL(`../${dir}`, import.meta.url), join(work, dir), { recursive: true });
  }
  mkdirSync(join(work, 'data'));
  const old = new DatabaseSync(join(work, 'data/pixelgram.db'));
  const before = legacy(old);
  old.close();
  const { db } = await import(pathToFileURL(join(work, 'server/db.js')));
  const { handleApi } = await import(pathToFileURL(join(work, 'server/api.js')));
  const server = createServer((req, res) => handleApi(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    console.log('Node HTTP with a local schema upgrade');
    verifyUpgrade(db, before);
    await exercise(db, (path, init) => fetch(`http://127.0.0.1:${server.address().port}${path}`, init), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

const db = new DatabaseSync(':memory:');
try {
  console.log('Pages with a local SQLite D1 adapter');
  const before = legacy(db);
  for (let pass = 0; pass < 2; pass++) {
    const exists = db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'recovery_hash');
    assert.equal(exists, pass === 1);
    if (exists) {
      db.prepare('UPDATE users SET recovery_hash = ? WHERE id = 1').run(sha('old recovery fixture'));
      db.exec("INSERT INTO auth_rate_limits VALUES ('test', 'fixture', 4, 1234)");
    }
    db.exec(exists ? recovery.slice(recovery.indexOf('UPDATE users')) : recovery);
    db.exec(limits);
    verifyUpgrade(db, before);
  }
  assert.equal(db.prepare('SELECT recovery_hash FROM users WHERE id = 1').get().recovery_hash, sha('old recovery fixture'));
  assert.equal(db.prepare("SELECT attempts FROM auth_rate_limits WHERE action = 'test'").get().attempts, 4);
  const DB = d1(db);
  const dispatch = (path, init, secure) => onRequest({
    request: new Request(`${secure ? 'https' : 'http'}://localhost${path}`, init), env: { DB },
  });
  await exercise(db, dispatch, true);
  const post = (action, body) => dispatch(`/api/auth/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.123' }, body: JSON.stringify(body),
  }, true);
  const account = { identifier: 'Saber', password: 'fresh-install-test' };
  assert.equal(db.prepare("SELECT password_hash FROM users WHERE username = 'Saber'").get().password_hash, '!disabled');
  assert.equal((await post('login', account)).status, 401);
  assert.equal(db.prepare(sql).run().changes, 1);
  assert.equal(db.prepare("SELECT recovery_hash FROM users WHERE username = 'Saber'").get().recovery_hash, sha(privateCode));
  assert.equal((await post('reset', { ...account, code: privateCode })).status, 200);
  assert.equal((await post('login', account)).status, 200);
  integrity(db);
  console.log('ok  guarded migration rerun, disabled creator login and first-time D1 setup');
} finally {
  db.close();
}
console.log('PASS auth on both backends');
