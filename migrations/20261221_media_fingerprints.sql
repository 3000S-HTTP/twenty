-- 20261221 — optional media fingerprints for duplicate-media reuse, plus the
-- lookup indexes the media-health and storage tools rely on.
--
-- Purely additive and backward-compatible. Two nullable-with-default columns
-- are added; every existing row keeps its data and receives the default '',
-- which means "no fingerprint known". Legacy media is therefore never reported
-- as a duplicate and never needs a backfill. Safe to run more than once.
--
-- Nothing here changes how a file is stored, served or deleted: a fingerprint
-- is only ever used to *offer* an existing copy again. Deletion still runs
-- through the existing reference check, so a reused file survives until every
-- post, message or saved record that points at it is gone.

ALTER TABLE post_media ADD COLUMN fingerprint TEXT NOT NULL DEFAULT '';
ALTER TABLE message_attachments ADD COLUMN fingerprint TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_post_media_fingerprint ON post_media(fingerprint);
CREATE INDEX IF NOT EXISTS idx_message_attachments_fingerprint ON message_attachments(fingerprint);
