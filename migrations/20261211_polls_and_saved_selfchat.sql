-- twenty — additive migration: app-wide polls + Saved Messages self-chat.
--
-- Adds only new tables, new indexes and new nullable/defaulted columns. It never
-- rewrites, drops or renames an existing row, table or column, and it is
-- backwards-compatible with the previous release (old code ignores the new
-- columns/tables; existing posts and messages keep working unchanged).
--
-- Polls are one shared engine for chat messages and feed posts. Votes live in
-- their own table and are never mixed with post likes or chat reactions.
-- `polls.message_id` / `polls.post_id` carry no foreign key so a forwarded or
-- saved copy can share the same poll without the original's deletion erasing
-- everyone's votes; orphaned polls are removed explicitly by the application.
--
-- Saved Messages becomes a real self-chat: a conversation whose two
-- participants are the same account. No new user account is created and no
-- existing message is touched; the only new message columns are `poll_id`,
-- `saved_from_message_id` and `saved_from_conversation_id`.
--
-- Idempotent and safe to run twice: every statement is CREATE ... IF NOT EXISTS.
-- (ALTER TABLE ADD COLUMN is not itself idempotent, so this file must be run at
-- most once; the local mirror in server/db.js is guarded by PRAGMA checks.)
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261211_polls_and_saved_selfchat.sql
--
-- Local development applies the same change automatically in server/db.js.

-- ---------------------------------------------------------------------------
-- Poll engine (shared by chat messages and feed posts).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS polls (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  context      TEXT NOT NULL DEFAULT 'post',
  message_id   INTEGER,
  post_id      INTEGER,
  question     TEXT NOT NULL DEFAULT '',
  description  TEXT NOT NULL DEFAULT '',
  anonymous    INTEGER NOT NULL DEFAULT 1,
  multiple     INTEGER NOT NULL DEFAULT 0,
  public_votes INTEGER NOT NULL DEFAULT 0,
  closed_at    INTEGER,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS poll_options (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id  INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  text     TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS poll_votes (
  poll_id    INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  option_id  INTEGER NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (poll_id, option_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_poll_options_poll ON poll_options(poll_id, position);
CREATE INDEX IF NOT EXISTS idx_poll_votes_poll   ON poll_votes(poll_id);
CREATE INDEX IF NOT EXISTS idx_poll_votes_user   ON poll_votes(poll_id, user_id);
CREATE INDEX IF NOT EXISTS idx_polls_message     ON polls(message_id);
CREATE INDEX IF NOT EXISTS idx_polls_post        ON polls(post_id);

-- ---------------------------------------------------------------------------
-- Parent references (nullable; existing rows stay NULL and unchanged).
-- ---------------------------------------------------------------------------
ALTER TABLE posts ADD COLUMN poll_id INTEGER;
ALTER TABLE messages ADD COLUMN poll_id INTEGER;
ALTER TABLE messages ADD COLUMN saved_from_message_id INTEGER;
ALTER TABLE messages ADD COLUMN saved_from_conversation_id INTEGER;

CREATE INDEX IF NOT EXISTS idx_messages_poll       ON messages(poll_id);
CREATE INDEX IF NOT EXISTS idx_messages_saved_from ON messages(conversation_id, saved_from_message_id);
