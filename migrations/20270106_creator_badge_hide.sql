-- Creator badge visibility: the creator account may hide the red creator light
-- from other people without losing any creator permission.
--
-- Additive only: nothing is dropped, renamed or rewritten. Existing tables and
-- rows are untouched. Re-running this file is safe: every statement is
-- CREATE ... IF NOT EXISTS.
--
-- Absence of a row means the badge is shown (hide_creator_badge = 0).
-- Permissions always keep reading users.is_creator; this setting only masks
-- the display flag in responses to other viewers.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20270106_creator_badge_hide.sql
--
-- Local development applies the same change automatically in server/db.js.

CREATE TABLE IF NOT EXISTS user_creator_settings (
  user_id            INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hide_creator_badge INTEGER NOT NULL DEFAULT 0,
  updated_at         INTEGER NOT NULL DEFAULT 0
);
