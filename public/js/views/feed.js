import { el, icon, spinner, emptyState, toast } from '../ui.js';
import { api } from '../api.js';
import { navigate, bindRoute } from '../store.js';
import { postCard, repostCard } from '../postcard.js';
import { t } from '../i18n.js';

const PAGE_SIZE = 8;

export async function renderFeed(mount) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(el('div', { class: 'row between wrap', style: { marginBottom: '1rem' } },
    el('h1', { class: 'page-title' }, icon('home'), t('nav.home')),
    el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/create') },
      icon('plus', 'sm'), t('profile.newPost')),
  ));

  const list = el('div');
  const footer = el('div', { style: { marginTop: '.4rem' } });
  const moreBtn = el('button', { class: 'btn btn-block', type: 'button' }, t('action.loadMore'));
  footer.appendChild(moreBtn);
  wrap.append(list, footer);
  mount.appendChild(wrap);

  let before = null;
  let done = false;
  let loading = false;

  async function load() {
    if (loading || done) return;
    loading = true;
    moreBtn.disabled = true;
    const loader = spinner();
    if (list.children.length) footer.insertBefore(loader, moreBtn);
    else list.appendChild(loader);

    try {
      const { posts, nextBefore } = await api.feed({ before, limit: PAGE_SIZE });
      loader.remove();
      if (!posts.length && !before) {
        list.appendChild(emptyState('image', t('feed.nothing'), t('feed.beFirst'),
          el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/create') },
            icon('plus', 'sm'), t('feed.sharePhoto'))));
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

  moreBtn.addEventListener('click', load);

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