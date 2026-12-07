-- Profile favorites.
--
-- A small, optional, ordered list an owner curates across six categories
-- (albums, movies, books, games, artists, quotes). This is purely additive:
-- a brand-new table plus an index, both safe to run twice, that touches no
-- existing row. Visibility (everyone / friends / only_me) is enforced when a
-- profile is read, never trusted from the client. Rows cascade away only when
-- the owning account is deleted.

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
