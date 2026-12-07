/**
 * Hashtag type-ahead for the composer and any other text input.
 *
 * As soon as the caret sits after a `#word`, the matching tags from real posts
 * are offered. Choosing one inserts `#display ` and leaves the caret ready for
 * the next word. Nothing is stored until the post is sent.
 */
import { el, icon, clear } from './ui.js';
import { api } from './api.js';
import { t, formatNumber } from './i18n.js';

const TOKEN = /[\p{L}\p{N}_]/u;

/** The `#tag` the caret is currently inside, or null. */
function activeTag(input) {
  const value = input.value;
  const end = input.selectionStart;
  if (end === null || end === undefined) return null;
  let i = end - 1;
  while (i >= 0 && TOKEN.test(value[i])) i -= 1;
  if (i < 0 || value[i] !== '#') return null;
  const before = i > 0 ? value[i - 1] : '';
  if (before && (TOKEN.test(before) || before === '#')) return null;
  return { start: i, end, token: value.slice(i + 1, end) };
}

export function hashtagSuggest(input) {
  const box = el('div', { class: 'hashtag-suggest', hidden: true });
  let items = [];
  let index = -1;
  let timer = null;

  const close = () => {
    box.hidden = true;
    box.replaceChildren();
    items = [];
    index = -1;
  };

  const accept = (item) => {
    if (!item) return;
    const span = activeTag(input);
    if (!span) { close(); return; }
    const inserted = `#${item.display} `;
    const value = input.value;
    input.value = `${value.slice(0, span.start)}${inserted}${value.slice(span.end)}`;
    const caret = span.start + inserted.length;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    close();
  };

  const highlight = () => {
    [...box.children].forEach((row, i) => row.classList.toggle('is-active', i === index));
  };

  const paint = (hashtags) => {
    clear(box);
    items = hashtags;
    index = hashtags.length ? 0 : -1;
    if (!hashtags.length) {
      box.hidden = true;
      return;
    }
    hashtags.forEach((hashtag, i) => {
      const row = el('button', {
        class: 'hashtag-suggest-row', type: 'button', role: 'option', dir: 'auto',
        onClick: (event) => { event.preventDefault(); accept(hashtag); },
      },
        el('span', { class: 'hashtag-suggest-tag', text: `#${hashtag.display}` }),
        el('span', { class: 'hashtag-suggest-count', text: formatNumber(hashtag.postCount || 0), title: t('hashtag.posts') }),
        i === 0 ? el('span', { class: 'hashtag-suggest-hint' }, icon('cornerDownLeft', 'sm')) : null,
      );
      box.appendChild(row);
    });
    highlight();
    box.hidden = false;
  };

  const refresh = () => {
    const span = activeTag(input);
    if (!span) { close(); return; }
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const { hashtags } = await api.searchHashtags(span.token, 6);
        // The caret may have moved while the request was in flight.
        if (!activeTag(input)) { close(); return; }
        paint(hashtags);
      } catch {
        close();
      }
    }, 160);
  };

  input.addEventListener('input', refresh);
  input.addEventListener('click', refresh);
  input.addEventListener('blur', () => setTimeout(close, 150));
  input.addEventListener('keydown', (event) => {
    if (box.hidden || !items.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      index = (index + 1) % items.length;
      highlight();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      index = (index - 1 + items.length) % items.length;
      highlight();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      accept(items[index]);
    } else if (event.key === 'Escape') {
      close();
    }
  });

  return box;
}
