import {
  el, icon, clear, spinner, avatar, timeAgo, toast, emptyState, creatorBadge, flowerBadge, authorName, confirmDialog, openModal,
} from '../ui.js';
import { api } from '../api.js';
import { state, navigate } from '../store.js';
import { postCard } from '../postcard.js';
import { openMultiUserPicker } from '../components.js';
import { t, formatNumber } from '../i18n.js';
import { renderRichText } from '../rich.js';
import { REACTIONS } from '../reactions.js';
import { openReportDialog } from '../report-center.js';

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
    full: !!post.article,
    onDeleted: () => navigate('/'),
    onCommentsChange: (enabled) => syncComposer(enabled),
  });
  content.replaceChildren(card);
  if (post.article) content.insertBefore(buildReadingBar(), card);

  // Count a real open of the post. The server ignores the author's own views
  // and only grows the number once per viewer per 24 hours.
  if (state.user) api.recordView(id).catch(() => {});

  // Insights are owner-only, and only fetched when the owner asks for them.
  if (state.user && post.author && state.user.id === post.author.id) {
    content.appendChild(buildInsights(post));
  }

  // Collaborators: public attribution for everyone, management for the author,
  // and inline accept/decline for an invitee.
  if (state.user) {
    api.collaborators(id).then((data) => {
      if (!data.collaborators.length && !data.pending.length && data.viewerStatus !== 'pending') return;
      content.insertBefore(buildCollaborators(post, data), content.children[1] || null);
    }).catch(() => { /* collaborators are supplementary */ });
  }

  /* ------------------------------------------------------------------ */
  /* Comments                                                            */
  /* ------------------------------------------------------------------ */

  const commentsBox = el('section', { class: 'frame comments-section', style: { padding: '1rem', marginTop: '1rem' } });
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

  const reactionLabel = (id) => {
    const entry = REACTIONS.find((r) => r.id === id);
    return entry ? t(entry.labelKey) : t('post.commentReactions');
  };

  /** A paginated list of the people who reacted to one comment, with the
   *  reaction each chose. Only the public identity is shown. */
  function openCommentReactors(comment) {
    openModal((box, close) => {
      box.appendChild(el('div', { class: 'modal-head' },
        el('h2', {}, icon('heart', 'sm'), ' ', t('post.whoReacted')),
        el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
      ));
      const list = el('div', { class: 'likes-list user-list' });
      const more = el('button', { class: 'btn btn-block likes-more', type: 'button' }, t('likes.loadMore'));
      box.append(list, more);
      let cursor = null;
      let done = false;
      let loading = false;
      const row = (user) => el('div', { class: 'user-row frame' },
        avatar(user, 40),
        el('div', { class: 'who' },
          user.deleted
            ? el('span', { class: 'name', text: authorName(user) })
            : el('a', { class: 'name', href: `#/u/${encodeURIComponent(user.username)}`, text: authorName(user) }),
          user.deleted ? null : el('span', { class: 'handle', text: `@${user.username}` }),
        ),
        el('div', { class: 'spacer' }),
        el('span', { class: 'reaction-badge', title: reactionLabel(user.reaction) }, icon(user.reaction || 'heart', 'sm')),
      );
      async function load() {
        if (loading || done) return;
        loading = true;
        more.disabled = true;
        list.appendChild(spinner());
        try {
          const data = await api.commentReactions(comment.id, { cursor, limit: 30 });
          list.querySelector('.center-load')?.remove();
          for (const user of data.users) list.appendChild(row(user));
          cursor = data.nextCursor;
          done = !data.nextCursor;
        } catch (error) {
          list.querySelector('.center-load')?.remove();
          toast(error.message, 'error');
        } finally {
          loading = false;
          more.disabled = false;
          more.style.display = done ? 'none' : '';
        }
      }
      more.addEventListener('click', load);
      load();
    });
  }

  /** The compact reaction control under a comment: the viewer's own reaction
   *  (or a heart) plus the total. Tapping opens the reaction picker. */
  function commentLikeControl(comment) {
    const btn = el('button', { type: 'button', class: 'comment-action reaction-action' });
    function paint() {
      const mine = comment.myReaction || null;
      const count = Number(comment.likeCount) || 0;
      btn.classList.toggle('liked', !!mine);
      btn.setAttribute('aria-pressed', String(!!mine));
      btn.setAttribute('aria-label', t('post.commentReactions'));
      btn.setAttribute('title', t('post.commentReactions'));
      clear(btn);
      btn.appendChild(icon(mine || 'heart', 'sm'));
      if (count > 0) {
        btn.appendChild(el('span', {
          class: 'comment-like-count',
          text: t(count === 1 ? 'post.commentLikesOne' : 'post.commentLikesMany', { count: formatNumber(count) }),
        }));
      }
    }
    paint();

    let busy = false;
    btn.addEventListener('click', () => {
      if (busy) return;
      openModal((box, close) => {
        box.appendChild(el('div', { class: 'modal-head' },
          el('h2', {}, icon('heart', 'sm'), ' ', t('post.commentReactions')),
        ));
        const row = el('div', { class: 'reaction-picker' });
        for (const reaction of REACTIONS) {
          const mine = comment.myReaction === reaction.id;
          const pick = el('button', {
            class: `reaction-pick${mine ? ' active' : ''}`, type: 'button',
            'aria-label': t(reaction.labelKey), title: t(reaction.labelKey),
          }, icon(reaction.icon));
          pick.addEventListener('click', async () => {
            close();
            if (busy) return;
            busy = true;
            btn.disabled = true;
            try {
              const result = await api.likeComment(comment.id, mine ? false : true, mine ? undefined : reaction.id);
              comment.liked = !!result.liked;
              comment.likeCount = Number(result.likeCount) || 0;
              comment.myReaction = result.myReaction || null;
              comment.reactionCounts = result.reactionCounts || {};
              paint();
            } catch (error) {
              toast(error.message, 'error');
            } finally {
              busy = false;
              btn.disabled = false;
            }
          });
          row.appendChild(pick);
        }
        box.appendChild(row);
        if ((Number(comment.likeCount) || 0) > 0) {
          const link = el('button', { class: 'btn sm mt', type: 'button' }, icon('people', 'sm'), t('post.whoReacted'));
          link.addEventListener('click', () => { close(); openCommentReactors(comment); });
          box.appendChild(link);
        }
      });
    });
    return btn;
  }

  function commentNode(comment, isReply) {
    const canDelete = state.user
      && (state.user.id === comment.author.id || state.user.id === post.author.id);
    const canPin = state.user && state.user.id === post.author.id;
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
    if (canPin) {
      const pinBtn = el('button', {
        class: `comment-action${comment.pinned ? ' active' : ''}`, type: 'button',
        'aria-label': t(comment.pinned ? 'post.unpinComment' : 'post.pinComment'),
        title: t(comment.pinned ? 'post.unpinComment' : 'post.pinComment'),
        onClick: async () => {
          pinBtn.disabled = true;
          try {
            const result = await api.pinComment(comment.id, !comment.pinned);
            comment.pinned = !!result.pinned;
            toast(t(comment.pinned ? 'post.commentPinned' : 'post.commentUnpinned'), 'success');
            renderComments();
          } catch (error) {
            toast(error.message, 'error');
            pinBtn.disabled = false;
          }
        },
      }, icon('pin', 'sm'));
      actions.appendChild(pinBtn);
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
        flowerBadge(comment.author),
        creatorBadge(comment.author),
        comment.pinned
          ? el('span', { class: 'pin-badge', title: t('post.pinnedComment') }, icon('pin', 'sm'))
          : null,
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
      state.user && comment.author.id !== state.user.id ? el('button', {
        class: 'rm', type: 'button',
        onClick: () => openReportDialog({
          targetType: 'comment', targetId: comment.id,
          label: typeof comment.body === 'string' ? comment.body.trim().slice(0, 100) : '',
        }),
      }, icon('flag', 'sm'), t('report.title')) : null,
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
    // Pinned comments get a compact quick-access section at the top. They are
    // the same objects as the chronological list below, so no record is copied.
    const pinned = comments.filter((comment) => comment.pinned);
    if (pinned.length) {
      const section = el('div', { class: 'pinned-comments' });
      section.appendChild(el('div', { class: 'pinned-comments-head' },
        icon('pin', 'sm'),
        el('span', { text: t('post.pinnedComments') }),
      ));
      for (const comment of pinned) {
        section.appendChild(commentNode(comment, !!(comment.parentId && byId.has(comment.parentId))));
      }
      commentsList.appendChild(section);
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

/** The reader's distraction-free control. It only toggles a body class that
 *  hides the app chrome; the route change clears it, so it never leaks. */
function buildReadingBar() {
  const btn = el('button', {
    class: 'btn sm btn-ghost reading-toggle', type: 'button',
  }, icon('maximize', 'sm'), t('article.focusOn'));
  const sync = () => {
    const on = document.body.classList.contains('reading-focus');
    btn.replaceChildren(icon(on ? 'minimize' : 'maximize', 'sm'), t(on ? 'article.focusOff' : 'article.focusOn'));
    btn.setAttribute('aria-pressed', String(on));
  };
  btn.addEventListener('click', () => {
    document.body.classList.toggle('reading-focus');
    sync();
  });
  sync();
  return el('div', { class: 'reading-bar' }, btn);
}

/** Owner-only insights for one post. It starts collapsed so a slow network
 *  never pays for data nobody asked to see; opening it fetches once. */
function buildInsights(post) {
  const box = el('section', { class: 'frame insights-card', style: { padding: '1rem', marginTop: '1rem' } });
  const grid = el('div', { class: 'insights-grid' });
  const showBtn = el('button', { class: 'btn sm btn-ghost', type: 'button' },
    icon('poll', 'sm'), t('insights.show'));

  showBtn.addEventListener('click', async () => {
    showBtn.disabled = true;
    showBtn.textContent = t('app.loading');
    grid.replaceChildren(spinner());
    try {
      const { insights } = await api.insights(post.id);
      const cells = [
        ['eye', 'insights.views', insights.views],
        ['people', 'insights.viewers', insights.viewers],
        ['heart', 'insights.likes', insights.likes],
        ['chat', 'insights.comments', insights.comments],
        ['repost', 'insights.reposts', insights.reposts],
      ];
      grid.replaceChildren(...cells.map(([name, labelKey, value]) => el('div', { class: 'insight-cell' },
        el('span', { class: 'insight-icon' }, icon(name, 'sm')),
        el('b', { class: 'insight-value', text: formatNumber(value) }),
        el('span', { class: 'insight-label', text: t(labelKey) }),
      )));
      showBtn.remove();
    } catch (error) {
      grid.replaceChildren(el('p', { class: 'muted', text: error.message || t('insights.failed') }));
      showBtn.disabled = false;
      showBtn.textContent = t('insights.show');
    }
  });

  box.append(
    el('h2', { class: 'grid-title' }, icon('poll'), t('insights.title')),
    grid,
    showBtn,
  );
  return box;
}

/** Public collaborator attribution plus, for the author, invite management, and
 *  for an invitee, an inline accept/decline banner. */
function buildCollaborators(post, initial) {
  const section = el('section', { class: 'frame collab-card', style: { padding: '1rem', marginTop: '1rem' } });
  section.appendChild(el('h2', { class: 'grid-title' }, icon('people'), t('collab.section')));
  const body = el('div');
  section.appendChild(body);
  let data = initial;

  const row = (user, action, extra = '') => el('div', { class: `collab-row${extra}` },
    avatar(user, 38),
    el('div', { class: 'who' },
      user.deleted
        ? el('span', { class: 'name', text: authorName(user) })
        : el('a', { class: 'name', href: `#/u/${encodeURIComponent(user.username)}`, text: authorName(user) }),
      user.deleted ? null : el('span', { class: 'handle', text: `@${user.username}` }),
    ),
    el('div', { class: 'spacer' }),
    action || null,
  );

  const refresh = async () => {
    data = await api.collaborators(post.id);
    paint();
  };

  function paint() {
    clear(body);

    if (data.viewerStatus === 'pending') {
      const accept = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('check', 'sm'), t('collab.accept'));
      const decline = el('button', { class: 'btn sm btn-ghost', type: 'button' }, t('collab.decline'));
      const respond = async (value) => {
        accept.disabled = decline.disabled = true;
        try {
          await api.respondCollaboration(post.id, value);
          toast(t(value ? 'collab.acceptedToast' : 'collab.declinedToast'), 'success');
          await refresh();
        } catch (error) {
          toast(error.message, 'error');
          accept.disabled = decline.disabled = false;
        }
      };
      accept.addEventListener('click', () => respond(true));
      decline.addEventListener('click', () => respond(false));
      body.appendChild(el('div', { class: 'collab-invite-banner' },
        icon('userPlus', 'sm'),
        el('span', { text: t('collab.inviteHint') }),
        el('div', { class: 'spacer' }),
        accept, decline,
      ));
    }

    const accepted = data.collaborators || [];
    if (accepted.length) {
      for (const user of accepted) {
        let action = null;
        if (data.canManage) {
          const remove = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('userX', 'sm'), t('collab.remove'));
          remove.addEventListener('click', async () => {
            const ok = await confirmDialog({
              title: t('collab.removeTitle'),
              message: t('collab.removeMessage', { username: user.username }),
              confirmLabel: t('collab.remove'),
              cancelLabel: t('action.cancel'),
              danger: true,
            });
            if (!ok) return;
            try {
              await api.removeCollaborator(post.id, user.username);
              toast(t('collab.removedToast'), 'success');
              await refresh();
            } catch (error) {
              toast(error.message, 'error');
            }
          });
          action = remove;
        } else if (state.user && user.id === state.user.id) {
          const leave = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('userX', 'sm'), t('collab.leave'));
          leave.addEventListener('click', async () => {
            try {
              await api.removeCollaborator(post.id, user.username);
              toast(t('collab.leaveToast'), 'success');
              await refresh();
            } catch (error) {
              toast(error.message, 'error');
            }
          });
          action = leave;
        }
        body.appendChild(row(user, action));
      }
    } else {
      body.appendChild(el('p', { class: 'muted', text: t('collab.none') }));
    }

    if (data.canManage) {
      const pending = data.pending || [];
      if (pending.length) {
        body.appendChild(el('p', { class: 'hint', text: t('collab.pending') }));
        for (const user of pending) {
          const cancel = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('close', 'sm'), t('collab.cancel'));
          cancel.addEventListener('click', async () => {
            try {
              await api.removeCollaborator(post.id, user.username);
              toast(t('collab.declinedToast'), 'success');
              await refresh();
            } catch (error) {
              toast(error.message, 'error');
            }
          });
          body.appendChild(row(user, cancel, ' pending'));
        }
      }
      const invite = el('button', { class: 'btn sm', type: 'button' }, icon('userPlus', 'sm'), t('collab.inviteBtn'));
      invite.addEventListener('click', () => {
        const existing = [...(data.collaborators || []), ...(data.pending || [])].map((u) => ({ username: u.username }));
        openMultiUserPicker(existing, async (names) => {
          if (!names.length) return;
          try {
            await api.addCollaborators(post.id, names);
            toast(t('collab.invitedToast'), 'success');
            await refresh();
          } catch (error) {
            toast(error.message, 'error');
          }
        });
      });
      body.appendChild(el('div', { class: 'mt' }, invite));
    }
  }

  paint();
  return section;
}
