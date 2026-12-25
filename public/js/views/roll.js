/**
 * Roll of 20.
 *
 * Each account can have one active roll of twenty frames. While the roll is
 * collecting, the page shows ONLY the frame counter — the photos are invisible
 * to everyone, including the owner, and the server refuses to serve them.
 * After frame 20 a short darkroom animation plays, then the owner reviews the
 * negative strip, may remove frames, and chooses to publish it as one
 * film-strip carousel post or discard the roll.
 *
 * Frames are compressed on the device before upload (canvas re-encode, 1280px,
 * 1.8 MB cap — same pipeline as Window of the Day) and count toward the
 * account's storage limit on the server.
 */
import { el, icon, clear, openModal, toast, emptyState, confirmDialog, spinner } from '../ui.js';
import { api } from '../api.js';
import { navigate, onRouteCleanup } from '../store.js';
import { t, formatNumber } from '../i18n.js';
import { optimizeRollImage, blobToForm } from '../img.js';

const ROLL_SIZE = 20;

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export async function renderRoll(mount) {
  const wrap = el('div', { class: 'container roll-page' });
  const header = el('div', { class: 'page-header roll-header' },
    el('h1', { class: 'page-title' }, icon('film'), t('roll.title')),
  );
  const refreshBtn = el('button', {
    class: 'btn sm btn-ghost', type: 'button',
    'aria-label': t('roll.refresh'), title: t('roll.refresh'),
    onClick: () => load(true),
  }, icon('retry', 'sm'), el('span', { text: t('roll.refresh') }));
  header.appendChild(refreshBtn);
  const stage = el('div', { class: 'roll-stage' });
  wrap.append(header, stage);
  mount.appendChild(wrap);

  let alive = true;
  let roll = null;
  let loading = false;
  let uploading = false;
  let busy = false; // publish / discard / remove in flight
  let developTimer = null;

  onRouteCleanup(() => {
    alive = false;
    if (developTimer) clearTimeout(developTimer);
    developTimer = null;
  });

  /* ---------------- state + loading ---------------- */

  function paint() {
    if (!alive) return;
    clear(stage);
    if (!roll) {
      stage.appendChild(buildComposer(null));
      return;
    }
    if (roll.status === 'collecting') {
      stage.appendChild(buildComposer(roll));
      return;
    }
    if (roll.status === 'developed') {
      stage.appendChild(buildReview(roll));
      return;
    }
    if (roll.status === 'published') {
      stage.appendChild(buildPublished(roll));
    }
  }

  async function load(showToast = false) {
    if (loading) return;
    loading = true;
    if (developTimer) {
      clearTimeout(developTimer);
      developTimer = null;
    }
    if (!roll) {
      clear(stage);
      stage.appendChild(spinner(t('roll.loading')));
    }
    try {
      const data = await api.rollState();
      if (!alive) return;
      roll = data && data.roll ? data.roll : null;
      paint();
      if (showToast) toast(t('roll.refreshed'), 'success');
    } catch (error) {
      if (!alive) return;
      clear(stage);
      stage.appendChild(emptyState('film', t('roll.loadErrorTitle'), error.message || t('roll.loadError'),
        el('button', { class: 'btn btn-primary', type: 'button', onClick: () => load(false) },
          icon('retry', 'sm'), t('roll.retry'))));
    } finally {
      loading = false;
    }
  }

  /* ---------------- collecting: counter + add ---------------- */

  function buildComposer(current) {
    const count = current ? Number(current.count) || 0 : 0;
    const size = (current && Number(current.size)) || ROLL_SIZE;
    const remaining = Math.max(0, size - count);
    const section = el('section', { class: 'frame roll-composer' });
    if (count > 0) section.classList.add('has-frames');

    const cells = el('div', { class: 'roll-cells', 'aria-hidden': 'true' });
    for (let i = 0; i < size; i += 1) {
      cells.appendChild(el('span', { class: `roll-cell-pip${i < count ? ' is-filled' : ''}` }));
    }

    const counter = el('div', {
      class: 'roll-counter', role: 'group',
      'aria-label': t('roll.counterLabel', { count: formatNumber(count), total: formatNumber(size) }),
    },
      el('span', { class: 'roll-counter-value', dir: 'ltr' },
        el('span', { class: 'roll-counter-now', text: formatNumber(count) }),
        el('span', { class: 'roll-counter-sep', text: '/' }),
        el('span', { class: 'roll-counter-total', text: formatNumber(size) }),
      ),
    );

    const cameraInput = el('input', {
      type: 'file', accept: 'image/*', capture: 'environment', class: 'roll-file-input', hidden: true,
      'aria-label': t('roll.takePhoto'),
    });
    const pickInput = el('input', {
      type: 'file', accept: 'image/*', class: 'roll-file-input', hidden: true,
      'aria-label': t('roll.choosePhoto'),
    });
    const onPick = (input) => {
      const file = input.files && input.files[0];
      input.value = '';
      if (file) addFrame(file);
    };
    cameraInput.addEventListener('change', () => onPick(cameraInput));
    pickInput.addEventListener('change', () => onPick(pickInput));

    const takeBtn = el('button', {
      class: 'btn btn-primary roll-add-btn', type: 'button',
      onClick: () => { if (!uploading) cameraInput.click(); },
    }, icon('camera', 'sm'), el('span', { text: t('roll.takePhoto') }));
    const pickBtn = el('button', {
      class: 'btn roll-add-btn', type: 'button',
      onClick: () => { if (!uploading) pickInput.click(); },
    }, icon('image', 'sm'), el('span', { text: t('roll.choosePhoto') }));

    const actions = el('div', { class: 'row wrap roll-composer-actions' }, takeBtn, pickBtn);
    if (current && current.id) {
      actions.appendChild(el('button', {
        class: 'btn btn-danger roll-discard-btn', type: 'button',
        onClick: () => discardRoll(),
      }, icon('trash', 'sm'), el('span', { text: t('roll.discard') })));
    }

    const uploadingLine = el('p', { class: 'roll-uploading', role: 'status', hidden: true },
      el('span', { class: 'roll-spinner', 'aria-hidden': 'true' }),
      el('span', { text: t('roll.uploading') }),
    );

    section.append(
      el('div', { class: 'roll-composer-top' },
        el('div', { class: 'roll-canister', 'aria-hidden': 'true' }, icon('film', 'lg')),
        el('div', { class: 'roll-composer-copy' },
          el('h2', { class: 'roll-composer-title', text: count > 0 ? t('roll.collectingTitle') : t('roll.emptyTitle') }),
          el('p', { class: 'roll-composer-sub', text: t('roll.subtitle') }),
        ),
      ),
      el('div', { class: 'roll-counter-card' },
        counter,
        cells,
        el('p', {
          class: 'roll-counter-note',
          text: remaining > 0
            ? t('roll.framesLeft', { count: formatNumber(remaining) })
            : t('roll.allFrames'),
        }),
      ),
      el('p', { class: 'hint roll-privacy' }, icon('lock', 'sm'), el('span', { text: t('window.privacyHint') })),
      actions,
      uploadingLine,
      cameraInput,
      pickInput,
    );
    return section;
  }

  function setComposerBusy(value) {
    const section = stage.querySelector('.roll-composer');
    if (!section) return;
    section.classList.toggle('is-busy', value);
    section.querySelectorAll('button').forEach((button) => { button.disabled = value; });
    const line = section.querySelector('.roll-uploading');
    if (line) line.hidden = !value;
  }

  async function addFrame(file) {
    if (uploading) return;
    if (!file || (file.type && !file.type.startsWith('image/'))) {
      toast(t('roll.errChoose'), 'error');
      return;
    }
    uploading = true;
    setComposerBusy(true);
    let optimized;
    try {
      // Canvas re-encode on the device: the original bytes and their EXIF/GPS
      // never leave the phone, and every frame stays under the 1.8 MB cap.
      optimized = await optimizeRollImage(file);
    } catch {
      if (!alive) return;
      uploading = false;
      setComposerBusy(false);
      toast(t('roll.errRead'), 'error');
      return;
    }
    if (!alive) return;
    try {
      const { blob, width, height } = optimized;
      const form = blobToForm(blob, 'roll.jpg', { width, height });
      const result = await api.createRollFrame(form);
      if (!alive) return;
      uploading = false;
      const next = result && result.roll;
      if (!next) {
        roll = null;
        paint();
        return;
      }
      roll = next;
      if (next.status === 'developed') {
        startDarkroom(next);
      } else {
        setComposerBusy(false);
        toast(t('roll.frameAdded', { count: formatNumber(next.count), total: formatNumber(next.size) }), 'success');
        paint();
      }
    } catch (error) {
      if (!alive) return;
      uploading = false;
      setComposerBusy(false);
      toast(error.message, 'error');
      if (error.code === 'ROLL_FULL') load(false);
    }
  }

  /* ---------------- darkroom animation ---------------- */

  function startDarkroom(developedRoll) {
    if (!alive) return;
    clear(stage);
    const reduced = prefersReducedMotion();
    const scene = el('div', {
      class: `roll-darkroom-scene${reduced ? ' is-static' : ''}`,
      'aria-hidden': 'true',
    },
      el('span', { class: 'roll-darkroom-lamp' }),
      el('div', { class: 'roll-darkroom-tray' },
        el('div', { class: 'roll-darkroom-sheet' }),
        el('span', { class: 'roll-darkroom-shine' }),
      ),
      el('div', { class: 'roll-darkroom-bubbles' }, el('span'), el('span'), el('span')),
    );
    const panel = el('section', {
      class: 'frame roll-darkroom', role: 'status', 'aria-live': 'polite',
      'aria-label': t('roll.darkroomLabel'),
    },
      scene,
      el('p', { class: 'roll-darkroom-title', text: t('roll.developing') }),
      el('p', { class: 'roll-darkroom-sub', text: t('roll.developingSub') }),
    );
    stage.appendChild(panel);
    if (developTimer) clearTimeout(developTimer);
    developTimer = setTimeout(() => {
      developTimer = null;
      if (!alive) return;
      roll = developedRoll;
      paint();
    }, reduced ? 900 : 2800);
  }

  /* ---------------- developed: negative strip review ---------------- */

  function buildReview(current) {
    const frames = Array.isArray(current.frames) ? current.frames : [];
    const section = el('section', { class: 'roll-review' });

    section.appendChild(el('div', { class: 'frame roll-review-head' },
      el('div', { class: 'roll-review-title-row' },
        el('span', { class: 'roll-review-badge' }, icon('film', 'sm')),
        el('h2', { class: 'roll-review-title', text: t('roll.developedTitle') }),
        el('span', { class: 'roll-review-count', text: t('roll.counter', { count: formatNumber(frames.length), total: formatNumber(ROLL_SIZE) }) }),
      ),
      el('p', { class: 'roll-review-hint' }, icon('lock', 'sm'), el('span', { text: t('roll.reviewHint') })),
    ));

    const cells = el('div', {
      class: 'roll-strip-cells', role: 'list',
      'aria-label': t('roll.stripLabel', { count: formatNumber(frames.length) }),
    });
    if (!frames.length) {
      cells.appendChild(el('p', { class: 'roll-strip-empty', text: t('roll.errEmpty') }));
    }
    frames.forEach((frame, index) => {
      const n = formatNumber(index + 1);
      const view = el('button', {
        class: 'roll-cell-view', type: 'button',
        'aria-label': t('roll.openFrame', { n }),
        onClick: () => openFrameModal(frame, n),
      },
        el('img', {
          src: frame.url, alt: t('roll.frameAlt', { n }),
          loading: 'lazy', decoding: 'async', draggable: false,
        }),
      );
      const removeBtn = el('button', {
        class: 'roll-cell-remove', type: 'button',
        'aria-label': t('roll.removeFrame', { n }),
        title: t('roll.removeFrame', { n }),
        onClick: () => removeFrame(frame),
      }, icon('trash', 'sm'));
      cells.appendChild(el('figure', { class: 'roll-cell', role: 'listitem' },
        view,
        el('figcaption', { class: 'roll-cell-num', 'aria-hidden': 'true', text: n }),
        removeBtn,
      ));
    });

    // The negative strip is a physical left-to-right film strip in every
    // language, so the scroller itself is LTR: in RTL pages it must still
    // start on frame 1 and swipe forward through the frames.
    const stripScroll = el('div', { class: 'roll-strip-scroll', dir: 'ltr' },
      el('div', { class: 'roll-strip', dir: 'ltr' },
        el('div', { class: 'roll-perf', 'aria-hidden': 'true' }),
        cells,
        el('div', { class: 'roll-perf', 'aria-hidden': 'true' }),
      ),
    );
    section.appendChild(stripScroll);

    const publishBtn = el('button', {
      class: 'btn btn-primary roll-publish-btn', type: 'button',
      disabled: !frames.length || busy,
      onClick: () => publishRoll(),
    }, icon('share', 'sm'), el('span', { text: t('roll.publish') }));
    const discardBtn = el('button', {
      class: 'btn btn-danger roll-discard-btn', type: 'button',
      disabled: busy,
      onClick: () => discardRoll(),
    }, icon('trash', 'sm'), el('span', { text: t('roll.discard') }));
    section.appendChild(el('div', { class: 'row wrap roll-review-actions' }, publishBtn, discardBtn));
    return section;
  }

  function openFrameModal(frame, n) {
    openModal((box, close) => {
      box.classList.add('roll-frame-modal');
      box.appendChild(el('div', { class: 'roll-modal-head' },
        el('div', { class: 'roll-modal-title' }, icon('film', 'sm'), el('span', { text: t('roll.frameTitle', { n }) })),
        el('button', {
          class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close,
        }, icon('close')),
      ));
      box.appendChild(el('div', { class: 'roll-modal-photo' },
        el('img', { src: frame.url, alt: t('roll.frameAlt', { n }), decoding: 'async' }),
      ));
      box.appendChild(el('div', { class: 'roll-modal-actions' },
        el('button', {
          class: 'btn sm btn-danger', type: 'button',
          onClick: () => { close(); removeFrame(frame); },
        }, icon('trash', 'sm'), t('roll.removeConfirm')),
      ));
    });
  }

  async function removeFrame(frame) {
    if (busy) return;
    const ok = await confirmDialog({
      title: t('roll.removeTitle'),
      message: t('roll.removeMessage'),
      confirmLabel: t('roll.removeConfirm'),
      cancelLabel: t('action.cancel'),
      danger: true,
    });
    if (!ok || !alive) return;
    busy = true;
    setReviewBusy(true);
    try {
      const result = await api.deleteRollFrame(frame.id);
      if (!alive) return;
      busy = false;
      if (result && result.roll) {
        roll = result.roll;
        toast(t('roll.frameRemoved'), 'success');
        paint();
      } else {
        await load(false);
      }
    } catch (error) {
      if (!alive) return;
      busy = false;
      paint();
      toast(error.message, 'error');
    }
  }

  function setReviewBusy(value) {
    stage.querySelectorAll('.roll-review-actions .btn, .roll-cell-remove, .roll-cell-view').forEach((button) => {
      button.disabled = value;
    });
    const publish = stage.querySelector('.roll-publish-btn span');
    if (publish && value) publish.textContent = t('roll.publishing');
  }

  async function publishRoll() {
    if (busy) return;
    const count = Number(roll && roll.count) || 0;
    const ok = await confirmDialog({
      title: t('roll.publishTitle'),
      message: t('roll.publishMessage', { count: formatNumber(count) }),
      confirmLabel: t('roll.publishConfirm'),
      cancelLabel: t('action.cancel'),
    });
    if (!ok || !alive) return;
    busy = true;
    setReviewBusy(true);
    try {
      const result = await api.publishRoll();
      if (!alive) return;
      busy = false;
      const post = result && result.post;
      roll = result && result.roll
        ? result.roll
        : { id: null, status: 'published', count, size: ROLL_SIZE, publishedPostId: post ? post.id : null };
      toast(t('roll.publishedToast'), 'success');
      paint();
    } catch (error) {
      if (!alive) return;
      busy = false;
      paint();
      toast(error.message, 'error');
    }
  }

  async function discardRoll() {
    if (busy) return;
    const count = Number(roll && roll.count) || 0;
    const ok = await confirmDialog({
      title: t('roll.discardTitle'),
      message: t('roll.discardMessage', { count: formatNumber(count) }),
      confirmLabel: t('roll.discardConfirm'),
      cancelLabel: t('action.cancel'),
      danger: true,
    });
    if (!ok || !alive) return;
    busy = true;
    stage.querySelectorAll('.roll-composer button, .roll-review-actions .btn, .roll-cell-remove, .roll-cell-view')
      .forEach((button) => { button.disabled = true; });
    try {
      await api.discardRoll();
      if (!alive) return;
      busy = false;
      roll = null;
      toast(t('roll.discarded'), 'success');
      paint();
    } catch (error) {
      if (!alive) return;
      busy = false;
      paint();
      toast(error.message, 'error');
    }
  }

  /* ---------------- published ---------------- */

  function buildPublished(current) {
    const postId = current && current.publishedPostId ? Number(current.publishedPostId) : null;
    return el('section', { class: 'frame roll-published' },
      el('div', { class: 'roll-published-icon', 'aria-hidden': 'true' }, icon('film', 'lg')),
      el('h2', { class: 'roll-published-title', text: t('roll.publishedTitle') }),
      el('p', { class: 'roll-published-body', text: t('roll.publishedBody') }),
      el('div', { class: 'row wrap roll-published-actions' },
        postId ? el('button', {
          class: 'btn btn-primary', type: 'button',
          onClick: () => navigate(`/p/${postId}`),
        }, icon('image', 'sm'), t('roll.openPost')) : null,
        el('button', {
          class: 'btn', type: 'button',
          onClick: () => { roll = null; paint(); },
        }, icon('plus', 'sm'), t('roll.newRoll')),
      ),
    );
  }

  await load(false);
}
