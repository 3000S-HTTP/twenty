/**
 * A small, honest upload queue for the existing upload pipeline.
 *
 * The app sends one multipart request for a whole carousel, and browsers report
 * only aggregate XHR progress. So this queue never pretends to know per-file
 * byte counts: it lists every file, shows what happened during compression,
 * shows the one real progress value, and offers Cancel (XHR abort) and Retry
 * (resend the same files). There is deliberately no Pause button because XHR
 * uploads cannot be paused without re-uploading from the start.
 */

import { el, icon, clear } from './ui.js';
import { t, formatNumber } from './i18n.js';
import { formatBytes } from './media.js';

/**
 * @param {object} options
 * @param {Array<{id: string, name: string, size: number, note?: string}>} options.items
 * @param {() => void} [options.onCancel]
 * @param {() => void} [options.onRetry]
 */
export function createUploadManager({ items = [], onCancel, onRetry } = {}) {
  let state = 'idle';
  let progress = 0;
  let currentItems = items;

  const list = el('ul', { class: 'upload-queue-list' });
  const title = el('strong', { class: 'upload-queue-title' });
  const summary = el('span', { class: 'upload-queue-summary' });
  const bar = el('span', { class: 'upload-queue-bar' });
  const meter = el('div', {
    class: 'upload-queue-meter', role: 'progressbar', 'aria-valuemin': '0',
    'aria-valuemax': '100', 'aria-valuenow': '0',
  }, bar);
  const status = el('p', { class: 'upload-queue-status', role: 'status', 'aria-live': 'polite' });
  const cancel = el('button', { class: 'btn sm btn-ghost', type: 'button' }, t('upload.cancel'));
  const retry = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('rotate', 'sm'), t('upload.retry'));

  const node = el('section', { class: 'upload-queue frame', hidden: true },
    el('div', { class: 'upload-queue-head' }, title, summary),
    list,
    meter,
    el('div', { class: 'upload-queue-foot' }, status, el('div', { class: 'spacer' }), cancel, retry),
  );

  cancel.addEventListener('click', () => {
    if (state !== 'uploading') return;
    state = 'cancelling';
    cancel.disabled = true;
    status.textContent = t('upload.cancelling');
    onCancel?.();
  });
  retry.addEventListener('click', () => {
    if (state === 'uploading' || state === 'cancelling') return;
    onRetry?.();
  });

  function setItems(next) {
    currentItems = Array.isArray(next) ? next : [];
    paintItems();
  }

  function paintItems() {
    clear(list);
    currentItems.forEach((item) => {
      const itemState = state === 'done' ? 'done'
        : state === 'failed' ? 'failed'
          : state === 'cancelled' ? 'cancelled'
            : state === 'uploading' || state === 'cancelling' ? 'uploading'
              : 'ready';
      const label = itemState === 'done' ? t('upload.itemDone')
        : itemState === 'failed' ? t('upload.itemFailed')
          : itemState === 'cancelled' ? t('upload.itemCancelled')
            : itemState === 'uploading' ? t('upload.itemUploading')
              : t('upload.itemReady');
      list.appendChild(el('li', { class: `upload-queue-item state-${itemState}` },
        el('span', { class: 'upload-queue-dot', 'aria-hidden': 'true' }),
        el('span', { class: 'upload-queue-name', dir: 'auto', text: item.name || t('upload.unnamed') }),
        el('span', { class: 'upload-queue-note', text: item.note || formatBytes(item.size || 0) }),
        el('span', { class: 'upload-queue-item-state', text: label }),
      ));
    });
    const total = currentItems.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
    title.textContent = t('upload.title');
    summary.textContent = t(currentItems.length === 1 ? 'upload.filesOne' : 'upload.files', {
      count: formatNumber(currentItems.length),
      size: formatBytes(total),
    });
  }

  function paintState() {
    node.hidden = state === 'idle';
    const busy = state === 'uploading' || state === 'cancelling';
    cancel.hidden = !busy;
    cancel.disabled = state === 'cancelling';
    retry.hidden = state !== 'failed' && state !== 'cancelled';
    meter.hidden = state !== 'uploading' && state !== 'cancelling' && state !== 'done';
    node.classList.toggle('is-busy', busy);
    paintItems();
  }

  const manager = {
    node,
    show() {
      node.hidden = false;
    },
    hide() {
      node.hidden = true;
    },
    setItems,
    start() {
      state = 'uploading';
      progress = 0;
      bar.style.width = '0%';
      meter.setAttribute('aria-valuenow', '0');
      status.textContent = t('upload.uploading');
      paintState();
    },
    progress(ratio) {
      // A cancelled or finished upload can still emit a trailing progress event.
      if (state !== 'uploading') return;
      const value = Math.max(0, Math.min(1, Number(ratio) || 0));
      progress = value;
      const percent = Math.round(value * 100);
      bar.style.width = `${percent}%`;
      meter.setAttribute('aria-valuenow', String(percent));
      status.textContent = t('upload.progress', { percent: formatNumber(percent) });
    },
    done() {
      state = 'done';
      progress = 1;
      bar.style.width = '100%';
      meter.setAttribute('aria-valuenow', '100');
      status.textContent = t('upload.done');
      paintState();
    },
    fail(message) {
      state = 'failed';
      status.textContent = message || t('upload.failed');
      paintState();
    },
    cancelled() {
      state = 'cancelled';
      status.textContent = t('upload.cancelled');
      paintState();
    },
    get state() {
      return state;
    },
    get progressValue() {
      return progress;
    },
  };

  paintItems();
  paintState();
  return manager;
}
