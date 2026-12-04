import {
  el, icon, clear, spinner, avatar, timeAgo, toast, emptyState, creatorBadge, authorName,
} from '../ui.js';
import { api } from '../api.js';
import { state, navigate } from '../store.js';
import { postCard } from '../postcard.js';
import { t, formatNumber } from '../i18n.js';
import { renderRichText } from '../rich.js';

export async function renderPost(mount, { id }) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(el('button', {
    class: 'btn btn-ghost sm', type: 'button', style: { marginBottom: '1rem' },
    onClick: () => (history.length > 1 ? history.back() : navigate('/')),
  }, icon('back', 'sm'), t('post.back')));
  mount.appendChild(wrap);

  const content = el('div');
  wrap.appendChild(content);
  content.appendChild(spinner());

  let post;
  try {
    ({ post } = await api.post(id));
  } catch (error) {
    clear(content);
    content.appendChild(emptyState('close', t('post.notAvailable'), error.message));
    return;
  }

  const card = postCard(post, {
    onDeleted: () => navigate('/'),
    onCommentsChange: (enabled) => syncComposer(enabled),
  });
  content.replaceChildren(card);

  /* ------------------------------------------------------------------ */
  /* Comments                                                            */
  /* ------------------------------------------------------------------ */

  const commentsBox = el('section', { class: 'frame', style: { padding: '1rem', marginTop: '1rem' } });
  const headingCount = el('span', { class: 'muted comment-heading-count' });
  commentsBox.appendChild(el('h2', { class: 'grid-title' },
    icon('chat'), t('post.comments'), headingCount));
  const commentsList = el('div', { class: 'comments' });
  commentsBox.appendChild(commentsList);
  content.appendChild(commentsBox);

  /** @type {Array<any>} */
  let comments = [];
  let byId = new Map();
  /** Thread roots whose replies are currently expanded. */
  const expanded = new Set();
  let replyTarget = null;

  const replyTargetBox = el('div', { class: 'reply-target', style: { display: 'none' } });
  const commentInput = el('textarea', {
    class: 'content-input', dir: 'auto', rows: '1',
    placeholder: t('post.addComment'), maxlength: '500', 'aria-label': t('post.addCommentAria'),
  });
  const sendBtn = el('button', { class: 'btn btn-primary', type: 'button' }, icon('send', 'sm'), t('action.post'));
  const composer = el('div', { class: 'reply-composer mt' },
    replyTargetBox,
    el('div', { class: 'comment-form' },
      avatar(state.user, 36),
      el('div', { style: { flex: '1' } }, commentInput),
      sendBtn,
    ),
  );
  const disabledNotice = el('div', { class: 'comments-disabled', style: { display: 'none' } },
    icon('commentsOff'),
    el('span', { text: t('post.commentsDisabled') }),
  );
  commentsBox.append(disabledNotice, composer);

  function paintCount() {
    headingCount.textContent = post.commentCount ? ` (${formatNumber(post.commentCount)})` : '';
    card.dispatchEvent(new CustomEvent('comments:count'));
  }
  paintCount();

  function displayName(user) {
    return authorName(user);
  }

  function replyToggleText(count, open) {
    if (open) return t('post.hideReplies');
    return t(count === 1 ? 'post.viewRepliesOne' : 'post.viewReplies', { count: formatNumber(count) });
  }

  function paintReplyTarget() {
    clear(replyTargetBox);
    if (!replyTarget) {
      replyTargetBox.style.display = 'none';
      commentInput.placeholder = t('post.addComment');
      commentInput.setAttribute('aria-label', t('post.addCommentAria'));
      return;
    }
    replyTargetBox.style.display = '';
    replyTargetBox.append(
      icon('reply', 'sm'),
      el('span', {}, t('post.replyTo', { name: displayName(replyTarget.author) })),
      el('button', {
        class: 'reply-cancel', type: 'button', onClick: cancelReply,
      }, icon('close', 'sm'), t('post.cancelReply')),
    );
    commentInput.placeholder = t('post.replyPlaceholder');
    commentInput.setAttribute('aria-label', t('post.replyAria'));
  }

  function cancelReply() {
    replyTarget = null;
    paintReplyTarget();
  }

  function beginReply(comment) {
    if (post.commentsEnabled === false) return;
    replyTarget = comment;
    paintReplyTarget();
    composer.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => commentInput.focus(), 0);
  }

  /** Show or hide the composer and disabled notice, then repaint reply actions. */
  function syncComposer(enabled) {
    if (!enabled) cancelReply();
    composer.style.display = enabled ? '' : 'none';
    disabledNotice.style.display = enabled ? 'none' : '';
    renderComments();
  }

  function commentLikeControl(comment) {
    let liked = !!comment.liked;
    let likeCount = Number(comment.likeCount) || 0;
    let busy = false;

    const btn = el('button', { type: 'button', class: 'comment-action' });
    function paintLike() {
      btn.classList.toggle('liked', liked);
      btn.setAttribute('aria-pressed', String(liked));
      btn.setAttribute('aria-label', t(liked ? 'post.unlikeComment' : 'post.likeComment'));
      btn.setAttribute('title', t(liked ? 'post.unlikeComment' : 'post.likeComment'));
      clear(btn);
      btn.appendChild(icon('heart', 'sm'));
      if (likeCount > 0) {
        btn.appendChild(el('span', {
          class: 'comment-like-count',
          text: t(likeCount === 1 ? 'post.commentLikesOne' : 'post.commentLikesMany', {
            count: formatNumber(likeCount),
          }),
        }));
      }
    }
    paintLike();

    btn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      const prevLiked = liked;
      const prevCount = likeCount;
      liked = !liked;
      likeCount = Math.max(0, likeCount + (liked ? 1 : -1));
      paintLike();
      btn.disabled = true;
      try {
        const result = await api.likeComment(comment.id, liked);
        liked = !!result.liked;
        likeCount = Number(result.likeCount) || 0;
        comment.liked = liked;
        comment.likeCount = likeCount;
      } catch (error) {
        liked = prevLiked;
        likeCount = prevCount;
        toast(error.message, 'error');
      } finally {
        busy = false;
        btn.disabled = false;
        paintLike();
      }
    });
    return btn;
  }

  function commentNode(comment, isReply) {
    const canDelete = state.user
      && (state.user.id === comment.author.id || state.user.id === post.author.id);
    const target = comment.parentId ? byId.get(comment.parentId) : null;

    const body = el('div', { class: 'comment-body', dir: 'auto' }, renderRichText(comment.body));
    const bubble = el('div', { class: 'bubble' });

    if (isReply && target) {
      bubble.appendChild(el('div', { class: 'reply-to-line' },
        icon('reply', 'sm'),
        el('span', { text: t('post.replyTo', { name: displayName(target.author) }) }),
      ));
    }
    bubble.appendChild(body);

    const actions = el('div', { class: 'comment-actions' }, commentLikeControl(comment));
    if (post.commentsEnabled !== false) {
      actions.appendChild(el('button', {
        class: 'comment-action', type: 'button',
        'aria-label': t('post.replyTo', { name: displayName(comment.author) }),
        title: t('post.reply'),
        onClick: () => beginReply(comment),
      }, icon('reply', 'sm'), t('post.reply')));
    }

    bubble.appendChild(el('div', { class: 'comment-meta' },
      el('span', { class: 'name-row' },
        comment.author.deleted
          ? el('span', { class: 'name', text: displayName(comment.author) })
          : el('a', {
              class: 'name',
              href: `#/u/${encodeURIComponent(comment.author.username)}`,
              text: displayName(comment.author),
            }),
        creatorBadge(comment.author),
      ),
      el('span', { text: timeAgo(comment.createdAt) }),
      canDelete ? el('button', {
        class: 'rm', type: 'button',
        onClick: async () => {
          try {
            const result = await api.deleteComment(comment.id);
            const removed = Array.isArray(result.deleted) ? result.deleted.length : 1;
            post.commentCount = Math.max(0, post.commentCount - removed);
            toast(t('post.commentRemoved'), 'success');
            await reloadComments();
            paintCount();
          } catch (error) {
            toast(error.message, 'error');
          }
        },
      }, t('action.delete')) : null,
    ));
    bubble.appendChild(actions);

    return el('div', {
      class: `comment${isReply ? ' comment-reply' : ''}`,
      dataset: { commentId: String(comment.id) },
    },
      avatar(comment.author, isReply ? 30 : 36),
      bubble,
    );
  }

  function buildThread(root) {
    const thread = el('div', { class: 'comment-thread' }, commentNode(root, false));
    const replies = comments.filter((comment) =>
      comment.parentId && Number(comment.rootId) === Number(root.id));
    if (!replies.length) return thread;

    const open = expanded.has(Number(root.id));
    const repliesBox = el('div', { class: 'comment-replies' });
    repliesBox.hidden = !open;
    for (const reply of replies) repliesBox.appendChild(commentNode(reply, true));

    const toggle = el('button', {
      class: 'thread-more', type: 'button', 'aria-expanded': String(open),
    },
      icon(open ? 'chevronUp' : 'chevronDown', 'sm'),
      replyToggleText(replies.length, open),
    );
    toggle.addEventListener('click', () => {
      if (open) expanded.delete(Number(root.id));
      else expanded.add(Number(root.id));
      renderComments();
    });

    thread.append(repliesBox, el('div', { class: 'thread-more-wrap' }, toggle));
    return thread;
  }

  function renderComments() {
    if (replyTarget && !byId.has(replyTarget.id)) cancelReply();
    clear(commentsList);
    if (!comments.length) {
      commentsList.appendChild(el('p', { class: 'muted', text: t('post.noComments') }));
      return;
    }
    // A reply whose parent disappeared is promoted to the top level so it is
    // never hidden; normal replies only appear inside their thread root.
    const roots = comments.filter((comment) => !comment.parentId || !byId.has(comment.parentId));
    for (const root of roots) commentsList.appendChild(buildThread(root));
  }

  async function reloadComments() {
    try {
      const data = await api.comments(post.id);
      comments = data.comments;
      byId = new Map(comments.map((comment) => [comment.id, comment]));
      renderComments();
    } catch (error) {
      clear(commentsList);
      commentsList.appendChild(el('p', { class: 'muted', text: error.message }));
    }
  }

  let submitting = false;
  async function submit() {
    const body = commentInput.value.trim();
    if (!body || submitting || post.commentsEnabled === false) return;
    submitting = true;
    sendBtn.disabled = true;
    try {
      const target = replyTarget;
      const parentId = target ? target.id : undefined;
      const { comment } = await api.addComment(post.id, body, parentId);
      commentInput.value = '';
      post.commentCount = (post.commentCount || 0) + 1;
      comments.push(comment);
      byId.set(comment.id, comment);
      if (target) expanded.add(Number(target.rootId || target.id));
      cancelReply();
      renderComments();
      paintCount();
      if (target) {
        // Bring the new reply into view once the thread is rendered.
        commentsList.querySelector(`[data-comment-id="${comment.id}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      submitting = false;
      sendBtn.disabled = false;
    }
  }

  sendBtn.addEventListener('click', submit);
  commentInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  });

  /* ---- initial load ---- */
  syncComposer(post.commentsEnabled !== false);
  try {
    const data = await api.comments(post.id);
    comments = data.comments;
    byId = new Map(comments.map((comment) => [comment.id, comment]));
    renderComments();
  } catch (error) {
    clear(commentsList);
    commentsList.appendChild(el('p', { class: 'muted', text: error.message }));
  }
}