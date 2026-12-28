import{B as T,C as xt,b as ht,h as dt,l as ft,o as ut,p as Y,r as pt,v as gt,w as yt,z as mt}from"./chunk-E7UKCOAW.js";import{j as wt}from"./chunk-6HYW5ZNY.js";import{E as O,F as y,G as e,H as A,I as _,R as L,S as rt,T as nt,U as lt,W as ot,X as c,Y as D,Z as b,_ as M,a as V,aa as st,ba as W,ca as I,d as i,e as K,f as it,fa as ct,g as $,ga as m,h as g,r as z,t as at}from"./chunk-4TJDQEN6.js";var bt=[".post",".grid-item",".conv-item",".notif-item",".skeleton",".weather-layer",".music-player",".pm",".st",".creator-light"].join(",");function vt(){let t=document.documentElement,a=()=>{t.classList.toggle("is-tab-hidden",!!document.hidden)};if(a(),document.addEventListener("visibilitychange",a),typeof IntersectionObserver!="function"||typeof MutationObserver!="function")return;let r=new WeakSet,n=new IntersectionObserver(d=>{for(let s of d)s.target.classList.toggle("anim-paused",!s.isIntersecting)},{rootMargin:"100px 0px 100px 0px"}),l=d=>{if(!d||d.nodeType!==1)return;let s=[];if(d.matches(bt)&&s.push(d),d.querySelectorAll)for(let v of d.querySelectorAll(bt))s.push(v);for(let v of s)r.has(v)||(r.add(v),n.observe(v))};l(document.body),new MutationObserver(d=>{for(let s of d)for(let v of s.addedNodes)v.nodeType===1&&l(v)}).observe(document.body,{childList:!0,subtree:!0})}var Zt=/[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/,qt=/[A-Za-z]/,U=[".caption-text",".note-text",".grid-note-text",".comment-body",".reply-quote-text",".profile-bio",".msg-text",".conv-item .who .last",".notif-text",".post-head .who a",".user-row .who .name",".comment .comment-meta .name",".reply-target .name",".reply-quote-name",".display-name > span",".conv-item .who .name .name-row > span:first-child",".chat-head .who .name.name-row > span:first-child",".song-text",".repost-note",".repost-by",".profile-pronouns",".profile-link-url",".pinned-item-text",".pinned-item-who",".msg-reaction"].join(", ");function Z(t,a){if(!t||t.nodeType!==Node.ELEMENT_NODE)return t;let r=a??t.textContent??"",n=Zt.test(r);return t.classList.toggle("has-persian",n),n?(t.setAttribute("lang","fa"),t.setAttribute("dir",qt.test(r)?"auto":"rtl"),t):(t.removeAttribute("lang"),t.setAttribute("dir","ltr"),t)}function Ct(t){!t||t.nodeType!==Node.ELEMENT_NODE||(t.matches(U)&&Z(t),t.querySelectorAll(U).forEach(a=>Z(a)))}var j=null;function Ft(){document.body&&(Ct(document.body),!j&&(j=new MutationObserver(t=>{for(let a of t){if(a.type==="characterData"){let n=a.target.parentElement?.closest(U);n&&Z(n);continue}for(let n of a.addedNodes)n.nodeType===Node.ELEMENT_NODE&&Ct(n);let r=a.target;if(r&&r.nodeType===Node.ELEMENT_NODE){let n=r.closest(U);n&&Z(n)}}}),j.observe(document.body,{childList:!0,subtree:!0,characterData:!0})))}var Kt=`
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
</svg>`,$t=`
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
</svg>`;function At(){return e("span",{class:"theme-crest","aria-hidden":"true",html:$t})}function kt(){return e("span",{class:"persian-band","aria-hidden":"true",html:Kt})}var zt=`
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
</svg>`;function St(){return e("span",{class:"woodcut-band","aria-hidden":"true",html:zt})}function Dt(){return e("div",{class:"doom-band","aria-hidden":"true"},e("span",{class:"doom-band-rule"}),e("img",{class:"doom-seal",src:"assets/doom/sovereign.svg",alt:"",width:"64",height:"72",decoding:"async"}),e("span",{class:"doom-band-rule"}))}var Yt=new Set(["login","signup","forgot","reset"]);function G(t,a={}){let r=Yt.has(a.mode)?a.mode:"login",n=e("div",{class:"auth-wrap"}),l=e("div",{class:"auth-lang"});for(let h of["en","fa","fr"]){let f=V()===h;l.appendChild(e("button",{class:`lang-chip${f?" active":""}`,type:"button",lang:h,"aria-pressed":String(f),onClick:async()=>{V()!==h&&(await it(h),b("lang",h))}},h==="fa"?"فارسی":h.toUpperCase()))}n.appendChild(l);let o=e("div",{class:"auth-card frame"});n.appendChild(o),t.appendChild(n);let d=(h,f)=>{if(a.addAccount){location.hash="#/",location.reload();return}h&&Array.isArray(f)&&(h.releaseSeen=f),M(h),b("authed"),m("/")},s=h=>{r=h,tt()};function v(){return e("div",{class:"brand"},e("span",{class:"logo-badge"},O()),e("span",{class:"brand-name",text:".twenty"}))}function C(h,f,u){return e("div",{class:"field"},e("label",{text:h}),f,u?e("span",{class:"hint",text:u}):null)}function tt(){A(o),o.appendChild(v()),a.addAccount?o.appendChild(e("p",{class:"tagline",text:i("accounts.addHint")})):(r==="login"||r==="signup")&&o.appendChild(e("p",{class:"tagline",text:i("app.tagline")})),r==="login"?It():r==="signup"?Ot():_t(),a.addAccount&&o.appendChild(e("button",{class:"btn btn-ghost btn-block",type:"button",onClick:()=>{location.hash="#/"}},y("back","sm"),i("accounts.back"))),o.appendChild(e("div",{class:"auth-switch"},i("app.built")))}function It(){let h=e("input",{type:"text",autocomplete:"username",placeholder:i("auth.identifierPlaceholder")}),f=e("input",{type:"password",autocomplete:"current-password",placeholder:i("auth.passwordPlaceholder")}),u=e("div"),w=e("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.login")),F=e("form",{onSubmit:async x=>{x.preventDefault(),u.replaceChildren(),w.disabled=!0,w.textContent=i("auth.loggingIn");try{let{user:E,releaseSeen:H}=await g.login({identifier:h.value.trim(),password:f.value});d(E,H)}catch(E){u.replaceChildren(e("div",{class:"form-error",text:E.message})),w.disabled=!1,w.textContent=i("auth.login")}}},C(i("auth.identifier"),h),C(i("auth.password"),f),u,w);o.append(F,e("div",{class:"auth-switch"},i("auth.newHere")," ",e("button",{type:"button",onClick:()=>s("signup")},i("auth.createAccount"))),e("div",{class:"auth-switch"},e("button",{type:"button",onClick:()=>s("forgot")},i("auth.forgot")))),setTimeout(()=>h.focus(),0)}function Ot(){let h=e("input",{type:"text",autocomplete:"username",placeholder:i("auth.usernamePlaceholder"),maxlength:"20"}),f=e("input",{type:"email",autocomplete:"email",placeholder:"you@example.com"}),u=e("input",{type:"password",autocomplete:"new-password",placeholder:i("auth.passwordHint")}),w=e("input",{type:"text",autocomplete:"name",placeholder:i("auth.optional")}),F=e("div"),x=e("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.createAccount")),E=e("form",{onSubmit:async H=>{H.preventDefault(),F.replaceChildren(),x.disabled=!0,x.textContent=i("auth.creating");try{let{user:N,releaseSeen:Wt,recoveryCode:Ut}=await g.signup({username:h.value.trim(),email:f.value.trim(),password:u.value,displayName:w.value.trim()});et(Ut,()=>d(N,Wt))}catch(N){F.replaceChildren(e("div",{class:"form-error",text:N.message})),x.disabled=!1,x.textContent=i("auth.createAccount")}}},C(i("auth.username"),h,i("auth.usernameHint")),C(i("auth.email"),f),C(i("auth.password"),u,i("auth.passwordHint")),C(i("auth.displayName"),w,i("auth.displayHint")),F,x);o.append(E,e("div",{class:"auth-switch"},i("auth.already")," ",e("button",{type:"button",onClick:()=>s("login")},i("auth.login")))),setTimeout(()=>h.focus(),0)}function et(h,f){l.remove();let u=e("h2",{tabindex:"-1",text:i("auth.recoveryCode")});o.replaceChildren(u,e("p",{class:"muted",style:{marginBottom:"1rem"},text:i("auth.saveCode")}),e("div",{class:"callout",dir:"ltr",tabindex:"0",style:{userSelect:"all"},text:h}),e("button",{class:"btn btn-primary btn-block mt",type:"button",onClick:()=>{o.replaceChildren(),n.prepend(l),f()}},i("auth.codeSaved"))),u.focus()}function _t(){let h=e("input",{type:"text",autocomplete:"username",placeholder:i("auth.identifierPlaceholder")}),f=e("input",{type:"text",autocomplete:"off",spellcheck:"false",dir:"ltr",maxlength:"64",placeholder:"xxxx-xxxx-xxxx-xxxx-xxxx"}),u=e("input",{type:"password",autocomplete:"new-password",placeholder:i("auth.passwordHint")}),w=e("input",{type:"password",autocomplete:"new-password",placeholder:i("auth.repeatPassword")}),F=e("div"),x=e("button",{class:"btn btn-primary btn-block",type:"submit"},i("auth.updatePassword")),E=e("form",{onSubmit:async H=>{if(H.preventDefault(),F.replaceChildren(),u.value!==w.value){F.replaceChildren(e("div",{class:"form-error",text:i("auth.mismatch")}));return}x.disabled=!0;try{let{recoveryCode:N}=await g.reset({identifier:h.value.trim(),code:f.value.trim(),password:u.value});et(N,()=>s("login"))}catch(N){F.replaceChildren(e("div",{class:"form-error",text:N.message})),x.disabled=!1}}},e("p",{class:"muted",style:{marginBottom:"1rem"},text:i("auth.resetBlurb")}),C(i("auth.identifier"),h),C(i("auth.recoveryCode"),f),C(i("auth.newPassword"),u),C(i("auth.confirmPassword"),w),F,x);o.append(E,e("div",{class:"auth-switch"},e("button",{type:"button",onClick:()=>s("login")},i("auth.backToLogin")))),setTimeout(()=>h.focus(),0)}tt()}function J(t,a){let r=e("div",{class:"container"});r.appendChild(ot(a?"close":"compass",a?i("notfound.errorTitle"):i("notfound.title"),a?a.message:i("notfound.message"),e("button",{class:"btn btn-primary",type:"button",onClick:()=>m("/")},i("notfound.goHome")))),t.appendChild(r)}function Et(t){let a=e("div",{class:"container deactivated-wrap"}),r=e("div",{class:"frame deactivated-card"},e("span",{class:"deactivated-icon"},y("pause")),e("h1",{class:"deactivated-title",text:i("deactivate.screenTitle")}),e("p",{class:"hint",text:i("deactivate.screenBody")})),n=e("button",{class:"btn btn-primary",type:"button"},y("unlock","sm"),i("deactivate.reactivate")),l=e("button",{class:"btn btn-ghost",type:"button"},i("deactivate.logout"));n.addEventListener("click",async()=>{n.disabled=!0;try{let{user:o}=await g.reactivateAccount();L(i("deactivate.reactivated"),"success"),M(o),b("authed")}catch(o){L(o.message||i("deactivate.reactivateFailed"),"error"),n.disabled=!1}}),l.addEventListener("click",async()=>{l.disabled=!0;try{await g.logout()}catch{}b("logout"),m("/")}),r.appendChild(e("div",{class:"deactivated-actions"},n,l)),a.appendChild(r),t.appendChild(a)}function jt(){m("/login?add=1")}function Gt(t){let a=e("div",{class:`account-row${t.current?" is-current":""}`}),r=e("button",{class:"account-pick",type:"button",disabled:t.current,onClick:async()=>{if(!t.current){r.disabled=!0;try{await g.switchAccount(t.id),location.hash="#/",location.reload()}catch(n){r.disabled=!1,L(n.message,"error")}}}},_(t,36),e("span",{class:"account-copy"},e("span",{class:"account-name",text:t.displayName||t.username}),e("span",{class:"account-handle",text:`@${t.username}`})),t.current?e("span",{class:"account-current",text:i("accounts.current")}):null);return a.appendChild(r),t.current||a.appendChild(e("button",{class:"icon-btn plain account-remove",type:"button","aria-label":i("accounts.remove"),title:i("accounts.remove"),onClick:async()=>{if(await lt({title:i("accounts.remove"),message:i("accounts.removeConfirm",{username:t.username}),confirmLabel:i("accounts.remove"),danger:!0}))try{await g.removeAccount(t.id),a.remove(),L(i("accounts.removed"),"success")}catch(l){L(l.message,"error")}}},y("close","sm"))),a}function Nt(){nt((t,a)=>{t.appendChild(e("div",{class:"modal-head"},e("h2",{text:i("accounts.title")}))),t.appendChild(e("p",{class:"muted",text:i("accounts.hint")}));let r=e("div",{class:"account-list"});t.appendChild(r);let n=e("button",{class:"sheet-item account-add",type:"button",onClick:()=>{a(),jt()}},y("plus","sm"),e("span",{text:i("accounts.add")})),l=e("button",{class:"sheet-item danger",type:"button",onClick:()=>{a(),b("logout")}},y("logout","sm"),e("span",{text:i("action.logout")})),o=e("div",{class:"account-menu-actions"},n,l);t.appendChild(o),t.appendChild(e("div",{class:"modal-actions"},e("button",{class:"btn btn-ghost",type:"button",onClick:a},i("action.close")))),r.appendChild(e("div",{class:"account-loading",text:i("app.loading")})),(async()=>{let d=[];try{({accounts:d}=await g.accounts())}catch(s){r.replaceChildren(e("p",{class:"form-error",text:s.message}));return}if(r.replaceChildren(),!d.length){r.appendChild(e("p",{class:"muted",text:i("accounts.only")}));return}for(let s of d)r.appendChild(Gt(s));d.length===1&&r.appendChild(e("p",{class:"hint",text:i("accounts.only")}))})()})}var k=document.getElementById("app"),Jt={feed:()=>import("./feed-PMYZJLW4.js").then(t=>t.renderFeed),create:()=>import("./create-ERH3REJQ.js").then(t=>t.renderCreate),messages:()=>import("./messages-XG6F5ROW.js").then(t=>t.renderMessages),profile:()=>import("./profile-WIZDHJG7.js").then(t=>t.renderProfile),post:()=>import("./post-CD5DB3YI.js").then(t=>t.renderPost),settings:()=>import("./settings-4BPTIPSG.js").then(t=>t.renderSettings),privacy:()=>import("./privacy-6NT5WQDO.js").then(t=>t.renderPrivacy),friends:()=>import("./friends-65JDFP4A.js").then(t=>t.renderFriends),notifications:()=>import("./notifications-363BBFHY.js").then(t=>t.renderNotifications),hashtag:()=>import("./hashtag-L3SGVZKG.js").then(t=>t.renderHashtag),creator:()=>import("./creator-IYYAEM6F.js").then(t=>t.renderCreator),suspended:()=>import("./suspended-HNC4CMYO.js").then(t=>t.renderSuspended),window:()=>import("./window-2NBEGKSK.js").then(t=>t.renderWindow),flower:()=>import("./flower-HIRVHEBL.js").then(t=>t.renderFlower),garden:()=>import("./flower-HIRVHEBL.js").then(t=>t.renderGarden),roll:()=>import("./roll-QQF4T5CH.js").then(t=>t.renderRoll)};function p(t){return async(a,r)=>{let n=await Jt[t]();if(a.isConnected)return n(a,r)}}var Qt=p("feed"),Xt=p("create"),te=p("messages"),Lt=p("profile"),ee=p("post"),ie=p("settings"),ae=p("privacy"),re=p("friends"),ne=p("notifications"),le=p("hashtag"),oe=p("creator"),se=p("suspended"),ce=p("window"),he=p("flower"),de=p("garden"),fe=p("roll"),ue=[{path:"/",labelKey:"nav.home",icon:"home",isActive:t=>t==="/"},{path:"/settings",labelKey:"nav.settings",icon:"gear",isActive:t=>t.startsWith("/settings")},{path:"/create",labelKey:"nav.create",icon:"imagePlus",isActive:t=>t.startsWith("/create")},{path:"/messages",labelKey:"nav.messages",icon:"chat",isActive:t=>t.startsWith("/messages"),badge:!0},{path:"/profile",labelKey:"nav.profile",icon:"user",isActive:t=>t.startsWith("/u/")||t.startsWith("/profile")||t.startsWith("/flower"),profile:!0}],pe=["login","signup","forgot","reset"],Bt="twenty_whatsnew",Q=!1;globalThis.__TWENTY_VERSION__=T;var P=[],R=null,Rt="/",B=null,q=!1;function ge(){let t=(location.hash||"").replace(/^#/,"")||"/",[a,r]=t.split("?"),n=a.startsWith("/")?a:`/${a}`;return{path:n,parts:n.split("/").filter(Boolean),query:new URLSearchParams(r||"")}}function Mt(t){let a=[];for(let r of ue){let n=r.profile?`/u/${encodeURIComponent(c.user.username)}`:r.path,l=e("button",{class:"nav-item",type:"button","aria-label":i(r.labelKey),onClick:()=>m(n)},y(r.icon),e("span",{text:i(r.labelKey)}),r.badge?e("span",{class:"badge",style:{display:"none"}},"0"):null);t.appendChild(l),a.push({item:r,btn:l})}return a}function ye(){A(k);let t=e("nav",{class:"main-nav","aria-label":i("nav.primary")});R=e("span",{class:"badge notif-badge",style:{display:"none"}},"0");let a=e("header",{class:"topbar"},e("div",{class:"topbar-inner"},e("a",{class:"brand",href:"#/"},e("span",{class:"logo-badge"},O()),e("span",{class:"brand-name",text:".twenty"})),At(),t,e("div",{class:"topbar-actions"},e("button",{class:"icon-btn plain",type:"button","aria-label":i("nav.friends"),title:i("nav.friends"),onClick:()=>m("/friends")},y("people")),e("button",{class:"icon-btn plain notif-btn",type:"button","aria-label":i("nav.notifications"),title:i("nav.notifications"),onClick:()=>m("/notifications")},y("bell"),R),e("button",{class:"icon-btn plain account-btn",type:"button","aria-label":i("accounts.switch"),title:i("accounts.switch"),onClick:()=>Nt()},_(c.user,26)))),kt(),St(),Dt());wt(a);let r=e("main",{class:"main",id:"main",tabindex:"-1"}),n=e("div",{class:"mobile-nav-inner"}),l=e("nav",{class:"mobile-nav","aria-label":i("nav.primary")},n),o=e("div",{class:"app-shell"},a,r,l);return k.appendChild(o),{main:r,refs:[...Mt(t),...Mt(n)]}}function me(){let t=document.getElementById("main");if(!t||q){q=!1;let a=ye();t=a.main,P=a.refs}return t}function Ht(t){for(let{item:a,btn:r}of P){if(r.classList.toggle("active",a.isActive(t)),a.isActive(t)?r.setAttribute("aria-current","page"):r.removeAttribute("aria-current"),!a.badge)continue;let n=r.querySelector(".badge");n&&(n.textContent=$(c.unread),n.style.display=c.unread>0?"":"none")}Vt()}function Vt(){if(!R)return;let t=c.notificationsUnread;R.textContent=$(t),R.style.display=t>0?"":"none"}async function we(){try{await gt()}catch{}try{await g.logout()}catch{}B&&B(),B=null,M(null),c.conversations=[],c.unread=0,c.notifications=[],c.notificationsUnread=0,pt(),P=[],R=null,location.hash&&location.hash!=="#/"?location.hash="/":S()}function X(){!c.user||c.user.deactivated||c.user.suspended||yt(V())}function Tt(){B&&B(),B=null,!c.user?.suspended&&(B=ht({stream:c.streaming,onMessage:t=>{ut("dms")&&z("message"),b("message:new",t),st()},onPost:t=>{t&&t.post&&b("post:new",t.post)},onNotification:()=>{z("notification"),W()}}))}async function S(){let{path:t,parts:a,query:r}=ge();if(Rt=t,rt(),ct(),document.body.classList.remove("chat-open"),document.body.classList.remove("reading-focus"),document.body.classList.toggle("route-profile",!!c.user&&(a[0]==="u"||a[0]==="profile")),!c.user){A(k),P=[];let s=e("div");k.appendChild(s),G(s,{mode:a[0],query:r});return}if(c.user.deactivated){A(k),P=[];let s=e("div");k.appendChild(s),Et(s);return}if(c.user.suspended){A(k),P=[];let s=e("div");k.appendChild(s),se(s);return}if(a[0]==="login"&&r.get("add")==="1"){A(k),P=[];let s=e("div");k.appendChild(s),G(s,{mode:"login",addAccount:!0});return}if(pe.includes(a[0])||a[0]==="explore")return history.replaceState(null,"","#/"),S();let n=me();Ht(t),A(n);let l=e("div",{class:"route-view"});n.appendChild(l),window.scrollTo(0,0);let[o,d]=a;try{if(!o)return await Qt(l);if(o==="window")return await ce(l,{photoId:r.get("photo")});if(o==="flower")return await he(l,{tab:r.get("tab")||void 0});if(o==="roll")return await fe(l);if(o==="settings")return await ie(l);if(o==="privacy")return await ae(l);if(o==="create")return await Xt(l,{query:r});if(o==="messages")return await te(l,{id:d});if(o==="friends")return await re(l);if(o==="notifications")return await ne(l);if(o==="u"){let s=decodeURIComponent(d||c.user.username);return a[2]==="garden"?await de(l,{username:s}):await Lt(l,{username:s})}return o==="profile"?await Lt(l,{username:c.user.username}):o==="p"?await ee(l,{id:d}):o==="tag"?await le(l,{tag:d?decodeURIComponent(d):null}):o==="creator"?await oe(l):J(l)}catch(s){if(!l.isConnected)return;console.error(s),A(l),J(l,s)}}function xe(){let t=c.user&&c.user.releaseSeen;return Array.isArray(t)&&t.includes(T)}function be(){try{localStorage.setItem(Bt,T)}catch{}c.user&&g.markReleaseSeen(T).catch(()=>{})}function Pt(){if(c.user&&(c.user.deactivated||c.user.suspended))return;let t=null;try{t=localStorage.getItem(Bt)}catch{}t===T||xe()||Q||(Q=!0,be(),xt(T,{onClose:()=>{Q=!1}}))}async function ve(){dt(),ft(),at(),vt(),K(),Ft();try{let{user:t,realtime:a,releaseSeen:r}=await Promise.race([g.me(),new Promise((n,l)=>setTimeout(()=>l(new Error("auth timeout")),6e3))]);c.streaming=a!==!1,t&&Array.isArray(r)&&(t.releaseSeen=r),M(t)}catch{}D("tick",()=>{c.user&&I()}),D("conversations",()=>Ht(Rt)),D("notifications",()=>Vt()),D("authed",()=>{Tt(),c.user?.suspended?W():I({fresh:!0}),Y(),X(),S(),Pt()}),D("logout",we),D("route",S),D("username",()=>{I({fresh:!0}),q=!0,S()}),D("lang",()=>{K(),c.user&&X(),q=!0,S()}),mt(t=>{try{let a=new URL(t,location.href);if(a.origin!==location.origin){location.href=a.href;return}if(a.pathname!==location.pathname){location.href=a.href;return}let r=a.hash||"#/";location.hash===r?S():location.hash=r}catch{}}),document.querySelector(".skip-link")?.addEventListener("click",t=>{t.preventDefault();let a=document.getElementById("main");a?a.focus():document.querySelector("#app input, #app button, #app a")?.focus()}),window.addEventListener("hashchange",S),location.hash||history.replaceState(null,"","#/"),c.user&&(Tt(),c.user.suspended?W():I({fresh:!0}),Y(),X()),S(),Pt()}ve();
