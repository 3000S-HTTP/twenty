-- twenty — additive migration: reposts and richer direct messaging.
--
-- Adds four brand-new tables and two defaulted privacy columns on `users`.
-- Nothing is dropped, renamed or rewritten, every existing row gets a sensible
-- default, so it is safe to run against a live database.
--
--   * reposts            — one row per (post, user); a reshare that never
--                          copies or changes the original post.
--   * message_reactions  — one reaction per person per direct message; kept
--                          separate from post/comment likes.
--   * pinned_messages    — pins pointing at existing messages (max 5 per chat,
--                          enforced in the API).
--   * typing             — ephemeral "typing until <time>" state, no draft text.
--   * read_receipts      — per-user privacy toggle (1 = show "Seen").
--   * typing_indicators  — per-user privacy toggle (1 = share typing state).
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261203_reposts_direct_messages.sql
--
-- Local development applies the same change automatically in server/db.js.

ALTER TABLE users ADD COLUMN read_receipts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN typing_indicators INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS reposts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS message_reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction   TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id)
);

CREATE TABLE IF NOT EXISTS pinned_messages (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  pinned_by       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, message_id)
);

CREATE TABLE IF NOT EXISTS typing (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  typing_until    INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_reposts_post      ON reposts(post_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_reposts_user      ON reposts(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_msg_reactions_msg ON message_reactions(message_id);
CREATE INDEX IF NOT EXISTS idx_pinned_conv       ON pinned_messages(conversation_id, created_at DESC);
