/**
 * Client-side Web Push glue.
 *
 * Registers the push-only service worker, reports the real permission and
 * subscription state, and subscribes or unsubscribes only after the person
 * taps the Settings switch/button (Safari, and iOS in particular, require a
 * user gesture to request permission). It never asks for permission
 * automatically when the app opens.
 */

import { api } from './api.js';

const SW_URL = '/sw.js';
const SW_SCOPE = '/';

export const pushSupported =
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  typeof window !== 'undefined' &&
  'PushManager' in window &&
  'Notification' in window;

export const DEFAULT_PUSH_PREFERENCES = {
  messages: true,
  comments: true,
  friends: true,
  windowOfDay: true,
  rollDeveloped: true,
  preview: false,
  lang: 'en',
};

let registrationPromise = null;
// Cache the VAPID public key fetched during the status check, so the tap that
// enables notifications does not have to make a network request between
// asking for permission and subscribing — iOS/Safari is strict about keeping
// both inside the same user gesture.
let cachedPublicKey = null;

export function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return Promise.resolve(null);
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker
      .register(SW_URL, { scope: SW_SCOPE })
      // WebKit rejects subscribe() with InvalidStateError until a worker is
      // actually active, so wait for `ready`, not just registration.
      .then(() => navigator.serviceWorker.ready)
      .catch(() => {
        registrationPromise = null;
        return null;
      });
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

function currentLang() {
  try {
    return document.documentElement.lang || 'en';
  } catch {
    return 'en';
  }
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
    const { enabled, publicKey, devices } = await api.pushKey();
    status.configured = !!enabled;
    status.devices = Number(devices) || 0;
    if (enabled && publicKey) cachedPublicKey = publicKey;
  } catch {
    status.configured = false;
  }
  if (permission === 'granted' && !status.needsInstall) {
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

/** Request permission and subscribe in one tap. Never called automatically. */
export async function enablePush(lang = currentLang()) {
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
    try {
      const key = await api.pushKey();
      enabled = !!key.enabled;
      publicKey = key.publicKey;
      if (publicKey) cachedPublicKey = publicKey;
    } catch {
      return { ok: false, reason: 'failed' };
    }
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
    await api.pushSubscribe(sub.toJSON(), lang);
    return { ok: true, endpoint: sub.endpoint };
  } catch (error) {
    // The browser may still hold a subscription the server refused; report it
    // honestly instead of claiming success.
    return { ok: false, reason: 'failed', message: error && error.message };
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
 * Remove this device from the signed-in account on logout, without revoking
 * the browser subscription. The next account that signs in can re-attach the
 * same endpoint after its own explicit grant; the signed-out account stops
 * receiving notifications on this device immediately.
 */
export async function detachPushSubscription() {
  if (!pushSupported) return;
  try {
    // Look up an existing registration only; logging out must not install a
    // worker on a device that never opted in.
    const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) await api.pushUnsubscribe(sub.endpoint);
  } catch {
    /* Best effort: logout must still succeed. */
  }
}

/**
 * Re-register an existing browser subscription with the signed-in account and
 * pass the current UI language (idempotent). Never asks for permission and
 * never creates a subscription on its own: turning notifications on for a
 * device is always an explicit tap in Settings.
 */
export async function syncPushSession(lang = currentLang()) {
  if (!pushSupported || Notification.permission !== 'granted') return;
  if (isIos() && !isStandalone()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return;
    await api.pushSubscribe(sub.toJSON(), lang);
  } catch {
    /* transient; the settings screen reports the real state next time */
  }
}

export async function loadPushPreferences() {
  const { preferences } = await api.pushPreferences();
  return { ...DEFAULT_PUSH_PREFERENCES, ...(preferences || {}) };
}

export async function savePushPreferences(next) {
  const { preferences } = await api.setPushPreferences(next);
  return { ...DEFAULT_PUSH_PREFERENCES, ...(preferences || {}) };
}

/** Subscribe to "navigate to this URL" messages coming from a tapped push. */
export function onPushNavigate(handler) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {};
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
