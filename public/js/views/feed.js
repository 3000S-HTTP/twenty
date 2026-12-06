import { el, icon, spinner, emptyState, toast, openModal, confirmDialog, avatar, clear } from '../ui.js';
import { api } from '../api.js';
import { navigate, bindRoute, state } from '../store.js';
import { postCard, repostCard } from '../postcard.js';
import { t } from '../i18n.js';

const PAGE_SIZE = 8;

/** The available feed modes. Only modes TWENTY can actually honour. */
const MODES = [
  { id: 'latest', label: 'feed.modeLatest', icon: 'home' },
  { id: 'friends', label: 'feed.modeFriends', icon: 'people' },
  { id: 'media', label: 'feed.modeMedia', icon: 'image' },
  { id: 'text', label: 'feed.modeText', icon: 'chat' },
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
  const settingsBtn = el('button', {
    class: 'icon-btn', type: 'button', 'aria-label': t('feed.controls'), title: t('feed.controls'),
  }, icon('gear'));
  wrap.appendChild(el('div', { class: 'row between wrap', style: { marginBottom: '.6rem' } },
    el('h1', { class: 'page-title' }, icon('home'), t('nav.home')),
    el('div', { class: 'row' },
      settingsBtn,
      el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/create') },
        icon('plus', 'sm'), t('profile.newPost')),
    ),
  ));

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

  const chipRow = el('div', { class: 'chip-row', role: 'tablist', 'aria-label': t('feed.controls') });
  const chips = new Map();
  for (const mode of MODES) {
    const chip = el('button', {
      class: 'chip', type: 'button', role: 'tab',
      onClick: () => selectMode(mode.id),
    }, icon(mode.icon, 'sm'), el('span', { text: t(mode.label) }));
    chips.set(mode.id, chip);
    chipRow.appendChild(chip);
  }
  wrap.appendChild(chipRow);

  const list = el('div');
  const footer = el('div', { style: { marginTop: '.4rem' } });
  const moreBtn = el('button', { class: 'btn btn-block', type: 'button' }, t('action.loadMore'));
  footer.appendChild(moreBtn);
  wrap.append(list, footer);
  mount.appendChild(wrap);

  let before = null;
  let done = false;
  let loading = false;

  function paintChips() {
    for (const [id, chip] of chips) {
      const active = id === prefs.mode;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  async function persist() {
    if (!state.user) return;
    try {
      await api.setFeedPrefs({
        mode: prefs.mode,
        showReposts: prefs.showReposts,
        newestFirst: prefs.newestFirst,
      });
    } catch {
      /* the feed still works with local state */
    }
  }

  function emptyFor() {
    const map = {
      friends: ['people', 'feed.emptyFriends'],
      media: ['image', 'feed.emptyMedia'],
      text: ['chat', 'feed.emptyText'],
      hidden_reposts: ['repost', 'feed.emptyNoReposts'],
      latest: ['image', 'feed.nothing'],
    };
    const [ic, titleKey] = map[prefs.mode] || map.latest;
    return emptyState(ic, t(titleKey), t('feed.beFirst'),
      el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/create') },
        icon('plus', 'sm'), t('feed.sharePhoto')));
  }

  async function load() {
    if (loading || done) return;
    loading = true;
    moreBtn.disabled = true;
    const loader = spinner();
    if (list.children.length) footer.insertBefore(loader, moreBtn);
    else list.appendChild(loader);

    try {
      const { posts, nextBefore } = await api.feed({
        before,
        limit: PAGE_SIZE,
        mode: prefs.mode,
        reposts: prefs.showReposts ? undefined : '0',
        order: prefs.newestFirst ? undefined : 'old',
      });
      loader.remove();
      if (!posts.length && !before) {
        list.appendChild(emptyFor());
        done = true;
      } else {
        for (const item of posts) {
          const isRepost = item && item.kind === 'repost';
          const card = isRepost ? repostCard(item) : postCard(item);
          card.dataset.postId = String(isRepost ? item.post.id : item.id);
          list.appendChild(card);
        }
        before = nextBefore;
        done = !nextBefore;
      }
    } catch (error) {
      loader.remove();
      toast(error.message, 'error');
    } finally {
      loading = false;
      moreBtn.disabled = false;
      footer.style.display = done ? 'none' : '';
    }
  }

  async function reload() {
    before = null;
    done = false;
    loading = false;
    clear(list);
    footer.style.display = '';
    await load();
  }

  async function selectMode(id) {
    if (prefs.mode === id) return;
    prefs.mode = id;
    paintChips();
    await persist();
    await reload();
  }

  paintChips();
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
          if (state.user) await api.resetFeedPrefs();
        } catch {
          /* keep local defaults regardless */
        }
        paintChips();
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

  settingsBtn.addEventListener('click', openControls);

  bindRoute('post:new', (post) => {
    if (!post) return;
    if (list.querySelector(`[data-post-id="${post.id}"]`)) return;
    list.querySelector('.empty-state')?.remove();
    const card = postCard(post);
    card.dataset.postId = String(post.id);
    // Keep a Home pin first; otherwise prepend the new post as usual.
    const pinned = list.querySelector('.post.is-pinned');
    if (pinned) pinned.after(card);
    else list.prepend(card);
  });

  await load();
}
