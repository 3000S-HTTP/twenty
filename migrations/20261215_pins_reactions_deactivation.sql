-- twenty — additive migration for Pinned Comments, Comment Reactions and a
-- reversible Account Deactivation flag.
--
-- All statements are additive and backward compatible. Existing rows keep their
-- data: old comment likes default to a heart, and every account is active
-- (deactivated_at NULL) until its owner chooses otherwise.
--
-- Apply with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261215_pins_reactions_deactivation.sql

-- Pinned comments: a pin points at an existing comment (never a copy). Deleting
-- the comment or its post removes the pin. At most three per post.
CREATE TABLE IF NOT EXISTS pinned_comments (
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  pinned_by  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, comment_id)
);
CREATE INDEX IF NOT EXISTS idx_pinned_comments_post ON pinned_comments(post_id, created_at);

-- Comment reactions reuse comment_likes; the reaction type is the chosen style.
ALTER TABLE comment_likes ADD COLUMN reaction TEXT NOT NULL DEFAULT 'heart';

-- A reversible "temporarily away" state, separate from permanent deletion.
ALTER TABLE users ADD COLUMN deactivated_at INTEGER;
