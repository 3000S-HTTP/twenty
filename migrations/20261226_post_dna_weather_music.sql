-- twenty — additive migration for Post DNA, Pixel Weather and Post Music
-- (standalone Music Posts plus optional 30–45s clips on image posts).
--
-- Everything here is additive and backward-compatible:
--   * three new nullable/defaulted columns on `posts` (weather, edited_at,
--     edit_count). Every existing row keeps its data and receives the default.
--   * one new table, `post_music`, created only if it does not already exist.
--
-- SQLite has no `ADD COLUMN IF NOT EXISTS`; applying this file twice reports
-- `duplicate column name: weather` and changes nothing else. That is the same
-- documented caveat as migrations 20261215 and 20261218. The CREATE TABLE and
-- CREATE INDEX statements are safe to run any number of times.
--
-- No existing column, row, relationship or value is touched.
--
-- Apply with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261226_post_dna_weather_music.sql

ALTER TABLE posts ADD COLUMN weather    TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN edited_at  INTEGER;
ALTER TABLE posts ADD COLUMN edit_count INTEGER;

CREATE TABLE IF NOT EXISTS post_music (
  post_id    INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  song_id    INTEGER,
  title      TEXT NOT NULL DEFAULT '',
  artist     TEXT NOT NULL DEFAULT '',
  album      TEXT NOT NULL DEFAULT '',
  audio      TEXT NOT NULL DEFAULT '',
  cover      TEXT,
  duration   REAL,
  clip_start REAL NOT NULL DEFAULT 0,
  clip_end   REAL,
  source     TEXT NOT NULL DEFAULT 'upload',
  is_primary INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_post_music_primary ON post_music(is_primary, created_at);
