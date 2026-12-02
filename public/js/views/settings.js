import { el, icon, clear, avatar, creatorBadge, toast, spinner } from '../ui.js';
import { state, emit, setUser } from '../store.js';
import { t, getLang, setLang } from '../i18n.js';
import { api } from '../api.js';
import { THEMES, getTheme, setTheme } from '../theme.js';
import { REACTIONS, getReaction, setReaction } from '../reactions.js';
import { openEditProfile } from '../components.js';
import { pushStatus, enablePush, disablePush, sendTestPush } from '../push.js';

function card(iconName, title, children) {
  return el('section', { class: 'frame settings-card' },
    el('h2', {}, icon(iconName, 'sm'), t(title)),
    ...children,
  );
}

export function renderSettings(mount) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(el('h1', { class: 'page-title' }, icon('gear'), t('settings.title')));
  const body = el('div', { class: 'settings-wrap' });
  wrap.append(body);
  mount.appendChild(wrap);

  function paint() {
    clear(body);

    /* ---- appearance ---- */
    const themeGrid = el('div', { class: 'theme-grid' });
    for (const theme of THEMES) {
      const active = getTheme() === theme.id;
      const button = el('button', {
        class: `theme-option${active ? ' active' : ''}`,
        type: 'button',
        'data-theme-id': theme.id,
        'aria-pressed': String(active),
      },
        el('span', { class: 'theme-swatch', 'aria-hidden': 'true' },
          theme.colors.map((color, index) => el('span', {
            class: `sw ${['bg', 'accent', 'ink', 'extra'][index] || 'extra'}`,
            style: { background: color },
          })),
        ),
        el('span', { class: 'theme-label' },
          theme.id === 'christmas' || theme.id === 'iron' ? icon(theme.id === 'iron' ? 'gear' : 'ornament', 'sm') : null,
          el('span', { text: t(theme.labelKey) }),
          active ? icon('check', 'sm') : null,
        ),
      );
      button.addEventListener('click', () => {
        setTheme(theme.id);
        paint();
      });
      themeGrid.appendChild(button);
    }
    body.appendChild(card('theme', 'settings.appearance', [
      el('span', { class: 'settings-label', text: t('settings.theme') }),
      themeGrid,
      el('p', { class: 'hint', text: t('settings.themeHint') }),
      getTheme() === 'christmas'
        ? el('p', { class: 'hint christmas-hint' }, icon('snowflake', 'sm'), t('settings.christmasHint'))
        : null,
      getTheme() === 'iron'
        ? el('p', { class: 'hint iron-hint' }, icon('gear', 'sm'), t('settings.ironHint'))
        : null,
    ]));

    /* ---- reaction style ---- */
    const reactionGrid = el('div', { class: 'reaction-grid' });
    for (const reaction of REACTIONS) {
      const active = getReaction() === reaction.id;
      const button = el('button', {
        class: `reaction-option${active ? ' active' : ''}`,
        type: 'button',
        'aria-pressed': String(active),
        title: t(reaction.labelKey),
      },
        el('span', { class: 'reaction-icon', 'aria-hidden': 'true' }, icon(reaction.icon)),
        el('span', { class: 'reaction-name' },
          el('span', { text: t(reaction.labelKey) }),
          active ? icon('check', 'sm') : null,
        ),
      );
      button.addEventListener('click', () => {
        setReaction(reaction.id);
        emit('reaction', reaction.id);
        paint();
      });
      reactionGrid.appendChild(button);
    }
    body.appendChild(card('heart', 'settings.reaction', [
      el('span', { class: 'settings-label', text: t('settings.reactionLabel') }),
      reactionGrid,
      el('p', { class: 'hint', text: t('settings.reactionHint') }),
    ]));

    /* ---- language ---- */
    const langRow = el('div', { class: 'choice-row' });
    for (const [code, key] of [['en', 'settings.languageEnglish'], ['fa', 'settings.languagePersian'], ['fr', 'settings.languageFrench']]) {
      const active = getLang() === code;
      const button = el('button', {
        class: `choice-option${active ? ' active' : ''}`,
        type: 'button',
        'aria-pressed': String(active),
        lang: code,
        dir: code === 'fa' ? 'rtl' : 'ltr',
      },
        el('span', { text: t(key) }),
        active ? icon('check', 'sm') : null,
      );
      button.addEventListener('click', () => {
        if (getLang() === code) return;
        setLang(code);
        emit('lang', code);
      });
      langRow.appendChild(button);
    }
    body.appendChild(card('languages', 'settings.language', [
      langRow,
      el('p', { class: 'hint', text: t('settings.languageHint') }),
    ]));

    /* ---- privacy ---- */
    const privacy = {
      readReceipts: state.user.readReceipts !== false,
      typingIndicators: state.user.typingIndicators !== false,
    };
    const privacyToggle = (key, titleKey, hintKey) => {
      const input = el('input', { type: 'checkbox', class: 'switch-input', id: `settings-${key}` });
      input.checked = privacy[key];
      input.addEventListener('change', async () => {
        const next = input.checked;
        const payload = { ...privacy, [key]: next };
        input.disabled = true;
        try {
          const { user: updated } = await api.setPrivacy(payload);
          setUser(updated);
          privacy[key] = next;
          toast(t('settings.privacySaved'), 'success');
        } catch (error) {
          input.checked = !next;
          toast(error.message, 'error');
        } finally {
          input.disabled = false;
        }
      });
      return el('label', { class: 'switch-row', for: `settings-${key}` },
        el('span', { class: 'switch-copy' },
          el('span', { class: 'switch-title', text: t(titleKey) }),
          el('span', { class: 'hint', text: t(hintKey) }),
        ),
        el('span', { class: 'switch' }, input, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
      );
    };
    body.appendChild(card('lock', 'settings.privacy', [
      el('p', { class: 'hint', text: t('settings.privacyHint') }),
      privacyToggle('readReceipts', 'settings.readReceipts', 'settings.readReceiptsHint'),
      privacyToggle('typingIndicators', 'settings.typingIndicators', 'settings.typingIndicatorsHint'),
    ]));

    /* ---- notifications (Web Push) ---- */
    const notifPrefs = {
      notificationsEnabled: state.user.notificationsEnabled !== false,
      notificationPreview: state.user.notificationPreview !== false,
    };
    const notifToggle = (key, titleKey, hintKey) => {
      const input = el('input', { type: 'checkbox', class: 'switch-input', id: `settings-${key}` });
      input.checked = notifPrefs[key];
      input.addEventListener('change', async () => {
        const next = input.checked;
        input.disabled = true;
        try {
          const { user: updated } = await api.setPrivacy({ ...notifPrefs, [key]: next });
          setUser(updated);
          notifPrefs[key] = next;
          toast(t('notify.saved'), 'success');
        } catch (error) {
          input.checked = !next;
          toast(error.message, 'error');
        } finally {
          input.disabled = false;
        }
      });
      return el('label', { class: 'switch-row', for: `settings-${key}` },
        el('span', { class: 'switch-copy' },
          el('span', { class: 'switch-title', text: t(titleKey) }),
          el('span', { class: 'hint', text: t(hintKey) }),
        ),
        el('span', { class: 'switch' }, input, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
      );
    };

    const notifStatusLine = el('p', { class: 'notify-status', role: 'status', 'aria-live': 'polite' });
    const notifActions = el('div', { class: 'settings-row notify-actions' });
    const notifHint = el('p', { class: 'hint notify-hint' });
    const notifDevice = el('div', { class: 'notify-device' },
      el('span', { class: 'settings-label', text: t('notify.deviceTitle') }),
      notifStatusLine,
      notifActions,
      notifHint,
    );

    let pushSnapshot = null;

    const refreshNotifDevice = async () => {
      try {
        pushSnapshot = await pushStatus();
      } catch {
        pushSnapshot = { supported: false, configured: false };
      }
      paintNotifDevice();
    };

    function paintNotifDevice() {
      const s = pushSnapshot || { supported: false, configured: false };
      clear(notifActions);
      clear(notifHint);

      let statusKey = 'notify.statusOff';
      let cls = 'notify-status';
      if (!s.supported) { statusKey = 'notify.statusUnsupported'; cls += ' warn'; }
      else if (s.needsInstall) { statusKey = 'notify.statusNeedsInstall'; cls += ' warn'; }
      else if (!s.configured) { statusKey = 'notify.notConfigured'; cls += ' warn'; }
      else if (s.permission === 'denied') { statusKey = 'notify.statusBlocked'; cls += ' error'; }
      else if (s.permission === 'granted' && s.subscribed) { statusKey = 'notify.statusOn'; cls += ' ok'; }
      else if (s.permission === 'granted') { statusKey = 'notify.statusNotSubscribed'; }
      notifStatusLine.className = cls;
      notifStatusLine.textContent = t(statusKey);

      if (s.needsInstall) notifHint.textContent = t('notify.hintIosInstall');
      else if (!s.supported) notifHint.textContent = t('notify.hintUnsupported');
      else if (s.permission === 'denied') notifHint.textContent = t('notify.hintBlocked');
      else notifHint.textContent = t('notify.hint');

      if (!s.supported || s.needsInstall || !s.configured) return;

      if (s.permission === 'granted' && s.subscribed) {
        const testBtn = el('button', { class: 'btn sm', type: 'button' }, icon('bell', 'sm'), t('notify.test'));
        testBtn.addEventListener('click', async () => {
          testBtn.disabled = true;
          try {
            const result = await sendTestPush();
            toast(t(result.delivered ? 'notify.testSent' : 'notify.testNone'), result.delivered ? 'success' : 'error');
          } catch (error) {
            toast(error.message, 'error');
          } finally {
            testBtn.disabled = false;
          }
        });
        const offBtn = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('volumeOff', 'sm'), t('notify.disableDevice'));
        offBtn.addEventListener('click', async () => {
          offBtn.disabled = true;
          await disablePush();
          await refreshNotifDevice();
        });
        notifActions.append(testBtn, offBtn);
      } else {
        const onBtn = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('bell', 'sm'), t('notify.enableDevice'));
        onBtn.addEventListener('click', async () => {
          onBtn.disabled = true;
          const result = await enablePush();
          if (result.ok) {
            toast(t('notify.enabled'), 'success');
          } else {
            const reasons = {
              denied: 'notify.enableDenied',
              dismissed: 'notify.enableDismissed',
              unsupported: 'notify.statusUnsupported',
              'not-configured': 'notify.notConfigured',
              failed: 'notify.enableFailed',
            };
            toast(t(reasons[result.reason] || 'notify.enableFailed'), 'error');
          }
          await refreshNotifDevice();
        });
        notifActions.append(onBtn);
      }
    }

    const notifCard = card('bell', 'notify.settingsTitle', [
      el('p', { class: 'hint', text: t('notify.settingsHint') }),
      notifToggle('notificationsEnabled', 'notify.global', 'notify.globalHint'),
      notifToggle('notificationPreview', 'notify.preview', 'notify.previewHint'),
      notifDevice,
    ]);
    body.appendChild(notifCard);
    refreshNotifDevice();

    /* ---- account ---- */
    const user = state.user;
    const identity = el('div', { class: 'settings-row' },
      avatar(user, 52),
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '.15rem', minWidth: '0' } },
        el('span', { class: 'who-line' },
          el('b', { text: user.displayName || user.username }),
          creatorBadge(user),
        ),
        el('span', { class: 'muted handle', text: `@${user.username}` }),
      ),
    );
    const usernameInput = el('input', {
      id: 'settings-username', name: 'username', type: 'text',
      autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
      maxlength: '20', placeholder: user.username,
      'aria-describedby': 'settings-username-status',
    });
    const usernameStatus = el('p', {
      class: 'username-status', id: 'settings-username-status',
      role: 'status', 'aria-live': 'polite',
    });
    const saveUsername = el('button', { class: 'btn sm btn-primary', type: 'button', disabled: true }, t('action.save'));
    const cancelUsername = el('button', { class: 'btn sm btn-ghost', type: 'button' }, t('action.cancel'));

    let usernameToken = 0;
    let usernameTimer = null;
    let usernameReady = false;

    const setUsernameStatus = (kind, message) => {
      usernameStatus.className = `username-status${kind ? ` ${kind}` : ''}`;
      usernameStatus.textContent = message;
    };

    const validateUsername = (raw) => {
      const value = raw.trim();
      if (!value) return { state: 'empty' };
      if (value.toLowerCase() === user.username.toLowerCase()) return { state: 'same' };
      if (!/^[A-Za-z0-9_]{3,20}$/.test(value)) return { state: 'invalid' };
      return { state: 'check', value };
    };

    const checkUsername = async (raw) => {
      const local = validateUsername(raw);
      const token = ++usernameToken;
      usernameReady = false;
      saveUsername.disabled = true;
      if (local.state === 'empty') { setUsernameStatus('', ''); return; }
      if (local.state === 'same') { setUsernameStatus('error', t('settings.usernameSame')); return; }
      if (local.state === 'invalid') { setUsernameStatus('error', t('err.usernameInvalid')); return; }
      setUsernameStatus('checking', t('settings.usernameChecking'));
      try {
        const result = await api.checkUsername(local.value);
        if (token !== usernameToken) return;
        if (result.available) {
          usernameReady = true;
          setUsernameStatus('ok', t('settings.usernameAvailable'));
          saveUsername.disabled = false;
        } else {
          setUsernameStatus('error', result.reason === 'same' ? t('settings.usernameSame') : t('err.usernameTaken'));
        }
      } catch (error) {
        if (token !== usernameToken) return;
        setUsernameStatus('error', error.message);
      }
    };

    usernameInput.addEventListener('input', () => {
      clearTimeout(usernameTimer);
      const local = validateUsername(usernameInput.value);
      usernameReady = false;
      saveUsername.disabled = true;
      if (local.state === 'empty') { setUsernameStatus('', ''); return; }
      if (local.state === 'same') { setUsernameStatus('error', t('settings.usernameSame')); return; }
      if (local.state === 'invalid') { setUsernameStatus('error', t('err.usernameInvalid')); return; }
      setUsernameStatus('checking', t('settings.usernameChecking'));
      usernameTimer = setTimeout(() => checkUsername(usernameInput.value), 320);
    });

    usernameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (usernameReady) saveUsername.click();
      }
    });

    saveUsername.addEventListener('click', async () => {
      if (!usernameReady) return;
      const value = usernameInput.value.trim();
      usernameReady = false;
      saveUsername.disabled = true;
      usernameInput.disabled = true;
      saveUsername.textContent = t('action.saving');
      try {
        const { user: updated } = await api.changeUsername(value);
        setUser(updated);
        toast(t('settings.usernameUpdated'), 'success');
        emit('username', updated);
        return;
      } catch (error) {
        setUsernameStatus('error', error.message);
        usernameInput.disabled = false;
        saveUsername.textContent = t('action.save');
        checkUsername(value);
      }
    });

    cancelUsername.addEventListener('click', () => {
      ++usernameToken;
      clearTimeout(usernameTimer);
      usernameReady = false;
      usernameInput.value = '';
      usernameInput.disabled = false;
      saveUsername.disabled = true;
      saveUsername.textContent = t('action.save');
      setUsernameStatus('', '');
    });

    body.appendChild(card('user', 'settings.account', [
      el('span', { class: 'settings-label', text: t('settings.signedInAs') }),
      identity,
      el('div', { class: 'username-panel' },
        el('span', { class: 'settings-label', text: t('settings.usernameSection') }),
        el('p', { class: 'hint' },
          t('settings.usernameCurrent'), ' ',
          el('bdi', { class: 'handle', text: `@${user.username}` })),
        el('div', { class: 'field' },
          el('label', { for: 'settings-username', text: t('settings.usernameNew') }),
          usernameInput,
          usernameStatus,
          el('p', { class: 'hint', text: t('settings.usernameHint') }),
        ),
        el('div', { class: 'settings-row' }, saveUsername, cancelUsername),
        el('p', { class: 'hint', text: t('settings.usernameNote') }),
      ),
      el('div', { class: 'settings-row' },
        el('button', {
          class: 'btn sm', type: 'button',
          onClick: () => openEditProfile(null, { tab: 'profile' }),
        }, icon('pencil', 'sm'), t('profile.edit')),
        el('button', {
          class: 'btn sm btn-ghost', type: 'button',
          onClick: () => openEditProfile(null, { tab: 'password' }),
        }, icon('lock', 'sm'), t('settings.changePassword')),
      ),
      el('div', { class: 'settings-row' },
        el('span', { class: 'hint', text: t('settings.logoutHint') }),
        el('div', { class: 'spacer' }),
        el('button', {
          class: 'btn sm btn-danger', type: 'button',
          onClick: () => emit('logout'),
        }, icon('logout', 'sm'), t('action.logout')),
      ),
    ]));

    /* ---- profile link + pronouns ---- */
    const linkInput = el('input', {
      id: 'settings-link', name: 'link', type: 'text', maxlength: '300',
      autocomplete: 'off', spellcheck: 'false',
      placeholder: t('comp.profileLinkPlaceholder'),
    });
    linkInput.value = user.link || '';
    const pronounsInput = el('input', {
      id: 'settings-pronouns', name: 'pronouns', type: 'text', maxlength: '24',
      autocomplete: 'off', list: 'settings-pronoun-options',
      placeholder: t('comp.pronounsPlaceholder'),
    });
    pronounsInput.value = user.pronouns || '';
    const pronounOptions = el('datalist', { id: 'settings-pronoun-options' },
      ...['pronoun.he', 'pronoun.she', 'pronoun.they', 'pronoun.heThey', 'pronoun.sheThey', 'pronoun.any', 'pronoun.ask']
        .map((key) => el('option', { value: t(key) })),
    );
    const linkPreview = el('p', { class: 'hint settings-link-preview' });
    const refreshLinkPreview = () => {
      clear(linkPreview);
      const value = linkInput.value.trim();
      if (!value) return;
      let url = null;
      try {
        const parsed = new URL(value);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') url = parsed.href;
      } catch { url = null; }
      if (url) {
        linkPreview.append(icon('link', 'sm'), el('a', {
          href: url, target: '_blank', rel: 'noopener noreferrer nofollow',
          class: 'profile-link-url', text: url,
        }));
      } else {
        linkPreview.append(el('span', { class: 'link-invalid', text: t('comp.linkInvalid') }));
      }
    };
    linkInput.addEventListener('input', refreshLinkPreview);
    refreshLinkPreview();

    const profileStatus = el('p', { class: 'username-status', role: 'status', 'aria-live': 'polite' });
    const saveProfile = el('button', { class: 'btn sm btn-primary', type: 'button' }, t('action.save'));
    saveProfile.addEventListener('click', async () => {
      saveProfile.disabled = true;
      saveProfile.textContent = t('action.saving');
      profileStatus.className = 'username-status';
      profileStatus.textContent = '';
      try {
        const form = new FormData();
        form.append('pronouns', pronounsInput.value);
        form.append('link', linkInput.value);
        const { user: updated } = await api.updateProfile(form);
        setUser(updated);
        linkInput.value = updated.link || '';
        pronounsInput.value = updated.pronouns || '';
        refreshLinkPreview();
        toast(t('comp.profileUpdated'), 'success');
      } catch (error) {
        profileStatus.className = 'username-status error';
        profileStatus.textContent = error.message;
      } finally {
        saveProfile.disabled = false;
        saveProfile.textContent = t('action.save');
      }
    });
    body.appendChild(card('user', 'profile.settings', [
      el('div', { class: 'field' },
        el('label', { for: 'settings-link', text: t('comp.profileLink') }),
        linkInput,
        linkPreview,
        el('p', { class: 'hint', text: t('comp.profileLinkHint') }),
      ),
      el('div', { class: 'field' },
        el('label', { for: 'settings-pronouns', text: t('comp.pronouns') }),
        pronounsInput,
        pronounOptions,
        el('p', { class: 'hint', text: t('comp.pronounsHint') }),
      ),
      profileStatus,
      el('div', { class: 'settings-row' }, el('div', { class: 'spacer' }), saveProfile),
    ]));

    /* ---- muted accounts ---- */
    const mutedList = el('div', { class: 'user-list', style: { marginTop: '.6rem', minHeight: '2.5rem' } });
    mutedList.appendChild(spinner());
    const mutedCard = card('volumeOff', 'mute.settingsTitle', [
      el('p', { class: 'hint', text: t('mute.settingsHint') }),
      mutedList,
    ]);
    body.appendChild(mutedCard);

    (async () => {
      try {
        const { users } = await api.mutes();
        clear(mutedList);
        if (!users.length) {
          mutedList.appendChild(el('p', { class: 'muted', text: t('mute.none') }));
          return;
        }
        for (const muted of users) {
          const unmuteBtn = el('button', { class: 'btn sm', type: 'button' },
            icon('volume', 'sm'), t('mute.unmute'));
          const row = el('div', { class: 'user-row frame' },
            avatar(muted, 46),
            el('div', { class: 'who' },
              el('a', { href: `#/u/${encodeURIComponent(muted.username)}`, class: 'name', text: muted.displayName || muted.username }),
              el('span', { class: 'handle', text: `@${muted.username}` }),
            ),
            el('div', { class: 'spacer' }),
            unmuteBtn,
          );
          unmuteBtn.addEventListener('click', async () => {
            unmuteBtn.disabled = true;
            try {
              await api.unmuteUser(muted.username);
              toast(t('mute.unmutedToast', { username: muted.username }), 'success');
              row.remove();
              if (!mutedList.querySelector('.user-row')) {
                mutedList.appendChild(el('p', { class: 'muted', text: t('mute.none') }));
              }
            } catch (error) {
              toast(error.message, 'error');
              unmuteBtn.disabled = false;
            }
          });
          mutedList.appendChild(row);
        }
      } catch (error) {
        clear(mutedList);
        mutedList.appendChild(el('p', { class: 'muted', text: error.message }));
      }
    })();

    /* ---- danger zone ---- */
    if (user.isCreator) {
      const dzCard = card('close', 'settings.dangerZone', [
        el('p', { class: 'hint' }, icon('lock', 'sm'), ' ', t('err.creatorLocked')),
      ]);
      dzCard.classList.add('danger-card');
      body.appendChild(dzCard);
    } else {
      const deletePassword = el('input', {
        id: 'settings-delete-password', name: 'delete-password', type: 'password',
        autocomplete: 'current-password',
      });
      const deleteConfirm = el('input', {
        id: 'settings-delete-confirm', name: 'delete-confirm', type: 'text',
        autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
        placeholder: user.username,
      });
      const deleteStatus = el('p', { class: 'username-status', role: 'status', 'aria-live': 'polite' });
      const deleteLabel = el('span', { text: t('settings.deleteButton') });
      const deleteButton = el('button', {
        class: 'btn sm btn-danger', type: 'button', disabled: true, title: t('settings.deleteButton'),
      }, icon('close', 'sm'), deleteLabel);

      const deleteReady = () =>
        deletePassword.value.length > 0 &&
        deleteConfirm.value.trim().toLowerCase() === user.username.toLowerCase();

      const syncDelete = () => {
        const typed = deleteConfirm.value.trim();
        const matches = typed.toLowerCase() === user.username.toLowerCase();
        deleteButton.disabled = !(deletePassword.value.length > 0 && matches);
        if (typed && !matches) {
          deleteStatus.className = 'username-status error';
          deleteStatus.textContent = t('err.confirmUsername');
        } else {
          deleteStatus.className = 'username-status';
          deleteStatus.textContent = '';
        }
      };
      deletePassword.addEventListener('input', syncDelete);
      deleteConfirm.addEventListener('input', syncDelete);

      deleteButton.addEventListener('click', async () => {
        if (!deleteReady()) return;
        deleteButton.disabled = true;
        deletePassword.disabled = true;
        deleteConfirm.disabled = true;
        deleteLabel.textContent = t('settings.deleting');
        try {
          await api.deleteAccount({
            password: deletePassword.value,
            username: deleteConfirm.value.trim(),
          });
          toast(t('settings.accountDeleted'), 'success');
          emit('logout');
        } catch (error) {
          deleteStatus.className = 'username-status error';
          deleteStatus.textContent = error.message;
          deletePassword.disabled = false;
          deleteConfirm.disabled = false;
          deleteLabel.textContent = t('settings.deleteButton');
          syncDelete();
        }
      });

      const dzCard = card('close', 'settings.dangerZone', [
        el('p', { class: 'hint', text: t('settings.deleteIntro') }),
        el('div', { class: 'field' },
          el('label', { for: 'settings-delete-password', text: t('settings.deletePassword') }),
          deletePassword,
        ),
        el('div', { class: 'field' },
          el('label', { for: 'settings-delete-confirm', text: t('settings.deleteConfirm') }),
          deleteConfirm,
          deleteStatus,
        ),
        el('div', { class: 'settings-row' }, el('div', { class: 'spacer' }), deleteButton),
      ]);
      dzCard.classList.add('danger-card');
      body.appendChild(dzCard);
    }

    /* ---- about ---- */
    body.appendChild(card('sparkle', 'settings.about', [
      el('p', { text: t('settings.aboutText') }),
      el('p', { class: 'hint', text: t('settings.aboutHint') }),
      el('div', { class: 'settings-row' },
        el('span', { class: 'settings-label', text: t('settings.version') }),
        el('div', { class: 'spacer' }),
        el('span', { class: 'muted', text: `twenty © ${new Date().getFullYear()}` }),
      ),
    ]));
  }

  paint();
}