import {
  el, icon, clear, spinner, avatar, emptyState, toast, creatorBadge,
  confirmDialog, openModal, timeAgo,
} from '../ui.js';
import { api } from '../api.js';
import { navigate } from '../store.js';
import { gridItem } from '../postcard.js';
import { openEditProfile, openFriendsList, friendButton } from '../components.js';
import { optimizeImage, MAX_UPLOAD_BYTES } from '../img.js';
import { t, formatNumber } from '../i18n.js';

/* Songs may be up to 5 MB; the hosted backend splits larger clips into parts. */
const MAX_AUDIO_BYTES = 5_000_000;

/* Only one song plays at a time across the whole page. */
let currentAudio = null;

/* Only the protocol is hidden from the visible label; the rest of the URL —
 * domain, subdomain, path, query and fragment — is preserved verbatim. */
const displayLink = (url) => String(url || '').replace(/^https?:\/\//i, '');

export async function renderProfile(mount, { username }) {
  const wrap = el('div', { class: 'container wide profile-view' });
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

    const songs = profile.songs || [];
    if (songs.length || profile.user.isMe) {
      content.appendChild(songsSection(profile.user, songs, load));
    }

    // One Posts collection: originals and reposts share the grid, ordered by
    // when each entry actually appeared on this profile (a repost by its
    // repost time, an original by its creation time). This keeps the timeline
    // chronological without a second tab; a repost carries only a small icon.
    const entries = [
      ...profile.posts.map((post) => ({ post, at: Number(post.createdAt) || 0, reposted: false })),
      ...(profile.reposts || []).map((repost) => ({
        post: repost.post,
        at: Number(repost.repostedAt) || 0,
        reposted: true,
      })),
    ].sort((a, b) => b.at - a.at);

    if (entries.length) {
      const grid = el('div', { class: 'post-grid' });
      for (const entry of entries) {
        grid.appendChild(gridItem(entry.post, { reposted: entry.reposted }));
      }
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

    card.appendChild(el('div', { class: 'profile-head' },
      avatar(user, 96),
      el('div', { class: 'profile-meta' },
        el('h1', { class: 'display-name name-row' },
          el('span', { text: user.displayName || user.username }),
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
        el('div', { class: 'profile-stats' }, postsStat.node, friendsStat.node),
      ),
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
          box.appendChild(sheet);
        });
      });
      return btn;
    }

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
        profileMenu(),
      );
    }
    card.appendChild(actions);
    return card;
  }

  await load();
}

/* ------------------------------------------------------------------ */
/* Songs                                                               */
/* ------------------------------------------------------------------ */

function songsSection(user, songs, reload) {
  const section = el('section', { class: 'frame songs-section' });
  // A profile holds a single song; show the newest in case older rows remain.
  const current = songs.slice(0, 1);
  const head = el('div', { class: 'songs-head' },
    el('h2', { class: 'grid-title' }, icon('music'), t('songs.title')),
    el('span', { class: 'spacer' }),
    user.isMe
      ? el('button', { class: 'btn sm', type: 'button', onClick: () => openSongUpload(reload, current.length > 0) },
          icon('plus', 'sm'), t(current.length ? 'songs.replace' : 'songs.upload'))
      : null,
  );
  section.appendChild(head);

  if (!current.length) {
    section.appendChild(el('p', { class: 'songs-empty', text: user.isMe ? t('songs.emptyOwn') : t('songs.empty') }));
    return section;
  }

  if (user.isMe) section.appendChild(el('p', { class: 'songs-hint', text: t('songs.replaceHint') }));

  const list = el('div', { class: 'song-list' });
  for (const song of current) list.appendChild(songCard(song, user, reload));
  section.appendChild(list);
  return section;
}

function songCard(song, user, reload) {
  let audio = null;

  const playBtn = el('button', {
    class: 'song-play', type: 'button', 'aria-label': t('songs.play'), title: t('songs.play'),
  }, icon('play'));

  const setPlaying = (playing) => {
    playBtn.classList.toggle('is-playing', playing);
    playBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
    const label = t(playing ? 'songs.pause' : 'songs.play');
    playBtn.setAttribute('aria-label', label);
    playBtn.title = label;
  };

  playBtn.addEventListener('click', () => {
    if (!audio) {
      audio = new Audio(song.audio);
      audio.preload = 'none';
      audio.addEventListener('play', () => {
        if (currentAudio && currentAudio !== audio) currentAudio.pause();
        currentAudio = audio;
        setPlaying(true);
      });
      audio.addEventListener('pause', () => setPlaying(false));
      audio.addEventListener('ended', () => setPlaying(false));
      audio.addEventListener('error', () => {
        setPlaying(false);
        toast(t('songs.playError'), 'error');
      });
    }
    if (audio.paused) audio.play().catch(() => toast(t('songs.playError'), 'error'));
    else audio.pause();
  });

  const cover = el('div', { class: 'song-cover' },
    song.cover
      ? el('img', { src: song.cover, alt: '', loading: 'lazy', decoding: 'async' })
      : icon('music'));

  const card = el('div', { class: 'song-card' },
    cover,
    el('div', { class: 'song-info' },
      el('span', { class: 'song-title', text: song.title }),
      el('span', { class: 'song-meta', text: timeAgo(song.createdAt) }),
    ),
    playBtn,
  );

  if (user.isMe) {
    const del = el('button', {
      class: 'icon-btn plain song-delete', type: 'button',
      'aria-label': t('songs.delete'), title: t('songs.delete'),
    }, icon('trash'));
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
        await api.deleteSong(song.id);
        toast(t('songs.deleted'), 'success');
        reload();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
    card.appendChild(del);
  }

  return card;
}

function openSongUpload(reload, replacing = false) {
  const fileAccept = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.webm';
  const titleInput = el('input', {
    type: 'text', class: 'content-input', dir: 'auto', maxlength: '60',
    placeholder: t('songs.titlePlaceholder'), autocomplete: 'off',
  });
  titleInput.id = 'song-title-input';
  const audioInput = el('input', { type: 'file', accept: fileAccept, class: 'song-file', id: 'song-audio-input' });
  const coverInput = el('input', { type: 'file', accept: 'image/*', class: 'song-file', id: 'song-cover-input' });
  const audioNote = el('span', { class: 'file-note' });
  const coverNote = el('span', { class: 'file-note' });
  const errorBox = el('div');
  let busy = false;

  // Keep the file name visible so a slow mobile upload never looks stuck.
  const showPicked = (input, note) => {
    const file = input.files && input.files[0];
    note.textContent = file ? t('songs.selected', { name: file.name }) : '';
  };
  audioInput.addEventListener('change', () => showPicked(audioInput, audioNote));
  coverInput.addEventListener('change', () => showPicked(coverInput, coverNote));

  openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: t(replacing ? 'songs.replace' : 'songs.upload') })));
    if (replacing) box.appendChild(el('p', { class: 'hint', text: t('songs.oneOnly') }));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'song-title-input', text: t('songs.titleLabel') }),
      titleInput));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'song-audio-input', text: t('songs.audioLabel') }), audioInput, audioNote));
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: 'song-cover-input', text: t('songs.coverLabel') }), coverInput, coverNote));
    box.appendChild(errorBox);

    const fail = (message) => errorBox.replaceChildren(el('div', { class: 'form-error', text: message }));
    const save = el('button', { class: 'btn btn-primary', type: 'button' }, t('songs.add'));

    save.addEventListener('click', async () => {
      if (busy) return;
      const title = titleInput.value.trim();
      const audioFile = audioInput.files[0];
      const coverFile = coverInput.files[0];
      if (!title) { fail(t('songs.needTitle')); return; }
      if (!audioFile) { fail(t('songs.needAudio')); return; }
      if (audioFile.size > MAX_AUDIO_BYTES) { fail(t('songs.tooLarge')); return; }

      busy = true;
      save.disabled = true;
      const original = save.textContent;
      save.textContent = t('songs.uploading');
      errorBox.replaceChildren();
      try {
        const form = new FormData();
        form.append('title', title);
        form.append('audio', audioFile, audioFile.name || 'song');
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
        fail(error.message);
        busy = false;
        save.disabled = false;
        save.textContent = original;
      }
    });

    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
      save,
    ));
    // Only auto-focus on pointer devices; on phones this pops the keyboard and
    // can push the file pickers off screen.
    if (window.matchMedia('(pointer: fine)').matches) setTimeout(() => titleInput.focus(), 0);
  });
}
