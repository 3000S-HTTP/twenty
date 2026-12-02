-- Release 6/7 — richer Direct messages.
--
-- Additive only: existing messages, conversations, reactions, pins and reads
-- are untouched. Old text-only messages keep working because the attachment
-- table simply has no row for them.

-- Forwarded messages remember the original author's display name as a snapshot,
-- so attribution stays visible even if that account is later closed.
ALTER TABLE messages ADD COLUMN forwarded_from TEXT NOT NULL DEFAULT '';

-- One attachment per message. The bytes stay in the existing uploads /
-- upload_parts storage (keyed by `key`), which keeps the deployment on D1 only.
CREATE TABLE IF NOT EXISTS message_attachments (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL DEFAULT 'file',
  key        TEXT NOT NULL,
  mime       TEXT NOT NULL DEFAULT 'application/octet-stream',
  name       TEXT NOT NULL DEFAULT '',
  size       INTEGER NOT NULL DEFAULT 0,
  width      INTEGER,
  height     INTEGER,
  duration   INTEGER,
  thumb      TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_msg_attach_key ON message_attachments(key);