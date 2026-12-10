-- 20261225 — optional custom cover for an individual favorite item.
--
-- Each favorite item may carry its own custom cover, independent of every other
-- item, of the per-category covers and of the item's original artwork. This
-- stores at most one row per favorite: the stored upload key plus an optional
-- non-destructive crop record.
--
-- Purely additive and backward-compatible: it only creates a new table and never
-- touches an existing table or row. The image bytes live in the existing
-- `uploads` table, so nothing about the media architecture changes. Removing a
-- cover deletes only this reference row — never the upload — so an image reused
-- by a post, message or another item is never destroyed. Deleting a favorite
-- cascades its cover row away.
--
-- Safe to run more than once.
--
-- IMPORTANT: apply this migration before deploying code that reads the table,
-- so every backend version can serve favorites with their covers.

CREATE TABLE IF NOT EXISTS favorite_item_covers (
  favorite_id INTEGER PRIMARY KEY REFERENCES profile_favorites(id) ON DELETE CASCADE,
  image_key   TEXT NOT NULL,
  crop        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
