import { el, icon, clear, avatar, creatorBadge, toast } from '../ui.js';
import { state, emit, setUser } from '../store.js';
import { t, getLang, setLang } from '../i18n.js';
import { api } from '../api.js';
import { THEMES, getTheme, setTheme } from '../theme.js';
import { FONTS, getFont, setFont } from '../font.js';
import { isSfxEnabled, setSfxEnabled } from '../sfx.js';
import { REACTIONS, getReaction, setReaction } from '../reactions.js';
import { openEditProfile } from '../components.js';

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
    const fontRow = el('div', { class: 'choice-row' });
    for (const font of FONTS) {
      const active = getFont() === font.id;
      const button = el('button', {
        class: `choice-option${active ? ' active' : ''}`,
        type: 'button',
        'aria-pressed': String(active),
        dir: 'ltr',
      },
        el('span', { text: t(font.labelKey) }),
        active ? icon('check', 'sm') : null,
      );
      button.addEventListener('click', () => {
        if (getFont() === font.id) return;
        setFont(font.id);
        paint();
      });
      fontRow.appendChild(button);
    }

    const sfxRow = el('div', { class: 'choice-row' });
    for (const [val, key] of [[true, 'settings.sfx.on'], [false, 'settings.sfx.off']]) {
      const active = isSfxEnabled() === val;
      const button = el('button', {
        class: `choice-option${active ? ' active' : ''}`,
        type: 'button',
        'aria-pressed': String(active),
        dataset: { sfx: 'custom' },
      },
        el('span', { text: t(key) }),
        active ? icon('check', 'sm') : null,
      );
      button.addEventListener('click', () => {
        if (isSfxEnabled() === val) return;
        setSfxEnabled(val);
        paint();
      });
      sfxRow.appendChild(button);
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
      el('span', { class: 'settings-label mt', text: t('settings.font') }),
      fontRow,
      el('p', { class: 'hint', text: t('settings.fontHint') }),
      el('span', { class: 'settings-label mt', text: t('settings.sfx') }),
      sfxRow,
      el('p', { class: 'hint', text: t('settings.sfxHint') }),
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
    for (const [code, key] of [['en', 'settings.languageEnglish'], ['fa', 'settings.languagePersian']]) {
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