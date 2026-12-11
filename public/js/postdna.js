/**
 * Post DNA — a compact, expandable, per-post metadata panel.
 *
 * Every value shown is already public on the post itself (its own creation
 * time, media count, likes, comments, the mood its author chose). Nothing here
 * exposes a private or internal identifier: the "serial" is a non-reversible
 * hash of the post id created server-side, never the raw database id.
 *
 * Where a post predates edit tracking the panel says "Unavailable" rather than
 * inventing a zero. The dominant colour is computed lazily in the browser from
 * the post's own cover image; it is never stored.
 */
import { el, icon, fullDate } from './ui.js';
import { t, formatNumber } from './i18n.js';
import { weatherChip, weatherLabel } from './weather.js';

const dominantCache = new Map();
let dominantQueue = null;

/** A post's kind, used for the panel's "type" row. A standalone Music Post has
 *  no image of its own; an image post that merely carries a music clip stays a
 *  photo/carousel so its type matches how the post is actually presented. */
export function postTypeKey(post) {
  if (post.music && !post.image) return 'dna.typeMusic';
  if (post.pollId) return 'dna.typePoll';
  if (post.article) return 'dna.typeArticle';
  if (Array.isArray(post.media) && post.media.length > 1) return 'dna.typeCarousel';
  if (post.image || (Array.isArray(post.media) && post.media.length === 1)) return 'dna.typePhoto';
  return 'dna.typeNote';
}

function mediaCount(post) {
  if (Array.isArray(post.media) && post.media.length) return post.media.length;
  return post.image ? 1 : 0;
}

function coverUrl(post) {
  if (post.image) return post.image;
  if (Array.isArray(post.media) && post.media.length) return post.media[0].image || null;
  if (post.music && post.music.cover) return post.music.cover;
  return null;
}

/** Average the visible pixels of a small, downscaled copy to a hex colour. */
function computeDominant(url) {
  return new Promise((resolve) => {
    if (!url) { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); } };
    const timeout = setTimeout(() => finish(null), 4000);
    img.onload = () => {
      clearTimeout(timeout);
      try {
        const size = 16;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        let r = 0; let g = 0; let b = 0; let n = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 32) continue;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n += 1;
        }
        if (!n) { finish(null); return; }
        const hex = (value) => Math.round(value / n).toString(16).padStart(2, '0');
        finish(`#${hex(r)}${hex(g)}${hex(b)}`);
      } catch {
        finish(null);
      }
    };
    img.onerror = () => { clearTimeout(timeout); finish(null); };
    img.src = url;
  });
}

/** Cached, queued dominant colour lookup so many cards never decode at once. */
function dominantColor(url) {
  if (!url) return Promise.resolve(null);
  if (dominantCache.has(url)) return Promise.resolve(dominantCache.get(url));
  if (!dominantQueue) {
    dominantQueue = { items: [], running: false };
  }
  const queue = dominantQueue;
  return new Promise((resolve) => {
    queue.items.push({ url, resolve });
    const pump = async () => {
      if (queue.running) return;
      queue.running = true;
      while (queue.items.length) {
        const job = queue.items.shift();
        let value = null;
        try {
          value = await computeDominant(job.url);
        } catch {
          value = null;
        }
        dominantCache.set(job.url, value);
        job.resolve(value);
      }
      queue.running = false;
    };
    pump();
  });
}

function row(labelKey, valueNode) {
  return el('div', { class: 'dna-row' },
    el('span', { class: 'dna-key', text: t(labelKey) }),
    el('span', { class: 'dna-val' }, valueNode));
}

function swatch(color) {
  if (!color) return el('span', { class: 'dna-muted', text: t('dna.unavailable') });
  return el('span', { class: 'dna-color' },
    el('span', { class: 'dna-swatch', style: { background: color }, 'aria-hidden': 'true' }),
    el('code', { class: 'dna-hex', text: color.toUpperCase() }));
}

/**
 * Build the expandable Post DNA panel for a post. Returns null when there is
 * nothing meaningful to show.
 */
export function postDnaPanel(post) {
  if (!post || !post.id) return null;
  const typeKey = postTypeKey(post);
  const rows = [];

  rows.push(row('dna.serial', el('code', { class: 'dna-serial', text: post.serial || t('dna.unavailable') })));
  rows.push(row('dna.type', el('span', { text: t(typeKey) })));

  const created = el('span', { text: fullDate(post.createdAt) });
  rows.push(row('dna.published', created));

  if (post.editedAt) {
    rows.push(row('dna.edited', el('span', { text: fullDate(post.editedAt) })));
  } else {
    rows.push(row('dna.edited', el('span', { class: 'dna-muted', text: t('dna.neverEdited') })));
  }

  rows.push(row('dna.editCount',
    post.editCount === null || post.editCount === undefined
      ? el('span', { class: 'dna-muted', text: t('dna.unavailable') })
      : el('span', { text: formatNumber(post.editCount) })));

  rows.push(row('dna.media', el('span', { text: formatNumber(mediaCount(post)) })));

  const mood = post.weather || '';
  rows.push(row('dna.weather', mood
    ? weatherChip(mood, { compact: true })
    : el('span', { class: 'dna-muted', text: t('weather.none') })));

  const likeCount = Number(post.likeCount) || 0;
  const commentCount = Number(post.commentCount) || 0;
  rows.push(row('dna.engagement', el('span', {},
    el('span', { class: 'dna-eng' }, icon('heart', 'sm'), ` ${formatNumber(likeCount)}`),
    el('span', { class: 'dna-eng' }, icon('chat', 'sm'), ` ${formatNumber(commentCount)}`))));

  // Dominant colour, filled in asynchronously so the panel opens instantly.
  const colorVal = el('span', { class: 'dna-muted', text: t('dna.computing') });
  rows.push(row('dna.dominantColor', colorVal));
  const url = coverUrl(post);
  if (url) {
    dominantColor(url).then((value) => {
      colorVal.replaceWith(swatch(value));
    });
  } else {
    colorVal.replaceWith(el('span', { class: 'dna-muted', text: t('dna.unavailable') }));
  }

  const panel = el('div', { class: 'dna-body', hidden: true }, ...rows);
  const toggle = el('button', { class: 'dna-toggle', type: 'button', 'aria-expanded': 'false' },
    icon('sparkle', 'sm'), el('span', { text: t('dna.show') }), icon('chevronDown', 'sm'));
  toggle.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.querySelector('span').textContent = t(open ? 'dna.hide' : 'dna.show');
  });

  return el('div', { class: 'post-dna' }, toggle, panel);
}
