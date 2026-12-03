-- Release 8 — non-destructive image crops and custom profile ordering.
--
-- Additive only: nothing is dropped, renamed or rewritten. Every existing row
-- gets a safe default, so this is safe to apply to a live database. Existing
-- images keep working unchanged (an empty crop means "cover, centred").
--
--   * post_media.crop     — per-slide crop/position JSON: {"z","x","y","r"}.
--                           Stored next to the untouched image key; it never
--                           replaces the original bytes.
--   * posts.image_crop    — crop for the legacy single-image fallback.
--   * posts.cover_media_id— which slide is the profile-grid cover (NULL = first).
--   * posts.cover_crop    — optional separate crop for the grid preview.
--   * users.avatar_crop   — square crop for the profile picture.
--   * profile_order       — one presentation row per (user, entry). The entry
--                           key is 'p:<postId>' or 'r:<repostId>'. It only
--                           changes display order; posts, timestamps, IDs,
--                           likes and comments are never touched.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261206_image_crops_profile_order.sql
--
-- Local development applies the same change automatically in server/db.js.

ALTER TABLE post_media ADD COLUMN crop TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN image_crop TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN cover_media_id INTEGER;
ALTER TABLE posts ADD COLUMN cover_crop TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN avatar_crop TEXT NOT NULL DEFAULT '';

-- Optional musician/performer credit for a profile song. Empty keeps the
-- existing single-title layout exactly as before.
ALTER TABLE songs ADD COLUMN artist TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS profile_order (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL,
  item_id  INTEGER NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, item_id)
);

CREATE INDEX IF NOT EXISTS idx_profile_order_user ON profile_order(user_id, position);