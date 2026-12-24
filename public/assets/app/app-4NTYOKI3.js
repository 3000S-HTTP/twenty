import{B as M,C as yt,b as ct,h as ht,l as dt,o as ft,p as Y,r as ut,v as pt,w as gt,z as mt}from"./chunk-PPD7BAXT.js";import{F as N,G as at,H as rt,I as nt,K as lt,L as s,M as E,N as C,O as L,P as ot,Q as _,R as V,U as st,V as x,a as H,d as i,e as K,f as et,g as $,h as g,r as z,t as it,u as I,v as w,w as t,x as F,y as O}from"./chunk-T2WDJP5B.js";var wt=[".post",".grid-item",".conv-item",".notif-item",".skeleton",".weather-layer",".music-player",".pm",".st",".creator-light"].join(",");function xt(){let e=document.documentElement,a=()=>{e.classList.toggle("is-tab-hidden",!!document.hidden)};if(a(),document.addEventListener("visibilitychange",a),typeof IntersectionObserver!="function"||typeof MutationObserver!="function")return;let r=new WeakSet,n=new IntersectionObserver(o=>{for(let c of o)c.target.classList.toggle("anim-paused",!c.isIntersecting)},{rootMargin:"100px 0px 100px 0px"}),l=o=>{if(!o||o.nodeType!==1)return;let c=[];if(o.matches(wt)&&c.push(o),o.querySelectorAll)for(let m of o.querySelectorAll(wt))c.push(m);for(let m of c)r.has(m)||(r.add(m),n.observe(m))};l(document.body),new MutationObserver(o=>{for(let c of o)for(let m of c.addedNodes)m.nodeType===1&&l(m)}).observe(document.body,{childList:!0,subtree:!0})}var Ut=/[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/,Zt=/[A-Za-z]/,W=[".caption-text",".note-text",".grid-note-text",".comment-body",".reply-quote-text",".profile-bio",".msg-text",".conv-item .who .last",".notif-text",".post-head .who a",".user-row .who .name",".comment .comment-meta .name",".reply-target .name",".reply-quote-name",".display-name > span",".conv-item .who .name .name-row > span:first-child",".chat-head .who .name.name-row > span:first-child",".song-text",".repost-note",".repost-by",".profile-pronouns",".profile-link-url",".pinned-item-text",".pinned-item-who",".msg-reaction"].join(", ");function U(e,a){if(!e||e.nodeType!==Node.ELEMENT_NODE)return e;let r=a??e.textContent??"",n=Ut.test(r);return e.classList.toggle("has-persian",n),n?(e.setAttribute("lang","fa"),e.setAttribute("dir",Zt.test(r)?"auto":"rtl"),e):(e.removeAttribute("lang"),e.setAttribute("dir","ltr"),e)}function bt(e){!e||e.nodeType!==Node.ELEMENT_NODE||(e.matches(W)&&U(e),e.querySelectorAll(W).forEach(a=>U(a)))}var j=null;function vt(){document.body&&(bt(document.body),!j&&(j=new MutationObserver(e=>{for(let a of e){if(a.type==="characterData"){let n=a.target.parentElement?.closest(W);n&&U(n);continue}for(let n of a.addedNodes)n.nodeType===Node.ELEMENT_NODE&&bt(n);let r=a.target;if(r&&r.nodeType===Node.ELEMENT_NODE){let n=r.closest(W);n&&U(n)}}}),j.observe(document.body,{childList:!0,subtree:!0,characterData:!0})))}var qt=`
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
</svg>`,Kt=`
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
</svg>`;function Ct(){return t("span",{class:"theme-crest","aria-hidden":"true",html:Kt})}function Ft(){return t("span",{class:"persian-band","aria-hidden":"true",html:qt})}var $t=`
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
</svg>`;function kt(){return t("span",{class:"woodcut-band","aria-hidden":"true",html:$t})}function At(){return t("div",{class:"doom-band","aria-hidden":"true"},t("span",{class:"doom-band-rule"}),t("img",{class:"doom-seal",src:"assets/doom/sovereign.svg",alt:"",width:"64",height:"72",decoding:"async"}),t("span",{class:"doom-band-rule"}))}var zt=new Set(["login","signup","forgot","reset"]);function G(e,a={}){let r=zt.has(a.mode)?a.mode:"login",n=a.query?.get("token")||"";n&&(r="reset");let l=t("div",{class:"auth-wrap"}),d=t("div",{class:"auth-lang"});for(let h of["en","fa"]){let f=H()===h;d.appendChild(t("button",{class:`lang-chip${f?" active":""}`,type:"button",lang:h,"aria-pressed":String(f),onClick:async()=>{H()!==h&&(await et(h),C("lang",h))}},h==="fa"?"فارسی":"EN"))}l.appendChild(d);let o=t("div",{class:"auth-card frame"});l.appendChild(o),e.appendChild(l);let c=(h,f)=>{if(a.addAccount){location.hash="#/",location.reload();return}h&&Array.isArray(f)&&(h.releaseSeen=f),L(h),C("authed"),x("/")},m=h=>{r=h,tt()};function Ht(){return t("div",{class:"brand"},t("span",{class:"logo-badge"},I()),t("span",{class:"brand-name",text:".twenty"}))}function S(h,f,u){return t("div",{class:"field"},t("label",{text:h}),f,u?t("span",{class:"hint",text:u}):null)}function tt(){F(o),o.appendChild(Ht()),a.addAccount?o.appendChild(t("p",{class:"tagline",text:i("accounts.addHint")})):r!=="reset"&&o.appendChild(t("p",{class:"tagline",text:i("app.tagline")})),r==="login"?Vt():r==="signup"?It():r==="forgot"?Ot():_t(),a.addAccount&&o.appendChild(t("button",{class:"btn btn-ghost btn-block",type:"button",onClick:()=>{location.hash="#/"}},w("back","sm"),i("accounts.back"))),o.appendChild(t("div",{class:"auth-switch"},i("app.built")))}function Vt(){let h=t("input",{type:"text",autocomplete:"username",placeholder:i("auth.identifierPlaceholder")}),f=t("input",{type:"password",autocomplete:"current-password",placeholder:i("auth.passwordPlaceholder")}),u=t("div"),p=t("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.login")),D=t("form",{onSubmit:async v=>{v.preventDefault(),u.replaceChildren(),p.disabled=!0,p.textContent=i("auth.loggingIn");try{let{user:y,releaseSeen:R}=await g.login({identifier:h.value.trim(),password:f.value});c(y,R)}catch(y){u.replaceChildren(t("div",{class:"form-error",text:y.message})),p.disabled=!1,p.textContent=i("auth.login")}}},S(i("auth.identifier"),h),S(i("auth.password"),f),u,p);o.append(D,t("div",{class:"auth-switch"},i("auth.newHere")," ",t("button",{type:"button",onClick:()=>m("signup")},i("auth.createAccount"))),t("div",{class:"auth-switch"},t("button",{type:"button",onClick:()=>m("forgot")},i("auth.forgot")))),setTimeout(()=>h.focus(),0)}function It(){let h=t("input",{type:"text",autocomplete:"username",placeholder:i("auth.usernamePlaceholder"),maxlength:"20"}),f=t("input",{type:"email",autocomplete:"email",placeholder:"you@example.com"}),u=t("input",{type:"password",autocomplete:"new-password",placeholder:i("auth.passwordHint")}),p=t("input",{type:"text",autocomplete:"name",placeholder:i("auth.optional")}),D=t("div"),v=t("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.createAccount")),y=t("form",{onSubmit:async R=>{R.preventDefault(),D.replaceChildren(),v.disabled=!0,v.textContent=i("auth.creating");try{let{user:q,releaseSeen:Wt}=await g.signup({username:h.value.trim(),email:f.value.trim(),password:u.value,displayName:p.value.trim()});c(q,Wt)}catch(q){D.replaceChildren(t("div",{class:"form-error",text:q.message})),v.disabled=!1,v.textContent=i("auth.createAccount")}}},S(i("auth.username"),h,i("auth.usernameHint")),S(i("auth.email"),f),S(i("auth.password"),u,i("auth.passwordHint")),S(i("auth.displayName"),p,i("auth.displayHint")),D,v);o.append(y,t("div",{class:"auth-switch"},i("auth.already")," ",t("button",{type:"button",onClick:()=>m("login")},i("auth.login")))),setTimeout(()=>h.focus(),0)}function Ot(){let h=t("input",{type:"email",autocomplete:"email",placeholder:"you@example.com"}),f=t("div"),u=t("div"),p=t("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.sendReset")),D=t("form",{onSubmit:async v=>{v.preventDefault(),f.replaceChildren(),u.replaceChildren(),p.disabled=!0;try{let y=await g.forgot({email:h.value.trim()});y.token?(n=y.token,u.replaceChildren(t("p",{class:"muted",style:{marginBottom:".5rem"},text:i("auth.resetNoMail")}),t("div",{class:"callout",text:`#/reset?token=${y.token}`}),t("button",{class:"btn btn-primary btn-block mt",type:"button",onClick:()=>m("reset")},i("auth.setNewPassword")))):u.replaceChildren(t("p",{class:"muted",text:i("auth.resetSent")}))}catch(y){f.replaceChildren(t("div",{class:"form-error",text:y.message}))}finally{p.disabled=!1}}},t("p",{class:"muted",style:{marginBottom:"1rem"},text:i("auth.resetBlurb")}),S(i("auth.email"),h),f,u,p);o.append(D,t("div",{class:"auth-switch"},t("button",{type:"button",onClick:()=>m("login")},i("auth.backToLogin")))),setTimeout(()=>h.focus(),0)}function _t(){let h=t("input",{type:"password",autocomplete:"new-password",placeholder:i("auth.passwordHint")}),f=t("input",{type:"password",autocomplete:"new-password",placeholder:i("auth.repeatPassword")}),u=t("div"),p=t("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.updatePassword")),D=t("form",{onSubmit:async v=>{if(v.preventDefault(),u.replaceChildren(),h.value!==f.value){u.replaceChildren(t("div",{class:"form-error",text:i("auth.mismatch")}));return}p.disabled=!0;try{let{user:y,releaseSeen:R}=await g.reset({token:n,password:h.value});c(y,R)}catch(y){u.replaceChildren(t("div",{class:"form-error",text:y.message})),p.disabled=!1}}},t("p",{class:"muted",style:{marginBottom:"1rem"},text:i("auth.resetBlurb2")}),S(i("auth.newPassword"),h),S(i("auth.confirmPassword"),f),u,p);o.append(D,t("div",{class:"auth-switch"},t("button",{type:"button",onClick:()=>m("login")},i("auth.backToLogin")))),setTimeout(()=>h.focus(),0)}tt()}function J(e,a){let r=t("div",{class:"container"});r.appendChild(lt(a?"close":"compass",a?i("notfound.errorTitle"):i("notfound.title"),a?a.message:i("notfound.message"),t("button",{class:"btn btn-primary",type:"button",onClick:()=>x("/")},i("notfound.goHome")))),e.appendChild(r)}function St(e){let a=t("div",{class:"container deactivated-wrap"}),r=t("div",{class:"frame deactivated-card"},t("span",{class:"deactivated-icon"},w("pause")),t("h1",{class:"deactivated-title",text:i("deactivate.screenTitle")}),t("p",{class:"hint",text:i("deactivate.screenBody")})),n=t("button",{class:"btn btn-primary",type:"button"},w("unlock","sm"),i("deactivate.reactivate")),l=t("button",{class:"btn btn-ghost",type:"button"},i("deactivate.logout"));n.addEventListener("click",async()=>{n.disabled=!0;try{let{user:d}=await g.reactivateAccount();N(i("deactivate.reactivated"),"success"),L(d),C("authed")}catch(d){N(d.message||i("deactivate.reactivateFailed"),"error"),n.disabled=!1}}),l.addEventListener("click",async()=>{l.disabled=!0;try{await g.logout()}catch{}C("logout"),x("/")}),r.appendChild(t("div",{class:"deactivated-actions"},n,l)),a.appendChild(r),e.appendChild(a)}function Yt(){x("/login?add=1")}function jt(e){let a=t("div",{class:`account-row${e.current?" is-current":""}`}),r=t("button",{class:"account-pick",type:"button",disabled:e.current,onClick:async()=>{if(!e.current){r.disabled=!0;try{await g.switchAccount(e.id),location.hash="#/",location.reload()}catch(n){r.disabled=!1,N(n.message,"error")}}}},O(e,36),t("span",{class:"account-copy"},t("span",{class:"account-name",text:e.displayName||e.username}),t("span",{class:"account-handle",text:`@${e.username}`})),e.current?t("span",{class:"account-current",text:i("accounts.current")}):null);return a.appendChild(r),e.current||a.appendChild(t("button",{class:"icon-btn plain account-remove",type:"button","aria-label":i("accounts.remove"),title:i("accounts.remove"),onClick:async()=>{if(await nt({title:i("accounts.remove"),message:i("accounts.removeConfirm",{username:e.username}),confirmLabel:i("accounts.remove"),danger:!0}))try{await g.removeAccount(e.id),a.remove(),N(i("accounts.removed"),"success")}catch(l){N(l.message,"error")}}},w("close","sm"))),a}function Dt(){rt((e,a)=>{e.appendChild(t("div",{class:"modal-head"},t("h2",{text:i("accounts.title")}))),e.appendChild(t("p",{class:"muted",text:i("accounts.hint")}));let r=t("div",{class:"account-list"});e.appendChild(r);let n=t("button",{class:"sheet-item account-add",type:"button",onClick:()=>{a(),Yt()}},w("plus","sm"),t("span",{text:i("accounts.add")})),l=t("button",{class:"sheet-item danger",type:"button",onClick:()=>{a(),C("logout")}},w("logout","sm"),t("span",{text:i("action.logout")})),d=t("div",{class:"account-menu-actions"},n,l);e.appendChild(d),e.appendChild(t("div",{class:"modal-actions"},t("button",{class:"btn btn-ghost",type:"button",onClick:a},i("action.close")))),r.appendChild(t("div",{class:"account-loading",text:i("app.loading")})),(async()=>{let o=[];try{({accounts:o}=await g.accounts())}catch(c){r.replaceChildren(t("p",{class:"form-error",text:c.message}));return}if(r.replaceChildren(),!o.length){r.appendChild(t("p",{class:"muted",text:i("accounts.only")}));return}for(let c of o)r.appendChild(jt(c));o.length===1&&r.appendChild(t("p",{class:"hint",text:i("accounts.only")}))})()})}var k=document.getElementById("app"),Gt={feed:()=>import("./feed-QVH22UXO.js").then(e=>e.renderFeed),create:()=>import("./create-U3GKY2N4.js").then(e=>e.renderCreate),messages:()=>import("./messages-5IRZHQPR.js").then(e=>e.renderMessages),profile:()=>import("./profile-EECELUXU.js").then(e=>e.renderProfile),post:()=>import("./post-R4P4X5TB.js").then(e=>e.renderPost),settings:()=>import("./settings-SHGDDKG5.js").then(e=>e.renderSettings),privacy:()=>import("./privacy-VKB3FLZX.js").then(e=>e.renderPrivacy),friends:()=>import("./friends-74EDD6XI.js").then(e=>e.renderFriends),notifications:()=>import("./notifications-AKNNDC4P.js").then(e=>e.renderNotifications),hashtag:()=>import("./hashtag-JFU5N3LR.js").then(e=>e.renderHashtag),creator:()=>import("./creator-URHQSUEK.js").then(e=>e.renderCreator),suspended:()=>import("./suspended-I3WDCGP5.js").then(e=>e.renderSuspended)};function b(e){return async(a,r)=>{let n=await Gt[e]();if(a.isConnected)return n(a,r)}}var Jt=b("feed"),Qt=b("create"),Xt=b("messages"),Et=b("profile"),te=b("post"),ee=b("settings"),ie=b("privacy"),ae=b("friends"),re=b("notifications"),ne=b("hashtag"),le=b("creator"),oe=b("suspended"),se=[{path:"/",labelKey:"nav.home",icon:"home",isActive:e=>e==="/"},{path:"/settings",labelKey:"nav.settings",icon:"gear",isActive:e=>e.startsWith("/settings")},{path:"/create",labelKey:"nav.create",icon:"imagePlus",isActive:e=>e.startsWith("/create")},{path:"/messages",labelKey:"nav.messages",icon:"chat",isActive:e=>e.startsWith("/messages"),badge:!0},{path:"/profile",labelKey:"nav.profile",icon:"user",isActive:e=>e.startsWith("/u/")||e.startsWith("/profile"),profile:!0}],ce=["login","signup","forgot","reset"],Tt="twenty_whatsnew",Q=!1;globalThis.__TWENTY_VERSION__=M;var T=[],B=null,Pt="/",P=null,Z=!1;function he(){let e=(location.hash||"").replace(/^#/,"")||"/",[a,r]=e.split("?"),n=a.startsWith("/")?a:`/${a}`;return{path:n,parts:n.split("/").filter(Boolean),query:new URLSearchParams(r||"")}}function Nt(e){let a=[];for(let r of se){let n=r.profile?`/u/${encodeURIComponent(s.user.username)}`:r.path,l=t("button",{class:"nav-item",type:"button","aria-label":i(r.labelKey),onClick:()=>x(n)},w(r.icon),t("span",{text:i(r.labelKey)}),r.badge?t("span",{class:"badge",style:{display:"none"}},"0"):null);e.appendChild(l),a.push({item:r,btn:l})}return a}function de(){F(k);let e=t("nav",{class:"main-nav","aria-label":i("nav.primary")});B=t("span",{class:"badge notif-badge",style:{display:"none"}},"0");let a=t("header",{class:"topbar"},t("div",{class:"topbar-inner"},t("a",{class:"brand",href:"#/"},t("span",{class:"logo-badge"},I()),t("span",{class:"brand-name",text:".twenty"})),Ct(),e,t("div",{class:"topbar-actions"},t("button",{class:"icon-btn plain",type:"button","aria-label":i("nav.friends"),title:i("nav.friends"),onClick:()=>x("/friends")},w("people")),t("button",{class:"icon-btn plain notif-btn",type:"button","aria-label":i("nav.notifications"),title:i("nav.notifications"),onClick:()=>x("/notifications")},w("bell"),B),t("button",{class:"icon-btn plain account-btn",type:"button","aria-label":i("accounts.switch"),title:i("accounts.switch"),onClick:()=>Dt()},O(s.user,26)))),Ft(),kt(),At()),r=t("main",{class:"main",id:"main",tabindex:"-1"}),n=t("div",{class:"mobile-nav-inner"}),l=t("nav",{class:"mobile-nav","aria-label":i("nav.primary")},n),d=t("div",{class:"app-shell"},a,r,l);return k.appendChild(d),{main:r,refs:[...Nt(e),...Nt(n)]}}function fe(){let e=document.getElementById("main");if(!e||Z){Z=!1;let a=de();e=a.main,T=a.refs}return e}function Bt(e){for(let{item:a,btn:r}of T){if(r.classList.toggle("active",a.isActive(e)),a.isActive(e)?r.setAttribute("aria-current","page"):r.removeAttribute("aria-current"),!a.badge)continue;let n=r.querySelector(".badge");n&&(n.textContent=$(s.unread),n.style.display=s.unread>0?"":"none")}Rt()}function Rt(){if(!B)return;let e=s.notificationsUnread;B.textContent=$(e),B.style.display=e>0?"":"none"}async function ue(){try{await pt()}catch{}try{await g.logout()}catch{}P&&P(),P=null,L(null),s.conversations=[],s.unread=0,s.notifications=[],s.notificationsUnread=0,ut(),T=[],B=null,location.hash&&location.hash!=="#/"?location.hash="/":A()}function X(){!s.user||s.user.deactivated||s.user.suspended||gt(H())}function Lt(){P&&P(),P=null,!s.user?.suspended&&(P=ct({stream:s.streaming,onMessage:e=>{ft("dms")&&z("message"),C("message:new",e),ot()},onPost:e=>{e&&e.post&&C("post:new",e.post)},onNotification:()=>{z("notification"),_()}}))}async function A(){let{path:e,parts:a,query:r}=he();if(Pt=e,at(),st(),document.body.classList.remove("chat-open"),document.body.classList.remove("reading-focus"),document.body.classList.toggle("route-profile",!!s.user&&(a[0]==="u"||a[0]==="profile")),!s.user){F(k),T=[];let c=t("div");k.appendChild(c),G(c,{mode:a[0],query:r});return}if(s.user.deactivated){F(k),T=[];let c=t("div");k.appendChild(c),St(c);return}if(s.user.suspended){F(k),T=[];let c=t("div");k.appendChild(c),oe(c);return}if(a[0]==="login"&&r.get("add")==="1"){F(k),T=[];let c=t("div");k.appendChild(c),G(c,{mode:"login",addAccount:!0});return}if(ce.includes(a[0])||a[0]==="explore")return history.replaceState(null,"","#/"),A();let n=fe();Bt(e),F(n);let l=t("div",{class:"route-view"});n.appendChild(l),window.scrollTo(0,0);let[d,o]=a;try{return d?d==="settings"?await ee(l):d==="privacy"?await ie(l):d==="create"?await Qt(l,{query:r}):d==="messages"?await Xt(l,{id:o}):d==="friends"?await ae(l):d==="notifications"?await re(l):d==="u"?await Et(l,{username:decodeURIComponent(o||s.user.username)}):d==="profile"?await Et(l,{username:s.user.username}):d==="p"?await te(l,{id:o}):d==="tag"?await ne(l,{tag:o?decodeURIComponent(o):null}):d==="creator"?await le(l):J(l):await Jt(l)}catch(c){if(!l.isConnected)return;console.error(c),F(l),J(l,c)}}function pe(){let e=s.user&&s.user.releaseSeen;return Array.isArray(e)&&e.includes(M)}function ge(){try{localStorage.setItem(Tt,M)}catch{}s.user&&g.markReleaseSeen(M).catch(()=>{})}function Mt(){if(s.user&&(s.user.deactivated||s.user.suspended))return;let e=null;try{e=localStorage.getItem(Tt)}catch{}e===M||pe()||Q||(Q=!0,ge(),yt(M,{onClose:()=>{Q=!1}}))}async function me(){ht(),dt(),it(),xt(),K(),vt();try{let{user:e,realtime:a,releaseSeen:r}=await Promise.race([g.me(),new Promise((n,l)=>setTimeout(()=>l(new Error("auth timeout")),6e3))]);s.streaming=a!==!1,e&&Array.isArray(r)&&(e.releaseSeen=r),L(e)}catch{}E("tick",()=>{s.user&&V()}),E("conversations",()=>Bt(Pt)),E("notifications",()=>Rt()),E("authed",()=>{Lt(),s.user?.suspended?_():V({fresh:!0}),Y(),X(),A(),Mt()}),E("logout",ue),E("route",A),E("username",()=>{V({fresh:!0}),Z=!0,A()}),E("lang",()=>{K(),s.user&&X(),Z=!0,A()}),mt(e=>{try{let a=new URL(e,location.href);if(a.origin!==location.origin){location.href=a.href;return}if(a.pathname!==location.pathname){location.href=a.href;return}let r=a.hash||"#/";location.hash===r?A():location.hash=r}catch{}}),document.querySelector(".skip-link")?.addEventListener("click",e=>{e.preventDefault();let a=document.getElementById("main");a?a.focus():document.querySelector("#app input, #app button, #app a")?.focus()}),window.addEventListener("hashchange",A),location.hash||history.replaceState(null,"","#/"),s.user&&(Lt(),s.user.suspended?_():V({fresh:!0}),Y(),X()),A(),Mt()}me();
