import { el, icon, clear, brandIcon } from '../ui.js';
import { api } from '../api.js';
import { setUser, emit, navigate } from '../store.js';
import { t, getLang, setLang } from '../i18n.js';

const MODES = new Set(['login', 'signup', 'forgot', 'reset']);

export function renderAuth(mount, options = {}) {
  let mode = MODES.has(options.mode) ? options.mode : 'login';
  let resetToken = options.query?.get('token') || '';
  if (resetToken) mode = 'reset';

  const wrap = el('div', { class: 'auth-wrap' });

  const langToggle = el('div', { class: 'auth-lang' });
  for (const code of ['en', 'fa']) {
    const active = getLang() === code;
    langToggle.appendChild(el('button', {
      class: `lang-chip${active ? ' active' : ''}`,
      type: 'button',
      lang: code,
      'aria-pressed': String(active),
      onClick: async () => {
        if (getLang() === code) return;
        await setLang(code);
        emit('lang', code);
      },
    }, code === 'fa' ? 'فارسی' : 'EN'));
  }
  wrap.appendChild(langToggle);

  const card = el('div', { class: 'auth-card frame' });
  wrap.appendChild(card);
  mount.appendChild(wrap);

  const done = (user, releaseSeen) => {
    // Adding a second account: reload so the new session starts from a clean
    // slate and nothing from the previous account remains in memory.
    if (options.addAccount) {
      location.hash = '#/';
      location.reload();
      return;
    }
    // Carry the account's acknowledged releases into the session so the
    // "What's new" popup stays quiet on a device that has not seen it yet.
    if (user && Array.isArray(releaseSeen)) user.releaseSeen = releaseSeen;
    setUser(user);
    emit('authed');
    navigate('/');
  };

  const go = (next) => {
    mode = next;
    paint();
  };

  function brand() {
    return el('div', { class: 'brand' },
      el('span', { class: 'logo-badge' }, brandIcon()),
      el('span', { class: 'brand-name', text: '.twenty' }));
  }

  function field(label, input, hint) {
    return el('div', { class: 'field' }, el('label', { text: label }), input, hint ? el('span', { class: 'hint', text: hint }) : null);
  }

  function paint() {
    clear(card);
    card.appendChild(brand());
    if (options.addAccount) {
      card.appendChild(el('p', { class: 'tagline', text: t('accounts.addHint') }));
    } else if (mode !== 'reset') {
      card.appendChild(el('p', { class: 'tagline', text: t('app.tagline') }));
    }
    if (mode === 'login') loginForm();
    else if (mode === 'signup') signupForm();
    else if (mode === 'forgot') forgotForm();
    else resetForm();
    if (options.addAccount) {
      card.appendChild(el('button', {
        class: 'btn btn-ghost btn-block',
        type: 'button',
        onClick: () => { location.hash = '#/'; },
      }, icon('back', 'sm'), t('accounts.back')));
    }
    card.appendChild(el('div', { class: 'auth-switch' }, t('app.built')));
  }

  function loginForm() {
    const identifier = el('input', { type: 'text', autocomplete: 'username', placeholder: t('auth.identifierPlaceholder') });
    const password = el('input', { type: 'password', autocomplete: 'current-password', placeholder: t('auth.passwordPlaceholder') });
    const errorBox = el('div');
    const btn = el('button', { class: 'btn btn-primary btn-block', type: 'submit' }, t('auth.login'));

    const form = el('form', {
      onSubmit: async (event) => {
        event.preventDefault();
        errorBox.replaceChildren();
        btn.disabled = true;
        btn.textContent = t('auth.loggingIn');
        try {
          const { user, releaseSeen } = await api.login({ identifier: identifier.value.trim(), password: password.value });
          done(user, releaseSeen);
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
          btn.disabled = false;
          btn.textContent = t('auth.login');
        }
      },
    },
      field(t('auth.identifier'), identifier),
      field(t('auth.password'), password),
      errorBox,
      btn,
    );

    card.append(
      form,
      el('div', { class: 'auth-switch' }, t('auth.newHere'), ' ', el('button', { type: 'button', onClick: () => go('signup') }, t('auth.createAccount'))),
      el('div', { class: 'auth-switch' }, el('button', { type: 'button', onClick: () => go('forgot') }, t('auth.forgot'))),
    );
    setTimeout(() => identifier.focus(), 0);
  }

  function signupForm() {
    const username = el('input', { type: 'text', autocomplete: 'username', placeholder: t('auth.usernamePlaceholder'), maxlength: '20' });
    const email = el('input', { type: 'email', autocomplete: 'email', placeholder: 'you@example.com' });
    const password = el('input', { type: 'password', autocomplete: 'new-password', placeholder: t('auth.passwordHint') });
    const displayName = el('input', { type: 'text', autocomplete: 'name', placeholder: t('auth.optional') });
    const errorBox = el('div');
    const btn = el('button', { class: 'btn btn-primary btn-block', type: 'submit' }, t('auth.createAccount'));

    const form = el('form', {
      onSubmit: async (event) => {
        event.preventDefault();
        errorBox.replaceChildren();
        btn.disabled = true;
        btn.textContent = t('auth.creating');
        try {
          const { user, releaseSeen } = await api.signup({
            username: username.value.trim(),
            email: email.value.trim(),
            password: password.value,
            displayName: displayName.value.trim(),
          });
          done(user, releaseSeen);
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
          btn.disabled = false;
          btn.textContent = t('auth.createAccount');
        }
      },
    },
      field(t('auth.username'), username, t('auth.usernameHint')),
      field(t('auth.email'), email),
      field(t('auth.password'), password, t('auth.passwordHint')),
      field(t('auth.displayName'), displayName, t('auth.displayHint')),
      errorBox,
      btn,
    );

    card.append(form,
      el('div', { class: 'auth-switch' }, t('auth.already'), ' ', el('button', { type: 'button', onClick: () => go('login') }, t('auth.login'))));
    setTimeout(() => username.focus(), 0);
  }

  function forgotForm() {
    const email = el('input', { type: 'email', autocomplete: 'email', placeholder: 'you@example.com' });
    const errorBox = el('div');
    const infoBox = el('div');
    const btn = el('button', { class: 'btn btn-primary btn-block', type: 'submit' }, t('auth.sendReset'));

    const form = el('form', {
      onSubmit: async (event) => {
        event.preventDefault();
        errorBox.replaceChildren();
        infoBox.replaceChildren();
        btn.disabled = true;
        try {
          const result = await api.forgot({ email: email.value.trim() });
          if (result.token) {
            resetToken = result.token;
            infoBox.replaceChildren(
              el('p', { class: 'muted', style: { marginBottom: '.5rem' }, text: t('auth.resetNoMail') }),
              el('div', { class: 'callout', text: `#/reset?token=${result.token}` }),
              el('button', { class: 'btn btn-primary btn-block mt', type: 'button', onClick: () => go('reset') }, t('auth.setNewPassword')),
            );
          } else {
            infoBox.replaceChildren(el('p', { class: 'muted', text: t('auth.resetSent') }));
          }
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
        } finally {
          btn.disabled = false;
        }
      },
    },
      el('p', { class: 'muted', style: { marginBottom: '1rem' }, text: t('auth.resetBlurb') }),
      field(t('auth.email'), email),
      errorBox,
      infoBox,
      btn,
    );

    card.append(form,
      el('div', { class: 'auth-switch' }, el('button', { type: 'button', onClick: () => go('login') }, t('auth.backToLogin'))));
    setTimeout(() => email.focus(), 0);
  }

  function resetForm() {
    const password = el('input', { type: 'password', autocomplete: 'new-password', placeholder: t('auth.passwordHint') });
    const confirm = el('input', { type: 'password', autocomplete: 'new-password', placeholder: t('auth.repeatPassword') });
    const errorBox = el('div');
    const btn = el('button', { class: 'btn btn-primary btn-block', type: 'submit' }, t('auth.updatePassword'));

    const form = el('form', {
      onSubmit: async (event) => {
        event.preventDefault();
        errorBox.replaceChildren();
        if (password.value !== confirm.value) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: t('auth.mismatch') }));
          return;
        }
        btn.disabled = true;
        try {
          const { user, releaseSeen } = await api.reset({ token: resetToken, password: password.value });
          done(user, releaseSeen);
        } catch (error) {
          errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
          btn.disabled = false;
        }
      },
    },
      el('p', { class: 'muted', style: { marginBottom: '1rem' }, text: t('auth.resetBlurb2') }),
      field(t('auth.newPassword'), password),
      field(t('auth.confirmPassword'), confirm),
      errorBox,
      btn,
    );

    card.append(form,
      el('div', { class: 'auth-switch' }, el('button', { type: 'button', onClick: () => go('login') }, t('auth.backToLogin'))));
    setTimeout(() => password.focus(), 0);
  }

  paint();
}