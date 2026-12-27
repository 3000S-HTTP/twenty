import { el, icon, spinner, emptyState, toast, openModal, confirmDialog, avatar, clear, fullDate, userLink } from '../ui.js';
import { api } from '../api.js';
import { navigate, bindRoute, state, onRouteCleanup } from '../store.js';
import { postCard } from '../postcard.js';
import { t, formatNumber } from '../i18n.js';
import { segmentedNav, userRow } from '../components.js';
import { stationSection } from '../station.js';

const PAGE_SIZE = 8;

function openReposters(postId, mode) {
  openModal((box, close) => {
    const list = el('div', { class: 'user-list likes-list home-repost-people', 'aria-live': 'polite' });
    const more = el('button', { type: 'button', class: 'btn btn-ghost', onClick: load }, t('action.loadMore'));
    box.append(el('div', { class: 'modal-head' },
      el('h2', {}, icon('repost', 'sm'), ' ', t('repost.onProfile')),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
    ), list, more);
    list.addEventListener('click', (event) => { if (event.target.closest('a')) close(); });
    let cursor = null;
    async function load() {
      more.disabled = true;
      more.textContent = t('likes.loading');
      try {
        const page = await api.postReposters(postId, { mode, cursor });
        if (!box.isConnected) return;
        for (const user of page.users) {
          const row = userRow(user);
          if (user.id === state.user?.id) row.querySelector('.name').textContent = t('likes.you');
          if (user.note) row.querySelector('.who').append(el('p', { class: 'home-repost-text', dir: 'auto', text: user.note }));
          list.append(row);
        }
        if (!list.children.length) list.append(el('p', { class: 'muted', text: t('repost.empty') }));
        cursor = page.nextCursor;
        more.hidden = !cursor;
        more.textContent = t('action.loadMore');
      } catch (error) {
        toast(error.message, 'error');
        more.textContent = t('messages.retry');
      } finally {
        more.disabled = false;
      }
    }
    load();
  });
}

function reposterName(user) {
  const link = userLink(user, 'repost-by');
  if (user.id === state.user?.id) link.textContent = t('repost.you');
  link.title = link.textContent;
  link.dir = 'auto';
  return link;
}

function paintRepostLine(card, post, mode) {
  card.querySelector('.home-reposts')?.remove();
  if (!post.reposters?.length) return;
  const [first, second] = post.reposters;
  const others = post.repostCount - 2;
  const open = () => openReposters(post.id, mode);
  // The prefix also opens the sheet: two people can both have left notes.
  const line = el('div', { class: 'home-repost-line' },
    el('button', { class: 'home-repost-open', type: 'button', onClick: open,
      title: t('repost.showPeople'), 'aria-label': t('repost.showPeople'), 'aria-haspopup': 'dialog' },
    icon('repost', 'sm'), t('repost.by')),
    el('span', {}, ' '), reposterName(first),
  );
  if (second) {
    line.append(el('span', {}, others > 0 ? `${t('repost.comma')} ` : ` ${t('repost.and')} `), reposterName(second));
    if (others > 0) line.append(el('span', {}, ` ${t('repost.and')} `),
      el('button', { class: 'home-repost-others', type: 'button', onClick: open, 'aria-haspopup': 'dialog',
        text: t(others === 1 ? 'repost.oneOther' : 'repost.others', { count: formatNumber(others) }) }));
  }
  const note = post.latestRepostNote;
  card.prepend(el('div', { class: 'home-reposts' }, line,
    note ? el('p', { class: 'home-repost-note' }, reposterName(note.author), ': ',
      el('bdi', { class: 'home-repost-text', dir: 'auto', text: note.text })) : null));
}

/** The available feed modes. Only modes TWENTY can actually honour. */
const MODES = [
  { id: 'latest', label: 'feed.modeLatest', icon: 'home' },
  { id: 'friends', label: 'feed.modeFriends', icon: 'people' },
  { id: 'media', label: 'feed.modeMedia', icon: 'image' },
  { id: 'text', label: 'feed.modeText', icon: 'chat' },
  { id: 'tagged', label: 'feed.modeTagged', icon: 'hash' },
  { id: 'hidden_reposts', label: 'feed.modeNoReposts', icon: 'repost' },
];

const TEMP_MUTE_OPTIONS = [
  { hours: 0, label: 'feed.muteForever' },
  { hours: 1, label: 'feed.mute1h' },
  { hours: 8, label: 'feed.mute8h' },
  { hours: 24, label: 'feed.mute24h' },
  { hours: 168, label: 'feed.mute7d' },
];

export async function renderFeed(mount) {
  const wrap = el('div', { class: 'container' });
  // Window of the Day entry point. The dot lights up when today's window is
  // open and this account has not shared a photo yet; its state rides on the
  // existing /api/sync poll, so the header adds no request of its own.
  const windowDot = el('span', { class: 'wotd-dot', hidden: true, 'aria-hidden': 'true' });
  const windowBtn = el('button', {
    class: 'icon-btn wotd-header-btn', type: 'button',
    'aria-label': t('window.title'), title: t('window.title'),
    onClick: () => navigate('/window'),
  }, icon('windowDay'), windowDot);
  // Roll of 20 entry point. The roll stays private until the owner develops
  // and publishes it; the header carries only the way in.
  const rollBtn = el('button', {
    class: 'icon-btn roll-header-btn', type: 'button',
    'aria-label': t('roll.title'), title: t('roll.title'),
    onClick: () => navigate('/roll'),
  }, icon('film'));
  wrap.appendChild(el('div', { class: 'page-header' },
    el('h1', { class: 'page-title' }, icon('home'), t('nav.home')),
    el('div', { class: 'row' },
      el('button', {
        class: 'icon-btn', type: 'button', 'aria-label': t('hashtag.title'), title: t('hashtag.title'),
        onClick: () => navigate('/tag'),
      }, icon('hash')),
      rollBtn,
      windowBtn,
      el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/create') },
        icon('plus', 'sm'), t('profile.newPost')),
    ),
  ));

  function paintWindowDot() {
    const ready = !!(state.window && state.window.open && state.window.canSubmit);
    windowDot.hidden = !ready;
    windowBtn.classList.toggle('has-dot', ready);
    const label = ready ? t('window.openNow') : t('window.title');
    windowBtn.setAttribute('aria-label', label);
    windowBtn.title = label;
  }

  // Per-user feed preferences, stored on the server so the mode survives a
  // refresh and follows the user to another device.
  const prefs = { mode: 'latest', showReposts: true, newestFirst: true };
  if (state.user) {
    try {
      const data = await api.feedPrefs();
      Object.assign(prefs, data.prefs || {});
    } catch {
      /* fall back to defaults */
    }
  }

  if (!mount.isConnected) return;
  const nav = segmentedNav({
    items: MODES.map((mode) => ({ id: mode.id, icon: mode.icon, label: t(mode.label) })),
    selected: prefs.mode,
    ariaLabel: t('feed.controls'),
    onSelect: (id) => {
      prefs.mode = id;
      persist();
      reload();
    },
  });
  // The feed controls (show reposts, newest first, hidden accounts, reset)
  // sit at the end of the mode bar now that the header carries the Window
  // of the Day button instead of the gear.
  const controlsBtn = el('button', {
    class: 'seg-tab feed-controls-btn', type: 'button',
    'aria-label': t('feed.controls'), title: t('feed.controls'),
    onClick: () => openControls(),
  }, icon('gear', 'sm'));
  wrap.appendChild(el('div', { class: 'feed-mode-bar' }, nav.node, controlsBtn));

  // Published announcements from the creator sit above the feed until
  // dismissed on this device. Dismissal never changes server data.
  const annMount = el('div', { class: 'ann-banner-list', 'aria-live': 'polite' });
  wrap.appendChild(annMount);

  // The creator's Station appears above the feed for signed-in viewers while it
  // is on and has something to play; station.js hides it otherwise.
  const stationMount = el('div', { class: 'home-station' });

  const list = el('div');
  const footer = el('div', { style: { marginTop: '.4rem' } });
  const moreBtn = el('button', { class: 'btn btn-block', type: 'button' }, t('action.loadMore'));
  footer.appendChild(moreBtn);
  wrap.append(stationMount, list, footer);
  mount.appendChild(wrap);
  paintWindowDot();
  bindRoute('window', paintWindowDot, wrap);

  if (state.user) {
    const station = stationSection({ context: 'home' });
    if (station) {
      onRouteCleanup(station.dispose);
      stationMount.appendChild(station.node);
    }
  }

  const ANNOUNCEMENT_DISMISSED_KEY = 'twenty_announcements_dismissed';
  function readDismissedAnnouncements() {
    try {
      const parsed = JSON.parse(localStorage.getItem(ANNOUNCEMENT_DISMISSED_KEY) || '[]');
      return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
    } catch {
      return new Set();
    }
  }
  function writeDismissedAnnouncements(set) {
    try {
      localStorage.setItem(ANNOUNCEMENT_DISMISSED_KEY, JSON.stringify([...set].slice(-200)));
    } catch {
      /* storage may be blocked; the banner simply returns next visit */
    }
  }
  async function loadAnnouncements() {
    let announcements = [];
    try {
      const data = await api.announcements();
      announcements = Array.isArray(data.announcements) ? data.announcements : [];
    } catch {
      return;
    }
    if (!annMount.isConnected) return;
    const dismissed = readDismissedAnnouncements();
    const visible = announcements.filter((item) => item && !item.archived && !dismissed.has(String(item.id))).slice(0, 3);
    if (!visible.length) return;
    clear(annMount);
    for (const ann of visible) {
      const dismissBtn = el('button', {
        class: 'icon-btn plain ann-dismiss', type: 'button',
        'aria-label': t('announcements.dismiss'), title: t('announcements.dismiss'),
      }, icon('close', 'sm'));
      const banner = el('div', { class: `ann-banner frame${ann.pinned ? ' pinned' : ''}`, role: 'status' },
        el('span', { class: 'ann-banner-icon' }, icon('bell', 'sm')),
        el('div', { class: 'ann-banner-copy' },
          el('div', { class: 'ann-banner-head' },
            el('strong', { class: 'ann-banner-title', text: ann.title || '' }),
            ann.pinned ? el('span', { class: 'ann-banner-badge', text: t('announcements.pinned') }) : null,
          ),
          el('p', { class: 'ann-banner-body', dir: 'auto', text: ann.body || '' }),
          el('span', { class: 'hint', text: `${t('announcements.by', { name: ann.author?.displayName || ann.author?.username || '' })} · ${fullDate(ann.createdAt)}` }),
        ),
        dismissBtn,
      );
      dismissBtn.addEventListener('click', () => {
        const set = readDismissedAnnouncements();
        set.add(String(ann.id));
        writeDismissedAnnouncements(set);
        banner.remove();
      });
      annMount.appendChild(banner);
    }
  }
  loadAnnouncements();

  let before = null;
  let done = false;
  let loading = false;
  let generation = 0;
  let savingPrefs = Promise.resolve();

  function persist() {
    if (!state.user) return;
    const account = state.user.id;
    const snapshot = { ...prefs };
    savingPrefs = savingPrefs.then(() => {
      if (account === state.user?.id) return api.setFeedPrefs(snapshot);
    }).catch(() => {});
    return savingPrefs;
  }

  function emptyFor() {
    const map = {
      friends: ['people', 'feed.emptyFriends'],
      media: ['image', 'feed.emptyMedia'],
      text: ['chat', 'feed.emptyText'],
      tagged: ['hash', 'feed.emptyTagged'],
      hidden_reposts: ['repost', 'feed.emptyNoReposts'],
      latest: ['image', 'feed.nothing'],
    };
    const [ic, titleKey] = map[prefs.mode] || map.latest;
    return emptyState(ic, t(titleKey), t('feed.beFirst'),
      el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/create') },
        icon('plus', 'sm'), t('feed.sharePhoto')));
  }

  function feedParams() {
    return { mode: prefs.mode, reposts: prefs.showReposts ? '1' : '0', order: prefs.newestFirst ? 'new' : 'old' };
  }

  // A local add/removal can move a loaded card across the current cursor.
  // Leave the server cursor intact and keep that card in order as pages arrive.
  function place(card, post) {
    card.dataset.activityAt = String(post.activityAt);
    const ahead = (other) => {
      if (other === card || !other.dataset.postId) return false;
      if (post.pinnedHome) return true;
      if (other.classList.contains('is-pinned')) return false;
      const diff = post.activityAt - Number(other.dataset.activityAt) || post.id - Number(other.dataset.postId);
      return prefs.newestFirst ? diff > 0 : diff < 0;
    };
    const next = list.lastElementChild && (card.isConnected || ahead(list.lastElementChild))
      ? [...list.children].find(ahead) : null;
    if (!card.isConnected || card.nextElementSibling !== (next || null)) list.insertBefore(card, next || null);
  }

  function addCard(post) {
    if (list.querySelector(`[data-post-id="${post.id}"]`)) return;
    let version = 0;
    const card = postCard(post, {
      onPinnedChange: reload,
      onRepostChange: async (updated, setCount) => {
        const request = ++version;
        if (!prefs.showReposts || prefs.mode === 'hidden_reposts') return;
        try {
          const { posts } = await api.feed({ ...feedParams(), postId: updated.id });
          if (!card.isConnected || request !== version) return;
          const fresh = posts[0];
          if (!fresh) {
            // In Friends, my repost may have been the only reason to see it.
            card.remove();
            if (!list.children.length && done) list.append(emptyFor());
            return;
          }
          setCount(fresh.repostCount);
          paintRepostLine(card, fresh, prefs.mode);
          place(card, fresh);
        } catch (error) {
          if (card.isConnected && request === version) toast(error.message, 'error');
        }
      },
    });
    card.dataset.postId = String(post.id);
    paintRepostLine(card, post, prefs.mode);
    place(card, post);
  }

  async function load() {
    if (loading || done) return;
    const token = generation;
    loading = true;
    list.setAttribute('aria-busy', 'true');
    moreBtn.disabled = true;
    const loader = spinner();
    if (list.children.length) footer.insertBefore(loader, moreBtn);
    else list.appendChild(loader);

    try {
      const { posts, nextBefore } = await api.feed({
        before,
        limit: PAGE_SIZE,
        ...feedParams(),
      });
      if (token !== generation || !mount.isConnected) return;
      loader.remove();
      if (!posts.length && !before) {
        list.appendChild(emptyFor());
        done = true;
      } else {
        for (const post of posts) addCard(post);
        before = nextBefore;
        done = !nextBefore;
      }
    } catch (error) {
      if (token !== generation || !mount.isConnected) return;
      toast(error.message, 'error');
    } finally {
      loader.remove();
      if (token !== generation) return;
      loading = false;
      list.setAttribute('aria-busy', 'false');
      moreBtn.disabled = false;
      footer.style.display = done ? 'none' : '';
    }
  }

  async function reload() {
    ++generation;
    before = null;
    done = false;
    loading = false;
    clear(list);
    footer.style.display = '';
    await load();
  }

  moreBtn.addEventListener('click', load);

  /* ---- feed controls (settings) ---------------------------------------- */
  function openControls() {
    openModal((box, close) => {
      box.appendChild(el('div', { class: 'modal-head' },
        el('h2', {}, icon('gear', 'sm'), ' ', t('feed.controls')),
        el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
      ));

      const switchRow = (labelKey, get, set) => {
        const input = el('input', { type: 'checkbox', class: 'switch-input' });
        input.checked = get();
        input.addEventListener('change', async () => {
          set(input.checked);
          await persist();
          await reload();
        });
        return el('label', { class: 'switch-row' },
          el('span', { class: 'switch-copy' }, el('span', { class: 'switch-title', text: t(labelKey) })),
          el('span', { class: 'switch' }, input, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
        );
      };

      box.appendChild(el('div', { class: 'field' },
        switchRow('feed.showReposts', () => prefs.showReposts, (v) => { prefs.showReposts = v; }),
        switchRow('feed.newestFirst', () => prefs.newestFirst, (v) => { prefs.newestFirst = v; }),
      ));

      // ---- hidden accounts ----
      const hiddenList = el('div', { class: 'user-list', style: { marginTop: '.4rem', minHeight: '2rem' } });
      const refreshHidden = async () => {
        clear(hiddenList);
        hiddenList.appendChild(spinner());
        try {
          const { users } = await api.mutes();
          clear(hiddenList);
          if (!users.length) {
            hiddenList.appendChild(el('p', { class: 'muted', text: t('mute.none') }));
            return;
          }
          for (const muted of users) {
            const restore = el('button', { class: 'btn sm', type: 'button' }, icon('volume', 'sm'), t('feed.restore'));
            const row = el('div', { class: 'user-row frame' },
              avatar(muted, 40),
              el('div', { class: 'who' },
                el('span', { class: 'name', text: muted.displayName || muted.username }),
                el('span', { class: 'handle', text: `@${muted.username}` }),
              ),
              el('div', { class: 'spacer' }),
              restore,
            );
            restore.addEventListener('click', async () => {
              restore.disabled = true;
              try {
                await api.unmuteUser(muted.username);
                toast(t('mute.unmutedToast', { username: muted.username }), 'success');
                await refreshHidden();
                await reload();
              } catch (error) {
                toast(error.message, 'error');
                restore.disabled = false;
              }
            });
            hiddenList.appendChild(row);
          }
        } catch (error) {
          clear(hiddenList);
          hiddenList.appendChild(el('p', { class: 'muted', text: error.message }));
        }
      };

      const nameInput = el('input', { type: 'text', placeholder: '@username', 'aria-label': t('feed.hideAccount') });
      const duration = el('select', { 'aria-label': t('feed.hideDuration') });
      for (const option of TEMP_MUTE_OPTIONS) {
        duration.appendChild(el('option', { value: String(option.hours), text: t(option.label) }));
      }
      const addBtn = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('eyeOff', 'sm'), t('feed.hide'));
      addBtn.addEventListener('click', async () => {
        const username = nameInput.value.trim().replace(/^@/, '');
        if (!username) return;
        const hours = Number(duration.value) || 0;
        addBtn.disabled = true;
        try {
          await api.muteUser(username, hours || undefined);
          toast(t('feed.hiddenToast', { username }), 'success');
          nameInput.value = '';
          await refreshHidden();
          await reload();
        } catch (error) {
          toast(error.message, 'error');
        } finally {
          addBtn.disabled = false;
        }
      });

      box.appendChild(el('div', { class: 'field' },
        el('label', { text: t('feed.hiddenAccounts') }),
        el('p', { class: 'hint', text: t('feed.hiddenHint') }),
        hiddenList,
        el('div', { class: 'row wrap', style: { marginTop: '.5rem', gap: '.4rem' } }, nameInput, duration, addBtn),
      ));

      const reset = el('button', { class: 'btn btn-ghost', type: 'button' }, icon('retry', 'sm'), t('feed.reset'));
      reset.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: t('feed.reset'), message: t('feed.resetConfirm') });
        if (!ok) return;
        prefs.mode = 'latest';
        prefs.showReposts = true;
        prefs.newestFirst = true;
        try {
          await savingPrefs;
          if (state.user) await api.resetFeedPrefs();
        } catch {
          /* keep local defaults regardless */
        }
        nav.set('latest');
        close();
        await reload();
        toast(t('feed.resetDone'), 'success');
      });

      box.appendChild(el('div', { class: 'modal-actions' },
        reset,
        el('button', { class: 'btn btn-primary', type: 'button', onClick: close }, t('action.done')),
      ));

      refreshHidden();
    });
  }

  bindRoute('post:new', (post) => {
    if (!post || loading || window.scrollY > 160) return;
    if (list.querySelector(`[data-post-id="${post.id}"]`)) return;
    // Apply this account's mode, ordering and mute rules to live updates too.
    reload();
  }, wrap);

  await load();
}
