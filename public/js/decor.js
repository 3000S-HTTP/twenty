/**
 * Theme signature decorations for the top bar.
 *
 * Both pieces are inline SVG (no external images, no dependencies) and are
 * shown purely by the active `data-theme` attribute, so switching themes swaps
 * them instantly and they never appear in any other theme. The container is
 * decorative only: aria-hidden and pointer-events none. In IRON SILVER the
 * sword takes its own full-width row beneath the bar so the long horizontal
 * blade is always complete and can never crowd the navigation; the Christmas
 * tree keeps its compact slot beside the wordmark.
 */

import { el } from './ui.js';

/* IRON SILVER — a ceremonial sword lying horizontally: a long brushed-steel
   blade with a central fuller and engraved ricasso, a dark gunmetal crossguard
   with a steel boss, a wire-wrapped grip and a faceted platinum pommel. It is
   purely horizontal at every size, crisp and antique rather than fantasy. */
const SWORD = `
<svg class="crest-sword" viewBox="0 0 260 34" role="presentation" focusable="false"
     shape-rendering="geometricPrecision">
  <defs>
    <linearGradient id="ironBlade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#c9d2d8"/>
      <stop offset=".07" stop-color="#f7fafc"/>
      <stop offset=".2" stop-color="#dde5ea"/>
      <stop offset=".36" stop-color="#b9c4cc"/>
      <stop offset=".47" stop-color="#93a0a9"/>
      <stop offset=".5" stop-color="#87949d"/>
      <stop offset=".53" stop-color="#93a0a9"/>
      <stop offset=".64" stop-color="#b9c4cc"/>
      <stop offset=".8" stop-color="#dde5ea"/>
      <stop offset=".93" stop-color="#f7fafc"/>
      <stop offset="1" stop-color="#c9d2d8"/>
    </linearGradient>
    <linearGradient id="ironSteelV" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#8a949d"/>
      <stop offset=".5" stop-color="#454e56"/>
      <stop offset="1" stop-color="#1b2025"/>
    </linearGradient>
    <linearGradient id="ironGuard" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#909ba4"/>
      <stop offset=".2" stop-color="#59636c"/>
      <stop offset=".5" stop-color="#2b3238"/>
      <stop offset=".8" stop-color="#3c444c"/>
      <stop offset="1" stop-color="#171b1f"/>
    </linearGradient>
    <linearGradient id="ironGrip" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#3a424a"/>
      <stop offset=".45" stop-color="#1d2226"/>
      <stop offset="1" stop-color="#0e1113"/>
    </linearGradient>
    <linearGradient id="ironPommel" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#7d8891"/>
      <stop offset=".28" stop-color="#eef3f6"/>
      <stop offset=".58" stop-color="#c2ccd3"/>
      <stop offset="1" stop-color="#6c767f"/>
    </linearGradient>
    <pattern id="ironBrush" width="7" height="2.6" patternUnits="userSpaceOnUse">
      <line x1="0" y1=".6" x2="7" y2=".6" stroke="#ffffff" stroke-width=".22" opacity=".26"/>
      <line x1="0" y1="2" x2="7" y2="2" stroke="#0b0d0f" stroke-width=".18" opacity=".2"/>
    </pattern>
    <clipPath id="ironBladeClip">
      <path d="M66 10.2 L236 15.2 L252 17 L236 18.8 L66 23.8 Z"/>
    </clipPath>
  </defs>

  <!-- blade -->
  <path d="M66 10.2 L236 15.2 L252 17 L236 18.8 L66 23.8 Z"
        fill="url(#ironBlade)" stroke="#20262b" stroke-width=".8"/>
  <g clip-path="url(#ironBladeClip)">
    <rect x="64" y="10" width="190" height="14" fill="url(#ironBrush)"/>
    <path d="M74 15.1 L228 15.9 L228 18.1 L74 18.9 Z" fill="#7c8992" opacity=".5"/>
    <path d="M74 15.1 L228 15.9" stroke="#ffffff" stroke-width=".5" opacity=".5"/>
    <path d="M70 11.6 L156 13.7" stroke="#ffffff" stroke-width=".9" opacity=".65"/>
    <path d="M150 20.7 L232 19.2" stroke="#0e1215" stroke-width=".6" opacity=".25"/>
  </g>
  <!-- ricasso engraving -->
  <path d="M70 13.3 L86 13.9 M70 20.7 L86 20.1" stroke="#e6edf1" stroke-width=".55" opacity=".45"/>
  <circle cx="80" cy="17" r="2.4" fill="none" stroke="#dfe6ea" stroke-width=".6" opacity=".5"/>
  <circle cx="80" cy="17" r=".9" fill="#eef3f6" opacity=".7"/>

  <!-- crossguard -->
  <rect x="56.5" y="2.6" width="11" height="28.8" rx="2.4"
        fill="url(#ironGuard)" stroke="#12161a" stroke-width=".8"/>
  <path d="M57.4 4 H66.6 M57.4 30 H66.6" stroke="#e0e5e9" stroke-width=".5" opacity=".4"/>
  <path d="M62 2.6 L65 0 L68 2.6 Z" fill="#8b959e"/>
  <path d="M62 31.4 L65 34 L68 31.4 Z" fill="#8b959e"/>
  <path d="M62 11.6 L67.4 17 L62 22.4 L56.6 17 Z"
        fill="url(#ironPommel)" stroke="#12161a" stroke-width=".7"/>
  <circle cx="62" cy="17" r="1.3" fill="#eef3f6"/>
  <circle cx="62" cy="17" r=".55" fill="#2b3238"/>

  <!-- grip -->
  <rect x="20" y="13.5" width="37" height="7" rx="1.6"
        fill="url(#ironGrip)" stroke="#12161a" stroke-width=".7"/>
  <g stroke="#8b95a0" stroke-width=".55" opacity=".72">
    <path d="M22.5 20.3 L25.5 13.7 M27.5 20.3 L30.5 13.7 M32.5 20.3 L35.5 13.7
             M37.5 20.3 L40.5 13.7 M42.5 20.3 L45.5 13.7"/>
  </g>
  <rect x="20" y="13.5" width="37" height="7" rx="1.6" fill="none"
        stroke="#e0e5e9" stroke-width=".35" opacity=".22"/>
  <rect x="20.5" y="12.8" width="2.6" height="8.4" rx=".9"
        fill="url(#ironSteelV)" stroke="#12161a" stroke-width=".5"/>
  <rect x="53.9" y="12.8" width="2.6" height="8.4" rx=".9"
        fill="url(#ironSteelV)" stroke="#12161a" stroke-width=".5"/>

  <!-- pommel -->
  <path d="M11 9.6 L17.5 13.3 L17.5 20.7 L11 24.4 L4.5 20.7 L4.5 13.3 Z"
        fill="url(#ironPommel)" stroke="#12161a" stroke-width=".8"/>
  <path d="M11 12.2 L15 14.6 L15 19.4 L11 21.8 L7 19.4 L7 14.6 Z"
        fill="none" stroke="#566069" stroke-width=".7" opacity=".8"/>
  <circle cx="11" cy="17" r="1.5" fill="#eef3f6"/>
  <circle cx="11" cy="17" r=".7" fill="#39424a"/>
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

/* CHRISTMAS — kept in the compact slot beside the wordmark. */
export function themeCrest() {
  return el('span', {
    class: 'theme-crest',
    'aria-hidden': 'true',
    html: TREE,
  });
}

/* IRON SILVER — the horizontal sword, rendered on its own band beneath the
   bar so the long blade is always complete and never crowds the nav. */
export function themeBand() {
  return el('span', {
    class: 'theme-band',
    'aria-hidden': 'true',
    html: SWORD,
  });
}