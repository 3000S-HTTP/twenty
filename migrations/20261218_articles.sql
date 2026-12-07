-- Long-form article posts.
--
-- An article is a normal post row (same id, likes, comments and reposts) that
-- additionally carries a title and a structured, safe body. Both columns are
-- additive with empty defaults, so every existing note/photo keeps working and
-- old code simply ignores them.
--
-- SQLite has no `ADD COLUMN IF NOT EXISTS`; applying this file twice reports
-- `duplicate column name: article_title` on the second run and changes nothing
-- else. That is the same documented caveat as migration 20261215.

ALTER TABLE posts ADD COLUMN article_title TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN article_body  TEXT NOT NULL DEFAULT '';
