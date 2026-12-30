# My Flower: eight cacti

Implemented on `feat/my-flower-cacti`. Local only: no push, deployment, remote
database operation, migration, or change to existing user data.

## Feature

- `barrel`, `saguaro`, `opuntia`, `mammillaria`, `oldman`, `astrophytum`, `moon`,
  and `schlumbergera` extend the shared species validation used by both backends.
- Separate Flowers/Cacti picker tabs, keyboard navigation and focus restoration;
  two columns on narrow screens. The section remains **My Flower**.
- EN/FA/FR species names, cactus care/toasts, garden captions and badge labels.
  Regional locale codes now correctly select Persian/French names and colours.
- 36×44 sprites with species-specific silhouettes, growth stages and gently
  shrunken/tilted thirsty art; terracotta pots and sand. 11×11 cactus badges
  displayed at 14px. Only blooms (moon: grafted head) change colour.
- Existing care rules and API write handlers are unchanged: one watering per
  Tehran calendar day, plant 0–2, bud 3–6, bloom 7, garden then choose again.
  Missing days never reduces the stored growth count or kills a plant.

## Screenshots

All screenshots use synthetic, disposable local fixtures, not real accounts.

- [All eight: three stages, thirst, badges, sky/lemon variants, all 11 themes](cacti-artwork.jpg)
- [Picker: Persian RTL 320px, French 360px, English 380px](cacti-picker.jpg)
- [Localized care: thirsty old man, yellow moon head, blue Christmas blooms](cacti-care.jpg)

Reproduce the visual review with `node scripts/preview-cacti.mjs`, then open
`http://127.0.0.1:3197/__cacti` (add `?phones=1` for narrow-screen panels).
The preview server copies backend code to a new temporary directory, serves the
working frontend, and binds only to loopback. Its fixture/stop routes exist
only in this development script; they are not part of either deployed backend.
Stop with Ctrl+C or request `/__stop` to close and clean up the temporary DB.

## Automated verification

Passed:

| Check | Coverage |
| --- | --- |
| `node scripts/test-flowers.mjs` | Real Node HTTP handler and Pages handler with an in-memory SQLite D1 adapter; all eight accepted, unknown keys rejected, auth required, one active plant, invalid colours rejected, all 0–7 stages, Tehran midnight, duplicate watering blocked, missed days, bloom, garden movement, choose again |
| Pixel regression | Every original flower sprite/badge unchanged across 12 species × 3 stages × 17 colours (including thirsty sprites); cactus dimensions, fixed body/hair/spine/pot pixels, colour variants and tiny badges |
| `node scripts/test-auth.mjs` | Both backends; authentication, sessions and preserved message/attachment fixtures |
| `node scripts/test-home-reposts.mjs` | Both backends; feed/profile/badge contracts and preserved accounts, conversations, messages and attachment metadata |
| `node scripts/test-webpush.mjs` | 66 checks; expected simulated service/network failures included |
| `node scripts/test-v10-api.mjs` | 756 Node checks |
| `TEST_TARGET=cf node scripts/test-v10-api.mjs` | 769 Pages checks |
| `node scripts/build-client.mjs` | Successful production bundles and refreshed `public/index.html`, using esbuild 0.27.2 installed outside the repository |
| `git diff --check` | No whitespace errors |

Browser review in Chrome:

- All eight sprites at every stage, thirsty bud art, sky/lemon variants and
  badges in light, dark, mono, mono-dark, cherry, christmas, iron, persian,
  bluecut, pride-white and pride-black.
- Actual picker/care view code in 320/360/380px iframes; localized names and
  captions, no horizontal overflow, Persian RTL layout and arrow direction.
- Rebuilt production app: pick cactus, water, disabled same-day button, change
  colour, move a bloomed cactus to the garden, cactus-specific toast, choose
  again; category/main-tab Arrow/Home/End navigation retains focus.
- No browser console errors during these flows.

## Data safety and limits

- Affected persisted structures: the existing `user_flowers` species/colour
  fields only, through existing user-initiated endpoints; garden visibility
  still uses `flower_garden_settings`. Neither structure was changed.
- No schema files, migrations, backend write handlers, authentication code or
  messaging code changed. No production records were read or written.
- Local tests compare complete existing account/session, conversation/message,
  attachment/upload byte, active-flower, stored-flower and visibility fixtures
  before/after. Foreign-key and SQLite integrity checks pass on both backends.
- No production backup/restore or production integrity check was performed:
  there was no production operation to safeguard. Test databases are disposable.
- Not tested: real deployed Cloudflare/D1 execution, production data, Safari,
  Firefox, physical mobile devices, or assistive-technology users. Browser
  watering was a smoke check; multi-day and midnight behavior used controlled
  clocks in the isolated backend tests, not a seven-day real-time wait.
