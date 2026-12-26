/**
 * Shared Version 10 UI pieces: presence indicators, digital ID card, quote
 * cards and the optional post-location picker.
 *
 * Everything here renders user-provided text with textContent (never HTML) and
 * reflects only server-returned, already-authorized fields. No geolocation or
 * background tracking API is used anywhere in this module.
 */
import {
  el, icon, avatar, timeAgo, fullDate, toast, openModal, clear, creatorBadge, flowerBadge,
} from './ui.js';
import { t, locale, isRtl } from './i18n.js';
import { api } from './api.js';
import { state } from './store.js';

const COORDINATE_ONLY_RE = /^\s*[-+]?\d{1,3}(?:\.\d+)?\s*[,;]\s*[-+]?\d{1,3}(?:\.\d+)?\s*$/;

/** Copy text with a fallback for older/insecure contexts. */
async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fall through */ }
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Presence                                                            */
/* ------------------------------------------------------------------ */

/** Text description of the server-computed presence, or null when hidden. */
export function presenceText(presence) {
  if (!presence) return null;
  if (presence.online === true) return { label: t('presence.online'), title: t('presence.online'), online: true };
  if (presence.lastActiveAt) {
    return {
      label: t('presence.lastActive', { time: timeAgo(presence.lastActiveAt) }),
      title: t('presence.lastActiveFull', { time: fullDate(presence.lastActiveAt) }),
      online: false,
    };
  }
  return null;
}

export function presenceDot(presence) {
  if (!presence || presence.online !== true) return null;
  const info = presenceText(presence);
  return el('span', {
    class: 'presence-dot online', role: 'img',
    'aria-label': info ? info.label : t('presence.online'),
    title: info ? info.title : t('presence.online'),
  });
}

export function presenceBadge(presence) {
  const info = presenceText(presence);
  if (!info) return null;
  return el('span', {
    class: `presence-badge${info.online ? ' is-online' : ''}`,
    title: info.title,
  },
    el('span', { class: `presence-dot${info.online ? ' online' : ' offline'}`, 'aria-hidden': 'true' }),
    el('span', { class: 'presence-text', text: info.label }),
  );
}

/* ------------------------------------------------------------------ */
/* Digital ID card                                                     */
/* ------------------------------------------------------------------ */

function profileUrlFor(username, profilePath) {
  const raw = profilePath || `/#/u/${encodeURIComponent(username || '')}`;
  try {
    return new URL(raw, `${location.origin}${location.pathname}`).href;
  } catch {
    return `${location.origin}${location.pathname}#/u/${encodeURIComponent(username || '')}`;
  }
}

function cssColor(name, fallback) {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  } catch {
    return fallback;
  }
}

function loadImageForCanvas(src) {
  return new Promise((resolve) => {
    if (!src) { resolve(null); return; }
    const img = new Image();
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    img.onload = () => done(img);
    img.onerror = () => done(null);
    setTimeout(() => done(null), 6000);
    img.src = src;
  });
}

function pixelRoundRect(ctx, x, y, w, h, step = 12) {
  ctx.beginPath();
  ctx.moveTo(x + step, y);
  ctx.lineTo(x + w - step, y);
  ctx.lineTo(x + w - step, y + step);
  ctx.lineTo(x + w, y + step);
  ctx.lineTo(x + w, y + h - step);
  ctx.lineTo(x + w - step, y + h - step);
  ctx.lineTo(x + w - step, y + h);
  ctx.lineTo(x + step, y + h);
  ctx.lineTo(x + step, y + h - step);
  ctx.lineTo(x, y + h - step);
  ctx.lineTo(x, y + step);
  ctx.lineTo(x + step, y + step);
  ctx.closePath();
}

function wrapCanvasLines(ctx, text, maxWidth) {
  const lines = [];
  const paragraphs = String(text || '').split(/\n+/);
  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/** Draw a high-resolution (1400×850) PNG of the ID card in the active theme. */
async function renderIdCardPng(idCard, user) {
  const W = 1400;
  const H = 850;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const rtl = isRtl();
  const bg = cssColor('--bg', '#fbf4e4');
  const card = cssColor('--card', '#fffdf7');
  const card2 = cssColor('--card-2', '#f7efdc');
  const ink = cssColor('--ink', '#23213a');
  const muted = cssColor('--muted', '#68617e');
  const line = cssColor('--line', '#23213a');
  const accent = cssColor('--accent', '#2f57a8');
  const accentInk = cssColor('--accent-ink', '#fffdf7');
  const fontStack = `'RooyinFree', 'Pixelify Sans', 'Segoe UI', Tahoma, sans-serif`;
  const mono = `'Silkscreen', 'RooyinFree', ui-monospace, monospace`;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  // Subtle pixel grid, echoing the site panels.
  ctx.fillStyle = card2;
  for (let y = 0; y < H; y += 48) {
    for (let x = (y / 48) % 2 ? 24 : 0; x < W; x += 48) ctx.fillRect(x, y, 2, 2);
  }
  // Card frame with a stepped pixel corner and offset shadow.
  ctx.fillStyle = line;
  pixelRoundRect(ctx, 64 + 14, 64 + 14, W - 128, H - 128, 18);
  ctx.fill();
  ctx.fillStyle = card;
  pixelRoundRect(ctx, 64, 64, W - 128, H - 128, 18);
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = line;
  pixelRoundRect(ctx, 64, 64, W - 128, H - 128, 18);
  ctx.stroke();

  const pad = 64 + 72;
  const rightEdge = W - pad;
  const alignX = rtl ? rightEdge : pad;
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  ctx.textBaseline = 'alphabetic';

  // Brand row.
  ctx.fillStyle = accent;
  ctx.fillRect(rtl ? rightEdge - 52 : pad, 152, 52, 52);
  ctx.fillStyle = accentInk;
  ctx.font = `700 34px ${mono}`;
  ctx.fillText('.', rtl ? rightEdge - 16 : pad + 16, 191);
  ctx.fillStyle = ink;
  ctx.font = `700 54px ${mono}`;
  ctx.fillText('.twenty', rtl ? rightEdge - 74 : pad + 74, 194);
  ctx.fillStyle = muted;
  ctx.font = `600 24px ${mono}`;
  ctx.fillText(t('idcard.subtitle'), alignX, 250);
  // Decorative accent strip.
  ctx.fillStyle = accent;
  ctx.fillRect(pad, 282, W - pad * 2, 6);

  // Avatar block.
  const avatarSize = 200;
  const avatarX = rtl ? rightEdge - avatarSize : pad;
  const avatarY = 344;
  const img = await loadImageForCanvas(idCard.avatar || user.avatar);
  ctx.save();
  pixelRoundRect(ctx, avatarX, avatarY, avatarSize, avatarSize, 16);
  ctx.clip();
  if (img) {
    const min = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const sx = ((img.naturalWidth || img.width) - min) / 2;
    const sy = ((img.naturalHeight || img.height) - min) / 2;
    ctx.drawImage(img, sx, sy, min, min, avatarX, avatarY, avatarSize, avatarSize);
  } else {
    ctx.fillStyle = card2;
    ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize);
    ctx.fillStyle = accent;
    ctx.font = `700 104px ${mono}`;
    ctx.textAlign = 'center';
    ctx.direction = 'ltr';
    ctx.fillText((idCard.displayName || idCard.username || '?').slice(0, 1).toUpperCase(), avatarX + avatarSize / 2, avatarY + 138);
    ctx.textAlign = rtl ? 'right' : 'left';
    ctx.direction = rtl ? 'rtl' : 'ltr';
  }
  ctx.restore();
  ctx.lineWidth = 5;
  ctx.strokeStyle = line;
  pixelRoundRect(ctx, avatarX, avatarY, avatarSize, avatarSize, 16);
  ctx.stroke();

  // Name and handle.
  const textX = rtl ? rightEdge - avatarSize - 56 : pad + avatarSize + 56;
  const textWidth = W - pad * 2 - avatarSize - 56;
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  ctx.fillStyle = ink;
  ctx.font = `700 68px ${fontStack}`;
  const displayName = idCard.displayName || idCard.username || '';
  let nameLines = wrapCanvasLines(ctx, displayName, textWidth);
  if (nameLines.length > 2) nameLines = nameLines.slice(0, 2);
  let nameY = avatarY + 76;
  for (const row of nameLines) {
    ctx.fillText(row, textX, nameY);
    nameY += 76;
  }
  ctx.fillStyle = muted;
  ctx.font = `500 38px ${fontStack}`;
  ctx.direction = 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  ctx.fillText(`@${idCard.username || ''}`, textX, nameY + 10);

  // Tagline.
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.fillStyle = ink;
  ctx.font = `500 34px ${fontStack}`;
  const taglineLines = wrapCanvasLines(ctx, idCard.tagline || '', W - pad * 2).slice(0, 2);
  if (taglineLines.length) {
    let lineY = 592;
    for (const row of taglineLines) {
      ctx.fillText(row, alignX, lineY);
      lineY += 46;
    }
  }

  // Meta row: member since + public identifier.
  const metaY = 704;
  ctx.fillStyle = muted;
  ctx.font = `600 20px ${mono}`;
  ctx.fillText(t('idcard.memberSince').toUpperCase(), alignX, metaY);
  ctx.fillStyle = ink;
  ctx.font = `500 28px ${fontStack}`;
  const created = Number(idCard.createdAt || user.createdAt) || 0;
  let joined = '';
  if (created) {
    try {
      joined = new Date(created).toLocaleDateString(locale(), { year: 'numeric', month: 'long', day: 'numeric' });
    } catch { joined = ''; }
  }
  ctx.fillText(joined, alignX, metaY + 38);

  const idX = rtl ? pad : rightEdge;
  ctx.direction = 'ltr';
  ctx.textAlign = rtl ? 'left' : 'right';
  ctx.fillStyle = muted;
  ctx.font = `600 20px ${mono}`;
  ctx.fillText(t('idcard.publicId').toUpperCase(), idX, metaY);
  ctx.fillStyle = ink;
  ctx.font = `700 28px ${mono}`;
  ctx.fillText(idCard.publicId || '', idX, metaY + 38);

  // Footer.
  ctx.strokeStyle = line;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(pad, 782);
  ctx.lineTo(W - pad, 782);
  ctx.stroke();
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  ctx.fillStyle = accent;
  ctx.font = `700 26px ${mono}`;
  ctx.fillText('.twenty', alignX, 818);

  return canvas;
}

/** Open the Digital ID card preview, share/export controls and owner tagline editor. */
export function openIdCardDialog(profileOrUser, { onUpdated } = {}) {
  const user = profileOrUser && profileOrUser.user ? profileOrUser.user : profileOrUser;
  if (!user) return;
  const idCard = {
    publicId: (user.idCard && user.idCard.publicId) || '',
    tagline: (user.idCard && user.idCard.tagline) || '',
    displayName: user.displayName || user.username || '',
    username: user.username || '',
    avatar: user.avatar || null,
    avatarCrop: user.avatarCrop || null,
    createdAt: user.createdAt || 0,
    isCreator: !!user.isCreator,
    profilePath: `/#/u/${encodeURIComponent(user.username || '')}`,
  };
  const isOwner = !!user.isMe || (state.user && state.user.username === user.username);

  openModal((box, close) => {
    box.classList.add('idcard-modal');
    const previewSlot = el('div', { class: 'idcard-preview-slot' });
    let pngBusy = false;

    const paintPreview = () => {
      clear(previewSlot);
      previewSlot.appendChild(el('div', { class: 'twenty-id-card', dir: isRtl() ? 'rtl' : 'ltr' },
        el('div', { class: 'idcard-top' },
          el('span', { class: 'idcard-brand' }, '.twenty'),
          el('span', { class: 'idcard-kind', text: t('idcard.subtitle') }),
        ),
        el('div', { class: 'idcard-main' },
          avatar({ ...user, avatar: idCard.avatar, avatarCrop: idCard.avatarCrop, deleted: false }, 92),
          el('div', { class: 'idcard-identity' },
            el('h3', { class: 'idcard-name name-row' },
              el('span', { dir: 'auto', text: idCard.displayName || idCard.username }),
              flowerBadge(user),
              creatorBadge(user),
            ),
            el('span', { class: 'handle', dir: 'ltr', text: `@${idCard.username}` }),
          ),
        ),
        idCard.tagline ? el('p', { class: 'idcard-tagline', dir: 'auto', text: idCard.tagline }) : null,
        el('div', { class: 'idcard-meta' },
          el('div', { class: 'idcard-field' },
            el('span', { class: 'idcard-label', text: t('idcard.memberSince') }),
            el('span', { class: 'idcard-value', text: idCard.createdAt ? fullDate(idCard.createdAt) : '—' }),
          ),
          el('div', { class: 'idcard-field' },
            el('span', { class: 'idcard-label', text: t('idcard.publicId') }),
            el('span', { class: 'idcard-value idcard-public-id', dir: 'ltr', text: idCard.publicId }),
          ),
        ),
        el('div', { class: 'idcard-foot' },
          el('span', { class: 'idcard-brand-small', text: '.twenty' }),
          el('span', { class: 'idcard-foot-note', text: t('idcard.footNote') }),
        ),
      ));
    };
    paintPreview();

    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('idcard', 'sm'), ' ', t('idcard.title')),
      el('button', {
        class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close,
      }, icon('close')),
    ));
    box.appendChild(el('p', { class: 'hint', text: t('idcard.privateNote') }));
    box.appendChild(previewSlot);

    if (isOwner) {
      const taglineInput = el('input', {
        type: 'text', maxlength: '80', dir: 'auto', autocomplete: 'off',
        placeholder: t('idcard.taglinePlaceholder'),
      });
      taglineInput.value = idCard.tagline;
      const saveTagline = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('check', 'sm'), t('idcard.taglineSave'));
      let savingTagline = false;
      saveTagline.addEventListener('click', async () => {
        if (savingTagline) return;
        savingTagline = true;
        saveTagline.disabled = true;
        try {
          const { idCard: updated } = await api.updateIdCard({ tagline: taglineInput.value });
          idCard.tagline = (updated && updated.tagline) || '';
          user.idCard = { ...(user.idCard || {}), ...(updated || {}), tagline: idCard.tagline };
          if (state.user && state.user.username === user.username) {
            state.user.idCard = { ...(state.user.idCard || {}), ...(updated || {}), tagline: idCard.tagline };
          }
          paintPreview();
          toast(t('idcard.taglineSaved'), 'success');
          onUpdated?.(idCard);
        } catch (error) {
          toast(error.message, 'error');
        } finally {
          savingTagline = false;
          saveTagline.disabled = false;
        }
      });
      box.appendChild(el('div', { class: 'field idcard-tagline-field' },
        el('label', { text: t('idcard.tagline') }),
        el('div', { class: 'row wrap idcard-tagline-row' }, taglineInput, saveTagline),
        el('p', { class: 'hint', text: t('idcard.taglineHint') }),
      ));
    }

    const link = profileUrlFor(idCard.username, idCard.profilePath);
    const copyBtn = el('button', { class: 'btn sm', type: 'button' }, icon('link', 'sm'), t('idcard.copyLink'));
    copyBtn.addEventListener('click', async () => {
      const ok = await copyText(link);
      toast(t(ok ? 'idcard.linkCopied' : 'share.failed'), ok ? 'success' : 'error');
    });
    const shareBtn = el('button', { class: 'btn sm', type: 'button' }, icon('share', 'sm'), t('idcard.share'));
    shareBtn.addEventListener('click', async () => {
      const title = t('idcard.shareTitle', { name: idCard.displayName || idCard.username });
      if (navigator.share) {
        try {
          await navigator.share({ title, text: idCard.tagline || t('idcard.shareText'), url: link });
          return;
        } catch (error) {
          if (error && error.name === 'AbortError') return;
        }
      }
      const ok = await copyText(link);
      toast(t(ok ? 'idcard.linkCopied' : 'share.failed'), ok ? 'success' : 'error');
    });
    const downloadLabel = el('span', { text: t('idcard.download') });
    const downloadBtn = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('download', 'sm'), downloadLabel);
    downloadBtn.addEventListener('click', async () => {
      if (pngBusy) return;
      pngBusy = true;
      downloadBtn.disabled = true;
      downloadLabel.textContent = t('idcard.downloading');
      try {
        const canvas = await renderIdCardPng(idCard, user);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('png');
        const url = URL.createObjectURL(blob);
        const a = el('a', {
          href: url,
          download: `twenty-id-${idCard.username || 'card'}.png`,
        });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast(t('idcard.downloaded'), 'success');
      } catch {
        toast(t('idcard.downloadError'), 'error');
      } finally {
        pngBusy = false;
        downloadBtn.disabled = false;
        downloadLabel.textContent = t('idcard.download');
      }
    });

    box.appendChild(el('div', { class: 'row wrap idcard-actions' }, copyBtn, shareBtn, downloadBtn));
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.close')),
    ));
  });
}

/* ------------------------------------------------------------------ */
/* Quote posts                                                         */
/* ------------------------------------------------------------------ */

/** True when a post object appears to contain video media (posts normally
 *  only carry still images; this guards future/legacy payloads). */
export function postHasVideo(post) {
  if (!post) return false;
  const videoRe = /\.(mp4|webm|mov|m4v|ogv|avi)(\?|#|$)/i;
  if (post.video || post.videoUrl) return true;
  if (post.mediaType === 'video' || post.kind === 'video') return true;
  if (Array.isArray(post.media) && post.media.some((m) => m && (m.kind === 'video' || m.type === 'video' || videoRe.test(String(m.image || m.url || ''))))) return true;
  if (post.image && videoRe.test(String(post.image))) return true;
  return false;
}

/** Convert a full post from GET /api/posts/:id into the compact quote snapshot. */
export function quoteSnapshotFromPost(post) {
  if (!post || !post.author) return null;
  return {
    available: true,
    post: {
      id: post.id,
      caption: post.caption || '',
      image: post.image || null,
      article: post.article ? { title: post.article.title || '', body: String(post.article.body || '').slice(0, 320) } : null,
      weather: post.weather || '',
      createdAt: post.createdAt || 0,
      author: {
        username: post.author.username || '',
        displayName: post.author.displayName || post.author.username || '',
        avatar: post.author.avatar || null,
        avatarCrop: post.author.avatarCrop || null,
        isCreator: !!post.author.isCreator,
      },
    },
  };
}

/** Render the attributed original-post card, or a safe unavailable placeholder. */
export function quoteCard(quote, { removable = false, onRemove } = {}) {
  if (!quote) return null;
  const wrap = el('div', { class: 'quote-wrap' });
  if (!quote.available) {
    wrap.appendChild(el('div', { class: 'quote-card quote-unavailable', role: 'note' },
      icon('quote', 'sm'),
      el('div', { class: 'quote-unavailable-copy' },
        el('strong', { text: t('quote.unavailable') }),
        el('span', { class: 'hint', text: t('quote.originalDeleted') }),
      ),
      quote.postId
        ? el('a', { class: 'quote-open-link', href: `#/p/${quote.postId}`, text: t('quote.unavailableOpen') })
        : null,
    ));
  } else {
    const p = quote.post || {};
    const author = p.author || {};
    const authorLike = {
      username: author.username || '',
      displayName: author.displayName || author.username || '',
      avatar: author.avatar || null,
      avatarCrop: author.avatarCrop || null,
      isCreator: !!author.isCreator,
      deleted: false,
    };
    const bodyChildren = [];
    if (p.image) {
      bodyChildren.push(el('span', { class: 'quote-thumb' },
        el('img', { src: p.image, alt: '', loading: 'lazy', decoding: 'async' })));
    }
    const copy = el('span', { class: 'quote-copy' });
    if (p.article) {
      copy.appendChild(el('span', { class: 'quote-article-title', dir: 'auto', text: p.article.title || t('article.untitled') }));
      if (p.article.body) copy.appendChild(el('span', { class: 'quote-caption', dir: 'auto', text: p.article.body }));
    } else if (p.caption) {
      copy.appendChild(el('span', { class: 'quote-caption', dir: 'auto', text: p.caption }));
    } else if (!p.image) {
      copy.appendChild(el('span', { class: 'quote-caption muted', text: t('quote.unavailable') }));
    }
    if (copy.childNodes.length) bodyChildren.push(copy);
    const card = el('a', {
      class: 'quote-card',
      href: `#/p/${p.id}`,
      'aria-label': t('quote.openOriginal', { name: authorLike.displayName || authorLike.username }),
      title: t('quote.openOriginal', { name: authorLike.displayName || authorLike.username }),
    },
      el('span', { class: 'quote-head' },
        el('span', { class: 'quote-mark', 'aria-hidden': 'true' }, icon('quote', 'sm')),
        avatar(authorLike, 26),
        el('span', { class: 'quote-author', dir: 'auto', text: authorLike.displayName || authorLike.username }),
        flowerBadge(authorLike),
        creatorBadge(authorLike),
        el('span', { class: 'handle', dir: 'ltr', text: `@${authorLike.username}` }),
        el('span', { class: 'quote-dot', 'aria-hidden': 'true', text: '·' }),
        el('span', { class: 'quote-time', text: timeAgo(p.createdAt) }),
      ),
      bodyChildren.length ? el('span', { class: 'quote-body' }, ...bodyChildren) : null,
    );
    wrap.appendChild(card);
  }
  if (removable) {
    const removeBtn = el('button', {
      class: 'btn sm quote-remove-btn', type: 'button',
      'aria-label': t('quote.remove'), title: t('quote.remove'),
      onClick: () => onRemove?.(),
    }, icon('close', 'sm'), el('span', { text: t('quote.remove') }));
    wrap.appendChild(removeBtn);
  }
  return wrap;
}

/* ------------------------------------------------------------------ */
/* Post location picker                                                */
/* ------------------------------------------------------------------ */

/** Optional place tag picker: debounced search, manual entry and preview.
 *  Never asks for GPS or reads EXIF/location metadata from files. */
export function locationField(initial, onChange) {
  let value = initial && initial.label
    ? { label: String(initial.label), detail: String(initial.detail || '') }
    : null;
  const root = el('div', { class: 'location-field' });
  const previewSlot = el('div', { class: 'location-preview-slot' });
  const resultsBox = el('div', { class: 'location-results', role: 'listbox', 'aria-label': t('location.results') });
  const statusLine = el('p', { class: 'hint location-status' });
  const errorLine = el('div');

  const paintPreview = () => {
    clear(previewSlot);
    if (!value) return;
    previewSlot.appendChild(locationChip(value, {
      onRemove: () => { setValue(null); },
    }));
  };
  const setValue = (next) => {
    value = next;
    paintPreview();
    onChange?.(value);
  };
  paintPreview();

  const searchInput = el('input', {
    type: 'search', dir: 'auto', maxlength: '80', autocomplete: 'off',
    placeholder: t('location.searchPlaceholder'),
    'aria-label': t('location.searchLabel'),
  });
  let searchTimer = null;
  let searchToken = 0;
  const runSearch = async () => {
    const query = searchInput.value.trim();
    const token = ++searchToken;
    clear(resultsBox);
    clear(errorLine);
    if (query.length < 2) {
      statusLine.textContent = '';
      return;
    }
    statusLine.textContent = t('location.searching');
    try {
      const { results } = await api.searchLocations(query);
      if (token !== searchToken) return;
      statusLine.textContent = '';
      if (!Array.isArray(results) || !results.length) {
        statusLine.textContent = t('location.noResults');
        return;
      }
      for (const result of results) {
        const button = el('button', {
          class: 'location-result', type: 'button', role: 'option',
          onClick: () => {
            setValue({ label: result.label, detail: result.detail || '' });
            resultsBox.replaceChildren();
            statusLine.textContent = '';
            searchInput.value = '';
          },
        },
          icon('pin', 'sm'),
          el('span', { class: 'location-result-copy' },
            el('strong', { dir: 'auto', text: result.label }),
            result.detail ? el('span', { class: 'hint', dir: 'auto', text: result.detail }) : null,
          ),
        );
        resultsBox.appendChild(button);
      }
    } catch {
      if (token !== searchToken) return;
      statusLine.textContent = '';
      statusLine.textContent = t('location.searchFailed');
    }
  };
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 320);
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      clearTimeout(searchTimer);
      runSearch();
    }
  });

  const manualLabel = el('input', {
    type: 'text', dir: 'auto', maxlength: '100', autocomplete: 'off',
    placeholder: t('location.manualLabelPlaceholder'),
    'aria-label': t('location.manualLabel'),
  });
  const manualDetail = el('input', {
    type: 'text', dir: 'auto', maxlength: '160', autocomplete: 'off',
    placeholder: t('location.manualDetailPlaceholder'),
    'aria-label': t('location.manualDetail'),
  });
  const addManual = el('button', { class: 'btn sm', type: 'button' }, icon('plus', 'sm'), t('location.addManual'));
  addManual.addEventListener('click', () => {
    const label = manualLabel.value.trim();
    const detail = manualDetail.value.trim();
    clear(errorLine);
    if (!label) {
      errorLine.replaceChildren(el('div', { class: 'form-error', text: t('location.labelRequired') }));
      manualLabel.focus();
      return;
    }
    if (COORDINATE_ONLY_RE.test(label) || COORDINATE_ONLY_RE.test(detail)) {
      errorLine.replaceChildren(el('div', { class: 'form-error', text: t('location.noCoordinates') }));
      return;
    }
    setValue({ label, detail });
    manualLabel.value = '';
    manualDetail.value = '';
  });

  root.append(
    previewSlot,
    el('div', { class: 'field location-search-field' },
      el('label', {}, icon('pin', 'sm'), ' ', t('location.searchLabel')),
      searchInput,
      statusLine,
      resultsBox,
    ),
    el('details', { class: 'location-manual' },
      el('summary', {}, icon('pencil', 'sm'), ' ', t('location.manualToggle')),
      el('div', { class: 'form-grid' },
        el('div', { class: 'field' }, el('label', { text: t('location.manualLabel') }), manualLabel),
        el('div', { class: 'field' }, el('label', { text: t('location.manualDetail') }), manualDetail),
      ),
      el('div', { class: 'row wrap location-manual-actions' }, addManual),
      errorLine,
    ),
    el('p', { class: 'hint location-privacy-hint', text: t('location.privacyHint') }),
  );
  return { node: root, getValue: () => value, setValue };
}

/** A compact place tag for a post or preview. */
export function locationChip(location, { onRemove } = {}) {
  if (!location || !location.label) return null;
  return el('span', { class: 'post-location-chip' },
    icon('pin', 'sm'),
    el('bdi', { class: 'post-location-label', text: location.label }),
    location.detail ? el('span', { class: 'post-location-detail', text: location.detail }) : null,
    onRemove
      ? el('button', {
          class: 'location-remove', type: 'button',
          'aria-label': t('location.remove'), title: t('location.remove'),
          onClick: (event) => { event.preventDefault(); event.stopPropagation(); onRemove(); },
        }, icon('close', 'sm'))
      : null,
  );
}
