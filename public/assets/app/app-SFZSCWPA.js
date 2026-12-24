import{b as st,h as ct,l as ht,o as dt,p as Y,r as ft,s as L,t as ut}from"./chunk-7REWACDV.js";import{F as N,G as it,H as at,I as rt,K as nt,L as h,M as D,N as C,O as M,P as lt,Q as O,R as H,U as ot,V as x,a as q,d as i,e as K,f as tt,g as $,h as g,r as z,t as et,u as V,v as w,w as t,x as F,y as I}from"./chunk-B7FII3IV.js";var pt=[".post",".grid-item",".conv-item",".notif-item",".skeleton",".weather-layer",".music-player",".pm",".st",".creator-light"].join(",");function gt(){let e=document.documentElement,a=()=>{e.classList.toggle("is-tab-hidden",!!document.hidden)};if(a(),document.addEventListener("visibilitychange",a),typeof IntersectionObserver!="function"||typeof MutationObserver!="function")return;let r=new WeakSet,n=new IntersectionObserver(o=>{for(let s of o)s.target.classList.toggle("anim-paused",!s.isIntersecting)},{rootMargin:"100px 0px 100px 0px"}),l=o=>{if(!o||o.nodeType!==1)return;let s=[];if(o.matches(pt)&&s.push(o),o.querySelectorAll)for(let m of o.querySelectorAll(pt))s.push(m);for(let m of s)r.has(m)||(r.add(m),n.observe(m))};l(document.body),new MutationObserver(o=>{for(let s of o)for(let m of s.addedNodes)m.nodeType===1&&l(m)}).observe(document.body,{childList:!0,subtree:!0})}var It=/[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/,Ot=/[A-Za-z]/,_=[".caption-text",".note-text",".grid-note-text",".comment-body",".reply-quote-text",".profile-bio",".msg-text",".conv-item .who .last",".notif-text",".post-head .who a",".user-row .who .name",".comment .comment-meta .name",".reply-target .name",".reply-quote-name",".display-name > span",".conv-item .who .name .name-row > span:first-child",".chat-head .who .name.name-row > span:first-child",".song-text",".repost-note",".repost-by",".profile-pronouns",".profile-link-url",".pinned-item-text",".pinned-item-who",".msg-reaction"].join(", ");function W(e,a){if(!e||e.nodeType!==Node.ELEMENT_NODE)return e;let r=a??e.textContent??"",n=It.test(r);return e.classList.toggle("has-persian",n),n?(e.setAttribute("lang","fa"),e.setAttribute("dir",Ot.test(r)?"auto":"rtl"),e):(e.removeAttribute("lang"),e.setAttribute("dir","ltr"),e)}function mt(e){!e||e.nodeType!==Node.ELEMENT_NODE||(e.matches(_)&&W(e),e.querySelectorAll(_).forEach(a=>W(a)))}var j=null;function yt(){document.body&&(mt(document.body),!j&&(j=new MutationObserver(e=>{for(let a of e){if(a.type==="characterData"){let n=a.target.parentElement?.closest(_);n&&W(n);continue}for(let n of a.addedNodes)n.nodeType===Node.ELEMENT_NODE&&mt(n);let r=a.target;if(r&&r.nodeType===Node.ELEMENT_NODE){let n=r.closest(_);n&&W(n)}}}),j.observe(document.body,{childList:!0,subtree:!0,characterData:!0})))}var _t=`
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
</svg>`,Wt=`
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
</svg>`;function wt(){return t("span",{class:"theme-crest","aria-hidden":"true",html:Wt})}function xt(){return t("span",{class:"persian-band","aria-hidden":"true",html:_t})}var Ut=`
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
</svg>`;function bt(){return t("span",{class:"woodcut-band","aria-hidden":"true",html:Ut})}function vt(){return t("div",{class:"doom-band","aria-hidden":"true"},t("span",{class:"doom-band-rule"}),t("img",{class:"doom-seal",src:"assets/doom/sovereign.svg",alt:"",width:"64",height:"72",decoding:"async"}),t("span",{class:"doom-band-rule"}))}var Zt=new Set(["login","signup","forgot","reset"]);function G(e,a={}){let r=Zt.has(a.mode)?a.mode:"login",n=a.query?.get("token")||"";n&&(r="reset");let l=t("div",{class:"auth-wrap"}),d=t("div",{class:"auth-lang"});for(let c of["en","fa"]){let f=q()===c;d.appendChild(t("button",{class:`lang-chip${f?" active":""}`,type:"button",lang:c,"aria-pressed":String(f),onClick:async()=>{q()!==c&&(await tt(c),C("lang",c))}},c==="fa"?"فارسی":"EN"))}l.appendChild(d);let o=t("div",{class:"auth-card frame"});l.appendChild(o),e.appendChild(l);let s=(c,f)=>{if(a.addAccount){location.hash="#/",location.reload();return}c&&Array.isArray(f)&&(c.releaseSeen=f),M(c),C("authed"),x("/")},m=c=>{r=c,X()};function Tt(){return t("div",{class:"brand"},t("span",{class:"logo-badge"},V()),t("span",{class:"brand-name",text:".twenty"}))}function A(c,f,u){return t("div",{class:"field"},t("label",{text:c}),f,u?t("span",{class:"hint",text:u}):null)}function X(){F(o),o.appendChild(Tt()),a.addAccount?o.appendChild(t("p",{class:"tagline",text:i("accounts.addHint")})):r!=="reset"&&o.appendChild(t("p",{class:"tagline",text:i("app.tagline")})),r==="login"?Bt():r==="signup"?Pt():r==="forgot"?Rt():Ht(),a.addAccount&&o.appendChild(t("button",{class:"btn btn-ghost btn-block",type:"button",onClick:()=>{location.hash="#/"}},w("back","sm"),i("accounts.back"))),o.appendChild(t("div",{class:"auth-switch"},i("app.built")))}function Bt(){let c=t("input",{type:"text",autocomplete:"username",placeholder:i("auth.identifierPlaceholder")}),f=t("input",{type:"password",autocomplete:"current-password",placeholder:i("auth.passwordPlaceholder")}),u=t("div"),p=t("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.login")),S=t("form",{onSubmit:async v=>{v.preventDefault(),u.replaceChildren(),p.disabled=!0,p.textContent=i("auth.loggingIn");try{let{user:y,releaseSeen:R}=await g.login({identifier:c.value.trim(),password:f.value});s(y,R)}catch(y){u.replaceChildren(t("div",{class:"form-error",text:y.message})),p.disabled=!1,p.textContent=i("auth.login")}}},A(i("auth.identifier"),c),A(i("auth.password"),f),u,p);o.append(S,t("div",{class:"auth-switch"},i("auth.newHere")," ",t("button",{type:"button",onClick:()=>m("signup")},i("auth.createAccount"))),t("div",{class:"auth-switch"},t("button",{type:"button",onClick:()=>m("forgot")},i("auth.forgot")))),setTimeout(()=>c.focus(),0)}function Pt(){let c=t("input",{type:"text",autocomplete:"username",placeholder:i("auth.usernamePlaceholder"),maxlength:"20"}),f=t("input",{type:"email",autocomplete:"email",placeholder:"you@example.com"}),u=t("input",{type:"password",autocomplete:"new-password",placeholder:i("auth.passwordHint")}),p=t("input",{type:"text",autocomplete:"name",placeholder:i("auth.optional")}),S=t("div"),v=t("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.createAccount")),y=t("form",{onSubmit:async R=>{R.preventDefault(),S.replaceChildren(),v.disabled=!0,v.textContent=i("auth.creating");try{let{user:Z,releaseSeen:Vt}=await g.signup({username:c.value.trim(),email:f.value.trim(),password:u.value,displayName:p.value.trim()});s(Z,Vt)}catch(Z){S.replaceChildren(t("div",{class:"form-error",text:Z.message})),v.disabled=!1,v.textContent=i("auth.createAccount")}}},A(i("auth.username"),c,i("auth.usernameHint")),A(i("auth.email"),f),A(i("auth.password"),u,i("auth.passwordHint")),A(i("auth.displayName"),p,i("auth.displayHint")),S,v);o.append(y,t("div",{class:"auth-switch"},i("auth.already")," ",t("button",{type:"button",onClick:()=>m("login")},i("auth.login")))),setTimeout(()=>c.focus(),0)}function Rt(){let c=t("input",{type:"email",autocomplete:"email",placeholder:"you@example.com"}),f=t("div"),u=t("div"),p=t("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.sendReset")),S=t("form",{onSubmit:async v=>{v.preventDefault(),f.replaceChildren(),u.replaceChildren(),p.disabled=!0;try{let y=await g.forgot({email:c.value.trim()});y.token?(n=y.token,u.replaceChildren(t("p",{class:"muted",style:{marginBottom:".5rem"},text:i("auth.resetNoMail")}),t("div",{class:"callout",text:`#/reset?token=${y.token}`}),t("button",{class:"btn btn-primary btn-block mt",type:"button",onClick:()=>m("reset")},i("auth.setNewPassword")))):u.replaceChildren(t("p",{class:"muted",text:i("auth.resetSent")}))}catch(y){f.replaceChildren(t("div",{class:"form-error",text:y.message}))}finally{p.disabled=!1}}},t("p",{class:"muted",style:{marginBottom:"1rem"},text:i("auth.resetBlurb")}),A(i("auth.email"),c),f,u,p);o.append(S,t("div",{class:"auth-switch"},t("button",{type:"button",onClick:()=>m("login")},i("auth.backToLogin")))),setTimeout(()=>c.focus(),0)}function Ht(){let c=t("input",{type:"password",autocomplete:"new-password",placeholder:i("auth.passwordHint")}),f=t("input",{type:"password",autocomplete:"new-password",placeholder:i("auth.repeatPassword")}),u=t("div"),p=t("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.updatePassword")),S=t("form",{onSubmit:async v=>{if(v.preventDefault(),u.replaceChildren(),c.value!==f.value){u.replaceChildren(t("div",{class:"form-error",text:i("auth.mismatch")}));return}p.disabled=!0;try{let{user:y,releaseSeen:R}=await g.reset({token:n,password:c.value});s(y,R)}catch(y){u.replaceChildren(t("div",{class:"form-error",text:y.message})),p.disabled=!1}}},t("p",{class:"muted",style:{marginBottom:"1rem"},text:i("auth.resetBlurb2")}),A(i("auth.newPassword"),c),A(i("auth.confirmPassword"),f),u,p);o.append(S,t("div",{class:"auth-switch"},t("button",{type:"button",onClick:()=>m("login")},i("auth.backToLogin")))),setTimeout(()=>c.focus(),0)}X()}function J(e,a){let r=t("div",{class:"container"});r.appendChild(nt(a?"close":"compass",a?i("notfound.errorTitle"):i("notfound.title"),a?a.message:i("notfound.message"),t("button",{class:"btn btn-primary",type:"button",onClick:()=>x("/")},i("notfound.goHome")))),e.appendChild(r)}function Ct(e){let a=t("div",{class:"container deactivated-wrap"}),r=t("div",{class:"frame deactivated-card"},t("span",{class:"deactivated-icon"},w("pause")),t("h1",{class:"deactivated-title",text:i("deactivate.screenTitle")}),t("p",{class:"hint",text:i("deactivate.screenBody")})),n=t("button",{class:"btn btn-primary",type:"button"},w("unlock","sm"),i("deactivate.reactivate")),l=t("button",{class:"btn btn-ghost",type:"button"},i("deactivate.logout"));n.addEventListener("click",async()=>{n.disabled=!0;try{let{user:d}=await g.reactivateAccount();N(i("deactivate.reactivated"),"success"),M(d),C("authed")}catch(d){N(d.message||i("deactivate.reactivateFailed"),"error"),n.disabled=!1}}),l.addEventListener("click",async()=>{l.disabled=!0;try{await g.logout()}catch{}C("logout"),x("/")}),r.appendChild(t("div",{class:"deactivated-actions"},n,l)),a.appendChild(r),e.appendChild(a)}function qt(){x("/login?add=1")}function Kt(e){let a=t("div",{class:`account-row${e.current?" is-current":""}`}),r=t("button",{class:"account-pick",type:"button",disabled:e.current,onClick:async()=>{if(!e.current){r.disabled=!0;try{await g.switchAccount(e.id),location.hash="#/",location.reload()}catch(n){r.disabled=!1,N(n.message,"error")}}}},I(e,36),t("span",{class:"account-copy"},t("span",{class:"account-name",text:e.displayName||e.username}),t("span",{class:"account-handle",text:`@${e.username}`})),e.current?t("span",{class:"account-current",text:i("accounts.current")}):null);return a.appendChild(r),e.current||a.appendChild(t("button",{class:"icon-btn plain account-remove",type:"button","aria-label":i("accounts.remove"),title:i("accounts.remove"),onClick:async()=>{if(await rt({title:i("accounts.remove"),message:i("accounts.removeConfirm",{username:e.username}),confirmLabel:i("accounts.remove"),danger:!0}))try{await g.removeAccount(e.id),a.remove(),N(i("accounts.removed"),"success")}catch(l){N(l.message,"error")}}},w("close","sm"))),a}function Ft(){at((e,a)=>{e.appendChild(t("div",{class:"modal-head"},t("h2",{text:i("accounts.title")}))),e.appendChild(t("p",{class:"muted",text:i("accounts.hint")}));let r=t("div",{class:"account-list"});e.appendChild(r);let n=t("button",{class:"sheet-item account-add",type:"button",onClick:()=>{a(),qt()}},w("plus","sm"),t("span",{text:i("accounts.add")})),l=t("button",{class:"sheet-item danger",type:"button",onClick:()=>{a(),C("logout")}},w("logout","sm"),t("span",{text:i("action.logout")})),d=t("div",{class:"account-menu-actions"},n,l);e.appendChild(d),e.appendChild(t("div",{class:"modal-actions"},t("button",{class:"btn btn-ghost",type:"button",onClick:a},i("action.close")))),r.appendChild(t("div",{class:"account-loading",text:i("app.loading")})),(async()=>{let o=[];try{({accounts:o}=await g.accounts())}catch(s){r.replaceChildren(t("p",{class:"form-error",text:s.message}));return}if(r.replaceChildren(),!o.length){r.appendChild(t("p",{class:"muted",text:i("accounts.only")}));return}for(let s of o)r.appendChild(Kt(s));o.length===1&&r.appendChild(t("p",{class:"hint",text:i("accounts.only")}))})()})}var k=document.getElementById("app"),$t={feed:()=>import("./feed-6B52MPUI.js").then(e=>e.renderFeed),create:()=>import("./create-4D4MBDU3.js").then(e=>e.renderCreate),messages:()=>import("./messages-TX6WS7E4.js").then(e=>e.renderMessages),profile:()=>import("./profile-DZCFL7X4.js").then(e=>e.renderProfile),post:()=>import("./post-P62YP6UW.js").then(e=>e.renderPost),settings:()=>import("./settings-TJEOCOYZ.js").then(e=>e.renderSettings),privacy:()=>import("./privacy-HX74JJH4.js").then(e=>e.renderPrivacy),friends:()=>import("./friends-4ZFQNAQY.js").then(e=>e.renderFriends),notifications:()=>import("./notifications-OONWCIH5.js").then(e=>e.renderNotifications),hashtag:()=>import("./hashtag-26UDABTN.js").then(e=>e.renderHashtag),creator:()=>import("./creator-Z6M6MF25.js").then(e=>e.renderCreator),suspended:()=>import("./suspended-Z5Z3N4IS.js").then(e=>e.renderSuspended)};function b(e){return async(a,r)=>{let n=await $t[e]();if(a.isConnected)return n(a,r)}}var zt=b("feed"),Yt=b("create"),jt=b("messages"),kt=b("profile"),Gt=b("post"),Jt=b("settings"),Qt=b("privacy"),Xt=b("friends"),te=b("notifications"),ee=b("hashtag"),ie=b("creator"),ae=b("suspended"),re=[{path:"/",labelKey:"nav.home",icon:"home",isActive:e=>e==="/"},{path:"/settings",labelKey:"nav.settings",icon:"gear",isActive:e=>e.startsWith("/settings")},{path:"/create",labelKey:"nav.create",icon:"imagePlus",isActive:e=>e.startsWith("/create")},{path:"/messages",labelKey:"nav.messages",icon:"chat",isActive:e=>e.startsWith("/messages"),badge:!0},{path:"/profile",labelKey:"nav.profile",icon:"user",isActive:e=>e.startsWith("/u/")||e.startsWith("/profile"),profile:!0}],ne=["login","signup","forgot","reset"],Et="twenty_whatsnew",Q=!1;globalThis.__TWENTY_VERSION__=L;var T=[],P=null,Nt="/",B=null,U=!1;function le(){let e=(location.hash||"").replace(/^#/,"")||"/",[a,r]=e.split("?"),n=a.startsWith("/")?a:`/${a}`;return{path:n,parts:n.split("/").filter(Boolean),query:new URLSearchParams(r||"")}}function At(e){let a=[];for(let r of re){let n=r.profile?`/u/${encodeURIComponent(h.user.username)}`:r.path,l=t("button",{class:"nav-item",type:"button","aria-label":i(r.labelKey),onClick:()=>x(n)},w(r.icon),t("span",{text:i(r.labelKey)}),r.badge?t("span",{class:"badge",style:{display:"none"}},"0"):null);e.appendChild(l),a.push({item:r,btn:l})}return a}function oe(){F(k);let e=t("nav",{class:"main-nav","aria-label":i("nav.primary")});P=t("span",{class:"badge notif-badge",style:{display:"none"}},"0");let a=t("header",{class:"topbar"},t("div",{class:"topbar-inner"},t("a",{class:"brand",href:"#/"},t("span",{class:"logo-badge"},V()),t("span",{class:"brand-name",text:".twenty"})),wt(),e,t("div",{class:"topbar-actions"},t("button",{class:"icon-btn plain",type:"button","aria-label":i("nav.friends"),title:i("nav.friends"),onClick:()=>x("/friends")},w("people")),t("button",{class:"icon-btn plain notif-btn",type:"button","aria-label":i("nav.notifications"),title:i("nav.notifications"),onClick:()=>x("/notifications")},w("bell"),P),t("button",{class:"icon-btn plain account-btn",type:"button","aria-label":i("accounts.switch"),title:i("accounts.switch"),onClick:()=>Ft()},I(h.user,26)))),xt(),bt(),vt()),r=t("main",{class:"main",id:"main",tabindex:"-1"}),n=t("div",{class:"mobile-nav-inner"}),l=t("nav",{class:"mobile-nav","aria-label":i("nav.primary")},n),d=t("div",{class:"app-shell"},a,r,l);return k.appendChild(d),{main:r,refs:[...At(e),...At(n)]}}function se(){let e=document.getElementById("main");if(!e||U){U=!1;let a=oe();e=a.main,T=a.refs}return e}function Mt(e){for(let{item:a,btn:r}of T){if(r.classList.toggle("active",a.isActive(e)),a.isActive(e)?r.setAttribute("aria-current","page"):r.removeAttribute("aria-current"),!a.badge)continue;let n=r.querySelector(".badge");n&&(n.textContent=$(h.unread),n.style.display=h.unread>0?"":"none")}Lt()}function Lt(){if(!P)return;let e=h.notificationsUnread;P.textContent=$(e),P.style.display=e>0?"":"none"}async function ce(){try{await g.logout()}catch{}B&&B(),B=null,M(null),h.conversations=[],h.unread=0,h.notifications=[],h.notificationsUnread=0,ft(),T=[],P=null,location.hash&&location.hash!=="#/"?location.hash="/":E()}function St(){B&&B(),B=null,!h.user?.suspended&&(B=st({stream:h.streaming,onMessage:e=>{dt("dms")&&z("message"),C("message:new",e),lt()},onPost:e=>{e&&e.post&&C("post:new",e.post)},onNotification:()=>{z("notification"),O()}}))}async function E(){let{path:e,parts:a,query:r}=le();if(Nt=e,it(),ot(),document.body.classList.remove("chat-open"),document.body.classList.remove("reading-focus"),document.body.classList.toggle("route-profile",!!h.user&&(a[0]==="u"||a[0]==="profile")),!h.user){F(k),T=[];let s=t("div");k.appendChild(s),G(s,{mode:a[0],query:r});return}if(h.user.deactivated){F(k),T=[];let s=t("div");k.appendChild(s),Ct(s);return}if(h.user.suspended){F(k),T=[];let s=t("div");k.appendChild(s),ae(s);return}if(a[0]==="login"&&r.get("add")==="1"){F(k),T=[];let s=t("div");k.appendChild(s),G(s,{mode:"login",addAccount:!0});return}if(ne.includes(a[0])||a[0]==="explore")return history.replaceState(null,"","#/"),E();let n=se();Mt(e),F(n);let l=t("div",{class:"route-view"});n.appendChild(l),window.scrollTo(0,0);let[d,o]=a;try{return d?d==="settings"?await Jt(l):d==="privacy"?await Qt(l):d==="create"?await Yt(l,{query:r}):d==="messages"?await jt(l,{id:o}):d==="friends"?await Xt(l):d==="notifications"?await te(l):d==="u"?await kt(l,{username:decodeURIComponent(o||h.user.username)}):d==="profile"?await kt(l,{username:h.user.username}):d==="p"?await Gt(l,{id:o}):d==="tag"?await ee(l,{tag:o?decodeURIComponent(o):null}):d==="creator"?await ie(l):J(l):await zt(l)}catch(s){if(!l.isConnected)return;console.error(s),F(l),J(l,s)}}function he(){let e=h.user&&h.user.releaseSeen;return Array.isArray(e)&&e.includes(L)}function de(){try{localStorage.setItem(Et,L)}catch{}h.user&&g.markReleaseSeen(L).catch(()=>{})}function Dt(){if(h.user&&(h.user.deactivated||h.user.suspended))return;let e=null;try{e=localStorage.getItem(Et)}catch{}e===L||he()||Q||(Q=!0,de(),ut(L,{onClose:()=>{Q=!1}}))}async function fe(){ct(),ht(),et(),gt(),K(),yt(),"serviceWorker"in navigator&&navigator.serviceWorker.getRegistrations().then(e=>Promise.all(e.map(a=>a.unregister()))).catch(()=>{});try{let{user:e,realtime:a,releaseSeen:r}=await Promise.race([g.me(),new Promise((n,l)=>setTimeout(()=>l(new Error("auth timeout")),6e3))]);h.streaming=a!==!1,e&&Array.isArray(r)&&(e.releaseSeen=r),M(e)}catch{}D("tick",()=>{h.user&&H()}),D("conversations",()=>Mt(Nt)),D("notifications",()=>Lt()),D("authed",()=>{St(),h.user?.suspended?O():H({fresh:!0}),Y(),E(),Dt()}),D("logout",ce),D("route",E),D("username",()=>{H({fresh:!0}),U=!0,E()}),D("lang",()=>{K(),U=!0,E()}),document.querySelector(".skip-link")?.addEventListener("click",e=>{e.preventDefault();let a=document.getElementById("main");a?a.focus():document.querySelector("#app input, #app button, #app a")?.focus()}),window.addEventListener("hashchange",E),location.hash||history.replaceState(null,"","#/"),h.user&&(St(),h.user.suspended?O():H({fresh:!0}),Y()),E(),Dt()}fe();
