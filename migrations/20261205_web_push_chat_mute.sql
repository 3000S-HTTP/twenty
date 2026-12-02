-- Release 7 — server-triggered Web Push notifications and per-chat mute.
--
-- Additive only: nothing is dropped, renamed or rewritten. Every existing row
-- gets a sensible default, so this is safe to run against a live database.
--
--   * users.notifications_enabled  — the account-wide on/off switch for push
--                                     notifications (1 = on, the default).
--   * users.notification_preview   — whether a notification may include a short
--                                     preview of the message text (1 = yes).
--   * push_subscriptions           — one row per browser/device subscription.
--                                     The endpoint is the browser push URL; the
--                                     p256dh/auth fields are the client keys
--                                     needed to encrypt a payload for it.
--   * conversation_mutes           — private, per-user, per-conversation mute.
--                                     Muted chats still receive messages and keep
--                                     their history and unread counts; only push
--                                     and in-app alerts stop.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261205_web_push_chat_mute.sql
--
-- Local development applies the same change automatically in server/db.js.

ALTER TABLE users ADD COLUMN notifications_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN notification_preview INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint     TEXT NOT NULL,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  user_agent   TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  fail_count   INTEGER NOT NULL DEFAULT 0,
  UNIQUE (endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id, id DESC);

CREATE TABLE IF NOT EXISTS conversation_mutes (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conv_mutes_user ON conversation_mutes(user_id, created_at DESC);
