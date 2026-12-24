/**
 * Diagnostics and creator-only app health.
 *
 * Everything here is read-only. The network check runs only in the browser and
 * reports what the browser itself observed; the app-health panel reads aggregate
 * counts from the server. Neither deletes, edits or exposes private content.
 */

import { el, icon, toast, spinner, clear, openModal } from './ui.js';
import { api } from './api.js';
import { t, formatNumber } from './i18n.js';
import { formatBytes } from './media.js';
import { realtime } from './realtime.js';

function head(titleKey, iconName) {
  return el('div', { class: 'modal-head' }, el('h2', null, icon(iconName, 'sm'), ' ', t(titleKey)));
}

function formatUptime(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

async function timedFetch(url) {
  const started = (globalThis.performance?.now?.() ?? Date.now());
  const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
  const elapsed = Math.round((globalThis.performance?.now?.() ?? Date.now()) - started);
  return { res, elapsed };
}

async function swActive() {
  try {
    if (!('serviceWorker' in navigator)) return false;
    if (navigator.serviceWorker.controller) return true;
    const regs = await navigator.serviceWorker.getRegistrations();
    return regs.some((reg) => reg.active);
  } catch {
    return false;
  }
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  try {
    const area = el('textarea', { style: { position: 'fixed', opacity: '0' } });
    area.value = text;
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Network diagnostics                                                 */
/* ------------------------------------------------------------------ */

const STATE_CLASS = { ok: 'ok', warn: 'warn', bad: 'bad', info: 'info' };

function diagRow(labelKey, value, state = 'info', detail = '') {
  return el('li', { class: `diag-row state-${STATE_CLASS[state] || 'info'}` },
    el('span', { class: 'diag-dot', 'aria-hidden': 'true' }),
    el('span', { class: 'diag-copy' },
      el('span', { class: 'diag-label', text: t(labelKey) }),
      detail ? el('span', { class: 'hint', text: detail }) : null,
    ),
    el('span', { class: 'diag-value', text: value }),
  );
}

export function openNetworkDiagnostics() {
  openModal((box, close) => {
    box.appendChild(head('diag.title', 'activity'));
    box.appendChild(el('p', { class: 'hint', text: t('diag.hint') }));
    const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
    const body = el('div', { class: 'diag-body' });
    const runBtn = el('button', { class: 'btn btn-primary sm', type: 'button' }, icon('rotate', 'sm'), t('diag.run'));
    const copyBtn = el('button', { class: 'btn sm btn-ghost', type: 'button', disabled: true }, icon('copy', 'sm'), t('diag.copy'));
    box.appendChild(el('div', { class: 'row between' }, status, el('div', { class: 'row' }, copyBtn, runBtn)));
    box.appendChild(body);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn', type: 'button', onClick: close }, t('action.close')),
    ));

    let lastText = '';

    async function run() {
      runBtn.disabled = true;
      status.textContent = t('diag.running');
      clear(body);
      body.appendChild(spinner());
      const rows = [];
      const lines = [`.twenty network diagnostics — ${new Date().toISOString()}`];

      const online = navigator.onLine;
      rows.push(diagRow('diag.online', t(online ? 'diag.yes' : 'diag.no'), online ? 'ok' : 'bad'));
      lines.push(`browser online: ${online}`);

      let apiOk = false;
      let uptime = null;
      let serverTime = null;
      try {
        const { res, elapsed } = await timedFetch('/api/health');
        const data = await res.json().catch(() => ({}));
        apiOk = res.ok && data.ok === true;
        uptime = data.uptime;
        serverTime = data.time;
        rows.push(diagRow('diag.api', apiOk ? t('diag.yes') : t('diag.no'), apiOk ? 'ok' : 'bad'));
        rows.push(diagRow(
          'diag.latency',
          t('diag.ms', { ms: formatNumber(elapsed) }),
          elapsed < 400 ? 'ok' : elapsed < 1200 ? 'warn' : 'bad',
        ));
        lines.push(`api: ${apiOk ? 'ok' : 'fail'} (${elapsed} ms)`);
      } catch {
        rows.push(diagRow('diag.api', t('diag.apiFail'), 'bad'));
        lines.push('api: unreachable');
      }

      let staticOk = false;
      try {
        const entryScript = document.querySelector('script[type="module"][src]');
        const entryUrl = entryScript ? entryScript.getAttribute('src') : '/js/app.js';
        const { res, elapsed } = await timedFetch(entryUrl);
        staticOk = res.ok;
        rows.push(diagRow('diag.assets', staticOk ? t('diag.yes') : t('diag.no'), staticOk ? 'ok' : 'bad', t('diag.ms', { ms: formatNumber(elapsed) })));
        lines.push(`static assets: ${staticOk ? 'ok' : 'fail'}`);
      } catch {
        rows.push(diagRow('diag.assets', t('diag.no'), 'bad'));
      }

      const realtimeValue = realtime.connected
        ? t('diag.realtimeOn')
        : realtime.polling ? t('diag.realtimePolling') : t('diag.realtimeOff');
      const realtimeState = realtime.connected ? 'ok' : realtime.polling ? 'warn' : 'bad';
      rows.push(diagRow('diag.realtime', realtimeValue, realtimeState));
      lines.push(`realtime: ${realtime.connected ? 'connected' : realtime.polling ? 'polling' : 'off'}`);

      const sw = await swActive();
      rows.push(diagRow('diag.serviceWorker', t(sw ? 'diag.swOn' : 'diag.swOff'), sw ? 'ok' : 'warn'));
      lines.push(`service worker: ${sw ? 'active' : 'inactive'}`);

      const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
      rows.push(diagRow('diag.secure', t(secure ? 'diag.yes' : 'diag.no'), secure ? 'ok' : 'warn'));
      lines.push(`secure context: ${secure}`);

      if (serverTime) lines.push(`server time: ${new Date(serverTime).toISOString()}`);
      if (uptime != null) {
        rows.push(diagRow('diag.uptime', formatUptime(uptime), 'info'));
        lines.push(`server uptime: ${formatUptime(uptime)}`);
      }
      lines.push(`app version: ${globalThis.__TWENTY_VERSION__ || t('diag.unknown')}`);

      clear(body);
      const allOk = online && apiOk && staticOk;
      status.textContent = t(allOk ? 'diag.summaryOk' : 'diag.summaryWarn');
      body.appendChild(el('ul', { class: 'diag-list' }, ...rows));
      lastText = lines.join('\n');
      copyBtn.disabled = false;
      runBtn.disabled = false;
    }

    copyBtn.addEventListener('click', async () => {
      const ok = await copyText(lastText);
      toast(t(ok ? 'diag.copied' : 'diag.copyFailed'), ok ? 'success' : 'error');
    });
    runBtn.addEventListener('click', run);
    run();
  });
}

/* ------------------------------------------------------------------ */
/* Creator-only app health                                             */
/* ------------------------------------------------------------------ */

function metric(iconName, labelKey, value) {
  return el('div', { class: 'health-metric' },
    el('span', { class: 'health-metric-ico' }, icon(iconName, 'sm')),
    el('span', { class: 'health-metric-value', text: value }),
    el('span', { class: 'hint', text: t(labelKey) }),
  );
}

export function openAppHealth() {
  openModal((box, close) => {
    box.appendChild(head('apphealth.title', 'server'));
    box.appendChild(el('p', { class: 'hint', text: t('apphealth.hint') }));
    const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
    const body = el('div', { class: 'apphealth-body' });
    const refresh = el('button', { class: 'btn btn-primary sm', type: 'button' }, icon('rotate', 'sm'), t('apphealth.run'));
    box.appendChild(el('div', { class: 'row between' }, status, refresh));
    box.appendChild(body);
    box.appendChild(el('div', { class: 'modal-actions' },
      el('button', { class: 'btn', type: 'button', onClick: close }, t('action.close')),
    ));

    async function load() {
      refresh.disabled = true;
      status.textContent = t('apphealth.loading');
      clear(body);
      body.appendChild(spinner());
      try {
        const data = await api.appHealth();
        clear(body);
        const counts = data.counts || {};
        status.textContent = t('apphealth.checkedAt', { time: new Date(data.checkedAt).toLocaleTimeString() });

        const grid = el('div', { class: 'health-metrics' },
          metric('people', 'apphealth.users', formatNumber(counts.users || 0)),
          metric('image', 'apphealth.posts', formatNumber(counts.posts || 0)),
          metric('reply', 'apphealth.comments', formatNumber(counts.comments || 0)),
          metric('chat', 'apphealth.messages', formatNumber(counts.messages || 0)),
          metric('bell', 'apphealth.notifications', formatNumber(counts.notifications || 0)),
          metric('flag', 'apphealth.openReports', formatNumber(counts.openReports || 0)),
          metric('file', 'apphealth.uploads', formatNumber(counts.uploads || 0)),
          metric('server', 'apphealth.uptime', formatUptime(data.uptime)),
        );
        body.appendChild(grid);

        const storage = data.storage || { files: 0, bytes: 0 };
        body.appendChild(el('p', { class: 'apphealth-line' },
          icon('images', 'sm'), ' ',
          t('apphealth.storageLine', { files: formatNumber(storage.files || 0), size: formatBytes(storage.bytes || 0) }),
        ));

        const media = data.media || { sampled: 0, missing: 0 };
        const mediaRow = el('p', { class: `apphealth-line${Number(media.missing) > 0 ? ' warn' : ''}` },
          icon(Number(media.missing) > 0 ? 'eyeOff' : 'check', 'sm'), ' ',
          Number(media.missing) > 0
            ? t('apphealth.mediaLine', { missing: formatNumber(media.missing), sampled: formatNumber(media.sampled) })
            : t('apphealth.mediaOk', { sampled: formatNumber(media.sampled) }),
        );
        body.appendChild(mediaRow);

        if (data.realtime != null) {
          body.appendChild(el('p', { class: 'apphealth-line' },
            icon('activity', 'sm'), ' ', t('apphealth.realtime', { count: formatNumber(data.realtime) })));
        }
        body.appendChild(el('p', { class: 'hint', text: t('apphealth.readOnly') }));
      } catch (error) {
        clear(body);
        body.appendChild(el('div', { class: 'form-error', text: error.message }));
        status.textContent = '';
      } finally {
        refresh.disabled = false;
      }
    }

    refresh.addEventListener('click', load);
    load();
  });
}