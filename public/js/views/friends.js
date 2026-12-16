import { el, icon, clear, spinner, toast } from '../ui.js';
import { api } from '../api.js';
import { state, onRouteCleanup } from '../store.js';
import { userRow, friendButton } from '../components.js';
import { t } from '../i18n.js';

const note = (text) => el('p', { class: 'muted', style: { padding: '.4rem .1rem' }, text });

/** Friends page: search for people, answer requests, and see your friends. */
export async function renderFriends(mount) {
  const wrap = el('div', { class: 'container wide' });
  mount.appendChild(wrap);
  wrap.appendChild(el('h1', { class: 'page-title', style: { marginBottom: '1rem' } }, icon('people'), t('friends.title')));

  // ---- search ---------------------------------------------------------
  const input = el('input', {
    type: 'search',
    placeholder: t('friends.searchPlaceholder'),
    'aria-label': t('friends.searchAria'),
  });
  const searchResults = el('div', { class: 'user-list', style: { marginTop: '1rem', minHeight: '2.5rem' } });
  wrap.appendChild(el('section', { class: 'frame friends-section' },
    el('h2', { class: 'section-title' }, icon('search', 'sm'), ' ', t('friends.findPeople')),
    el('div', { class: 'search-field' }, icon('search'), input),
    searchResults,
  ));

  // ---- requests -------------------------------------------------------
  const requestList = el('div', { class: 'user-list' });
  wrap.appendChild(el('section', { class: 'frame friends-section' },
    el('h2', { class: 'section-title' }, icon('userPlus', 'sm'), ' ', t('friends.requests')),
    requestList,
  ));

  // ---- friends --------------------------------------------------------
  const friendList = el('div', { class: 'user-list' });
  wrap.appendChild(el('section', { class: 'frame friends-section' },
    el('h2', { class: 'section-title' }, icon('people', 'sm'), ' ', t('friends.yourFriends')),
    friendList,
  ));

  let latest = 0;
  let searchTimer;
  onRouteCleanup(() => { ++latest; clearTimeout(searchTimer); });
  async function runSearch() {
    const token = ++latest;
    const q = input.value.trim();
    if (!q) {
      clear(searchResults);
      searchResults.appendChild(note(t('friends.searchHint')));
      return;
    }
    clear(searchResults);
    searchResults.appendChild(spinner());
    try {
      const { users } = await api.searchUsers(q);
      if (token !== latest) return;
      clear(searchResults);
      if (!users.length) {
        searchResults.appendChild(note(t('friends.noPeople')));
        return;
      }
      for (const user of users) {
        searchResults.appendChild(userRow(user, { action: friendButton(user, { onChange: loadRequests }) }));
      }
    } catch (error) {
      if (token !== latest) return;
      clear(searchResults);
      searchResults.appendChild(note(error.message));
    }
  }
  input.addEventListener('input', () => {
    ++latest;
    clearTimeout(searchTimer);
    if (!input.value.trim()) { runSearch(); return; }
    searchTimer = setTimeout(runSearch, 220);
  });

  async function loadRequests() {
    clear(requestList);
    requestList.appendChild(spinner());
    try {
      const { users } = await api.friendRequests();
      clear(requestList);
      if (!users.length) {
        requestList.appendChild(note(t('friends.noRequests')));
        return;
      }
      for (const user of users) {
        const accept = el('button', { class: 'btn sm btn-primary friend-btn', type: 'button' },
          icon('check', 'sm'), t('friends.accept'));
        const decline = el('button', { class: 'btn sm btn-ghost friend-btn', type: 'button' }, t('friends.decline'));
        const act = async (fn) => {
          accept.disabled = decline.disabled = true;
          try {
            await fn(user.username);
            toast(t('friends.acceptedToast'), 'success');
            loadRequests();
            loadFriends();
          } catch (error) {
            toast(error.message, 'error');
            accept.disabled = decline.disabled = false;
          }
        };
        accept.addEventListener('click', () => act(api.addFriend));
        decline.addEventListener('click', () => act(api.removeFriend));
        requestList.appendChild(userRow(user, {
          action: el('div', { class: 'row', style: { gap: '.4rem' } }, accept, decline),
        }));
      }
    } catch (error) {
      clear(requestList);
      requestList.appendChild(note(error.message));
    }
  }

  async function loadFriends() {
    clear(friendList);
    friendList.appendChild(spinner());
    try {
      const { users } = await api.friends(state.user.username);
      clear(friendList);
      const list = users.filter((u) => !u.isMe);
      if (!list.length) {
        friendList.appendChild(note(t('friends.none')));
        return;
      }
      for (const user of list) {
        friendList.appendChild(userRow(user, {
          action: friendButton(user, { onChange: () => { loadFriends(); loadRequests(); } }),
        }));
      }
    } catch (error) {
      clear(friendList);
      friendList.appendChild(note(error.message));
    }
  }

  searchResults.appendChild(note(t('friends.searchHint')));
  await Promise.all([loadRequests(), loadFriends()]);
}
