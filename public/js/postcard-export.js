/**
 * Post-to-Card: turn any post into a shareable image card.
 *
 * Everything is drawn locally on a <canvas> — no server, no third-party image
 * service, no paid plan. The card shows the post image plus its text, author,
 * date and a small .twenty wordmark, and can be downloaded as a PNG or shared
 * through the OS share sheet.
 *
 * The generator never creates a post, never calls the API and never touches the
 * database: it is a pure, read-only view of content the viewer can already see.
 */

import { el, icon, openModal, toast } from './ui.js';
import { t, locale, getLang } from './i18n.js';
import { on } from './store.js';

/* ------------------------------------------------------------------ */
/* Palettes + templates                                                */
/* ------------------------------------------------------------------ */

export const CARD_BACKGROUNDS = [
  { id: 'ink', value: '#10131c', nameKey: 'cardcolor.ink' },
  { id: 'slate', value: '#1b2130', nameKey: 'cardcolor.slate' },
  { id: 'cream', value: '#f7f1e3', nameKey: 'cardcolor.cream' },
  { id: 'white', value: '#ffffff', nameKey: 'cardcolor.white' },
  { id: 'sand', value: '#e8d9b5', nameKey: 'cardcolor.sand' },
  { id: 'sky', value: '#cfe6ff', nameKey: 'cardcolor.sky' },
  { id: 'rose', value: '#ffd9e0', nameKey: 'cardcolor.rose' },
  { id: 'mint', value: '#d6f5e3', nameKey: 'cardcolor.mint' },
];

export const CARD_ACCENTS = [
  { id: 'red', value: '#b13e53', nameKey: 'cardcolor.red' },
  { id: 'orange', value: '#ef7d57', nameKey: 'cardcolor.orange' },
  { id: 'amber', value: '#e0a020', nameKey: 'cardcolor.amber' },
  { id: 'green', value: '#3fa66a', nameKey: 'cardcolor.green' },
  { id: 'blue', value: '#2e5f8a', nameKey: 'cardcolor.blue' },
  { id: 'purple', value: '#7b5ea7', nameKey: 'cardcolor.purple' },
  { id: 'pink', value: '#e0559b', nameKey: 'cardcolor.pink' },
  { id: 'mono', value: '#16181d', nameKey: 'cardcolor.mono' },
];

/* Each template is a small set of drawing flags rather than a separate
   renderer, so the options stay consistent across every look. */
export const CARD_TEMPLATES = [
  { id: 'classic', labelKey: 'cardgen.tplClassic', border: 10, pad: 64, band: false, imageInset: 0, polaroid: false, terminal: false },
  { id: 'frame', labelKey: 'cardgen.tplFrame', border: 26, pad: 92, band: false, imageInset: 8, polaroid: false, terminal: false },
  { id: 'banner', labelKey: 'cardgen.tplBanner', border: 0, pad: 68, band: true, imageInset: 0, polaroid: false, terminal: false },
  { id: 'polaroid', labelKey: 'cardgen.tplPolaroid', border: 0, pad: 56, band: false, imageInset: 0, polaroid: true, terminal: false },
  { id: 'terminal', labelKey: 'cardgen.tplTerminal', border: 6, pad: 60, band: false, imageInset: 0, polaroid: false, terminal: true },
];

const SIZE = {
  square: { w: 1080, h: 1080 },
  portrait: { w: 1080, h: 1350 },
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function cssVar(name, fallback) {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  } catch {
    return fallback;
  }
}

function pixelFont() {
  const stack = cssVar('--font-pixel', '"Pixelify Sans", "RooyinFree", sans-serif');
  return `${stack}, "Pixelify Sans", "RooyinFree", system-ui, sans-serif`;
}

function isLight(hex) {
  const value = String(hex || '').replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  // Relative luminance, good enough to pick readable ink.
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image-load'));
    img.src = src;
  });
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Wrap text into lines that fit `maxWidth`, breaking on words then letters. */
function wrapLines(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !line) {
      line = candidate;
    } else {
      lines.push(line);
      line = word;
    }
    // A single very long word still has to break somewhere.
    while (ctx.measureText(line).width > maxWidth && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxWidth) cut -= 1;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Trim `lines` so they fit `maxLines`, adding an ellipsis when cut. */
function clampLines(lines, maxLines) {
  if (lines.length <= maxLines) return lines;
  const out = lines.slice(0, maxLines);
  let last = out[out.length - 1];
  last = `${last.replace(/\s+$/, '')}…`;
  out[out.length - 1] = last;
  return out;
}

/* ------------------------------------------------------------------ */
/* Card composition                                                    */
/* ------------------------------------------------------------------ */

/**
 * Draw the card onto a canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {object} opts  { template, size, bg, accent, align, layout, imagePos, rtl, toggles }
 * @param {object} data  { imageUrl, avatarUrl, title, caption, name, handle, dateText, brand }
 */
export async function composeCard(canvas, opts, data) {
  const { w, h } = SIZE[opts.size] || SIZE.square;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const tpl = CARD_TEMPLATES.find((x) => x.id === opts.template) || CARD_TEMPLATES[0];

  const bg = tpl.terminal ? '#0b0d12' : tpl.polaroid ? '#fbfaf6' : opts.bg;
  const accent = opts.accent;
  const ink = isLight(bg) ? '#181a22' : '#f4f5f7';
  const mutedInk = isLight(bg) ? 'rgba(24,26,34,.62)' : 'rgba(244,245,247,.66)';
  const pad = tpl.pad;
  const align = opts.align; // left | center | right
  const textX = align === 'left' ? pad : align === 'right' ? w - pad : w / 2;
  const ctxTextAlign = align === 'left' ? 'left' : align === 'right' ? 'right' : 'center';
  const rtl = !!opts.rtl;

  // Background
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Outer accent frame for templates that want one.
  if (tpl.border > 0) {
    ctx.lineWidth = tpl.border;
    ctx.strokeStyle = accent;
    ctx.strokeRect(tpl.border / 2, tpl.border / 2, w - tpl.border, h - tpl.border);
  }

  const baseFont = pixelFont();
  ctx.textBaseline = 'alphabetic';
  ctx.direction = rtl ? 'rtl' : 'ltr';

  /* ---- head: brand + optional avatar ---- */
  let y = pad + Math.round(pad * 0.1);
  const brand = data.brand || '.twenty';
  ctx.textAlign = ctxTextAlign;
  ctx.fillStyle = accent;
  ctx.font = `700 ${Math.round(w * 0.042)}px ${baseFont}`;
  ctx.fillText(brand, textX, y + w * 0.03);
  y += w * 0.055;

  /* ---- image block ---- */
  const imagePos = opts.imagePos === 'bottom' ? 'bottom' : 'top'; // top | bottom
  const overlay = opts.layout === 'overlay';
  const hasImage = !!data.image;
  // A banded template keeps its text inside the bottom band, so its photo is
  // always anchored to the top and the position control is hidden.
  const pos = tpl.band ? 'top' : imagePos;

  // The photo and the text share the space between the header and the footer.
  const footerH = Math.round(h * 0.16);
  const contentTop = y + Math.round(pad * 0.25);
  const contentBottom = h - pad - footerH - Math.round(pad * 0.25);
  const contentH = Math.max(0, contentBottom - contentTop);
  const stackGap = Math.round(pad * 0.4);
  // In stacked layout the photo takes the larger share and `pos` picks the side.
  const stackImgH = Math.max(0, Math.round((contentH - stackGap) * 0.6));

  let imageBox = null;

  if (hasImage) {
    const img = await loadImage(data.imageUrl).catch(() => null);
    if (img) {
      const boxX = pad + tpl.imageInset;
      const boxW = w - (pad + tpl.imageInset) * 2;
      const boxH = overlay ? contentH : stackImgH;
      const boxY = overlay ? contentTop : (pos === 'bottom' ? contentBottom - boxH : contentTop);

      if (overlay) {
        // Image fills the frame; the text is drawn over a scrim for legibility.
        const scale = Math.max(boxW / img.width, boxH / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        const dx = boxX + (boxW - dw) / 2;
        // Cover crop is centred; the position control is disabled in overlay.
        const dy = boxY + (boxH - dh) / 2;
        ctx.save();
        ctx.beginPath();
        ctx.rect(boxX, boxY, boxW, boxH);
        ctx.clip();
        ctx.drawImage(img, dx, dy, dw, dh);
        const scrim = ctx.createLinearGradient(0, boxY + boxH * 0.4, 0, boxY + boxH);
        scrim.addColorStop(0, 'rgba(6,8,14,0)');
        scrim.addColorStop(1, 'rgba(6,8,14,.82)');
        ctx.fillStyle = scrim;
        ctx.fillRect(boxX, boxY, boxW, boxH);
        ctx.restore();
      } else {
        // "Contain" so nothing important is cropped; fill the letterbox with a
        // soft checker so the card always looks deliberate.
        ctx.fillStyle = isLight(bg) ? 'rgba(0,0,0,.05)' : 'rgba(255,255,255,.05)';
        ctx.fillRect(boxX, boxY, boxW, boxH);
        const scale = Math.min(boxW / img.width, boxH / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, boxX + (boxW - dw) / 2, boxY + (boxH - dh) / 2, dw, dh);
      }
      if (tpl.imageInset > 0) {
        ctx.lineWidth = 4;
        ctx.strokeStyle = accent;
        ctx.strokeRect(boxX, boxY, boxW, boxH);
      }
      imageBox = { x: boxX, y: boxY, w: boxW, h: boxH, overlay };
    }
  }

  /* ---- text: caption / title + author footer ---- */
  const textPad = tpl.band ? Math.round(pad * 0.9) : pad;
  const textBoxW = w - textPad * 2;

  // Compose the pieces we will draw, largest first.
  const title = (data.title || '').trim();
  const caption = (data.caption || '').trim();

  // Where the text block sits depends on where the photo sits.
  const bandTop = tpl.band
    ? h - footerH - Math.round(h * 0.06)
    : (imageBox
      ? (imageBox.overlay
        ? imageBox.y + Math.round(imageBox.h * 0.52)
        : (pos === 'bottom' ? contentTop : imageBox.y + imageBox.h + stackGap))
      : contentTop);
  const bandBottom = h - pad;
  let bandH = tpl.band ? Math.round(h * 0.30) : Math.max(120, bandBottom - bandTop);

  if (tpl.band) {
    // Solid accent band behind the text at the bottom of the card.
    ctx.fillStyle = accent;
    ctx.fillRect(0, h - bandH - footerH + Math.round(pad * 0.2), w, bandH);
  }

  const onImage = !!(imageBox && imageBox.overlay);
  const textInk = tpl.band ? (isLight(accent) ? '#181a22' : '#ffffff') : onImage ? '#ffffff' : ink;
  const textMuted = tpl.band ? (isLight(accent) ? 'rgba(24,26,34,.7)' : 'rgba(255,255,255,.78)') : onImage ? 'rgba(255,255,255,.82)' : mutedInk;

  let ty = tpl.band ? h - bandH - footerH + Math.round(pad * 0.2) + Math.round(bandH * 0.16) : bandTop;
  const maxTextBottom = tpl.band
    ? h - footerH + Math.round(pad * 0.2) - 8
    : (imageBox && !imageBox.overlay && pos === 'bottom' ? imageBox.y - 8 : bandBottom - footerH * 0.2);

  ctx.textAlign = ctxTextAlign;

  if (title) {
    let size = Math.round(w * 0.052);
    ctx.font = `700 ${size}px ${baseFont}`;
    let lines = clampLines(wrapLines(ctx, title, textBoxW), 2);
    ctx.fillStyle = textInk;
    for (const line of lines) {
      ctx.fillText(line, textX, ty + size * 0.8);
      ty += size * 1.05;
    }
    ty += Math.round(size * 0.2);
  }

  if (caption) {
    // Shrink the caption until it fits the space left for it.
    let size = Math.round(w * 0.038);
    const minSize = Math.round(w * 0.024);
    let lines = [];
    while (size >= minSize) {
      ctx.font = `500 ${size}px ${baseFont}`;
      const wrapped = wrapLines(ctx, caption, textBoxW);
      const maxLines = Math.max(2, Math.floor((maxTextBottom - ty) / (size * 1.18)));
      lines = clampLines(wrapped, maxLines);
      if (lines.length < wrapped.length || wrapped.length <= maxLines) break;
      size -= 2;
    }
    ctx.fillStyle = tpl.terminal ? accent : textInk;
    for (const line of lines) {
      const prefix = tpl.terminal && line === lines[0] ? '> ' : '';
      ctx.fillText(`${prefix}${line}`, textX, ty + size * 0.85);
      ty += size * 1.18;
    }
  }

  /* ---- footer: author + date ---- */
  const footY = h - pad - footerH * 0.55;
  ctx.textAlign = ctxTextAlign;
  const footInk = (tpl.band && !isLight(accent)) || onImage ? '#ffffff' : ink;
  const footMuted = (tpl.band && !isLight(accent)) || onImage ? 'rgba(255,255,255,.75)' : mutedInk;

  const showAvatar = opts.toggles.avatar && data.avatarUrl;
  let avatarImg = null;
  if (showAvatar) avatarImg = await loadImage(data.avatarUrl).catch(() => null);

  const avSize = Math.round(w * 0.07);
  const nameFont = `700 ${Math.round(w * 0.032)}px ${baseFont}`;
  let textStartX = textX;
  if (showAvatar && avatarImg) {
    // Measure the name with its real font so the avatar sits snugly beside it.
    ctx.font = nameFont;
    const nameWidth = ctx.measureText(data.name || '').width;
    const bx = align === 'left' ? pad
      : align === 'right' ? w - pad - avSize
        : textX - nameWidth / 2 - avSize - 14;
    ctx.save();
    roundRect(ctx, bx, footY - avSize * 0.78, avSize, avSize, avSize * 0.5);
    ctx.clip();
    ctx.drawImage(avatarImg, bx, footY - avSize * 0.78, avSize, avSize);
    ctx.restore();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    roundRect(ctx, bx, footY - avSize * 0.78, avSize, avSize, avSize * 0.5);
    ctx.stroke();
    if (align === 'left') textStartX = pad + avSize + 16;
  }

  ctx.fillStyle = footInk;
  ctx.font = nameFont;
  ctx.fillText(data.name || '', textStartX, footY);
  if (opts.toggles.handle && data.handle) {
    ctx.fillStyle = footMuted;
    ctx.font = `500 ${Math.round(w * 0.026)}px ${baseFont}`;
    ctx.fillText(data.handle, textStartX, footY + w * 0.032);
  }
  if (opts.toggles.date && data.dateText) {
    ctx.fillStyle = footMuted;
    ctx.textAlign = align === 'right' ? 'left' : align === 'left' ? 'right' : 'center';
    ctx.font = `500 ${Math.round(w * 0.024)}px ${baseFont}`;
    const dx = align === 'left' ? w - pad : align === 'right' ? pad : w / 2;
    ctx.fillText(data.dateText, dx, footY);
    ctx.textAlign = ctxTextAlign;
  }
}

/* ------------------------------------------------------------------ */
/* The dialog                                                          */
/* ------------------------------------------------------------------ */

function postSlides(post) {
  if (Array.isArray(post.media) && post.media.length) return post.media;
  if (!post.image) return [];
  return [{ image: post.image }];
}

/** Absolute-ish URL for a same-origin upload reference. */
function mediaSrc(value) {
  if (!value) return null;
  if (value.startsWith('/') || value.startsWith('data:') || value.startsWith('http')) return value;
  return `/img/${value}`;
}

function buildData(post) {
  const slides = postSlides(post);
  const first = slides[0];
  const author = post.author || {};
  const name = author.displayName || author.username || '';
  const date = post.createdAt ? new Date(post.createdAt) : new Date();
  const article = post.article || {};
  return {
    image: !!first,
    imageUrl: first ? mediaSrc(first.image) : null,
    avatarUrl: mediaSrc(author.avatar),
    title: article.title || '',
    caption: post.caption || '',
    name,
    handle: author.username ? `@${author.username}` : '',
    dateText: date.toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' }),
    brand: '.twenty',
  };
}

/** Open the Post-to-Card dialog for a post. */
export function openPostToCard(post) {
  const data = buildData(post);
  const rtl = getLang() === 'fa';

  const opts = {
    template: 'classic',
    size: 'square',
    bg: CARD_BACKGROUNDS[2].value,
    accent: CARD_ACCENTS[0].value,
    align: 'left',
    layout: 'stacked',
    imagePos: 'top',
    rtl,
    toggles: { avatar: true, handle: true, date: true },
  };

  let cardCanvas = null;
  let offUpdate = null;

  openModal((box, close) => {
    box.classList.add('cardgen-modal');
    const previewWrap = el('div', { class: 'cardgen-preview' });
    cardCanvas = el('canvas', { class: 'cardgen-canvas' });
    previewWrap.appendChild(cardCanvas);

    const controls = el('div', { class: 'cardgen-controls' });

    let renderQueue = Promise.resolve();
    const render = () => {
      // Compositions are queued and each takes a snapshot of the options, so a
      // slow image decode can never paint an older selection over a newer one.
      const snapshot = { ...opts, toggles: { ...opts.toggles } };
      renderQueue = renderQueue
        .then(() => composeCard(cardCanvas, snapshot, data))
        .catch(() => { toast(t('cardgen.imageError'), 'error'); });
      return renderQueue;
    };

    /* --- reusable control builders --- */
    const seg = (labelKey, items, get, set, disabled) => {
      const wrap = el('div', { class: 'cardgen-field' }, el('span', { class: 'settings-label', text: t(labelKey) }));
      const row = el('div', { class: 'cardgen-seg', role: 'group', 'aria-label': t(labelKey) });
      for (const item of items) {
        // Swatch-only buttons still need a spoken name; named buttons use their
        // visible label. Both carry aria-pressed so the active option is exposed.
        const label = item.labelKey ? t(item.labelKey) : (item.nameKey ? t(item.nameKey) : '');
        const btn = el('button', {
          class: `cardgen-seg-btn${get() === item.value ? ' active' : ''}`,
          type: 'button',
          title: label || t(labelKey),
          'aria-pressed': get() === item.value ? 'true' : 'false',
          'aria-label': label || t(labelKey),
        }, item.swatch ? el('span', { class: 'cardgen-swatch', style: { background: item.swatch } }) : null,
          item.labelKey ? el('span', { text: t(item.labelKey) }) : null);
        btn.addEventListener('click', () => { set(item.value); render(); refreshSegs(); });
        btn.dataset.value = item.value;
        row.appendChild(btn);
      }
      wrap.appendChild(row);
      wrap._row = row;
      wrap._get = get;
      wrap._disabled = disabled || null;
      return wrap;
    };

    const segs = [];

    const templateField = seg('cardgen.template',
      CARD_TEMPLATES.map((x) => ({ value: x.id, labelKey: x.labelKey })),
      () => opts.template, (v) => { opts.template = v; });
    segs.push(templateField);

    const sizeField = seg('cardgen.size', [
      { value: 'square', labelKey: 'cardgen.square' },
      { value: 'portrait', labelKey: 'cardgen.portrait' },
    ], () => opts.size, (v) => { opts.size = v; });
    segs.push(sizeField);

    const layoutField = seg('cardgen.layout', [
      { value: 'stacked', labelKey: 'cardgen.layoutStacked' },
      { value: 'overlay', labelKey: 'cardgen.layoutOverlay' },
    ], () => opts.layout, (v) => { opts.layout = v; });
    segs.push(layoutField);

    const alignField = seg('cardgen.align', [
      { value: 'left', labelKey: 'cardgen.alignLeft' },
      { value: 'center', labelKey: 'cardgen.alignCenter' },
      { value: 'right', labelKey: 'cardgen.alignRight' },
    ], () => opts.align, (v) => { opts.align = v; });
    segs.push(alignField);

    const imagePosField = seg('cardgen.imagePos', [
      { value: 'top', labelKey: 'cardgen.posTop' },
      { value: 'bottom', labelKey: 'cardgen.posBottom' },
    ], () => opts.imagePos, (v) => { opts.imagePos = v; },
      // Only meaningful for stacked, non-banded cards that show a photo.
      () => !data.image || opts.template === 'banner' || opts.layout === 'overlay');
    segs.push(imagePosField);

    const bgField = seg('cardgen.background',
      CARD_BACKGROUNDS.map((x) => ({ value: x.value, swatch: x.value, nameKey: x.nameKey })),
      () => opts.bg, (v) => { opts.bg = v; },
      // Terminal and Polaroid fix their own background colour.
      () => opts.template === 'terminal' || opts.template === 'polaroid');
    segs.push(bgField);

    const accentField = seg('cardgen.accent',
      CARD_ACCENTS.map((x) => ({ value: x.value, swatch: x.value, nameKey: x.nameKey })),
      () => opts.accent, (v) => { opts.accent = v; });
    segs.push(accentField);

    const refreshSegs = () => {
      for (const field of segs) {
        const off = field._disabled ? field._disabled() : false;
        field.classList.toggle('cardgen-field-off', off);
        const current = String(field._get());
        for (const btn of field._row.children) {
          const active = !off && btn.dataset.value === current;
          btn.disabled = off;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
      }
    };

    /* toggles */
    const toggleRow = el('div', { class: 'cardgen-toggles' });
    for (const [key, labelKey] of [['avatar', 'cardgen.showAvatar'], ['handle', 'cardgen.showHandle'], ['date', 'cardgen.showDate']]) {
      const input = el('input', { type: 'checkbox', class: 'switch-input', id: `cardgen-${key}` });
      input.checked = opts.toggles[key];
      input.addEventListener('change', () => { opts.toggles[key] = input.checked; render(); });
      // The switch wrapper is the positioned box the input fills. Without it the
      // transparent input stretches over the dialog and swallows every click.
      toggleRow.appendChild(el('label', { class: 'cardgen-toggle', for: `cardgen-${key}` },
        el('span', { class: 'switch' }, input, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
        el('span', { text: t(labelKey) }),
      ));
    }

    controls.append(...segs, toggleRow);

    /* actions */
    const downloadBtn = el('button', { class: 'btn btn-primary', type: 'button' }, icon('download', 'sm'), t('cardgen.download'));
    const shareBtn = el('button', { class: 'btn', type: 'button' }, icon('share', 'sm'), t('cardgen.share'));
    const actions = el('div', { class: 'cardgen-actions' }, downloadBtn, shareBtn);

    const fileName = `twenty-card-${post.id}.png`;
    const toBlob = () => new Promise((resolve) => cardCanvas.toBlob((b) => resolve(b), 'image/png'));

    downloadBtn.addEventListener('click', async () => {
      downloadBtn.disabled = true;
      try {
        const blob = await toBlob();
        if (!blob) throw new Error('no-blob');
        const url = URL.createObjectURL(blob);
        const link = el('a', { href: url, download: fileName });
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        toast(t('cardgen.downloaded'), 'success');
      } catch {
        toast(t('cardgen.failed'), 'error');
      } finally {
        downloadBtn.disabled = false;
      }
    });

    shareBtn.addEventListener('click', async () => {
      shareBtn.disabled = true;
      try {
        const blob = await toBlob();
        if (!blob) throw new Error('no-blob');
        const file = new File([blob], fileName, { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: t('cardgen.shareTitle') });
        } else {
          toast(t('cardgen.shareUnsupported'), 'error');
        }
      } catch (error) {
        if (!(error && error.name === 'AbortError')) toast(t('cardgen.failed'), 'error');
      } finally {
        shareBtn.disabled = false;
      }
    });

    box.append(
      el('div', { class: 'modal-head' }, el('h2', {}, icon('image', 'sm'), t('cardgen.title'))),
      el('div', { class: 'cardgen-body' }, previewWrap, controls),
      actions,
      el('div', { class: 'modal-actions' },
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.close')),
      ),
    );

    // If the creator edits this post while the card dialog is open (for
    // example changing a video thumbnail), redraw with the fresh post data.
    offUpdate = on('post:updated', (payload) => {
      if (!payload || payload.id !== post.id || !payload.post) return;
      const fresh = { ...post, ...payload.post };
      if (Array.isArray(payload.post.media)) fresh.media = payload.post.media;
      Object.assign(data, buildData(fresh));
      refreshSegs();
      render();
    });

    refreshSegs();
    render();
  }, {
    onClose: () => {
      if (offUpdate) { offUpdate(); offUpdate = null; }
    },
  });
}
