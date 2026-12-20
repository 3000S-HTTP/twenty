# Version 10.0.0 engineering and verification record

## Scope

Version 10.0.0 adds five complete, production-grade features to .twenty across
the browser client, the Node/SQLite development server, the Cloudflare Pages
Functions/D1 backend and the database:

- Digital ID Cards
- Quote Posts
- Post Location Tags
- Online Status Privacy
- Login Activity and Session Management

Custom Status is not part of Version 10.0.0. It was removed from the release
before shipment: creation, editing and removal, expiry, icons, visibility,
profile indicators, settings and UI, notifications, API endpoints, backend
logic, CSS and translations are all gone. `GET/PUT/DELETE /api/me/status` now
return 404, and `/api/auth/me`, `/api/me` and public profile responses no longer
contain a `status` field.

Existing status data is deliberately left untouched. The `user_statuses` table
predates Version 10 (`migrations/20261212_profile_status_and_post_views.sql`)
and may still contain rows belonging to accounts that used the older feature.
Nothing in this release reads, rewrites, truncates or drops it. No table,
column or row was removed.

The release keeps the existing pixel-art design system, all twelve themes
(including DOOM Dark and DOOM Light modes), Persian/English/French layouts and
all existing accounts, posts, messages, media, settings and relationships. It
does not reintroduce the previously cancelled visual redesign.

## Database and compatibility

The migration in `migrations/20261228_v10_features.sql` is purely additive and
safe to run twice. It only creates new tables and indexes with `IF NOT EXISTS`:

- `post_quotes` — quote relationship, without a foreign key on the original post
  so deleting an original never deletes or alters the quoting post.
- `post_locations` — chosen place label and short detail only, never coordinates
  or EXIF data.
- `user_presence_settings` — independent online/last-active visibility flags.
- `user_id_cards` — stable opaque public identifier and optional tagline.
- `session_meta` — browser/OS/device/location metadata keyed by the existing
  session token with `ON DELETE CASCADE`.

No existing table, column, row, account, post, message, attachment, setting or
credential is changed, rewritten, deleted or truncated. Both `schema.sql` and
`server/db.js` mirror the same additive definitions alongside the migration.
Existing rows receive safe defaults and an absent `user_presence_settings` row
means both presence switches are enabled.

The five additive tables were already created in the production D1 database
during the initial Version 10 rollout. Removing Custom Status needs no schema
change, so this follow-up introduced no new migration and no remote migration
was run for it. Only the static frontend assets, the Pages Function bundle and
documentation changed. The Node server bootstraps the additive tables
automatically.

## Feature and security summary

- **Digital ID Card:** `GET /api/me/id-card`, `PATCH /api/me/id-card` and
  `GET /api/users/:username/id-card` return only public profile fields, a stable
  opaque `tw_…` public identifier, optional tagline and `.twenty` branding. No
  internal database IDs, email addresses or private data are exposed, and the
  card follows profile visibility rules. Taglines are sanitised and bounded to
  80 characters; clients cannot overwrite the public identifier. The client
  previews the card, copies/shares the profile link and exports a 1400×850
  theme-aware PNG.
- **Quote Posts:** `quotedPostId` is accepted by post create/update in JSON and
  multipart/urlencoded bodies. The server validates the original is live, its
  author is available and no block/mute exists in either direction; video posts
  do not offer the quote action in the composer. Quote-only posts are allowed,
  self-quotes are rejected on update, and clearing a quote on a quote-only post
  is refused. Deleted, removed or restricted originals render an unavailable
  placeholder while the quote stays intact. Quote presentation is intentionally
  minimal: a small quote icon marks the quote card, grid tile and quote action
  without visible "Quoting"/"Quoted post" labels, while attribution, previews
  and interactions stay unchanged.
- **Post Location Tags:** `location` is validated server-side from a label and
  optional detail; raw coordinates are rejected and extra fields are ignored.
  Search uses the free, keyless Open-Meteo geocoding endpoint through the
  authenticated `GET /api/locations/search` endpoint, with a manual entry
  fallback. No GPS API, background tracking or EXIF reading exists in the
  client, and only the selected label/detail is stored and returned.
- **Online Status Privacy:** independent `showOnline` and `showLastActive`
  switches in Settings, persisted via `GET/PUT/PATCH /api/me/presence` and
  accepted by `/api/me/privacy`. The server computes presence once and returns
  `online: null` or `lastActiveAt: null` when hidden across profiles,
  conversation lists, chat headers and realtime payloads. Blocks, mutes,
  deleted and deactivated accounts never expose hidden presence.
- **Login Activity and Sessions:** `GET /api/me/sessions` lists active and
  expired sessions with parsed browser/OS/device labels, coarse location when
  safely provided by Cloudflare, login time, last activity, expiry and
  active/expired status. Public session IDs are one-way hashes; tokens, raw
  user agents and IP addresses are never returned. Revoking one session,
  all other sessions or the alias route deletes the server session immediately;
  the current session cannot be revoked through the manager. A new sign-in
  from an unfamiliar browser/OS on an unrecognised device, when the account has
  prior sessions, creates an in-app `login_alert` notification.

## Release metadata and cleanup

`APP_VERSION` is `10.0.0`, `package.json` is `10.0.0`, and the History entry is
dated `2026-12-20`. What's New and Version History contain dedicated English,
Persian and French copy describing exactly the five features. The stale
duplicate Version 10 "shipped improvements" translation block was removed from
`public/js/i18n.js`, leaving 29 Version 10 keys in each language with complete
key and placeholder parity (1950 keys per locale).

`public/index.html` moves the `app.css` and `app.js` cache markers to `51`.

The shared `locationField()` helper keeps its `{ node, getValue, setValue }`
contract. Its callers in `public/js/views/create.js`, `public/js/article.js`
and `public/js/postcard.js` now append `.node`, fixing the real bug where the
picker rendered `[object Object]`.

## Verification

| Check | Coverage |
| --- | --- |
| API suite (Node target) | `node scripts/test-v10-api.mjs` — PASS, 104 checks: isolated migration idempotence and row preservation, removed status endpoints/profile fields, presence privacy, ID card, quote posts, location tags, login alert/session revocation, existing profile/privacy regression checks |
| API suite (Cloudflare target) | `TEST_TARGET=cf node scripts/test-v10-api.mjs` — PASS, 104 checks against the real `functions/api/[[path]].js` handler with an isolated `node:sqlite` D1 adapter initialised from `schema.sql` |
| Migration safety | Applied twice to an isolated minimal pre-Version-10 database; all five tables created, existing users/posts/sessions rows unchanged, `PRAGMA foreign_key_check` clean |
| Static checks | `node --check` on all modified JavaScript modules, i18n key/placeholder parity for en/fa/fr, CSS brace balance, `git diff --check`, reference scan for residual status code/UI/CSS/i18n and residual `.quote-label` / quote action label markup |

All automated tests ran against isolated temporary databases and copied backend
code; no production database or remote Cloudflare resource was contacted.

Manual browser verification was performed in Chrome against an isolated local
Node server (`http://localhost:3000`) with fresh test accounts, at desktop
1280×900 and headless mobile emulation 390×844, in English and Persian/RTL:

- **Digital ID Card:** tagline save/reload, Copy profile link toast, Download PNG
  toast, public profile fields/branding and absence of private fields, desktop
  and mobile layouts.
- **Quote Posts:** quote action attaches the original card with attribution and
  link; creating a quote works; editing the original location and deleting the
  original leaves the quote showing "Original post unavailable" with "Open
  post"; mobile composer layout fits. The icon-only presentation was also
  verified in detail, feed, profile grid, composer and edit views: a small
  `.quote-mark` / `.grid-quote-mark` icon replaces visible Quoting/Quoted post
  labels, the quote action is icon-only, the note label is hidden on quote-only
  posts, and quote card navigation, composer removal and edit remove/keep
  interactions stay intact with no console errors or horizontal overflow. Icon
  contrast was checked in all twelve themes (including DOOM dark and light) and
  in Persian RTL at desktop and mobile sizes.
- **Location Tags:** manual label/detail preview and post chip, edit dialog
  replace/remove, live Open-Meteo search for "Tehran" returned four results and
  selecting one renders the preview, raw coordinates rejected with "Enter a
  place name, not raw coordinates.", no `[object Object]` in the picker,
  mobile layout fits.
- **Presence Privacy:** Show online status switched off while Show last active
  stayed on, persisted after reload and verified through `/api/me/presence`;
  another user received `presence.online: null` with `lastActiveAt` still a
  timestamp and no `status` field; profile rendered "Active just now" with a
  presence dot and no status UI.
- **Login Activity and Sessions:** second login appeared as another Chrome
  session; individual revoke invalidated the revoked cookie (`user: null`);
  "Sign out all other sessions" ended two extra sessions while the current
  session stayed active; confirmation dialogs and mobile layout checked.
- **Themes and layout:** all twelve themes selected through Settings with
  distinct computed colours and zero horizontal overflow, DOOM dark/light switch
  persisted across reload, no console errors (only verbose password-field DOM
  notices on Settings).
- **Persian RTL and mobile:** `lang=fa`, `dir=rtl`, translated settings,
  sessions and dialogs, zero horizontal overflow; What's New and Version History
  show the five features in Persian; mobile What's New dialog fits.

## Deployment and rollback

The production site is the Cloudflare Pages project `twenty-20` (`main`
branch). Release 10.0.0 (the five features, Custom Status removal and icon-only
quote presentation) was deployed as a static frontend and Pages Function update;
no D1 migration, schema change, binding change or secret change was part of it.
Production data was not modified.

Deployment: `npx wrangler pages deploy public --project-name twenty-20 --branch
main --commit-dirty=true` → `https://9b75b773.twenty-20.pages.dev` (production
alias `https://twenty-20.pages.dev`).

Production checks on both the deployment URL and the production alias:

- `/` and `/api/health` returned 200; the page references `app.css?v=51` and
  `app.js?v=51`.
- Anonymous `GET` and `PUT /api/me/status` returned 404; `/api/auth/me` returned
  200 without a `status` field.
- `GET /api/users/Saber` returned 200 with no `status` field; the protected
  `/api/me/id-card`, `/api/me/presence`, `/api/me/sessions` and
  `/api/locations/search` endpoints returned 401 without a session.
- Deployed bundles were inspected: `i18n.js` has the 29 Version 10 keys in each
  of en/fa/fr, with no stale duplicate keys or Custom Status strings;
  `whats-new.js` and `release-history.js` each define five Version 10 sections;
  `app.css`, `doom.css` and the client modules contain no Custom Status code.
- The deployed quote UI was inspected: `app.css?v=51` contains `.quote-mark`,
  `.grid-quote-mark` and the Christmas contrast override with no `.quote-label` or
  `.quote-action-label` rules; `postcard.js` and `v10-ui.js` render the icon-only
  action and quote mark without visible Quoting/Quoted post text.

Read-only D1 aggregates before and after deployment and verification were
identical (`changed_db: false` on every query): users 17, posts 70, messages 52,
conversations 5, `user_statuses` 1 row, `post_quotes` 0, `post_locations` 1,
`user_presence_settings` 3, `user_id_cards` 5, `session_meta` 0, and unchanged
maximum IDs (post 107, message 74, user 26). No migration was run remotely.

Rollback for the frontend is a redeploy of the previous known-good build. The
additive Version 10 tables and the older `user_statuses` table should be left
in place; never restore an old backup over newer production data.

## Limits

- Browser checks ran on real Chrome desktop and headless mobile emulation, not
  physical devices or Safari/Firefox engines.
- Production verification used public/read-only checks to avoid writing to live
  data; authenticated write flows (creating quotes or location tags, saving
  taglines/presence settings, revoking live sessions) were verified in the
  isolated API suites and local browser tests, not against production.
- Reverse-geocoded session locations rely on Cloudflare's coarse `cf` metadata
  and are omitted when unavailable rather than estimated from untrusted headers.
- Location search depends on the external Open-Meteo geocoding service;
  failures fall back to manual entry.
- PNG export requires browser canvas support; share uses the Web Share API when
  available and otherwise copies the profile link.
