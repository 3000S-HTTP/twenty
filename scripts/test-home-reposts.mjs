// node scripts/test-home-reposts.mjs — both handlers, only disposable local databases.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { onRequest } from '../functions/api/[[path]].js';

function fixture(db) {
  const addUser = db.prepare(`INSERT INTO users (id, username, email, display_name, password_hash,
    password_salt, is_creator, created_at) VALUES (?, ?, ?, ?, 'unused', 'unused', ?, 1)`);
  const names = ['Viewer', 'Sara', 'Ali', 'Author', 'Muted', 'Inactive', 'Blocked', 'Suspended', 'Lily', 'Closed', 'Reverse'];
  names.forEach((name, i) => addUser.run(i + 1, name, `${name}@example.test`, name, name === 'Ali' ? 1 : 0));
  db.exec(`
    UPDATE users SET deactivated_at = 1 WHERE id = 6;
    UPDATE users SET deleted_at = 1 WHERE id = 10;
    INSERT INTO user_creator_settings (user_id, hide_creator_badge) VALUES (3, 1);
    INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES ('test-viewer', 1, 1, 4102444800000);
    INSERT INTO friendships VALUES (2, 1, 'accepted', 1, 1), (7, 1, 'blocked', 1, 1);
    INSERT INTO mutes VALUES (1, 5, 1), (1, 9, 1), (11, 1, 1);
    INSERT INTO mute_expiries VALUES (1, 9, 2);
    INSERT INTO user_restrictions (user_id, moderator_id, kind, reason, starts_at, created_at)
      VALUES (8, 3, 'suspension', 'test', 1, 1);
    INSERT INTO posts (id, user_id, image, caption, created_at) VALUES
      (10, 4, 'photo.png', 'Old #photo', 100), (20, 2, '', 'Friend', 200),
      (30, 4, '', 'Friends reposted this', 300), (40, 1, '', 'My post', 500),
      (50, 4, 'media.png', 'Picture', 450), (60, 4, '', 'Removed', 900),
      (70, 5, '', 'Muted author', 910), (80, 6, '', 'Deactivated author', 920), (90, 4, '', 'Older', 120);
    INSERT INTO post_removals (post_id, removed_by, removed_at) VALUES (60, 3, 1);
    INSERT INTO likes (post_id, user_id, created_at) VALUES (10, 3, 600), (10, 1, 610);
    INSERT INTO feed_prefs (user_id, mode, show_reposts, newest_first, updated_at) VALUES (1, 'latest', 1, 1, 100);
    INSERT INTO hashtags (id, tag, created_at) VALUES (1, 'photo', 1);
    INSERT INTO post_hashtags VALUES (10, 1);
    INSERT INTO reposts (post_id, user_id, note, created_at) VALUES
      (10, 2, 'outside preview', 600), (10, 3, '', 700), (10, 9, '', 800),
      (20, 3, 'non-friend', 650), (30, 1, 'mine', 400), (30, 2, 'newer', 500),
      (50, 5, 'muted', 990), (50, 6, 'inactive', 991), (50, 7, 'blocked', 992),
      (50, 8, 'suspended', 993), (50, 11, 'reverse', 994),
      (60, 2, '', 1000), (70, 2, '', 1001), (80, 2, '', 1002), (90, 10, '', 121);
    INSERT INTO conversations VALUES (1, 1, 2, 1, 12);
    INSERT INTO messages (id, conversation_id, sender_id, body, created_at)
      VALUES (1, 1, 1, 'first', 11), (2, 1, 2, 'second', 12);
    INSERT INTO message_attachments (message_id, key, created_at) VALUES (2, 'fixture.txt', 12);
  `);
}

async function exercise(db, dispatch, queries) {
  fixture(db);
  async function call(path, method = 'GET', note, expected = 200, signedIn = true) {
    const headers = { 'content-type': 'application/json' };
    if (signedIn) headers.cookie = 'pg_session=test-viewer';
    const response = await dispatch(`/api/${path}`, { method, headers, body: note === undefined ? undefined : JSON.stringify({ note }) });
    const data = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(data).slice(0, 140)}`);
    return data;
  }
  const feed = async (params = '') => (await call(`posts?${params}`)).posts;
  const ids = (rows) => rows.map((row) => row.id);
  const snapshot = () => ['users', 'sessions', 'posts', 'friendships', 'mutes', 'mute_expiries', 'feed_prefs', 'likes',
    'user_creator_settings', 'user_restrictions', 'post_removals', 'conversations', 'messages', 'message_attachments']
    .map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  const reposts = () => db.prepare('SELECT * FROM reposts ORDER BY id').all();
  const original = snapshot();
  const stored = reposts();
  assert.equal((await call('auth/me')).user.id, 1);
  const profile = await call('users/Ali');
  assert.deepEqual(profile.reposts.map((r) => [r.kind, r.post.id, r.note]), [['repost', 20, 'non-friend'], ['repost', 10, '']]);
  assert.deepEqual(Object.keys(profile.reposts[0]).sort(), ['kind', 'note', 'post', 'repostId', 'repostedAt', 'reposter']);
  assert.equal(profile.reposts[0].reposter.isCreator, false);
  const single = (await call('posts/10')).post;
  assert.deepEqual(profile.reposts[1].post, single);
  assert.ok(!('reposters' in single) && !('activityAt' in single));
  assert.deepEqual((await call('hashtags/photo')).posts, [single]);
  assert.deepEqual(ids((await call('users?q=Sara')).users), [2]);
  const likes = await call('posts/10/likes');
  assert.deepEqual(likes.users.map((u) => [u.id, u.likedAt, u.isCreator]), [[1, 610, false], [3, 600, false]]);
  assert.ok((await feed('hashtag=photo')).some((row) => row.kind === 'repost'));

  queries.length = 0;
  const posts = await feed();
  assert.deepEqual(ids(posts), [10, 20, 40, 30, 50, 90]);
  assert.ok(posts.every((p) => !p.kind && !p.post));
  if (queries.length) assert.equal(queries.filter((sql) => sql.includes('ROW_NUMBER()')).length, 1, 'one preview query per page');
  const [first, , , own, hidden, closed] = posts;
  assert.equal(first.createdAt, 100);
  assert.ok(first.liked && first.likeCount === 2);
  assert.equal(first.activityAt, 800);
  assert.equal(first.repostCount, 3);
  assert.deepEqual(ids(first.reposters), [9, 3]);
  assert.equal(first.reposters[1].isCreator, false);
  assert.equal(first.latestRepostNote.text, 'outside preview');
  assert.equal(first.latestRepostNote.author.id, 2);
  assert.deepEqual(ids(own.reposters), [1, 2]);
  assert.equal(own.latestRepostNote.text, 'newer');
  assert.equal(own.repostNote, 'mine');
  assert.equal(hidden.activityAt, 450);
  assert.equal(hidden.repostCount, 0);
  assert.ok(!hidden.reposters && !hidden.latestRepostNote);
  assert.equal(closed.reposters[0].deleted, true);
  assert.equal(closed.reposters[0].displayName, '');
  await call('posts/10/reposters', 'GET', undefined, 401, false);
  const people = (await call('posts/10/reposters')).users;
  assert.deepEqual(people.map((u) => [u.id, u.note]), [[9, ''], [3, ''], [2, 'outside preview']]);
  assert.equal(people[1].isCreator, false);
  assert.deepEqual((await call('posts/50/reposters')).users, []);
  for (const id of [60, 70, 80]) await call(`posts/${id}/reposters`, 'GET', undefined, 404);
  assert.deepEqual((await call('posts?mode=friends', 'GET', undefined, 200, false)).posts, []);
  console.log('ok  grouping, preview, viewer priority, notes, mutes, blocks, moderation and badge privacy');

  for (const [order, expected, cursor] of [['new', ids(posts), '500:40'], ['old', ids(posts).reverse(), '500:30']]) {
    const a = await call(`posts?order=${order}&limit=3`);
    assert.equal(a.nextBefore, cursor);
    const b = await call(`posts?order=${order}&limit=3&before=${a.nextBefore}`);
    assert.deepEqual([...ids(a.posts), ...ids(b.posts)], expected);
    assert.equal(b.nextBefore, null);
  }
  assert.equal((await call('posts?limit=1')).nextBefore, '800:10');
  const friends = await feed('mode=friends');
  assert.deepEqual(ids(friends), [10, 40, 30, 20]);
  assert.equal(friends[0].activityAt, 600);
  assert.deepEqual(ids(friends[0].reposters), [2]);
  assert.deepEqual(ids((await call('posts/10/reposters?mode=friends')).users), [2]);
  assert.deepEqual(ids(await feed('mode=friends&reposts=0')), [40, 20]);
  assert.deepEqual(ids(await feed('mode=media')), [10, 50]);
  assert.deepEqual(ids(await feed('mode=text')), [20, 40, 30, 90]);
  assert.deepEqual(ids(await feed('mode=tagged')), [10]);
  for (const params of ['mode=hidden_reposts', 'reposts=0']) {
    const off = await feed(params);
    assert.deepEqual(ids(off), [40, 50, 30, 20, 90, 10]);
    assert.ok(off.every((p) => p.activityAt === p.createdAt && !p.reposters && !p.latestRepostNote));
  }
  assert.deepEqual(await call('users/Ali'), profile);
  assert.deepEqual(reposts(), stored);
  console.log('ok  both cursor directions, tied timestamps, all modes, profile, likes, search and hashtag contracts');

  db.exec("INSERT INTO meta (key, value) VALUES ('home_pin', '30')");
  const pinned = await call('posts?limit=2');
  assert.deepEqual(ids(pinned.posts), [30, 10, 20]);
  assert.ok(pinned.posts[0].pinnedHome && pinned.posts[0].reposters.length === 2);
  assert.deepEqual(ids(await feed(`before=${pinned.nextBefore}`)), [40, 50, 90]);
  assert.deepEqual(ids(await feed('mode=media')), [10, 50]);
  const pinOld = await call('posts?limit=1&order=old&reposts=0');
  assert.deepEqual(ids(pinOld.posts), [30, 10]);
  assert.deepEqual(ids(await feed(`order=old&reposts=0&before=${pinOld.nextBefore}`)), [90, 20, 50, 40]);
  await call('posts/30/repost', 'POST', 'edited');
  assert.equal((await feed('postId=30'))[0].repostNote, 'edited');
  assert.equal((await call('posts/30/reposters')).users[0].repostedAt, 400);
  await call('posts/30/repost', 'DELETE');
  assert.deepEqual(ids((await feed('postId=30'))[0].reposters), [2]);
  await call('posts/40/repost', 'POST', 'only note');
  assert.equal((await feed('postId=40'))[0].latestRepostNote.text, 'only note');
  await call('posts/40/repost', 'DELETE');
  const after = (await feed('postId=40'))[0];
  assert.ok(!after.reposted && !after.reposters && !after.latestRepostNote && after.activityAt === 500);
  assert.deepEqual(reposts(), stored.filter((r) => r.post_id !== 30 || r.user_id !== 1));
  const thread = await call('conversations/1/messages?since=0');
  assert.deepEqual(thread.messages.map((m) => [m.id, m.body, m.createdAt]), [[1, 'first', 11], [2, 'second', 12]]);
  assert.equal(thread.messages[1].attachment.url, '/img/fixture.txt');
  assert.equal((await call('auth/me')).user.id, 1);
  assert.deepEqual(snapshot(), original);
  console.log('ok  pin, edits, removals, account/session, messages and attachment metadata');

  // Exercise a second people page, including a timestamp tie at the boundary.
  // Adding another repost between requests must not duplicate the last person.
  const addUser = db.prepare(`INSERT INTO users (id, username, email, password_hash, password_salt, created_at)
    VALUES (?, ?, ?, 'unused', 'unused', 1)`);
  const share = db.prepare('INSERT INTO reposts (post_id, user_id, note, created_at) VALUES (40, ?, ?, ?)');
  share.run(1, 'mine', 510);
  const others = Array.from({ length: 34 }, (_, i) => 100 + i);
  for (const id of others) {
    addUser.run(id, `person${id}`, `person${id}@example.test`);
    share.run(id, `note ${id}`, 600);
  }
  const [popular] = await feed('postId=40');
  assert.equal(popular.repostCount, 35);
  assert.deepEqual(ids(popular.reposters), [1, 133]);
  assert.equal(popular.latestRepostNote.text, 'note 133');
  const firstPage = await call('posts/40/reposters');
  assert.equal(firstPage.users.length, 30);
  share.run(9, 'just now', 700);
  const secondPage = await call(`posts/40/reposters?cursor=${firstPage.nextCursor}`);
  assert.equal(secondPage.nextCursor, null);
  assert.deepEqual(ids([...firstPage.users, ...secondPage.users]), [1, ...others.reverse()]);
  assert.equal(secondPage.users.at(-1).note, 'note 100');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  console.log('ok  multi-page list with concurrent insert, foreign keys and database integrity');
}

const work = mkdtempSync(join(tmpdir(), 'twenty-home-'));
try {
  // The local server resolves data/ relative to its source, so copy source only.
  for (const path of ['package.json', 'server', 'shared', 'functions/_lib']) {
    cpSync(new URL(`../${path}`, import.meta.url), join(work, path), { recursive: true });
  }
  mkdirSync(join(work, 'data'));
  const empty = new DatabaseSync(join(work, 'data/pixelgram.db'));
  empty.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('seed_version', '1')");
  empty.close();
  const { db } = await import(pathToFileURL(join(work, 'server/db.js')));
  const { handleApi } = await import(pathToFileURL(join(work, 'server/api.js')));
  const server = createServer((req, res) => handleApi(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    console.log('Node HTTP');
    await exercise(db, (path, init) => fetch(`http://127.0.0.1:${server.address().port}${path}`, init), []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log('Pages Function with local SQLite D1 adapter');
const sqlite = new DatabaseSync(':memory:');
try {
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of ['schema.sql', 'migrations/20270104_window_entries.sql', 'migrations/20270105_my_flower.sql', 'migrations/20270106_creator_badge_hide.sql']) {
    // Use the production table definitions without the built-in account seed.
    sqlite.exec(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('-- Built-in profile:')[0]);
  }
  const queries = [];
  const DB = { prepare(sql) {
    queries.push(sql);
    const stmt = sqlite.prepare(sql);
    const bound = (...args) => ({
      bind: bound, first: () => stmt.get(...args) ?? null, all: () => ({ results: stmt.all(...args) }),
      run: () => ({ meta: stmt.run(...args) }),
    });
    return bound();
  } };
  await exercise(sqlite, (path, init) => onRequest({ request: new Request(`http://localhost${path}`, init), env: { DB } }), queries);
} finally {
  sqlite.close();
}
