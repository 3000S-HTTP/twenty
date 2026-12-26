/** Serves uploaded images, audio and videos straight out of D1 (no R2, so no
 *  card required).
 *
 *  Files larger than one D1 row are stored as ordered upload_parts. D1 returns
 *  BLOBs as number arrays, so one query that selects many parts can exceed
 *  D1's 50 MB response limit and the Worker's memory budget. Read requests
 *  therefore never touch more than one 1 MiB range of a file, and a full
 *  (no-Range) response streams one part per query instead of buffering the
 *  whole file in memory. */

/** Hard ceiling for a single Range response (and the bytes read from D1). */
const MAX_RANGE_BYTES = 1024 * 1024;

/** D1 can hand a BLOB back as an ArrayBuffer, a typed array, or a number array. */
function toBytes(value) {
  if (value == null) return null;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value);
  if (typeof value === 'string') {
    if (/^\d+(,\d+)*$/.test(value)) return Uint8Array.from(value.split(',').map(Number));
    return new TextEncoder().encode(value);
  }
  return null;
}

/** Parse a single-range `Range` header against a known total length.
 *  Malformed or multi-range headers are ignored (full 200 response). */
function parseRange(header, total) {
  if (!header) return { type: 'full' };
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return { type: 'full' };
  if (!match[1] && !match[2]) return { type: 'unsatisfiable' };
  let start;
  let end;
  let suffix = false;
  if (!match[1]) {
    const value = Number(match[2]);
    if (!Number.isFinite(value) || value <= 0) return { type: 'unsatisfiable' };
    start = Math.max(0, total - value);
    end = total - 1;
    suffix = true;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : total - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= total) {
    return { type: 'unsatisfiable' };
  }
  return { type: 'range', start, end: Math.min(end, total - 1), suffix };
}

/** Clamp a range to at most MAX_RANGE_BYTES. Open-ended/oversized requests keep
 *  their start, while oversized suffix ranges keep the final bytes. */
function clampRange(parsed) {
  if (parsed.type !== 'range') return parsed;
  if (parsed.end - parsed.start + 1 <= MAX_RANGE_BYTES) return parsed;
  if (parsed.suffix) {
    return { type: 'range', start: parsed.end - MAX_RANGE_BYTES + 1, end: parsed.end, suffix: true };
  }
  return { type: 'range', start: parsed.start, end: parsed.start + MAX_RANGE_BYTES - 1, suffix: false };
}

/** Read only the parts that cover [start, end] (inclusive) and assemble just
 *  that slice. Each query asks SQLite for the exact slice it needs, so even
 *  legacy 1.5 MB parts never hand the Worker more than the requested range. */
async function readPartsRange(env, key, meta, start, end) {
  let offset = 0;
  const wanted = [];
  for (const item of meta) {
    const len = Number(item.len) || 0;
    const partStart = offset;
    const partEnd = offset + len - 1;
    offset += len;
    if (len <= 0) continue;
    if (partEnd < start || partStart > end) continue;
    const sliceStart = Math.max(0, start - partStart);
    const sliceEnd = Math.min(len, end - partStart + 1);
    if (sliceEnd <= sliceStart) continue;
    wanted.push({ part: Number(item.part), sliceStart, sliceLen: sliceEnd - sliceStart });
  }
  const out = new Uint8Array(end - start + 1);
  let cursor = 0;
  for (const item of wanted) {
    const row = await env.DB
      .prepare('SELECT substr(bytes, ?, ?) AS bytes FROM upload_parts WHERE key = ? AND part = ?')
      .bind(item.sliceStart + 1, item.sliceLen, key, item.part)
      .first();
    const chunk = row ? toBytes(row.bytes) : null;
    if (!chunk || !chunk.byteLength) throw new Error('Upload bytes are incomplete.');
    const piece = chunk.byteLength > item.sliceLen ? chunk.subarray(0, item.sliceLen) : chunk;
    out.set(piece, cursor);
    cursor += piece.byteLength;
  }
  if (cursor !== out.byteLength) throw new Error('Upload bytes are incomplete.');
  return out;
}

/** Stream a full (no-Range) multipart upload one stored part per D1 query.
 *  Backpressure from the response body keeps at most one part in memory. */
function streamParts(env, key, meta) {
  let index = 0;
  return new ReadableStream({
    async pull(controller) {
      while (index < meta.length) {
        const item = meta[index];
        index += 1;
        const expected = Number(item.len) || 0;
        if (expected <= 0) continue;
        const row = await env.DB
          .prepare('SELECT bytes FROM upload_parts WHERE key = ? AND part = ?')
          .bind(key, Number(item.part))
          .first();
        const bytes = row ? toBytes(row.bytes) : null;
        if (!bytes || bytes.byteLength !== expected) {
          throw new Error('Upload bytes are incomplete.');
        }
        controller.enqueue(bytes);
        return;
      }
      controller.close();
    },
  });
}

export async function onRequest({ request, env, params }) {
  const key = Array.isArray(params.path) ? params.path.join('/') : params.path;
  if (!key) return new Response('Not found', { status: 404 });

  // Window of the Day photos removed by moderation (or deleted by the owner)
  // must never be served from the public image route. Moderation removals keep
  // the bytes so an accepted appeal can restore the same photo; an owner
  // delete removes the upload row entirely.
  if (key.startsWith('window_')) {
    try {
      const hidden = await env.DB.prepare(
        `SELECT 1 AS x FROM window_entries wp
          WHERE wp.image_key = ?
            AND (wp.deleted_at IS NOT NULL
                 OR EXISTS (SELECT 1 FROM window_removals wr WHERE wr.photo_id = wp.id AND wr.restored_at IS NULL))
          LIMIT 1`,
      ).bind(key).first();
      if (hidden) return new Response('Not found', { status: 404 });
    } catch {
      /* window tables not migrated yet: nothing to gate */
    }
  }

  // Roll of 20 frames stay private until the owner publishes the roll. The
  // public image route refuses every roll_ key unless its roll is published;
  // missing roll tables fail closed.
  if (key.startsWith('roll_')) {
    try {
      const published = await env.DB.prepare(
        `SELECT 1 AS x FROM roll_frames f
           JOIN rolls r ON r.id = f.roll_id
           JOIN posts p ON p.id = r.post_id
          WHERE f.image_key = ? AND r.status = 'published'
            AND NOT EXISTS (SELECT 1 FROM post_removals pr WHERE pr.post_id = p.id AND pr.restored_at IS NULL)
          LIMIT 1`,
      ).bind(key).first();
      if (!published) return new Response('Not found', { status: 404 });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  }

  const row = await env.DB.prepare('SELECT type, size, bytes FROM uploads WHERE key = ?').bind(key).first();
  if (!row) return new Response('Not found', { status: 404 });

  const direct = toBytes(row.bytes);
  const directBytes = direct && direct.byteLength > 0 ? direct : null;
  let meta = null;
  let total = 0;
  if (directBytes) {
    total = directBytes.byteLength;
  } else {
    // Anything over one D1 row is stored as ordered parts. Read only their
    // sizes first so a Range request can skip the parts it does not need.
    const partRows = await env.DB
      .prepare('SELECT part, length(bytes) AS len FROM upload_parts WHERE key = ? ORDER BY part')
      .bind(key)
      .all();
    meta = partRows.results || [];
    total = meta.reduce((sum, item) => sum + (Number(item.len) || 0), 0);
    if (!meta.length || total === 0) return new Response('Not found', { status: 404 });
  }

  const headers = new Headers();
  headers.set('content-type', row.type || 'application/octet-stream');
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('accept-ranges', 'bytes');

  const isHead = request && request.method === 'HEAD';
  const rangeHeader = request && request.headers.get('range');
  const parsed = clampRange(parseRange(rangeHeader, total));

  if (parsed.type === 'unsatisfiable') {
    headers.set('content-range', `bytes */${total}`);
    headers.set('content-length', '0');
    return new Response(null, { status: 416, headers });
  }

  const start = parsed.type === 'range' ? parsed.start : 0;
  const end = parsed.type === 'range' ? parsed.end : total - 1;
  const length = total === 0 ? 0 : end - start + 1;
  const status = parsed.type === 'range' ? 206 : 200;
  if (parsed.type === 'range') headers.set('content-range', `bytes ${start}-${end}/${total}`);
  headers.set('content-length', String(length));

  if (isHead || length === 0) return new Response(null, { status, headers });

  let body;
  if (directBytes) {
    body = directBytes.slice(start, end + 1);
  } else if (parsed.type === 'range') {
    body = await readPartsRange(env, key, meta, start, end);
  } else {
    body = streamParts(env, key, meta);
  }
  return new Response(body, { status, headers });
}
