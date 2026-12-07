-- One-time hashtag backfill for posts written before the feature existed.
--
-- Generated from a read-only scan of the production posts table: the only
-- pre-existing caption carrying a hashtag is post 54 (`#قدیمی`). Everything the
-- app writes from now on is indexed live by the create/update hooks.
--
-- Idempotent and additive: `INSERT OR IGNORE` on both tables, no existing row
-- is read, rewritten or removed, so it is safe to run again.

INSERT OR IGNORE INTO hashtags (tag, display, created_at, last_used_at)
  VALUES ('قدیمی', 'قدیمی', (strftime('%s','now') * 1000), (strftime('%s','now') * 1000));

INSERT OR IGNORE INTO post_hashtags (post_id, hashtag_id)
  SELECT 54, id FROM hashtags WHERE tag = 'قدیمی';
