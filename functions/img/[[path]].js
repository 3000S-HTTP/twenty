/** Serves uploaded images, audio and videos straight out of D1 (no R2, so no
 *  card required).
 *
 *  Files larger than one D1 row are stored as ordered upload_parts. A Range
 *  request (video/audio seeking) reads only the parts that overlap the
 *  requested byte range instead of loading and joining the whole file. */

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
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return { type: 'unsatisfiable' };
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : total - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= total) {
    return { type: 'unsatisfiable' };
  }
  return { type: 'range', start, end: Math.min(end, total - 1) };
}

/** Read only the parts that cover [start, end] (inclusive) and assemble just
 *  that slice. `meta` is the ordered [{ part, len }] list from upload_parts. */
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
    wanted.push({ part: Number(item.part), partStart, len });
  }
  const out = new Uint8Array(end - start + 1);
  if (!wanted.length) return out;
  const first = wanted[0].part;
  const last = wanted[wanted.length - 1].part;
  const rows = await env.DB
    .prepare('SELECT part, bytes FROM upload_parts WHERE key = ? AND part BETWEEN ? AND ? ORDER BY part')
    .bind(key, first, last)
    .all();
  const byPart = new Map();
  for (const row of rows.results || []) {
    const bytes = toBytes(row.bytes);
    if (bytes) byPart.set(Number(row.part), bytes);
  }
  let cursor = 0;
  for (const item of wanted) {
    const chunk = byPart.get(item.part);
    if (!chunk) continue;
    const sliceStart = Math.max(0, start - item.partStart);
    const sliceEnd = Math.min(chunk.byteLength, end - item.partStart + 1);
    if (sliceEnd <= sliceStart) continue;
    const piece = chunk.subarray(sliceStart, sliceEnd);
    out.set(piece, cursor);
    cursor += piece.byteLength;
  }
  return cursor === out.byteLength ? out : out.subarray(0, cursor);
}

export async function onRequest({ request, env, params }) {
  const key = Array.isArray(params.path) ? params.path.join('/') : params.path;
  if (!key) return new Response('Not found', { status: 404 });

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
  const parsed = parseRange(rangeHeader, total);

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
  } else {
    body = await readPartsRange(env, key, meta, start, end);
  }
  return new Response(body, { status, headers });
}
