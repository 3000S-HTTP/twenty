/**
 * Hashtag recognition shared by the dev server and the Cloudflare Pages
 * Functions backend.
 *
 * A hashtag starts with `#` and continues with letters, digits or `_`, but it
 * must contain at least one letter. Letters are matched by Unicode property so
 * Latin (including French accents such as é, ç and œ) and Persian/Arabic both
 * work from the same rule. Nothing here touches the database.
 */

/** A single post may highlight at most this many distinct tags. */
export const MAX_HASHTAGS_PER_ITEM = 20;
/** Tags longer than this are ignored rather than stored. */
export const MAX_HASHTAG_LENGTH = 50;

const TOKEN_RE = /[\p{L}\p{N}_]/u;
const LETTER_RE = /\p{L}/u;
const WHOLE_RE = /^[\p{L}\p{N}_]+$/u;

/**
 * Fold a raw tag to a stable lookup key: NFC, lowercase, and the Arabic
 * yeh/kaf mapped to their Persian counterparts so either spelling of a Persian
 * word resolves to the same tag in this Persian-first app. Zero-width joiners,
 * which are common in Persian text, are dropped.
 */
export function normalizeHashtag(raw) {
  return String(raw || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u064A/g, '\u06CC') // Arabic yeh  -> Persian yeh
    .replace(/\u0643/g, '\u06A9') // Arabic kaf  -> Persian kaf
    .replace(/[\u200B-\u200D\uFEFF]/g, '');
}

/** Accept a value that may arrive with a leading `#` (for example a route
 *  segment) and return the normalized tag, or null when it is not valid. */
export function cleanHashtag(raw) {
  const tag = normalizeHashtag(String(raw == null ? '' : raw).replace(/^#/, '').trim());
  if (!tag || tag.length > MAX_HASHTAG_LENGTH) return null;
  if (!WHOLE_RE.test(tag) || !LETTER_RE.test(tag)) return null;
  return tag;
}

/**
 * Walk a piece of text and return the hashtags it contains, in order. Each
 * entry is `{ tag, display }`: `tag` is the normalized key, `display` keeps
 * the spelling the author typed (so #موج and #موج render as written). Text
 * that only looks like a tag (a # with no letter, or a longer-than-allowed
 * token) is skipped.
 */
export function parseHashtags(text) {
  const source = String(text || '');
  const out = [];
  const seen = new Set();
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] !== '#') continue;
    // A tag may not begin in the middle of another word or another tag.
    const prev = i > 0 ? source[i - 1] : '';
    if (prev && (TOKEN_RE.test(prev) || prev === '#')) continue;
    let j = i + 1;
    let token = '';
    while (j < source.length && TOKEN_RE.test(source[j]) && token.length < MAX_HASHTAG_LENGTH) {
      token += source[j];
      j += 1;
    }
    if (!token || !LETTER_RE.test(token)) continue;
    const tag = normalizeHashtag(token);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push({ tag, display: token });
    if (out.length >= MAX_HASHTAGS_PER_ITEM) break;
  }
  return out;
}
