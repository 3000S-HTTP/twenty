-- twenty — additive migration for Feed Control, spoiler covers, collaborative
-- posts, post context and the notification-center index.
--
-- Everything here is CREATE ... IF NOT EXISTS, so the file is safe to run more
-- than once and never rewrites existing rows. Apply with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261213_feed_spoiler_collab_context_notifications.sql

-- Per-user feed preferences (mode + toggles). A missing row means defaults.
CREATE TABLE IF NOT EXISTS feed_prefs (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mode          TEXT NOT NULL DEFAULT 'latest',
  show_reposts  INTEGER NOT NULL DEFAULT 1,
  newest_first  INTEGER NOT NULL DEFAULT 1,
  updated_at    INTEGER NOT NULL DEFAULT 0
);

-- Optional expiry for an existing `mutes` row (temporary mute). No row = permanent.
CREATE TABLE IF NOT EXISTS mute_expiries (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, muted_id)
);

-- Whole-post spoiler cover + optional warning label (presentation metadata only).
CREATE TABLE IF NOT EXISTS post_spoilers (
  post_id    INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  spoiler    INTEGER NOT NULL DEFAULT 0,
  label      TEXT NOT NULL DEFAULT '',
  label_text TEXT NOT NULL DEFAULT ''
);

-- Per-slide spoiler cover. Presence of a row means that slide is covered.
CREATE TABLE IF NOT EXISTS post_media_spoilers (
  media_id INTEGER PRIMARY KEY REFERENCES post_media(id) ON DELETE CASCADE
);

-- Collaborative posts. The author stays `posts.user_id`.
CREATE TABLE IF NOT EXISTS post_collaborators (
  post_id      INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   INTEGER NOT NULL,
  responded_at INTEGER,
  PRIMARY KEY (post_id, user_id)
);

-- Optional "story behind this post": story, place, memory date, profile song.
CREATE TABLE IF NOT EXISTS post_contexts (
  post_id   INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  story     TEXT NOT NULL DEFAULT '',
  place     TEXT NOT NULL DEFAULT '',
  memory_at INTEGER,
  song_id   INTEGER
);

CREATE INDEX IF NOT EXISTS idx_post_collab_user ON post_collaborators(user_id, status);
CREATE INDEX IF NOT EXISTS idx_post_collab_post ON post_collaborators(post_id, status);
CREATE INDEX IF NOT EXISTS idx_notifs_user_unread ON notifications(user_id, read_at, id DESC);
