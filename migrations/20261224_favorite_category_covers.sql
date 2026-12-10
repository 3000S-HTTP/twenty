-- 20261224 — per-account cover images for the favorites categories.
--
-- Lets a person give each fixed favorites category (albums, movies,
-- documentaries, books, games, artists, quotes) its own optional cover image,
-- and remove it again to fall back to the default pixel artwork.
--
-- Purely additive and backward-compatible. One new table stores at most one row
-- per (account, category): the stored upload key plus an optional crop record.
-- The image bytes themselves live in the existing `uploads` table, so nothing
-- about the current media architecture changes. Removing a cover deletes only
-- the reference row — never the upload — so an image reused by a post, message
-- or another category is never destroyed.
--
-- Safe to run more than once; makes no change to any existing table or row.

CREATE TABLE IF NOT EXISTS favorite_category_covers (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category   TEXT NOT NULL,
  image_key  TEXT NOT NULL,
  crop       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, category)
);

CREATE INDEX IF NOT EXISTS idx_favorite_covers_user ON favorite_category_covers(user_id);
