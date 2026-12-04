-- twenty -- additive migration: cached website icons for link previews.
--
-- Adds one new table that stores a small, size-capped favicon fetched through
-- the same SSRF-guarded pipeline as the link metadata. Serving the icon from
-- our own origin means a site that blocks hotlinking can no longer produce a
-- broken image or a third-party console error in the profile Posts grid.
--
-- Safe to run once against a live database: it only creates a table
-- (IF NOT EXISTS) and never reads, rewrites, drops or renames existing rows.
--
--   npx wrangler d1 execute twenty --remote --file=migrations/20261210_link_icons.sql
--
-- Local development applies the same change automatically in server/db.js.

CREATE TABLE IF NOT EXISTS link_icons (
  url_key    TEXT PRIMARY KEY,
  type       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  bytes      BLOB NOT NULL,
  fetched_at INTEGER NOT NULL
);