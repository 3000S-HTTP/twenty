-- Owner-only data export jobs.
-- Additive and idempotent: only a new table and index are created. Existing
-- users, posts, sessions and uploads are untouched.

CREATE TABLE IF NOT EXISTS export_jobs (
  id            TEXT PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'ready',
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  size_bytes    INTEGER NOT NULL DEFAULT 0,
  entry_count   INTEGER NOT NULL DEFAULT 0,
  downloaded_at INTEGER,
  error         TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_export_jobs_user ON export_jobs(user_id, created_at DESC);
