import { el, icon, toast, clear, openModal } from '../ui.js';
import { api } from '../api.js';
import { navigate, state, onRouteCleanup } from '../store.js';
import { optimizeImage, MAX_UPLOAD_BYTES } from '../img.js';
import { t, formatNumber } from '../i18n.js';
import { openCropEditor, cropPayload } from '../imgedit.js';
import { applyCrop } from '../crop.js';
import { buildPollComposer } from '../poll.js';
import { openMultiUserPicker, segmentedNav } from '../components.js';
import { createUploadManager } from '../upload-manager.js';
import { resolveDuplicate } from '../media-tools.js';
import { hashtagSuggest } from '../hashtag-suggest.js';
import { formatBytes } from '../media.js';
import { articleToolbar } from '../article.js';
import { weatherSelectOptions, weatherLabel } from '../weather.js';
import { buildMusicComposer } from '../music.js';
import { quoteCard, quoteSnapshotFromPost, postHasVideo, locationField } from '../v10-ui.js';
import { formatVideoClock, fileLooksLikeHevc } from '../post-video.js';
import { buildVideoThumbnailPicker } from '../video-thumbnail.js';

/** Must match MAX_CAROUSEL_IMAGES on the server. */
const MAX_CAROUSEL_IMAGES = 20;

/** Pick a safe filename extension for the multipart part. */
function uploadName(item) {
  const type = item.blob.type;
  const ext = type === 'image/png' ? 'png' : type === 'image/gif' ? 'gif' : type === 'image/webp' ? 'webp' : 'jpg';
  return `upload.${ext}`;
}

/** Content fingerprint so the same picture is never queued twice, even when a
 *  browser or a share sheet hands us a fresh name/timestamp for it. */
async function fingerprint(blob, fallback) {
  try {
    if (!globalThis.crypto?.subtle) return fallback;
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return fallback;
  }
}

export async function renderCreate(mount, { query } = {}) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(el('h1', { class: 'page-title' }, icon('imagePlus'), t('create.title')));
  mount.appendChild(wrap);

  /* Quote Posts: /create?quote=<id> opens the existing composer with the
     original post attached. The server re-validates the target on submit. */
  const quoteParam = query && typeof query.get === 'function' ? query.get('quote') : null;
  const quoteId = Number(quoteParam);
  const hasQuoteParam = quoteParam !== null && quoteParam !== '' && Number.isInteger(quoteId) && quoteId > 0;
  let quotePost = null;
  let quoteUnavailable = false;
  let quoteLoading = hasQuoteParam;

  /* The post-kind selector: a compact, icon-first segmented nav that matches the
     Home and Notifications filters. The selected kind expands to show its label;
     every other kind stays icon-only. Choosing a kind repaints the stage. */
  let mode = hasQuoteParam ? 'note' : 'photo';
  const modeItems = [
    { id: 'photo', label: t('create.photo'), icon: 'image' },
    { id: 'note', label: t('create.note'), icon: 'pencil' },
    { id: 'music', label: t('create.music'), icon: 'music' },
    { id: 'article', label: t('create.article'), icon: 'article' },
    { id: 'poll', label: t('create.poll'), icon: 'poll' },
  ];
  // Video Posts are creator-only. The server enforces the same rule from the
  // stored is_creator flag; this only keeps the tab out of other composers.
  if (state.user?.isCreator) modeItems.push({ id: 'video', label: t('create.video'), icon: 'video' });
  const modeNav = segmentedNav({
    ariaLabel: t('create.title'),
    selected: mode,
    items: modeItems,
    onSelect: (id) => { mode = id; paint(); },
  });

  const stage = el('div', { class: 'frame composer-stage' });
  wrap.append(modeNav.node, stage);
  /** @type {Array<{blob: Blob, width: number|null, height: number|null, name: string, size: number, key: string, url: string, crop: object|null}>} */
  let selected = [];
  let dragIndex = null;
  let uploading = false;
  /** The item chosen as the profile-grid cover (follows the item on reorder). */
  let coverKey = null;

  /* ---- shared bits ---- */
  const errorBox = el('div');
  let uploadController = null;
  let disposed = false;
  onRouteCleanup(() => {
    disposed = true;
    uploadController?.abort();
    selected.forEach(revoke);
    selected = [];
    clearVideoItem();
  });
  /** Real aggregate progress only; no per-file byte guessing and no pause. */
  const uploadQueue = createUploadManager({
    items: [],
    onCancel: () => {
      if (uploadController) uploadController.abort();
    },
    onRetry: () => submitPhotos(),
    onMove: (id, delta) => moveSelected(id, delta),
    onRemove: (id) => removeSelected(id),
    onClear: () => {
      if (uploading) return;
      clearSelection();
      uploadQueue.hide();
      paint();
    },
  });

  /* ---- photo mode ---- */
  const fileInput = el('input', { type: 'file', accept: 'image/*', class: 'sr-only', multiple: true, 'aria-label': t('create.chooseAria') });
  fileInput.addEventListener('change', () => {
    handleFiles(fileInput.files);
    fileInput.value = '';
  });

  const caption = el('textarea', { class: 'content-input', dir: 'auto', maxlength: '500', placeholder: t('create.captionPlaceholder') });
  const captionSuggest = hashtagSuggest(caption);
  let previewDisabled = false;
  const photoPreviewToggle = el('input', { type: 'checkbox', id: 'photo-preview-toggle' });
  const photoPreviewLabel = el('label', { class: 'hint preview-toggle', for: 'photo-preview-toggle' },
    photoPreviewToggle, el('span', { text: t('create.disablePreview') }));
  const photoShareBtn = el('button', { class: 'btn btn-primary lg', type: 'button', disabled: true }, icon('send', 'sm'), t('create.share'));
  const photoCancelBtn = el('button', { class: 'btn btn-ghost', type: 'button' }, t('action.cancel'));
  photoCancelBtn.addEventListener('click', () => {
    if (uploading) return;
    clearSelection();
    paint();
  });

  /* The upload queue's node is created once and re-appended across repaints. */

  const drop = el('div', {
    class: 'dropzone', role: 'button', tabindex: '0', 'aria-label': t('create.chooseAria'),
  },
    icon('image'),
    el('strong', { text: t('create.choose') }),
    el('small', { text: t('create.hint') }),
  );
  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
  ['dragenter', 'dragover'].forEach((type) =>
    drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((type) =>
    drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (event) => {
    handleFiles(event.dataTransfer?.files);
  });

  /* ---- note mode ---- */
  const noteInput = el('textarea', { class: 'note-input content-input', dir: 'auto', maxlength: '280', placeholder: t('create.notePlaceholder'), 'aria-label': t('create.notePlaceholder') });
  const noteSuggest = hashtagSuggest(noteInput);
  const notePreviewToggle = el('input', { type: 'checkbox', id: 'note-preview-toggle' });
  const notePreviewLabel = el('label', { class: 'hint preview-toggle', for: 'note-preview-toggle' },
    notePreviewToggle, el('span', { text: t('create.disablePreview') }));
  photoPreviewToggle.addEventListener('change', () => {
    previewDisabled = photoPreviewToggle.checked;
    notePreviewToggle.checked = previewDisabled;
  });
  notePreviewToggle.addEventListener('change', () => {
    previewDisabled = notePreviewToggle.checked;
    photoPreviewToggle.checked = previewDisabled;
  });
  const noteCount = el('span', { class: 'note-count' });
  const noteError = el('div');
  const noteShareBtn = el('button', { class: 'btn btn-primary lg', type: 'button', disabled: true }, icon('send', 'sm'), t('action.post'));
  let noteBusy = false;

  const syncNote = () => {
    const length = [...noteInput.value].length;
    noteCount.textContent = `${length}/280`;
    if (!noteBusy) noteShareBtn.disabled = !noteInput.value.trim() && !quotePost;
  };
  noteInput.addEventListener('input', syncNote);

  /* Kind switching is handled by the segmented nav created above. */

  /* ---- article mode ---- */
  const articleTitleInput = el('input', {
    class: 'content-input', type: 'text', dir: 'auto', maxlength: '120',
    placeholder: t('article.titlePlaceholder'),
  });
  const articleBodyInput = el('textarea', {
    class: 'content-input article-input', dir: 'auto', rows: '14',
    placeholder: t('article.bodyPlaceholder'),
  });
  const articleToolbarNode = articleToolbar(articleBodyInput);
  const articleError = el('div');
  const articleShareBtn = el('button', { class: 'btn btn-primary lg', type: 'button', disabled: true }, icon('send', 'sm'), t('article.publish'));
  let articleBusy = false;

  const syncArticle = () => {
    if (!articleBusy) articleShareBtn.disabled = !articleBodyInput.value.trim();
  };
  articleBodyInput.addEventListener('input', syncArticle);

  articleShareBtn.addEventListener('click', async () => {
    const body = articleBodyInput.value.trim();
    if (!body || articleBusy) {
      if (!body) articleError.replaceChildren(el('div', { class: 'form-error', text: t('article.emptyBody') }));
      return;
    }
    articleBusy = true;
    articleShareBtn.disabled = true;
    clear(articleShareBtn);
    articleShareBtn.append(el('span', { class: 'spinner sm' }), t('create.sharing'));
    try {
      const { post } = await api.createArticle(
        { title: articleTitleInput.value.trim(), body: articleBodyInput.value },
        metaPayload(),
      );
      toast(t('article.published'), 'success');
      articleTitleInput.value = '';
      articleBodyInput.value = '';
      syncArticle();
      if (!disposed) navigate(post ? `/p/${post.id}` : '/');
    } catch (error) {
      articleError.replaceChildren(el('div', { class: 'form-error', text: error.message }));
      clear(articleShareBtn);
      articleShareBtn.append(icon('send', 'sm'), t('article.publish'));
    } finally {
      articleBusy = false;
      syncArticle();
    }
  });

  /* ---- poll mode ---- */
  const pollComposer = buildPollComposer({
    submitLabel: t('create.postPoll'),
    onSubmit: async (poll) => {
      const { post } = await api.createPollPost(poll, metaPayload());
      toast(t('create.pollPosted'), 'success');
      if (!disposed) navigate(post ? `/p/${post.id}` : '/');
    },
  });

  /* ---- shared post extras: spoiler cover, story, collaborators ---- */
  const extras = {
    spoiler: false,
    spoilerLabel: '',
    spoilerLabelText: '',
    contextStory: '',
    contextPlace: '',
    contextMemoryAt: '',
    contextSongId: '',
    weather: '',
    collaborators: [],
    location: null,
  };
  let ownSong = null;
  let imageMusicComposer = null;
  let musicPostComposer = null;
  if (state.user) {
    api.profile(state.user.username)
      .then((data) => {
        ownSong = (data.songs && data.songs[0]) || null;
        imageMusicComposer?.refresh();
        musicPostComposer?.refresh();
      })
      .catch(() => { /* no profile song available */ });
  }

  function collaboratorsRow() {
    const chosen = el('div', { class: 'chip-row' });
    const paintChosen = () => {
      clear(chosen);
      if (!extras.collaborators.length) {
        chosen.appendChild(el('span', { class: 'muted', style: { fontSize: '.85rem' }, text: t('collab.noneChosen') }));
        return;
      }
      for (const username of extras.collaborators) {
        chosen.appendChild(el('button', {
          class: 'chip', type: 'button',
          onClick: () => { extras.collaborators = extras.collaborators.filter((u) => u !== username); paintChosen(); },
        }, `@${username}`, icon('close', 'sm')));
      }
    };
    paintChosen();
    const btn = el('button', { class: 'btn sm', type: 'button' }, icon('userPlus', 'sm'), t('collab.inviteBtn'));
    btn.addEventListener('click', () => {
      openMultiUserPicker(extras.collaborators.map((u) => ({ username: u })), (names) => {
        extras.collaborators = names;
        paintChosen();
      });
    });
    return el('div', { class: 'field' },
      el('label', { text: t('collab.section') }),
      el('p', { class: 'hint', text: t('collab.inviteHint') }),
      el('div', { class: 'row wrap', style: { gap: '.4rem' } }, btn, chosen),
    );
  }

  function extrasPanel() {
    // Spoiler cover.
    const spoilerCheck = el('input', { type: 'checkbox', class: 'switch-input' });
    spoilerCheck.checked = extras.spoiler;
    spoilerCheck.addEventListener('change', () => { extras.spoiler = spoilerCheck.checked; });

    const labelSelect = el('select');
    for (const [value, key] of [
      ['', 'spoiler.labelNone'], ['spoiler', 'spoiler.labelSpoiler'],
      ['sensitive', 'spoiler.labelSensitive'], ['contains', 'spoiler.labelContains'],
      ['custom', 'spoiler.labelCustom'],
    ]) {
      const option = el('option', { value, text: t(key) });
      if (extras.spoilerLabel === value) option.selected = true;
      labelSelect.appendChild(option);
    }
    const customInput = el('input', { type: 'text', maxlength: '40', placeholder: t('spoiler.customPlaceholder') });
    customInput.value = extras.spoilerLabelText;
    customInput.addEventListener('input', () => { extras.spoilerLabelText = customInput.value; });
    const customRow = el('div', { class: 'field', style: { display: extras.spoilerLabel === 'custom' ? '' : 'none' } },
      el('label', { text: t('spoiler.labelCustom') }), customInput);
    labelSelect.addEventListener('change', () => {
      extras.spoilerLabel = labelSelect.value;
      customRow.style.display = labelSelect.value === 'custom' ? '' : 'none';
    });

    // Story behind this post.
    const story = el('textarea', { class: 'content-input', dir: 'auto', maxlength: '1000', placeholder: t('context.storyPlaceholder') });
    story.value = extras.contextStory;
    story.addEventListener('input', () => { extras.contextStory = story.value; });
    const place = el('input', { type: 'text', maxlength: '120', placeholder: t('context.placePlaceholder') });
    place.value = extras.contextPlace;
    place.addEventListener('input', () => { extras.contextPlace = place.value; });
    const memory = el('input', { type: 'date' });
    memory.value = extras.contextMemoryAt;
    memory.addEventListener('input', () => { extras.contextMemoryAt = memory.value; });
    const music = el('select');
    music.appendChild(el('option', { value: '', text: t('context.musicNone') }));
    if (ownSong) {
      const option = el('option', { value: String(ownSong.id), text: [ownSong.title, ownSong.artist].filter(Boolean).join(' — ') || t('context.music') });
      if (String(extras.contextSongId) === String(ownSong.id)) option.selected = true;
      music.appendChild(option);
    }
    music.addEventListener('change', () => { extras.contextSongId = music.value; });

    // Pixel Weather: an optional, presentation-only mood for this post.
    const weather = el('select', { class: 'weather-select' });
    for (const mood of weatherSelectOptions()) {
      const option = el('option', { value: mood, text: weatherLabel(mood) });
      if (extras.weather === mood) option.selected = true;
      weather.appendChild(option);
    }
    weather.addEventListener('change', () => { extras.weather = weather.value; });

    return el('div', { class: 'post-extras' },
      el('details', { class: 'extras-disclosure' },
        el('summary', {}, icon('eyeOff', 'sm'), ' ', t('spoiler.toggle')),
        el('label', { class: 'switch-row' },
          el('span', { class: 'switch-copy' },
            el('span', { class: 'switch-title', text: t('spoiler.toggle') }),
            el('span', { class: 'hint', text: t('spoiler.toggleHint') }),
          ),
          el('span', { class: 'switch' }, spoilerCheck, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
        ),
        el('div', { class: 'form-grid' },
          el('div', { class: 'field' }, el('label', { text: t('spoiler.labelTitle') }), labelSelect),
          customRow,
        ),
      ),
      el('details', { class: 'extras-disclosure' },
        el('summary', {}, icon('sparkle', 'sm'), ' ', t('context.title')),
        el('div', { class: 'field' }, el('label', { text: t('context.story') }), story),
        el('div', { class: 'form-grid' },
          el('div', { class: 'field' }, el('label', { text: t('context.place') }), place),
          el('div', { class: 'field' }, el('label', { text: t('context.memory') }), memory),
          el('div', { class: 'field' }, el('label', { text: t('context.music') }), music),
          el('div', { class: 'field' }, el('label', { text: t('weather.label') }), weather),
        ),
      ),
      collaboratorsRow(),
      el('details', { class: 'extras-disclosure location-disclosure' },
        el('summary', {}, icon('pin', 'sm'), ' ', t('location.toggle')),
        locationField(extras.location, (value) => { extras.location = value; }).node,
      ),
    );
  }

  /** Quote preview shown at the top of every composer mode. */
  function quotePanel() {
    if (!quoteLoading && !quotePost && !quoteUnavailable) return null;
    const wrap = el('div', { class: 'composer-quote' });
    if (quoteLoading) {
      wrap.appendChild(el('div', { class: 'composer-quote-loading' },
        el('span', { class: 'spinner sm' }), ' ', t('quote.loading')));
      return wrap;
    }
    const head = el('div', { class: 'composer-quote-head' },
      icon('quote', 'sm'),
      quoteUnavailable ? el('strong', { text: t('quote.composerUnavailableTitle') }) : null,
      el('span', { class: 'spacer' }),
      el('button', {
        class: 'btn sm btn-ghost', type: 'button',
        onClick: () => {
          quotePost = null;
          quoteUnavailable = false;
          quoteLoading = false;
          paint();
        },
      }, icon('close', 'sm'), t('quote.remove')),
    );
    wrap.appendChild(head);
    if (quoteUnavailable) {
      wrap.appendChild(el('p', { class: 'hint', text: t('quote.composerUnavailable') }));
    } else if (quotePost) {
      const card = quoteCard(quoteSnapshotFromPost(quotePost));
      if (card) wrap.appendChild(card);
    }
    return wrap;
  }

  /** The shared metadata fields sent with every kind of post. */
  function metaPayload() {
    const payload = {
      spoiler: extras.spoiler,
      spoilerLabel: extras.spoilerLabel,
      spoilerLabelText: extras.spoilerLabelText,
      contextStory: extras.contextStory,
      contextPlace: extras.contextPlace,
      contextMemoryAt: extras.contextMemoryAt,
      contextSongId: extras.contextSongId,
      weather: extras.weather,
      collaborators: extras.collaborators,
      location: extras.location,
    };
    if (quotePost) payload.quotedPostId = quotePost.id;
    return payload;
  }

  /* ---- creator video mode ---- */
  const MAX_POST_VIDEO_BYTES = 15 * 1024 * 1024;
  /** @type {null | {file: File, url: string, posterUrl: string|null, posterBlob: Blob|null, posterPreviewUrl: string, picker: any, name: string, size: number, duration: number, width: number|null, height: number|null}} */
  let videoItem = null;
  let videoLoading = false;
  let videoBusy = false;
  let videoError = '';

  const videoInput = el('input', {
    type: 'file', accept: 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.qt', class: 'sr-only',
    'aria-label': t('video.chooseAria'),
  });
  const videoCaption = el('textarea', {
    class: 'content-input', dir: 'auto', maxlength: '500',
    placeholder: t('video.captionPlaceholder'), 'aria-label': t('video.caption'),
  });
  const videoCaptionSuggest = hashtagSuggest(videoCaption);
  const videoErrorBox = el('div');
  const videoShareBtn = el('button', { class: 'btn btn-primary lg', type: 'button' }, icon('send', 'sm'), t('video.publish'));
  const videoCancelBtn = el('button', { class: 'btn btn-ghost', type: 'button' }, t('action.cancel'));

  const videoDrop = el('div', {
    class: 'dropzone video-dropzone', role: 'button', tabindex: '0', 'aria-label': t('video.chooseAria'),
  },
    icon('video'),
    el('strong', { text: t('video.choose') }),
    el('small', { text: t('video.chooseHint') }),
  );
  const openVideoPicker = () => { if (!videoBusy && !videoLoading) videoInput.click(); };
  videoDrop.addEventListener('click', openVideoPicker);
  videoDrop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openVideoPicker(); }
  });
  ['dragenter', 'dragover'].forEach((type) =>
    videoDrop.addEventListener(type, (event) => { event.preventDefault(); videoDrop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((type) =>
    videoDrop.addEventListener(type, (event) => { event.preventDefault(); videoDrop.classList.remove('drag'); }));
  videoDrop.addEventListener('drop', (event) => {
    const file = event.dataTransfer?.files && event.dataTransfer.files[0];
    if (file) handleVideoFile(file);
  });
  videoInput.addEventListener('change', () => {
    const file = videoInput.files && videoInput.files[0];
    videoInput.value = '';
    if (file) handleVideoFile(file);
  });

  function clearVideoItem() {
    if (!videoItem) return;
    if (videoItem.picker) {
      try { videoItem.picker.destroy(); } catch { /* ignore */ }
    }
    try { URL.revokeObjectURL(videoItem.url); } catch { /* ignore */ }
    if (videoItem.posterUrl) {
      try { URL.revokeObjectURL(videoItem.posterUrl); } catch { /* ignore */ }
    }
    videoItem = null;
  }

  /** Reflect the picker's chosen thumbnail in the file row and video preview. */
  function paintVideoPoster(previewUrl) {
    if (!videoItem) return;
    videoItem.posterPreviewUrl = previewUrl || '';
    const thumb = stage.querySelector('.video-poster-thumb');
    if (thumb) {
      if (videoItem.posterPreviewUrl) thumb.src = videoItem.posterPreviewUrl;
      else thumb.removeAttribute('src');
    }
    const previewEl = stage.querySelector('.video-preview-el');
    if (previewEl) {
      if (videoItem.posterPreviewUrl) previewEl.poster = videoItem.posterPreviewUrl;
      else previewEl.removeAttribute('poster');
    }
  }

  /** Read duration/dimensions and grab one poster frame, entirely in the browser. */
  function probeVideoFile(url) {
    return new Promise((resolve, reject) => {
      const probe = document.createElement('video');
      probe.preload = 'auto';
      probe.muted = true;
      probe.playsInline = true;
      probe.setAttribute('playsinline', '');
      probe.setAttribute('webkit-playsinline', '');
      probe.src = url;
      let settled = false;
      let captureTimer = null;
      let capture = null;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (captureTimer) clearTimeout(captureTimer);
        try { probe.removeAttribute('src'); probe.load(); } catch { /* ignore */ }
        fn(value);
      };
      const fail = () => finish(reject, new Error('decode'));
      const timer = setTimeout(fail, 25000);
      probe.addEventListener('error', fail, { once: true });
      probe.addEventListener('loadedmetadata', () => {
        const duration = Number(probe.duration);
        if (!Number.isFinite(duration) || duration <= 0 || duration > 86400) { fail(); return; }
        const width = Number(probe.videoWidth) || null;
        const height = Number(probe.videoHeight) || null;
        capture = () => {
          try {
            const baseW = width || 1280;
            const baseH = height || 720;
            const scale = Math.min(1, 1280 / Math.max(baseW, baseH));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(2, Math.round(baseW * scale));
            canvas.height = Math.max(2, Math.round(baseH * scale));
            const ctx = canvas.getContext('2d');
            ctx.drawImage(probe, 0, 0, canvas.width, canvas.height);
            canvas.toBlob((blob) => {
              if (!blob) { fail(); return; }
              finish(resolve, { duration, width, height, posterBlob: blob, posterWidth: canvas.width, posterHeight: canvas.height });
            }, 'image/jpeg', 0.86);
          } catch {
            fail();
          }
        };
        const target = Math.min(Math.max(duration * 0.1, 0.05), Math.max(0, duration - 0.02), 1.5);
        probe.addEventListener('seeked', capture, { once: true });
        // Some browsers never fire seeked for a tiny/zero target; capture anyway.
        captureTimer = setTimeout(() => { if (capture && !settled) capture(); }, 1200);
        try { probe.currentTime = target; } catch { capture(); }
      }, { once: true });
    });
  }

  async function handleVideoFile(file) {
    if (!file || videoLoading || videoBusy) return;
    videoError = '';
    clearVideoItem();
    const name = String(file.name || 'video');
    const ext = name.toLowerCase().includes('.') ? name.toLowerCase().split('.').pop() : '';
    const type = String(file.type || '').toLowerCase();
    if (!file.size) {
      videoError = t('video.errEmpty');
      paint();
      return;
    }
    if (file.size > MAX_POST_VIDEO_BYTES) {
      videoError = t('video.errTooLarge');
      paint();
      return;
    }
    const mp4 = ext === 'mp4' || type === 'video/mp4';
    const webm = ext === 'webm' || type === 'video/webm';
    const mov = ext === 'mov' || ext === 'qt' || type === 'video/quicktime';
    if (!mp4 && !webm && !mov) {
      videoError = t('video.errType');
      paint();
      return;
    }
    // HEVC (.mov/.mp4) can't play in most browsers; tell the creator clearly
    // before the browser probe fails. The server verifies the bytes as well.
    if (await fileLooksLikeHevc(file)) {
      videoError = t('video.errHevc');
      paint();
      return;
    }
    videoLoading = true;
    paint();
    const url = URL.createObjectURL(file);
    try {
      const info = await probeVideoFile(url);
      if (disposed) {
        URL.revokeObjectURL(url);
        if (info.posterBlob) { /* released with the blob */ }
        return;
      }
      let pendingPreview = '';
      const picker = buildVideoThumbnailPicker({
        videoUrl: url,
        autoPoster: {
          blob: info.posterBlob, filename: 'poster.jpg',
          width: info.posterWidth, height: info.posterHeight,
        },
        duration: info.duration,
        width: info.width || 0,
        height: info.height || 0,
        initialMode: 'auto',
        onPreview: (previewUrl) => {
          pendingPreview = previewUrl || '';
          if (videoItem && videoItem.picker === picker) paintVideoPoster(pendingPreview);
        },
      });
      videoItem = {
        file, url, name, size: file.size,
        duration: info.duration, width: info.width, height: info.height,
        posterBlob: info.posterBlob,
        posterUrl: null,
        posterPreviewUrl: pendingPreview,
        picker,
      };
    } catch {
      URL.revokeObjectURL(url);
      videoError = t('video.errDecode');
    } finally {
      videoLoading = false;
      if (!disposed) paint();
    }
  }

  function buildVideoForm() {
    const form = new FormData();
    const lower = videoItem.name.toLowerCase();
    const isWebm = videoItem.file.type === 'video/webm' || lower.endsWith('.webm');
    const isMov = videoItem.file.type === 'video/quicktime' || lower.endsWith('.mov') || lower.endsWith('.qt');
    form.append('video', videoItem.file, isWebm ? 'video.webm' : isMov ? 'video.mov' : 'video.mp4');
    const selection = videoItem.picker ? videoItem.picker.getSelection() : null;
    if (selection && selection.status === 'ready' && selection.blob) {
      form.append('image', selection.blob, selection.filename || 'poster.jpg');
      if (selection.width) form.append('width', String(selection.width));
      if (selection.height) form.append('height', String(selection.height));
    } else if (videoItem.posterBlob) {
      form.append('image', videoItem.posterBlob, 'poster.jpg');
    }
    form.append('caption', videoCaption.value);
    form.append('previewDisabled', String(previewDisabled));
    form.append('videoDuration', String(videoItem.duration));
    if (videoItem.width) form.append('videoWidth', String(videoItem.width));
    if (videoItem.height) form.append('videoHeight', String(videoItem.height));
    const meta = metaPayload();
    form.append('spoiler', String(meta.spoiler));
    form.append('spoilerLabel', meta.spoilerLabel);
    form.append('spoilerLabelText', meta.spoilerLabelText);
    form.append('contextStory', meta.contextStory);
    form.append('contextPlace', meta.contextPlace);
    form.append('contextMemoryAt', meta.contextMemoryAt);
    form.append('contextSongId', meta.contextSongId);
    form.append('weather', meta.weather);
    form.append('collaborators', JSON.stringify(meta.collaborators));
    if (meta.location) form.append('location', JSON.stringify(meta.location));
    if (quotePost) form.append('quotedPostId', String(quotePost.id));
    return form;
  }

  async function submitVideo() {
    if (videoBusy || videoLoading) return;
    if (!videoItem) {
      videoErrorBox.replaceChildren(el('div', { class: 'form-error', text: t('video.needFile') }));
      return;
    }
    const selection = videoItem.picker ? videoItem.picker.getSelection() : null;
    if (selection && selection.status === 'pending') {
      videoErrorBox.replaceChildren(el('div', { class: 'form-error', text: selection.message || t('video.thumbNeedImage') }));
      return;
    }
    if (selection && selection.status === 'ready' && !selection.blob) {
      videoErrorBox.replaceChildren(el('div', { class: 'form-error', text: t('video.thumbFailed') }));
      return;
    }
    if (!videoItem.posterBlob && !(selection && selection.blob)) {
      videoErrorBox.replaceChildren(el('div', { class: 'form-error', text: t('video.errDecode') }));
      return;
    }
    videoBusy = true;
    videoErrorBox.replaceChildren();
    videoShareBtn.disabled = true;
    videoCancelBtn.disabled = true;
    clear(videoShareBtn);
    videoShareBtn.append(el('span', { class: 'spinner sm' }), t('create.sharing'));
    uploadController = new AbortController();
    try {
      const { post } = await api.createPostWithProgress(buildVideoForm(), (ratio) => {
        const percent = formatNumber(Math.min(100, Math.round((ratio || 0) * 100)));
        clear(videoShareBtn);
        videoShareBtn.append(el('span', { class: 'spinner sm' }), t('video.uploading', { percent }));
      }, { signal: uploadController.signal });
      toast(t('video.posted'), 'success');
      videoCaption.value = '';
      clearVideoItem();
      videoBusy = false;
      if (!disposed) navigate(post ? `/p/${post.id}` : '/');
    } catch (error) {
      videoBusy = false;
      videoErrorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
      clear(videoShareBtn);
      videoShareBtn.append(icon('send', 'sm'), t('video.publish'));
      videoShareBtn.disabled = false;
      videoCancelBtn.disabled = false;
    } finally {
      uploadController = null;
    }
  }

  videoShareBtn.addEventListener('click', submitVideo);
  videoCancelBtn.addEventListener('click', () => {
    if (videoBusy) return;
    clearVideoItem();
    videoError = '';
    videoErrorBox.replaceChildren();
    paint();
  });

  function paintVideo() {
    const qp = quotePanel();
    if (qp) stage.appendChild(qp);
    if (videoLoading) {
      stage.appendChild(el('div', { class: 'video-probe' },
        el('span', { class: 'spinner sm' }), el('span', { text: t('video.reading') })));
      return;
    }
    if (!videoItem) {
      stage.append(videoDrop, videoInput);
      if (videoError) stage.appendChild(el('div', { class: 'form-error', role: 'alert', text: videoError }));
      stage.appendChild(el('p', { class: 'hint mt', text: t('video.hint') }));
      return;
    }
    const changeBtn = el('button', { class: 'btn sm btn-ghost', type: 'button', disabled: videoBusy }, icon('retry', 'sm'), t('video.change'));
    changeBtn.addEventListener('click', () => {
      clearVideoItem();
      videoError = '';
      paint();
      setTimeout(() => videoInput.click(), 0);
    });
    const preview = el('div', { class: 'video-preview' },
      el('video', {
        class: 'video-preview-el',
        src: videoItem.url,
        poster: videoItem.posterPreviewUrl || undefined,
        controls: true,
        playsInline: true,
        preload: 'metadata',
      }),
    );
    stage.append(
      el('div', { class: 'video-file-row' },
        el('img', { class: 'video-poster-thumb', src: videoItem.posterPreviewUrl || undefined, alt: '' }),
        el('div', { class: 'video-file-copy' },
          el('strong', { class: 'video-file-name', text: videoItem.name }),
          el('span', { class: 'hint', text: `${formatVideoClock(videoItem.duration)} · ${formatBytes(videoItem.size)}` }),
        ),
        changeBtn,
      ),
      preview,
      videoInput,
      el('div', { class: 'field mt video-thumb-field' },
        el('label', { text: t('edit.thumbnail') }),
        videoItem.picker ? videoItem.picker.node : null,
      ),
      el('div', { class: 'field mt' },
        el('label', { text: t('video.caption') }),
        videoCaption,
        videoCaptionSuggest,
        photoPreviewLabel,
      ),
      extrasPanel(),
      videoErrorBox,
      el('div', { class: 'row wrap' }, videoShareBtn, videoCancelBtn),
    );
  }

  /* ---- rendering ---- */
  function paint() {
    modeNav.set(mode);
    clear(stage);
    if (mode === 'note') paintNote();
    else if (mode === 'music') paintMusic();
    else if (mode === 'article') paintArticle();
    else if (mode === 'poll') paintPoll();
    else if (mode === 'video' && state.user?.isCreator) paintVideo();
    else paintPhoto();
  }

  function revoke(item) {
    if (item && item.url) URL.revokeObjectURL(item.url);
  }

  function clearSelection() {
    selected.forEach(revoke);
    selected = [];
    coverKey = null;
  }

  function paintPhoto() {
    const qp = quotePanel();
    if (!selected.length) {
      uploadQueue.hide();
      photoShareBtn.disabled = true;
      if (qp) stage.appendChild(qp);
      stage.append(
        drop,
        fileInput,
        el('p', { class: 'hint mt', text: t('create.carouselHint') }),
      );
      return;
    }

    if (!selected.some((item) => item.key === coverKey)) coverKey = selected[0].key;
    const coverIndex = selected.findIndex((item) => item.key === coverKey);

    if (!uploading) syncQueue();

    const editor = el('div', { class: 'media-editor' });
    selected.forEach((item, index) => editor.appendChild(mediaThumb(item, index)));
    if (selected.length < MAX_CAROUSEL_IMAGES) {
      editor.appendChild(el('button', {
        class: 'media-add', type: 'button', 'aria-label': t('create.addMore'),
        onClick: () => { if (!uploading) fileInput.click(); },
      }, icon('imagePlus'), t('create.addMore')));
    }

    const summary = el('span', {
      class: 'media-summary',
      text: t(selected.length === 1 ? 'create.photosSelectedOne' : 'create.photosSelected', {
        count: formatNumber(selected.length),
      }),
    });

    clear(photoShareBtn);
    photoShareBtn.append(icon('send', 'sm'), selected.length > 1 ? t('create.carouselLabel') : t('create.share'));
    photoShareBtn.disabled = uploading;
    photoCancelBtn.disabled = uploading;

    if (qp) stage.appendChild(qp);
    stage.append(
      el('div', { class: 'media-toolbar' },
        summary,
        el('span', { class: 'hint', text: t('create.maxPhotos', { count: formatNumber(MAX_CAROUSEL_IMAGES) }) }),
      ),
      editor,
      finalPreview(coverIndex),
      fileInput,
      el('div', { class: 'field mt' },
        el('label', { text: t('create.caption') }),
        caption,
        captionSuggest,
        photoPreviewLabel,
      ),
      extrasPanel(),
      el('div', { class: 'field mt' }, ensureImageComposer().node),
      errorBox,
      uploadQueue.node,
      el('div', { class: 'row wrap' }, photoShareBtn, photoCancelBtn),
    );
    if (!uploading) setTimeout(() => caption.focus(), 0);
  }

  /** The final-post preview: the chosen cover first, then the slide order. */
  function finalPreview(coverIndex) {
    const cover = selected[coverIndex] || selected[0];
    const big = el('div', { class: 'post-preview-cover' });
    big.appendChild(applyCrop(el('img', { src: cover.url, alt: '' }), cover.crop));
    const strip = el('div', { class: 'post-preview-strip' });
    selected.forEach((item, index) => {
      const thumb = el('span', { class: 'post-preview-thumb' });
      thumb.appendChild(applyCrop(el('img', { src: item.url, alt: '' }), item.crop));
      if (index === coverIndex) thumb.classList.add('is-cover');
      strip.appendChild(thumb);
    });
    return el('div', { class: 'post-preview' },
      el('div', { class: 'post-preview-head' },
        el('strong', { text: t('create.previewTitle') }),
        el('span', { class: 'hint', text: t('create.previewHint') }),
      ),
      el('div', { class: 'post-preview-body' }, big, strip),
    );
  }

  function mediaThumb(item, index) {
    // The square photo frame holds the crop, slide number and badges; the six
    // tools sit in their own grid below it so they never cover the photo or get
    // clipped when a phone shows two cards per row.
    const frame = el('div', { class: 'media-thumb-frame' },
      applyCrop(el('img', { src: item.url, alt: t('create.previewAlt'), draggable: 'false' }), item.crop),
      el('span', { class: 'media-order', text: formatNumber(index + 1) }),
    );
    if (item.key === coverKey) {
      frame.appendChild(el('span', { class: 'media-cover-flag' }, icon('star', 'sm'), t('create.coverBadge')));
    }
    if (item.spoiler) {
      frame.appendChild(el('span', { class: 'media-spoiler-flag' }, icon('lock', 'sm'), t('spoiler.marked')));
    }
    const thumb = el('div', {
      class: `media-thumb${item.key === coverKey ? ' is-cover' : ''}`,
      draggable: 'true', dataset: { index: String(index) },
      'aria-label': t('carousel.slide', { current: formatNumber(index + 1), total: formatNumber(selected.length) }),
    }, frame);

    const tools = el('div', { class: 'media-tools' },
      el('button', {
        class: 'media-tool', type: 'button', disabled: index === 0,
        'aria-label': t('create.moveLeft'), title: t('create.moveLeft'),
        onClick: () => move(index, -1),
      }, icon('moveLeft', 'sm')),
      el('button', {
        class: 'media-tool', type: 'button', disabled: index === selected.length - 1,
        'aria-label': t('create.moveRight'), title: t('create.moveRight'),
        onClick: () => move(index, 1),
      }, icon('moveRight', 'sm')),
      el('button', {
        class: 'media-tool', type: 'button',
        'aria-label': t('crop.edit'), title: t('crop.edit'),
        onClick: () => editCrop(index),
      }, icon('crop', 'sm')),
      el('button', {
        class: `media-tool${item.spoiler ? ' active' : ''}`, type: 'button',
        'aria-label': item.spoiler ? t('spoiler.unmarkSlide') : t('spoiler.markSlide'),
        title: item.spoiler ? t('spoiler.unmarkSlide') : t('spoiler.markSlide'),
        onClick: () => { item.spoiler = !item.spoiler; paint(); },
      }, icon(item.spoiler ? 'lock' : 'unlock', 'sm')),
      el('button', {
        class: 'media-tool', type: 'button', disabled: item.key === coverKey,
        'aria-label': t('create.setCover'), title: t('create.setCover'),
        onClick: () => { coverKey = item.key; paint(); },
      }, icon('star', 'sm')),
      el('button', {
        class: 'media-tool danger', type: 'button',
        'aria-label': t('create.removePhoto'), title: t('create.removePhoto'),
        onClick: () => removeAt(index),
      }, icon('trash', 'sm')),
    );
    thumb.appendChild(tools);

    thumb.addEventListener('dragstart', (event) => {
      if (uploading) { event.preventDefault(); return; }
      dragIndex = index;
      thumb.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        // Firefox needs data set before a drag can start.
        event.dataTransfer.setData('text/plain', String(index));
      }
    });
    thumb.addEventListener('dragend', () => {
      dragIndex = null;
      thumb.classList.remove('dragging');
    });
    thumb.addEventListener('dragover', (event) => {
      event.preventDefault();
      if (dragIndex !== null && dragIndex !== index) thumb.classList.add('drop-target');
    });
    thumb.addEventListener('dragleave', () => thumb.classList.remove('drop-target'));
    thumb.addEventListener('drop', (event) => {
      event.preventDefault();
      thumb.classList.remove('drop-target');
      const raw = event.dataTransfer?.getData('text/plain');
      const from = dragIndex !== null ? dragIndex : Number(raw);
      if (Number.isInteger(from)) reorder(from, index);
      dragIndex = null;
    });
    return thumb;
  }

  async function editCrop(index) {
    if (uploading) return;
    const item = selected[index];
    if (!item) return;
    const crop = await openCropEditor({ src: item.url, crop: item.crop, title: t('create.cropTitle') });
    if (crop) {
      item.crop = crop;
      paint();
    }
  }

  function move(index, delta) {
    reorder(index, index + delta);
  }

  function reorder(from, to) {
    if (uploading) return;
    if (!Number.isInteger(from) || !Number.isInteger(to)) return;
    if (from < 0 || from >= selected.length || to < 0 || to >= selected.length || from === to) return;
    const [item] = selected.splice(from, 1);
    selected.splice(to, 0, item);
    paint();
  }

  function removeAt(index) {
    if (uploading) return;
    const [item] = selected.splice(index, 1);
    revoke(item);
    if (!selected.length) {
      caption.value = '';
      errorBox.replaceChildren();
    }
    paint();
  }

  /* ---- photo handling ---- */
  async function handleFiles(fileList) {
    if (!fileList || !fileList.length || uploading) return;
    const incoming = Array.from(fileList);
    let added = 0;
    let skippedForLimit = false;
    const addedItems = [];

    for (const file of incoming) {
      if (selected.length >= MAX_CAROUSEL_IMAGES) { skippedForLimit = true; break; }
      if (!file.type.startsWith('image/')) {
        toast(t('create.notImage'), 'error');
        continue;
      }
      if (file.size > 25 * 1024 * 1024) {
        toast(t('create.tooLarge'), 'error');
        continue;
      }
      const key = `${file.name}:${file.size}:${file.lastModified}`;
      if (selected.some((item) => item.key === key)) {
        toast(t('create.duplicate'), 'error');
        continue;
      }
      try {
        const optimized = await optimizeImage(file);
        if (disposed) return;
        if (optimized.blob.size > MAX_UPLOAD_BYTES) {
          toast(t('create.tooLarge'), 'error');
          continue;
        }
        const hash = await fingerprint(optimized.blob, key);
        if (disposed) return;
        if (selected.some((item) => item.hash === hash)) {
          toast(t('create.duplicate'), 'error');
          continue;
        }
        // Offer to reuse a copy this account already stored: identical bytes,
        // no second upload. Declining (or no match) falls through to a normal
        // upload, so this can only ever save space, never block a post.
        let reuseKey = '';
        if (/^[0-9a-f]{64}$/.test(hash)) {
          const decision = await resolveDuplicate(hash);
          if (disposed) return;
          if (decision.action === 'cancel') continue;
          if (decision.action === 'reuse' && decision.key) reuseKey = decision.key;
        }
        selected.push({
          ...optimized,
          name: file.name,
          size: optimized.blob.size,
          originalSize: file.size,
          compressed: optimized.blob.size < file.size,
          hash,
          reuseKey,
          key,
          url: URL.createObjectURL(optimized.blob),
          crop: null,
          spoiler: false,
        });
        addedItems.push(selected[selected.length - 1]);
        added += 1;
      } catch (error) {
        toast(error.message, 'error');
      }
    }

    if (skippedForLimit) {
      toast(t('create.tooManyPhotos', { count: formatNumber(MAX_CAROUSEL_IMAGES) }), 'error');
    }
    if (added && !disposed) {
      errorBox.replaceChildren();
      paint();
      // The crop editor opens before anything is uploaded, so the square
      // preview the visitor will see is decided up front. Additional photos
      // can be adjusted from their thumbnail.
      const first = addedItems[0];
      if (first) {
        const crop = await openCropEditor({ src: first.url, crop: first.crop, title: t('create.cropTitle') });
        if (crop) {
          first.crop = crop;
          paint();
        }
      }
    }
  }

  function queueItemFor(item) {
    return {
      id: item.key,
      name: item.name,
      size: item.size,
      kind: 'image',
      destinationKey: 'upload.destinationPost',
      note: item.reuseKey
        ? t('dup.useExisting')
        : item.compressed && item.originalSize
          ? t('upload.compressedFrom', { from: formatBytes(item.originalSize), to: formatBytes(item.size) })
          : t('upload.originalSize', { size: formatBytes(item.size) }),
    };
  }

  function syncQueue() {
    uploadQueue.setItems(selected.map(queueItemFor));
    if (selected.length) uploadQueue.show();
    else uploadQueue.hide();
  }

  function moveSelected(id, delta) {
    if (uploading) return;
    const from = selected.findIndex((item) => item.key === id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= selected.length) return;
    const [moved] = selected.splice(from, 1);
    selected.splice(to, 0, moved);
    paint();
  }

  function removeSelected(id) {
    if (uploading) return;
    const index = selected.findIndex((item) => item.key === id);
    if (index < 0) return;
    revoke(selected[index]);
    selected.splice(index, 1);
    if (coverKey === id) coverKey = null;
    paint();
  }

  function buildPhotoForm() {
    const form = new FormData();
    const reuse = selected.map((item) => item.reuseKey || '');
    const anyReuse = reuse.some(Boolean);
    const toUpload = selected.filter((item) => !item.reuseKey);
    if (selected.length === 1 && !selected[0].reuseKey) {
      form.append('image', selected[0].blob, uploadName(selected[0]));
    } else {
      for (const item of toUpload) form.append('images', item.blob, uploadName(item));
    }
    // One fingerprint per slide, so the server can recognise this exact file
    // next time; and, when a slide reuses an existing copy, the manifest the
    // server reads to point at it instead of a fresh upload.
    if (anyReuse) form.append('reuseMedia', JSON.stringify(reuse));
    form.append('fingerprints', JSON.stringify(selected.map((item) => item.hash || '')));
    form.append('caption', caption.value);
    form.append('previewDisabled', String(previewDisabled));
    form.append('dims', JSON.stringify(selected.map((item) => ({
      width: item.width || null,
      height: item.height || null,
    }))));
    form.append('crops', JSON.stringify(selected.map((item) => cropPayload(item.crop))));
    const coverIndex = Math.max(0, selected.findIndex((item) => item.key === coverKey));
    if (coverIndex > 0) form.append('coverIndex', String(coverIndex));
    const meta = metaPayload();
    form.append('spoiler', String(meta.spoiler));
    form.append('spoilerLabel', meta.spoilerLabel);
    form.append('spoilerLabelText', meta.spoilerLabelText);
    form.append('mediaSpoilers', JSON.stringify(selected.map((item) => !!item.spoiler)));
    form.append('contextStory', meta.contextStory);
    form.append('contextPlace', meta.contextPlace);
    form.append('contextMemoryAt', meta.contextMemoryAt);
    form.append('contextSongId', meta.contextSongId);
    form.append('weather', meta.weather);
    form.append('collaborators', JSON.stringify(meta.collaborators));
    if (meta.location) form.append('location', JSON.stringify(meta.location));
    if (quotePost) form.append('quotedPostId', String(quotePost.id));
    if (imageMusicComposer) imageMusicComposer.appendTo(form);
    return form;
  }

  async function submitPhotos() {
    if (!selected.length || uploading) return;
    uploading = true;
    errorBox.replaceChildren();
    uploadQueue.setItems(selected.map(queueItemFor));
    uploadQueue.show();
    uploadQueue.start();
    clear(photoShareBtn);
    photoShareBtn.append(el('span', { class: 'spinner sm' }), t('create.sharing'));
    photoShareBtn.disabled = true;
    photoCancelBtn.disabled = true;

    uploadController = new AbortController();
    try {
      // A large attached clip is compressed with the shared engine first; the
      // original file is never modified, only the bytes sent for this post.
      if (imageMusicComposer && imageMusicComposer.hasTrack()) {
        await imageMusicComposer.prepare(({ ratio }) => {
          clear(photoShareBtn);
          photoShareBtn.append(el('span', { class: 'spinner sm' }),
            t('songs.compressing', { percent: formatNumber(Math.round((ratio || 0) * 100)) }));
        });
        clear(photoShareBtn);
        photoShareBtn.append(el('span', { class: 'spinner sm' }), t('create.sharing'));
      }
      await api.createPostWithProgress(buildPhotoForm(), (ratio) => uploadQueue.progress(ratio), {
        signal: uploadController.signal,
      });
      uploadQueue.done();
      toast(t(selected.length > 1 ? 'create.carouselPosted' : 'create.posted'), 'success');
      clearSelection();
      if (!disposed) navigate('/');
    } catch (error) {
      uploading = false;
      clear(photoShareBtn);
      photoShareBtn.append(icon('send', 'sm'), t(selected.length > 1 ? 'create.carouselLabel' : 'create.share'));
      photoShareBtn.disabled = false;
      photoCancelBtn.disabled = false;
      if (error && error.name === 'AbortError') {
        uploadQueue.cancelled();
      } else {
        uploadQueue.fail(error.message);
        errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
      }
    } finally {
      uploadController = null;
    }
  }

  photoShareBtn.addEventListener('click', submitPhotos);

  /* ---- image-post music (optional clip) + standalone music mode ---- */
  function ensureImageComposer() {
    if (!imageMusicComposer) imageMusicComposer = buildMusicComposer({ ownSong: () => ownSong, standalone: false });
    return imageMusicComposer;
  }
  function ensureMusicComposer() {
    if (!musicPostComposer) musicPostComposer = buildMusicComposer({ ownSong: () => ownSong, standalone: true });
    return musicPostComposer;
  }

  const musicCaption = el('textarea', { class: 'content-input', dir: 'auto', maxlength: '500', placeholder: t('music.captionPlaceholder'), 'aria-label': t('music.captionPlaceholder') });
  const musicCaptionSuggest = hashtagSuggest(musicCaption);
  const musicError = el('div');
  const musicShareBtn = el('button', { class: 'btn btn-primary lg', type: 'button' }, icon('send', 'sm'), t('music.publish'));
  let musicBusy = false;

  function musicMetaForm() {
    const meta = metaPayload();
    const form = new FormData();
    form.append('caption', musicCaption.value);
    form.append('previewDisabled', String(previewDisabled));
    form.append('spoiler', String(meta.spoiler));
    form.append('spoilerLabel', meta.spoilerLabel);
    form.append('spoilerLabelText', meta.spoilerLabelText);
    form.append('contextStory', meta.contextStory);
    form.append('contextPlace', meta.contextPlace);
    form.append('contextMemoryAt', meta.contextMemoryAt);
    form.append('contextSongId', meta.contextSongId);
    form.append('weather', meta.weather);
    form.append('collaborators', JSON.stringify(meta.collaborators));
    if (meta.location) form.append('location', JSON.stringify(meta.location));
    if (quotePost) form.append('quotedPostId', String(quotePost.id));
    return form;
  }

  async function submitMusic() {
    if (musicBusy) return;
    const composer = ensureMusicComposer();
    if (!composer.hasTrack()) {
      musicError.replaceChildren(el('div', { class: 'form-error', text: t('music.needTrack') }));
      return;
    }
    musicBusy = true;
    musicShareBtn.disabled = true;
    musicError.replaceChildren();
    clear(musicShareBtn);
    musicShareBtn.append(el('span', { class: 'spinner sm' }), t('create.sharing'));
    try {
      await composer.prepare(({ ratio }) => {
        clear(musicShareBtn);
        musicShareBtn.append(el('span', { class: 'spinner sm' }),
          t('songs.compressing', { percent: formatNumber(Math.round((ratio || 0) * 100)) }));
      });
      clear(musicShareBtn);
      musicShareBtn.append(el('span', { class: 'spinner sm' }), t('create.sharing'));
      const form = musicMetaForm();
      composer.appendTo(form);
      const { post } = await api.createPost(form);
      toast(t('music.posted'), 'success');
      musicCaption.value = '';
      musicPostComposer = null;
      if (!disposed) navigate(post ? `/p/${post.id}` : '/');
    } catch (error) {
      musicError.replaceChildren(el('div', { class: 'form-error', text: error.message }));
      clear(musicShareBtn);
      musicShareBtn.append(icon('send', 'sm'), t('music.publish'));
      musicShareBtn.disabled = false;
    } finally {
      musicBusy = false;
    }
  }
  musicShareBtn.addEventListener('click', submitMusic);

  function paintMusic() {
    const composer = ensureMusicComposer();
    const qp = quotePanel();
    if (qp) stage.appendChild(qp);
    stage.append(
      el('p', { class: 'hint', text: t('music.postHint') }),
      composer.node,
      el('div', { class: 'field' },
        el('label', { text: t('music.caption') }),
        musicCaption,
        musicCaptionSuggest,
        photoPreviewLabel),
      extrasPanel(),
      musicError,
      el('div', { class: 'note-foot' },
        el('span', { class: 'hint', text: t('music.publishHint') }),
        musicShareBtn),
    );
  }

  function paintNote() {
    syncNote();
    const qp = quotePanel();
    if (qp) stage.appendChild(qp);
    stage.append(
      el('div', { class: 'field' },
        el('label', { text: t('create.note') }),
        noteInput,
        noteSuggest,
        noteCount,
        notePreviewLabel,
      ),
      extrasPanel(),
      noteError,
      el('div', { class: 'note-foot' },
        el('span', { class: 'hint', text: t('create.noteHint') }),
        noteShareBtn,
      ),
    );
    setTimeout(() => noteInput.focus(), 0);
  }

  function paintPoll() {
    const qp = quotePanel();
    if (qp) stage.appendChild(qp);
    stage.append(
      el('p', { class: 'hint', text: t('create.pollHint') }),
      pollComposer.node,
    );
    setTimeout(() => pollComposer.focus(), 0);
  }

  function paintArticle() {
    syncArticle();
    const qp = quotePanel();
    if (qp) stage.appendChild(qp);
    stage.append(
      el('p', { class: 'hint', text: t('article.composeHint') }),
      el('div', { class: 'field' },
        el('label', { text: t('article.titleLabel') }),
        articleTitleInput,
      ),
      el('div', { class: 'field' },
        el('label', { text: t('article.bodyLabel') }),
        articleToolbarNode,
        articleBodyInput,
      ),
      extrasPanel(),
      articleError,
      el('div', { class: 'note-foot' },
        el('span', { class: 'hint', text: t('article.bodyHint') }),
        articleShareBtn,
      ),
    );
    setTimeout(() => articleBodyInput.focus(), 0);
  }

  /* ---- note handling ---- */
  noteShareBtn.addEventListener('click', async () => {
    const text = noteInput.value.trim();
    if ((!text && !quotePost) || noteBusy) {
      if (!text && !quotePost) noteError.replaceChildren(el('div', { class: 'form-error', text: t('err.noteEmpty') }));
      return;
    }
    noteBusy = true;
    noteShareBtn.disabled = true;
    clear(noteShareBtn);
    noteShareBtn.append(el('span', { class: 'spinner sm' }), t('create.sharing'));
    try {
      await api.createNote(text, previewDisabled, metaPayload());
      toast(t('create.notePosted'), 'success');
      noteInput.value = '';
      syncNote();
      if (!disposed) navigate('/');
    } catch (error) {
      noteError.replaceChildren(el('div', { class: 'form-error', text: error.message }));
      clear(noteShareBtn);
      noteShareBtn.append(icon('send', 'sm'), t('action.post'));
    } finally {
      noteBusy = false;
      syncNote();
    }
  });

  if (hasQuoteParam) {
    api.post(quoteId).then(({ post }) => {
      if (disposed) return;
      if (!post || !post.author || post.author.deleted || postHasVideo(post)) quoteUnavailable = true;
      else quotePost = post;
      quoteLoading = false;
      paint();
    }).catch(() => {
      if (disposed) return;
      quoteLoading = false;
      quoteUnavailable = true;
      paint();
    });
  }
  paint();
}
