-- 20261227 — Creator account, moderation, warnings, restrictions,
-- suspensions, appeals, announcements and the permanent moderation audit log.
--
-- Purely additive and safe to run twice: every statement is CREATE TABLE IF
-- NOT EXISTS or CREATE INDEX IF NOT EXISTS. No existing table, column, row,
-- relationship, timestamp or credential is changed, dropped or rewritten.
--
-- Why new tables instead of ALTER TABLE:
--   * report evidence lives in report_evidence keyed by report id, so the
--     existing `reports` table and every existing row stay untouched;
--   * a moderation removal of a post is a row in post_removals, reversible by
--     an accepted appeal without ever deleting the post or its media bytes;
--   * moderation_actions, user_warnings and appeals keep a permanent record
--     even if a moderated account is later deleted (no FK cascade on them).
-- Every new table starts empty, so old application versions keep working
-- exactly as before while both schemas coexist.

CREATE TABLE IF NOT EXISTS report_evidence (
  report_id  INTEGER PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  evidence   TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS post_removals (
  post_id         INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  removed_by      INTEGER NOT NULL,
  removed_at      INTEGER NOT NULL,
  removed_reason  TEXT NOT NULL DEFAULT '',
  report_id       INTEGER,
  restored_at     INTEGER,
  restored_by     INTEGER,
  restored_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_post_removals_active ON post_removals(restored_at, post_id);
CREATE INDEX IF NOT EXISTS idx_post_removals_removed_by ON post_removals(removed_by, removed_at DESC);

CREATE TABLE IF NOT EXISTS moderation_actions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  moderator_id  INTEGER NOT NULL,
  action        TEXT NOT NULL,
  target_type   TEXT NOT NULL DEFAULT '',
  target_id     INTEGER,
  user_id       INTEGER,
  report_id     INTEGER,
  warning_id    INTEGER,
  restriction_id INTEGER,
  appeal_id     INTEGER,
  note          TEXT NOT NULL DEFAULT '',
  metadata      TEXT NOT NULL DEFAULT '{}',
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_created ON moderation_actions(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_user ON moderation_actions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_target ON moderation_actions(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_report ON moderation_actions(report_id);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_action ON moderation_actions(action, created_at DESC);

CREATE TABLE IF NOT EXISTS user_warnings (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL,
  moderator_id INTEGER NOT NULL,
  report_id    INTEGER,
  reason       TEXT NOT NULL,
  note         TEXT NOT NULL DEFAULT '',
  revoked_at   INTEGER,
  revoked_by   INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_warnings_user ON user_warnings(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_warnings_report ON user_warnings(report_id);

CREATE TABLE IF NOT EXISTS user_restrictions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL,
  moderator_id INTEGER NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'restriction',
  reason       TEXT NOT NULL,
  note         TEXT NOT NULL DEFAULT '',
  starts_at    INTEGER NOT NULL,
  expires_at   INTEGER,
  lifted_at    INTEGER,
  lifted_by    INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_restrictions_user ON user_restrictions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_restrictions_active ON user_restrictions(user_id, kind, lifted_at, expires_at);

CREATE TABLE IF NOT EXISTS appeals (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id              INTEGER NOT NULL,
  moderation_action_id INTEGER,
  target_type          TEXT NOT NULL DEFAULT 'other',
  target_id            INTEGER,
  message              TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'pending',
  decision_note        TEXT NOT NULL DEFAULT '',
  decided_by           INTEGER,
  decided_at           INTEGER,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appeals_user ON appeals(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status, id DESC);
CREATE INDEX IF NOT EXISTS idx_appeals_target ON appeals(target_type, target_id);

CREATE TABLE IF NOT EXISTS announcements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id   INTEGER NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  pinned      INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_announcements_published ON announcements(archived_at, pinned DESC, created_at DESC);
