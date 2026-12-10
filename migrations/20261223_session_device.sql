-- 20261223 — multi-account switcher: group a browser's sessions under one
-- per-device id.
--
-- Purely additive and backward-compatible. One column is added with a default
-- of '', so every existing session keeps working exactly as before; it simply
-- has no device id and is therefore not listed in the switcher until that
-- browser signs in again. No token, user id, timestamp or expiry is changed,
-- and no session is deleted.
--
-- The device id is an opaque random value kept in an HttpOnly cookie. On its
-- own it authorises nothing: switching accounts still requires a live,
-- unexpired session that belongs to the same device id.
--
-- Nothing here changes how a user, post, message or attachment is stored.

ALTER TABLE sessions ADD COLUMN device_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_sessions_device ON sessions(device_id);