-- 20261229 - .twenty 10.0.0.1: Creator Video Posts and Profile Station.
--
-- Purely additive and safe to run twice: every statement is CREATE TABLE IF
-- NOT EXISTS or CREATE INDEX IF NOT EXISTS. No existing table, column, row,
-- account, post, message, media, setting or credential is changed, deleted or
-- rewritten.

-- One optional video per post. The poster frame stays in posts.image and the
-- post's existing image/slide rows; this table adds the video bytes reference
-- and the metadata needed by the player and the Station clock.
CREATE TABLE IF NOT EXISTS post_videos (
  post_id    INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  duration   REAL NOT NULL,
  width      INTEGER,
  height     INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_videos_key ON post_videos(key);

-- One Station per creator account. Absence of a row means the Station has
-- never been configured (disabled). started_at is set on first enable and
-- again only when re-enabled after being disabled.
CREATE TABLE IF NOT EXISTS station_settings (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled    INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT 0
);

-- Ordered selection of the creator's own video posts in the Station. The
-- position column is the playback order; deleting a post cascades its slot.
CREATE TABLE IF NOT EXISTS station_videos (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id  INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS idx_station_videos_order ON station_videos(user_id, position);
