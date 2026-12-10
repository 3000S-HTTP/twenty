/**
 * Report Center: let people flag content that breaks the rules, track what they
 * sent, and let the creator review the queue.
 *
 * Filing a report only records it. Nothing here deletes, hides or edits the
 * reported content — a decision is always made separately by a person.
 */

import { el, icon, toast, spinner, clear, openModal, timeAgo } from './ui.js';
import { api } from './api.js';
import { t, formatNumber } from './i18n.js';

const REASONS = [
  'spam', 'harassment', 'hate', 'violence', 'sexual', 'selfharm', 'misinformation', 'other',
];

const STATUS_KEYS = {
  open: 'report.status.open',
  reviewing: 'report.status.reviewing',
  resolved: 'report.status.resolved',
  dismissed: 'report.status.dismissed',
};

function head(titleKey, iconName = 'flag') {
  return el('div', { class: 'modal-head' }, el('h2', null, icon(iconName, 'sm'), ' ', t(titleKey)));
}

/* ------------------------------------------------------------------ */
/* Filing a report                                                     */
/* ------------------------------------------------------------------ */

/**
 * Open the report dialog for a target. Resolves once the dialog is dismissed.
 * @param {{targetType: 'post'|'comment'|'message'|'user', targetId: number|string, label?: string}} target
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
    el('span', { class: 'report-ico' }, icon(report.targetType === 'user' ? 'user' : report.targetType === 'message' ? 'chat' : report.targetType === 'comment' ? 'reply' : 'image', 'sm')),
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

function queueRow(report, onChange) {
  const row = el('li', { class: 'report-row report-queue-row' },
    el('span', { class: 'report-copy' },
      el('span', { class: 'report-kind' },
        el('span', { class: 'report-badge', text: t(`report.target.${report.targetType}`) }),
        statusChip(report.status),
        report.reporter ? el('span', { class: 'hint', text: t('report.by', { user: report.reporter }) }) : null,
        el('span', { class: 'hint', text: timeAgo(report.createdAt) }),
      ),
      el('span', { class: 'report-label', text: report.available ? (report.target?.label || '') : t('report.gone') }),
      el('span', { class: 'hint', text: t(`report.reason.${report.reason}`) }),
      report.note ? el('span', { class: 'report-note', text: report.note }) : null,
      report.resolution ? el('span', { class: 'report-resolution', text: t('report.resolutionNote', { note: report.resolution }) }) : null,
    ),
  );

  const note = el('input', {
    type: 'text', class: 'report-decision-note', maxlength: '500',
    placeholder: t('reports.notePlaceholder'), 'aria-label': t('reports.note'),
  });

  const act = async (status) => {
    try {
      await api.updateReport(report.id, { status, resolution: note.value.trim() });
      toast(t('reports.updated'), 'success');
      onChange();
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const actions = el('div', { class: 'report-decision' },
    note,
    el('span', { class: 'report-decision-actions' },
      report.available
        ? el('a', { class: 'btn sm btn-ghost', href: `#${report.target.href}`, onClick: () => onChange(true) }, icon('eye', 'sm'), t('report.open'))
        : null,
      el('button', { class: 'btn sm', type: 'button', onClick: () => act('reviewing') }, t('reports.markReviewing')),
      el('button', { class: 'btn sm btn-primary', type: 'button', onClick: () => act('resolved') }, t('reports.markResolved')),
      el('button', { class: 'btn sm btn-ghost', type: 'button', onClick: () => act('dismissed') }, t('reports.markDismissed')),
    ),
  );
  row.appendChild(actions);
  return row;
}

export function openReportQueue() {
  openModal((box, close) => {
    box.appendChild(head('reports.title', 'shield'));
    box.appendChild(el('p', { class: 'hint', text: t('reports.hint') }));

    let activeFilter = '';
    const filterRow = el('div', { class: 'report-filters', role: 'tablist' });
    const countLine = el('span', { class: 'hint' });
    const body = el('div', { class: 'report-body' });
    box.appendChild(filterRow);
    box.appendChild(countLine);
    box.appendChild(body);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn', type: 'button', onClick: close }, t('action.close')),
    ));

    const counts = countLine;

    async function load() {
      clear(body);
      body.appendChild(spinner());
      try {
        const data = await api.reports(activeFilter || undefined);
        clear(body);
        const list = Array.isArray(data.reports) ? data.reports : [];
        const map = data.counts || {};
        const total = Object.values(map).reduce((sum, n) => sum + (Number(n) || 0), 0);
        counts.textContent = t('reports.countLine', {
          open: formatNumber(Number(map.open || 0) + Number(map.reviewing || 0)),
          total: formatNumber(total),
        });
        if (!list.length) {
          body.appendChild(el('p', { class: 'muted', text: t('reports.empty') }));
          return;
        }
        const ul = el('ul', { class: 'report-list' });
        for (const report of list) ul.appendChild(queueRow(report, (navigated) => { if (!navigated) load(); else close(); }));
        body.appendChild(ul);
      } catch (error) {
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

    box.appendChild(counts);
    load();
  });
}
