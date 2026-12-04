-- twenty -- additive migration: Direct upgrade (6.8).
--
-- Adds only new columns with safe defaults, new tables and new indexes. It
-- never rewrites, drops or renames an existing row, table or column, and it is
-- backwards-compatible with the previous release (old code ignores the new
-- columns/tables). Run once against production:
--
--   npx wrangler d1 execute twenty --remote --file=migrations/20261208_direct_upgrade.sql
--
-- Local development applies the same change automatically in server/db.js.

-- ---------------------------------------------------------------------------
-- New per-user preferences (default ON: existing accounts gain the features).
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN link_previews INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN mention_notifications INTEGER NOT NULL DEFAULT 1;

-- Per-post / per-message opt-out of the automatic link preview.
ALTER TABLE posts ADD COLUMN preview_disabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN preview_disabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notifications ADD COLUMN message_id INTEGER;

-- ---------------------------------------------------------------------------
-- New additive tables.
-- ---------------------------------------------------------------------------

-- Per-user pinned chats (changes only that person's list order).
CREATE TABLE IF NOT EXISTS conversation_pins (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, conversation_id)
);

-- Private Saved Messages. A snapshot of a message the owner could see; media is
-- referenced by the same upload key, never duplicated.
CREATE TABLE IF NOT EXISTS saved_items (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id               INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_message_id      INTEGER,
  source_conversation_id INTEGER,
  source_sender_id       INTEGER,
  source_sender_name     TEXT NOT NULL DEFAULT '',
  body                   TEXT NOT NULL DEFAULT '',
  forwarded_from         TEXT NOT NULL DEFAULT '',
  original_created_at    INTEGER NOT NULL DEFAULT 0,
  created_at             INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_item_attachments (
  item_id    INTEGER PRIMARY KEY REFERENCES saved_items(id) ON DELETE CASCADE,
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

-- Safe cache of fetched link metadata.
CREATE TABLE IF NOT EXISTS link_previews (
  url_key     TEXT PRIMARY KEY,
  url         TEXT NOT NULL,
  ok          INTEGER NOT NULL DEFAULT 0,
  title       TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  site_name   TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL DEFAULT '',
  favicon     TEXT NOT NULL DEFAULT '',
  fetched_at  INTEGER NOT NULL
);

-- Mention references resolved at write time; user FKs cascade on deletion.
CREATE TABLE IF NOT EXISTS post_mentions (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS comment_mentions (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (comment_id, user_id)
);

CREATE TABLE IF NOT EXISTS message_mentions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conv_pins_user    ON conversation_pins(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_saved_items_owner ON saved_items(owner_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_saved_item_attach_key ON saved_item_attachments(key);
CREATE INDEX IF NOT EXISTS idx_link_previews_time ON link_previews(fetched_at);
CREATE INDEX IF NOT EXISTS idx_post_mentions_user    ON post_mentions(user_id);
CREATE INDEX IF NOT EXISTS idx_comment_mentions_user ON comment_mentions(user_id);
CREATE INDEX IF NOT EXISTS idx_message_mentions_user ON message_mentions(user_id);