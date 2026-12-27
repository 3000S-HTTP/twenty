import { el, icon, avatar, timeAgo, fullDate, toast, confirmDialog, creatorBadge, flowerBadge, openModal, clear, authorName } from './ui.js';
import { api } from './api.js';
import { state, navigate, emit } from './store.js';
import { optimizeImage, MAX_UPLOAD_BYTES } from './img.js';
import { t, formatNumber } from './i18n.js';
import { getReaction, reactionIcon, reactionFills } from './reactions.js';
import { playSound } from './sounds.js';
import { openPostToCard } from './postcard-export.js';
import { applyCrop, croppedImg } from './crop.js';
import { openCropEditor, cropPayload } from './imgedit.js';
import { renderRichText, firstUrl, getLinkPreview, cssUrl } from './rich.js';
import { pollWidget } from './poll.js';
import { openLikesModal } from './components.js';
import { articlePreview, renderArticle, editArticleDialog } from './article.js';
import { openReportDialog } from './report-center.js';
import { weatherLayer, weatherChip, weatherSelectOptions, weatherLabel } from './weather.js';
import { musicPlayer, musicHeaderChip, buildMusicComposer, stopMusicFor } from './music.js';
import { postDnaPanel } from './postdna.js';
import { quoteCard, locationChip, locationField, postHasVideo } from './v10-ui.js';
import { postVideoPlayer, videoGridBadge } from './post-video.js';
import { buildVideoThumbnailPicker } from './video-thumbnail.js';

/** Copy text to the clipboard with a fallback for older/insecure contexts. */
async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through */
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

/** Share the post link through the OS share sheet, or copy it. */
async function sharePost(post) {
  const url = `${location.origin}${location.pathname}#/p/${post.id}`;
  const name = authorName(post.author);
  const title = t('share.title', { name });
  if (navigator.share) {
    try {
      await navigator.share({ title, text: post.caption || title, url });
      return;
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      /* fall back to copying */
    }
  }
  const copied = await copyText(url);
  toast(t(copied ? 'share.copied' : 'share.failed'), copied ? 'success' : 'error');
}

/** Ordered slides for a post, falling back to the legacy single image. */
function postSlides(post) {
  if (Array.isArray(post.media) && post.media.length) return post.media;
  if (!post.image) return [];
  return [{ image: post.image, width: post.width || null, height: post.height || null }];
}

/* ------------------------------------------------------------------ */
/* Spoiler covers                                                      */
/* ------------------------------------------------------------------ */

const SPOILER_LABEL_KEYS = {
  spoiler: 'spoiler.warning',
  sensitive: 'spoiler.sensitive',
  contains: 'spoiler.contains',
};

/** The readable warning label for a spoiled post. */
function spoilerLabelText(post) {
  const spoiler = post.spoiler || {};
  if (spoiler.label === 'custom' && spoiler.labelText) return spoiler.labelText;
  if (spoiler.label && SPOILER_LABEL_KEYS[spoiler.label]) return t(SPOILER_LABEL_KEYS[spoiler.label]);
  return t('spoiler.cover');
}

const sessionKey = (postId, mediaId) => `twenty_spoiler_${postId}${mediaId ? `_${mediaId}` : ''}`;

function isRevealedSession(key) {
  try {
    return sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/** Wrap a media node in a pixel cover. Clicking reveals it; the checkbox keeps
 *  it revealed for the rest of the session. The original media is untouched. */
function withSpoiler(node, { label, key }) {
  const wrap = el('div', { class: 'spoiler-wrap' });
  wrap.appendChild(node);
  if (isRevealedSession(key)) return wrap;
  const remember = el('input', { type: 'checkbox' });
  const cover = el('button', { class: 'spoiler-cover', type: 'button', 'aria-label': t('spoiler.reveal') },
    el('span', { class: 'spoiler-pattern', 'aria-hidden': 'true' }),
    el('span', { class: 'spoiler-badge' }, icon('lock', 'sm'), el('span', { text: label })),
    el('span', { class: 'spoiler-actions' },
      el('span', { class: 'spoiler-reveal', text: t('spoiler.reveal') }),
      el('label', { class: 'spoiler-session' }, remember, ' ', t('spoiler.revealSession')),
    ),
  );
  cover.addEventListener('click', (event) => {
    if (event.target.closest('.spoiler-session')) return;
    if (remember.checked) {
      try { sessionStorage.setItem(key, '1'); } catch { /* ignore */ }
    }
    cover.remove();
  });
  wrap.appendChild(cover);
  return wrap;
}

/* ------------------------------------------------------------------ */
/* Contributors and post context                                       */
/* ------------------------------------------------------------------ */

/** "@a and @b" links for a collaborative post, or null when there are none. */
function collabAttribution(post) {
  const list = Array.isArray(post.collaborators) ? post.collaborators.filter((u) => !u.deleted) : [];
  if (!list.length) return null;
  const links = [];
  list.slice(0, 3).forEach((user, index) => {
    if (index) links.push(document.createTextNode(', '));
    links.push(el('a', { href: `#/u/${encodeURIComponent(user.username)}`, text: `@${user.username}` }));
  });
  if (list.length > 3) links.push(document.createTextNode(` +${list.length - 3}`));
  return el('span', { class: 'collab-with' }, ' · ', t('collab.with'), ' ', ...links);
}

const formatMemoryDate = (ms) => {
  try {
    return new Date(Number(ms)).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
};

/** The subtle, expandable "story behind this post" block, or null. */
function contextBlock(post) {
  const ctx = post.context;
  if (!ctx) return null;
  const details = el('div', { class: 'context-body', hidden: true });
  if (ctx.story) details.appendChild(el('p', { class: 'context-story', dir: 'auto', text: ctx.story }));
  const meta = el('div', { class: 'context-meta' });
  if (ctx.place) meta.appendChild(el('span', { class: 'context-chip' }, icon('pin', 'sm'), el('span', { text: ctx.place })));
  if (ctx.memoryAt) meta.appendChild(el('span', { class: 'context-chip' }, icon('history', 'sm'), el('span', { text: `${t('context.memoryLabel')}: ${formatMemoryDate(ctx.memoryAt)}` })));
  if (meta.childNodes.length) details.appendChild(meta);
  if (ctx.song && ctx.song.audio) {
    details.appendChild(el('div', { class: 'context-music' },
      musicPlayer({
        title: ctx.song.title || t('context.music'),
        artist: ctx.song.artist || '',
        audio: ctx.song.audio,
        cover: ctx.song.cover || '',
      }, {
        id: `context:${post.id}`,
        source: { kind: 'post', path: `/p/${post.id}` },
        compact: true,
        onError: () => toast(t('music.playError'), 'error'),
      }),
    ));
  }
  const toggle = el('button', { class: 'context-toggle', type: 'button', 'aria-expanded': 'false' },
    icon('sparkle', 'sm'), el('span', { text: t('context.show') }), icon('chevronDown', 'sm'));
  toggle.addEventListener('click', () => {
    const open = details.hidden;
    details.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.querySelector('span').textContent = t(open ? 'context.hide' : 'context.show');
  });
  return el('div', { class: 'post-context' }, toggle, details);
}

/* ------------------------------------------------------------------ */
/* Reposts                                                             */
/* ------------------------------------------------------------------ */

/** Share a post again, or update the note on your existing repost. The server
 *  is idempotent, so a double tap can never create two reposts. */
async function submitRepost(post, note, onChange) {
  try {
    const wasReposted = !!post.reposted;
    const result = await api.repost(post.id, note);
    post.reposted = result.reposted;
    post.repostCount = result.repostCount;
    post.repostNote = note;
    onChange?.(post);
    toast(t(wasReposted ? 'repost.updated' : 'repost.reposted'), 'success');
    return true;
  } catch (error) {
    toast(error.message || t('repost.failed'), 'error');
    return false;
  }
}

/** Remove only your own repost; the original post is never touched. */
async function submitUnrepost(post, onChange) {
  try {
    const result = await api.unrepost(post.id);
    post.reposted = result.reposted;
    post.repostCount = result.repostCount;
    post.repostNote = '';
    onChange?.(post);
    toast(t('repost.removed'), 'success');
    return true;
  } catch (error) {
    toast(error.message, 'error');
    return false;
  }
}

/** The small note editor used for "Repost with a note". */
function repostNoteDialog(post, onChange) {
  openModal((box, close) => {
    const editing = !!post.reposted;
    const area = el('textarea', {
      class: 'edit-caption content-input', dir: 'auto', maxlength: '280',
      placeholder: t('repost.notePlaceholder'),
    });
    area.value = post.repostNote || '';
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('repost', 'sm'), ' ', t(editing ? 'repost.noteEditTitle' : 'repost.noteTitle'))));
    box.appendChild(el('div', { class: 'field' },
      el('label', { text: t('repost.noteLabel') }),
      area,
    ));
    const save = el('button', { class: 'btn btn-primary', type: 'button' },
      editing ? t('repost.save') : t('repost.submit'));
    save.addEventListener('click', async () => {
      save.disabled = true;
      const ok = await submitRepost(post, area.value.trim(), onChange);
      if (ok) close();
      else save.disabled = false;
    });
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
      save,
    ));
  });
}

/** The repost options sheet, opened from the action bar or the post menu. */
function repostSheet(post, onChange) {
  openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('repost', 'sm'), ' ', t('repost.action'))));
    const sheet = el('div', { class: 'sheet' });
    const item = (label, iconName, danger, onClick) => el('button', {
      class: `sheet-item${danger ? ' danger' : ''}`, type: 'button',
      onClick: () => { close(); onClick(); },
    }, icon(iconName, 'sm'), el('span', { text: label }));

    if (post.reposted) {
      sheet.appendChild(item(t('repost.editNote'), 'pencil', false, () => repostNoteDialog(post, onChange)));
      sheet.appendChild(item(t('repost.remove'), 'close', true, () => submitUnrepost(post, onChange)));
    } else {
      sheet.appendChild(item(t('repost.action'), 'repost', false, () => submitRepost(post, '', onChange)));
      sheet.appendChild(item(t('repost.addNote'), 'pencil', false, () => repostNoteDialog(post, onChange)));
    }
    box.appendChild(sheet);
  });
}

/**
 * Swipeable, keyboard-accessible horizontal photo slider. One post keeps one
 * set of likes and comments; this only changes which slide is active.
 *
 * Every slide shares one height and takes its width from the photo's own
 * aspect ratio (capped at 92% of the frame), so mixed portrait, square and
 * landscape photos sit side by side without letterboxing. Scroll-snap keeps
 * the active slide centered while neighbors peek in; the track always runs
 * left to right, even on RTL pages.
 */
function carouselViewer(post, slides, dashesSlot = null) {
  const total = slides.length;
  let index = 0;
  let pendingIndex = -1;
  let settleTimer = 0;
  let pointerTracking = false;
  let pointerStartX = 0;
  let pointerStartY = 0;
  let dragMoved = false;

  const frame = el('div', {
    class: 'carousel-frame',
    role: 'region',
    'aria-label': t('carousel.media'),
    tabindex: '0',
  });

  const track = el('div', { class: 'carousel-track' });
  const imageEls = [];
  const slideEls = slides.map((slide, i) => {
    const hasSize = Number(slide.width) > 0 && Number(slide.height) > 0;
    const slideEl = el('div', {
      class: `carousel-slide${i === 0 ? ' active' : ''}`,
      role: 'group',
      'aria-roledescription': 'slide',
      'aria-label': t('carousel.slide', { current: formatNumber(i + 1), total: formatNumber(total) }),
    });
    // Missing dimensions fall back to 4/3 until the real photo loads.
    slideEl.style.aspectRatio = hasSize ? `${slide.width} / ${slide.height}` : '4 / 3';

    const img = el('img', {
      alt: post.caption || t('card.photoBy', { name: authorName(post.author) }),
      loading: i === 0 ? 'eager' : 'lazy',
      decoding: 'async',
      draggable: 'false',
    });
    if (!hasSize) {
      img.addEventListener('load', () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          slideEl.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
        }
      }, { once: true });
    }
    // Only the current photo and its two neighbors become real images; the
    // rest stay as data-src until they enter that window.
    if (i === 0) img.src = slide.image;
    else img.dataset.src = slide.image;
    imageEls.push(img);
    slideEl.appendChild(img);
    if (!hasSize && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      slideEl.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
    }

    const covered = (post.spoiler && post.spoiler.enabled) || slide.spoiler;
    if (covered && !isRevealedSession(sessionKey(post.id, slide.id ?? i))) {
      const cover = el('button', { class: 'spoiler-cover slide-cover', type: 'button', 'aria-label': t('spoiler.reveal') },
        el('span', { class: 'spoiler-pattern', 'aria-hidden': 'true' }),
        el('span', { class: 'spoiler-badge' }, icon('lock', 'sm'), el('span', { text: spoilerLabelText(post) })),
        el('span', { class: 'spoiler-actions' }, el('span', { class: 'spoiler-reveal', text: t('spoiler.reveal') })),
      );
      cover.addEventListener('click', () => cover.remove());
      slideEl.appendChild(cover);
    }
    track.appendChild(slideEl);
    return slideEl;
  });
  frame.appendChild(track);

  const prev = el('button', {
    class: 'carousel-nav prev', type: 'button',
    'aria-label': t('carousel.previous'), title: t('carousel.previous'),
  }, icon('prevSlide'));
  const next = el('button', {
    class: 'carousel-nav next', type: 'button',
    'aria-label': t('carousel.next'), title: t('carousel.next'),
  }, icon('nextSlide'));

  // Position dashes live under the author's name in the post header; the
  // frame itself keeps no dots, counter or count badge.
  const dashes = el('div', { class: 'carousel-dashes', 'aria-hidden': 'true' });
  const dashEls = slides.map(() => dashes.appendChild(el('i')));
  if (dashesSlot) {
    clear(dashesSlot);
    dashesSlot.appendChild(dashes);
  }

  // Screen-reader announcement of the current position ("Slide 2 of 4").
  const live = el('span', { class: 'sr-only carousel-live', 'aria-live': 'polite' });
  frame.append(prev, next, live);

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const maxScroll = () => Math.max(0, track.scrollWidth - track.clientWidth);
  const reducedMotion = () => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
  };

  function loadAround(center) {
    for (let i = Math.max(0, center - 1); i <= Math.min(total - 1, center + 1); i += 1) {
      const img = imageEls[i];
      if (img && !img.getAttribute('src') && img.dataset.src) img.src = img.dataset.src;
    }
  }

  function centerLeft(target) {
    const el = slideEls[target];
    if (!el) return 0;
    return clamp(el.offsetLeft - (track.clientWidth - el.offsetWidth) / 2, 0, maxScroll());
  }

  function activeIndexFromScroll() {
    const max = maxScroll();
    if (max <= 0.5) return index;
    const left = track.scrollLeft;
    // At the ends the first/last photo cannot be centered; trust the edge so
    // the dashes and nav arrows never claim a different slide there.
    if (left <= 0.5) return 0;
    if (left >= max - 0.5) return total - 1;
    const mid = left + track.clientWidth / 2;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < slideEls.length; i += 1) {
      const el = slideEls[i];
      const dist = Math.abs(el.offsetLeft + el.offsetWidth / 2 - mid);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    return best;
  }

  function show(target) {
    index = Math.max(0, Math.min(total - 1, target));
    slideEls.forEach((node, i) => node.classList.toggle('active', i === index));
    dashEls.forEach((dash, i) => dash.classList.toggle('active', i === index));
    loadAround(index);
    prev.disabled = index === 0;
    next.disabled = index === total - 1;
    const label = t('carousel.slide', {
      current: formatNumber(index + 1), total: formatNumber(total),
    });
    frame.setAttribute('aria-label', label);
    if (live.textContent !== label) live.textContent = label;
  }

  function cancelPending() {
    if (pendingIndex === -1) return;
    pendingIndex = -1;
    window.clearTimeout(settleTimer);
  }

  function settle() {
    if (pendingIndex === -1) return;
    const target = pendingIndex;
    pendingIndex = -1;
    window.clearTimeout(settleTimer);
    const targetEl = slideEls[target];
    if (targetEl) {
      const raw = targetEl.offsetLeft - (track.clientWidth - targetEl.offsetWidth) / 2;
      // If the chosen photo cannot be centered any further (it is pinned at
      // the end of the track), keep it active instead of skipping to the last.
      if (raw > maxScroll() + 0.5) return;
    }
    const derived = activeIndexFromScroll();
    if (derived !== index) show(derived);
  }

  function goTo(target, behavior = 'smooth') {
    const nextIndex = Math.max(0, Math.min(total - 1, target));
    show(nextIndex);
    const max = maxScroll();
    if (max <= 0.5) {
      // Every slide already fits; there is no scroll position to move to.
      cancelPending();
      return;
    }
    const left = centerLeft(nextIndex);
    if (Math.abs(left - track.scrollLeft) < 1) {
      cancelPending();
      return;
    }
    // While a programmatic smooth scroll runs, keep the chosen dash/arrow
    // state instead of flickering through intermediate slides.
    pendingIndex = nextIndex;
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settle, 900);
    try {
      track.scrollTo({ left, behavior: reducedMotion() ? 'auto' : behavior });
    } catch {
      track.scrollLeft = left;
    }
  }

  prev.addEventListener('click', (event) => { event.stopPropagation(); goTo(index - 1); });
  next.addEventListener('click', (event) => { event.stopPropagation(); goTo(index + 1); });

  track.addEventListener('scroll', () => {
    if (pendingIndex !== -1) {
      // Fallback for engines without scrollend: wait until the programmatic
      // scroll actually stops instead of settling in the middle of it.
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(settle, 160);
      return;
    }
    const derived = activeIndexFromScroll();
    if (derived !== index) show(derived);
  }, { passive: true });
  // Modern engines fire scrollend; the timeout above covers older ones.
  track.addEventListener('scrollend', settle);
  // Any direct gesture takes over from a button/keyboard smooth scroll.
  track.addEventListener('wheel', cancelPending, { passive: true });
  track.addEventListener('touchstart', cancelPending, { passive: true });
  track.addEventListener('pointerdown', cancelPending, { passive: true });

  // Tap or Enter on the slide opens the post; swipes and control clicks do not.
  frame.addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    if (dragMoved) { dragMoved = false; return; }
    navigate(`/p/${post.id}`);
  });
  frame.addEventListener('keydown', (event) => {
    // The track stays LTR in every language, so Left/Right always mean the
    // previous/next photo, even when the page is RTL.
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      goTo(index + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goTo(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      goTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      goTo(total - 1);
    } else if (event.key === 'Enter') {
      if (event.target !== frame && event.target.closest('button, a, input, textarea, select')) return;
      event.preventDefault();
      navigate(`/p/${post.id}`);
    }
  });

  // Track horizontal pointer travel only to tell taps from swipes. The actual
  // swipe and trackpad scrolling stay native (overflow-x + scroll-snap).
  frame.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerTracking = true;
    dragMoved = false;
    pointerStartX = event.clientX;
    pointerStartY = event.clientY;
  });
  frame.addEventListener('pointermove', (event) => {
    if (!pointerTracking) return;
    const dx = event.clientX - pointerStartX;
    const dy = event.clientY - pointerStartY;
    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) dragMoved = true;
  });
  const endPointer = () => { pointerTracking = false; };
  frame.addEventListener('pointerup', endPointer);
  frame.addEventListener('pointercancel', endPointer);

  show(0);
  return frame;
}

/**
 * Modal for editing your own post: change the caption/note text, and (for a
 * single-photo post) optionally swap in a new image. Resolves with the updated
 * post, or null if cancelled.
 */
function editPostDialog(post) {
  return new Promise((resolve) => {
    const isNote = !post.image;
    const hasCarousel = Array.isArray(post.media) && post.media.length > 1;
    const isVideoPost = !!(post.video && post.video.url);
    // A mutable working copy of the slides so crops/order can be previewed
    // before saving. Original ids are kept so reordering never re-creates them.
    let working = (hasCarousel ? post.media : []).map((slide) => ({
      id: slide.id ?? null,
      image: slide.image,
      width: slide.width || null,
      height: slide.height || null,
      crop: slide.crop || null,
    }));
    let coverId = post.coverMediaId ?? null;
    let coverCrop = post.coverCrop || null;
    let singleCrop = post.media && post.media[0] ? (post.media[0].crop || null) : null;
    let replaced = null;
    let replacedCrop = null;
    let dragId = null;

    // Music clip editing is available on image posts and on standalone Music
    // Posts (never on notes, articles or polls).
    const isMusicPost = !!post.music && !post.image;
    const canMusic = !isNote && !post.article && !post.pollId;
    let ownSong = null;
    if (state.user) {
      api.profile(state.user.username)
        .then((data) => { ownSong = (data.songs && data.songs[0]) || null; })
        .catch(() => { /* no profile song available */ });
    }
    let musicComposer = null;
    const getMusicComposer = () => {
      if (!musicComposer) {
        musicComposer = buildMusicComposer({
          ownSong: () => ownSong,
          standalone: isMusicPost,
          initial: post.music
            ? {
              active: true,
              songId: post.music.songId || '',
              title: post.music.title || '',
              artist: post.music.artist || '',
              album: post.music.album || '',
              clipStart: post.music.clipStart || 0,
              clipEnd: post.music.clipEnd === undefined ? null : post.music.clipEnd,
              duration: post.music.duration || 0,
              coverUrl: post.music.cover || '',
            }
            : null,
        });
      }
      return musicComposer;
    };

    let quoteRemoved = false;
    const quoteBlock = post.quote ? el('div', { class: 'field quote-edit-field' }) : null;
    const paintQuoteEdit = () => {
      if (!quoteBlock) return;
      clear(quoteBlock);
      const card = quoteCard(post.quote);
      if (card) quoteBlock.appendChild(card);
      if (quoteRemoved) {
        quoteBlock.appendChild(el('p', { class: 'hint', text: t('quote.willRemove') }));
        const keep = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('quote', 'sm'), t('quote.keep'));
        keep.addEventListener('click', () => { quoteRemoved = false; paintQuoteEdit(); });
        quoteBlock.appendChild(keep);
      } else {
        const remove = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('close', 'sm'), t('quote.remove'));
        remove.addEventListener('click', () => { quoteRemoved = true; paintQuoteEdit(); });
        quoteBlock.appendChild(remove);
      }
    };
    paintQuoteEdit();

    let locationValue = post.location
      ? { label: String(post.location.label || ''), detail: String(post.location.detail || '') }
      : null;
    const locationBlock = el('div', { class: 'field location-edit-field' },
      el('label', {}, icon('pin', 'sm'), ' ', t('location.label')),
      locationField(locationValue, (value) => { locationValue = value; }).node,
    );

    let weatherValue = post.weather || '';
    const weatherSelectEl = el('select', { class: 'weather-select' });
    for (const mood of weatherSelectOptions()) {
      const option = el('option', { value: mood, text: weatherLabel(mood) });
      if (weatherValue === mood) option.selected = true;
      weatherSelectEl.appendChild(option);
    }
    weatherSelectEl.addEventListener('change', () => { weatherValue = weatherSelectEl.value; });

    const textarea = el('textarea', {
      class: 'edit-caption content-input', dir: 'auto', maxlength: isNote ? '280' : '500',
    });
    textarea.value = post.caption || '';
    const errorBox = el('div');
    let busy = false;
    let settled = false;

    let videoPicker = null;
    let saveBtnRef = null;
    const syncVideoThumbPending = () => {
      if (!videoPicker) return;
      const sel = videoPicker.getSelection();
      const pending = sel.status === 'pending';
      if (saveBtnRef) saveBtnRef.disabled = pending || busy;
      if (pending) {
        errorBox.replaceChildren(el('div', { class: 'hint', text: sel.message || t('video.thumbNeedImage') }));
        errorBox.dataset.videoPending = '1';
      } else if (errorBox.dataset.videoPending === '1') {
        errorBox.replaceChildren();
        delete errorBox.dataset.videoPending;
      }
    };

    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (videoPicker) {
        try { videoPicker.destroy(); } catch { /* ignore */ }
        videoPicker = null;
      }
      resolve(value);
    };

    // ---- single photo: replace or adjust the crop -----------------------
    let singlePicker = null;
    if (!isNote && !hasCarousel && !isVideoPost) {
      const fileInput = el('input', { type: 'file', accept: 'image/*', class: 'sr-only' });
      const picked = el('span', { class: 'muted', text: t('edit.noChange') });

      const adjustBtn = el('button', { class: 'btn sm', type: 'button' },
        icon('crop', 'sm'), t('edit.adjustCrop'));
      adjustBtn.addEventListener('click', async () => {
        const src = replaced ? URL.createObjectURL(replaced.blob) : post.image;
        const crop = await openCropEditor({ src, crop: replaced ? replacedCrop : singleCrop, title: t('edit.adjustCrop') });
        if (replaced) URL.revokeObjectURL(src);
        if (crop) {
          if (replaced) replacedCrop = crop;
          else singleCrop = crop;
          previewImg.style.cssText = '';
          applyCrop(previewImg, replaced ? replacedCrop : singleCrop);
        }
      });

      const chooseBtn = el('button', { class: 'btn sm', type: 'button' },
        icon('image', 'sm'), t('edit.replacePhoto'));
      chooseBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: t('create.notImage') }));
          return;
        }
        try {
          const optimized = await optimizeImage(file);
          if (optimized.blob.size > MAX_UPLOAD_BYTES) {
            errorBox.replaceChildren(el('div', { class: 'form-error', text: t('create.tooLarge') }));
            return;
          }
          const objectUrl = URL.createObjectURL(optimized.blob);
          const crop = await openCropEditor({ src: objectUrl, crop: null, title: t('crop.title') });
          if (!crop) { URL.revokeObjectURL(objectUrl); return; }
          replaced = { ...optimized, name: file.name };
          replacedCrop = crop;
          picked.textContent = file.name;
          previewImg.src = objectUrl;
          applyCrop(previewImg, crop);
          errorBox.replaceChildren();
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
        }
      });
      singlePicker = el('div', { class: 'row wrap' }, chooseBtn, adjustBtn, picked, fileInput);
    }

    // ---- video post: replace the thumbnail (never the video itself) -------
    if (isVideoPost) {
      videoPicker = buildVideoThumbnailPicker({
        videoUrl: post.video.url,
        posterUrl: post.image || '',
        duration: post.video.duration || 0,
        width: post.video.width || 0,
        height: post.video.height || 0,
        initialMode: 'current',
        onPreview: () => syncVideoThumbPending(),
      });
    }

    const previewImg = (!isNote && !hasCarousel && !isVideoPost)
      ? applyCrop(el('img', { src: post.image, alt: '' }), singleCrop)
      : null;

    // ---- carousel: crop, reorder and choose the grid preview -------------
    const carouselBlock = hasCarousel ? el('div', { class: 'field' }) : null;
    const paintCarousel = () => {
      if (!carouselBlock) return;
      clear(carouselBlock);
      const strip = el('div', { class: 'edit-media-strip' });
      working.forEach((slide, index) => {
        const cell = el('div', {
          class: `edit-media-cell${coverId && slide.id === coverId ? ' is-cover' : ''}`,
          draggable: 'true',
        });
        const frame = el('div', { class: 'edit-media-frame' });
        frame.appendChild(applyCrop(el('img', { src: slide.image, alt: '', loading: 'lazy', draggable: 'false' }), slide.crop));
        frame.appendChild(el('span', { class: 'edit-media-order', text: formatNumber(index + 1) }));
        cell.appendChild(frame);
        const tools = el('div', { class: 'edit-media-tools' },
          el('button', {
            class: 'media-tool', type: 'button', disabled: index === 0, 'aria-label': t('create.moveLeft'),
            onClick: () => { const [s] = working.splice(index, 1); working.splice(index - 1, 0, s); paintCarousel(); },
          }, icon('moveLeft', 'sm')),
          el('button', {
            class: 'media-tool', type: 'button', disabled: index === working.length - 1, 'aria-label': t('create.moveRight'),
            onClick: () => { const [s] = working.splice(index, 1); working.splice(index + 1, 0, s); paintCarousel(); },
          }, icon('moveRight', 'sm')),
          el('button', {
            class: 'media-tool', type: 'button', 'aria-label': t('crop.edit'), title: t('crop.edit'),
            onClick: async () => {
              const crop = await openCropEditor({ src: slide.image, crop: slide.crop, title: t('crop.title') });
              if (crop) { slide.crop = crop; paintCarousel(); }
            },
          }, icon('crop', 'sm')),
          el('button', {
            class: 'media-tool', type: 'button', disabled: !!(coverId && slide.id === coverId), 'aria-label': t('create.setCover'), title: t('create.setCover'),
            onClick: () => { coverId = slide.id; coverCrop = slide.crop; paintCarousel(); },
          }, icon('star', 'sm')),
        );
        cell.appendChild(tools);
        cell.addEventListener('dragstart', () => { dragId = slide.id; });
        cell.addEventListener('dragover', (event) => event.preventDefault());
        cell.addEventListener('drop', () => {
          if (dragId === null || dragId === slide.id) return;
          const from = working.findIndex((s) => s.id === dragId);
          const to = working.findIndex((s) => s.id === slide.id);
          if (from < 0 || to < 0) return;
          const [moved] = working.splice(from, 1);
          working.splice(to, 0, moved);
          dragId = null;
          paintCarousel();
        });
        strip.appendChild(cell);
      });
      carouselBlock.append(
        el('label', { text: t('edit.carouselMedia') }),
        strip,
        el('p', { class: 'hint', text: t('edit.carouselEditableHint') }),
      );
    };
    paintCarousel();

    openModal((box, close) => {
      box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('edit.title') })));
      box.appendChild(el('div', { class: 'field' },
        el('label', { text: isNote ? t('edit.captionNote') : t('edit.caption') }),
        textarea,
      ));
      if (quoteBlock) box.appendChild(quoteBlock);
      box.appendChild(locationBlock);
      if (previewImg) {
        box.appendChild(el('div', { class: 'field' },
          el('label', { text: t('edit.preview') }),
          el('div', { class: 'edit-single-preview' }, previewImg),
        ));
      }
      if (carouselBlock) box.appendChild(carouselBlock);
      if (singlePicker) box.appendChild(el('div', { class: 'field' }, el('label', { text: t('edit.photo') }), singlePicker));
      if (videoPicker) box.appendChild(el('div', { class: 'field video-thumb-field' }, el('label', { text: t('edit.thumbnail') }), videoPicker.node));
      // ---- spoiler cover + "story behind this post" -------------------------
      const spoilerState = {
        enabled: !!(post.spoiler && post.spoiler.enabled),
        label: (post.spoiler && post.spoiler.label) || '',
        labelText: (post.spoiler && post.spoiler.labelText) || '',
      };
      const spoilerCheck = el('input', { type: 'checkbox', class: 'switch-input' });
      spoilerCheck.checked = spoilerState.enabled;
      spoilerCheck.addEventListener('change', () => { spoilerState.enabled = spoilerCheck.checked; });

      const labelSelect = el('select');
      for (const [value, key] of [
        ['', 'spoiler.labelNone'], ['spoiler', 'spoiler.labelSpoiler'],
        ['sensitive', 'spoiler.labelSensitive'], ['contains', 'spoiler.labelContains'],
        ['custom', 'spoiler.labelCustom'],
      ]) {
        const option = el('option', { value, text: t(key) });
        if (spoilerState.label === value) option.selected = true;
        labelSelect.appendChild(option);
      }
      const customLabel = el('input', { type: 'text', maxlength: '40', placeholder: t('spoiler.customPlaceholder') });
      customLabel.value = spoilerState.labelText;
      const customRow = el('div', { class: 'field', style: { display: spoilerState.label === 'custom' ? '' : 'none' } },
        el('label', { text: t('spoiler.labelCustom') }), customLabel);
      labelSelect.addEventListener('change', () => {
        spoilerState.label = labelSelect.value;
        customRow.style.display = labelSelect.value === 'custom' ? '' : 'none';
      });

      const storyArea = el('textarea', { class: 'content-input', dir: 'auto', maxlength: '1000', placeholder: t('context.storyPlaceholder') });
      storyArea.value = (post.context && post.context.story) || '';
      const placeInput = el('input', { type: 'text', maxlength: '120', placeholder: t('context.placePlaceholder') });
      placeInput.value = (post.context && post.context.place) || '';
      const memoryInput = el('input', { type: 'date' });
      if (post.context && post.context.memoryAt) {
        try { memoryInput.value = new Date(post.context.memoryAt).toISOString().slice(0, 10); } catch { /* ignore */ }
      }
      const musicSelect = el('select');
      musicSelect.appendChild(el('option', { value: '', text: t('context.musicNone') }));
      if (post.context && post.context.song) {
        const option = el('option', { value: String(post.context.song.id), text: post.context.song.title || t('context.music') });
        option.selected = true;
        musicSelect.appendChild(option);
      }

      const metaPayload = () => ({
        spoiler: spoilerState.enabled,
        spoilerLabel: labelSelect.value,
        spoilerLabelText: customLabel.value.trim(),
        contextStory: storyArea.value.trim(),
        contextPlace: placeInput.value.trim(),
        contextMemoryAt: memoryInput.value || '',
        contextSongId: musicSelect.value || '',
        weather: weatherSelectEl.value,
        location: locationValue,
        ...(quoteRemoved ? { quotedPostId: null } : {}),
      });

      box.appendChild(el('div', { class: 'field' },
        el('label', { class: 'switch-row' },
          el('span', { class: 'switch-copy' }, el('span', { class: 'switch-title', text: t('spoiler.toggle') })),
          el('span', { class: 'switch' }, spoilerCheck, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
        ),
        el('p', { class: 'hint', text: t('spoiler.toggleHint') }),
        el('div', { class: 'form-grid' },
          el('div', { class: 'field' }, el('label', { text: t('spoiler.labelTitle') }), labelSelect),
          customRow,
        ),
      ));
      box.appendChild(el('div', { class: 'field' },
        el('label', { text: t('context.title') }),
        storyArea,
        el('div', { class: 'form-grid' },
          el('div', { class: 'field' }, el('label', { text: t('context.place') }), placeInput),
          el('div', { class: 'field' }, el('label', { text: t('context.memory') }), memoryInput),
          el('div', { class: 'field' }, el('label', { text: t('context.music') }), musicSelect),
          el('div', { class: 'field' }, el('label', { text: t('weather.label') }), weatherSelectEl),
        ),
      ));

      if (canMusic) {
        box.appendChild(el('div', { class: 'field' }, getMusicComposer().node));
      }

      box.appendChild(errorBox);

      const saveBtn = el('button', { class: 'btn btn-primary', type: 'button' }, t('edit.save'));
      saveBtnRef = saveBtn;
      syncVideoThumbPending();
      saveBtn.addEventListener('click', async () => {
        if (busy) return;
        const text = textarea.value;
        const keepsQuote = !!(post.quote && !quoteRemoved);
        if (isNote && !text.trim() && !keepsQuote) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: t('err.noteEmpty') }));
          return;
        }
        const videoSelection = videoPicker ? videoPicker.getSelection() : { status: 'unchanged' };
        if (videoSelection.status === 'pending') {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: videoSelection.message || t('video.thumbNeedImage') }));
          return;
        }
        busy = true;
        saveBtn.disabled = true;
        try {
          let payload;
          const meta = metaPayload();
          const music = canMusic ? getMusicComposer() : null;
          const addingMusic = !!(music && music.hasTrack() && !post.music);
          const keepingMusic = !!(music && post.music && music.state.active);
          const removingMusic = !!(music && post.music && !music.state.active);
          const sendMusic = addingMusic || keepingMusic;
          if (music && sendMusic) {
            await music.prepare(({ ratio }) => {
              errorBox.replaceChildren(el('div', { class: 'hint', text: t('songs.compressing', { percent: formatNumber(Math.round((ratio || 0) * 100)) }) }));
            });
            errorBox.replaceChildren();
          }
          const sendVideoThumb = isVideoPost && videoSelection.status === 'ready' && !!videoSelection.blob;
          const needForm = (replaced && !hasCarousel) || sendMusic || removingMusic || sendVideoThumb;
          if (needForm) {
            payload = new FormData();
            payload.append('caption', text);
            if (sendVideoThumb) {
              payload.append('image', videoSelection.blob, videoSelection.filename || 'thumbnail.jpg');
              if (videoSelection.width) payload.append('width', String(videoSelection.width));
              if (videoSelection.height) payload.append('height', String(videoSelection.height));
              // A new thumbnail is already framed at the video's aspect ratio;
              // the previous crop no longer applies to it.
              payload.append('imageCrop', '');
              payload.append('coverCrop', '');
              payload.append('coverMediaId', '');
            } else if (replaced && !hasCarousel) {
              payload.append('image', replaced.blob, replaced.name);
              if (replaced.width) payload.append('width', String(replaced.width));
              if (replaced.height) payload.append('height', String(replaced.height));
              payload.append('imageCrop', cropPayload(replacedCrop));
            } else if (!hasCarousel && !isVideoPost) {
              payload.append('imageCrop', cropPayload(singleCrop));
            }
            if (hasCarousel) {
              const chosen = coverId ? working.find((slide) => slide.id === coverId) : working[0];
              payload.append('mediaOrder', JSON.stringify(working.map((slide) => slide.id).filter(Boolean)));
              payload.append('mediaCrops', JSON.stringify(working
                .filter((slide) => slide.id)
                .map((slide) => ({ id: slide.id, crop: cropPayload(slide.crop) }))));
              if (coverId) payload.append('coverMediaId', String(coverId));
              payload.append('coverCrop', cropPayload(chosen ? chosen.crop : coverCrop));
            }
            payload.append('spoiler', String(meta.spoiler));
            payload.append('spoilerLabel', meta.spoilerLabel);
            payload.append('spoilerLabelText', meta.spoilerLabelText);
            payload.append('contextStory', meta.contextStory);
            payload.append('contextPlace', meta.contextPlace);
            payload.append('contextMemoryAt', meta.contextMemoryAt);
            payload.append('contextSongId', meta.contextSongId);
            payload.append('weather', meta.weather);
            payload.append('location', meta.location ? JSON.stringify(meta.location) : '');
            if (quoteRemoved) payload.append('quotedPostId', 'null');
            if (music && removingMusic) music.appendTo(payload, { remove: true });
            else if (music && sendMusic) music.appendTo(payload);
          } else if (hasCarousel) {
            const chosen = coverId ? working.find((slide) => slide.id === coverId) : working[0];
            payload = {
              caption: text,
              mediaOrder: working.map((slide) => slide.id).filter(Boolean),
              mediaCrops: working
                .filter((slide) => slide.id)
                .map((slide) => ({ id: slide.id, crop: cropPayload(slide.crop) })),
              coverMediaId: coverId || null,
              coverCrop: cropPayload(chosen ? chosen.crop : coverCrop),
              ...meta,
            };
          } else if (!isNote && !isVideoPost) {
            payload = { caption: text, imageCrop: cropPayload(singleCrop), ...meta };
          } else {
            payload = { caption: text, ...meta };
          }
          const { post: updated } = await api.editPost(post.id, payload);
          toast(t('edit.saved'), 'success');
          finish(updated);
          close();
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
          delete errorBox.dataset.videoPending;
          busy = false;
          saveBtn.disabled = false;
          syncVideoThumbPending();
        }
      });

      box.appendChild(el('div', { class: 'modal-actions' },
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
        saveBtn,
      ));
    }, { onClose: () => finish(null) });
  });
}

/** A stable wrapper that carries the decorative weather layer for a post's
 *  mood. The layer lives in its own slot so editing the mood updates it in
 *  place without rebuilding the image or the player. */
function withWeather(node, mood) {
  if (!node) return node;
  const slot = el('span', { class: 'post-weather-slot' });
  const layer = weatherLayer(mood);
  if (layer) slot.appendChild(layer);
  return el('div', { class: 'post-media-weather' }, node, slot);
}

/** Swap the weather layer inside an already-rendered media wrapper. */
function repaintWeather(node, mood) {
  const slot = node && node.querySelector ? node.querySelector('.post-weather-slot') : null;
  if (!slot) return;
  clear(slot);
  const layer = weatherLayer(mood);
  if (layer) slot.appendChild(layer);
}

/** The prominent body of a standalone Music Post. It never looks like a photo:
 *  it is a full-width player with large artwork, title/artist and controls. */
function musicPostBody(post) {
  const player = musicPlayer(post.music || {}, {
    id: `post:${post.id}`,
    source: { kind: 'post', path: `/p/${post.id}` },
    onError: () => toast(t('music.playError'), 'error'),
  });
  return withWeather(el('div', { class: 'music-post' }, player), post.weather);
}

/** A single post card used by the feed, profiles and post pages. */
export function postCard(post, { onDeleted, onCommentsChange, onHiddenChange, onPinnedChange, onRepostChange, full = false } = {}) {
  const card = el('article', { class: 'post frame' });
  const isPoll = !!post.pollId;
  const isArticle = !!post.article;
  const isMusic = !!post.music && !post.image;
  const isVideo = !!post.video && !!post.video.url;
  const isNote = !post.image && !isPoll && !isArticle && !isMusic;
  const slides = postSlides(post);
  const isCarousel = slides.length > 1 && !isVideo;

  let liked = post.liked;
  let likeCount = post.likeCount;
  let reposted = !!post.reposted;
  let repostCount = Number(post.repostCount) || 0;
  if (typeof post.commentsEnabled !== 'boolean') post.commentsEnabled = true;

  const likeCountEl = el('b', { class: 'count' });
  const likeCountBtn = el('button', {
    class: 'count-btn like-count-btn', type: 'button',
    'aria-label': t('likes.open'), title: t('likes.open'),
    onClick: () => openLikesModal(post.id, {
      onCount: (total) => { likeCount = Number(total) || 0; paint(); },
    }),
  }, likeCountEl);
  const repostCountEl = el('b', { class: 'count repost-count' });
  const likeBtn = el('button', {
    class: 'action-btn', type: 'button',
    'aria-label': t('card.likeAria'),
    dataset: { reaction: getReaction() },
  }, icon(reactionIcon()));
  const commentBtn = el('button', { class: 'action-btn', type: 'button', 'aria-label': t('card.viewCommentsAria') }, icon('chat'));
  const repostBtn = el('button', {
    class: 'action-btn repost-btn', type: 'button',
    'aria-label': t('repost.aria'), title: t('repost.aria'),
  }, icon('repost'));
  const shareBtn = el('button', { class: 'action-btn', type: 'button', 'aria-label': t('card.shareAria'), title: t('card.shareAria') }, icon('share'));
  const canQuote = !post.author.deleted && !postHasVideo(post);
  const quoteBtn = canQuote
    ? el('button', {
        class: 'action-btn quote-action-btn', type: 'button',
        'aria-label': t('quote.action'), title: t('quote.action'),
      }, icon('quote'))
    : null;

  const paint = () => {
    likeBtn.classList.toggle('liked', liked);
    likeBtn.classList.toggle('filled', liked && reactionFills());
    likeBtn.setAttribute('aria-pressed', String(liked));
    const name = reactionIcon();
    if (likeBtn.dataset.iconName !== name) {
      likeBtn.dataset.iconName = name;
      likeBtn.replaceChildren(icon(name));
    }
    likeCountEl.textContent = t(likeCount === 1 ? 'card.likesOne' : 'card.likesMany', { count: formatNumber(likeCount) });
    // Keep the accessible name in step with the count after like/unlike.
    likeCountBtn.setAttribute('aria-label', `${t('likes.open')} · ${formatNumber(likeCount)}`);
  };
  paint();

  const paintRepost = () => {
    repostBtn.classList.toggle('active', reposted);
    repostBtn.setAttribute('aria-pressed', String(reposted));
    repostCountEl.textContent = repostCount > 0
      ? t(repostCount === 1 ? 'repost.countOne' : 'repost.countMany', { count: formatNumber(repostCount) })
      : '';
    repostCountEl.style.display = repostCount > 0 ? '' : 'none';
  };
  paintRepost();

  let busy = false;
  likeBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    const prevLiked = liked;
    const prevCount = likeCount;
    liked = !liked;
    likeCount += liked ? 1 : -1;
    paint();
    likeBtn.classList.remove('pop');
    void likeBtn.offsetWidth;
    likeBtn.classList.add('pop');
    try {
      const result = await api.like(post.id);
      liked = result.liked;
      likeCount = result.likeCount;
      playSound('like');
      paint();
    } catch (error) {
      liked = prevLiked;
      likeCount = prevCount;
      paint();
      toast(error.message, 'error');
    } finally {
      busy = false;
    }
  });

  commentBtn.addEventListener('click', () => navigate(`/p/${post.id}`));
  shareBtn.addEventListener('click', () => { sharePost(post); });
  quoteBtn?.addEventListener('click', () => navigate(`/create?quote=${post.id}`));
  function updateRepost(updated) {
    // Home counts only visible people. Don't flash the unfiltered action total
    // while Home fetches the updated preview and activity time.
    if (onRepostChange) updated.repostCount = Math.max(0, repostCount + Number(updated.reposted) - Number(reposted));
    reposted = !!updated.reposted;
    repostCount = Number(updated.repostCount) || 0;
    paintRepost();
    onRepostChange?.(updated, (total) => {
      post.repostCount = repostCount = total;
      paintRepost();
    });
  }
  repostBtn.addEventListener('click', () => repostSheet(post, updateRepost));

  const deleteButton = () => {
    const btn = el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('card.delete'), title: t('card.delete') }, icon('trash'));
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: t('card.deleteTitle'),
        message: t('card.deleteMessage'),
        confirmLabel: t('action.delete'),
        cancelLabel: t('action.cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deletePost(post.id);
        stopMusicFor(`post:${post.id}`);
        stopMusicFor(`context:${post.id}`);
        toast(t('card.deleted'), 'success');
        card.remove();
        onDeleted?.(post);
      } catch (error) {
        toast(error.message, 'error');
      }
    });
    return btn;
  };

  const editButton = () => {
    const btn = el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('card.edit'), title: t('card.edit') }, icon('pencil'));
    btn.addEventListener('click', async () => {
      const updated = isArticle ? await editArticleDialog(post) : await editPostDialog(post);
      if (updated) applyUpdate(updated);
    });
    return btn;
  };

  /* Owner-only switch for this post's comments. The server enforces ownership. */
  const commentsToggle = () => {
    const btn = el('button', { class: 'icon-btn plain', type: 'button' });
    let saving = false;
    const paintBtn = () => {
      const enabled = post.commentsEnabled !== false;
      btn.replaceChildren(icon(enabled ? 'commentsOn' : 'commentsOff'));
      btn.setAttribute('aria-pressed', String(enabled));
      btn.setAttribute('aria-label', t('post.commentsToggle'));
      btn.setAttribute('title', t(enabled ? 'post.disableComments' : 'post.enableComments'));
    };
    paintBtn();
    btn.addEventListener('click', async () => {
      if (saving) return;
      saving = true;
      btn.disabled = true;
      const next = post.commentsEnabled === false;
      try {
        const result = await api.setComments(post.id, next);
        post.commentsEnabled = result.commentsEnabled;
        paintBtn();
        paintCommentsIndicator();
        toast(t(post.commentsEnabled ? 'post.commentsEnabledToast' : 'post.commentsDisabledToast'), 'success');
        onCommentsChange?.(post.commentsEnabled);
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        saving = false;
        btn.disabled = false;
      }
    });
    return btn;
  };

  /** Reflect an edited post in the DOM without rebuilding the whole card. */
  const applyUpdate = (updated) => {
    post.image = updated.image;
    post.caption = updated.caption;
    post.coverCrop = updated.coverCrop;
    post.coverMediaId = updated.coverMediaId;
    if (updated.article !== undefined) {
      post.article = updated.article;
      paintArticle();
    }
    if (updated.spoiler !== undefined) post.spoiler = updated.spoiler;
    if (updated.collaborators !== undefined) post.collaborators = updated.collaborators;
    if (updated.quote !== undefined) {
      post.quote = updated.quote;
      paintQuote();
    }
    if (updated.location !== undefined) {
      post.location = updated.location;
      paintLocation();
    }
    if (updated.weather !== undefined) {
      post.weather = updated.weather;
      paintWeather();
      repaintWeather(media, post.weather);
    }
    if (updated.music !== undefined) {
      post.music = updated.music || null;
      stopMusicFor(`post:${post.id}`);
      if (isMusic) {
        const next = musicPostBody(post);
        if (media) { media.replaceWith(next); media = next; }
      } else {
        paintMusicChip();
      }
    }
    if (updated.context !== undefined) {
      post.context = updated.context;
      stopMusicFor(`context:${post.id}`);
      const nextContext = contextBlock(post);
      if (contextNode && nextContext) contextNode.replaceWith(nextContext);
      else if (contextNode && !nextContext) { contextNode.remove(); contextNode = null; }
      else if (!contextNode && nextContext) { contextNode = nextContext; body.insertBefore(nextContext, body.querySelector('.view-comments')); }
      contextNode = nextContext || contextNode;
    }
    if (Array.isArray(updated.media)) post.media = updated.media;
    if (isNote) {
      if (noteTextEl) {
        clear(noteTextEl);
        noteTextEl.hidden = !updated.caption;
        if (updated.caption) {
          noteTextEl.appendChild(renderRichText(updated.caption, { previews: captionPreviews }));
        }
      }
      if (noteLabelEl) noteLabelEl.hidden = !updated.caption;
    } else {
      if (!isCarousel && updated.image && mediaImg) {
        mediaImg.src = updated.image;
        mediaImg.alt = updated.caption || t('card.photoBy', { name: authorName(post.author) });
      }
      // A carousel keeps its own slide index/listeners, so rebuild it from the
      // saved order and crops rather than leaving stale slides on screen.
      if (isCarousel && Array.isArray(updated.media)) {
        const next = carouselViewer(post, postSlides(post), carouselDashesSlot);
        media.replaceWith(next);
        media = next;
      }
      if (isVideo) {
        // The video bytes never change; only the poster/thumbnail does.
        if (updated.video) post.video = updated.video;
        if (post.video) post.video.poster = updated.image || null;
        const videoEl = card.querySelector('video.pvp-video');
        if (videoEl && updated.image) videoEl.poster = updated.image;
        if (updated.width !== undefined) post.width = updated.width;
        if (updated.height !== undefined) post.height = updated.height;
      }
      paintCaption();
    }
    emit('post:updated', { id: post.id, post: updated });
  };

  const ownerActions = () => el('div', { class: 'owner-actions' }, commentsToggle(), editButton(), deleteButton(), ownerMenu());

  /* Owner-only visibility/pin menu. "Remove from Posts" is reversible and
     completely separate from the permanent Delete action above. */
  const ownerMenu = () => {
    const btn = el('button', {
      class: 'icon-btn plain', type: 'button',
      'aria-label': t('card.options'), title: t('card.options'),
    }, icon('dots'));
    btn.addEventListener('click', () => {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' },
          el('h2', {}, icon('dots', 'sm'), ' ', t('card.options'))));
        const sheet = el('div', { class: 'sheet' });
        const item = (label, iconName, onClick) => el('button', {
          class: 'sheet-item', type: 'button',
          onClick: () => { close(); onClick(); },
        }, icon(iconName, 'sm'), el('span', { text: label }));

        sheet.appendChild(item(
          post.hiddenFromProfile ? t('post.showInPosts') : t('post.removeFromPosts'),
          post.hiddenFromProfile ? 'eye' : 'eyeOff',
          () => setHidden(!post.hiddenFromProfile),
        ));
        sheet.appendChild(item(t('cardgen.action'), 'image', () => openPostToCard(post)));
        if (state.user?.canPinHome) {
          sheet.appendChild(item(
            post.pinnedHome ? t('post.unpinHome') : t('post.pinHome'),
            'pin',
            () => setPinned(!post.pinnedHome),
          ));
        }
        box.appendChild(sheet);
      });
    });
    return btn;
  };

  async function setHidden(hidden) {
    try {
      await api.setPostVisibility(post.id, hidden);
      post.hiddenFromProfile = hidden;
      toast(t(hidden ? 'post.removedFromPosts' : 'post.shownInPosts'), 'success');
      onHiddenChange?.(post, hidden);
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function setPinned(pinned) {
    try {
      if (pinned) await api.pinHome(post.id);
      else await api.unpinHome(post.id);
      post.pinnedHome = pinned;
      paintPinned();
      toast(t(pinned ? 'post.pinnedToast' : 'post.unpinnedToast'), 'success');
      onPinnedChange?.(post, pinned);
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  const pinnedBadge = el('div', { class: 'post-pinned' },
    icon('pin', 'sm'), el('span', { text: t('post.pinnedHome') }));
  function paintPinned() {
    pinnedBadge.style.display = post.pinnedHome ? '' : 'none';
    card.classList.toggle('is-pinned', !!post.pinnedHome);
  }
  paintPinned();

  /* A three-dot menu for other people's posts. It holds the creator-only
     "Pin to Home" action (the verified creator can feature any user's post),
     repost, and muting. Muting hides their posts from the viewer's feed; it is
     private and never blocks them. */
  const postMenu = () => {
    if (!state.user || post.author.deleted || post.author.id === state.user.id) return null;
    let muted = false;
    const btn = el('button', {
      class: 'icon-btn plain', type: 'button',
      'aria-label': t('card.options'), title: t('card.options'),
    }, icon('dots'));
    btn.addEventListener('click', () => {
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' },
          el('h2', {}, icon('dots', 'sm'), ' ', `@${post.author.username}`),
        ));
        const sheet = el('div', { class: 'sheet' });
        // The verified creator can feature any user's post on Home.
        if (state.user?.canPinHome) {
          sheet.appendChild(el('button', {
            class: 'sheet-item', type: 'button',
            onClick: () => { close(); setPinned(!post.pinnedHome); },
          }, icon('pin', 'sm'), el('span', { text: post.pinnedHome ? t('post.unpinHome') : t('post.pinHome') })));
        }
        sheet.appendChild(el('button', {
          class: 'sheet-item', type: 'button',
          onClick: () => {
            close();
            repostSheet(post, updateRepost);
          },
        }, icon('repost', 'sm'), el('span', { text: t('repost.action') })));
        sheet.appendChild(el('button', {
          class: 'sheet-item', type: 'button',
          onClick: async () => {
            close();
            try {
              if (muted) {
                await api.unmuteUser(post.author.username);
                muted = false;
                toast(t('mute.unmutedToast', { username: post.author.username }), 'success');
              } else {
                await api.muteUser(post.author.username);
                muted = true;
                toast(t('mute.mutedToast', { username: post.author.username }), 'success');
              }
            } catch (error) {
              toast(error.message, 'error');
            }
          },
        }, icon(muted ? 'volume' : 'volumeOff', 'sm'), el('span', { text: muted ? t('mute.unmute') : t('mute.action') })));
        sheet.appendChild(el('button', {
          class: 'sheet-item', type: 'button',
          onClick: () => { close(); openPostToCard(post); },
        }, icon('image', 'sm'), el('span', { text: t('cardgen.action') })));
        sheet.appendChild(el('button', {
          class: 'sheet-item danger', type: 'button',
          onClick: () => {
            close();
            const caption = typeof post.caption === 'string' ? post.caption.trim().slice(0, 100) : '';
            openReportDialog({ targetType: 'post', targetId: post.id, label: caption });
          },
        }, icon('flag', 'sm'), el('span', { text: t('report.thisPost') })));
        box.appendChild(sheet);
      });
    });
    return btn;
  };

  // An image post may carry an optional music clip; its compact mark sits in the
  // header beside the username and shows only the title, artist and play/pause.
  // It is a direct child of the header (not of the narrow name column) so that on
  // small screens it can take a full-width row of its own instead of being
  // squeezed into the width left over beside the username.
  const musicChipSlot = el('span', { class: 'music-head-slot' });
  // The carousel position dashes live on their own full-width row of the header
  // (see `.post-head.has-carousel`), never inside the narrow name column where
  // long names and the author's edit/delete buttons used to squeeze them.
  const carouselDashesSlot = isCarousel ? el('span', { class: 'carousel-dashes-slot' }) : null;

  const head = el('div', { class: `post-head${isCarousel ? ' has-carousel' : ''}` },
    avatar(post.author, 42),
    el('div', { class: 'who' },
      el('span', { class: 'name-row' },
        post.author.deleted
          ? el('span', { class: 'name-text', text: authorName(post.author) })
          : el('a', { href: `#/u/${encodeURIComponent(post.author.username)}`, text: authorName(post.author) }),
        flowerBadge(post.author),
        creatorBadge(post.author),
      ),
      el('span', { class: 'meta' },
        post.author.deleted ? null : el('span', { class: 'handle', text: `@${post.author.username}` }),
        post.author.deleted ? null : ' · ',
        el('span', { text: timeAgo(post.createdAt) }),
        collabAttribution(post),
      ),
    ),
    musicChipSlot,
    el('div', { class: 'spacer' }),
    state.user && post.author.id === state.user.id ? ownerActions() : postMenu(),
    carouselDashesSlot,
  );

  function paintMusicChip() {
    clear(musicChipSlot);
    const hasMusic = !!(post.image && post.music);
    head.classList.toggle('has-music', hasMusic);
    if (hasMusic) {
      musicChipSlot.appendChild(musicHeaderChip(post.music, {
        id: `post:${post.id}`,
        source: { kind: 'post', path: `/p/${post.id}` },
        onError: () => toast(t('music.playError'), 'error'),
      }));
    }
  }
  paintMusicChip();

  const mediaImg = !isNote && !isMusic && !isCarousel && !isVideo ? el('img', {
    src: post.image,
    alt: post.caption || t('card.photoBy', { name: authorName(post.author) }),
    loading: 'lazy',
    decoding: 'async',
  }) : null;
  let media = null;
  if (isMusic) {
    media = musicPostBody(post);
  } else if (isVideo) {
    const player = postVideoPlayer(post.video, {
      poster: post.image,
      caption: post.caption,
      className: 'post-media post-video',
      autoplay: true,
    });
    const covered = !!(post.spoiler && post.spoiler.enabled);
    media = covered
      ? withSpoiler(player, { label: spoilerLabelText(post), key: sessionKey(post.id, 'video') })
      : player;
    media = withWeather(media, post.weather);
  } else if (!isNote && !isPoll) {
    if (isCarousel) {
      media = carouselViewer(post, slides, carouselDashesSlot);
    } else {
      const anchor = el('a', { class: 'post-media', href: `#/p/${post.id}`, 'aria-label': t('card.open') }, mediaImg);
      const covered = (post.spoiler && post.spoiler.enabled) || (slides[0] && slides[0].spoiler);
      media = covered
        ? withSpoiler(anchor, { label: spoilerLabelText(post), key: sessionKey(post.id, (slides[0] && slides[0].id) ?? 0) })
        : anchor;
    }
    media = withWeather(media, post.weather);
  }

  const captionPreviews = !post.previewDisabled && state.user?.linkPreviews !== false;
  const quoteSlot = el('div', { class: 'post-quote-slot' });
  function paintQuote() {
    clear(quoteSlot);
    const node = quoteCard(post.quote);
    if (node) quoteSlot.appendChild(node);
    quoteSlot.style.display = node ? '' : 'none';
  }
  paintQuote();
  const noteTextEl = isNote
    ? el('p', { class: 'note-text', hidden: !post.caption }, post.caption
        ? renderRichText(post.caption, { previews: captionPreviews })
        : null)
    : null;
  const noteLabelEl = isNote
    ? el('div', { class: 'note-label', hidden: !post.caption }, icon('pencil', 'sm'), t('note.label'))
    : null;
  const note = isNote
    ? el('div', { class: 'post-note' },
        noteLabelEl,
        noteTextEl,
        quoteSlot,
      )
    : null;
  const noteNode = note && post.spoiler && post.spoiler.enabled
    ? withSpoiler(note, { label: spoilerLabelText(post), key: sessionKey(post.id, 'note') })
    : note;

  // A long-form post renders as a preview card in feeds and as the full,
  // typographic reader on the post page. The same post row, likes and comments
  // back both views.
  const articleSlot = isArticle ? el('div', { class: `article-slot${full ? ' article-full' : ''}` }) : null;
  function paintArticle() {
    if (!articleSlot) return;
    clear(articleSlot);
    if (full) {
      articleSlot.appendChild(el('h1', {
        class: 'article-title', dir: 'auto', text: post.article.title || t('article.untitled'),
      }));
      articleSlot.appendChild(renderArticle(post.article.body));
    } else {
      articleSlot.appendChild(articlePreview(post));
    }
  }
  paintArticle();

  const actions = el('div', { class: 'post-actions' }, likeBtn, commentBtn, repostBtn, quoteBtn, shareBtn);

  const captionSlot = el('div', { class: 'caption-slot' });
  function paintCaption() {
    clear(captionSlot);
    if (!isNote && post.caption) {
      captionSlot.appendChild(el('p', { class: 'post-caption' },
        el('a', { class: 'caption-user', href: `#/u/${encodeURIComponent(post.author.username)}`, text: post.author.username }),
        ' ',
        el('span', { class: 'caption-text', dir: 'auto' }, renderRichText(post.caption, { previews: captionPreviews })),
      ));
    }
  }
  paintCaption();

  const commentsOff = el('span', { class: 'post-comments-off' },
    icon('commentsOff', 'sm'), t('post.commentsOff'));
  function paintCommentsIndicator() {
    commentsOff.style.display = post.commentsEnabled === false ? '' : 'none';
  }
  paintCommentsIndicator();

  const viewCommentsBtn = el('button', {
    class: 'view-comments', type: 'button', onClick: () => navigate(`/p/${post.id}`),
  });
  function paintViewComments() {
    viewCommentsBtn.textContent = t('post.viewAll', { count: formatNumber(post.commentCount || 0) });
    viewCommentsBtn.style.display = post.commentCount > 0 ? '' : 'none';
  }
  paintViewComments();
  // The post view updates the shared count after adding or deleting a comment.
  card.addEventListener('comments:count', paintViewComments);

  let contextNode = contextBlock(post);
  const weatherSlot = el('span', { class: 'weather-slot' });
  function paintWeather() {
    clear(weatherSlot);
    const chip = post.weather ? weatherChip(post.weather, { compact: true }) : null;
    if (chip) weatherSlot.appendChild(chip);
  }
  paintWeather();

  const locationSlot = el('span', { class: 'post-location-slot' });
  function paintLocation() {
    clear(locationSlot);
    const chip = post.location ? locationChip(post.location) : null;
    if (chip) locationSlot.appendChild(chip);
    locationSlot.style.display = chip ? '' : 'none';
  }
  paintLocation();

  const dnaNode = postDnaPanel(post);
  const body = el('div', { class: 'post-body' },
    el('div', { class: 'row wrap post-stats' }, likeCountBtn, repostCountEl, commentsOff, weatherSlot, locationSlot),
    captionSlot,
    isNote ? null : quoteSlot,
    contextNode,
    viewCommentsBtn,
    dnaNode,
    el('p', { class: 'post-time', text: fullDate(post.createdAt) }),
  );

  if (isArticle) card.append(pinnedBadge, head, articleSlot, actions, body);
  else if (isNote) card.append(pinnedBadge, head, noteNode, actions, body);
  else if (isPoll) {
    // Tapping the poll body opens the post; tapping an option or the vote
    // button is handled by the widget itself and never navigates.
    const pollBlock = el('div', {
      class: 'post-poll',
      onClick: (event) => {
        if (event.target.closest('button')) return;
        navigate(`/p/${post.id}`);
      },
    }, pollWidget(post.pollId).node);
    card.append(pinnedBadge, head, pollBlock, actions, body);
  } else card.append(pinnedBadge, head, media, actions, body);
  return card;
}

/** A square thumbnail for grids. `reposted` adds only the small repost mark
 *  used on profiles, so a repost stays visually identical to an original.
 *  A text note that contains a URL becomes a square link preview instead of
 *  showing the raw URL. */
export function gridItem(post, { reposted = false, onClick } = {}) {
  const isMusic = !!post.music && !post.image;
  const isNote = !post.image && !isMusic;
  const isPoll = !!post.pollId;
  if (post.article) return articleGridItem(post, { reposted });
  if (isMusic) return musicGridItem(post, { reposted });
  const slides = postSlides(post);
  const covered = (post.spoiler && post.spoiler.enabled) || (slides[0] && slides[0].spoiler);
  const linkUrl = isNote && !isPoll ? firstUrl(post.caption) : null;
  if (isPoll) return pollGridItem(post, { reposted });
  if (linkUrl) return linkGridItem(post, linkUrl, { reposted });
  const hasVideo = !!(post.video && post.video.url);
  return el('button', {
    class: `grid-item${isNote ? ' grid-note' : ''}${covered ? ' is-spoiled' : ''}${hasVideo ? ' grid-video' : ''}`,
    type: 'button',
    'aria-label': post.caption || (post.quote ? t('quote.onlyLabel') : t('card.open')),
    onClick: onClick || (() => navigate(`/p/${post.id}`)),
  },
    isNote
      ? (post.caption
          ? el('span', { class: 'grid-note-text', text: post.caption })
          : post.quote
            ? el('span', { class: 'grid-quote-mark', 'aria-hidden': 'true' }, icon('quote', 'sm'))
            : el('span', { class: 'grid-note-text', text: '' }))
      : applyCrop(el('img', { src: post.image, alt: '', loading: 'lazy', decoding: 'async' }), post.coverCrop),
    covered
      ? el('span', { class: 'grid-spoiler', 'aria-label': spoilerLabelText(post) }, icon('lock', 'sm'))
      : null,
    reposted
      ? el('span', {
          class: 'grid-repost-flag', role: 'img', 'aria-label': t('repost.label'),
        }, icon('repost', 'sm'))
      : null,
    slides.length > 1
      ? el('span', { class: 'grid-carousel-badge' }, icon('images', 'sm'), formatNumber(slides.length))
      : null,
    hasVideo ? videoGridBadge() : null,
    el('span', { class: 'grid-overlay' },
      el('span', {
        class: 'grid-like-count',
        onClick: (event) => {
          event.stopPropagation();
          openLikesModal(post.id);
        },
      }, icon(reactionIcon(), 'sm'), formatNumber(post.likeCount)),
      el('span', {}, icon('chat', 'sm'), formatNumber(post.commentCount)),
    ),
  );
}

/** The hover overlay shared by every profile grid tile: the like count (a click
 *  opens the likes list) and the comment count. */
function gridStatsOverlay(post) {
  return el('span', { class: 'grid-overlay' },
    el('span', {
      class: 'grid-like-count',
      onClick: (event) => {
        event.stopPropagation();
        openLikesModal(post.id);
      },
    }, icon(reactionIcon(), 'sm'), formatNumber(post.likeCount)),
    el('span', {}, icon('chat', 'sm'), formatNumber(post.commentCount)),
  );
}

/** Square article tile for the profile grid. It keeps the existing square cell
 *  and opens the internal reader: the article mark, a clamped headline (a clean
 *  ellipsis, never a mid-line cut) and the type label. The complete title stays
 *  available as the tile tooltip and in the opened post, so nothing grows the
 *  post or pushes the grid around. */
function articleGridItem(post, { reposted = false } = {}) {
  const title = post.article.title || t('article.untitled');
  return el('button', {
    class: 'grid-item grid-article',
    type: 'button',
    'aria-label': title,
    title,
    onClick: () => navigate(`/p/${post.id}`),
  },
    el('span', { class: 'grid-article-body' },
      el('span', { class: 'grid-article-head' },
        el('span', { class: 'grid-article-icon' }, icon('article', 'sm')),
        el('span', { class: 'grid-article-tag' }, t('article.label')),
      ),
      el('span', { class: 'grid-article-title', dir: 'auto', text: title }),
    ),
    reposted
      ? el('span', {
          class: 'grid-repost-flag', role: 'img', 'aria-label': t('repost.label'),
        }, icon('repost', 'sm'))
      : null,
    gridStatsOverlay(post),
  );
}

function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./i, ''); } catch { return url; }
}

/** First letter of a domain, used as a dependable pixel "favicon". */
function monogramOf(value) {
  const text = String(value || '').replace(/^www\./i, '').trim();
  return text ? text[0].toUpperCase() : '?';
}

/** Square poll tile for the profile grid. It opens the internal post. */
function pollGridItem(post, { reposted = false } = {}) {
  return el('button', {
    class: 'grid-item grid-poll',
    type: 'button',
    'aria-label': t('poll.label'),
    title: t('poll.label'),
    onClick: () => navigate(`/p/${post.id}`),
  },
    el('span', { class: 'grid-poll-icon' }, icon('poll')),
    el('span', { class: 'grid-poll-label', text: t('poll.label') }),
    reposted
      ? el('span', { class: 'grid-repost-flag', role: 'img', 'aria-label': t('repost.label') }, icon('repost', 'sm'))
      : null,
    el('span', { class: 'grid-overlay' },
      el('span', {
        class: 'grid-like-count',
        onClick: (event) => {
          event.stopPropagation();
          openLikesModal(post.id);
        },
      }, icon(reactionIcon(), 'sm'), formatNumber(post.likeCount)),
      el('span', {}, icon('chat', 'sm'), formatNumber(post.commentCount)),
    ),
  );
}

/** Square Music Post tile for the profile grid: prominent artwork (or a
 *  pixel music mark), the title/artist, and the shared stats overlay. It opens
 *  the internal post, exactly like the other tiles. */
function musicGridItem(post, { reposted = false } = {}) {
  const music = post.music || {};
  const title = music.title || t('music.untitled');
  return el('button', {
    class: 'grid-item grid-music',
    type: 'button',
    'aria-label': title,
    title,
    onClick: () => navigate(`/p/${post.id}`),
  },
    music.cover
      ? el('img', { class: 'grid-music-art', src: music.cover, alt: '', loading: 'lazy', decoding: 'async' })
      : el('span', { class: 'grid-music-art grid-music-fallback' }, icon('music')),
    el('span', { class: 'grid-music-scrim', 'aria-hidden': 'true' }),
    el('span', { class: 'grid-music-body' },
      el('span', { class: 'grid-music-badge' }, icon('music', 'sm')),
      el('span', { class: 'grid-music-title', dir: 'auto', text: title }),
      music.artist ? el('span', { class: 'grid-music-artist', dir: 'auto', text: music.artist }) : null,
    ),
    reposted
      ? el('span', { class: 'grid-repost-flag', role: 'img', 'aria-label': t('repost.label') }, icon('repost', 'sm'))
      : null,
    gridStatsOverlay(post),
  );
}

/** Square link tile for the profile grid. It keeps the existing square cell and
 *  the whole tile opens the internal .twenty post (never the external site); the
 *  external link opens only from the preview card inside the opened post, and
 *  the raw URL is never tile text.
 *
 *  When the page has artwork, the complete picture is shown in the square cell
 *  (`object-fit: contain`) over a softly blurred copy of itself, with a gradient
 *  scrim so an overlaid title stays legible. Without artwork the tile becomes a
 *  centred text card. */
function linkGridItem(post, url, { reposted = false } = {}) {
  const domain = domainOf(url);
  const monogram = el('span', { class: 'grid-link-monogram', 'aria-hidden': 'true', text: monogramOf(domain) });
  const favicon = el('span', { class: 'grid-link-favicon' });
  const domainEl = el('span', { class: 'grid-link-domain', dir: 'ltr', text: domain });
  const titleEl = el('span', { class: 'grid-link-title', dir: 'auto', text: domain });
  const descEl = el('span', { class: 'grid-link-desc', dir: 'auto' });
  const media = el('span', { class: 'grid-link-media' });
  const blur = el('span', { class: 'grid-link-media-bg', 'aria-hidden': 'true' });
  const scrim = el('span', { class: 'grid-link-scrim', 'aria-hidden': 'true' });
  const badge = el('span', { class: 'grid-link-badge', 'aria-hidden': 'true' }, icon('link', 'sm'));
  // The title/description live in their own block wrapper so `-webkit-line-clamp`
  // actually applies: a clamped box that is itself a flex item is blockified by
  // the browser and would silently lose its ellipsis.
  const text = el('span', { class: 'grid-link-text' }, titleEl, descEl);
  const content = el('span', { class: 'grid-link-content' },
    monogram,
    text,
    el('span', { class: 'grid-link-brand' }, favicon, domainEl),
  );
  const tile = el('button', {
    class: 'grid-item grid-link',
    type: 'button',
    'aria-label': t('post.openPost'),
    title: t('post.openPost'),
  },
    media,
    blur,
    scrim,
    content,
    badge,
    reposted
      ? el('span', { class: 'grid-repost-flag', role: 'img', 'aria-label': t('repost.label') }, icon('repost', 'sm'))
      : null,
    gridStatsOverlay(post),
  );
  // Internal navigation only. The external destination lives inside the post.
  tile.addEventListener('click', () => navigate(`/p/${post.id}`));

  const setFaviconMonogram = (name) => {
    favicon.replaceChildren(el('span', { class: 'grid-link-favicon-mono', text: monogramOf(name) }));
  };

  // No `isConnected` guard: the profile builds this tile before the section is
  // appended, and a warm preview cache can resolve in the same microtask — the
  // tile is still the element that gets appended, so populating it now is
  // correct and anything later is a no-op.
  getLinkPreview(url).then((data) => {
    if (!data || !data.ok) { setFaviconMonogram(domain); return; }
    if (data.siteName) {
      domainEl.textContent = data.siteName;
      monogram.textContent = monogramOf(data.siteName);
    }
    if (data.title) { titleEl.textContent = data.title; tile.title = data.title; }
    if (data.description) descEl.textContent = data.description;
    if (data.image) {
      blur.style.backgroundImage = cssUrl(data.image);
      const img = el('img', {
        src: data.image, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
      });
      img.addEventListener('load', () => { img.classList.add('ready'); tile.classList.add('has-image'); });
      img.addEventListener('error', () => {
        img.remove();
        blur.style.backgroundImage = '';
        tile.classList.remove('has-image');
      });
      media.appendChild(img);
    }
    if (data.favicon) {
      const iconImg = el('img', {
        src: `/api/link-icon?url=${encodeURIComponent(data.favicon)}`,
        alt: '', loading: 'lazy', referrerpolicy: 'no-referrer',
      });
      iconImg.addEventListener('error', () => { iconImg.remove(); setFaviconMonogram(data.siteName || domain); });
      favicon.appendChild(iconImg);
    } else {
      setFaviconMonogram(data.siteName || domain);
    }
  }).catch(() => { setFaviconMonogram(domain); });
  return tile;
}

/**
 * A repost as a feed item: the resharer is shown first, with an optional note,
 * then the untouched original post. Likes and comments still belong to the
 * original, so interacting with the embedded card behaves exactly as before.
 */
export function repostCard(repost, { onDeleted, onCommentsChange } = {}) {
  const reposter = repost.reposter || {};
  const card = el('article', {
    class: 'post frame repost-card',
    dataset: { repostId: String(repost.repostId || '') },
  });

  const who = reposter.deleted
    ? el('span', { class: 'repost-by', text: authorName(reposter) })
    : el('a', { class: 'repost-by', href: `#/u/${encodeURIComponent(reposter.username)}`, text: authorName(reposter) });

  card.appendChild(el('div', { class: 'repost-head' },
    icon('repost', 'sm'),
    avatar(reposter, 28),
    who,
    flowerBadge(reposter),
    creatorBadge(reposter),
    el('span', { class: 'repost-label', text: t('repost.label') }),
    el('span', { class: 'spacer' }),
    el('span', { class: 'repost-when', text: timeAgo(repost.repostedAt) }),
  ));

  if (repost.note) {
    card.appendChild(el('p', { class: 'repost-note', dir: 'auto', text: repost.note }));
  }

  card.appendChild(el('div', { class: 'repost-embed' },
    postCard(repost.post, { onDeleted, onCommentsChange })));
  return card;
}
