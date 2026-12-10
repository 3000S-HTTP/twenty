/**
 * A tiny Server-Sent Events hub. Each user may have several open tabs, so we
 * keep a set of response streams per user id.
 */
const clients = new Map();

export function subscribe(userId, res) {
  let set = clients.get(userId);
  if (!set) {
    set = new Set();
    clients.set(userId, set);
  }
  set.add(res);

  return () => {
    set.delete(res);
    if (set.size === 0) clients.delete(userId);
  };
}

function write(res, event, data) {
  try {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch {
    /* the stream is gone; the close handler will clean it up */
  }
}

export function sendTo(userId, event, data) {
  const set = clients.get(userId);
  if (!set) return;
  for (const res of set) write(res, event, data);
}

export function broadcast(event, data, { except } = {}) {
  for (const [userId, set] of clients) {
    if (except && userId === except) continue;
    for (const res of set) write(res, event, data);
  }
}

/** How many live SSE streams are open right now (across every user). Used only
 *  by the creator's read-only app-health panel. */
export function clientCount() {
  let total = 0;
  for (const set of clients.values()) total += set.size;
  return total;
}
