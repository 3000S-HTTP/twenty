-- twenty — additive migration: profile pronouns, one profile link, and mutes.
--
-- Adds two optional, defaulted columns to `users` and a brand-new `mutes`
-- table. Nothing is dropped, renamed or rewritten, and every existing row gets
-- sensible defaults, so it is safe to run against a live database.
--
--   * pronouns      — a short free-text label shown on the profile ('' = none)
--   * profile_link  — a single validated http(s) URL ('' = none)
--   * mutes         — per-account, one-way "hide this person's posts" records.
--                     Muting is private and is NOT blocking: friendships,
--                     comments and messages are unaffected.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261202_profile_link_pronouns_mutes.sql
--
-- Local development applies the same change automatically in server/db.js.

ALTER TABLE users ADD COLUMN pronouns TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN profile_link TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS mutes (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, muted_id)
);

CREATE INDEX IF NOT EXISTS idx_mutes_user ON mutes(user_id, created_at DESC);
