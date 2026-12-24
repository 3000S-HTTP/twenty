/**
 * Realtime messaging. Uses Server-Sent Events when the backend supports it
 * (the local Node server) and transparently falls back to polling when the
 * deployment does not (Cloudflare Pages Functions cannot hold a stream open).
 *
 * Polling is adaptive: it starts fast (5 s), backs off while the tab sits
 * idle (up to 60 s), and snaps back to the fast cadence whenever the visitor
 * interacts, returns to the tab or has an open chat (so conversations never
 * feel slower than before).
 */

import { emit } from './store.js';

export const realtime = { polling: false, connected: false };

const FAST_POLL_MS = 5000;
const MAX_POLL_MS = 60000;
const BACKOFF_FACTOR = 1.8;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'];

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
  let pollDueAt = 0;
  let pollDelay = FAST_POLL_MS;
  let polling = false;
  let source = null;
  let stopped = false;

  const canPoll = () => !stopped && document.visibilityState !== 'hidden' && navigator.onLine !== false;
  const chatOpen = () => document.body.classList.contains('chat-open');
  const emitTick = () => { if (canPoll()) emit('tick'); };

  const clearPollTimer = () => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
  };

  const schedulePoll = (delay) => {
    clearPollTimer();
    if (!polling || stopped) return;
    pollDelay = delay;
    pollDueAt = Date.now() + delay;
    pollTimer = setTimeout(runScheduledPoll, delay);
  };

  const runScheduledPoll = () => {
    pollTimer = null;
    if (!polling || stopped) return;
    emitTick();
    if (stopped || !polling) return;
    // An open conversation keeps the original 5 s rhythm; everywhere else the
    // interval stretches while no one is interacting with the app.
    const next = chatOpen() ? FAST_POLL_MS : Math.min(MAX_POLL_MS, Math.round(pollDelay * BACKOFF_FACTOR));
    schedulePoll(next);
  };

  /* Any sign of life returns to the fast cadence. If the pending poll is
   * further away than 5 s it is pulled forward; otherwise it is left alone so
   * scrolling does not postpone polling indefinitely. */
  const onActivity = () => {
    if (!polling || stopped) return;
    if (chatOpen()) {
      if (pollDelay !== FAST_POLL_MS || pollDueAt - Date.now() > FAST_POLL_MS) schedulePoll(FAST_POLL_MS);
      return;
    }
    if (pollDelay === FAST_POLL_MS) return;
    if (pollDueAt - Date.now() > FAST_POLL_MS) schedulePoll(FAST_POLL_MS);
    else pollDelay = FAST_POLL_MS;
  };

  const onWake = () => {
    if (stopped) return;
    if (document.visibilityState === 'hidden') return;
    if (!polling) {
      emitTick();
      return;
    }
    // Returning to the tab or regaining connectivity polls immediately, then
    // continues at the fast 5 s cadence before backing off again.
    clearPollTimer();
    pollDelay = FAST_POLL_MS;
    emitTick();
    if (!stopped && polling) schedulePoll(FAST_POLL_MS);
  };

  const onOnline = () => onWake();

  const beginPolling = () => {
    if (polling || stopped) return;
    polling = true;
    realtime.polling = true;
    realtime.connected = false;
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { capture: true, passive: true });
    }
    // First poll right away (the store skips it when a boot sync just ran),
    // then settle into the fast 5 s cadence before backing off.
    emitTick();
    if (!stopped && polling) schedulePoll(FAST_POLL_MS);
  };

  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('online', onOnline);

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
      emitTick();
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
    polling = false;
    document.removeEventListener('visibilitychange', onWake);
    window.removeEventListener('online', onOnline);
    for (const name of ACTIVITY_EVENTS) {
      window.removeEventListener(name, onActivity, { capture: true, passive: true });
    }
    clearPollTimer();
    if (source) {
      try { source.close(); } catch { /* ignore */ }
    }
    realtime.polling = false;
    realtime.connected = false;
  };
}
