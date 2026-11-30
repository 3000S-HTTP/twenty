/** Serves uploaded images straight out of D1 (no R2, so no card required). */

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

export async function onRequest({ request, env, params }) {
  const key = Array.isArray(params.path) ? params.path.join('/') : params.path;
  if (!key) return new Response('Not found', { status: 404 });

  const row = await env.DB.prepare('SELECT type, size, bytes FROM uploads WHERE key = ?').bind(key).first();
  if (!row) return new Response('Not found', { status: 404 });

  let body = toBytes(row.bytes);
  // Clips over one D1 row are stored as ordered parts; join them here.
  if ((!body || body.byteLength === 0) && typeof row.type === 'string' && row.type.startsWith('audio/')) {
    const parts = await env.DB.prepare('SELECT bytes FROM upload_parts WHERE key = ? ORDER BY part')
      .bind(key)
      .all();
    const chunks = (parts.results || []).map((part) => toBytes(part.bytes)).filter(Boolean);
    if (chunks.length) {
      const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      body = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }
  }
  if (!body || body.byteLength === 0) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  headers.set('content-type', row.type || 'application/octet-stream');
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('accept-ranges', 'bytes');
  headers.set('content-length', String(body.byteLength));

  // Audio elements seek with Range requests; serve 206 slices when asked.
  const total = body.byteLength;
  const range = request && request.headers.get('range');
  const match = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (match) {
    let start;
    let end;
    if (!match[1] && match[2]) {
      start = Math.max(0, total - Number(match[2]));
      end = total - 1;
    } else {
      start = Number(match[1] || 0);
      end = match[2] ? Number(match[2]) : total - 1;
    }
    if (start <= end && start < total) {
      end = Math.min(end, total - 1);
      headers.set('content-range', `bytes ${start}-${end}/${total}`);
      headers.set('content-length', String(end - start + 1));
      return new Response(body.slice(start, end + 1), { status: 206, headers });
    }
    headers.delete('content-length');
    headers.set('content-range', `bytes */${total}`);
    return new Response(null, { status: 416, headers });
  }

  return new Response(body, { headers });
}