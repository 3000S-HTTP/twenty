# DOOM theme and Music refinement

Implementation and deployment report, 17 December 2026. The settings-only
header-band refinement was implemented in commit `118f75d` on `main` in
`3000S-HTTP/twenty`, pushed to `origin/main`, and its public assets were
deployed to Cloudflare Pages at `https://twenty-20.pages.dev` (deployment
`https://0f6328b7.twenty-20.pages.dev`). No application version or release
announcement was created.

## Result

DOOM remains one theme in the existing twelve-choice selector. Its default Dark
variation uses gunmetal, emerald energy, silver and antique gold. Its Light
variation has an independent ivory, stone, brushed silver and deep emerald
palette, including readable inputs, messaging, feedback and modal surfaces.

The dedicated Light switch lives only in Appearance settings while DOOM is
selected. It is hidden in every other theme and its switch state, keyboard
support and minimum 44px height are accessible. English, Persian and French
labels are included. The header band stays purely decorative: two mirrored
gold-and-emerald rule lines with diamond finials flank the central mask seal.

Mode changes use a short emerald wave originating at the control, a metallic
ring, an insignia reflection and live surface color interpolation. There are no
full-page snapshots, animation libraries, timers, click blockers or permanent
ambient animation. Rapid changes and leaving DOOM cancel the previous effect.
Reduced motion applies the new mode without these effects.
Interpolation is restricted to visible controls and panels that fit the viewport;
oversized page backgrounds switch beneath the emerald wave. The wave uses one
320px composited layer scaled outward, rather than a viewport-sized raster.

Original local mask and citadel artwork is joined by a daylight citadel and a
royal emerald divider. Gold corners, etched panel textures, framed headers,
music details, messaging accents and empty/loading treatments share the same
tokens. The four SVG assets total 3,994 bytes.

The original `.twenty` PNG logo retains its source, geometry and pixel rendering.
DOOM alone applies an emerald CSS filter, with different light/dark brightness
and a metallic frame. Switching themes restores its original appearance. The
favicon, PWA icons and manifest are unchanged.

The earlier Music refinement is retained: a compact responsive card, stronger
title hierarchy, artwork, and consistent left-anchored title/artist containers.
Nested `bdi` elements preserve natural Persian and mixed-script direction;
metadata is never rewritten. Playback, seeking and owner controls retain their
existing implementation.

## Changed files

| File | Purpose |
| --- | --- |
| `public/css/doom.css` | Scoped dark/light tokens, ornaments, original-logo treatment, controls and transitions |
| `public/js/doom.js` | Appearance-only dedicated switch and cancellable emerald effect |
| `public/js/theme.js` | DOOM registration and device-local mode preference using existing localStorage architecture |
| `public/index.html` | Stylesheet and saved DOOM palette before first paint |
| `public/js/decor.js`, `public/js/app.js` | Purely decorative symmetrical DOOM header band engraving, inserted only by the theme |
| `public/js/views/settings.js` | DOOM selector icon and conditional Appearance control |
| `public/js/i18n.js` | DOOM label and localized mode and hint strings |
| `public/js/ui.js` | Updated comment documenting the preserved logo source and scoped filter |
| `public/assets/doom/sovereign.svg`, `citadel.svg`, `citadel-day.svg`, `regalia.svg` | Original local vector artwork |
| `public/css/app.css` | Music refinement and hidden default for DOOM-only elements |
| `public/js/views/profile.js`, `public/js/text.js` | Isolated Music title/artist rendering and typography annotation |
| `docs/doom-theme.md` | This report |

`twenty_theme` continues to select the theme; `twenty_doom_mode` remembers only
DOOM's `dark`/`light` variation. Returning to DOOM restores the saved variation.
No other preference is changed by the mode switch. The startup script restores
the variation and theme-color before loading styles and the application module.

## Verification

Functional, populated-state, accessibility and responsive browser verification
uses the isolated Node/SQLite backend at localhost, with Playwright and axe
installed outside the repository. Chromium iPhone emulation supplies mobile
coverage; it is not a physical Safari test.

| Check | Result |
| --- | --- |
| Music matrix | 10,368 cases: owner/visitor, en/fa/fr, 12 themes, two densities, eight widths and nine text combinations; stable left anchoring, exact text and no Music overflow |
| Existing surface suite | 268 assertions, 168 DOOM layouts, ten axe scans without violations; pixel equality with DOOM CSS enabled/disabled on five sampled pages across all eleven prior themes |
| Dark/Light enhancement suite | 662 assertions and 294 layouts across seven screens, en/fa/fr and widths 320–1440px; eighteen axe scans without violations; header band verified purely decorative and symmetrical |
| State and interaction | One DOOM-only Appearance switch with no header-band button, purely decorative `aria-hidden` band with symmetric rules, Space/Enter, saved mode, reload and pre-boot restoration, original logo restoration, rapid toggles, cleanup on leaving DOOM, reduced motion and operation without View Transitions |
| Final populated-state review | 37 assertions and sixteen axe scans without violations: authentication, populated Direct, success/error feedback and five composer types in each mode; exact history and unsent draft editability after mode changes |
| Motion profiling | Four Settings transitions at 390px/1440px: zero layout shift, unchanged switch geometry, no remaining wave elements; median frame interval 16.7ms matching idle baseline, with occasional headless slow frames/long tasks |
| Existing functional suite | 41 assertions: actual WAV upload, artwork, lazy loading, playback, pause, pointer/keyboard seeking, replacement, cancelled/confirmed deletion, messaging/history and note publication using new isolated test accounts |
| Syntax and whitespace | All 48 frontend JavaScript modules pass `node --check`; `git diff --check` passes |
| Production build | `wrangler pages functions build functions --outdir <temporary output>` compiled the Worker successfully; frontend files are native browser modules and have no bundling/build step |
| Production deployment | Cloudflare Pages deployed the `118f75d` public assets to `https://twenty-20.pages.dev`; the four changed files returned HTTP 200 and matched local hashes, and `index.html` matched apart from the existing Pages Analytics injection. Dark and Light sign-in pages were checked at 390px and 1440px in Chromium with the expected palette, emerald logo treatment, no overflow and no page, console or network errors |

The automated contrast check identified a faded repost label in DOOM Light; its
DOOM-scoped opacity was corrected and all eighteen enhancement scans passed on
rerun. Screenshots of desktop/mobile profiles, feed, composer, settings,
notifications and dialogs were reviewed.

Verification scripts and JSON/screenshots are retained outside the repository:

- `C:\Users\Saber\AppData\Local\Temp\opencode\twenty-v10\doom-matrix.mjs`
- `C:\Users\Saber\AppData\Local\Temp\opencode\twenty-v10\doom-surfaces.mjs`
- `C:\Users\Saber\AppData\Local\Temp\opencode\twenty-v10\doom-enhancement.mjs`
- `C:\Users\Saber\AppData\Local\Temp\opencode\twenty-v10\doom-interactions.mjs`
- `C:\Users\Saber\AppData\Local\Temp\opencode\twenty-v10\doom-final-review.mjs`
- `C:\Users\Saber\AppData\Local\Temp\opencode\twenty-v10\doom-motion-check.mjs`
- Results: `C:\Users\Saber\AppData\Local\Temp\opencode\twenty-doom\`

## Data and deployment safety

Affected persistent application data structures: none. The only new preference
is the device-local DOOM mode key. No API endpoints, backend handlers, schema,
migrations, deployment bindings, credentials or sessions were changed by the
implementation. No production records were modified or deleted.

Earlier read-only production observations recorded 58 tables, `quick_check: ok`
and no foreign-key violations. Browser tests use the isolated local database.
The Music matrix matched every value in 19 local content tables. Functional
tests checked that every pre-existing row hash remained present after using
only new test accounts; SQLite integrity passed and foreign-key violations were
empty. The enhancement suite also compared exact before/after hashes for all
19 tables and made no browser mutation requests after its isolated login.
Authentication and exact bilingual conversation history were checked locally.

The final populated-conversation review re-authenticated an existing isolated
test account, verified exact message history after switching both modes, and
matched all 19 table hashes. Four pre-existing typing requests triggered by
editing an unsent draft were intercepted locally and never reached the backend.
Some attachment/reaction tables were empty in this local fixture; these checks
do not establish coverage of every attachment type or production record.

The 17 December Pages deployment uploaded the existing Functions bundle and the
four changed frontend files. No backend source, D1 schema or migration,
binding, credential, secret or user record was changed. Verification used
read-only production requests and Chromium sign-in rendering; authenticated
and populated UI flows ran against the isolated local backend. No production
write or destructive test was performed.

No production data-affecting operation occurred, so no new production backup or
restoration exercise was performed. No claim is made that a production restore
was tested. A future deployment can roll back frontend assets without reverting
user data; it needs no migration or database restoration. Existing intentional
service-worker retirement remains in place.

## Limitations

Physical iPhone/Safari, an actually installed PWA, and hardware performance on
low-end devices remain untested. Automated accessibility scans cover rendered
states and do not replace assistive-technology review. Production browser
verification is limited to the public sign-in page in both palettes; the
authenticated DOOM header band and Appearance controls were verified with the
commit's assets against the isolated local backend. Headless motion profiling
included isolated slow frames up to 133ms; matching the idle median is not a
guarantee of uninterrupted 60fps on real hardware.

The earlier Music matrix observed existing navigation overflow around 899/900px
in English Christmas and several French themes. DOOM had no document overflow
in its tested layouts. Those unrelated themes were left unchanged.
