-- Check PRAGMA table_info(users) before applying. If recovery_hash exists,
-- skip the ALTER and apply only the cleanup (also safe on a fresh schema).
ALTER TABLE users ADD COLUMN recovery_hash TEXT;
UPDATE users SET reset_token = NULL, reset_expires = NULL
WHERE reset_token IS NOT NULL OR reset_expires IS NOT NULL;
