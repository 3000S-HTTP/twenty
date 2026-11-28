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

export async function onRequest({ env, params }) {
  const key = Array.isArray(params.path) ? params.path.join('/') : params.path;
  if (!key) return new Response('Not found', { status: 404 });

  const row = await env.DB.prepare('SELECT type, bytes FROM uploads WHERE key = ?').bind(key).first();
  const body = row ? toBytes(row.bytes) : null;
  if (!body) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  headers.set('content-type', row.type || 'application/octet-stream');
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  headers.set('x-content-type-options', 'nosniff');

  return new Response(body, { headers });
}