-- twenty — additive migration: soft-delete for accounts.
--
-- Adds a single nullable marker so an account can be closed without destroying
-- any rows. Closing an account sets deleted_at, blanks the password, and
-- rewrites its username/email to free those values for reuse; every post,
-- comment, like, message and friendship stays exactly where it is and shows
-- the author as "[deleted]".
--
-- Safe to run against a live database: it only adds a nullable column and never
-- drops, renames or rewrites existing rows.
--
-- Run once against production with:
--   npx wrangler d1 execute twenty --remote --file=migrations/20261201_soft_delete_account.sql
--
-- Local development applies the same change automatically in server/db.js.

ALTER TABLE users ADD COLUMN deleted_at INTEGER;
