/**
 * Media tools shared by the composer, Direct messages and Settings:
 * duplicate detection, a read-only media-health check and a storage breakdown.
 *
 * Everything here is advisory and read-only. Nothing deletes, moves or rewrites
 * a stored file. Duplicate reuse is only ever *offered*, and the server still
 * owns the decision (it re-checks that the key belongs to the signed-in person).
 */

import { el, icon, toast, spinner, clear, openModal } from './ui.js';
import { api } from './api.js';
import { t, formatNumber } from './i18n.js';
import { formatBytes } from './media.js';
import { navigate } from './store.js';

/** Stable SHA-256 of a blob as lowercase hex, or '' when unavailable. */
export async function sha256Hex(blob) {
  try {
    if (!globalThis.crypto?.subtle) return '';
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

function dialogHead(titleKey, iconName = 'images') {
  return el('div', { class: 'modal-head' }, el('h2', null, icon(iconName, 'sm'), ' ', t(titleKey)));
}

function errorNote(message) {
  return el('div', { class: 'form-error', text: message });
}

/* ------------------------------------------------------------------ */
/* Duplicate detection                                                 */
/* ------------------------------------------------------------------ */

/**
 * Ask what to do about an already-stored copy. Resolves to 'reuse' (point the
 * new slide at the existing file), 'upload' (store a fresh copy) or 'cancel'.
 * @param {{scope: string, url?: string, label?: string}} match
 */
export function openDuplicatePrompt(match) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    openModal((box, close) => {
      box.appendChild(dialogHead('dup.title', 'images'));
      const preview = el('div', { class: 'dup-preview' });
      if (match && match.url) {
        preview.appendChild(el('img', { src: match.url, alt: '', loading: 'lazy', decoding: 'async' }));
      }
      box.appendChild(preview);
      box.appendChild(el('p', { class: 'muted', text: t('dup.body') }));
      if (match && match.scope === 'post' && match.label) {
        box.appendChild(el('p', { class: 'hint', text: t('dup.fromPost', { caption: match.label }) }));
      } else if (match && match.scope === 'message') {
        box.appendChild(el('p', { class: 'hint', text: t('dup.fromMessage') }));
      }
      box.appendChild(el('div', { class: 'modal-actions' },
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: () => { done('cancel'); close(); } }, t('action.cancel')),
        el('button', { class: 'btn', type: 'button', onClick: () => { done('upload'); close(); } }, t('dup.uploadAnyway')),
        el('button', { class: 'btn btn-primary', type: 'button', onClick: () => { done('reuse'); close(); } }, t('dup.useExisting')),
      ));
    }, { onClose: () => done('cancel') });
  });
}

/**
 * Look up the viewer's own stored copies of a fingerprint, and if there is one,
 * ask what to do. Resolves to { action, key } where action is 'upload' when the
 * caller should just upload normally (also used when nothing matched or the
 * lookup failed).
 */
export async function resolveDuplicate(hash) {
  if (!hash) return { action: 'upload' };
  let matches = [];
  try {
    ({ matches } = await api.lookupMedia(hash));
  } catch {
    return { action: 'upload' };
  }
  if (!Array.isArray(matches) || !matches.length) return { action: 'upload' };
  const action = await openDuplicatePrompt(matches[0]);
  if (action === 'reuse') return { action: 'reuse', key: matches[0].key, match: matches[0] };
  return { action };
}

/* ------------------------------------------------------------------ */
/* Storage breakdown                                                   */
/* ------------------------------------------------------------------ */

const STORAGE_CATEGORIES = [
  { id: 'images', icon: 'image', labelKey: 'storage.images', hintKey: 'storage.imagesHint' },
  { id: 'media', icon: 'music', labelKey: 'storage.media', hintKey: 'storage.mediaHint' },
  { id: 'documents', icon: 'file', labelKey: 'storage.documents', hintKey: 'storage.documentsHint' },
  { id: 'other', icon: 'sparkle', labelKey: 'storage.other', hintKey: 'storage.otherHint' },
];

export function openStorageBreakdown() {
  openModal((box, close) => {
    box.appendChild(dialogHead('storage.title', 'images'));
    const body = el('div', { class: 'storage-body' });
    body.appendChild(spinner());
    box.appendChild(body);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn', type: 'button', onClick: close }, t('action.close')),
    ));

    api.storage().then((data) => {
      clear(body);
      const total = data.total || { count: 0, size: 0 };
      body.appendChild(el('p', { class: 'storage-total' },
        icon('images', 'sm'), ' ',
        t('storage.totalLine', { count: formatNumber(total.count), size: formatBytes(total.size) }),
      ));
      const list = el('ul', { class: 'storage-list' });
      for (const category of STORAGE_CATEGORIES) {
        const count = Number((data.counts || {})[category.id]) || 0;
        const size = Number((data.sizes || {})[category.id]) || 0;
        list.appendChild(el('li', { class: 'storage-row' },
          el('span', { class: 'storage-ico' }, icon(category.icon, 'sm')),
          el('span', { class: 'storage-copy' },
            el('span', { class: 'storage-label', text: t(category.labelKey) }),
            el('span', { class: 'hint', text: t(category.hintKey) }),
          ),
          el('span', { class: 'storage-num' },
            el('strong', { text: formatBytes(size) }),
            el('span', { class: 'hint', text: t('storage.count', { count: formatNumber(count) }) }),
          ),
        ));
      }
      body.appendChild(list);

      const largest = Array.isArray(data.largest) ? data.largest : [];
      if (largest.length) {
        body.appendChild(el('h3', { class: 'storage-subtitle', text: t('storage.largest') }));
        const big = el('ul', { class: 'storage-list' });
        for (const item of largest) {
          big.appendChild(el('li', { class: 'storage-row' },
            el('span', { class: 'storage-ico' }, icon('image', 'sm')),
            el('span', { class: 'storage-copy' },
              el('span', { class: 'storage-label', text: item.key }),
              el('span', { class: 'hint', text: t(`storage.${item.category}`) }),
            ),
            el('span', { class: 'storage-num' }, el('strong', { text: formatBytes(item.size) })),
          ));
        }
        body.appendChild(big);
      }
      // Be explicit that this is a floor, not an invented quota.
      body.appendChild(el('p', { class: 'hint', text: t('storage.note') }));
      if (Number(data.unknownSizes) > 0) {
        body.appendChild(el('p', { class: 'hint', text: t('storage.unknown', { count: formatNumber(data.unknownSizes) }) }));
      }
    }).catch((error) => {
      clear(body);
      body.appendChild(errorNote(error.message));
    });
  });
}

/* ------------------------------------------------------------------ */
/* Media health                                                        */
/* ------------------------------------------------------------------ */

const STATUS_META = {
  ok: { icon: 'check', cls: 'ok', key: 'health.ok' },
  missing: { icon: 'close', cls: 'missing', key: 'health.missing' },
  invalid: { icon: 'eyeOff', cls: 'invalid', key: 'health.invalid' },
};

export function openMediaHealth() {
  openModal((box, close) => {
    box.appendChild(dialogHead('health.title', 'image'));
    box.appendChild(el('p', { class: 'hint', text: t('health.hint') }));
    const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
    const body = el('div', { class: 'health-body' });
    const runBtn = el('button', { class: 'btn btn-primary sm', type: 'button' }, icon('rotate', 'sm'), t('health.run'));
    box.appendChild(el('div', { class: 'row between' }, status, runBtn));
    box.appendChild(body);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn', type: 'button', onClick: close }, t('action.close')),
    ));

    async function run() {
      runBtn.disabled = true;
      status.textContent = t('health.running');
      clear(body);
      body.appendChild(spinner());
      try {
        const data = await api.mediaHealth();
        clear(body);
        const summary = data.summary || { total: 0, ok: 0, missing: 0, invalid: 0 };
        status.textContent = t('health.summary', {
          total: formatNumber(summary.total),
          ok: formatNumber(summary.ok),
          missing: formatNumber(summary.missing + summary.invalid),
        });
        if (!summary.missing && !summary.invalid) {
          body.appendChild(el('p', { class: 'health-all' }, icon('check', 'sm'), ' ', t('health.allGood')));
        }
        const list = el('ul', { class: 'health-list' });
        for (const item of data.items || []) {
          const meta = STATUS_META[item.status] || STATUS_META.ok;
          const row = el('li', { class: `health-row state-${meta.cls}` },
            el('span', { class: 'health-badge' }, icon(meta.icon, 'sm'), t(meta.key)),
            el('span', { class: 'health-copy' },
              el('span', { class: 'health-label', text: item.label || item.key }),
              el('span', { class: 'hint', text: `${t(`health.scope.${item.scope}`) || item.scope} · ${formatBytes(item.size || 0)}` }),
            ),
          );
          const actions = el('span', { class: 'health-actions' });
          if (item.scope === 'post' || item.scope === 'post-media') {
            const open = el('button', { class: 'btn sm', type: 'button' }, icon('eye', 'sm'), t('health.open'));
            open.addEventListener('click', () => { close(); navigate(`/p/${item.refId}`); });
            actions.appendChild(open);
          } else if (item.scope === 'message' || item.scope === 'message-thumb') {
            const open = el('button', { class: 'btn sm', type: 'button' }, icon('eye', 'sm'), t('health.open'));
            open.addEventListener('click', () => { close(); navigate(`/messages/${item.refId}`); });
            actions.appendChild(open);
          }
          if (item.status !== 'ok') {
            const retry = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('rotate', 'sm'), t('health.retry'));
            retry.addEventListener('click', async () => {
              retry.disabled = true;
              try {
                const res = await fetch(`/img/${item.key}`, { cache: 'no-store' });
                if (res.ok) {
                  row.classList.remove('state-missing', 'state-invalid');
                  row.classList.add('state-ok');
                  row.querySelector('.health-badge').replaceChildren(icon('check', 'sm'), t('health.ok'));
                  retry.remove();
                  toast(t('health.recovered'), 'success');
                } else {
                  toast(t('health.stillMissing'), 'error');
                }
              } catch {
                toast(t('health.offline'), 'error');
              } finally {
                retry.disabled = false;
              }
            });
            actions.appendChild(retry);
          }
          row.appendChild(actions);
          list.appendChild(row);
        }
        body.appendChild(list);
        body.appendChild(el('p', { class: 'hint', text: t('health.readOnly') }));
      } catch (error) {
        clear(body);
        body.appendChild(errorNote(error.message));
        status.textContent = '';
      } finally {
        runBtn.disabled = false;
      }
    }

    runBtn.addEventListener('click', run);
    run();
  });
}
