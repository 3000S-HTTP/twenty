-- twenty — database schema and built-in profiles.
-- Fresh database:
--   npx wrangler d1 execute twenty --remote --file=schema.sql
-- Local preview:
--   npx wrangler d1 execute twenty --local  --file=schema.sql
--
-- Upgrading an older database: see README ("Upgrading").

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name  TEXT NOT NULL DEFAULT '',
  bio           TEXT NOT NULL DEFAULT '',
  avatar        TEXT,
  pronouns      TEXT NOT NULL DEFAULT '',
  profile_link  TEXT NOT NULL DEFAULT '',
  avatar_crop   TEXT NOT NULL DEFAULT '',
  read_receipts     INTEGER NOT NULL DEFAULT 1,
  typing_indicators INTEGER NOT NULL DEFAULT 1,
  notifications_enabled INTEGER NOT NULL DEFAULT 1,
  notification_preview  INTEGER NOT NULL DEFAULT 1,
  is_creator    INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  reset_token   TEXT,
  recovery_hash TEXT,
  reset_expires INTEGER,
  deleted_at    INTEGER,
  deactivated_at INTEGER,
  link_previews INTEGER NOT NULL DEFAULT 1,
  mention_notifications INTEGER NOT NULL DEFAULT 1,
  notification_categories TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  action TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (action, ip_hash)
);
CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expiry ON auth_rate_limits(expires_at);

CREATE TABLE IF NOT EXISTS posts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  image            TEXT NOT NULL,
  width            INTEGER,
  height           INTEGER,
  image_crop       TEXT NOT NULL DEFAULT '',
  cover_media_id   INTEGER,
  cover_crop       TEXT NOT NULL DEFAULT '',
  caption          TEXT NOT NULL DEFAULT '',
  -- Long-form articles reuse the post row (same id, likes and comments) and
  -- carry their structured body as safe line markup. Empty on every note/photo.
  article_title    TEXT NOT NULL DEFAULT '',
  article_body     TEXT NOT NULL DEFAULT '',
  comments_enabled INTEGER NOT NULL DEFAULT 1,
  preview_disabled INTEGER NOT NULL DEFAULT 0,
  hidden_from_profile INTEGER NOT NULL DEFAULT 0,
  poll_id          INTEGER,
  -- Pixel Weather: an optional per-post mood key ('' = none). Presentation only.
  weather          TEXT NOT NULL DEFAULT '',
  -- Post DNA edit history. `edit_count` is the number of recorded caption
  -- edits; NULL means the post predates edit tracking ("unavailable", never a
  -- fake zero). `edited_at` is the time of the most recent recorded edit.
  edited_at        INTEGER,
  edit_count       INTEGER,
  created_at       INTEGER NOT NULL
);

-- A carousel is still one post: `posts.image` keeps the first photo for older
-- clients, and every slide (including single-photo posts) is listed here in
-- display order. Existing posts without rows fall back to `posts.image`.
CREATE TABLE IF NOT EXISTS post_media (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  image       TEXT NOT NULL,
  width       INTEGER,
  height      INTEGER,
  crop        TEXT NOT NULL DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0,
  fingerprint TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);

-- Custom profile presentation order. This is separate from publication time and
-- never changes post records; entries are 'p:<postId>' (post) or
-- 'r:<repostId>' (repost) so the mixed grid keeps one stable order.
CREATE TABLE IF NOT EXISTS profile_order (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL,
  item_id  INTEGER NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, item_id)
);

-- Uploaded images and avatars are stored here as BLOBs so the deployment only
-- needs D1 (no R2 / no credit card). D1 caps a row at 2,000,000 bytes.
CREATE TABLE IF NOT EXISTS uploads (
  key        TEXT PRIMARY KEY,
  type       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  bytes      BLOB NOT NULL
);

-- Audio bigger than D1's 2 MB row limit is split into ordered parts, then
-- joined again by the /img function. Deleting an upload removes its parts.
CREATE TABLE IF NOT EXISTS upload_parts (
  key        TEXT NOT NULL,
  part       INTEGER NOT NULL,
  bytes      BLOB NOT NULL,
  PRIMARY KEY (key, part)
);

-- Resumable Station uploads. A session reserves quota and owns its parts in
-- upload_parts under storage_key (no uploads row, so nothing is publicly
-- served until complete). Completing promotes the parts to a final uploads
-- key and records media_id; abandoned sessions are purged after expires_at.
CREATE TABLE IF NOT EXISTS station_upload_sessions (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('video', 'audio')),
  filename    TEXT NOT NULL DEFAULT '',
  mime        TEXT NOT NULL DEFAULT '',
  size        INTEGER NOT NULL DEFAULT 0,
  part_size   INTEGER NOT NULL DEFAULT 1048576,
  part_count  INTEGER NOT NULL DEFAULT 0,
  storage_key TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'complete')),
  media_id    INTEGER,
  created_at  INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_station_upload_sessions_user ON station_upload_sessions(user_id, status);
CREATE INDEX IF NOT EXISTS idx_station_upload_sessions_expiry ON station_upload_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_station_upload_sessions_storage ON station_upload_sessions(storage_key);

-- Short audio clips with an optional cover. Audio and cover are stored like
-- other uploads (BLOBs in D1 on the hosted build, files on the dev server).
CREATE TABLE IF NOT EXISTS songs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL DEFAULT '',
  artist     TEXT NOT NULL DEFAULT '',
  audio      TEXT NOT NULL,
  cover      TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS likes (
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id  INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  root_id    INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Comment likes are deliberately a separate table from post likes: the two
-- features share no rows and toggling one can never change the other.
CREATE TABLE IF NOT EXISTS comment_likes (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction   TEXT NOT NULL DEFAULT 'heart',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

CREATE TABLE IF NOT EXISTS friendships (
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (requester_id, addressee_id)
);

-- Muting hides someone's posts from the muting user's feed. It is one-way and
-- private: the muted person is never told. It is not blocking, so friendships,
-- comments and messages are unaffected.
CREATE TABLE IF NOT EXISTS mutes (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, muted_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  post_id    INTEGER,
  comment_id INTEGER,
  message_id INTEGER,
  body       TEXT,
  read_at    INTEGER,
  created_at INTEGER NOT NULL
);

-- User-submitted content reports. A report is a durable record the reporter can
-- track; resolving one never deletes the reported content on its own. Targets
-- are (type, id) pairs resolved at read time so a removed post/comment/message
-- simply shows as "no longer available" without breaking the report history.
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

-- Creator account, reporting evidence, moderation, warnings, restrictions,
-- suspensions, appeals and announcements. Purely additive and safe to re-run;
-- mirrors schema.sql and migrations/20261227_creator_moderation.sql.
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

CREATE TABLE IF NOT EXISTS conversations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_a          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  last_message_at INTEGER NOT NULL,
  UNIQUE (user_a, user_b)
);

CREATE TABLE IF NOT EXISTS messages (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body            TEXT NOT NULL,
  reply_to_id     INTEGER,
  edited_at       INTEGER,
  forwarded_from  TEXT NOT NULL DEFAULT '',
  preview_disabled INTEGER NOT NULL DEFAULT 0,
  poll_id         INTEGER,
  saved_from_message_id INTEGER,
  saved_from_conversation_id INTEGER,
  created_at      INTEGER NOT NULL
);

-- One attachment per direct message. Bytes live in uploads / upload_parts under
-- `key`; this row only stores presentation metadata. A message with no row here
-- is a plain text message, so older conversations keep working unchanged.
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
  fingerprint TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reads (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at    INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);

-- A repost is a lightweight, additive share: one row per (post, user). It never
-- copies or changes the original post. A repost that carries a caption keeps it
-- in `note`; the original author, media, likes and comments are untouched.
CREATE TABLE IF NOT EXISTS reposts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (post_id, user_id)
);

-- Direct-message reactions. Deliberately separate from post/comment likes so a
-- message reaction can never alter a post like. One reaction per person per
-- message; both participants see the same summary.
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction   TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id)
);

-- Pinned messages. A pin points at an existing message; deleting that message
-- removes its pin automatically. Pinning never changes the message or its time.
CREATE TABLE IF NOT EXISTS pinned_messages (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  pinned_by       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, message_id)
);

-- Ephemeral typing state: only "this person is typing until <time>". No draft
-- text is ever stored, and old rows simply expire.
CREATE TABLE IF NOT EXISTS typing (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  typing_until    INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);

-- One row per browser/device that has agreed to receive Web Push notifications.
-- The endpoint is the browser push service URL; p256dh and auth are the client
-- keys the server uses to encrypt a payload for that device. A subscription is
-- owned by exactly one account.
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

-- Web Push preferences (additive, per account). One row per user; missing rows
-- mean every notification type is on, text previews are off (lock-screen
-- privacy), and payloads use English. Legacy users.notifications_enabled /
-- users.notification_preview columns are kept for old databases but are no
-- longer read.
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

-- Window of the Day (additive, mirrored by migrations/20270102_window_of_day.sql).
-- One shared random window per Asia/Tehran day, one photo per person per day,
-- and the moderation removal log for those photos.
CREATE TABLE IF NOT EXISTS window_days (
  day          TEXT PRIMARY KEY,
  window_at    INTEGER NOT NULL,
  notified_at  INTEGER,
  push_cursor  INTEGER NOT NULL DEFAULT 0,
  push_done    INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS window_photos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         TEXT NOT NULL,
  image_key   TEXT NOT NULL,
  caption     TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER,
  UNIQUE (user_id, day)
);

CREATE TABLE IF NOT EXISTS window_removals (
  photo_id        INTEGER PRIMARY KEY,
  removed_by      INTEGER,
  removed_at      INTEGER NOT NULL,
  removed_reason  TEXT NOT NULL DEFAULT '',
  report_id       INTEGER,
  restored_at     INTEGER,
  restored_by     INTEGER,
  restored_reason TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_window_photos_day  ON window_photos(day, created_at, id);
CREATE INDEX IF NOT EXISTS idx_window_photos_user ON window_photos(user_id, created_at DESC);

-- Roll of 20 (additive, mirrored by migrations/20270103_roll_of_20.sql).
-- One active (collecting/developed) roll of 20 private frames per account;
-- frames stay unservable from /img until the roll is published.
CREATE TABLE IF NOT EXISTS rolls (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'collecting',
  developed_at  INTEGER,
  published_at  INTEGER,
  post_id       INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS roll_frames (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  roll_id    INTEGER NOT NULL REFERENCES rolls(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  image_key  TEXT NOT NULL UNIQUE,
  width      INTEGER,
  height     INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (roll_id, position)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rolls_one_active
  ON rolls(user_id) WHERE status IN ('collecting', 'developed');
CREATE INDEX IF NOT EXISTS idx_rolls_user ON rolls(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_roll_frames_roll ON roll_frames(roll_id, position);
CREATE INDEX IF NOT EXISTS idx_roll_frames_user ON roll_frames(user_id, created_at);

-- Private, per-user, per-conversation mute. Muting a chat is not blocking: the
-- muted chat keeps receiving messages and keeping its history and unread count,
-- but stops sending the muting user push and in-app message alerts. Each
-- participant mutes independently and the other person is never told.
CREATE TABLE IF NOT EXISTS conversation_mutes (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Saved (archived) DM threads. When an account is deleted, the messages the
-- *other* person sent are copied here, so a 1:1 conversation can outlive the
-- participant that was removed without keeping any row for the deleted person.
-- `owner_id` is the surviving participant; `removed_id` is the id of the
-- deleted participant, stored as a plain integer with no foreign key and never
-- rendered as an identity. When the owner later deletes their own account these
-- rows cascade away with them.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Telegram-inspired additions (additive; every row is owner-scoped).
-- ---------------------------------------------------------------------------

-- Per-user pinned chats. Pinning only changes that person's list order.
CREATE TABLE IF NOT EXISTS conversation_pins (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, conversation_id)
);

-- Private "Saved Messages": a snapshot of a message the owner could see. Media
-- is referenced by the same upload key, so bytes are never duplicated.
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

-- Small, safe cache of fetched link metadata (see the SSRF-guarded fetcher).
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

-- Cached website icons (favicons) for link previews. Serving them from our own
-- origin avoids third-party hotlink blocks and keeps the preview card reliable;
-- the fetch reuses the same SSRF guards as the metadata fetcher.
CREATE TABLE IF NOT EXISTS link_icons (
  url_key    TEXT PRIMARY KEY,
  type       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  bytes      BLOB NOT NULL,
  fetched_at INTEGER NOT NULL
);

-- Mention references resolved at write time. Their user FKs cascade, so a
-- deleted account's stale @name stops linking automatically.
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

-- App-wide polls. One shared engine backs both a chat message and a standalone
-- post: a poll belongs to exactly one origin. Votes are kept entirely separate
-- from post likes and chat reactions.
--
-- `message_id` / `post_id` deliberately carry no foreign key: a poll can be
-- forwarded or saved, so several messages may point at the same poll (via
-- `messages.poll_id`) and deleting one copy must not erase everyone's votes.
-- Orphaned polls are cleaned up explicitly when their last reference goes away.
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

-- A user may pick more than one option (multiple-choice). The primary key makes
-- a repeated click or a network retry idempotent for the same option.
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
CREATE INDEX IF NOT EXISTS idx_messages_poll     ON messages(poll_id);

-- A short, optional profile status. There is at most one row per person (the
-- primary key), so setting a status replaces the previous one and removing it
-- deletes the row. `visibility` (everyone | friends | only_me) and `expires_at`
-- are always enforced by the server, never trusted from the client.
CREATE TABLE IF NOT EXISTS user_statuses (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL DEFAULT '',
  icon       TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'everyone',
  expires_at INTEGER,
  updated_at INTEGER NOT NULL
);

-- Version 10.0.0 additive tables. All are CREATE ... IF NOT EXISTS and start
-- empty, so existing data and older app versions keep working unchanged.
CREATE TABLE IF NOT EXISTS post_quotes (
  post_id        INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  quoted_post_id INTEGER NOT NULL,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_quotes_quoted ON post_quotes(quoted_post_id);

CREATE TABLE IF NOT EXISTS post_locations (
  post_id    INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  label      TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_presence_settings (
  user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  show_online      INTEGER NOT NULL DEFAULT 1,
  show_last_active INTEGER NOT NULL DEFAULT 1,
  last_active_at   INTEGER,
  updated_at       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_user_presence_active ON user_presence_settings(last_active_at);

CREATE TABLE IF NOT EXISTS user_id_cards (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  public_id  TEXT NOT NULL UNIQUE,
  tagline    TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_id_cards_public ON user_id_cards(public_id);

CREATE TABLE IF NOT EXISTS session_meta (
  session_token  TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE,
  browser        TEXT NOT NULL DEFAULT '',
  os             TEXT NOT NULL DEFAULT '',
  device_label   TEXT NOT NULL DEFAULT '',
  login_location TEXT NOT NULL DEFAULT '',
  last_seen_at   INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);

-- Version 10.0.0.1 additive tables: creator Video Posts and the profile
-- Station. Purely additive and safe to run twice; existing rows are untouched.
CREATE TABLE IF NOT EXISTS post_videos (
  post_id    INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  duration   REAL NOT NULL,
  width      INTEGER,
  height     INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_videos_key ON post_videos(key);

CREATE TABLE IF NOT EXISTS station_settings (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled    INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS station_videos (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id  INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS idx_station_videos_order ON station_videos(user_id, position);

-- Version 10.0.0.2 additive tables: Station media library (videos and audio
-- uploaded inside the Station, never posts) and the mixed ordered playlist.
-- Purely additive and safe to run twice; existing rows are untouched.
CREATE TABLE IF NOT EXISTS station_media (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('video', 'audio')),
  media_key   TEXT NOT NULL,
  media_mime  TEXT NOT NULL,
  media_size  INTEGER NOT NULL DEFAULT 0,
  duration    REAL NOT NULL DEFAULT 0,
  width       INTEGER,
  height      INTEGER,
  image_key   TEXT,
  image_size  INTEGER NOT NULL DEFAULT 0,
  title       TEXT NOT NULL DEFAULT '',
  artist      TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_station_media_user ON station_media(user_id, id);
CREATE INDEX IF NOT EXISTS idx_station_media_key ON station_media(media_key);
CREATE INDEX IF NOT EXISTS idx_station_media_image ON station_media(image_key);

CREATE TABLE IF NOT EXISTS station_playlist (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('video', 'audio')),
  source     TEXT NOT NULL CHECK (source IN ('post', 'media')),
  post_id    INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  media_id   INTEGER REFERENCES station_media(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  CHECK (
    (source = 'post' AND post_id IS NOT NULL AND media_id IS NULL)
    OR (source = 'media' AND media_id IS NOT NULL AND post_id IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_station_playlist_post
  ON station_playlist(user_id, post_id) WHERE source = 'post';
CREATE UNIQUE INDEX IF NOT EXISTS idx_station_playlist_media
  ON station_playlist(user_id, media_id) WHERE source = 'media';
CREATE INDEX IF NOT EXISTS idx_station_playlist_order ON station_playlist(user_id, position);
CREATE INDEX IF NOT EXISTS idx_station_playlist_post_ref ON station_playlist(post_id);
CREATE INDEX IF NOT EXISTS idx_station_playlist_media_ref ON station_playlist(media_id);

-- Post views, aggregated one row per (post, viewer). `view_count` grows at most
-- once per 24 hours for the same authenticated viewer, and the author's own
-- views are never counted. Keeping one bounded row per viewer (instead of one
-- per event) resists request/automation inflation and needs no retention job.
CREATE TABLE IF NOT EXISTS post_views (
  post_id         INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  view_count      INTEGER NOT NULL DEFAULT 0,
  first_viewed_at INTEGER NOT NULL,
  last_viewed_at  INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_post_views_post ON post_views(post_id);

-- ---------------------------------------------------------------------------
-- Feed Control, spoiler covers, collaborative posts, post context and the
-- interactive notification center. Every object here is additive and
-- idempotent; existing posts, media, likes and notifications are untouched.
-- ---------------------------------------------------------------------------

-- Per-user feed preferences (mode + toggles). Absence of a row means defaults,
-- so existing accounts keep the classic latest-first feed.
CREATE TABLE IF NOT EXISTS feed_prefs (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mode          TEXT NOT NULL DEFAULT 'latest',
  show_reposts  INTEGER NOT NULL DEFAULT 1,
  newest_first  INTEGER NOT NULL DEFAULT 1,
  updated_at    INTEGER NOT NULL DEFAULT 0
);

-- An optional expiry attached to an existing row in `mutes`. No row (or a NULL
-- expiry) keeps the mute permanent, exactly as before this feature.
CREATE TABLE IF NOT EXISTS mute_expiries (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, muted_id)
);

-- Whole-post spoiler cover + optional warning label. Presentation only: media
-- bytes are never changed.
CREATE TABLE IF NOT EXISTS post_spoilers (
  post_id    INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  spoiler    INTEGER NOT NULL DEFAULT 0,
  label      TEXT NOT NULL DEFAULT '',
  label_text TEXT NOT NULL DEFAULT ''
);

-- Per-slide spoiler cover. A row means that slide is covered.
CREATE TABLE IF NOT EXISTS post_media_spoilers (
  media_id INTEGER PRIMARY KEY REFERENCES post_media(id) ON DELETE CASCADE
);

-- Collaborative posts. The original author stays `posts.user_id`; collaborators
-- are invited, and only become publicly attached once they accept.
CREATE TABLE IF NOT EXISTS post_collaborators (
  post_id      INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   INTEGER NOT NULL,
  responded_at INTEGER,
  PRIMARY KEY (post_id, user_id)
);

-- Optional "story behind this post": a longer note, a place, a memory date and
-- an optional reference to the author's existing profile song.
CREATE TABLE IF NOT EXISTS post_contexts (
  post_id   INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  story     TEXT NOT NULL DEFAULT '',
  place     TEXT NOT NULL DEFAULT '',
  memory_at INTEGER,
  song_id   INTEGER
);

-- Post music: one optional track per post. It backs both standalone Music
-- Posts (is_primary = 1, no image) and an optional clip on an image post.
-- `audio`/`cover` are upload keys; when a post references the author's own
-- profile song without trimming, `song_id` points at that `songs` row and the
-- audio bytes are shared (never copied, never deleted while the song remains).
CREATE TABLE IF NOT EXISTS post_music (
  post_id    INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  song_id    INTEGER,
  title      TEXT NOT NULL DEFAULT '',
  artist     TEXT NOT NULL DEFAULT '',
  album      TEXT NOT NULL DEFAULT '',
  audio      TEXT NOT NULL DEFAULT '',
  cover      TEXT,
  duration   REAL,
  clip_start REAL NOT NULL DEFAULT 0,
  clip_end   REAL,
  source     TEXT NOT NULL DEFAULT 'upload',
  is_primary INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_post_collab_user ON post_collaborators(user_id, status);
CREATE INDEX IF NOT EXISTS idx_post_collab_post ON post_collaborators(post_id, status);
CREATE INDEX IF NOT EXISTS idx_notifs_user_unread ON notifications(user_id, read_at, id DESC);

-- Pinned comments. A pin points at an existing comment (never a copy), so the
-- comment keeps its place, time and replies. Deleting the comment or the post
-- removes the pin automatically. At most a small, fixed number per post.
CREATE TABLE IF NOT EXISTS pinned_comments (
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  pinned_by  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, comment_id)
);
CREATE INDEX IF NOT EXISTS idx_pinned_comments_post ON pinned_comments(post_id, created_at);

-- Per-account record of which release announcements ("What's new") a user has
-- acknowledged. One row per (user, version). This only remembers which release
-- notes were shown; it never stores or changes any user content, and it is
-- additive and idempotent.
CREATE TABLE IF NOT EXISTS release_views (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version   TEXT NOT NULL,
  viewed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, version)
);

-- Owner-only data export jobs. Only metadata is stored; the ZIP is rebuilt
-- from the owner's rows on download, so an export can never leak stale copies
-- of data that was deleted afterwards.
CREATE TABLE IF NOT EXISTS export_jobs (
  id            TEXT PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'ready',
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  size_bytes    INTEGER NOT NULL DEFAULT 0,
  entry_count   INTEGER NOT NULL DEFAULT 0,
  downloaded_at INTEGER,
  error         TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_export_jobs_user ON export_jobs(user_id, created_at DESC);

-- Hashtags. A tag is recognized from post captions and gets its own discovery
-- page. `tag` is the normalized lookup key (see shared/hashtags.js), `display`
-- keeps the first spelling seen. Follows are private to each user and never
-- generate notifications. All additive: existing posts keep working untouched.
CREATE TABLE IF NOT EXISTS hashtags (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tag          TEXT NOT NULL UNIQUE,
  display      TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS post_hashtags (
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  hashtag_id INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, hashtag_id)
);
CREATE INDEX IF NOT EXISTS idx_post_hashtags_tag  ON post_hashtags(hashtag_id, post_id);
CREATE INDEX IF NOT EXISTS idx_post_hashtags_post ON post_hashtags(post_id);

CREATE TABLE IF NOT EXISTS hashtag_follows (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hashtag_id INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, hashtag_id)
);
CREATE INDEX IF NOT EXISTS idx_hashtag_follows_user ON hashtag_follows(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hashtag_follows_tag  ON hashtag_follows(hashtag_id);

-- Profile favorites: a short, optional, ordered list the owner curates across
-- seven categories (albums, movies, documentaries, books, games, artists, quotes). Every field
-- is optional beyond a title, visibility is enforced when the profile is read,
-- and the rows cascade away with the account. Purely additive.
CREATE TABLE IF NOT EXISTS profile_favorites (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category   TEXT NOT NULL,
  title      TEXT NOT NULL,
  subtitle   TEXT NOT NULL DEFAULT '',
  detail     TEXT NOT NULL DEFAULT '',
  position   INTEGER NOT NULL DEFAULT 0,
  visibility TEXT NOT NULL DEFAULT 'everyone',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_profile_favorites_user ON profile_favorites(user_id, position);

-- Per-account cover images for the favorites categories. One optional row per
-- (account, category): the stored upload key plus an optional non-destructive
-- crop record. Presentation only, cascades away with the account, and never
-- deletes the underlying upload. Purely additive.
CREATE TABLE IF NOT EXISTS favorite_category_covers (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category   TEXT NOT NULL,
  image_key  TEXT NOT NULL,
  crop       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, category)
);
CREATE INDEX IF NOT EXISTS idx_favorite_covers_user ON favorite_category_covers(user_id);

-- Optional custom cover for one individual favorite item. Kept in its own table,
-- one row per favorite, so each item's cover is fully independent of every other
-- item, of the per-category covers and of the original artwork. The image bytes
-- live in the existing `uploads` table, so removing a cover deletes only this
-- reference row and never the shared upload. Cascades away with its favorite.
-- Purely additive.
CREATE TABLE IF NOT EXISTS favorite_item_covers (
  favorite_id INTEGER PRIMARY KEY REFERENCES profile_favorites(id) ON DELETE CASCADE,
  image_key   TEXT NOT NULL,
  crop        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posts_user    ON posts(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(id DESC);
CREATE INDEX IF NOT EXISTS idx_post_media_post ON post_media(post_id, position);
CREATE INDEX IF NOT EXISTS idx_post_media_fingerprint ON post_media(fingerprint);
CREATE INDEX IF NOT EXISTS idx_message_attachments_fingerprint ON message_attachments(fingerprint);
CREATE INDEX IF NOT EXISTS idx_profile_order_user ON profile_order(user_id, position);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, id);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id, id);
CREATE INDEX IF NOT EXISTS idx_comments_root ON comments(root_id, id);
CREATE INDEX IF NOT EXISTS idx_comment_likes_comment ON comment_likes(comment_id);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, id DESC);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_songs_user    ON songs(user_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_songs_one_per_user ON songs(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_device ON sessions(device_id);
CREATE INDEX IF NOT EXISTS idx_convs_a       ON conversations(user_a, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_convs_b       ON conversations(user_b, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_friendships_req  ON friendships(requester_id, status);
CREATE INDEX IF NOT EXISTS idx_friendships_addr ON friendships(addressee_id, status);
CREATE INDEX IF NOT EXISTS idx_notifs_user      ON notifications(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_mutes_user       ON mutes(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reposts_post     ON reposts(post_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_reposts_user     ON reposts(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_msg_reactions_msg ON message_reactions(message_id);
CREATE INDEX IF NOT EXISTS idx_pinned_conv      ON pinned_messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_msg_attach_key   ON message_attachments(key);
CREATE INDEX IF NOT EXISTS idx_push_subs_user   ON push_subscriptions(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_conv_mutes_user  ON conversation_mutes(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conv_pins_user    ON conversation_pins(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_saved_items_owner ON saved_items(owner_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_saved_item_attach_key ON saved_item_attachments(key);
CREATE INDEX IF NOT EXISTS idx_link_previews_time ON link_previews(fetched_at);
CREATE INDEX IF NOT EXISTS idx_post_mentions_user    ON post_mentions(user_id);
CREATE INDEX IF NOT EXISTS idx_comment_mentions_user ON comment_mentions(user_id);
CREATE INDEX IF NOT EXISTS idx_message_mentions_user ON message_mentions(user_id);

-- Fresh installs need the tables from 20270104–06 for the signed-in views.
CREATE TABLE IF NOT EXISTS window_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  image_key TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_window_entries_day ON window_entries(day, created_at, id);
CREATE INDEX IF NOT EXISTS idx_window_entries_user ON window_entries(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_window_entries_user_day ON window_entries(user_id, day);

CREATE TABLE IF NOT EXISTS user_flowers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  species TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'natural',
  water_count INTEGER NOT NULL DEFAULT 0,
  last_watered_day TEXT NOT NULL DEFAULT '',
  planted_at INTEGER NOT NULL,
  bloomed_at INTEGER,
  moved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_flowers_one_active ON user_flowers(user_id) WHERE moved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_flowers_garden ON user_flowers(user_id, moved_at, id);
CREATE TABLE IF NOT EXISTS flower_garden_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'only_me',
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS user_creator_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hide_creator_badge INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------------------
-- Built-in profile: the creator account only.
--
-- Password login is disabled until the owner sets up recovery. See README.
-- ---------------------------------------------------------------------------

INSERT INTO users (username, email, display_name, bio, avatar, password_hash, password_salt, is_creator, created_at)
VALUES ('Saber', 'creator@example.com', 'Saber', 'Creator of twenty. Building tiny, cozy worlds one pixel at a time.', '/seed/av-saber.svg',
        '!disabled', '', 1, CAST(strftime('%s','now') AS INTEGER) * 1000)
ON CONFLICT(username) DO NOTHING;

-- Fresh installations start with only the creator account above. Additional
-- people can sign up from the app; no demo accounts or posts are seeded.

INSERT INTO meta (key, value) VALUES ('seed_version', '1')
ON CONFLICT(key) DO NOTHING;
