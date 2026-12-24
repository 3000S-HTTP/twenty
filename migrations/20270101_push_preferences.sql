-- Web Push preferences, per account and per notification type.
--
-- Additive only: nothing is dropped, renamed or rewritten. Reuses the existing
-- push_subscriptions table from 20261205 and leaves the legacy
-- users.notifications_enabled / users.notification_preview columns untouched.
-- Missing rows (and freshly created accounts) mean: every type on, text
-- previews off, language English.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20270101_push_preferences.sql
--
-- Local development applies the same change automatically in server/db.js.

CREATE TABLE IF NOT EXISTS push_preferences (
  user_id        INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  messages       INTEGER NOT NULL DEFAULT 1,
  comments       INTEGER NOT NULL DEFAULT 1,
  friends        INTEGER NOT NULL DEFAULT 1,
  window_of_day  INTEGER NOT NULL DEFAULT 1,
  roll_developed INTEGER NOT NULL DEFAULT 1,
  preview        INTEGER NOT NULL DEFAULT 0,
  lang           TEXT NOT NULL DEFAULT 'en',
  updated_at     INTEGER NOT NULL
);
