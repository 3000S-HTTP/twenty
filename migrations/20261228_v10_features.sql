-- 20261228 — .twenty 10.0.0: Digital ID cards, Quote Posts, Post Location
-- Tags, Online Status Privacy and Login Activity.
--
-- Purely additive and safe to run twice: every statement is CREATE TABLE IF
-- NOT EXISTS or CREATE INDEX IF NOT EXISTS. No existing table, column, row,
-- account, post, message, media, setting or credential is changed, deleted or
-- rewritten.

-- A quote post points at its original without a foreign key on the original:
-- deleting the original must not delete or alter the quoting post. The reader
-- resolves the original live and renders an "unavailable" placeholder when it
-- has been deleted, moderated or its author is gone.
CREATE TABLE IF NOT EXISTS post_quotes (
  post_id        INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  quoted_post_id INTEGER NOT NULL,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_quotes_quoted ON post_quotes(quoted_post_id);

-- One optional human-readable place tag per post. Only a label and an optional
-- detail line are stored; coordinates, EXIF and raw device data never enter
-- this table.
CREATE TABLE IF NOT EXISTS post_locations (
  post_id    INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  label      TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- Presence visibility preferences and the server-side last-activity clock.
-- Absence of a row means "show online" and "show last active" are both on, so
-- every existing account keeps working with no backfill.
CREATE TABLE IF NOT EXISTS user_presence_settings (
  user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  show_online      INTEGER NOT NULL DEFAULT 1,
  show_last_active INTEGER NOT NULL DEFAULT 1,
  last_active_at   INTEGER,
  updated_at       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_user_presence_active ON user_presence_settings(last_active_at);

-- Stable, opaque public identifier + optional tagline for the Digital ID card.
-- The public id is random and separate from users.id and the email address.
CREATE TABLE IF NOT EXISTS user_id_cards (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  public_id  TEXT NOT NULL UNIQUE,
  tagline    TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_id_cards_public ON user_id_cards(public_id);

-- Per-session device/browser/OS and approximate-location metadata. Keyed by
-- the session token with cascade delete, so terminating a session removes its
-- metadata too and the token is never returned by any API.
CREATE TABLE IF NOT EXISTS session_meta (
  session_token  TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE,
  browser        TEXT NOT NULL DEFAULT '',
  os             TEXT NOT NULL DEFAULT '',
  device_label   TEXT NOT NULL DEFAULT '',
  login_location TEXT NOT NULL DEFAULT '',
  last_seen_at   INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);
