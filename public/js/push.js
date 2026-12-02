/**
 * Client-side Web Push glue.
 *
 * Registers the service worker, reports the real permission/subscription state,
 * and subscribes or unsubscribes only after the person taps a button (Safari,
 * and iOS in particular, require a user gesture to request permission). It
 * never asks for permission automatically when the app opens.
 */

import { api } from './api.js';

const SW_URL = '/sw.js';
const SW_SCOPE = '/';

export const pushSupported =
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

let registrationPromise = null;
// Cache the VAPID public key fetched during the status check, so the tap that
// enables notifications does not have to make a network request between
// asking for permission and subscribing — iOS/Safari is strict about keeping
// both inside the same user gesture.
let cachedPublicKey = null;

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker
      .register(SW_URL, { scope: SW_SCOPE })
      // WebKit rejects subscribe() with InvalidStateError until a worker is
      // actually active, so wait for `ready`, not just registration.
      .then(() => navigator.serviceWorker.ready)
      .catch(() => null);
  }
  return registrationPromise;
}

export function isIos() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone() {
  if (typeof window === 'undefined') return false;
  const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  return !!standalone || window.navigator.standalone === true;
}

function urlBase64ToUint8Array(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = text + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * The current, *real* notification state. `subscribed` reflects the browser's
 * PushManager, not a saved flag, so it stays correct after the browser rotates
 * or drops a subscription.
 */
export async function pushStatus() {
  const supported = pushSupported;
  const permission = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  const status = {
    supported,
    permission,
    subscribed: false,
    devices: 0,
    standalone: isStandalone(),
    ios: isIos(),
    needsInstall: isIos() && !isStandalone(),
    configured: true,
  };
  if (!supported) return status;
  try {
    const { enabled, publicKey } = await api.pushKey();
    status.configured = !!enabled;
    if (enabled && publicKey) cachedPublicKey = publicKey;
  } catch {
    status.configured = false;
  }
  if (permission === 'granted') {
    try {
      const reg = await registerServiceWorker();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      status.subscribed = !!sub;
    } catch {
      status.subscribed = false;
    }
  }
  return status;
}

/**
 * Request permission and subscribe in one tap. Returns a small result object
 * with a machine-readable `reason` so the UI can explain what happened.
 */
export async function enablePush() {
  if (!pushSupported) return { ok: false, reason: 'unsupported' };
  let permission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    permission = 'denied';
  }
  if (permission !== 'granted') return { ok: false, reason: permission === 'denied' ? 'denied' : 'dismissed' };

  const reg = await registerServiceWorker();
  if (!reg) return { ok: false, reason: 'unsupported' };

  // Prefer the key cached during the status check so nothing is awaited
  // between permission and subscribe on iOS.
  let publicKey = cachedPublicKey;
  let enabled = !!publicKey;
  if (!publicKey) {
    const key = await api.pushKey();
    enabled = !!key.enabled;
    publicKey = key.publicKey;
  }
  if (!enabled || !publicKey) return { ok: false, reason: 'not-configured' };

  try {
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await api.pushSubscribe(sub.toJSON());
    return { ok: true, endpoint: sub.endpoint };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** Unsubscribe this device and remove it from the server. */
export async function disablePush() {
  if (!pushSupported) return { ok: true };
  try {
    const reg = await registerServiceWorker();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      try {
        await api.pushUnsubscribe(sub.endpoint);
      } catch {
        /* Even if the server call fails, stop local delivery. */
      }
      await sub.unsubscribe();
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * Re-register an existing subscription with the server (idempotent), and quietly
 * re-subscribe when WebKit has revoked it. iOS never fires
 * `pushsubscriptionchange`, so without this a revoked subscription would stay
 * dead until the person manually toggled notifications again.
 */
export async function syncPushSubscription() {
  if (!pushSupported || Notification.permission !== 'granted') return;
  try {
    const reg = await registerServiceWorker();
    if (!reg) return;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const key = cachedPublicKey || (await api.pushKey()).publicKey;
      if (!key) return;
      cachedPublicKey = key;
      // Permission is already granted, so no user gesture is required here.
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key),
      });
    }
    if (sub) await api.pushSubscribe(sub.toJSON());
  } catch {
    /* transient; the settings screen reports the real state next time */
  }
}

/** Tell the service worker which conversation is open and visible. */
let lastActiveConversation; // undefined = never reported, null = none open

function postActiveConversation() {
  if (!('serviceWorker' in navigator)) return;
  const controller = navigator.serviceWorker.controller;
  if (!controller) return;
  try {
    controller.postMessage({
      type: 'active-conversation',
      conversationId: lastActiveConversation == null ? null : Number(lastActiveConversation) || null,
    });
  } catch {
    /* ignore */
  }
}

export function setActiveConversation(id) {
  lastActiveConversation = id == null ? null : Number(id) || null;
  postActiveConversation();
}

// On the very first load the worker may not control the page yet. Replay the
// last known state once it takes control, so an open chat is still suppressed.
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (lastActiveConversation !== undefined) postActiveConversation();
  });
}

/** Subscribe to "navigate to this URL" messages coming from a tapped push. */
export function onPushNavigate(handler) {
  if (!('serviceWorker' in navigator)) return () => {};
  const listener = (event) => {
    const data = event.data || {};
    if (data.type === 'navigate' && data.url) handler(String(data.url));
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}

/** Ask the server to deliver a test notification to this account's devices. */
export async function sendTestPush() {
  return api.pushTest();
}
