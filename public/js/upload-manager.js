/**
 * A small, honest upload queue for the existing upload pipeline.
 *
 * The app sends one multipart request for a whole carousel, and browsers report
 * only aggregate XHR progress. So this queue never pretends to know per-file
 * byte counts: it lists every file with its type, size, destination and state,
 * shows the one real progress value, and offers Cancel (XHR abort) and Retry
 * (resend the same files). There is deliberately no Pause button because XHR
 * uploads cannot be paused without re-uploading from the start.
 *
 * While idle the list is also a manager: the composer can pass onMove/onRemove/
 * onClear to let a person reorder or drop a queued file before sending. Failed
 * uploads are always kept in the list so a retry never silently loses a file.
 */

import { el, icon, clear } from './ui.js';
import { t, formatNumber } from './i18n.js';
import { formatBytes } from './media.js';

/** A representative icon per attachment kind, so a row reads at a glance. */
const KIND_ICON = {
  image: 'image',
  video: 'video',
  videoNote: 'video',
  audio: 'music',
  voice: 'music',
  file: 'file',
};

/**
 * @param {object} options
 * @param {Array<{id: string, name: string, size: number, kind?: string, note?: string,
 *   destinationKey?: string}>} options.items
 * @param {() => void} [options.onCancel]
 * @param {() => void} [options.onRetry]
 * @param {(id: string, delta: number) => void} [options.onMove]
 * @param {(id: string) => void} [options.onRemove]
 * @param {() => void} [options.onClear]
 */
export function createUploadManager({ items = [], onCancel, onRetry, onMove, onRemove, onClear } = {}) {
  let state = 'idle';
  let progress = 0;
  let currentItems = items;
  let visible = false;
  const editable = !!(onMove || onRemove || onClear);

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
  const clearBtn = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('close', 'sm'), t('upload.clear'));

  const node = el('section', { class: 'upload-queue frame', hidden: true },
    el('div', { class: 'upload-queue-head' }, title, summary),
    list,
    meter,
    el('div', { class: 'upload-queue-foot' }, status, el('div', { class: 'spacer' }), clearBtn, cancel, retry),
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
  clearBtn.addEventListener('click', () => {
    if (state === 'uploading' || state === 'cancelling') return;
    onClear?.();
  });

  function setItems(next) {
    currentItems = Array.isArray(next) ? next : [];
    paintItems();
    paintState();
  }

  function itemStateOf() {
    if (state === 'done') return 'done';
    if (state === 'failed') return 'failed';
    if (state === 'cancelled') return 'cancelled';
    if (state === 'uploading' || state === 'cancelling') return 'uploading';
    return 'ready';
  }

  function stateLabel(itemState) {
    return itemState === 'done' ? t('upload.itemDone')
      : itemState === 'failed' ? t('upload.itemFailed')
        : itemState === 'cancelled' ? t('upload.itemCancelled')
          : itemState === 'uploading' ? t('upload.itemUploading')
            : t('upload.itemReady');
  }

  function paintItems() {
    clear(list);
    const itemState = itemStateOf();
    const showControls = editable && state === 'idle';
    currentItems.forEach((item, index) => {
      const meta = el('span', { class: 'upload-queue-meta' },
        el('span', { class: 'upload-queue-size', text: formatBytes(item.size || 0) }),
        item.destinationKey
          ? el('span', { class: 'upload-queue-dest', text: t('upload.destination', { destination: t(item.destinationKey) }) })
          : null,
        item.note ? el('span', { class: 'upload-queue-note', text: item.note }) : null,
      );
      const controls = el('span', { class: 'upload-queue-controls' });
      if (showControls) {
        const up = el('button', {
          class: 'icon-btn sm', type: 'button', title: t('upload.moveUp'),
          'aria-label': t('upload.moveUp'), disabled: index === 0,
        }, icon('chevronUp', 'sm'));
        up.addEventListener('click', () => onMove?.(item.id, -1));
        const down = el('button', {
          class: 'icon-btn sm', type: 'button', title: t('upload.moveDown'),
          'aria-label': t('upload.moveDown'), disabled: index === currentItems.length - 1,
        }, icon('chevronDown', 'sm'));
        down.addEventListener('click', () => onMove?.(item.id, 1));
        const remove = el('button', {
          class: 'icon-btn sm danger', type: 'button', title: t('upload.remove'),
          'aria-label': t('upload.remove'),
        }, icon('close', 'sm'));
        remove.addEventListener('click', () => onRemove?.(item.id));
        controls.append(up, down, remove);
      }
      list.appendChild(el('li', { class: `upload-queue-item state-${itemState}` },
        el('span', { class: 'upload-queue-kind', 'aria-hidden': 'true' }, icon(KIND_ICON[item.kind] || 'file', 'sm')),
        el('span', { class: 'upload-queue-name', dir: 'auto', text: item.name || t('upload.unnamed') }),
        meta,
        el('span', { class: 'upload-queue-item-state', text: stateLabel(itemState) }),
        controls,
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
    node.hidden = !visible;
    const busy = state === 'uploading' || state === 'cancelling';
    cancel.hidden = !busy;
    cancel.disabled = state === 'cancelling';
    retry.hidden = state !== 'failed' && state !== 'cancelled';
    clearBtn.hidden = !(editable && state !== 'uploading' && state !== 'cancelling');
    meter.hidden = state !== 'uploading' && state !== 'cancelling' && state !== 'done';
    node.classList.toggle('is-busy', busy);
    paintItems();
  }

  const manager = {
    node,
    show() {
      visible = true;
      node.hidden = false;
    },
    hide() {
      visible = false;
      node.hidden = true;
    },
    setItems,
    start() {
      state = 'uploading';
      visible = true;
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
    reset() {
      state = 'idle';
      progress = 0;
      bar.style.width = '0%';
      meter.setAttribute('aria-valuenow', '0');
      status.textContent = '';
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