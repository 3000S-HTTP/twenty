import { el, icon, clear, spinner, avatar, emptyState, toast, creatorBadge } from '../ui.js';
import { api } from '../api.js';
import { navigate } from '../store.js';
import { gridItem } from '../postcard.js';
import { openEditProfile, openFriendsList, friendButton } from '../components.js';
import { t, formatNumber } from '../i18n.js';

export async function renderProfile(mount, { username }) {
  const wrap = el('div', { class: 'container wide' });
  mount.appendChild(wrap);
  const content = el('div');
  wrap.appendChild(content);

  async function load() {
    clear(content);
    content.appendChild(spinner());
    let profile;
    try {
      profile = await api.profile(username);
    } catch (error) {
      clear(content);
      content.appendChild(emptyState('user', t('profile.notFound'), error.message,
        el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/') }, t('profile.goHome'))));
      return;
    }

    clear(content);
    content.appendChild(headCard(profile));

    if (profile.posts.length) {
      const grid = el('div', { class: 'post-grid' });
      for (const post of profile.posts) grid.appendChild(gridItem(post));
      content.append(el('h2', { class: 'grid-title' }, icon('image'), t('profile.posts')), grid);
    } else {
      content.appendChild(emptyState('image', t('profile.noPosts'),
        profile.user.isMe
          ? t('profile.firstPhoto')
          : t('profile.hasNotPosted', { name: profile.user.displayName || profile.user.username }),
        profile.user.isMe
          ? el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/create') },
              icon('plus', 'sm'), t('feed.sharePhoto'))
          : null));
    }
  }

  /** A stat that reads "N label" with the number in the pixel font. */
  function statNode(count, oneKey, manyKey, { button, onClick, ariaLabel } = {}) {
    const number = el('b', { text: formatNumber(count) });
    const word = el('span', { text: ` ${t(count === 1 ? oneKey : manyKey)}` });
    if (!button) return { node: el('span', { class: 'stat' }, number, word), number, word };
    const node = el('button', {
      class: 'stat stat-btn', type: 'button', 'aria-label': ariaLabel, onClick,
    }, number, word);
    return { node, number, word };
  }

  function messageButton(user) {
    return el('button', {
      class: 'btn btn-ghost', type: 'button',
      onClick: async () => {
        try {
          const { conversation } = await api.openConversation(user.username);
          navigate(`/messages/${conversation.id}`);
        } catch (error) {
          toast(error.message, 'error');
        }
      },
    }, icon('chat', 'sm'), t('profile.message'));
  }

  function headCard(profile) {
    const user = profile.user;
    const card = el('section', { class: 'frame', style: { marginBottom: '1.4rem' } });

    const friendsStat = statNode(profile.friends, 'profile.friendsLabelOne', 'profile.friendsLabel', {
      button: true, ariaLabel: t('profile.friendsTitle'),
      onClick: () => openFriendsList(user.username),
    });
    const setFriends = (count) => {
      friendsStat.number.textContent = formatNumber(count);
      friendsStat.word.textContent = ` ${t(count === 1 ? 'profile.friendsLabelOne' : 'profile.friendsLabel')}`;
    };
    const postsStat = statNode(profile.postCount, 'profile.postsLabelOne', 'profile.postsLabel');

    card.appendChild(el('div', { class: 'profile-head' },
      avatar(user, 96),
      el('div', { class: 'profile-meta' },
        el('h1', { class: 'display-name name-row' },
          el('span', { text: user.displayName || user.username }),
          creatorBadge(user),
        ),
        el('span', { class: 'handle-row' },
          el('span', { class: 'handle', text: `@${user.username}` }),
          !user.isMe && user.relation === 'incoming'
            ? el('span', { class: 'follows-you', text: t('friends.incoming') })
            : null,
        ),
        el('div', { class: 'profile-stats' }, postsStat.node, friendsStat.node),
      ),
    ));

    if (user.bio) card.appendChild(el('p', { class: 'profile-bio', text: user.bio }));

    const actions = el('div', { class: 'profile-actions' });
    if (user.isMe) {
      actions.append(
        el('button', { class: 'btn', type: 'button', onClick: () => openEditProfile(() => load()) },
          icon('pencil', 'sm'), t('profile.edit')),
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: () => navigate('/create') },
          icon('plus', 'sm'), t('profile.newPost')),
      );
    } else {
      actions.append(
        friendButton(user, { size: '', onChange: (result) => setFriends(result.friends) }),
        messageButton(user),
      );
    }
    card.appendChild(actions);
    return card;
  }

  await load();
}
