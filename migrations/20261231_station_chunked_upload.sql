-- 20261231 - .twenty 10.0.0.2: resumable Station upload sessions.
--
-- Purely additive and safe to run twice: every table and index is guarded by
-- IF NOT EXISTS. No existing table, column, row, upload, Station media or
-- playlist entry is changed, deleted or rewritten.
--
-- A session reserves Station quota and owns its uploaded chunks in upload_parts
-- under storage_key. No uploads row exists until complete, so partial uploads
-- are never publicly served. Completing promotes the parts to a final key and
-- records media_id. Expired sessions are purged lazily and their bytes removed.
CREATE TABLE IF NOT EXISTS station_upload_sessions (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('video', 'audio')),
  filename    TEXT NOT NULL DEFAULT '',
  mime        TEXT NOT NULL DEFAULT '',
  size        INTEGER NOT NULL DEFAULT 0,
  part_size   INTEGER NOT NULL DEFAULT 1048576,
  part_count  INTEGER NOT NULL DEFAULT 0,
  storage_key TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'complete')),
  media_id    INTEGER,
  created_at  INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_station_upload_sessions_user ON station_upload_sessions(user_id, status);
CREATE INDEX IF NOT EXISTS idx_station_upload_sessions_expiry ON station_upload_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_station_upload_sessions_storage ON station_upload_sessions(storage_key);
