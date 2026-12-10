-- 20261220 — per-category notification preferences, and the small additions
-- that make notification history a first-class, per-user feature.
--
-- Additive and backward-compatible: a single nullable-with-default column is
-- added to `users`. Every existing row keeps its data and receives the default
-- '' which means "all categories on", so behaviour is unchanged until a person
-- opts a category out. Safe to run more than once.
--
-- The new clients also use two existing capabilities without any schema change:
--   * mark a notification unread again (UPDATE notifications.read_at = NULL)
--   * clear a person's notification history (DELETE ... WHERE user_id = ?, which
--     never touches the underlying post, comment, message or friendship).

ALTER TABLE users ADD COLUMN notification_categories TEXT NOT NULL DEFAULT '';
