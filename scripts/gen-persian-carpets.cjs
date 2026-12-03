/**
 * gen-persian-carpets.cjs — build-time generator for the PERSIAN VINTAGE theme.
 *
 * Produces crisp, integer-grid pixel-art carpet assets into
 * public/assets/persian/. No external dependencies: PNG is written directly
 * with Node's built-in zlib.
 *
 * Provenance
 * ----------
 * The "feature rug" field uses the recursive midpoint algorithm for Persian
 * rug patterns (Anne Burns, "Recursion in Nature, Mathematics and Art",
 * Bridges 2005), after the CC0 reference implementation by kfahn22
 * (github.com/kfahn22/Persian-Rug, CC0-1.0). The palettes, border frames,
 * geometric tiles and border strips are original pixel work authored here in
 * the Persian Vintage palette. See public/assets/persian/CREDITS.md.
 *
 * Run: node scripts/gen-persian-carpets.cjs
 */
'use strict';

const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

/* ------------------------------------------------------------------ PNG ---- */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* --------------------------------------------------------------- palette --- */

const C = {
  crimson: '#a83a3a',
  burgundy: '#7a2733',
  maroon: '#63202a',
  turq: '#2f8f8a',
  turqBright: '#58b3aa',
  teal: '#1f6f6b',
  lapis: '#2e5f8a',
  indigo: '#223f66',
  cobalt: '#3d719c',
  gold: '#c99a2e',
  goldLight: '#e2b96a',
  brass: '#a9713f',
  terra: '#b5602f',
  rust: '#8c4a1f',
  ivory: '#f6ecd2',
  parch: '#f2e6c9',
  cream: '#efe0bc',
  olive: '#5f6b3a',
  emerald: '#3f6b4a',
  pine: '#2f5639',
  rose: '#b86b6b',
  dusty: '#c9a07a',
  walnut: '#4a3020',
  ink: '#2c2417',
  blush: '#d9a6a6',
};

const hex = (h) => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

/* --------------------------------------------------------------- canvas ---- */

class Canvas {
  constructor(w, h, fill) {
    this.w = w;
    this.h = h;
    this.data = Buffer.alloc(w * h * 4);
    if (fill) this.rect(0, 0, w, h, fill);
  }

  set(x, y, color, alpha = 255) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const [r, g, b] = hex(color);
    const i = (y * this.w + x) * 4;
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = alpha;
  }

  rect(x, y, w, h, color) {
    for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) this.set(xx, yy, color);
  }

  hline(x, y, len, color) {
    this.rect(x, y, len, 1, color);
  }

  vline(x, y, len, color) {
    this.rect(x, y, 1, len, color);
  }

  /** Filled diamond (Manhattan radius). */
  diamond(cx, cy, r, color) {
    for (let y = -r; y <= r; y += 1) {
      const span = r - Math.abs(y);
      this.rect(cx - span, cy + y, span * 2 + 1, 1, color);
    }
  }

  /** 8-point star (square + diamond union) with optional outline. */
  star8(cx, cy, r, color) {
    for (let y = -r; y <= r; y += 1) {
      for (let x = -r; x <= r; x += 1) {
        const a = Math.abs(x) + Math.abs(y);
        const m = Math.max(Math.abs(x), Math.abs(y));
        if (a <= r || m <= r - Math.floor(r / 3)) this.set(cx + x, cy + y, color);
      }
    }
  }

  toPNG() {
    return encodePNG(this.w, this.h, this.data);
  }
}

/* ------------------------------------------ recursive Persian-rug field ---- */

function rug(N, palette, shift) {
  const px = new Canvas(N, N, palette[0]);
  const idx = new Int16Array(N * N);

  function rec(x1, y1, x2, y2) {
    const i1 = idx[y1 * N + x1];
    const i2 = idx[y1 * N + x2];
    const i3 = idx[y2 * N + x2];
    const i4 = idx[y2 * N + x1];
    const ni = (i1 + i2 + i3 + i4 + shift) % palette.length;
    const col = palette[ni];
    const mx = (x1 + x2) >> 1;
    const my = (y1 + y2) >> 1;
    for (let x = x1 + 1; x <= x2 - 1; x += 1) px.set(x, my, col);
    for (let y = y1 + 1; y <= y2 - 1; y += 1) px.set(mx, y, col);
    idx[my * N + mx] = ni;
    if (x2 - x1 > 2 && y2 - y1 > 2) {
      rec(x1, y1, mx, my);
      rec(mx, y1, x2, my);
      rec(x1, my, mx, y2);
      rec(mx, my, x2, y2);
    }
  }
  rec(0, 0, N - 1, N - 1);
  return px;
}

/** Wrap a rug field in a traditional multi-band border. */
function framedRug(N, palette, shift, border) {
  const inner = rug(N, palette, shift);
  const b = border;
  const px = new Canvas(N + b * 2, N + b * 2, palette[0]);

  // Outer guard + main ground band + inner guard (classic rug framing).
  px.rect(0, 0, N + b * 2, b, C.walnut);
  px.rect(0, 0, b, N + b * 2, C.walnut);
  px.rect(N + b, 0, b, N + b * 2, C.walnut);
  px.rect(0, N + b, N + b * 2, b, C.walnut);

  const g = b - 2;
  px.rect(1, 1, N + b * 2 - 2, g, palette[1]);
  px.rect(1, 1, g, N + b * 2 - 2, palette[1]);
  px.rect(N + b + 1, 1, g, N + b * 2 - 2, palette[1]);
  px.rect(1, N + b + 1, N + b * 2 - 2, g, palette[1]);

  // Reciprocal chain motif around the band.
  const step = 6;
  for (let x = 2; x < N + b * 2 - 2; x += step) {
    px.rect(x, b - 3, 3, 3, C.ivory);
    px.rect(x, N + b, 3, 3, C.ivory);
  }
  for (let y = 2; y < N + b * 2 - 2; y += step) {
    px.rect(b - 3, y, 3, 3, C.ivory);
    px.rect(N + b, y, 3, 3, C.ivory);
  }

  // Inner gold rule.
  px.rect(b, b, N, 1, C.gold);
  px.rect(b, b, 1, N, C.gold);
  px.rect(b + N - 1, b, 1, N, C.gold);
  px.rect(b, b + N - 1, N, 1, C.gold);

  // Blit field.
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const i = (y * N + x) * 4;
      px.set(b + x, b + y, rgbHex(inner.data[i], inner.data[i + 1], inner.data[i + 2]));
    }
  }
  return px;
}

function rgbHex(r, g, b) {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** Re-key a canvas to a uniform low alpha for subtle background washes. */
function wash(src, alpha) {
  const out = new Canvas(src.w, src.h);
  for (let i = 0; i < src.w * src.h; i += 1) {
    const p = i * 4;
    out.data[p] = src.data[p];
    out.data[p + 1] = src.data[p + 1];
    out.data[p + 2] = src.data[p + 2];
    out.data[p + 3] = alpha;
  }
  return out;
}

/* ----------------------------------------------------- geometric tiles ----- */
/* All tiles keep their outermost ring on the base colour so they repeat with
   no visible seam when tiled. Distinct motifs use distinct palettes. */

function tileDiamond(size) {
  const px = new Canvas(size, size, C.parch);
  const c = size >> 1;
  // quarter diamonds in each corner rebuild into a full lattice when tiled
  px.diamond(0, 0, 7, C.lapis);
  px.diamond(0, 0, 4, C.parch);
  px.diamond(size - 1, 0, 7, C.lapis);
  px.diamond(size - 1, 0, 4, C.parch);
  px.diamond(0, size - 1, 7, C.lapis);
  px.diamond(0, size - 1, 4, C.parch);
  px.diamond(size - 1, size - 1, 7, C.lapis);
  px.diamond(size - 1, size - 1, 4, C.parch);
  // central medallion
  px.diamond(c, c, 9, C.crimson);
  px.diamond(c, c, 6, C.ivory);
  px.diamond(c, c, 3, C.crimson);
  px.rect(c - 1, c - 1, 2, 2, C.gold);
  return px;
}

function tileStar(size) {
  const px = new Canvas(size, size, C.indigo);
  const c = size >> 1;
  px.star8(c, c, size >> 1, C.lapis);
  px.star8(c, c, (size >> 1) - 2, C.gold);
  px.diamond(c, c, 3, C.crimson);
  px.set(c, c, C.ivory);
  // mid-edge studs link tiles into a field
  px.diamond(0, c, 3, C.gold);
  px.diamond(size - 1, c, 3, C.gold);
  px.diamond(c, 0, 3, C.gold);
  px.diamond(c, size - 1, 3, C.gold);
  return px;
}

function botehShape(px, ox, oy, s, body, tip) {
  // A stylised boteh (paisley): teardrop with a curled tip, drawn on the grid.
  const u = s / 16;
  const put = (x, y, w, h, col) => px.rect(ox + Math.round(x * u), oy + Math.round(y * u), Math.max(1, Math.round(w * u)), Math.max(1, Math.round(h * u)), col);
  put(5, 0, 3, 2, tip);
  put(6, 2, 3, 2, tip);
  put(3, 2, 3, 2, body);
  put(2, 4, 5, 2, body);
  put(1, 6, 8, 5, body);
  put(2, 11, 6, 3, body);
  put(3, 14, 4, 2, body);
  put(4, 8, 2, 4, C.ivory);
  put(3, 7, 2, 2, C.gold);
}

function tileBoteh(size) {
  const px = new Canvas(size, size, C.parch);
  botehShape(px, 4, 3, 22, C.crimson, C.burgundy);
  botehShape(px, 30, 3, 22, C.lapis, C.indigo);
  botehShape(px, 4, 30, 22, C.lapis, C.indigo);
  botehShape(px, 30, 30, 22, C.crimson, C.burgundy);
  return px;
}

function tileHerati(size) {
  const px = new Canvas(size, size, C.crimson);
  const c = size >> 1;
  const draw = (cx, cy) => {
    px.diamond(cx, cy, 6, C.burgundy);
    px.diamond(cx, cy, 4, C.ivory);
    px.diamond(cx, cy, 2, C.olive);
    px.rect(cx - 1, cy - 1, 2, 2, C.gold);
    // four leaves
    px.rect(cx - 8, cy - 1, 3, 2, C.olive);
    px.rect(cx + 5, cy - 1, 3, 2, C.olive);
    px.rect(cx - 1, cy - 8, 2, 3, C.olive);
    px.rect(cx - 1, cy + 5, 2, 3, C.olive);
  };
  draw(c, c);
  draw(0, 0);
  draw(size - 1, 0);
  draw(0, size - 1);
  draw(size - 1, size - 1);
  return px;
}

/* ------------------------------------------------------------ borders ------ */
/* 64px-wide, seamless left↔right strips of traditional border patterns. */

function borderDiamondChain() {
  const W = 64;
  const H = 10;
  const px = new Canvas(W, H, C.maroon);
  px.rect(0, 0, W, 1, C.burgundy);
  px.rect(0, H - 1, W, 1, C.burgundy);
  for (let x = 0; x < W; x += 8) {
    px.diamond(x + 4, (H >> 1) - 1, 3, C.turq);
    px.diamond(x + 4, (H >> 1) - 1, 1, C.ivory);
    px.set(x, (H >> 1) - 1, C.gold);
  }
  return px;
}

function borderReciprocal() {
  const W = 64;
  const H = 12;
  const px = new Canvas(W, H, C.lapis);
  px.rect(0, 0, W, 2, C.indigo);
  px.rect(0, H - 2, W, 2, C.indigo);
  for (let x = 0; x < W; x += 10) {
    px.diamond(x + 5, 6, 5, C.ivory);
    px.diamond(x + 5, 6, 3, C.crimson);
    px.rect(x + 4, 5, 2, 2, C.gold);
    px.rect(x, 5, 2, 2, C.turq);
  }
  return px;
}

function cornerTack() {
  const px = new Canvas(12, 12); // transparent ground
  px.diamond(5, 5, 5, C.gold);
  px.diamond(5, 5, 4, C.crimson);
  px.diamond(5, 5, 2, C.ivory);
  px.set(5, 5, C.turq);
  return px;
}

function borderMeander() {
  const W = 64;
  const H = 12;
  const px = new Canvas(W, H, C.olive);
  px.rect(0, 0, W, 2, C.pine);
  px.rect(0, H - 2, W, 2, C.pine);
  for (let x = 0; x < W; x += 16) {
    px.rect(x + 2, 3, 10, 2, C.gold);
    px.rect(x + 10, 3, 2, 6, C.gold);
    px.rect(x + 4, 7, 8, 2, C.gold);
    px.rect(x + 4, 5, 2, 2, C.ivory);
  }
  return px;
}

/* -------------------------------------------------------------- output ----- */
const OUT = path.join(__dirname, '..', 'public', 'assets', 'persian');
fs.mkdirSync(OUT, { recursive: true });

const written = [];
const GAL = [];
function save(name, canvas) {
  const file = path.join(OUT, name);
  fs.writeFileSync(file, canvas.toPNG());
  written.push([name, fs.statSync(file).size]);
  GAL.push({ name, canvas });
}

/** Optional nearest-neighbour montage for visual review: `--preview`. */
function montage(list, scale, perRow) {
  const pad = 4 * scale;
  const cellW = Math.max(...list.map((i) => i.canvas.w)) * scale + pad;
  const cellH = Math.max(...list.map((i) => i.canvas.h)) * scale + pad;
  const rows = Math.ceil(list.length / perRow);
  const out = new Canvas(perRow * cellW, rows * cellH, '#101010');
  list.forEach((item, i) => {
    const cx = (i % perRow) * cellW + pad / 2;
    const cy = Math.floor(i / perRow) * cellH + pad / 2;
    for (let y = 0; y < item.canvas.h; y += 1) {
      for (let x = 0; x < item.canvas.w; x += 1) {
        const ii = (y * item.canvas.w + x) * 4;
        const col = rgbHex(item.canvas.data[ii], item.canvas.data[ii + 1], item.canvas.data[ii + 2]);
        for (let sy = 0; sy < scale; sy += 1) {
          for (let sx = 0; sx < scale; sx += 1) out.set(cx + x * scale + sx, cy + y * scale + sy, col);
        }
      }
    }
  });
  return out;
}

const RUGS = [
  ['rug-kashan.png', [C.burgundy, C.crimson, C.lapis, C.gold, C.ivory, C.turq, C.goldLight, C.maroon, C.cobalt], 3],
  ['rug-isfahan.png', [C.indigo, C.lapis, C.turq, C.turqBright, C.ivory, C.gold, C.cobalt, C.teal, C.cream], 5],
  ['rug-qashqai.png', [C.crimson, C.terra, C.gold, C.olive, C.ivory, C.burgundy, C.rust, C.goldLight, C.emerald], 7],
  ['rug-tabriz.png', [C.burgundy, C.rose, C.turq, C.lapis, C.ivory, C.dusty, C.gold, C.crimson], 2],
  ['rug-bakhtiari.png', [C.terra, C.emerald, C.gold, C.walnut, C.ivory, C.crimson, C.olive, C.brass], 4],
  ['rug-garden.png', [C.turq, C.emerald, C.rose, C.gold, C.ivory, C.lapis, C.turqBright, C.olive], 6],
];

for (const [name, pal, shift] of RUGS) save(name, framedRug(88, pal, shift, 7));

save('tile-diamond.png', tileDiamond(44));
save('tile-star.png', tileStar(44));
save('tile-boteh.png', tileBoteh(56));
save('tile-herati.png', tileHerati(44));
save('border-diamond-chain.png', borderDiamondChain());
save('border-reciprocal.png', borderReciprocal());
save('border-meander.png', borderMeander());
save('corner-tack.png', cornerTack());

// Subtle semi-transparent washes for repeating page/section grounds.
save('wash-herati.png', wash(tileHerati(56), 20));
save('wash-diamond.png', wash(tileDiamond(52), 16));
save('wash-boteh.png', wash(tileBoteh(64), 18));
save('wash-star.png', wash(tileStar(52), 14));

for (const [name, size] of written) console.log(String(size).padStart(6), name);
console.log('total', written.length, 'assets →', OUT);

if (process.argv.includes('--preview')) {
  const preview = path.join(__dirname, '_preview.png');
  fs.writeFileSync(preview, montage(GAL, 3, 4).toPNG());
  console.log('preview →', preview);
}
