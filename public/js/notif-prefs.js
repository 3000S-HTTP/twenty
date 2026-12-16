/**
 * Notification categories (client side).
 *
 * Six categories mirror the server's set. The server is the source of truth and
 * enforces the row-based categories (friends, posts, comments, account,
 * system): switching a category off there stops new notifications of that type.
 * This module caches the choice for instant client-side decisions and also
 * gates Direct-Message in-app alerts (the incoming-message sound), which the
 * server does not record as notification rows.
 *
 * Switching a category off is NOT the same as muting a chat: a muted chat stops
 * its alerts for one conversation, while a category applies everywhere. Either
 * way the notification history and the message list are always preserved.
 */

import { api } from './api.js';
import { state } from './store.js';

export const NOTIFICATION_CATEGORIES = [
  { id: 'friends', icon: 'people', labelKey: 'notifcat.friends', hintKey: 'notifcat.friendsHint' },
  { id: 'dms', icon: 'chat', labelKey: 'notifcat.dms', hintKey: 'notifcat.dmsHint' },
  { id: 'posts', icon: 'heart', labelKey: 'notifcat.posts', hintKey: 'notifcat.postsHint' },
  { id: 'comments', icon: 'commentsOn', labelKey: 'notifcat.comments', hintKey: 'notifcat.commentsHint' },
  { id: 'account', icon: 'lock', labelKey: 'notifcat.account', hintKey: 'notifcat.accountHint' },
  { id: 'system', icon: 'sparkle', labelKey: 'notifcat.system', hintKey: 'notifcat.systemHint' },
];

function allOn() {
  const out = {};
  for (const category of NOTIFICATION_CATEGORIES) out[category.id] = true;
  return out;
}

let prefs = allOn();
let saveQueue = Promise.resolve();
let generation = 0;

/** A copy of the current categories (default: everything on). */
export function getNotificationCategories() {
  return { ...prefs };
}

/** Whether a category is currently enabled. Unknown ids are treated as on. */
export function categoryEnabled(id) {
  return prefs[id] !== false;
}

/** Pull the saved categories from the server into the cache. */
export async function loadNotificationCategories() {
  const account = state.user?.id;
  const token = ++generation;
  try {
    const { categories } = await api.notificationCategories();
    if (categories && token === generation && account === state.user?.id) prefs = { ...allOn(), ...categories };
  } catch {
    /* offline / older backend — keep what we have */
  }
  return { ...prefs };
}

/** Persist a partial change and update the cache from the server response. */
export async function saveNotificationCategories(next) {
  const account = state.user?.id;
  const save = saveQueue.then(async () => {
    if (account !== state.user?.id) return { ...prefs };
    ++generation;
    const merged = { ...prefs };
    for (const category of NOTIFICATION_CATEGORIES) {
      if (typeof next[category.id] === 'boolean') merged[category.id] = next[category.id];
    }
    const { categories } = await api.setNotificationCategories(merged);
    if (account === state.user?.id) prefs = { ...allOn(), ...(categories || merged) };
    return { ...prefs };
  });
  saveQueue = save.catch(() => {});
  return save;
}

/** Reset the cache (used on logout so the next account starts clean). */
export function resetNotificationCategories() {
  ++generation;
  saveQueue = Promise.resolve();
  prefs = allOn();
}
