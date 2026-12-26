-- My Flower: one active flower per account and a private-by-default garden of
-- bloomed flowers.
--
-- Additive only: nothing is dropped, renamed or rewritten. Existing tables and
-- rows are untouched. Re-running this file is safe: every statement is
-- CREATE ... IF NOT EXISTS.
--
-- user_flowers holds both the active (moved_at IS NULL) flower and stored
-- garden flowers (moved_at IS NOT NULL). The partial unique index guarantees
-- at most one active flower per user. Species and colour keys are validated in
-- shared/flowers.js, so no database CHECK constraint is placed on them and new
-- species or colours can be added without another migration.
--
-- flower_garden_settings stores who may see the garden. Absence of a row means
-- 'only_me', the default.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20270105_my_flower.sql
--
-- Local development applies the same change automatically in server/db.js.

CREATE TABLE IF NOT EXISTS user_flowers (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  species          TEXT NOT NULL,
  color            TEXT NOT NULL DEFAULT 'natural',
  water_count      INTEGER NOT NULL DEFAULT 0,
  last_watered_day TEXT NOT NULL DEFAULT '',
  planted_at       INTEGER NOT NULL,
  bloomed_at       INTEGER,
  moved_at         INTEGER,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_flowers_one_active
  ON user_flowers(user_id) WHERE moved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_flowers_garden
  ON user_flowers(user_id, moved_at, id);

CREATE TABLE IF NOT EXISTS flower_garden_settings (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'only_me',
  updated_at INTEGER NOT NULL DEFAULT 0
);
