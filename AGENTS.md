# AGENTS.md — twenty engineering rules

This file records permanent, non-negotiable rules for every future coding-agent
session working on **twenty**. They apply to all tasks, even when a prompt does
not repeat them.

## 1. Existing user data is sacred

No update, feature, redesign, fix, refactor, optimization, deployment, migration
or infrastructure change may damage, delete, corrupt, overwrite, reset or expose
existing user data. Protecting accounts, conversations, messages, attachments
and the database is more important than shipping any feature.

This covers, at minimum: user accounts and credentials, sessions, profiles and
preferences, conversations and participants, individual messages and their exact
content, voice/video/image/file attachments, timestamps, identifiers, ordering,
delivery state, read receipts, reactions, replies, pins, posts, comments,
reposts, friendships, mutes, notification preferences, and every existing
database relationship.

**Never assume existing data is disposable or safe to replace.** There is no
demo data in production.

## 2. Forbidden operations

Unless the user explicitly requests a specific data operation, never run against
production:

- `DROP TABLE` / `DROP DATABASE` / `TRUNCATE TABLE`
- `DELETE` that removes existing user data
- database reset or recreation, re-seeding over real records
- overwriting records during a migration
- changing primary keys or existing user/message identifiers
- removing or rebuilding relationships, conversations or history
- recreating accounts or invalidating existing credentials/sessions
- force-pushing Git history or overwriting unrelated work
- deploy scripts/hooks that reset, clear or replace production data

Do not use destructive commands just to make a migration, deploy or test easier.

## 3. Migrations

Before any schema change:

1. Inspect the full existing schema.
2. Identify every table/relationship affected.
3. Prefer implementing the feature without a schema change.
4. Otherwise use **additive, backward-compatible** migrations only
   (`ALTER TABLE ... ADD COLUMN` with defaults, `CREATE TABLE IF NOT EXISTS`,
   `CREATE INDEX IF NOT EXISTS`).
5. Preserve every existing row and column value; never change stored meaning or
   format.
6. Make migrations safe to run twice.
7. Ensure old and new application versions can both work with the migrated
   schema during a rolling deploy.

Never modify or drop an existing column, table, relationship or constraint
without proving it is necessary, compatible and safe. If a feature cannot be
done safely, **stop and report** instead of inventing a risky workaround.

The live database is the Cloudflare D1 database `twenty`
(`database_id = 94655c43-84de-436b-b5bc-a785d71a3343`). Local development uses
`server/db.js`, which mirrors migrations with the same additive checks.

## 4. Backups and recovery

Before any production migration or data-affecting operation:

- Create a fresh, complete backup of the production database and keep prior
  backups (never overwrite them).
- Verify the backup exists, is readable and is complete.
- Test restoration against an isolated, non-production database.

A backup is not valid just because an export command exited successfully. If a
valid backup cannot be created or verified, do not perform the risky operation.

## 5. Pre-update safety checks

Before implementing: inspect the Git working tree and preserve unrelated
uncommitted changes; inspect the production schema; identify affected data
structures; review auth/messaging code; look for destructive scripts or deploy
hooks; and provide a safe test environment that cannot reach production data.
Re-check even "frontend-only" changes for API calls, jobs or handlers that could
touch existing records.

## 6. Testing without endangering real data

Run migrations and data functionality against an isolated test database first.
Never run destructive tests against real accounts or conversations. Compare the
database before/after and confirm record counts, identifiers, ordering,
timestamps, attachments, foreign keys and authentication are all intact. A
successful build or deploy does **not** prove data is safe.

## 7. Deployment and rollback

Verify the deployed code is compatible with the current production schema; keep
migrations separate from frontend deploys; avoid bundling unrelated
infrastructure changes; preserve Cloudflare bindings, secrets and configuration
unless a change is strictly necessary; never point a test at production. Every
deploy needs a practical rollback that does **not** require deleting or reverting
valid user data. Never restore an old backup over newer production data as an
automatic rollback.

## 8. Existing-user compatibility

Existing users must not need to re-register or lose profiles/settings.
Existing conversations must not be recreated; existing messages and attachments
must stay readable and functional; existing features keep working. New columns
get safe defaults for existing rows without rewriting their data.

## 9. Reporting

After every implementation/deploy, report: affected data structures; migrations
introduced; any records modified/deleted; backup and recovery checks; integrity
tests; authentication, conversation and message verification; deploy result; and
remaining risks. Never claim integrity was verified unless the checks were
actually run.

## Working conventions for this repo

- Local dev backend: `server/` (`node:http` + `node:sqlite`). Production:
  `functions/` (Cloudflare Pages Functions + D1). Both expose the same JSON API.
- Shared, runtime-agnostic helpers live in `functions/_lib/` (the leading
  underscore keeps them out of the Pages router).
- Deploy: `npx --yes wrangler@latest pages deploy public --project-name twenty-20 --branch main --commit-dirty=true`.
- Apply a migration: `npx wrangler d1 execute twenty --remote --file=migrations/<file>.sql`.
- Never commit `.wrangler`, `.build-worker`, `twenty-pages.zip`, or secrets.
