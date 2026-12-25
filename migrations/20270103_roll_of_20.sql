-- Roll of 20: one active roll of 20 private frames per account, developed once
-- full, then published as a single film-strip carousel post.
--
-- Additive only: nothing is dropped, renamed or rewritten. Existing tables and
-- rows are untouched. Re-running this file is safe.
--
-- rolls holds one row per roll:
--   collecting -> developed (20th frame stored, push sent) -> published
--   collecting/developed -> discarded (frames and bytes removed)
-- The partial unique index guarantees at most one collecting/developed roll per
-- account at a time, while unlimited published/discarded rolls may remain as
-- history.
--
-- roll_frames keeps the ordered frames of a roll. image_key is unique and uses
-- the roll_ prefix; the public /img route refuses every roll_ key until the
-- owning roll is published, so frames can never be fetched before the roll is
-- full, not even by the owner. The owner reviews developed frames through the
-- authenticated /api/roll/frames/:id/image endpoint only.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20270103_roll_of_20.sql
--
-- Local development applies the same change automatically in server/db.js.

CREATE TABLE IF NOT EXISTS rolls (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'collecting',
  developed_at  INTEGER,
  published_at  INTEGER,
  post_id       INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS roll_frames (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  roll_id    INTEGER NOT NULL REFERENCES rolls(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  image_key  TEXT NOT NULL UNIQUE,
  width      INTEGER,
  height     INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (roll_id, position)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rolls_one_active
  ON rolls(user_id) WHERE status IN ('collecting', 'developed');
CREATE INDEX IF NOT EXISTS idx_rolls_user ON rolls(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_roll_frames_roll ON roll_frames(roll_id, position);
CREATE INDEX IF NOT EXISTS idx_roll_frames_user ON roll_frames(user_id, created_at);
