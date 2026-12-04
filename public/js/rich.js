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

/** Build a document fragment of text, mentions and external links. */
export function renderRichText(text) {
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
    // Skip URLs that overlap an email-like mention token.
    tokens.push({ type: 'url', start: m.index, end: m.index + m[0].length, url: m[0] });
  }
  tokens.sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const token of tokens) {
    if (token.start < cursor) continue;
    if (token.start > cursor) fragment.appendChild(document.createTextNode(source.slice(cursor, token.start)));
    if (token.type === 'mention') fragment.appendChild(mentionLink(token.name));
    else fragment.appendChild(externalLink(token.url));
    cursor = token.end;
  }
  if (cursor < source.length) fragment.appendChild(document.createTextNode(source.slice(cursor)));
  return fragment;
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

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./i, ''); } catch { return url; }
}

/** A container that fills in with a link preview when metadata is available. */
export function linkPreviewCard(url, { enabled = true } = {}) {
  const box = el('div', { class: 'link-preview-wrap' });
  if (!enabled || !url) return box;
  fetchPreview(url).then((data) => {
    if (!data || !data.ok || !box.isConnected) return;
    const card = el('a', {
      class: 'link-preview', href: url, target: '_blank', rel: 'noopener noreferrer',
    });
    if (data.image) {
      const media = el('span', { class: 'link-preview-media' });
      const img = el('img', { src: data.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => media.remove());
      media.appendChild(img);
      card.appendChild(media);
    }
    const body = el('span', { class: 'link-preview-body' });
    const site = el('span', { class: 'link-preview-site' });
    if (data.favicon) {
      const fav = el('img', { src: data.favicon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      fav.addEventListener('error', () => fav.remove());
      site.appendChild(fav);
    }
    site.appendChild(el('span', { text: data.siteName || hostOf(url) }));
    body.appendChild(site);
    if (data.title) body.appendChild(el('span', { class: 'link-preview-title', text: data.title }));
    if (data.description) body.appendChild(el('span', { class: 'link-preview-desc', text: data.description }));
    card.appendChild(body);
    box.replaceChildren(card);
  });
  return box;
}

/** True when a text contains something that could produce a preview. */
export function hasLink(text) {
  return !!firstUrl(text);
}

export const previewLabel = () => t('preview.linkPreview');