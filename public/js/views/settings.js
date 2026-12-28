import { el, icon, clear, avatar, creatorBadge, flowerBadge, toast, spinner, confirmDialog, fullDate, timeAgo } from '../ui.js';
import { state, emit, setUser, navigate } from '../store.js';
import { t, getLang, setLang, formatNumber } from '../i18n.js';
import { api } from '../api.js';
import { THEMES, getTheme, setTheme } from '../theme.js';
import { doomModeControl } from '../doom.js';
import { DENSITIES, getDensity, setDensity } from '../density.js';
import { REACTIONS, getReaction, setReaction } from '../reactions.js';
import { SOUNDS, getSoundPrefs, setSoundsEnabled, setSoundEnabled, setVolume, previewSound, playSound } from '../sounds.js';
import { NOTIFICATION_CATEGORIES, getNotificationCategories, saveNotificationCategories } from '../notif-prefs.js';
import { pushStatus, enablePush, disablePush, sendTestPush, loadPushPreferences, savePushPreferences } from '../push.js';
import { openEditProfile } from '../components.js';
import { openVersionHistory } from '../release-history.js';
import { APP_VERSION, openWhatsNew } from '../whats-new.js';
import { openMediaHealth, openStorageBreakdown } from '../media-tools.js';
import { openMyReports, openReportQueue } from '../report-center.js';
import { openNetworkDiagnostics, openAppHealth } from '../diagnostics.js';
import { renderMyModeration } from '../moderation-ui.js';

function recoveryCodeControl() {
  const password = el('input', { type: 'password', autocomplete: 'current-password', 'aria-label': t('auth.password'), placeholder: t('auth.password') });
  const output = el('div', { role: 'status' });
  const button = el('button', { class: 'btn sm', type: 'button' }, t('settings.newRecoveryCode'));
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const { recoveryCode } = await api.createRecoveryCode({ currentPassword: password.value });
      password.value = '';
      password.disabled = true;
      const saved = el('button', { type: 'button', class: 'btn sm mt', onClick: () => {
        output.replaceChildren();
        password.disabled = button.disabled = false;
        password.focus();
      } }, t('auth.codeSaved'));
      output.replaceChildren(
        el('p', { class: 'hint', text: t('auth.saveCode') }),
        el('div', { class: 'callout', dir: 'ltr', style: { userSelect: 'all' }, text: recoveryCode }), saved,
      );
      saved.focus();
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
    }
  });
  return el('div', { class: 'field' },
    el('p', { class: 'hint', text: t('settings.recoveryHint') }),
    password,
    el('div', { class: 'settings-row' }, button),
    output,
  );
}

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

  /** The Comfortable / Compact segmented control. Purely a device preference. */
  function densityRow() {
    const row = el('div', { class: 'choice-row', role: 'group', 'aria-label': t('settings.density') });
    for (const option of DENSITIES) {
      const active = getDensity() === option.id;
      const button = el('button', {
        class: `choice-option${active ? ' active' : ''}`,
        type: 'button',
        'aria-pressed': String(active),
      },
        icon(option.id === 'compact' ? 'list' : 'images', 'sm'),
        el('span', { text: t(option.labelKey) }),
        active ? icon('check', 'sm') : null,
      );
      button.addEventListener('click', () => {
        if (getDensity() === option.id) return;
        setDensity(option.id);
        paint();
      });
      row.appendChild(button);
    }
    return row;
  }

  function paint() {
    clear(body);

    /* ---- appearance ---- */
    const themeGrid = el('div', { class: 'theme-grid' });
    for (const theme of THEMES) {
      const active = getTheme() === theme.id;
      const glyph = theme.id === 'doom' ? 'shield' : theme.id === 'iron' ? 'sparkle'
        : theme.id === 'pride-white' ? 'sun'
          : theme.id === 'pride-black' ? 'moon'
            : theme.id === 'bluecut' ? 'theme'
              : theme.id === 'christmas' || theme.id === 'persian' ? 'ornament'
                : null;
      const p = theme.preview;
      /* A real miniature post card painted from the theme's own palette. The
         inline custom properties keep every preview independent of the theme
         that happens to be active while Settings is open. */
      const preview = el('span', {
        class: 'theme-preview',
        'aria-hidden': 'true',
        style: {
          '--pv-bg': p.bg,
          '--pv-card': p.card,
          '--pv-ink': p.ink,
          '--pv-muted': p.muted,
          '--pv-line': p.line,
          '--pv-accent': p.accent,
          '--pv-accent-2': p.accent2,
          '--pv-accent-ink': p.accentInk,
          '--pv-font': p.font,
        },
      },
        el('span', { class: 'pv-bar' },
          el('span', { class: 'pv-mark' }),
          el('span', { class: 'pv-word', text: '.twenty' }),
          el('span', { class: 'pv-dots' }, el('span'), el('span'), el('span')),
        ),
        el('span', { class: 'pv-card' },
          el('span', { class: 'pv-avatar' }),
          el('span', { class: 'pv-copy' },
            el('span', { class: 'pv-title', text: 'Aa' }),
            el('span', { class: 'pv-line' }),
            el('span', { class: 'pv-line short' }),
          ),
        ),
        el('span', { class: 'pv-actions' },
          el('span', { class: 'pv-pill' }),
          el('span', { class: 'pv-pill short' }),
        ),
      );
      const button = el('button', {
        class: `theme-option${active ? ' active' : ''}`,
        type: 'button',
        'data-theme-id': theme.id,
        'aria-pressed': String(active),
      },
        preview,
        el('span', { class: 'theme-label' },
          glyph ? icon(glyph, 'sm') : null,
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
      getTheme() === 'doom' ? el('div', { class: 'doom-mode-setting' },
        doomModeControl(), el('p', { class: 'hint', text: t('settings.doomModeHint') })) : null,
      el('p', { class: 'hint', text: t('settings.themeHint') }),
      getTheme() === 'christmas'
        ? el('p', { class: 'hint christmas-hint' }, icon('snowflake', 'sm'), t('settings.christmasHint'))
        : null,
      getTheme() === 'iron'
        ? el('p', { class: 'hint iron-hint' }, icon('sparkle', 'sm'), t('settings.ironHint'))
        : null,
      getTheme() === 'persian'
        ? el('p', { class: 'hint persian-hint' }, icon('ornament', 'sm'), t('settings.persianHint'))
        : null,
      getTheme() === 'bluecut'
        ? el('p', { class: 'hint bluecut-hint' }, icon('theme', 'sm'), t('settings.bluecutHint'))
        : null,
      getTheme() === 'pride-white'
        ? el('p', { class: 'hint pride-hint' }, icon('sun', 'sm'), t('settings.prideWhiteHint'))
        : null,
      getTheme() === 'pride-black'
        ? el('p', { class: 'hint pride-hint' }, icon('moon', 'sm'), t('settings.prideBlackHint'))
        : null,
      el('span', { class: 'settings-label density-label', text: t('settings.density') }),
      densityRow(),
      el('p', { class: 'hint', text: t('settings.densityHint') }),
      state.user?.isCreator ? (() => {
        const input = el('input', {
          type: 'checkbox', class: 'switch-input', id: 'settings-hide-creator-badge',
        });
        input.checked = !!state.user.hideCreatorBadge;
        input.addEventListener('change', async () => {
          const next = input.checked;
          input.disabled = true;
          try {
            const result = await api.setCreatorBadgeHidden(next);
            setUser(result.user ? { ...state.user, ...result.user } : { ...state.user, hideCreatorBadge: !!result.hideCreatorBadge });
            toast(t('settings.creatorBadgeSaved'), 'success');
            paint();
          } catch (error) {
            input.checked = !next;
            input.disabled = false;
            toast(error.message, 'error');
          }
        });
        return el('div', { class: 'creator-badge-setting' },
          el('label', { class: 'switch-row', for: 'settings-hide-creator-badge' },
            el('span', { class: 'switch-copy' },
              el('span', { class: 'switch-title' }, creatorBadge(state.user), el('span', { text: t('settings.hideCreatorBadge') })),
              el('span', { class: 'hint', text: t('settings.hideCreatorBadgeHint') }),
            ),
            el('span', { class: 'switch' }, input, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
          ),
        );
      })() : null,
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

    /* ---- UI sounds ---- */
    {
      const soundPrefs = getSoundPrefs();
      const masterInput = el('input', { type: 'checkbox', class: 'switch-input', id: 'settings-sounds' });
      masterInput.checked = soundPrefs.enabled;
      masterInput.addEventListener('change', () => {
        setSoundsEnabled(masterInput.checked);
        if (masterInput.checked) previewSound('toggle');
        paint();
      });
      const masterRow = el('label', { class: 'switch-row', for: 'settings-sounds' },
        el('span', { class: 'switch-copy' },
          el('span', { class: 'switch-title', text: t('sounds.master') }),
          el('span', { class: 'hint', text: t('sounds.masterHint') }),
        ),
        el('span', { class: 'switch' }, masterInput, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
      );

      const volumeValue = el('span', { class: 'sound-volume-value', text: `${Math.round(soundPrefs.volume * 100)}%` });
      const volume = el('input', {
        type: 'range', class: 'sound-volume', id: 'settings-volume',
        min: '0', max: '100', step: '1', value: String(Math.round(soundPrefs.volume * 100)),
        'aria-label': t('sounds.volume'),
      });
      volume.addEventListener('input', () => {
        setVolume(Number(volume.value) / 100);
        volumeValue.textContent = `${Math.round(Number(volume.value))}%`;
      });
      volume.addEventListener('change', () => previewSound('toggle'));

      const soundList = el('div', { class: `sound-list${soundPrefs.enabled ? '' : ' disabled'}` });
      for (const sound of SOUNDS) {
        const on = soundPrefs.sounds[sound.id] !== false;
        const preview = el('button', {
          class: 'icon-btn plain sound-preview', type: 'button',
          'aria-label': t('sounds.preview', { name: t(sound.labelKey) }),
          title: t('sounds.preview', { name: t(sound.labelKey) }),
        }, icon('play', 'sm'));
        preview.addEventListener('click', () => previewSound(sound.id));

        const toggleInput = el('input', { type: 'checkbox', class: 'switch-input', id: `sound-${sound.id}` });
        toggleInput.checked = on;
        toggleInput.disabled = !soundPrefs.enabled;
        toggleInput.addEventListener('change', () => {
          setSoundEnabled(sound.id, toggleInput.checked);
          if (toggleInput.checked) previewSound(sound.id);
        });

        soundList.appendChild(el('div', { class: 'sound-row' },
          icon(sound.icon, 'sm'),
          el('span', { class: 'sound-name', text: t(sound.labelKey) }),
          preview,
          el('label', { class: 'switch', for: `sound-${sound.id}`, 'aria-label': t(sound.labelKey) },
            toggleInput, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
        ));
      }

      body.appendChild(card('volume', 'sounds.title', [
        masterRow,
        el('div', { class: 'sound-volume-row' },
          el('span', { class: 'settings-label', text: t('sounds.volume') }),
          volume, volumeValue,
        ),
        el('p', { class: 'hint', text: t('sounds.hint') }),
        soundList,
      ]));
    }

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
      button.addEventListener('click', async () => {
        if (getLang() === code) return;
        await setLang(code);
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
      linkPreviews: state.user.linkPreviews !== false,
      mentionNotifications: state.user.mentionNotifications !== false,
    };
    const settingsUserId = state.user?.id;
    let privacyQueue = Promise.resolve();
    const privacyToggle = (key, titleKey, hintKey) => {
      const input = el('input', { type: 'checkbox', class: 'switch-input', id: `settings-${key}` });
      input.checked = privacy[key];
      input.addEventListener('change', async () => {
        const next = input.checked;
        input.disabled = true;
        try {
          const save = privacyQueue.then(async () => {
            if (state.user?.id !== settingsUserId) return;
            const { user: updated } = await api.setPrivacy({ ...privacy, [key]: next });
            if (state.user?.id === updated.id) setUser(updated);
            privacy[key] = next;
          });
          privacyQueue = save.catch(() => {});
          await save;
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
    /* Presence privacy: two independent switches, persisted on the server.
       Turning one off only hides that signal; the other keeps working. */
    const presence = {
      showOnline: state.user.showOnline !== false,
      showLastActive: state.user.showLastActive !== false,
    };
    let presenceQueue = Promise.resolve();
    const presenceToggle = (key, titleKey, hintKey) => {
      const inputId = `settings-${key}`;
      const input = el('input', { type: 'checkbox', class: 'switch-input', id: inputId });
      input.checked = presence[key];
      input.addEventListener('change', async () => {
        const next = input.checked;
        input.disabled = true;
        try {
          const save = presenceQueue.then(async () => {
            if (state.user?.id !== settingsUserId) return;
            const { presence: updated } = await api.setPresence({ [key]: next });
            presence[key] = key === 'showOnline' ? updated.showOnline !== false : updated.showLastActive !== false;
            if (state.user?.id === settingsUserId) {
              setUser({
                ...state.user,
                showOnline: updated.showOnline,
                showLastActive: updated.showLastActive,
                lastActiveAt: updated.lastActiveAt,
              });
            }
          });
          presenceQueue = save.catch(() => {});
          await save;
          toast(t('settings.presenceSaved'), 'success');
        } catch (error) {
          input.checked = !next;
          toast(error.message, 'error');
        } finally {
          input.disabled = false;
        }
      });
      return el('label', { class: 'switch-row', for: inputId },
        el('span', { class: 'switch-copy' },
          el('span', { class: 'switch-title', text: t(titleKey) }),
          el('span', { class: 'hint', text: t(hintKey) }),
        ),
        el('span', { class: 'switch' }, input, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
      );
    };
    body.appendChild(card('lock', 'settings.privacy', [
      el('p', { class: 'hint', text: t('settings.privacyHint') }),
      el('div', { class: 'settings-row' },
        el('span', { class: 'settings-label', text: t('privacy.title') }),
        el('div', { class: 'spacer' }),
        el('button', { class: 'btn sm', type: 'button', onClick: () => navigate('/privacy') },
          icon('lock', 'sm'), t('privacy.open')),
      ),
      privacyToggle('readReceipts', 'settings.readReceipts', 'settings.readReceiptsHint'),
      privacyToggle('typingIndicators', 'settings.typingIndicators', 'settings.typingIndicatorsHint'),
      privacyToggle('linkPreviews', 'settings.linkPreviews', 'settings.linkPreviewsHint'),
      privacyToggle('mentionNotifications', 'settings.mentionNotifications', 'settings.mentionNotificationsHint'),
      el('hr', { class: 'settings-divider' }),
      el('p', { class: 'hint', text: t('settings.presenceHint') }),
      presenceToggle('showOnline', 'settings.showOnline', 'settings.showOnlineHint'),
      presenceToggle('showLastActive', 'settings.showLastActive', 'settings.showLastActiveHint'),
    ]));

    /* ---- login activity and sessions ---- */
    {
      const sessionsSlot = el('div', { class: 'sessions-list' });
      const refreshBtn = el('button', { class: 'btn sm btn-ghost', type: 'button' }, icon('activity', 'sm'), t('sessions.refresh'));
      const revokeOthersBtn = el('button', { class: 'btn sm sessions-revoke-all', type: 'button', disabled: true },
        icon('logout', 'sm'), t('sessions.logoutOthers'));
      let sessions = [];
      let loadingSessions = false;

      const loadSessions = async () => {
        if (loadingSessions) return;
        loadingSessions = true;
        clear(sessionsSlot);
        sessionsSlot.appendChild(el('div', { class: 'sessions-loading' }, spinner(), el('span', { text: t('app.loading') })));
        try {
          const data = await api.sessions();
          if (!body.isConnected) return;
          sessions = Array.isArray(data.sessions) ? data.sessions : [];
          paintSessions();
        } catch (error) {
          if (!body.isConnected) return;
          sessions = [];
          clear(sessionsSlot);
          sessionsSlot.appendChild(el('p', { class: 'form-error', text: error.message || t('sessions.loadError') }));
          revokeOthersBtn.disabled = true;
        } finally {
          loadingSessions = false;
        }
      };

      const revokeOne = async (session) => {
        const ok = await confirmDialog({
          title: t('sessions.revokeTitle'),
          message: t('sessions.revokeMessage', { device: session.deviceLabel }),
          confirmLabel: t('sessions.revoke'),
          cancelLabel: t('action.cancel'),
          danger: true,
        });
        if (!ok) return;
        try {
          await api.revokeSession(session.id);
          toast(t('sessions.revoked'), 'success');
          await loadSessions();
        } catch (error) {
          toast(error.message, 'error');
        }
      };

      const paintSessions = () => {
        clear(sessionsSlot);
        const others = sessions.filter((session) => !session.current);
        revokeOthersBtn.disabled = !others.some((session) => session.status !== 'expired');
        if (!sessions.length) {
          sessionsSlot.appendChild(el('p', { class: 'muted', text: t('sessions.empty') }));
          return;
        }
        for (const session of sessions) {
          const row = el('div', {
            class: `session-row${session.current ? ' is-current' : ''}${session.status === 'expired' ? ' is-expired' : ''}`,
          });
          const info = el('div', { class: 'session-info' },
            el('div', { class: 'session-title-row' },
              el('strong', { class: 'session-device', dir: 'auto', text: session.deviceLabel || t('sessions.unknownDevice') }),
              session.current
                ? el('span', { class: 'session-badge is-current', text: t('sessions.current') })
                : null,
              el('span', {
                class: `session-badge is-${session.status === 'expired' ? 'expired' : 'active'}`,
                text: t(session.status === 'expired' ? 'sessions.statusExpired' : 'sessions.statusActive'),
              }),
            ),
            el('div', { class: 'session-meta' },
              el('span', {}, icon('globe', 'sm'), ' ',
                session.location ? session.location : t('sessions.locationUnavailable')),
              el('span', {}, icon('activity', 'sm'), ' ',
                t('sessions.lastActiveValue', { time: timeAgo(session.lastActiveAt) }),
              ),
            ),
            el('div', { class: 'session-meta' },
              el('span', {}, icon('check', 'sm'), ' ',
                t('sessions.loginAt', { time: fullDate(session.createdAt) }),
              ),
              session.browser || session.os
                ? el('span', { dir: 'ltr', text: [session.browser, session.os].filter(Boolean).join(' · ') })
                : null,
            ),
          );
          row.appendChild(info);
          if (session.current) {
            row.appendChild(el('span', { class: 'session-current-note muted', text: t('sessions.currentNote') }));
          } else {
            const revokeBtn = el('button', {
              class: 'btn sm btn-ghost session-revoke-btn', type: 'button',
              'aria-label': t('sessions.revokeAria', { device: session.deviceLabel || t('sessions.unknownDevice') }),
            }, icon('logout', 'sm'), t('sessions.revoke'));
            revokeBtn.addEventListener('click', () => revokeOne(session));
            row.appendChild(revokeBtn);
          }
          sessionsSlot.appendChild(row);
        }
      };

      refreshBtn.addEventListener('click', loadSessions);
      revokeOthersBtn.addEventListener('click', async () => {
        const others = sessions.filter((session) => !session.current && session.status !== 'expired');
        if (!others.length) return;
        const ok = await confirmDialog({
          title: t('sessions.logoutOthersTitle'),
          message: t('sessions.logoutOthersMessage', { count: formatNumber(others.length) }),
          confirmLabel: t('sessions.logoutOthersConfirm'),
          cancelLabel: t('action.cancel'),
          danger: true,
        });
        if (!ok) return;
        try {
          const result = await api.revokeOtherSessions();
          toast(t('sessions.loggedOutOthers', { count: formatNumber(result.revokedCount || others.length) }), 'success');
          await loadSessions();
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      body.appendChild(card('activity', 'sessions.title', [
        el('p', { class: 'hint', text: t('sessions.hint') }),
        el('div', { class: 'sessions-toolbar' },
          refreshBtn,
          el('span', { class: 'spacer' }),
          revokeOthersBtn,
        ),
        sessionsSlot,
      ]));
      loadSessions();
    }

    /* ---- notification categories ---- */
    {
      const cats = getNotificationCategories();
      const rows = [];
      for (const category of NOTIFICATION_CATEGORIES) {
        const input = el('input', { type: 'checkbox', class: 'switch-input', id: `notifcat-${category.id}` });
        input.checked = cats[category.id] !== false;
        input.addEventListener('change', async () => {
          const next = input.checked;
          input.disabled = true;
          try {
            await saveNotificationCategories({ [category.id]: next });
            toast(t('notifcat.saved'), 'success');
          } catch (error) {
            input.checked = !next;
            toast(error.message, 'error');
          } finally {
            input.disabled = false;
          }
        });
        rows.push(el('label', { class: 'switch-row', for: `notifcat-${category.id}` },
          el('span', { class: 'switch-copy' },
            el('span', { class: 'switch-title' }, icon(category.icon, 'sm'), ' ', t(category.labelKey)),
            el('span', { class: 'hint', text: t(category.hintKey) }),
          ),
          el('span', { class: 'switch' }, input, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
        ));
      }
      body.appendChild(card('bell', 'notifcat.title', [
        el('p', { class: 'hint', text: t('notifcat.hint') }),
        ...rows,
        el('p', { class: 'hint', text: t('notifcat.historyNote') }),
      ]));
    }

    /* ---- push notifications ---- */
    {
      const PUSH_TYPE_ROWS = [
        { key: 'messages', icon: 'chat', labelKey: 'notify.typeMessages', hintKey: 'notify.typeMessagesHint' },
        { key: 'comments', icon: 'commentsOn', labelKey: 'notify.typeComments', hintKey: 'notify.typeCommentsHint' },
        { key: 'friends', icon: 'people', labelKey: 'notify.typeFriends', hintKey: 'notify.typeFriendsHint' },
        { key: 'windowOfDay', icon: 'sun', labelKey: 'notify.typeWindow', hintKey: 'notify.typeWindowHint' },
        { key: 'rollDeveloped', icon: 'images', labelKey: 'notify.typeRoll', hintKey: 'notify.typeRollHint' },
      ];
      const pushPrefs = {
        messages: true,
        comments: true,
        friends: true,
        windowOfDay: true,
        rollDeveloped: true,
        preview: false,
      };
      const prefInputs = new Map();
      let prefsEpoch = 0;

      const pushToggle = (key, iconName, titleKey, hintKey) => {
        const id = `push-${key}`;
        const input = el('input', { type: 'checkbox', class: 'switch-input', id });
        input.checked = !!pushPrefs[key];
        prefInputs.set(key, input);
        input.addEventListener('change', async () => {
          const next = input.checked;
          const epoch = ++prefsEpoch;
          input.disabled = true;
          try {
            const saved = await savePushPreferences({ [key]: next });
            if (epoch === prefsEpoch) {
              Object.assign(pushPrefs, saved);
              for (const [prefKey, prefInput] of prefInputs) prefInput.checked = !!pushPrefs[prefKey];
            } else {
              input.checked = next;
            }
            toast(t('notify.saved'), 'success');
          } catch (error) {
            input.checked = !next;
            toast(error.message, 'error');
          } finally {
            input.disabled = false;
          }
        });
        return el('label', { class: 'switch-row', for: id },
          el('span', { class: 'switch-copy' },
            el('span', { class: 'switch-title' }, icon(iconName, 'sm'), ' ', t(titleKey)),
            el('span', { class: 'hint', text: t(hintKey) }),
          ),
          el('span', { class: 'switch' }, input, el('span', { class: 'switch-track', 'aria-hidden': 'true' })),
        );
      };

      const loadPushPrefs = async () => {
        const epoch = ++prefsEpoch;
        try {
          const loaded = await loadPushPreferences();
          if (epoch !== prefsEpoch) return;
          Object.assign(pushPrefs, loaded);
          for (const [key, input] of prefInputs) {
            if (!input.disabled) input.checked = !!pushPrefs[key];
          }
        } catch {
          /* offline or older backend: keep the safe defaults (previews off) */
        }
      };

      const notifStatusLine = el('p', { class: 'notify-status', role: 'status', 'aria-live': 'polite', text: t('notify.checking') });
      const notifActions = el('div', { class: 'settings-row notify-actions' });
      const notifHint = el('p', { class: 'hint notify-hint' });
      const notifDevice = el('div', { class: 'notify-device' },
        el('span', { class: 'settings-label', text: t('notify.deviceTitle') }),
        notifStatusLine,
        notifActions,
        notifHint,
      );

      let pushSnapshot = null;

      function paintNotifDevice() {
        const s = pushSnapshot || { supported: false, configured: false };
        clear(notifActions);

        let statusKey = 'notify.statusOff';
        let cls = 'notify-status';
        if (!s.supported) { statusKey = 'notify.statusUnsupported'; cls += ' warn'; }
        else if (s.needsInstall) { statusKey = 'notify.statusNeedsInstall'; cls += ' warn'; }
        else if (!s.configured) { statusKey = 'notify.notConfigured'; cls += ' warn'; }
        else if (s.permission === 'denied') { statusKey = 'notify.statusBlocked'; cls += ' error'; }
        else if (s.permission === 'granted' && s.subscribed) { statusKey = 'notify.statusOn'; cls += ' ok'; }
        notifStatusLine.className = cls;
        notifStatusLine.textContent = t(statusKey);

        if (s.needsInstall) notifHint.textContent = t('notify.hintIosInstall');
        else if (!s.supported) notifHint.textContent = t('notify.hintUnsupported');
        else if (s.permission === 'denied') notifHint.textContent = t('notify.hintBlocked');
        else notifHint.textContent = t('notify.hint');

        if (!s.supported || s.needsInstall || !s.configured || s.permission === 'denied') return;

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

      const refreshNotifDevice = async () => {
        try {
          pushSnapshot = await pushStatus();
        } catch {
          pushSnapshot = { supported: false, configured: false };
        }
        paintNotifDevice();
      };

      body.appendChild(card('bell', 'notify.settingsTitle', [
        el('p', { class: 'hint', text: t('notify.settingsHint') }),
        notifDevice,
        el('span', { class: 'settings-label push-types-label', text: t('notify.typesTitle') }),
        el('p', { class: 'hint', text: t('notify.typesHint') }),
        ...PUSH_TYPE_ROWS.map((row) => pushToggle(row.key, row.icon, row.labelKey, row.hintKey)),
        pushToggle('preview', 'lock', 'notify.preview', 'notify.previewHint'),
      ]));
      refreshNotifDevice();
      loadPushPrefs();
    }

    /* ---- media and storage tools ---- */
    {
      const toolRow = (iconName, labelKey, hintKey, openKey, onClick) => el('div', { class: 'settings-row media-tool-row' },
        el('div', { class: 'media-tool-copy' },
          el('span', { class: 'settings-label', text: t(labelKey) }),
          el('span', { class: 'hint', text: t(hintKey) }),
        ),
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn sm', type: 'button', onClick }, icon(iconName, 'sm'), t(openKey)),
      );
      body.appendChild(card('images', 'settings.data', [
        el('p', { class: 'hint', text: t('settings.dataHint') }),
        toolRow('image', 'settings.mediaHealth', 'settings.mediaHealthHint', 'settings.mediaHealthOpen', openMediaHealth),
        toolRow('music', 'settings.storage', 'settings.storageHint', 'settings.storageOpen', openStorageBreakdown),
      ]));
    }

    /* ---- diagnostics, reports and creator tools ---- */
    {
      const toolRow = (iconName, labelKey, hintKey, openKey, onClick) => el('div', { class: 'settings-row media-tool-row' },
        el('div', { class: 'media-tool-copy' },
          el('span', { class: 'settings-label', text: t(labelKey) }),
          el('span', { class: 'hint', text: t(hintKey) }),
        ),
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn sm', type: 'button', onClick }, icon(iconName, 'sm'), t(openKey)),
      );
      const rows = [
        toolRow('activity', 'settings.diag', 'settings.diagHint', 'settings.diagOpen', openNetworkDiagnostics),
        toolRow('flag', 'settings.reports', 'settings.reportsHint', 'settings.reportsOpen', openMyReports),
      ];
      if (state.user?.isCreator) {
        rows.unshift(toolRow('shield', 'settings.creatorDashboard', 'settings.creatorDashboardHint', 'settings.creatorDashboardOpen', () => navigate('/creator')));
      }
      if (state.user?.canPinHome) {
        rows.push(toolRow('flag', 'settings.reportQueue', 'settings.reportQueueHint', 'settings.reportQueueOpen', openReportQueue));
        rows.push(toolRow('server', 'settings.appHealth', 'settings.appHealthHint', 'settings.appHealthOpen', openAppHealth));
      }
      body.appendChild(card('shield', 'settings.tools', [
        el('p', { class: 'hint', text: t('settings.toolsHint') }),
        ...rows,
      ]));
    }

    /* ---- warnings, restrictions and appeals ---- */
    {
      const moderationMount = el('div', { class: 'moderation-mount' });
      body.appendChild(card('shield', 'settings.moderation', [
        el('p', { class: 'hint', text: t('settings.moderationHint') }),
        moderationMount,
      ]));
      renderMyModeration(moderationMount);
    }

    /* ---- account ---- */
    const user = state.user;
    const identity = el('div', { class: 'settings-row' },
      avatar(user, 52),
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '.15rem', minWidth: '0' } },
        el('span', { class: 'who-line' },
          el('b', { text: user.displayName || user.username }),
          flowerBadge(user),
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
      ++usernameToken;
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
      recoveryCodeControl(),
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

    /* ---- download your data ---- */
    {
      const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite', text: t('export.hint') });
      const requestBtn = el('button', { class: 'btn', type: 'button' }, icon('download', 'sm'), t('export.request'));
      const downloadBtn = el('button', { class: 'btn btn-primary', type: 'button', hidden: true },
        icon('download', 'sm'), t('export.download'));
      let current = null;

      const paint = (job) => {
        current = job;
        downloadBtn.hidden = !job || job.status !== 'ready';
        if (!job) return;
        if (job.status === 'ready') {
          const when = new Date(job.expiresAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
          status.textContent = t('export.ready', { time: when });
          downloadBtn.disabled = false;
        } else if (job.status === 'expired') {
          status.textContent = t('export.expired');
          downloadBtn.hidden = true;
        } else if (job.status === 'failed') {
          status.textContent = t('export.failed');
          downloadBtn.hidden = true;
        } else {
          status.textContent = t('export.working');
          downloadBtn.hidden = true;
        }
      };

      requestBtn.addEventListener('click', async () => {
        requestBtn.disabled = true;
        downloadBtn.hidden = true;
        status.textContent = t('export.working');
        try {
          const { export: job } = await api.requestExport();
          paint(job);
          toast(t('export.readyToast'), 'success');
        } catch (error) {
          status.textContent = error.message;
        } finally {
          requestBtn.disabled = false;
        }
      });

      downloadBtn.addEventListener('click', async () => {
        if (!current) return;
        downloadBtn.disabled = true;
        try {
          const { blob, filename } = await api.exportDownload(current.id);
          const link = document.createElement('a');
          const url = URL.createObjectURL(blob);
          link.href = url;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          toast(t('export.downloaded'), 'success');
        } catch (error) {
          status.textContent = error.message;
        } finally {
          downloadBtn.disabled = false;
        }
      });

      body.appendChild(card('download', 'export.title', [
        status,
        el('p', { class: 'hint', text: t('export.privacy') }),
        el('div', { class: 'row' }, el('div', { class: 'spacer' }), requestBtn, downloadBtn),
      ]));
    }

    /* ---- temporarily deactivate (reversible, not deletion) ---- */
    if (!user.isCreator) {
      const password = el('input', { id: 'deactivate-password', type: 'password', autocomplete: 'current-password', placeholder: t('deactivate.password') });
      const deactivateBtn = el('button', { class: 'btn', type: 'button' }, icon('pause', 'sm'), t('deactivate.action'));
      deactivateBtn.addEventListener('click', async () => {
        if (!password.value) { toast(t('deactivate.needPassword'), 'error'); return; }
        const ok = await confirmDialog({
          title: t('deactivate.confirmTitle'),
          message: t('deactivate.confirmMessage'),
          confirmLabel: t('deactivate.action'),
          cancelLabel: t('action.cancel'),
          danger: true,
        });
        if (!ok) return;
        deactivateBtn.disabled = true;
        try {
          await api.deactivateAccount(password.value);
          toast(t('deactivate.done'), 'success');
          emit('logout');
        } catch (error) {
          toast(error.message, 'error');
          deactivateBtn.disabled = false;
          password.value = '';
        }
      });
      body.appendChild(card('pause', 'deactivate.title', [
        el('p', { class: 'hint', text: t('deactivate.hint') }),
        el('div', { class: 'field' },
          el('label', { for: 'deactivate-password', text: t('deactivate.password') }),
          password,
        ),
        el('div', { class: 'row' }, el('div', { class: 'spacer' }), deactivateBtn),
      ]));
    }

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
    const aboutBrand = el('div', { class: 'about-brand' },
      el('img', { class: 'about-brand-mark', src: 'icons/icon-192.png?v=49', alt: '', width: '44', height: '44', decoding: 'async' }),
      el('span', { class: 'about-brand-name', text: '.twenty' }),
    );
    body.appendChild(card('sparkle', 'settings.about', [
      aboutBrand,
      el('p', { text: t('settings.aboutText') }),
      el('p', { class: 'hint', text: t('settings.aboutHint') }),
      el('div', { class: 'settings-row about-actions' },
        el('span', { class: 'settings-label', text: t('settings.versionLabel', { version: APP_VERSION }) }),
        el('div', { class: 'spacer' }),
        el('button', {
          class: 'btn whats-new-btn',
          type: 'button',
          'aria-haspopup': 'dialog',
          onClick: () => openWhatsNew(APP_VERSION),
        }, icon('sparkle', 'sm'), t('settings.whatsNew')),
        el('button', {
          class: 'btn btn-primary version-history-btn',
          type: 'button',
          'aria-haspopup': 'dialog',
          onClick: openVersionHistory,
        }, icon('history', 'sm'), t('settings.versionHistory')),
      ),
      el('p', { class: 'hint about-hint', text: t('settings.versionHistoryHint', { version: APP_VERSION }) }),
      el('p', { class: 'muted about-copyright', text: `.twenty © ${new Date().getFullYear()}` }),
    ]));
  }

  paint();
}
