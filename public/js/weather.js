/**
 * Pixel Weather — optional, per-post mood.
 *
 * A post may carry a single mood key ('' = None, the default). It is a
 * presentation-only field: it never changes the post's media, caption,
 * visibility or any other data. Everything here is lightweight — a few CSS
 * layers and small inline pixel SVG glyphs, no images, no audio, and the only
 * animation is subtle and fully disabled under `prefers-reduced-motion`.
 */
import { el } from './ui.js';
import { t } from './i18n.js';

/** The moods a post can carry. Keep in sync with shared/postdna.js. */
export const WEATHER_MOODS = Object.freeze([
  'sunny', 'rainy', 'cloudy', 'foggy', 'snowy',
  'stormy', 'windy', 'night', 'sunset', 'clear',
]);

export function weatherLabel(mood) {
  return mood ? t(`weather.${mood}`) : t('weather.none');
}

/** Options for a select: None first, then every mood. */
export function weatherSelectOptions() {
  return ['', ...WEATHER_MOODS];
}

/**
 * A tiny 7×7 pixel glyph per mood, drawn with fill rects so it stays crisp and
 * theme-independent. `currentColor` lets the surrounding text colour show
 * through, so contrast always follows the active theme.
 */
function moodGlyph(mood) {
  // Build the SVG markup by hand as a string (set via innerHTML on a wrapper).
  const wrap = el('span', { class: 'weather-glyph', 'aria-hidden': 'true' });
  const cells = PIXEL_MOODS[mood] || PIXEL_MOODS.clear;
  let markup = '<svg viewBox="0 0 11 11" width="11" height="11" shape-rendering="crispEdges">';
  for (const [x, y, w, h] of cells) {
    markup += `<rect x="${x}" y="${y}" width="${w}" height="${h}" />`;
  }
  markup += '</svg>';
  wrap.innerHTML = markup;
  return wrap;
}

/* Each mood as a list of [x, y, w, h] pixel rects on an 11×11 grid. */
const PIXEL_MOODS = {
  sunny: [[5, 1, 1, 9], [1, 5, 9, 1], [2, 2, 1, 1], [8, 2, 1, 1], [2, 8, 1, 1], [8, 8, 1, 1], [4, 4, 3, 3]],
  clear: [[5, 2, 1, 7], [2, 5, 7, 1], [4, 4, 3, 3]],
  cloudy: [[1, 6, 9, 3], [2, 4, 6, 3], [3, 3, 4, 2]],
  rainy: [[1, 3, 7, 3], [2, 1, 4, 2], [3, 7, 1, 2], [5, 7, 1, 3], [7, 7, 1, 2]],
  stormy: [[1, 2, 8, 3], [2, 0, 4, 2], [4, 5, 3, 2], [5, 7, 1, 1], [3, 8, 1, 2]],
  snowy: [[2, 0, 1, 7], [0, 3, 5, 1], [3, 8, 1, 2], [6, 8, 1, 2], [9, 8, 1, 2]],
  foggy: [[0, 3, 8, 1], [2, 5, 9, 1], [1, 7, 7, 1]],
  windy: [[0, 2, 8, 1], [3, 4, 8, 1], [0, 6, 6, 1], [7, 1, 1, 1], [9, 5, 1, 1]],
  night: [[2, 1, 4, 1], [1, 2, 1, 5], [2, 7, 4, 1], [6, 2, 1, 4], [5, 4, 1, 1], [3, 5, 5, 1], [8, 1, 1, 1], [9, 3, 1, 1]],
  sunset: [[0, 6, 11, 2], [3, 4, 5, 2], [1, 3, 1, 1], [9, 3, 1, 1], [5, 1, 1, 2]],
};

/** A small labelled chip, e.g. for the Post DNA panel or a note. */
export function weatherChip(mood, { compact = false } = {}) {
  if (!mood) return null;
  return el('span', { class: `weather-chip weather-${mood}${compact ? ' compact' : ''}` },
    moodGlyph(mood),
    el('span', { class: 'weather-chip-label', text: weatherLabel(mood) }));
}

/**
 * The decorative effect layer. It sits inside the post media wrapper, never
 * covers the image with solid colour, and is inert (`pointer-events: none`,
 * `aria-hidden`) so it can never block reading or navigation.
 */
export function weatherLayer(mood) {
  if (!mood) return null;
  const layer = el('div', { class: `weather-layer weather-${mood}`, 'aria-hidden': 'true' });
  const count = mood === 'rainy' || mood === 'stormy' || mood === 'snowy' ? 10 : 5;
  const particles = el('div', { class: 'weather-particles' });
  // Deterministic spread so the same mood looks stable across re-renders.
  for (let i = 0; i < count; i += 1) {
    const left = Math.round((i * 97) % 100);
    const delay = ((i * 7) % 10) / 10;
    const duration = 2.4 + ((i * 3) % 5) / 2;
    particles.appendChild(el('i', {
      style: {
        left: `${left}%`,
        animationDelay: `${delay}s`,
        animationDuration: `${duration}s`,
      },
    }));
  }
  layer.append(el('span', { class: 'weather-glow', 'aria-hidden': 'true' }), particles);
  return layer;
}
