/**
 * Profile Snapshot — a client-side, shareable "collectible" profile card.
 *
 * Everything here runs in the browser: the card is drawn on a <canvas> and
 * exported as a PNG. Nothing is uploaded, nothing is saved to the account, and
 * the real profile is never modified. Only the fields the owner explicitly
 * enables are drawn, and no private account data (email, tokens, internal ids)
 * is ever available to this module.
 */
import { el, icon, openModal, clear, toast } from './ui.js';
import { t } from './i18n.js';
import { qrMatrix } from './qr.js';

const TEMPLATES = [
  { id: 'minimal', name: 'snapshot.tplMinimal', bg: '#f4f1ea', ink: '#1c1a17', sub: '#6f6a62', accent: '#c2410c', frame: '#1c1a17' },
  { id: 'pixel', name: 'snapshot.tplPixel', bg: '#0f1420', ink: '#eaf1ff', sub: '#9db2d6', accent: '#57d0a0', frame: '#57d0a0' },
  { id: 'iron', name: 'snapshot.tplIron', bg: '#23262b', ink: '#eef1f4', sub: '#aab2bb', accent: '#d23b5a', frame: '#c7ccd2' },
  { id: 'persian', name: 'snapshot.tplPersian', bg: '#2a1d3a', ink: '#f6e7c8', sub: '#c9a86a', accent: '#e0b45c', frame: '#e0b45c' },
  { id: 'mono', name: 'snapshot.tplMono', bg: '#ffffff', ink: '#111111', sub: '#666666', accent: '#111111', frame: '#111111' },
];

const ORIENTATIONS = {
  portrait: { w: 640, h: 800 },
  landscape: { w: 1024, h: 648 },
};

const FIELD_ROWS = [
  ['avatar', 'snapshot.fieldAvatar'],
  ['displayName', 'snapshot.fieldName'],
  ['username', 'snapshot.fieldUsername'],
  ['bio', 'snapshot.fieldBio'],
  ['pronouns', 'snapshot.fieldPronouns'],
  ['link', 'snapshot.fieldLink'],
  ['music', 'snapshot.fieldMusic'],
  ['joined', 'snapshot.fieldJoined'],
  ['qr', 'snapshot.fieldQr'],
  ['url', 'snapshot.fieldUrl'],
];

const defaultFields = () => ({
  avatar: true, displayName: true, username: true, bio: true, pronouns: true,
  link: true, music: true, joined: true, qr: false, url: false,
});

/* ------------------------------------------------------------------ */
/* Canvas rendering                                                    */
/* ------------------------------------------------------------------ */

const FONT = "'Pixelify Sans','RooyinFree','Vazirmatn','Segoe UI',system-ui,sans-serif";
const font = (weight, size) => `${weight} ${size}px ${FONT}`;

function wrapText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (!line || ctx.measureText(test).width <= maxWidth) {
      line = test;
    } else {
      lines.push(line);
      line = word;
    }
    // Hard-split a single token (e.g. a long URL) that cannot fit.
    while (ctx.measureText(line).width > maxWidth && line.length > 1) {
      let i = 1;
      while (i < line.length && ctx.measureText(line.slice(0, i + 1)).width <= maxWidth) i += 1;
      lines.push(line.slice(0, i));
      line = line.slice(i);
    }
  }
  if (line) lines.push(line);
  return lines;
}

function fitLines(ctx, text, maxWidth, maxHeight, maxSize, minSize, weight) {
  for (let size = maxSize; size >= minSize; size -= 2) {
    ctx.font = font(weight, size);
    const lines = wrapText(ctx, text, maxWidth);
    const lh = size * 1.22;
    if (lines.length * lh <= maxHeight) return { size, lines, lh };
  }
  ctx.font = font(weight, minSize);
  return { size: minSize, lines: wrapText(ctx, text, maxWidth), lh: minSize * 1.22 };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawAvatar(ctx, img, user, cx, cy, size, tpl) {
  ctx.save();
  roundRect(ctx, cx - size / 2, cy - size / 2, size, size, size * 0.22);
  ctx.clip();
  if (img) {
    // Cover-fit the avatar inside the square.
    const ratio = Math.max(size / img.width, size / img.height);
    const dw = img.width * ratio;
    const dh = img.height * ratio;
    ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
  } else {
    ctx.fillStyle = tpl.accent;
    ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
    ctx.fillStyle = tpl.bg;
    ctx.font = font(700, size * 0.5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((user.displayName || user.username || '?').slice(0, 1).toUpperCase(), cx, cy + 2);
  }
  ctx.restore();
  ctx.strokeStyle = tpl.frame;
  ctx.lineWidth = 4;
  roundRect(ctx, cx - size / 2, cy - size / 2, size, size, size * 0.22);
  ctx.stroke();
}

function drawPattern(ctx, W, H, tpl) {
  ctx.save();
  ctx.globalAlpha = 0.10;
  ctx.fillStyle = tpl.accent;
  const step = 28;
  for (let y = 24; y < H - 24; y += step) {
    for (let x = 24; x < W - 24; x += step) {
      ctx.fillRect(x, y, 4, 4);
    }
  }
  ctx.restore();
}

function drawFrame(ctx, W, H, tpl) {
  ctx.strokeStyle = tpl.frame;
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, W - 28, H - 28);
  ctx.strokeStyle = tpl.accent;
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, W - 48, H - 48);
  // Chunky corner pixels keep the pixel-art identity crisp.
  ctx.fillStyle = tpl.accent;
  const corners = [[14, 14], [W - 34, 14], [14, H - 34], [W - 34, H - 34]];
  for (const [x, y] of corners) ctx.fillRect(x, y, 20, 20);
}

function drawMusicNote(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y + size * 0.62, size * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(x + size * 0.26, y, size * 0.1, size * 0.62);
  ctx.fillRect(x + size * 0.26, y, size * 0.5, size * 0.12);
}

function drawQr(ctx, url, x, y, size, tpl) {
  const qr = qrMatrix(url);
  if (!qr) return false;
  const quiet = 4;
  const total = qr.size + quiet * 2;
  const module = Math.max(1, Math.floor(size / total));
  const drawSize = module * total;
  const ox = x + Math.floor((size - drawSize) / 2);
  const oy = y + Math.floor((size - drawSize) / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(ox, oy, drawSize, drawSize);
  ctx.fillStyle = '#000000';
  for (let my = 0; my < qr.size; my += 1) {
    for (let mx = 0; mx < qr.size; mx += 1) {
      if (qr.modules[my][mx]) {
        ctx.fillRect(ox + (mx + quiet) * module, oy + (my + quiet) * module, module, module);
      }
    }
  }
  ctx.strokeStyle = tpl.frame;
  ctx.lineWidth = 3;
  ctx.strokeRect(ox, oy, drawSize, drawSize);
  return true;
}

/** Draw the whole card into the current context (logical W×H units). */
function drawCard(ctx, W, H, user, opts, avatarImg, profileUrl) {
  const tpl = TEMPLATES.find((x) => x.id === opts.template) || TEMPLATES[0];
  const f = opts.fields;
  const rtl = opts.rtl;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = tpl.bg;
  ctx.fillRect(0, 0, W, H);
  drawPattern(ctx, W, H, tpl);
  drawFrame(ctx, W, H, tpl);

  const landscape = opts.orientation === 'landscape';
  const pad = 56;
  ctx.textBaseline = 'alphabetic';
  ctx.direction = rtl ? 'rtl' : 'ltr';

  const avatarSize = landscape ? 190 : 168;
  const avatarCx = landscape ? pad + avatarSize / 2 : W / 2;
  const avatarCy = landscape ? pad + avatarSize / 2 + 20 : pad + avatarSize / 2 + 10;

  if (f.avatar) drawAvatar(ctx, avatarImg, user, avatarCx, avatarCy, avatarSize, tpl);

  const textX = landscape ? pad + avatarSize + 44 : W / 2;
  const textMax = landscape ? W - textX - pad - 40 : W - pad * 2;
  const align = landscape ? (rtl ? 'right' : 'left') : 'center';
  ctx.textAlign = align;

  let y = landscape ? pad + 34 : avatarCy + avatarSize / 2 + 64;

  // Display name.
  if (f.displayName) {
    const name = user.displayName || user.username;
    const fit = fitLines(ctx, name, textMax, (landscape ? 64 : 60) * 2, landscape ? 56 : 52, 28, 700);
    ctx.fillStyle = tpl.ink;
    ctx.font = font(700, fit.size);
    for (const line of fit.lines.slice(0, 2)) {
      ctx.fillText(line, textX, y + fit.size * 0.86);
      y += fit.lh;
    }
    y += 6;
  }

  // Username.
  if (f.username) {
    ctx.fillStyle = tpl.accent;
    ctx.font = font(600, landscape ? 28 : 26);
    ctx.fillText(`@${user.username}`, textX, y + 22);
    y += 44;
  }

  // Pronouns chip.
  if (f.pronouns && user.pronouns) {
    ctx.fillStyle = tpl.sub;
    ctx.font = font(500, 20);
    ctx.fillText(user.pronouns, textX, y + 14);
    y += 34;
  }

  // Bio.
  if (f.bio && user.bio) {
    const fit = fitLines(ctx, user.bio, textMax, landscape ? 150 : 170, 24, 15, 400);
    ctx.fillStyle = tpl.sub;
    ctx.font = font(400, fit.size);
    for (const line of fit.lines) {
      ctx.fillText(line, textX, y + fit.size * 0.9);
      y += fit.lh;
    }
    y += 12;
  }

  const rowGap = 32;

  // Link.
  if (f.link && user.link) {
    const label = user.link.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    ctx.fillStyle = tpl.ink;
    ctx.font = font(500, 18);
    const capped = wrapText(ctx, label, textMax - 24)[0] || label;
    ctx.fillText(`↗ ${capped}`, textX, y + 14);
    y += rowGap;
  }

  // Music.
  if (f.music && opts.music) {
    drawMusicNote(ctx, rtl ? textX - 4 : textX + 2, y - 16, 20, tpl.accent);
    const label = [opts.music.title, opts.music.artist].filter(Boolean).join(' — ') || t('snapshot.musicLabel');
    ctx.fillStyle = tpl.ink;
    ctx.font = font(500, 18);
    const capped = wrapText(ctx, label, textMax - 32)[0] || label;
    ctx.save();
    ctx.textAlign = align;
    ctx.fillText(capped, rtl ? textX - 30 : textX + 30, y + 14);
    ctx.restore();
    y += rowGap;
  }

  // Joined date.
  if (f.joined && user.createdAt) {
    ctx.fillStyle = tpl.sub;
    ctx.font = font(400, 18);
    const date = new Date(Number(user.createdAt)).toLocaleDateString(undefined, { year: 'numeric', month: 'short' });
    ctx.fillText(t('snapshot.joined', { date }), textX, y + 14);
    y += rowGap;
  }

  // QR code + readable URL.
  const qrSize = landscape ? 150 : 132;
  if (f.qr || f.url) {
    const qx = landscape ? W - pad - qrSize : W / 2 - qrSize / 2;
    const qy = landscape ? H - pad - qrSize - (f.url ? 26 : 0) : H - pad - qrSize - (f.url ? 26 : 0);
    if (f.qr) drawQr(ctx, profileUrl, qx, qy, qrSize, tpl);
    if (f.url) {
      ctx.fillStyle = tpl.sub;
      ctx.font = font(400, 14);
      ctx.textAlign = landscape ? 'right' : 'center';
      ctx.fillText(profileUrl, landscape ? qx + qrSize : W / 2, qy + qrSize + 18);
    }
  }

  // Brand mark.
  ctx.fillStyle = tpl.accent;
  ctx.font = font(700, 22);
  ctx.textAlign = 'center';
  ctx.fillText('twenty', W / 2, H - pad + 4);
}

/* ------------------------------------------------------------------ */
/* Public entry                                                        */
/* ------------------------------------------------------------------ */

/**
 * Open the snapshot editor. `profile` is the object the profile page already
 * has: { user, songs }. Returns nothing; the editor is modal.
 */
export async function openSnapshot(profile) {
  const user = profile.user || {};
  const song = (profile.songs || [])[0] || null;
  const music = song ? { title: song.title || '', artist: song.artist || '' } : null;
  const profileUrl = `${location.origin}${location.pathname}#/u/${encodeURIComponent(user.username)}`;
  const rtl = document.documentElement.getAttribute('dir') === 'rtl';

  const fields = defaultFields();
  // Hide fields whose source data is unavailable so they are never drawn empty.
  for (const key of ['bio', 'pronouns', 'link', 'music', 'joined']) {
    const available = key === 'bio' ? !!user.bio
      : key === 'pronouns' ? !!user.pronouns
      : key === 'link' ? !!user.link
      : key === 'music' ? !!music
      : !!user.createdAt;
    if (!available) { fields[key] = false; }
  }

  const state = { template: 'minimal', orientation: 'portrait', fields };

  // Preload the avatar once (SVG or raster); fall back to initials on failure.
  let avatarImg = null;
  if (user.avatar) {
    avatarImg = await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = user.avatar;
    });
  }
  try { await document.fonts.ready; } catch { /* fonts may be unavailable */ }

  function dims() { return ORIENTATIONS[state.orientation]; }

  function paint(canvas, scale) {
    const { w, h } = dims();
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.imageSmoothingEnabled = false;
    drawCard(ctx, w, h, user, {
      template: state.template, orientation: state.orientation, fields: state.fields, rtl, music,
    }, avatarImg, profileUrl);
  }

  return openModal((box, close) => {
    box.classList.add('snapshot-modal');
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('imagePlus', 'sm'), ' ', t('snapshot.title')),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
    ));

    const preview = el('canvas', { class: 'snapshot-canvas', 'aria-label': t('snapshot.preview') });
    const previewBox = el('div', { class: 'snapshot-preview' }, preview);
    const controls = el('div', { class: 'snapshot-controls' });

    const repaint = () => {
      paint(preview, 2);
      const { w } = dims();
      preview.style.width = `${w}px`;
      preview.style.maxWidth = '100%';
    };

    // Templates.
    const tplRow = el('div', { class: 'chip-row' });
    const tplChips = new Map();
    for (const tpl of TEMPLATES) {
      const chip = el('button', { class: 'chip', type: 'button', onClick: () => { state.template = tpl.id; paintChips(); repaint(); } },
        el('span', { text: t(tpl.name) }));
      tplChips.set(tpl.id, chip);
      tplRow.appendChild(chip);
    }
    function paintChips() {
      for (const [id, chip] of tplChips) {
        const active = id === state.template;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', String(active));
      }
    }

    // Orientation.
    const orientRow = el('div', { class: 'segmented' });
    const orientBtns = new Map();
    for (const [id, labelKey] of [['portrait', 'snapshot.portrait'], ['landscape', 'snapshot.landscape']]) {
      const btn = el('button', { class: 'segment', type: 'button', onClick: () => { state.orientation = id; paintOrient(); repaint(); } },
        t(labelKey));
      orientBtns.set(id, btn);
      orientRow.appendChild(btn);
    }
    function paintOrient() {
      for (const [id, btn] of orientBtns) btn.classList.toggle('active', id === state.orientation);
    }

    // Fields.
    const fieldList = el('div', { class: 'snapshot-fields' });
    for (const [key, labelKey] of FIELD_ROWS) {
      const input = el('input', { type: 'checkbox', class: 'switch-input' });
      input.checked = state.fields[key];
      input.disabled = key === 'pronouns' ? !user.pronouns
        : key === 'link' ? !user.link
        : key === 'music' ? !music
        : key === 'bio' ? !user.bio
        : false;
      input.addEventListener('change', () => { state.fields[key] = input.checked; repaint(); });
      fieldList.appendChild(el('label', { class: 'switch-row snapshot-field' },
        el('span', { class: 'switch-copy' }, el('span', { class: 'switch-title', text: t(labelKey) })),
        el('span', { class: 'switch' }, input, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
      ));
    }

    controls.append(
      el('div', { class: 'field' }, el('label', { text: t('snapshot.template') }), tplRow),
      el('div', { class: 'field' }, el('label', { text: t('snapshot.orientation') }), orientRow),
      el('div', { class: 'field' }, el('label', { text: t('snapshot.fields') }), fieldList),
    );

    // Actions.
    const resetBtn = el('button', { class: 'btn btn-ghost', type: 'button' }, icon('retry', 'sm'), t('snapshot.reset'));
    resetBtn.addEventListener('click', () => {
      state.template = 'minimal';
      state.orientation = 'portrait';
      Object.assign(state.fields, defaultFields());
      for (const key of ['bio', 'pronouns', 'link', 'music', 'joined']) {
        const available = key === 'bio' ? !!user.bio
          : key === 'pronouns' ? !!user.pronouns
          : key === 'link' ? !!user.link
          : key === 'music' ? !!music
          : !!user.createdAt;
        if (!available) state.fields[key] = false;
      }
      // Reflect in the controls.
      fieldList.querySelectorAll('input').forEach((input, index) => {
        input.checked = state.fields[FIELD_ROWS[index][0]];
      });
      paintChips();
      paintOrient();
      repaint();
    });

    const downloadBtn = el('button', { class: 'btn btn-primary', type: 'button' }, icon('download', 'sm'), t('snapshot.download'));
    const shareBtn = el('button', { class: 'btn', type: 'button' }, icon('share', 'sm'), t('snapshot.share'));

    async function buildBlob() {
      const off = document.createElement('canvas');
      paint(off, 3);
      return new Promise((resolve) => off.toBlob(resolve, 'image/png'));
    }

    function filename() {
      return `twenty-${user.username}-snapshot.png`;
    }

    downloadBtn.addEventListener('click', async () => {
      downloadBtn.disabled = true;
      try {
        const blob = await buildBlob();
        if (!blob) throw new Error(t('snapshot.failed'));
        const url = URL.createObjectURL(blob);
        const a = el('a', { href: url, download: filename() });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast(t('snapshot.savedFile'), 'success');
      } catch (error) {
        toast(error.message || t('snapshot.failed'), 'error');
      } finally {
        downloadBtn.disabled = false;
      }
    });

    shareBtn.addEventListener('click', async () => {
      shareBtn.disabled = true;
      try {
        const blob = await buildBlob();
        if (!blob) throw new Error(t('snapshot.failed'));
        const file = new File([blob], filename(), { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: t('snapshot.title'), text: `@${user.username}` });
        } else {
          const url = URL.createObjectURL(blob);
          const a = el('a', { href: url, download: filename() });
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          toast(t('snapshot.shareFallback'), 'success');
        }
      } catch (error) {
        if (!error || error.name !== 'AbortError') toast(error.message || t('snapshot.failed'), 'error');
      } finally {
        shareBtn.disabled = false;
      }
    });

    box.appendChild(el('div', { class: 'snapshot-editor' }, previewBox, controls));
    box.appendChild(el('div', { class: 'modal-actions' },
      resetBtn,
      el('div', { class: 'spacer' }),
      shareBtn,
      downloadBtn,
    ));

    paintChips();
    paintOrient();
    repaint();
  });
}
