/**
 * Pure Station timing helpers shared by the Node and Cloudflare backends and
 * mirrored in the browser player.
 *
 * The Station is not a live stream: every viewer computes the same position
 * from the creator's fixed `startedAt` timestamp, the server clock and the
 * ordered video durations. No per-viewer playback state is stored.
 */

/** Sum the positive, finite durations (seconds) of a video list. */
export function stationTotalDuration(durations) {
  let total = 0;
  for (const value of durations || []) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

/**
 * Compute where the loop is at a given server time.
 *
 * @param {object} input
 * @param {number} input.serverTime epoch ms
 * @param {number|null|undefined} input.startedAt epoch ms
 * @param {number[]} input.durations seconds, in Station order
 * @returns {{position:number,totalDuration:number,index:number,offset:number,elapsedMs:number}}
 *   `position` and `offset` are seconds; `index` is -1 for an empty/invalid Station.
 */
export function stationPosition({ serverTime, startedAt, durations } = {}) {
  const list = Array.isArray(durations) ? durations.map((value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }) : [];
  const totalDuration = stationTotalDuration(list);
  if (!list.length || totalDuration <= 0) {
    return { position: 0, totalDuration: 0, index: -1, offset: 0, elapsedMs: 0 };
  }
  // null/undefined/'' must not coerce to epoch 0 and look like a valid start.
  const start = startedAt === null || startedAt === undefined || startedAt === '' ? NaN : Number(startedAt);
  const now = serverTime === null || serverTime === undefined || serverTime === '' ? NaN : Number(serverTime);
  if (!Number.isFinite(start) || !Number.isFinite(now)) {
    return { position: 0, totalDuration, index: 0, offset: 0, elapsedMs: 0 };
  }
  const elapsedMs = Math.max(0, now - start);
  const position = ((elapsedMs / 1000) % totalDuration + totalDuration) % totalDuration;
  let cursor = 0;
  let index = list.length - 1;
  for (let i = 0; i < list.length; i += 1) {
    const duration = list[i];
    if (duration <= 0) continue;
    if (position < cursor + duration) {
      index = i;
      break;
    }
    cursor += duration;
  }
  if (index < 0) index = 0;
  // Recompute cursor for the chosen index (skips zero-duration entries cleanly).
  cursor = 0;
  for (let i = 0; i < index; i += 1) cursor += list[i];
  const offset = Math.min(Math.max(position - cursor, 0), list[index]);
  return {
    position,
    totalDuration,
    index,
    offset,
    elapsedMs,
  };
}
