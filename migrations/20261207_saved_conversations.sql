-- twenty -- additive migration: saved (archived) DM threads.
--
-- When an account is permanently deleted, the other participant's messages in
-- each shared 1:1 conversation are copied into these tables so the conversation
-- can outlive the removed account without keeping any row for the deleted
-- person. `owner_id` is the surviving participant (real FK); `removed_id` is
-- the id of the deleted participant, stored as a plain integer with no foreign
-- key and never rendered as an identity.
--
-- Safe to run against a live database. It only creates new tables/indexes
-- (IF NOT EXISTS) and never reads, rewrites, drops or renames existing data.
-- Safe to run twice.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261207_saved_conversations.sql
--
-- Local development applies the same change automatically in server/db.js.

CREATE TABLE IF NOT EXISTS saved_conversations (
  id              INTEGER PRIMARY KEY,
  owner_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  removed_id      INTEGER NOT NULL,
  created_at      INTEGER NOT NULL,
  last_message_at INTEGER NOT NULL,
  saved_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_messages (
  id              INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES saved_conversations(id) ON DELETE CASCADE,
  sender_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body            TEXT NOT NULL DEFAULT '',
  reply_to_id     INTEGER,
  edited_at       INTEGER,
  forwarded_from  TEXT NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_message_attachments (
  message_id INTEGER PRIMARY KEY REFERENCES saved_messages(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_saved_conv_owner ON saved_conversations(owner_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_saved_msg_conv   ON saved_messages(conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_saved_attach_key ON saved_message_attachments(key);
