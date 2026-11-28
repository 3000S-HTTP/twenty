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
  state.user = user;
  emit('user', user);
}

export async function refreshConversations() {
  if (!state.user) return;
  try {
    const { conversations } = await api.conversations();
    state.conversations = conversations;
    state.unread = conversations.reduce((total, conversation) => total + (conversation.unread || 0), 0);
    emit('conversations', conversations);
  } catch {
    /* transient; the next tick will retry */
  }
}

export async function refreshNotifications() {
  if (!state.user) return;
  try {
    const { notifications, unread } = await api.notifications();
    state.notifications = notifications;
    state.notificationsUnread = unread || 0;
    emit('notifications', notifications);
  } catch {
    /* transient; the next tick will retry */
  }
}

// Route-scoped subscriptions: cleared before each new view renders.
let routeCleanups = [];

export function bindRoute(event, fn) {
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
