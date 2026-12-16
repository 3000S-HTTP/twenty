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
    state.conversations = [];
    state.notifications = [];
    state.unread = 0;
    state.notificationsUnread = 0;
  }
  state.user = user;
  emit('user', user);
}

let accountEpoch = 0;
let conversationsRequest = null;
let notificationsRequest = null;

export async function refreshConversations() {
  if (!state.user) return;
  if (conversationsRequest) return conversationsRequest;
  const epoch = accountEpoch;
  const pending = (async () => {
  try {
    const { conversations } = await api.conversations();
    if (epoch !== accountEpoch) return;
    state.conversations = conversations;
    state.unread = conversations.reduce((total, conversation) => total + (conversation.unread || 0), 0);
    emit('conversations', conversations);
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
    state.notifications = notifications;
    state.notificationsUnread = unread || 0;
    emit('notifications', notifications);
  } catch {
    /* transient; the next tick will retry */
  }
  })();
  notificationsRequest = pending;
  await pending;
  if (notificationsRequest === pending) notificationsRequest = null;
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
