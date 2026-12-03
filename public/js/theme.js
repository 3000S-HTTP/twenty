/**
 * Theme switching. Eight explicit choices — light, dark, monochrome,
 * monochrome-dark, amber (a warm retro-terminal look), Iron Silver (a
 * gothic-knight pixel-chrome theme), Christmas (a cozy evergreen palette) and
 * Persian Vintage (aged parchment, lapis and terracotta). The array order is the
 * selector order: it fills a two-column grid row by row, so it must stay exact.
 *
 * There is no "system" theme and no prefers-color-scheme behaviour: a saved
 * preference is always applied, and the app never follows the device setting.
 * The chosen theme is stored locally and applied to <html data-theme="...">.
 */

const STORAGE_KEY = 'twenty_theme';

export const THEMES = [
  { id: 'light', labelKey: 'settings.theme.light', colors: ['#fbf4e4', '#b13e53', '#23213a'], meta: '#fbf4e4' },
  { id: 'dark', labelKey: 'settings.theme.dark', colors: ['#151623', '#ef7d57', '#f2f2f6'], meta: '#151623' },
  { id: 'mono', labelKey: 'settings.theme.mono', colors: ['#f2f2f2', '#262626', '#0e0e0e'], meta: '#f2f2f2' },
  { id: 'mono-dark', labelKey: 'settings.theme.monoDark', colors: ['#151515', '#e8e8e8', '#f2f2f2'], meta: '#151515' },
  { id: 'amber', labelKey: 'settings.theme.amber', colors: ['#140d04', '#ffb347', '#ffd9a0'], meta: '#140d04' },
  { id: 'iron', labelKey: 'settings.theme.iron', colors: ['#3b414a', '#e8eef5', '#ccd4dd', '#b23a4a'], meta: '#3b414a' },
  { id: 'christmas', labelKey: 'settings.theme.christmas', colors: ['#0b211a', '#b23a48', '#f6ecd2'], meta: '#0b211a' },
  { id: 'persian', labelKey: 'settings.theme.persian', colors: ['#f2e6c9', '#2e5f8a', '#2c2417', '#b5602f'], meta: '#f2e6c9' },
];

const IDS = new Set(THEMES.map((theme) => theme.id));

/* The default (no saved value) is Light. A stored "system" preference is
   migrated to Light here — only that one key changes, never any other setting. */
function readStored() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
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

function paintMeta(theme) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  meta.setAttribute('content', theme.meta);
}

export function getTheme() {
  return current;
}

export function applyTheme(id) {
  const theme = THEMES.find((item) => item.id === id) || THEMES[0];
  current = theme.id;
  document.documentElement.dataset.theme = theme.id;
  paintMeta(theme);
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