/**
 * Isolated end-to-end verification of the .twenty 10.0.0 Node API.
 *
 * Copies `server/`, `functions/_lib/` and `shared/` into a throwaway temp directory, boots a
 * fresh server on an ephemeral port against a brand-new SQLite database, and
 * exercises every Version 10 feature plus its privacy/authorization edges.
 * The working database and uploads directory are never touched.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  stationPosition,
  stationTotalDuration,
  MAX_STATION_AUDIO_BYTES,
  MAX_STATION_VIDEO_BYTES,
  MAX_STATION_MEDIA_BYTES,
  MAX_STATION_UPLOAD_BYTES,
  MAX_STATION_POSTER_BYTES,
  STATION_FULL_MESSAGE,
  STATION_VIDEO_TOO_LARGE_MESSAGE,
  STATION_AUDIO_TOO_LARGE_MESSAGE,
  UPLOAD_TOO_LARGE_MESSAGE,
  UPLOAD_STORAGE_FAILED_MESSAGE,
  STATION_UPLOAD_INVALID_MESSAGE,
  STATION_UPLOAD_PART_INVALID_MESSAGE,
  STATION_UPLOAD_PART_TOO_LARGE_MESSAGE,
  STATION_UPLOAD_INCOMPLETE_MESSAGE,
  STATION_UPLOAD_SIZE_MISMATCH_MESSAGE,
  STATION_UPLOAD_EXPIRED_MESSAGE,
  STATION_UPLOAD_PART_BYTES,
  STATION_UPLOAD_SESSION_TTL_MS,
  STATION_ERROR_CODES,
} from '../shared/station.js';
import { MAX_POST_VIDEO_BYTES } from '../shared/video.js';
import {
  addDays,
  isWindowPhotoLate,
  tehranDayKey,
  tehranWallToUtc,
  windowAtForDay,
  WINDOW_CAPTION_MAX,
  WINDOW_DAILY_LIMIT,
  WINDOW_LATE_AFTER_MS,
  WINDOW_MAX_IMAGE_BYTES,
} from '../shared/window.js';
import { stripImageMetadata } from '../shared/imagestrip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = process.env.TEST_TARGET === 'cf' ? 'cf' : 'node';
const work = mkdtempSync(join(tmpdir(), 'twenty-v10-test-'));
const PORT = 39000 + Math.floor(Math.random() * 900);
const BASE = `http://127.0.0.1:${PORT}`;
const keep = process.env.KEEP_TEST_DIR === '1';

cpSync(join(ROOT, 'server'), join(work, 'server'), { recursive: true });
cpSync(join(ROOT, 'shared'), join(work, 'shared'), { recursive: true });
cpSync(join(ROOT, 'functions', '_lib'), join(work, 'functions', '_lib'), { recursive: true });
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
/* 10.0.0.2 migration: Station media library + mixed playlist          */
/* ------------------------------------------------------------------ */
{
  const migration = readFileSync(join(ROOT, 'migrations', '20261230_station_media_music.sql'), 'utf8');
  const checkDb = new DatabaseSync(join(work, 'migration-station-media-check.db'));
  checkDb.exec('PRAGMA foreign_keys = ON;');
  checkDb.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
    CREATE TABLE posts (id INTEGER PRIMARY KEY, caption TEXT);
    CREATE TABLE station_videos (user_id INTEGER NOT NULL, post_id INTEGER NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, post_id));
    INSERT INTO users (id, username) VALUES (1, 'creator');
    INSERT INTO posts (id, caption) VALUES (7, 'legacy video');
    INSERT INTO station_videos (user_id, post_id, position) VALUES (1, 7, 2);
  `);
  checkDb.exec(migration);
  checkDb.exec(migration);
  const tables = checkDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);
  for (const name of ['station_media', 'station_playlist']) {
    assert.ok(tables.includes(name), `10.0.0.2 migration creates ${name}`);
  }
  const indexes = checkDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
    .all()
    .map((row) => row.name);
  for (const name of ['idx_station_media_key', 'idx_station_playlist_post', 'idx_station_playlist_media', 'idx_station_playlist_order']) {
    assert.ok(indexes.includes(name), `10.0.0.2 migration creates index ${name}`);
  }
  const seeded = checkDb.prepare('SELECT kind, source, post_id, media_id, position FROM station_playlist').all();
  assert.equal(seeded.length, 1, 'existing station_videos selection is backfilled once');
  assert.equal(seeded[0].source, 'post');
  assert.equal(seeded[0].kind, 'video');
  assert.equal(Number(seeded[0].post_id), 7);
  assert.equal(seeded[0].media_id, null);
  assert.equal(Number(seeded[0].position), 2);
  assert.equal(checkDb.prepare('SELECT COUNT(*) AS n FROM station_videos').get().n, 1, 'legacy station_videos row is preserved');
  assert.equal(checkDb.prepare('PRAGMA foreign_key_check').all().length, 0);
  // CHECK constraints and unique indexes reject bad rows.
  assert.throws(() => checkDb.exec(
    "INSERT INTO station_media (user_id, kind, media_key, media_mime, created_at) VALUES (1, 'image', 'k1', 'image/png', 0)",
  ), /CHECK/i, 'station_media.kind CHECK rejects unknown kinds');
  assert.throws(() => checkDb.exec(
    "INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position) VALUES (1, 'video', 'post', 7, NULL, 1)",
  ), /UNIQUE/i, 'unique index rejects duplicate post playlist entries');
  assert.throws(() => checkDb.exec(
    "INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position) VALUES (1, 'video', 'post', NULL, NULL, 0)",
  ), /CHECK/i, 'playlist CHECK requires exactly one target');
  assert.throws(() => checkDb.exec(
    "INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position) VALUES (1, 'audio', 'media', NULL, 999, 0)",
  ), /FOREIGN KEY/i, 'playlist media_id references station_media');
  checkDb.prepare("INSERT INTO station_media (id, user_id, kind, media_key, media_mime, created_at) VALUES (5, 1, 'audio', 'k2', 'audio/mpeg', 0)").run();
  assert.throws(() => checkDb.exec(
    "INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position) VALUES (1, 'audio', 'media', 7, 5, 0)",
  ), /CHECK/i, 'playlist row cannot reference both a post and a media row');
  checkDb.prepare("INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position) VALUES (1, 'audio', 'media', NULL, 5, 3)").run();
  assert.throws(() => checkDb.exec(
    "INSERT INTO station_playlist (user_id, kind, source, post_id, media_id, position) VALUES (1, 'audio', 'media', NULL, 5, 4)",
  ), /UNIQUE/i, 'unique index rejects duplicate media playlist entries');
  checkDb.close();
  // A fresh schema.sql install carries the exact same tables and indexes.
  const fresh = new DatabaseSync(join(work, 'schema-station-media-check.db'));
  fresh.exec('PRAGMA foreign_keys = ON;');
  fresh.exec(readFileSync(join(ROOT, 'schema.sql'), 'utf8'));
  const freshTables = fresh
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);
  const freshIndexes = fresh
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
    .all()
    .map((row) => row.name);
  for (const name of ['station_media', 'station_playlist']) {
    assert.ok(freshTables.includes(name), `schema.sql creates ${name}`);
  }
  for (const name of ['idx_station_playlist_post', 'idx_station_playlist_media']) {
    assert.ok(freshIndexes.includes(name), `schema.sql creates ${name}`);
  }
  fresh.close();
  console.log('ok  migration 10.0.0.2: station_media + station_playlist additive, backfill, CHECK/unique constraints');
}

/* ------------------------------------------------------------------ */
/* Resumable Station upload sessions migration                         */
/* ------------------------------------------------------------------ */
{
  const migration = readFileSync(join(ROOT, 'migrations', '20261231_station_chunked_upload.sql'), 'utf8');
  const checkDb = new DatabaseSync(join(work, 'migration-station-upload-check.db'));
  checkDb.exec('PRAGMA foreign_keys = ON;');
  checkDb.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
    CREATE TABLE station_media (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT);
    INSERT INTO users (id, username) VALUES (1, 'creator');
    INSERT INTO station_media (id, user_id, title) VALUES (5, 1, 'existing track');
  `);
  checkDb.exec(migration);
  checkDb.exec(migration);
  const tables = checkDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);
  const indexes = checkDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
    .all()
    .map((row) => row.name);
  checkDb.prepare(
    `INSERT INTO station_upload_sessions
       (id, user_id, kind, filename, mime, size, part_size, part_count, storage_key, status, created_at, updated_at, expires_at)
     VALUES ('abc12345', 1, 'video', 'clip.mp4', 'video/mp4', 10, 1048576, 1, 'stationtmp_deadbeef', 'uploading', 1, 1, 2)`,
  ).run();
  const row = checkDb.prepare('SELECT * FROM station_upload_sessions WHERE id = ?').get('abc12345');
  assert.ok(tables.includes('station_upload_sessions'), 'Station upload migration creates station_upload_sessions');
  for (const name of ['idx_station_upload_sessions_user', 'idx_station_upload_sessions_expiry', 'idx_station_upload_sessions_storage']) {
    assert.ok(indexes.includes(name), `Station upload migration creates index ${name}`);
  }
  assert.ok(row && row.kind === 'video' && row.status === 'uploading' && Number(row.size) === 10
    && checkDb.prepare('SELECT title FROM station_media WHERE id = 5').get().title === 'existing track',
  'Station upload migration is additive, idempotent and preserves existing rows');
  const fresh = new DatabaseSync(join(work, 'schema-station-upload-check.db'));
  fresh.exec('PRAGMA foreign_keys = ON;');
  fresh.exec(readFileSync(join(ROOT, 'schema.sql'), 'utf8'));
  const freshTable = fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_upload_sessions'").get();
  const freshStorageIndex = fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_station_upload_sessions_storage'").get();
  assert.ok(!!freshTable && !!freshStorageIndex, 'schema.sql mirrors the Station upload sessions table and indexes');
  fresh.close();
  checkDb.close();
}

/* ------------------------------------------------------------------ */
/* 20270101 migration: Web Push preferences (Part 2)                   */
/* ------------------------------------------------------------------ */
{
  const migration = readFileSync(join(ROOT, 'migrations', '20270101_push_preferences.sql'), 'utf8');
  const checkDb = new DatabaseSync(join(work, 'migration-push-prefs-check.db'));
  checkDb.exec('PRAGMA foreign_keys = ON;');
  checkDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, username TEXT,
      notifications_enabled INTEGER DEFAULT 1, notification_preview INTEGER DEFAULT 1
    );
    INSERT INTO users (id, username, notifications_enabled, notification_preview)
    VALUES (1, 'legacy', 1, 1);
  `);
  checkDb.exec(migration);
  checkDb.exec(migration);
  checkDb.prepare('INSERT INTO push_preferences (user_id, updated_at) VALUES (1, 123)').run();
  const row = checkDb.prepare('SELECT * FROM push_preferences WHERE user_id = 1').get();
  const legacy = checkDb.prepare(
    'SELECT username, notifications_enabled, notification_preview FROM users WHERE id = 1',
  ).get();
  assert.ok(row && Number(row.messages) === 1 && Number(row.comments) === 1 && Number(row.friends) === 1
    && Number(row.window_of_day) === 1 && Number(row.roll_developed) === 1
    && Number(row.preview) === 0 && row.lang === 'en' && Number(row.updated_at) === 123,
  'push preferences migration defaults: all types on, preview off, English');
  assert.ok(legacy.username === 'legacy' && Number(legacy.notifications_enabled) === 1
    && Number(legacy.notification_preview) === 1,
  'push preferences migration leaves legacy user columns untouched');
  assert.equal(checkDb.prepare('PRAGMA foreign_key_check').all().length, 0);
  checkDb.prepare('DELETE FROM users WHERE id = 1').run();
  assert.equal(checkDb.prepare('SELECT COUNT(*) AS n FROM push_preferences').get().n, 0);
  checkDb.close();
  const fresh = new DatabaseSync(join(work, 'schema-push-prefs-check.db'));
  fresh.exec('PRAGMA foreign_keys = ON;');
  fresh.exec(readFileSync(join(ROOT, 'schema.sql'), 'utf8'));
  assert.ok(!!fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'push_preferences'").get(),
    'schema.sql mirrors push_preferences');
  assert.ok(!!fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'push_subscriptions'").get(),
    'schema.sql keeps the existing push_subscriptions table');
  fresh.close();
  console.log('ok  migration 20270101: push_preferences additive, idempotent, legacy rows preserved, mirrored in schema.sql');
}

/* ------------------------------------------------------------------ */
/* 20270102 migration: Window of the Day (Part 3)                       */
/* ------------------------------------------------------------------ */
{
  const migration = readFileSync(join(ROOT, 'migrations', '20270102_window_of_day.sql'), 'utf8');
  const checkDb = new DatabaseSync(join(work, 'migration-window-check.db'));
  checkDb.exec('PRAGMA foreign_keys = ON;');
  checkDb.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, display_name TEXT);
    INSERT INTO users (id, username, display_name) VALUES (1, 'legacy', 'Legacy User');
  `);
  checkDb.exec(migration);
  checkDb.exec(migration);
  const tables = checkDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  const indexes = checkDb.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
  assert.ok(tables.includes('window_days') && tables.includes('window_photos') && tables.includes('window_removals'),
    'Window migration creates window_days, window_photos and window_removals');
  assert.ok(indexes.includes('idx_window_photos_day') && indexes.includes('idx_window_photos_user'),
    'Window migration creates the day and user indexes');
  checkDb.prepare(
    'INSERT INTO window_days (day, window_at, created_at) VALUES (?, ?, ?)',
  ).run('2026-12-25', 1790000000000, 1790000000000);
  checkDb.prepare(
    'INSERT INTO window_photos (user_id, day, image_key, caption, created_at) VALUES (1, ?, ?, ?, ?)',
  ).run('2026-12-25', 'window_legacy.jpg', 'Legacy window', 1790000000000);
  const photoId = Number(checkDb.prepare('SELECT id FROM window_photos WHERE user_id = 1').get().id);
  checkDb.prepare(
    'INSERT INTO window_removals (photo_id, removed_by, removed_at, removed_reason) VALUES (?, 1, ?, ?)',
  ).run(photoId, 1790000000001, 'test removal');
  const dayRow = checkDb.prepare('SELECT * FROM window_days WHERE day = ?').get('2026-12-25');
  assert.ok(Number(dayRow.push_cursor) === 0 && Number(dayRow.push_done) === 0 && dayRow.notified_at === null,
    'window_days starts with an undrained push cursor and no notification time');
  const photoRow = checkDb.prepare('SELECT * FROM window_photos WHERE id = ?').get(photoId);
  assert.ok(photoRow && photoRow.image_key === 'window_legacy.jpg' && photoRow.caption === 'Legacy window'
    && photoRow.deleted_at === null && Number(photoRow.created_at) === 1790000000000,
  'window_photos preserves caption, image key and timestamps');
  let duplicateBlocked = false;
  try {
    checkDb.prepare(
      'INSERT INTO window_photos (user_id, day, image_key, created_at) VALUES (1, ?, ?, ?)',
    ).run('2026-12-25', 'window_second.jpg', 1790000000002);
  } catch { duplicateBlocked = true; }
  assert.ok(duplicateBlocked, 'window_photos enforces one photo per user per day');
  assert.equal(checkDb.prepare('PRAGMA foreign_key_check').all().length, 0);
  assert.ok(checkDb.prepare('SELECT display_name FROM users WHERE id = 1').get().display_name === 'Legacy User',
    'Window migration leaves existing users untouched');
  checkDb.prepare('DELETE FROM users WHERE id = 1').run();
  assert.equal(checkDb.prepare('SELECT COUNT(*) AS n FROM window_photos').get().n, 0,
    'deleting a user cascades their window photos');
  checkDb.close();
  const fresh = new DatabaseSync(join(work, 'schema-window-check.db'));
  fresh.exec('PRAGMA foreign_keys = ON;');
  fresh.exec(readFileSync(join(ROOT, 'schema.sql'), 'utf8'));
  for (const name of ['window_days', 'window_photos', 'window_removals']) {
    assert.ok(!!fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
      `schema.sql mirrors ${name}`);
  }
  fresh.close();
  console.log('ok  migration 20270102: Window tables additive, idempotent, unique per day, cascade intact, mirrored in schema.sql');
}

/* Roll of 20 migration: additive, idempotent, one active roll, cascade. */
{
  const migration = readFileSync(join(ROOT, 'migrations', '20270103_roll_of_20.sql'), 'utf8');
  const checkDb = new DatabaseSync(join(work, 'migration-roll-check.db'));
  checkDb.exec('PRAGMA foreign_keys = ON;');
  checkDb.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
    INSERT INTO users (id, username) VALUES (1, 'legacy-roll');
  `);
  checkDb.exec(migration);
  checkDb.exec(migration);
  const stamp = 1790000000000;
  const rollId = Number(checkDb.prepare(
    'INSERT INTO rolls (user_id, status, created_at, updated_at) VALUES (1, ?, ?, ?)',
  ).run('collecting', stamp, stamp).lastInsertRowid);
  checkDb.prepare(
    'INSERT INTO roll_frames (roll_id, user_id, position, image_key, width, height, created_at) VALUES (?, 1, 0, ?, 10, 20, ?)',
  ).run(rollId, 'roll_legacy0.jpg', stamp);
  let secondActiveBlocked = false;
  try {
    checkDb.prepare('INSERT INTO rolls (user_id, status, created_at, updated_at) VALUES (1, ?, ?, ?)').run('developed', stamp, stamp);
  } catch { secondActiveBlocked = true; }
  assert.ok(secondActiveBlocked, 'rolls allows only one collecting/developed roll per account');
  checkDb.prepare(
    'INSERT INTO rolls (user_id, status, created_at, updated_at) VALUES (1, ?, ?, ?)',
  ).run('published', stamp, stamp);
  let duplicatePositionBlocked = false;
  try {
    checkDb.prepare(
      'INSERT INTO roll_frames (roll_id, user_id, position, image_key, created_at) VALUES (?, 1, 0, ?, ?)',
    ).run(rollId, 'roll_legacy1.jpg', stamp);
  } catch { duplicatePositionBlocked = true; }
  assert.ok(duplicatePositionBlocked, 'roll_frames keeps one frame per roll position');
  checkDb.prepare('DELETE FROM users WHERE id = 1').run();
  assert.equal(checkDb.prepare('SELECT COUNT(*) AS n FROM rolls').get().n, 0, 'deleting a user cascades their rolls');
  assert.equal(checkDb.prepare('SELECT COUNT(*) AS n FROM roll_frames').get().n, 0, 'deleting a user cascades their roll frames');
  checkDb.close();
  const fresh = new DatabaseSync(join(work, 'schema-roll-check.db'));
  fresh.exec('PRAGMA foreign_keys = ON;');
  fresh.exec(readFileSync(join(ROOT, 'schema.sql'), 'utf8'));
  for (const name of ['rolls', 'roll_frames']) {
    assert.ok(!!fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
      `schema.sql mirrors ${name}`);
  }
  assert.ok(!!fresh.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_rolls_one_active'").get(),
    'schema.sql mirrors the one-active-roll index');
  fresh.close();
  console.log('ok  migration 20270103: Roll of 20 tables additive, idempotent, one active roll, cascade intact, mirrored in schema.sql');
}

/* ------------------------------------------------------------------ */
/* Boot the isolated server or the Cloudflare handler shim             */
/* ------------------------------------------------------------------ */
let child = null;
let inspect = null;
let cfDispatch = null;
let cfQueryCount = 0;
let cfQueryLog = [];
let flushBackground = null;

/* Web Push test setup: an ephemeral VAPID key pair, a fresh mock log, and a
 * fetch interceptor for https://push.test (never used by the app itself). */
const PUSH_LOG = join(work, 'push-mock.jsonl');
const PUSH_MOCK_URL = pathToFileURL(join(ROOT, 'scripts', 'fixtures', 'push-fetch-mock.mjs')).href;
// Start away from midnight so the fixtures cannot change calendar day mid-test.
// Both processes need the very same offset for expiry and upload checks.
const startMinute = Number(process.env.TEST_TEHRAN_MINUTE ?? 9 * 60);
assert.ok(Number.isInteger(startMinute) && startMinute >= 0 && startMinute < 1440);
const startedAt = Date.now();
const shift = tehranWallToUtc(tehranDayKey(startedAt), startMinute) - startedAt;
const clockFile = join(work, 'test-clock.mjs');
writeFileSync(clockFile, `const now = Date.now; Date.now = () => now() + (${shift});\n`);
const clockUrl = pathToFileURL(clockFile).href;
await import(clockUrl);
const vapidKeys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const VAPID_PUBLIC_KEY = Buffer.from(await crypto.subtle.exportKey('raw', vapidKeys.publicKey)).toString('base64url');
const VAPID_PRIVATE_JWK = JSON.stringify(await crypto.subtle.exportKey('jwk', vapidKeys.privateKey));
const PUSH_ENV = {
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: VAPID_PRIVATE_JWK,
  VAPID_SUBJECT: 'mailto:push-test@twenty.local',
};

if (TARGET === 'node') {
  child = spawn(process.execPath, ['--import', clockUrl, '--import', PUSH_MOCK_URL, 'server/index.js'], {
    cwd: work,
    env: { ...process.env, PORT: String(PORT), PUSH_MOCK_LOG: PUSH_LOG, WINDOW_TICK: 'off', ...PUSH_ENV },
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
  // The current API reads these tables on sign-in and when rendering Home.
  for (const file of ['20270104_window_entries.sql', '20270105_my_flower.sql', '20270106_creator_badge_hide.sql']) {
    db.exec(readFileSync(join(ROOT, 'migrations', file), 'utf8'));
  }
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
    prepare: (sql) => {
      cfQueryCount += 1;
      cfQueryLog.push(String(sql));
      return new D1Statement(sql);
    },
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
  // Collect promises passed to waitUntil so push delivery (which runs after the
  // response) can be awaited deterministically from the tests.
  const pending = new Set();
  const waitUntil = (promise) => {
    const task = Promise.resolve(promise);
    pending.add(task);
    task.finally(() => pending.delete(task)).catch(() => {});
  };
  flushBackground = async () => {
    while (pending.size) await Promise.allSettled([...pending]);
  };
  process.env.PUSH_MOCK_LOG = PUSH_LOG;
  await import(PUSH_MOCK_URL);
  const cfEnv = { DB: D1, ...PUSH_ENV };
  cfDispatch = async (url, options) => {
    const request = new Request(url, options);
    const pathname = new URL(url).pathname;
    if (pathname.startsWith('/img/')) {
      const key = decodeURIComponent(pathname.slice('/img/'.length));
      return onImgRequest({ request, env: { DB: D1 }, params: { path: [key] } });
    }
    return onRequest({ request, env: cfEnv, waitUntil });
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
    if (body instanceof FormData || body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) payload = body;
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

/* Shared Web Push test helpers: an in-test ECDH subscriber, RFC 8291
 * decryption of the mock push log, and polling helpers. */
const hkdfBits = async (salt, ikm, info, length) => {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8,
  ));
};
const makeSubscriptionKeys = async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicRaw = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
  return { pair, publicRaw, auth, p256dh: publicRaw.toString('base64url'), authKey: auth.toString('base64url') };
};
/** Decrypt an aes128gcm push body as the browser would (RFC 8291). */
const decryptWebPush = async (keys, bodyBase64) => {
  const body = Buffer.from(bodyBase64, 'base64');
  assert.equal(body[20], 65, 'push body carries an uncompressed P-256 server key');
  assert.equal(body.readUInt32BE(16), 4096, 'push body uses the 4096 record size');
  const salt = body.subarray(0, 16);
  const serverPublic = body.subarray(21, 86);
  const cipher = body.subarray(86);
  const serverKey = await crypto.subtle.importKey(
    'raw', serverPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [],
  );
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: serverKey }, keys.pair.privateKey, 256,
  ));
  const info = Buffer.concat([
    Buffer.from('WebPush: info', 'ascii'), Buffer.from([0]), keys.publicRaw, serverPublic,
  ]);
  const ikm = await hkdfBits(keys.auth, shared, info, 32);
  // RFC 8291 §3.4: distinct info strings for the CEK and the nonce.
  const cek = await hkdfBits(
    salt, ikm,
    Buffer.concat([Buffer.from('Content-Encoding: aes128gcm', 'ascii'), Buffer.from([0])]),
    16,
  );
  const nonce = await hkdfBits(
    salt, ikm,
    Buffer.concat([Buffer.from('Content-Encoding: nonce', 'ascii'), Buffer.from([0])]),
    12,
  );
  const aes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, cipher));
  assert.equal(plain[plain.length - 1], 2, 'push plaintext ends with the last-record delimiter');
  return JSON.parse(plain.subarray(0, plain.length - 1).toString('utf8'));
};
const readLog = () => {
  if (!existsSync(PUSH_LOG)) return [];
  return readFileSync(PUSH_LOG, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
};
const entriesFor = (endpoint) => readLog().filter((entry) => entry.endpoint === endpoint && entry.status === 201);
const payloadFrom = async (keys, entry) => decryptWebPush(keys, entry.body);
const waitForEntries = async (endpoint, previous, label) => {
  const started = Date.now();
  for (;;) {
    if (flushBackground) await flushBackground();
    if (entriesFor(endpoint).length > previous) return true;
    if (Date.now() - started > 5000) throw new Error(`Timed out waiting for push (${label})`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
};
const waitFor = async (predicate, label, timeout = 5000) => {
  const started = Date.now();
  for (;;) {
    if (flushBackground) await flushBackground();
    if (await predicate()) return true;
    if (Date.now() - started > timeout) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
};

/* Real tiny media fixtures for Video Posts and Station tests. */
const POSTER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
/** A second valid, visually different PNG used for thumbnail replacements. */
const ALT_POSTER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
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
  video, filename = 'clip.mp4', type = 'video/mp4', caption = 'Video post', poster = true,
  posterBytes = POSTER_PNG, posterType = 'image/png', posterName = 'poster.png', fields = {},
} = {}) => {
  const form = new FormData();
  form.append('caption', caption);
  if (poster) form.append('image', new Blob([posterBytes], { type: posterType }), posterName);
  if (video !== undefined && video !== null) {
    form.append('video', new Blob([video], { type }), filename);
  }
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
  return form;
};

/** Build a multipart Station media upload. Give `video`, `audio`, or `file`
 *  (+ `kind`); optional poster/cover and text fields. */
const stationMediaForm = ({
  video, audio, file, kind, filename = 'clip.mp4', type = 'video/mp4',
  poster = false, cover = false, fields = {},
} = {}) => {
  const form = new FormData();
  if (video) form.append('video', new Blob([video], { type }), filename);
  if (audio) form.append('audio', new Blob([audio], { type }), filename);
  if (file) form.append('file', new Blob([file], { type }), filename);
  if (kind) form.append('kind', kind);
  if (poster) form.append('poster', new Blob([POSTER_PNG], { type: 'image/png' }), 'poster.png');
  if (cover) form.append('cover', new Blob([POSTER_PNG], { type: 'image/png' }), 'cover.png');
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

/** Move a top-level ISO-BMFF box (e.g. moov) to the end of the file. */
const moveBoxToEnd = (base, wanted) => {
  const boxes = [];
  for (let pos = 0; pos + 8 <= base.length;) {
    const size = base.readUInt32BE(pos);
    const type = base.toString('ascii', pos + 4, pos + 8);
    if (size < 8 || pos + size > base.length) return base;
    boxes.push({ type, bytes: base.subarray(pos, pos + size) });
    pos += size;
  }
  const moved = boxes.find((box) => box.type === wanted);
  if (!moved) return base;
  return Buffer.concat([...boxes.filter((box) => box.type !== wanted).map((box) => box.bytes), moved.bytes]);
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

  /* --------------------- Combined poll endpoint -------------------- */
  {
    const anon = new Client();
    const denied = await anon.call('GET', '/api/sync');
    check(denied.status === 401, 'sync endpoint requires sign-in');
    const sync = await bob.call('GET', '/api/sync');
    check(sync.status === 200 && Array.isArray(sync.data.conversations) && Array.isArray(sync.data.notifications), 'sync returns conversations and notifications together');
    const plainNotes = await bob.call('GET', '/api/notifications');
    check(sync.data.unread === plainNotes.data.unread && sync.data.notifications.length === plainNotes.data.notifications.length, 'sync notification payload matches its dedicated endpoint');
    const plainConvs = await bob.call('GET', '/api/conversations');
    check(sync.data.conversations.length === plainConvs.data.conversations.length, 'sync conversation payload matches its dedicated endpoint');
    check((sync.data.conversations[0]?.id ?? null) === (plainConvs.data.conversations[0]?.id ?? null), 'sync conversation order matches');
  }
  console.log('ok  combined poll endpoint: auth, conversations, notifications');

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
    await reject('Matroska container', videoForm({ video: fixture('vp9-opus.mkv'), filename: 'clip.mkv', type: 'video/x-matroska' }), 400,
      'Matroska (.mkv) is not supported. Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.');
    await reject('AVI container', videoForm({ video: fixture('h264-aac.avi'), filename: 'clip.avi', type: 'video/x-msvideo' }), 400,
      'Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.');
    await reject('HEVC video codec', videoForm({ video: fixture('hevc.mp4'), filename: 'hevc.mp4' }), 400,
      'HEVC (H.265) video is not supported because many browsers cannot play it. Please export as H.264 (MP4 or MOV) and try again.');
    await reject('HEVC video codec inside MOV', videoForm({ video: fixture('hevc.mov'), filename: 'hevc.mov', type: 'video/quicktime' }), 400,
      'HEVC (H.265) video is not supported because many browsers cannot play it. Please export as H.264 (MP4 or MOV) and try again.');
    await reject('AV1 video codec', videoForm({ video: fixture('av1.mp4'), filename: 'av1.mp4' }), 400,
      'Unsupported video codec. Please use H.264 in MP4 or MOV, or VP8/VP9 in WEBM.');
    await reject('MPEG-4 Part 2 video codec', videoForm({ video: fixture('mpeg4.mp4'), filename: 'mpeg4.mp4' }), 400,
      'Unsupported video codec. Please use H.264 in MP4 or MOV, or VP8/VP9 in WEBM.');
    await reject('MP3 audio inside MP4', videoForm({ video: fixture('h264-mp3.mp4'), filename: 'mp3.mp4' }), 400,
      'Unsupported audio codec. Please use AAC in MP4 or MOV, or Opus/Vorbis in WEBM.');
    await reject('random bytes', videoForm({ video: Buffer.from('this is definitely not a video container at all'), filename: 'junk.mp4' }), 400,
      'Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.');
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

    /* -- MOV (QuickTime) with H.264/AAC is accepted by content -- */
    const movBytes = fixture('h264-aac.mov');
    const createdMovRenamed = await creator.call('POST', '/api/posts', videoForm({
      video: movBytes, filename: 'clip.mp4', caption: 'MOV renamed as mp4',
    }));
    check(createdMovRenamed.status === 201 && createdMovRenamed.data.post.video.mime === 'video/quicktime' && createdMovRenamed.data.post.video.url.endsWith('.mov'),
      `MOV bytes renamed .mp4 are accepted by content and stored as QuickTime (got ${createdMovRenamed.status} ${JSON.stringify(createdMovRenamed.data)})`);
    const movPost = createdMovRenamed.data.post;
    const movServe = await serve(bob, movPost.video.url);
    check(movServe.status === 200 && (movServe.headers.get('content-type') || '').startsWith('video/quicktime') && bytesEqual(movServe.body, movBytes),
      'MOV video is served as video/quicktime with the exact bytes');
    const movRange = await serve(bob, movPost.video.url, { range: 'bytes=0-31' });
    check(movRange.status === 206 && bytesEqual(movRange.body, movBytes.subarray(0, 32)), 'MOV video supports byte ranges');
    const delMov = await creator.call('DELETE', `/api/posts/${movPost.id}`);
    check(delMov.status === 200 && (await serve(bob, movPost.video.url)).status === 404, 'MOV post can be deleted with its bytes');
    const createdMov = await creator.call('POST', '/api/posts', videoForm({
      video: movBytes, filename: 'clip.mov', type: 'video/quicktime', caption: 'MOV upload',
    }));
    check(createdMov.status === 201 && createdMov.data.post.video.mime === 'video/quicktime', 'MOV H.264/AAC upload with .mov filename is accepted');
    await creator.call('DELETE', `/api/posts/${createdMov.data.post.id}`);

    /* -- Video Post thumbnails: create, replace, permissions, limits -- */
    {
      const imgKey = (url) => decodeURIComponent(String(url || '').replace(/^\/img\//, ''));
      const thumbPosterForm = (bytes, { name = 'thumb.png', type = 'image/png', fields = {} } = {}) => {
        const form = new FormData();
        form.append('image', new Blob([bytes], { type }), name);
        for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
        return form;
      };

      /* Create with a custom thumbnail: poster is the uploaded image. */
      const customCreate = await creator.call('POST', '/api/posts', videoForm({
        video: mp4Bytes, caption: 'Custom thumbnail video',
        posterBytes: ALT_POSTER_PNG, posterName: 'custom.png',
        fields: { width: '160', height: '120' },
      }));
      check(customCreate.status === 201, `creator can create a video post with a custom thumbnail (got ${customCreate.status} ${JSON.stringify(customCreate.data)})`);
      const thumbPost = customCreate.data.post;
      const initialImageUrl = thumbPost.image;
      const initialImageKey = imgKey(initialImageUrl);
      check(initialImageUrl !== postMp4.image && initialImageUrl.startsWith('/img/post_'), 'custom thumbnail is stored as the post image');
      check(thumbPost.video.poster === initialImageUrl && thumbPost.media.length === 1 && thumbPost.media[0].image === initialImageUrl,
        'custom thumbnail feeds both post.image and the video poster/slide');
      const customServe = await serve(bob, initialImageUrl);
      check(customServe.status === 200 && bytesEqual(customServe.body, ALT_POSTER_PNG), 'custom thumbnail is served with the exact uploaded bytes');

      /* Likes, comments and the video bytes must survive a thumbnail change. */
      await bob.call('POST', `/api/posts/${thumbPost.id}/like`);
      const thumbComment = await bob.call('POST', `/api/posts/${thumbPost.id}/comments`, { body: 'Keep this comment' });
      check(thumbComment.status === 201, 'viewer can comment on a video post before its thumbnail changes');
      const beforeRow = inspect.prepare('SELECT * FROM posts WHERE id = ?').get(thumbPost.id);
      const beforeVideoRow = inspect.prepare('SELECT * FROM post_videos WHERE post_id = ?').get(thumbPost.id);
      const beforeCreatedAt = thumbPost.createdAt;

      /* Non-author and non-creator gates reject before storing bytes. */
      const bobThumb = await bob.call('PATCH', `/api/posts/${thumbPost.id}`, thumbPosterForm(POSTER_PNG));
      check(bobThumb.status === 403 && bobThumb.data.error === 'That is not your post.',
        `a non-author cannot replace a video thumbnail (got ${bobThumb.status} ${JSON.stringify(bobThumb.data)})`);
      const guestThumb = await new Client().call('PATCH', `/api/posts/${thumbPost.id}`, thumbPosterForm(POSTER_PNG));
      check(guestThumb.status === 401, 'a guest cannot replace a video thumbnail');
      inspect.prepare('UPDATE users SET is_creator = 0 WHERE id = ?').run(creatorUser.id);
      inspect.prepare('UPDATE users SET is_creator = 1 WHERE id = ?').run(b.id);
      let creatorFlagThumb;
      let otherCreatorThumb;
      try {
        creatorFlagThumb = await creator.call('PATCH', `/api/posts/${thumbPost.id}`, thumbPosterForm(POSTER_PNG));
        otherCreatorThumb = await bob.call('PATCH', `/api/posts/${thumbPost.id}`, thumbPosterForm(POSTER_PNG));
      } finally {
        inspect.prepare('UPDATE users SET is_creator = 1 WHERE id = ?').run(creatorUser.id);
        inspect.prepare('UPDATE users SET is_creator = 0 WHERE id = ?').run(b.id);
      }
      check(creatorFlagThumb.status === 403 && creatorFlagThumb.data.error === 'Only the creator can change a video thumbnail.',
        `an author who is not the creator cannot replace a video thumbnail (got ${creatorFlagThumb.status} ${JSON.stringify(creatorFlagThumb.data)})`);
      check(otherCreatorThumb.status === 403 && otherCreatorThumb.data.error === 'That is not your post.',
        'the creator cannot replace another author\'s video thumbnail');
      check(inspect.prepare('SELECT image FROM posts WHERE id = ?').get(thumbPost.id).image === beforeRow.image,
        'refused thumbnail replacements never change the stored image');

      /* Invalid type and oversize uploads are refused; existing image stays. */
      const badType = await creator.call('PATCH', `/api/posts/${thumbPost.id}`, thumbPosterForm(Buffer.from('not an image'), { name: 'fake.png', type: 'image/png' }));
      check(badType.status === 400 && /JPG, PNG, GIF or WEBP/.test(badType.data.error || ''),
        `a non-image thumbnail upload is refused (got ${badType.status} ${JSON.stringify(badType.data)})`);
      const oversizeBytes = Buffer.concat([POSTER_PNG, Buffer.alloc(1_800_001 - POSTER_PNG.length)]);
      const oversizeThumb = await creator.call('PATCH', `/api/posts/${thumbPost.id}`, thumbPosterForm(oversizeBytes, { name: 'big.png' }));
      check(oversizeThumb.status === 413 && /too large/i.test(oversizeThumb.data.error || ''),
        `an oversize video thumbnail is refused with 413 (got ${oversizeThumb.status} ${JSON.stringify(oversizeThumb.data)})`);
      check(inspect.prepare('SELECT image FROM posts WHERE id = ?').get(thumbPost.id).image === beforeRow.image,
        'refused thumbnail uploads keep the previous thumbnail');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM post_media WHERE post_id = ?').get(thumbPost.id).n === 1,
        'refused thumbnail uploads do not add media rows');

      /* Persisted thumbnail crop can be set by a normal creator edit. */
      const thumbCrop = JSON.stringify({ z: 1.4, x: 0.1, y: -0.2, r: 0 });
      const cropPatch = await creator.call('PATCH', `/api/posts/${thumbPost.id}`, {
        imageCrop: thumbCrop, coverCrop: thumbCrop, coverMediaId: thumbPost.media[0].id,
      });
      check(cropPatch.status === 200 && cropPatch.data.post.coverCrop && cropPatch.data.post.coverCrop.z === 1.4,
        'creator can set a thumbnail crop before replacing it');
      const croppedRow = inspect.prepare('SELECT image_crop, cover_crop, cover_media_id FROM posts WHERE id = ?').get(thumbPost.id);
      check(String(croppedRow.image_crop || '').includes('"z":1.4') && String(croppedRow.cover_crop || '').includes('"z":1.4') && croppedRow.cover_media_id !== null,
        'thumbnail crop and cover selection persist on the post');

      /* A caption-only edit keeps the thumbnail and its crop untouched. */
      const captionOnly = await creator.call('PATCH', `/api/posts/${thumbPost.id}`, { caption: 'Custom thumbnail video' });
      const afterCaptionRow = inspect.prepare('SELECT image, image_crop, cover_crop, cover_media_id FROM posts WHERE id = ?').get(thumbPost.id);
      check(captionOnly.status === 200 && afterCaptionRow.image === beforeRow.image
        && afterCaptionRow.image_crop === croppedRow.image_crop && afterCaptionRow.cover_crop === croppedRow.cover_crop
        && afterCaptionRow.cover_media_id === croppedRow.cover_media_id,
      'a caption-only edit leaves the video thumbnail and crops intact');

      /* Replace later: crop reset is forced even when the client sends old crops. */
      const replacePatch = await creator.call('PATCH', `/api/posts/${thumbPost.id}`, thumbPosterForm(POSTER_PNG, {
        fields: { caption: 'Custom thumbnail video', imageCrop: thumbCrop, coverCrop: thumbCrop, coverMediaId: String(thumbPost.media[0].id) },
      }));
      check(replacePatch.status === 200, `creator can replace a video thumbnail later (got ${replacePatch.status} ${JSON.stringify(replacePatch.data)})`);
      const replacedPost = replacePatch.data.post;
      const replacedImageKey = imgKey(replacedPost.image);
      check(replacedPost.image !== initialImageUrl && replacedImageKey.startsWith('post_'), 'replacement stores a fresh thumbnail image');
      check(replacedPost.video.poster === replacedPost.image && replacedPost.media.length === 1 && replacedPost.media[0].image === replacedPost.image,
        'replacement updates post.image, the video poster and the single slide');
      const replacedRow = inspect.prepare('SELECT * FROM posts WHERE id = ?').get(thumbPost.id);
      check(String(replacedRow.image_crop || '') === '' && String(replacedRow.cover_crop || '') === '' && replacedRow.cover_media_id === null,
        'replacing a video thumbnail resets the old imageCrop, coverCrop and coverMediaId');
      const replacedSlide = inspect.prepare('SELECT image, crop FROM post_media WHERE post_id = ?').get(thumbPost.id);
      check(replacedSlide && replacedSlide.image === replacedImageKey && String(replacedSlide.crop || '') === '',
        'replacement slide carries the new image with a cleared crop');
      check(replacedPost.id === thumbPost.id && replacedPost.createdAt === beforeCreatedAt,
        'thumbnail replacement preserves post id and creation date');
      check(replacedPost.caption === 'Custom thumbnail video', 'thumbnail replacement preserves the caption');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id = ?').get(thumbPost.id).n === 1,
        'likes stay attached to the video post after a thumbnail change');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM comments WHERE post_id = ?').get(thumbPost.id).n === 1,
        'comments stay attached to the video post after a thumbnail change');
      check(replacedPost.spoiler && typeof replacedPost.spoiler.enabled === 'boolean', 'spoiler state survives thumbnail replacement');
      const replacedServe = await serve(bob, replacedPost.image);
      check(replacedServe.status === 200 && bytesEqual(replacedServe.body, POSTER_PNG), 'new thumbnail bytes are served');
      check((await serve(bob, initialImageUrl)).status === 404, 'the unreferenced old thumbnail upload is removed');

      /* The video row and bytes are untouched. */
      const afterVideoRow = inspect.prepare('SELECT * FROM post_videos WHERE post_id = ?').get(thumbPost.id);
      check(afterVideoRow.key === beforeVideoRow.key && afterVideoRow.mime === beforeVideoRow.mime && Number(afterVideoRow.size) === Number(beforeVideoRow.size)
        && Number(afterVideoRow.duration) === Number(beforeVideoRow.duration),
      'thumbnail replacement leaves the post_videos row untouched');
      const afterVideoFull = await serve(bob, thumbPost.video.url);
      check(afterVideoFull.status === 200 && bytesEqual(afterVideoFull.body, mp4Bytes), 'thumbnail replacement leaves video bytes byte-for-byte intact');
      const afterVideoRange = await serve(bob, thumbPost.video.url, { range: 'bytes=0-63' });
      check(afterVideoRange.status === 206 && bytesEqual(afterVideoRange.body, mp4Bytes.subarray(0, 64)), 'video byte ranges still work after thumbnail replacement');

      /* Every read surface returns the new poster. */
      const thumbSingle = await bob.call('GET', `/api/posts/${thumbPost.id}`);
      check(thumbSingle.status === 200 && thumbSingle.data.post.image === replacedPost.image
        && thumbSingle.data.post.video.poster === replacedPost.image && !thumbSingle.data.post.coverCrop,
      'single post response carries the new thumbnail without the old crop');
      const thumbFeed = await bob.call('GET', '/api/posts');
      const thumbFeedPost = (thumbFeed.data.posts || []).find((post) => post.id === thumbPost.id);
      check(thumbFeedPost && thumbFeedPost.image === replacedPost.image && thumbFeedPost.video.poster === replacedPost.image,
        'feed posts carry the new thumbnail');
      const thumbProfile = await bob.call('GET', '/api/users/v10creator');
      const thumbProfilePost = (thumbProfile.data.posts || []).find((post) => post.id === thumbPost.id);
      check(thumbProfilePost && thumbProfilePost.image === replacedPost.image, 'profile posts carry the new thumbnail');
      const thumbCreatorStation = await creator.call('GET', '/api/creator/station');
      const thumbStationRow = (thumbCreatorStation.data.videos || []).find((video) => video.id === thumbPost.id);
      check(thumbStationRow && thumbStationRow.poster === replacedPost.image, 'Station control panel rows carry the new thumbnail poster');

      /* The composer flow: automatic-frame replacement also works with a JPEG. */
      const jpegLike = await creator.call('PATCH', `/api/posts/${thumbPost.id}`, thumbPosterForm(POSTER_PNG, { name: 'auto-frame.png' }));
      check(jpegLike.status === 200 && jpegLike.data.post.image !== replacedPost.image, 'a second replacement in a row also succeeds');

      const delThumb = await creator.call('DELETE', `/api/posts/${thumbPost.id}`);
      check(delThumb.status === 200 && (await serve(bob, thumbPost.video.url)).status === 404, 'the thumbnail test video post cleans up its video bytes');
    }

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
    const legacyClamp = await serve(bob, bigPost.video.url, { range: 'bytes=500000-' });
    check(legacyClamp.status === 206 && legacyClamp.headers.get('content-range') === `bytes 500000-1548575/${bigBytes.length}`
      && legacyClamp.headers.get('content-length') === '1048576'
      && bytesEqual(legacyClamp.body, bigBytes.subarray(500000, 1548576)),
    'open-ended Range on legacy 1.5 MB parts is clamped to 1 MiB across the part boundary');
    const legacyExplicitClamp = await serve(bob, bigPost.video.url, { range: `bytes=500000-${bigBytes.length + 100}` });
    check(legacyExplicitClamp.status === 206 && legacyExplicitClamp.headers.get('content-range') === `bytes 500000-1548575/${bigBytes.length}`
      && legacyExplicitClamp.body.length === 1048576 && bytesEqual(legacyExplicitClamp.body, bigBytes.subarray(500000, 1548576)),
    'oversized explicit Range on legacy parts is clamped to 1 MiB');
    const legacyOpen = await serve(bob, bigPost.video.url, { range: 'bytes=0-' });
    check(legacyOpen.status === 206 && legacyOpen.headers.get('content-range') === `bytes 0-1048575/${bigBytes.length}`
      && legacyOpen.body.length === 1048576 && bytesEqual(legacyOpen.body, bigBytes.subarray(0, 1048576)),
    'open-ended bytes=0- is clamped to a 1 MiB partial response');
    const bigFull = await serve(bob, bigPost.video.url);
    check(bigFull.status === 200 && bytesEqual(bigFull.body, bigBytes), 'full chunked video GET reassembles every part in order');
    if (TARGET === 'cf') {
      cfQueryCount = 0; cfQueryLog = [];
      const streamedFull = await serve(bob, bigPost.video.url);
      check(streamedFull.status === 200 && streamedFull.body.length === bigBytes.length && bytesEqual(streamedFull.body, bigBytes)
        && cfQueryCount <= 50,
      `no-Range chunked video GET streams parts sequentially (used ${cfQueryCount} D1 queries)`);
    }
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

    /* -- A direct single-row upload: ranges are still clamped to 1 MiB -- */
    const directBytes = paddedMp4(mp4Bytes, 1_200_000);
    const createdDirect = await creator.call('POST', '/api/posts', videoForm({
      video: directBytes, filename: 'direct.mp4', caption: 'Direct row video',
    }));
    check(createdDirect.status === 201, 'a 1.2 MB MP4 stored in one upload row is accepted');
    const directPost = createdDirect.data.post;
    if (TARGET === 'cf') {
      const directKey = inspect.prepare('SELECT key FROM post_videos WHERE post_id = ?').get(directPost.id).key;
      const directRow = inspect.prepare('SELECT length(bytes) AS n FROM uploads WHERE key = ?').get(directKey);
      const directParts = inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(directKey).n;
      check(Number(directRow.n) === directBytes.length && directParts === 0, '1.2 MB video is stored as one direct D1 upload row');
    }
    const directOpen = await serve(bob, directPost.video.url, { range: 'bytes=0-' });
    check(directOpen.status === 206 && directOpen.headers.get('content-range') === `bytes 0-1048575/${directBytes.length}`
      && directOpen.headers.get('content-length') === '1048576'
      && directOpen.body.length === 1048576 && bytesEqual(directOpen.body, directBytes.subarray(0, 1048576)),
    'open-ended Range on a direct-row video is clamped to 1 MiB');
    const directFull = await serve(bob, directPost.video.url);
    check(directFull.status === 200 && bytesEqual(directFull.body, directBytes), 'no-Range GET on a direct-row video returns every byte');
    const delDirect = await creator.call('DELETE', `/api/posts/${directPost.id}`);
    check(delDirect.status === 200, 'direct-row video post can be deleted');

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

    /* ------------- Station media library + mixed playlist (10.0.0.2) ------------- */
    {
      const mp3Bytes = fixture('tone.mp3');
      const m4aBytes = fixture('tone.m4a');
      const movBytes = fixture('h264-aac.mov');

      /* -- Auth: guest 401, non-creator 403, nothing stored -- */
      const guestStationUpload = await new Client().call('POST', '/api/creator/station/media',
        stationMediaForm({ audio: mp3Bytes, filename: 'tone.mp3', type: 'audio/mpeg', fields: { title: 'Guest' } }));
      check(guestStationUpload.status === 401, 'guest cannot upload Station media');
      const guestStationDelete = await new Client().call('DELETE', '/api/creator/station/media/1');
      check(guestStationDelete.status === 401, 'guest cannot delete Station media');
      const bobStationUpload = await bob.call('POST', '/api/creator/station/media',
        stationMediaForm({ video: movBytes, filename: 'station.mov', type: 'video/quicktime', fields: { title: 'Bob video' } }));
      check(bobStationUpload.status === 403 && bobStationUpload.data.error === 'Only the creator can add Station media.', 'non-creator Station upload is refused with 403');
      const viewerStationUpload = await viewer2.call('POST', '/api/creator/station/media',
        stationMediaForm({ audio: mp3Bytes, filename: 'tone.mp3', type: 'audio/mpeg', fields: { title: 'Viewer' } }));
      check(viewerStationUpload.status === 403, 'every non-creator account is refused Station uploads');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM station_media').get().n === 0, 'refused Station uploads store no station_media rows');

      /* -- Upload a MOV video: no post, own URL, served QuickTime -- */
      const postsBefore = inspect.prepare('SELECT COUNT(*) AS n FROM posts').get().n;
      const movUpload = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        video: movBytes, filename: 'station.mov', type: 'video/quicktime', poster: true,
        fields: { title: '#stationonlytag', duration: '2', width: '160', height: '120' },
      }));
      check(movUpload.status === 201, `creator can upload a Station MOV video (got ${movUpload.status} ${JSON.stringify(movUpload.data)})`);
      const mediaMov = movUpload.data.media;
      check(mediaMov.kind === 'video' && mediaMov.source === 'media' && mediaMov.mime === 'video/quicktime' && mediaMov.size === movBytes.length,
        'Station MOV stores kind, source, QuickTime mime and exact size');
      check(mediaMov.url.startsWith('/img/stationvideo_') && mediaMov.url.endsWith('.mov') && mediaMov.poster.startsWith('/img/stationposter_'),
        'Station video and poster use dedicated prefixes');
      check(mediaMov.title === '#stationonlytag' && mediaMov.duration > 0 && mediaMov.duration <= 3, 'Station video stores title and duration');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM posts').get().n === postsBefore, 'Station upload creates no post');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM station_videos').get().n === 0, 'Station upload creates no legacy station_videos row');
      const stationAfterMov = movUpload.data.station;
      check(stationAfterMov.media.some((m) => m.id === mediaMov.id && m.inPlaylist === true), 'uploaded Station video is listed in the library and auto-added to the playlist');
      check(stationAfterMov.items.some((item) => item.key === `media:${mediaMov.id}` && item.kind === 'video' && item.source === 'media'), 'uploaded Station video appears in the mixed playlist');
      check(stationAfterMov.usedBytes === mediaMov.size + POSTER_PNG.length, 'usedBytes sums media and poster bytes');
      check(stationAfterMov.maxBytes === MAX_STATION_MEDIA_BYTES && stationAfterMov.remainingBytes === MAX_STATION_MEDIA_BYTES - stationAfterMov.usedBytes,
        'creator Station payload reports the 100 MB cap and remaining space');
      const feedAfterStation = await bob.call('GET', '/api/posts');
      check(!feedAfterStation.data.posts.some((post) => post.caption === '#stationonlytag' || (post.video && post.video.url === mediaMov.url)),
        'Station video never appears in the feed');
      const hashtagAfterStation = await bob.call('GET', '/api/posts?hashtag=stationonlytag');
      check(hashtagAfterStation.status === 200 && hashtagAfterStation.data.posts.length === 0, 'Station video never appears in hashtag feeds');
      const hashtagPage = await bob.call('GET', '/api/hashtags/stationonlytag');
      check(hashtagPage.status === 404, 'Station video creates no hashtag');
      const profileAfterStation = await bob.call('GET', '/api/users/v10creator');
      check(!(profileAfterStation.data.posts || []).some((post) => post.video && post.video.url === mediaMov.url), 'Station video never appears in the profile posts');
      const movMediaFull = await serve(bob, mediaMov.url);
      check(movMediaFull.status === 200 && (movMediaFull.headers.get('content-type') || '').startsWith('video/quicktime') && bytesEqual(movMediaFull.body, movBytes),
        'Station MOV video is served as video/quicktime with the exact bytes');
      const movMediaRange = await serve(bob, mediaMov.url, { range: 'bytes=0-31' });
      check(movMediaRange.status === 206 && bytesEqual(movMediaRange.body, movBytes.subarray(0, 32)), 'Station MOV video supports byte ranges');
      const movPoster = await serve(bob, mediaMov.poster);
      check(movPoster.status === 200 && bytesEqual(movPoster.body, POSTER_PNG), 'Station poster is served');

      /* -- Video uploaded to the library only (addToPlaylist=false) -- */
      const looseUpload = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        video: mp4Bytes, filename: 'loose.mp4', fields: { title: 'Library only', addToPlaylist: 'false' },
      }));
      check(looseUpload.status === 201 && looseUpload.data.media.kind === 'video' && looseUpload.data.media.mime === 'video/mp4' && looseUpload.data.media.poster === null,
        'Station MP4 uploads without a poster');
      const looseId = looseUpload.data.media.id;
      check(looseUpload.data.station.media.some((m) => m.id === looseId && m.inPlaylist === false) && !looseUpload.data.station.items.some((item) => item.mediaId === looseId),
        'addToPlaylist=false keeps the upload in the library but out of the playlist');

      /* -- Audio uploads: cover, fields, generic file+kind, sniffed mimes -- */
      const mp3Upload = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        audio: mp3Bytes, filename: 'tone.mp3', type: 'audio/mpeg', cover: true,
        fields: { title: 'Tone One', artist: 'Saber', duration: '2' },
      }));
      check(mp3Upload.status === 201, `creator can upload a Station audio track (got ${mp3Upload.status} ${JSON.stringify(mp3Upload.data)})`);
      const mediaMp3 = mp3Upload.data.media;
      check(mediaMp3.kind === 'audio' && mediaMp3.mime === 'audio/mpeg' && mediaMp3.size === mp3Bytes.length && mediaMp3.duration === 2,
        'Station audio stores kind, mime, size and duration');
      check(mediaMp3.title === 'Tone One' && mediaMp3.artist === 'Saber' && mediaMp3.url.startsWith('/img/stationaudio_') && mediaMp3.url.endsWith('.mp3') && mediaMp3.poster.startsWith('/img/stationcover_'),
        'Station audio stores title, artist, audio key and cover key');
      check(mp3Upload.data.station.items.some((item) => item.key === `media:${mediaMp3.id}` && item.kind === 'audio' && item.title === 'Tone One' && item.artist === 'Saber'),
        'uploaded audio appears in the mixed playlist with title and artist');
      const audioFull = await serve(bob, mediaMp3.url);
      check(audioFull.status === 200 && (audioFull.headers.get('content-type') || '').startsWith('audio/mpeg') && bytesEqual(audioFull.body, mp3Bytes),
        'Station audio is served as audio/mpeg with the exact bytes');
      const audioCover = await serve(bob, mediaMp3.poster);
      check(audioCover.status === 200 && bytesEqual(audioCover.body, POSTER_PNG), 'Station audio cover is served');
      const m4aUpload = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        file: m4aBytes, kind: 'audio', filename: 'tone.m4a', type: 'audio/mp4',
        fields: { title: 'Tone Two', addToPlaylist: 'false' },
      }));
      check(m4aUpload.status === 201 && m4aUpload.data.media.kind === 'audio' && m4aUpload.data.media.mime === 'audio/mp4' && m4aUpload.data.media.url.endsWith('.m4a') && m4aUpload.data.media.poster === null,
        'generic file + kind=audio accepts M4A and sniffs audio/mp4');
      const oggUpload = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        audio: fixture('tone.ogg'), filename: 'tone.ogg', type: 'audio/ogg', fields: { title: 'Tone OGG', addToPlaylist: 'false' },
      }));
      check(oggUpload.status === 201 && oggUpload.data.media.mime === 'audio/ogg', 'OGG audio is sniffed as audio/ogg');
      const wavUpload = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        audio: fixture('tone.wav'), filename: 'tone.wav', type: 'audio/wav', fields: { title: 'Tone WAV', addToPlaylist: 'false' },
      }));
      check(wavUpload.status === 201 && wavUpload.data.media.mime === 'audio/wav', 'WAV audio is sniffed as audio/wav');
      const webmAudioUpload = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        audio: fixture('tone.webm'), filename: 'tone.webm', type: 'audio/webm', fields: { title: 'Tone WEBM', addToPlaylist: 'false' },
      }));
      check(webmAudioUpload.status === 201 && webmAudioUpload.data.media.mime === 'audio/webm', 'WEBM audio is sniffed as audio/webm');
      const aacUpload = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        audio: fixture('tone.aac'), filename: 'tone.aac', type: 'audio/aac', fields: { title: 'Tone AAC', addToPlaylist: 'false' },
      }));
      check(aacUpload.status === 201 && aacUpload.data.media.mime === 'audio/aac', 'AAC audio is sniffed as audio/aac');

      /* -- Rejections: limits, types, HEVC MOV, titles -- */
      const rowsBeforeReject = inspect.prepare('SELECT COUNT(*) AS n FROM station_media').get().n;
      const rejectUpload = async (label, form, status, message, code) => {
        const res = await creator.call('POST', '/api/creator/station/media', form);
        check(res.status === status && res.data && res.data.error === message
          && (code === undefined || res.data.code === code),
        `Station upload rejection: ${label} (got ${res.status} ${JSON.stringify(res.data)})`);
      };
      await rejectUpload('audio without title', stationMediaForm({ audio: mp3Bytes, filename: 'tone.mp3', type: 'audio/mpeg' }), 400, 'Give your track a name.');
      await rejectUpload('audio with non-audio bytes', stationMediaForm({ audio: Buffer.from('this is definitely not audio data'), filename: 'fake.mp3', type: 'audio/mpeg', fields: { title: 'Fake' } }), 400,
        'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.');
      await rejectUpload('audio over 5 MB', stationMediaForm({ audio: Buffer.concat([mp3Bytes, Buffer.alloc(MAX_STATION_AUDIO_BYTES)]), filename: 'big.mp3', type: 'audio/mpeg', fields: { title: 'Big audio' } }), 413,
        'That audio track is too large. Please pick one under 5 MB.');
      await rejectUpload('video over 25 MB', stationMediaForm({ video: Buffer.concat([mp4Bytes, Buffer.alloc(MAX_STATION_VIDEO_BYTES)]), filename: 'big.mp4' }), 413,
        STATION_VIDEO_TOO_LARGE_MESSAGE, STATION_ERROR_CODES.VIDEO_TOO_LARGE);
      await rejectUpload('HEVC MOV', stationMediaForm({ video: fixture('hevc.mov'), filename: 'hevc.mov', type: 'video/quicktime', fields: { title: 'HEVC' } }), 400,
        'HEVC (H.265) video is not supported because many browsers cannot play it. Please export as H.264 (MP4 or MOV) and try again.',
        STATION_ERROR_CODES.UNSUPPORTED_VIDEO);
      const bothForm = stationMediaForm({ video: mp4Bytes, filename: 'clip.mp4', fields: { title: 'Both' } });
      bothForm.append('audio', new Blob([mp3Bytes], { type: 'audio/mpeg' }), 'tone.mp3');
      await rejectUpload('video and audio together', bothForm, 400, 'Upload one video or one audio track at a time.');
      await rejectUpload('generic file without kind', stationMediaForm({ file: m4aBytes, filename: 'tone.m4a', type: 'audio/mp4', fields: { title: 'No kind' } }), 400,
        'Choose whether to upload a video or an audio track.');
      await rejectUpload('no file at all', stationMediaForm({ fields: { title: 'Empty' } }), 400, 'Please choose a video or audio file.');
      const jsonUpload = await creator.call('POST', '/api/creator/station/media', { title: 'JSON' });
      check(jsonUpload.status === 400 && jsonUpload.data.error === 'Expected an upload.', 'Station upload requires multipart form data');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM station_media').get().n === rowsBeforeReject, 'rejected Station uploads store no station_media rows');

      /* -- Station video limit is 25 MiB while Video Posts stay at 15 MB -- */
      check(MAX_STATION_VIDEO_BYTES === 25 * 1024 * 1024 && MAX_POST_VIDEO_BYTES === 15 * 1024 * 1024,
        'Station video limit is 25 MiB and the Video Post limit stays 15 MB');
      const beforeMax = await creator.call('GET', '/api/creator/station');
      const maxStationBytes = paddedMp4(mp4Bytes, MAX_STATION_VIDEO_BYTES);
      const maxStationUpload = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        video: maxStationBytes, filename: 'max25.mp4', poster: true,
        fields: { title: 'Exact 25 MiB', addToPlaylist: 'false' },
      }));
      check(maxStationUpload.status === 201, `Station accepts an exact 25 MiB video (got ${maxStationUpload.status} ${JSON.stringify(maxStationUpload.data)})`);
      const maxMedia = maxStationUpload.data.media;
      const maxMediaKey = maxMedia.url.split('/').pop();
      check(maxMedia.kind === 'video' && maxMedia.size === MAX_STATION_VIDEO_BYTES && maxMedia.mime === 'video/mp4'
        && maxMedia.title === 'Exact 25 MiB' && maxMedia.poster, '25 MiB Station video stores accurate metadata and poster');
      check(maxStationUpload.data.station.usedBytes === beforeMax.data.usedBytes + MAX_STATION_VIDEO_BYTES + POSTER_PNG.length,
        '25 MiB Station video accounts for media and poster bytes');
      if (TARGET === 'cf') { cfQueryCount = 0; cfQueryLog = []; }
      const maxFull = await serve(bob, maxMedia.url);
      check(maxFull.status === 200 && maxFull.body.length === MAX_STATION_VIDEO_BYTES && bytesEqual(maxFull.body, maxStationBytes),
        '25 MiB Station video is served back byte-for-byte');
      if (TARGET === 'cf') {
        check(cfQueryCount <= 50 && !cfQueryLog.some((sql) => /BETWEEN|SELECT part, bytes/.test(sql)),
          `no-Range 25 MiB legacy-part video streams one part per D1 query (used ${cfQueryCount} queries)`);
      }
      const maxRange = await serve(bob, maxMedia.url, { range: 'bytes=1499990-1500030' });
      check(maxRange.status === 206 && bytesEqual(maxRange.body, maxStationBytes.subarray(1499990, 1500031)),
        '25 MiB Station video supports ranges across D1 chunk boundaries');
      const maxClamp = await serve(bob, maxMedia.url, { range: 'bytes=1048576-' });
      check(maxClamp.status === 206 && maxClamp.headers.get('content-range') === `bytes 1048576-2097151/${MAX_STATION_VIDEO_BYTES}`
        && maxClamp.headers.get('content-length') === '1048576'
        && maxClamp.body.length === 1048576 && bytesEqual(maxClamp.body, maxStationBytes.subarray(1048576, 2097152)),
      'open-ended Range on a 25 MiB legacy-part video is clamped to 1 MiB across the 1.5 MB part boundary');
      const maxSuffixClamp = await serve(bob, maxMedia.url, { range: 'bytes=-5000000' });
      const suffixStart = MAX_STATION_VIDEO_BYTES - 1048576;
      check(maxSuffixClamp.status === 206 && maxSuffixClamp.headers.get('content-range') === `bytes ${suffixStart}-${MAX_STATION_VIDEO_BYTES - 1}/${MAX_STATION_VIDEO_BYTES}`
        && maxSuffixClamp.body.length === 1048576 && bytesEqual(maxSuffixClamp.body, maxStationBytes.subarray(suffixStart)),
      'oversized suffix Range is clamped to the final 1 MiB');
      const maxClampHead = await serve(bob, maxMedia.url, { range: 'bytes=0-' }, 'HEAD');
      check(maxClampHead.status === 206 && maxClampHead.body.length === 0
        && maxClampHead.headers.get('content-range') === `bytes 0-1048575/${MAX_STATION_VIDEO_BYTES}`
        && maxClampHead.headers.get('content-length') === '1048576',
      'HEAD with open-ended Range reports the clamped 1 MiB Content-Range without a body');
      if (TARGET === 'cf') {
        const maxMeta = inspect.prepare('SELECT size FROM uploads WHERE key = ?').get(maxMediaKey);
        const maxParts = inspect.prepare('SELECT part, length(bytes) AS n FROM upload_parts WHERE key = ? ORDER BY part ASC').all(maxMediaKey);
        const expectedParts = Math.ceil(MAX_STATION_VIDEO_BYTES / 1_500_000);
        check(maxMeta && Number(maxMeta.size) === MAX_STATION_VIDEO_BYTES
          && maxParts.length === expectedParts
          && maxParts.every((row, index) => Number(row.part) === index && Number(row.n) > 0)
          && maxParts.reduce((sum, row) => sum + Number(row.n), 0) === MAX_STATION_VIDEO_BYTES,
        '25 MiB Station video is stored as ordered D1 parts with an exact size');
      } else {
        const maxPath = join(work, 'data', 'uploads', maxMediaKey);
        check(existsSync(maxPath) && statSync(maxPath).size === MAX_STATION_VIDEO_BYTES,
          '25 MiB Station video is stored on disk with an exact size');
      }
      const delMax = await creator.call('DELETE', `/api/creator/station/media/${maxMedia.id}`);
      check(delMax.status === 200 && delMax.data.station.usedBytes === maxStationUpload.data.station.usedBytes - (MAX_STATION_VIDEO_BYTES + POSTER_PNG.length),
        'deleting the 25 MiB Station video frees its bytes');
      if (TARGET === 'cf') {
        check(!inspect.prepare('SELECT 1 AS x FROM uploads WHERE key = ?').get(maxMediaKey)
          && inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(maxMediaKey).n === 0,
        'deleting the 25 MiB Station video leaves no D1 upload or parts rows');
      } else {
        check(!existsSync(join(work, 'data', 'uploads', maxMediaKey)), 'deleting the 25 MiB Station video removes its file');
      }

      /* -- Request body beyond the multipart ceiling returns a clean 413 -- */
      const overServerBytes = Buffer.alloc(MAX_STATION_UPLOAD_BYTES + 1024);
      const overServer = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        video: overServerBytes, filename: 'huge.mp4', fields: { title: 'Over server cap' },
      }));
      check(overServer.status === 413 && overServer.data && overServer.data.code === STATION_ERROR_CODES.UPLOAD_TOO_LARGE
        && overServer.data.error === UPLOAD_TOO_LARGE_MESSAGE,
      `upload beyond the multipart limit returns a structured 413 (got ${overServer.status} ${JSON.stringify(overServer.data)})`);
      check(inspect.prepare("SELECT COUNT(*) AS n FROM station_media WHERE title = 'Over server cap'").get().n === 0,
        'oversize request stores no station_media row');

      /* -- Storage failures return a structured code and leave nothing behind -- */
      const rowsBeforeStorageFail = inspect.prepare('SELECT COUNT(*) AS n FROM station_media').get().n;
      let storageFail;
      if (TARGET === 'cf') {
        inspect.exec('ALTER TABLE uploads RENAME TO uploads_tmp');
        try {
          storageFail = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
            video: mp4Bytes, filename: 'fail.mp4', fields: { title: 'Storage failure' },
          }));
        } finally {
          inspect.exec('ALTER TABLE uploads_tmp RENAME TO uploads');
        }
      } else {
        const uploadsDir = join(work, 'data', 'uploads');
        const uploadsTmp = join(work, 'data', 'uploads_tmp');
        renameSync(uploadsDir, uploadsTmp);
        try {
          storageFail = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
            video: mp4Bytes, filename: 'fail.mp4', fields: { title: 'Storage failure' },
          }));
        } finally {
          renameSync(uploadsTmp, uploadsDir);
        }
      }
      check(storageFail.status === 500 && storageFail.data && storageFail.data.code === STATION_ERROR_CODES.UPLOAD_STORAGE_FAILED
        && storageFail.data.error === UPLOAD_STORAGE_FAILED_MESSAGE,
      `storage failure returns UPLOAD_STORAGE_FAILED (got ${storageFail.status} ${JSON.stringify(storageFail.data)})`);
      check(inspect.prepare('SELECT COUNT(*) AS n FROM station_media').get().n === rowsBeforeStorageFail
        && inspect.prepare("SELECT COUNT(*) AS n FROM station_media WHERE title = 'Storage failure'").get().n === 0,
      'storage failure stores no station_media row');

      /* -- 100 MB Station cap -- */
      const beforeCap = await creator.call('GET', '/api/creator/station');
      const fillerBytes = Math.max(0, MAX_STATION_MEDIA_BYTES - beforeCap.data.usedBytes - 100);
      const filler = inspect.prepare(
        `INSERT INTO station_media (user_id, kind, media_key, media_mime, media_size, duration, width, height, image_key, image_size, title, artist, created_at)
         VALUES (?, 'video', 'synthetic-cap-filler.mp4', 'video/mp4', ?, 1, 160, 120, NULL, 0, 'Cap filler', '', ?)`,
      ).run(creatorUser.id, fillerBytes, Date.now());
      const fillerId = Number(filler.lastInsertRowid);
      const capView = await creator.call('GET', '/api/creator/station');
      check(capView.data.usedBytes === MAX_STATION_MEDIA_BYTES - 100 && capView.data.remainingBytes === 100, 'usedBytes and remainingBytes reflect the 100 MB cap');
      const capReject = await creator.call('POST', '/api/creator/station/media', stationMediaForm({
        audio: mp3Bytes, filename: 'tone.mp3', type: 'audio/mpeg', fields: { title: 'Over cap' },
      }));
      check(capReject.status === 413 && capReject.data.error === STATION_FULL_MESSAGE
        && capReject.data.code === STATION_ERROR_CODES.STATION_STORAGE_FULL,
      'upload above the 100 MB Station cap is refused with a clear message and code');
      check(inspect.prepare("SELECT COUNT(*) AS n FROM station_media WHERE title = 'Over cap'").get().n === 0, 'cap-refused upload stores no station_media row');
      inspect.prepare('DELETE FROM station_media WHERE id = ?').run(fillerId);

      /* -- Mixed ordered playlist: posts + Station uploads -- */
      const mixed = await creator.call('PUT', '/api/creator/station', {
        items: [
          `media:${mediaMp3.id}`,
          { source: 'post', id: vidMp4.id },
          { mediaId: mediaMov.id },
          `post:${vidWebm.id}`,
        ],
      });
      check(mixed.status === 200, `creator can save a mixed playlist (got ${mixed.status} ${JSON.stringify(mixed.data)})`);
      check(JSON.stringify(mixed.data.items.map((item) => item.key)) === JSON.stringify([
        `media:${mediaMp3.id}`, `post:${vidMp4.id}`, `media:${mediaMov.id}`, `post:${vidWebm.id}`,
      ]), 'mixed playlist keeps the requested order across audio, post video and Station video');
      check(JSON.stringify(mixed.data.items.map((item) => item.kind)) === JSON.stringify(['audio', 'video', 'video', 'video']), 'mixed playlist reports each item kind');
      check(JSON.stringify(mixed.data.selectedPostIds) === JSON.stringify([vidMp4.id, vidWebm.id])
        && JSON.stringify(mixed.data.selectedMediaIds) === JSON.stringify([mediaMp3.id, mediaMov.id]),
        'selectedPostIds and selectedMediaIds split the mixed playlist');
      check(mixed.data.startedAt === startedAt2, 'saving a mixed playlist does not reset startedAt');
      const mirrorRows = inspect.prepare('SELECT post_id, position FROM station_videos WHERE user_id = ? ORDER BY position ASC').all(creatorUser.id);
      check(mirrorRows.length === 2 && Number(mirrorRows[0].post_id) === vidMp4.id && Number(mirrorRows[0].position) === 1
        && Number(mirrorRows[1].post_id) === vidWebm.id && Number(mirrorRows[1].position) === 3,
        'legacy station_videos mirrors only post entries with playlist positions');
      const playlistRows = inspect.prepare('SELECT source, post_id, media_id, position FROM station_playlist WHERE user_id = ? ORDER BY position ASC').all(creatorUser.id);
      check(playlistRows.length === 4 && playlistRows.every((row, i) => Number(row.position) === i), 'station_playlist stores four ordered rows');
      const mixedView = await bob.call('GET', '/api/station');
      check(JSON.stringify(mixedView.data.items.map((item) => item.key)) === JSON.stringify(mixed.data.items.map((item) => item.key)), 'viewer receives the same mixed playlist order');
      check(JSON.stringify(mixedView.data.videos.map((video) => video.id)) === JSON.stringify([vidMp4.id, vidWebm.id]), 'legacy videos list keeps post videos only');
      const expectedTotal = 2 + 2.008 + mediaMov.duration + 2;
      check(Math.abs(mixedView.data.totalDuration - expectedTotal) < 0.05, 'totalDuration sums post and Station media durations');
      const firstAudio = mixedView.data.items[0];
      check(firstAudio.source === 'media' && firstAudio.kind === 'audio' && firstAudio.mediaId === mediaMp3.id && firstAudio.title === 'Tone One'
        && firstAudio.artist === 'Saber' && firstAudio.caption === 'Tone One' && firstAudio.url === mediaMp3.url && firstAudio.poster === mediaMp3.poster
        && firstAudio.position === 0 && firstAudio.duration === 2, 'viewer audio item carries title, artist, url, cover and duration');
      const postVideoItem = mixedView.data.items[1];
      check(postVideoItem.source === 'post' && postVideoItem.kind === 'video' && postVideoItem.postId === vidMp4.id && postVideoItem.id === vidMp4.id
        && postVideoItem.key === `post:${vidMp4.id}` && postVideoItem.url === vidMp4.url && postVideoItem.poster === vidMp4.poster && postVideoItem.position === 1,
        'viewer post item carries legacy video url, poster and caption');

      /* -- Invalid mixed playlist refs are rejected without changes -- */
      const badItemsList = await creator.call('PUT', '/api/creator/station', { items: 'nope' });
      check(badItemsList.status === 400 && badItemsList.data.error === 'Station items must be a list.', 'items must be a list');
      const badMediaRef = await creator.call('PUT', '/api/creator/station', { items: [{ source: 'media', id: 999999 }] });
      check(badMediaRef.status === 400 && badMediaRef.data.error === 'That item is not available for the Station.', 'unknown Station media id is rejected');
      const badRefText = await creator.call('PUT', '/api/creator/station', { items: ['media:not-a-number'] });
      check(badRefText.status === 400 && badRefText.data.error === 'That item is not available for the Station.', 'malformed item reference is rejected');
      const textOnlyPost2 = await creator.call('POST', '/api/posts', { caption: 'Not a Station video' });
      const textOnlyPost2Id = textOnlyPost2.data.post.id;
      const badPostRef = await creator.call('PUT', '/api/creator/station', { items: [{ source: 'post', id: textOnlyPost2Id }] });
      check(badPostRef.status === 400 && badPostRef.data.error === 'That video is not available for the Station.', 'post without video is rejected in a mixed playlist');
      await creator.call('DELETE', `/api/posts/${textOnlyPost2Id}`);
      const afterBadRefs = await creator.call('GET', '/api/creator/station');
      check(JSON.stringify(afterBadRefs.data.items.map((item) => item.key)) === JSON.stringify(mixed.data.items.map((item) => item.key)), 'failed mixed playlist updates change nothing');

      /* -- Duplicates, playlist alias and removal keep both tables in sync -- */
      const dedupeMixed = await creator.call('PUT', '/api/creator/station', {
        playlist: [`media:${mediaMp3.id}`, `media:${mediaMp3.id}`, `post:${vidMp4.id}`, `post:${vidMp4.id}`],
      });
      check(dedupeMixed.status === 200 && dedupeMixed.data.items.length === 2
        && JSON.stringify(dedupeMixed.data.selectedMediaIds) === JSON.stringify([mediaMp3.id])
        && JSON.stringify(dedupeMixed.data.selectedPostIds) === JSON.stringify([vidMp4.id]),
        'playlist alias accepts mixed refs and ignores duplicates');
      const removePost = await creator.call('PUT', '/api/creator/station', {
        items: [`media:${mediaMp3.id}`, `media:${mediaMov.id}`, `post:${vidWebm.id}`],
      });
      check(removePost.status === 200 && removePost.data.selectedPostIds.length === 1 && removePost.data.selectedPostIds[0] === vidWebm.id,
        'removing a post item from the playlist updates selectedPostIds');
      const mirrorAfterRemove = inspect.prepare('SELECT post_id FROM station_videos WHERE user_id = ?').all(creatorUser.id).map((row) => Number(row.post_id));
      check(mirrorAfterRemove.length === 1 && mirrorAfterRemove[0] === vidWebm.id, 'removing a post from the playlist also removes its station_videos mirror');
      const migrationText = readFileSync(join(ROOT, 'migrations', '20261230_station_media_music.sql'), 'utf8');
      const backfillSql = migrationText.slice(migrationText.indexOf('INSERT OR IGNORE INTO station_playlist')).trim();
      inspect.exec(backfillSql);
      const restored = inspect.prepare("SELECT COUNT(*) AS n FROM station_playlist WHERE user_id = ? AND source = 'post' AND post_id = ?").get(creatorUser.id, vidMp4.id).n;
      check(restored === 0, 're-running the legacy backfill cannot restore a removed post item');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM station_playlist WHERE user_id = ?').get(creatorUser.id).n === 3, 're-running the backfill adds no duplicate rows');
      const restoreMixed = await creator.call('PUT', '/api/creator/station', {
        items: [`media:${mediaMp3.id}`, `media:${mediaMov.id}`, `post:${vidMp4.id}`, `post:${vidWebm.id}`],
      });
      check(restoreMixed.status === 200 && restoreMixed.data.items.length === 4, 'mixed playlist can be restored after backfill check');

      /* -- Deleting Station media removes rows and files -- */
      const unknownDelete = await creator.call('DELETE', '/api/creator/station/media/999999');
      check(unknownDelete.status === 404 && unknownDelete.data.error === 'That Station media is gone.', 'deleting unknown Station media returns 404');
      const bobDelete = await bob.call('DELETE', `/api/creator/station/media/${looseId}`);
      check(bobDelete.status === 403 && bobDelete.data.error === 'Only the creator can manage Station media.', 'non-creator cannot delete Station media');
      inspect.prepare('UPDATE users SET is_creator = 1 WHERE id = ?').run(b.id);
      let foreignDelete;
      try {
        foreignDelete = await bob.call('DELETE', `/api/creator/station/media/${looseId}`);
      } finally {
        inspect.prepare('UPDATE users SET is_creator = 0 WHERE id = ?').run(b.id);
      }
      check(foreignDelete.status === 403 && foreignDelete.data.error === 'That is not your Station media.', 'another creator account cannot delete someone else\'s Station media');
      const beforeDelLoose = await creator.call('GET', '/api/creator/station');
      const looseUrl = looseUpload.data.media.url;
      const delLoose = await creator.call('DELETE', `/api/creator/station/media/${looseId}`);
      check(delLoose.status === 200 && delLoose.data.ok === true && delLoose.data.deleted === looseId, 'creator can delete library-only Station media');
      check(!delLoose.data.station.media.some((m) => m.id === looseId)
        && delLoose.data.station.usedBytes === beforeDelLoose.data.usedBytes - looseUpload.data.media.size, 'deleting library-only Station media frees its bytes');
      check((await serve(bob, looseUrl)).status === 404, 'deleting Station media removes its file');
      const beforeDelMp3 = await creator.call('GET', '/api/creator/station');
      const delMp3 = await creator.call('DELETE', `/api/creator/station/media/${mediaMp3.id}`);
      check(delMp3.status === 200 && !delMp3.data.station.media.some((m) => m.id === mediaMp3.id), 'deleting Station audio removes it from the library');
      check(!delMp3.data.station.items.some((item) => item.mediaId === mediaMp3.id) && !delMp3.data.station.selectedMediaIds.includes(mediaMp3.id),
        'deleting Station audio removes its playlist entry');
      check(delMp3.data.station.usedBytes === beforeDelMp3.data.usedBytes - (mp3Bytes.length + POSTER_PNG.length), 'deleting Station audio frees its media and cover bytes');
      check(inspect.prepare("SELECT COUNT(*) AS n FROM station_playlist WHERE source = 'media' AND media_id = ?").get(mediaMp3.id).n === 0, 'playlist row for deleted Station audio is gone');
      check((await serve(bob, mediaMp3.url)).status === 404 && (await serve(bob, mediaMp3.poster)).status === 404, 'deleting Station audio removes its audio and cover files');
      const delAgain = await creator.call('DELETE', `/api/creator/station/media/${mediaMp3.id}`);
      check(delAgain.status === 404, 'deleting Station audio twice returns 404');

      /* -- Deleting a post removes its playlist row and legacy mirror -- */
      const tempPostRes = await creator.call('POST', '/api/posts', videoForm({ video: mp4Bytes, filename: 'temp-station.mp4', caption: 'Temporary Station post' }));
      const tempPostId = tempPostRes.data.post.id;
      const addTempPost = await creator.call('PUT', '/api/creator/station', {
        items: [`post:${tempPostId}`, `media:${mediaMov.id}`, `post:${vidMp4.id}`],
      });
      check(addTempPost.status === 200 && addTempPost.data.selectedPostIds.includes(tempPostId), 'new video post can join the mixed playlist');
      const delTempPost = await creator.call('DELETE', `/api/posts/${tempPostId}`);
      check(delTempPost.status === 200, 'deleting a Station-selected video post still works');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM station_playlist WHERE post_id = ?').get(tempPostId).n === 0, 'deleting a post removes its station_playlist row');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM station_videos WHERE post_id = ?').get(tempPostId).n === 0, 'deleting a post removes its station_videos mirror');
      const afterPostDelete = await creator.call('GET', '/api/creator/station');
      check(JSON.stringify(afterPostDelete.data.items.map((item) => item.key)) === JSON.stringify([`media:${mediaMov.id}`, `post:${vidMp4.id}`]),
        'remaining mixed playlist keeps order after a post deletion');
      check(JSON.stringify(afterPostDelete.data.selectedPostIds) === JSON.stringify([vidMp4.id]), 'selectedPostIds updates after post deletion');

      /* -- Orphan cleanup never removes files still used by Station media -- */
      const mediaKeyMov = inspect.prepare('SELECT media_key, image_key FROM station_media WHERE id = ?').get(mediaMov.id);
      const cleanupConversation = await bob.call('POST', '/api/conversations', { username: 'v10creator' });
      check(cleanupConversation.status === 200, 'conversation for cleanup probe opens');
      const convId = cleanupConversation.data.conversation.id;
      const uploadProbe = await bob.raw('POST', '/api/uploads', POSTER_PNG, {
        'x-file-kind': 'image', 'x-file-name': 'probe.png', 'content-type': 'image/png',
      });
      const uploadProbeData = await uploadProbe.json();
      check(uploadProbe.status === 201 && !!uploadProbeData.key, 'probe attachment uploads');
      const probeMsg = await bob.call('POST', `/api/conversations/${convId}/messages`, {
        body: 'cleanup probe',
        attachment: { key: uploadProbeData.key, kind: 'image', name: 'probe.png', size: POSTER_PNG.length },
      });
      check((probeMsg.status === 201 || probeMsg.status === 200) && probeMsg.data && probeMsg.data.message, `cleanup probe message sends (got ${probeMsg.status} ${JSON.stringify(probeMsg.data)})`);
      const probeMsgId = probeMsg.data.message.id;
      inspect.prepare('UPDATE message_attachments SET key = ?, thumb = ? WHERE message_id = ?').run(mediaKeyMov.media_key, mediaKeyMov.image_key, probeMsgId);
      const delProbeMsg = await bob.call('DELETE', `/api/messages/${probeMsgId}`);
      check(delProbeMsg.status === 200, 'cleanup probe message deletes');
      const stillMov = await serve(bob, mediaMov.url);
      const stillPoster = await serve(bob, mediaMov.poster);
      check(stillMov.status === 200 && bytesEqual(stillMov.body, movBytes) && stillPoster.status === 200 && bytesEqual(stillPoster.body, POSTER_PNG),
        'uploadReferenced cleanup keeps Station media and poster files');

      const cleanupConv2 = await bob.call('POST', '/api/conversations', { username: 'v10creator' });
      const conv2Id = cleanupConv2.data.conversation.id;
      const uploadProbe2 = await bob.raw('POST', '/api/uploads', POSTER_PNG, {
        'x-file-kind': 'image', 'x-file-name': 'probe2.png', 'content-type': 'image/png',
      });
      const uploadProbe2Data = await uploadProbe2.json();
      const probeMsg2 = await bob.call('POST', `/api/conversations/${conv2Id}/messages`, {
        body: 'cleanup probe 2',
        attachment: { key: uploadProbe2Data.key, kind: 'image', name: 'probe2.png', size: POSTER_PNG.length },
      });
      check((probeMsg2.status === 201 || probeMsg2.status === 200) && probeMsg2.data && probeMsg2.data.message, `second cleanup probe message sends (got ${probeMsg2.status})`);
      const probeMsg2Id = probeMsg2.data.message.id;
      inspect.prepare('UPDATE message_attachments SET key = ?, thumb = ? WHERE message_id = ?').run(mediaKeyMov.media_key, mediaKeyMov.image_key, probeMsg2Id);
      const delProbeConv = await bob.call('DELETE', `/api/conversations/${conv2Id}`);
      check(delProbeConv.status === 200, 'cleanup probe conversation deletes');
      const stillMov2 = await serve(bob, mediaMov.url);
      const stillPoster2 = await serve(bob, mediaMov.poster);
      check(stillMov2.status === 200 && bytesEqual(stillMov2.body, movBytes) && stillPoster2.status === 200 && bytesEqual(stillPoster2.body, POSTER_PNG),
        'purge/filter cleanup keeps Station media and poster files');

      /* -- Export includes Station media, cover and playlist -- */
      const stationExport = await creator.call('POST', '/api/me/exports', {});
      check(stationExport.status === 201 && stationExport.data.export.status === 'ready', 'creator can request an export with Station media');
      const stationZipRes = await creator.raw('GET', `/api/me/exports/${stationExport.data.export.id}/download`);
      const stationZip = Buffer.from(await stationZipRes.arrayBuffer());
      check(stationZipRes.status === 200 && stationZip.includes(Buffer.from('station.json')), 'export archive includes station.json');
      check(stationZip.includes(Buffer.from(`media/${mediaKeyMov.media_key}`)) && stationZip.includes(Buffer.from(`media/${mediaKeyMov.image_key}`)),
        'export archive includes Station media and poster files');
      const m4aKey = m4aUpload.data.media.url.split('/').pop();
      check(stationZip.includes(Buffer.from(`media/${m4aKey}`)), 'export archive includes every Station audio file');

      /* -- Deleting an account removes its Station media rows and files -- */
      inspect.prepare('UPDATE users SET is_creator = 1 WHERE id = ?').run(v2.id);
      let viewerStationTrack;
      try {
        viewerStationTrack = await viewer2.call('POST', '/api/creator/station/media', stationMediaForm({
          audio: fixture('tone.ogg'), filename: 'tone.ogg', type: 'audio/ogg', fields: { title: 'Viewer track', addToPlaylist: 'false' },
        }));
      } finally {
        inspect.prepare('UPDATE users SET is_creator = 0 WHERE id = ?').run(v2.id);
      }
      check(viewerStationTrack.status === 201 && viewerStationTrack.data.media.kind === 'audio', 'temporary creator account can upload Station audio');
      const viewerMedia = viewerStationTrack.data.media;
      const viewerDelete = await viewer2.call('DELETE', '/api/me', { password: 'correct-horse-battery', username: 'v10viewer' });
      check(viewerDelete.status === 200 && viewerDelete.data.deleted === true, 'account with Station media can be deleted');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM station_media WHERE user_id = ?').get(v2.id).n === 0
        && inspect.prepare('SELECT COUNT(*) AS n FROM station_playlist WHERE user_id = ?').get(v2.id).n === 0, 'account deletion removes its Station media and playlist rows');
      check((await serve(bob, viewerMedia.url)).status === 404, 'account deletion removes its Station media bytes');
    }
  }
  console.log('ok  video posts: creator-only, codec/size validation, serving + ranges, chunked storage, export, quotes, moderation');
  console.log('ok  station: auth, order/selection, clock reset rules, visibility, mutes, deletes, single/empty');
  console.log('ok  station media: MOV/audio uploads separate from posts, limits + 100 MB cap, mixed playlist, mirrors, cleanup, export');

  /* ------------- Resumable (chunked) Station uploads ---------------- */
  {
    const chunkMp4 = fixture('h264-aac.mp4');
    const chunkMp3 = fixture('tone.mp3');
    const POSTER_DATA_URL = `data:image/png;base64,${POSTER_PNG.toString('base64')}`;
    const jsonRes = async (response) => {
      const text = await response.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      return { status: response.status, data };
    };
    const initUpload = (client, body) => client.call('POST', '/api/creator/station/media/upload/init', body);
    const uploadStatus = (client, id) => client.call('GET', `/api/creator/station/media/upload/${id}`);
    const putPart = async (client, id, part, bytes, headers = {}) => jsonRes(await client.raw(
      'PUT', `/api/creator/station/media/upload/${id}/part/${part}`, bytes,
      { 'content-type': 'application/octet-stream', ...headers },
    ));
    const completeUpload = (client, id, body = {}) => client.call('POST', `/api/creator/station/media/upload/${id}/complete`, body);
    const cancelUpload = (client, id) => client.call('DELETE', `/api/creator/station/media/upload/${id}`);
    const uploadAllParts = async (client, session, bytes) => {
      const results = [];
      for (let part = 0; part < session.partCount; part += 1) {
        const start = part * session.partSize;
        const end = Math.min(bytes.length, start + session.partSize);
        results.push(await putPart(client, session.uploadId, part, bytes.subarray(start, end)));
      }
      return results;
    };
    const pendingDir = (storageKey) => join(work, 'data', '.station-uploads', storageKey);

    /* -- Auth, declaration validation, no bytes stored before init succeeds -- */
    const guestInit = await initUpload(new Client(), { kind: 'video', filename: 'clip.mp4', type: 'video/mp4', size: chunkMp4.length });
    check(guestInit.status === 401, 'guest cannot init a Station upload');
    const bobInit = await initUpload(bob, { kind: 'video', filename: 'clip.mp4', type: 'video/mp4', size: chunkMp4.length });
    check(bobInit.status === 403 && bobInit.data.error === 'Only the creator can add Station media.', 'non-creator cannot init a Station upload');
    const badKindInit = await initUpload(creator, { kind: 'photo', filename: 'clip.mp4', type: 'video/mp4', size: 100 });
    check(badKindInit.status === 400 && badKindInit.data.code === STATION_ERROR_CODES.UPLOAD_INVALID
      && badKindInit.data.error === STATION_UPLOAD_INVALID_MESSAGE, 'init rejects an unknown kind');
    const badExtInit = await initUpload(creator, { kind: 'video', filename: 'clip.mkv', type: 'video/x-matroska', size: 100 });
    check(badExtInit.status === 400 && badExtInit.data.code === STATION_ERROR_CODES.UNSUPPORTED_VIDEO
      && badExtInit.data.error === 'Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.', 'init rejects an unsupported video extension');
    const badAudioInit = await initUpload(creator, { kind: 'audio', filename: 'track.flac', type: 'audio/flac', size: 100 });
    check(badAudioInit.status === 400 && badAudioInit.data.code === STATION_ERROR_CODES.UPLOAD_INVALID
      && badAudioInit.data.error === 'Please choose an MP3, M4A, OGG, WAV, WEBM or AAC file.', 'init rejects an unsupported audio extension');
    const bigVideoInit = await initUpload(creator, { kind: 'video', filename: 'big.mp4', type: 'video/mp4', size: MAX_STATION_VIDEO_BYTES + 1 });
    check(bigVideoInit.status === 413 && bigVideoInit.data.code === STATION_ERROR_CODES.VIDEO_TOO_LARGE
      && bigVideoInit.data.error === STATION_VIDEO_TOO_LARGE_MESSAGE, 'init rejects a video over 25 MiB before any bytes are sent');
    const bigAudioInit = await initUpload(creator, { kind: 'audio', filename: 'big.mp3', type: 'audio/mpeg', size: MAX_STATION_AUDIO_BYTES + 1 });
    check(bigAudioInit.status === 413 && bigAudioInit.data.code === STATION_ERROR_CODES.AUDIO_TOO_LARGE
      && bigAudioInit.data.error === STATION_AUDIO_TOO_LARGE_MESSAGE, 'init rejects audio over 5 MB before any bytes are sent');
    const zeroInit = await initUpload(creator, { kind: 'video', filename: 'empty.mp4', type: 'video/mp4', size: 0 });
    check(zeroInit.status === 400 && zeroInit.data.code === STATION_ERROR_CODES.UPLOAD_INVALID, 'init rejects a zero-size declaration');
    check(inspect.prepare('SELECT COUNT(*) AS n FROM station_upload_sessions').get().n === 0, 'rejected declarations create no upload session');

    /* -- Audio: one part, retried part, incomplete complete, poster, idempotency -- */
    const audioUsedBefore = (await creator.call('GET', '/api/creator/station')).data.usedBytes;
    const audioInit = await initUpload(creator, { kind: 'audio', filename: 'chunk-tone.mp3', type: 'audio/mpeg', size: chunkMp3.length });
    check(audioInit.status === 201 && audioInit.data.uploadId && audioInit.data.partSize === STATION_UPLOAD_PART_BYTES
      && audioInit.data.partCount === 1 && audioInit.data.size === chunkMp3.length
      && JSON.stringify(audioInit.data.missing) === JSON.stringify([0]) && audioInit.data.received.length === 0
      && audioInit.data.expiresAt > Date.now() + STATION_UPLOAD_SESSION_TTL_MS - 60000,
    `init returns a resumable session metadata (got ${audioInit.status} ${JSON.stringify(audioInit.data)})`);
    const audioId = audioInit.data.uploadId;
    const audioSessionRow = inspect.prepare('SELECT storage_key, status FROM station_upload_sessions WHERE id = ?').get(audioId);
    const audioStorageKey = audioSessionRow && audioSessionRow.storage_key;
    check(audioStorageKey && audioStorageKey.startsWith('stationtmp_') && audioSessionRow.status === 'uploading', 'init stores session metadata with a temporary storage key');
    const audioStatus0 = await uploadStatus(creator, audioId);
    check(audioStatus0.status === 200 && JSON.stringify(audioStatus0.data.missing) === JSON.stringify([0]) && audioStatus0.data.received.length === 0,
      'status reports all parts missing before upload');
    const pendingImg = await serve(bob, `/img/${audioStorageKey}`);
    const pendingPartImg = await serve(bob, `/img/${audioStorageKey}/0`);
    check(pendingImg.status === 404 && pendingPartImg.status === 404, 'pending upload bytes are not publicly served');
    const incompleteAudio = await completeUpload(creator, audioId, { title: 'Chunked tone' });
    check(incompleteAudio.status === 409 && incompleteAudio.data.code === STATION_ERROR_CODES.UPLOAD_INCOMPLETE
      && incompleteAudio.data.error === STATION_UPLOAD_INCOMPLETE_MESSAGE, 'complete before all parts returns 409 UPLOAD_INCOMPLETE');
    check(inspect.prepare("SELECT COUNT(*) AS n FROM station_media WHERE title = 'Chunked tone'").get().n === 0,
      'incomplete complete stores no station_media row');
    const audioWrongPart = await putPart(creator, audioId, 1, chunkMp3);
    check(audioWrongPart.status === 400 && audioWrongPart.data.code === STATION_ERROR_CODES.UPLOAD_PART_INVALID
      && audioWrongPart.data.error === STATION_UPLOAD_PART_INVALID_MESSAGE, 'out-of-range part index is rejected');
    const audioEmptyPart = await putPart(creator, audioId, 0, Buffer.alloc(0));
    check(audioEmptyPart.status === 400 && audioEmptyPart.data.code === STATION_ERROR_CODES.UPLOAD_PART_INVALID, 'empty part body is rejected');
    const audioShortPart = await putPart(creator, audioId, 0, chunkMp3.subarray(0, chunkMp3.length - 1));
    check(audioShortPart.status === 400 && audioShortPart.data.code === STATION_ERROR_CODES.UPLOAD_SIZE_MISMATCH
      && audioShortPart.data.error === STATION_UPLOAD_SIZE_MISMATCH_MESSAGE, 'part size mismatch is rejected with UPLOAD_SIZE_MISMATCH');
    const audioPart1 = await putPart(creator, audioId, 0, chunkMp3);
    const audioPart2 = await putPart(creator, audioId, 0, chunkMp3);
    check(audioPart1.status === 200 && audioPart2.status === 200 && audioPart1.data.part === 0
      && audioPart1.data.size === chunkMp3.length && audioPart2.data.uploadId === audioId,
    'valid part uploads and retried part upserts succeed');
    if (TARGET === 'cf') {
      check(inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(audioStorageKey).n === 1
        && !inspect.prepare('SELECT 1 AS x FROM uploads WHERE key = ?').get(audioStorageKey),
      'pending CF parts live only under upload_parts with no public uploads row');
    } else {
      check(existsSync(join(pendingDir(audioStorageKey), '0'))
        && !existsSync(join(work, 'data', 'uploads', audioStorageKey)),
      'pending Node parts live outside the public uploads directory');
    }
    const audioStatus1 = await uploadStatus(creator, audioId);
    check(audioStatus1.status === 200 && JSON.stringify(audioStatus1.data.received) === JSON.stringify([0])
      && audioStatus1.data.missing.length === 0, 'status reports the part received after retry');
    const audioNoTitle = await completeUpload(creator, audioId, { addToPlaylist: 'true' });
    check(audioNoTitle.status === 400 && audioNoTitle.data.error === 'Give your track a name.', 'audio completion still requires a title');
    const audioComplete = await completeUpload(creator, audioId, {
      title: 'Chunked tone', artist: 'Saber', duration: 2, cover: POSTER_DATA_URL,
    });
    check(audioComplete.status === 201, `chunked audio completes (got ${audioComplete.status} ${JSON.stringify(audioComplete.data)})`);
    const chunkAudioMedia = audioComplete.data.media;
    const chunkAudioKey = chunkAudioMedia.url.split('/').pop();
    const chunkAudioPosterKey = chunkAudioMedia.poster ? chunkAudioMedia.poster.split('/').pop() : '';
    check(chunkAudioMedia.kind === 'audio' && chunkAudioMedia.mime === 'audio/mpeg' && chunkAudioMedia.size === chunkMp3.length
      && chunkAudioMedia.title === 'Chunked tone' && chunkAudioMedia.artist === 'Saber' && chunkAudioMedia.duration === 2
      && chunkAudioMedia.url.startsWith('/img/stationaudio_') && chunkAudioMedia.poster.startsWith('/img/stationcover_'),
    'completed chunked audio exposes the same media shape as multipart uploads');
    check(audioComplete.data.station.usedBytes === audioUsedBefore + chunkMp3.length + POSTER_PNG.length
      && audioComplete.data.station.items.some((item) => item.key === `media:${chunkAudioMedia.id}`),
    'completed chunked audio updates Station usage and playlist');
    const servedAudio = await serve(bob, chunkAudioMedia.url);
    const servedAudioPoster = await serve(bob, chunkAudioMedia.poster);
    check(servedAudio.status === 200 && bytesEqual(servedAudio.body, chunkMp3), 'completed chunked audio is served byte-for-byte');
    check(servedAudioPoster.status === 200 && bytesEqual(servedAudioPoster.body, POSTER_PNG), 'completed chunked audio cover is served');
    if (TARGET === 'cf') {
      check(inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(audioStorageKey).n === 0
        && inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(chunkAudioKey).n === 1
        && Number(inspect.prepare('SELECT size FROM uploads WHERE key = ?').get(chunkAudioKey).size) === chunkMp3.length,
      'CF completion renames pending parts to the final key and records the final upload row');
    } else {
      const finalAudioPath = join(work, 'data', 'uploads', chunkAudioKey);
      check(existsSync(finalAudioPath) && statSync(finalAudioPath).size === chunkMp3.length
        && !existsSync(pendingDir(audioStorageKey))
        && existsSync(join(work, 'data', 'uploads', chunkAudioPosterKey)),
      'Node completion materializes final files and removes the pending session directory');
    }
    const audioCompleteAgain = await completeUpload(creator, audioId, { title: 'Chunked tone again' });
    check(audioCompleteAgain.status === 200 && audioCompleteAgain.data.media.id === chunkAudioMedia.id
      && inspect.prepare("SELECT COUNT(*) AS n FROM station_media WHERE title LIKE 'Chunked tone%'").get().n === 1,
    'repeating complete returns the existing media without creating a duplicate');
    const audioCancelDone = await cancelUpload(creator, audioId);
    const stillAudio = await serve(bob, chunkAudioMedia.url);
    check(audioCancelDone.status === 200 && audioCancelDone.data.complete === true && stillAudio.status === 200,
      'cancelling a completed upload never deletes real media');
    const audioFinalStatus = await uploadStatus(creator, audioId);
    check(audioFinalStatus.status === 200 && audioFinalStatus.data.status === 'complete' && audioFinalStatus.data.mediaId === chunkAudioMedia.id,
      'status of a completed session reports complete with its media id');
    const audioDelete = await creator.call('DELETE', `/api/creator/station/media/${chunkAudioMedia.id}`);
    check(audioDelete.status === 200 && audioDelete.data.station.usedBytes === audioUsedBefore, 'deleting chunked audio frees its bytes');
    check((await serve(bob, chunkAudioMedia.url)).status === 404, 'deleted chunked audio bytes are gone');

    /* -- Multi-part video: out-of-order, retried, oversize, poster, ranges -- */
    const multiVideo = paddedMp4(chunkMp4, 2 * 1024 * 1024 + 500000);
    const multiUsedPrior = (await creator.call('GET', '/api/creator/station')).data.usedBytes;
    const multiInit = await initUpload(creator, { kind: 'video', filename: 'multi.mp4', type: 'video/mp4', size: multiVideo.length });
    check(multiInit.status === 201 && multiInit.data.partCount === 3 && multiInit.data.partSize === STATION_UPLOAD_PART_BYTES,
      `multi-part video init computes part count (got ${multiInit.status} ${JSON.stringify(multiInit.data)})`);
    const multiId = multiInit.data.uploadId;
    const multiStorageKey = inspect.prepare('SELECT storage_key FROM station_upload_sessions WHERE id = ?').get(multiId).storage_key;
    const multiGuestStatus = await uploadStatus(new Client(), multiId);
    const multiBobStatus = await uploadStatus(bob, multiId);
    const multiBobPart = await putPart(bob, multiId, 0, multiVideo.subarray(0, STATION_UPLOAD_PART_BYTES));
    const multiBobComplete = await completeUpload(bob, multiId, { title: 'Bob hijack' });
    const multiBobCancel = await cancelUpload(bob, multiId);
    check(multiGuestStatus.status === 401, 'guest cannot read upload status');
    check(multiBobStatus.status === 403 && multiBobPart.status === 403 && multiBobComplete.status === 403 && multiBobCancel.status === 403,
      'non-creator cannot status, upload parts, complete or cancel another creator upload');
    inspect.prepare('UPDATE users SET is_creator = 1 WHERE id = ?').run((await bob.call('GET', '/api/auth/me')).data.user.id);
    let otherCreatorStatus;
    let otherCreatorPart;
    let otherCreatorComplete;
    let otherCreatorCancel;
    try {
      otherCreatorStatus = await uploadStatus(bob, multiId);
      otherCreatorPart = await putPart(bob, multiId, 0, multiVideo.subarray(0, STATION_UPLOAD_PART_BYTES));
      otherCreatorComplete = await completeUpload(bob, multiId, { title: 'Other creator' });
      otherCreatorCancel = await cancelUpload(bob, multiId);
    } finally {
      inspect.prepare('UPDATE users SET is_creator = 0 WHERE id = ?').run((await bob.call('GET', '/api/auth/me')).data.user.id);
    }
    check(otherCreatorStatus.status === 404 && otherCreatorPart.status === 404 && otherCreatorComplete.status === 404 && otherCreatorCancel.status === 404,
      'a different creator cannot access or cancel the upload session');
    const multiPart3 = await putPart(creator, multiId, 3, multiVideo.subarray(0, 10));
    check(multiPart3.status === 400 && multiPart3.data.code === STATION_ERROR_CODES.UPLOAD_PART_INVALID, 'part index above partCount is rejected');
    const multiWrongLen0 = await putPart(creator, multiId, 0, multiVideo.subarray(0, 1000));
    check(multiWrongLen0.status === 400 && multiWrongLen0.data.code === STATION_ERROR_CODES.UPLOAD_PART_INVALID,
      'non-final part with the wrong length is rejected');
    const multiWrongLast = await putPart(creator, multiId, 2, multiVideo.subarray(2 * STATION_UPLOAD_PART_BYTES, multiVideo.length - 1));
    check(multiWrongLast.status === 400 && multiWrongLast.data.code === STATION_ERROR_CODES.UPLOAD_SIZE_MISMATCH,
      'final part with the wrong length returns UPLOAD_SIZE_MISMATCH');
    const multiOversize = await putPart(creator, multiId, 0, Buffer.alloc(STATION_UPLOAD_PART_BYTES + 1));
    check(multiOversize.status === 413 && multiOversize.data.code === STATION_ERROR_CODES.UPLOAD_PART_TOO_LARGE
      && multiOversize.data.error === STATION_UPLOAD_PART_TOO_LARGE_MESSAGE, 'part over 1 MiB is rejected with 413 UPLOAD_PART_TOO_LARGE');
    const multiAfterBad = await uploadStatus(creator, multiId);
    check(multiAfterBad.data.received.length === 0 && multiAfterBad.data.missing.length === 3, 'rejected parts are not recorded as received');
    const multiPart0 = await putPart(creator, multiId, 0, multiVideo.subarray(0, STATION_UPLOAD_PART_BYTES));
    const multiLastExpected = multiVideo.length - 2 * STATION_UPLOAD_PART_BYTES;
    const multiPart2 = await putPart(creator, multiId, 2, multiVideo.subarray(2 * STATION_UPLOAD_PART_BYTES));
    check(multiPart0.status === 200 && multiPart2.status === 200 && multiPart2.data.size === multiLastExpected,
      'out-of-order parts are accepted with their exact lengths');
    const multiStatusMid = await uploadStatus(creator, multiId);
    check(JSON.stringify(multiStatusMid.data.received) === JSON.stringify([0, 2])
      && JSON.stringify(multiStatusMid.data.missing) === JSON.stringify([1]), 'status lists received and missing parts for resume');
    const multiStillMissing = await completeUpload(creator, multiId, { title: 'Chunked multi-part' });
    check(multiStillMissing.status === 409 && multiStillMissing.data.code === STATION_ERROR_CODES.UPLOAD_INCOMPLETE,
      'complete with a missing middle part returns UPLOAD_INCOMPLETE');
    const multiPart1a = await putPart(creator, multiId, 1, multiVideo.subarray(STATION_UPLOAD_PART_BYTES, 2 * STATION_UPLOAD_PART_BYTES));
    const multiPart1b = await putPart(creator, multiId, 1, multiVideo.subarray(STATION_UPLOAD_PART_BYTES, 2 * STATION_UPLOAD_PART_BYTES));
    check(multiPart1a.status === 200 && multiPart1b.status === 200, 'retried middle part is idempotently replaced');
    const multiUsedBefore = (await creator.call('GET', '/api/creator/station')).data.usedBytes;
    check(multiUsedBefore === multiUsedPrior + multiVideo.length, 'pending multi-part upload reserves its declared size');
    const multiComplete = await completeUpload(creator, multiId, {
      title: 'Chunked multi-part', duration: 2, width: 160, height: 120, poster: POSTER_DATA_URL,
    });
    check(multiComplete.status === 201, `chunked multi-part video completes (got ${multiComplete.status} ${JSON.stringify(multiComplete.data)})`);
    const multiMedia = multiComplete.data.media;
    const multiKey = multiMedia.url.split('/').pop();
    const multiPosterKey = multiMedia.poster ? multiMedia.poster.split('/').pop() : '';
    check(multiMedia.kind === 'video' && multiMedia.size === multiVideo.length && multiMedia.mime === 'video/mp4'
      && multiMedia.duration > 0 && multiMedia.duration < 3
      && multiComplete.data.station.usedBytes === multiUsedPrior + multiVideo.length + POSTER_PNG.length,
    'chunked multi-part video stores validated metadata, poster bytes and quota usage');
    const multiFull = await serve(bob, multiMedia.url);
    check(multiFull.status === 200 && multiFull.body.length === multiVideo.length && bytesEqual(multiFull.body, multiVideo),
      'multi-part video is served back byte-for-byte after assembly');
    const multiCross0 = await serve(bob, multiMedia.url, { range: 'bytes=1048560-1048595' });
    const multiCross1 = await serve(bob, multiMedia.url, { range: 'bytes=2097130-2097173' });
    check(multiCross0.status === 206 && bytesEqual(multiCross0.body, multiVideo.subarray(1048560, 1048596)),
      'Station /img Range reads across the first chunk boundary exactly');
    check(multiCross1.status === 206 && bytesEqual(multiCross1.body, multiVideo.subarray(2097130, 2097174)),
      'Station /img Range reads across the second chunk boundary exactly');
    const multiPoster = await serve(bob, multiMedia.poster);
    check(multiPoster.status === 200 && bytesEqual(multiPoster.body, POSTER_PNG), 'poster decoded from complete JSON is served');
    if (TARGET === 'cf') {
      const finalParts = inspect.prepare('SELECT part, length(bytes) AS n FROM upload_parts WHERE key = ? ORDER BY part').all(multiKey);
      check(finalParts.length === 3 && finalParts.every((row, i) => Number(row.part) === i && Number(row.n) > 0)
        && finalParts.reduce((sum, row) => sum + Number(row.n), 0) === multiVideo.length
        && inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(multiStorageKey).n === 0
        && Number(inspect.prepare('SELECT size FROM uploads WHERE key = ?').get(multiKey).size) === multiVideo.length,
      'CF stores final parts under the renamed public key with exact size metadata');
    } else {
      const multiPath = join(work, 'data', 'uploads', multiKey);
      check(existsSync(multiPath) && statSync(multiPath).size === multiVideo.length
        && !existsSync(pendingDir(multiStorageKey))
        && existsSync(join(work, 'data', 'uploads', multiPosterKey)),
      'Node stores the assembled video and poster on disk and clears the pending directory');
    }
    const multiDelete = await creator.call('DELETE', `/api/creator/station/media/${multiMedia.id}`);
    check(multiDelete.status === 200 && multiDelete.data.station.usedBytes === multiUsedPrior, 'deleting chunked video frees its bytes');
    check((await serve(bob, multiMedia.url)).status === 404 && (await serve(bob, multiMedia.poster)).status === 404,
      'deleting chunked video removes its media and poster bytes');

    /* -- Complete-time container/codec validation (range-based) -- */
    const hevcInit = await initUpload(creator, { kind: 'video', filename: 'bad-hevc.mov', type: 'video/quicktime', size: fixture('hevc.mov').length });
    const hevcId = hevcInit.data.uploadId;
    const hevcParts = await uploadAllParts(creator, hevcInit.data, fixture('hevc.mov'));
    const hevcComplete = await completeUpload(creator, hevcId, { title: 'Chunked HEVC' });
    check(hevcParts.every((res) => res.status === 200) && hevcComplete.status === 400
      && hevcComplete.data.code === STATION_ERROR_CODES.UNSUPPORTED_VIDEO
      && hevcComplete.data.error === 'HEVC (H.265) video is not supported because many browsers cannot play it. Please export as H.264 (MP4 or MOV) and try again.',
    'complete rejects HEVC with the specific codec error');
    check(inspect.prepare("SELECT COUNT(*) AS n FROM station_media WHERE title = 'Chunked HEVC'").get().n === 0,
      'rejected HEVC completion stores no media row');
    check((await cancelUpload(creator, hevcId)).status === 200, 'rejected upload session can be cancelled');
    const fakeVideo = Buffer.from('this is definitely not a real video media container payload');
    const fakeInit = await initUpload(creator, { kind: 'video', filename: 'fake.mp4', type: 'video/mp4', size: fakeVideo.length });
    await uploadAllParts(creator, fakeInit.data, fakeVideo);
    const fakeComplete = await completeUpload(creator, fakeInit.data.uploadId, { title: 'Fake container' });
    check(fakeComplete.status === 400 && fakeComplete.data.code === STATION_ERROR_CODES.UNSUPPORTED_VIDEO
      && fakeComplete.data.error === 'Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.',
    'complete rejects non-video bytes with the container error');
    await cancelUpload(creator, fakeInit.data.uploadId);

    const webmBytes = fixture('vp9-opus.webm');
    const webmInit = await initUpload(creator, { kind: 'video', filename: 'chunk-webm.webm', type: 'video/webm', size: webmBytes.length });
    const webmParts = await uploadAllParts(creator, webmInit.data, webmBytes);
    const webmComplete = await completeUpload(creator, webmInit.data.uploadId, { title: 'Chunked WebM', addToPlaylist: false });
    check(webmParts.every((res) => res.status === 200) && webmComplete.status === 201
      && webmComplete.data.media.mime === 'video/webm'
      && webmComplete.data.media.url.endsWith(TARGET === 'cf' ? '.webm' : '.webmv')
      && bytesEqual((await serve(bob, webmComplete.data.media.url)).body, webmBytes),
    'range-based WebM validation accepts a chunked VP9/Opus upload');
    if (webmComplete.status === 201) await creator.call('DELETE', `/api/creator/station/media/${webmComplete.data.media.id}`);

    const movBytes = fixture('h264-aac.mov');
    const movInit = await initUpload(creator, { kind: 'video', filename: 'chunk-mov.mov', type: 'video/quicktime', size: movBytes.length });
    await uploadAllParts(creator, movInit.data, movBytes);
    const movComplete = await completeUpload(creator, movInit.data.uploadId, { title: 'Chunked MOV', addToPlaylist: false });
    check(movComplete.status === 201 && movComplete.data.media.mime === 'video/quicktime' && movComplete.data.media.url.endsWith('.mov')
      && bytesEqual((await serve(bob, movComplete.data.media.url)).body, movBytes),
    'range-based MOV validation accepts a chunked H.264/AAC MOD upload');
    if (movComplete.status === 201) await creator.call('DELETE', `/api/creator/station/media/${movComplete.data.media.id}`);

    /* -- moov at EOF (spanning a chunk boundary) is read by range only -- */
    const tailMoovBytes = moveBoxToEnd(paddedMp4(chunkMp4, 2 * 1024 * 1024 + 1000), 'moov');
    const tailMoovInit = await initUpload(creator, { kind: 'video', filename: 'moov-tail.mp4', type: 'video/mp4', size: tailMoovBytes.length });
    const tailMoovParts = await uploadAllParts(creator, tailMoovInit.data, tailMoovBytes);
    const tailMoovComplete = await completeUpload(creator, tailMoovInit.data.uploadId, { title: 'Moov at EOF', addToPlaylist: false });
    check(tailMoovParts.every((res) => res.status === 200) && tailMoovComplete.status === 201
      && tailMoovComplete.data.media.size === tailMoovBytes.length && tailMoovComplete.data.media.duration > 0
      && bytesEqual((await serve(bob, tailMoovComplete.data.media.url)).body, tailMoovBytes),
    `range validation accepts an MP4 whose moov sits at EOF across parts (got ${tailMoovComplete.status} ${JSON.stringify(tailMoovComplete.data && tailMoovComplete.data.error)})`);
    if (tailMoovComplete.status === 201) await creator.call('DELETE', `/api/creator/station/media/${tailMoovComplete.data.media.id}`);

    /* -- Cancel removes partial uploads and releases their session -- */
    const cancelInit = await initUpload(creator, { kind: 'video', filename: 'cancel.mp4', type: 'video/mp4', size: multiVideo.length });
    const cancelId = cancelInit.data.uploadId;
    const cancelKey = inspect.prepare('SELECT storage_key FROM station_upload_sessions WHERE id = ?').get(cancelId).storage_key;
    const cancelPart = await putPart(creator, cancelId, 0, multiVideo.subarray(0, STATION_UPLOAD_PART_BYTES));
    const cancelRes = await cancelUpload(creator, cancelId);
    check(cancelPart.status === 200 && cancelRes.status === 200 && cancelRes.data.ok === true, 'cancel deletes a partial upload session');
    check(!inspect.prepare('SELECT 1 AS x FROM station_upload_sessions WHERE id = ?').get(cancelId), 'cancel removes the session row');
    if (TARGET === 'cf') {
      check(inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(cancelKey).n === 0, 'cancel removes pending CF parts');
    } else {
      check(!existsSync(pendingDir(cancelKey)), 'cancel removes pending Node part files');
    }
    check((await uploadStatus(creator, cancelId)).status === 404, 'cancelled upload is no longer found');
    check((await cancelUpload(creator, cancelId)).status === 404, 'cancelling twice returns 404');

    /* -- Expired and abandoned sessions are cleaned up with their parts -- */
    const expireInit = await initUpload(creator, { kind: 'video', filename: 'expire.mp4', type: 'video/mp4', size: chunkMp4.length });
    const expireId = expireInit.data.uploadId;
    const expireKey = inspect.prepare('SELECT storage_key FROM station_upload_sessions WHERE id = ?').get(expireId).storage_key;
    await putPart(creator, expireId, 0, chunkMp4);
    inspect.prepare('UPDATE station_upload_sessions SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, expireId);
    const expireStatus = await uploadStatus(creator, expireId);
    check(expireStatus.status === 410 && expireStatus.data.code === STATION_ERROR_CODES.UPLOAD_EXPIRED
      && expireStatus.data.error === STATION_UPLOAD_EXPIRED_MESSAGE, `expired upload returns 410 UPLOAD_EXPIRED (got ${expireStatus.status} ${JSON.stringify(expireStatus.data)})`);
    check(!inspect.prepare('SELECT 1 AS x FROM station_upload_sessions WHERE id = ?').get(expireId), 'expired upload session row is purged');
    if (TARGET === 'cf') {
      check(inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(expireKey).n === 0, 'expired upload CF parts are purged');
    } else {
      check(!existsSync(pendingDir(expireKey)), 'expired upload pending Node files are purged');
    }
    check((await uploadStatus(creator, expireId)).status === 404, 'purged expired upload is gone');

    const abandonInit = await initUpload(creator, { kind: 'video', filename: 'abandon.mp4', type: 'video/mp4', size: chunkMp4.length });
    const abandonId = abandonInit.data.uploadId;
    const abandonKey = inspect.prepare('SELECT storage_key FROM station_upload_sessions WHERE id = ?').get(abandonId).storage_key;
    await putPart(creator, abandonId, 0, chunkMp4);
    inspect.prepare('UPDATE station_upload_sessions SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, abandonId);
    const afterAbandonInit = await initUpload(creator, { kind: 'video', filename: 'fresh.mp4', type: 'video/mp4', size: chunkMp4.length });
    check(afterAbandonInit.status === 201, 'a new init lazily purges expired uploads');
    check(!inspect.prepare('SELECT 1 AS x FROM station_upload_sessions WHERE id = ?').get(abandonId), 'abandoned upload session row is purged on next init');
    if (TARGET === 'cf') {
      check(inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(abandonKey).n === 0, 'abandoned CF parts are purged on next init');
    } else {
      check(!existsSync(pendingDir(abandonKey)), 'abandoned Node pending files are purged on next init');
    }
    check((await uploadStatus(creator, abandonId)).status === 404, 'abandoned upload status is gone');
    await cancelUpload(creator, afterAbandonInit.data.uploadId);

    /* -- Deleting an account cleans up its in-progress upload bytes -- */
    const pendingViewer = new Client();
    const pendingUser = await signup(pendingViewer, 'v10pending');
    inspect.prepare('UPDATE users SET is_creator = 1 WHERE id = ?').run(pendingUser.id);
    let pendingAccInit;
    let pendingAccKey = '';
    try {
      pendingAccInit = await initUpload(pendingViewer, { kind: 'audio', filename: 'pending.mp3', type: 'audio/mpeg', size: chunkMp3.length });
      const pendingAccId = pendingAccInit.data.uploadId;
      pendingAccKey = inspect.prepare('SELECT storage_key FROM station_upload_sessions WHERE id = ?').get(pendingAccId).storage_key;
      await putPart(pendingViewer, pendingAccId, 0, chunkMp3);
    } finally {
      inspect.prepare('UPDATE users SET is_creator = 0 WHERE id = ?').run(pendingUser.id);
    }
    const pendingAccDelete = await pendingViewer.call('DELETE', '/api/me', { password: 'correct-horse-battery', username: 'v10pending' });
    check(pendingAccInit.status === 201 && pendingAccDelete.status === 200 && pendingAccDelete.data.deleted === true,
      'creator with an in-progress Station upload can delete the account');
    check(inspect.prepare('SELECT COUNT(*) AS n FROM station_upload_sessions WHERE user_id = ?').get(pendingUser.id).n === 0,
      'account deletion removes in-progress upload session rows');
    if (TARGET === 'cf') {
      check(inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(pendingAccKey).n === 0,
        'account deletion removes pending CF upload parts');
    } else {
      check(!existsSync(pendingDir(pendingAccKey)), 'account deletion removes pending Node upload part files');
    }

    /* -- Active sessions reserve quota; cancelling releases it -- */
    const usedBeforeReserve = (await creator.call('GET', '/api/creator/station')).data.usedBytes;
    const reserveRemaining = MAX_STATION_MEDIA_BYTES - usedBeforeReserve;
    const reserveFillerBytes = Math.max(0, reserveRemaining - 1_500_000);
    const reserveFiller = inspect.prepare(
      `INSERT INTO station_media (user_id, kind, media_key, media_mime, media_size, duration, width, height, image_key, image_size, title, artist, created_at)
       VALUES (?, 'video', ?, 'video/mp4', ?, 1, 160, 120, NULL, 0, 'Reserve filler', '', ?)`,
    ).run(creatorUser.id, `synthetic-reserve-filler-${Date.now()}.mp4`, reserveFillerBytes, Date.now());
    const reserveFillerId = Number(reserveFiller.lastInsertRowid);
    try {
      const reserveA = await initUpload(creator, { kind: 'video', filename: 'reserve-a.mp4', type: 'video/mp4', size: 1_200_000 });
      check(reserveA.status === 201, 'pending upload reserves its declared size');
      const reserveB = await initUpload(creator, { kind: 'video', filename: 'reserve-b.mp4', type: 'video/mp4', size: 1_200_000 });
      check(reserveB.status === 413 && reserveB.data.code === STATION_ERROR_CODES.STATION_STORAGE_FULL
        && reserveB.data.error === STATION_FULL_MESSAGE, 'second upload exceeding reserved quota returns 413 STATION_STORAGE_FULL');
      check(reserveA.status === 201 && (await cancelUpload(creator, reserveA.data.uploadId)).status === 200,
        'pending reservation can be cancelled');
      const reserveC = await initUpload(creator, { kind: 'video', filename: 'reserve-c.mp4', type: 'video/mp4', size: 1_200_000 });
      check(reserveC.status === 201, 'cancelling a pending upload releases its reserved quota');
      if (reserveC.status === 201) await cancelUpload(creator, reserveC.data.uploadId);
    } finally {
      inspect.prepare('DELETE FROM station_media WHERE id = ?').run(reserveFillerId);
    }

    /* -- Complete enforces remaining quota including decoded poster bytes -- */
    const usedBeforePosterQuota = (await creator.call('GET', '/api/creator/station')).data.usedBytes;
    const posterQuotaRemaining = MAX_STATION_MEDIA_BYTES - usedBeforePosterQuota;
    const posterQuotaFillerBytes = Math.max(0, posterQuotaRemaining - (chunkMp3.length + 10));
    const posterQuotaFiller = inspect.prepare(
      `INSERT INTO station_media (user_id, kind, media_key, media_mime, media_size, duration, width, height, image_key, image_size, title, artist, created_at)
       VALUES (?, 'video', ?, 'video/mp4', ?, 1, 160, 120, NULL, 0, 'Poster quota filler', '', ?)`,
    ).run(creatorUser.id, `synthetic-poster-filler-${Date.now()}.mp4`, posterQuotaFillerBytes, Date.now());
    const posterQuotaFillerId = Number(posterQuotaFiller.lastInsertRowid);
    try {
      const posterQuotaInit = await initUpload(creator, { kind: 'audio', filename: 'quota-tone.mp3', type: 'audio/mpeg', size: chunkMp3.length });
      check(posterQuotaInit.status === 201, 'upload fitting media bytes is accepted even when only 10 bytes remain after it');
      const posterQuotaId = posterQuotaInit.data.uploadId;
      await putPart(creator, posterQuotaId, 0, chunkMp3);
      const posterQuotaFail = await completeUpload(creator, posterQuotaId, { title: 'Quota poster fail', cover: POSTER_DATA_URL });
      check(posterQuotaFail.status === 413 && posterQuotaFail.data.code === STATION_ERROR_CODES.STATION_STORAGE_FULL
        && posterQuotaFail.data.error === STATION_FULL_MESSAGE, 'poster bytes pushing completion over quota return 413 STATION_STORAGE_FULL');
      check(inspect.prepare("SELECT COUNT(*) AS n FROM station_media WHERE title = 'Quota poster fail'").get().n === 0,
        'quota-refused completion stores no media row');
      const posterQuotaOk = await completeUpload(creator, posterQuotaId, { title: 'Quota poster ok', addToPlaylist: false });
      check(posterQuotaOk.status === 201 && posterQuotaOk.data.media.kind === 'audio' && posterQuotaOk.data.media.poster === null,
        'same session completes without a poster when media bytes fit');
      if (posterQuotaOk.status === 201) await creator.call('DELETE', `/api/creator/station/media/${posterQuotaOk.data.media.id}`);
    } finally {
      inspect.prepare('DELETE FROM station_media WHERE id = ?').run(posterQuotaFillerId);
    }

    /* -- Exact 25 MiB chunked upload: resume, retry, playback, cleanup -- */
    const maxChunkedBytes = paddedMp4(chunkMp4, MAX_STATION_VIDEO_BYTES);
    const maxUsedPrior = (await creator.call('GET', '/api/creator/station')).data.usedBytes;
    const maxInit = await initUpload(creator, { kind: 'video', filename: 'chunked-max.mp4', type: 'video/mp4', size: maxChunkedBytes.length });
    check(maxInit.status === 201 && maxInit.data.partCount === 25 && maxInit.data.size === MAX_STATION_VIDEO_BYTES,
      `25 MiB video init plans 25 x 1 MiB parts (got ${maxInit.status} ${JSON.stringify({ partCount: maxInit.data && maxInit.data.partCount, error: maxInit.data && maxInit.data.error })})`);
    const maxId = maxInit.data.uploadId;
    const maxStorageKey = inspect.prepare('SELECT storage_key FROM station_upload_sessions WHERE id = ?').get(maxId).storage_key;
    let maxPartsOk = true;
    for (let part = 0; part < 5; part += 1) {
      const start = part * STATION_UPLOAD_PART_BYTES;
      const res = await putPart(creator, maxId, part, maxChunkedBytes.subarray(start, start + STATION_UPLOAD_PART_BYTES));
      if (res.status !== 200 || res.data.part !== part || res.data.size !== STATION_UPLOAD_PART_BYTES) maxPartsOk = false;
    }
    check(maxPartsOk, 'first five 1 MiB parts of the 25 MiB video upload cleanly');
    if (TARGET === 'cf') { cfQueryCount = 0; cfQueryLog = []; }
    const maxResumeStatus = await uploadStatus(creator, maxId);
    const maxMissing = Array.isArray(maxResumeStatus.data.missing) ? maxResumeStatus.data.missing : [];
    check(maxResumeStatus.status === 200 && maxResumeStatus.data.received.length === 5
      && JSON.stringify(maxMissing) === JSON.stringify([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]),
    'status supports resuming the 25 MiB upload from the last good part');
    if (TARGET === 'cf') check(cfQueryCount <= 50, `upload status stays under 50 D1 queries (used ${cfQueryCount})`);
    let maxResumeOk = true;
    for (const part of maxMissing) {
      const start = part * STATION_UPLOAD_PART_BYTES;
      const end = Math.min(maxChunkedBytes.length, start + STATION_UPLOAD_PART_BYTES);
      const res = await putPart(creator, maxId, part, maxChunkedBytes.subarray(start, end));
      if (res.status !== 200 || res.data.size !== end - start) maxResumeOk = false;
    }
    check(maxResumeOk, 'resume uploads the remaining 20 parts of the 25 MiB video');
    if (TARGET === 'cf') { cfQueryCount = 0; cfQueryLog = []; }
    const maxRetryPart = await putPart(creator, maxId, 12, maxChunkedBytes.subarray(12 * STATION_UPLOAD_PART_BYTES, 13 * STATION_UPLOAD_PART_BYTES));
    check(maxRetryPart.status === 200 && maxRetryPart.data.part === 12, 'a retried part during the large upload is idempotent');
    if (TARGET === 'cf') check(cfQueryCount <= 50, `uploading a part stays under 50 D1 queries (used ${cfQueryCount})`);
    const maxStatusDone = await uploadStatus(creator, maxId);
    check(maxStatusDone.status === 200 && maxStatusDone.data.received.length === 25 && maxStatusDone.data.missing.length === 0,
      'status reports all 25 parts received before completion');
    if (TARGET === 'cf') { cfQueryCount = 0; cfQueryLog = []; }
    const maxComplete = await completeUpload(creator, maxId, { title: 'Chunked 25 MiB', duration: 2, addToPlaylist: false });
    check(maxComplete.status === 201, `25 MiB chunked video completes (got ${maxComplete.status} ${JSON.stringify(maxComplete.data && maxComplete.data.error)})`);
    if (TARGET === 'cf') {
      check(cfQueryCount <= 50, `completing a 25 MiB upload stays under 50 D1 queries (used ${cfQueryCount})`);
      check(cfQueryLog.some((sql) => /UPDATE upload_parts SET key = \?/.test(sql))
        && cfQueryLog.some((sql) => /INSERT INTO station_media/.test(sql)),
      'completion promotes parts and inserts Station media in the guarded batch');
    }
    const maxMedia = maxComplete.data.media;
    const maxKey = maxMedia.url.split('/').pop();
    check(maxMedia.kind === 'video' && maxMedia.size === MAX_STATION_VIDEO_BYTES && maxMedia.mime === 'video/mp4'
      && maxMedia.url.startsWith('/img/stationvideo_')
      && maxComplete.data.station.media.some((m) => m.id === maxMedia.id && m.inPlaylist === false)
      && !maxComplete.data.station.items.some((item) => item.mediaId === maxMedia.id)
      && maxComplete.data.station.usedBytes === maxUsedPrior + MAX_STATION_VIDEO_BYTES,
    '25 MiB chunked video stores exact size and metadata');
    if (TARGET === 'cf') { cfQueryCount = 0; cfQueryLog = []; }
    const maxFull = await serve(bob, maxMedia.url);
    check(maxFull.status === 200 && maxFull.body.length === MAX_STATION_VIDEO_BYTES && bytesEqual(maxFull.body, maxChunkedBytes),
      '25 MiB chunked video plays back byte-for-byte');
    if (TARGET === 'cf') {
      const partReads = cfQueryLog.filter((sql) => /SELECT bytes FROM upload_parts WHERE key = \? AND part = \?/.test(sql));
      check(cfQueryCount <= 50 && partReads.length === 25
        && !cfQueryLog.some((sql) => /BETWEEN|SELECT part, bytes/.test(sql)),
      `no-Range 25 MiB GET streams one part per D1 query under the 50-query cap (used ${cfQueryCount} queries, ${partReads.length} part reads)`);
    }
    if (TARGET === 'cf') { cfQueryCount = 0; cfQueryLog = []; }
    const maxRange = await serve(bob, maxMedia.url, { range: 'bytes=12582890-12582935' });
    check(maxRange.status === 206 && maxRange.headers.get('content-range') === `bytes 12582890-12582935/${MAX_STATION_VIDEO_BYTES}`
      && bytesEqual(maxRange.body, maxChunkedBytes.subarray(12582890, 12582936)),
    '25 MiB chunked video Range reads across the 12 MiB part boundary');
    if (TARGET === 'cf') {
      check(cfQueryLog.some((sql) => /SELECT substr\(bytes, \?, \?\) AS bytes FROM upload_parts WHERE key = \? AND part = \?/.test(sql))
        && !cfQueryLog.some((sql) => /BETWEEN|SELECT part, bytes/.test(sql)),
      'CF /img Range selects only the requested slice of each overlapping upload part');
      check(cfQueryCount <= 8, `CF /img Range stays within a handful of D1 queries (used ${cfQueryCount})`);
    }
    if (TARGET === 'cf') { cfQueryCount = 0; cfQueryLog = []; }
    const maxOpen = await serve(bob, maxMedia.url, { range: 'bytes=0-' });
    check(maxOpen.status === 206 && maxOpen.headers.get('content-range') === `bytes 0-1048575/${MAX_STATION_VIDEO_BYTES}`
      && maxOpen.headers.get('content-length') === '1048576'
      && maxOpen.body.length === 1048576 && bytesEqual(maxOpen.body, maxChunkedBytes.subarray(0, 1048576)),
    'open-ended Range on the 25 MiB chunked video is clamped to a single 1 MiB part');
    if (TARGET === 'cf') {
      check(cfQueryCount <= 8 && cfQueryLog.some((sql) => /SELECT substr\(bytes, \?, \?\) AS bytes FROM upload_parts WHERE key = \? AND part = \?/.test(sql)),
        `clamped 25 MiB Range reads at most one part slice (used ${cfQueryCount} D1 queries)`);
    }
    if (TARGET === 'cf') {
      const maxPartRows = inspect.prepare('SELECT part, length(bytes) AS n FROM upload_parts WHERE key = ? ORDER BY part').all(maxKey);
      check(maxPartRows.length === 25 && maxPartRows.every((row, i) => Number(row.part) === i && Number(row.n) === (i === 24 ? MAX_STATION_VIDEO_BYTES - 24 * STATION_UPLOAD_PART_BYTES : STATION_UPLOAD_PART_BYTES))
        && inspect.prepare('SELECT COUNT(*) AS n FROM upload_parts WHERE key = ?').get(maxStorageKey).n === 0
        && Number(inspect.prepare('SELECT size FROM uploads WHERE key = ?').get(maxKey).size) === MAX_STATION_VIDEO_BYTES,
      'CF 25 MiB upload stores 25 ordered final parts of exact lengths with no pending parts left');
    } else {
      const maxPath = join(work, 'data', 'uploads', maxKey);
      check(existsSync(maxPath) && statSync(maxPath).size === MAX_STATION_VIDEO_BYTES && !existsSync(pendingDir(maxStorageKey)),
        'Node 25 MiB upload materializes the exact file and removes pending parts');
    }
    const maxDelete = await creator.call('DELETE', `/api/creator/station/media/${maxMedia.id}`);
    check(maxDelete.status === 200 && maxDelete.data.station.usedBytes === maxUsedPrior,
      'deleting the 25 MiB chunked video frees its bytes');
    check((await serve(bob, maxMedia.url)).status === 404, '25 MiB chunked video bytes are gone after deletion');
  }
  console.log('ok  station chunked upload: init/part/status/complete/cancel, retries, resume, validation, quota, expiry, 25 MiB playback');

  /* ------------------------- Web Push (Part 2) ---------------------- */
  {
    const anon = new Client();
    const pushA = new Client();
    const pushB = new Client();
    const pa = await signup(pushA, 'v10pusha');
    const pb = await signup(pushB, 'v10pushb');

    /* Every push route requires a session. */
    const guarded = [
      ['GET', '/api/push/key'],
      ['POST', '/api/push/subscribe', { endpoint: 'https://push.test/ok/x', keys: { p256dh: 'x', auth: 'y' } }],
      ['POST', '/api/push/unsubscribe', { endpoint: 'https://push.test/ok/x' }],
      ['POST', '/api/push/test'],
      ['GET', '/api/push/preferences'],
      ['PUT', '/api/push/preferences', { preferences: { preview: true } }],
    ];
    for (const [method, path, body] of guarded) {
      const res = await anon.call(method, path, body);
      check(res.status === 401, `push ${method} ${path} requires sign-in`);
    }

    const key = await pushA.call('GET', '/api/push/key');
    check(key.status === 200 && key.data.enabled === true && key.data.publicKey === VAPID_PUBLIC_KEY && key.data.devices === 0,
      'push key endpoint reports the configured VAPID key and zero devices');

    const defaults = await pushA.call('GET', '/api/push/preferences');
    const d = defaults.data.preferences;
    check(defaults.status === 200
      && d.messages === true && d.comments === true && d.friends === true && d.windowOfDay === true && d.rollDeveloped === true
      && d.preview === false && d.lang === 'en',
      'push preferences default to all types on, previews off, English');

    const updated = await pushA.call('PUT', '/api/push/preferences', {
      preferences: { preview: true, rollDeveloped: false, lang: 'fa', messages: 'no', bogus: true },
    });
    const u = updated.data.preferences;
    check(updated.status === 200 && u.preview === true && u.rollDeveloped === false && u.messages === true
      && u.lang === 'fa' && !('bogus' in u),
      'push preferences accept partial updates and ignore wrong types or unknown keys');
    const badLang = await pushA.call('PUT', '/api/push/preferences', { preferences: { lang: 'de', windowOfDay: false } });
    check(badLang.status === 200 && badLang.data.preferences.lang === 'fa'
      && badLang.data.preferences.windowOfDay === false && badLang.data.preferences.preview === true,
      'unsupported push language is ignored while valid fields still save');
    const prefRow = inspect.prepare('SELECT * FROM push_preferences WHERE user_id = ?').get(pa.id);
    check(!!prefRow && Number(prefRow.preview) === 1 && Number(prefRow.window_of_day) === 0
      && Number(prefRow.roll_developed) === 0 && prefRow.lang === 'fa',
      'push preferences persist in the additive push_preferences table');

    const ka1 = await makeSubscriptionKeys();
    const kb = await makeSubscriptionKeys();
    const badSubs = [
      { endpoint: 'http://push.test/ok/insecure', keys: { p256dh: ka1.p256dh, auth: ka1.authKey } },
      { endpoint: 'not a url', keys: { p256dh: ka1.p256dh, auth: ka1.authKey } },
      { endpoint: 'https://push.test/ok/nokeys', keys: {} },
    ];
    for (const body of badSubs) {
      const bad = await pushA.call('POST', '/api/push/subscribe', body);
      check(bad.status === 400, `push subscribe rejects an invalid payload (${body.endpoint})`);
    }
    check((await pushA.call('POST', '/api/push/unsubscribe', {})).status === 400,
      'push unsubscribe requires an endpoint');

    const EP_A1 = 'https://push.test/ok/a1';
    const EP_B1 = 'https://push.test/ok/b1';
    const subA1 = await pushA.call('POST', '/api/push/subscribe', {
      endpoint: EP_A1, keys: { p256dh: ka1.p256dh, auth: ka1.authKey }, lang: 'fa',
    });
    check(subA1.status === 200 && subA1.data.ok === true && subA1.data.devices === 1,
      'a valid subscription is stored and counted');
    const afterSub = await pushA.call('GET', '/api/push/preferences');
    check(afterSub.data.preferences.lang === 'fa' && afterSub.data.preferences.preview === true
      && afterSub.data.preferences.rollDeveloped === false,
      'subscribing with a language updates only lang and keeps other push preferences');

    // One browser endpoint belongs to the account currently signed in on it.
    await pushB.call('POST', '/api/push/subscribe', {
      endpoint: 'https://push.test/ok/shared', keys: { p256dh: kb.p256dh, auth: kb.authKey }, lang: 'en',
    });
    const aShared = await pushA.call('POST', '/api/push/subscribe', {
      endpoint: 'https://push.test/ok/shared', keys: { p256dh: ka1.p256dh, auth: ka1.authKey }, lang: 'fa',
    });
    const bAfterTakeover = await pushB.call('GET', '/api/push/key');
    const sharedRow = inspect.prepare('SELECT user_id FROM push_subscriptions WHERE endpoint = ?')
      .get('https://push.test/ok/shared');
    check(aShared.status === 200 && aShared.data.devices === 2 && bAfterTakeover.data.devices === 0
      && sharedRow && Number(sharedRow.user_id) === Number(pa.id),
      're-subscribing the same endpoint moves it to the signed-in account');
    await pushA.call('POST', '/api/push/unsubscribe', { endpoint: 'https://push.test/ok/shared' });

    // Dead, transient, network-failing and impossible-key endpoints.
    for (const endpoint of [
      'https://push.test/gone/dead',
      'https://push.test/missing/m1',
      'https://push.test/fail/f1',
      'https://push.test/neterr/n1',
    ]) {
      await pushA.call('POST', '/api/push/subscribe', {
        endpoint, keys: { p256dh: ka1.p256dh, auth: ka1.authKey },
      });
    }
    await pushA.call('POST', '/api/push/subscribe', {
      endpoint: 'https://push.test/ok/badkeys', keys: { p256dh: 'AAAA', auth: 'BBBB' },
    });
    const beforeTestPush = entriesFor(EP_A1).length;
    const testPush = await pushA.call('POST', '/api/push/test');
    check(testPush.status === 200 && testPush.data.ok === true && testPush.data.delivered === 1,
      'test push delivers only to working devices');
    const rowsAfterTest = inspect.prepare(
      'SELECT endpoint, fail_count, last_used_at FROM push_subscriptions WHERE user_id = ? ORDER BY endpoint',
    ).all(pa.id);
    const rowMap = new Map(rowsAfterTest.map((row) => [row.endpoint, row]));
    check(!rowMap.has('https://push.test/gone/dead') && !rowMap.has('https://push.test/missing/m1')
      && !rowMap.has('https://push.test/ok/badkeys')
      && rowMap.has(EP_A1) && rowMap.has('https://push.test/fail/f1') && rowMap.has('https://push.test/neterr/n1'),
      '410/404 endpoints and impossible keys are pruned; transient failures are kept');
    check(Number(rowMap.get(EP_A1).fail_count) === 0 && rowMap.get(EP_A1).last_used_at != null
      && Number(rowMap.get('https://push.test/fail/f1').fail_count) === 1
      && Number(rowMap.get('https://push.test/neterr/n1').fail_count) === 1,
      'delivery resets fail_count on success and increments it on 5xx and network errors');

    const a1Entries = entriesFor(EP_A1);
    check(a1Entries.length === beforeTestPush + 1, 'the working device received the test push');
    const testEntry = a1Entries[a1Entries.length - 1];
    const testPayload = await payloadFrom(ka1, testEntry);
    const testNote = testPayload.notification;
    check(testPayload.web_push === 8030 && testNote.title === 'twenty' && testNote.lang === 'fa' && testNote.dir === 'rtl'
      && testNote.body === 'اعلان‌ها روی این دستگاه کار می‌کنند.'
      && testNote.navigate === `${BASE}/#/settings` && testNote.data.kind === 'test',
      'test push uses the declarative shape, Persian text and RTL direction');
    const ph = testEntry.headers;
    check(ph['content-encoding'] === 'aes128gcm' && ph['content-type'] === 'application/octet-stream'
      && ph.ttl === '2419200' && typeof ph.authorization === 'string'
      && ph.authorization.startsWith('vapid t=') && ph.authorization.endsWith(`, k=${VAPID_PUBLIC_KEY}`),
      'push request carries aes128gcm encryption and a VAPID authorization header');

    await pushA.call('POST', '/api/push/unsubscribe', { endpoint: 'https://push.test/fail/f1' });
    await pushA.call('POST', '/api/push/unsubscribe', { endpoint: 'https://push.test/neterr/n1' });

    const foreignUnsub = await pushB.call('POST', '/api/push/unsubscribe', { endpoint: EP_A1 });
    const stillThere = inspect.prepare('SELECT user_id FROM push_subscriptions WHERE endpoint = ?').get(EP_A1);
    check(foreignUnsub.status === 200 && foreignUnsub.data.devices === 0
      && stillThere && Number(stillThere.user_id) === Number(pa.id),
      'unsubscribe is scoped to the signed-in account');

    const dmPrefs = await pushA.call('PUT', '/api/push/preferences', {
      preferences: {
        preview: false, lang: 'en', windowOfDay: true, rollDeveloped: true,
        messages: true, comments: true, friends: true,
      },
    });
    check(dmPrefs.status === 200 && dmPrefs.data.preferences.preview === false
      && dmPrefs.data.preferences.lang === 'en' && dmPrefs.data.preferences.windowOfDay === true,
      'push preferences can be restored to defaults');

    const convRes = await pushB.call('POST', '/api/conversations', { username: 'v10pusha' });
    const convId = convRes.data.conversation.id;
    const sendFromB = (body = 'gated message', extra = {}) => pushB.call(
      'POST', `/api/conversations/${convId}/messages`, { body, ...extra },
    );

    let before = entriesFor(EP_A1).length;
    const msg1 = await sendFromB('secret lunch plan');
    await waitForEntries(EP_A1, before, 'direct message');
    let note = (await payloadFrom(ka1, entriesFor(EP_A1).at(-1))).notification;
    check(msg1.status === 201 && note.title === 'V10PUSHB' && note.body === 'New message'
      && note.lang === 'en' && note.dir === 'ltr'
      && note.navigate === `${BASE}/#/messages/${convId}`
      && note.tag === `twenty-conv-${convId}` && note.data.kind === 'message'
      && Number(note.data.conversationId) === Number(convId),
      'message push hides text by default, names the sender and links to the conversation');

    await pushA.call('PUT', '/api/push/preferences', { preferences: { preview: true } });
    before = entriesFor(EP_A1).length;
    await sendFromB('secret lunch plan');
    await waitForEntries(EP_A1, before, 'message preview');
    note = (await payloadFrom(ka1, entriesFor(EP_A1).at(-1))).notification;
    check(note.body === 'secret lunch plan', 'message push includes text only when preview is enabled');

    before = entriesFor(EP_A1).length;
    await sendFromB('still private', { previewDisabled: true });
    await waitForEntries(EP_A1, before, 'message preview disabled');
    note = (await payloadFrom(ka1, entriesFor(EP_A1).at(-1))).notification;
    check(note.body === 'New message' && !note.body.includes('still private'),
      'per-message previewDisabled hides text even when preview is on');
    await pushA.call('PUT', '/api/push/preferences', { preferences: { preview: false } });

    const noNewPush = async (action, label) => {
      const countBefore = entriesFor(EP_A1).length;
      await action();
      if (flushBackground) await flushBackground();
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (flushBackground) await flushBackground();
      check(entriesFor(EP_A1).length === countBefore, `no push when ${label}`);
    };

    await pushA.call('PUT', '/api/push/preferences', { preferences: { messages: false } });
    await noNewPush(() => sendFromB('type off'), 'the messages switch is off');
    await pushA.call('PUT', '/api/push/preferences', { preferences: { messages: true } });
    before = entriesFor(EP_A1).length;
    await sendFromB('type back on');
    check(await waitForEntries(EP_A1, before, 'message switch restored') === true,
      'message push resumes after enabling the switch');

    await pushA.call('PUT', '/api/me/notification-categories', { categories: { dms: false } });
    await noNewPush(() => sendFromB('category off'), 'the Direct messages category is off');
    await pushA.call('PUT', '/api/me/notification-categories', { categories: { dms: true } });

    await pushA.call('POST', `/api/conversations/${convId}/mute`);
    await noNewPush(() => sendFromB('muted chat'), 'the conversation is muted');
    await pushA.call('DELETE', `/api/conversations/${convId}/mute`);

    await pushA.call('POST', '/api/users/v10pushb/mute');
    await noNewPush(() => sendFromB('recipient muted sender'), 'the recipient muted the sender');
    await pushA.call('DELETE', '/api/users/v10pushb/mute');

    await pushB.call('POST', '/api/users/v10pusha/mute');
    await noNewPush(() => sendFromB('sender muted recipient'), 'the sender muted the recipient');
    await pushB.call('DELETE', '/api/users/v10pusha/mute');

    const postRes = await pushA.call('POST', '/api/posts', { caption: 'Push notification post' });
    const postId = postRes.data.post.id;
    check(postRes.status === 201 && postId > 0, 'push test post created');

    before = entriesFor(EP_A1).length;
    const commentRes = await pushB.call('POST', `/api/posts/${postId}/comments`, { body: 'Nice shot secret' });
    await waitForEntries(EP_A1, before, 'comment push');
    note = (await payloadFrom(ka1, entriesFor(EP_A1).at(-1))).notification;
    check(commentRes.status === 201 && note.title === 'V10PUSHB' && note.body === 'Commented on your post'
      && note.navigate === `${BASE}/#/p/${postId}` && note.tag === `twenty-post-${postId}` && note.data.kind === 'comment',
      'comment push names the actor, hides text and links to the post');
    const commentId = commentRes.data.comment.id;

    await pushA.call('PUT', '/api/push/preferences', { preferences: { comments: false } });
    await noNewPush(() => pushB.call('POST', `/api/posts/${postId}/comments`, { body: 'switch off' }),
      'the comments switch is off');
    await pushA.call('PUT', '/api/push/preferences', { preferences: { comments: true } });

    await pushA.call('PUT', '/api/me/notification-categories', { categories: { comments: false } });
    await noNewPush(() => pushB.call('POST', `/api/posts/${postId}/comments`, { body: 'category off' }),
      'the comments category is off');
    await pushA.call('PUT', '/api/me/notification-categories', { categories: { comments: true } });

    await pushA.call('PUT', '/api/push/preferences', { preferences: { preview: true } });
    before = entriesFor(EP_A1).length;
    await pushB.call('POST', `/api/posts/${postId}/comments`, { body: 'Nice shot secret' });
    await waitForEntries(EP_A1, before, 'comment preview');
    note = (await payloadFrom(ka1, entriesFor(EP_A1).at(-1))).notification;
    check(note.body === 'Nice shot secret', 'comment push includes text only when preview is enabled');

    const subB = await pushB.call('POST', '/api/push/subscribe', {
      endpoint: EP_B1, keys: { p256dh: kb.p256dh, auth: kb.authKey }, lang: 'en',
    });
    check(subB.status === 200 && subB.data.devices === 1, 'the second account subscribes its own device');

    before = entriesFor(EP_B1).length;
    const replyRes = await pushA.call('POST', `/api/posts/${postId}/comments`, {
      body: 'Thanks, glad you like it', parentId: commentId,
    });
    await waitForEntries(EP_B1, before, 'reply push');
    note = (await payloadFrom(kb, entriesFor(EP_B1).at(-1))).notification;
    check(replyRes.status === 201 && note.title === 'V10PUSHA' && note.body === 'Replied to your comment'
      && note.lang === 'en',
      'reply push follows the recipient’s own preview setting (off) even when the replier has preview on');
    await pushA.call('PUT', '/api/push/preferences', { preferences: { preview: false } });

    before = entriesFor(EP_A1).length;
    const friendReq = await pushB.call('POST', '/api/users/v10pusha/friend');
    await waitForEntries(EP_A1, before, 'friend request push');
    note = (await payloadFrom(ka1, entriesFor(EP_A1).at(-1))).notification;
    check(friendReq.status === 200 && note.title === 'V10PUSHB' && note.body === 'Sent you a friend request'
      && note.navigate === `${BASE}/#/friends` && note.tag === `twenty-friend-${pb.id}`
      && note.data.kind === 'friend_request',
      'friend request push names the requester and links to friends');

    before = entriesFor(EP_B1).length;
    const accept = await pushA.call('POST', '/api/users/v10pushb/friend');
    await waitForEntries(EP_B1, before, 'friend accept push');
    note = (await payloadFrom(kb, entriesFor(EP_B1).at(-1))).notification;
    check(accept.status === 200 && note.title === 'V10PUSHA' && note.body === 'Accepted your friend request'
      && note.navigate === `${BASE}/#/friends` && note.tag === `twenty-friend-${pa.id}`
      && note.data.kind === 'friend_accept',
      'friend acceptance push goes to the requester');

    await pushA.call('DELETE', '/api/users/v10pushb/friend');
    await pushA.call('PUT', '/api/push/preferences', { preferences: { friends: false } });
    await noNewPush(() => pushB.call('POST', '/api/users/v10pusha/friend'), 'the friends switch is off');
    await pushA.call('PUT', '/api/push/preferences', { preferences: { friends: true } });
    await pushA.call('DELETE', '/api/users/v10pushb/friend');
    before = entriesFor(EP_A1).length;
    await pushB.call('POST', '/api/users/v10pusha/friend');
    check(await waitForEntries(EP_A1, before, 'friend push restored') === true,
      'friend request push resumes after enabling the switch');

    const special = await pushA.call('PUT', '/api/push/preferences', {
      preferences: { windowOfDay: false, rollDeveloped: false },
    });
    const specialGet = await pushA.call('GET', '/api/push/preferences');
    check(special.status === 200 && specialGet.data.preferences.windowOfDay === false
      && specialGet.data.preferences.rollDeveloped === false,
      'Window of the Day and roll developed switches persist for Parts 3 and 4');

    const unsubA1 = await pushA.call('POST', '/api/push/unsubscribe', { endpoint: EP_A1 });
    const keyAfterUnsub = await pushA.call('GET', '/api/push/key');
    const beforeUnsubTest = entriesFor(EP_A1).length;
    const testAfterUnsub = await pushA.call('POST', '/api/push/test');
    check(unsubA1.status === 200 && unsubA1.data.devices === 0 && keyAfterUnsub.data.devices === 0
      && testAfterUnsub.status === 200 && testAfterUnsub.data.delivered === 0
      && entriesFor(EP_A1).length === beforeUnsubTest,
      'opting out removes the device and test pushes no longer reach it');
    const unsubB1 = await pushB.call('POST', '/api/push/unsubscribe', { endpoint: EP_B1 });
    check(unsubB1.status === 200 && unsubB1.data.devices === 0
      && inspect.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n === 0,
      'opting out removes the second device and leaves no test subscriptions behind');

    console.log('ok  web push: VAPID key, preferences, subscribe/unsubscribe, encryption, gating, localization, dead-subscription pruning');
  }

  /* ------------------- Window of the Day (Part 3) ------------------- */
  {
    /* Shared, deterministic helpers for the daily schedule. */
    const dayRowFor = (day) => inspect.prepare('SELECT * FROM window_days WHERE day = ?').get(day) || null;
    const setDayRow = (day, windowAt) => {
      if (dayRowFor(day)) {
        inspect.prepare('UPDATE window_days SET window_at = ? WHERE day = ?').run(windowAt, day);
      } else {
        inspect.prepare(
          'INSERT INTO window_days (day, window_at, notified_at, push_cursor, push_done, created_at) VALUES (?, ?, NULL, 0, 0, ?)',
        ).run(day, windowAt, Date.now());
      }
    };
    const forceOpen = (windowAt = Date.now() - 60_000) => {
      const nowMs = Date.now();
      const today = tehranDayKey(nowMs);
      setDayRow(today, windowAt);
      setDayRow(addDays(today, 1), nowMs + 6 * 60 * 60 * 1000);
      return { today, windowAt };
    };
    const forceClosed = () => {
      const nowMs = Date.now();
      const today = tehranDayKey(nowMs);
      const future = nowMs + 60 * 60 * 1000;
      setDayRow(today, future);
      const yesterday = addDays(today, -1);
      if (dayRowFor(yesterday)) {
        inspect.prepare('UPDATE window_days SET window_at = ? WHERE day = ?').run(future, yesterday);
      }
      setDayRow(addDays(today, 1), future + 60 * 60 * 1000);
      return { today, windowAt: future };
    };
    const windowForm = (bytes, { caption, name = 'window.jpg', type = 'image/jpeg', field = 'image' } = {}) => {
      const form = new FormData();
      if (bytes) form.append(field, new Blob([bytes], { type }), name);
      if (caption !== undefined) form.append('caption', caption);
      return form;
    };
    const windowKey = (photo) => String(photo.image || '').replace(/^\/img\//, '');
    const hasQuota = (state, used) => Array.isArray(state.mine) && state.mine.length === used
      && state.limit === WINDOW_DAILY_LIMIT && state.used === used && state.remaining === WINDOW_DAILY_LIMIT - used
      && state.canSubmit === (state.open && used < WINDOW_DAILY_LIMIT);
    // Exercise real multi-photo submissions, then remove the extra photos from
    // the board. Their entries must continue to consume the day's quota.
    const useSlots = async (client, used, until = WINDOW_DAILY_LIMIT, quota = hasQuota) => {
      const extras = [];
      for (let i = used; i < until; i++) {
        const result = await client.call('POST', '/api/window/photos', windowForm(POSTER_PNG, { type: 'image/png', name: 'extra.png' }));
        check(result.status === 201 && quota(result.data.window, i + 1)
          && result.data.window.mine[i].id === result.data.photo.id && result.data.window.mine[i].status === 'live',
        `window photo ${i + 1} uses exactly one slot and appears in order`);
        extras.push(result.data.photo.id);
      }
      for (const [index, id] of extras.entries()) {
        const removed = await client.call('DELETE', `/api/window/photos/${id}`);
        check(removed.status === 200 && quota(removed.data.window, until)
          && removed.data.window.mine[used + index].status === 'deleted', 'deleting a photo never refunds its slot');
      }
    };
    const windowUploadExists = (key) => {
      if (TARGET === 'node') return existsSync(join(work, 'data', 'uploads', key));
      const row = inspect.prepare('SELECT 1 AS x FROM uploads WHERE key = ?').get(key);
      return !!row;
    };
    const windowUploadSize = (key) => {
      if (TARGET === 'node') {
        try { return statSync(join(work, 'data', 'uploads', key)).size; } catch { return 0; }
      }
      const row = inspect.prepare('SELECT size FROM uploads WHERE key = ?').get(key);
      return row ? Number(row.size) : 0;
    };

    /* Schedule and "late" unit rules. */
    {
      const t0 = 1790000000000;
      check(WINDOW_DAILY_LIMIT === 5, 'a regular account gets exactly five photos per window');
      check(isWindowPhotoLate(t0, t0) === false
        && isWindowPhotoLate(t0 + WINDOW_LATE_AFTER_MS, t0) === false
        && isWindowPhotoLate(t0 + WINDOW_LATE_AFTER_MS + 1, t0) === true,
      'window rule: a photo is late only after two full hours past the window');
      check(windowAtForDay('2026-12-25', () => 0) === tehranWallToUtc('2026-12-25', 10 * 60)
        && windowAtForDay('2026-12-25', () => 0.5) === tehranWallToUtc('2026-12-25', 16 * 60)
        && windowAtForDay('2026-12-25', () => 0.999999999) === tehranWallToUtc('2026-12-25', 22 * 60 - 1),
      'window rule: random window time spans 10:00 (inclusive) to 22:00 (exclusive) Tehran on whole minutes');
      check(tehranDayKey(tehranWallToUtc('2026-12-25', 0)) === '2026-12-25'
        && tehranDayKey(tehranWallToUtc('2026-12-25', 23 * 60 + 59)) === '2026-12-25'
        && addDays('2026-12-31', 1) === '2027-01-01',
      'window rule: Asia/Tehran calendar day keys are stable across midnight and year boundaries');
    }

    const winAnon = new Client();
    const winA = new Client();
    const winB = new Client();
    const winC = new Client();
    const winD = new Client();
    const winE = new Client();
    const winF = new Client();
    const wa = await signup(winA, 'v10wina');
    const wb = await signup(winB, 'v10winb');
    const wc = await signup(winC, 'v10winc');
    const wd = await signup(winD, 'v10wind');
    const we = await signup(winE, 'v10wine');
    const wf = await signup(winF, 'v10winf');

    /* Every Window route requires a session. */
    {
      const guarded = [
        ['GET', '/api/window'],
        ['GET', '/api/window/photos'],
        ['POST', '/api/window/photos', windowForm(POSTER_PNG, { type: 'image/png', name: 'x.png' })],
        ['GET', '/api/window/photos/1'],
        ['DELETE', '/api/window/photos/1'],
      ];
      for (const [method, path, body] of guarded) {
        const res = await winAnon.call(method, path, body);
        check(res.status === 401, `window ${method} ${path} requires sign-in`);
      }
    }

    /* The daily schedule is shared by everyone, random within 10:00-22:00
     * Asia/Tehran, and stored once per day. */
    const firstState = await winA.call('GET', '/api/window');
    const firstWin = firstState.data && firstState.data.window;
    check(firstState.status === 200 && !!firstWin, 'signed-in user can read the Window state');
    {
      const day = firstWin.day;
      const openAt = tehranWallToUtc(day, 10 * 60);
      const closeAt = tehranWallToUtc(day, 22 * 60);
      const tomorrow = addDays(day, 1);
      const nextOpenAt = tehranWallToUtc(tomorrow, 10 * 60);
      const nextCloseAt = tehranWallToUtc(tomorrow, 22 * 60);
      check(day === tehranDayKey(firstWin.serverNow)
        && firstWin.windowAt >= openAt && firstWin.windowAt < closeAt
        && firstWin.windowAt % 60000 === 0,
      'the day window is a whole minute between 10:00 and 22:00 Asia/Tehran');
      check(firstWin.lateAfter === firstWin.windowAt + WINDOW_LATE_AFTER_MS,
        'Window state reports lateAfter as exactly two hours after windowAt');
      check(firstWin.open === (firstWin.serverNow >= firstWin.windowAt),
        'Window open flag follows the stored window time');
      if (firstWin.open) {
        check(firstWin.nextWindowAt >= nextOpenAt && firstWin.nextWindowAt < nextCloseAt
          && firstWin.nextWindowAt % 60000 === 0 && firstWin.nextWindowAt > firstWin.windowAt,
        'the next window is tomorrow at another whole minute between 10:00 and 22:00 Tehran');
      } else {
        check(firstWin.nextWindowAt === firstWin.windowAt,
          'before today\'s window opens, the next window is today\'s stored window time');
      }
      check(hasQuota(firstWin, 0) && firstWin.count === 0 && firstWin.canSubmit === firstWin.open
        && firstWin.late === (firstWin.open && isWindowPhotoLate(firstWin.serverNow, firstWin.windowAt)),
      'a fresh account has no photo, count 0, and can submit only while open');
      const todayRow = dayRowFor(day);
      check(!!todayRow && Number(todayRow.window_at) === firstWin.windowAt && !!dayRowFor(tomorrow),
        'the day and tomorrow rows are stored server-side once');
      const secondState = await winA.call('GET', '/api/window');
      const otherState = await winB.call('GET', '/api/window');
      check(secondState.data.window.day === firstWin.day
        && secondState.data.window.windowAt === firstWin.windowAt
        && secondState.data.window.nextWindowAt === firstWin.nextWindowAt
        && otherState.data.window.day === firstWin.day
        && otherState.data.window.windowAt === firstWin.windowAt
        && otherState.data.window.nextWindowAt === firstWin.nextWindowAt,
      'everyone sees the same stored window time, and repeated reads never re-randomize it');
      const emptyList = await winA.call('GET', '/api/window/photos');
      check(emptyList.status === 200 && emptyList.data.day === firstWin.day
        && emptyList.data.windowAt === firstWin.windowAt && emptyList.data.photos.length === 0
        && emptyList.data.count === 0 && emptyList.data.nextBefore === null,
      'an empty day returns no photos and no next page cursor');
    }

    /* Closed window refuses uploads with a stable error code. */
    {
      forceClosed();
      const closedState = await winC.call('GET', '/api/window');
      check(closedState.status === 200 && closedState.data.window.open === false
        && hasQuota(closedState.data.window, 0) && closedState.data.window.count === 0
        && closedState.data.window.canSubmit === false && closedState.data.window.late === false,
      'before the day window opens, the state is closed and submission is disabled');
      const closedSync = await winC.call('GET', '/api/sync');
      check(closedSync.status === 200 && !!closedSync.data.window
        && closedSync.data.window.open === false && closedSync.data.window.canSubmit === false,
      'the existing sync poll carries a closed Window badge without an extra request');
      const closedUpload = await winC.call(
        'POST', '/api/window/photos', windowForm(POSTER_PNG, { type: 'image/png', name: 'closed.png' }),
      );
      check(closedUpload.status === 403 && closedUpload.data.code === 'WINDOW_CLOSED'
        && closedUpload.data.error === 'The window is not open right now.',
      'uploading while the window is closed is refused with WINDOW_CLOSED');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM window_entries WHERE user_id = ?').get(wc.id).n === 0,
        'a refused closed-window upload stores no row');
    }

    /* Open window: EXIF/GPS is stripped server-side, captions clamp to 140,
     * and the photo appears on the day board. */
    const exifPayload = Buffer.concat([
      Buffer.from('Exif\0\0', 'binary'),
      Buffer.from('GPS 35.6892N 51.3890E secret-location', 'ascii'),
    ]);
    const exifApp1 = Buffer.alloc(4 + exifPayload.length);
    exifApp1[0] = 0xff;
    exifApp1[1] = 0xe1;
    exifApp1.writeUInt16BE(exifPayload.length + 2, 2);
    exifPayload.copy(exifApp1, 4);
    const jfifPayload = Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'binary');
    const jfifApp0 = Buffer.alloc(4 + jfifPayload.length);
    jfifApp0[0] = 0xff;
    jfifApp0[1] = 0xe0;
    jfifApp0.writeUInt16BE(jfifPayload.length + 2, 2);
    jfifPayload.copy(jfifApp0, 4);
    const exifJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8]), exifApp1, jfifApp0,
      Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]),
      Buffer.from([0x12, 0x34, 0x56, 0x78, 0xff, 0xd9]),
    ]);

    const openInfo = forceOpen();
    const openState = await winA.call('GET', '/api/window');
    check(openState.status === 200 && openState.data.window.open === true
      && hasQuota(openState.data.window, 0) && openState.data.window.count === 0
      && openState.data.window.late === false && openState.data.window.canSubmit === true
      && openState.data.window.windowAt === openInfo.windowAt,
    'during the open window, the state is open and not late');
    const openSyncA = await winA.call('GET', '/api/sync');
    check(openSyncA.status === 200 && !!openSyncA.data.window
      && openSyncA.data.window.open === true && openSyncA.data.window.canSubmit === true,
    'the existing sync poll lights the Window dot when the window is open and unposted');
    const longCaption = `  ${'w'.repeat(170)}  `;
    const uploadA = await winA.call(
      'POST', '/api/window/photos',
      windowForm(exifJpeg, { caption: longCaption, name: 'window-with-exif.jpg', type: 'image/jpeg' }),
    );
    const photoA = uploadA.data && uploadA.data.photo;
    const keyA = photoA ? windowKey(photoA) : '';
    check(uploadA.status === 201 && !!photoA && photoA.day === openInfo.today
      && photoA.caption.length === WINDOW_CAPTION_MAX
      && photoA.caption === 'w'.repeat(WINDOW_CAPTION_MAX)
      && photoA.late === false && photoA.isMine === true
      && photoA.author && photoA.author.username === 'v10wina' && photoA.author.isCreator === false
      && /^window_[a-f0-9]+\.jpg$/.test(keyA),
    'an open-window upload returns 201 with clamped caption, author, and a window_ upload key');
    check(!!photoA && hasQuota(uploadA.data.window, 1) && uploadA.data.window.mine[0].id === photoA.id
      && uploadA.data.window.mine[0].status === 'live' && uploadA.data.window.canSubmit === true
      && uploadA.data.window.count === 1,
    'the owner immediately sees their live photo and has four slots left');
    const postedSyncA = await winA.call('GET', '/api/sync');
    const unpostedSyncB = await winB.call('GET', '/api/sync');
    check(postedSyncA.status === 200 && postedSyncA.data.window
      && postedSyncA.data.window.open === true && postedSyncA.data.window.canSubmit === true
      && unpostedSyncB.data.window && unpostedSyncB.data.window.open === true
      && unpostedSyncB.data.window.canSubmit === true,
    'the sync poll allows submissions while each account has slots left');
    {
      const expected = Buffer.from(stripImageMetadata(exifJpeg));
      const servedA = await serve(new Client(), photoA.image);
      const servedBytes = Buffer.from(servedA.body);
      check(expected.length < exifJpeg.length && !expected.includes(Buffer.from('Exif'))
        && !expected.includes(Buffer.from('secret-location')),
      'server metadata stripping removes the EXIF APP1 segment');
      check(servedA.status === 200 && servedBytes.length === expected.length
        && Buffer.compare(servedBytes, expected) === 0
        && !servedBytes.includes(Buffer.from('Exif'))
        && !servedBytes.includes(Buffer.from('secret-location'))
        && servedBytes.includes(Buffer.from('JFIF')),
      'served window photo has no EXIF/GPS bytes and keeps the image payload');
      check(windowUploadExists(keyA) && windowUploadSize(keyA) === expected.length,
        'stored window upload contains exactly the stripped bytes');
      const stateAfter = await winA.call('GET', '/api/window');
      check(hasQuota(stateAfter.data.window, 1) && stateAfter.data.window.mine[0].id === photoA.id
        && stateAfter.data.window.mine[0].image === photoA.image
        && stateAfter.data.window.mine[0].status === 'live'
        && stateAfter.data.window.count === 1 && stateAfter.data.window.canSubmit === true,
      'state after upload reports the live own photo and remaining quota');
      const listB = await winB.call('GET', '/api/window/photos');
      check(listB.status === 200 && listB.data.photos.length === 1
        && listB.data.count === 1 && listB.data.windowAt === openInfo.windowAt
        && listB.data.nextBefore === null
        && listB.data.photos[0].id === photoA.id
        && listB.data.photos[0].isMine === false
        && listB.data.photos[0].author.username === 'v10wina'
        && listB.data.photos[0].caption === 'w'.repeat(WINDOW_CAPTION_MAX),
      'another signed-in viewer sees the photo with author and caption in the day list');
      const detailB = await winB.call('GET', `/api/window/photos/${photoA.id}`);
      check(detailB.status === 200 && detailB.data.photo.id === photoA.id
        && detailB.data.photo.image === photoA.image && detailB.data.photo.isMine === false,
      'window photo detail is readable by another signed-in viewer');
      const storageA = await winA.call('GET', '/api/me/storage');
      check(storageA.status === 200 && storageA.data.counts.images >= 1
        && storageA.data.largest.some((item) => item.key === keyA),
      'storage breakdown includes a live window photo');
      await useSlots(winA, 1);
      const overLimit = await winA.call(
        'POST', '/api/window/photos', windowForm(POSTER_PNG, { type: 'image/png', name: 'sixth.png' }),
      );
      check(overLimit.status === 409 && overLimit.data.code === 'WINDOW_LIMIT_REACHED',
        'the sixth photo is refused with WINDOW_LIMIT_REACHED');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM window_entries WHERE user_id = ? AND day = ?').get(wa.id, openInfo.today).n === WINDOW_DAILY_LIMIT,
        'a refused sixth submission adds no row');
      const fullSync = await winA.call('GET', '/api/sync');
      check(fullSync.data.window.open === true && fullSync.data.window.canSubmit === false,
        'the sync poll disables submission when the quota is full');
      await useSlots(creator, 0, WINDOW_DAILY_LIMIT + 1, (state, used) =>
        state.limit === null && state.remaining === null && state.canSubmit === true
        && state.used === used && state.mine.length === used);
    }

    /* Only one concurrent submission can claim the last slot. */
    const photoB = await (async () => {
      await useSlots(winB, 0, WINDOW_DAILY_LIMIT - 1);
      const [r1, r2] = await Promise.all([
        winB.call('POST', '/api/window/photos', windowForm(POSTER_PNG, {
          caption: 'B window', name: 'b1.png', type: 'image/png', field: 'image',
        })),
        winB.call('POST', '/api/window/photos', windowForm(ALT_POSTER_PNG, {
          caption: 'B window', name: 'b2.png', type: 'image/png', field: 'photo',
        })),
      ]);
      const statuses = [r1.status, r2.status].sort((x, y) => x - y);
      const winner = r1.status === 201 ? r1 : r2;
      const loser = r1.status === 201 ? r2 : r1;
      check(statuses[0] === 201 && statuses[1] === 409
        && loser.data.code === 'WINDOW_LIMIT_REACHED' && hasQuota(winner.data.window, WINDOW_DAILY_LIMIT)
        && winner.data.photo.caption === 'B window'
        && winner.data.photo.day === openInfo.today,
      'two concurrent uploads from one person yield one 201 and one 409');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM window_entries WHERE user_id = ? AND day = ?').get(wb.id, openInfo.today).n === WINDOW_DAILY_LIMIT,
        'concurrent submissions fill the quota without exceeding it');
      return winner.data.photo;
    })();
    const keyB = windowKey(photoB);

    /* Invalid uploads never create a row or consume the daily slot. */
    {
      const noFile = await winC.call('POST', '/api/window/photos', windowForm(null, { caption: 'no file' }));
      check(noFile.status === 400 && noFile.data.error === 'Choose a photo from your window.',
        'a window upload without a photo is rejected');
      const notImage = await winC.call('POST', '/api/window/photos', windowForm(
        Buffer.from('this is not an image at all'), { name: 'fake.png', type: 'image/png' },
      ));
      check(notImage.status === 400 && /JPG, PNG, GIF or WEBP/.test(notImage.data.error || ''),
        'a non-image window upload is rejected by magic bytes');
      const huge = Buffer.concat([POSTER_PNG, Buffer.alloc(WINDOW_MAX_IMAGE_BYTES + 1 - POSTER_PNG.length)]);
      const tooLarge = await winC.call('POST', '/api/window/photos', windowForm(
        huge, { name: 'huge.png', type: 'image/png' },
      ));
      check(tooLarge.status === 413 && /too large/i.test(tooLarge.data.error || ''),
        'a window upload over 1.8 MB is rejected with 413');
      const stillOpen = await winC.call('GET', '/api/window');
      check(stillOpen.data.window.canSubmit === true && hasQuota(stillOpen.data.window, 0)
        && inspect.prepare('SELECT COUNT(*) AS n FROM window_entries WHERE user_id = ?').get(wc.id).n === 0,
      'rejected uploads leave the daily slot available');
    }

    const uploadC = await winC.call(
      'POST', '/api/window/photos', windowForm(POSTER_PNG, { caption: 'C window', name: 'c.png', type: 'image/png' }),
    );
    const photoC = uploadC.data && uploadC.data.photo;
    const keyC = photoC ? windowKey(photoC) : '';
    check(uploadC.status === 201 && !!photoC && photoC.late === false && photoC.caption === 'C window',
      'a valid window upload succeeds after rejected attempts');

    /* Late rule: more than two hours after the stored window is marked late. */
    const lateAt = Date.now() - WINDOW_LATE_AFTER_MS - 60_000;
    forceOpen(lateAt);
    const lateState = await winD.call('GET', '/api/window');
    check(lateState.status === 200 && lateState.data.window.open === true
      && lateState.data.window.late === true
      && lateState.data.window.windowAt === lateAt
      && lateState.data.window.lateAfter === lateAt + WINDOW_LATE_AFTER_MS
      && lateState.data.window.lateAfter < lateState.data.window.serverNow,
    'the state marks the window late after two hours and reports the exact cutoff');
    const uploadD = await winD.call(
      'POST', '/api/window/photos', windowForm(ALT_POSTER_PNG, { caption: 'D late window', name: 'd.png', type: 'image/png' }),
    );
    const photoD = uploadD.data && uploadD.data.photo;
    const keyD = photoD ? windowKey(photoD) : '';
    check(uploadD.status === 201 && !!photoD && photoD.late === true
      && photoD.createdAt > uploadD.data.window.lateAfter
      && uploadD.data.window.late === true && hasQuota(uploadD.data.window, 1) && uploadD.data.window.mine[0].late === true,
    'a photo uploaded after the two-hour cutoff is stored and marked late');
    {
      const lateList = await winA.call('GET', '/api/window/photos');
      check(lateList.data.photos[0].id === photoD.id && lateList.data.photos[0].late === true,
        'the day list exposes the late flag on the newest photo');
    }

    forceOpen();
    const uploadE = await winE.call(
      'POST', '/api/window/photos', windowForm(ALT_POSTER_PNG, { caption: 'E window', name: 'e.png', type: 'image/png' }),
    );
    const photoE = uploadE.data && uploadE.data.photo;
    const keyE = photoE ? windowKey(photoE) : '';
    check(uploadE.status === 201 && !!photoE && photoE.late === false,
      'a photo inside the first two hours is not late');

    /* Paging: newest first, cursor by id, no overlap. */
    {
      const page1 = await winA.call('GET', '/api/window/photos?limit=2');
      check(page1.status === 200 && page1.data.count === 5
        && page1.data.photos.map((p) => p.id).join(',') === [photoE.id, photoD.id].join(',')
        && page1.data.nextBefore === photoD.id,
      'first page returns the two newest photos and a nextBefore cursor');
      const page2 = await winA.call('GET', `/api/window/photos?limit=2&before=${page1.data.nextBefore}`);
      check(page2.status === 200 && page2.data.photos.map((p) => p.id).join(',') === [photoC.id, photoB.id].join(',')
        && page2.data.nextBefore === photoB.id && page2.data.count === 5,
      'second page continues strictly older without overlap');
      const page3 = await winA.call('GET', `/api/window/photos?limit=2&before=${page2.data.nextBefore}`);
      check(page3.status === 200 && page3.data.photos.length === 1
        && page3.data.photos[0].id === photoA.id && page3.data.nextBefore === null,
      'last page returns the remaining photo and no nextBefore');
      const all = [...page1.data.photos, ...page2.data.photos, ...page3.data.photos];
      check(new Set(all.map((p) => p.id)).size === 5
        && all.every((p, i) => i === 0 || all[i - 1].id > p.id),
      'paging returns every live photo once in descending id order');
    }

    /* Mutes hide photos in both directions, and expired temporary mutes do not. */
    {
      const muteAC = await winA.call('POST', '/api/users/v10winc/mute');
      const listAMuted = await winA.call('GET', '/api/window/photos');
      const listBMuted = await winB.call('GET', '/api/window/photos');
      const detailAMuted = await winA.call('GET', `/api/window/photos/${photoC.id}`);
      check(muteAC.status === 200 && listAMuted.data.count === 4
        && !listAMuted.data.photos.some((p) => p.id === photoC.id)
        && listBMuted.data.count === 5 && listBMuted.data.photos.some((p) => p.id === photoC.id)
        && detailAMuted.status === 404,
      'muting an author hides their window photo from the muter only');
      await winC.call('POST', '/api/users/v10wina/mute');
      const listCMuted = await winC.call('GET', '/api/window/photos');
      const listAStill = await winA.call('GET', '/api/window/photos');
      check(listCMuted.data.count === 4 && !listCMuted.data.photos.some((p) => p.id === photoA.id)
        && listAStill.data.count === 4,
      'a mute in the other direction also hides the muter\'s photo from the viewer');
      await winA.call('DELETE', '/api/users/v10winc/mute');
      const listAStillBlocked = await winA.call('GET', '/api/window/photos');
      check(listAStillBlocked.data.count === 4,
        'removing only one side of a two-way mute keeps the other direction hidden');
      await winC.call('DELETE', '/api/users/v10wina/mute');
      const listARestored = await winA.call('GET', '/api/window/photos');
      const listCRestored = await winC.call('GET', '/api/window/photos');
      check(listARestored.data.count === 5 && listCRestored.data.count === 5,
        'removing both mutes restores the photos');
      await winA.call('POST', '/api/users/v10winc/mute', { hours: 1 });
      const tempHidden = await winA.call('GET', '/api/window/photos');
      inspect.prepare('UPDATE mute_expiries SET expires_at = ? WHERE user_id = ? AND muted_id = ?')
        .run(Date.now() - 1000, wa.id, wc.id);
      const tempExpired = await winA.call('GET', '/api/window/photos');
      check(tempHidden.data.count === 4 && tempExpired.data.count === 5,
        'an expired temporary mute no longer hides the window photo');
      await winA.call('DELETE', '/api/users/v10winc/mute');
    }

    /* Reporting and moderation removal apply to window photos, and an accepted
     * appeal restores the same photo. */
    {
      const selfReport = await winC.call('POST', '/api/reports', {
        targetType: 'window', targetId: photoC.id, reason: 'spam', note: 'self',
      });
      check(selfReport.status === 400, 'a person cannot report their own window photo');
      const reportC = await winB.call('POST', '/api/reports', {
        targetType: 'window', targetId: photoC.id, reason: 'spam', note: 'Window report test',
      });
      check(reportC.status === 201 && reportC.data.report.targetType === 'window'
        && reportC.data.report.targetId === photoC.id
        && reportC.data.report.available === true
        && reportC.data.report.target && reportC.data.report.target.href === `/window?photo=${photoC.id}`
        && reportC.data.report.target.label === 'C window',
      'a window photo can be reported and the report preview links to the photo');
      const reportId = reportC.data.report.id;
      const creatorReports = await creator.call('GET', '/api/reports');
      const creatorRow = creatorReports.data.reports.find((row) => row.id === reportId);
      check(!!creatorRow && creatorRow.targetType === 'window' && creatorRow.targetId === photoC.id
        && creatorRow.target && creatorRow.target.href === `/window?photo=${photoC.id}`
        && creatorRow.owner && creatorRow.owner.username === 'v10winc',
      'the creator moderation queue shows the reported window photo and its owner');
      const removeC = await creator.call('POST', `/api/reports/${reportId}/actions`, {
        action: 'remove_post', reason: 'Window photo violated the rules', note: 'Removed in Part 3 test',
      });
      check(removeC.status === 200 && removeC.data.action.action === 'remove_post'
        && removeC.data.report.status === 'resolved',
      'creator can remove a reported window photo with the remove_post action');
      const moderationActionId = removeC.data.action.id;
      const removalRow = inspect.prepare('SELECT * FROM window_removals WHERE photo_id = ?').get(photoC.id);
      check(!!removalRow && Number(removalRow.report_id) === reportId
        && removalRow.removed_reason === 'Window photo violated the rules'
        && removalRow.restored_at === null,
      'moderation removal is recorded in window_removals');
      const listBRemoved = await winB.call('GET', '/api/window/photos');
      const detailBRemoved = await winB.call('GET', `/api/window/photos/${photoC.id}`);
      const imgRemoved = await serve(new Client(), `/img/${keyC}`);
      check(listBRemoved.data.count === 4 && !listBRemoved.data.photos.some((p) => p.id === photoC.id)
        && detailBRemoved.status === 404 && imgRemoved.status === 404,
      'a removed window photo disappears from list/detail and is not served from /img');
      check(windowUploadExists(keyC),
        'moderation removal keeps the upload bytes so the photo can be restored');
      const stateCRemoved = await winC.call('GET', '/api/window');
      check(hasQuota(stateCRemoved.data.window, 1) && stateCRemoved.data.window.mine[0].status === 'removed'
        && stateCRemoved.data.window.mine[0].image === null
        && stateCRemoved.data.window.mine[0].removedReason === 'Window photo violated the rules'
        && stateCRemoved.data.window.canSubmit === true,
      'the owner sees the reason and the removal still consumes one slot');
      await useSlots(winC, 1);
      const reuploadRemoved = await winC.call(
        'POST', '/api/window/photos', windowForm(POSTER_PNG, { type: 'image/png', name: 'again.png' }),
      );
      check(reuploadRemoved.status === 409 && reuploadRemoved.data.code === 'WINDOW_LIMIT_REACHED',
        'a moderation-removed photo counts towards the daily limit');
      const reportRemoved = await winA.call('POST', '/api/reports', {
        targetType: 'window', targetId: photoC.id, reason: 'spam', note: 'again',
      });
      check(reportRemoved.status === 404, 'a removed window photo cannot be reported again');
      const queueAfterRemove = await creator.call('GET', '/api/reports');
      const rowAfterRemove = queueAfterRemove.data.reports.find((row) => row.id === reportId);
      check(rowAfterRemove && rowAfterRemove.status === 'resolved'
        && rowAfterRemove.actions.some((entry) => entry.action === 'remove_post'),
      'the moderation queue keeps the resolved window report and its remove_post action');
      const removeAgain = await creator.call('POST', `/api/reports/${reportId}/actions`, {
        action: 'remove_post', reason: 'again',
      });
      check(removeAgain.status === 400, 'removing an already removed window photo is refused');
      const noticesC = await winC.call('GET', '/api/notifications');
      const removedNotice = noticesC.data.notifications.find((n) => n.type === 'moderation_window_removed');
      check(!!removedNotice && removedNotice.body === 'Window photo violated the rules'
        && removedNotice.actor && removedNotice.actor.username === 'v10creator',
      'the owner receives a moderation_window_removed notification with the reason');
      const modStateC = await winC.call('GET', '/api/me/moderation');
      const historyRow = modStateC.data.history.find((row) => row.targetType === 'window' && row.targetId === photoC.id);
      check(!!historyRow && historyRow.action === 'remove_post'
        && historyRow.reason === 'Window photo violated the rules' && historyRow.appealable === true,
      'the owner moderation history exposes the window removal and its reason');
      const appealC = await winC.call('POST', '/api/appeals', {
        moderationActionId, message: 'Please restore my window photo.',
      });
      check(appealC.status === 201 && appealC.data.appeal.targetType === 'window_removal'
        && appealC.data.appeal.targetId === photoC.id
        && appealC.data.appeal.status === 'pending'
        && appealC.data.appeal.moderationActionId === moderationActionId,
      'the owner can appeal a window photo removal as window_removal');
      const appealsList = await creator.call('GET', '/api/moderation/appeals?status=pending');
      const appealRow = appealsList.data.appeals.find((row) => row.id === appealC.data.appeal.id);
      check(!!appealRow && appealRow.targetType === 'window_removal' && appealRow.targetId === photoC.id
        && appealRow.action && appealRow.action.action === 'remove_post'
        && appealRow.user && appealRow.user.username === 'v10winc',
      'the creator appeal queue shows the window removal appeal');
      const decideC = await creator.call('POST', `/api/moderation/appeals/${appealC.data.appeal.id}/decision`, {
        decision: 'accept', note: 'Restored after review',
      });
      check(decideC.status === 200 && decideC.data.appeal.status === 'accepted'
        && decideC.data.appeal.decisionNote === 'Restored after review',
      'the creator can accept the window removal appeal');
      const restoredRow = inspect.prepare('SELECT * FROM window_removals WHERE photo_id = ?').get(photoC.id);
      check(!!restoredRow && restoredRow.restored_at !== null
        && restoredRow.restored_reason === 'Restored after review',
      'an accepted appeal marks the window removal restored');
      const listBRestored = await winB.call('GET', '/api/window/photos');
      const detailBRestored = await winB.call('GET', `/api/window/photos/${photoC.id}`);
      const imgRestored = await serve(new Client(), `/img/${keyC}`);
      check(listBRestored.data.count === 5 && listBRestored.data.photos.some((p) => p.id === photoC.id)
        && detailBRestored.status === 200 && imgRestored.status === 200
        && Buffer.compare(Buffer.from(imgRestored.body), POSTER_PNG) === 0,
      'accepting the appeal restores the same window photo in list, detail and /img');
      const stateCRestored = await winC.call('GET', '/api/window');
      check(hasQuota(stateCRestored.data.window, WINDOW_DAILY_LIMIT) && stateCRestored.data.window.mine[0].status === 'live'
        && stateCRestored.data.window.mine[0].image === photoC.image
        && stateCRestored.data.window.mine[0].removedReason === ''
        && stateCRestored.data.window.canSubmit === false,
      'the owner sees the restored photo as live again');
    }

    /* Owners can delete their own photo; the bytes are removed and the day's
     * slot stays used. */
    {
      const storageBeforeDelete = await winD.call('GET', '/api/me/storage');
      check(storageBeforeDelete.data.counts.images >= 1
        && storageBeforeDelete.data.largest.some((item) => item.key === keyD),
      'storage breakdown includes the owner\'s window photo before deletion');
      const foreignDelete = await winA.call('DELETE', `/api/window/photos/${photoD.id}`);
      check(foreignDelete.status === 403 && foreignDelete.data.error === 'That is not your window photo.',
        'someone else cannot delete another person\'s window photo');
      check((await winA.call('GET', `/api/window/photos/${photoD.id}`)).status === 200,
        'a refused foreign delete leaves the photo live');
      const deleteD = await winD.call('DELETE', `/api/window/photos/${photoD.id}`);
      check(deleteD.status === 200 && deleteD.data.ok === true
        && hasQuota(deleteD.data.window, 1) && deleteD.data.window.mine[0].status === 'deleted'
        && deleteD.data.window.mine[0].image === null
        && deleteD.data.window.canSubmit === true,
      'the owner can delete their window photo and the state shows it deleted');
      const rowD = inspect.prepare('SELECT * FROM window_entries WHERE id = ?').get(photoD.id);
      check(!!rowD && rowD.deleted_at !== null && rowD.image_key === keyD
        && !windowUploadExists(keyD) && (await serve(new Client(), `/img/${keyD}`)).status === 404,
      'owner deletion soft-deletes the row, removes upload bytes and makes /img return 404');
      const listBAfterD = await winB.call('GET', '/api/window/photos');
      check(listBAfterD.data.count === 4 && !listBAfterD.data.photos.some((p) => p.id === photoD.id)
        && (await winB.call('GET', `/api/window/photos/${photoD.id}`)).status === 404,
      'a deleted window photo is hidden from the list and detail');
      const deleteAgain = await winD.call('DELETE', `/api/window/photos/${photoD.id}`);
      check(deleteAgain.status === 404, 'deleting an already deleted window photo returns 404');
      await useSlots(winD, 1);
      const reuploadD = await winD.call(
        'POST', '/api/window/photos', windowForm(POSTER_PNG, { type: 'image/png', name: 'again.png' }),
      );
      check(reuploadD.status === 409 && reuploadD.data.code === 'WINDOW_LIMIT_REACHED',
        'a deleted photo still counts towards the daily limit');
      const reportDeleted = await winA.call('POST', '/api/reports', {
        targetType: 'window', targetId: photoD.id, reason: 'spam', note: 'deleted',
      });
      check(reportDeleted.status === 404, 'a deleted window photo cannot be reported');
      const storageAfterDelete = await winD.call('GET', '/api/me/storage');
      check(storageAfterDelete.data.counts.images === 0
        && !storageAfterDelete.data.largest.some((item) => item.key === keyD),
      'deleting the window photo removes it from the storage breakdown');
    }

    /* Suspended, deactivated and deleted authors are hidden from everyone. */
    {
      const suspResult = inspect.prepare(
        `INSERT INTO user_restrictions
           (user_id, moderator_id, kind, reason, note, starts_at, expires_at, lifted_at, lifted_by, created_at)
         VALUES (?, ?, 'suspension', 'Test suspension', '', ?, NULL, NULL, NULL, ?)`,
      ).run(we.id, creatorUser.id, Date.now(), Date.now());
      const listSusp = await winB.call('GET', '/api/window/photos');
      const detailSusp = await winB.call('GET', `/api/window/photos/${photoE.id}`);
      check(listSusp.data.count === 3 && !listSusp.data.photos.some((p) => p.id === photoE.id)
        && detailSusp.status === 404,
      'a suspended author\'s window photo is hidden from list and detail');
      inspect.prepare('UPDATE user_restrictions SET lifted_at = ? WHERE id = ?').run(Date.now(), Number(suspResult.lastInsertRowid));
      const listUnsusp = await winB.call('GET', '/api/window/photos');
      check(listUnsusp.data.count === 4 && listUnsusp.data.photos.some((p) => p.id === photoE.id),
        'lifting the suspension restores the author\'s window photo');
      inspect.prepare('UPDATE users SET deactivated_at = ? WHERE id = ?').run(Date.now(), we.id);
      const listDeact = await winB.call('GET', '/api/window/photos');
      const detailDeact = await winB.call('GET', `/api/window/photos/${photoE.id}`);
      check(listDeact.data.count === 3 && !listDeact.data.photos.some((p) => p.id === photoE.id)
        && detailDeact.status === 404,
      'a deactivated author\'s window photo is hidden');
      inspect.prepare('UPDATE users SET deactivated_at = NULL WHERE id = ?').run(we.id);
      check((await winB.call('GET', '/api/window/photos')).data.count === 4,
        'reactivating the author restores the window photo');
      const deleteE = await winE.call('DELETE', '/api/me', {
        password: 'correct-horse-battery', username: 'v10wine',
      });
      check(deleteE.status === 200 && deleteE.data.deleted === true,
        'the window author can delete their account');
      check(inspect.prepare('SELECT COUNT(*) AS n FROM window_entries WHERE user_id = ?').get(we.id).n === 0
        && !windowUploadExists(keyE)
        && (await serve(new Client(), `/img/${keyE}`)).status === 404,
      'account deletion removes window photos and their upload bytes');
      const listAfterE = await winB.call('GET', '/api/window/photos');
      check(listAfterE.data.count === 3 && !listAfterE.data.photos.some((p) => p.id === photoE.id)
        && (await winB.call('GET', `/api/window/photos/${photoE.id}`)).status === 404,
      'a deleted account\'s window photo is gone from the board');
    }

    /* A photo can still be added to yesterday's open window until today's
     * window opens, then today has its own slot. */
    {
      const nowRoll = Date.now();
      const todayRoll = tehranDayKey(nowRoll);
      const yesterdayRoll = addDays(todayRoll, -1);
      const todayFuture = nowRoll + 60 * 60 * 1000;
      setDayRow(todayRoll, todayFuture);
      setDayRow(addDays(todayRoll, 1), nowRoll + 6 * 60 * 60 * 1000);
      setDayRow(yesterdayRoll, nowRoll - 30 * 60 * 1000);
      const yesterdayAt = Number(dayRowFor(yesterdayRoll).window_at);
      const rollState1 = await winF.call('GET', '/api/window');
      check(rollState1.status === 200 && rollState1.data.window.day === yesterdayRoll
        && rollState1.data.window.open === true
        && rollState1.data.window.windowAt === yesterdayAt
        && rollState1.data.window.nextWindowAt === todayFuture
        && rollState1.data.window.canSubmit === true,
      'before today\'s window opens, yesterday\'s still-open window is active');
      const yesterdayUpload = await winF.call(
        'POST', '/api/window/photos', windowForm(POSTER_PNG, { caption: 'F yesterday', name: 'f1.png', type: 'image/png' }),
      );
      const photoFY = yesterdayUpload.data && yesterdayUpload.data.photo;
      check(yesterdayUpload.status === 201 && !!photoFY && photoFY.day === yesterdayRoll
        && yesterdayUpload.data.window.day === yesterdayRoll,
      'a photo can be added to yesterday\'s window until today\'s window opens');
      const todayPast = Date.now() - 60_000;
      setDayRow(todayRoll, todayPast);
      const rollState2 = await winF.call('GET', '/api/window');
      check(rollState2.data.window.day === todayRoll && rollState2.data.window.open === true
        && rollState2.data.window.windowAt === todayPast
        && rollState2.data.window.canSubmit === true && hasQuota(rollState2.data.window, 0),
      'once today\'s window opens, today becomes active and yesterday stops accepting photos');
      const todayUpload = await winF.call(
        'POST', '/api/window/photos', windowForm(ALT_POSTER_PNG, { caption: 'F today', name: 'f2.png', type: 'image/png' }),
      );
      const photoFT = todayUpload.data && todayUpload.data.photo;
      check(todayUpload.status === 201 && !!photoFT && photoFT.day === todayRoll
        && todayUpload.data.window.day === todayRoll,
      'the same person gets a fresh slot for today\'s window');
      const yList = await winF.call('GET', `/api/window/photos?day=${yesterdayRoll}`);
      const tList = await winF.call('GET', `/api/window/photos?day=${todayRoll}`);
      check(yList.status === 200 && yList.data.day === yesterdayRoll
        && yList.data.photos.some((p) => p.id === photoFY.id)
        && !yList.data.photos.some((p) => p.id === photoFT.id)
        && tList.status === 200 && tList.data.day === todayRoll
        && tList.data.photos.some((p) => p.id === photoFT.id)
        && !tList.data.photos.some((p) => p.id === photoFY.id),
      'yesterday and today keep separate photo lists');
      const yUploadClosed = await winD.call('GET', '/api/window');
      check(yUploadClosed.data.window.day === todayRoll,
        'everyone now sees today as the active day');
    }

    /* Daily push fan-out: opt-out, category mute, dead-subscription pruning,
     * bounded batches, one push per user per day. */
    {
      inspect.prepare('UPDATE window_days SET push_done = 1').run();
      // Reuse the existing window test accounts (ids wa < wb < wc < wd) so
      // this test stays within the signup rate limit.
      const wp1 = winA;
      const wp2 = winB;
      const wp3 = winC;
      const wp4 = winD;
      const wpu1 = wa;
      const wpu2 = wb;
      const wpu3 = wc;
      const wpu4 = wd;
      const k1 = await makeSubscriptionKeys();
      const k2 = await makeSubscriptionKeys();
      const k3 = await makeSubscriptionKeys();
      const k4 = await makeSubscriptionKeys();
      const EP_W1 = 'https://push.test/ok/w1';
      const EP_W2 = 'https://push.test/ok/w2';
      const EP_W3 = 'https://push.test/gone/w3';
      const EP_W4 = 'https://push.test/ok/w4';
      await wp1.call('PUT', '/api/push/preferences', { preferences: { lang: 'fa', windowOfDay: true } });
      await wp2.call('PUT', '/api/push/preferences', { preferences: { windowOfDay: false } });
      await wp4.call('PUT', '/api/me/notification-categories', { categories: { posts: false } });
      const subs = [
        await wp1.call('POST', '/api/push/subscribe', { endpoint: EP_W1, keys: { p256dh: k1.p256dh, auth: k1.authKey } }),
        await wp2.call('POST', '/api/push/subscribe', { endpoint: EP_W2, keys: { p256dh: k2.p256dh, auth: k2.authKey } }),
        await wp3.call('POST', '/api/push/subscribe', { endpoint: EP_W3, keys: { p256dh: k3.p256dh, auth: k3.authKey } }),
        await wp4.call('POST', '/api/push/subscribe', { endpoint: EP_W4, keys: { p256dh: k4.p256dh, auth: k4.authKey } }),
      ];
      check(subs.every((s) => s.status === 200 && s.data.ok === true)
        && inspect.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n === 4,
      'four window push test devices subscribe before the fan-out');

      const pushDay = tehranDayKey(Date.now());
      inspect.prepare('UPDATE window_days SET push_done = 1').run();
      setDayRow(pushDay, Date.now() - 60_000);
      inspect.prepare(
        'UPDATE window_days SET notified_at = NULL, push_cursor = 0, push_done = 0 WHERE day = ?',
      ).run(pushDay);
      const tickTrigger = async (client) => {
        const res = await client.call('GET', '/api/window');
        if (flushBackground) await flushBackground();
        return res;
      };
      const pushRow = () => dayRowFor(pushDay);

      /* Batch 1 claims the first two subscribed users (wp1, wp2). */
      await tickTrigger(wp1);
      await waitFor(() => {
        const row = pushRow();
        return row && Number(row.push_cursor) === wpu2.id;
      }, 'first window push batch cursor');
      await waitForEntries(EP_W1, 0, 'window of day push');
      const afterFirst = pushRow();
      check(Number(afterFirst.push_cursor) === wpu2.id && Number(afterFirst.push_done) === 0
        && Number(afterFirst.notified_at) > 0,
      'the first tick claims only the first batch of two users and marks notified_at');
      const firstNotifiedAt = Number(afterFirst.notified_at);
      check(entriesFor(EP_W1).length === 1 && entriesFor(EP_W2).length === 0
        && entriesFor(EP_W4).length === 0
        && !!inspect.prepare('SELECT 1 AS x FROM push_subscriptions WHERE endpoint = ?').get(EP_W3),
      'only the opted-in first user receives batch 1; opted-out and later users do not');
      const windowPush = await payloadFrom(k1, entriesFor(EP_W1)[0]);
      const windowNote = windowPush.notification;
      check(windowPush.web_push === 8030
        && windowNote.title === 'پنجرهٔ روز'
        && windowNote.body === 'از پنجره‌ات یک عکس بگیر.'
        && windowNote.lang === 'fa' && windowNote.dir === 'rtl'
        && windowNote.navigate === `${BASE}/#/window`
        && windowNote.tag === `twenty-wotd-${pushDay}`
        && windowNote.data.kind === 'window_of_day'
        && windowNote.data.url === `${BASE}/#/window`,
      'the daily window push has the localized title/body, RTL direction, tag, URL and kind');

      /* Batch 2 processes wp3 (dead endpoint) and wp4 (category off). */
      await tickTrigger(wp2);
      await waitFor(() => {
        const row = pushRow();
        return row && Number(row.push_cursor) === wpu4.id;
      }, 'second window push batch cursor');
      await waitFor(() => !inspect.prepare('SELECT 1 AS x FROM push_subscriptions WHERE endpoint = ?').get(EP_W3),
        'dead window push subscription pruned');
      const afterSecond = pushRow();
      check(Number(afterSecond.push_cursor) === wpu4.id && Number(afterSecond.push_done) === 0
        && Number(afterSecond.notified_at) === firstNotifiedAt,
      'the second tick advances the cursor and leaves notified_at unchanged');
      check(readLog().some((entry) => entry.endpoint === EP_W3 && entry.status === 410)
        && entriesFor(EP_W3).length === 0
        && entriesFor(EP_W4).length === 0 && entriesFor(EP_W2).length === 0
        && entriesFor(EP_W1).length === 1,
      'the dead endpoint is pruned on 410, the category-off user gets no push, and wp1 gets no duplicate');
      check(!!inspect.prepare('SELECT 1 AS x FROM push_subscriptions WHERE endpoint = ?').get(EP_W4),
        'a live subscription is kept when its category is off');

      /* Batch 3 finds no more users and marks the day done. */
      await tickTrigger(wp3);
      await waitFor(() => Number(pushRow().push_done) === 1, 'window push day marked done');
      const afterThird = pushRow();
      check(Number(afterThird.push_done) === 1 && Number(afterThird.push_cursor) === wpu4.id
        && Number(afterThird.notified_at) === firstNotifiedAt,
      'the final tick marks the day done without moving the cursor or notified_at');
      await tickTrigger(wp4);
      await new Promise((resolve) => setTimeout(resolve, 120));
      if (flushBackground) await flushBackground();
      check(entriesFor(EP_W1).length === 1 && entriesFor(EP_W2).length === 0
        && entriesFor(EP_W4).length === 0 && Number(pushRow().push_done) === 1,
      'later ticks after push_done send no duplicate window push');
    }

    console.log('ok  window of the day: schedule, five-photo quota, concurrent final slot, EXIF stripping, late rule, paging, mutes, reports/moderation/appeals, owner delete, hidden authors, day rollover, daily push');

    /* ------------------- Roll of 20 (Part 4) ------------------- */
    {
      // Isolate roll pushes from any subscriptions left by earlier blocks.
      inspect.prepare('DELETE FROM push_subscriptions').run();
      const rollAnon = new Client();
      const rollA = winA; // Persian, rollDeveloped on; two devices (one dead)
      const rollB = winB; // rollDeveloped switched off; its roll is reviewed/discarded
      const rollC = winC; // account deletion
      const rollD = winD; // Posts category switched off
      const rollForm = (bytes, { name = 'frame.png', type = 'image/png', field = 'image', width, height } = {}) => {
        const form = new FormData();
        if (bytes) form.append(field, new Blob([bytes], { type }), name);
        if (width !== undefined) form.append('width', String(width));
        if (height !== undefined) form.append('height', String(height));
        return form;
      };
      const rollKeys = (rollId) => inspect.prepare(
        'SELECT id, position, image_key FROM roll_frames WHERE roll_id = ? ORDER BY position ASC, id ASC',
      ).all(rollId);
      const rollRowFor = (userId) => inspect.prepare(
        'SELECT * FROM rolls WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      ).get(userId) || null;
      const rollFrameBytes = async (client, id) => {
        const res = await client.raw('GET', `/api/roll/frames/${id}/image`);
        return { status: res.status, headers: res.headers, body: new Uint8Array(await res.arrayBuffer()) };
      };
      const fillRoll = async (client, width = 4, height = 4) => {
        let rollId = null;
        for (let i = 1; i <= 20; i += 1) {
          const res = await client.call(
            'POST', '/api/roll/frames',
            rollForm(i % 2 ? POSTER_PNG : ALT_POSTER_PNG, { width, height }),
          );
          if (res.status !== 201) throw new Error(`roll frame ${i}: ${res.status} ${JSON.stringify(res.data)}`);
          if (i === 1) rollId = res.data.roll.id;
        }
        return rollId;
      };
      const settlePush = async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (flushBackground) await flushBackground();
      };

      /* Auth, empty state, and refused early actions. */
      check((await rollAnon.call('GET', '/api/roll')).status === 401
        && (await rollAnon.call('POST', '/api/roll/frames', rollForm(POSTER_PNG))).status === 401
        && (await rollAnon.call('POST', '/api/roll/publish')).status === 401
        && (await rollAnon.call('POST', '/api/roll/discard')).status === 401,
      'every Roll route requires a session');
      const emptyRoll = await rollA.call('GET', '/api/roll');
      check(emptyRoll.status === 200 && emptyRoll.data.roll === null,
        'an account without a roll reports no active roll');
      check((await rollA.call('POST', '/api/roll/publish')).status === 409
        && (await rollA.call('POST', '/api/roll/discard')).status === 409,
      'publishing or discarding without an active roll is refused');

      /* Push subscriptions: owner A has a live and a dead device; B opted out;
       * D has the Posts category off. Roll push goes only to the roll owner. */
      const rk1 = await makeSubscriptionKeys();
      const rk2 = await makeSubscriptionKeys();
      const rk3 = await makeSubscriptionKeys();
      const rk4 = await makeSubscriptionKeys();
      const EP_R1 = 'https://push.test/ok/roll1';
      const EP_R2 = 'https://push.test/ok/roll2';
      const EP_R3 = 'https://push.test/gone/roll3';
      const EP_R4 = 'https://push.test/ok/roll4';
      await rollA.call('PUT', '/api/push/preferences', { preferences: { lang: 'fa', rollDeveloped: true } });
      await rollB.call('PUT', '/api/push/preferences', { preferences: { rollDeveloped: false } });
      await rollD.call('PUT', '/api/me/notification-categories', { categories: { posts: false } });
      await rollA.call('POST', '/api/push/subscribe', { endpoint: EP_R1, keys: { p256dh: rk1.p256dh, auth: rk1.authKey } });
      await rollA.call('POST', '/api/push/subscribe', { endpoint: EP_R3, keys: { p256dh: rk3.p256dh, auth: rk3.authKey } });
      await rollB.call('POST', '/api/push/subscribe', { endpoint: EP_R2, keys: { p256dh: rk2.p256dh, auth: rk2.authKey } });
      await rollD.call('POST', '/api/push/subscribe', { endpoint: EP_R4, keys: { p256dh: rk4.p256dh, auth: rk4.authKey } });
      check(inspect.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n === 4,
        'four roll push test devices subscribe before the roll fills');
      const rollEntriesBefore = entriesFor(EP_R1).length;

      /* Frames 1-19: counter only, nothing servable anywhere. */
      let firstRollId = null;
      let collectingOk = true;
      const collectingKeys = [];
      for (let i = 1; i <= 19; i += 1) {
        const res = await rollA.call(
          'POST', '/api/roll/frames',
          rollForm(i % 2 ? POSTER_PNG : ALT_POSTER_PNG, { width: 1, height: 1 }),
        );
        const roll = res.data && res.data.roll;
        if (res.status !== 201 || !roll || roll.status !== 'collecting' || roll.count !== i || roll.size !== 20
          || roll.frames !== undefined || /roll_|\/api\/roll\/frames\//.test(JSON.stringify(res.data))) {
          collectingOk = false;
        }
        if (!roll) break;
        if (i === 1) firstRollId = roll.id;
        const stored = rollKeys(roll.id);
        const newest = stored[stored.length - 1];
        if (newest) collectingKeys.push(newest.image_key);
      }
      check(collectingOk && collectingKeys.length === 19,
        'frames 1-19 return only the counter: no ids, keys, URLs or thumbnails leak while collecting');
      const collectingState = await rollA.call('GET', '/api/roll');
      check(collectingState.status === 200 && collectingState.data.roll.status === 'collecting'
        && collectingState.data.roll.count === 19 && collectingState.data.roll.size === 20
        && collectingState.data.roll.frames === undefined
        && !/roll_|\/api\/roll\/frames\//.test(JSON.stringify(collectingState.data)),
      'GET /api/roll while collecting exposes only the frame counter');
      check(rollKeys(firstRollId).every((f) => f.image_key.startsWith('roll_')),
        'stored roll frames use the private roll_ key prefix');
      const collectingFrames = rollKeys(firstRollId);
      const publicProbe = await serve(rollAnon, `/img/${collectingKeys[0]}`);
      const publicOwnerProbe = await serve(rollA, `/img/${collectingKeys[0]}`);
      const publicOtherProbe = await serve(rollB, `/img/${collectingKeys[0]}`);
      const earlyOwnerFrame = await rollFrameBytes(rollA, collectingFrames[0].id);
      const earlyOtherFrame = await rollFrameBytes(rollB, collectingFrames[0].id);
      check(publicProbe.status === 404 && publicOwnerProbe.status === 404 && publicOtherProbe.status === 404
        && earlyOwnerFrame.status === 404 && earlyOtherFrame.status === 404,
      'collecting frames are refused by public /img and by the frame endpoint for everyone, including the owner');
      check((await rollA.call('DELETE', `/api/roll/frames/${collectingFrames[0].id}`)).status === 409,
        'frames cannot be removed while the roll is still collecting');
      check((await rollA.call('POST', '/api/roll/publish')).status === 409,
        'a collecting roll cannot be published before frame 20');
      const badFrame = await rollA.call(
        'POST', '/api/roll/frames', rollForm(Buffer.from('not an image at all'), { name: 'x.txt', type: 'text/plain' }),
      );
      check(badFrame.status === 400 && rollKeys(firstRollId).length === 19,
        'non-image bytes are refused and do not count as frame 20');

      /* Frame 20: develops, pushes, and unlocks owner-only review. */
      const twentieth = await rollA.call('POST', '/api/roll/frames', rollForm(POSTER_PNG, { width: 1, height: 1 }));
      const developedRoll = twentieth.data && twentieth.data.roll;
      check(twentieth.status === 201 && developedRoll && developedRoll.status === 'developed'
        && developedRoll.count === 20 && developedRoll.size === 20
        && Array.isArray(developedRoll.frames) && developedRoll.frames.length === 20
        && developedRoll.frames.every((f, idx) => f.position === idx && f.url === `/api/roll/frames/${f.id}/image`),
      'frame 20 develops the roll and unlocks the ordered 20-frame review list for the owner');
      await waitForEntries(EP_R1, rollEntriesBefore, 'roll developed push');
      const rollPush = await payloadFrom(rk1, entriesFor(EP_R1).at(-1));
      const rollNote = rollPush.notification;
      check(rollPush.web_push === 8030
        && rollNote.title === 'رول عکاسی‌ات آماده شد'
        && rollNote.body === 'عکس‌هایت ظاهر شدند. ببین چه چیزهایی درآمد.'
        && rollNote.lang === 'fa' && rollNote.dir === 'rtl'
        && rollNote.navigate === `${BASE}/#/roll`
        && rollNote.tag === `twenty-roll-${firstRollId}`
        && rollNote.data.kind === 'roll_developed' && rollNote.data.rollId === firstRollId
        && rollNote.data.url === `${BASE}/#/roll`,
      'frame 20 sends the localized RTL roll-developed push with tag, URL and roll id');
      await waitFor(() => !inspect.prepare('SELECT 1 AS x FROM push_subscriptions WHERE endpoint = ?').get(EP_R3),
        'dead roll push subscription pruned');
      check(readLog().some((entry) => entry.endpoint === EP_R3 && entry.status === 410)
        && entriesFor(EP_R1).length === rollEntriesBefore + 1
        && entriesFor(EP_R2).length === 0 && entriesFor(EP_R4).length === 0
        && !!inspect.prepare('SELECT 1 AS x FROM push_subscriptions WHERE endpoint = ?').get(EP_R1),
      'roll push goes only to the owner: dead endpoint pruned, live kept, other accounts get nothing');
      const developedState = await rollA.call('GET', '/api/roll');
      check(developedState.status === 200 && developedState.data.roll.status === 'developed'
        && developedState.data.roll.count === 20 && developedState.data.roll.frames.length === 20,
      'a developed roll keeps its review list available to the owner');
      const extraFrame = await rollA.call('POST', '/api/roll/frames', rollForm(POSTER_PNG));
      check(extraFrame.status === 409 && extraFrame.data.code === 'ROLL_FULL',
        'a full roll refuses frame 21 until it is published or discarded');
      const firstKeys = rollKeys(firstRollId);
      const ownerView = await rollFrameBytes(rollA, firstKeys[0].id);
      const otherView = await rollFrameBytes(rollB, firstKeys[0].id);
      const anonView = await rollAnon.raw('GET', `/api/roll/frames/${firstKeys[0].id}/image`);
      const developedPublic = await serve(rollA, `/img/${firstKeys[0].image_key}`);
      check(ownerView.status === 200 && ownerView.headers.get('content-type') === 'image/png'
        && ownerView.headers.get('cache-control') === 'no-store'
        && ownerView.body[0] === 0x89 && ownerView.body[1] === 0x50
        && otherView.status === 404 && anonView.status === 401 && developedPublic.status === 404,
      'developed frames are viewable only by the owner through the authenticated no-store endpoint; /img stays closed');

      /* Publish as one 20-slide carousel post. */
      const publishRes = await rollA.call('POST', '/api/roll/publish');
      const filmPost = publishRes.data && publishRes.data.post;
      check(publishRes.status === 201 && !!filmPost && Array.isArray(filmPost.media) && filmPost.media.length === 20
        && filmPost.media.every((m, idx) => m.image === `/img/${firstKeys[idx].image_key}`)
        && filmPost.caption === ''
        && publishRes.data.roll.status === 'published'
        && publishRes.data.roll.publishedPostId === filmPost.id,
      'a full roll publishes as one 20-slide carousel post with the frames in roll order');
      const publicPublished = await serve(rollAnon, `/img/${firstKeys[0].image_key}`);
      const publicPublishedLast = await serve(rollB, `/img/${firstKeys[19].image_key}`);
      check(publicPublished.status === 200 && publicPublishedLast.status === 200
        && publicPublished.body.length > 0 && publicPublished.body[0] === 0x89,
      'published roll frames become publicly servable through /img');
      const postDetail = await rollB.call('GET', `/api/posts/${filmPost.id}`);
      check(postDetail.status === 200 && postDetail.data.post.media.length === 20
        && postDetail.data.post.media[19].image === `/img/${firstKeys[19].image_key}`,
      'the published film-strip post reads back with all 20 slides in order');
      const publishedState = await rollA.call('GET', '/api/roll');
      check(publishedState.status === 200 && publishedState.data.roll.status === 'published'
        && publishedState.data.roll.count === 20 && publishedState.data.roll.publishedPostId === filmPost.id,
      'the owner sees the published roll linked to its post');
      const publishedDelete = await rollA.call('DELETE', `/api/roll/frames/${firstKeys[0].id}`);
      const publishedDiscard = await rollA.call('POST', '/api/roll/discard');
      const publishedAgain = await rollA.call('POST', '/api/roll/publish');
      check(publishedDelete.status === 409 && publishedDelete.data.code === 'ROLL_PUBLISHED'
        && publishedDiscard.status === 409 && publishedAgain.status === 409,
      'a published roll cannot be edited, discarded or published twice');
      const delFilm = await rollA.call('DELETE', `/api/posts/${filmPost.id}`);
      check(delFilm.status === 200
        && firstKeys.every((f) => !windowUploadExists(f.image_key))
        && (await serve(rollAnon, `/img/${firstKeys[0].image_key}`)).status === 404
        && (await rollA.call('GET', '/api/roll')).data.roll === null,
      'deleting the published post frees the frame bytes and closes the published roll');

      /* Owner B opted out of roll pushes: filling a roll sends nothing. */
      const roll2Id = await fillRoll(rollB, 4, 4);
      await settlePush();
      const roll2State = await rollB.call('GET', '/api/roll');
      check(roll2State.status === 200 && roll2State.data.roll.status === 'developed'
        && roll2State.data.roll.count === 20 && entriesFor(EP_R2).length === 0,
      'with the roll switch off, frame 20 develops the roll without sending a push');
      const roll2Keys = rollKeys(roll2Id);
      check(roll2Keys.length === 20 && roll2Id !== firstRollId,
        'after a published roll a fresh roll of 20 can be started');

      /* Remove a frame, storage accounting, discard developed. */
      const storageWith20 = await rollB.call('GET', '/api/me/storage');
      const storageCount20 = storageWith20.data.counts.images;
      const storageSize20 = storageWith20.data.total.size;
      const victim = roll2Keys[7];
      const victimSize = windowUploadSize(victim.image_key);
      const otherDelete = await rollA.call('DELETE', `/api/roll/frames/${victim.id}`);
      const ownerDelete = await rollB.call('DELETE', `/api/roll/frames/${victim.id}`);
      const afterDelete = ownerDelete.data && ownerDelete.data.roll;
      const storageAfter = await rollB.call('GET', '/api/me/storage');
      check(otherDelete.status === 404
        && ownerDelete.status === 200 && afterDelete && afterDelete.status === 'developed'
        && afterDelete.count === 19 && afterDelete.frames.length === 19
        && !afterDelete.frames.some((f) => f.id === victim.id)
        && !rollKeys(roll2Id).some((f) => f.id === victim.id)
        && victimSize > 0 && !windowUploadExists(victim.image_key)
        && (await rollFrameBytes(rollB, victim.id)).status === 404,
      'only the owner can remove a developed frame; the row, bytes and review entry are deleted');
      check(storageCount20 >= 20 && storageAfter.data.counts.images === storageCount20 - 1
        && storageAfter.data.total.size === storageSize20 - victimSize,
      'the storage breakdown counts every roll frame and drops one when a frame is removed');
      const discardRes = await rollB.call('POST', '/api/roll/discard');
      check(discardRes.status === 200 && discardRes.data.roll === null
        && rollKeys(roll2Id).length === 0
        && roll2Keys.filter((f) => f.id !== victim.id).every((f) => !windowUploadExists(f.image_key))
        && (await rollB.call('GET', '/api/roll')).data.roll === null,
      'discarding a developed roll removes every remaining frame row and byte');

      /* Owner D has the Posts category off: frame 20 sends nothing. */
      const rollDId = await fillRoll(rollD, 3, 3);
      await settlePush();
      const rollDState = await rollD.call('GET', '/api/roll');
      const rollDKeys = rollKeys(rollDId);
      const discardD = await rollD.call('POST', '/api/roll/discard');
      check(rollDState.status === 200 && rollDState.data.roll.status === 'developed'
        && entriesFor(EP_R4).length === 0 && discardD.status === 200
        && rollDKeys.every((f) => !windowUploadExists(f.image_key)),
      'with the Posts category off, frame 20 develops without a push and the roll can still be discarded');

      /* Collecting discard. */
      const roll3a = await rollA.call('POST', '/api/roll/frames', rollForm(POSTER_PNG));
      const roll3Id = roll3a.data.roll.id;
      const roll3Key = rollKeys(roll3Id)[0].image_key;
      const discardCollecting = await rollA.call('POST', '/api/roll/discard');
      check(roll3a.status === 201 && roll3a.data.roll.status === 'collecting' && roll3a.data.roll.count === 1
        && discardCollecting.status === 200 && roll3Id !== roll2Id
        && rollKeys(roll3Id).length === 0 && !windowUploadExists(roll3Key)
        && rollRowFor(wa.id).status === 'discarded'
        && (await rollA.call('POST', '/api/roll/discard')).status === 409,
      'an unfinished collecting roll can be discarded with all its bytes, and only once');

      /* Account deletion cascades roll rows and bytes. */
      const rollCRes = await rollC.call('POST', '/api/roll/frames', rollForm(POSTER_PNG));
      const rollCId = rollCRes.data && rollCRes.data.roll && rollCRes.data.roll.id;
      const rollCKey = rollCId ? rollKeys(rollCId)[0].image_key : null;
      const deleteC = await rollC.call('DELETE', '/api/me', {
        password: 'correct-horse-battery', username: 'v10winc',
      });
      check(deleteC.status === 200 && deleteC.data.deleted === true && rollCId
        && inspect.prepare('SELECT COUNT(*) AS n FROM roll_frames WHERE user_id = ?').get(wc.id).n === 0
        && inspect.prepare('SELECT COUNT(*) AS n FROM rolls WHERE user_id = ?').get(wc.id).n === 0
        && !windowUploadExists(rollCKey)
        && (await serve(rollAnon, `/img/${rollCKey}`)).status === 404,
      'deleting an account removes its rolls, roll frames and frame bytes');

      /* Carousel limit raised to 20 in both backends. */
      const carouselForm = (n) => {
        const form = new FormData();
        for (let i = 0; i < n; i += 1) {
          form.append('images', new Blob([i % 2 ? ALT_POSTER_PNG : POSTER_PNG], { type: 'image/png' }), `c${i}.png`);
        }
        form.append('caption', `carousel ${n}`);
        return form;
      };
      const overCarousel = await rollA.call('POST', '/api/posts', carouselForm(21));
      const elevenCarousel = await rollA.call('POST', '/api/posts', carouselForm(11));
      check(overCarousel.status === 400 && /up to 20 photos/.test(String(overCarousel.data && overCarousel.data.error))
        && elevenCarousel.status === 201 && elevenCarousel.data.post.media.length === 11,
      'regular carousels now accept up to 20 photos and still reject 21');
      if (elevenCarousel.status === 201) {
        await rollA.call('DELETE', `/api/posts/${elevenCarousel.data.post.id}`);
      }

      console.log('ok  roll of 20: private collecting counter, owner-only review, frame removal, 20-slide publish, discard, storage, push opt-out/dead endpoints');
    }
  }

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
