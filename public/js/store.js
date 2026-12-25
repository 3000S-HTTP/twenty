/**
 * Shared client state with a tiny event bus.
 */

import { api } from './api.js';

export const state = {
  user: null,
  conversations: [],
  unread: 0,
  notifications: [],
  notificationsUnread: 0,
  streaming: true,
  // Daily Window badge piggybacked on the existing /api/sync poll:
  // { open, canSubmit } while the Window tables exist, otherwise null.
  window: null,
};

const handlers = new Map();

export function on(event, fn) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event).add(fn);
  return () => handlers.get(event)?.delete(fn);
}

export function emit(event, payload) {
  const set = handlers.get(event);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(payload);
    } catch (error) {
      console.error(error);
    }
  }
}

export function setUser(user) {
  if (state.user?.id !== user?.id) {
    accountEpoch += 1;
    conversationsRequest = null;
    notificationsRequest = null;
    syncRequest = null;
    lastSyncAt = 0;
    state.conversations = [];
    state.notifications = [];
    state.unread = 0;
    state.notificationsUnread = 0;
    state.window = null;
  }
  state.user = user;
  emit('user', user);
}

/** Update the Home header's Window of the Day dot without an extra request. */
export function setWindowBadge(badge) {
  const next = badge && typeof badge === 'object'
    ? { open: !!badge.open, canSubmit: !!badge.canSubmit }
    : null;
  const prev = state.window;
  if ((prev === null && next === null)
    || (prev && next && prev.open === next.open && prev.canSubmit === next.canSubmit)) return;
  state.window = next;
  emit('window', next);
}

let accountEpoch = 0;
let conversationsRequest = null;
let notificationsRequest = null;
let syncRequest = null;
let lastSyncAt = 0;

function applyConversations(conversations) {
  state.conversations = conversations;
  state.unread = conversations.reduce((total, conversation) => total + (conversation.unread || 0), 0);
  emit('conversations', conversations);
}

function applyNotifications(notifications, unread) {
  state.notifications = notifications;
  state.notificationsUnread = unread || 0;
  emit('notifications', notifications);
}

export async function refreshConversations() {
  if (!state.user) return;
  if (conversationsRequest) return conversationsRequest;
  const epoch = accountEpoch;
  const pending = (async () => {
  try {
    const { conversations } = await api.conversations();
    if (epoch !== accountEpoch) return;
    applyConversations(conversations);
  } catch {
    /* transient; the next tick will retry */
  }
  })();
  conversationsRequest = pending;
  await pending;
  if (conversationsRequest === pending) conversationsRequest = null;
}

export async function refreshNotifications() {
  if (!state.user) return;
  if (notificationsRequest) return notificationsRequest;
  const epoch = accountEpoch;
  const pending = (async () => {
  try {
    const { notifications, unread } = await api.notifications();
    if (epoch !== accountEpoch) return;
    applyNotifications(notifications, unread);
  } catch {
    /* transient; the next tick will retry */
  }
  })();
  notificationsRequest = pending;
  await pending;
  if (notificationsRequest === pending) notificationsRequest = null;
}

/** One poll request refreshes both the conversation list and notification
 *  badge. A sync that just completed is reused for a moment so a boot refresh
 *  followed immediately by the first poll tick does not fetch twice. */
export async function refreshSync({ fresh = false } = {}) {
  if (!state.user) return;
  if (syncRequest) return syncRequest;
  if (!fresh && Date.now() - lastSyncAt < 1000) return;
  const epoch = accountEpoch;
  const pending = (async () => {
  try {
    const data = await api.sync();
    if (epoch !== accountEpoch) return;
    lastSyncAt = Date.now();
    if (Array.isArray(data.conversations)) applyConversations(data.conversations);
    if (Array.isArray(data.notifications)) applyNotifications(data.notifications, data.unread);
    if ('window' in data) setWindowBadge(data.window);
  } catch {
    /* transient; the next tick will retry */
  }
  })();
  syncRequest = pending;
  await pending;
  if (syncRequest === pending) syncRequest = null;
}

// Route-scoped subscriptions: cleared before each new view renders.
let routeCleanups = [];

export function onRouteCleanup(fn) {
  routeCleanups.push(fn);
}

export function bindRoute(event, fn, owner) {
  if (owner && !owner.isConnected) return () => {};
  const off = on(event, fn);
  routeCleanups.push(off);
  return off;
}

export function clearRouteBindings() {
  for (const off of routeCleanups) off();
  routeCleanups = [];
}

export function navigate(path) {
  if (location.hash === `#${path}`) {
    emit('route', path);
    return;
  }
  location.hash = path;
}
