-- twenty — additive migration: profile status + aggregated post views.
--
-- Adds only new tables and new indexes. It never rewrites, drops or renames an
-- existing row, table or column, and it is backwards-compatible with the
-- previous release (old code simply ignores the new tables; every existing
-- post, like, comment and profile keeps working unchanged).
--
-- Profile status: at most one row per person (PRIMARY KEY user_id). Setting a
-- status replaces the previous one, removing it deletes the row, and the
-- server enforces visibility and expiry.
--
-- Post views: one aggregate row per (post, viewer). `view_count` grows at most
-- once per 24 hours for the same authenticated viewer; the author's own views
-- are never counted. One bounded row per viewer (not one per event) resists
-- request/automation inflation and needs no retention job. Both foreign keys
-- cascade, so deleting a post or an account removes its view rows safely.
--
-- Idempotent and safe to run twice: every statement is CREATE ... IF NOT EXISTS.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261212_profile_status_and_post_views.sql
--
-- Local development applies the same change automatically in server/db.js.

CREATE TABLE IF NOT EXISTS user_statuses (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL DEFAULT '',
  icon       TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'everyone',
  expires_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS post_views (
  post_id         INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  view_count      INTEGER NOT NULL DEFAULT 0,
  first_viewed_at INTEGER NOT NULL,
  last_viewed_at  INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_post_views_post ON post_views(post_id);
