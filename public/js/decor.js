/**
 * Theme signature decorations for the top bar.
 *
 * Both pieces are inline SVG (no external images, no dependencies) and are
 * shown purely by the active `data-theme` attribute, so switching themes swaps
 * them instantly and they never appear in any other theme. The container is
 * decorative only: aria-hidden and pointer-events none. In IRON SILVER the
 * ceremonial sword takes its own full-width row beneath the bar so the long
 * horizontal blade and its flanking ornaments are always complete and can
 * never crowd the navigation; the Christmas tree keeps its compact slot beside
 * the wordmark.
 */

import { el } from './ui.js';
import { doomModeControl } from './doom.js';

/* IRON SILVER — a ceremonial Gothic longsword drawn as true pixel art on a 2px
   grid: a broad stepped blade with flat chrome bands, a tall gunmetal crossguard
   set with a cherry cabochon, a wire-wrapped grip and a faceted pommel. Matching
   pixel emblems flank it — a tapered rail, a Gothic cross and a diamond finial —
   so the whole band reads as one hand-built pixel illustration. Silver dominates;
   cherry appears only as tiny inset pixels. Everything is one inline SVG, so it
   stays symmetrical and never distorts: it simply scales, always horizontal, on
   any screen size. The canvas is widened symmetrically around the sword so both
   flanks keep an equal, clearly visible 40px breathing gap (in viewBox units)
   from the blade; the gap scales with the drawing, so it survives every width. */
const SWORD = `
<svg class="crest-sword" viewBox="0 0 574 64" role="presentation" focusable="false"
     shape-rendering="crispEdges">
  <defs>
    <!-- One flanking emblem, drawn facing the centre. The right side reuses it
         mirrored, so the whole display is exactly symmetrical. Every edge sits
         on the 2px pixel grid. -->
    <g id="ironFlank">
      <!-- heraldic shield with a cherry cross -->
      <rect x="28" y="16" width="20" height="4" fill="#12161a"/>
      <rect x="24" y="20" width="28" height="20" fill="#12161a"/>
      <rect x="28" y="40" width="20" height="6" fill="#12161a"/>
      <rect x="32" y="46" width="12" height="4" fill="#12161a"/>
      <rect x="36" y="50" width="4" height="2" fill="#12161a"/>
      <rect x="30" y="18" width="16" height="4" fill="#cfd8e1"/>
      <rect x="26" y="22" width="24" height="16" fill="#cfd8e1"/>
      <rect x="30" y="38" width="16" height="6" fill="#cfd8e1"/>
      <rect x="34" y="44" width="8" height="4" fill="#cfd8e1"/>
      <rect x="36" y="48" width="4" height="2" fill="#cfd8e1"/>
      <rect x="26" y="22" width="2" height="16" fill="#f4f8fb"/>
      <rect x="37" y="22" width="2" height="18" fill="#6d7783"/>
      <rect x="30" y="29" width="16" height="4" fill="#6d7783"/>
      <rect x="38" y="30" width="2" height="2" fill="#b23a4a"/>

      <!-- fleur-de-lis -->
      <rect x="65" y="18" width="6" height="24" fill="#12161a"/>
      <rect x="66" y="20" width="4" height="20" fill="#cfd8e1"/>
      <rect x="66" y="20" width="1" height="20" fill="#f4f8fb"/>
      <rect x="66" y="14" width="4" height="4" fill="#12161a"/>
      <rect x="67" y="15" width="2" height="3" fill="#cfd8e1"/>
      <rect x="55" y="20" width="7" height="8" fill="#12161a"/>
      <rect x="56" y="21" width="5" height="6" fill="#cfd8e1"/>
      <rect x="56" y="26" width="9" height="8" fill="#12161a"/>
      <rect x="57" y="27" width="8" height="6" fill="#cfd8e1"/>
      <rect x="74" y="20" width="7" height="8" fill="#12161a"/>
      <rect x="75" y="21" width="5" height="6" fill="#cfd8e1"/>
      <rect x="71" y="26" width="9" height="8" fill="#12161a"/>
      <rect x="71" y="27" width="8" height="6" fill="#cfd8e1"/>
      <rect x="61" y="36" width="14" height="4" fill="#12161a"/>
      <rect x="62" y="37" width="12" height="2" fill="#8f9aa6"/>
      <rect x="67" y="29" width="2" height="2" fill="#b23a4a"/>

      <!-- Gothic cross with a cherry core -->
      <rect x="92" y="12" width="8" height="40" fill="#12161a"/>
      <rect x="93" y="14" width="6" height="36" fill="#4a535e"/>
      <rect x="93" y="14" width="1" height="36" fill="#cfd8e1"/>
      <rect x="84" y="28" width="24" height="8" fill="#12161a"/>
      <rect x="85" y="29" width="22" height="6" fill="#4a535e"/>
      <rect x="85" y="29" width="22" height="1" fill="#cfd8e1"/>
      <rect x="95" y="31" width="2" height="2" fill="#d4556a"/>
      <rect x="90" y="10" width="12" height="2" fill="#cfd8e1"/>
      <rect x="90" y="52" width="12" height="2" fill="#cfd8e1"/>
      <rect x="82" y="26" width="2" height="12" fill="#cfd8e1"/>
      <rect x="108" y="26" width="2" height="12" fill="#cfd8e1"/>

      <!-- tapered steel rail with rivets -->
      <rect x="110" y="31" width="32" height="2" fill="#8f9aa6"/>
      <rect x="110" y="31" width="32" height="1" fill="#dfe7ee"/>
      <rect x="110" y="28" width="2" height="8" fill="#4a535e"/>
      <rect x="118" y="30" width="2" height="4" fill="#dfe7ee"/>
      <rect x="126" y="30" width="2" height="4" fill="#dfe7ee"/>
      <rect x="134" y="30" width="2" height="4" fill="#dfe7ee"/>
    </g>
  </defs>

  <!-- symmetric ornamentation framing the blade: each flank is pushed 40 units
       clear of the sword so the three elements read independently. The left
       flank moves out by 22, the right by 36, which equalises the gaps around
       the off-centre blade without touching the sword itself. -->
  <use href="#ironFlank" transform="translate(-22 0)"/>
  <use href="#ironFlank" transform="translate(596 0) scale(-1 1)"/>

  <!-- main sword, horizontal and centred -->
  <g>
    <!-- broad blade body with flat chrome bands -->
    <rect x="232" y="22" width="134" height="20" fill="#cfd8e1"/>
    <rect x="232" y="22" width="134" height="4" fill="#f4f8fb"/>
    <rect x="232" y="26" width="134" height="2" fill="#e5ecf3"/>
    <rect x="232" y="39" width="134" height="3" fill="#8f9aa6"/>
    <rect x="240" y="29" width="118" height="6" fill="#6d7783"/>
    <rect x="240" y="31" width="118" height="2" fill="#4a535e"/>
    <rect x="240" y="29" width="118" height="1" fill="#8f9aa6"/>
    <!-- stepped taper to the point -->
    <rect x="366" y="23" width="16" height="18" fill="#cfd8e1"/>
    <rect x="366" y="23" width="16" height="3" fill="#f4f8fb"/>
    <rect x="382" y="24" width="12" height="16" fill="#cfd8e1"/>
    <rect x="382" y="24" width="12" height="2" fill="#f4f8fb"/>
    <rect x="394" y="26" width="8" height="12" fill="#cfd8e1"/>
    <rect x="394" y="26" width="8" height="2" fill="#f4f8fb"/>
    <rect x="402" y="28" width="6" height="8" fill="#cfd8e1"/>
    <rect x="402" y="28" width="6" height="1" fill="#f4f8fb"/>
    <rect x="408" y="30" width="4" height="4" fill="#cfd8e1"/>
    <rect x="412" y="31" width="2" height="2" fill="#eef4fa"/>
    <!-- ricasso engraving: a tiny cherry cross -->
    <rect x="238" y="24" width="2" height="16" fill="#b23a4a"/>
    <rect x="234" y="31" width="10" height="2" fill="#b23a4a"/>
    <rect x="239" y="32" width="1" height="1" fill="#f4f8fb"/>

    <!-- tall crossguard -->
    <rect x="216" y="8" width="16" height="48" fill="#12161a"/>
    <rect x="218" y="10" width="12" height="44" fill="#4a535e"/>
    <rect x="218" y="10" width="2" height="44" fill="#cfd8e1"/>
    <rect x="212" y="8" width="24" height="4" fill="#cfd8e1"/>
    <rect x="212" y="52" width="24" height="4" fill="#cfd8e1"/>
    <rect x="216" y="8" width="16" height="1" fill="#f4f8fb"/>
    <!-- engraved cap lines, cherry studs and platinum rivets -->
    <rect x="214" y="9" width="20" height="1" fill="#8f9aa6"/>
    <rect x="214" y="54" width="20" height="1" fill="#8f9aa6"/>
    <rect x="224" y="9" width="2" height="2" fill="#b23a4a"/>
    <rect x="224" y="53" width="2" height="2" fill="#b23a4a"/>
    <rect x="226" y="16" width="2" height="2" fill="#dfe7ee"/>
    <rect x="226" y="46" width="2" height="2" fill="#dfe7ee"/>
    <!-- cherry cabochon at the guard's heart -->
    <rect x="223" y="26" width="4" height="12" fill="#7e2735"/>
    <rect x="221" y="29" width="8" height="6" fill="#b23a4a"/>
    <rect x="224" y="30" width="2" height="2" fill="#d4556a"/>

    <!-- wire-wrapped grip -->
    <rect x="184" y="26" width="34" height="12" fill="#12161a"/>
    <rect x="185" y="27" width="32" height="10" fill="#2b323b"/>
    <rect x="185" y="27" width="32" height="1" fill="#4a535e"/>
    <rect x="189" y="27" width="2" height="10" fill="#5f6a76"/>
    <rect x="195" y="27" width="2" height="10" fill="#5f6a76"/>
    <rect x="201" y="27" width="2" height="10" fill="#5f6a76"/>
    <rect x="207" y="27" width="2" height="10" fill="#5f6a76"/>
    <rect x="213" y="27" width="2" height="10" fill="#5f6a76"/>
    <rect x="181" y="25" width="4" height="14" fill="#cfd8e1"/>
    <rect x="217" y="25" width="3" height="14" fill="#cfd8e1"/>

    <!-- faceted pommel with a cherry inset -->
    <rect x="160" y="26" width="20" height="12" fill="#12161a"/>
    <rect x="164" y="22" width="12" height="20" fill="#12161a"/>
    <rect x="162" y="27" width="16" height="10" fill="#cfd8e1"/>
    <rect x="166" y="23" width="8" height="18" fill="#cfd8e1"/>
    <rect x="166" y="23" width="2" height="18" fill="#f4f8fb"/>
    <rect x="170" y="29" width="4" height="6" fill="#8f9aa6"/>
    <rect x="171" y="31" width="2" height="2" fill="#b23a4a"/>
  </g>
</svg>`;

/* PERSIAN VINTAGE — a wide carpet-and-garden frieze: a tiled mihrab arch at the
   centre, cypress trees, a long-haired Persian cat on a kilim, a copper samovar
   with tea, pomegranates, a nightingale, roses, boteh paisleys and a woven tile
   border. Every shape is a rect or a stepped polygon on the 2px grid, so the
   whole scene stays crisp pixel art at any size. */
const PERSIAN_BAND = `
<svg class="crest-persian" viewBox="0 0 720 116" role="presentation" focusable="false"
     shape-rendering="crispEdges">
  <defs>
    <pattern id="pTile" width="24" height="10" patternUnits="userSpaceOnUse">
      <rect width="24" height="10" fill="#234a6d"/>
      <rect x="0" y="0" width="8" height="10" fill="#2f8f8a"/>
      <rect x="8" y="0" width="8" height="10" fill="#a83a3a"/>
      <rect x="16" y="0" width="8" height="10" fill="#c99a2e"/>
      <rect x="2" y="3" width="4" height="4" fill="#f6ecd2"/>
      <rect x="10" y="3" width="4" height="4" fill="#f6ecd2"/>
      <rect x="18" y="3" width="4" height="4" fill="#f6ecd2"/>
    </pattern>

    <g id="pMedallion">
      <rect x="16" y="0" width="8" height="4" fill="#2e5f8a"/>
      <rect x="8" y="4" width="24" height="4" fill="#2e5f8a"/>
      <rect x="4" y="8" width="32" height="8" fill="#2f8f8a"/>
      <rect x="0" y="16" width="40" height="8" fill="#2e5f8a"/>
      <rect x="4" y="24" width="32" height="8" fill="#2f8f8a"/>
      <rect x="8" y="32" width="24" height="4" fill="#2e5f8a"/>
      <rect x="16" y="36" width="8" height="4" fill="#2e5f8a"/>
      <rect x="14" y="14" width="12" height="12" fill="#f6ecd2"/>
      <rect x="18" y="18" width="4" height="4" fill="#a83a3a"/>
      <rect x="16" y="8" width="8" height="2" fill="#c99a2e"/>
      <rect x="16" y="38" width="8" height="2" fill="#c99a2e"/>
    </g>

    <g id="pBoteh">
      <rect x="6" y="0" width="4" height="2" fill="#6d2431"/>
      <rect x="8" y="2" width="2" height="2" fill="#6d2431"/>
      <rect x="4" y="2" width="2" height="2" fill="#6d2431"/>
      <rect x="3" y="4" width="8" height="2" fill="#a83a3a"/>
      <rect x="2" y="6" width="10" height="10" fill="#a83a3a"/>
      <rect x="3" y="16" width="8" height="4" fill="#a83a3a"/>
      <rect x="5" y="20" width="4" height="2" fill="#a83a3a"/>
      <rect x="4" y="8" width="2" height="6" fill="#f6ecd2"/>
      <rect x="6" y="6" width="2" height="2" fill="#c99a2e"/>
      <rect x="9" y="12" width="2" height="2" fill="#6d2431"/>
    </g>

    <g id="pCypress">
      <rect x="11" y="0" width="4" height="4" fill="#3f6b4a"/>
      <rect x="9" y="4" width="8" height="4" fill="#3f6b4a"/>
      <rect x="7" y="8" width="12" height="6" fill="#2f5639"/>
      <rect x="5" y="14" width="16" height="8" fill="#3f6b4a"/>
      <rect x="7" y="22" width="12" height="8" fill="#2f5639"/>
      <rect x="5" y="30" width="16" height="8" fill="#3f6b4a"/>
      <rect x="7" y="38" width="12" height="8" fill="#2f5639"/>
      <rect x="9" y="46" width="8" height="6" fill="#3f6b4a"/>
      <rect x="11" y="52" width="4" height="16" fill="#5a3d28"/>
      <rect x="9" y="66" width="8" height="2" fill="#4a3020"/>
      <rect x="13" y="6" width="2" height="40" fill="#5f8a5f"/>
      <rect x="11" y="20" width="2" height="2" fill="#c99a2e"/>
      <rect x="15" y="34" width="2" height="2" fill="#c99a2e"/>
    </g>

    <g id="pCat">
      <!-- ears -->
      <polygon points="14,8 18,0 22,8" fill="#4a3020"/>
      <polygon points="30,8 34,0 38,8" fill="#4a3020"/>
      <polygon points="16,8 18,3 20,8" fill="#d9a6a6"/>
      <polygon points="32,8 34,3 36,8" fill="#d9a6a6"/>
      <!-- head -->
      <rect x="12" y="6" width="28" height="4" fill="#4a3020"/>
      <rect x="10" y="10" width="32" height="16" fill="#4a3020"/>
      <rect x="12" y="12" width="28" height="12" fill="#e8d3a8"/>
      <rect x="8" y="16" width="4" height="10" fill="#e8d3a8"/>
      <rect x="40" y="16" width="4" height="10" fill="#e8d3a8"/>
      <!-- face -->
      <rect x="16" y="16" width="4" height="4" fill="#3f6b4a"/>
      <rect x="32" y="16" width="4" height="4" fill="#3f6b4a"/>
      <rect x="17" y="17" width="2" height="2" fill="#f6ecd2"/>
      <rect x="33" y="17" width="2" height="2" fill="#f6ecd2"/>
      <rect x="24" y="22" width="4" height="2" fill="#b86b6b"/>
      <rect x="20" y="24" width="2" height="2" fill="#4a3020"/>
      <rect x="30" y="24" width="2" height="2" fill="#4a3020"/>
      <!-- body -->
      <rect x="10" y="26" width="32" height="18" fill="#4a3020"/>
      <rect x="12" y="28" width="28" height="14" fill="#e8d3a8"/>
      <rect x="20" y="28" width="12" height="12" fill="#f6ecd2"/>
      <rect x="14" y="30" width="6" height="8" fill="#b5602f"/>
      <rect x="34" y="30" width="4" height="8" fill="#b5602f"/>
      <rect x="18" y="42" width="6" height="4" fill="#e8d3a8"/>
      <rect x="28" y="42" width="6" height="4" fill="#e8d3a8"/>
      <!-- tail -->
      <rect x="42" y="26" width="4" height="16" fill="#4a3020"/>
      <rect x="44" y="28" width="4" height="14" fill="#4a3020"/>
      <rect x="43" y="28" width="3" height="12" fill="#e8d3a8"/>
      <rect x="47" y="28" width="2" height="10" fill="#e8d3a8"/>
      <rect x="42" y="40" width="8" height="3" fill="#e8d3a8"/>
    </g>

    <g id="pSleepCat">
      <rect x="2" y="10" width="40" height="10" fill="#4a3020"/>
      <rect x="4" y="12" width="36" height="6" fill="#c9a07a"/>
      <rect x="30" y="4" width="14" height="12" fill="#4a3020"/>
      <rect x="32" y="6" width="10" height="8" fill="#c9a07a"/>
      <polygon points="32,6 34,2 36,6" fill="#4a3020"/>
      <rect x="34" y="8" width="2" height="2" fill="#3f6b4a"/>
      <rect x="8" y="6" width="18" height="6" fill="#4a3020"/>
      <rect x="10" y="7" width="14" height="4" fill="#e8d3a8"/>
      <rect x="10" y="12" width="6" height="4" fill="#b5602f"/>
      <rect x="0" y="8" width="4" height="6" fill="#4a3020"/>
      <rect x="1" y="9" width="2" height="4" fill="#c9a07a"/>
    </g>

    <g id="pSamovar">
      <rect x="17" y="0" width="2" height="4" fill="#b86b6b" opacity=".55"/>
      <rect x="23" y="2" width="2" height="4" fill="#b86b6b" opacity=".4"/>
      <rect x="19" y="4" width="4" height="4" fill="#a9713f"/>
      <rect x="16" y="8" width="10" height="4" fill="#c99a2e"/>
      <rect x="10" y="12" width="22" height="4" fill="#a9713f"/>
      <rect x="8" y="16" width="26" height="4" fill="#c99a2e"/>
      <rect x="6" y="20" width="30" height="22" fill="#a9713f"/>
      <rect x="8" y="22" width="26" height="18" fill="#c99a2e"/>
      <rect x="10" y="22" width="4" height="18" fill="#e2b96a"/>
      <rect x="16" y="24" width="12" height="2" fill="#a9713f"/>
      <rect x="36" y="24" width="6" height="4" fill="#a9713f"/>
      <rect x="40" y="22" width="4" height="4" fill="#a9713f"/>
      <rect x="0" y="22" width="6" height="4" fill="#a9713f"/>
      <rect x="0" y="26" width="4" height="8" fill="#a9713f"/>
      <rect x="5" y="42" width="32" height="4" fill="#7a4a24"/>
      <rect x="3" y="46" width="36" height="4" fill="#a9713f"/>
      <rect x="9" y="38" width="2" height="4" fill="#a9713f"/>
      <rect x="31" y="38" width="2" height="4" fill="#a9713f"/>
      <rect x="18" y="30" width="6" height="2" fill="#f6ecd2"/>
    </g>

    <g id="pTea">
      <rect x="3" y="2" width="10" height="2" fill="#c99a2e"/>
      <rect x="4" y="4" width="8" height="12" fill="#e2b96a"/>
      <rect x="6" y="8" width="4" height="6" fill="#8c4a1f"/>
      <rect x="4" y="4" width="2" height="12" fill="#f6ecd2"/>
      <rect x="1" y="16" width="14" height="2" fill="#a9713f"/>
      <rect x="2" y="18" width="12" height="2" fill="#c99a2e"/>
    </g>

    <g id="pRose">
      <rect x="8" y="0" width="6" height="2" fill="#7a2733"/>
      <rect x="4" y="2" width="14" height="4" fill="#a83a3a"/>
      <rect x="2" y="6" width="18" height="8" fill="#b86b6b"/>
      <rect x="4" y="14" width="14" height="4" fill="#a83a3a"/>
      <rect x="8" y="18" width="6" height="2" fill="#7a2733"/>
      <rect x="8" y="6" width="6" height="4" fill="#f6ecd2"/>
      <rect x="6" y="10" width="10" height="4" fill="#d98a8a"/>
      <rect x="10" y="10" width="2" height="2" fill="#c99a2e"/>
    </g>

    <g id="pPome">
      <rect x="8" y="0" width="8" height="2" fill="#5f6b3a"/>
      <rect x="10" y="2" width="4" height="4" fill="#3f6b4a"/>
      <rect x="6" y="6" width="12" height="2" fill="#7a2733"/>
      <rect x="4" y="8" width="16" height="14" fill="#a83a3a"/>
      <rect x="6" y="22" width="12" height="4" fill="#7a2733"/>
      <rect x="8" y="8" width="4" height="8" fill="#d96565"/>
      <rect x="6" y="10" width="2" height="2" fill="#f6ecd2"/>
      <rect x="6" y="4" width="2" height="4" fill="#a83a3a"/>
      <rect x="12" y="4" width="2" height="4" fill="#a83a3a"/>
      <rect x="16" y="4" width="2" height="4" fill="#a83a3a"/>
    </g>

    <g id="pBird">
      <rect x="0" y="20" width="30" height="2" fill="#5a3d28"/>
      <rect x="0" y="12" width="10" height="4" fill="#8c6a4a"/>
      <rect x="2" y="10" width="8" height="4" fill="#a9713f"/>
      <rect x="8" y="8" width="14" height="10" fill="#8c6a4a"/>
      <rect x="10" y="10" width="12" height="8" fill="#c9a07a"/>
      <rect x="20" y="6" width="8" height="8" fill="#8c6a4a"/>
      <rect x="22" y="8" width="6" height="6" fill="#c9a07a"/>
      <rect x="24" y="8" width="2" height="2" fill="#2c2417"/>
      <rect x="28" y="9" width="2" height="2" fill="#c99a2e"/>
      <rect x="10" y="12" width="8" height="4" fill="#a9713f"/>
      <rect x="14" y="18" width="2" height="2" fill="#7a4a24"/>
      <rect x="20" y="18" width="2" height="2" fill="#7a4a24"/>
    </g>

    <g id="pArch">
      <rect x="20" y="0" width="80" height="4" fill="#2c2417"/>
      <rect x="16" y="4" width="88" height="4" fill="#2c2417"/>
      <rect x="12" y="8" width="96" height="8" fill="#2c2417"/>
      <rect x="8" y="16" width="104" height="8" fill="#2c2417"/>
      <rect x="4" y="24" width="112" height="64" fill="#2c2417"/>
      <rect x="24" y="8" width="72" height="4" fill="#f6ecd2"/>
      <rect x="20" y="12" width="80" height="8" fill="#f6ecd2"/>
      <rect x="16" y="20" width="88" height="8" fill="#f6ecd2"/>
      <rect x="12" y="28" width="96" height="56" fill="#f6ecd2"/>
      <rect x="12" y="28" width="16" height="8" fill="#2f8f8a"/>
      <rect x="92" y="28" width="16" height="8" fill="#2f8f8a"/>
      <rect x="16" y="36" width="8" height="8" fill="#58b3aa"/>
      <rect x="96" y="36" width="8" height="8" fill="#58b3aa"/>
      <rect x="52" y="8" width="16" height="4" fill="#2e5f8a"/>
      <rect x="48" y="12" width="24" height="8" fill="#2e5f8a"/>
      <rect x="52" y="20" width="16" height="8" fill="#2f8f8a"/>
      <use href="#pBoteh" transform="translate(53 34) scale(1.6)"/>
      <rect x="24" y="68" width="8" height="8" fill="#2e5f8a"/>
      <rect x="40" y="68" width="8" height="8" fill="#2f8f8a"/>
      <rect x="56" y="68" width="8" height="8" fill="#2e5f8a"/>
      <rect x="72" y="68" width="8" height="8" fill="#2f8f8a"/>
      <rect x="88" y="68" width="8" height="8" fill="#2e5f8a"/>
      <rect x="20" y="80" width="80" height="4" fill="#c99a2e"/>
    </g>

    <g id="pRug">
      <rect x="0" y="0" width="56" height="12" fill="#7a2733"/>
      <rect x="2" y="2" width="52" height="8" fill="#a83a3a"/>
      <rect x="4" y="4" width="4" height="4" fill="#f6ecd2"/>
      <rect x="12" y="4" width="4" height="4" fill="#2f8f8a"/>
      <rect x="20" y="4" width="4" height="4" fill="#c99a2e"/>
      <rect x="28" y="4" width="4" height="4" fill="#f6ecd2"/>
      <rect x="36" y="4" width="4" height="4" fill="#2f8f8a"/>
      <rect x="44" y="4" width="4" height="4" fill="#c99a2e"/>
      <rect x="52" y="4" width="2" height="4" fill="#f6ecd2"/>
    </g>
  </defs>

  <!-- woven carpet border along the base of the frieze -->
  <rect x="0" y="106" width="720" height="10" fill="url(#pTile)"/>
  <rect x="0" y="104" width="720" height="2" fill="#2c2417"/>

  <!-- far-left ornaments -->
  <use href="#pMedallion" x="18" y="26"/>
  <use href="#pBoteh" transform="translate(70 40) scale(1.4)"/>
  <use href="#pCypress" transform="translate(108 20)"/>
  <use href="#pRose" transform="translate(150 24)"/>
  <use href="#pBoteh" transform="translate(178 44) scale(1.1)"/>

  <!-- Persian cat on a kilim -->
  <use href="#pRug" transform="translate(196 96)"/>
  <use href="#pCat" transform="translate(198 52)"/>

  <!-- right of the cat: a rose and a sleeping cat -->
  <use href="#pRose" transform="translate(256 60) scale(1.1)"/>
  <use href="#pSleepCat" transform="translate(250 12)"/>

  <!-- central tiled mihrab arch -->
  <use href="#pArch" transform="translate(300 8)"/>

  <!-- samovar and tea on the right -->
  <use href="#pSamovar" transform="translate(448 50)"/>
  <use href="#pTea" transform="translate(494 78)"/>
  <use href="#pPome" transform="translate(520 30)"/>
  <use href="#pBird" transform="translate(552 34)"/>
  <use href="#pRose" transform="translate(590 26)"/>
  <use href="#pCypress" transform="translate(626 20)"/>
  <use href="#pMedallion" x="662" y="26"/>
  <use href="#pBoteh" transform="translate(690 42) scale(1.2)"/>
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

/* IRON SILVER — the horizontal sword and its ornaments, rendered on their own
   band beneath the bar so the long blade is always complete and never crowds
   the nav. */
export function themeBand() {
  return el('span', {
    class: 'theme-band',
    'aria-hidden': 'true',
    html: SWORD,
  });
}

/* PERSIAN VINTAGE — a wide carpet frieze beneath the bar. It is a separate band
   so it can never appear in IRON SILVER (or any other theme). */
export function themePersianBand() {
  return el('span', {
    class: 'persian-band',
    'aria-hidden': 'true',
    html: PERSIAN_BAND,
  });
}

/* '94-'98 — a bold woodcut frieze carved in ivory on the cobalt field: a stoop
   of stairs, an arched doorway, a paned window, a botanical sprig, a seated cat
   on a garden wall, an architectural arch, a gabled window and another flight of
   steps, over an engraved chevron rule. Deep-blue interior lines give it the
   linocut cut, with a touch of light blue in the arch and blossom. One inline
   SVG, so it scales cleanly and never crowds the navigation (it sits on its own
   band, exactly like the sword and the carpet). */
const WOODCUT_BAND = `
<svg class="crest-woodcut" viewBox="0 0 720 128" role="presentation" focusable="false">
  <defs>
    <pattern id="wcChevron" width="20" height="8" patternUnits="userSpaceOnUse">
      <path d="M0 8 L10 0 L20 8" fill="none" stroke="#F5F0DF" stroke-width="2.2"/>
    </pattern>
    <g id="wcArch">
      <path d="M0 66 V34 a34 34 0 0 1 68 0 V66" fill="none" stroke="#F5F0DF" stroke-width="5"/>
      <path d="M10 66 V36 a24 24 0 0 1 48 0 V66" fill="none" stroke="#55A9D8" stroke-width="2.4"/>
      <rect x="27" y="-6" width="14" height="7" fill="#F5F0DF"/>
      <path d="M34 1 v0" stroke="#075A9C"/>
    </g>
    <g id="wcWindow">
      <rect x="-8" y="-6" width="68" height="7" fill="#F5F0DF"/>
      <rect x="0" y="0" width="52" height="60" fill="#F5F0DF"/>
      <rect x="7" y="7" width="38" height="46" fill="#075A9C"/>
      <rect x="9" y="9" width="15" height="20" fill="#F5F0DF"/>
      <rect x="28" y="9" width="15" height="20" fill="#F5F0DF"/>
      <rect x="9" y="32" width="15" height="19" fill="#F5F0DF"/>
      <rect x="28" y="32" width="15" height="19" fill="#F5F0DF"/>
    </g>
  </defs>

  <!-- engraved chevron rule along the base -->
  <rect x="0" y="118" width="720" height="8" fill="url(#wcChevron)"/>

  <!-- far-left: a stoop of stairs -->
  <path d="M16 112 V96 H32 V80 H48 V64 H64 V112 Z" fill="#F5F0DF"/>
  <path d="M16 96 H32 M32 80 H48 M48 64 H64" stroke="#075A9C" stroke-width="2"/>

  <!-- an arched doorway -->
  <path d="M92 112 V76 a18 18 0 0 1 36 0 V112 Z" fill="#F5F0DF"/>
  <path d="M99 112 V78 a11 11 0 0 1 22 0 V112 Z" fill="#075A9C"/>
  <circle cx="118" cy="98" r="2.4" fill="#F5F0DF"/>

  <!-- a paned window -->
  <use href="#wcWindow" x="156" y="52"/>

  <!-- a botanical sprig with a blossom -->
  <path d="M232 112 C232 92 244 84 244 70" stroke="#F5F0DF" stroke-width="4" fill="none" stroke-linecap="round"/>
  <ellipse cx="236" cy="92" rx="10" ry="5" fill="#F5F0DF" transform="rotate(-28 236 92)"/>
  <ellipse cx="249" cy="84" rx="10" ry="5" fill="#F5F0DF" transform="rotate(30 249 84)"/>
  <ellipse cx="240" cy="72" rx="9" ry="5" fill="#F5F0DF" transform="rotate(-20 240 72)"/>
  <circle cx="244" cy="64" r="3.4" fill="#55A9D8"/>

  <!-- a seated cat on a garden wall -->
  <rect x="292" y="96" width="86" height="16" fill="#F5F0DF"/>
  <rect x="292" y="96" width="86" height="3" fill="#075A9C"/>
  <path d="M312 96 C308 78 316 66 332 66 C348 66 356 78 352 96 Z" fill="#F5F0DF"/>
  <circle cx="332" cy="56" r="12" fill="#F5F0DF"/>
  <path d="M322 48 L320 35 L331 44 Z" fill="#F5F0DF"/>
  <path d="M342 48 L344 35 L333 44 Z" fill="#F5F0DF"/>
  <path d="M352 90 C368 90 372 78 370 62" stroke="#F5F0DF" stroke-width="5" fill="none" stroke-linecap="round"/>
  <rect x="327" y="53" width="3" height="3" fill="#075A9C"/>
  <rect x="336" y="53" width="3" height="3" fill="#075A9C"/>
  <path d="M318 61 h-9 M346 61 h9" stroke="#075A9C" stroke-width="1.4"/>

  <!-- an architectural arch -->
  <use href="#wcArch" x="404" y="46"/>

  <!-- a gabled window -->
  <rect x="496" y="44" width="44" height="68" fill="#F5F0DF"/>
  <rect x="503" y="51" width="30" height="54" fill="#075A9C"/>
  <rect x="505" y="53" width="26" height="24" fill="#F5F0DF"/>
  <rect x="505" y="80" width="26" height="23" fill="#F5F0DF"/>
  <path d="M486 44 L518 28 L550 44 Z" fill="#F5F0DF"/>
  <rect x="514" y="30" width="8" height="9" fill="#075A9C"/>

  <!-- a flight of steps climbing to the right -->
  <path d="M572 112 H588 V96 H604 V80 H620 V64 H636 V112 Z" fill="#F5F0DF"/>
  <path d="M588 96 H604 M604 80 H620 M620 64 H636" stroke="#075A9C" stroke-width="2"/>

  <!-- a small arched door at the end -->
  <path d="M660 112 V74 a16 16 0 0 1 32 0 V112 Z" fill="#F5F0DF"/>
  <path d="M667 112 V76 a9 9 0 0 1 18 0 V112 Z" fill="#075A9C"/>
  <circle cx="682" cy="96" r="2.2" fill="#F5F0DF"/>
</svg>`;

/* '94-'98 — the woodcut frieze, on its own full-width band. */
export function themeWoodcutBand() {
  return el('span', {
    class: 'woodcut-band',
    'aria-hidden': 'true',
    html: WOODCUT_BAND,
  });
}

/* Original local vector engraving; decorative, outside the navigation row. */
export function themeDoomBand() {
  return el('div', { class: 'doom-band' },
    el('span', { class: 'doom-band-rule', 'aria-hidden': 'true' }),
    el('img', { class: 'doom-seal', src: 'assets/doom/sovereign.svg', alt: '', 'aria-hidden': 'true', width: '64', height: '72', decoding: 'async' }),
    doomModeControl({ compact: true }));
}
