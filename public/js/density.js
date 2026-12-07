/**
 * Layout density. A single, per-device presentation choice between the roomy
 * default ("comfortable") and a tighter "compact" layout that fits more feed
 * cards, list rows and comments on one screen — useful on small phones and for
 * people who prefer less scrolling. Nothing about the data changes: this only
 * sets <html data-density="...">, and app.css reacts to it.
 *
 * The preference is stored locally, exactly like the theme, and is applied at
 * boot so the first paint already has the chosen density.
 */

const STORAGE_KEY = 'twenty_density';

export const DENSITIES = [
  { id: 'comfortable', labelKey: 'density.comfortable' },
  { id: 'compact', labelKey: 'density.compact' },
];

const IDS = new Set(DENSITIES.map((item) => item.id));

/* Default is Comfortable; any unknown stored value falls back to it. */
function readStored() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return IDS.has(value) ? value : 'comfortable';
  } catch {
    return 'comfortable';
  }
}

let current = readStored();

export function getDensity() {
  return current;
}

export function applyDensity(id) {
  const density = IDS.has(id) ? id : 'comfortable';
  current = density;
  document.documentElement.dataset.density = density;
}

export function setDensity(id) {
  applyDensity(id);
  try {
    localStorage.setItem(STORAGE_KEY, current);
  } catch {
    /* storage can be unavailable */
  }
}

/** Apply the stored density at boot. */
export function initDensity() {
  applyDensity(current);
}
