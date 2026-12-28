import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDatabase } from './seed.js';
import { parseHashtags } from '../shared/hashtags.js';

const here = dirname(fileURLToPath(import.meta.url));

export const ROOT = join(here, '..');
export const PUBLIC_DIR = join(ROOT, 'public');
export const DATA_DIR = join(ROOT, 'data');
export const UPLOAD_DIR = join(DATA_DIR, 'uploads');

mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'pixelgram.db'));

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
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
  -- Per-category in-app notification preference, stored as a small JSON object
  -- mapping a category id to false when the person has switched it off. Empty
  -- means "everything on", so existing accounts keep their behaviour.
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
  created_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS post_media (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  image       TEXT NOT NULL,
  width       INTEGER,
  height      INTEGER,
  crop        TEXT NOT NULL DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0,
  -- Optional SHA-256 of the stored bytes, used only to offer duplicate media
  -- reuse. Legacy rows keep '' and are simply never reported as duplicates.
  fingerprint TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS profile_order (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL,
  item_id  INTEGER NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, item_id)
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

CREATE TABLE IF NOT EXISTS comment_likes (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction   TEXT NOT NULL DEFAULT 'heart',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

CREATE TABLE IF NOT EXISTS songs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL DEFAULT '',
  artist     TEXT NOT NULL DEFAULT '',
  audio      TEXT NOT NULL,
  cover      TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS friendships (
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (requester_id, addressee_id)
);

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
  body       TEXT,
  read_at    INTEGER,
  created_at INTEGER NOT NULL
);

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
-- applies the same shapes as migrations/20261227_creator_moderation.sql.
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

-- One attachment per message (image, video, audio, voice note, video message
-- or a general file). The bytes live in the uploads/upload_parts tables under
-- the key column; this row only carries presentation metadata. Old text-only
-- messages simply have no row here.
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
  -- Optional SHA-256 of the stored bytes for duplicate detection; '' on
  -- legacy rows, which are never treated as duplicates.
  fingerprint TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reads (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at    INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);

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

CREATE INDEX IF NOT EXISTS idx_posts_user       ON posts(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_created    ON posts(id DESC);
CREATE INDEX IF NOT EXISTS idx_post_media_post  ON post_media(post_id, position);
CREATE INDEX IF NOT EXISTS idx_profile_order_user ON profile_order(user_id, position);
CREATE INDEX IF NOT EXISTS idx_comments_post    ON comments(post_id, id);
CREATE INDEX IF NOT EXISTS idx_comment_likes_comment ON comment_likes(comment_id);
CREATE INDEX IF NOT EXISTS idx_messages_conv    ON messages(conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_songs_user       ON songs(user_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_songs_one_per_user ON songs(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user    ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_convs_a          ON conversations(user_a, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_convs_b          ON conversations(user_b, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_friendships_req  ON friendships(requester_id, status);
CREATE INDEX IF NOT EXISTS idx_friendships_addr ON friendships(addressee_id, status);
CREATE INDEX IF NOT EXISTS idx_notifs_user      ON notifications(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_mutes_user       ON mutes(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reposts_post     ON reposts(post_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_reposts_user     ON reposts(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_msg_reactions_msg ON message_reactions(message_id);
CREATE INDEX IF NOT EXISTS idx_pinned_conv      ON pinned_messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_msg_attach_key   ON message_attachments(key);
CREATE INDEX IF NOT EXISTS idx_reports_status   ON reports(status, id DESC);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id, id DESC);

-- One Web Push subscription per browser/device. The bytes needed to encrypt a
-- payload for the device are the endpoint plus the p256dh/auth client keys.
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

-- Web Push preferences (additive, per account). Missing rows mean every type
-- is on, text previews are off, language English.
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

-- Multi-photo Window of the Day (additive, mirrored by
-- migrations/20270104_window_entries.sql). Same shape as window_photos without
-- the one-photo-per-day unique constraint; existing rows keep their ids so
-- removals and reports still point at the right photo. The old table stays
-- untouched.
CREATE TABLE IF NOT EXISTS window_entries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         TEXT NOT NULL,
  image_key   TEXT NOT NULL,
  caption     TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_window_entries_day ON window_entries(day, created_at, id);
CREATE INDEX IF NOT EXISTS idx_window_entries_user ON window_entries(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_window_entries_user_day ON window_entries(user_id, day);
INSERT OR IGNORE INTO window_entries (id, user_id, day, image_key, caption, created_at, deleted_at)
SELECT id, user_id, day, image_key, caption, created_at, deleted_at
  FROM window_photos;

-- My Flower (additive, mirrored by migrations/20270105_my_flower.sql).
-- One active flower per user is enforced by the partial unique index; garden
-- flowers have moved_at set and keep their colour. Absence of a garden settings
-- row means the garden is visible only to its owner.
CREATE TABLE IF NOT EXISTS user_flowers (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  species          TEXT NOT NULL,
  color            TEXT NOT NULL DEFAULT 'natural',
  water_count      INTEGER NOT NULL DEFAULT 0,
  last_watered_day TEXT NOT NULL DEFAULT '',
  planted_at       INTEGER NOT NULL,
  bloomed_at       INTEGER,
  moved_at         INTEGER,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_flowers_one_active
  ON user_flowers(user_id) WHERE moved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_flowers_garden
  ON user_flowers(user_id, moved_at, id);

CREATE TABLE IF NOT EXISTS flower_garden_settings (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'only_me',
  updated_at INTEGER NOT NULL DEFAULT 0
);

-- Creator badge visibility (additive, mirrored by
-- migrations/20270106_creator_badge_hide.sql). Absence of a row means the red
-- creator light is shown; permissions still read users.is_creator directly.
CREATE TABLE IF NOT EXISTS user_creator_settings (
  user_id            INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hide_creator_badge INTEGER NOT NULL DEFAULT 0,
  updated_at         INTEGER NOT NULL DEFAULT 0
);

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

-- Private per-user, per-conversation mute. Not blocking: the chat still works,
-- only push and in-app message alerts stop for the muting person.
CREATE TABLE IF NOT EXISTS conversation_mutes (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_push_subs_user   ON push_subscriptions(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_conv_mutes_user  ON conversation_mutes(user_id, created_at DESC);

-- Saved (archived) DM threads. When an account is deleted, the messages the
-- other person sent are copied here, so a 1:1 conversation can outlive the
-- participant that was removed without keeping any row for the deleted person.
-- owner_id is the surviving participant; removed_id is the id of the deleted
-- participant, stored as a plain integer with no foreign key and never
-- rendered as an identity. When the owner later deletes their own account these
-- rows cascade away with them.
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

-- Telegram-inspired additive tables.
CREATE TABLE IF NOT EXISTS conversation_pins (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, conversation_id)
);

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

-- Cached website icons (favicons), served from our origin so hotlink blocks
-- never break a preview card. Same SSRF guards as the metadata fetcher.
CREATE TABLE IF NOT EXISTS link_icons (
  url_key    TEXT PRIMARY KEY,
  type       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  bytes      BLOB NOT NULL,
  fetched_at INTEGER NOT NULL
);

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

-- App-wide polls. One shared engine backs both a chat message and a standalone
-- post: a poll belongs to exactly one origin. Votes are kept entirely separate
-- from post likes and chat reactions. message_id / post_id carry no foreign
-- key so a forwarded or saved copy never erases the shared votes; orphaned polls
-- are removed explicitly when their last reference goes away.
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

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Older databases predate the creator flag, so add it in place.
const userColumns = db.prepare('PRAGMA table_info(users)').all();
if (!userColumns.some((column) => column.name === 'is_creator')) {
  db.exec('ALTER TABLE users ADD COLUMN is_creator INTEGER NOT NULL DEFAULT 0');
}

// Soft-delete marker: a closed account keeps its rows but is hidden and can no
// longer sign in.
if (!userColumns.some((column) => column.name === 'deleted_at')) {
  db.exec('ALTER TABLE users ADD COLUMN deleted_at INTEGER');
}

// Optional public profile fields: pronouns and a single external link.
if (!userColumns.some((column) => column.name === 'pronouns')) {
  db.exec("ALTER TABLE users ADD COLUMN pronouns TEXT NOT NULL DEFAULT ''");
}
if (!userColumns.some((column) => column.name === 'profile_link')) {
  db.exec("ALTER TABLE users ADD COLUMN profile_link TEXT NOT NULL DEFAULT ''");
}
// Non-destructive avatar crop: JSON next to the untouched avatar key.
if (!userColumns.some((column) => column.name === 'avatar_crop')) {
  db.exec("ALTER TABLE users ADD COLUMN avatar_crop TEXT NOT NULL DEFAULT ''");
}
if (!userColumns.some((column) => column.name === 'recovery_hash')) {
  db.exec('ALTER TABLE users ADD COLUMN recovery_hash TEXT');
}
db.exec('UPDATE users SET reset_token = NULL, reset_expires = NULL WHERE reset_token IS NOT NULL OR reset_expires IS NOT NULL');

// Direct-messaging privacy toggles. Both default ON so existing accounts keep
// the behaviour they already had.
if (!userColumns.some((column) => column.name === 'read_receipts')) {
  db.exec('ALTER TABLE users ADD COLUMN read_receipts INTEGER NOT NULL DEFAULT 1');
}
if (!userColumns.some((column) => column.name === 'typing_indicators')) {
  db.exec('ALTER TABLE users ADD COLUMN typing_indicators INTEGER NOT NULL DEFAULT 1');
}

// Web Push preferences. Both default ON so existing accounts keep receiving
// message alerts the way they always did.
if (!userColumns.some((column) => column.name === 'notifications_enabled')) {
  db.exec('ALTER TABLE users ADD COLUMN notifications_enabled INTEGER NOT NULL DEFAULT 1');
}
if (!userColumns.some((column) => column.name === 'notification_preview')) {
  db.exec('ALTER TABLE users ADD COLUMN notification_preview INTEGER NOT NULL DEFAULT 1');
}
// Link previews and mention alerts are opt-out and default ON, so existing
// accounts get the new features without changing their settings.
if (!userColumns.some((column) => column.name === 'link_previews')) {
  db.exec('ALTER TABLE users ADD COLUMN link_previews INTEGER NOT NULL DEFAULT 1');
}
if (!userColumns.some((column) => column.name === 'mention_notifications')) {
  db.exec('ALTER TABLE users ADD COLUMN mention_notifications INTEGER NOT NULL DEFAULT 1');
}
// Per-category in-app notification preference (JSON). Empty keeps every
// category on, so existing accounts are unaffected by the new setting.
if (!userColumns.some((column) => column.name === 'notification_categories')) {
  db.exec("ALTER TABLE users ADD COLUMN notification_categories TEXT NOT NULL DEFAULT ''");
}
// A reversible "temporarily away" flag, kept separate from the permanent
// deleted_at marker. NULL means the account is active.
if (!userColumns.some((column) => column.name === 'deactivated_at')) {
  db.exec('ALTER TABLE users ADD COLUMN deactivated_at INTEGER');
}
// Comment reactions reuse comment_likes; older rows default to a heart.
const commentLikeColumns = db.prepare('PRAGMA table_info(comment_likes)').all();
if (!commentLikeColumns.some((column) => column.name === 'reaction')) {
  db.exec("ALTER TABLE comment_likes ADD COLUMN reaction TEXT NOT NULL DEFAULT 'heart'");
}

// Multi-account switcher: sessions are grouped by a per-browser device id so one
// browser can stay signed into several accounts and switch between them. Existing
// sessions keep '' and simply are not listed until the browser signs in again.
const sessionColumns = db.prepare('PRAGMA table_info(sessions)').all();
if (!sessionColumns.some((column) => column.name === 'device_id')) {
  db.exec("ALTER TABLE sessions ADD COLUMN device_id TEXT NOT NULL DEFAULT ''");
}
db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_device ON sessions(device_id)');

// Older databases predate message replies and edits.
const messageColumns = db.prepare('PRAGMA table_info(messages)').all();
if (!messageColumns.some((column) => column.name === 'reply_to_id')) {
  db.exec('ALTER TABLE messages ADD COLUMN reply_to_id INTEGER');
}
if (!messageColumns.some((column) => column.name === 'edited_at')) {
  db.exec('ALTER TABLE messages ADD COLUMN edited_at INTEGER');
}
// Forwarded messages keep a snapshot of the original author's name, so
// attribution survives even if that account is later closed.
if (!messageColumns.some((column) => column.name === 'forwarded_from')) {
  db.exec("ALTER TABLE messages ADD COLUMN forwarded_from TEXT NOT NULL DEFAULT ''");
}
// Per-message suppression of the automatic link preview.
if (!messageColumns.some((column) => column.name === 'preview_disabled')) {
  db.exec('ALTER TABLE messages ADD COLUMN preview_disabled INTEGER NOT NULL DEFAULT 0');
}
// A chat poll message points at its poll row (one shared poll engine).
if (!messageColumns.some((column) => column.name === 'poll_id')) {
  db.exec('ALTER TABLE messages ADD COLUMN poll_id INTEGER');
}
// A copy saved to Saved Messages remembers the source, so the same message is
// never saved twice.
if (!messageColumns.some((column) => column.name === 'saved_from_message_id')) {
  db.exec('ALTER TABLE messages ADD COLUMN saved_from_message_id INTEGER');
}
if (!messageColumns.some((column) => column.name === 'saved_from_conversation_id')) {
  db.exec('ALTER TABLE messages ADD COLUMN saved_from_conversation_id INTEGER');
}
// Indexes for the new poll / saved-copy lookups (safe to create twice).
db.exec('CREATE INDEX IF NOT EXISTS idx_messages_poll ON messages(poll_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_messages_saved_from ON messages(conversation_id, saved_from_message_id)');

// Mention notifications can point at a Direct message.
const notifColumns = db.prepare('PRAGMA table_info(notifications)').all();
if (!notifColumns.some((column) => column.name === 'message_id')) {
  db.exec('ALTER TABLE notifications ADD COLUMN message_id INTEGER');
}

// Older databases predate per-post comment controls and threaded replies.
const postColumns = db.prepare('PRAGMA table_info(posts)').all();
if (!postColumns.some((column) => column.name === 'comments_enabled')) {
  db.exec('ALTER TABLE posts ADD COLUMN comments_enabled INTEGER NOT NULL DEFAULT 1');
}
// Per-post suppression of the automatic link preview.
if (!postColumns.some((column) => column.name === 'preview_disabled')) {
  db.exec('ALTER TABLE posts ADD COLUMN preview_disabled INTEGER NOT NULL DEFAULT 0');
}
// Reversible "removed from the profile Posts section" flag. The post, its
// likes/comments/reposts and its feed presence are all untouched.
if (!postColumns.some((column) => column.name === 'hidden_from_profile')) {
  db.exec('ALTER TABLE posts ADD COLUMN hidden_from_profile INTEGER NOT NULL DEFAULT 0');
}
// A feed poll post points at its poll row (the same shared poll engine used by
// chat polls). The post itself stays a normal post.
if (!postColumns.some((column) => column.name === 'poll_id')) {
  db.exec('ALTER TABLE posts ADD COLUMN poll_id INTEGER');
}
// Image crops and cover selection are presentation-only additions.
if (!postColumns.some((column) => column.name === 'image_crop')) {
  db.exec("ALTER TABLE posts ADD COLUMN image_crop TEXT NOT NULL DEFAULT ''");
}
if (!postColumns.some((column) => column.name === 'cover_media_id')) {
  db.exec('ALTER TABLE posts ADD COLUMN cover_media_id INTEGER');
}
if (!postColumns.some((column) => column.name === 'cover_crop')) {
  db.exec("ALTER TABLE posts ADD COLUMN cover_crop TEXT NOT NULL DEFAULT ''");
}
// Long-form articles: a normal post row that also carries a title and a safe,
// structured body. Empty for every existing note/photo/poll, so old rows and
// old code both keep working unchanged.
if (!postColumns.some((column) => column.name === 'article_title')) {
  db.exec("ALTER TABLE posts ADD COLUMN article_title TEXT NOT NULL DEFAULT ''");
}
if (!postColumns.some((column) => column.name === 'article_body')) {
  db.exec("ALTER TABLE posts ADD COLUMN article_body TEXT NOT NULL DEFAULT ''");
}
// Pixel Weather (optional per-post mood) and Post DNA edit history. Additive:
// a legacy row keeps `edit_count` NULL, which the panel reports as
// "unavailable" — never a fabricated zero.
if (!postColumns.some((column) => column.name === 'weather')) {
  db.exec("ALTER TABLE posts ADD COLUMN weather TEXT NOT NULL DEFAULT ''");
}
if (!postColumns.some((column) => column.name === 'edited_at')) {
  db.exec('ALTER TABLE posts ADD COLUMN edited_at INTEGER');
}
if (!postColumns.some((column) => column.name === 'edit_count')) {
  db.exec('ALTER TABLE posts ADD COLUMN edit_count INTEGER');
}

const postMediaColumns = db.prepare('PRAGMA table_info(post_media)').all();
if (!postMediaColumns.some((column) => column.name === 'crop')) {
  db.exec("ALTER TABLE post_media ADD COLUMN crop TEXT NOT NULL DEFAULT ''");
}
// Optional per-slide SHA-256 for the duplicate-media helper. Legacy rows keep
// '' and are never treated as duplicates.
if (!postMediaColumns.some((column) => column.name === 'fingerprint')) {
  db.exec("ALTER TABLE post_media ADD COLUMN fingerprint TEXT NOT NULL DEFAULT ''");
}
const attachmentColumns = db.prepare('PRAGMA table_info(message_attachments)').all();
if (!attachmentColumns.some((column) => column.name === 'fingerprint')) {
  db.exec("ALTER TABLE message_attachments ADD COLUMN fingerprint TEXT NOT NULL DEFAULT ''");
}
// Indexes used by the duplicate-media and media-health lookups (safe twice).
db.exec('CREATE INDEX IF NOT EXISTS idx_post_media_fingerprint ON post_media(fingerprint)');
db.exec('CREATE INDEX IF NOT EXISTS idx_message_attachments_fingerprint ON message_attachments(fingerprint)');

// Optional performer credit for a profile song.
const songColumns = db.prepare('PRAGMA table_info(songs)').all();
if (!songColumns.some((column) => column.name === 'artist')) {
  db.exec("ALTER TABLE songs ADD COLUMN artist TEXT NOT NULL DEFAULT ''");
}

const commentColumns = db.prepare('PRAGMA table_info(comments)').all();
if (!commentColumns.some((column) => column.name === 'parent_id')) {
  db.exec('ALTER TABLE comments ADD COLUMN parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE');
}
if (!commentColumns.some((column) => column.name === 'root_id')) {
  db.exec('ALTER TABLE comments ADD COLUMN root_id INTEGER REFERENCES comments(id) ON DELETE CASCADE');
}

// These indexes reference columns added above, so create them after the ALTERs.
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id, id);
  CREATE INDEX IF NOT EXISTS idx_comments_root ON comments(root_id, id);
`);

// Profile status (one row per person) and aggregated post views. Both are
// additive and idempotent; existing rows are never touched.
db.exec(`
CREATE TABLE IF NOT EXISTS user_statuses (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL DEFAULT '',
  icon       TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'everyone',
  expires_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS post_views (
  post_id         INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  view_count      INTEGER NOT NULL DEFAULT 0,
  first_viewed_at INTEGER NOT NULL,
  last_viewed_at  INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_post_views_post ON post_views(post_id);
`);

// Feed Control, spoiler covers, collaborative posts, post context and the
// notification-center index. All additive and idempotent: existing posts,
// media, likes, mutes and notifications are never rewritten.
db.exec(`
CREATE TABLE IF NOT EXISTS feed_prefs (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mode          TEXT NOT NULL DEFAULT 'latest',
  show_reposts  INTEGER NOT NULL DEFAULT 1,
  newest_first  INTEGER NOT NULL DEFAULT 1,
  updated_at    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mute_expiries (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, muted_id)
);

CREATE TABLE IF NOT EXISTS post_spoilers (
  post_id    INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  spoiler    INTEGER NOT NULL DEFAULT 0,
  label      TEXT NOT NULL DEFAULT '',
  label_text TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS post_media_spoilers (
  media_id INTEGER PRIMARY KEY REFERENCES post_media(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS post_collaborators (
  post_id      INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   INTEGER NOT NULL,
  responded_at INTEGER,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS post_contexts (
  post_id   INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  story     TEXT NOT NULL DEFAULT '',
  place     TEXT NOT NULL DEFAULT '',
  memory_at INTEGER,
  song_id   INTEGER
);

-- Post music: one optional track per post. Backs standalone Music Posts
-- (is_primary = 1, no image) and optional clips on image posts. audio/cover
-- are upload keys; when the author's own profile song is used untrimmed,
-- song_id points at that row and the bytes are shared, never copied.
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
CREATE INDEX IF NOT EXISTS idx_post_music_primary ON post_music(is_primary, created_at);

CREATE INDEX IF NOT EXISTS idx_post_collab_user ON post_collaborators(user_id, status);
CREATE INDEX IF NOT EXISTS idx_post_collab_post ON post_collaborators(post_id, status);
CREATE INDEX IF NOT EXISTS idx_notifs_user_unread ON notifications(user_id, read_at, id DESC);

CREATE TABLE IF NOT EXISTS release_views (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version   TEXT NOT NULL,
  viewed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, version)
);

CREATE TABLE IF NOT EXISTS pinned_comments (
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  pinned_by  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, comment_id)
);
CREATE INDEX IF NOT EXISTS idx_pinned_comments_post ON pinned_comments(post_id, created_at);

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
-- page. 'tag' is the normalized lookup key (see shared/hashtags.js), 'display'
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
-- live in the existing uploads table, so removing a cover deletes only this
-- reference row and never the shared upload. Cascades away with its favorite.
-- Purely additive.
CREATE TABLE IF NOT EXISTS favorite_item_covers (
  favorite_id INTEGER PRIMARY KEY REFERENCES profile_favorites(id) ON DELETE CASCADE,
  image_key   TEXT NOT NULL,
  crop        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
`);

// Version 10.0.0 additive tables: quotes, location tags, presence privacy,
// Digital ID cards and session metadata. Idempotent and untouched by older
// data; absence of a presence row means both visibility controls are on.
db.exec(`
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

-- Version 10.0.0.2 additive table: resumable Station upload sessions. Parts
-- live as files outside UPLOAD_DIR until complete promotes them atomically.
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
`);

// Keep legacy station_videos selections visible to the mixed playlist after an
// upgrade. Idempotent: removed playlist entries also leave station_videos (see
// updateCreatorStation), so a restart never restores an item the creator removed.
db.exec(`
INSERT OR IGNORE INTO station_playlist (user_id, kind, source, post_id, media_id, position, created_at)
SELECT sv.user_id, 'video', 'post', sv.post_id, NULL, sv.position, 0
  FROM station_videos sv
 WHERE NOT EXISTS (
   SELECT 1 FROM station_playlist sp
    WHERE sp.user_id = sv.user_id AND sp.source = 'post' AND sp.post_id = sv.post_id
 );
`);

seedDatabase(db);

/** One-time, idempotent backfill so posts written before hashtags existed still
 *  appear on their discovery pages. New and edited posts are indexed live; this
 *  runs at most once (a meta marker records it) and never rewrites post data. */
function backfillHashtags() {
  const marker = db.prepare("SELECT value FROM meta WHERE key = 'hashtag_backfill'").get();
  if (marker) return;
  const posts = db.prepare("SELECT id, caption FROM posts WHERE caption LIKE '%#%'").all();
  const stamp = Date.now();
  const upsert = db.prepare(
    `INSERT INTO hashtags (tag, display, created_at, last_used_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(tag) DO UPDATE SET last_used_at = excluded.last_used_at`,
  );
  const find = db.prepare('SELECT id FROM hashtags WHERE tag = ?');
  const link = db.prepare('INSERT OR IGNORE INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)');
  for (const post of posts) {
    for (const { tag, display } of parseHashtags(post.caption)) {
      upsert.run(tag, display, stamp, stamp);
      const row = find.get(tag);
      if (row) link.run(post.id, row.id);
    }
  }
  db.prepare("INSERT INTO meta (key, value) VALUES ('hashtag_backfill', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
}
backfillHashtags();

export const now = () => Date.now();
