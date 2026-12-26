/**
 * Window of the Day.
 *
 * Once a day at a random time (10:00–22:00 Asia/Tehran, the same moment for
 * everyone) the window opens. Each person can share one photo taken or picked
 * that day with an optional short line. The day's photos are shown as the lit
 * windows of a pixel-art building: thumbnails load lazily, pages of 24 are
 * fetched at a time, and the building glows warmly at night.
 *
 * Photos are always re-encoded in the browser before upload (dropping EXIF/GPS
 * metadata), and the server strips metadata again before storing them. Owners
 * can delete their own photo; everyone can mute the author or report a photo.
 */
import {
  el, icon, clear, openModal, toast, emptyState, confirmDialog,
  avatar, creatorBadge, flowerBadge, userLink, timeAgo, clockTime,
} from '../ui.js';
import { api } from '../api.js';
import { state, onRouteCleanup, setWindowBadge } from '../store.js';
import { t, formatNumber, locale } from '../i18n.js';
import { optimizeWindowImage, blobToForm } from '../img.js';
import { openReportDialog } from '../report-center.js';

const PAGE_LIMIT = 24;
const MIN_SLOTS = 24;
const SLOTS_PER_ROW = 6;
const TEHRAN_HOUR = (() => {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tehran', hour: '2-digit', hourCycle: 'h23' });
  } catch {
    return null;
  }
})();

export async function renderWindow(mount, { photoId } = {}) {
  const wrap = el('div', { class: 'container wotd-page' });
  mount.appendChild(wrap);

  let alive = true;
  let win = null;
  let photos = [];
  let nextBefore = null;
  let loadingMore = false;
  let mutedSet = new Set();
  let offset = 0; // server clock minus local clock
  let selectedFile = null;
  let previewUrl = '';
  let captionDraft = '';
  let submitting = false;
  let justAddedId = null;
  let subLine = null;
  let reloading = false;
  let adding = false;

  const header = el('div', { class: 'page-header wotd-header' },
    el('h1', { class: 'page-title' }, icon('window'), t('window.title')),
  );
  const refreshBtn = el('button', {
    class: 'btn sm btn-ghost', type: 'button', 'aria-label': t('window.refresh'), title: t('window.refresh'),
    onClick: () => reloadAll(true),
  }, icon('retry', 'sm'), el('span', { text: t('window.refresh') }));
  header.appendChild(refreshBtn);
  const hero = el('section', { class: 'frame wotd-hero' });
  const buildingSection = el('section', { class: 'wotd-stage' });
  const footer = el('div', { class: 'wotd-footer' });
  wrap.append(header, hero, buildingSection, footer);

  const timer = setInterval(() => {
    if (!alive || !win) return;
    updateNight();
    if (serverNow() >= Number(win.nextWindowAt) || (!win.open && serverNow() >= Number(win.windowAt))) {
      reloadAll(false);
    } else if (subLine && subLine.isConnected) {
      subLine.textContent = statusSub();
    }
  }, 30000);

  onRouteCleanup(() => {
    alive = false;
    clearInterval(timer);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
  });

  /* ---------------- helpers ---------------- */

  function serverNow() {
    return Date.now() + offset;
  }

  function countdown(ms) {
    const totalMin = Math.max(0, Math.ceil(ms / 60000));
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h > 0) return t('window.durationHM', { h: formatNumber(h), m: formatNumber(m) });
    return t('window.durationM', { m: formatNumber(m) });
  }

  function statusSub() {
    const now = serverNow();
    if (!win.open) return t('window.subClosed', { left: countdown(win.windowAt - now) });
    return t('window.subOpen', { time: clockTime(win.nextWindowAt), left: countdown(win.nextWindowAt - now) });
  }

  function tehranHour() {
    const stamp = serverNow();
    if (TEHRAN_HOUR) {
      try {
        return Number(TEHRAN_HOUR.format(new Date(stamp))) % 24;
      } catch { /* fall through */ }
    }
    return new Date(stamp).getHours();
  }

  function isNightNow() {
    const hour = tehranHour();
    return hour >= 19 || hour < 6;
  }

  function updateNight() {
    const shell = buildingSection.querySelector('.wotd-building');
    if (shell) shell.classList.toggle('is-night', isNightNow());
  }

  function dayTitle() {
    try {
      return new Date(win.windowAt).toLocaleDateString(locale(), {
        weekday: 'long', month: 'long', day: 'numeric', timeZone: 'Asia/Tehran',
      });
    } catch {
      return win.day;
    }
  }

  /* ---------------- loading ---------------- */

  async function loadFirst() {
    const [stateRes, listRes, mutesRes] = await Promise.all([
      api.windowState(),
      api.windowPhotos({ limit: PAGE_LIMIT }),
      api.mutes().catch(() => ({ users: [] })),
    ]);
    win = stateRes.window;
    offset = Number(win.serverNow) - Date.now();
    photos = Array.isArray(listRes.photos) ? listRes.photos : [];
    nextBefore = listRes.nextBefore || null;
    mutedSet = new Set((mutesRes.users || []).map((user) => user.username));
    setWindowBadge({ open: win.open, canSubmit: win.canSubmit });
  }

  async function reloadAll(showToast) {
    if (reloading) return;
    reloading = true;
    try {
      await loadFirst();
      if (!alive) return;
      renderHero();
      renderBuilding();
      renderFooter();
      if (showToast) toast(t('window.refreshed'), 'success');
    } catch (error) {
      if (alive && showToast) toast(error.message, 'error');
    } finally {
      reloading = false;
    }
  }

  async function boot() {
    try {
      await loadFirst();
    } catch (error) {
      if (!alive) return;
      clear(wrap);
      wrap.appendChild(emptyState('window', t('window.loadErrorTitle'), error.message || t('window.loadError'),
        el('button', { class: 'btn btn-primary', type: 'button', onClick: () => boot() }, icon('retry', 'sm'), t('window.retry'))));
      return;
    }
    if (!alive) return;
    clear(wrap);
    wrap.append(header, hero, buildingSection, footer);
    renderHero();
    renderBuilding();
    renderFooter();
    if (photoId) openDeepLink(photoId);
  }

  await boot();

  /* ---------------- hero / status / composer ---------------- */

  function renderHero() {
    clear(hero);
    subLine = null;
    if (!win) return;
    const chipClass = !win.open ? 'is-closed' : (win.late ? 'is-late' : 'is-open');
    const chipText = !win.open ? t('window.statusClosed') : (win.late ? t('window.statusLate') : t('window.statusOpen'));
    const headline = !win.open
      ? t('window.headlineClosed', { time: clockTime(win.windowAt) })
      : (win.late ? t('window.headlineLate') : t('window.headlineOpen'));

    const top = el('div', { class: 'wotd-hero-top' },
      el('span', { class: 'wotd-day' }, icon(isNightNow() ? 'moon' : 'sun', 'sm'), el('span', { text: dayTitle() })),
      el('span', { class: `wotd-chip ${chipClass}`, text: chipText }),
    );
    hero.appendChild(top);
    hero.appendChild(el('h2', { class: 'wotd-headline', text: headline }));
    subLine = el('p', { class: 'wotd-sub', text: statusSub() });
    hero.appendChild(subLine);

    if (win.open) {
      const mine = Array.isArray(win.mine) ? win.mine : [];
      if (mine.length) hero.appendChild(buildMineRow(mine));
      if (win.canSubmit) {
        if (!mine.length || adding || selectedFile) hero.appendChild(buildComposer());
        else hero.appendChild(buildAddAnother());
      } else if (mine.length && win.limit != null) {
        hero.appendChild(el('p', { class: 'wotd-note wotd-limit-note' }, icon('check', 'sm'), el('span', { text: t('window.limitReached') })));
      }
      if (win.late) hero.appendChild(el('p', { class: 'hint wotd-late-hint' }, icon('moon', 'sm'), el('span', { text: t('window.lateHint') })));
    } else {
      hero.appendChild(el('p', { class: 'wotd-note', text: t('window.closedNote', { time: clockTime(win.windowAt) }) }));
    }
  }

  function buildMineRow(mine) {
    const section = el('div', { class: 'wotd-mine-section' });
    const used = Number.isFinite(Number(win.used)) ? Number(win.used) : mine.length;
    const head = el('div', { class: 'wotd-mine-head' },
      el('strong', { class: 'wotd-mine-heading' }, icon('window', 'sm'), el('span', { text: t('window.mineTitle') })),
      win.limit != null
        ? el('span', { class: 'wotd-counter', text: t('window.counter', { used: formatNumber(used), limit: formatNumber(Number(win.limit)) }) })
        : null,
    );
    const row = el('div', { class: 'wotd-mine-row' });
    mine.forEach((photo, index) => {
      const live = photo.status === 'live' && photo.image;
      const tile = el('div', { class: `wotd-mine-tile is-${photo.status || 'removed'}${live ? '' : ' is-empty'}` });
      if (live) {
        tile.appendChild(el('img', {
          src: photo.image,
          alt: `${t('window.mineAlt')} ${formatNumber(index + 1)}`,
          loading: 'lazy', decoding: 'async',
        }));
        if (photo.late) {
          tile.appendChild(el('span', { class: 'wotd-badge wotd-badge-late wotd-tile-badge' }, icon('moon', 'sm'), t('window.lateBadge')));
        }
        const del = el('button', {
          class: 'wotd-tile-delete', type: 'button',
          'aria-label': t('window.deleteMine'), title: t('window.deleteMine'),
          onClick: () => deleteMyPhoto(photo),
        }, icon('trash', 'sm'));
        tile.appendChild(del);
      } else {
        const deleted = photo.status === 'deleted';
        tile.appendChild(el('span', { class: 'wotd-tile-status' },
          icon(deleted ? 'trash' : 'shield', 'sm'),
          el('span', { text: deleted ? t('window.mineTileDeleted') : t('window.mineTileRemoved') }),
        ));
      }
      row.appendChild(tile);
    });
    section.append(head, row);
    return section;
  }

  function buildAddAnother() {
    return el('div', { class: 'wotd-add-row' },
      el('button', {
        class: 'btn btn-primary wotd-add-another', type: 'button',
        onClick: () => { adding = true; renderHero(); },
      }, icon('imagePlus', 'sm'), el('span', { text: t('window.addAnother') })),
    );
  }

  function cancelComposer() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
    selectedFile = null;
    captionDraft = '';
    adding = false;
    renderHero();
  }

  function buildComposer() {
    const box = el('div', { class: 'wotd-compose' });
    const cameraInput = el('input', {
      type: 'file', accept: 'image/*', capture: 'environment', class: 'wotd-file-input', hidden: true,
      'aria-label': t('window.takePhoto'),
    });
    const pickInput = el('input', {
      type: 'file', accept: 'image/*', class: 'wotd-file-input', hidden: true,
      'aria-label': t('window.choosePhoto'),
    });
    const onPick = (input) => {
      const file = input.files && input.files[0];
      input.value = '';
      if (file) selectFile(file);
    };
    cameraInput.addEventListener('change', () => onPick(cameraInput));
    pickInput.addEventListener('change', () => onPick(pickInput));

    const canCancel = Array.isArray(win.mine) && win.mine.length > 0;
    if (!selectedFile) {
      box.appendChild(el('p', { class: 'wotd-capture-hint', text: t('window.captureHint') }));
      const row = el('div', { class: 'row wrap wotd-capture-actions' },
        el('button', {
          class: 'btn btn-primary', type: 'button', onClick: () => cameraInput.click(),
        }, icon('camera', 'sm'), t('window.takePhoto')),
        el('button', {
          class: 'btn', type: 'button', onClick: () => pickInput.click(),
        }, icon('image', 'sm'), t('window.choosePhoto')),
        canCancel
          ? el('button', { class: 'btn btn-ghost', type: 'button', onClick: cancelComposer }, t('action.cancel'))
          : null,
      );
      box.append(row, cameraInput, pickInput);
      return box;
    }

    const errorLine = el('p', { class: 'form-error', role: 'alert', hidden: true });
    const preview = el('div', { class: 'wotd-preview' },
      el('img', { src: previewUrl, alt: t('window.previewAlt'), decoding: 'async' }),
    );
    const captionId = 'wotd-caption';
    const caption = el('input', {
      id: captionId, class: 'wotd-caption', type: 'text', maxlength: '140', dir: 'auto',
      autocomplete: 'off', placeholder: t('window.captionPlaceholder'), value: captionDraft,
    });
    caption.addEventListener('input', () => { captionDraft = caption.value; });

    const shareBtn = el('button', { class: 'btn btn-primary', type: 'button' },
      icon('upload', 'sm'), el('span', { text: t('window.share') }));
    shareBtn.addEventListener('click', () => submitPhoto(shareBtn, errorLine));
    const changeBtn = el('button', {
      class: 'btn btn-ghost', type: 'button', onClick: () => pickInput.click(),
    }, icon('image', 'sm'), t('window.changePhoto'));

    const fields = el('div', { class: 'wotd-compose-fields' },
      el('div', { class: 'field wotd-caption-field' },
        el('label', { for: captionId, text: t('window.captionLabel') }),
        caption,
      ),
      el('p', { class: 'hint wotd-privacy' }, icon('lock', 'sm'), el('span', { text: t('window.privacyHint') })),
      errorLine,
      el('div', { class: 'row wrap wotd-compose-actions' }, shareBtn, changeBtn,
        canCancel
          ? el('button', { class: 'btn btn-ghost', type: 'button', onClick: cancelComposer }, t('action.cancel'))
          : null),
    );
    box.append(preview, fields, cameraInput, pickInput);
    return box;
  }

  function selectFile(file) {
    if (!file || (file.type && !file.type.startsWith('image/'))) {
      toast(t('window.errChoose'), 'error');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    selectedFile = file;
    previewUrl = URL.createObjectURL(file);
    renderHero();
  }

  async function submitPhoto(button, errorLine) {
    if (!selectedFile || submitting) return;
    submitting = true;
    button.disabled = true;
    button.replaceChildren(icon('upload', 'sm'), el('span', { text: t('window.sharing') }));
    if (errorLine) { errorLine.hidden = true; errorLine.textContent = ''; }
    try {
      // Canvas re-encode: the original file (and its EXIF/GPS) never leaves the device.
      const { blob } = await optimizeWindowImage(selectedFile);
      if (!alive) return;
      const form = blobToForm(blob, 'window.jpg', { caption: captionDraft.trim() });
      const result = await api.createWindowPhoto(form);
      if (!alive) return;
      win = result.window;
      setWindowBadge({ open: win.open, canSubmit: win.canSubmit });
      photos = [result.photo, ...photos.filter((item) => item.id !== result.photo.id)];
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = '';
      selectedFile = null;
      captionDraft = '';
      adding = false;
      submitting = false;
      justAddedId = result.photo.id;
      toast(t('window.shared'), 'success');
      renderHero();
      renderBuilding();
      renderFooter();
      const lit = buildingSection.querySelector(`[data-photo-id="${result.photo.id}"]`);
      if (lit && lit.scrollIntoView) lit.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (error) {
      if (!alive) return;
      submitting = false;
      if (button.isConnected) {
        button.disabled = false;
        button.replaceChildren(icon('upload', 'sm'), el('span', { text: t('window.share') }));
      }
      if (errorLine && errorLine.isConnected) {
        errorLine.hidden = false;
        errorLine.textContent = error.message;
      }
      toast(error.message, 'error');
    }
  }

  async function deleteMyPhoto(photo) {
    const ok = await confirmDialog({
      title: t('window.deleteTitle'),
      message: t('window.deleteMessage'),
      confirmLabel: t('window.deleteConfirm'),
      cancelLabel: t('action.cancel'),
      danger: true,
    });
    if (!ok) return;
    try {
      const result = await api.deleteWindowPhoto(photo.id);
      if (!alive) return;
      win = result.window;
      setWindowBadge({ open: win.open, canSubmit: win.canSubmit });
      photos = photos.filter((item) => item.id !== photo.id);
      toast(t('window.deleted'), 'success');
      renderHero();
      renderBuilding();
      renderFooter();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* ---------------- building ---------------- */

  function renderBuilding() {
    clear(buildingSection);
    if (!win) return;
    const shell = el('div', { class: `wotd-building${isNightNow() ? ' is-night' : ''}` });
    shell.appendChild(el('div', { class: 'wotd-roof', 'aria-hidden': 'true' },
      el('span', { class: 'wotd-roof-sign', text: '.twenty' }),
      el('span', { class: 'wotd-roof-light' }),
    ));
    const grid = el('div', { class: 'wotd-facade' });
    const rows = Math.max(1, Math.ceil(Math.max(photos.length, MIN_SLOTS) / SLOTS_PER_ROW));
    const slots = Math.max(MIN_SLOTS, rows * SLOTS_PER_ROW);
    for (let i = 0; i < slots; i += 1) {
      const photo = photos[i];
      if (photo) {
        const name = photo.author && (photo.author.displayName || photo.author.username);
        const button = el('button', {
          class: `wotd-window is-lit${photo.late ? ' is-late' : ''}${photo.id === justAddedId ? ' is-new' : ''}`,
          type: 'button',
          'data-photo-id': String(photo.id),
          'aria-label': name ? t('window.openPhotoBy', { name }) : t('window.openPhoto'),
          title: photo.caption || name || '',
          onClick: () => openPhotoModal(photo),
        },
          el('img', { src: photo.image, alt: photo.caption || t('window.photoAlt'), loading: 'lazy', decoding: 'async' }),
          el('span', { class: 'wotd-window-shine', 'aria-hidden': 'true' }),
        );
        grid.appendChild(button);
      } else {
        grid.appendChild(el('span', { class: 'wotd-window is-dark', 'aria-hidden': 'true' }));
      }
    }
    shell.appendChild(grid);
    shell.appendChild(el('div', { class: 'wotd-base', 'aria-hidden': 'true' }, el('span', { class: 'wotd-door' })));
    buildingSection.appendChild(shell);
    justAddedId = null;
    if (!photos.length) {
      buildingSection.appendChild(el('p', {
        class: 'wotd-empty-hint', text: win.open ? t('window.emptyOpen') : t('window.empty'),
      }));
    } else {
      buildingSection.appendChild(el('p', {
        class: 'wotd-count',
        text: t('window.countLabel', { count: formatNumber(Number(win.count) || photos.length) }),
      }));
    }
  }

  function renderFooter() {
    clear(footer);
    if (!nextBefore) return;
    const button = el('button', { class: 'btn btn-block wotd-more', type: 'button' }, t('window.loadMore'));
    button.addEventListener('click', async () => {
      if (loadingMore) return;
      loadingMore = true;
      button.disabled = true;
      button.textContent = t('app.loading');
      try {
        const result = await api.windowPhotos({ limit: PAGE_LIMIT, before: nextBefore });
        if (!alive) return;
        const known = new Set(photos.map((item) => item.id));
        photos = [...photos, ...(result.photos || []).filter((item) => !known.has(item.id))];
        nextBefore = result.nextBefore || null;
        if (typeof result.count === 'number') win.count = result.count;
        loadingMore = false;
        renderBuilding();
        renderFooter();
      } catch (error) {
        if (!alive) return;
        loadingMore = false;
        button.disabled = false;
        button.textContent = t('window.loadMore');
        toast(error.message, 'error');
      }
    });
    footer.appendChild(button);
  }

  /* ---------------- photo modal ---------------- */

  function openPhotoModal(photo, { fromLink = false } = {}) {
    const isMine = !!photo.isMine || !!(state.user && photo.author && Number(photo.author.id) === Number(state.user.id));
    openModal((box, close) => {
      box.classList.add('wotd-modal');
      const meta = el('div', { class: 'wotd-modal-meta' },
        el('span', { text: timeAgo(photo.createdAt) }),
      );
      if (photo.late) {
        meta.appendChild(el('span', { class: 'wotd-badge wotd-badge-late' }, icon('moon', 'sm'), t('window.lateBadge')));
      }
      box.appendChild(el('div', { class: 'wotd-modal-head' },
        avatar(photo.author, 36),
        el('div', { class: 'wotd-modal-who' },
          el('div', { class: 'wotd-modal-name' },
            userLink(photo.author, 'wotd-author-link'),
            flowerBadge(photo.author),
            creatorBadge(photo.author)),
          meta,
        ),
        el('button', {
          class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close,
        }, icon('close')),
      ));
      box.appendChild(el('div', { class: 'wotd-modal-photo' },
        el('img', { src: photo.image, alt: photo.caption || t('window.photoAlt'), decoding: 'async' }),
      ));
      if (photo.caption) {
        box.appendChild(el('p', { class: 'wotd-modal-caption', dir: 'auto', text: photo.caption }));
      }
      if (photo.late) {
        box.appendChild(el('p', { class: 'hint wotd-modal-late', text: t('window.lateExplain') }));
      }

      const actions = el('div', { class: 'wotd-modal-actions' });
      if (isMine) {
        const del = el('button', { class: 'btn sm btn-ghost', type: 'button' },
          icon('trash', 'sm'), t('window.deleteMine'));
        del.addEventListener('click', () => { close(); deleteMyPhoto(photo); });
        actions.appendChild(del);
      } else if (photo.author && photo.author.username) {
        const username = photo.author.username;
        let muted = mutedSet.has(username);
        const muteBtn = el('button', { class: 'btn sm btn-ghost', type: 'button' },
          icon(muted ? 'volume' : 'volumeOff', 'sm'), el('span', { text: muted ? t('mute.unmute') : t('mute.action') }));
        muteBtn.addEventListener('click', async () => {
          muteBtn.disabled = true;
          try {
            if (muted) {
              await api.unmuteUser(username);
              mutedSet.delete(username);
              muted = false;
              toast(t('mute.unmutedToast', { username }), 'success');
              if (!alive) return;
              muteBtn.replaceChildren(icon('volumeOff', 'sm'), el('span', { text: t('mute.action') }));
            } else {
              await api.muteUser(username);
              mutedSet.add(username);
              muted = true;
              toast(t('mute.mutedToast', { username }), 'success');
              if (!alive) return;
              const before = photos.length;
              photos = photos.filter((item) => !item.author || item.author.username !== username);
              const removed = before - photos.length;
              if (removed > 0) win.count = Math.max(0, (Number(win.count) || before) - removed);
              close();
              renderBuilding();
            }
          } catch (error) {
            toast(error.message, 'error');
          } finally {
            muteBtn.disabled = false;
          }
        });
        actions.appendChild(muteBtn);
        const reportBtn = el('button', { class: 'btn sm btn-ghost', type: 'button' },
          icon('flag', 'sm'), t('window.report'));
        reportBtn.addEventListener('click', () => openReportDialog({
          targetType: 'window',
          targetId: photo.id,
          label: photo.caption || (photo.author && photo.author.displayName) || t('report.target.window'),
        }));
        actions.appendChild(reportBtn);
      }
      if (actions.childNodes.length) box.appendChild(actions);
    }, {
      onClose: () => {
        if (fromLink && alive) history.replaceState(null, '', '#/window');
      },
    });
  }

  async function openDeepLink(id) {
    const numeric = Number(id);
    if (!Number.isFinite(numeric) || numeric <= 0) return;
    const existing = photos.find((item) => Number(item.id) === numeric);
    if (existing) {
      openPhotoModal(existing, { fromLink: true });
      return;
    }
    try {
      const result = await api.windowPhoto(numeric);
      if (!alive || !result.photo) return;
      if (!photos.some((item) => Number(item.id) === Number(result.photo.id))) {
        photos = [result.photo, ...photos];
        renderBuilding();
      }
      openPhotoModal(result.photo, { fromLink: true });
    } catch (error) {
      if (!alive) return;
      toast(error.message || t('window.errGone'), 'error');
      history.replaceState(null, '', '#/window');
    }
  }
}
