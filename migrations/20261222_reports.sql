-- 20261222 — durable user content reports for the Report Center.
--
-- Purely additive: one brand-new table plus two lookup indexes. No existing
-- table, column, relationship or row is touched, so old and new application
-- versions can run side by side during a rolling deploy, and applying this file
-- twice is a no-op.
--
-- A report records who reported what. It never removes or edits the reported
-- content by itself; a human review decides that separately.

CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id   INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'open',
  resolution  TEXT NOT NULL DEFAULT '',
  handled_by  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, id DESC);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id, id DESC);