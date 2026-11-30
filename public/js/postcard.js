import { el, icon, avatar, timeAgo, fullDate, toast, confirmDialog, creatorBadge, openModal, clear } from './ui.js';
import { api } from './api.js';
import { state, navigate } from './store.js';
import { optimizeImage, MAX_UPLOAD_BYTES } from './img.js';
import { t, formatNumber } from './i18n.js';
import { getReaction, reactionIcon, reactionFills } from './reactions.js';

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
  const name = post.author.displayName || post.author.username;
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

/**
 * Modal for editing your own post: change the caption/note text, and (for
 * photos) optionally swap in a new image. Resolves with the updated post, or
 * null if cancelled.
 */
function editPostDialog(post) {
  return new Promise((resolve) => {
    const isNote = !post.image;
    const textarea = el('textarea', { class: 'edit-caption', maxlength: isNote ? '280' : '500' });
    textarea.value = post.caption || '';
    const errorBox = el('div');
    let newImage = null;
    let busy = false;
    let settled = false;

    let picker = null;
    if (!isNote) {
      const fileInput = el('input', { type: 'file', accept: 'image/*', class: 'sr-only' });
      const picked = el('span', { class: 'muted', text: t('edit.noChange') });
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
          newImage = { ...optimized, name: file.name };
          picked.textContent = file.name;
          errorBox.replaceChildren();
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
        }
      });
      picker = el('div', { class: 'row wrap' }, chooseBtn, picked, fileInput);
    }

    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    openModal((box, close) => {
      box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t('edit.title') })));
      box.appendChild(el('div', { class: 'field' },
        el('label', { text: isNote ? t('edit.captionNote') : t('edit.caption') }),
        textarea,
      ));
      if (picker) box.appendChild(el('div', { class: 'field' }, el('label', { text: t('edit.photo') }), picker));
      box.appendChild(errorBox);

      const saveBtn = el('button', { class: 'btn btn-primary', type: 'button' }, t('edit.save'));
      saveBtn.addEventListener('click', async () => {
        if (busy) return;
        const text = textarea.value;
        if (isNote && !text.trim()) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: t('err.noteEmpty') }));
          return;
        }
        busy = true;
        saveBtn.disabled = true;
        try {
          let payload;
          if (newImage) {
            payload = new FormData();
            payload.append('image', newImage.blob, newImage.name);
            payload.append('caption', text);
            if (newImage.width) payload.append('width', String(newImage.width));
            if (newImage.height) payload.append('height', String(newImage.height));
          } else {
            payload = { caption: text };
          }
          const { post: updated } = await api.editPost(post.id, payload);
          toast(t('edit.saved'), 'success');
          finish(updated);
          close();
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
          busy = false;
          saveBtn.disabled = false;
        }
      });

      box.appendChild(el('div', { class: 'modal-actions' },
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
        saveBtn,
      ));
    }, { onClose: () => finish(null) });
  });
}

/** A single post card used by the feed, profiles and post pages. */
export function postCard(post, { onDeleted } = {}) {
  const card = el('article', { class: 'post frame' });
  const isNote = !post.image;

  let liked = post.liked;
  let likeCount = post.likeCount;

  const likeCountEl = el('b', { class: 'count' });
  const likeBtn = el('button', {
    class: 'action-btn', type: 'button',
    'aria-label': t('card.likeAria'),
    dataset: { reaction: getReaction() },
  }, icon(reactionIcon()));
  const commentBtn = el('button', { class: 'action-btn', type: 'button', 'aria-label': t('card.viewCommentsAria') }, icon('chat'));
  const shareBtn = el('button', { class: 'action-btn', type: 'button', 'aria-label': t('card.shareAria'), title: t('card.shareAria') }, icon('share'));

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
  };
  paint();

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
      const updated = await editPostDialog(post);
      if (updated) applyUpdate(updated);
    });
    return btn;
  };

  /** Reflect an edited post in the DOM without rebuilding the whole card. */
  const applyUpdate = (updated) => {
    post.image = updated.image;
    post.caption = updated.caption;
    if (isNote) {
      if (noteTextEl) noteTextEl.textContent = updated.caption;
    } else {
      if (updated.image && mediaImg) {
        mediaImg.src = updated.image;
        mediaImg.alt = updated.caption || t('card.photoBy', { name: post.author.displayName || post.author.username });
      }
      paintCaption();
    }
  };

  const ownerActions = () => el('div', { class: 'owner-actions' }, editButton(), deleteButton());

  const head = el('div', { class: 'post-head' },
    avatar(post.author, 42),
    el('div', { class: 'who' },
      el('span', { class: 'name-row' },
        el('a', { href: `#/u/${encodeURIComponent(post.author.username)}`, text: post.author.displayName || post.author.username }),
        creatorBadge(post.author),
      ),
      el('span', { class: 'meta' },
        el('span', { class: 'handle', text: `@${post.author.username}` }),
        ' · ',
        el('span', { text: timeAgo(post.createdAt) }),
      ),
    ),
    el('div', { class: 'spacer' }),
    state.user && post.author.id === state.user.id ? ownerActions() : null,
  );

  const mediaImg = isNote ? null : el('img', {
    src: post.image,
    alt: post.caption || t('card.photoBy', { name: post.author.displayName || post.author.username }),
    loading: 'lazy',
    decoding: 'async',
  });
  const media = isNote ? null : el('a', { class: 'post-media', href: `#/p/${post.id}`, 'aria-label': t('card.open') }, mediaImg);

  const noteTextEl = isNote ? el('p', { class: 'note-text', text: post.caption }) : null;
  const note = isNote
    ? el('div', { class: 'post-note' },
        el('div', { class: 'note-label' }, icon('pencil', 'sm'), t('note.label')),
        noteTextEl,
      )
    : null;

  const actions = el('div', { class: 'post-actions' }, likeBtn, commentBtn, shareBtn);

  const captionSlot = el('div', { class: 'caption-slot' });
  function paintCaption() {
    clear(captionSlot);
    if (!isNote && post.caption) {
      captionSlot.appendChild(el('p', { class: 'post-caption' },
        el('a', { class: 'caption-user', href: `#/u/${encodeURIComponent(post.author.username)}`, text: post.author.username }),
        el('span', { class: 'caption-text', dir: 'auto', text: post.caption }),
      ));
    }
  }
  paintCaption();

  const body = el('div', { class: 'post-body' },
    el('div', { class: 'row' }, likeCountEl),
    captionSlot,
    post.commentCount > 0
      ? el('button', { class: 'view-comments', type: 'button', onClick: () => navigate(`/p/${post.id}`) },
          t('post.viewAll', { count: formatNumber(post.commentCount) }))
      : null,
    el('p', { class: 'post-time', text: fullDate(post.createdAt) }),
  );

  if (isNote) card.append(head, note, actions, body);
  else card.append(head, media, actions, body);
  return card;
}

/** A square thumbnail for grids. */
export function gridItem(post) {
  const isNote = !post.image;
  return el('button', {
    class: `grid-item${isNote ? ' grid-note' : ''}`,
    type: 'button',
    'aria-label': post.caption || t('card.open'),
    onClick: () => navigate(`/p/${post.id}`),
  },
    isNote
      ? el('span', { class: 'grid-note-text', text: post.caption })
      : el('img', { src: post.image, alt: '', loading: 'lazy', decoding: 'async' }),
    el('span', { class: 'grid-overlay' },
      el('span', {}, icon(reactionIcon(), 'sm'), formatNumber(post.likeCount)),
      el('span', {}, icon('chat', 'sm'), formatNumber(post.commentCount)),
    ),
  );
}