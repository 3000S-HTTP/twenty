/**
 * Rich text helpers shared by posts, comments and Direct messages:
 *  - `@username` mentions become profile links, but only while the account
 *    still exists (resolved lazily and cached).
 *  - `http(s)://` URLs become safe external links.
 *  - An optional, SSRF-guarded link preview card is appended for the first URL.
 *
 * Nothing here executes fetched content: preview metadata is written with
 * textContent and only http(s) image URLs are ever put in an <img>.
 */
import { el } from './ui.js';
import { api } from './api.js';
import { t } from './i18n.js';

const MENTION_RE = /(^|[\s([{>«"'’”])@([A-Za-z0-9_]{3,20})/g;
const URL_RE = /https?:\/\/[^\s<>"'’”)\]}]+/gi;

const knownMentions = new Map(); // lower-name -> boolean
const mentionNodes = new Map(); // lower-name -> Set<HTMLAnchorElement>
let mentionTimer = null;

function demoteMention(node) {
  if (!node.isConnected) return;
  node.replaceWith(el('span', { class: 'mention is-unknown', text: node.textContent }));
}

function flushMentions() {
  mentionTimer = null;
  const names = [...mentionNodes.keys()].filter((name) => !knownMentions.has(name));
  if (!names.length) return;
  api.resolveMentions(names).then(({ users }) => {
    const existing = new Set((users || []).map((user) => String(user.username).toLowerCase()));
    for (const name of names) {
      knownMentions.set(name, existing.has(name));
      for (const node of mentionNodes.get(name) || []) {
        if (!existing.has(name)) demoteMention(node);
      }
      mentionNodes.delete(name);
    }
  }).catch(() => {
    // Network failure: leave the mentions as links; a later render retries.
  });
}

function queueMention(name, node) {
  const key = name.toLowerCase();
  if (knownMentions.has(key)) {
    if (!knownMentions.get(key)) demoteMention(node);
    return;
  }
  if (!mentionNodes.has(key)) mentionNodes.set(key, new Set());
  mentionNodes.get(key).add(node);
  if (!mentionTimer) mentionTimer = setTimeout(flushMentions, 120);
}

function mentionLink(name) {
  const node = el('a', {
    class: 'mention',
    href: `#/u/${encodeURIComponent(name)}`,
    text: `@${name}`,
    dir: 'auto',
  });
  queueMention(name, node);
  return node;
}

function externalLink(url) {
  return el('a', {
    class: 'rich-link', href: url, target: '_blank', rel: 'noopener noreferrer', dir: 'ltr',
    text: url,
  });
}

/* Hashtags: `#` plus letters/digits/underscore with at least one letter, so
 * Latin (including French accents) and Persian both work. The tag is folded
 * the same way the server folds it, so the link always resolves to the right
 * discovery page. */
const HASHTAG_MAX = 50;
const HASHTAG_TOKEN = /[\p{L}\p{N}_]/u;
const HASHTAG_RE = /(^|[^\p{L}\p{N}_#])#([\p{L}\p{N}_]+)/gu;

/** The client-side twin of shared/hashtags.js normalizeHashtag(). */
export function normalizeHashtag(raw) {
  return String(raw || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/[\u200B-\u200D\uFEFF]/g, '');
}

/** A valid tag has at least one letter and is not only digits/underscores. */
function validHashtagToken(token) {
  if (!token || token.length > HASHTAG_MAX) return false;
  return /\p{L}/u.test(token);
}

function hashtagLink(tag, display) {
  return el('a', {
    class: 'hashtag',
    href: `#/tag/${encodeURIComponent(tag)}`,
    text: `#${display}`,
    dir: 'auto',
  });
}

/** Build a document fragment of text, mentions and external links.
 *
 *  When `previews` is true each URL gets its own slot: the URL stays visible
 *  (and clickable) while the preview loads, then is replaced in place by a
 *  compact card. If metadata is missing or the fetch fails, the URL link is
 *  left exactly where it was. Surrounding text is always preserved. */
export function renderRichText(text, { previews = false } = {}) {
  const source = String(text || '');
  const fragment = document.createDocumentFragment();
  const tokens = [];
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(source))) {
    tokens.push({ type: 'mention', start: m.index + m[1].length, end: m.index + m[0].length, name: m[2] });
  }
  URL_RE.lastIndex = 0;
  while ((m = URL_RE.exec(source))) {
    tokens.push({ type: 'url', start: m.index, end: m.index + m[0].length, url: m[0] });
  }
  HASHTAG_RE.lastIndex = 0;
  while ((m = HASHTAG_RE.exec(source))) {
    const token = m[2];
    if (!validHashtagToken(token)) continue;
    tokens.push({
      type: 'hashtag',
      start: m.index + m[1].length,
      end: m.index + m[0].length,
      tag: normalizeHashtag(token),
      display: token,
    });
  }
  tokens.sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const token of tokens) {
    if (token.start < cursor) continue;
    if (token.start > cursor) fragment.appendChild(document.createTextNode(source.slice(cursor, token.start)));
    if (token.type === 'mention') {
      fragment.appendChild(mentionLink(token.name));
    } else if (token.type === 'hashtag') {
      fragment.appendChild(hashtagLink(token.tag, token.display));
    } else {
      fragment.appendChild(urlSlot(token.url, previews));
    }
    cursor = token.end;
  }
  if (cursor < source.length) fragment.appendChild(document.createTextNode(source.slice(cursor)));
  return fragment;
}

/** The URL's original position. Holds the live link until a preview replaces it. */
function urlSlot(url, previews) {
  const slot = el('span', { class: 'link-preview-slot', dir: 'ltr' });
  slot.appendChild(externalLink(url));
  if (previews) mountInlinePreview(slot, url);
  return slot;
}

/** Quote a value inside a CSS `url()` so an odd image URL can never break out. */
export function cssUrl(value) {
  const raw = String(value || '');
  return `url("${raw.replace(/["\\\r\n]/g, (ch) => (ch === '\r' || ch === '\n' ? '' : `\\${ch}`))}")`;
}

/** The media block of a preview. A blurred, cover copy of the same picture
 *  fills the space behind the sharp original, which is shown with
 *  `object-fit: contain`, so portrait, landscape and square artwork all keep
 *  their natural proportions instead of being cropped. */
function previewMedia(image) {
  const media = el('span', { class: 'link-preview-media' });
  const blur = el('span', { class: 'link-preview-media-bg', 'aria-hidden': 'true' });
  blur.style.backgroundImage = cssUrl(image);
  const img = el('img', {
    src: image, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
  });
  img.addEventListener('error', () => {
    // Broken image: drop the whole media block and fall back to a text row.
    const card = media.closest('.link-preview');
    media.remove();
    if (card) card.classList.add('no-media');
  });
  media.append(blur, img);
  return media;
}

/** The text column: the site row (favicon or pixel monogram plus the site
 *  name), the full title and a short description. Titles wrap in full; only the
 *  description is clamped, and even that falls back gracefully when empty. */
function previewBody(data, url) {
  const host = hostOf(url);
  const body = el('span', { class: 'link-preview-body' });
  const site = el('span', { class: 'link-preview-site' });
  // A favicon is shown only when the page actually declared one and it loads;
  // otherwise the pixel monogram keeps the source recognisable without a
  // broken-image icon or a third-party favicon service.
  if (data.favicon) {
    const favicon = el('img', {
      class: 'link-preview-favicon', src: data.favicon, alt: '',
      loading: 'lazy', referrerpolicy: 'no-referrer', width: '16', height: '16',
    });
    favicon.addEventListener('error', () => {
      favicon.replaceWith(el('span', { class: 'link-preview-mono', text: monogramOf(host), 'aria-hidden': 'true' }));
    });
    site.appendChild(favicon);
  } else {
    site.appendChild(el('span', { class: 'link-preview-mono', text: monogramOf(host), 'aria-hidden': 'true' }));
  }
  site.appendChild(el('span', { class: 'link-preview-domain', dir: 'ltr', text: data.siteName || host }));
  body.appendChild(site);
  // A long headline is clamped to a few clean lines with an ellipsis (never cut
  // mid-line); the full text stays available as a tooltip and in the opened link.
  if (data.title) body.appendChild(el('span', { class: 'link-preview-title', dir: 'auto', text: data.title, title: data.title }));
  if (data.description) body.appendChild(el('span', { class: 'link-preview-desc', dir: 'auto', text: data.description }));
  return body;
}

/** The shared inner markup of a preview card: media (when there is artwork)
 *  followed by the text column. Reused by the inline card below and by the
 *  profile Posts grid tile, so both surfaces show the same presentation and the
 *  same, untruncated title. */
export function buildPreviewContent(data, url) {
  const fragment = document.createDocumentFragment();
  if (data.image) fragment.appendChild(previewMedia(data.image));
  fragment.appendChild(previewBody(data, url));
  return fragment;
}

function buildPreviewCard(data, url) {
  if (!data) return null;
  const card = el('a', {
    class: 'link-preview', href: url, target: '_blank', rel: 'noopener noreferrer',
  });
  // Missing artwork is normal: the card simply becomes a text block.
  if (!data.image) card.classList.add('no-media');
  card.appendChild(buildPreviewContent(data, url));
  return card;
}

/** First letter of a domain, used as a dependable pixel "favicon". */
function monogramOf(host) {
  const letter = String(host || '').replace(/^www\./i, '').charAt(0);
  return letter ? letter.toUpperCase() : '?';
}

/** True only when the metadata is actually usable as a card. */
function usablePreview(data) {
  return !!data && data.ok === true && !!(data.title || data.description || data.siteName || data.image);
}

function mountInlinePreview(slot, url) {
  if (slot.dataset.preview === 'mounted') return;
  slot.dataset.preview = 'pending';
  fetchPreview(url).then((data) => {
    // The message may have been re-rendered while loading; only touch a slot
    // that is still in the document, and never mount twice.
    if (!slot.isConnected || slot.dataset.preview === 'mounted') return;
    if (!usablePreview(data)) {
      slot.dataset.preview = 'fallback';
      return;
    }
    const card = buildPreviewCard(data, url);
    if (!card) { slot.dataset.preview = 'fallback'; return; }
    slot.dataset.preview = 'mounted';
    slot.replaceChildren(card);
  }).catch(() => {
    slot.dataset.preview = 'fallback';
  });
}

/** The first safe http(s) URL in a piece of text, or null. */
export function firstUrl(text) {
  URL_RE.lastIndex = 0;
  const match = URL_RE.exec(String(text || ''));
  return match ? match[0] : null;
}

const previewCache = new Map(); // url -> promise<preview|null>

function fetchPreview(url) {
  if (!previewCache.has(url)) {
    previewCache.set(url, api.linkPreview(url).catch(() => null));
  }
  return previewCache.get(url);
}

/** Shared, cached preview metadata lookup (used by the profile grid). */
export function getLinkPreview(url) {
  return fetchPreview(url);
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./i, ''); } catch { return url; }
}

/** A container that fills in with a link preview when metadata is available. */
export function linkPreviewCard(url, { enabled = true } = {}) {
  const box = el('div', { class: 'link-preview-wrap' });
  if (!enabled || !url) return box;
  fetchPreview(url).then((data) => {
    if (!box.isConnected || !usablePreview(data)) return;
    const card = buildPreviewCard(data, url);
    if (card) box.replaceChildren(card);
  }).catch(() => { /* keep the surrounding URL/fallback */ });
  return box;
}

/** True when a text contains something that could produce a preview. */
export function hasLink(text) {
  return !!firstUrl(text);
}

export const previewLabel = () => t('preview.linkPreview');