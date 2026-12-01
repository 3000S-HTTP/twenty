-- twenty — additive migration for carousel posts, threaded comments,
-- comment likes and per-post comment controls.
--
-- Safe to run against a live database: it only creates new tables/columns and
-- indexes. It never drops, renames or rewrites existing rows. Existing posts
-- keep their image, likes, comments and IDs; comments default to top level and
-- comments stay enabled on every existing post.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261130_carousel_comments_christmas.sql
--
-- Local development applies the same changes automatically in server/db.js.

-- One post may hold several slides. `posts.image` stays the first slide so
-- older clients and existing single-photo posts keep working unchanged.
CREATE TABLE IF NOT EXISTS post_media (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  image      TEXT NOT NULL,
  width      INTEGER,
  height     INTEGER,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- Threaded replies: parent_id is the comment being answered; root_id points at
-- the top-level comment so a whole thread can be fetched and removed safely.
ALTER TABLE comments ADD COLUMN parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE;
ALTER TABLE comments ADD COLUMN root_id INTEGER REFERENCES comments(id) ON DELETE CASCADE;

-- Comment likes are separate from post likes on purpose.
CREATE TABLE IF NOT EXISTS comment_likes (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

-- Post owners can close comments. Every existing post keeps comments enabled.
ALTER TABLE posts ADD COLUMN comments_enabled INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_post_media_post ON post_media(post_id, position);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id, id);
CREATE INDEX IF NOT EXISTS idx_comments_root ON comments(root_id, id);
CREATE INDEX IF NOT EXISTS idx_comment_likes_comment ON comment_likes(comment_id);