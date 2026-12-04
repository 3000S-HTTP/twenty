import { el, icon, avatar, timeAgo, clear, spinner, toast, authorName } from '../ui.js';
import { api } from '../api.js';
import { navigate, refreshNotifications } from '../store.js';
import { t } from '../i18n.js';

const actorName = (n) => authorName(n.actor);

/** The sentence shown for each kind of activity. */
function sentence(n) {
  const name = actorName(n);
  switch (n.type) {
    case 'like': return t('notif.like', { name });
    case 'comment': return t('notif.comment', { name, body: n.body });
    case 'reply': return t('notif.reply', { name, body: n.body });
    case 'comment_like': return t('notif.commentLike', { name });
    case 'friend_request': return t('notif.friendRequest', { name });
    case 'friend_accept': return t('notif.friendAccepted', { name });
    case 'mention': return t(n.message ? 'notif.mentionMessage' : 'notif.mentionPost', { name, body: n.body });
    default: return name;
  }
}

function row(n) {
  const item = el('div', { class: `notif-item frame${n.read ? '' : ' unread'}` });
  const avatarLink = n.actor.deleted
    ? el('span', { class: 'notif-avatar' }, avatar(n.actor, 44))
    : el('a', {
        class: 'notif-avatar', href: `#/u/${encodeURIComponent(n.actor.username)}`,
        onClick: (event) => event.stopPropagation(),
      }, avatar(n.actor, 44));

  const body = el('div', { class: 'notif-body' },
    el('p', { class: 'notif-text', text: sentence(n) }),
    el('span', { class: 'notif-time', text: timeAgo(n.createdAt) }),
  );

  const thumb = n.post && n.post.image
    ? el('span', { class: 'notif-thumb' }, el('img', { src: n.post.image, alt: '' }))
    : null;

  item.append(avatarLink, body);
  if (thumb) item.append(thumb);

  if (n.type === 'friend_request' && !n.actor.deleted) {
    const accept = el('button', { class: 'btn sm btn-primary friend-btn', type: 'button' },
      icon('check', 'sm'), t('friends.accept'));
    const decline = el('button', { class: 'btn sm btn-ghost friend-btn', type: 'button' }, t('friends.decline'));
    const actions = el('div', { class: 'notif-actions' }, accept, decline);
    const act = async (fn) => {
      accept.disabled = decline.disabled = true;
      try {
        await fn(n.actor.username);
        clear(actions);
        actions.appendChild(el('span', { class: 'notif-done', text: t('friends.acceptedToast') }));
        refreshNotifications();
      } catch (error) {
        toast(error.message, 'error');
        accept.disabled = decline.disabled = false;
      }
    };
    accept.addEventListener('click', () => act(api.addFriend));
    decline.addEventListener('click', () => act(api.removeFriend));
    item.appendChild(actions);
  } else if (n.message && n.message.conversationId) {
    item.addEventListener('click', () => navigate(`/messages/${n.message.conversationId}`));
  } else if (n.post) {
    item.addEventListener('click', () => navigate(`/p/${n.post.id}`));
  }

  return item;
}

/** Notification center: likes, comments and friend requests. */
export async function renderNotifications(mount) {
  const wrap = el('div', { class: 'container wide' });
  mount.appendChild(wrap);
  wrap.appendChild(el('h1', { class: 'page-title', style: { marginBottom: '1rem' } }, icon('bell'), t('notif.title')));

  const list = el('div', { class: 'notif-list' });
  wrap.appendChild(list);
  list.appendChild(spinner());

  let data;
  try {
    data = await api.notifications();
  } catch (error) {
    clear(list);
    list.appendChild(el('p', { class: 'muted', text: error.message }));
    return;
  }

  clear(list);
  const items = data.notifications || [];
  if (!items.length) {
    list.appendChild(el('p', { class: 'muted notif-empty', text: t('notif.empty') }));
  } else {
    for (const n of items) list.appendChild(row(n));
  }

  // Opening the center clears the unread badge.
  if (data.unread) {
    api.markNotificationsRead().then(refreshNotifications).catch(() => {});
  }
}
