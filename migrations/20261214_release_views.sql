-- twenty — additive migration for per-account release-announcement acknowledgements.
--
-- Remembers which "What's new" releases a user has already seen, so version 7.0
-- (and future releases) are announced once per account across devices. It stores
-- only (user_id, version, viewed_at) and never touches any user content. The
-- statement is CREATE TABLE IF NOT EXISTS, so the file is safe to run twice.
--
-- Apply with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261214_release_views.sql

CREATE TABLE IF NOT EXISTS release_views (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version   TEXT NOT NULL,
  viewed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, version)
);
