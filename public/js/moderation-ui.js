/**
 * Shared moderation UI for the signed-in account: its warnings, restrictions,
 * suspensions, permanent moderation history and appeals. Every reader and
 * writer here goes through the authenticated API; the server decides roles.
 */

import { el, icon, clear, openModal, toast, spinner, timeAgo, fullDate } from './ui.js';
import { api } from './api.js';
import { t } from './i18n.js';

export function actionLabel(action, targetType = '') {
  const key = action === 'remove_post' && targetType === 'window'
    ? 'moderation.action.remove_window' : `moderation.action.${action}`;
  const label = t(key);
  return label === key ? action : label;
}

export function appealStatusChip(status) {
  return el('span', {
    class: `moderation-status state-${status}`,
    text: t(`moderation.status.${status}`),
  });
}

export function openAppealDialog(entry, { onDone } = {}) {
  openModal((box, close) => {
    box.appendChild(el('div', { class: 'modal-head' },
      el('h2', null, icon('shield', 'sm'), ' ', t('moderation.appealTitle')),
    ));
    box.appendChild(el('p', { class: 'hint', text: t('moderation.appealHint') }));
    box.appendChild(el('div', { class: 'appeal-summary' },
      el('span', { class: 'moderation-action-label', text: actionLabel(entry.action, entry.targetType) }),
      entry.reason ? el('span', { class: 'hint', text: entry.reason }) : null,
      entry.createdAt ? el('span', { class: 'hint', text: timeAgo(entry.createdAt) }) : null,
    ));

    const messageId = 'appeal-message';
    const message = el('textarea', {
      id: messageId, class: 'appeal-input', maxlength: '1500', dir: 'auto',
      placeholder: t('moderation.appealPlaceholder'),
    });
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: messageId, text: t('moderation.appealMessage') }),
      message,
    ));
    box.appendChild(el('p', { class: 'hint', text: t('moderation.appealDailyHint') }));

    const submit = el('button', {
      class: 'btn btn-primary', type: 'button', disabled: true,
    }, icon('send', 'sm'), t('moderation.appealSubmit'));
    message.addEventListener('input', () => {
      submit.disabled = !message.value.trim();
    });
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
      submit,
    ));

    submit.addEventListener('click', async () => {
      const body = message.value.trim();
      if (!body) return;
      submit.disabled = true;
      try {
        await api.createAppeal({ moderationActionId: entry.id, message: body });
        close();
        toast(t('moderation.appealSent'), 'success');
        onDone?.();
      } catch (error) {
        submit.disabled = false;
        toast(error.message, 'error');
      }
    });
  });
}

function appealLine(entry) {
  const appeal = entry.appeal;
  if (!appeal) return null;
  const parts = [appealStatusChip(appeal.status)];
  if (appeal.decisionNote) {
    parts.push(el('span', { class: 'hint', text: t('moderation.appealDecisionNote', { note: appeal.decisionNote }) }));
  }
  return el('div', { class: 'moderation-appeal-line' }, ...parts);
}

function sectionHeading(iconName, key) {
  return el('h3', { class: 'moderation-subtitle' }, icon(iconName, 'sm'), ' ', t(key));
}

/**
 * Render the signed-in account's moderation state into `mount`.
 * @param {HTMLElement} mount
 * @param {{ onChanged?: () => void }} options
 */
export async function renderMyModeration(mount, { onChanged } = {}) {
  clear(mount);
  mount.appendChild(spinner());
  let data;
  try {
    data = await api.myModeration();
  } catch (error) {
    if (!mount.isConnected) return;
    clear(mount);
    mount.appendChild(el('p', { class: 'form-error', text: error.message }));
    return;
  }
  if (!mount.isConnected) return;
  clear(mount);

  const reload = () => { onChanged?.(); renderMyModeration(mount, { onChanged }); };

  if (data.suspended) {
    mount.appendChild(el('div', { class: 'moderation-banner danger', role: 'status' },
      icon('shield', 'sm'),
      el('div', null,
        el('strong', { text: t('moderation.suspendedTitle') }),
        el('p', { text: t('moderation.suspendedBody') }),
        data.suspension?.reason
          ? el('p', { class: 'moderation-reason', text: data.suspension.reason })
          : null,
        data.suspension?.expiresAt
          ? el('p', { class: 'hint', text: t('moderation.activeUntil', { date: fullDate(data.suspension.expiresAt) }) })
          : el('p', { class: 'hint', text: t('moderation.activeIndefinite') }),
      ),
    ));
  } else if (data.restricted) {
    mount.appendChild(el('div', { class: 'moderation-banner warn', role: 'status' },
      icon('lock', 'sm'),
      el('div', null,
        el('strong', { text: t('moderation.restrictedTitle') }),
        el('p', { text: t('moderation.restrictedBody') }),
        data.restriction?.reason
          ? el('p', { class: 'moderation-reason', text: data.restriction.reason })
          : null,
        data.restriction?.expiresAt
          ? el('p', { class: 'hint', text: t('moderation.activeUntil', { date: fullDate(data.restriction.expiresAt) }) })
          : el('p', { class: 'hint', text: t('moderation.activeIndefinite') }),
      ),
    ));
  }

  /* ---- warnings ---- */
  const warnings = Array.isArray(data.warnings) ? data.warnings : [];
  const warningsBlock = el('section', { class: 'moderation-block' },
    sectionHeading('flag', 'moderation.warnings'),
  );
  if (!warnings.length) {
    warningsBlock.appendChild(el('p', { class: 'muted', text: t('moderation.noWarnings') }));
  } else {
    const list = el('ul', { class: 'moderation-list' });
    for (const warning of warnings) {
      list.appendChild(el('li', { class: `moderation-item${warning.active ? '' : ' inactive'}` },
        el('div', { class: 'moderation-item-head' },
          el('span', { class: 'moderation-item-title', text: warning.reason || t('moderation.action.warn') }),
          el('span', {
            class: `moderation-status state-${warning.active ? 'active' : 'revoked'}`,
            text: t(warning.active ? 'moderation.warningActive' : 'moderation.warningRevoked'),
          }),
          el('span', { class: 'hint', text: timeAgo(warning.createdAt) }),
        ),
        warning.note ? el('p', { class: 'moderation-note', text: warning.note }) : null,
        warning.revokedAt
          ? el('p', { class: 'hint', text: t('moderation.warningRevokedAt', { date: fullDate(warning.revokedAt) }) })
          : null,
      ));
    }
    warningsBlock.appendChild(list);
  }
  mount.appendChild(warningsBlock);

  /* ---- restrictions / suspensions ---- */
  const restrictions = Array.isArray(data.restrictions) ? data.restrictions : [];
  const restrictionsBlock = el('section', { class: 'moderation-block' },
    sectionHeading('lock', 'moderation.restrictions'),
  );
  if (!restrictions.length) {
    restrictionsBlock.appendChild(el('p', { class: 'muted', text: t('moderation.noRestrictions') }));
  } else {
    const list = el('ul', { class: 'moderation-list' });
    for (const row of restrictions) {
      const kindLabel = row.kind === 'suspension' ? t('moderation.action.suspend') : t('moderation.action.restrict');
      let endText = '';
      if (row.liftedAt) endText = t('moderation.restrictionLifted', { date: fullDate(row.liftedAt) });
      else if (row.expiresAt) endText = t('moderation.expires', { date: fullDate(row.expiresAt) });
      else endText = t('moderation.indefinite');
      list.appendChild(el('li', { class: `moderation-item${row.active ? '' : ' inactive'}` },
        el('div', { class: 'moderation-item-head' },
          el('span', { class: 'moderation-item-title', text: kindLabel }),
          el('span', {
            class: `moderation-status state-${row.active ? 'active' : 'ended'}`,
            text: t(row.active ? 'moderation.restrictionActive' : 'moderation.restrictionEnded'),
          }),
          el('span', { class: 'hint', text: timeAgo(row.startsAt) }),
        ),
        row.reason ? el('p', { class: 'moderation-note', text: row.reason }) : null,
        row.note ? el('p', { class: 'hint', text: row.note }) : null,
        el('p', { class: 'hint', text: endText }),
      ));
    }
    restrictionsBlock.appendChild(list);
  }
  mount.appendChild(restrictionsBlock);

  /* ---- permanent moderation history with appeals ---- */
  const history = Array.isArray(data.history) ? data.history : [];
  const historyBlock = el('section', { class: 'moderation-block' },
    sectionHeading('history', 'moderation.historyTitle'),
  );
  if (!history.length) {
    historyBlock.appendChild(el('p', { class: 'muted', text: t('moderation.noHistory') }));
  } else {
    const list = el('ul', { class: 'moderation-list' });
    for (const entry of history) {
      const item = el('li', { class: 'moderation-item' },
        el('div', { class: 'moderation-item-head' },
          el('span', { class: 'moderation-action-label', text: actionLabel(entry.action, entry.targetType) }),
          el('span', { class: 'hint', text: timeAgo(entry.createdAt) }),
        ),
        entry.reason ? el('p', { class: 'moderation-note', text: entry.reason }) : null,
        entry.note && entry.note !== entry.reason
          ? el('p', { class: 'hint', text: t('moderation.resolutionNote', { note: entry.note }) })
          : null,
      );
      const appeal = appealLine(entry);
      if (appeal) item.appendChild(appeal);
      if (entry.appealable) {
        const appealButton = el('button', { class: 'btn sm', type: 'button' },
          icon('flag', 'sm'), t('moderation.appeal'));
        appealButton.addEventListener('click', () => openAppealDialog(entry, { onDone: reload }));
        item.appendChild(el('div', { class: 'moderation-actions' }, appealButton));
      }
      list.appendChild(item);
    }
    historyBlock.appendChild(list);
  }
  mount.appendChild(historyBlock);

  /* ---- appeals ---- */
  const appeals = Array.isArray(data.appeals) ? data.appeals : [];
  const appealsBlock = el('section', { class: 'moderation-block' },
    sectionHeading('send', 'moderation.appealsTitle'),
  );
  if (!appeals.length) {
    appealsBlock.appendChild(el('p', { class: 'muted', text: t('moderation.noAppeals') }));
  } else {
    const list = el('ul', { class: 'moderation-list' });
    for (const appeal of appeals) {
      list.appendChild(el('li', { class: 'moderation-item' },
        el('div', { class: 'moderation-item-head' },
          appealStatusChip(appeal.status),
          el('span', { class: 'hint', text: timeAgo(appeal.createdAt) }),
        ),
        el('p', { class: 'moderation-note', text: appeal.message || '' }),
        appeal.decisionNote
          ? el('p', { class: 'hint', text: t('moderation.appealDecisionNote', { note: appeal.decisionNote }) })
          : null,
      ));
    }
    appealsBlock.appendChild(list);
  }
  mount.appendChild(appealsBlock);
}
