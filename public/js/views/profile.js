import {
  el, icon, clear, spinner, avatar, emptyState, toast, creatorBadge, flowerBadge,
  confirmDialog, openModal, fullDate,
} from '../ui.js';
import { api } from '../api.js';
import { navigate, on, onRouteCleanup } from '../store.js';
import { gridItem } from '../postcard.js';
import { openEditProfile, openFriendsList, friendButton } from '../components.js';
import { optimizeImage, MAX_UPLOAD_BYTES } from '../img.js';
import { compressAudio, probeMedia, formatBytes, CompressionError, uploadBlob } from '../media.js';
import { applyCrop } from '../crop.js';
import { openCropEditor, cropPayload } from '../imgedit.js';
import { t, formatNumber } from '../i18n.js';
import { openReportDialog } from '../report-center.js';
import { openIdCardDialog, presenceBadge, presenceDot } from '../v10-ui.js';
import { stationSection } from '../station.js';
import {
  formatClock, registerMusicControl, stopMusicFor, reconcileProfileMusic, isRepeatOne, setRepeatOne,
} from '../music.js';

/* Songs may be up to 5 MB; the hosted backend splits larger clips into parts. */
const MAX_AUDIO_BYTES = 5_000_000;

/* Only the protocol is hidden from the visible label; the rest of the URL —
 * domain, subdomain, path, query and fragment — is preserved verbatim. */
const displayLink = (url) => String(url || '').replace(/^https?:\/\//i, '');

export async function renderProfile(mount, { username }) {
  /* Playback controllers created by the current profile render. Disposing them
     on reload/route change releases their media elements and listeners. */
  const musicCleanups = [];
  const trackMusic = (dispose) => { musicCleanups.push(dispose); };
  /* Leaving the route only detaches this page's music controls; playback
     itself lives in the floating player and keeps going across routes. */
  const releaseMusic = () => {
    for (const dispose of musicCleanups.splice(0)) {
      try { dispose(); } catch { /* ignore */ }
    }
  };
  /* Keeps profile grid tiles in step with edits made from a post card or the
     Station without reloading the profile. */
  let offGridUpdate = null;
  const releaseGrid = () => {
    if (offGridUpdate) { offGridUpdate(); offGridUpdate = null; }
  };
  onRouteCleanup(() => { releaseMusic(); releaseGrid(); });
  const wrap = el('div', { class: 'container wide profile-view' });
  mount.appendChild(wrap);
  const content = el('div');
  wrap.appendChild(content);

  async function load() {
    releaseMusic();
    releaseGrid();
    clear(content);
    content.appendChild(spinner());
    let profile;
    try {
      profile = await api.profile(username);
    } catch (error) {
      if (!mount.isConnected) return;
      clear(content);
      content.appendChild(emptyState('user', t('profile.notFound'), error.message,
        el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/') }, t('profile.goHome'))));
      return;
    }

    if (!mount.isConnected) return;
    clear(content);
    const songs = profile.songs || [];
    reconcileProfileMusic(`/u/${encodeURIComponent(profile.user.username)}`, songs);
    content.appendChild(headCard(profile, songs, trackMusic));
    const station = stationSection(profile);
    if (station) {
      trackMusic(station.dispose);
      content.appendChild(station.node);
    }
    const favorites = favoritesSection(profile, load);
    if (favorites) content.appendChild(favorites);
    content.appendChild(await gridSection(profile));
  }

  /** Chronological entries, then the owner's optional custom presentation order. */
  function buildEntries(profile) {
    const base = [
      ...profile.posts.map((post) => ({
        post, key: `p:${post.id}`, at: Number(post.createdAt) || 0, reposted: false,
      })),
      ...(profile.reposts || []).map((repost) => ({
        post: repost.post,
        key: `r:${repost.repostId}`,
        at: Number(repost.repostedAt) || 0,
        reposted: true,
      })),
    ];
    const order = Array.isArray(profile.order) ? profile.order : [];
    const rank = new Map(order.map((key, index) => [key, index]));
    return base.sort((a, b) => {
      const ra = rank.has(a.key) ? rank.get(a.key) : -1;
      const rb = rank.has(b.key) ? rank.get(b.key) : -1;
      if (ra !== rb) {
        // Entries not in the saved order (for example a brand-new post) stay
        // newest-first above the custom order.
        if (ra < 0) return -1;
        if (rb < 0) return 1;
        return ra - rb;
      }
      return b.at - a.at;
    });
  }

  async function gridSection(profile) {
    const entries = buildEntries(profile);
    const section = el('div');
    if (!entries.length) {
      section.appendChild(emptyState('image', t('profile.noPosts'),
        profile.user.isMe
          ? t('profile.firstPhoto')
          : t('profile.hasNotPosted', { name: profile.user.displayName || profile.user.username }),
        profile.user.isMe
          ? el('button', { class: 'btn btn-primary', type: 'button', onClick: () => navigate('/create') },
              icon('plus', 'sm'), t('feed.sharePhoto'))
          : null));
      if (profile.user.isMe) {
        section.appendChild(el('div', { class: 'grid-head', style: { justifyContent: 'center', marginTop: '.8rem' } },
          hiddenPostsButton()));
      }
      return section;
    }

    const title = el('h2', { class: 'grid-title' }, icon('image'), t('profile.posts'));
    let arrangeBtn = null;
    if (profile.user.isMe) {
      arrangeBtn = el('button', { class: 'btn sm btn-ghost grid-arrange-btn', type: 'button' },
        icon('grip', 'sm'), t('profile.arrange'));
      arrangeBtn.addEventListener('click', () => {
        startArrange(entries.map((entry) => entry.key));
      });
    }
    const headActions = el('div', { class: 'grid-head-actions' },
      profile.user.isMe ? hiddenPostsButton() : null,
      arrangeBtn);
    const grid = gridView(entries);
    section.append(el('div', { class: 'grid-head' }, title, headActions), grid);
    const byPostId = new Map();
    for (const entry of entries) {
      if (!byPostId.has(String(entry.post.id))) byPostId.set(String(entry.post.id), []);
      byPostId.get(String(entry.post.id)).push(entry);
    }
    offGridUpdate = on('post:updated', (payload) => {
      if (!payload || payload.id === undefined || !payload.post) return;
      const matching = byPostId.get(String(payload.id));
      if (!matching) return;
      for (const entry of matching) {
        if (payload.post.image !== undefined) entry.post.image = payload.post.image;
        if (payload.post.coverCrop !== undefined) entry.post.coverCrop = payload.post.coverCrop;
        if (payload.post.caption !== undefined) entry.post.caption = payload.post.caption;
        if (payload.post.video !== undefined) entry.post.video = payload.post.video;
      }
      for (const tile of section.querySelectorAll('.grid-item[data-post-id]')) {
        if (tile.dataset.postId !== String(payload.id)) continue;
        const img = tile.querySelector('img');
        if (img && payload.post.image) {
          img.removeAttribute('style');
          img.src = payload.post.image;
          applyCrop(img, payload.post.coverCrop);
        }
      }
    });
    return section;

    /** Owner-only drag/touch arrangement; only presentation order is saved. */
    function startArrange(initialOrder) {
      let order = initialOrder.slice();
      const byKey = new Map(entries.map((entry) => [entry.key, entry]));
      const grid = el('div', { class: 'post-grid arrange-mode' });
      const bar = el('div', { class: 'arrange-bar' },
        el('span', { class: 'hint', text: t('profile.arrangeHint') }),
        el('div', { class: 'spacer' }),
        el('button', { class: 'btn sm btn-ghost', type: 'button', onClick: () => gridSectionReload() }, t('action.cancel')),
        el('button', { class: 'btn sm btn-primary', type: 'button', onClick: save }, t('action.save')),
      );
      let saving = false;

      function paint() {
        clear(grid);
        order.forEach((key, index) => {
          const entry = byKey.get(key);
          if (!entry) return;
          const tile = el('div', {
            class: 'grid-item arrange-tile', role: 'button', tabindex: '0',
            'aria-label': t('carousel.slide', { current: formatNumber(index + 1), total: formatNumber(order.length) }),
            dataset: { key, postId: String(entry.post.id) },
          });
          if (entry.post.image) {
            tile.appendChild(applyCrop(el('img', { src: entry.post.image, alt: '', loading: 'lazy' }), entry.post.coverCrop));
          } else {
            tile.appendChild(el('span', { class: 'grid-note-text', text: entry.post.caption }));
          }
          if (entry.reposted) tile.appendChild(el('span', { class: 'grid-repost-flag' }, icon('repost', 'sm')));
          tile.append(
            el('span', { class: 'arrange-index', text: formatNumber(index + 1) }),
            el('span', { class: 'arrange-grip' }, icon('grip', 'sm')),
            el('span', { class: 'arrange-moves' },
              el('button', {
                class: 'arrange-move', type: 'button', disabled: index === 0,
                'aria-label': t('create.moveLeft'), onClick: (event) => { event.stopPropagation(); move(index, -1); },
              }, icon('moveLeft', 'sm')),
              el('button', {
                class: 'arrange-move', type: 'button', disabled: index === order.length - 1,
                'aria-label': t('create.moveRight'), onClick: (event) => { event.stopPropagation(); move(index, 1); },
              }, icon('moveRight', 'sm')),
            ),
          );
          tile.addEventListener('dragstart', () => { dragKey = key; });
          tile.addEventListener('dragover', (event) => event.preventDefault());
          tile.addEventListener('drop', () => {
            if (!dragKey || dragKey === key) return;
            const from = order.indexOf(dragKey);
            const to = order.indexOf(key);
            if (from < 0 || to < 0) return;
            const [moved] = order.splice(from, 1);
            order.splice(to, 0, moved);
            dragKey = null;
            paint();
          });
          attachTouchReorder(tile, key);
          grid.appendChild(tile);
        });
      }

      let dragKey = null;
      let touch = null;

      function move(index, delta) {
        const to = index + delta;
        if (to < 0 || to >= order.length) return;
        const [item] = order.splice(index, 1);
        order.splice(to, 0, item);
        paint();
      }

      /** Pointer-based drag so touch devices can reorder without HTML5 drag. */
      function attachTouchReorder(tile, key) {
        const move = (event) => {
          if (!touch || touch.id !== event.pointerId) return;
          event.preventDefault();
          const under = document.elementFromPoint(event.clientX, event.clientY)?.closest('.arrange-tile');
          if (!under || under === tile) return;
          const underRect = under.getBoundingClientRect();
          const sameRow = Math.abs(event.clientY - (underRect.top + underRect.height / 2)) < underRect.height / 2;
          const after = sameRow
            ? event.clientX > underRect.left + underRect.width / 2
            : event.clientY > underRect.top + underRect.height / 2;
          const reference = after ? under.nextSibling : under;
          // Re-inserting a tile at its current spot drops touch pointer capture
          // in Chrome, which strands the drag (the next tile's left half stops
          // receiving moves). Only touch the DOM when the order changes.
          if (reference === tile || reference === tile.nextSibling) return;
          grid.insertBefore(tile, reference);
          syncFromDom();
        };
        const end = (event) => {
          if (!touch || (event && event.pointerId !== touch.id)) return;
          const pointerId = touch.id;
          touch = null;
          tile.classList.remove('dragging');
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', end);
          window.removeEventListener('pointercancel', end);
          try { if (tile.hasPointerCapture?.(pointerId)) tile.releasePointerCapture(pointerId); } catch {}
        };
        tile.addEventListener('pointerdown', (event) => {
          if (event.pointerType === 'mouse' || touch) return;
          event.preventDefault();
          tile.setPointerCapture?.(event.pointerId);
          touch = { key, id: event.pointerId };
          tile.classList.add('dragging');
          // Listen on window so a lost capture (for example when the tile is
          // re-inserted) cannot cut the drag gesture short.
          window.addEventListener('pointermove', move, { passive: false });
          window.addEventListener('pointerup', end);
          window.addEventListener('pointercancel', end);
        });
      }

      function syncFromDom() {
        order = [...grid.querySelectorAll('.arrange-tile')].map((node) => node.dataset.key);
        order.forEach((key, index) => {
          const node = grid.querySelector(`.arrange-tile[data-key="${key}"]`);
          const badge = node?.querySelector('.arrange-index');
          if (badge) badge.textContent = formatNumber(index + 1);
        });
      }

      async function save() {
        if (saving) return;
        saving = true;
        try {
          await api.reorderProfile(order);
          toast(t('profile.arrangeSaved'), 'success');
          load();
        } catch (error) {
          toast(error.message, 'error');
          saving = false;
        }
      }

      function gridSectionReload() { load(); }

      section.replaceChildren(bar, grid);
      paint();
    }
  }

  function gridView(entries, { arrange = false } = {}) {
    const grid = el('div', { class: `post-grid${arrange ? ' arrange-mode' : ''}` });
    entries.forEach((entry, index) => {
      const tile = gridItem(entry.post, { reposted: entry.reposted });
      if (arrange) tile.dataset.key = entry.key;
      tile.dataset.postId = String(entry.post.id);
      grid.appendChild(tile);
    });
    return grid;
  }

  /* ---- hidden from Posts (owner-only, reversible) ------------------- */

  function hiddenPostsButton() {
    const btn = el('button', { class: 'btn sm btn-ghost', type: 'button' },
      icon('eyeOff', 'sm'), t('profile.hiddenPosts'));
    btn.addEventListener('click', () => openHiddenPosts());
    return btn;
  }

  async function openHiddenPosts() {
    let posts = [];
    try {
      posts = (await api.hiddenPosts()).posts || [];
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    openModal((box, close) => {
      box.appendChild(el('div', { class: 'modal-head' },
        el('h2', {}, icon('eyeOff', 'sm'), ' ', t('profile.hiddenPosts'))));
      if (!posts.length) {
        box.appendChild(el('p', { class: 'muted', text: t('profile.noHiddenPosts') }));
        return;
      }
      box.appendChild(el('p', { class: 'hint', text: t('profile.hiddenPostsHint') }));
      const list = el('div', { class: 'hidden-list' });
      for (const post of posts) {
        const thumb = el('span', { class: 'hidden-thumb' });
        if (post.image) thumb.appendChild(el('img', { src: post.image, alt: '', loading: 'lazy' }));
        else thumb.appendChild(icon('pencil', 'sm'));
        const text = String(post.caption || '').replace(/\s+/g, ' ').trim();
        const body = el('div', { class: 'hidden-body' },
          el('span', { class: 'hidden-text', dir: 'auto', text: text ? (text.length > 90 ? `${text.slice(0, 89)}…` : text) : t('post.noCaption') }),
          el('span', { class: 'hidden-meta', text: fullDate(post.createdAt) }),
        );
        const show = el('button', { class: 'btn sm btn-primary', type: 'button' },
          icon('eye', 'sm'), t('post.showInPosts'));
        const row = el('div', { class: 'hidden-row' }, thumb, body, show);
        show.addEventListener('click', async () => {
          show.disabled = true;
          try {
            await api.setPostVisibility(post.id, false);
            toast(t('post.shownInPosts'), 'success');
            row.remove();
            load();
            if (!list.children.length) close();
          } catch (error) {
            toast(error.message, 'error');
            show.disabled = false;
          }
        });
        list.appendChild(row);
      }
      box.appendChild(list);
    });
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

  function headCard(profile, songs, trackMusic) {
    const user = profile.user;
    const card = el('section', { class: 'frame profile-card', style: { marginBottom: '1.4rem' } });

    const friendsStat = statNode(profile.friends, 'profile.friendsLabelOne', 'profile.friendsLabel', {
      button: true, ariaLabel: t('profile.friendsTitle'),
      onClick: () => openFriendsList(user.username),
    });
    const setFriends = (count) => {
      friendsStat.number.textContent = formatNumber(count);
      friendsStat.word.textContent = ` ${t(count === 1 ? 'profile.friendsLabelOne' : 'profile.friendsLabel')}`;
    };
    const postsStat = statNode(profile.postCount, 'profile.postsLabelOne', 'profile.postsLabel');

    const statsRow = el('div', { class: 'profile-stats' }, postsStat.node, friendsStat.node);
    const meta = el('div', { class: 'profile-meta' },
      el('h1', { class: 'display-name name-row' },
        el('span', { text: user.displayName || user.username }),
        flowerBadge(user),
        creatorBadge(user),
        // Pronouns are only rendered when the person chose to share them.
        user.pronouns ? el('span', { class: 'profile-pronouns', text: user.pronouns }) : null,
      ),
      el('span', { class: 'handle-row' },
        el('span', { class: 'handle', text: `@${user.username}` }),
        !user.isMe && user.relation === 'incoming'
          ? el('span', { class: 'follows-you', text: t('friends.incoming') })
          : null,
      ),
      presenceBadge(user.presence),
      statsRow,
    );

    card.appendChild(el('div', { class: 'profile-head' },
      el('span', { class: 'avatar-presence-wrap' }, avatar(user, 96), presenceDot(user.presence)),
      meta,
    ));


    if (user.bio) card.appendChild(el('p', { class: 'profile-bio', text: user.bio }));

    // One validated external link. The protocol is hidden from the label only;
    // the full URL stays as the destination and in the accessible name.
    if (user.link) {
      card.appendChild(el('a', {
        class: 'profile-link', href: user.link,
        target: '_blank', rel: 'noopener noreferrer nofollow',
        title: t('profile.linkTitle', { url: user.link }),
        'aria-label': t('profile.linkAria', { url: user.link }),
      },
        icon('link', 'sm'),
        el('span', { class: 'profile-link-url', text: displayLink(user.link) }),
      ));
    }

    if (user.muted) {
      card.appendChild(el('p', { class: 'profile-muted-note' },
        icon('volumeOff', 'sm'), el('span', { text: t('mute.mutedProfile') })));
    }

    /* Mute/unmute lives in a small profile menu, next to friend and message. */
    function profileMenu() {
      let muted = !!user.muted;
      const btn = el('button', {
        class: 'icon-btn plain', type: 'button',
        'aria-label': t('mute.action'), title: t('mute.action'),
      }, icon('dots'));
      btn.addEventListener('click', () => {
        openModal((box, close) => {
          box.appendChild(el('div', { class: 'modal-head' },
            el('h2', {}, icon('dots', 'sm'), ' ', `@${user.username}`),
          ));
          const sheet = el('div', { class: 'sheet' });
          sheet.appendChild(el('button', {
            class: 'sheet-item', type: 'button',
            onClick: async () => {
              close();
              try {
                if (muted) {
                  await api.unmuteUser(user.username);
                  muted = false; user.muted = false;
                  toast(t('mute.unmutedToast', { username: user.username }), 'success');
                } else {
                  await api.muteUser(user.username);
                  muted = true; user.muted = true;
                  toast(t('mute.mutedToast', { username: user.username }), 'success');
                }
                load();
              } catch (error) {
                toast(error.message, 'error');
              }
            },
          }, icon(muted ? 'volume' : 'volumeOff', 'sm'), el('span', { text: muted ? t('mute.unmute') : t('mute.action') })));
          sheet.appendChild(el('button', {
            class: 'sheet-item danger', type: 'button',
            onClick: () => {
              close();
              openReportDialog({
                targetType: 'user', targetId: user.id,
                label: user.displayName || user.username,
              });
            },
          }, icon('flag', 'sm'), el('span', { text: t('report.thisUser') })));
          box.appendChild(sheet);
        });
      });
      return btn;
    }

    const idCardButton = () => el('button', {
      class: 'btn btn-ghost', type: 'button',
      onClick: () => openIdCardDialog(profile, { onUpdated: () => load() }),
    }, icon('idcard', 'sm'), t('idcard.action'));
    const actions = el('div', { class: 'profile-actions' });
    if (user.isMe) {
      actions.append(
        el('button', { class: 'btn', type: 'button', onClick: () => openEditProfile(() => load()) },
          icon('pencil', 'sm'), t('profile.edit')),
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: () => navigate('/create') },
          icon('plus', 'sm'), t('profile.newPost')),
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: () => navigate('/flower') },
          icon('flower', 'sm'), t('flower.myFlower')),
        idCardButton(),
      );
    } else {
      actions.append(
        friendButton(user, { size: '', onChange: (result) => setFriends(result.friends) }),
        messageButton(user),
        idCardButton(),
        profileMenu(),
      );
    }
    if (profile.garden && profile.garden.canView) {
      actions.appendChild(el('button', {
        class: 'btn btn-ghost', type: 'button',
        onClick: () => navigate(`/u/${encodeURIComponent(user.username)}/garden`),
      }, icon('sprout', 'sm'), t('flower.garden'),
        profile.garden.flowerCount ? el('span', { class: 'flower-count', text: formatNumber(profile.garden.flowerCount) }) : null));
    }
    card.appendChild(actions);
    const music = musicCard(user, songs, load, trackMusic);
    if (music) card.appendChild(music);
    return card;
  }

  await load();
}

/* ------------------------------------------------------------------ */
/* Songs                                                               */
/* ------------------------------------------------------------------ */

function musicCard(user, songs, reload, trackMusic) {
  // A profile holds a single song; show the newest in case older rows remain.
  const current = songs.slice(0, 1);
  if (!current.length && !user.isMe) return null;

  const section = el('section', { class: 'profile-music pm', 'aria-label': t('songs.profileLabel') });
  const head = el('div', { class: 'pm-head' },
    el('span', { class: 'pm-head-label' },
      el('span', { class: 'pm-note', 'aria-hidden': 'true', text: '♫' }),
      el('span', { text: t('songs.profileLabel') }),
    ),
  );

  if (!current.length) {
    // Only the owner reaches this branch (a visitor never sees an empty section).
    const empty = el('div', { class: 'profile-music-empty' },
      el('span', { class: 'profile-music-empty-icon' }, icon('music', 'sm')),
      el('span', { class: 'profile-music-empty-text', text: t('songs.emptyOwn') }),
      el('button', {
        class: 'btn sm btn-primary profile-music-upload', type: 'button',
        onClick: () => openSongUpload(reload, false),
      }, icon('upload', 'sm'), t('songs.upload')),
    );
    section.append(head, empty);
    return section;
  }

  if (user.isMe) {
    const del = el('button', {
      class: 'pm-head-btn pm-delete', type: 'button',
      'aria-label': t('songs.delete'), title: t('songs.delete'),
    }, icon('trash', 'sm'));
    del.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: t('songs.deleteTitle'),
        message: t('songs.deleteMessage'),
        confirmLabel: t('action.delete'),
        cancelLabel: t('action.cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deleteSong(current[0].id);
        stopMusicFor(`song:${current[0].id}`);
        toast(t('songs.deleted'), 'success');
        reload();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
    head.append(
      el('button', {
        class: 'pm-head-btn pm-replace', type: 'button',
        onClick: () => openSongUpload(reload, true),
      }, t('songs.replace')),
      del,
    );
  }

  section.append(head, songCard(current[0], user, trackMusic));
  return section;
}

const PIXEL_PLAY = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 1h2v1h2v1h2v1h2v1h1v2h-1v1H8v1H6v1H4v1H2z"/></svg>';
const PIXEL_PAUSE = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 1h3v10H2zM7 1h3v10H7z"/></svg>';
const PIXEL_REPEAT = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M8 0h1v1h1v1h1v1h-1v1H9v1H8V4H3v3H1V3h1V2h6zM11 5v4h-1v1H4v2H3v-1H2v-1H1V8h1V7h1V6h1v2h5V5z"/></svg>';
const PIXEL_COVER = '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true"><path fill="#1a1b3c" d="M0 0h16v16H0z"/><path fill="#f4c877" d="M10 2h3v1h1v3h-1v1h-3V6H9V3h1z"/><path fill="#4a3f6b" d="M0 11h2v-1h2V9h2v1h2v1h2V9h2V8h2v1h2v7H0z"/><path fill="#f0875f" d="M0 13h16v1H0z"/><path fill="#eceefb" d="M2 2h1v1H2zM6 4h1v1H6zM4 7h1v1H4z"/></svg>';

function songCard(song, user, trackMusic) {
  const title = song.title || t('music.untitled');
  const artist = song.artist || `@${user.username}`;
  const fullName = [title, artist].filter(Boolean).join(' — ');
  const knownDuration = Number(song.duration) > 0 ? Number(song.duration) : 0;

  const label = el('div', { class: 'pm-label' });
  if (song.cover) {
    label.appendChild(el('img', { src: song.cover, alt: '', loading: 'lazy', decoding: 'async' }));
  } else {
    label.appendChild(el('span', { class: 'pm-label-fallback', html: PIXEL_COVER }));
  }

  const turn = el('div', { class: 'pm-turn', 'aria-hidden': 'true' },
    el('div', { class: 'pm-disc' }, label),
    el('div', { class: 'pm-shine' }),
    el('span', {
      class: 'pm-arm',
      html: '<svg viewBox="0 0 96 96" aria-hidden="true"><g class="needle"><path d="M84 12V40L71 58" fill="none" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round"/><path d="M71 54l6 4-6 9-6-4z" fill="var(--pm-trim)" stroke="var(--ink)" stroke-width="1.5"/></g><circle cx="84" cy="12" r="6" fill="var(--card)" stroke="var(--ink)" stroke-width="2"/><circle cx="84" cy="12" r="2" fill="var(--pm-trim)"/></svg>',
    }),
  );

  const equalizer = el('span', { class: 'pm-eq', 'aria-hidden': 'true' });
  for (let i = 0; i < 7; i += 1) {
    equalizer.appendChild(el('i', { style: { animationDelay: `${-(i * 0.17).toFixed(2)}s` } }));
  }

  const playBtn = el('button', {
    class: 'pm-btn pm-play', type: 'button',
    'aria-label': `${t('songs.play')} — ${fullName}`, title: t('songs.play'),
    html: PIXEL_PLAY,
  });
  const repeatBtn = el('button', {
    class: 'pm-btn pm-repeat', type: 'button',
    'aria-label': t('songs.repeat'), title: t('songs.repeat'), 'aria-pressed': 'false',
    html: PIXEL_REPEAT,
  });

  const elapsed = el('span', { class: 'pm-now', text: '0:00' });
  const total = el('span', { class: 'pm-total', text: knownDuration ? formatClock(knownDuration) : '0:00' });
  const time = el('div', { class: 'pm-time', dir: 'ltr' },
    elapsed, el('span', { class: 'pm-sep', text: '/' }), total);

  const info = el('div', { class: 'pm-info' },
    el('h2', { class: 'pm-title', title }, el('bdi', { dir: 'auto', text: title })),
    el('div', { class: 'pm-sub' },
      el('span', { class: 'pm-artist', title }, el('bdi', { dir: 'auto', text: artist })),
      equalizer,
    ),
    el('div', { class: 'pm-ctrl' }, playBtn, repeatBtn),
    time,
  );

  const top = el('div', { class: 'pm-top' }, turn, info);

  const statusText = el('span', { class: 'pm-status-text', text: t('songs.playError') });
  const retryBtn = el('button', { class: 'pm-retry', type: 'button' }, icon('retry', 'sm'), t('music.retry'));
  const status = el('div', { class: 'pm-status', hidden: true, role: 'status' },
    icon('volumeOff', 'sm'), statusText, retryBtn);
  const live = el('span', { class: 'sr-only', 'aria-live': 'polite' });

  const loadingText = el('span', { class: 'pm-loading-text', text: '' });
  const loadingRow = el('div', { class: 'pm-loading', hidden: true, 'aria-hidden': 'true' },
    el('span', { class: 'spinner sm' }), loadingText);

  const deck = el('div', {
    class: 'pm-deck', role: 'group', 'aria-label': `${t('songs.profileLabel')} — ${fullName}`,
    'data-state': 'idle',
  },
    top,
    loadingRow,
    status,
    live,
  );

  const paintProgress = (next) => {
    const elapsedTime = Number.isFinite(next.elapsed) ? next.elapsed : 0;
    const totalTime = Number.isFinite(next.total) ? next.total : 0;
    elapsed.textContent = formatClock(elapsedTime);
    if (totalTime > 0) total.textContent = formatClock(totalTime);
  };

  const paintState = (state) => {
    const active = state === 'loading' || state === 'buffering' || state === 'playing';
    const busy = state === 'loading' || state === 'buffering';
    const spinning = state === 'playing' || state === 'buffering';
    const failed = state === 'error';
    deck.dataset.state = state;
    deck.classList.toggle('is-playing', spinning);
    deck.classList.toggle('is-loading', state === 'loading');
    deck.classList.toggle('is-busy', busy);
    deck.classList.toggle('is-error', failed);
    playBtn.classList.toggle('is-busy', busy);
    playBtn.classList.toggle('is-error', failed);
    playBtn.setAttribute('aria-busy', String(busy));
    const labelText = failed ? t('music.retry') : (active ? t('songs.pause') : t('songs.play'));
    playBtn.title = labelText;
    playBtn.setAttribute('aria-label', `${labelText} — ${fullName}`);
    if (busy) playBtn.innerHTML = '<span class="spinner sm" aria-hidden="true"></span>';
    else if (failed) playBtn.replaceChildren(icon('retry', 'sm'));
    else playBtn.innerHTML = active ? PIXEL_PAUSE : PIXEL_PLAY;
    status.hidden = !failed;
    loadingRow.hidden = !busy;
    loadingText.textContent = busy
      ? (state === 'loading' ? t('music.stateLoading') : t('music.stateBuffering'))
      : '';
    live.textContent = failed ? t('songs.playError')
      : state === 'loading' ? t('music.stateLoading')
      : state === 'buffering' ? t('music.stateBuffering') : '';
  };

  paintProgress({ elapsed: 0, total: knownDuration });
  paintState('idle');

  const control = registerMusicControl({
    id: `song:${song.id}`,
    music: {
      title: song.title || '',
      artist: song.artist || '',
      audio: song.audio || '',
      cover: song.cover || '',
      duration: knownDuration,
    },
    source: { kind: 'profile', path: `/u/${encodeURIComponent(user.username)}` },
    node: deck,
    onPaint: (snapshot) => {
      paintState(snapshot.active ? snapshot.state : 'idle');
      if (snapshot.active && snapshot.progress) paintProgress(snapshot.progress);
      else paintProgress({ elapsed: 0, total: knownDuration });
      repeatBtn.setAttribute('aria-pressed', String(!!snapshot.repeatOne));
    },
    onError: () => toast(t('songs.playError'), 'error'),
  });
  trackMusic(() => control.unregister());

  playBtn.addEventListener('click', () => control.toggle());
  retryBtn.addEventListener('click', () => control.toggle());
  repeatBtn.addEventListener('click', () => setRepeatOne(!isRepeatOne()));

  return deck;
}

function openSongUpload(reload, replacing = false) {
  const fileAccept = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.webm';
  const titleInput = el('input', {
    type: 'text', class: 'content-input', dir: 'auto', maxlength: '60',
    placeholder: t('songs.titlePlaceholder'), autocomplete: 'off',
  });
  titleInput.id = 'song-title-input';
  const artistInput = el('input', {
    type: 'text', class: 'content-input', dir: 'auto', maxlength: '60',
    placeholder: t('songs.artistPlaceholder'), autocomplete: 'off',
  });
  artistInput.id = 'song-artist-input';
  const audioInput = el('input', { type: 'file', accept: fileAccept, class: 'song-file', id: 'song-audio-input' });
  const coverInput = el('input', { type: 'file', accept: 'image/*', class: 'song-file', id: 'song-cover-input' });
  const audioNote = el('span', { class: 'file-note' });
  const audioMeta = el('span', { class: 'file-note audio-meta' });
  const coverNote = el('span', { class: 'file-note' });
  const errorBox = el('div');

  // The profile music upload reuses the exact Direct compression engine. The
  // original file is never touched: compression only decides which blob is
  // uploaded, and it is always the user's explicit choice.
  const compress = el('input', { type: 'checkbox', id: 'song-compress' });
  const compressRow = el('label', { class: 'switch-row', for: 'song-compress' },
    el('span', { class: 'switch-copy' },
      el('span', { class: 'switch-title', text: t('songs.compress') }),
      el('span', { class: 'hint', text: t('songs.compressHint') })),
    el('span', { class: 'switch' }, compress, el('span', { class: 'switch-track', 'aria-hidden': 'true' })));
  const progressBar = el('span', { class: 'compress-progress-bar' });
  const progressStatus = el('span', { class: 'file-note' });
  const progressWrap = el('div', { class: 'compress-progress', style: { display: 'none' } }, progressBar, progressStatus);

  let busy = false;
  let audioDuration = 0;
  let controller = null;

  const estimateBytes = () => {
    const bytes = audioDuration ? Math.round((audioDuration * 64000) / 8) + 4096 : 0;
    return bytes ? Math.min(MAX_AUDIO_BYTES, bytes) : 0;
  };

  // Keep the file name visible so a slow mobile upload never looks stuck.
  const showPicked = (input, note) => {
    const file = input.files && input.files[0];
    note.textContent = file ? t('songs.selected', { name: file.name }) : '';
  };
  coverInput.addEventListener('change', () => showPicked(coverInput, coverNote));

  audioInput.addEventListener('change', async () => {
    showPicked(audioInput, audioNote);
    errorBox.replaceChildren();
    compress.checked = false;
    audioDuration = 0;
    audioMeta.textContent = '';
    const file = audioInput.files[0];
    if (!file) return;
    audioMeta.textContent = t('songs.originalSize', { size: formatBytes(file.size) });
    try {
      const info = await probeMedia(file, 'audio');
      audioDuration = Number(info && info.duration) || 0;
    } catch {
      audioDuration = 0;
    }
    const estimate = estimateBytes();
    if (estimate) {
      audioMeta.textContent = t('songs.sizes', { size: formatBytes(file.size), estimate: formatBytes(estimate) });
    }
    // Over the limit? Compression is required, so it is pre-selected (still the
    // user's choice to proceed; they may cancel or pick another file).
    if (file.size > MAX_AUDIO_BYTES) {
      compress.checked = true;
      audioMeta.textContent = estimate
        ? t('songs.tooLargeCompress', { size: formatBytes(file.size), estimate: formatBytes(estimate) })
        : t('songs.tooLargeHint');
    }
  });

  openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t(replacing ? 'songs.replace' : 'songs.upload') })));
    if (replacing) box.appendChild(el('p', { class: 'hint', text: t('songs.oneOnly') }));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'song-title-input', text: t('songs.titleLabel') }),
      titleInput));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'song-artist-input', text: t('songs.artistLabel') }),
      artistInput));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'song-audio-input', text: t('songs.audioLabel') }),
      audioInput, audioNote, audioMeta, compressRow, progressWrap));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'song-cover-input', text: t('songs.coverLabel') }), coverInput, coverNote));
    box.appendChild(errorBox);

    const fail = (message) => errorBox.replaceChildren(el('div', { class: 'form-error', text: message }));
    const save = el('button', { class: 'btn btn-primary', type: 'button' }, t(replacing ? 'songs.replace' : 'songs.add'));
    const cancelBtn = el('button', { class: 'btn btn-ghost', type: 'button' }, t('action.cancel'));
    cancelBtn.addEventListener('click', () => {
      // While compressing, the same button cancels the (real-time) encode.
      if (controller) { controller.abort(); return; }
      close();
    });

    save.addEventListener('click', async () => {
      if (busy) return;
      const title = titleInput.value.trim();
      const audioFile = audioInput.files[0];
      const coverFile = coverInput.files[0];
      if (!title) { fail(t('songs.needTitle')); return; }
      if (!audioFile) { fail(t('songs.needAudio')); return; }
      const useCompress = compress.checked;
      if (!useCompress && audioFile.size > MAX_AUDIO_BYTES) { fail(t('songs.tooLarge')); return; }

      busy = true;
      save.disabled = true;
      const original = save.textContent;
      save.textContent = t('songs.uploading');
      errorBox.replaceChildren();

      let audioBlob = audioFile;
      let audioName = audioFile.name || 'song';
      try {
        if (useCompress) {
          progressWrap.style.display = '';
          progressBar.style.width = '0%';
          progressStatus.textContent = t('songs.compressing', { percent: formatNumber(0) });
          controller = new AbortController();
          const result = await compressAudio(audioFile, {
            maxBytes: MAX_AUDIO_BYTES,
            signal: controller.signal,
            onProgress: ({ ratio }) => {
              const percent = Math.round((ratio || 0) * 100);
              progressBar.style.width = `${percent}%`;
              progressStatus.textContent = t('songs.compressing', { percent: formatNumber(percent) });
            },
          });
          audioBlob = result.blob;
          audioName = result.name || `song.${result.ext}`;
          // Verify the final size before uploading; never bypass the limit.
          if (!audioBlob || audioBlob.size > MAX_AUDIO_BYTES) throw new CompressionError('failed');
          progressBar.style.width = '100%';
          progressStatus.textContent = t('songs.compressed', { size: formatBytes(audioBlob.size) });
        }

        const form = new FormData();
        form.append('title', title);
        form.append('artist', artistInput.value.trim());
        form.append('audio', audioBlob, audioName);
        if (coverFile && coverFile.size) {
          // Some phones (HEIC) can't be re-encoded; fall back to the raw file.
          let coverBlob = coverFile;
          try {
            const optimized = await optimizeImage(coverFile);
            coverBlob = optimized.blob;
          } catch {
            coverBlob = coverFile;
          }
          if (coverBlob.size > MAX_UPLOAD_BYTES) throw new Error(t('songs.coverTooLarge'));
          form.append('cover', coverBlob, coverFile.name || 'cover');
        }
        await api.uploadSong(form);
        toast(t('songs.uploaded'), 'success');
        close();
        reload();
      } catch (error) {
        if (error && error.name === 'AbortError') fail(t('songs.compressionCancelled'));
        else if (error instanceof CompressionError) fail(t('songs.compressionFailed'));
        else fail(error.message);
        busy = false;
        save.disabled = false;
        save.textContent = original;
        progressWrap.style.display = 'none';
      } finally {
        controller = null;
      }
    });

    box.appendChild(el('div', { class: 'modal-actions' }, cancelBtn, save));
    // Only auto-focus on pointer devices; on phones this pops the keyboard and
    // can push the file pickers off screen.
    if (window.matchMedia('(pointer: fine)').matches) setTimeout(() => titleInput.focus(), 0);
  });
}

/* ------------------------------------------------------------------ */
/* Profile favorites                                                   */
/* ------------------------------------------------------------------ */

/* Fixed category order and the icon shown beside each group. */
const FAVORITE_CATEGORIES = [
  { key: 'albums', icon: 'music' },
  { key: 'movies', icon: 'video' },
  { key: 'documentaries', icon: 'film' },
  { key: 'books', icon: 'file' },
  { key: 'games', icon: 'target' },
  { key: 'artists', icon: 'user' },
  { key: 'quotes', icon: 'quote' },
];

/* The synthetic "All Favorites" view always leads the toolbar and opens first.
 * It is never stored: it simply merges each category's own items, so it can
 * never duplicate a favorite or change what category it belongs to. */
const FAVORITE_ALL = { key: 'all', icon: 'star2' };

/* Which view is open, remembered across re-renders. Validated on every paint,
 * so a stale value can never point at a category that no longer shows. */
let favoriteCategorySelection = 'all';

/* Whether the toolbar shows text labels beside its icons. A per-device display
 * choice, so it is remembered locally and never touches any saved data. */
const FAV_CATS_EXPANDED_KEY = 'twenty_favcats_expanded';

function readFavoriteCatsExpanded() {
  try { return localStorage.getItem(FAV_CATS_EXPANDED_KEY) === '1'; } catch { return false; }
}

let favoriteCategoryExpanded = readFavoriteCatsExpanded();

function setFavoriteCategoryExpanded(value) {
  favoriteCategoryExpanded = !!value;
  try {
    localStorage.setItem(FAV_CATS_EXPANDED_KEY, favoriteCategoryExpanded ? '1' : '0');
  } catch { /* storage can be unavailable */ }
}

/* An item's optional custom cover is framed as a portrait 3:4 poster so it sits
 * exactly where the item's fallback artwork would, with no stretch. */
const FAVORITE_ITEM_RATIO = 3 / 4;

const VISIBILITY_KEYS = [
  ['everyone', 'favorites.visibilityEveryone'],
  ['friends', 'favorites.visibilityFriends'],
  ['only_me', 'favorites.visibilityOnlyMe'],
];

/** The curated list. Visitors see only what the owner shared with them; an
 *  empty list is hidden entirely (no placeholder clutter on the public view).
 *  "All Favorites" leads a horizontal icon toolbar (icons only, or icons with
 *  labels when expanded); picking any entry shows just its items below. Every
 *  item is a portrait card that shows the owner's own cover when one is set, and
 *  otherwise its themed pixel-artwork fallback. */
function favoritesSection(profile, reload) {
  const favs = Array.isArray(profile.favorites) ? profile.favorites : [];
  const isMe = !!profile.user.isMe;
  if (!favs.length && !isMe) return null;

  const counts = { all: favs.length };
  for (const cat of FAVORITE_CATEGORIES) {
    counts[cat.key] = favs.filter((favorite) => favorite.category === cat.key).length;
  }
  // A visitor only ever sees the All view plus the categories that hold a
  // visible favorite; the owner sees every category so they can curate.
  const visibleCats = isMe
    ? [FAVORITE_ALL, ...FAVORITE_CATEGORIES]
    : [FAVORITE_ALL, ...FAVORITE_CATEGORIES.filter((cat) => counts[cat.key] > 0)];

  if (!visibleCats.some((cat) => cat.key === favoriteCategorySelection)) {
    favoriteCategorySelection = FAVORITE_ALL.key;
  }

  const section = el('section', { class: 'profile-favorites frame' });

  const expandBtn = el('button', { class: 'icon-btn plain fav-expand', type: 'button' });
  const syncExpand = () => {
    const label = t(favoriteCategoryExpanded ? 'favorites.collapse' : 'favorites.expand');
    expandBtn.title = label;
    expandBtn.setAttribute('aria-label', label);
    expandBtn.setAttribute('aria-expanded', favoriteCategoryExpanded ? 'true' : 'false');
    expandBtn.replaceChildren(icon(favoriteCategoryExpanded ? 'chevronUp' : 'chevronDown', 'sm'));
  };
  syncExpand();

  section.appendChild(el('div', { class: 'favorites-head' },
    el('h2', { class: 'grid-title' }, icon('star'), t('favorites.title')),
    el('span', { class: 'spacer' }),
    visibleCats.length > 1 ? expandBtn : null,
    isMe
      ? el('button', {
          class: 'btn sm btn-ghost', type: 'button',
          onClick: () => openFavoriteEditor({
            category: favoriteCategorySelection === FAVORITE_ALL.key
              ? FAVORITE_CATEGORIES[0].key : favoriteCategorySelection,
            onSaved: reload,
          }),
        }, icon('plus', 'sm'), t('favorites.add'))
      : null,
  ));

  const toolbar = el('div', {
    class: 'favorites-cats', role: 'tablist', 'aria-label': t('favorites.title'),
  });
  const items = el('div', { class: 'favorites-items' });

  function paint() {
    clear(toolbar);
    clear(items);
    toolbar.classList.toggle('is-expanded', favoriteCategoryExpanded);
    for (const cat of visibleCats) {
      toolbar.appendChild(favoriteCategoryButton({
        cat,
        count: counts[cat.key],
        selected: cat.key === favoriteCategorySelection,
        onSelect: () => { favoriteCategorySelection = cat.key; paint(); },
      }));
    }

    // All simply concatenates the one-row-per-favorite list, so nothing repeats.
    const list = favoriteCategorySelection === FAVORITE_ALL.key
      ? favs.slice()
      : favs.filter((favorite) => favorite.category === favoriteCategorySelection);
    if (!list.length) {
      items.appendChild(el('p', {
        class: 'hint favorites-items-empty',
        text: t(isMe && !favs.length ? 'favorites.emptyOwn' : 'favorites.emptyCategory'),
      }));
      return;
    }
    const row = el('div', { class: 'favorites-row' });
    list.forEach((favorite) => row.appendChild(favoriteCard(favorite, favs, isMe, reload)));
    items.appendChild(row);
  }

  expandBtn.addEventListener('click', () => {
    setFavoriteCategoryExpanded(!favoriteCategoryExpanded);
    syncExpand();
    paint();
  });

  paint();
  section.appendChild(toolbar);
  section.appendChild(items);
  return section;
}

/** One category button on the toolbar. Collapsed it is icon-only; expanded it
 *  also shows its name. The name always lives in the tooltip and accessible
 *  label, and a tiny badge carries the item count. */
function favoriteCategoryButton({ cat, count, selected, onSelect }) {
  const label = t(`favorites.${cat.key}`);
  const button = el('button', {
    class: `fav-cat fav-${cat.key}${selected ? ' is-active' : ''}`,
    type: 'button', role: 'tab',
    'aria-selected': selected ? 'true' : 'false',
    title: label,
    'aria-label': t('favorites.openCategory', { category: label }),
  }, icon(cat.icon), el('span', { class: 'fav-cat-label', dir: 'auto', text: label }));
  button.addEventListener('click', onSelect);
  if (count > 0) button.appendChild(el('span', { class: 'fav-cat-count', text: formatNumber(count) }));
  return button;
}

function favoriteCard(favorite, all, isMe, reload) {
  const group = FAVORITE_CATEGORIES.find((c) => c.key === favorite.category) || FAVORITE_CATEGORIES[0];
  const card = el('div', {
    class: `favorite-card${isMe ? ' owner' : ''} fav-${favorite.category}`,
    // The full note is preserved and shown on hover; the compact portrait card
    // keeps only the title and by-line on the cover.
    title: favorite.detail || favorite.subtitle || favorite.title,
  });
  const face = el('div', { class: 'favorite-face' });
  card.appendChild(face);

  // The portrait cover. The owner's own uploaded cover is shown when present;
  // otherwise every item renders its deterministic pixel-artwork fallback — the
  // category icon over a themed two-tone gradient with a checker texture. The
  // original artwork is never overwritten, so removing a cover restores it.
  const art = el('div', { class: 'favorite-art' });
  if (favorite.cover && favorite.cover.image) {
    art.appendChild(applyCrop(
      el('img', { src: favorite.cover.image, alt: '', loading: 'lazy', decoding: 'async' }),
      favorite.cover.crop, FAVORITE_ITEM_RATIO,
    ));
  } else {
    art.setAttribute('aria-hidden', 'true');
    art.appendChild(el('span', { class: 'favorite-art-icon' }, icon(group.icon)));
  }
  face.appendChild(art);

  face.appendChild(el('div', { class: 'favorite-tags' },
    favorite.visibility === 'only_me'
      ? el('span', { class: 'favorite-badge', title: t('favorites.visibilityOnlyMe') }, icon('lock', 'sm'))
      : favorite.visibility === 'friends'
        ? el('span', { class: 'favorite-badge', title: t('favorites.visibilityFriends') }, icon('people', 'sm'))
        : null,
  ));

  const caption = el('div', { class: 'favorite-caption' },
    el('span', { class: 'favorite-title', dir: 'auto', text: favorite.title }));
  if (favorite.subtitle) caption.appendChild(el('span', { class: 'favorite-subtitle', dir: 'auto', text: favorite.subtitle }));
  face.appendChild(caption);

  if (isMe) {
    const sameCat = all.filter((f) => f.category === favorite.category);
    const pos = sameCat.findIndex((f) => f.id === favorite.id);
    const controls = el('div', { class: 'favorite-controls' },
      el('button', {
        class: 'icon-btn plain', type: 'button', title: t('favorites.moveUp'),
        'aria-label': t('favorites.moveUp'), disabled: pos <= 0,
        onClick: () => moveFavorite(favorite, all, -1, reload),
      }, icon('chevronUp', 'sm')),
      el('button', {
        class: 'icon-btn plain', type: 'button', title: t('favorites.moveDown'),
        'aria-label': t('favorites.moveDown'), disabled: pos < 0 || pos >= sameCat.length - 1,
        onClick: () => moveFavorite(favorite, all, 1, reload),
      }, icon('chevronDown', 'sm')),
      el('button', {
        class: 'icon-btn plain', type: 'button', title: t('favorites.edit'), 'aria-label': t('favorites.edit'),
        onClick: () => openFavoriteEditor({ favorite, onSaved: reload }),
      }, icon('pencil', 'sm')),
      el('button', {
        class: `icon-btn plain${favorite.cover && favorite.cover.image ? ' is-set' : ''}`, type: 'button',
        title: t(favorite.cover && favorite.cover.image ? 'favorites.coverChange' : 'favorites.coverAdd'),
        'aria-label': t(favorite.cover && favorite.cover.image ? 'favorites.coverChange' : 'favorites.coverAdd'),
        onClick: () => openFavoriteItemCoverEditor({ favorite, onSaved: reload }),
      }, icon(favorite.cover && favorite.cover.image ? 'image' : 'imagePlus', 'sm')),
      el('button', {
        class: 'icon-btn plain danger', type: 'button', title: t('action.delete'), 'aria-label': t('favorites.delete'),
        onClick: () => removeFavorite(favorite, reload),
      }, icon('trash', 'sm')),
    );
    card.appendChild(controls);
  }
  return card;
}

/** Add, replace, reposition or remove one favorite item's own custom cover. The
 *  image bytes go through the shared media pipeline first, then only this item's
 *  reference (key + crop) is stored, keyed by the item's id. No other item, no
 *  category cover and no original artwork is ever touched. */
function openFavoriteItemCoverEditor({ favorite, onSaved } = {}) {
  const group = FAVORITE_CATEGORIES.find((c) => c.key === favorite.category) || FAVORITE_CATEGORIES[0];
  const existing = favorite.cover && favorite.cover.image ? favorite.cover : null;
  const heading = t('favorites.itemCoverTitle', { title: favorite.title });
  const removeMessage = t('favorites.itemCoverRemoveMessage', { title: favorite.title });

  let image = existing ? existing.image : '';
  let key = existing ? existing.key : '';
  let crop = existing ? existing.crop : null;

  const save = (payload) => api.setFavoriteItemCover(favorite.id, payload);
  const remove = () => api.deleteFavoriteItemCover(favorite.id);

  openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('image', 'sm'), ' ', heading),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
    ));

    const preview = el('div', { class: `fav-cover-preview fav-${favorite.category}` });
    const renderPreview = () => {
      clear(preview);
      preview.classList.toggle('is-fallback', !image);
      if (image) {
        preview.appendChild(applyCrop(el('img', { src: image, alt: '' }), crop, FAVORITE_ITEM_RATIO));
      } else {
        preview.appendChild(el('span', { class: 'fav-cover-icon' }, icon(group.icon)));
      }
    };
    renderPreview();

    const errorBox = el('div');
    const fail = (message) => errorBox.replaceChildren(el('div', { class: 'form-error', text: message }));

    const fileInput = el('input', { type: 'file', accept: 'image/*', class: 'visually-hidden' });
    fileInput.id = `fav-item-cover-input-${favorite.id}`;

    /* Upload the chosen image, then immediately let the owner position it. */
    async function handleFile() {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      errorBox.replaceChildren();
      chooseBtn.disabled = true;
      chooseBtn.textContent = t('favorites.coverUploading');
      try {
        const optimized = await optimizeImage(file);
        const blob = optimized.blob;
        if (blob.size > MAX_UPLOAD_BYTES) throw new Error(t('songs.coverTooLarge'));
        const uploaded = await uploadBlob(blob, { kind: 'image', name: file.name });
        const url = uploaded.url || `/img/${uploaded.key}`;
        const chosen = await openCropEditor({
          src: url, crop: null, ratio: FAVORITE_ITEM_RATIO,
          title: t('favorites.coverAdjust'),
        });
        if (!chosen) { chooseBtn.disabled = false; chooseBtn.textContent = label(); return; }
        await save({ key: uploaded.key, crop: cropPayload(chosen) });
        image = url;
        key = uploaded.key;
        crop = chosen;
        renderPreview();
        toast(t('favorites.coverSaved'), 'success');
        onSaved();
      } catch (error) {
        fail(error.message);
      } finally {
        chooseBtn.disabled = false;
        chooseBtn.textContent = label();
        paintActions();
      }
    }

    /* Re-open the crop editor for the current image, keeping the same bytes. */
    async function adjustCrop() {
      if (!image || !key) return;
      const chosen = await openCropEditor({
        src: image, crop, ratio: FAVORITE_ITEM_RATIO, title: t('favorites.coverAdjust'),
      });
      if (!chosen) return;
      try {
        await save({ key, crop: cropPayload(chosen) });
        crop = chosen;
        renderPreview();
        toast(t('favorites.coverSaved'), 'success');
        onSaved();
      } catch (error) {
        fail(error.message);
      }
    }

    async function removeCover() {
      const ok = await confirmDialog({
        title: t('favorites.coverRemoveTitle'),
        message: removeMessage,
        confirmLabel: t('favorites.coverRemove'),
        cancelLabel: t('action.cancel'),
        danger: true,
      });
      if (!ok) return;
      try {
        await remove();
        image = ''; key = ''; crop = null;
        renderPreview();
        toast(t('favorites.coverRemoved'), 'success');
        onSaved();
        paintActions();
      } catch (error) {
        fail(error.message);
      }
    }

    const label = () => t(image ? 'favorites.coverChange' : 'favorites.coverChoose');
    const chooseBtn = el('button', { class: 'btn sm btn-primary', type: 'button' }, label());
    chooseBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', handleFile);

    const actionsRow = el('div', { class: 'fav-cover-actions' });
    function paintActions() {
      clear(actionsRow);
      actionsRow.appendChild(chooseBtn);
      if (image) {
        actionsRow.appendChild(el('button', {
          class: 'btn sm btn-ghost', type: 'button', onClick: adjustCrop,
        }, icon('crop', 'sm'), t('favorites.coverAdjust')));
        actionsRow.appendChild(el('button', {
          class: 'btn sm btn-ghost danger', type: 'button', onClick: removeCover,
        }, icon('trash', 'sm'), t('favorites.coverRemove')));
      }
    }
    paintActions();

    box.appendChild(preview);
    box.appendChild(el('p', { class: 'hint', text: t('favorites.coverHint') }));
    box.appendChild(actionsRow);
    box.appendChild(fileInput);
    box.appendChild(errorBox);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.close'))));
  });
}

/** Swap a favorite with its nearest same-category neighbour and persist the
 *  full visual order. Only the caller's own rows are ever moved. */
async function moveFavorite(favorite, all, delta, reload) {
  const sameCat = all.filter((f) => f.category === favorite.category);
  const pos = sameCat.findIndex((f) => f.id === favorite.id);
  const target = pos + delta;
  if (pos < 0 || target < 0 || target >= sameCat.length) return;
  const full = all.slice();
  const a = full.findIndex((f) => f.id === sameCat[pos].id);
  const b = full.findIndex((f) => f.id === sameCat[target].id);
  [full[a], full[b]] = [full[b], full[a]];
  try {
    await api.reorderFavorites(full.map((f) => f.id));
    reload();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function removeFavorite(favorite, reload) {
  const ok = await confirmDialog({
    title: t('favorites.deleteTitle'),
    message: t('favorites.deleteMessage', { title: favorite.title }),
    confirmLabel: t('action.delete'),
    cancelLabel: t('action.cancel'),
    danger: true,
  });
  if (!ok) return;
  try {
    await api.deleteFavorite(favorite.id);
    toast(t('favorites.deleted'), 'success');
    reload();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function openFavoriteEditor({ favorite = null, category = 'albums', onSaved } = {}) {
  const isEdit = !!favorite;

  const catSelect = el('select');
  for (const cat of FAVORITE_CATEGORIES) {
    const option = el('option', { value: cat.key, text: t(`favorites.${cat.key}`) });
    if ((favorite ? favorite.category : category) === cat.key) option.selected = true;
    catSelect.appendChild(option);
  }

  const titleInput = el('input', {
    type: 'text', class: 'content-input', dir: 'auto', maxlength: '120',
    placeholder: t('favorites.titlePlaceholder'), autocomplete: 'off',
  });
  titleInput.id = 'favorite-title-input';
  const subtitleInput = el('input', {
    type: 'text', class: 'content-input', dir: 'auto', maxlength: '120',
    placeholder: t('favorites.subtitlePlaceholder'), autocomplete: 'off',
  });
  subtitleInput.id = 'favorite-subtitle-input';
  const detailInput = el('textarea', {
    class: 'content-input', dir: 'auto', maxlength: '500',
    placeholder: t('favorites.detailPlaceholder'),
  });
  detailInput.id = 'favorite-detail-input';
  if (favorite) {
    titleInput.value = favorite.title || '';
    subtitleInput.value = favorite.subtitle || '';
    detailInput.value = favorite.detail || '';
  }

  const visSelect = el('select');
  for (const [value, key] of VISIBILITY_KEYS) {
    const option = el('option', { value, text: t(key) });
    if ((favorite ? favorite.visibility : 'everyone') === value) option.selected = true;
    visSelect.appendChild(option);
  }

  const errorBox = el('div');

  openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', { text: t(isEdit ? 'favorites.editTitle' : 'favorites.addTitle') })));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'favorite-title-input', text: t('favorites.titleLabel') }), titleInput));
    box.appendChild(el('div', { class: 'field' },
      el('label', { text: t('favorites.categoryLabel') }), catSelect));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'favorite-subtitle-input', text: t('favorites.subtitleLabel') }), subtitleInput));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'favorite-detail-input', text: t('favorites.detailLabel') }), detailInput));
    box.appendChild(el('div', { class: 'field' },
      el('label', { text: t('favorites.visibilityLabel') }), visSelect));
    box.appendChild(el('p', { class: 'hint', text: t('favorites.visibilityHint') }));
    box.appendChild(errorBox);

    const fail = (message) => errorBox.replaceChildren(el('div', { class: 'form-error', text: message }));
    const save = el('button', { class: 'btn btn-primary', type: 'button' }, t(isEdit ? 'action.save' : 'favorites.add'));
    const cancel = el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel'));
    save.addEventListener('click', async () => {
      const title = titleInput.value.trim();
      if (!title) { fail(t('favorites.needTitle')); return; }
      const payload = {
        category: catSelect.value,
        title,
        subtitle: subtitleInput.value.trim(),
        detail: detailInput.value.trim(),
        visibility: visSelect.value,
      };
      save.disabled = true;
      try {
        if (isEdit) await api.updateFavorite(favorite.id, payload);
        else await api.createFavorite(payload);
        toast(t(isEdit ? 'favorites.saved' : 'favorites.added'), 'success');
        close();
        onSaved();
      } catch (error) {
        fail(error.message);
        save.disabled = false;
      }
    });
    box.appendChild(el('div', { class: 'modal-actions' }, cancel, save));
    if (window.matchMedia('(pointer: fine)').matches) setTimeout(() => titleInput.focus(), 0);
  });
}
