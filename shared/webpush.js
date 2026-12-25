/**
 * Tiny RFC 8291 (aes128gcm) Web Push sender + shared push helpers.
 *
 * Uses only web-standard APIs that both the Cloudflare Workers runtime and
 * Node 22+ expose — `crypto.subtle`, `fetch`, `TextEncoder`, `atob`/`btoa` — so
 * the exact same module powers the production Pages Function and the local Node
 * dev server. No third-party dependency, no paid push provider.
 *
 * The only server secrets it needs are the VAPID keys. When they are missing,
 * `loadVapid` returns null and every caller quietly skips sending, so a
 * deployment keeps working before push is configured.
 *
 * Workers Free budget: one delivery run never starts more than
 * `MAX_PUSH_SUBSCRIPTIONS` outgoing push requests (newest devices first) and
 * encrypts/sends with a small concurrency window, keeping a single request
 * comfortably below the 50-subrequest and 6-simultaneous-connection limits.
 * Anything that fans out to many accounts (Window of the Day, roll developed)
 * should call this per recipient in bounded batches from a small scheduled
 * Worker or queue, never from one request for every account at once.
 */

const encoder = new TextEncoder();

export const PUSH_TYPES = ['messages', 'comments', 'friends', 'windowOfDay', 'rollDeveloped'];
export const PUSH_TYPE_COLUMNS = {
  messages: 'messages',
  comments: 'comments',
  friends: 'friends',
  windowOfDay: 'window_of_day',
  rollDeveloped: 'roll_developed',
};
export const PUSH_LANGS = ['en', 'fa', 'fr'];

/** Maximum subscriptions contacted for one recipient in one invocation. */
export const MAX_PUSH_SUBSCRIPTIONS = 8;
/** Maximum subscriptions any single batched fan-out helper should send to. */
export const MAX_PUSH_PER_INVOCATION = 16;
/** Outgoing push requests in flight at once (Workers Free allows 6). */
export const PUSH_CONCURRENCY = 4;

export const DEFAULT_PUSH_PREFS = {
  messages: true,
  comments: true,
  friends: true,
  windowOfDay: true,
  rollDeveloped: true,
  preview: false,
  lang: 'en',
};

const NOTIFICATION_PUSH_TYPE = {
  message: 'messages',
  comment: 'comments',
  reply: 'comments',
  friend_request: 'friends',
  friend_accept: 'friends',
  window_of_day: 'windowOfDay',
  roll_developed: 'rollDeveloped',
};

const STRINGS = {
  en: {
    newMessage: 'New message',
    sentPhoto: 'Sent a photo',
    sentVideo: 'Sent a video',
    sentVideoNote: 'Sent a video message',
    sentAudio: 'Sent an audio file',
    sentVoice: 'Sent a voice message',
    sentFile: 'Sent a file',
    commented: 'Commented on your post',
    replied: 'Replied to your comment',
    mentioned: 'Mentioned you',
    friendRequest: 'Sent you a friend request',
    friendAccept: 'Accepted your friend request',
    wotdTitle: 'Window of the Day',
    wotdBody: 'Take a photo from your window.',
    rollTitle: 'Your roll is ready',
    rollBody: 'Your photos have been developed. See what came out.',
    testBody: 'Notifications are working on this device.',
  },
  fa: {
    newMessage: 'پیام جدید',
    sentPhoto: 'یک عکس فرستاد',
    sentVideo: 'یک ویدیو فرستاد',
    sentVideoNote: 'یک پیام ویدیویی فرستاد',
    sentAudio: 'یک فایل صوتی فرستاد',
    sentVoice: 'یک پیام صوتی فرستاد',
    sentFile: 'یک فایل فرستاد',
    commented: 'روی پستت نظر داد',
    replied: 'به نظرت پاسخ داد',
    mentioned: 'از تو نام برد',
    friendRequest: 'برایت درخواست دوستی فرستاد',
    friendAccept: 'درخواست دوستی‌ات را پذیرفت',
    wotdTitle: 'پنجرهٔ روز',
    wotdBody: 'از پنجره‌ات یک عکس بگیر.',
    rollTitle: 'رول عکاسی‌ات آماده شد',
    rollBody: 'عکس‌هایت ظاهر شدند. ببین چه چیزهایی درآمد.',
    testBody: 'اعلان‌ها روی این دستگاه کار می‌کنند.',
  },
  fr: {
    newMessage: 'Nouveau message',
    sentPhoto: 'A envoyé une photo',
    sentVideo: 'A envoyé une vidéo',
    sentVideoNote: 'A envoyé un message vidéo',
    sentAudio: 'A envoyé un fichier audio',
    sentVoice: 'A envoyé un message vocal',
    sentFile: 'A envoyé un fichier',
    commented: 'A commenté votre publication',
    replied: 'A répondu à votre commentaire',
    mentioned: 'Vous a mentionné',
    friendRequest: 'Vous a envoyé une demande d’ami',
    friendAccept: 'A accepté votre demande d’ami',
    wotdTitle: 'Fenêtre du jour',
    wotdBody: 'Prenez une photo depuis votre fenêtre.',
    rollTitle: 'Votre pellicule est prête',
    rollBody: 'Vos photos sont développées. Découvrez ce qui en est sorti.',
    testBody: 'Les notifications fonctionnent sur cet appareil.',
  },
};

export function normalizeLang(value) {
  const lang = String(value || '').trim().toLowerCase();
  return PUSH_LANGS.includes(lang) ? lang : 'en';
}

export function isRtlLang(value) {
  return normalizeLang(value) === 'fa';
}

/** Read a push_preferences row into the public camelCase shape. */
export function parsePushPrefs(row) {
  const out = { ...DEFAULT_PUSH_PREFS };
  if (!row) return out;
  for (const type of PUSH_TYPES) {
    const column = PUSH_TYPE_COLUMNS[type];
    if (row[column] !== undefined && row[column] !== null) out[type] = Number(row[column]) !== 0;
  }
  if (row.preview !== undefined && row.preview !== null) out.preview = Number(row.preview) !== 0;
  out.lang = normalizeLang(row.lang);
  return out;
}

/** Apply a partial update from a client to the server's current preferences. */
export function mergePushPrefs(current, incoming) {
  const next = { ...DEFAULT_PUSH_PREFS, ...(current || {}) };
  if (incoming && typeof incoming === 'object') {
    for (const type of PUSH_TYPES) {
      if (typeof incoming[type] === 'boolean') next[type] = incoming[type];
    }
    if (typeof incoming.preview === 'boolean') next.preview = incoming.preview;
    if (PUSH_LANGS.includes(String(incoming.lang || '').trim().toLowerCase())) {
      next.lang = normalizeLang(incoming.lang);
    }
  }
  return next;
}

/** SQL parameter order for upserting push_preferences. */
export function pushPrefsParams(userId, prefs, updatedAt = Date.now()) {
  return [
    userId,
    prefs.messages ? 1 : 0,
    prefs.comments ? 1 : 0,
    prefs.friends ? 1 : 0,
    prefs.windowOfDay ? 1 : 0,
    prefs.rollDeveloped ? 1 : 0,
    prefs.preview ? 1 : 0,
    normalizeLang(prefs.lang),
    updatedAt,
  ];
}

/** Map an activity notification type to its push preference key. */
export function notificationPushType(type) {
  return NOTIFICATION_PUSH_TYPE[type] || null;
}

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
    const end = start + length;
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
 * string (it stays server-side in the secret store) and `VAPID_PUBLIC_KEY` is
 * the base64url uncompressed point shipped to browsers.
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
    const subject = String(env?.VAPID_SUBJECT || 'mailto:creator@example.com').trim() || 'mailto:creator@example.com';
    return { publicKey, privateKey, subject };
  } catch {
    return null;
  }
}

/** True when both halves of the VAPID setup are present and usable. */
export async function pushConfigured(env) {
  return !!(await loadVapid(env));
}

export async function vapidAuthHeader(vapid, endpoint) {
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
export async function encryptForSubscription(subscription, payload) {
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

  // RFC 8291 §3.4: CEK and nonce use separate HKDF info strings.
  //   cek_info   = "Content-Encoding: aes128gcm" || 0x00
  //   nonce_info = "Content-Encoding: nonce"     || 0x00
  const cek = await hkdf(
    salt,
    ikm,
    concat([encoder.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])]),
    16,
  );
  const nonce = await hkdf(
    salt,
    ikm,
    concat([encoder.encode('Content-Encoding: nonce'), new Uint8Array([0])]),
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
  let authorization;
  try {
    authorization = await vapidAuthHeader(vapid, subscription.endpoint);
  } catch {
    return { status: 400, invalid: true };
  }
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
 * Send the same JSON payload to the newest subscriptions owned by `userId` and
 * prune the ones the push service has retired (404/410) or that carry
 * impossible keys. Never throws: a delivery problem must not interrupt message
 * storage or the sender's response.
 *
 * @param {{all:(sql:string, ...p:any[])=>any, run:(sql:string, ...p:any[])=>any}} db select-style adapter
 * @param {number} userId
 * @param {object} payload
 * @param {object|null} vapid
 */
export async function deliverPush(db, userId, payload, vapid) {
  if (!vapid || !userId) return 0;
  let rows;
  try {
    rows = await db.all(
      `SELECT id, endpoint, p256dh, auth, fail_count FROM push_subscriptions
       WHERE user_id = ? ORDER BY id DESC LIMIT ?`,
      userId,
      MAX_PUSH_SUBSCRIPTIONS,
    );
  } catch {
    return 0;
  }
  if (!rows || !rows.length) return 0;
  const list = Array.from(rows).slice(0, MAX_PUSH_SUBSCRIPTIONS);
  const text = JSON.stringify(payload);
  let delivered = 0;

  const writes = [];
  const queue = (sql, ...params) => {
    try {
      writes.push(Promise.resolve().then(() => db.run(sql, ...params)).catch(() => {}));
    } catch { /* ignore */ }
  };

  // Bounded worker pool: never more than PUSH_CONCURRENCY outgoing requests.
  const outcomes = new Array(list.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const index = cursor;
      cursor += 1;
      const row = list[index];
      try {
        outcomes[index] = { status: 'fulfilled', value: await sendToSubscription(row, text, vapid) };
      } catch (error) {
        outcomes[index] = { status: 'rejected', reason: error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PUSH_CONCURRENCY, list.length) }, () => worker()));

  outcomes.forEach((outcome, index) => {
    const row = list[index];
    if (outcome.status !== 'fulfilled') {
      queue('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?', row.id);
      return;
    }
    const { status, invalid } = outcome.value;
    if (invalid || status === 404 || status === 410) {
      // The push service retired this endpoint; it can never work again.
      queue('DELETE FROM push_subscriptions WHERE id = ?', row.id);
      return;
    }
    if (status === 0) {
      queue('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?', row.id);
      try { console.warn(`[webpush] network error for subscription ${row.id}`); } catch { /* ignore */ }
      return;
    }
    if (status >= 400) {
      // Keep the subscription: a 401/403/429/5xx is often transient or config.
      queue('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?', row.id);
      try { console.warn(`[webpush] push service returned ${status} for subscription ${row.id}`); } catch { /* ignore */ }
      return;
    }
    if (status >= 200 && status < 300) {
      delivered += 1;
      queue(
        'UPDATE push_subscriptions SET last_used_at = ?, fail_count = 0 WHERE id = ?',
        Date.now(),
        row.id,
      );
    }
  });
  await Promise.allSettled(writes);
  return delivered;
}

/* ------------------------------------------------------------------ */
/* Declarative Web Push payloads (en / fa / fr)                        */
/* ------------------------------------------------------------------ */

function normalizeOrigin(origin) {
  return String(origin || '').replace(/\/+$/, '');
}

function trimPreview(text, max = 140) {
  const trimmed = String(text || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/**
 * Build a message in the standard Declarative Web Push shape
 * (https://webkit.org/blog/16535/meet-declarative-web-push/).
 *
 * Sending this JSON to every push service is backwards compatible: Safari 18.4+
 * shows the notification itself from the payload (no service worker, and exempt
 * from the silent-push penalty), while Chrome/Firefox/older Safari deliver the
 * same JSON to the service worker, which renders it as a classic notification.
 */
export function declarativeNotification({
  title,
  body,
  navigate,
  tag,
  lang,
  data,
}) {
  const code = normalizeLang(lang);
  return {
    web_push: 8030,
    notification: {
      title: title || 'twenty',
      body: body || '',
      navigate,
      tag,
      lang: code,
      dir: code === 'fa' ? 'rtl' : 'ltr',
      silent: false,
      data: { ...(data || {}), url: navigate },
    },
  };
}

/** Direct message push. Text stays hidden unless the recipient opted in. */
export function messageNotification({
  senderName,
  body,
  kind,
  conversationId,
  messageId,
  preview = false,
  previewDisabled = false,
  origin,
  lang,
}) {
  const code = normalizeLang(lang);
  const strings = STRINGS[code];
  let text;
  if (preview && !previewDisabled) {
    const trimmed = trimPreview(body);
    if (trimmed) {
      text = trimmed;
    } else {
      switch (kind) {
        case 'image': text = strings.sentPhoto; break;
        case 'video': text = strings.sentVideo; break;
        case 'videoNote': text = strings.sentVideoNote; break;
        case 'audio': text = strings.sentAudio; break;
        case 'voice': text = strings.sentVoice; break;
        default: text = strings.sentFile; break;
      }
    }
  } else {
    text = strings.newMessage;
  }
  const navigate = `${normalizeOrigin(origin)}/#/messages/${conversationId}`;
  return declarativeNotification({
    title: senderName || 'twenty',
    body: text,
    navigate,
    tag: `twenty-conv-${conversationId}`,
    lang: code,
    data: { conversationId, messageId, kind: 'message' },
  });
}

/** Comment/reply/mention push. Comment text is shown only with preview on. */
export function commentNotification({
  actorName,
  body,
  postId,
  commentId,
  reply = false,
  mention = false,
  preview = false,
  origin,
  lang,
}) {
  const code = normalizeLang(lang);
  const strings = STRINGS[code];
  const fallback = reply ? strings.replied : mention ? strings.mentioned : strings.commented;
  const text = preview ? (trimPreview(body) || fallback) : fallback;
  const navigate = postId
    ? `${normalizeOrigin(origin)}/#/p/${postId}`
    : `${normalizeOrigin(origin)}/#/notifications`;
  return declarativeNotification({
    title: actorName || 'twenty',
    body: text,
    navigate,
    tag: `twenty-post-${postId}`,
    lang: code,
    data: { postId, commentId, kind: 'comment' },
  });
}

/** Friend request / acceptance push. */
export function friendNotification({
  actorName,
  actorId,
  kind,
  origin,
  lang,
}) {
  const code = normalizeLang(lang);
  const strings = STRINGS[code];
  const accepted = kind === 'friend_accept';
  const navigate = `${normalizeOrigin(origin)}/#/friends`;
  return declarativeNotification({
    title: actorName || 'twenty',
    body: accepted ? strings.friendAccept : strings.friendRequest,
    navigate,
    tag: `twenty-friend-${actorId || (accepted ? 'accept' : 'request')}`,
    lang: code,
    data: { actorId, kind: accepted ? 'friend_accept' : 'friend_request' },
  });
}

/** Window of the Day push (used by Part 3). */
export function windowOfDayNotification({
  postId = null,
  body = '',
  preview = false,
  navigate: customNavigate = '',
  dateKey = '',
  origin,
  lang,
}) {
  const code = normalizeLang(lang);
  const strings = STRINGS[code];
  const base = normalizeOrigin(origin);
  const navigate = customNavigate || (postId ? `${base}/#/p/${postId}` : `${base}/#/window`);
  const text = preview && trimPreview(body) ? trimPreview(body) : strings.wotdBody;
  return declarativeNotification({
    title: strings.wotdTitle,
    body: text,
    navigate,
    tag: `twenty-wotd-${dateKey || 'today'}`,
    lang: code,
    data: { postId, kind: 'window_of_day' },
  });
}

/** Roll developed push (used by Part 4). */
export function rollDevelopedNotification({
  rollId = null,
  body = '',
  preview = false,
  navigate: customNavigate = '',
  origin,
  lang,
}) {
  const code = normalizeLang(lang);
  const strings = STRINGS[code];
  const base = normalizeOrigin(origin);
  const navigate = customNavigate || `${base}/#/`;
  const text = preview && trimPreview(body) ? trimPreview(body) : strings.rollBody;
  return declarativeNotification({
    title: strings.rollTitle,
    body: text,
    navigate,
    tag: `twenty-roll-${rollId || 'ready'}`,
    lang: code,
    data: { rollId, kind: 'roll_developed' },
  });
}

/** Visible test notification for the caller's own devices. */
export function testNotification({ origin, lang }) {
  const code = normalizeLang(lang);
  const navigate = `${normalizeOrigin(origin)}/#/settings`;
  return declarativeNotification({
    title: 'twenty',
    body: STRINGS[code].testBody,
    navigate,
    tag: 'twenty-test',
    lang: code,
    data: { kind: 'test' },
  });
}
