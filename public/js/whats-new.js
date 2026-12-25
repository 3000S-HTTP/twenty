/**
 * TWENTY release announcements ("What's new").
 *
 * One module owns the current application version and every release's
 * announcement, so a future 7.1 or 8.0 only needs a new entry here plus the
 * matching `whatsNew.<version>.*` translation keys — nothing else changes.
 *
 * The announcement is presentation-only: opening it never touches user data.
 */
import { el, icon, openModal } from './ui.js';
import { t } from './i18n.js';

/** The application version. Bump together with a new ANNOUNCEMENTS entry. */
export const APP_VERSION = '11';

/** Newest first. Each announcement has a heading, a lead line and feature groups. */
export const ANNOUNCEMENTS = {
  '11': {
    version: '11',
    headingKey: 'whatsNew.v11.heading',
    leadKey: 'whatsNew.v11.lead',
    groups: [
      { titleKey: 'history.v11.s1.title', items: [
        { icon: 'film', titleKey: 'whatsNew.v11.rollTitle', bodyKey: 'history.v11.s1.p1' },
        { icon: 'sparkle', titleKey: 'whatsNew.v11.darkroomTitle', bodyKey: 'history.v11.s1.p2' },
        { icon: 'image', titleKey: 'whatsNew.v11.filmStripTitle', bodyKey: 'history.v11.s1.p3' },
      ] },
      { titleKey: 'history.v11.s2.title', items: [
        { icon: 'images', titleKey: 'whatsNew.v11.carouselSwipeTitle', bodyKey: 'history.v11.s2.p1' },
        { icon: 'crop', titleKey: 'whatsNew.v11.carouselShapeTitle', bodyKey: 'history.v11.s2.p2' },
        { icon: 'click', titleKey: 'whatsNew.v11.carouselKeysTitle', bodyKey: 'history.v11.s2.p3' },
      ] },
    ],
  },
  '10.0.0.9': {
    version: '10.0.0.9',
    headingKey: 'whatsNew.v1009.heading',
    leadKey: 'whatsNew.v1009.lead',
    groups: [
      { titleKey: 'history.v1009.s1.title', items: [
        { icon: 'music', titleKey: 'whatsNew.v1009.dockTitle', bodyKey: 'history.v1009.s1.p1' },
        { icon: 'listOrdered', titleKey: 'whatsNew.v1009.queueTitle', bodyKey: 'history.v1009.s1.p2' },
      ] },
      { titleKey: 'history.v1009.s2.title', items: [
        { icon: 'volume', titleKey: 'whatsNew.v1009.oneSoundTitle', bodyKey: 'history.v1009.s2.p1' },
      ] },
    ],
  },
  '10.0.0.8': {
    version: '10.0.0.8',
    headingKey: 'whatsNew.v1008.heading',
    leadKey: 'whatsNew.v1008.lead',
    groups: [
      { titleKey: 'history.v1008.s1.title', items: [
        { icon: 'windowDay', titleKey: 'whatsNew.v1008.dailyTitle', bodyKey: 'history.v1008.s1.p1' },
        { icon: 'camera', titleKey: 'whatsNew.v1008.shareTitle', bodyKey: 'history.v1008.s1.p2' },
      ] },
      { titleKey: 'history.v1008.s2.title', items: [
        { icon: 'window', titleKey: 'whatsNew.v1008.buildingTitle', bodyKey: 'history.v1008.s2.p1' },
        { icon: 'shield', titleKey: 'whatsNew.v1008.moderationTitle', bodyKey: 'history.v1008.s2.p2' },
      ] },
    ],
  },
  '10.0.0.7': {
    version: '10.0.0.7',
    headingKey: 'whatsNew.v1007.heading',
    leadKey: 'whatsNew.v1007.lead',
    groups: [
      { titleKey: 'history.v1007.s1.title', items: [
        { icon: 'bell', titleKey: 'whatsNew.v1007.pushTitle', bodyKey: 'history.v1007.s1.p1' },
        { icon: 'switch', titleKey: 'whatsNew.v1007.typesTitle', bodyKey: 'history.v1007.s1.p2' },
        { icon: 'shield', titleKey: 'whatsNew.v1007.workerTitle', bodyKey: 'history.v1007.s1.p3' },
      ] },
    ],
  },
  '10.0.0.6': {
    version: '10.0.0.6',
    headingKey: 'whatsNew.v1006.heading',
    leadKey: 'whatsNew.v1006.lead',
    groups: [
      { titleKey: 'history.v1006.s1.title', items: [
        { icon: 'languages', titleKey: 'whatsNew.v1006.fontsTitle', bodyKey: 'history.v1006.s1.p1' },
      ] },
      { titleKey: 'history.v1006.s2.title', items: [
        { icon: 'activity', titleKey: 'whatsNew.v1006.syncTitle', bodyKey: 'history.v1006.s2.p1' },
        { icon: 'sparkle', titleKey: 'whatsNew.v1006.viewsTitle', bodyKey: 'history.v1006.s2.p2' },
      ] },
      { titleKey: 'history.v1006.s3.title', items: [
        { icon: 'server', titleKey: 'whatsNew.v1006.bundlesTitle', bodyKey: 'history.v1006.s3.p1' },
      ] },
    ],
  },
  '10.0.0.5': {
    version: '10.0.0.5',
    headingKey: 'whatsNew.v1005.heading',
    leadKey: 'whatsNew.v1005.lead',
    groups: [
      { titleKey: 'history.v1005.s1.title', items: [
        { icon: 'upload', titleKey: 'whatsNew.v1005.uploadsTitle', bodyKey: 'history.v1005.s1.p1' },
        { icon: 'file', titleKey: 'whatsNew.v1005.chunksTitle', bodyKey: 'history.v1005.s1.p2' },
      ] },
      { titleKey: 'history.v1005.s2.title', items: [
        { icon: 'video', titleKey: 'whatsNew.v1005.thumbnailsTitle', bodyKey: 'history.v1005.s2.p2' },
        { icon: 'play', titleKey: 'whatsNew.v1005.streamingTitle', bodyKey: 'history.v1005.s2.p1' },
      ] },
      { titleKey: 'history.v1005.s3.title', items: [
        { icon: 'music', titleKey: 'whatsNew.v1005.clocksTitle', bodyKey: 'history.v1005.s3.p1' },
      ] },
    ],
  },
  '10.0.0.4': {
    version: '10.0.0.4',
    headingKey: 'whatsNew.v1004.heading',
    leadKey: 'whatsNew.v1004.lead',
    groups: [
      { titleKey: 'history.v1004.s1.title', items: [
        { icon: 'theme', titleKey: 'whatsNew.v1004.chromeTitle', bodyKey: 'history.v1004.s1.p1' },
      ] },
      { titleKey: 'history.v1004.s2.title', items: [
        { icon: 'star2', titleKey: 'whatsNew.v1004.iconsTitle', bodyKey: 'history.v1004.s2.p1' },
      ] },
      { titleKey: 'history.v1004.s3.title', items: [
        { icon: 'moon', titleKey: 'whatsNew.v1004.doomTitle', bodyKey: 'history.v1004.s3.p1' },
      ] },
    ],
  },
  '10.0.0.3': {
    version: '10.0.0.3',
    headingKey: 'whatsNew.v1003.heading',
    leadKey: 'whatsNew.v1003.lead',
    groups: [
      { titleKey: 'history.v1003.s1.title', items: [
        { icon: 'video', titleKey: 'whatsNew.v1003.compressTitle', bodyKey: 'history.v1003.s1.p1' },
      ] },
      { titleKey: 'history.v1003.s2.title', items: [
        { icon: 'play', titleKey: 'whatsNew.v1003.loadingTitle', bodyKey: 'history.v1003.s2.p1' },
      ] },
      { titleKey: 'history.v1003.s3.title', items: [
        { icon: 'music', titleKey: 'whatsNew.v1003.musicTitle', bodyKey: 'history.v1003.s3.p1' },
      ] },
      { titleKey: 'history.v1003.s4.title', items: [
        { icon: 'shield', titleKey: 'whatsNew.v1003.doomTitle', bodyKey: 'history.v1003.s4.p1' },
      ] },
    ],
  },
  '10.0.0.2': {
    version: '10.0.0.2',
    headingKey: 'whatsNew.v1002.heading',
    leadKey: 'whatsNew.v1002.lead',
    groups: [
      { titleKey: 'history.v1002.s1.title', items: [
        { icon: 'upload', titleKey: 'whatsNew.v1002.libraryTitle', bodyKey: 'history.v1002.s1.p1' },
        { icon: 'listOrdered', titleKey: 'whatsNew.v1002.playlistTitle', bodyKey: 'history.v1002.s1.p2' },
      ] },
      { titleKey: 'history.v1002.s2.title', items: [
        { icon: 'video', titleKey: 'whatsNew.v1002.movTitle', bodyKey: 'history.v1002.s2.p1' },
      ] },
      { titleKey: 'history.v1002.s3.title', items: [
        { icon: 'home', titleKey: 'whatsNew.v1002.homeTitle', bodyKey: 'history.v1002.s3.p1' },
        { icon: 'volume', titleKey: 'whatsNew.v1002.soundTitle', bodyKey: 'history.v1002.s3.p2' },
      ] },
    ],
  },
  '10.0.0.1': {
    version: '10.0.0.1',
    headingKey: 'whatsNew.v1001.heading',
    leadKey: 'whatsNew.v1001.lead',
    groups: [
      { titleKey: 'history.v1001.s1.title', items: [
        { icon: 'video', titleKey: 'whatsNew.v1001.videoTitle', bodyKey: 'history.v1001.s1.p1' },
      ] },
      { titleKey: 'history.v1001.s2.title', items: [
        { icon: 'play', titleKey: 'whatsNew.v1001.stationTitle', bodyKey: 'history.v1001.s2.p1' },
      ] },
      { titleKey: 'history.v1001.s3.title', items: [
        { icon: 'music', titleKey: 'whatsNew.v1001.musicTitle', bodyKey: 'history.v1001.s3.p1' },
        { icon: 'volume', titleKey: 'whatsNew.v1001.musicBarTitle', bodyKey: 'history.v1001.s3.p2' },
      ] },
    ],
  },
  '10.0.0': {
    version: '10.0.0',
    headingKey: 'whatsNew.v10.heading',
    leadKey: 'whatsNew.v10.lead',
    groups: [
      { titleKey: 'history.v10.s1.title', items: [
        { icon: 'idcard', titleKey: 'whatsNew.v10.idcardTitle', bodyKey: 'history.v10.s1.p1' },
      ] },
      { titleKey: 'history.v10.s2.title', items: [
        { icon: 'quote', titleKey: 'whatsNew.v10.quoteTitle', bodyKey: 'history.v10.s2.p1' },
      ] },
      { titleKey: 'history.v10.s3.title', items: [
        { icon: 'pin', titleKey: 'whatsNew.v10.locationTitle', bodyKey: 'history.v10.s3.p1' },
      ] },
      { titleKey: 'history.v10.s4.title', items: [
        { icon: 'eye', titleKey: 'whatsNew.v10.presenceTitle', bodyKey: 'history.v10.s4.p1' },
      ] },
      { titleKey: 'history.v10.s5.title', items: [
        { icon: 'shield', titleKey: 'whatsNew.v10.sessionsTitle', bodyKey: 'history.v10.s5.p1' },
      ] },
    ],
  },
  '9': {
    version: '9',
    headingKey: 'whatsNew.v9.heading',
    leadKey: 'whatsNew.v9.lead',
    groups: [
      {
        titleKey: 'whatsNew.v9.gDna',
        items: [
          { icon: 'hash', titleKey: 'whatsNew.v9.dnaTitle', bodyKey: 'whatsNew.v9.dnaBody' },
        ],
      },
      {
        titleKey: 'whatsNew.v9.gWeather',
        items: [
          { icon: 'sun', titleKey: 'whatsNew.v9.weatherTitle', bodyKey: 'whatsNew.v9.weatherBody' },
        ],
      },
      {
        titleKey: 'whatsNew.v9.gMusic',
        items: [
          { icon: 'music', titleKey: 'whatsNew.v9.musicTitle', bodyKey: 'whatsNew.v9.musicBody' },
          { icon: 'play', titleKey: 'whatsNew.v9.musicPostTitle', bodyKey: 'whatsNew.v9.musicPostBody' },
        ],
      },
      {
        titleKey: 'whatsNew.v9.gPreviews',
        items: [
          { icon: 'link', titleKey: 'whatsNew.v9.previewsTitle', bodyKey: 'whatsNew.v9.previewsBody' },
          { icon: 'click', titleKey: 'whatsNew.v9.cardsTitle', bodyKey: 'whatsNew.v9.cardsBody' },
        ],
      },
      {
        titleKey: 'whatsNew.v9.gBrand',
        items: [
          { icon: 'star2', titleKey: 'whatsNew.v9.logoTitle', bodyKey: 'whatsNew.v9.logoBody' },
          { icon: 'sparkle', titleKey: 'whatsNew.v9.loaderTitle', bodyKey: 'whatsNew.v9.loaderBody' },
          { icon: 'image', titleKey: 'whatsNew.v9.iconsTitle', bodyKey: 'whatsNew.v9.iconsBody' },
        ],
      },
      {
        titleKey: 'whatsNew.v9.gThemes',
        items: [
          { icon: 'theme', titleKey: 'whatsNew.v9.lightTitle', bodyKey: 'whatsNew.v9.lightBody' },
          { icon: 'moon', titleKey: 'whatsNew.v9.bluecutTitle', bodyKey: 'whatsNew.v9.bluecutBody' },
          { icon: 'theme', titleKey: 'whatsNew.v9.contrastTitle', bodyKey: 'whatsNew.v9.contrastBody' },
        ],
      },
    ],
  },
  '7.0.5': {
    version: '7.0.5',
    headingKey: 'whatsNew.v705.heading',
    leadKey: 'whatsNew.v705.lead',
    groups: [
      {
        titleKey: 'whatsNew.v705.gThemes',
        items: [
          { icon: 'theme', titleKey: 'whatsNew.v705.prideTitle', bodyKey: 'whatsNew.v705.prideBody' },
        ],
      },
      {
        titleKey: 'whatsNew.v705.gLayout',
        items: [
          { icon: 'list', titleKey: 'whatsNew.v705.compactTitle', bodyKey: 'whatsNew.v705.compactBody' },
        ],
      },
      {
        titleKey: 'whatsNew.v705.gFixes',
        items: [
          { icon: 'sparkle', titleKey: 'whatsNew.v705.fixesTitle', bodyKey: 'whatsNew.v705.fixesBody' },
        ],
      },
    ],
  },
  '7.0': {
    version: '7.0',
    headingKey: 'whatsNew.v70.heading',
    leadKey: 'whatsNew.v70.lead',
    groups: [
      {
        titleKey: 'whatsNew.v70.gPosts',
        items: [
          { icon: 'compass', titleKey: 'whatsNew.v70.feedTitle', bodyKey: 'whatsNew.v70.feedBody' },
          { icon: 'eyeOff', titleKey: 'whatsNew.v70.spoilerTitle', bodyKey: 'whatsNew.v70.spoilerBody' },
          { icon: 'bookmark', titleKey: 'whatsNew.v70.contextTitle', bodyKey: 'whatsNew.v70.contextBody' },
          { icon: 'heart', titleKey: 'whatsNew.v70.likesTitle', bodyKey: 'whatsNew.v70.likesBody' },
          { icon: 'poll', titleKey: 'whatsNew.v70.insightsTitle', bodyKey: 'whatsNew.v70.insightsBody' },
        ],
      },
      {
        titleKey: 'whatsNew.v70.gTogether',
        items: [
          { icon: 'people', titleKey: 'whatsNew.v70.collabTitle', bodyKey: 'whatsNew.v70.collabBody' },
        ],
      },
      {
        titleKey: 'whatsNew.v70.gNotifs',
        items: [
          { icon: 'bell', titleKey: 'whatsNew.v70.notifTitle', bodyKey: 'whatsNew.v70.notifBody' },
          { icon: 'select', titleKey: 'whatsNew.v70.navTitle', bodyKey: 'whatsNew.v70.navBody' },
          { icon: 'languages', titleKey: 'whatsNew.v70.persianTitle', bodyKey: 'whatsNew.v70.persianBody' },
        ],
      },
    ],
  },
};

/** The announcement for the running version, or null when there is none. */
export function latestRelease() {
  return ANNOUNCEMENTS[APP_VERSION] || null;
}

/**
 * Open a release announcement (defaults to the current version). `onClose` runs
 * once when the dialog closes, however it was dismissed.
 */
export function openWhatsNew(version = APP_VERSION, { onClose } = {}) {
  const release = ANNOUNCEMENTS[version];
  if (!release) return null;
  return openModal((box, close) => {
    box.classList.add('whatsnew-modal');
    box.setAttribute('aria-labelledby', 'whatsnew-title');

    box.appendChild(el('div', { class: 'modal-head whatsnew-head' },
      el('h2', { class: 'whatsnew-title', id: 'whatsnew-title' },
        el('span', { class: 'whatsnew-badge', 'aria-hidden': 'true', text: `v${release.version}` }),
        el('span', { text: t(release.headingKey) }),
      ),
      el('button', {
        class: 'icon-btn plain', type: 'button',
        'aria-label': t('action.close'), title: t('action.close'), onClick: close,
      }, icon('close')),
    ));

    box.appendChild(el('p', { class: 'hint whatsnew-lead', text: t(release.leadKey) }));

    const body = el('div', { class: 'whatsnew-body' });
    for (const group of release.groups) {
      body.appendChild(el('section', { class: 'whatsnew-group' },
        el('h3', { class: 'whatsnew-group-title', text: t(group.titleKey) }),
        el('ul', { class: 'whatsnew-features' },
          ...group.items.map((item) => el('li', { class: 'whatsnew-feature' },
            el('span', { class: 'whatsnew-feature-icon' }, icon(item.icon, 'sm')),
            el('span', { class: 'whatsnew-feature-text' },
              el('b', { class: 'whatsnew-feature-title', text: t(item.titleKey) }),
              el('span', { class: 'whatsnew-feature-body', text: t(item.bodyKey) }),
            ),
          )),
        ),
      ));
    }
    box.appendChild(body);

    box.appendChild(el('div', { class: 'modal-actions whatsnew-actions' },
      el('button', { class: 'btn btn-primary', type: 'button', onClick: close },
        icon('check', 'sm'), t('whatsNew.ok')),
    ));
  }, { onClose });
}
