const STORAGE_KEY = 'twenty_font';

export const FONTS = [
  { id: 'departure', labelKey: 'settings.font.departure' },
  { id: 'jersey', labelKey: 'settings.font.jersey' },
];

const IDS = new Set(FONTS.map((font) => font.id));

function readStored() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return IDS.has(value) ? value : 'departure';
  } catch {
    return 'departure';
  }
}

let current = readStored();

export function getFont() {
  return current;
}

export function applyFont(id) {
  const font = FONTS.find((item) => item.id === id) || FONTS[0];
  current = font.id;
  const root = document.documentElement;
  if (font.id === 'departure') root.removeAttribute('data-font');
  else root.dataset.font = font.id;
}

export function setFont(id) {
  applyFont(id);
  try {
    localStorage.setItem(STORAGE_KEY, current);
  } catch {}
}

export function initFont() {
  applyFont(current);
}
