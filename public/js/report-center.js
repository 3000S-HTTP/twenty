/**
 * Report Center: let people flag content that breaks the rules, track what they
 * sent, and let the creator review the queue.
 *
 * Filing a report only records it. Nothing here deletes, hides or edits the
 * reported content — a decision is always made separately by a person.
 */

import { el, icon, toast, spinner, clear, openModal, timeAgo, confirmDialog } from './ui.js';
import { api } from './api.js';
import { t, formatNumber } from './i18n.js';
import { actionLabel } from './moderation-ui.js';

const REASONS = [
  'spam', 'harassment', 'hate', 'violence', 'sexual', 'selfharm', 'misinformation', 'other',
];

const STATUS_KEYS = {
  open: 'report.status.open',
  reviewing: 'report.status.reviewing',
  resolved: 'report.status.resolved',
  dismissed: 'report.status.dismissed',
};

const MODERATION_ACTION_KEYS = {
  under_review: 'moderation.action.under_review',
  warn: 'moderation.action.warn',
  remove_post: 'moderation.action.remove_post',
  restrict: 'moderation.action.restrict',
  suspend: 'moderation.action.suspend',
  delete_account: 'moderation.action.delete_account',
  dismiss: 'moderation.action.dismiss',
};

const OWNER_ACTIONS = ['warn', 'remove_post', 'restrict', 'suspend', 'delete_account'];

function head(titleKey, iconName = 'flag') {
  return el('div', { class: 'modal-head' }, el('h2', null, icon(iconName, 'sm'), ' ', t(titleKey)));
}

/* ------------------------------------------------------------------ */
/* Filing a report                                                     */
/* ------------------------------------------------------------------ */

/**
 * Open the report dialog for a target. Resolves once the dialog is dismissed.
 * @param {{targetType: 'post'|'comment'|'message'|'user'|'window', targetId: number|string, label?: string}} target
 */
export function openReportDialog({ targetType, targetId, label = '' } = {}) {
  openModal((box, close) => {
    box.appendChild(head('report.title'));
    box.appendChild(el('p', { class: 'hint', text: t(`report.about.${targetType}`) }));
    if (label) {
      box.appendChild(el('p', { class: 'report-target', text: label }));
    }

    const selectId = 'report-reason';
    const select = el('select', { id: selectId, name: 'reason' });
    for (const reason of REASONS) {
      select.appendChild(el('option', { value: reason, text: t(`report.reason.${reason}`) }));
    }
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: selectId, text: t('report.pickReason') }),
      select,
    ));

    const noteId = 'report-note';
    const note = el('textarea', {
      id: noteId, name: 'note', maxlength: '500', dir: 'auto',
      placeholder: t('report.notePlaceholder'),
    });
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: noteId, text: t('report.note') }),
      note,
    ));

    const evidenceId = 'report-evidence';
    const evidence = el('textarea', {
      id: evidenceId, name: 'evidence', maxlength: '1500', dir: 'auto',
      placeholder: t('report.evidencePlaceholder'),
    });
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: evidenceId, text: t('report.evidence') }),
      evidence,
    ));

    box.appendChild(el('p', { class: 'hint', text: t('report.privacy') }));

    const submit = el('button', { class: 'btn btn-primary', type: 'button' }, icon('flag', 'sm'), t('report.submit'));
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
      submit,
    ));

    submit.addEventListener('click', async () => {
      submit.disabled = true;
      try {
        const result = await api.createReport({
          targetType,
          targetId,
          reason: select.value,
          note: note.value.trim(),
          evidence: evidence.value.trim(),
        });
        close();
        toast(t(result.duplicate ? 'report.duplicate' : 'report.sent'), result.duplicate ? '' : 'success');
      } catch (error) {
        submit.disabled = false;
        toast(error.message, 'error');
      }
    });
  });
}

/* ------------------------------------------------------------------ */
/* The reporter's own reports                                          */
/* ------------------------------------------------------------------ */

function statusChip(status) {
  return el('span', { class: `report-status state-${status}`, text: t(STATUS_KEYS[status] || status) });
}

function reportRow(report) {
  const row = el('li', { class: 'report-row' },
    el('span', { class: 'report-ico' }, icon(report.targetType === 'user' ? 'user' : report.targetType === 'message' ? 'chat' : report.targetType === 'comment' ? 'reply' : report.targetType === 'window' ? 'window' : 'image', 'sm')),
    el('span', { class: 'report-copy' },
      el('span', { class: 'report-kind' },
        el('span', { class: 'report-badge', text: t(`report.target.${report.targetType}`) }),
        statusChip(report.status),
        el('span', { class: 'hint', text: timeAgo(report.createdAt) }),
      ),
      el('span', { class: 'report-label', text: report.available ? (report.target?.label || '') : t('report.gone') }),
      el('span', { class: 'hint', text: t(`report.reason.${report.reason}`) }),
      report.resolution ? el('span', { class: 'report-resolution', text: t('report.resolutionNote', { note: report.resolution }) }) : null,
    ),
  );
  return row;
}

export function openMyReports() {
  openModal((box, close) => {
    box.appendChild(head('report.myReports', 'flag'));
    box.appendChild(el('p', { class: 'hint', text: t('report.myReportsHint') }));
    const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
    const body = el('div', { class: 'report-body' });
    box.appendChild(status);
    box.appendChild(body);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn', type: 'button', onClick: close }, t('action.close')),
    ));

    body.appendChild(spinner());
    api.myReports().then((data) => {
      clear(body);
      const reports = Array.isArray(data.reports) ? data.reports : [];
      if (!reports.length) {
        body.appendChild(el('p', { class: 'muted', text: t('report.empty') }));
        return;
      }
      if (Number(data.open) > 0) status.textContent = t('report.openCount', { count: formatNumber(data.open) });
      const list = el('ul', { class: 'report-list' });
      for (const report of reports) list.appendChild(reportRow(report));
      body.appendChild(list);
    }).catch((error) => {
      clear(body);
      body.appendChild(el('div', { class: 'form-error', text: error.message }));
    });
  });
}

/* ------------------------------------------------------------------ */
/* Creator review queue                                                */
/* ------------------------------------------------------------------ */

const FILTERS = ['', 'open', 'reviewing', 'resolved', 'dismissed'];

/** Modal with the full moderation form for one report. */
export function openModerationDialog(report, onChange) {
  openModal((box, close) => {
    box.appendChild(head('moderation.title', 'shield'));
    box.appendChild(el('p', { class: 'hint', text: t('moderation.hint') }));

    const owner = report.owner || null;
    const ownerIsCreator = !!owner?.isCreator;
    box.appendChild(el('div', { class: 'report-target moderation-target' },
      el('strong', { text: report.available ? (report.target?.label || t(`report.target.${report.targetType}`)) : t('reports.targetRemoved') }),
      el('span', { class: 'hint', text: `${t(`report.target.${report.targetType}`)} · ${t(`report.reason.${report.reason}`)}` }),
      owner
        ? el('span', {
          class: 'hint',
          text: ownerIsCreator
            ? t('reports.ownerCreator')
            : t('reports.owner', { user: owner.username }),
        })
        : null,
      report.note ? el('span', { class: 'report-note', text: report.note }) : null,
      report.evidence
        ? el('div', { class: 'report-evidence' },
          el('span', { class: 'report-evidence-label', text: t('reports.evidence') }),
          el('p', { text: report.evidence }),
        )
        : null,
    ));

    const actionId = 'moderation-action';
    const actionSelect = el('select', { id: actionId, name: 'action' });
    const actionOrder = ['under_review', 'warn', 'remove_post', 'restrict', 'suspend', 'delete_account', 'dismiss'];
    for (const action of actionOrder) {
      if (action === 'remove_post' && report.targetType !== 'post' && report.targetType !== 'window') continue;
      const labelKey = action === 'remove_post' && report.targetType === 'window'
        ? 'moderation.action.remove_window' : MODERATION_ACTION_KEYS[action];
      const option = el('option', { value: action, text: t(labelKey) });
      if (OWNER_ACTIONS.includes(action) && ownerIsCreator) option.disabled = true;
      actionSelect.appendChild(option);
    }
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: actionId, text: t('moderation.chooseAction') }),
      actionSelect,
    ));

    const reasonId = 'moderation-reason';
    const reason = el('input', {
      id: reasonId, name: 'reason', type: 'text', maxlength: '200', dir: 'auto',
      placeholder: t('moderation.reasonPlaceholder', { reason: t(`report.reason.${report.reason}`) }),
    });
    const reasonField = el('div', { class: 'field' },
      el('label', { for: reasonId, text: t('moderation.reason') }),
      reason,
    );
    box.appendChild(reasonField);

    const durationId = 'moderation-duration';
    const duration = el('select', { id: durationId, name: 'durationHours' });
    for (const [value, key] of [
      ['permanent', 'moderation.duration.indefinite'],
      ['1', 'moderation.duration.1'],
      ['24', 'moderation.duration.24'],
      ['168', 'moderation.duration.168'],
      ['720', 'moderation.duration.720'],
      ['8760', 'moderation.duration.8760'],
    ]) duration.appendChild(el('option', { value, text: t(key) }));
    const durationField = el('div', { class: 'field' },
      el('label', { for: durationId, text: t('moderation.duration') }),
      duration,
    );
    box.appendChild(durationField);

    const confirmId = 'moderation-confirm';
    const confirmInput = el('input', {
      id: confirmId, name: 'confirmUsername', type: 'text', maxlength: '40', dir: 'auto',
      autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
      placeholder: owner ? owner.username : '',
    });
    const confirmField = el('div', { class: 'field' },
      el('label', { for: confirmId, text: t('moderation.confirmLabel', { user: owner?.username || '' }) }),
      confirmInput,
    );
    box.appendChild(confirmField);

    const noteId = 'moderation-note';
    const note = el('textarea', {
      id: noteId, name: 'note', maxlength: '1000', dir: 'auto',
      placeholder: t('moderation.notePlaceholder'),
    });
    box.appendChild(el('div', { class: 'field' },
      el('label', { for: noteId, text: t('moderation.note') }),
      note,
    ));

    const errorLine = el('p', { class: 'form-error', role: 'alert', hidden: true });
    const submit = el('button', { class: 'btn btn-primary', type: 'button' }, t('moderation.submit'));
    box.appendChild(errorLine);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: close }, t('action.cancel')),
      submit,
    ));

    const sync = () => {
      const action = actionSelect.value;
      const needsReason = ['warn', 'remove_post', 'restrict', 'suspend', 'delete_account'].includes(action);
      const needsDuration = action === 'restrict' || action === 'suspend';
      const needsConfirm = action === 'delete_account';
      reasonField.hidden = !needsReason;
      durationField.hidden = !needsDuration;
      confirmField.hidden = !needsConfirm;
      if (needsConfirm) {
        const typed = confirmInput.value.trim().toLowerCase();
        const matches = !!owner && typed === owner.username.toLowerCase();
        submit.disabled = !matches;
        errorLine.hidden = matches || !typed;
        errorLine.textContent = (!matches && typed) ? t('moderation.confirmMismatch', { user: owner.username }) : '';
      } else {
        submit.disabled = false;
        errorLine.hidden = true;
      }
    };
    actionSelect.addEventListener('change', sync);
    confirmInput.addEventListener('input', sync);
    sync();

    submit.addEventListener('click', async () => {
      const action = actionSelect.value;
      const payload = {
        action,
        reason: reason.value.trim(),
        note: note.value.trim(),
      };
      if (action === 'restrict' || action === 'suspend') payload.durationHours = duration.value;
      if (action === 'delete_account') {
        const typed = confirmInput.value.trim();
        if (!owner || typed.toLowerCase() !== owner.username.toLowerCase()) {
          errorLine.hidden = false;
          errorLine.textContent = t('moderation.confirmMismatch', { user: owner?.username || '' });
          return;
        }
        const confirmed = await confirmDialog({
          title: t('moderation.confirmDeleteTitle'),
          message: t('moderation.confirmDeleteMessage', { user: owner.username }),
          confirmLabel: t('moderation.action.delete_account'),
          cancelLabel: t('action.cancel'),
          danger: true,
        });
        if (!confirmed) return;
        payload.confirmUsername = typed;
      }
      submit.disabled = true;
      try {
        await api.moderateReport(report.id, payload);
        close();
        toast(t('moderation.done'), 'success');
        onChange?.();
      } catch (error) {
        submit.disabled = false;
        errorLine.hidden = false;
        errorLine.textContent = error.message;
        toast(error.message, 'error');
      }
    });
  });
}

function queueRow(report, onChange) {
  const owner = report.owner || null;
  const row = el('li', { class: 'report-row report-queue-row' },
    el('span', { class: 'report-copy' },
      el('span', { class: 'report-kind' },
        el('span', { class: 'report-badge', text: t(`report.target.${report.targetType}`) }),
        statusChip(report.status),
        report.reporter ? el('span', { class: 'hint', text: t('report.by', { user: report.reporter }) }) : null,
        el('span', { class: 'hint', text: timeAgo(report.createdAt) }),
      ),
      el('span', { class: 'report-label', text: report.available ? (report.target?.label || '') : t('reports.targetRemoved') }),
      el('span', { class: 'hint', text: t(`report.reason.${report.reason}`) }),
      report.note ? el('span', { class: 'report-note', text: report.note }) : null,
      report.evidence
        ? el('div', { class: 'report-evidence' },
          el('span', { class: 'report-evidence-label', text: t('reports.evidence') }),
          el('p', { text: report.evidence }),
        )
        : null,
      owner
        ? el('span', {
          class: 'hint',
          text: owner.isCreator ? t('reports.ownerCreator') : t('reports.owner', { user: owner.username }),
        })
        : null,
      report.resolution ? el('span', { class: 'report-resolution', text: t('report.resolutionNote', { note: report.resolution }) }) : null,
      report.actions && report.actions.length
        ? el('details', { class: 'report-history' },
          el('summary', { text: t('reports.history') }),
          el('ul', { class: 'report-history-list' },
            ...report.actions.map((action) => el('li', null,
              el('strong', { text: actionLabel(action.action, report.targetType) }),
              action.note ? el('span', { class: 'hint', text: ` — ${action.note}` }) : null,
              el('span', { class: 'hint', text: ` · ${timeAgo(action.createdAt)}` }),
            )),
          ),
        )
        : null,
    ),
  );

  const moderate = el('button', { class: 'btn sm btn-primary', type: 'button' },
    icon('shield', 'sm'), t('reports.moderate'));
  moderate.addEventListener('click', () => openModerationDialog(report, onChange));

  const startReview = el('button', { class: 'btn sm', type: 'button' }, t('reports.markReviewing'));
  startReview.disabled = report.status === 'reviewing' || report.status === 'resolved' || report.status === 'dismissed';
  startReview.addEventListener('click', async () => {
    startReview.disabled = true;
    try {
      await api.moderateReport(report.id, { action: 'under_review' });
      toast(t('reports.updated'), 'success');
      onChange();
    } catch (error) {
      startReview.disabled = false;
      toast(error.message, 'error');
    }
  });

  const actions = el('div', { class: 'report-decision' },
    el('span', { class: 'report-decision-actions' },
      report.available
        ? el('a', { class: 'btn sm btn-ghost', href: `#${report.target.href}`, onClick: () => onChange(true) }, icon('eye', 'sm'), t('report.open'))
        : null,
      startReview,
      moderate,
    ),
  );
  row.appendChild(actions);
  return row;
}

/**
 * Inline report queue panel used by both the modal and the creator dashboard.
 * @param {HTMLElement} container
 */
export function reportQueuePanel(container) {
  clear(container);
  container.appendChild(el('p', { class: 'hint', text: t('reports.hint') }));

  let activeFilter = '';
  const filterRow = el('div', { class: 'report-filters', role: 'tablist' });
  const countLine = el('span', { class: 'hint', 'aria-live': 'polite' });
  const body = el('div', { class: 'report-body' });
  container.append(filterRow, countLine, body);

  async function load(navigated = false) {
    if (navigated) return;
    clear(body);
    body.appendChild(spinner());
    try {
      const data = await api.reports(activeFilter || undefined);
      if (!container.isConnected) return;
      clear(body);
      const list = Array.isArray(data.reports) ? data.reports : [];
      const map = data.counts || {};
      const total = Object.values(map).reduce((sum, n) => sum + (Number(n) || 0), 0);
      countLine.textContent = t('reports.countLine', {
        open: formatNumber(Number(map.open || 0) + Number(map.reviewing || 0)),
        total: formatNumber(total),
      });
      if (!list.length) {
        body.appendChild(el('p', { class: 'muted', text: t('reports.empty') }));
        return;
      }
      const ul = el('ul', { class: 'report-list' });
      for (const report of list) ul.appendChild(queueRow(report, (navigated) => load(navigated)));
      body.appendChild(ul);
    } catch (error) {
      if (!container.isConnected) return;
      clear(body);
      body.appendChild(el('div', { class: 'form-error', text: error.message }));
    }
  }

  for (const value of FILTERS) {
    const button = el('button', {
      class: `choice-option${value === activeFilter ? ' active' : ''}`, type: 'button',
      'aria-pressed': String(value === activeFilter),
    }, el('span', { text: value ? t(`report.status.${value}`) : t('reports.filterAll') }));
    button.addEventListener('click', () => {
      activeFilter = value;
      for (const other of filterRow.children) {
        const on = other === button;
        other.classList.toggle('active', on);
        other.setAttribute('aria-pressed', String(on));
      }
      load();
    });
    filterRow.appendChild(button);
  }

  load();
  return { reload: () => load() };
}

export function openReportQueue() {
  openModal((box, close) => {
    box.appendChild(head('reports.title', 'shield'));
    const panel = el('div', { class: 'report-queue-panel' });
    box.appendChild(panel);
    reportQueuePanel(panel);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn', type: 'button', onClick: close }, t('action.close')),
    ));
  });
}
