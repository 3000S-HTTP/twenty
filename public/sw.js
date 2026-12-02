/* twenty service worker — Web Push only.
 *
 * Deliberately small: it handles incoming push messages, opens the right
 * conversation when a notification is tapped, and renews a subscription when
 * the browser rotates it. It performs no caching and no offline work, so a
 * normal deployment can never serve stale app code.
 */

/* global self, clients */

const DEFAULT_ICON = '/icons/icon-192.png';
const DEFAULT_BADGE = '/icons/icon-32.png';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function base64UrlToUint8Array(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = text + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * True only when a *currently visible* app window is already showing this exact
 * conversation. This deliberately checks the live clients instead of a value
 * kept in memory: a stale flag used to suppress notifications long after the
 * chat had been closed, which made messages silently never notify.
 */
async function conversationIsOnScreen(conversationId) {
  if (!conversationId) return false;
  const check = (async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    return windows.some((client) => {
      if (client.visibilityState !== 'visible') return false;
      try {
        return new URL(client.url).hash === `#/messages/${conversationId}`;
      } catch {
        return false;
      }
    });
  })().catch(() => false);
  // Never let a slow client lookup hold up (or swallow) the notification.
  return Promise.race([
    check,
    new Promise((resolve) => setTimeout(() => resolve(false), 1200)),
  ]);
}

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }

  const conversationId = payload.conversationId == null ? null : Number(payload.conversationId) || null;
  const title = payload.title || 'twenty';
  const url = payload.url || (conversationId ? `/#/messages/${conversationId}` : '/');
  const options = {
    body: payload.body || 'New message',
    icon: payload.icon || DEFAULT_ICON,
    badge: payload.badge || DEFAULT_BADGE,
    tag: payload.tag || 'twenty-message',
    renotify: !!payload.renotify,
    data: { url, conversationId },
  };

  event.waitUntil((async () => {
    // Already reading this chat in a visible window — the page handles it.
    if (conversationId && (await conversationIsOnScreen(conversationId))) return;
    try {
      await self.registration.showNotification(title, options);
    } catch {
      // Fall back to the minimum required options so a bad icon or data field
      // can never swallow the notification entirely.
      try {
        await self.registration.showNotification(title, { body: options.body, tag: options.tag });
      } catch {
        /* Nothing else we can do here. */
      }
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = data.url || '/';

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const target = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (target) {
      // Focus the existing app and ask it to navigate, so no duplicate tab.
      await target.focus();
      target.postMessage({ type: 'navigate', url });
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});

// The browser replaced the subscription (e.g. after a push service reset). If
// permission is still granted, re-subscribe and re-register it on the server.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const response = await fetch('/api/push/key', { credentials: 'same-origin' });
      const data = await response.json();
      if (!data || !data.publicKey) return;
      const subscription = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(data.publicKey),
      });
      const json = subscription.toJSON ? subscription.toJSON() : {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: btoa(String.fromCharCode(...new Uint8Array(subscription.getKey('p256dh'))))
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
          auth: btoa(String.fromCharCode(...new Uint8Array(subscription.getKey('auth'))))
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
        },
      };
      await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
    } catch {
      /* Permission may have been revoked; the app re-checks on next open. */
    }
  })());
});
