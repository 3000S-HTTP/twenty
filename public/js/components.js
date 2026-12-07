import { el, icon, avatar, openModal, clear, toast, spinner, creatorBadge, authorName, confirmDialog } from './ui.js';
import { api } from './api.js';
import { state, setUser } from './store.js';
import { optimizeImage, MAX_UPLOAD_BYTES } from './img.js';
import { t } from './i18n.js';
import { openCropEditor, cropPayload } from './imgedit.js';
import { applyCrop } from './crop.js';
import { createUploadManager } from './upload-manager.js';
import { formatBytes } from './media.js';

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
 * A modal that lets the signed-in user pick several people (used to invite
 * collaborators). Resolves with an array of usernames via onSave.
 */
export function openMultiUserPicker(initial, onSave) {
  return openModal((box, close) => {
    const selected = new Map();
    for (const user of initial || []) selected.set(user.username, user);
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('userPlus', 'sm'), ' ', t('collab.pickTitle')),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
    ));
    const input = el('input', { type: 'search', placeholder: t('messages.searchPlaceholder'), 'aria-label': t('messages.searchAria') });
    const chosen = el('div', { class: 'chip-row', style: { margin: '.6rem 0' } });
    const results = el('div', { class: 'user-list', style: { marginTop: '.4rem', minHeight: '3rem' } });
    box.append(el('div', { class: 'search-field' }, icon('search'), input), chosen, results);

    const paintChosen = () => {
      clear(chosen);
      if (!selected.size) {
        chosen.appendChild(el('span', { class: 'muted', style: { fontSize: '.85rem' }, text: t('collab.noneChosen') }));
        return;
      }
      for (const user of selected.values()) {
        chosen.appendChild(el('button', {
          class: 'chip', type: 'button',
          onClick: () => { selected.delete(user.username); paintChosen(); },
        }, `@${user.username}`, icon('close', 'sm')));
      }
    };
    paintChosen();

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
          const isChosen = selected.has(user.username);
          results.appendChild(userRow(user, {
            action: el('button', {
              class: `btn sm${isChosen ? '' : ' btn-primary'}`, type: 'button',
              onClick: (event) => {
                if (selected.has(user.username)) selected.delete(user.username);
                else selected.set(user.username, user);
                paintChosen();
                event.currentTarget.textContent = selected.has(user.username) ? t('collab.added') : t('collab.add');
                event.currentTarget.classList.toggle('btn-primary', !selected.has(user.username));
              },
            }, isChosen ? t('collab.added') : t('collab.add')),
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

    const save = el('button', { class: 'btn btn-primary', type: 'button' }, t('action.done'));
    save.addEventListener('click', () => { close(); onSave([...selected.values()].map((u) => u.username)); });
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
      save,
    ));
  });
}

/**
 * A compact, expandable segmented navigation used by the Home feed filters and
 * the Notifications filters. Exactly one tab is expanded at a time: the
 * selected tab shows its icon and label, every other tab shows only its icon
 * and stays compact. The behaviour and animation live in CSS; selecting a tab
 * calls onSelect(id) so each caller keeps its own filtering logic and state.
 *
 * Returns { node, select, set, selected }. `select` changes the selection and
 * fires onSelect; `set` only repaints (used when the caller changes state).
 */
export function segmentedNav({ items, selected, ariaLabel, onSelect }) {
  const nav = el('div', { class: 'seg-nav', role: 'tablist', 'aria-label': ariaLabel });
  const tabs = new Map();
  let current = selected;

  for (const item of items) {
    const label = el('span', { class: 'seg-label', text: item.label });
    const tab = el('button', {
      class: 'seg-tab', type: 'button', role: 'tab',
      title: item.label, 'aria-label': item.label,
      dataset: { id: item.id },
    }, icon(item.icon, 'sm'), label);
    tab.addEventListener('click', () => select(item.id));
    tabs.set(item.id, tab);
    nav.appendChild(tab);
  }

  function paint() {
    for (const [id, tab] of tabs) {
      const active = id === current;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.tabIndex = active ? 0 : -1;
    }
  }

  function scrollIntoView(tab) {
    try {
      tab.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    } catch {
      /* older engines: the nav still scrolls manually */
    }
  }

  function select(id, { focus = false } = {}) {
    if (!tabs.has(id)) return;
    const changed = id !== current;
    current = id;
    paint();
    const tab = tabs.get(id);
    if (focus) tab.focus();
    scrollIntoView(tab);
    if (changed) onSelect?.(id);
  }

  nav.addEventListener('keydown', (event) => {
    const ids = items.map((i) => i.id);
    let index = ids.indexOf(current);
    if (index < 0) index = 0;
    const rtl = getComputedStyle(nav).direction === 'rtl';
    if (event.key === 'ArrowRight') index += rtl ? -1 : 1;
    else if (event.key === 'ArrowLeft') index += rtl ? 1 : -1;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = ids.length - 1;
    else return;
    event.preventDefault();
    index = (index + ids.length) % ids.length;
    select(ids[index], { focus: true });
  });

  paint();
  return {
    node: nav,
    select: (id) => select(id),
    set: (id) => { if (tabs.has(id)) { current = id; paint(); } },
    get selected() { return current; },
  };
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
      let avatarOriginalSize = 0;
      let avatarController = null;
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
          avatarOriginalSize = file.size;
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
      const avatarQueue = createUploadManager({
        items: [],
        onCancel: () => {
          if (avatarController) avatarController.abort();
        },
        onRetry: () => {
          if (!saveBtn.disabled) saveBtn.click();
        },
      });

      saveBtn.addEventListener('click', async () => {
        if (saveBtn.disabled) return;
        saveBtn.disabled = true;
        saveBtn.textContent = t('action.saving');
        const form = new FormData();
        form.append('displayName', displayInput.value);
        form.append('bio', bioInput.value);
        form.append('pronouns', pronounsInput.value);
        form.append('link', linkInput.value);
        form.append('avatarCrop', cropPayload(avatarCrop));
        if (avatarFile) form.append('avatar', avatarFile);
        if (avatarFile) {
          avatarQueue.setItems([{
            id: 'avatar',
            name: avatarFile.name,
            size: avatarFile.size,
            note: avatarOriginalSize > avatarFile.size
              ? t('upload.compressedFrom', {
                  from: formatBytes(avatarOriginalSize), to: formatBytes(avatarFile.size),
                })
              : t('upload.originalSize', { size: formatBytes(avatarFile.size) }),
          }]);
          avatarQueue.show();
          avatarQueue.start();
          avatarController = new AbortController();
        }
        try {
          let updated;
          if (avatarFile) {
            ({ user: updated } = await api.updateProfileWithProgress(
              form,
              (ratio) => avatarQueue.progress(ratio),
              { signal: avatarController.signal },
            ));
            avatarQueue.done();
          } else {
            ({ user: updated } = await api.updateProfile(form));
          }
          setUser(updated);
          toast(t('comp.profileUpdated'), 'success');
          close();
          onSaved?.(updated);
        } catch (error) {
          if (avatarFile) {
            if (error && error.name === 'AbortError') avatarQueue.cancelled();
            else avatarQueue.fail(error.message);
          }
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
          saveBtn.disabled = false;
          saveBtn.textContent = t('action.save');
        } finally {
          avatarController = null;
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
        avatarQueue.node,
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

/* ------------------------------------------------------------------ */
/* Profile status                                                      */
/* ------------------------------------------------------------------ */

/* The server only accepts these icon names; anything else becomes none. */
const STATUS_ICONS = ['sparkle', 'heart', 'star', 'music', 'moon', 'sun', 'target', 'camera', 'pin', 'bookmark'];

/** The user's short status as a compact speech bubble that belongs to the
 *  profile header. For the owner the bubble is tappable (edit); a signed-in
 *  owner with no status yet sees a dashed "add" bubble in the same spot. */
export function statusBubble(status, { editable, onEdit, onAdd } = {}) {
  if (status && status.text) {
    const props = {
      class: 'status-bubble',
      title: status.text,
      'aria-label': status.text,
    };
    if (editable) {
      props.type = 'button';
      if (onEdit) props.onClick = onEdit;
    }
    return el('div', { class: 'status-bubble-wrap' },
      el(editable ? 'button' : 'span', props,
        status.icon ? icon(status.icon, 'sm') : null,
        el('span', { class: 'status-bubble-text', text: status.text }),
        editable ? el('span', { class: 'status-bubble-edit', 'aria-hidden': 'true' }, icon('pencil', 'sm')) : null,
      ),
    );
  }
  if (editable && onAdd) {
    return el('div', { class: 'status-bubble-wrap status-bubble-wrap-empty' },
      el('button', { class: 'status-bubble status-bubble-empty', type: 'button', onClick: onAdd },
        icon('plus', 'sm'),
        el('span', { class: 'status-bubble-text', text: t('status.add') }),
      ),
    );
  }
  return null;
}

/** Owner-only editor for the current user's profile status. Creates or
 *  replaces the single status row through the same validated endpoint. */
export function openStatusEditor(current, onSaved) {
  return openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('sparkle', 'sm'), ' ', t(current ? 'status.editTitle' : 'status.title')),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
    ));

    let selectedIcon = current && current.icon ? current.icon : '';
    let visibility = (current && current.visibility) || 'everyone';
    // Recover the closest expiry window from the stored deadline. Choosing a
    // window on save always restarts it from now, which is the expected edit.
    let expiresIn = 'none';
    if (current && current.expiresAt) {
      const remaining = Number(current.expiresAt) - Date.now();
      if (remaining > 0) expiresIn = remaining > 24 * 60 * 60 * 1000 ? '7d' : '24h';
    }

    const errorBox = el('p', { class: 'form-error', hidden: true });
    const input = el('input', {
      type: 'text', class: 'content-input', dir: 'auto', maxlength: '80',
      placeholder: t('status.placeholder'), value: current ? current.text : '',
    });
    const count = el('span', { class: 'hint status-count', text: `${(current ? current.text : '').length}/80` });
    input.addEventListener('input', () => { count.textContent = `${input.value.length}/80`; });

    const iconRow = el('div', { class: 'status-icons' });
    const iconButtons = [];
    const selectIcon = (name) => {
      selectedIcon = name;
      for (const b of iconButtons) b.classList.toggle('active', b.dataset.icon === name);
    };
    for (const name of ['', ...STATUS_ICONS]) {
      const b = el('button', {
        type: 'button', class: 'status-icon-btn', 'data-icon': name,
        'aria-label': name ? t(`status.icon.${name}`) : t('status.icon.none'),
        title: name ? t(`status.icon.${name}`) : t('status.icon.none'),
        onClick: () => selectIcon(name),
      }, name ? icon(name, 'sm') : icon('close', 'sm'));
      iconButtons.push(b);
      iconRow.appendChild(b);
    }
    selectIcon(selectedIcon);

    const visibilitySelect = el('select', {},
      el('option', { value: 'everyone', text: t('status.vis.everyone') }),
      el('option', { value: 'friends', text: t('status.vis.friends') }),
      el('option', { value: 'only_me', text: t('status.vis.only_me') }),
    );
    visibilitySelect.value = visibility;
    visibilitySelect.addEventListener('change', () => { visibility = visibilitySelect.value; });

    const expirySelect = el('select', {},
      el('option', { value: 'none', text: t('status.expiry.none') }),
      el('option', { value: '24h', text: t('status.expiry.24h') }),
      el('option', { value: '7d', text: t('status.expiry.7d') }),
    );
    expirySelect.value = expiresIn;
    expirySelect.addEventListener('change', () => { expiresIn = expirySelect.value; });

    const saveBtn = el('button', { class: 'btn btn-primary', type: 'button' }, t('status.save'));
    saveBtn.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      errorBox.hidden = true;
      saveBtn.disabled = true;
      saveBtn.textContent = t('status.saving');
      try {
        const data = await api.setStatus({ text, icon: selectedIcon, visibility, expiresIn });
        toast(t('status.saved'), 'success');
        close();
        if (onSaved) onSaved(data.status || null);
      } catch (error) {
        errorBox.textContent = error.message || t('status.failed');
        errorBox.hidden = false;
        saveBtn.disabled = false;
        saveBtn.textContent = t('status.save');
      }
    });

    const actions = el('div', { class: 'modal-actions' });
    if (current) {
      const removeBtn = el('button', { class: 'btn btn-danger', type: 'button' }, t('status.remove'));
      removeBtn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: t('status.remove'), message: t('status.remove'), confirmLabel: t('status.remove'), danger: true,
        });
        if (!ok) return;
        try {
          await api.clearStatus();
          toast(t('status.removed'), 'success');
          close();
          if (onSaved) onSaved(null);
        } catch (error) {
          toast(error.message || t('status.removeFailed'), 'error');
        }
      });
      actions.appendChild(removeBtn);
    }
    actions.append(
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
      saveBtn,
    );

    box.append(
      el('div', { class: 'field' }, el('label', { text: t('status.label') }), input, count),
      el('div', { class: 'field' }, el('label', { text: t('status.icon') }), iconRow),
      el('div', { class: 'form-grid' },
        el('div', { class: 'field' }, el('label', { text: t('status.visibility') }), visibilitySelect),
        el('div', { class: 'field' }, el('label', { text: t('status.expiry') }), expirySelect),
      ),
      errorBox,
      actions,
    );
    input.focus();
  });
}

/* ------------------------------------------------------------------ */
/* Who liked a post                                                    */
/* ------------------------------------------------------------------ */

/** A modal listing the people who liked a post, newest first. Pages are
 *  fetched on demand, so a popular post never loads every liker at once. */
export function openLikesModal(postId, { onCount } = {}) {
  return openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', {}, icon('heart', 'sm'), ' ', t('likes.title')),
      el('button', { class: 'icon-btn plain', type: 'button', 'aria-label': t('action.close'), onClick: close }, icon('close')),
    ));
    const results = el('div', { class: 'user-list likes-list', style: { marginTop: '1rem', minHeight: '3rem' } });
    const moreBtn = el('button', { class: 'btn btn-ghost likes-more', type: 'button', style: { display: 'none' } }, t('likes.loadMore'));
    box.append(results, el('div', { class: 'modal-actions' }, moreBtn));

    // Following a name link navigates away, so dismiss the modal with it.
    results.addEventListener('click', (event) => {
      if (event.target.closest('a')) close();
    });

    let cursor = null;
    let loading = false;
    let done = false;

    async function load() {
      if (loading || done) return;
      loading = true;
      moreBtn.disabled = true;
      moreBtn.textContent = t('likes.loading');
      try {
        const data = await api.postLikes(postId, { cursor, limit: 30 });
        if (cursor === null) {
          clear(results);
          if (!data.users.length) {
            results.appendChild(el('p', { class: 'muted likes-empty', text: t('likes.empty') }));
          }
        }
        for (const user of data.users) results.appendChild(userRow(user));
        cursor = data.nextCursor;
        done = !cursor;
        moreBtn.style.display = done ? 'none' : '';
        if (onCount && typeof data.total === 'number') onCount(data.total);
      } catch (error) {
        if (cursor === null) {
          clear(results);
          results.appendChild(el('p', { class: 'muted', text: error.message || t('likes.failed') }));
        } else {
          toast(error.message || t('likes.failed'), 'error');
        }
      } finally {
        loading = false;
        moreBtn.disabled = false;
        moreBtn.textContent = t('likes.loadMore');
      }
    }
    moreBtn.addEventListener('click', load);
    load();
  });
}