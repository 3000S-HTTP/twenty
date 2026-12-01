/**
 * Theme switching. Eight choices: follow the system, light, dark, monochrome,
 * monochrome-dark, amber (a warm retro-terminal look), Christmas (a cozy
 * evergreen palette) and Iron Silver (a mid-tone brushed-steel metallic look).
 * The chosen theme is stored locally and applied to <html data-theme="...">;
 * "system" removes the attribute and lets the CSS media query decide.
 */

const STORAGE_KEY = 'twenty_theme';

export const THEMES = [
  { id: 'system', labelKey: 'settings.theme.system', colors: ['#fbf4e4', '#b13e53', '#23213a'], meta: { light: '#fbf4e4', dark: '#151623' } },
  { id: 'light', labelKey: 'settings.theme.light', colors: ['#fbf4e4', '#b13e53', '#23213a'], meta: '#fbf4e4' },
  { id: 'dark', labelKey: 'settings.theme.dark', colors: ['#151623', '#ef7d57', '#f2f2f6'], meta: '#151623' },
  { id: 'mono', labelKey: 'settings.theme.mono', colors: ['#f2f2f2', '#262626', '#0e0e0e'], meta: '#f2f2f2' },
  { id: 'mono-dark', labelKey: 'settings.theme.monoDark', colors: ['#151515', '#e8e8e8', '#f2f2f2'], meta: '#151515' },
  { id: 'amber', labelKey: 'settings.theme.amber', colors: ['#140d04', '#ffb347', '#ffd9a0'], meta: '#140d04' },
  { id: 'christmas', labelKey: 'settings.theme.christmas', colors: ['#0b211a', '#b23a48', '#f6ecd2'], meta: '#0b211a' },
  { id: 'iron', labelKey: 'settings.theme.iron', colors: ['#68737d', '#4e5963', '#151e26', '#d8e0e6'], meta: '#68737d' },
];

const IDS = new Set(THEMES.map((theme) => theme.id));

function readStored() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return IDS.has(value) ? value : 'system';
  } catch {
    return 'system';
  }
}

let current = readStored();

function paintMeta(theme) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  if (theme.id === 'system') {
    const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    meta.setAttribute('content', dark ? theme.meta.dark : theme.meta.light);
  } else {
    meta.setAttribute('content', theme.meta);
  }
}

export function getTheme() {
  return current;
}

export function applyTheme(id) {
  const theme = THEMES.find((item) => item.id === id) || THEMES[0];
  current = theme.id;
  const root = document.documentElement;
  if (theme.id === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = theme.id;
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

/** Apply the stored theme at boot. */
export function initTheme() {
  applyTheme(current);
  if (window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (current === 'system') paintMeta(THEMES[0]); };
    if (media.addEventListener) media.addEventListener('change', onChange);
    else if (media.addListener) media.addListener(onChange);
  }
}