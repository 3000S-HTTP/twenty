-- Window of the Day: one shared daily window, one photo per person per day,
-- and the moderation removal log for those photos.
--
-- Additive only: nothing is dropped, renamed or rewritten. Existing tables and
-- rows are untouched. Re-running this file is safe.
--
-- window_days holds one row per Asia/Tehran calendar day. window_at is the
-- random time between 10:00 and 22:00 Tehran picked once for that day and
-- shared by everyone; notified_at marks the daily push fan-out as claimed and
-- push_cursor/push_done let a small Worker drain the fan-out in bounded
-- batches without ever sending the same day twice.
--
-- window_photos keeps the photo for one person's day (UNIQUE user_id + day).
-- Owners can delete their photo: deleted_at is set and the upload bytes are
-- removed, while the row keeps the day's slot so a second photo cannot be
-- uploaded that day. Moderation removals live in window_removals (mirroring
-- post_removals) so an accepted appeal can restore a removed photo.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20270102_window_of_day.sql
--
-- Local development applies the same change automatically in server/db.js.

CREATE TABLE IF NOT EXISTS window_days (
  day          TEXT PRIMARY KEY,
  window_at    INTEGER NOT NULL,
  notified_at  INTEGER,
  push_cursor  INTEGER NOT NULL DEFAULT 0,
  push_done    INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS window_photos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         TEXT NOT NULL,
  image_key   TEXT NOT NULL,
  caption     TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER,
  UNIQUE (user_id, day)
);

CREATE TABLE IF NOT EXISTS window_removals (
  photo_id        INTEGER PRIMARY KEY,
  removed_by      INTEGER,
  removed_at      INTEGER NOT NULL,
  removed_reason  TEXT NOT NULL DEFAULT '',
  report_id       INTEGER,
  restored_at     INTEGER,
  restored_by     INTEGER,
  restored_reason TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_window_photos_day  ON window_photos(day, created_at, id);
CREATE INDEX IF NOT EXISTS idx_window_photos_user ON window_photos(user_id, created_at DESC);
