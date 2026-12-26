import { el, icon, avatar, timeAgo, clear, spinner, toast, authorName, confirmDialog, flowerBadge } from '../ui.js';
import { api } from '../api.js';
import { navigate, refreshNotifications, onRouteCleanup } from '../store.js';
import { t } from '../i18n.js';
import { openLikesModal, segmentedNav } from '../components.js';

const actorName = (n) => authorName(n.actor);

const FILTERS = [
  { id: 'all', label: 'notif.tabAll', icon: 'bell' },
  { id: 'unread', label: 'notif.tabUnread', icon: 'eye' },
  { id: 'mentions', label: 'notif.tabMentions', icon: 'atSign' },
  { id: 'interactions', label: 'notif.tabInteractions', icon: 'heart' },
  { id: 'requests', label: 'notif.tabRequests', icon: 'userPlus' },
];

const PAGE = 30;

/**
 * The sentence shown for each kind of activity. Moderation notices render
 * from fixed server tokens/fields only: reporter identity and private
 * evidence never reach notification bodies.
 */
function lastAppealStatus(n) {
  const raw = String(n.body || '');
  const cut = raw.indexOf('|');
  return {
    status: cut >= 0 ? raw.slice(0, cut) : raw,
    note: cut >= 0 ? raw.slice(cut + 1).trim() : '',
  };
}

function sentence(n) {
  const name = actorName(n);
  switch (n.type) {
    case 'like': return t('notif.like', { name });
    case 'comment': return t('notif.comment', { name, body: n.body });
    case 'reply': return t('notif.reply', { name, body: n.body });
    case 'comment_like': return t('notif.commentLike', { name });
    case 'friend_request': return t('notif.friendRequest', { name });
    case 'friend_accept': return t('notif.friendAccepted', { name });
    case 'collab_invite': return t('notif.collabInvite', { name });
    case 'mention': return t(n.message ? 'notif.mentionMessage' : 'notif.mentionPost', { name, body: n.body });
    case 'report_update': {
      const token = String(n.body || '').trim();
      if (token === 'under_review') return t('notif.reportUnderReview', { name });
      if (token === 'resolved') return t('notif.reportResolved', { name });
      if (token === 'dismissed') return t('notif.reportDismissed', { name });
      return t('notif.reportUpdated', { name });
    }
    case 'moderation_warning': return t('notif.moderationWarning', { name, reason: n.body });
    case 'moderation_post_removed': return t('notif.moderationPostRemoved', { name, reason: n.body });
    case 'moderation_window_removed': return t('notif.moderationWindowRemoved', { name, reason: n.body });
    case 'window_of_day': return t('notif.windowOfDay');
    case 'moderation_restricted': return t('notif.moderationRestricted', { name, reason: n.body });
    case 'moderation_suspended': return t('notif.moderationSuspended', { name, reason: n.body });
    case 'appeal_new': {
      const target = n.body ? t(`report.target.${n.body}`) : '';
      if (!target || target === `report.target.${n.body}`) return t('notif.appealNewGeneric', { name });
      return t('notif.appealNew', { name, target });
    }
    case 'appeal_update': {
      const { status, note } = lastAppealStatus(n);
      const key = status === 'accepted' ? 'notif.appealAccepted'
        : status === 'rejected' ? 'notif.appealRejected' : 'notif.appealUpdated';
      return t(key, { name, note: note ? t('notif.appealNote', { note }) : '' });
    }
    case 'login_alert': return t('notif.loginAlert', { body: String(n.body || '') });
    default: return name;
  }
}

const MODERATION_OPEN_TYPES = new Set([
  'report_update', 'appeal_update', 'moderation_warning', 'moderation_post_removed',
  'moderation_window_removed', 'moderation_restricted', 'moderation_suspended',
]);

/** True when a notification points somewhere we can open. */
function targetOf(n) {
  if (n.type === 'window_of_day') return '/window';
  if (n.type === 'appeal_new') return '/creator?tab=appeals';
  if (n.type === 'login_alert') return '/settings';
  if (MODERATION_OPEN_TYPES.has(n.type)) return '/settings';
  if (n.message && n.message.conversationId) return `/messages/${n.message.conversationId}`;
  if (n.post) return `/p/${n.post.id}`;
  return null;
}

/** Group consecutive "like" notifications on the same post into one row. */
function groupItems(items) {
  const groups = [];
  const byPost = new Map();
  for (const n of items) {
    if (n.type === 'like' && n.post) {
      let group = byPost.get(n.post.id);
      if (!group) {
        group = { kind: 'like_group', post: n.post, items: [] };
        byPost.set(n.post.id, group);
        groups.push(group);
      }
      group.items.push(n);
    } else {
      groups.push({ kind: 'single', item: n });
    }
  }
  return groups;
}

export async function renderNotifications(mount) {
  const wrap = el('div', { class: 'container wide' });
  mount.appendChild(wrap);

  const markAllBtn = el('button', { class: 'btn sm', type: 'button' }, icon('check', 'sm'), t('notif.markAll'));
  const clearBtn = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('trash', 'sm'), t('notif.clearAll'));
  wrap.appendChild(el('div', { class: 'page-header' },
    el('h1', { class: 'page-title' }, icon('bell'), t('notif.title')),
    el('div', { class: 'row wrap', style: { gap: '.4rem' } }, markAllBtn, clearBtn),
  ));

  // History search. The list is a persistent, server-backed history, so search
  // runs against the whole record, not just the page already on screen.
  const searchInput = el('input', {
    type: 'search', class: 'notif-search', placeholder: t('notif.searchPlaceholder'),
    'aria-label': t('notif.searchPlaceholder'), autocomplete: 'off', spellcheck: 'false',
  });
  wrap.appendChild(searchInput);

  const nav = segmentedNav({
    items: FILTERS.map((f) => ({ id: f.id, icon: f.icon, label: t(f.label) })),
    selected: 'all',
    ariaLabel: t('notif.filterAria'),
    onSelect: (id) => selectFilter(id),
  });
  wrap.appendChild(nav.node);

  const list = el('div', { class: 'notif-list' });
  const footer = el('div', { style: { marginTop: '.4rem' } });
  const moreBtn = el('button', { class: 'btn btn-block', type: 'button' }, t('notif.loadMore'));
  footer.appendChild(moreBtn);
  wrap.append(list, footer);

  let filter = 'all';
  let query = '';
  let before = null;
  let done = false;
  let loading = false;
  let items = [];
  let generation = 0;
  let searchTimer = null;
  onRouteCleanup(() => { ++generation; clearTimeout(searchTimer); });

  function emptyKey() {
    if (query) return 'notif.noneSearch';
    if (filter === 'unread') return 'notif.noneUnread';
    if (filter === 'mentions') return 'notif.noneMentions';
    if (filter === 'interactions') return 'notif.noneInteractions';
    if (filter === 'requests') return 'notif.noneRequests';
    return 'notif.empty';
  }

  /** Mark a set of notification ids as read, updating local state. */
  async function markRead(ids) {
    const change = items.filter((n) => ids.includes(n.id) && !n.read);
    if (!change.length) return;
    for (const n of change) n.read = true;
    paint();
    try {
      await api.markNotificationsRead(ids);
    } catch {
      for (const n of change) n.read = false;
      paint();
      return;
    }
    refreshNotifications();
  }

  async function dismiss(ids) {
    const removed = items.filter((n) => ids.includes(n.id));
    items = items.filter((n) => !ids.includes(n.id));
    paint();
    try {
      await Promise.all(ids.map((id) => api.dismissNotification(id)));
      toast(t('notif.dismissed'), 'success');
      refreshNotifications();
    } catch (error) {
      items = [...items, ...removed].sort((a, b) => b.id - a.id);
      paint();
      toast(error.message, 'error');
    }
  }

  /** Put a set of notifications back into the unread state. */
  async function markUnread(ids) {
    const change = items.filter((n) => ids.includes(n.id) && n.read);
    if (!change.length) return;
    for (const n of change) n.read = false;
    paint();
    try {
      await Promise.all(ids.map((id) => api.markNotificationUnread(id)));
      refreshNotifications();
    } catch (error) {
      for (const n of change) n.read = true;
      paint();
      toast(error.message, 'error');
    }
  }

  /** The inline reply form used by comment / reply notifications. */
  function replyForm(n) {
    const form = el('div', { class: 'notif-reply' });
    const area = el('textarea', {
      class: 'content-input', dir: document.documentElement.getAttribute('dir') === 'rtl' ? 'rtl' : 'ltr',
      maxlength: '500', placeholder: t('notif.replyPlaceholder'), 'aria-label': t('notif.replyPlaceholder'),
    });
    const send = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('send', 'sm'), t('notif.replySend'));
    const status = el('span', { class: 'notif-reply-status muted' });
    let busy = false;
    send.addEventListener('click', async () => {
      const body = area.value.trim();
      if (!body || busy) return;
      busy = true;
      send.disabled = true;
      status.textContent = '';
      try {
        await api.addComment(n.post.id, body, n.commentId || undefined);
        area.value = '';
        status.textContent = t('notif.replySent');
        toast(t('notif.replySent'), 'success');
      } catch (error) {
        status.textContent = error.message || t('notif.replyFailed');
      } finally {
        busy = false;
        send.disabled = false;
      }
    });
    form.append(area, el('div', { class: 'row between', style: { marginTop: '.3rem' } }, status, send));
    return form;
  }

  function actionRow(n, item) {
    const actions = el('div', { class: 'notif-actions' });
    const stop = (fn) => (event) => { event.stopPropagation(); fn(); };

    if (n.type === 'like' && n.post) {
      const likes = el('button', { class: 'btn sm', type: 'button' }, icon('heart', 'sm'), t('notif.viewLikes'));
      likes.addEventListener('click', stop(() => openLikesModal(n.post.id)));
      actions.appendChild(likes);
    } else if ((n.type === 'comment' || n.type === 'reply' || n.type === 'comment_like') && n.post) {
      const open = el('button', { class: 'btn sm', type: 'button' }, icon('chat', 'sm'), t('notif.openThread'));
      open.addEventListener('click', stop(() => navigate(`/p/${n.post.id}`)));
      actions.appendChild(open);
      if (n.type !== 'comment_like') {
        const reply = el('button', { class: 'btn sm', type: 'button' }, icon('reply', 'sm'), t('notif.replyAction'));
        reply.addEventListener('click', stop(() => {
          if (actions.nextSibling && actions.nextSibling.classList?.contains('notif-reply')) {
            actions.nextSibling.remove();
            return;
          }
          const form = replyForm(n);
          actions.parentElement.insertBefore(form, actions.nextSibling);
          form.querySelector('textarea')?.focus();
          // Mark read without a full repaint, so the just-opened form survives.
          if (!n.read) {
            n.read = true;
            item.classList.remove('unread');
            api.markNotificationRead(n.id).then(refreshNotifications).catch(() => {});
          }
        }));
        actions.appendChild(reply);
      }
    } else if (n.type === 'friend_request' && !n.actor.deleted) {
      const accept = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('check', 'sm'), t('friends.accept'));
      const decline = el('button', { class: 'btn sm btn-ghost', type: 'button' }, t('friends.decline'));
      const done = el('span', { class: 'notif-done' });
      accept.addEventListener('click', stop(async () => {
        accept.disabled = decline.disabled = true;
        try {
          await api.addFriend(n.actor.username);
          done.textContent = t('friends.acceptedToast');
          refreshNotifications();
        } catch (error) {
          toast(error.message, 'error');
          accept.disabled = decline.disabled = false;
        }
      }));
      decline.addEventListener('click', stop(async () => {
        accept.disabled = decline.disabled = true;
        try {
          await api.removeFriend(n.actor.username);
          done.textContent = t('friends.acceptedToast');
          markRead([n.id]);
          refreshNotifications();
        } catch (error) {
          toast(error.message, 'error');
          accept.disabled = decline.disabled = false;
        }
      }));
      actions.append(accept, decline, done);
    } else if (n.type === 'collab_invite' && n.post) {
      const accept = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('check', 'sm'), t('collab.accept'));
      const decline = el('button', { class: 'btn sm btn-ghost', type: 'button' }, t('collab.decline'));
      const done = el('span', { class: 'notif-done' });
      const respond = async (value) => {
        accept.disabled = decline.disabled = true;
        try {
          await api.respondCollaboration(n.post.id, value);
          done.textContent = t(value ? 'collab.acceptedToast' : 'collab.declinedToast');
          markRead([n.id]);
          toast(t(value ? 'collab.acceptedToast' : 'collab.declinedToast'), 'success');
        } catch (error) {
          toast(error.message, 'error');
          accept.disabled = decline.disabled = false;
        }
      };
      accept.addEventListener('click', stop(() => respond(true)));
      decline.addEventListener('click', stop(() => respond(false)));
      actions.append(accept, decline, done);
    } else if (n.type === 'appeal_new') {
      const review = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('shield', 'sm'), t('notif.reviewAppeal'));
      review.addEventListener('click', stop(() => {
        markRead([n.id]);
        navigate('/creator?tab=appeals');
      }));
      actions.appendChild(review);
    } else if (n.type === 'login_alert') {
      const open = el('button', { class: 'btn sm', type: 'button' }, icon('activity', 'sm'), t('notif.openSessions'));
      open.addEventListener('click', stop(() => {
        markRead([n.id]);
        navigate('/settings');
      }));
      actions.appendChild(open);
    } else if (MODERATION_OPEN_TYPES.has(n.type)) {
      const open = el('button', { class: 'btn sm', type: 'button' }, icon('shield', 'sm'), t('notif.openModeration'));
      open.addEventListener('click', stop(() => {
        markRead([n.id]);
        navigate('/settings');
      }));
      actions.appendChild(open);
    }
    return actions;
  }

  function dismissButton(ids) {
    const btn = el('button', {
      class: 'icon-btn plain notif-dismiss', type: 'button',
      'aria-label': t('notif.dismiss'), title: t('notif.dismiss'),
    }, icon('close', 'sm'));
    btn.addEventListener('click', (event) => { event.stopPropagation(); dismiss(ids); });
    return btn;
  }

  /** Put a notification (or a grouped set) back into the unread state. */
  function unreadButton(ids) {
    const btn = el('button', { class: 'btn sm', type: 'button' }, icon('eye', 'sm'), t('notif.markUnread'));
    btn.addEventListener('click', (event) => { event.stopPropagation(); markUnread(ids); });
    return btn;
  }

  function renderSingle(n) {
    const item = el('div', { class: `notif-item frame${n.read ? '' : ' unread'}` });
    const avatarLink = n.actor.deleted
      ? el('span', { class: 'notif-avatar' }, avatar(n.actor, 44))
      : el('a', {
        class: 'notif-avatar', href: `#/u/${encodeURIComponent(n.actor.username)}`,
        onClick: (event) => event.stopPropagation(),
      }, avatar(n.actor, 44));

    const body = el('div', { class: 'notif-body' },
      el('p', { class: 'notif-text' }, flowerBadge(n.actor), el('span', { text: sentence(n) })),
      el('span', { class: 'notif-time', text: timeAgo(n.createdAt) }),
    );

    const thumb = n.post && n.post.image
      ? el('span', { class: `notif-thumb${n.post.spoiler ? ' spoiled' : ''}` },
          n.post.spoiler ? icon('lock', 'sm') : el('img', { src: n.post.image, alt: '' }))
      : null;

    item.append(avatarLink, body);
    if (thumb) item.append(thumb);
    item.appendChild(dismissButton([n.id]));

    const target = targetOf(n);
    if (target) {
      item.addEventListener('click', () => {
        markRead([n.id]);
        navigate(target);
      });
    }
    const actions = actionRow(n, item);
    if (n.read) actions.appendChild(unreadButton([n.id]));
    if (actions.childNodes.length) item.appendChild(actions);
    return item;
  }

  function renderGroup(group) {
    const ids = group.items.map((n) => n.id);
    const read = group.items.every((n) => n.read);
    const item = el('div', { class: `notif-item frame${read ? '' : ' unread'}` });

    const stack = el('span', { class: 'notif-stack' });
    const shown = group.items.slice(0, 3);
    for (const n of shown) {
      const av = avatar(n.actor, 36);
      stack.appendChild(av);
    }

    const first = group.items[0];
    const text = group.items.length === 1
      ? sentence(first)
      : t('notif.groupedLikes', { name: actorName(first), count: group.items.length - 1 });
    const body = el('div', { class: 'notif-body' },
      el('p', { class: 'notif-text' }, flowerBadge(first.actor), el('span', { text })),
      el('span', { class: 'notif-time', text: timeAgo(first.createdAt) }),
    );

    const thumb = group.post && group.post.image
      ? el('span', { class: `notif-thumb${group.post.spoiler ? ' spoiled' : ''}` },
          group.post.spoiler ? icon('lock', 'sm') : el('img', { src: group.post.image, alt: '' }))
      : null;

    item.append(stack, body);
    if (thumb) item.append(thumb);
    item.appendChild(dismissButton(ids));

    item.addEventListener('click', () => {
      markRead(ids);
      navigate(`/p/${group.post.id}`);
    });
    const actions = el('div', { class: 'notif-actions' });
    const likes = el('button', { class: 'btn sm', type: 'button' }, icon('heart', 'sm'), t('notif.viewLikes'));
    likes.addEventListener('click', (event) => { event.stopPropagation(); openLikesModal(group.post.id); });
    actions.appendChild(likes);
    if (read) actions.appendChild(unreadButton(ids));
    item.appendChild(actions);
    return item;
  }

  function paint() {
    // Re-render because reads/dismissals change styling and grouping.
    const scrollTop = list.scrollTop;
    clear(list);
    if (!items.length) {
      list.appendChild(el('p', { class: 'muted notif-empty', text: t(emptyKey()) }));
      return;
    }
    for (const group of groupItems(items)) {
      list.appendChild(group.kind === 'like_group' ? renderGroup(group) : renderSingle(group.item));
    }
  }

  async function load(reset) {
    if (reset) {
      ++generation;
      loading = false;
      footer.querySelectorAll('.center-load').forEach((node) => node.remove());
    }
    if (loading) return;
    const token = generation;
    loading = true;
    list.setAttribute('aria-busy', 'true');
    moreBtn.disabled = true;
    const loader = spinner();
    footer.insertBefore(loader, moreBtn);
    try {
      const data = await api.notifications({ filter, q: query || undefined, before: reset ? null : before, limit: PAGE });
      if (token !== generation || !mount.isConnected) return;
      loader.remove();
      const fresh = data.notifications || [];
      if (reset) items = fresh;
      else items = items.concat(fresh.filter((n) => !items.some((m) => m.id === n.id)));
      before = data.nextBefore;
      done = !data.nextBefore;
      paint();
    } catch (error) {
      if (token !== generation || !mount.isConnected) return;
      loader.remove();
      if (!reset) { toast(error.message, 'error'); return; }
      clear(list);
      list.append(
        el('p', { class: 'muted', text: error.message }),
        el('button', { class: 'btn sm', type: 'button', onClick: () => load(true) }, icon('retry', 'sm'), t('notif.retry')),
      );
    } finally {
      loader.remove();
      if (token !== generation) return;
      loading = false;
      list.setAttribute('aria-busy', 'false');
      moreBtn.disabled = false;
      footer.style.display = done ? 'none' : '';
    }
  }

  async function selectFilter(id) {
    if (filter === id) return;
    filter = id;
    before = null;
    done = false;
    clear(list);
    list.appendChild(spinner());
    await load(true);
  }

  markAllBtn.addEventListener('click', async () => {
    markAllBtn.disabled = true;
    try {
      await api.markNotificationsRead();
      for (const n of items) n.read = true;
      paint();
      refreshNotifications();
      toast(t('notif.markAll'), 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      markAllBtn.disabled = false;
    }
  });

  clearBtn.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: t('notif.clearTitle'),
      message: t('notif.clearMessage'),
      confirmLabel: t('notif.clearAll'),
      cancelLabel: t('action.cancel'),
      danger: true,
    });
    if (!ok) return;
    clearBtn.disabled = true;
    try {
      await api.clearNotifications();
      ++generation;
      loading = false;
      footer.querySelectorAll('.center-load').forEach((node) => node.remove());
      items = [];
      done = true;
      paint();
      footer.style.display = 'none';
      refreshNotifications();
      toast(t('notif.cleared'), 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      clearBtn.disabled = false;
    }
  });

  searchInput.addEventListener('input', () => {
    ++generation;
    loading = false;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = searchInput.value.trim();
      before = null;
      done = false;
      clear(list);
      list.appendChild(spinner());
      load(true);
    }, 320);
  });

  moreBtn.addEventListener('click', () => load(false));

  list.appendChild(spinner());
  await load(true);
}
