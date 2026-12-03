# Persian Vintage — asset credits & provenance

All Persian Vintage artwork is stored locally under `public/assets/persian/`
and is served from this project. Nothing is hot-linked. All images are integer-grid
pixel art (hard edges, no smoothing, no auto-pixelation of photographs).

## 1. Sourced: recursive Persian-rug carpet fields

**Files:** `rug-kashan.png`, `rug-isfahan.png`, `rug-qashqai.png`, `rug-tabriz.png`,
`rug-bakhtiari.png`, `rug-garden.png`
**Generator:** `scripts/gen-persian-carpets.cjs` (`framedRug` / `rug`)

The carpet fields are produced with the recursive midpoint algorithm for Persian
rug patterns described in:

- Anne Burns, *Recursion in Nature, Mathematics and Art*, Bridges 2005
  (`archive.bridgesmathart.org/2005/bridges2005-9.pdf`).

Reference implementation:

- **kfahn22/Persian-Rug** — <https://github.com/kfahn22/Persian-Rug>
  License: **CC0-1.0** (public domain dedication).
  The algorithm is adapted into a dependency-free Node generator; the six
  palettes, rug border frames and output images were produced for this project.

The generated PNGs are new works built on a CC0-1.0 algorithm and are released
for use in this project under the same CC0 terms. No attribution is legally
required; it is included here as a courtesy and provenance record.

## 2. Original pixel art authored for twenty

**Files:** `tile-diamond.png`, `tile-star.png`, `tile-boteh.png`,
`tile-herati.png`, `border-diamond-chain.png`, `border-reciprocal.png`,
`border-meander.png`, `wash-*.png`

These are original pixel artworks authored specifically for the Persian Vintage
theme, drawn on the integer grid in the theme palette. They use the traditional
vocabulary of Persian carpets — *boteh* (paisley), *herati* all-over motifs,
central medallions, reciprocal and meander borders, stepped Qashqai-style
diamonds — but they are **modern stylised interpretations, not reproductions or
claims of historical authenticity**.

The in-app SVG ornaments (the header frieze with the mihrab arch, cypress,
samovar, tea glass, Persian cat on a kilim, pomegranate, nightingale, boteh and
rose, plus the profile arch and empty-state cat) are likewise original pixel
art authored for this project, in `public/js/decor.js` and `public/css/app.css`.

## 3. Evaluated but not used

- **"Oriental Rug"** — AntumDeluge, OpenGameArt (CC0), converted from an SVG by
  *hextrust*. A genuine CC0 pixel-art carpet tileset, but a generic
  *oriental* medallion rather than a specifically Iranian motif, and its
  black/red palette clashed with the warm Persian Vintage palette. Excluded to
  honour the brief's guidance against passing generic oriental art off as
  Persian and to keep the asset set visually cohesive.
- **NaarDoon / Eranshahr Library** (<https://library.eranshahr.com>) — an
  excellent open library of genuine Iranian/Sassanian visual elements, but the
  items are high-resolution miniature-painting cut-outs, not pixel art.
  Adapting them would require auto-pixelation, which the brief forbids, so they
  were not used.

No third-party copyrighted artwork is included. If a future asset is added,
record its author, source URL, licence and required attribution here.