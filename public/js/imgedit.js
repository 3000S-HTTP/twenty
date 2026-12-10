/**
 * Non-destructive crop editor.
 *
 * The original image is never modified, cropped, rotated or recompressed by
 * this module. Instead the user adjusts a tiny `{ z, x, y, r }` record and the
 * display layer applies it with CSS transforms wherever the image is shown in
 * a square frame (grid previews, avatars, composer thumbnails). That keeps the
 * upload intact and the result identical on every device.
 */

import { el, icon, openModal } from './ui.js';
import { t } from './i18n.js';
import { normalizeCrop, cropVars, applyCrop, isIdentityCrop, cropPayload } from './crop.js';

export { normalizeCrop, isIdentityCrop, cropPayload, cropVars, applyCrop };

const ROTATIONS = [0, 90, 180, 270];
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/* ------------------------------------------------------------------ */
/* Interactive editor                                                  */
/* ------------------------------------------------------------------ */

/**
 * Open the square crop editor for one image.
 *
 * @param {{ src: string, crop?: object, title?: string, round?: boolean, ratio?: number }} options
 * @returns {Promise<object|null>} the chosen crop, or null if cancelled
 */
export function openCropEditor({ src, crop, title, round = false, ratio = 1 }) {
  return new Promise((resolve) => {
    let state = normalizeCrop(crop);
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    openModal((box, close) => {
      const stage = el('div', { class: `crop-stage${round ? ' is-round' : ''}` });
      const frame = el('div', { class: 'crop-stage-frame' });
      if (ratio !== 1) frame.style.aspectRatio = String(ratio);
      const image = applyCrop(el('img', { src, alt: '', draggable: 'false' }), state, ratio);
      frame.appendChild(image);
      stage.appendChild(frame);

      const preview = el('div', { class: `crop-preview${round ? ' is-round' : ''}` });
      // A custom frame ratio needs the preview to follow it too; the square
      // default keeps its fixed 76px box from the stylesheet.
      if (ratio !== 1) { preview.style.aspectRatio = String(ratio); preview.style.height = 'auto'; }
      const previewImg = applyCrop(el('img', { src, alt: '' }), state, ratio);
      preview.appendChild(previewImg);

      const zoom = el('input', {
        type: 'range', min: String(MIN_ZOOM), max: String(MAX_ZOOM), step: '0.01',
        class: 'crop-zoom', 'aria-label': t('crop.zoom'),
      });

      const paint = () => {
        const vars = cropVars(state, ratio);
        for (const [key, value] of Object.entries(vars)) {
          image.style.setProperty(key, value);
          previewImg.style.setProperty(key, value);
        }
        zoom.value = String(state.z);
      };

      const controls = el('div', { class: 'crop-tools' },
        toolButton('minus', t('crop.zoomOut'), () => { state.z = clamp(state.z - 0.25, MIN_ZOOM, MAX_ZOOM); paint(); }),
        zoom,
        toolButton('plus', t('crop.zoomIn'), () => { state.z = clamp(state.z + 0.25, MIN_ZOOM, MAX_ZOOM); paint(); }),
        toolButton('rotate', t('crop.rotate'), () => { state.r = ROTATIONS[(ROTATIONS.indexOf(state.r) + 1) % ROTATIONS.length]; paint(); }),
        toolButton('target', t('crop.center'), () => { state.x = 0; state.y = 0; paint(); }),
        el('button', {
          class: 'btn sm btn-ghost', type: 'button',
          onClick: () => { state = { z: 1, x: 0, y: 0, r: 0 }; paint(); },
        }, icon('retry', 'sm'), t('crop.reset')),
      );

      zoom.addEventListener('input', () => { state.z = clamp(Number(zoom.value) || 1, MIN_ZOOM, MAX_ZOOM); paint(); });

      /* Pointer pan + pinch zoom. Works for mouse, touch and pen. */
      const pointers = new Map();
      let pinchStart = 0;
      let pinchZoom = 1;
      let last = null;

      const distanceBetween = () => {
        const points = [...pointers.values()];
        if (points.length < 2) return 0;
        return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      };

      stage.addEventListener('pointerdown', (event) => {
        stage.setPointerCapture?.(event.pointerId);
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 2) {
          pinchStart = distanceBetween();
          pinchZoom = state.z;
        } else {
          last = { x: event.clientX, y: event.clientY };
        }
      });

      stage.addEventListener('pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size >= 2) {
          const distance = distanceBetween();
          if (pinchStart > 0) {
            state.z = clamp(pinchZoom * (distance / pinchStart), MIN_ZOOM, MAX_ZOOM);
            paint();
          }
          return;
        }
        if (!last) return;
        const size = frame.clientWidth || frame.offsetWidth || 1;
        const spread = Math.max(0.0001, (state.z - 1) / 2);
        state.x = clamp(state.x + (event.clientX - last.x) / size / spread, -1, 1);
        state.y = clamp(state.y + (event.clientY - last.y) / size / spread, -1, 1);
        last = { x: event.clientX, y: event.clientY };
        paint();
      });

      const release = (event) => {
        pointers.delete(event.pointerId);
        if (pointers.size < 2) pinchStart = 0;
        if (pointers.size === 1) {
          const only = [...pointers.values()][0];
          last = { x: only.x, y: only.y };
        } else {
          last = null;
        }
      };
      stage.addEventListener('pointerup', release);
      stage.addEventListener('pointercancel', release);

      stage.addEventListener('wheel', (event) => {
        event.preventDefault();
        state.z = clamp(state.z * Math.exp(-event.deltaY * 0.0015), MIN_ZOOM, MAX_ZOOM);
        paint();
      }, { passive: false });

      box.appendChild(el('div', { class: 'modal-head' },
        el('h2', {}, icon('crop', 'sm'), ' ', title || t('crop.title')),
        el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
      ));
      box.appendChild(el('div', { class: 'crop-body' },
        stage,
        el('div', { class: 'crop-side' },
          preview,
          el('span', { class: 'crop-preview-label', text: t('crop.preview') }),
        ),
      ));
      box.appendChild(controls);
      box.appendChild(el('div', { class: 'modal-actions' },
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
        el('button', {
          class: 'btn btn-primary', type: 'button',
          onClick: () => { finish(normalizeCrop(state)); close(); },
        }, icon('check', 'sm'), t('crop.apply')),
      ));

      paint();
    }, { onClose: () => finish(null) });
  });
}

function toolButton(iconName, label, onClick) {
  return el('button', {
    class: 'btn sm btn-ghost crop-tool', type: 'button',
    'aria-label': label, title: label, onClick,
  }, icon(iconName, 'sm'));
}
