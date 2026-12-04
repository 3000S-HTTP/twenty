-- twenty -- additive migration: per-post profile visibility.
--
-- Adds one nullable-safe, defaulted column so a post can be removed from its
-- author's profile Posts grid without being deleted. The post row, its id,
-- author, timestamp, media, URL, likes, comments and reposts are untouched.
-- Home pinning uses the existing `meta` table (key: home_pin), so no table is
-- added for it.
--
-- Safe to run once against a live database; it never rewrites existing rows
-- beyond the new column's default. Run with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261209_post_visibility.sql
--
-- Local development applies the same change automatically in server/db.js.

ALTER TABLE posts ADD COLUMN hidden_from_profile INTEGER NOT NULL DEFAULT 0;