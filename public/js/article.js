/**
 * Long-form articles: a small, safe block format shared by the composer, the
 * reader and the feed preview.
 *
 * The body is plain text. It is parsed into blocks (headings, quotes, lists,
 * code and paragraphs) with a tiny inline subset (**bold**, *italic*, `code`
 * and [label](https://url)), and every part is rendered with createElement and
 * text nodes — never innerHTML — so author text can never become markup.
 */
import { el, icon, openModal } from './ui.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { locationField } from './v10-ui.js';

const FENCE = /^```/;
const HEADING = /^(#{1,4})\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const BULLET = /^[-*]\s+(.*)$/;
const ORDERED = /^\d+[.)]\s+(.*)$/;
/** http(s) links only; anything else stays as written text. */
const LINK_HREF = /^https?:\/\//i;

/** Split a stored body into ordered blocks. Mirrors nothing on the server —
 *  the server only stores and bounds the text. */
export function parseArticleBlocks(body) {
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let para = [];
  let list = null;
  let code = null;
  const flushPara = () => { if (para.length) { blocks.push({ type: 'paragraph', text: para.join(' ') }); para = []; } };
  const flushList = () => { if (list) { blocks.push(list); list = null; } };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (code !== null) {
      if (FENCE.test(line)) { blocks.push({ type: 'code', text: code.join('\n') }); code = null; }
      else code.push(raw);
      continue;
    }
    if (FENCE.test(line)) { flushPara(); flushList(); code = []; continue; }
    if (!line.trim()) { flushPara(); flushList(); continue; }

    let m;
    if ((m = HEADING.exec(line))) {
      flushPara(); flushList();
      blocks.push({ type: 'heading', level: Math.min(3, m[1].length), text: m[2].trim() });
      continue;
    }
    if ((m = QUOTE.exec(line))) {
      flushPara(); flushList();
      blocks.push({ type: 'quote', text: m[1].trim() });
      continue;
    }
    if ((m = BULLET.exec(line))) {
      flushPara();
      if (!list || list.ordered) { flushList(); list = { type: 'list', ordered: false, items: [] }; }
      list.items.push(m[1].trim());
      continue;
    }
    if ((m = ORDERED.exec(line))) {
      flushPara();
      if (!list || !list.ordered) { flushList(); list = { type: 'list', ordered: true, items: [] }; }
      list.items.push(m[1].trim());
      continue;
    }
    flushList();
    para.push(line.trim());
  }
  if (code !== null && code.length) blocks.push({ type: 'code', text: code.join('\n') });
  flushPara();
  flushList();
  return blocks;
}

/** Render an inline string into `parent`, producing only safe DOM nodes. */
function appendInline(parent, text) {
  const re = /\*\*([^*]+)\*\*|\*([^*\n]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^\s)]+)\)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    if (m[1] !== undefined) parent.appendChild(el('strong', {}, m[1]));
    else if (m[2] !== undefined) parent.appendChild(el('em', {}, m[2]));
    else if (m[3] !== undefined) parent.appendChild(el('code', { class: 'article-inline-code' }, m[3]));
    else if (LINK_HREF.test(m[5])) {
      parent.appendChild(el('a', {
        class: 'rich-link', href: m[5], target: '_blank', rel: 'noopener noreferrer', dir: 'ltr', text: m[4],
      }));
    } else {
      parent.appendChild(document.createTextNode(m[0]));
    }
    last = re.lastIndex;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

/** The full article body as a safe DOM tree. */
export function renderArticle(body) {
  const wrap = el('div', { class: 'article-content', dir: 'auto' });
  for (const block of parseArticleBlocks(body)) {
    if (block.type === 'heading') {
      const node = el(`h${Math.min(4, (block.level || 2) + 1)}`, { class: 'article-heading' });
      appendInline(node, block.text);
      wrap.appendChild(node);
    } else if (block.type === 'quote') {
      const node = el('blockquote', { class: 'article-quote' });
      appendInline(node, block.text);
      wrap.appendChild(node);
    } else if (block.type === 'list') {
      const node = el(block.ordered ? 'ol' : 'ul', { class: 'article-list' });
      for (const item of block.items) {
        const li = el('li', {});
        appendInline(li, item);
        node.appendChild(li);
      }
      wrap.appendChild(node);
    } else if (block.type === 'code') {
      wrap.appendChild(el('pre', { class: 'article-code' }, el('code', { text: block.text })));
    } else {
      const node = el('p', { class: 'article-p' });
      appendInline(node, block.text);
      wrap.appendChild(node);
    }
  }
  return wrap;
}

/** Flatten the body to plain text (for excerpts and reading time). Inline
 *  markup is removed so previews never show raw `**`, backticks or link URLs. */
export function articlePlainText(body) {
  return parseArticleBlocks(body)
    .map((block) => (block.type === 'list' ? block.items.join(' ') : block.text || ''))
    .join(' ')
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A short, single-line preview of the body. */
export function articleExcerpt(body, max = 180) {
  const text = articlePlainText(body);
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

/* ------------------------------------------------------------------ */
/* Toolbar helpers                                                     */
/* ------------------------------------------------------------------ */

/** Wrap the current selection (or insert a placeholder), keeping it selected. */
export function wrapSelection(textarea, before, after = before, placeholder = '') {
  const { selectionStart: start, selectionEnd: end, value } = textarea;
  const chosen = value.slice(start, end) || placeholder;
  const next = `${value.slice(0, start)}${before}${chosen}${after}${value.slice(end)}`;
  textarea.value = next;
  const from = start + before.length;
  textarea.setSelectionRange(from, from + chosen.length);
  textarea.focus();
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Prefix every line touched by the selection (toggle on/off). */
export function prefixLines(textarea, prefix) {
  const { selectionStart: start, selectionEnd: end, value } = textarea;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  let lineEnd = value.indexOf('\n', end);
  if (lineEnd === -1) lineEnd = value.length;
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const all = lines.every((line) => line.startsWith(prefix));
  const nextLines = lines.map((line) => (all ? line.slice(prefix.length) : `${prefix}${line}`));
  const nextBlock = nextLines.join('\n');
  textarea.value = `${value.slice(0, lineStart)}${nextBlock}${value.slice(lineEnd)}`;
  textarea.setSelectionRange(lineStart, lineStart + nextBlock.length);
  textarea.focus();
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The formatting toolbar bound to one body textarea. */
export function articleToolbar(textarea) {
  const bar = el('div', { class: 'article-toolbar', role: 'toolbar' });
  const add = (iconName, labelKey, action) => bar.appendChild(el('button', {
    class: 'tool-btn', type: 'button', title: t(labelKey), 'aria-label': t(labelKey),
    onClick: action,
  }, icon(iconName, 'sm')));
  add('heading', 'article.heading', () => prefixLines(textarea, '## '));
  add('bold', 'article.bold', () => wrapSelection(textarea, '**', '**', t('article.boldWord')));
  add('italic', 'article.italic', () => wrapSelection(textarea, '*', '*', t('article.italicWord')));
  add('code', 'article.code', () => wrapSelection(textarea, '`', '`', 'code'));
  add('link', 'article.link', () => wrapSelection(textarea, '[', '](https://)', t('article.linkLabel')));
  add('quote', 'article.quote', () => prefixLines(textarea, '> '));
  add('list', 'article.bullet', () => prefixLines(textarea, '- '));
  add('listOrdered', 'article.numbered', () => prefixLines(textarea, '1. '));
  return bar;
}

/* ------------------------------------------------------------------ */
/* Feed preview + edit dialog                                          */
/* ------------------------------------------------------------------ */

/** A feed preview card: title, a short excerpt and a read affordance. The
 *  whole block is a link into the dedicated reader. */
export function articlePreview(post) {
  const title = post.article.title || t('article.untitled');
  const link = el('a', { class: 'article-preview', href: `#/p/${post.id}` },
    el('div', { class: 'article-preview-head' },
      el('span', { class: 'article-preview-label' }, icon('article', 'sm'), t('article.label')),
    ),
    el('h3', { class: 'article-preview-title', dir: 'auto', text: title, title }),
    el('p', { class: 'article-preview-excerpt', dir: 'auto', text: articleExcerpt(post.article.body) }),
    el('span', { class: 'article-preview-more' }, t('article.readMore'), icon('chevronRight', 'sm')),
  );
  return link;
}

/** Modal that edits an article's title and body in place. Resolves with the
 *  updated post, or null on cancel. The post id, likes and comments are never
 *  touched — only the two article columns are rewritten. */
export function editArticleDialog(post) {
  return new Promise((resolve) => {
    openModal((box, close) => {
      const titleInput = el('input', {
        class: 'content-input', type: 'text', maxlength: '120', dir: 'auto',
        placeholder: t('article.titlePlaceholder'),
      });
      titleInput.value = post.article ? post.article.title : '';
      const bodyInput = el('textarea', {
        class: 'content-input article-input', dir: 'auto', rows: '12',
        placeholder: t('article.bodyPlaceholder'),
      });
      bodyInput.value = post.article ? post.article.body : '';
      let locationValue = post.location
        ? { label: String(post.location.label || ''), detail: String(post.location.detail || '') }
        : null;
      const locationBlock = el('div', { class: 'field location-edit-field' },
        el('label', {}, icon('pin', 'sm'), ' ', t('location.label')),
        locationField(locationValue, (value) => { locationValue = value; }).node,
      );
      const errorBox = el('div');
      let busy = false;

      const saveBtn = el('button', { class: 'btn btn-primary', type: 'button' }, icon('check', 'sm'), t('action.save'));
      saveBtn.addEventListener('click', async () => {
        if (busy) return;
        if (!bodyInput.value.trim()) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: t('article.emptyBody') }));
          return;
        }
        busy = true;
        saveBtn.disabled = true;
        try {
          const { post: updated } = await api.editPost(post.id, {
            article: { title: titleInput.value.trim(), body: bodyInput.value },
            location: locationValue,
          });
          resolve(updated);
          close();
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
          busy = false;
          saveBtn.disabled = false;
        }
      });

      box.append(
        el('div', { class: 'modal-head' },
          el('h2', {}, icon('article', 'sm'), ' ', t('article.editTitle')),
          el('button', {
            class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close,
          }, icon('close')),
        ),
        articleToolbar(bodyInput),
        el('div', { class: 'field' },
          el('label', { text: t('article.titleLabel') }),
          titleInput,
        ),
        el('div', { class: 'field' },
          el('label', { text: t('article.bodyLabel') }),
          bodyInput,
        ),
        locationBlock,
        errorBox,
        el('div', { class: 'row wrap mt' },
          saveBtn,
          el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
        ),
      );
      setTimeout(() => bodyInput.focus(), 0);
    });
  });
}
