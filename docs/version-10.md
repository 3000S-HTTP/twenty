# Version 10 engineering and verification record

## Scope and audit

The application uses native browser ES modules and a shared stylesheet, with a
Node/SQLite development backend and Pages Functions/D1 in production. Version 10
changes only browser code, styles, release text and versioned asset references.
It adds no production dependency, schema migration or infrastructure change.

The audit covered routing, shared state, realtime fallback, dialogs, controls,
theme tokens, content direction, density, service-worker policy and installation
metadata, plus Home, Create, profiles/favorites, messaging, Friends,
Notifications, Settings, Privacy and hashtag discovery. Existing post types,
account tools, privacy choices, themes and pixel decoration remain available.

Concrete findings addressed:

- Old feed/filter/search responses could replace a newer selection. Notification
  filters could be skipped while another request was pending. A cleared people
  search could bring old results back.
- Each route reused the same mount, so a slow renderer could replace a later
  page. Detached conversation requests could change the global chat layout.
- Conversation polling could overlap; visibility listeners and recording/typing
  resources needed explicit cleanup on navigation.
- Concurrent privacy/category saves could overwrite another toggle. Shared
  refresh requests needed coalescing and account identity checks.
- Dialogs lacked keyboard containment, nested Escape handling, restored focus
  and an inactive background. Several fields lacked associated labels.
- Some secondary text and hover colours failed the measured 4.5:1 text contrast
  threshold. Small touch controls and favorite controls overlaid on covers were
  difficult to use. Long names and small-screen headers needed more space.
- All route modules downloaded eagerly. Hidden/offline polling and unreleased
  Create preview URLs performed unnecessary work.

## Implementation

Shared spacing, headers, readable line heights, wrapping, field semantics,
touch targets, dialog safe areas and reduced-motion rules refine existing
layouts. Light, Persian, Iron and Christmas receive targeted contrast fixes;
destructive hover states use a dedicated foreground token. All eleven themes
retain their identities. Favorite controls move below the cover on touch
devices, with the same edit, cover, ordering and deletion actions.

Route modules now load on demand, and each visit owns its own DOM. Request
generations protect changing selections. Save queues serialize related settings.
Shared refreshes reject results from a previous account. Polling skips hidden
and offline pages and refreshes on return. Profile music, Create previews and
chat recording, media, mention and typing resources are cleaned up on exit.

The version is 10, asset references use marker 48, and History and What's New
have detailed English, Persian and French entries. Earlier releases remain.

## Verification

All write tests use copied backend code and an isolated temporary SQLite
database. Browser tooling is installed only in the temporary test directory,
not in the application or its package manifest.

| Check | Coverage |
| --- | --- |
| JavaScript syntax and diff whitespace | All browser modules; `git diff --check` |
| Isolated backend suites | 13 suites: polls, friendships, upgrades, visibility/pins, comments, account/message features, music/DNA/weather, articles, notification preferences, hashtags, favorites and both cover mechanisms |
| Browser regressions | 164 checks: out-of-order responses, delayed navigation, search coalescing, nested modal focus/Tab/Escape, accessible composer names, nine routes at 320/390/430/768/1440px in en/fa/fr, eleven theme profile layouts, compact density and uncaught errors |
| Automated accessibility | axe WCAG 2 A/AA and 2.1 AA checks across nine signed-in routes; no violations in the audited states |
| Theme measurements | Secondary text on both card surfaces, primary and hover text, and destructive text measured across all eleven palettes; sampled pairs meet 4.5:1 |
| Browser flows and data preservation | 44 checks: publishing, favorite editing, chat scrolling/sending, rapid privacy toggles, multilingual release panels and complete-row comparisons across 19 tables |

Additional isolated browser flows exercise publishing a bilingual note, opening
the favorite editor, message history and sending, rapid privacy saves and the
three-language release panels. Existing local rows are compared by hashes of
their complete values across content, account, relationship, message, attachment,
favorite and poll tables; integrity and foreign-key checks run afterward.

## Data safety and release procedure

Production schema inspection is read-only. No application schema changes were
found between the initial audit and predeployment inspection. Production counts
are recorded for comparison around deployment; counts alone do not prove
content integrity, and normal user activity may change them.

No production migration, reset, deletion or content conversion is part of this
release. Normal user actions retain the existing API writes: settings saves,
read receipts, release-seen markers and explicitly requested content changes.
Cloudflare project, database binding/ID, domains, secrets and ownership stay as
configured. Test accounts and fixtures exist only in the isolated local data.

A fresh production backup/restore exercise is not required for this deploy
because it performs no production database operation. The previously verified
backup is retained; it must not be restored over newer live data as a rollback.
For any future migration or data operation, follow AGENTS.md and create and
restore-test a new complete backup first.

Deploy the committed frontend with the existing Pages command. Verify the alias
and immutable deployment URL, current release/asset references, public API
responses and schema/count comparison using read-only checks.

Rollback: redeploy the previous known-good commit
`11b587fb5a438c945f019de3ee9bac99fda2de60` to the same Pages project, or restore
its existing Pages deployment `6af97224`. Keep D1 and all current user records.
Do not reset Git or restore an old database backup.

## Limits

Browser automation uses Chromium, including mobile touch and viewport emulation.
Physical iPhone Safari, Android installation and operating-system keyboard/safe
area behaviour require device checks. Automated accessibility and selected
contrast pairs are bounded checks, not a complete accessibility certification.
Production authentication and private conversations are not exercised with real
user credentials; those flows are tested locally. Service workers continue to
be unregistered as in Version 9; this release adds no offline or push service.
