/**
 * Pixel flower art, ported from the My Flower reference drawing code.
 *
 * The reference painted a pixel grid onto a canvas; here the same grid, petal,
 * tint and badge functions are rendered into a crisp pixel SVG so the flowers
 * scale cleanly from the large care stage down to the ~14px name badge and
 * follow the app's theme tokens for outlines. Leaves, centres, stamens and pot
 * are unchanged by the chosen colour; only petals are tinted.
 */
import { FLOWER_SPECIES, FLOWER_COLORS } from '../../shared/flowers.js';

const ST = '#4f7a45';
const LF = '#6a9d55';
const LF2 = '#8cbd6e';
const OUTLINE = 'var(--ink)';
const T = Math.PI * 2;

function grid(w, h) {
  return {
    w, h, d: new Array(w * h).fill(null),
    p(x, y, c) {
      x = Math.round(x); y = Math.round(y);
      if (x >= 0 && y >= 0 && x < w && y < h) this.d[y * w + x] = c;
    },
    el(cx, cy, rx, ry, c, a = 0) {
      const co = Math.cos(a), si = Math.sin(a), R = Math.ceil(Math.max(rx, ry)) + 1;
      for (let y = Math.floor(cy - R); y <= cy + R; y += 1) {
        for (let x = Math.floor(cx - R); x <= cx + R; x += 1) {
          const dx = x - cx, dy = y - cy;
          const u = dx * co + dy * si, v = -dx * si + dy * co;
          if ((u / rx) ** 2 + (v / ry) ** 2 <= 1) this.p(x, y, c);
        }
      }
    },
    rect(x, y, w, h, c) {
      for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) this.p(x + i, y + j, c);
    },
    line(x0, y0, x1, y1, c) {
      const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) * 2 || 1;
      for (let i = 0; i <= n; i += 1) this.p(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, c);
    },
    quad(x0, y0, mx, my, x1, y1, c) {
      for (let i = 0; i <= 80; i += 1) {
        const t = i / 80, u = 1 - t;
        const x = u * u * x0 + 2 * u * t * mx + t * t * x1;
        const y = u * u * y0 + 2 * u * t * my + t * t * y1;
        this.p(x, y, c); this.p(x + 0.7, y, c);
      }
    },
    outline(c = OUTLINE) {
      const s = this.d.slice();
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if (!s[y * w + x] && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => (
            x + i >= 0 && x + i < w && y + j >= 0 && y + j < h && s[(y + j) * w + x + i]
          ))) this.d[y * w + x] = c;
        }
      }
    },
  };
}

function petal(g, cx, cy, a, L, W, c, mid) {
  for (let i = 0; i <= L * 3; i += 1) {
    const t = i / (L * 3), r = t * L, hw = W * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.1));
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    for (let k = -hw; k <= hw; k += 0.4) g.p(x - Math.sin(a) * k, y + Math.cos(a) * k, c);
    if (mid && t > 0.15 && t < 0.7) g.p(x, y, mid);
  }
}

const HEADS = {
  rose(g, x, y) {
    g.el(x, y, 7, 6.5, '#c9354f'); g.el(x - 3, y + 2, 3.5, 3, '#a92440'); g.el(x + 3, y + 2, 3.5, 3, '#e0536a');
    g.el(x, y - 1, 4.4, 4, '#e0536a'); g.el(x, y - 1, 3, 2.7, '#a92440'); g.el(x + 0.5, y - 1.5, 1.6, 1.4, '#e8788a');
    g.line(x - 4, y + 3, x, y + 5, '#8d1c36'); g.line(x, y + 5, x + 4, y + 3, '#8d1c36');
  },
  lilium(g, x, y) {
    for (const k of [1, 3, 5]) petal(g, x, y, -T / 4 + (k * T) / 6, 10, 2.6, '#f6a6c4', '#fde3ee');
    for (const k of [0, 2, 4]) petal(g, x, y, -T / 4 + (k * T) / 6, 11, 3.1, '#ec6a9c', '#fbd0e1');
    for (let k = 0; k < 6; k += 1) {
      const a = -T / 4 + (k * T) / 6 + 0.12;
      g.p(x + Math.cos(a) * 4, y + Math.sin(a) * 4, '#8d1c4e');
      g.p(x + Math.cos(a + 0.3) * 5, y + Math.sin(a + 0.3) * 5, '#8d1c4e');
    }
    for (const [dx, dy] of [[-5, -6], [0, -8], [5, -6]]) {
      g.line(x, y, x + dx, y + dy, '#cfe08a'); g.rect(x + dx - 1, y + dy - 1, 2, 2, '#8a4b1c');
    }
    g.el(x, y, 1.3, 1.3, '#cfe08a');
  },
  tulip(g, x, y) {
    g.el(x, y + 2, 6, 6, '#e8512f');
    petal(g, x - 3, y + 3, -T / 4 - 0.25, 10, 2.8, '#c93a22');
    petal(g, x + 3, y + 3, -T / 4 + 0.25, 10, 2.8, '#c93a22');
    petal(g, x, y + 4, -T / 4, 12, 3, '#f4764a', '#ffa273');
  },
  narcissus(g, x, y) {
    for (let k = 0; k < 6; k += 1) petal(g, x, y, -T / 4 + (k * T) / 6, 9, 3, k % 2 ? '#e7ebf2' : '#ffffff');
    g.el(x, y, 4, 3.6, '#f2b632'); g.el(x, y - 0.3, 2.4, 2, '#e8702a'); g.p(x, y - 1, '#fbe27a');
  },
  sunflower(g, x, y) {
    for (let k = 0; k < 16; k += 1) petal(g, x, y, (k * T) / 16, k % 2 ? 9 : 11, 1.7, k % 2 ? '#e59a12' : '#f8ca2a');
    g.el(x, y, 5, 5, '#6b3d1e');
    for (let j = -3; j <= 3; j += 2) for (let i = -3; i <= 3; i += 2) if (i * i + j * j < 14) g.p(x + i, y + j, '#a9702f');
  },
  geranium(g, x, y) {
    for (const [dx, dy, c] of [[-5, 1, '#d22f4c'], [5, 1, '#d22f4c'], [0, -5, '#ef4a63'], [-4, -3, '#ff7286'], [4, -3, '#ef4a63'], [0, 1, '#ff7286'], [-2, 4, '#ef4a63'], [3, 4, '#d22f4c']]) {
      for (let k = 0; k < 5; k += 1) {
        const a = -T / 4 + (k * T) / 5;
        g.el(x + dx + Math.cos(a) * 1.7, y + dy + Math.sin(a) * 1.7, 1.4, 1.4, c);
      }
      g.p(x + dx, y + dy, '#ffe28a');
    }
  },
  poppy(g, x, y) {
    g.el(x, y - 4, 6, 5, '#f04a36'); g.el(x - 5, y + 1, 5.5, 5, '#e3262b'); g.el(x + 5, y + 1, 5.5, 5, '#e3262b');
    g.el(x, y + 4, 7, 4.5, '#c51822'); g.el(x, y, 3, 2.8, '#1d2029');
    for (let k = 0; k < 8; k += 1) g.p(x + Math.cos((k * T) / 8) * 4, y + Math.sin((k * T) / 8) * 3.6, '#33222c');
    g.p(x - 1, y - 1, '#7b86a0');
  },
  iris(g, x, y) {
    petal(g, x, y, -T / 4, 11, 4, '#8f74e0', '#b7a3f0');
    petal(g, x, y, -T / 4 - 0.75, 9, 3, '#6b4fc4'); petal(g, x, y, -T / 4 + 0.75, 9, 3, '#6b4fc4');
    petal(g, x, y, T / 2 - 0.45, 10, 3, '#4f379e'); petal(g, x, y, 0.45, 10, 3, '#4f379e');
    petal(g, x, y, T / 4, 9, 3, '#6b4fc4');
    g.line(x, y, x, y + 5, '#f7d13b'); g.line(x - 4, y + 2, x - 2, y + 1, '#f7d13b'); g.line(x + 4, y + 2, x + 2, y + 1, '#f7d13b');
  },
  orchid(g, x, y) {
    petal(g, x, y, -T / 4, 10, 3, '#e7b4ec'); petal(g, x, y, T / 4 + 0.7, 9, 2.6, '#e7b4ec'); petal(g, x, y, T / 4 - 0.7, 9, 2.6, '#e7b4ec');
    g.el(x - 5.5, y - 1, 5, 4.2, '#c977d3', 0.25); g.el(x + 5.5, y - 1, 5, 4.2, '#c977d3', -0.25);
    g.el(x, y + 4, 3, 3.4, '#8a2f96'); g.el(x, y + 1, 2, 1.8, '#fff3b0'); g.p(x, y + 4, '#f7d13b');
  },
  jasmine(g, x, y) {
    for (const [dx, dy] of [[-7, 3], [0, -6], [7, 1], [-3, -1], [4, 6]]) {
      g.line(x, y + 7, x + dx, y + dy, ST);
      for (let k = 0; k < 5; k += 1) petal(g, x + dx, y + dy, -T / 4 + (k * T) / 5, 4, 1.2, '#fffdf4');
      g.p(x + dx, y + dy, '#f2b632');
    }
  },
  hyacinth(g, x, y) {
    let i = 0;
    for (let r = -9; r <= 8; r += 3) {
      const w = r < -5 ? 1 : r < 0 ? 2 : 3;
      for (let k = 0; k < w; k += 1) {
        const dx = (k - (w - 1) / 2) * 4;
        const c = ['#4a78d6', '#6f9bf0', '#355bb0'][i++ % 3];
        for (const [a, b] of [[0, 0], [-1.6, 0], [1.6, 0], [0, -1.6], [0, 1.6]]) g.el(x + dx + a, y + r + b, 1.2, 1.2, c);
        g.p(x + dx, y + r, '#dce8ff');
      }
    }
  },
  carnation(g, x, y) {
    g.rect(x - 2, y + 3, 5, 6, ST);
    for (const [r, c, n, o] of [[8, '#e2607a', 14, 0], [6, '#f07f8f', 11, 0.3], [4, '#fba7ae', 8, 0.1], [2, '#ffd0d2', 5, 0.4]]) {
      g.el(x, y - 1, r - 1, (r - 1) * 0.8, c);
      for (let k = 0; k < n; k += 1) {
        const a = o + (k * T) / n;
        g.el(x + Math.cos(a) * (r - 0.6), y - 1 + Math.sin(a) * (r - 0.6) * 0.8, 1.3, 1.3, c);
      }
    }
  },
};

const PETALS = {
  rose: 'c9354f a92440 e0536a e8788a 8d1c36',
  lilium: 'f6a6c4 fde3ee ec6a9c fbd0e1 8d1c4e',
  tulip: 'e8512f c93a22 f4764a ffa273',
  narcissus: 'e7ebf2 ffffff',
  sunflower: 'e59a12 f8ca2a f4c020',
  geranium: 'd22f4c ef4a63 ff7286',
  poppy: 'f04a36 e3262b c51822',
  iris: '8f74e0 b7a3f0 6b4fc4 4f379e',
  orchid: 'e7b4ec c977d3 8a2f96 b45bc0',
  jasmine: 'fffdf4 f4f1e4',
  hyacinth: '4a78d6 6f9bf0 355bb0 dce8ff',
  carnation: 'e2607a f07f8f fba7ae ffd0d2',
};

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h) => {
  const [r, g, b] = rgb(h);
  return 0.299 * r + 0.587 * g + 0.114 * b;
};
const hex = (a) => `#${a.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;

function tint(g, key, color) {
  const to = FLOWER_COLORS[color] && FLOWER_COLORS[color].hex;
  if (!to) return g;
  const main = { narcissus: '#eef1f6', jasmine: '#f8f6ec' }[key] || FLOWER_SPECIES[key].color;
  const base = lum(main);
  const set = new Set([
    ...PETALS[key].split(' '),
    ...(main === FLOWER_SPECIES[key].color ? [main.slice(1)] : []),
  ].map((x) => `#${x}`));
  g.d = g.d.map((c) => {
    if (!set.has(c)) return c;
    let d = ((lum(c) - base) / 255) * 1.3;
    d = Math.max(-0.45, Math.min(0.6, d));
    return hex(rgb(to).map((v) => (d > 0 ? v + (255 - v) * d : v * (1 + d))));
  });
  return g;
}

/** Build the 36x44 pixel sprite for one species, stage ('plant'|'bud'|'flower'),
 *  drooping flag and colour key. */
export function flowerSpriteGrid(species, stage, droop, color) {
  const key = FLOWER_SPECIES[species] ? species : 'rose';
  const S = FLOWER_SPECIES[key];
  const g = grid(36, 44);
  const bx = 17, by = 34;
  const tall = { plant: [17, 22], bud: [17, 17], flower: [17, 12] }[stage] || [17, 12];
  let [hx, hy] = tall;
  if (droop) { hx += stage === 'plant' ? 4 : 6; hy += stage === 'plant' ? 4 : 9; }
  g.quad(bx, by, droop ? 15 : 15.5, droop ? hy - 11 : (by + hy) / 2, hx, hy, ST);
  const L = droop ? 0.12 : -0.45;
  petal(g, 16, 31, T / 2 - L, 7.5, 2, LF, LF2);
  petal(g, 17, 31, L, 7.5, 2, LF, LF2);
  if (stage === 'plant') {
    petal(g, hx, hy + 1, droop ? 0.4 : -T / 4 - 0.6, 6, 2, LF2);
    petal(g, hx, hy + 1, droop ? 2.4 : -T / 4 + 0.6, 6, 2, LF);
  } else {
    petal(g, 16, 27, T / 2 - L, 5.5, 1.7, LF, LF2);
    if (stage === 'bud') {
      const c = S.color;
      if (key === 'jasmine') {
        for (const [dx, dy] of [[-4, 1], [0, -3], [4, 2]]) {
          g.line(hx, hy + 4, hx + dx, hy + dy, ST); g.el(hx + dx, hy + dy, 1.8, 2.6, c);
        }
      } else if (key === 'hyacinth') {
        for (let r = -4; r <= 4; r += 2.6) g.el(hx + (r % 2 ? 1 : -1), hy + r, 2, 1.8, r < 0 ? LF2 : c);
        g.el(hx, hy - 6, 1.5, 1.8, LF2);
      } else {
        const long = key === 'lilium' || key === 'iris';
        g.el(hx, hy - (long ? 2 : 0), long ? 3 : 3.8, long ? 7 : 5, c);
        if (key === 'sunflower') {
          g.el(hx, hy, 5, 4, LF);
          for (let k = -1; k <= 1; k += 1) petal(g, hx + k * 2, hy - 1, -T / 4 + k * 0.4, 6, 1.2, c);
        }
        petal(g, hx, hy + 5, -T / 4 - 0.55, 7, 1.8, ST);
        petal(g, hx, hy + 5, -T / 4 + 0.55, 7, 1.8, ST);
        g.line(hx, hy - (long ? 7 : 4), hx, hy + 1, c);
      }
    } else {
      HEADS[key](g, hx, hy);
    }
  }
  // Pot stays the same in every colour.
  g.rect(10, 34, 15, 3, '#c6ccd8');
  g.rect(11, 37, 13, 6, '#9aa3b5');
  g.rect(12, 37, 2, 6, '#dfe4ec');
  g.rect(10, 34, 15, 1, '#eef1f6');
  g.rect(12, 34, 11, 1, '#5a3a28');
  tint(g, key, color);
  g.outline(OUTLINE);
  return g;
}

/** Build the 11x11 pixel badge grid. Bud and flower use the chosen colour;
 *  plant is green leaves. */
export function flowerBadgeGrid(species, stage, color) {
  const key = FLOWER_SPECIES[species] ? species : 'rose';
  const g = grid(11, 11);
  const c = FLOWER_SPECIES[key].color;
  if (stage === 'plant') {
    g.line(5, 5, 5, 9, ST);
    petal(g, 5, 6, T / 2 + 0.7, 4.5, 1.6, LF2);
    petal(g, 5, 6, -0.7, 4.5, 1.6, LF);
  } else if (stage === 'bud') {
    g.el(5, 4, 2.4, 3.4, c);
    g.line(5, 7, 5, 9, ST);
    petal(g, 5, 8, -T / 4 - 0.8, 3.5, 1, LF);
    petal(g, 5, 8, -T / 4 + 0.8, 3.5, 1, LF);
  } else {
    for (let k = 0; k < 5; k += 1) {
      const a = -T / 4 + (k * T) / 5;
      g.el(5 + Math.cos(a) * 2.7, 5 + Math.sin(a) * 2.7, 1.9, 1.9, c);
    }
    g.el(5, 5, 1.3, 1.3, key === 'sunflower' ? '#6b3d1e' : '#f7d13b');
  }
  if (FLOWER_COLORS[color] && FLOWER_COLORS[color].hex) {
    g.d = g.d.map((x) => (x === c ? FLOWER_COLORS[color].hex : x));
  }
  g.outline(OUTLINE);
  return g;
}

const NS = 'http://www.w3.org/2000/svg';

/** Render a pixel grid as an SVG of merged horizontal runs. */
function gridToSvg(g, { className = '', label = '' } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${g.w} ${g.h}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', className);
  for (let y = 0; y < g.h; y += 1) {
    let x = 0;
    while (x < g.w) {
      const c = g.d[y * g.w + x];
      if (!c) { x += 1; continue; }
      let end = x + 1;
      while (end < g.w && g.d[y * g.w + end] === c) end += 1;
      const rect = document.createElementNS(NS, 'rect');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', String(end - x));
      rect.setAttribute('height', '1');
      rect.setAttribute('fill', c);
      svg.appendChild(rect);
      x = end;
    }
  }
  if (label) svg.setAttribute('data-label', label);
  return svg;
}

export function flowerSpriteSvg(species, stage, droop, color, className = 'flower-sprite') {
  return gridToSvg(flowerSpriteGrid(species, stage, droop, color), { className });
}

export function flowerBadgeSvg(badge, className = 'flower-badge-art') {
  if (!badge || !FLOWER_SPECIES[badge.species]) return null;
  return gridToSvg(flowerBadgeGrid(badge.species, badge.stage, badge.color), { className });
}

/** CSS background for a colour swatch: natural uses the species' own colour. */
export function flowerSwatchBackground(species, color) {
  const chosen = FLOWER_COLORS[color];
  if (chosen && chosen.hex) return chosen.hex;
  const base = (FLOWER_SPECIES[species] && FLOWER_SPECIES[species].color) || '#c9354f';
  return `conic-gradient(${base} 0 50%, #6a9d55 0)`;
}
