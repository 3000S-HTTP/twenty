import { el, icon, avatar, openModal, clear, toast, spinner, creatorBadge, authorName, confirmDialog } from './ui.js';
import { api } from './api.js';
import { state, setUser } from './store.js';
import { optimizeImage, MAX_UPLOAD_BYTES } from './img.js';
import { t } from './i18n.js';
import { openCropEditor, cropPayload } from './imgedit.js';
import { applyCrop } from './crop.js';

/** A compact row describing a user, used in search results and pickers. */
export function userRow(user, { action } = {}) {
  return el('div', { class: 'user-row frame' },
    avatar(user, 46),
    el('div', { class: 'who' },
      el('span', { class: 'name-row' },
        user.deleted
          ? el('span', { class: 'name', text: authorName(user) })
          : el('a', { href: `#/u/${encodeURIComponent(user.username)}`, class: 'name', text: authorName(user) }),
        creatorBadge(user),
      ),
      user.deleted ? null : el('span', { class: 'handle', text: `@${user.username}` }),
    ),
    el('div', { class: 'spacer' }),
    action || null,
  );
}

/** A modal that lets the signed-in user search for someone and start a chat. */
export function openUserPicker(onPick) {
  return openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('search', 'sm'), ' ', t('messages.findPeople')),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
    ));
    const input = el('input', { type: 'search', placeholder: t('messages.searchPlaceholder'), 'aria-label': t('messages.searchAria') });
    const results = el('div', { class: 'user-list', style: { marginTop: '1rem', minHeight: '3rem' } });
    box.append(el('div', { class: 'search-field' }, icon('search'), input), results);

    let latest = 0;
    async function search() {
      const token = ++latest;
      clear(results);
      results.appendChild(spinner());
      try {
        const { users } = await api.searchUsers(input.value.trim());
        if (token !== latest) return;
        clear(results);
        const list = users.filter((u) => u.id !== state.user?.id);
        if (!list.length) {
          results.appendChild(el('p', { class: 'muted', style: { padding: '.5rem' }, text: t('messages.noPeople') }));
          return;
        }
        for (const user of list) {
          results.appendChild(userRow(user, {
            action: el('button', {
              class: 'btn sm btn-primary', type: 'button',
              onClick: () => { close(); onPick(user); },
            }, t('profile.message')),
          }));
        }
      } catch (error) {
        if (token !== latest) return;
        clear(results);
        results.appendChild(el('p', { class: 'muted', text: error.message }));
      }
    }
    input.addEventListener('input', () => setTimeout(search, 180));
    search();
  });
}

/**
 * A friend control that reflects every relationship state: add, requested
 * (click to cancel), accept an incoming request, or unfriend.
 *
 * A deleted / unavailable account is never treated as a normal user — it has no
 * profile link — but the viewer can still remove a stale relationship left over
 * from it. That fallback removes by account id, so it works even after the
 * account row is gone, and asks for confirmation first.
 */
export function friendButton(user, { size = 'sm', onChange } = {}) {
  const unavailable = !!user.deleted || !!user.unavailable;
  let relation = user.relation || 'none';
  const btn = el('button', { class: `btn friend-btn${size === 'sm' ? ' sm' : ''}`, type: 'button' });

  if (unavailable) {
    // Fallback only: the counterpart is gone, so the only useful action is to
    // drop a relationship the viewer still has. If there is no such
    // relationship, offer no action at all, exactly as before.
    if (relation !== 'friends' && relation !== 'outgoing') return null;
    btn.classList.add('btn-ghost');
    btn.dataset.relation = 'unavailable';
    btn.setAttribute('aria-pressed', 'false');
    btn.replaceChildren(icon('userX', 'sm'), el('span', { text: t('friends.removeUnavailable') }));
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      const ok = await confirmDialog({
        title: t('friends.removeTitle'),
        message: t('friends.removeMessage'),
        confirmLabel: t('friends.removeUnavailable'),
        cancelLabel: t('action.cancel'),
        danger: true,
      });
      if (!ok) return;
      btn.disabled = true;
      try {
        const result = await api.removeFriendById(user.id);
        relation = result.relation || 'none';
        user.relation = relation;
        toast(t('friends.removedToast'), 'success');
        onChange?.(result);
      } catch (error) {
        toast(error.message, 'error');
        btn.disabled = false;
      }
    });
    return btn;
  }

  const paint = () => {
    const friends = relation === 'friends';
    const outgoing = relation === 'outgoing';
    const incoming = relation === 'incoming';
    btn.classList.toggle('btn-primary', relation === 'none' || incoming);
    btn.classList.toggle('btn-ghost', friends || outgoing);
    btn.dataset.relation = relation;
    btn.setAttribute('aria-pressed', String(friends));
    btn.replaceChildren(
      icon(friends || outgoing || incoming ? 'check' : 'plus', 'sm'),
      el('span', {
        text: friends ? t('friends.friends')
          : outgoing ? t('friends.requested')
            : incoming ? t('friends.accept')
              : t('friends.add'),
      }),
    );
  };
  paint();
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const removing = relation === 'friends' || relation === 'outgoing';
      const result = removing ? await api.removeFriend(user.username) : await api.addFriend(user.username);
      relation = result.relation;
      user.relation = relation;
      paint();
      onChange?.(result);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

/** Modal listing someone's friends. */
export function openFriendsList(username) {
  return openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('people', 'sm'), ' ', t('profile.friendsTitle')),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
    ));
    const results = el('div', { class: 'user-list', style: { marginTop: '1rem', minHeight: '3rem' } });
    box.appendChild(results);
    results.appendChild(spinner());
    // Following a name link navigates away, so dismiss the modal with it.
    results.addEventListener('click', (event) => {
      if (event.target.closest('a')) close();
    });

    async function load() {
      try {
        const data = await api.friends(username);
        clear(results);
        const users = (data.users || []).filter((u) => !u.isMe);
        if (!users.length) {
          results.appendChild(el('p', { class: 'muted', style: { padding: '.5rem' }, text: t('profile.noFriends') }));
          return;
        }
        for (const user of users) results.appendChild(userRow(user, { action: friendButton(user, { onChange: load }) }));
      } catch (error) {
        clear(results);
        results.appendChild(el('p', { class: 'muted', text: error.message }));
      }
    }
    load();
  });
}

/** Modal for editing the current user's profile and password. */
export function openEditProfile(onSaved, { tab: initialTab = 'profile' } = {}) {
  return openModal((box, close) => {
    let tab = initialTab === 'password' ? 'password' : 'profile';
    const body = el('div');

    const paint = () => {
      clear(box);
      box.appendChild(el('div', { class: 'modal-head' },
        el('h2', {}, icon('pencil', 'sm'), ' ', t('comp.editProfile')),
        el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
      ));
      box.appendChild(el('div', { class: 'tabs' },
        el('button', { type: 'button', class: tab === 'profile' ? 'active' : '', onClick: () => { tab = 'profile'; paint(); } }, t('comp.profileTab')),
        el('button', { type: 'button', class: tab === 'password' ? 'active' : '', onClick: () => { tab = 'password'; paint(); } }, t('comp.passwordTab')),
      ));
      box.appendChild(body);
      if (tab === 'profile') renderProfileForm(); else renderPasswordForm();
    };

    // ---- profile tab ----
    function renderProfileForm() {
      clear(body);
      const user = state.user;
      let avatarFile = null;
      let avatarCrop = user.avatarCrop || null;
      let previewUrl = user.avatar;

      const preview = el('span', { class: 'avatar', style: { '--av-size': '72px' } });
      const paintAvatar = () => {
        clear(preview);
        preview.classList.remove('is-fallback');
        if (previewUrl) {
          const img = el('img', { src: previewUrl, alt: '' });
          applyCrop(img, avatarCrop);
          preview.appendChild(img);
        } else { preview.classList.add('is-fallback'); preview.textContent = user.username[0]; }
      };
      paintAvatar();

      const fileInput = el('input', { type: 'file', accept: 'image/*', class: 'sr-only' });
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files[0];
        if (!file) return;
        try {
          const { blob } = await optimizeImage(file);
          if (blob.size > MAX_UPLOAD_BYTES) {
            toast(t('create.tooLarge'), 'error');
            return;
          }
          const objectUrl = URL.createObjectURL(blob);
          const crop = await openCropEditor({ src: objectUrl, crop: null, title: t('crop.avatarTitle'), round: true });
          if (!crop) { URL.revokeObjectURL(objectUrl); fileInput.value = ''; return; }
          avatarFile = new File([blob], 'avatar.' + (blob.type.split('/')[1] || 'jpg'), { type: blob.type });
          avatarCrop = crop;
          if (previewUrl && previewUrl.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
          previewUrl = objectUrl;
          paintAvatar();
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      const adjustAvatarBtn = el('button', { class: 'btn sm btn-ghost', type: 'button' },
        icon('crop', 'sm'), t('crop.edit'));
      adjustAvatarBtn.addEventListener('click', async () => {
        if (!previewUrl) return;
        const crop = await openCropEditor({ src: previewUrl, crop: avatarCrop, title: t('crop.avatarTitle'), round: true });
        if (crop) { avatarCrop = crop; paintAvatar(); }
      });

      const displayInput = el('input', { type: 'text', class: 'content-input', dir: 'auto', value: user.displayName, maxlength: '40', placeholder: t('comp.displayName') });
      const bioInput = el('textarea', { class: 'content-input', dir: 'auto', maxlength: '200', placeholder: t('comp.bioPlaceholder') });
      bioInput.value = user.bio || '';

      // Optional pronouns: free text with a few common suggestions.
      const pronounsInput = el('input', {
        type: 'text', value: user.pronouns || '', maxlength: '24',
        placeholder: t('comp.pronounsPlaceholder'), list: 'pronoun-options',
      });
      const pronounList = el('datalist', { id: 'pronoun-options' },
        ...['pronoun.he', 'pronoun.she', 'pronoun.they', 'pronoun.heThey', 'pronoun.sheThey', 'pronoun.any', 'pronoun.ask']
          .map((key) => el('option', { value: t(key) })),
      );

      // One optional external link, validated to a safe http(s) address.
      const linkInput = el('input', {
        type: 'text', value: user.link || '', maxlength: '300',
        placeholder: t('comp.profileLinkPlaceholder'),
      });

      const errorBox = el('div');
      const saveBtn = el('button', { class: 'btn btn-primary', type: 'button' }, t('action.save'));

      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true;
        saveBtn.textContent = t('action.saving');
        const form = new FormData();
        form.append('displayName', displayInput.value);
        form.append('bio', bioInput.value);
        form.append('pronouns', pronounsInput.value);
        form.append('link', linkInput.value);
        form.append('avatarCrop', cropPayload(avatarCrop));
        if (avatarFile) form.append('avatar', avatarFile);
        try {
          const { user: updated } = await api.updateProfile(form);
          setUser(updated);
          toast(t('comp.profileUpdated'), 'success');
          close();
          onSaved?.(updated);
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
          saveBtn.disabled = false;
          saveBtn.textContent = t('action.save');
        }
      });

      const removeBtn = user.avatar ? el('button', {
        class: 'btn sm btn-ghost', type: 'button',
        onClick: async () => {
          try {
            const form = new FormData();
            form.append('removeAvatar', 'true');
            const { user: updated } = await api.updateProfile(form);
            setUser(updated);
            previewUrl = null;
            avatarCrop = null;
            paintAvatar();
            toast(t('comp.photoRemoved'), 'success');
            onSaved?.(updated);
          } catch (error) { toast(error.message, 'error'); }
        },
      }, t('comp.removePhoto')) : null;

      body.append(
        el('div', { class: 'row', style: { marginBottom: '1rem' } },
          preview,
          el('div', { class: 'stack', style: { gap: '.4rem' } },
            el('button', { class: 'btn sm', type: 'button', onClick: () => fileInput.click() }, icon('image', 'sm'), t('comp.changePhoto')),
            adjustAvatarBtn,
            removeBtn,
          ),
          fileInput,
        ),
        el('div', { class: 'field' },
          el('label', { text: t('comp.displayName') }),
          displayInput,
        ),
        el('div', { class: 'field' },
          el('label', { text: t('comp.bio') }),
          bioInput,
        ),
        el('div', { class: 'field' }, el('label', { text: t('comp.pronouns') }), pronounsInput, pronounList, el('span', { class: 'hint', text: t('comp.pronounsHint') })),
        el('div', { class: 'field' }, el('label', { text: t('comp.profileLink') }), linkInput, el('span', { class: 'hint', text: t('comp.profileLinkHint') })),
        errorBox,
        el('div', { class: 'modal-actions' }, saveBtn),
      );
    }

    // ---- password tab ----
    function renderPasswordForm() {
      clear(body);
      const current = el('input', { type: 'password', autocomplete: 'current-password' });
      const next = el('input', { type: 'password', autocomplete: 'new-password' });
      const errorBox = el('div');
      const saveBtn = el('button', { class: 'btn btn-primary', type: 'button' }, t('comp.updatePassword'));
      saveBtn.addEventListener('click', async () => {
        errorBox.replaceChildren();
        saveBtn.disabled = true;
        try {
          await api.changePassword({ currentPassword: current.value, newPassword: next.value });
          toast(t('comp.passwordChanged'), 'success');
          close();
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
        } finally {
          saveBtn.disabled = false;
        }
      });
      body.append(
        el('div', { class: 'field' }, el('label', { text: t('comp.currentPassword') }), current),
        el('div', { class: 'field' }, el('label', { text: t('comp.newPassword') }), next, el('span', { class: 'hint', text: t('comp.passwordHint') })),
        errorBox,
        el('div', { class: 'modal-actions' }, saveBtn),
      );
    }

    paint();
  });
}