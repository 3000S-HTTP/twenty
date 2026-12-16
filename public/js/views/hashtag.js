/**
 * Hashtag discovery and a single tag's page.
 *
 * `#/tag` lists the tags people are actually using (real trending, computed
 * from posts) and the tags the viewer follows; `#/tag/<tag>` shows one tag with
 * its authorized posts. Following a tag is private and never notifies anyone.
 */
import { el, icon, spinner, emptyState, toast, clear } from '../ui.js';
import { api } from '../api.js';
import { navigate } from '../store.js';
import { postCard } from '../postcard.js';
import { t, formatNumber } from '../i18n.js';

const PAGE_SIZE = 12;

export async function renderHashtag(mount, { tag } = {}) {
  if (tag) await renderTagPage(mount, tag);
  else await renderDiscovery(mount);
}

function hashChip(hashtag, { onFollow } = {}) {
  const chip = el('a', {
    class: 'hashtag-chip',
    href: `#/tag/${encodeURIComponent(hashtag.tag)}`,
  },
    el('span', { class: 'hashtag-chip-tag', dir: 'auto', text: `#${hashtag.display}` }),
    el('span', { class: 'hashtag-chip-count', text: formatNumber(hashtag.postCount || 0) }),
  );
  if (onFollow) {
    const follow = el('button', {
      class: `btn sm ${hashtag.following ? 'btn-ghost' : 'btn-primary'} hashtag-follow`,
      type: 'button',
      'aria-pressed': hashtag.following ? 'true' : 'false',
    }, icon(hashtag.following ? 'check' : 'plus', 'sm'), t(hashtag.following ? 'hashtag.following' : 'hashtag.follow'));
    follow.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onFollow(hashtag, follow);
    });
    chip.appendChild(follow);
  }
  return chip;
}

async function toggleFollow(hashtag, button, onChanged) {
  const following = !hashtag.following;
  button.disabled = true;
  try {
    if (following) await api.followHashtag(hashtag.tag);
    else await api.unfollowHashtag(hashtag.tag);
    hashtag.following = following;
    button.replaceChildren(icon(following ? 'check' : 'plus', 'sm'), t(following ? 'hashtag.following' : 'hashtag.follow'));
    button.classList.toggle('btn-primary', !following);
    button.classList.toggle('btn-ghost', following);
    toast(t(following ? 'hashtag.followed' : 'hashtag.unfollowed', { tag: `#${hashtag.display}` }), 'success');
    if (onChanged) await onChanged();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function renderDiscovery(mount) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(el('div', { class: 'page-header' },
    el('h1', { class: 'page-title' }, icon('hash'), t('hashtag.title')),
    el('button', {
      class: 'btn sm', type: 'button', onClick: () => navigate('/'),
    }, icon('home', 'sm'), t('nav.home')),
  ));

  const searchWrap = el('div', { class: 'hashtag-search field' });
  const searchInput = el('input', {
    type: 'search', placeholder: t('hashtag.searchPlaceholder'), 'aria-label': t('hashtag.searchPlaceholder'),
    dir: 'auto', autocomplete: 'off',
  });
  searchWrap.appendChild(el('div', { class: 'hashtag-search-row' }, icon('search', 'sm'), searchInput));
  const results = el('div', { class: 'hashtag-list hashtag-results' });
  searchWrap.appendChild(results);
  wrap.appendChild(searchWrap);

  const followedSection = el('section', { class: 'hashtag-section' });
  followedSection.appendChild(el('h2', { class: 'section-title' }, t('hashtag.followingTitle')));
  const followedList = el('div', { class: 'hashtag-list' });
  followedSection.appendChild(followedList);
  wrap.appendChild(followedSection);

  const trendingSection = el('section', { class: 'hashtag-section' });
  trendingSection.appendChild(el('h2', { class: 'section-title' }, icon('sparkle', 'sm'), t('hashtag.trendingTitle')));
  const trendingList = el('div', { class: 'hashtag-list' });
  trendingSection.appendChild(trendingList);
  wrap.appendChild(trendingSection);

  mount.appendChild(wrap);

  const paintList = (container, hashtags, { emptyKey, onChanged }) => {
    clear(container);
    if (!hashtags.length) {
      container.appendChild(el('p', { class: 'muted', text: t(emptyKey) }));
      return;
    }
    for (const hashtag of hashtags) {
      container.appendChild(hashChip(hashtag, {
        onFollow: (item, button) => toggleFollow(item, button, onChanged),
      }));
    }
  };

  const loadFollowed = async () => {
    clear(followedList);
    followedList.appendChild(spinner());
    try {
      const { hashtags } = await api.hashtagFollows();
      followedSection.style.display = hashtags.length ? '' : 'none';
      paintList(followedList, hashtags, { emptyKey: 'hashtag.noneFollowing', onChanged: loadFollowed });
    } catch (error) {
      clear(followedList);
      followedList.appendChild(el('p', { class: 'muted', text: error.message }));
    }
  };

  const loadTrending = async () => {
    clear(trendingList);
    trendingList.appendChild(spinner());
    try {
      const { hashtags } = await api.trendingHashtags(20);
      paintList(trendingList, hashtags, { emptyKey: 'hashtag.noneTrending', onChanged: loadTrending });
    } catch (error) {
      clear(trendingList);
      trendingList.appendChild(el('p', { class: 'muted', text: error.message }));
    }
  };

  let searchTimer = null;
  let searchGeneration = 0;
  searchInput.addEventListener('input', () => {
    const generation = ++searchGeneration;
    clearTimeout(searchTimer);
    const query = searchInput.value.trim();
    if (!query) { clear(results); results.style.display = 'none'; return; }
    searchTimer = setTimeout(async () => {
      if (!query) {
        clear(results);
        results.style.display = 'none';
        return;
      }
      try {
        const { hashtags } = await api.searchHashtags(query, 8);
        if (generation !== searchGeneration || !mount.isConnected) return;
        paintList(results, hashtags, { emptyKey: 'hashtag.noResults', onChanged: () => {} });
        results.style.display = '';
      } catch (error) {
        if (generation !== searchGeneration || !mount.isConnected) return;
        clear(results);
        results.appendChild(el('p', { class: 'muted', text: error.message }));
      }
    }, 200);
  });

  await Promise.all([loadFollowed(), loadTrending()]);
}

async function renderTagPage(mount, tag) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(el('button', {
    class: 'btn sm', type: 'button', onClick: () => navigate('/tag'),
  }, icon('back', 'sm'), t('hashtag.allTags')));

  const header = el('div', { class: 'hashtag-header frame', style: { marginTop: '.6rem' } });
  const headerBody = el('div', { class: 'hashtag-header-body' });
  header.appendChild(headerBody);
  wrap.appendChild(header);

  const list = el('div');
  const footer = el('div', { style: { marginTop: '.4rem' } });
  const moreBtn = el('button', { class: 'btn btn-block', type: 'button' }, t('action.loadMore'));
  footer.appendChild(moreBtn);
  wrap.append(list, footer);
  mount.appendChild(wrap);

  let before = null;
  let done = false;
  let loading = false;
  let info = null;

  const paintHeader = () => {
    clear(headerBody);
    const followBtn = el('button', {
      class: `btn ${info.following ? 'btn-ghost' : 'btn-primary'}`,
      type: 'button',
    }, icon(info.following ? 'check' : 'plus', 'sm'), t(info.following ? 'hashtag.following' : 'hashtag.follow'));
    followBtn.addEventListener('click', () => toggleFollow(info, followBtn, async () => {
      paintHeader();
      await reload();
    }));
    headerBody.append(
      el('span', { class: 'hashtag-header-tag', dir: 'auto', text: `#${info.display}` }),
      el('span', { class: 'hashtag-header-stats', text: t('hashtag.stats', {
        posts: formatNumber(info.postCount || 0),
        followers: formatNumber(info.followCount || 0),
      }) }),
      followBtn,
    );
  };

  const load = async () => {
    if (loading || done) return;
    loading = true;
    moreBtn.disabled = true;
    const loader = spinner();
    if (list.children.length) footer.insertBefore(loader, moreBtn);
    else list.appendChild(loader);
    try {
      const data = await api.hashtag(tag, { before, limit: PAGE_SIZE });
      loader.remove();
      info = data.hashtag;
      paintHeader();
      if (!data.posts.length && !before) {
        list.appendChild(emptyState('hash', t('hashtag.empty'), t('hashtag.emptyHint')));
        done = true;
      } else {
        for (const post of data.posts) {
          const card = postCard(post);
          card.dataset.postId = String(post.id);
          list.appendChild(card);
        }
        before = data.nextBefore;
        done = !data.nextBefore;
      }
    } catch (error) {
      loader.remove();
      clear(list);
      clear(headerBody);
      list.appendChild(emptyState('hash', t('hashtag.notFoundTitle'), t('hashtag.notFoundHint'),
        el('button', { class: 'btn', type: 'button', onClick: () => navigate('/tag') }, icon('hash', 'sm'), t('hashtag.allTags'))));
      toast(error.message, 'error');
      done = true;
    } finally {
      loading = false;
      moreBtn.disabled = false;
      footer.style.display = done ? 'none' : '';
    }
  };

  const reload = async () => {
    before = null;
    done = false;
    loading = false;
    clear(list);
    footer.style.display = '';
    await load();
  };

  moreBtn.addEventListener('click', load);
  await load();
}
