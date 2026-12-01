/**
 * Theme signature decorations for the top bar.
 *
 * Both pieces are inline SVG (no external images, no dependencies) and are
 * shown purely by the active `data-theme` attribute, so switching themes swaps
 * them instantly and they never appear in any other theme. The container is
 * decorative only: aria-hidden, pointer-events none, and it sits in the header
 * flow beside the wordmark, clear of navigation and account controls.
 */

import { el } from './ui.js';

/* IRON SILVER — a restrained ornamental sword: brushed steel blade, dark
   gunmetal guard and grip, a cool platinum pommel. Geometry stays crisp and
   minimalist rather than fantasy-styled. */
const SWORD = `
<svg class="crest-sword" viewBox="0 0 28 56" role="presentation" focusable="false"
     shape-rendering="geometricPrecision">
  <defs>
    <linearGradient id="crestBlade" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#727c85"/>
      <stop offset=".18" stop-color="#c7d0d6"/>
      <stop offset=".5" stop-color="#f3f6f8"/>
      <stop offset=".82" stop-color="#c7d0d6"/>
      <stop offset="1" stop-color="#646d75"/>
    </linearGradient>
    <linearGradient id="crestGuard" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#59616a"/>
      <stop offset=".45" stop-color="#2c3137"/>
      <stop offset="1" stop-color="#15181b"/>
    </linearGradient>
    <linearGradient id="crestGrip" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#121517"/>
      <stop offset=".5" stop-color="#3b4249"/>
      <stop offset="1" stop-color="#0e1113"/>
    </linearGradient>
  </defs>
  <path d="M14 1 L18.2 8 L17.4 37 L10.6 37 L9.8 8 Z" fill="url(#crestBlade)"/>
  <path d="M14 4.4 L14.5 34.5 L13.5 34.5 Z" fill="#ffffff" opacity=".55"/>
  <path d="M11.1 9.5 L11.6 35.5" stroke="#ffffff" stroke-width=".7" opacity=".32"/>
  <rect x="3" y="37" width="22" height="3.4" rx="1.4" fill="url(#crestGuard)"/>
  <rect x="3.4" y="37.4" width="21.2" height=".9" rx=".45" fill="#e0e5e9" opacity=".32"/>
  <rect x="12" y="40.4" width="4" height="10" rx="1" fill="url(#crestGrip)"/>
  <path d="M12.2 43.1 H15.8 M12.2 46.1 H15.8 M12.2 49.1 H15.8"
        stroke="#7d868f" stroke-width=".65" opacity=".75"/>
  <path d="M14 50.4 L16.5 52.9 L14 55.4 L11.5 52.9 Z" fill="#c7d0d6"/>
  <path d="M14 51.7 L15.2 52.9 L14 54.1 L12.8 52.9 Z" fill="#f3f6f8"/>
</svg>`;

/* CHRISTMAS — a cozy retro-pixel tree with a gold star, cranberry, cream and
   gold ornaments and a few tiny lights. Crisp edges keep the pixel feel. */
const TREE = `
<svg class="crest-tree" viewBox="0 0 32 52" role="presentation" focusable="false"
     shape-rendering="crispEdges">
  <rect x="14" y="45" width="4" height="5" fill="#5a3d28"/>
  <rect x="13" y="49" width="6" height="1.4" fill="#3a271b"/>
  <polygon points="16,6 23,21 9,21" fill="#2f7a57"/>
  <polygon points="16,15 26,32 6,32" fill="#26664a"/>
  <polygon points="16,27 29,45 3,45" fill="#1d513a"/>
  <polygon points="16,6 19,12 13,12" fill="#43a074" opacity=".9"/>
  <polygon points="16,15 19.5,22 12.5,22" fill="#3a9167" opacity=".7"/>
  <polygon points="16,27 20,35 12,35" fill="#2f7a57" opacity=".8"/>
  <path class="crest-star" d="M16 1 L17.5 4.4 L21.2 4.7 L18.4 7.2 L19.3 10.9 L16 8.9 L12.7 10.9 L13.6 7.2 L10.8 4.7 L14.5 4.4 Z" fill="#e8c66a"/>
  <rect x="15.2" y="5.6" width="1.6" height="1.6" fill="#fff6e6"/>
  <rect x="12.6" y="16" width="2" height="2" fill="#b23a48"/>
  <rect x="18" y="23.6" width="2" height="2" fill="#e8c66a"/>
  <rect x="9.6" y="30" width="2" height="2" fill="#f6ecd2"/>
  <rect x="21" y="29.6" width="2" height="2" fill="#b23a48"/>
  <rect x="14.8" y="35" width="2" height="2" fill="#f6ecd2"/>
  <rect x="7.6" y="39" width="2" height="2" fill="#b23a48"/>
  <rect x="23" y="40" width="2" height="2" fill="#e8c66a"/>
  <rect x="12" y="42" width="2" height="2" fill="#b23a48"/>
  <rect class="crest-light" x="11.4" y="22.6" width="1.4" height="1.4" fill="#fff6e6"/>
  <rect class="crest-light" x="19.6" y="26.4" width="1.4" height="1.4" fill="#e8c66a"/>
  <rect class="crest-light" x="16.2" y="30.4" width="1.4" height="1.4" fill="#fff6e6"/>
  <rect class="crest-light" x="9.8" y="36.4" width="1.4" height="1.4" fill="#e8c66a"/>
  <rect class="crest-light" x="21.6" y="35.4" width="1.4" height="1.4" fill="#fff6e6"/>
</svg>`;

export function themeCrest() {
  return el('span', {
    class: 'theme-crest',
    'aria-hidden': 'true',
    html: SWORD + TREE,
  });
}