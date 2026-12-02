/**
 * Language-aware typography for user-generated content.
 *
 * Font selection itself is done by the browser, per glyph: content surfaces
 * use a stack that asks for the English pixel face first and the self-hosted
 * Rooyin face straight after it, so Latin runs keep the English look while
 * Persian/Arabic runs always land on Rooyin, whichever UI language is active.
 *
 * This module adds the matching language + direction metadata at render time
 * (and for content inserted later), so mixed text keeps correct bidi order and
 * screen readers know which runs are Persian. It never rewrites the text.
 */

/* Arabic-script letters and punctuation, but not the Arabic-Indic or Extended
   Arabic-Indic digits, so "۱۲۳" or "123" never forces a direction by itself. */
const PERSIAN_RE = /[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_RE = /[A-Za-z]/;

/* Text-bearing content nodes. These are the actual text leaves, never flex
   wrappers, so setting `dir` cannot reorder avatars or badges. */
export const CONTENT_SELECTOR = [
  '.caption-text',
  '.note-text',
  '.grid-note-text',
  '.comment-body',
  '.reply-quote-text',
  '.profile-bio',
  '.msg-text',
  '.conv-item .who .last',
  '.notif-text',
  '.post-head .who a',
  '.user-row .who .name',
  '.comment .comment-meta .name',
  '.reply-target .name',
  '.reply-quote-name',
  '.display-name > span',
  '.conv-item .who .name .name-row > span:first-child',
  '.chat-head .who .name.name-row > span:first-child',
  // Dynamic surfaces that can carry Persian text outside the main feed.
  '.song-title',
  '.repost-note',
  '.repost-by',
  '.profile-pronouns',
  '.profile-link-url',
  '.pinned-item-text',
  '.pinned-item-who',
  '.msg-reaction',
].join(', ');

export function hasPersianText(value) {
  return PERSIAN_RE.test(String(value ?? ''));
}

/**
 * Mark one content element with the language and direction of its text.
 * Persian-only text is RTL, English-only text is LTR, mixed text is auto so
 * the bidi algorithm orders each run correctly. The text itself is untouched.
 */
export function decorateContent(node, text) {
  if (!node || node.nodeType !== Node.ELEMENT_NODE) return node;
  const value = text ?? node.textContent ?? '';
  const persian = PERSIAN_RE.test(value);
  node.classList.toggle('has-persian', persian);
  if (!persian) {
    node.removeAttribute('lang');
    node.setAttribute('dir', 'ltr');
    return node;
  }
  node.setAttribute('lang', 'fa');
  node.setAttribute('dir', LATIN_RE.test(value) ? 'auto' : 'rtl');
  return node;
}

function scan(root) {
  if (!root || root.nodeType !== Node.ELEMENT_NODE) return;
  if (root.matches(CONTENT_SELECTOR)) decorateContent(root);
  root.querySelectorAll(CONTENT_SELECTOR).forEach((node) => decorateContent(node));
}

let observer = null;

/**
 * Decorate content already on the page and keep watching for new content
 * (new posts, streamed messages, freshly submitted comments, pagination).
 * Only child/text changes are observed, so the marker attributes below never
 * feed back into the observer.
 */
export function initContentTypography() {
  if (!document.body) return;
  scan(document.body);
  if (observer) return;

  observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') {
        const host = record.target.parentElement?.closest(CONTENT_SELECTOR);
        if (host) decorateContent(host);
        continue;
      }
      for (const added of record.addedNodes) {
        if (added.nodeType === Node.ELEMENT_NODE) scan(added);
      }
      const target = record.target;
      if (target && target.nodeType === Node.ELEMENT_NODE) {
        const host = target.closest(CONTENT_SELECTOR);
        if (host) decorateContent(host);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}