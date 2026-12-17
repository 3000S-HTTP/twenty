/**
 * Creator dashboard for the exclusive CREATOR account.
 *
 * Every number and list comes from real server data. The server authorises
 * each request from the stored is_creator flag; this view is only the surface.
 */

import { el, icon, clear, spinner, toast, timeAgo, fullDate, confirmDialog } from '../ui.js';
import { api } from '../api.js';
import { state, onRouteCleanup } from '../store.js';
import { t, formatNumber } from '../i18n.js';
import { segmentedNav } from '../components.js';
import { reportQueuePanel } from '../report-center.js';
import { actionLabel, appealStatusChip } from '../moderation-ui.js';

const TABS = [
  { id: 'overview', icon: 'activity', labelKey: 'creator.tab.overview' },
  { id: 'reports', icon: 'flag', labelKey: 'creator.tab.reports' },
  { id: 'appeals', icon: 'shield', labelKey: 'creator.tab.appeals' },
  { id: 'content', icon: 'image', labelKey: 'creator.tab.content' },
  { id: 'announcements', icon: 'bell', labelKey: 'creator.tab.announcements' },
  { id: 'history', icon: 'history', labelKey: 'creator.tab.history' },
];

const RANGES = ['7', '30', '90', 'all'];

const HISTORY_ACTIONS = [
  '', 'under_review', 'warn', 'remove_post', 'restrict', 'suspend', 'delete_account', 'dismiss',
  'report_update', 'appeal_submitted', 'appeal_accepted', 'appeal_rejected',
  'announcement_create', 'announcement_update', 'announcement_archive',
];

function errorBlock(message) {
  return el('div', { class: 'form-error', role: 'alert', text: message });
}

function tabFromHash() {
  const hash = location.hash || '';
  const query = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  const tab = new URLSearchParams(query).get('tab') || 'overview';
  return TABS.some((entry) => entry.id === tab) ? tab : 'overview';
}

/* ------------------------------------------------------------------ */
/* Overview                                                             */
/* ------------------------------------------------------------------ */

function metricCard(iconName, labelKey, value, extra = null) {
  return el('div', { class: 'creator-metric' },
    el('span', { class: 'creator-metric-head' }, icon(iconName, 'sm'), t(labelKey)),
    el('strong', { class: 'creator-metric-value', text: formatNumber(value ?? 0) }),
    extra,
  );
}

function deltaSpan(current, previous) {
  if (previous === null || previous === undefined) return null;
  if (!previous) {
    return current ? el('span', { class: 'creator-delta up', text: t('creator.newInRange') }) : null;
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  return el('span', {
    class: `creator-delta ${pct > 0 ? 'up' : pct < 0 ? 'down' : ''}`,
    text: `${pct >= 0 ? '+' : ''}${pct}%`,
  });
}

/** Aggregate a long series so the client never renders thousands of bars. */
function compactSeries(series, limit = 180) {
  if (series.length <= limit) return series;
  const size = Math.ceil(series.length / limit);
  const out = [];
  for (let i = 0; i < series.length; i += size) {
    const chunk = series.slice(i, i + size);
    const entry = { date: `${chunk[0].date} – ${chunk[chunk.length - 1].date}` };
    for (const key of ['users', 'posts', 'comments', 'likes', 'views']) {
      entry[key] = chunk.reduce((sum, point) => sum + (Number(point[key]) || 0), 0);
    }
    out.push(entry);
  }
  return out;
}

function renderSeriesChart(series) {
  const block = el('section', { class: 'creator-section' },
    el('h3', { class: 'creator-section-title' }, icon('activity', 'sm'), ' ', t('creator.series')),
  );
  if (!series.length) {
    block.appendChild(el('p', { class: 'muted', text: t('creator.noSeries') }));
    return block;
  }
  const points = compactSeries(series);
  const rows = [
    ['users', 'creator.chart.users'],
    ['posts', 'creator.chart.posts'],
    ['comments', 'creator.chart.comments'],
    ['likes', 'creator.chart.likes'],
    ['views', 'creator.chart.views'],
  ];
  for (const [key, labelKey] of rows) {
    const values = points.map((point) => Number(point[key]) || 0);
    const max = Math.max(...values, 0);
    const bars = el('div', { class: 'creator-bars', role: 'img', 'aria-label': `${t(labelKey)} · ${t('creator.series')}` });
    for (let i = 0; i < points.length; i += 1) {
      const value = values[i];
      const height = max ? Math.max(3, Math.round((value / max) * 100)) : 0;
      bars.appendChild(el('span', {
        class: 'creator-bar',
        title: `${points[i].date}: ${formatNumber(value)}`,
        style: { height: `${height}%` },
      }));
    }
    block.appendChild(el('div', { class: 'creator-series-row' },
      el('span', { class: 'creator-series-label', text: t(labelKey) }),
      bars,
      el('span', { class: 'creator-series-max', text: formatNumber(max) }),
    ));
  }
  return block;
}

function renderOverview(container, rangeRef) {
  clear(container);
  const ranges = el('div', { class: 'report-filters creator-ranges', role: 'tablist', 'aria-label': t('creator.range') });
  const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
  const body = el('div', { class: 'creator-overview-body' });
  container.append(ranges, status, body);

  let requestToken = 0;

  async function load(range) {
    rangeRef.range = range;
    for (const button of ranges.children) {
      const on = button.dataset.range === range;
      button.classList.toggle('active', on);
      button.setAttribute('aria-pressed', String(on));
    }
    const mine = ++requestToken;
    clear(body);
    body.appendChild(spinner());
    status.textContent = '';
    try {
      const data = await api.creatorDashboard(range);
      if (mine !== requestToken || !body.isConnected) return;
      clear(body);
      status.textContent = t('creator.updated', { time: fullDate(data.generatedAt) });
      paint(data);
    } catch (error) {
      if (mine !== requestToken || !body.isConnected) return;
      clear(body);
      body.appendChild(errorBlock(error.message));
    }
  }

  function paint(data) {
    const totals = data.totals || {};
    const period = data.period || {};
    const previous = data.previous;
    const audience = data.audience || {};
    const moderation = data.moderation || {};

    /* ---- all-time totals ---- */
    const totalsSection = el('section', { class: 'creator-section' },
      el('h3', { class: 'creator-section-title' }, icon('activity', 'sm'), ' ', t('creator.totals')),
      el('div', { class: 'creator-metrics' },
        metricCard('people', 'creator.users', totals.users),
        metricCard('image', 'creator.posts', totals.posts),
        metricCard('commentsOn', 'creator.comments', totals.comments),
        metricCard('heart', 'creator.likes', totals.likes),
        metricCard('thumbsUp', 'creator.commentLikes', totals.commentLikes),
        metricCard('repost', 'creator.reposts', totals.reposts),
        metricCard('chat', 'creator.messages', totals.messages),
        metricCard('eye', 'creator.views', totals.views),
        metricCard('flag', 'creator.reports', totals.reports),
        metricCard('imageOff', 'creator.removedPosts', totals.removedPosts),
      ),
    );
    body.appendChild(totalsSection);

    /* ---- selected period ---- */
    const periodMetrics = [
      ['newUsers', 'creator.newUsers', 'people'],
      ['newPosts', 'creator.posts', 'image'],
      ['newComments', 'creator.comments', 'commentsOn'],
      ['newLikes', 'creator.likes', 'heart'],
      ['newCommentLikes', 'creator.commentLikes', 'thumbsUp'],
      ['newReposts', 'creator.reposts', 'repost'],
      ['newMessages', 'creator.messages', 'chat'],
      ['newViews', 'creator.views', 'eye'],
      ['newReports', 'creator.reports', 'flag'],
    ];
    const periodSection = el('section', { class: 'creator-section' },
      el('h3', { class: 'creator-section-title' }, icon('history', 'sm'), ' ', t('creator.period')),
      el('div', { class: 'creator-metrics' },
        ...periodMetrics.map(([key, labelKey, iconName]) => {
          const value = Number(period[key]) || 0;
          const prevValue = previous ? Number(previous[key]) || 0 : null;
          return metricCard(iconName, labelKey, value,
            previous
              ? el('span', { class: 'creator-metric-extra' },
                deltaSpan(value, prevValue),
                el('span', { class: 'hint', text: t('creator.previousValue', { count: formatNumber(prevValue) }) }),
              )
              : null,
          );
        }),
      ),
    );
    body.appendChild(periodSection);

    /* ---- daily series ---- */
    body.appendChild(renderSeriesChart(Array.isArray(data.series) ? data.series : []));

    /* ---- audience insights ---- */
    body.appendChild(el('section', { class: 'creator-section' },
      el('h3', { class: 'creator-section-title' }, icon('people', 'sm'), ' ', t('creator.audience')),
      el('div', { class: 'creator-metrics' },
        metricCard('people', 'creator.activeUsers', audience.activeUsers),
        metricCard('image', 'creator.posters', audience.posters),
        metricCard('commentsOn', 'creator.commenters', audience.commenters),
        metricCard('heart', 'creator.engagers', audience.engagers),
        metricCard('userPlus', 'creator.friends', audience.friends),
        metricCard('user', 'creator.newUsers', audience.newUsers),
      ),
    ));

    /* ---- moderation snapshot ---- */
    body.appendChild(el('section', { class: 'creator-section' },
      el('h3', { class: 'creator-section-title' }, icon('shield', 'sm'), ' ', t('creator.moderation')),
      el('div', { class: 'creator-metrics' },
        metricCard('flag', 'creator.reportsOpen', moderation.reportsOpen),
        metricCard('eye', 'creator.reportsReviewing', moderation.reportsReviewing),
        metricCard('check', 'creator.reportsResolved', moderation.reportsResolved),
        metricCard('close', 'creator.reportsDismissed', moderation.reportsDismissed),
        metricCard('shield', 'creator.warningsActive', moderation.warningsActive),
        metricCard('lock', 'creator.restrictionsActive', moderation.restrictionsActive),
        metricCard('lock', 'creator.suspensionsActive', moderation.suspensionsActive),
        metricCard('flag', 'creator.appealsPending', moderation.appealsPending),
        metricCard('history', 'creator.actionsInRange', moderation.actionsInRange),
      ),
    ));

    /* ---- top posts ---- */
    const topPosts = Array.isArray(data.topPosts) ? data.topPosts : [];
    const postsSection = el('section', { class: 'creator-section' },
      el('h3', { class: 'creator-section-title' }, icon('image', 'sm'), ' ', t('creator.topPosts')),
    );
    if (!topPosts.length) {
      postsSection.appendChild(el('p', { class: 'muted', text: t('creator.emptyPosts') }));
    } else {
      const list = el('ol', { class: 'creator-rank-list' });
      for (const post of topPosts) {
        list.appendChild(el('li', { class: 'creator-rank-row' },
          el('a', { class: 'creator-rank-main', href: `#/p/${post.id}` },
            el('span', { class: 'creator-rank-title', text: post.caption || t(`creator.postFallback`) }),
            el('span', { class: 'hint', text: `@${post.author?.username || ''}` }),
          ),
          el('span', { class: 'creator-rank-stats hint', text: t('creator.postStats', {
            likes: formatNumber(post.likes), comments: formatNumber(post.comments),
            reposts: formatNumber(post.reposts), views: formatNumber(post.views),
          }) }),
        ));
      }
      postsSection.appendChild(list);
    }
    body.appendChild(postsSection);

    /* ---- top contributors ---- */
    const contributors = Array.isArray(data.topContributors) ? data.topContributors : [];
    const contributorsSection = el('section', { class: 'creator-section' },
      el('h3', { class: 'creator-section-title' }, icon('star', 'sm'), ' ', t('creator.topContributors')),
    );
    if (!contributors.length) {
      contributorsSection.appendChild(el('p', { class: 'muted', text: t('creator.emptyContributors') }));
    } else {
      const list = el('ol', { class: 'creator-rank-list' });
      for (const person of contributors) {
        list.appendChild(el('li', { class: 'creator-rank-row' },
          el('a', { class: 'creator-rank-main', href: `#/u/${encodeURIComponent(person.username)}` },
            el('span', { class: 'creator-rank-title', text: person.displayName || person.username }),
            el('span', { class: 'hint', text: `@${person.username}` }),
          ),
          el('span', { class: 'creator-rank-stats hint', text: t('creator.contributorStats', {
            posts: formatNumber(person.posts), comments: formatNumber(person.comments), likes: formatNumber(person.likes),
          }) }),
        ));
      }
      contributorsSection.appendChild(list);
    }
    body.appendChild(contributorsSection);
  }

  for (const range of RANGES) {
    const button = el('button', {
      class: `choice-option${rangeRef.range === range ? ' active' : ''}`, type: 'button',
      dataset: { range }, 'aria-pressed': String(rangeRef.range === range),
    }, el('span', { text: t(`creator.range.${range}`) }));
    button.addEventListener('click', () => load(range));
    ranges.appendChild(button);
  }
  load(rangeRef.range);
}

/* ------------------------------------------------------------------ */
/* Appeals                                                             */
/* ------------------------------------------------------------------ */

const APPEAL_FILTERS = ['', 'pending', 'under_review', 'accepted', 'rejected'];

function renderAppeals(container) {
  clear(container);
  container.appendChild(el('p', { class: 'hint', text: t('creator.appeals.hint') }));
  const filterRow = el('div', { class: 'report-filters', role: 'tablist', 'aria-label': t('creator.appeals.title') });
  const body = el('div', { class: 'report-body' });
  container.append(filterRow, body);
  let activeFilter = '';
  let requestToken = 0;

  async function load() {
    const mine = ++requestToken;
    clear(body);
    body.appendChild(spinner());
    try {
      const data = await api.moderationAppeals(activeFilter || undefined);
      if (mine !== requestToken || !body.isConnected) return;
      clear(body);
      const appeals = Array.isArray(data.appeals) ? data.appeals : [];
      if (!appeals.length) {
        body.appendChild(el('p', { class: 'muted', text: t('creator.appeals.empty') }));
        return;
      }
      const list = el('ul', { class: 'appeal-list' });
      for (const appeal of appeals) list.appendChild(appealCard(appeal, load));
      body.appendChild(list);
    } catch (error) {
      if (mine !== requestToken || !body.isConnected) return;
      clear(body);
      body.appendChild(errorBlock(error.message));
    }
  }

  for (const value of APPEAL_FILTERS) {
    const button = el('button', {
      class: `choice-option${value === activeFilter ? ' active' : ''}`, type: 'button',
      'aria-pressed': String(value === activeFilter),
    }, el('span', { text: value ? t(`moderation.status.${value}`) : t('creator.appeals.filterAll') }));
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
}

function appealCard(appeal, reload) {
  const appellant = appeal.user;
  const action = appeal.action;
  const decided = appeal.status === 'accepted' || appeal.status === 'rejected';
  const card = el('li', { class: `appeal-card frame${decided ? ' decided' : ''}` },
    el('div', { class: 'appeal-head' },
      appealStatusChip(appeal.status),
      el('strong', { class: 'appeal-appellant', text: appellant ? `@${appellant.username}` : t('user.deleted') }),
      el('span', { class: 'hint', text: timeAgo(appeal.createdAt) }),
    ),
  );

  if (action) {
    card.appendChild(el('div', { class: 'appeal-original' },
      el('span', { class: 'appeal-label', text: t('creator.appeals.original') }),
      el('span', { class: 'moderation-action-label', text: actionLabel(action.action) }),
      action.reason ? el('span', { class: 'hint', text: action.reason }) : null,
      action.note ? el('span', { class: 'hint', text: action.note }) : null,
      el('span', { class: 'hint', text: fullDate(action.createdAt) }),
    ));
  }

  card.appendChild(el('div', { class: 'appeal-message' },
    el('span', { class: 'appeal-label', text: t('creator.appeals.message') }),
    el('p', { text: appeal.message || '' }),
  ));

  if (appeal.decisionNote) {
    card.appendChild(el('p', { class: 'hint', text: t('moderation.appealDecisionNote', { note: appeal.decisionNote }) }));
  }

  if (!decided) {
    const note = el('input', {
      type: 'text', class: 'report-decision-note', maxlength: '1000',
      placeholder: t('creator.appeals.decisionNotePlaceholder'),
      'aria-label': t('creator.appeals.decisionNote'),
    });
    const decide = async (decision) => {
      const titleKey = decision === 'accept' ? 'creator.appeals.acceptTitle' : 'creator.appeals.rejectTitle';
      const messageKey = decision === 'accept' ? 'creator.appeals.acceptMessage' : 'creator.appeals.rejectMessage';
      const ok = await confirmDialog({
        title: t(titleKey),
        message: t(messageKey),
        confirmLabel: t(decision === 'accept' ? 'creator.appeals.accept' : 'creator.appeals.reject'),
        cancelLabel: t('action.cancel'),
        danger: decision === 'reject',
      });
      if (!ok) return;
      try {
        await api.decideAppeal(appeal.id, { decision, note: note.value.trim() });
        toast(t('creator.appeals.decided'), 'success');
        reload();
      } catch (error) {
        toast(error.message, 'error');
      }
    };
    const accept = el('button', { class: 'btn sm btn-primary', type: 'button' }, icon('check', 'sm'), t('creator.appeals.accept'));
    const reject = el('button', { class: 'btn sm btn-danger', type: 'button' }, icon('close', 'sm'), t('creator.appeals.reject'));
    accept.addEventListener('click', () => decide('accept'));
    reject.addEventListener('click', () => decide('reject'));
    card.appendChild(el('div', { class: 'report-decision' },
      note,
      el('span', { class: 'report-decision-actions' }, reject, accept),
    ));
  } else {
    card.appendChild(el('div', { class: 'appeal-decided-line' },
      el('span', { class: 'hint', text: appeal.decidedAt ? fullDate(appeal.decidedAt) : '' }),
    ));
  }
  return card;
}

/* ------------------------------------------------------------------ */
/* Own content                                                         */
/* ------------------------------------------------------------------ */

function renderContent(container) {
  clear(container);
  const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
  const body = el('div', { class: 'creator-content-body' });
  const refresh = el('button', { class: 'btn sm', type: 'button' }, icon('retry', 'sm'), t('creator.refresh'));
  container.append(el('div', { class: 'creator-tab-head' },
    el('p', { class: 'hint', text: t('creator.content.hint') }),
    refresh,
  ), status, body);

  async function load() {
    clear(body);
    status.textContent = '';
    body.appendChild(spinner());
    try {
      const data = await api.creatorContent();
      if (!body.isConnected) return;
      clear(body);
      const summary = data.summary || {};
      status.textContent = t('creator.content.summary', {
        posts: formatNumber(summary.posts), hidden: formatNumber(summary.hidden),
        removed: formatNumber(summary.removed), likes: formatNumber(summary.likes),
        comments: formatNumber(summary.comments), views: formatNumber(summary.views),
      });
      const posts = Array.isArray(data.posts) ? data.posts : [];
      if (!posts.length) {
        body.appendChild(el('p', { class: 'muted', text: t('creator.content.noPosts') }));
        return;
      }
      const list = el('ul', { class: 'creator-content-list' });
      for (const post of posts) list.appendChild(contentRow(post, load));
      body.appendChild(list);
    } catch (error) {
      if (!body.isConnected) return;
      clear(body);
      body.appendChild(errorBlock(error.message));
    }
  }

  refresh.addEventListener('click', load);
  load();
}

function contentRow(post, reload) {
  const title = post.articleTitle || post.caption || t('creator.content.untitled');
  const thumb = post.image
    ? el('img', { class: 'creator-content-thumb', src: post.image, alt: '', loading: 'lazy' })
    : el('span', { class: 'creator-content-thumb placeholder' }, icon(post.articleTitle ? 'article' : 'image'));
  const badges = el('span', { class: 'creator-content-badges' },
    post.removed ? el('span', { class: 'moderation-status state-danger', text: t('creator.content.removed') }) : null,
    post.hidden ? el('span', { class: 'moderation-status', text: t('creator.content.hidden') }) : null,
    post.pinnedHome ? el('span', { class: 'moderation-status state-active', text: t('creator.content.pinnedHome') }) : null,
  );
  const row = el('li', { class: `creator-content-row frame${post.removed ? ' removed' : ''}` },
    thumb,
    el('div', { class: 'creator-content-copy' },
      el('strong', { class: 'creator-content-title', text: title }),
      badges,
      el('span', { class: 'hint', text: `${fullDate(post.createdAt)} · ${t('creator.postStats', {
        likes: formatNumber(post.likes), comments: formatNumber(post.comments),
        reposts: formatNumber(post.reposts), views: formatNumber(post.views),
      })}` }),
      post.removed && post.removedReason
        ? el('span', { class: 'hint', text: t('creator.content.removedReason', { reason: post.removedReason }) })
        : null,
    ),
  );

  const actions = el('div', { class: 'creator-content-actions' });
  if (!post.removed) {
    actions.appendChild(el('a', { class: 'btn sm btn-ghost', href: `#/p/${post.id}` }, icon('eye', 'sm'), t('creator.content.open')));

    const visibility = el('button', { class: 'btn sm', type: 'button' },
      icon(post.hidden ? 'eye' : 'eyeOff', 'sm'), t(post.hidden ? 'creator.content.show' : 'creator.content.hide'));
    visibility.addEventListener('click', async () => {
      visibility.disabled = true;
      try {
        await api.setPostVisibility(post.id, !post.hidden);
        toast(t('creator.content.updated'), 'success');
        reload();
      } catch (error) {
        visibility.disabled = false;
        toast(error.message, 'error');
      }
    });
    actions.appendChild(visibility);

    const pin = el('button', { class: 'btn sm', type: 'button' },
      icon('pin', 'sm'), t(post.pinnedHome ? 'creator.content.unpin' : 'creator.content.pin'));
    pin.addEventListener('click', async () => {
      pin.disabled = true;
      try {
        if (post.pinnedHome) await api.unpinHome(post.id);
        else await api.pinHome(post.id);
        toast(t('creator.content.updated'), 'success');
        reload();
      } catch (error) {
        pin.disabled = false;
        toast(error.message, 'error');
      }
    });
    actions.appendChild(pin);

    const remove = el('button', { class: 'btn sm btn-danger', type: 'button' }, icon('trash', 'sm'), t('creator.content.delete'));
    remove.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: t('creator.content.deleteTitle'),
        message: t('creator.content.deleteMessage'),
        confirmLabel: t('creator.content.delete'),
        cancelLabel: t('action.cancel'),
        danger: true,
      });
      if (!ok) return;
      remove.disabled = true;
      try {
        await api.deletePost(post.id);
        toast(t('creator.content.deleted'), 'success');
        reload();
      } catch (error) {
        remove.disabled = false;
        toast(error.message, 'error');
      }
    });
    actions.appendChild(remove);
  }
  row.appendChild(actions);
  return row;
}

/* ------------------------------------------------------------------ */
/* Announcements                                                       */
/* ------------------------------------------------------------------ */

function renderAnnouncements(container) {
  clear(container);
  const formMount = el('div', { class: 'creator-ann-form-mount' });
  const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
  const body = el('div', { class: 'creator-ann-body' });
  const newButton = el('button', { class: 'btn btn-primary sm', type: 'button' }, icon('plus', 'sm'), t('creator.ann.new'));
  container.append(el('div', { class: 'creator-tab-head' },
    el('p', { class: 'hint', text: t('creator.ann.hint') }),
    newButton,
  ), formMount, status, body);

  let editing = null;
  let current = [];

  function closeForm() {
    editing = null;
    clear(formMount);
  }

  function openForm(announcement = null) {
    editing = announcement;
    clear(formMount);
    const titleId = 'ann-title';
    const title = el('input', {
      id: titleId, type: 'text', maxlength: '120', dir: 'auto',
      placeholder: t('creator.ann.titlePlaceholder'), value: announcement?.title || '',
    });
    const bodyId = 'ann-body';
    const text = el('textarea', {
      id: bodyId, maxlength: '4000', dir: 'auto',
      placeholder: t('creator.ann.bodyPlaceholder'),
    });
    text.value = announcement?.body || '';
    const pinnedId = 'ann-pinned';
    const pinned = el('input', { id: pinnedId, type: 'checkbox', checked: !!announcement?.pinned });
    const save = el('button', { class: 'btn btn-primary sm', type: 'button', disabled: true },
      announcement ? t('creator.ann.update') : t('creator.ann.save'));
    const sync = () => { save.disabled = !title.value.trim() || !text.value.trim(); };
    title.addEventListener('input', sync);
    text.addEventListener('input', sync);
    sync();

    const form = el('section', { class: 'creator-ann-form frame' },
      el('h3', { class: 'creator-section-title' }, icon(announcement ? 'pencil' : 'plus', 'sm'), ' ',
        t(announcement ? 'creator.ann.editing' : 'creator.ann.new')),
      el('div', { class: 'field' }, el('label', { for: titleId, text: t('creator.ann.titleLabel') }), title),
      el('div', { class: 'field' }, el('label', { for: bodyId, text: t('creator.ann.bodyLabel') }), text),
      el('label', { class: 'creator-ann-check', for: pinnedId }, pinned, el('span', { text: t('creator.ann.pinned') })),
      el('div', { class: 'modal-actions' },
        el('button', { class: 'btn sm btn-ghost', type: 'button', onClick: closeForm }, t('creator.ann.cancel')),
        save,
      ),
    );

    save.addEventListener('click', async () => {
      const payload = { title: title.value.trim(), body: text.value.trim(), pinned: pinned.checked };
      save.disabled = true;
      try {
        if (editing) {
          await api.updateAnnouncement(editing.id, payload);
          toast(t('creator.ann.updatedToast'), 'success');
        } else {
          await api.createAnnouncement(payload);
          toast(t('creator.ann.createdToast'), 'success');
        }
        closeForm();
        load();
      } catch (error) {
        save.disabled = false;
        toast(error.message, 'error');
      }
    });
    formMount.appendChild(form);
    title.focus();
  }

  newButton.addEventListener('click', () => openForm(null));

  async function load() {
    clear(body);
    body.appendChild(spinner());
    status.textContent = '';
    try {
      const data = await api.creatorAnnouncements();
      if (!body.isConnected) return;
      clear(body);
      current = Array.isArray(data.announcements) ? data.announcements : [];
      if (!current.length) {
        body.appendChild(el('p', { class: 'muted', text: t('creator.ann.empty') }));
        return;
      }
      const list = el('ul', { class: 'creator-ann-list' });
      for (const announcement of current) list.appendChild(announcementRow(announcement, {
        edit: () => openForm(announcement),
        reload: load,
      }));
      body.appendChild(list);
    } catch (error) {
      if (!body.isConnected) return;
      clear(body);
      body.appendChild(errorBlock(error.message));
    }
  }

  load();
}

function announcementRow(announcement, { edit, reload }) {
  const row = el('li', { class: `creator-ann-row frame${announcement.archived ? ' archived' : ''}` },
    el('div', { class: 'creator-ann-head' },
      el('strong', { class: 'creator-ann-title', text: announcement.title }),
      announcement.pinned ? el('span', { class: 'moderation-status state-active', text: t('creator.ann.badgePinned') }) : null,
      announcement.archived ? el('span', { class: 'moderation-status', text: t('creator.ann.badgeArchived') }) : null,
    ),
    el('p', { class: 'creator-ann-text', text: announcement.body }),
    el('span', { class: 'hint', text: `${announcement.author?.displayName || announcement.author?.username || ''} · ${fullDate(announcement.createdAt)}` }),
  );
  const editButton = el('button', { class: 'btn sm', type: 'button', disabled: !!announcement.archived }, icon('pencil', 'sm'), t('creator.ann.edit'));
  editButton.addEventListener('click', edit);
  const archiveButton = el('button', { class: 'btn sm btn-ghost', type: 'button', disabled: !!announcement.archived }, icon('trash', 'sm'), t('creator.ann.archive'));
  archiveButton.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: t('creator.ann.archiveTitle'),
      message: t('creator.ann.archiveMessage'),
      confirmLabel: t('creator.ann.archive'),
      cancelLabel: t('action.cancel'),
      danger: true,
    });
    if (!ok) return;
    archiveButton.disabled = true;
    try {
      await api.archiveAnnouncement(announcement.id);
      toast(t('creator.ann.archivedToast'), 'success');
      reload();
    } catch (error) {
      archiveButton.disabled = false;
      toast(error.message, 'error');
    }
  });
  row.appendChild(el('div', { class: 'creator-ann-actions' }, editButton, archiveButton));
  return row;
}

/* ------------------------------------------------------------------ */
/* Moderation history                                                  */
/* ------------------------------------------------------------------ */

function renderHistory(container) {
  clear(container);
  const selectId = 'history-action-filter';
  const filter = el('select', { id: selectId, class: 'creator-history-filter' });
  for (const action of HISTORY_ACTIONS) {
    filter.appendChild(el('option', {
      value: action,
      text: action ? actionLabel(action) : t('creator.history.all'),
    }));
  }
  const status = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite' });
  const body = el('div', { class: 'creator-history-body' });
  container.append(el('div', { class: 'creator-tab-head' },
    el('div', { class: 'field creator-history-field' },
      el('label', { for: selectId, text: t('creator.history.filter') }), filter),
  ), status, body);

  let requestToken = 0;
  async function load() {
    const mine = ++requestToken;
    clear(body);
    status.textContent = '';
    body.appendChild(spinner());
    try {
      const data = await api.moderationHistory({ limit: 300, action: filter.value || undefined });
      if (mine !== requestToken || !body.isConnected) return;
      clear(body);
      const actions = Array.isArray(data.actions) ? data.actions : [];
      status.textContent = t('creator.history.count', { count: formatNumber(actions.length) });
      if (!actions.length) {
        body.appendChild(el('p', { class: 'muted', text: t('creator.history.empty') }));
        return;
      }
      const list = el('ul', { class: 'moderation-list' });
      for (const entry of actions) {
        const targetText = entry.targetType
          ? t('creator.history.target', { type: t(`report.target.${entry.targetType}`) === `report.target.${entry.targetType}` ? entry.targetType : t(`report.target.${entry.targetType}`), id: entry.targetId ?? '—' })
          : '';
        const metaKeys = entry.metadata && typeof entry.metadata === 'object' ? Object.keys(entry.metadata) : [];
        list.appendChild(el('li', { class: 'moderation-item creator-history-item' },
          el('div', { class: 'moderation-item-head' },
            el('span', { class: 'moderation-action-label', text: actionLabel(entry.action) }),
            el('span', { class: 'hint', text: fullDate(entry.createdAt) }),
          ),
          el('div', { class: 'creator-history-meta hint' },
            entry.moderator ? el('span', { text: t('creator.history.moderator', { name: `@${entry.moderator.username}` }) }) : null,
            entry.user ? el('span', { text: t('creator.history.user', { name: `@${entry.user.username}` }) }) : null,
            targetText ? el('span', { text: targetText }) : null,
            entry.reportId ? el('span', { text: t('creator.history.report', { id: entry.reportId }) }) : null,
          ),
          entry.note ? el('p', { class: 'moderation-note', text: entry.note }) : null,
          metaKeys.length ? el('p', { class: 'hint', text: t('creator.history.metadata', {
            json: JSON.stringify(entry.metadata),
          }) }) : null,
        ));
      }
      body.appendChild(list);
    } catch (error) {
      if (mine !== requestToken || !body.isConnected) return;
      clear(body);
      body.appendChild(errorBlock(error.message));
    }
  }
  filter.addEventListener('change', load);
  load();
}

/* ------------------------------------------------------------------ */
/* Dashboard shell                                                     */
/* ------------------------------------------------------------------ */

export async function renderCreator(mount) {
  const wrap = el('div', { class: 'container wide creator-dashboard' });
  mount.appendChild(wrap);

  wrap.appendChild(el('div', { class: 'page-header' },
    el('h1', { class: 'page-title' }, icon('shield'), t('creator.title')),
    el('button', { class: 'btn sm', type: 'button', onClick: () => window.location.reload() },
      icon('retry', 'sm'), t('creator.refresh')),
  ));
  wrap.appendChild(el('p', { class: 'hint', text: t('creator.subtitle') }));

  if (!state.user?.isCreator) {
    wrap.appendChild(el('div', { class: 'creator-locked frame' },
      icon('lock', 'lg'),
      el('h2', { text: t('creator.noAccess') }),
    ));
    return;
  }

  let active = tabFromHash();
  const panel = el('div', { class: 'creator-panel' });
  const nav = segmentedNav({
    items: TABS.map((entry) => ({ id: entry.id, icon: entry.icon, label: t(entry.labelKey) })),
    selected: active,
    ariaLabel: t('creator.title'),
    onSelect: (id) => {
      active = id;
      try { history.replaceState(null, '', `#/creator?tab=${encodeURIComponent(id)}`); } catch { /* ignore */ }
      renderTab();
    },
  });
  wrap.append(nav.node, panel);

  const rangeRef = { range: '30' };
  let cleanup = null;

  function renderTab() {
    cleanup?.();
    cleanup = null;
    clear(panel);
    if (!panel.isConnected) return;
    if (active === 'overview') renderOverview(panel, rangeRef);
    else if (active === 'reports') {
      const holder = el('div', { class: 'report-queue-panel' });
      panel.appendChild(holder);
      reportQueuePanel(holder);
    } else if (active === 'appeals') renderAppeals(panel);
    else if (active === 'content') renderContent(panel);
    else if (active === 'announcements') renderAnnouncements(panel);
    else if (active === 'history') renderHistory(panel);
    else clear(panel);
  }

  onRouteCleanup(() => { cleanup?.(); cleanup = null; });
  renderTab();
}
