import { api } from './api.js';
import { el, icon, clear, brandIcon, avatar, closeModals } from './ui.js';
import { state, setUser, navigate, on, emit, refreshConversations, refreshNotifications, refreshSync, clearRouteBindings } from './store.js';
import { startRealtime } from './realtime.js';
import { initPerf } from './perf.js';
import { t, getLang, formatNumber, applyDocumentLanguage } from './i18n.js';
import { initTheme } from './theme.js';
import { initDensity } from './density.js';
import { initContentTypography } from './text.js';
import { initSounds, playSound } from './sounds.js';
import { loadNotificationCategories, categoryEnabled, resetNotificationCategories } from './notif-prefs.js';
import { syncPushSession, detachPushSubscription, onPushNavigate } from './push.js';
import { themeCrest, themePersianBand, themeWoodcutBand, themeDoomBand } from './decor.js';
import { renderAuth } from './views/auth.js';
import { renderNotFound } from './views/notfound.js';
import { renderDeactivated } from './views/deactivated.js';
import { openAccountMenu } from './accounts.js';
import { mountFloatingPlayer } from './player.js';
import { APP_VERSION, openWhatsNew } from './whats-new.js';

const app = document.getElementById('app');

// Keep sign-in and Home free of editor, recorder and settings module downloads.
// Literal import() calls let the bundler split every view into its own chunk.
const LAZY_VIEWS = {
  feed: () => import('./views/feed.js').then((view) => view.renderFeed),
  create: () => import('./views/create.js').then((view) => view.renderCreate),
  messages: () => import('./views/messages.js').then((view) => view.renderMessages),
  profile: () => import('./views/profile.js').then((view) => view.renderProfile),
  post: () => import('./views/post.js').then((view) => view.renderPost),
  settings: () => import('./views/settings.js').then((view) => view.renderSettings),
  privacy: () => import('./views/privacy.js').then((view) => view.renderPrivacy),
  friends: () => import('./views/friends.js').then((view) => view.renderFriends),
  notifications: () => import('./views/notifications.js').then((view) => view.renderNotifications),
  hashtag: () => import('./views/hashtag.js').then((view) => view.renderHashtag),
  creator: () => import('./views/creator.js').then((view) => view.renderCreator),
  suspended: () => import('./views/suspended.js').then((view) => view.renderSuspended),
  window: () => import('./views/window.js').then((view) => view.renderWindow),
  flower: () => import('./views/flower.js').then((view) => view.renderFlower),
  garden: () => import('./views/flower.js').then((view) => view.renderGarden),
  roll: () => import('./views/roll.js').then((view) => view.renderRoll),
};
function lazyView(file) {
  return async (mount, options) => {
    const render = await LAZY_VIEWS[file]();
    if (mount.isConnected) return render(mount, options);
  };
}
const renderFeed = lazyView('feed');
const renderCreate = lazyView('create');
const renderMessages = lazyView('messages');
const renderProfile = lazyView('profile');
const renderPost = lazyView('post');
const renderSettings = lazyView('settings');
const renderPrivacy = lazyView('privacy');
const renderFriends = lazyView('friends');
const renderNotifications = lazyView('notifications');
const renderHashtag = lazyView('hashtag');
const renderCreator = lazyView('creator');
const renderSuspended = lazyView('suspended');
const renderWindow = lazyView('window');
const renderFlower = lazyView('flower');
const renderGarden = lazyView('garden');
const renderRoll = lazyView('roll');

const NAV = [
  { path: '/', labelKey: 'nav.home', icon: 'home', isActive: (p) => p === '/' },
  { path: '/settings', labelKey: 'nav.settings', icon: 'gear', isActive: (p) => p.startsWith('/settings') },
  { path: '/create', labelKey: 'nav.create', icon: 'imagePlus', isActive: (p) => p.startsWith('/create') },
  { path: '/messages', labelKey: 'nav.messages', icon: 'chat', isActive: (p) => p.startsWith('/messages'), badge: true },
  { path: '/profile', labelKey: 'nav.profile', icon: 'user', isActive: (p) => p.startsWith('/u/') || p.startsWith('/profile') || p.startsWith('/flower'), profile: true },
];

const AUTH_ROUTES = ['login', 'signup', 'forgot', 'reset'];

/* "What's new" is shown once per release. The acknowledged version is kept in
   localStorage for this device and, for signed-in accounts, in the account's
   release_views rows so other devices and sessions stay quiet too. */
const WHATS_NEW_KEY = 'twenty_whatsnew';
let whatsNewShowing = false;

/* Expose the single source of truth for the running version so the diagnostic
   panel reports the exact same number shown in About and What's New. */
globalThis.__TWENTY_VERSION__ = APP_VERSION;

let shellNavRefs = [];
let notifBadgeEl = null;
let currentPath = '/';
let stopRealtime = null;
let forceShell = false;

function parseHash() {
  const raw = (location.hash || '').replace(/^#/, '') || '/';
  const [pathPart, queryPart] = raw.split('?');
  const path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(queryPart || '') };
}

function currentScrollTop() {
  return Math.max(
    window.scrollY || 0,
    document.documentElement?.scrollTop || 0,
    document.body?.scrollTop || 0,
  );
}

function scrollHomeToTop(smooth) {
  try {
    window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
  } catch {
    window.scrollTo(0, 0);
  }
}

function isHomeActive() {
  return document.body.classList.contains('route-home') && parseHash().path === '/';
}

function buildNav(container) {
  const refs = [];
  for (const item of NAV) {
    const target = item.profile ? `/u/${encodeURIComponent(state.user.username)}` : item.path;
    const btn = el('button', {
      class: 'nav-item', type: 'button', 'aria-label': t(item.labelKey),
      onClick: () => {
        // Tapping the already-active Home tab never re-routes the view (that
        // would rebuild Station and restart nothing): it scrolls to the top
        // first, then refreshes on the next tap. Other tabs navigate as before.
        if (item.path === '/' && isHomeActive()) {
          if (currentScrollTop() > 0) {
            let smooth = true;
            try { smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* default smooth */ }
            scrollHomeToTop(smooth);
            return;
          }
          emit('home:refresh');
          return;
        }
        navigate(target);
      },
    },
      icon(item.icon),
      el('span', { text: t(item.labelKey) }),
      item.badge ? el('span', { class: 'badge', style: { display: 'none' } }, '0') : null,
    );
    container.appendChild(btn);
    refs.push({ item, btn });
  }
  return refs;
}

function renderShell() {
  clear(app);
  const desktopNav = el('nav', { class: 'main-nav', 'aria-label': t('nav.primary') });
  notifBadgeEl = el('span', { class: 'badge notif-badge', style: { display: 'none' } }, '0');
  const topbar = el('header', { class: 'topbar' },
    el('div', { class: 'topbar-inner' },
      el('a', { class: 'brand', href: '#/' },
        el('span', { class: 'logo-badge' }, brandIcon()),
        el('span', { class: 'brand-name', text: '.twenty' })),
      themeCrest(),
      desktopNav,
      el('div', { class: 'topbar-actions' },
        el('button', {
          class: 'icon-btn plain', type: 'button',
          'aria-label': t('nav.friends'), title: t('nav.friends'),
          onClick: () => navigate('/friends'),
        }, icon('people')),
        el('button', {
          class: 'icon-btn plain notif-btn', type: 'button',
          'aria-label': t('nav.notifications'), title: t('nav.notifications'),
          onClick: () => navigate('/notifications'),
        }, icon('bell'), notifBadgeEl),
        el('button', {
          class: 'icon-btn plain account-btn', type: 'button',
          'aria-label': t('accounts.switch'), title: t('accounts.switch'),
          onClick: () => openAccountMenu(),
        }, avatar(state.user, 26)),
      ),
    ),
    themePersianBand(),
    themeWoodcutBand(),
    themeDoomBand(),
  );
  // The floating music player lives inside the sticky top bar, outside every
  // routed view, so playback and queue survive navigation and shell rebuilds.
  mountFloatingPlayer(topbar);
  const main = el('main', { class: 'main', id: 'main', tabindex: '-1' });
  const mobileInner = el('div', { class: 'mobile-nav-inner' });
  const mobileNav = el('nav', { class: 'mobile-nav', 'aria-label': t('nav.primary') }, mobileInner);

  const shell = el('div', { class: 'app-shell' }, topbar, main, mobileNav);
  app.appendChild(shell);

  return { main, refs: [...buildNav(desktopNav), ...buildNav(mobileInner)] };
}

function ensureShell() {
  let main = document.getElementById('main');
  if (!main || forceShell) {
    forceShell = false;
    const created = renderShell();
    main = created.main;
    shellNavRefs = created.refs;
  }
  return main;
}

function updateNav(path) {
  for (const { item, btn } of shellNavRefs) {
    btn.classList.toggle('active', item.isActive(path));
    if (item.isActive(path)) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
    if (!item.badge) continue;
    const badge = btn.querySelector('.badge');
    if (!badge) continue;
    badge.textContent = formatNumber(state.unread);
    badge.style.display = state.unread > 0 ? '' : 'none';
  }
  updateNotifBadge();
}

function updateNotifBadge() {
  if (!notifBadgeEl) return;
  const count = state.notificationsUnread;
  notifBadgeEl.textContent = formatNumber(count);
  notifBadgeEl.style.display = count > 0 ? '' : 'none';
}

async function logout() {
  // Remove this device from the account before the session ends, so a shared
  // device stops receiving the signed-out account's notifications. The browser
  // subscription itself is kept for whoever signs in next.
  try {
    await detachPushSubscription();
  } catch {
    /* ignore */
  }
  try {
    await api.logout();
  } catch {
    /* ignore */
  }
  if (stopRealtime) stopRealtime();
  stopRealtime = null;
  setUser(null);
  state.conversations = [];
  state.unread = 0;
  state.notifications = [];
  state.notificationsUnread = 0;
  resetNotificationCategories();
  shellNavRefs = [];
  notifBadgeEl = null;
  if (location.hash && location.hash !== '#/') location.hash = '/';
  else route();
}

function syncPushForSession() {
  if (!state.user || state.user.deactivated || state.user.suspended) return;
  syncPushSession(getLang());
}

function startRealtimeSession() {
  if (stopRealtime) stopRealtime();
  stopRealtime = null;
  // Suspended accounts only reach their moderation screen; the stream would
  // be refused, so no reconnect or polling loop runs for them.
  if (state.user?.suspended) return;
  stopRealtime = startRealtime({
    stream: state.streaming,
    onMessage: (payload) => { if (categoryEnabled('dms')) playSound('message'); emit('message:new', payload); refreshConversations(); },
    onPost: (payload) => { if (payload && payload.post) emit('post:new', payload.post); },
    onNotification: () => { playSound('notification'); refreshNotifications(); },
  });
}

async function route() {
  const { path, parts, query } = parseHash();
  currentPath = path;
  closeModals();
  clearRouteBindings();
  // Views opt into a locked, full-height layout themselves; start clean so a
  // previous conversation can never leak that state into another route.
  document.body.classList.remove('chat-open');
  // Distraction-free reading is a per-visit toggle, never carried across routes.
  document.body.classList.remove('reading-focus');
  // Home alone suppresses the browser's own pull-to-refresh; clear it on every
  // other route (including auth and restricted screens).
  document.body.classList.remove('route-home');
  document.documentElement.classList.remove('route-home');
  // Persian Vintage uses a calm parchment ground on profile pages instead of
  // the tiled carpet used across the rest of the theme (see app.css). This is
  // presentation only — no stored preference or user data changes.
  document.body.classList.toggle(
    'route-profile',
    !!state.user && (parts[0] === 'u' || parts[0] === 'profile'),
  );

  if (!state.user) {
    clear(app);
    shellNavRefs = [];
    const mount = el('div');
    app.appendChild(mount);
    renderAuth(mount, { mode: parts[0], query });
    return;
  }

  // A temporarily deactivated account only sees the reactivation screen.
  if (state.user.deactivated) {
    clear(app);
    shellNavRefs = [];
    const mount = el('div');
    app.appendChild(mount);
    renderDeactivated(mount);
    return;
  }

  // A suspended account only sees the suspension screen with its moderation
  // history and appeals; every other API route is refused server-side.
  if (state.user.suspended) {
    clear(app);
    shellNavRefs = [];
    const mount = el('div');
    app.appendChild(mount);
    renderSuspended(mount);
    return;
  }

  // Adding another account keeps the current one signed in, so show the auth
  // screen even though someone is already active on this device.
  if (parts[0] === 'login' && query.get('add') === '1') {
    clear(app);
    shellNavRefs = [];
    const mount = el('div');
    app.appendChild(mount);
    renderAuth(mount, { mode: 'login', addAccount: true });
    return;
  }

  if (AUTH_ROUTES.includes(parts[0])) {
    history.replaceState(null, '', '#/');
    return route();
  }

  // Explore was folded into the home feed; keep old links working.
  if (parts[0] === 'explore') {
    history.replaceState(null, '', '#/');
    return route();
  }

  const outlet = ensureShell();
  document.body.classList.toggle('route-home', !parts[0]);
  document.documentElement.classList.toggle('route-home', !parts[0]);
  updateNav(path);
  clear(outlet);
  // Each visit owns its DOM. A slow renderer can only update its detached visit.
  const main = el('div', { class: 'route-view' });
  outlet.appendChild(main);
  window.scrollTo(0, 0);

  const [first, second] = parts;
  try {
    if (!first) return await renderFeed(main);
    if (first === 'window') return await renderWindow(main, { photoId: query.get('photo') });
    if (first === 'flower') return await renderFlower(main, { tab: query.get('tab') || undefined });
    if (first === 'roll') return await renderRoll(main);
    if (first === 'settings') return await renderSettings(main);
    if (first === 'privacy') return await renderPrivacy(main);
    if (first === 'create') return await renderCreate(main, { query });
    if (first === 'messages') return await renderMessages(main, { id: second });
    if (first === 'friends') return await renderFriends(main);
    if (first === 'notifications') return await renderNotifications(main);
    if (first === 'u') {
      const username = decodeURIComponent(second || state.user.username);
      if (parts[2] === 'garden') return await renderGarden(main, { username });
      return await renderProfile(main, { username });
    }
    if (first === 'profile') return await renderProfile(main, { username: state.user.username });
    if (first === 'p') return await renderPost(main, { id: second });
    if (first === 'tag') return await renderHashtag(main, { tag: second ? decodeURIComponent(second) : null });
    if (first === 'creator') return await renderCreator(main);
    return renderNotFound(main);
  } catch (error) {
    if (!main.isConnected) return;
    console.error(error);
    clear(main);
    renderNotFound(main, error);
  }
}

function releaseSeenRemotely() {
  const seen = state.user && state.user.releaseSeen;
  return Array.isArray(seen) && seen.includes(APP_VERSION);
}

/** Remember that the current release has been seen: on this device, and on the
 *  account (for signed-in users) so other devices and sessions stay quiet. */
function markReleaseSeen() {
  try { localStorage.setItem(WHATS_NEW_KEY, APP_VERSION); } catch { /* storage may be blocked */ }
  if (state.user) api.markReleaseSeen(APP_VERSION).catch(() => { /* best effort */ });
}

function maybeShowWhatsNew() {
  if (state.user && (state.user.deactivated || state.user.suspended)) return;
  let seen = null;
  try { seen = localStorage.getItem(WHATS_NEW_KEY); } catch { /* storage may be blocked */ }
  if (seen === APP_VERSION || releaseSeenRemotely() || whatsNewShowing) return;
  whatsNewShowing = true;

  /* Treat the announcement as seen the moment it is shown, so a refresh, a new
   * tab or a later login never repeats it — even if the visitor just navigates
   * away without pressing the button. */
  markReleaseSeen();

  openWhatsNew(APP_VERSION, { onClose: () => { whatsNewShowing = false; } });
}

async function boot() {
  initTheme();
  initDensity();
  initSounds();
  initPerf();
  applyDocumentLanguage();
  initContentTypography();

  try {
    const { user, realtime, releaseSeen } = await Promise.race([
      api.me(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('auth timeout')), 6000)),
    ]);
    state.streaming = realtime !== false;
    if (user && Array.isArray(releaseSeen)) user.releaseSeen = releaseSeen;
    setUser(user);
  } catch {
    /* Offline or slow — show the sign-in screen rather than a blank page. */
  }

  on('tick', () => { if (state.user) refreshSync(); });
  on('conversations', () => updateNav(currentPath));
  on('notifications', () => updateNotifBadge());
  on('authed', () => {
    startRealtimeSession();
    if (!state.user?.suspended) refreshSync({ fresh: true });
    else refreshNotifications();
    loadNotificationCategories();
    syncPushForSession();
    // Honor a deep link (for example a shared URL after an expired session);
    // otherwise the router falls back to the feed.
    route();
    maybeShowWhatsNew();
  });
  on('logout', logout);
  on('route', route);
  on('username', () => {
    /* A rename changes the author name on existing posts, comments and
     * conversations. Pull the fresh joins and repaint the current route so no
     * stale username lingers in cached views. */
    refreshSync({ fresh: true });
    forceShell = true;
    route();
  });
  on('lang', () => {
    applyDocumentLanguage();
    if (state.user) syncPushForSession();
    forceShell = true;
    route();
  });

  // A tapped notification asks the page to route to its target when the
  // worker could not navigate the window directly (older iOS builds).
  onPushNavigate((rawUrl) => {
    try {
      const target = new URL(rawUrl, location.href);
      if (target.origin !== location.origin) {
        location.href = target.href;
        return;
      }
      if (target.pathname !== location.pathname) {
        location.href = target.href;
        return;
      }
      const hash = target.hash || '#/';
      if (location.hash === hash) route();
      else location.hash = hash;
    } catch {
      /* Ignore malformed targets. */
    }
  });

  // The skip link targets in-page content, not a hash route — keep the router out of it.
  document.querySelector('.skip-link')?.addEventListener('click', (event) => {
    event.preventDefault();
    const target = document.getElementById('main');
    if (target) target.focus();
    else document.querySelector('#app input, #app button, #app a')?.focus();
  });

  window.addEventListener('hashchange', route);
  if (!location.hash) history.replaceState(null, '', '#/');

  if (state.user) {
    startRealtimeSession();
    if (!state.user.suspended) refreshSync({ fresh: true });
    else refreshNotifications();
    loadNotificationCategories();
    syncPushForSession();
  }
  route();
  /* One-time "What's new" pop-up for the current release. It is shown to every
   * visitor — signed in or not — exactly once per version, then remembered in
   * localStorage so refreshes, new sessions and later logins stay quiet. */
  maybeShowWhatsNew();
}

boot();
