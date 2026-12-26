-- Window of the Day: allow several photos per person per day.
--
-- Additive only: nothing is dropped, renamed or rewritten. Existing tables and
-- rows are untouched. Re-running this file is safe: every statement is
-- CREATE ... IF NOT EXISTS or INSERT OR IGNORE.
--
-- window_entries mirrors window_photos without the UNIQUE(user_id, day)
-- constraint. Existing rows are copied with the same id so window_removals,
-- reports and moderation appeals keep pointing at the same photo. The old
-- window_photos table stays in place untouched.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20270104_window_entries.sql
--
-- Local development applies the same change automatically in server/db.js.

CREATE TABLE IF NOT EXISTS window_entries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         TEXT NOT NULL,
  image_key   TEXT NOT NULL,
  caption     TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);

CREATE INDEX IF NOT EXISTS idx_window_entries_day
  ON window_entries(day, created_at, id);
CREATE INDEX IF NOT EXISTS idx_window_entries_user
  ON window_entries(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_window_entries_user_day
  ON window_entries(user_id, day);

INSERT OR IGNORE INTO window_entries (id, user_id, day, image_key, caption, created_at, deleted_at)
SELECT id, user_id, day, image_key, caption, created_at, deleted_at
  FROM window_photos;
