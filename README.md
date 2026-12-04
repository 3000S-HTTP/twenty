# twenty

A tiny, cozy **pixel-art photo community** — post photos, react, comment, and chat
one-to-one. Deliberately small: no stories, no reels, no short-form video, no
disappearing posts, no settings maze. Just a clean feed, profiles, messages, and
a calm place to make the app feel like yours.

The whole app is **one front end** that runs against **two interchangeable backends**:

| Environment | Runtime | Database | Image storage | Realtime |
| --- | --- | --- | --- | --- |
| Local dev | Node (`node:http`) | `node:sqlite` (SQLite, on disk) | local `data/uploads/` | Server-Sent Events |
| Cloudflare Pages | Pages Functions (Workers) | D1 | D1 (`uploads` table) | polling every 5s |

Both expose the same JSON API, return the same image URLs (`/img/<key>`), and hash
passwords with scrypt / PBKDF2. The browser code needs no build step.

The Cloudflare backend needs **D1 only** — no R2 — so it runs on the Workers Free
plan without a credit card.

---

## Features

- **Accounts** — sign up (email, username, password), log in/out, unique usernames,
  profile photo, display name, bio, change password, and password reset.
- **Feed** — chronological, create a post from your device (photo + caption) or
  a short **text note**, see everyone's posts, like/unlike, comment, **share** a
  post, **edit** your own caption or replace a photo, and open a post for its
  details.
- **Messages** — search people by username, start a one-to-one chat, send and
  receive text, bubble history with timestamps, latest message in the list,
  unread badges, and real-time updates when the backend supports streaming.
  Message actions include **reply**, **copy**, **edit** and **delete** your own
  messages, **select several** to delete at once, and **delete a whole chat**.
- **Profiles** — picture, username, display name, bio, post count, and a grid of
  posts. Owners get an Edit Profile action; everyone can visit others.
- **Friends** — a one-click **Add friend** button on other people's profiles, a
  "Wants to be friends" note for incoming requests, live friend counts, and a
  dedicated **Friends** page with a name search, pending requests, and your
  friend list. Tap the friend count to browse someone's friends too.
- **Notifications** — a bell in the top bar with an unread badge opens a center
  that collects who liked your posts, who commented (with a snippet), and who
  sent or accepted a friend request — with inline Accept / Decline.
- **Navigation** — five pixel-icon tabs: Home, Settings, Create, Messages, Profile,
  plus Friends and Notifications buttons in the top bar.
- **Settings** — pick one of eight themes (Light, Dark, Monochrome, Monochrome
  Dark, Amber, IRON SILVER, Christmas, Persian Vintage), switch between
  **English, فارسی and Français** (Persian uses full right-to-left layout),
  edit your profile, change your password, and log out.
- **Creator badge** — the app's creator account shows a small blinking red
  light beside its name throughout the app.
- **Built-in accounts** — a fresh install seeds the creator account (`Saber`)
  plus a handful of read-only demo profiles. Saber's seed password is
  `twenty-admin` (change it after the first sign-in); the local Node server also
  accepts `TWENTY_CREATOR_PASSWORD`. Everyone else signs up from the app, and an
  account owner can permanently delete their own account from Settings.

Body text uses **Inter** for readability, headings and labels use **Pixelify
Sans**, the wordmark uses **Silkscreen**, and Persian uses **Vazirmatn**. The
pixel identity stays; the reading experience does not suffer.

Images are optimised in the browser (resized to at most 1280px, re-encoded as
JPEG; animated GIFs are preserved) before upload, so no native image tooling is
needed on the server.

---

## Quick start (local, no dependencies)

Requires **Node.js**. `node:sqlite` needs a recent runtime — **Node 24 or newer**
is recommended (the project was developed and tested on Node 26).

```bash
cd pixelgram
npm start          # or: node server/index.js
```

Then open <http://localhost:3000>. Set `PORT` to change the port:

```bash
PORT=8080 npm start
```

Nothing to install — the server uses only Node built-ins. Data lives in
`pixelgram/data/` (SQLite database + uploaded images); delete that folder for a
clean slate.

For auto-restart on file changes: `npm run dev` (uses `node --watch`).

### Built-in accounts

On first run the database is seeded once (guarded by a `meta` table, so user
edits are never overwritten):

| Username | Password | Notes |
| --- | --- | --- |
| `Saber` | `twenty-admin` *(default — change it)* | Creator account — shows the glowing creator badge |
| `mira`, `pete`, `luna`, `kian`, `sol` | *(random)* | Read-only demo profiles with posts |

The demo passwords are random and unguessable, so the profiles are content-only.
You can register your own account from the sign-up screen at any time.

> **Password reset:** this build has no mail provider wired up, so the reset
> token is returned in the API response and printed to the server console.
> The "Forgot password" screen shows a clickable link for convenience.

---

## One-command install (Cloudflare Pages)

The installer does the whole Cloudflare setup for you — entirely on the
Workers **Free** plan, no credit card:

- checks Node.js and signs you in with Wrangler,
- creates (or reuses) the D1 database,
- applies `schema.sql` and loads the seed data,
- creates (or reuses) the Pages project,
- writes the D1 binding into `wrangler.toml`,
- deploys, then prints `https://<project>.pages.dev`.

> Images are stored **inside D1** as BLOBs, so no R2 bucket is needed. R2 asks
> for a payment method even on its free tier; D1 does not.

Double-click **`install-pages.bat`**, or run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install-pages.ps1 -ProjectName twenty-20
```

(`twenty-20` is the existing live project. Omit `-ProjectName` for a fresh
`twenty.pages.dev` project.)

Useful options:

| Option | Default | Meaning |
| --- | --- | --- |
| `-ProjectName` | `twenty` | Pages project / `*.pages.dev` name (use `twenty-20` for the live site) |
| `-DbName` | `twenty` | D1 database name |
| `-Branch` | `main` | Production branch |
| `-SkipSchema` | off | Do not run `schema.sql` |
| `-SkipDeploy` | off | Set everything up without deploying |
| `-DryRun` | off | Show the plan and change nothing |

Examples:

```powershell
# Preview the whole plan without creating anything
powershell -ExecutionPolicy Bypass -File .\install-pages.ps1 -DryRun

# Use a different pages.dev name if "twenty" is taken
powershell -ExecutionPolicy Bypass -File .\install-pages.ps1 -ProjectName twenty-yourname
```

> **Nothing to pay for.** The installer needs only the Workers Free plan. If
> your account has no D1 yet, `wrangler` creates it for free.

---

## Deploy to Cloudflare Pages

The project is already laid out for Pages: `public/` is the static output and
`functions/` contains the API and image Functions. You need:

- a Cloudflare account,
- the `wrangler` CLI (`npx wrangler ...` downloads it on demand),
- Node 18+ for wrangler.

Run these **once** from the `pixelgram/` folder:

```bash
# 1. Create the D1 (SQLite) database. Copy the printed database_id.
npx wrangler d1 create twenty

# 2. Paste the database_id into wrangler.toml (binding = "DB").

# 3. Create the tables and built-in profiles.
npx wrangler d1 execute twenty --remote --file=schema.sql

# 4. Deploy.
npx wrangler pages deploy
```

`wrangler.toml` declares `pages_build_output_dir = "public"` and a single
binding (`DB` → D1). Before your first deploy, replace the placeholder:

```toml
database_id = "REPLACE_WITH_YOUR_D1_DATABASE_ID"
```

The built-in profile avatars and photos live in `public/seed/` and are served as
normal static assets. Images uploaded by users are stored in D1 in the
`uploads` table, so the whole app runs on D1 alone.

### Preview locally on the Workers runtime

```bash
npx wrangler d1 execute twenty --local --file=schema.sql
npx wrangler pages dev
```

### Upgrading an existing deployment

`schema.sql` is idempotent (`CREATE TABLE IF NOT EXISTS`), so re-running it is
safe and adds newer tables such as `uploads` (card-free D1 image storage),
`friendships` and `notifications`. It also drops the obsolete `follows` table
from earlier builds:

```bash
npx wrangler d1 execute twenty --remote --file=schema.sql
```

A database created by an older build also needs the creator flag. Run this once
if `users.is_creator` does not exist yet:

```bash
npx wrangler d1 execute twenty --remote --command \
  "ALTER TABLE users ADD COLUMN is_creator INTEGER NOT NULL DEFAULT 0"
npx wrangler d1 execute twenty --remote --command \
  "UPDATE users SET is_creator = 1 WHERE username = 'Saber' COLLATE NOCASE"
```

### Connecting a Git repository (optional)

In the Cloudflare dashboard, create a Pages project from your repository and use:

- **Build command:** *(leave empty)*
- **Build output directory:** `public`

Then bind D1 (`DB`) in **Settings → Functions → Bindings**.

### Why polling on Pages?

D1 is fine on Workers, but Pages Functions cannot hold a streaming response
open. `/api/events` therefore answers `501` there, and the client transparently
falls back to polling the messages endpoint every 5 seconds with a `since`
cursor. Locally, the Node server streams real events over SSE.

---

## Project structure

```
pixelgram/
├─ server/                 # local Node backend (zero dependencies)
│  ├─ index.js             # HTTP server: static files, /img/*, SPA fallback
│  ├─ api.js               # all JSON routes
│  ├─ db.js                # schema + SQLite (node:sqlite, WAL) + one-time seed
│  ├─ seed.js              # seeds the creator and demo profiles
│  ├─ seed-data.js         # the built-in community (shared with schema.sql)
│  ├─ util.js              # scrypt hashing, multipart parser, image sniffing, validation
│  └─ sse.js               # Server-Sent Events hub
├─ functions/              # Cloudflare Pages Functions (Workers runtime)
│  ├─ api/[[path]].js      # same API on D1 + PBKDF2
│  └─ img/[[path]].js      # serves images from D1
├─ public/                 # the front end (no build step)
│  ├─ index.html
│  ├─ seed/                # built-in pixel avatars and photos
│  ├─ css/app.css          # pixel design system + eight themes + RTL
│  └─ js/
│     ├─ app.js            # shell, hash router, navigation, session bootstrap
│     ├─ api.js            # fetch wrapper with localised errors
│     ├─ i18n.js           # English / فارسی dictionary + RTL helpers
│     ├─ theme.js          # theme persistence and application
│     ├─ store.js          # tiny state container + route-scoped events
│     ├─ realtime.js       # SSE with polling fallback
│     ├─ img.js            # client-side image optimisation
│     ├─ ui.js             # pixel icon set + DOM helpers + creator badge
│     ├─ components.js     # user picker, edit-profile dialog
│     ├─ postcard.js       # post card + grid thumbnail
│     └─ views/            # auth, feed, create, messages, profile, post, settings
├─ install-pages.ps1       # one-command Cloudflare Pages installer
├─ install-pages.bat       # double-click wrapper for the installer
├─ schema.sql              # D1 schema + built-in profile seed
├─ wrangler.toml           # Pages config + D1 binding
└─ package.json
```

---

## API

All routes return JSON. Auth uses an HttpOnly session cookie. Protected routes
answer `401` when signed out; editing someone else's content answers `403`.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/auth/me` | current user, or `{ "user": null }` |
| `POST` | `/api/auth/signup` | `{username,email,password,displayName?}` |
| `POST` | `/api/auth/login` | `{identifier,password}` (username or email) |
| `POST` | `/api/auth/logout` | clears the session |
| `POST` | `/api/auth/forgot` | returns a reset token (no mail provider) |
| `POST` | `/api/auth/reset` | `{token,password}` |
| `POST` | `/api/auth/password` | change password (auth) |
| `PATCH` | `/api/me` | update profile; `multipart` for photo, or JSON |
| `GET` | `/api/users?q=` | search by username |
| `GET` | `/api/users/:username` | profile + posts (includes `friends`, `user.relation`) |
| `POST` | `/api/users/:username/friend` | send a friend request, or accept an incoming one → `{relation, friends}` |
| `DELETE` | `/api/users/:username/friend` | unfriend / cancel / decline → `{relation, friends}` |
| `GET` | `/api/users/:username/friends` | someone's accepted friends |
| `GET` | `/api/friend-requests` | pending requests aimed at you |
| `GET` | `/api/notifications` | likes, comments and friend activity → `{notifications, unread}` |
| `POST` | `/api/notifications/read` | mark every notification read |
| `GET` | `/api/posts?before=&limit=` | chronological feed |
| `POST` | `/api/posts` | create a photo (multipart: `image`, `caption`, optional `width`/`height`) or a text note (JSON: `{caption}`) |
| `GET`/`DELETE` | `/api/posts/:id` | detail / delete own |
| `POST` | `/api/posts/:id/like` | toggle like |
| `GET`/`POST` | `/api/posts/:id/comments` | list / add |
| `PATCH`/`DELETE` | `/api/posts/:id` | edit own caption (and optionally replace the photo) / delete own |
| `DELETE` | `/api/comments/:id` | delete own (or post owner) |
| `GET`/`POST` | `/api/conversations` | list / open with `{username}` |
| `DELETE` | `/api/conversations/:id` | delete a whole chat |
| `GET`/`POST` | `/api/conversations/:id/messages` | supports `since`, `before`, `limit`; send accepts `{body, replyTo}` |
| `PATCH`/`DELETE` | `/api/messages/:id` | edit / delete your own message |
| `POST` | `/api/messages/delete` | bulk-delete your own messages (`{ids: []}`) |
| `POST` | `/api/conversations/:id/read` | mark read |
| `GET` | `/api/events` | SSE stream (Node only; `501` on Pages) |

Every user object includes `isCreator`, which drives the badge. Images are served
from `/img/<key>` on both backends; built-in art is served from `/seed/<name>`.

---

## Security

- Passwords are hashed with a per-user salt (scrypt on Node, PBKDF2-SHA256 with
  100,000 iterations on Workers); hashes never leave the server.
- Session tokens are random and stored HttpOnly; sessions expire.
- Usernames and emails are case-insensitively unique (`409` on conflicts).
- Uploads are validated by **magic bytes** (`jpg`, `png`, `gif`, `webp`), size and
  field length are bounded, and user text is length-limited.
- Users can only edit or delete their own posts, comments, and profile.
- Responses include `X-Content-Type-Options`, `X-Frame-Options`, and a
  restrictive `Referrer-Policy` (see `public/_headers`).

---

## Verification checklist

The following were exercised end-to-end against the local server:

- anonymous `/api/auth/me` → `{ user: null }`
- signup, duplicate username → `409`, weak password → `400`, login, logout
- profile update (JSON) and avatar upload, served back from `/img/`
- create post (multipart), non-image upload → `400`
- feed, post detail, like/unlike, comment add/delete
- ownership: deleting another user's post → `403`
- friends: request → accept → mutual; self-add → `400`; friend lists and counts
- notifications for likes, comments and friend requests; unread clears after reading
- conversations: open, self-message → `400`, send, unread counts, `since` polling
- password reset, old password rejected, new password accepted
- protected routes → `401` when signed out
- creator flag returned by the API; seed art served from `/seed/`
- English ↔ فارسی switching with RTL layout; six themes applied and persisted