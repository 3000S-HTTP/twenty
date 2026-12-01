import { el, icon, clear, avatar, creatorBadge } from '../ui.js';
import { state, emit } from '../store.js';
import { t, getLang, setLang } from '../i18n.js';
import { THEMES, getTheme, setTheme } from '../theme.js';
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
        'aria-pressed': String(active),
      },
        el('span', { class: 'theme-swatch', 'aria-hidden': 'true' },
          el('span', { class: 'sw bg', style: { background: theme.colors[0] } }),
          el('span', { class: 'sw accent', style: { background: theme.colors[1] } }),
          el('span', { class: 'sw ink', style: { background: theme.colors[2] } }),
        ),
        el('span', { class: 'theme-label' },
          theme.id === 'christmas' ? icon('ornament', 'sm') : null,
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
    body.appendChild(card('user', 'settings.account', [
      el('span', { class: 'settings-label', text: t('settings.signedInAs') }),
      identity,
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