-- 20261230 - .twenty 10.0.0.2: Station media library and mixed playlist.
--
-- Purely additive and safe to run twice: every table and index is guarded by
-- IF NOT EXISTS, and the backfill only copies existing station_videos rows that
-- are not already present in station_playlist. No existing table, column, row,
-- account, post, message, media, setting or credential is changed, deleted or
-- rewritten.

-- Media uploaded directly inside the Station (videos and audio tracks). These
-- rows are never posts: they do not appear in the feed, profile grid, search or
-- hashtags, and they do not replace the profile song.
CREATE TABLE IF NOT EXISTS station_media (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('video', 'audio')),
  media_key   TEXT NOT NULL,
  media_mime  TEXT NOT NULL,
  media_size  INTEGER NOT NULL DEFAULT 0,
  duration    REAL NOT NULL DEFAULT 0,
  width       INTEGER,
  height      INTEGER,
  image_key   TEXT,
  image_size  INTEGER NOT NULL DEFAULT 0,
  title       TEXT NOT NULL DEFAULT '',
  artist      TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_station_media_user ON station_media(user_id, id);
CREATE INDEX IF NOT EXISTS idx_station_media_key ON station_media(media_key);
CREATE INDEX IF NOT EXISTS idx_station_media_image ON station_media(image_key);

-- One ordered, mixed playlist per creator: entries are either the creator's own
-- video posts (source = 'post') or Station uploads (source = 'media'). Exactly
-- one reference is set, and the unique indexes stop duplicate entries.
CREATE TABLE IF NOT EXISTS station_playlist (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('video', 'audio')),
  source     TEXT NOT NULL CHECK (source IN ('post', 'media')),
  post_id    INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  media_id   INTEGER REFERENCES station_media(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  CHECK (
    (source = 'post' AND post_id IS NOT NULL AND media_id IS NULL)
    OR (source = 'media' AND media_id IS NOT NULL AND post_id IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_station_playlist_post
  ON station_playlist(user_id, post_id) WHERE source = 'post';
CREATE UNIQUE INDEX IF NOT EXISTS idx_station_playlist_media
  ON station_playlist(user_id, media_id) WHERE source = 'media';
CREATE INDEX IF NOT EXISTS idx_station_playlist_order ON station_playlist(user_id, position);
CREATE INDEX IF NOT EXISTS idx_station_playlist_post_ref ON station_playlist(post_id);
CREATE INDEX IF NOT EXISTS idx_station_playlist_media_ref ON station_playlist(media_id);

-- Keep every existing Station selection working: copy the legacy station_videos
-- rows into the new playlist once (idempotent through the unique index).
INSERT OR IGNORE INTO station_playlist (user_id, kind, source, post_id, media_id, position, created_at)
SELECT sv.user_id, 'video', 'post', sv.post_id, NULL, sv.position,
       CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM station_videos sv
 WHERE NOT EXISTS (
   SELECT 1 FROM station_playlist sp
    WHERE sp.user_id = sv.user_id AND sp.source = 'post' AND sp.post_id = sv.post_id
 );
