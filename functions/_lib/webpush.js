/**
 * Tiny RFC 8291 (aes128gcm) Web Push sender.
 *
 * Uses only web-standard APIs that both the Cloudflare Workers runtime and
 * Node 22 expose — `crypto.subtle`, `fetch`, `TextEncoder`, `atob`/`btoa` — so
 * the exact same module powers the production Pages Function and the local Node
 * dev server. No third-party dependency, no paid push provider.
 *
 * The only server secret it needs is the VAPID private key. When the key is
 * missing, `loadVapid` returns null and every caller quietly skips sending,
 * so a deployment can keep working before push is configured.
 */

const encoder = new TextEncoder();

function base64UrlToBytes(value) {
  const text = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = text + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64Url(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(chunks) {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** HKDF-SHA256 (extract + expand) with a string/bytes info value. */
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

/**
 * Some runtimes return an ECDSA signature in ASN.1 DER form. ES256 in a JWT
 * needs the raw 64-byte r||s form, so normalise it when necessary.
 */
function ecdsaToRaw(signature) {
  const bytes = signature instanceof Uint8Array ? signature : new Uint8Array(signature);
  if (bytes.length === 64 || bytes[0] !== 0x30) return bytes;
  let offset = 2;
  if (bytes[1] & 0x80) offset = 2 + (bytes[1] & 0x7f);
  const readInt = () => {
    const length = bytes[offset + 1];
    let start = offset + 2;
    let end = start + length;
    // Strip a leading zero that DER adds to keep the integer positive.
    while (end - start > 32 && bytes[start] === 0) start += 1;
    const out = new Uint8Array(32);
    out.set(bytes.subarray(start, end), 32 - (end - start));
    offset = end;
    return out;
  };
  const r = readInt();
  const s = readInt();
  return concat([r, s]);
}

/**
 * Read and validate the VAPID configuration. `VAPID_PRIVATE_KEY` is a JSON JWK
 * string (it stays server-side in the Cloudflare secret store) and
 * `VAPID_PUBLIC_KEY` is the base64url uncompressed point shipped to browsers.
 */
export async function loadVapid(env) {
  const publicKey = String(env?.VAPID_PUBLIC_KEY || '').trim();
  const privateRaw = String(env?.VAPID_PRIVATE_KEY || '').trim();
  if (!publicKey || !privateRaw) return null;
  let jwk;
  try {
    jwk = JSON.parse(privateRaw);
  } catch {
    return null;
  }
  if (!jwk || jwk.kty !== 'EC' || !jwk.d || !jwk.x || !jwk.y) return null;
  try {
    const privateKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    );
    const subject = String(env?.VAPID_SUBJECT || 'mailto:creator@example.com').trim();
    return { publicKey, privateKey, subject };
  } catch {
    return null;
  }
}

async function vapidAuthHeader(vapid, endpoint) {
  const audience = new URL(endpoint).origin;
  const header = bytesToBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToBase64Url(encoder.encode(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: vapid.subject,
  })));
  const signingInput = `${header}.${claims}`;
  const signature = ecdsaToRaw(await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    vapid.privateKey,
    encoder.encode(signingInput),
  ));
  return `vapid t=${signingInput}.${bytesToBase64Url(signature)}, k=${vapid.publicKey}`;
}

/** Encrypt `payload` for one subscription using the aes128gcm scheme. */
async function encryptForSubscription(subscription, payload) {
  const clientPublic = base64UrlToBytes(subscription.p256dh);
  const authSecret = base64UrlToBytes(subscription.auth);
  if (clientPublic.length !== 65 || authSecret.length !== 16) {
    throw new Error('invalid subscription keys');
  }

  const serverKeys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeys.publicKey));

  const clientKey = await crypto.subtle.importKey(
    'raw',
    clientPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: clientKey },
    serverKeys.privateKey,
    256,
  ));

  const salt = crypto.getRandomValues(new Uint8Array(16));

  // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || 0x00 || ua || as)
  const ikm = await hkdf(
    authSecret,
    shared,
    concat([encoder.encode('WebPush: info'), new Uint8Array([0]), clientPublic, serverPublic]),
    32,
  );

  // CEK / nonce = HKDF(salt, ikm, "Content-Encoding: aes128gcm" || 0x00 [|| 0x02])
  const cek = await hkdf(
    salt,
    ikm,
    concat([encoder.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])]),
    16,
  );
  const nonce = await hkdf(
    salt,
    ikm,
    concat([encoder.encode('Content-Encoding: aes128gcm'), new Uint8Array([0, 2])]),
    12,
  );

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  // Single record: append the 0x02 padding delimiter that marks the last block.
  const plaintext = concat([encoder.encode(payload), new Uint8Array([2])]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce },
    aesKey,
    plaintext,
  ));

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096, false);
  const header = concat([salt, recordSize, new Uint8Array([serverPublic.length]), serverPublic]);
  return concat([header, cipher]);
}

async function sendToSubscription(subscription, payload, vapid) {
  let body;
  try {
    body = await encryptForSubscription(subscription, payload);
  } catch {
    return { status: 400, invalid: true };
  }
  const authorization = await vapidAuthHeader(vapid, subscription.endpoint);
  let response;
  try {
    response = await fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: '2419200',
        urgency: 'normal',
        authorization,
      },
      body,
    });
  } catch {
    return { status: 0, invalid: false };
  }
  const invalid = response.status === 404 || response.status === 410;
  return { status: response.status, invalid };
}

/**
 * Send the same JSON payload to every subscription owned by `userId` and
 * prune the ones the push service has retired. Never throws: a delivery
 * problem must not interrupt message storage or the sender's response.
 *
 * @param {{all:(sql:string, ...p:any[])=>any[], run:(sql:string, ...p:any[])=>any, get:(sql:string, ...p:any[])=>any}} db select-style adapter
 * @param {number} userId
 * @param {object} payload
 * @param {object|null} vapid
 */
export async function deliverPush(db, userId, payload, vapid) {
  if (!vapid) return 0;
  let rows;
  try {
    rows = await db.all(
      'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?',
      userId,
    );
  } catch {
    return 0;
  }
  if (!rows || !rows.length) return 0;
  const text = JSON.stringify(payload);
  let delivered = 0;
  // Adapt to both the synchronous Node adapter and the async D1 adapter: the
  // writes are collected and awaited together at the end.
  const writes = [];
  const queue = (sql, ...params) => {
    try {
      writes.push(Promise.resolve(db.run(sql, ...params)));
    } catch { /* ignore */ }
  };

  const outcomes = await Promise.allSettled(rows.map((row) => sendToSubscription(row, text, vapid)));
  outcomes.forEach((outcome, index) => {
    const row = rows[index];
    if (outcome.status !== 'fulfilled') {
      queue('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?', row.id);
      return;
    }
    const { status, invalid } = outcome.value;
    if (invalid) {
      queue('DELETE FROM push_subscriptions WHERE id = ?', row.id);
      return;
    }
    if (status === 0) {
      queue('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?', row.id);
      try { console.warn(`[webpush] network error for subscription ${row.id}`); } catch { /* ignore */ }
      return;
    }
    if (status >= 400 && status !== 404 && status !== 410) {
      try { console.warn(`[webpush] push service returned ${status} for subscription ${row.id}`); } catch { /* ignore */ }
    }
    if (status >= 200 && status < 300) {
      delivered += 1;
      queue('UPDATE push_subscriptions SET last_used_at = ?, fail_count = 0 WHERE id = ?', Date.now(), row.id);
    }
  });
  await Promise.allSettled(writes);
  return delivered;
}

/**
 * Build a message in the standard Declarative Web Push shape
 * (https://webkit.org/blog/16535/meet-declarative-web-push/).
 *
 * Sending this JSON to every push service is backwards compatible: Safari 18.4+
 * shows the notification itself from the payload (no service worker, and exempt
 * from the silent-push penalty), while Chrome/Firefox/older Safari deliver the
 * same JSON to the service worker, which renders it as a classic notification.
 *
 * `origin` must be the absolute site origin so `notification.navigate` is a
 * valid absolute URL; WebKit rejects the whole declarative message if it is
 * relative (it then falls back to the service worker, which still works).
 */
export function messageNotification({ senderName, body, kind, conversationId, messageId, preview, origin }) {
  let text;
  if (preview) {
    const trimmed = String(body || '').replace(/\s+/g, ' ').trim();
    if (trimmed) {
      text = trimmed.length > 140 ? `${trimmed.slice(0, 139)}…` : trimmed;
    } else {
      switch (kind) {
        case 'image': text = 'Sent a photo'; break;
        case 'video': text = 'Sent a video'; break;
        case 'videoNote': text = 'Sent a video message'; break;
        case 'audio': text = 'Sent an audio file'; break;
        case 'voice': text = 'Sent a voice message'; break;
        default: text = 'Sent a file'; break;
      }
    }
  } else {
    text = 'New message';
  }
  const base = String(origin || '').replace(/\/+$/, '');
  const navigate = `${base}/#/messages/${conversationId}`;
  return {
    web_push: 8030,
    notification: {
      title: senderName || 'New message',
      body: text,
      navigate,
      tag: `twenty-conv-${conversationId}`,
      lang: 'en',
      dir: 'auto',
      silent: false,
      data: { conversationId, messageId, url: navigate },
    },
  };
}
