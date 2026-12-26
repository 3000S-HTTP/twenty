/**
 * Theme switching. Twelve explicit choices — light, dark, monochrome,
 * monochrome-dark, cherry (a dark, rich cherry look), Chrome Silver (a
 * glossy pixel-chrome theme), Christmas (a cozy evergreen palette),
 * Persian Vintage (aged parchment, lapis and terracotta), Pride White (a clean,
 * bright white surface), Pride Black (a true-black surface) and '94-'98 (a bold
 * cobalt woodcut/linocut print in blue and ivory), and DOOM (engraved armor,
 * Latverian stone, antique gold and emerald energy). The array
 * order is the selector order: it fills a two-column grid row by row, so it
 * must stay exact.
 *
 * There is no "system" theme and no prefers-color-scheme behaviour: a saved
 * preference is always applied, and the app never follows the device setting.
 * The chosen theme is stored locally and applied to <html data-theme="...">.
 */

const STORAGE_KEY = 'twenty_theme';
const DOOM_MODE_KEY = 'twenty_doom_mode';

/* Every entry also carries a small preview palette. The Settings selector
   paints a miniature post card from these exact surfaces and accents, so each
   preview shows the real background, card, ink, border and button colours of
   its theme instead of a generic set of stripes. Every theme — including the
   two Pride themes — shares the same pixel typeface. */
const PIXEL_FONT = '"Pixelify Sans", "RooyinFree", sans-serif';

export const THEMES = [
  {
    id: 'light',
    labelKey: 'settings.theme.light',
    colors: ['#fbf4e4', '#2f57a8', '#23213a'],
    meta: '#fbf4e4',
    preview: {
      bg: '#fbf4e4', card: '#fffdf7', ink: '#23213a', muted: '#68617e',
      line: '#23213a', accent: '#2f57a8', accent2: '#4a6cc4', accentInk: '#fffdf7',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'dark',
    labelKey: 'settings.theme.dark',
    colors: ['#151623', '#ef7d57', '#f2f2f6'],
    meta: '#151623',
    preview: {
      bg: '#14162a', card: '#232741', ink: '#eceefb', muted: '#a4aad0',
      line: '#3c4270', accent: '#f0875f', accent2: '#f4c877', accentInk: '#1a1b2c',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'mono',
    labelKey: 'settings.theme.mono',
    colors: ['#f2f2f2', '#262626', '#0e0e0e'],
    meta: '#f2f2f2',
    preview: {
      bg: '#f2f2f2', card: '#ffffff', ink: '#0e0e0e', muted: '#5d5d5d',
      line: '#0e0e0e', accent: '#262626', accent2: '#000000', accentInk: '#ffffff',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'mono-dark',
    labelKey: 'settings.theme.monoDark',
    colors: ['#151515', '#e8e8e8', '#f2f2f2'],
    meta: '#151515',
    preview: {
      bg: '#151515', card: '#1a1a1a', ink: '#f2f2f2', muted: '#9a9a9a',
      line: '#5a5a5a', accent: '#e8e8e8', accent2: '#ffffff', accentInk: '#111111',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'cherry',
    labelKey: 'settings.theme.cherry',
    colors: ['#1b060c', '#c4234a', '#ffe4e8'],
    meta: '#1b060c',
    preview: {
      bg: '#1b060c', card: '#300c17', ink: '#ffe4e8', muted: '#d69aa6',
      line: '#8e3349', accent: '#c4234a', accent2: '#ff6b85', accentInk: '#ffffff',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'iron',
    labelKey: 'settings.theme.iron',
    colors: ['#a6b0be', '#dce3ec', '#4d5664', '#161a21'],
    meta: '#a6b0be',
    preview: {
      bg: '#a6b0be', card: '#dce3ec', ink: '#161a21', muted: '#3b4350',
      line: '#4d5664', accent: '#eef2f7', accent2: '#4d5664', accentInk: '#161a21',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'christmas',
    labelKey: 'settings.theme.christmas',
    colors: ['#0b211a', '#b23a48', '#f6ecd2'],
    meta: '#0b211a',
    preview: {
      bg: '#0b211a', card: '#143a2c', ink: '#f6ecd2', muted: '#bfb394',
      line: '#3f6b52', accent: '#b23a48', accent2: '#e8c66a', accentInk: '#fff6e6',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'persian',
    labelKey: 'settings.theme.persian',
    colors: ['#f2e6c9', '#2e5f8a', '#2c2417', '#b5602f'],
    meta: '#f2e6c9',
    preview: {
      bg: '#f2e6c9', card: '#fbf3df', ink: '#2c2417', muted: '#70603e',
      line: '#b89b63', accent: '#2e5f8a', accent2: '#a65327', accentInk: '#fbf3df',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'pride-white',
    labelKey: 'settings.theme.prideWhite',
    colors: ['#ffffff', '#16181d', '#0f1115'],
    meta: '#ffffff',
    preview: {
      bg: '#ffffff', card: '#ffffff', ink: '#0f1115', muted: '#59606d',
      line: '#d3d8df', accent: '#16181d', accent2: '#3a404b', accentInk: '#ffffff',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'pride-black',
    labelKey: 'settings.theme.prideBlack',
    colors: ['#000000', '#f4f5f7', '#9da3ad'],
    meta: '#000000',
    preview: {
      bg: '#000000', card: '#101012', ink: '#f4f5f7', muted: '#9da3ad',
      line: '#2c2f35', accent: '#f4f5f7', accent2: '#d3d7de', accentInk: '#0a0a0b',
      font: PIXEL_FONT,
    },
  },
  {
    /* '94-'98 — a bold two-ink woodcut print: a cobalt field with ivory paper
       panels, carved deep-blue linework and white-cut outlines. The decorative
       band and textures live only under [data-theme='bluecut']. */
    id: 'bluecut',
    labelKey: 'settings.theme.bluecut',
    colors: ['#0D70B5', '#075A9C', '#F5F0DF'],
    meta: '#0D70B5',
    preview: {
      bg: '#0D70B5', card: '#F5F0DF', ink: '#083f6e', muted: '#3a6488',
      line: '#075A9C', accent: '#075A9C', accent2: '#0A66AC', accentInk: '#F5F0DF',
      font: PIXEL_FONT,
    },
  },
  {
    id: 'doom',
    labelKey: 'settings.theme.doom',
    colors: ['#101719', '#b8c6c7', '#54d9a0', '#cbb577'],
    meta: '#101719',
    preview: {
      bg: '#101719', card: '#202a2e', ink: '#e5ece9', muted: '#aebebb',
      line: '#718783', accent: '#54d9a0', accent2: '#85ebbe', accentInk: '#0c2119',
      font: PIXEL_FONT,
    },
  },
];

const IDS = new Set(THEMES.map((theme) => theme.id));

/* The default (no saved value) is Light. Renamed ids are upgraded here, and
   only for the theme key — no other setting is ever touched:
   1. a stored "system" preference (or anything unknown) falls back to Light;
   2. an old OLED id is upgraded to its renamed Pride id, and the old amber id
      is upgraded to Cherry, so nobody loses their chosen theme. */
const RENAMED_THEMES = {
  'oled-white': 'pride-white',
  'oled-black': 'pride-black',
  amber: 'cherry',
};

function readStored() {
  try {
    let value = localStorage.getItem(STORAGE_KEY);
    if (value && RENAMED_THEMES[value]) {
      value = RENAMED_THEMES[value];
      try { localStorage.setItem(STORAGE_KEY, value); } catch { /* ignore */ }
    }
    if (value === 'system' || !IDS.has(value)) {
      try { localStorage.setItem(STORAGE_KEY, 'light'); } catch { /* ignore */ }
      return 'light';
    }
    return value;
  } catch {
    return 'light';
  }
}

let current = readStored();
let doomMode = 'dark';
try { if (localStorage.getItem(DOOM_MODE_KEY) === 'light') doomMode = 'light'; } catch { /* device storage can be unavailable */ }

export function getDoomMode() { return doomMode; }

function paintDoomMode() {
  const root = document.documentElement;
  if (current === 'doom') root.dataset.doomMode = doomMode;
  else delete root.dataset.doomMode;
  document.querySelectorAll('[data-doom-toggle]').forEach((button) => {
    button.setAttribute('aria-checked', String(doomMode === 'light'));
  });
}

/** A device preference belonging only to DOOM; other theme keys are untouched. */
export function setDoomMode(mode) {
  doomMode = mode === 'light' ? 'light' : 'dark';
  try { localStorage.setItem(DOOM_MODE_KEY, doomMode); } catch { /* ignore */ }
  paintDoomMode();
  if (current === 'doom') paintMeta(THEMES.find((theme) => theme.id === 'doom'));
}

function paintMeta(theme) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  meta.setAttribute('content', theme.id === 'doom' && doomMode === 'light' ? '#e9e8df' : theme.meta);
}

export function getTheme() {
  return current;
}

export function applyTheme(id) {
  const theme = THEMES.find((item) => item.id === id) || THEMES[0];
  current = theme.id;
  document.documentElement.dataset.theme = theme.id;
  paintDoomMode();
  paintMeta(theme);
  document.dispatchEvent(new CustomEvent('twenty:theme', { detail: { theme: current } }));
}

export function setTheme(id) {
  applyTheme(id);
  try {
    localStorage.setItem(STORAGE_KEY, current);
  } catch {
    /* storage can be unavailable */
  }
}

/** Apply the stored theme at boot. No media queries: the choice is manual. */
export function initTheme() {
  applyTheme(current);
}
