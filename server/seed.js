/**
 * One-time seeding for the local Node server: the creator account, a handful
 * of demo profiles, and their posts. Runs once per database (guarded by the
 * `meta` table) so user edits are never overwritten on restart.
 */

import { randomBytes } from 'node:crypto';
import { hashPassword } from './util.js';
import { CREATOR, DEMO_USERS } from './seed-data.js';

const SEED_VERSION = 1;
const HOUR = 60 * 60 * 1000;

function insertUser(db, { username, email, displayName, bio, avatar, password, isCreator = 0 }) {
  const { salt, hash } = hashPassword(password);
  const info = db
    .prepare(
      `INSERT INTO users
         (username, email, display_name, bio, avatar, password_hash, password_salt, is_creator, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(username, email, displayName, bio, avatar, hash, salt, isCreator ? 1 : 0, Date.now());
  return Number(info.lastInsertRowid);
}

export function seedDatabase(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);

  const current = db.prepare('SELECT value FROM meta WHERE key = ?').get('seed_version');
  if (current && Number(current.value) >= SEED_VERSION) return;

  db.exec('BEGIN');
  try {
    // The creator: create once, or upgrade the existing account in place.
    const creator = db
      .prepare('SELECT id, avatar FROM users WHERE username = ? COLLATE NOCASE')
      .get(CREATOR.username);
    if (creator) {
      const { salt, hash } = hashPassword(CREATOR.password);
      db.prepare(
        `UPDATE users
            SET email = ?, display_name = ?, bio = COALESCE(NULLIF(bio, ''), ?),
                avatar = COALESCE(avatar, ?), password_hash = ?, password_salt = ?, is_creator = 1
          WHERE id = ?`,
      ).run(CREATOR.email, CREATOR.displayName, CREATOR.bio, CREATOR.avatar, hash, salt, creator.id);
    } else {
      insertUser(db, { ...CREATOR, isCreator: 1 });
    }

    // Demo profiles.
    const posts = [];
    for (const demo of DEMO_USERS) {
      let row = db
        .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE')
        .get(demo.username);
      let userId;
      if (row) {
        userId = row.id;
      } else {
        userId = insertUser(db, {
          ...demo,
          email: `${demo.username}@twenty.local`,
          password: randomBytes(24).toString('hex'),
        });
      }
      for (const post of demo.posts) posts.push({ ...post, userId });
    }

    // Insert oldest first so post ids also follow chronological order.
    posts.sort((a, b) => b.ago - a.ago);
    for (const post of posts) {
      const exists = db
        .prepare('SELECT 1 AS x FROM posts WHERE user_id = ? AND image = ?')
        .get(post.userId, post.image);
      if (exists) continue;
      db.prepare(
        'INSERT INTO posts (user_id, image, width, height, caption, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(post.userId, post.image, post.width ?? null, post.height ?? null, post.caption ?? '', Date.now() - post.ago * HOUR);
    }

    db.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run('seed_version', String(SEED_VERSION));

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}