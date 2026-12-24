/* twenty service worker — Web Push only.
 *
 * Deliberately small: it handles incoming push messages, opens the right
 * screen when a notification is tapped, and renews a subscription when the
 * browser rotates it. It has no fetch handler and performs no caching or
 * offline work, so a deployment can never serve stale app code or keep stale
 * assets around.
 */

/* global self, clients */

const DEFAULT_ICON = '/icons/icon-192.png';
const DEFAULT_BADGE = '/icons/icon-32.png';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Clean up any caches left behind by much older releases; this worker
    // never writes to Cache Storage itself.
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch {
      /* Cache Storage may be unavailable. */
    }
    try {
      await self.clients.claim();
    } catch {
      /* ignore */
    }
  })());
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
 * conversation. Checks live clients instead of a value kept in memory, so a
 * closed chat or a stale tab can never silence notifications.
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

function isSafari() {
  const ua = (self.navigator && self.navigator.userAgent) || '';
  return /Safari/.test(ua) && !/Chrome|CriOS|Chromium|Edg|EdgiOS|Android|OPR|Firefox|FxiOS/.test(ua);
}

function isAbsoluteUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value);
}

/** Normalize either the declarative payload or the legacy flat payload. */
function readPush(event) {
  const fromDeclarative = (n) => {
    const data = n.data && typeof n.data === 'object' ? n.data : {};
    return {
      title: n.title || 'twenty',
      body: n.body || 'New message',
      tag: n.tag || 'twenty-notification',
      navigate: n.navigate || data.url || '/',
      lang: n.lang || '',
      dir: n.dir || '',
      data,
      conversationId: data.conversationId == null ? null : Number(data.conversationId) || null,
    };
  };

  // Mutable declarative push (Safari 18.4+): a proposed notification is attached.
  if (event.notification) return fromDeclarative(event.notification);

  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }

  // Declarative shape delivered to an older/other browser as a classic push.
  if (payload && payload.web_push === 8030 && payload.notification && typeof payload.notification === 'object') {
    return fromDeclarative(payload.notification);
  }

  // Legacy flat shape.
  return {
    title: payload.title || 'twenty',
    body: payload.body || 'New message',
    tag: payload.tag || 'twenty-notification',
    navigate: payload.url || '/',
    lang: payload.lang || '',
    dir: payload.dir || '',
    data: {
      conversationId: payload.conversationId,
      messageId: payload.messageId,
      url: payload.url,
    },
    conversationId: payload.conversationId == null ? null : Number(payload.conversationId) || null,
  };
}

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    const info = readPush(event);

    // Suppress only where it is safe: a visible chat with this conversation
    // already open on screen. On Safari, skipping showNotification is a
    // "silent push" and WebKit revokes the subscription after the third one,
    // so Safari must always display something. Chrome/Firefox tolerate it.
    if (info.conversationId && !isSafari() && (await conversationIsOnScreen(info.conversationId))) {
      return;
    }

    const data = info.data && typeof info.data === 'object'
      ? { ...info.data, url: info.navigate }
      : { url: info.navigate };
    const options = {
      body: info.body,
      icon: DEFAULT_ICON,
      badge: DEFAULT_BADGE,
      tag: info.tag,
      data,
    };
    if (info.lang) options.lang = info.lang;
    if (info.dir) options.dir = info.dir;
    // Safari 18.4+ opens this URL directly on tap (no notificationclick), but
    // only accepts an absolute URL.
    if (isAbsoluteUrl(info.navigate)) options.navigate = info.navigate;

    try {
      await self.registration.showNotification(info.title, options);
    } catch {
      // A bad option must never swallow the notification entirely.
      try {
        await self.registration.showNotification(info.title, { body: info.body, tag: info.tag });
      } catch {
        try {
          await self.registration.showNotification('twenty', { body: 'New message' });
        } catch {
          /* Nothing else we can do. */
        }
      }
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  // Some WebKit builds only process the click reliably with this call.
  if (typeof event.preventDefault === 'function') event.preventDefault();
  event.notification.close();
  const data = event.notification.data || {};
  const url = data.url || event.notification.navigate || '/';

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const target = windows.find((client) => {
      try {
        return new URL(client.url).origin === self.location.origin;
      } catch {
        return false;
      }
    });
    if (target) {
      await target.focus();
      // Navigate the existing window directly when supported; otherwise ask the
      // page to route. Avoids the iOS race where postMessage is dropped.
      if ('navigate' in target) {
        try {
          await target.navigate(url);
          return;
        } catch {
          /* fall through to postMessage */
        }
      }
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
