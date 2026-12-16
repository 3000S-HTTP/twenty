/**
 * Realtime messaging. Uses Server-Sent Events when the backend supports it
 * (the local Node server) and transparently falls back to polling when the
 * deployment does not (Cloudflare Pages Functions cannot hold a stream open).
 */

import { emit } from './store.js';

export const realtime = { polling: false, connected: false };

function parse(event) {
  try {
    return JSON.parse(event.data);
  } catch {
    return null;
  }
}

/** @returns {() => void} a cleanup function that stops all activity. */
export function startRealtime({ onMessage, onPost, onNotification, stream = true } = {}) {
  let pollTimer = null;
  let source = null;
  let stopped = false;
  const tick = () => {
    if (!stopped && document.visibilityState !== 'hidden' && navigator.onLine !== false) emit('tick');
  };
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('online', tick);

  const beginPolling = () => {
    if (pollTimer || stopped) return;
    realtime.polling = true;
    realtime.connected = false;
    pollTimer = setInterval(tick, 5000);
    tick();
  };

  if (!stream) {
    // This deployment has no streaming endpoint (Cloudflare); poll instead.
    beginPolling();
  } else {
    try {
      source = new EventSource('/api/events');
    } catch {
      beginPolling();
    }
  }

  if (source) {
    source.addEventListener('ready', () => {
      realtime.connected = true;
      realtime.polling = false;
      tick();
    });
    source.addEventListener('message', (event) => {
      const data = parse(event);
      if (data && onMessage) onMessage(data);
    });
    source.addEventListener('post', (event) => {
      const data = parse(event);
      if (data && onPost) onPost(data);
    });
    source.addEventListener('notification', (event) => {
      const data = parse(event);
      if (data && onNotification) onNotification(data);
    });
    // Fine-grained direct-message signals. The messages view listens for these
    // through the shared event bus, so read, typing and reaction changes arrive
    // without waiting for the next poll.
    for (const name of ['read', 'typing', 'message:reaction']) {
      source.addEventListener(name, (event) => {
        const data = parse(event);
        if (data) emit(`sse:${name}`, data);
      });
    }
    source.onerror = () => {
      // Streaming unsupported or dropped — switch to polling.
      try { source.close(); } catch { /* ignore */ }
      source = null;
      beginPolling();
    };
  }

  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', tick);
    window.removeEventListener('online', tick);
    if (pollTimer) clearInterval(pollTimer);
    if (source) {
      try { source.close(); } catch { /* ignore */ }
    }
    realtime.polling = false;
    realtime.connected = false;
  };
}
