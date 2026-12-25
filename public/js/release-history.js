/**
 * Version history — a sourced timeline reconstructed from the repository's
 * Git history. Entries only exist for changes that actually shipped. Early
 * builds never received public version numbers, so those rows are labelled
 * honestly instead of inventing a release number or a date.
 *
 * The panel is opened on demand from Settings → About. It never opens on
 * login, refresh or route changes.
 */

import { el, icon, openModal } from './ui.js';
import { t, locale } from './i18n.js';

/* Newest first. `date` is the commit date recorded in Git (ISO, local day). */
const RELEASES = [
  {
    id: 'v11', version: '11', date: '2026-12-26', kind: 'major', current: true,
    titleKey: 'history.v11.title', summaryKey: 'history.v11.summary',
    sections: [
      { titleKey: 'history.v11.s1.title', pointKeys: ['history.v11.s1.p1', 'history.v11.s1.p2', 'history.v11.s1.p3'] },
      { titleKey: 'history.v11.s2.title', pointKeys: ['history.v11.s2.p1', 'history.v11.s2.p2', 'history.v11.s2.p3'] },
    ],
  },
  {
    id: 'v1009', version: '10.0.0.9', date: '2026-12-25', kind: 'minor',
    titleKey: 'history.v1009.title', summaryKey: 'history.v1009.summary',
    sections: [
      { titleKey: 'history.v1009.s1.title', pointKeys: ['history.v1009.s1.p1', 'history.v1009.s1.p2'] },
      { titleKey: 'history.v1009.s2.title', pointKeys: ['history.v1009.s2.p1'] },
    ],
  },
  {
    id: 'v1008', version: '10.0.0.8', date: '2026-12-25', kind: 'minor',
    titleKey: 'history.v1008.title', summaryKey: 'history.v1008.summary',
    sections: [
      { titleKey: 'history.v1008.s1.title', pointKeys: ['history.v1008.s1.p1', 'history.v1008.s1.p2'] },
      { titleKey: 'history.v1008.s2.title', pointKeys: ['history.v1008.s2.p1', 'history.v1008.s2.p2'] },
    ],
  },
  {
    id: 'v1007', version: '10.0.0.7', date: '2026-12-25', kind: 'minor',
    titleKey: 'history.v1007.title', summaryKey: 'history.v1007.summary',
    sections: [
      { titleKey: 'history.v1007.s1.title', pointKeys: ['history.v1007.s1.p1', 'history.v1007.s1.p2', 'history.v1007.s1.p3'] },
      { titleKey: 'history.v1007.s2.title', pointKeys: ['history.v1007.s2.p1'] },
    ],
  },
  {
    id: 'v1006', version: '10.0.0.6', date: '2026-12-25', kind: 'minor',
    titleKey: 'history.v1006.title', summaryKey: 'history.v1006.summary',
    sections: [
      { titleKey: 'history.v1006.s1.title', pointKeys: ['history.v1006.s1.p1'] },
      { titleKey: 'history.v1006.s2.title', pointKeys: ['history.v1006.s2.p1', 'history.v1006.s2.p2'] },
      { titleKey: 'history.v1006.s3.title', pointKeys: ['history.v1006.s3.p1'] },
    ],
  },
  {
    id: 'v1005', version: '10.0.0.5', date: '2026-12-25', kind: 'minor',
    titleKey: 'history.v1005.title', summaryKey: 'history.v1005.summary',
    sections: [
      { titleKey: 'history.v1005.s1.title', pointKeys: ['history.v1005.s1.p1', 'history.v1005.s1.p2'] },
      { titleKey: 'history.v1005.s2.title', pointKeys: ['history.v1005.s2.p1', 'history.v1005.s2.p2'] },
      { titleKey: 'history.v1005.s3.title', pointKeys: ['history.v1005.s3.p1'] },
    ],
  },
  {
    id: 'v1004', version: '10.0.0.4', date: '2026-12-23', kind: 'minor',
    titleKey: 'history.v1004.title', summaryKey: 'history.v1004.summary',
    sections: [
      { titleKey: 'history.v1004.s1.title', pointKeys: ['history.v1004.s1.p1'] },
      { titleKey: 'history.v1004.s2.title', pointKeys: ['history.v1004.s2.p1'] },
      { titleKey: 'history.v1004.s3.title', pointKeys: ['history.v1004.s3.p1'] },
    ],
  },
  {
    id: 'v1003', version: '10.0.0.3', date: '2026-12-23', kind: 'minor',
    titleKey: 'history.v1003.title', summaryKey: 'history.v1003.summary',
    sections: [
      { titleKey: 'history.v1003.s1.title', pointKeys: ['history.v1003.s1.p1'] },
      { titleKey: 'history.v1003.s2.title', pointKeys: ['history.v1003.s2.p1'] },
      { titleKey: 'history.v1003.s3.title', pointKeys: ['history.v1003.s3.p1'] },
      { titleKey: 'history.v1003.s4.title', pointKeys: ['history.v1003.s4.p1'] },
    ],
  },
  {
    id: 'v1002', version: '10.0.0.2', date: '2026-12-22', kind: 'minor',
    titleKey: 'history.v1002.title', summaryKey: 'history.v1002.summary',
    sections: [
      { titleKey: 'history.v1002.s1.title', pointKeys: ['history.v1002.s1.p1', 'history.v1002.s1.p2'] },
      { titleKey: 'history.v1002.s2.title', pointKeys: ['history.v1002.s2.p1'] },
      { titleKey: 'history.v1002.s3.title', pointKeys: ['history.v1002.s3.p1', 'history.v1002.s3.p2'] },
    ],
  },
  {
    id: 'v1001', version: '10.0.0.1', date: '2026-12-22', kind: 'minor',
    titleKey: 'history.v1001.title', summaryKey: 'history.v1001.summary',
    sections: [
      { titleKey: 'history.v1001.s1.title', pointKeys: ['history.v1001.s1.p1', 'history.v1001.s1.p2', 'history.v1001.s1.p3'] },
      { titleKey: 'history.v1001.s2.title', pointKeys: ['history.v1001.s2.p1', 'history.v1001.s2.p2', 'history.v1001.s2.p3'] },
      { titleKey: 'history.v1001.s3.title', pointKeys: ['history.v1001.s3.p1', 'history.v1001.s3.p2'] },
    ],
  },
  {
    id: 'v10', version: '10.0.0', date: '2026-12-20', kind: 'major',
    titleKey: 'history.v10.title', summaryKey: 'history.v10.summary',
    sections: [
      { titleKey: 'history.v10.s1.title', pointKeys: ['history.v10.s1.p1', 'history.v10.s1.p2', 'history.v10.s1.p3'] },
      { titleKey: 'history.v10.s2.title', pointKeys: ['history.v10.s2.p1', 'history.v10.s2.p2', 'history.v10.s2.p3'] },
      { titleKey: 'history.v10.s3.title', pointKeys: ['history.v10.s3.p1', 'history.v10.s3.p2', 'history.v10.s3.p3'] },
      { titleKey: 'history.v10.s4.title', pointKeys: ['history.v10.s4.p1', 'history.v10.s4.p2', 'history.v10.s4.p3'] },
      { titleKey: 'history.v10.s5.title', pointKeys: ['history.v10.s5.p1', 'history.v10.s5.p2', 'history.v10.s5.p3'] },
    ],
  },
  {
    id: 'v9',
    version: '9',
    date: '2026-12-11',
    kind: 'major',
    titleKey: 'history.v9.title',
    summaryKey: 'history.v9.summary',
    sections: [
      { titleKey: 'history.v9.s1.title', pointKeys: ['history.v9.s1.p1', 'history.v9.s1.p2', 'history.v9.s1.p3'] },
      { titleKey: 'history.v9.s2.title', pointKeys: ['history.v9.s2.p1', 'history.v9.s2.p2', 'history.v9.s2.p3'] },
      { titleKey: 'history.v9.s3.title', pointKeys: ['history.v9.s3.p1', 'history.v9.s3.p2', 'history.v9.s3.p3'] },
      { titleKey: 'history.v9.s4.title', pointKeys: ['history.v9.s4.p1', 'history.v9.s4.p2', 'history.v9.s4.p3'] },
      { titleKey: 'history.v9.s5.title', pointKeys: ['history.v9.s5.p1', 'history.v9.s5.p2'] },
      { titleKey: 'history.v9.s6.title', pointKeys: ['history.v9.s6.p1', 'history.v9.s6.p2', 'history.v9.s6.p3'] },
      { titleKey: 'history.v9.s7.title', pointKeys: ['history.v9.s7.p1', 'history.v9.s7.p2'] },
    ],
  },
  {
    id: 'v705',
    version: '7.0.5',
    date: '2026-12-09',
    kind: 'minor',
    titleKey: 'history.v705.title',
    summaryKey: 'history.v705.summary',
    pointKeys: ['history.v705.p1', 'history.v705.p2', 'history.v705.p3'],
  },
  {
    id: 'v70',
    version: '7.0',
    date: '2026-12-07',
    kind: 'major',
    titleKey: 'history.v70.title',
    summaryKey: 'history.v70.summary',
    pointKeys: ['history.v70.p1', 'history.v70.p2', 'history.v70.p3', 'history.v70.p4'],
  },
  {
    id: 'v69',
    version: '6.9',
    date: '2026-12-05',
    kind: 'major',
    titleKey: 'history.v69.title',
    summaryKey: 'history.v69.summary',
    pointKeys: ['history.v69.p1', 'history.v69.p2', 'history.v69.p3', 'history.v69.p4'],
  },
  {
    id: 'v684',
    version: '6.8.4',
    date: '2026-12-04',
    kind: 'minor',
    titleKey: 'history.v684.title',
    summaryKey: 'history.v684.summary',
    pointKeys: ['history.v684.p1', 'history.v684.p2', 'history.v684.p3'],
  },
  {
    id: 'v683',
    version: '6.8.3',
    date: '2026-12-04',
    kind: 'minor',
    titleKey: 'history.v683.title',
    summaryKey: 'history.v683.summary',
    pointKeys: ['history.v683.p1', 'history.v683.p2', 'history.v683.p3'],
  },
  {
    id: 'v682',
    version: '6.8.2',
    date: '2026-12-04',
    kind: 'minor',
    titleKey: 'history.v682.title',
    summaryKey: 'history.v682.summary',
    pointKeys: ['history.v682.p1', 'history.v682.p2', 'history.v682.p3'],
  },
  {
    id: 'v681',
    version: '6.8.1',
    date: '2026-12-04',
    kind: 'minor',
    titleKey: 'history.v681.title',
    summaryKey: 'history.v681.summary',
    pointKeys: ['history.v681.p1', 'history.v681.p2'],
  },
  {
    id: 'v68',
    version: '6.8',
    date: '2026-12-04',
    kind: 'major',
    titleKey: 'history.v68.title',
    summaryKey: 'history.v68.summary',
    pointKeys: ['history.v68.p1', 'history.v68.p2', 'history.v68.p3', 'history.v68.p4', 'history.v68.p5'],
  },
  {
    id: 'v67',
    version: '6.7',
    date: '2026-12-03',
    kind: 'major',
    titleKey: 'history.v67.title',
    summaryKey: 'history.v67.summary',
    pointKeys: ['history.v67.p1', 'history.v67.p2', 'history.v67.p3'],
  },
  {
    id: 'push',
    date: '2026-12-03',
    kind: 'minor',
    titleKey: 'history.push.title',
    summaryKey: 'history.push.summary',
    pointKeys: ['history.push.p1'],
  },
  {
    id: 'r6',
    versionKey: 'history.r6.badge',
    date: '2026-12-02',
    kind: 'major',
    titleKey: 'history.r6.title',
    summaryKey: 'history.r6.summary',
    pointKeys: ['history.r6.p1', 'history.r6.p2', 'history.r6.p3'],
  },
  {
    id: 'reposts',
    date: '2026-12-02',
    kind: 'minor',
    titleKey: 'history.reposts.title',
    summaryKey: 'history.reposts.summary',
    pointKeys: ['history.reposts.p1'],
  },
  {
    id: 'r5',
    versionKey: 'history.r5.badge',
    date: '2026-12-02',
    kind: 'major',
    titleKey: 'history.r5.title',
    summaryKey: 'history.r5.summary',
    pointKeys: ['history.r5.p1', 'history.r5.p2', 'history.r5.p3'],
  },
  {
    id: 'french',
    date: '2026-12-02',
    kind: 'minor',
    titleKey: 'history.french.title',
    summaryKey: 'history.french.summary',
    pointKeys: ['history.french.p1'],
  },
  {
    id: 'iron',
    date: '2026-12-02',
    kind: 'minor',
    titleKey: 'history.iron.title',
    summaryKey: 'history.iron.summary',
    pointKeys: ['history.iron.p1'],
  },
  {
    id: 'carousel',
    date: '2026-12-01',
    kind: 'minor',
    titleKey: 'history.carousel.title',
    summaryKey: 'history.carousel.summary',
    pointKeys: ['history.carousel.p1'],
  },
  {
    id: 'pixel',
    date: '2026-11-30',
    kind: 'minor',
    titleKey: 'history.pixel.title',
    summaryKey: 'history.pixel.summary',
    pointKeys: ['history.pixel.p1', 'history.pixel.p2', 'history.pixel.p3'],
  },
  {
    id: 'first',
    versionKey: 'history.first',
    date: '2026-11-28',
    kind: 'major',
    titleKey: 'history.first.title',
    summaryKey: 'history.first.summary',
    pointKeys: ['history.first.p1'],
  },
];

/* A small original shield-and-cross emblem for the panel header. */
const EMBLEM = `
<svg viewBox="0 0 40 44" role="presentation" focusable="false" aria-hidden="true">
  <path d="M20 2 L36 8 V22 C36 32 29 39 20 42 C11 39 4 32 4 22 V8 Z"
        fill="none" stroke="currentColor" stroke-width="2"/>
  <path d="M20 9 V33 M12 17 H28" stroke="currentColor" stroke-width="3"/>
  <path d="M20 5 L22 8 L20 11 L18 8 Z" fill="currentColor"/>
</svg>`;

function formatDate(iso) {
  if (!iso) return t('history.dateUnknown');
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return t('history.dateUnknown');
  try {
    return new Intl.DateTimeFormat(locale(), {
      calendar: 'gregory',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);
  } catch {
    return iso;
  }
}

function kindLabel(release) {
  if (release.current) return t('history.current');
  return release.kind === 'major' ? t('history.major') : t('history.minor');
}

export function openVersionHistory() {
  openModal((box, close) => {
    box.classList.add('history-modal');
    box.setAttribute('aria-labelledby', 'version-history-title');

    const head = el('header', { class: 'history-head' },
      el('div', { class: 'history-heading' },
        el('span', { class: 'history-emblem', 'aria-hidden': 'true', html: EMBLEM }),
        el('div', { class: 'history-heading-text' },
          el('p', { class: 'history-eyebrow', text: t('history.eyebrow') }),
          el('h2', { class: 'history-title', id: 'version-history-title', text: t('history.title') }),
          el('p', { class: 'history-sub', text: t('history.subtitle') }),
        ),
      ),
      el('button', {
        class: 'icon-btn plain history-close',
        type: 'button',
        'aria-label': t('action.close'),
        title: t('action.close'),
        onClick: close,
      }, icon('close')),
    );

    const timeline = el('ol', { class: 'history-timeline' },
      ...RELEASES.map((release) => {
        const badge = release.version
          ? el('span', { class: 'history-version', text: release.version })
          : release.versionKey
            ? el('span', { class: 'history-version', text: t(release.versionKey) })
            : null;

        return el('li', {
          class: `history-entry ${release.kind}${release.current ? ' current' : ''}`,
        },
          el('div', { class: 'history-marker', 'aria-hidden': 'true' },
            el('span', { class: 'history-dot' }),
          ),
          el('article', { class: 'history-card' },
            el('div', { class: 'history-meta' },
              badge,
              el('span', { class: 'history-kind', text: kindLabel(release) }),
              el('time', {
                class: 'history-date',
                datetime: release.date || '',
                text: formatDate(release.date),
              }),
            ),
            el('h3', { text: t(release.titleKey) }),
            el('p', { text: t(release.summaryKey) }),
            release.sections
              ? el('div', { class: 'history-sections' },
                ...release.sections.map((section) => el('section', { class: 'history-section' },
                  el('h4', { class: 'history-section-title', text: t(section.titleKey) }),
                  el('ul', { class: 'history-points' },
                    ...section.pointKeys.map((key) => el('li', { text: t(key) })),
                  ),
                )),
              )
              : (release.pointKeys && release.pointKeys.length)
                ? el('ul', { class: 'history-points' },
                  ...release.pointKeys.map((key) => el('li', { text: t(key) })),
                )
                : null,
          ),
        );
      }),
    );

    const scroll = el('div', { class: 'history-scroll' },
      timeline,
      el('p', { class: 'history-note', text: t('history.note') }),
    );

    box.appendChild(el('div', { class: 'history-shell' }, head, scroll));
  });
}
