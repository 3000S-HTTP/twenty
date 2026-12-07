-- Hashtags. A tag is recognized from post captions and gets its own discovery
-- page. Additive and idempotent: only new tables and indexes are created.
-- Existing posts, likes, comments and users are never rewritten.
--
-- The normalized `tag` key and the first-seen `display` spelling are produced
-- by shared/hashtags.js. Existing posts are indexed by the one-time backfill
-- (the dev server does it on startup; production runs the generated backfill
-- SQL once after this migration).

CREATE TABLE IF NOT EXISTS hashtags (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tag          TEXT NOT NULL UNIQUE,
  display      TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS post_hashtags (
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  hashtag_id INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, hashtag_id)
);
CREATE INDEX IF NOT EXISTS idx_post_hashtags_tag  ON post_hashtags(hashtag_id, post_id);
CREATE INDEX IF NOT EXISTS idx_post_hashtags_post ON post_hashtags(post_id);

CREATE TABLE IF NOT EXISTS hashtag_follows (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hashtag_id INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, hashtag_id)
);
CREATE INDEX IF NOT EXISTS idx_hashtag_follows_user ON hashtag_follows(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hashtag_follows_tag  ON hashtag_follows(hashtag_id);
