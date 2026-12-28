# .twenty

**English** · [فارسی](./README.fa.md)

**.twenty** (the `twenty` repository) is a tiny, cozy **pixel-art photo community** —
share photos, carousels, clips, music and notes, leave comments, and send little
messages. It is deliberately calm: no algorithm, no stories, no ads and no clutter.
Just a clean feed, profiles, conversations and a pixel world you can make your own.

The whole app is **one front end** running against **two interchangeable backends**:

| Environment | Runtime | Database | Media storage | Realtime |
| --- | --- | --- | --- | --- |
| Local dev | Node (`node:http`) | `node:sqlite` (SQLite on disk) | local `data/uploads/` | Server-Sent Events |
| Cloudflare Pages | Pages Functions (Workers) | D1 | D1 (`uploads` tables) | polling every 5 s with `since` cursors |

Both backends expose the same JSON API, serve media from the same `/img/<key>`
URLs, and share the same runtime-agnostic modules in `shared/`. Passwords are
hashed with scrypt on Node and PBKDF2-SHA256 on Workers. The Cloudflare backend
needs **D1 only — no R2**, so it runs on the Workers Free plan without a credit card.

---

## Features

### Accounts & profiles

- **Accounts** — sign up with username, email and password; log in/out; change
  password; password reset; change username without losing anything.
- **Multi-account switching** — several accounts can stay signed in on one
  device; switching reloads the app so no in-memory state leaks between accounts.
- **Profiles** — avatar, display name, bio, pronouns, one link, friend count,
  pinned posts, a custom grid order, and a 60-item favorites shelf with
  categories, covers, ordering and per-item visibility.
- **Profile song** — one track (with optional cover art) on your profile, played
  from a pixel vinyl card. Adding another replaces it.
- **Digital ID card** — an opaque public `tw_…` identifier and a short tagline.
- **Account control** — deactivate (kept and reactivatable), or permanently
  delete your account and its content; download a ZIP export of your own data.

### Posts & sharing

- **Post types** — photo posts and **carousels of up to 20 photos** (with cover,
  per-slide crop, reorder and spoiler marks), short **text notes**, **Music
  posts**, long-form **articles**, **polls** (2–10 options, close when you want),
  **quote posts**, and **creator Video Posts** (MP4/MOV H.264/AAC or WEBM
  VP8/VP9, up to 15 MB, silent-start player with custom controls).
- **Rich posts** — caption, a 30–45 s music clip on an image post, story / place /
  memory context lines, optional **location tag**, **Pixel Weather** mood,
  spoiler labels, collaborators (invited, accept or decline), hashtags and
  mentions. Link previews can be turned off per post.
- **Interactions** — likes (with a selectable reaction icon), comments with
  replies, likes, reactions and up to three pinned comments, per-post comment
  toggle, reposts (with an optional note), saved posts, view counts and post
  insights. Edit captions, replace photos, delete, pin posts.
- **Post DNA** — a compact, expandable per-post metadata panel (public metadata
  only; its serial is a non-reversible server-side hash, never the database id).

### Feed, discovery & Station

- **Feed modes** — Latest (chronological), Friends, Media, Text, Tagged and a
  no-reposts view. Feed preferences, hidden posts, and temporary or permanent
  **mutes** (a mute hides someone's posts from your feed; it is not a block).
- **Discovery** — hashtag pages with trending tags, followed tags, mention and
  search endpoints, and a saved-items list.
- **Station** — a synchronized, looping "broadcast" of the creator's own video
  posts, uploaded Station videos (up to 25 MB each, 100 MB library) and audio
  tracks (MP3/M4A/OGG/WAV/WEBM/AAC, up to 5 MB each). It is not a live stream:
  every viewer computes the same programme position from the creator's
  `startedAt`, server time and item durations. Media streams progressively from
  `/img/` through native Range requests; large uploads use resumable 1 MiB
  parts (and optional in-browser WebM compression before upload). It appears on
  the creator's profile and as a Home feed section, for signed-in users.
- **Window of the Day** — once a day, at a random time between 10:00 and 22:00
  Asia/Tehran (the same moment for everyone), the window opens. Regular accounts can
  share **up to five photos per window**; the creator has no limit. Deleted and
  removed photos still count. Photos show as the lit
  windows of a pixel-art building; sharing more than two hours after opening
  earns a "late" badge. Owners can delete their photo; anyone can report it or
  mute its author. Photos are re-encoded in the browser (dropping EXIF/GPS) and
  stripped again on the server.
- **Roll of 20** — one active roll per account, holding twenty frames. While
  collecting, the page shows **only the frame counter**; frames are private and
  the server refuses to serve them to anyone, including the owner. The twentieth
  frame triggers a short darkroom development (static under reduced motion) and
  a push notification, then reveals a **negative strip** of all twenty frames
  that only the owner can see. The owner may preview and remove frames, then
  **publish** the roll as one film-strip carousel post, or **discard** the
  unfinished roll (which deletes its frames and bytes).

### Music, media & the floating player

- **One global player** — a slim dock lives under the top header on every
  screen. Music cards, image-post clip chips and the profile song are controls
  for it: play/pause, mini disc, title, time, source, next, close, queue with
  repeat-one, jump to the source post or profile, and Media Session integration.
  Playback pauses when the source is deleted, removed or you log out or switch
  accounts. Only one thing plays at a time (music, Station, videos, voice notes).
- **Music posts & clips** — upload a song (up to 5 MB with cover art) or attach
  a 30–45 s clip cut in the browser from a chosen file or your profile song.
- **Client-side image preparation** — photos are resized to at most 1280 px and
  re-encoded as JPEG in the browser (Window and Roll frames are capped at
  1.8 MB; animated GIFs are preserved where supported).

### Messages

- **Direct messages** — one-to-one conversations with text, replies, edits,
  deletes, bulk delete, forwarding (keeping the original author's name),
  message reactions, pinned messages (up to five per chat), typing indicators,
  read receipts (optional), per-chat mute, search, a media gallery, a private
  **Saved Messages** self-chat, and a read-only archive when the other person
  deletes their account.
- **Attachments** — photos, videos, audio, documents, voice messages and video
  notes, all capped at **15 MB** (verified again on the server). Oversized
  photos, video or audio can be compressed in the browser first.
- **Live updates** — real SSE on Node; transparent 5-second `since` polling on
  Cloudflare Pages.

### Friends, notifications & Web Push

- **Friends** — send, accept, decline, cancel and remove friendships; browse
  friend lists and counts; dedicated Friends page with people search.
- **Notifications** — a bell with unread badge, tabs for All / Unread /
  Mentions / Interactions, mark read or unread, delete, per-category settings
  and a history that is kept even when a category is switched off.
- **Web Push (VAPID + RFC 8291 `aes128gcm`)** — opt in per device from Settings
  (the app never asks on its own). Each delivery contacts up to eight newest
  subscriptions per account and automatically prunes endpoints the push service
  reports gone (404/410). Per-type controls for messages, comments/replies,
  friend requests, Window of the Day and developed rolls, plus a preview-text
  toggle (off by default). Includes a test notification. On iPhone (iOS 16.4+)
  the app must be added to the Home Screen first. The service worker is
  **push-only** — no caching and no fetch handler, so it can never serve stale
  code.

### Privacy, safety & creator tools

- **Privacy Checkup** — a read-only overview of every privacy control, with
  links to the real settings: read receipts, typing indicators, mention
  notifications, link previews, muted accounts, post audience notes.
- **Safety** — report posts, comments, messages, Window photos and users; follow
  your report's status; creator moderation queue with warnings, content removal,
  restrictions and suspensions; appeals. Temporarily deactivated and suspended
  accounts get dedicated screens; nothing is deleted by a deactivation.
- **Sessions & login activity** — see active sessions with device labels and
  coarse location, revoke one session or sign out all other devices.
- **Creator dashboard** — for the account with `is_creator`: totals over time,
  audience insights, top posts and contributors, moderation queue and appeal
  decisions, content management, announcements (pinned/archived) and Station
  controls.
- **Data & storage** — a storage breakdown page, ZIP export of your own data
  (never secrets or other people's private data), and full account deletion.
- **Version history** — What's New and a release history from the first build
  to the current version.

### Design & languages

- **Twelve themes** — Light, Dark, Monochrome, Monochrome Dark, Cherry, Chrome
  Silver, Christmas, Persian Vintage, '94-'98, Pride White, Pride Black and DOOM
  (with its own dark/light switch). Theme and density (Comfortable / Compact)
  are applied before first paint.
- **Three languages** — English, فارسی (full right-to-left layout) and Français.
  Locale files are loaded on demand, so a visitor downloads only their language.
- **Typography** — body text in Inter, headings in Pixelify Sans, the wordmark
  in Silkscreen and Persian in Vazirmatn, all self-hosted under `public/fonts/`.
- **Accessible & phone-first** — reduced-motion support, keyboard-focusable
  controls, pixel SVG icon set, and layouts checked from 390 px phones up to
  desktop across all themes and RTL.

---

## Quick start (local, zero dependencies)

Requires **Node.js 22.5 or newer** (`node:sqlite`; developed and tested on
Node 26, Node 24+ recommended).

```bash
git clone https://github.com/3000S-HTTP/twenty.git
cd twenty
npm start          # or: node server/index.js
```

Then open <http://localhost:3000>. Nothing to install — the server uses only
Node built-ins. Data lives in `data/` (`data/pixelgram.db`, `data/uploads/`);
delete that folder while the server is stopped for a clean slate.

```bash
PORT=8080 npm start   # another port
npm run dev           # auto-restart on file changes (node --watch)
```

### Built-in accounts

On first run the database is seeded once (guarded by a `meta` table, so user
edits are never overwritten):

| Username | Password | Notes |
| --- | --- | --- |
| `Saber` | Local: configured or generated once. D1: disabled until setup. | Creator account with the creator badge and creator tools |
| `mira`, `pete`, `luna`, `kian`, `sol` | *(random)* | Read-only demo profiles with seeded posts |

Set `TWENTY_CREATOR_PASSWORD` privately before first starting Node. Otherwise
Node prints a random password once, when it creates Saber. Keep that terminal
private. Existing accounts retain their credentials. If an older installation
still uses the former public password, change it immediately in Settings.

**Account recovery:** save the code shown after registration. Existing users
can create one in Settings with their current password. A new code immediately
replaces the previous one. Use “Forgot your password?” with the username or
email, code and new password. This signs the account out everywhere. Save the
replacement code before signing in again. Only the SHA-256 digest of the
normalized code is stored. No email service is required.

**First D1 creator login / owner-assisted recovery:** after verifying account
ownership, run `node scripts/recovery-code.mjs Saber` privately (substitute the
exact username for another account). The tool is offline. Paste only the printed
`UPDATE` into the intended D1 console and verify one updated row. Deliver the
code privately to the verified owner for the reset flow above. Do not log or
commit the output. The SQL alone changes neither the password nor the sessions.

### Local environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default `3000`) |
| `TWENTY_CREATOR_PASSWORD` | Password for the seeded creator account on first run |
| `PUBLIC_ORIGIN` | Public origin used by the local daily Window tick (default `http://localhost:<PORT>`) |
| `WINDOW_TICK=off` | Disables the local background Window tick (API requests still tick lazily) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push credentials; `VAPID_PRIVATE_KEY` is a JSON JWK. Without them the app works normally and push reports "not configured" |

The local server reads these from the process environment (it does not load a
`.env` file). Web Push also needs a secure context — `http://localhost` or HTTPS.

---

## Front-end builds

The browser source lives as plain ES modules in `public/js/` and stylesheets in
`public/css/`. Production loads **hashed, minified, code-split bundles** from
`public/assets/app/`, referenced by `public/index.html` (`app-*.js`,
`app-*.css`, plus lazy view and locale chunks). Those bundles are committed, so
running or deploying the app needs no build step.

After editing anything under `public/js/` or `public/css/`, rebuild them:

```bash
node scripts/build-client.mjs
```

The script bundles `public/js/app.js` with esbuild (ESM, minified, per-view and
per-locale chunks, content-hashed filenames), concatenates and minifies
`app.css`, `digits.css` and `doom.css` into one CSS bundle, and rewrites the
marked build blocks in `public/index.html`. esbuild is not a project
dependency: the script uses `ESBUILD_BIN` if set, then a local install, then the
esbuild copy already cached in the npx cache (for example by wrangler).

---

## Cloudflare Pages deployment

The project is laid out for Pages: `public/` is the static output and
`functions/` holds the API and media Functions. You need a Cloudflare account,
`wrangler` (run through `npx wrangler ...`), and Node 18+ for wrangler.

### One-command installer

`install-pages.ps1` (or double-click `install-pages.bat`) sets everything up on
the Workers **Free** plan:

1. checks Node.js and signs you in with Wrangler,
2. creates or reuses the D1 database,
3. applies `schema.sql` and seeds only a newly created database,
4. creates or reuses the Pages project,
5. writes the D1 binding into `wrangler.toml`,
6. deploys and prints `https://<project>.pages.dev`.

```powershell
powershell -ExecutionPolicy Bypass -File .\install-pages.ps1 -ProjectName my-twenty -DbName my-twenty
```

Choose your own unique project and database names for a new installation.
For an existing D1, follow **Upgrading an existing deployment** first. The
installer requires `-SkipSchema` and checks for the auth columns before deploy.

| Option | Default | Meaning |
| --- | --- | --- |
| `-ProjectName` | `twenty` | Pages project / `*.pages.dev` name |
| `-DbName` | `twenty` | D1 database name |
| `-Branch` | `main` | Production branch |
| `-SkipSchema` | off | Do not run `schema.sql` (existing database) |
| `-SkipDeploy` | off | Set everything up without deploying |
| `-DryRun` | off | Print the plan and change nothing |

### Manual setup

```bash
# 1. Create the D1 (SQLite) database and copy the printed database_id.
npx wrangler d1 create twenty

# 2. Paste database_id into wrangler.toml (binding "DB"). The repository copy
#    already points at the existing production database — replace it for your own.

# 3. Create the complete current schema and seed data for a fresh database.
npx wrangler d1 execute twenty --remote --file=schema.sql

# 4. Deploy the Pages project and its Functions.
npx --yes wrangler@latest pages deploy public --project-name twenty-20 --branch main --commit-dirty=true
```

`wrangler.toml` declares `pages_build_output_dir = "public"` and a single binding
(`DB` → D1). Uploaded media is stored in D1's `uploads` tables (small images) and
chunked media tables, so there is no R2 bucket. Seed avatars and photos live in
`public/seed/` as static assets.

To connect a Git repository instead, create a Pages project from the repo with
an empty build command, build output directory `public`, and D1 binding `DB`.

### Web Push secrets (Cloudflare)

Web Push is optional. Configure the same three values on the Pages project as
secrets; the public key is also sent to subscribed browsers, and the private key
stays server-side as a JSON JWK:

```bash
npx wrangler pages secret put VAPID_PUBLIC_KEY   --project-name twenty-20
npx wrangler pages secret put VAPID_PRIVATE_KEY  --project-name twenty-20
npx wrangler pages secret put VAPID_SUBJECT      --project-name twenty-20
```

Pages Functions have no cron trigger. The Window of the Day push fan-out is
therefore drained lazily in bounded batches on API requests. If you want those
pushes to go out even when nobody has the app open, deploy the optional
standalone cron Worker in `worker/window-cron.js` separately (outside the Pages
folder) with a cron trigger, the same D1 binding and the same VAPID secrets.

### Upgrading an existing deployment

Schema changes live in `migrations/`. To upgrade an existing database:

1. **Back up D1 first** (for example `wrangler d1 export twenty --remote --output=…`)
   and verify completeness and restoration on an isolated database.
2. Apply any migrations added since your deployed release, in filename order:

   ```bash
   npx wrangler d1 execute twenty --remote --file=migrations/<file>.sql
   ```

3. Deploy the new front end and Functions.

Use `schema.sql` only for fresh installs. For an existing deployment check
`PRAGMA table_info(users);` first. Apply `20270107_recovery_code.sql` only if
`recovery_hash` is absent; otherwise run only its `UPDATE` to clear legacy reset
tokens and expiries. Then apply `20270108_auth_rate_limits.sql` before deploying.
Never repeat the `ALTER TABLE` or run it on a fresh schema. Existing users
without a code should generate one while signed in. The [PowerShell upgrade guide](docs/auth-upgrade.fa.md)
includes an isolated restore check and the conditional migration commands.

### Preview locally on the Workers runtime

```bash
npx wrangler d1 execute twenty --local --file=schema.sql
npx wrangler pages dev
```

---

## Testing

The suites in `scripts/` use isolated fixtures and leave the local `data/`
directory and cloud resources untouched:

```bash
# Web Push crypto and VAPID unit tests
node scripts/test-webpush.mjs

# Account recovery, session cookies, limits and grouped Home reposts on both backends
node scripts/test-auth.mjs
node scripts/test-home-reposts.mjs

# Full API suite against the local Node backend
node scripts/test-v10-api.mjs

# The same suite against the real Cloudflare Pages Functions handler
# (local SQLite D1 adapter; no wrangler or cloud database)
TEST_TARGET=cf node scripts/test-v10-api.mjs
```

On PowerShell set the variable first:

```powershell
$env:TEST_TARGET = 'cf'; node scripts/test-v10-api.mjs; Remove-Item Env:TEST_TARGET
```

The API tests use disposable SQLite databases and locally copied server files.
`test-v10-api.mjs` starts at 09:00 Tehran by default. Set `TEST_TEHRAN_MINUTE`
to `0` or `1350` to repeat at midnight or 22:30 with the same client/server clock.
Coverage includes migration reruns with the recovery column guard, fresh
`schema.sql` installations, authentication and permissions, posts/carousels, comments,
messages and attachments, Window of the Day, Roll of 20 (private collecting
counter, owner-only review, hidden frames, frame removal, publish, discard,
storage accounting, push opt-out and dead endpoints), Station, Web Push
preferences, exports and Creator moderation.

---

## Project structure

```
twenty/
├─ server/                  # local Node backend (zero npm dependencies)
│  ├─ index.js              # HTTP server: static files, /img/*, SPA fallback
│  ├─ api.js                # all JSON routes + auth, privacy, upload logic
│  ├─ db.js                 # SQLite schema mirror (WAL) + one-time seed
│  ├─ seed.js / seed-data.js
│  ├─ util.js               # scrypt, multipart parser, image sniffing, validation
│  └─ sse.js                # Server-Sent Events hub
├─ functions/               # Cloudflare Pages Functions (Workers runtime)
│  ├─ api/[[path]].js       # same API on D1 + PBKDF2
│  └─ img/[[path]].js       # media bytes from D1, Range support, privacy gates
├─ shared/                  # runtime-agnostic helpers used by both backends
│  ├─ v10.js                # ID cards, presence, sessions, constants
│  ├─ window.js roll.js     # Window of the Day / Roll of 20 rules and constants
│  ├─ station.js video.js   # Station timing/limits, byte-level video validation
│  ├─ webpush.js            # VAPID, RFC 8291 aes128gcm encryption, push copy
│  ├─ postdna.js hashtags.js imagestrip.js export.js moderation.js
├─ worker/window-cron.js    # optional standalone cron Worker for Window pushes
├─ migrations/              # additive, idempotent D1 migrations (in order)
├─ public/
│  ├─ index.html            # shell; loads hashed bundles from assets/app/
│  ├─ assets/app/           # built content-hashed JS/CSS bundles (committed)
│  ├─ js/
│  │  ├─ app.js             # shell, hash router, navigation, auth bootstrap
│  │  ├─ api.js store.js realtime.js ui.js components.js postcard.js
│  │  ├─ player.js track.js music.js station.js push.js ...
│  │  ├─ i18n.js i18n/{en,fa,fr}.js
│  │  └─ views/             # feed, create, messages, profile, post, settings,
│  │                        # privacy, friends, hashtag, notifications, creator,
│  │                        # window, roll, auth, post, ...
│  ├─ css/                  # app.css, digits.css, doom.css (12 themes + RTL)
│  ├─ fonts/ icons/ seed/   # self-hosted fonts, app icons, built-in seed art
│  ├─ sw.js                 # push-only service worker (no fetch/caching)
│  ├─ manifest.webmanifest  # installable PWA metadata
│  └─ _headers _routes.json # security/caching headers, Functions routes
├─ scripts/                 # build-client.mjs, test-v10-api.mjs, test-webpush.mjs
├─ docs/                    # version-10.md, doom-theme.md
├─ schema.sql               # complete current D1 schema + seed for fresh installs
├─ wrangler.toml            # Pages config + D1 binding
├─ install-pages.ps1/.bat   # one-command Cloudflare installer
└─ package.json
```

---

## API overview

All API routes return JSON. Auth uses an **HttpOnly session cookie**; protected
routes answer `401` when signed out and ownership violations answer `403`.

| Area | Selected routes |
| --- | --- |
| Auth & accounts | `POST /api/auth/signup`, `login`, `logout`, `recovery-code`, `reset`, `password`; `GET /api/auth/me`; `GET /api/accounts`, `POST /api/accounts/switch`, `POST /api/accounts/remove` |
| Me & profile | `PATCH /api/me`, `/api/me/username`, `/api/me/id-card`, `/api/me/presence`, `/api/me/privacy`, `/api/me/profile-order`, `/api/me/favorites…`, `/api/me/deactivate`, `/api/me/reactivate`, `DELETE /api/me`; `GET /api/me/sessions`, `DELETE /api/me/sessions…`; `/api/me/exports…`, `/api/me/storage`, `/api/me/media…`, `/api/me/feed-prefs`, `/api/me/notification-categories` |
| People & social | `GET /api/users`, `GET /api/users/:username`, `/friends`, `/id-card`; `POST`/`DELETE /api/users/:username/friend`; `GET /api/friend-requests`; `/api/users/:username/mute`, `GET /api/mutes` |
| Posts | `GET`/`POST /api/posts`, `GET`/`PATCH`/`DELETE /api/posts/:id`, `/like`, `/repost`, `/view`, `/insights`, `/likes`, `/comments`, `/visibility`, `/pin-home`, `/collaborators…`; `POST /api/songs` |
| Comments & polls | `POST /api/posts/:id/comments`; `POST /api/comments/:id/like`, `/reactions`, `/pin`, `DELETE /api/comments/:id`; `GET /api/polls/:id`, `POST /api/polls/:id/vote`, `/close` |
| Messages | `/api/conversations…` (messages, read, typing, pin, pin-chat, search, media, mute), `/api/conversations/self`; `/api/messages/:id` (edit/delete/reaction), `POST /api/messages/delete` |
| Discovery & sync | `/api/hashtags…`, `/api/mentions`, `/api/saved…`, `/api/locations/search`, `/api/link-preview`, `/api/link-icon`, `/api/announcements`; `GET /api/sync` |
| Window of the Day | `GET /api/window`, `GET`/`POST /api/window/photos`, `GET`/`DELETE /api/window/photos/:id` |
| Roll of 20 | `GET /api/roll`, `POST /api/roll/frames`, `GET`/`DELETE /api/roll/frames/:id`, `POST /api/roll/discard`, `POST /api/roll/publish` |
| Notifications & push | `/api/notifications…` (read/unread/delete), `GET /api/push/key`, `POST /api/push/subscribe`, `/unsubscribe`, `/test`, `GET`/`PUT /api/push/preferences` |
| Station & creator | `GET /api/station`; `/api/creator/station…` (media, resumable upload parts), `/api/creator/dashboard`, `/api/creator/content`, `/api/creator/announcements…` |
| Moderation | `/api/reports…`, `/api/moderation…`, `/api/appeals…`, `/api/me/moderation`, `/api/me/reports` |
| Media & infra | `POST /api/uploads`; `GET /img/:key` (images and Range-streamed media); `GET /api/events` (SSE; `501` on Pages); `GET /api/health`, `/api/app/health` |

This table is a summary; the canonical route table lives in `server/api.js`
(`const routes`) and is mirrored in `functions/api/[[path]].js`. Every user
object includes `isCreator`, which drives the creator badge.

---

## Security & privacy

- **Passwords** are hashed with a per-user salt (scrypt on Node,
  PBKDF2-SHA256 with 100,000 iterations on Workers); hashes never leave the
  server.
- **Sessions** and device cookies use HttpOnly, SameSite=Lax and Secure on HTTPS.
  Changing a password keeps only the current session. A reset ends all sessions.
- **Uniqueness** — usernames and emails are case-insensitively unique (`409` on
  conflicts); usernames use 3–20 letters, numbers or underscores.
- **Uploads** are validated by magic bytes (JPG, PNG, GIF, WEBP) and bounded by
  size and field length; videos get byte-level container and codec validation
  (MP4/MOV H.264/AAC, WEBM VP8/VP9), never trusting a filename or MIME type.
- **Metadata** — Window of the Day and Roll photos are re-encoded in the browser
  and stripped again on the server before storage.
- **Private roll frames** — while a roll is collecting, its API returns only the
  frame count and size, and both the owner endpoint and `/img/roll_*` refuse
  every frame. After development only the owner can read frames (`no-store`);
  `/img/roll_*` stays closed until the roll is published as a post and the post
  is live and not removed.
- **Ownership & visibility** — users can only edit or delete their own content;
  `/img` checks post visibility, removals and moderation state before serving
  bytes; exports read only the requester's rows and exclude password hashes,
  reset tokens, sessions, push subscriptions and other people's private data.
- **Rate limiting** — per IP, login allows 20 attempts and signup 15 per 10 minutes;
  reset allows 15 and recovery code generation 10 per 15 minutes. Pages uses
  `CF-Connecting-IP`, Node the direct peer address. Counters persist in the database,
  expire automatically on subsequent attempts and return HTTP 429 at the limit.
- **Headers** — `public/_headers` sets `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`
  and a restrictive `Permissions-Policy`; hashed bundles are cached
  immutably, while `sw.js` is always revalidated.
- **Service worker** — push-only; it never caches responses or intercepts
  fetches, so a deployment can never leave users on stale code.
