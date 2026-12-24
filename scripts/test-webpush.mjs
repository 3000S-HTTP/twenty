/**
 * Unit tests for the shared Web Push module (`shared/webpush.js`).
 *
 * Runs fully offline: outgoing push requests go to an in-process stub fetch
 * and the database is a tiny in-memory adapter. Covers RFC 8291 encryption
 * (decrypted back with the client key), VAPID JWT signing, localized payload
 * builders, preference parsing/merging, batching limits, concurrency and
 * dead-subscription pruning.
 */
import assert from 'node:assert/strict';
import {
  MAX_PUSH_SUBSCRIPTIONS,
  MAX_PUSH_PER_INVOCATION,
  PUSH_CONCURRENCY,
  PUSH_TYPES,
  DEFAULT_PUSH_PREFS,
  normalizeLang,
  isRtlLang,
  parsePushPrefs,
  mergePushPrefs,
  pushPrefsParams,
  notificationPushType,
  loadVapid,
  pushConfigured,
  vapidAuthHeader,
  encryptForSubscription,
  deliverPush,
  declarativeNotification,
  messageNotification,
  commentNotification,
  friendNotification,
  windowOfDayNotification,
  rollDevelopedNotification,
  testNotification,
} from '../shared/webpush.js';

let passed = 0;
const check = (condition, message) => {
  assert.ok(condition, message);
  passed += 1;
};

const b64urlToBytes = (value) => Buffer.from(String(value), 'base64url');
const hkdfBits = async (salt, ikm, info, length) => {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8,
  ));
};

const makeClientKeys = async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicRaw = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
  return { pair, publicRaw, auth, p256dh: publicRaw.toString('base64url'), authKey: auth.toString('base64url') };
};

/** Decrypt an aes128gcm body with the client's private key. */
const decryptBody = async (keys, bodyBytes) => {
  const body = Buffer.from(bodyBytes);
  const salt = body.subarray(0, 16);
  const serverPublic = body.subarray(21, 86);
  const cipher = body.subarray(86);
  const serverKey = await crypto.subtle.importKey(
    'raw', serverPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [],
  );
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: serverKey }, keys.pair.privateKey, 256,
  ));
  const info = Buffer.concat([
    Buffer.from('WebPush: info', 'ascii'), Buffer.from([0]), keys.publicRaw, serverPublic,
  ]);
  const ikm = await hkdfBits(keys.auth, shared, info, 32);
  const cekInfo = Buffer.concat([Buffer.from('Content-Encoding: aes128gcm', 'ascii'), Buffer.from([0])]);
  const cek = await hkdfBits(salt, ikm, cekInfo, 16);
  const nonce = await hkdfBits(salt, ikm, Buffer.concat([cekInfo, Buffer.from([2])]), 12);
  const aes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  return Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, cipher));
};

const realFetch = globalThis.fetch;
const resetFetch = () => { globalThis.fetch = realFetch; };

try {
  /* ---------------- preferences and mapping helpers ---------------- */
  {
    check(normalizeLang('FA') === 'fa' && normalizeLang('fr') === 'fr' && normalizeLang('de') === 'en'
      && normalizeLang('') === 'en' && normalizeLang(null) === 'en', 'normalizeLang restricts to en/fa/fr');
    check(isRtlLang('fa') === true && isRtlLang('en') === false && isRtlLang('fr') === false,
      'isRtlLang is true for Persian only');

    const defaults = parsePushPrefs(null);
    check(PUSH_TYPES.every((type) => defaults[type] === true)
      && defaults.preview === false && defaults.lang === 'en',
      'missing push_preferences row yields all types on, previews off, English');

    const fromRow = parsePushPrefs({
      messages: 0, comments: 1, friends: 0, window_of_day: 1, roll_developed: 0,
      preview: 1, lang: 'fa', updated_at: 123,
    });
    check(fromRow.messages === false && fromRow.comments === true && fromRow.friends === false
      && fromRow.windowOfDay === true && fromRow.rollDeveloped === false
      && fromRow.preview === true && fromRow.lang === 'fa',
      'parsePushPrefs maps snake_case columns to camelCase booleans');

    const merged = mergePushPrefs(
      { ...DEFAULT_PUSH_PREFS, preview: true, windowOfDay: false, lang: 'fa' },
      { comments: false, rollDeveloped: false, preview: 'yes', lang: 'de', unknown: true, messages: 0 },
    );
    check(merged.comments === false && merged.rollDeveloped === false && merged.messages === true
      && merged.preview === true && merged.windowOfDay === false && merged.lang === 'fa'
      && !('unknown' in merged),
      'mergePushPrefs applies only real boolean switches and supported languages');

    const params = pushPrefsParams(7, {
      messages: true, comments: false, friends: true, windowOfDay: false, rollDeveloped: true,
      preview: false, lang: 'fr',
    }, 999);
    check(JSON.stringify(params) === JSON.stringify([7, 1, 0, 1, 0, 1, 0, 'fr', 999]),
      'pushPrefsParams returns SQL parameter order for the upsert');

    check(notificationPushType('message') === 'messages'
      && notificationPushType('comment') === 'comments'
      && notificationPushType('reply') === 'comments'
      && notificationPushType('friend_request') === 'friends'
      && notificationPushType('friend_accept') === 'friends'
      && notificationPushType('window_of_day') === 'windowOfDay'
      && notificationPushType('roll_developed') === 'rollDeveloped',
      'notificationPushType maps every push-capable activity');
    check(notificationPushType('mention') === null && notificationPushType('like') === null
      && notificationPushType('login_alert') === null && notificationPushType('') === null,
      'mention, like and system activities are not push-mapped');
  }

  /* ---------------- VAPID configuration and signing ---------------- */
  const vapidPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const vapidPublicKey = Buffer.from(await crypto.subtle.exportKey('raw', vapidPair.publicKey)).toString('base64url');
  const vapidPrivateJwk = await crypto.subtle.exportKey('jwk', vapidPair.privateKey);
  const vapidEnv = {
    VAPID_PUBLIC_KEY: vapidPublicKey,
    VAPID_PRIVATE_KEY: JSON.stringify(vapidPrivateJwk),
    VAPID_SUBJECT: 'mailto:unit@twenty.local',
  };

  {
    check(await loadVapid({}) === null, 'loadVapid returns null when keys are missing');
    check(await loadVapid({ VAPID_PUBLIC_KEY: vapidPublicKey, VAPID_PRIVATE_KEY: 'not json' }) === null,
      'loadVapid returns null for malformed private key JSON');
    check(await loadVapid({ VAPID_PUBLIC_KEY: vapidPublicKey, VAPID_PRIVATE_KEY: '{"kty":"EC"}' }) === null,
      'loadVapid returns null for an incomplete JWK');
    check(await pushConfigured({}) === false && await pushConfigured(vapidEnv) === true,
      'pushConfigured reflects usable VAPID keys');

    const vapid = await loadVapid(vapidEnv);
    check(vapid && vapid.publicKey === vapidPublicKey && vapid.subject === 'mailto:unit@twenty.local',
      'loadVapid loads a valid EC JWK and subject');

    const header = await vapidAuthHeader(vapid, 'https://push.example/send/abc');
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    check(!!match && match[2] === vapidPublicKey, 'VAPID authorization header embeds the public key');
    const [jwtHeader, jwtClaims, jwtSig] = match[1].split('.');
    const headerJson = JSON.parse(b64urlToBytes(jwtHeader).toString('utf8'));
    const claims = JSON.parse(b64urlToBytes(jwtClaims).toString('utf8'));
    check(headerJson.typ === 'JWT' && headerJson.alg === 'ES256'
      && claims.aud === 'https://push.example'
      && claims.sub === 'mailto:unit@twenty.local'
      && claims.exp > Math.floor(Date.now() / 1000) + 11 * 60 * 60,
      'VAPID JWT carries typ/alg, endpoint origin audience, subject and expiry');
    const verified = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      vapidPair.publicKey,
      b64urlToBytes(jwtSig),
      new TextEncoder().encode(`${jwtHeader}.${jwtClaims}`),
    );
    check(verified === true && b64urlToBytes(jwtSig).length === 64,
      'VAPID JWT signature verifies as a raw 64-byte ES256 signature');
  }

  /* ---------------- RFC 8291 encryption round-trip ---------------- */
  {
    const keys = await makeClientKeys();
    const payload = JSON.stringify({ title: 'twenty', body: 'Encrypted hello', n: 42 });
    const sub = { p256dh: keys.p256dh, auth: keys.authKey };
    const bodyA = await encryptForSubscription(sub, payload);
    const bodyB = await encryptForSubscription(sub, payload);
    check(bodyA instanceof Uint8Array && bodyA.length > 86, 'encrypted body has header and ciphertext');
    check(bodyA[20] === 65 && new DataView(bodyA.buffer, bodyA.byteOffset).getUint32(16, false) === 4096,
      'header has 65-byte key length and 4096 record size');
    check(!Buffer.from(bodyA).equals(Buffer.from(bodyB)), 'each encryption uses fresh server keys and salt');
    check(!Buffer.from(bodyA).includes(Buffer.from(payload)), 'plaintext never appears in the ciphertext');
    const plain = await decryptBody(keys, bodyA);
    check(plain[plain.length - 1] === 2 && plain.subarray(0, plain.length - 1).toString('utf8') === payload,
      'client decrypts the aes128gcm body back to the exact JSON payload');

    let threw = false;
    try {
      await encryptForSubscription({ p256dh: 'AAAA', auth: 'BBBB' }, payload);
    } catch {
      threw = true;
    }
    check(threw, 'encryptForSubscription rejects impossible client keys');
  }

  /* ---------------- localized payload builders ---------------- */
  {
    const base = {
      senderName: 'Ava', body: 'Secret words', kind: 'text', conversationId: 9, messageId: 51,
      origin: 'https://twenty-20.pages.dev/', lang: 'en',
    };
    const quiet = messageNotification({ ...base, preview: false });
    check(quiet.web_push === 8030 && quiet.notification.title === 'Ava'
      && quiet.notification.body === 'New message'
      && quiet.notification.lang === 'en' && quiet.notification.dir === 'ltr'
      && quiet.notification.navigate === 'https://twenty-20.pages.dev/#/messages/9'
      && quiet.notification.tag === 'twenty-conv-9'
      && quiet.notification.data.conversationId === 9 && quiet.notification.data.messageId === 51
      && !JSON.stringify(quiet).includes('Secret words'),
      'messageNotification hides message text by default');
    check(messageNotification({ ...base, preview: true }).notification.body === 'Secret words',
      'messageNotification shows trimmed text when preview is enabled');
    check(messageNotification({ ...base, preview: true, previewDisabled: true }).notification.body === 'New message',
      'messageNotification respects previewDisabled even with preview on');
    check(messageNotification({ ...base, body: '', kind: 'image', preview: true }).notification.body === 'Sent a photo'
      && messageNotification({ ...base, body: '', kind: 'voice', preview: true }).notification.body === 'Sent a voice message'
      && messageNotification({ ...base, body: '', kind: 'file', preview: true }).notification.body === 'Sent a file',
      'attachment kinds fall back to localized descriptions');
    const fa = messageNotification({ ...base, lang: 'fa', preview: true });
    check(fa.notification.lang === 'fa' && fa.notification.dir === 'rtl'
      && fa.notification.body === 'Secret words',
      'Persian messages are marked RTL');
    const faQuiet = messageNotification({ ...base, lang: 'fa', preview: false });
    check(faQuiet.notification.body === 'پیام جدید', 'Persian default body is localized');
    const frQuiet = messageNotification({ ...base, lang: 'fr', preview: false });
    check(frQuiet.notification.body === 'Nouveau message', 'French default body is localized');
    const long = messageNotification({ ...base, preview: true, body: 'x'.repeat(300) });
    check(long.notification.body.length === 140 && long.notification.body.endsWith('…'),
      'long preview text is truncated with an ellipsis');
  }

  {
    const opts = { actorName: 'Ben', body: 'Lovely light', postId: 33, commentId: 77, origin: 'https://twenty.example', lang: 'en' };
    const quiet = commentNotification(opts);
    check(quiet.notification.title === 'Ben' && quiet.notification.body === 'Commented on your post'
      && quiet.notification.navigate === 'https://twenty.example/#/p/33'
      && quiet.notification.tag === 'twenty-post-33' && quiet.notification.data.kind === 'comment'
      && !JSON.stringify(quiet).includes('Lovely light'),
      'commentNotification hides comment text by default');
    check(commentNotification({ ...opts, preview: true }).notification.body === 'Lovely light',
      'commentNotification shows text when preview is enabled');
    check(commentNotification({ ...opts, reply: true }).notification.body === 'Replied to your comment',
      'reply pushes use the reply wording');
    check(commentNotification({ ...opts, mention: true }).notification.body === 'Mentioned you',
      'mention wording is available');
    const noPost = commentNotification({ ...opts, postId: null });
    check(noPost.notification.navigate === 'https://twenty.example/#/notifications',
      'comment push without a post links to notifications');
    check(commentNotification({ ...opts, reply: true, lang: 'fa' }).notification.body === 'به نظرت پاسخ داد',
      'Persian reply wording is localized');
  }

  {
    const req = friendNotification({ actorName: 'Cara', actorId: 5, kind: 'friend_request', origin: 'https://twenty.example', lang: 'fr' });
    check(req.notification.title === 'Cara' && req.notification.body === 'Vous a envoyé une demande d’ami'
      && req.notification.navigate === 'https://twenty.example/#/friends'
      && req.notification.tag === 'twenty-friend-5' && req.notification.data.kind === 'friend_request',
      'friend request push is localized and tagged by actor');
    const acc = friendNotification({ actorName: 'Dana', actorId: 6, kind: 'friend_accept', origin: 'https://twenty.example', lang: 'en' });
    check(acc.notification.body === 'Accepted your friend request'
      && acc.notification.tag === 'twenty-friend-6' && acc.notification.data.kind === 'friend_accept',
      'friend acceptance push uses acceptance wording');

    const wotd = windowOfDayNotification({ postId: 12, origin: 'https://twenty.example', lang: 'en', dateKey: '2026-12-25' });
    check(wotd.notification.title === 'Window of the Day'
      && wotd.notification.body === 'Today’s window is open. Come take a look.'
      && wotd.notification.navigate === 'https://twenty.example/#/p/12'
      && wotd.notification.tag === 'twenty-wotd-2026-12-25'
      && wotd.notification.data.kind === 'window_of_day',
      'Window of the Day push builder is ready and hidden-preview safe');
    const wotdPreview = windowOfDayNotification({
      origin: 'https://twenty.example', lang: 'fa', preview: true, body: 'Window text', navigate: 'https://twenty.example/#/window',
    });
    check(wotdPreview.notification.body === 'Window text' && wotdPreview.notification.lang === 'fa'
      && wotdPreview.notification.dir === 'rtl' && wotdPreview.notification.navigate === 'https://twenty.example/#/window',
      'Window of the Day builder supports preview text, custom URL and RTL');

    const roll = rollDevelopedNotification({ rollId: 44, origin: 'https://twenty.example', lang: 'fr' });
    check(roll.notification.title === 'Votre pellicule est prête'
      && roll.notification.body === 'Vos photos sont développées. Découvrez ce qui en est sorti.'
      && roll.notification.tag === 'twenty-roll-44' && roll.notification.data.rollId === 44
      && roll.notification.data.kind === 'roll_developed',
      'roll developed push builder is ready and localized');

    const test = testNotification({ origin: 'https://twenty.example', lang: 'fa' });
    check(test.notification.title === 'twenty' && test.notification.body === 'اعلان‌ها روی این دستگاه کار می‌کنند.'
      && test.notification.navigate === 'https://twenty.example/#/settings' && test.notification.data.kind === 'test',
      'test notification is localized and opens settings');

    const custom = declarativeNotification({
      title: 'T', body: 'B', navigate: 'https://x.example/#/', tag: 'tag', lang: 'fa', data: { kind: 'x' },
    });
    check(custom.notification.silent === false && custom.notification.dir === 'rtl'
      && custom.notification.data.url === 'https://x.example/#/' && custom.notification.data.kind === 'x',
      'declarativeNotification always builds a visible notification');
  }

  /* ---------------- delivery: batching, concurrency, pruning ---------------- */
  {
    const keys = await makeClientKeys();
    const validSub = (id, user = 1) => ({
      id, user_id: user, endpoint: `https://push.test/ok/${id}`,
      p256dh: keys.p256dh, auth: keys.authKey, fail_count: 0, last_used_at: null,
    });
    const goneSub = (id) => ({ ...validSub(id), endpoint: `https://push.test/gone/${id}` });
    const missingSub = (id) => ({ ...validSub(id), endpoint: `https://push.test/missing/${id}` });
    const failSub = (id) => ({ ...validSub(id), endpoint: `https://push.test/fail/${id}` });
    const netSub = (id) => ({ ...validSub(id), endpoint: `https://push.test/neterr/${id}` });
    const badSub = (id) => ({ ...validSub(id), endpoint: `https://push.test/ok/bad${id}`, p256dh: 'AAAA', auth: 'BBBB' });

    const makeDb = (seed) => {
      const state = seed.map((row) => ({ ...row }));
      const calls = [];
      const db = {
        state,
        calls,
        async all(sql, userId, limit) {
          calls.push(['all', sql, userId, limit]);
          return state
            .filter((row) => Number(row.user_id) === Number(userId))
            .sort((a, b) => b.id - a.id)
            .slice(0, limit)
            .map((row) => ({ ...row }));
        },
        async run(sql, ...params) {
          calls.push(['run', sql, ...params]);
          if (sql.includes('DELETE FROM push_subscriptions WHERE id = ?')) {
            const index = state.findIndex((row) => Number(row.id) === Number(params[0]));
            if (index >= 0) state.splice(index, 1);
          } else if (sql.includes('SET fail_count = fail_count + 1')) {
            const row = state.find((item) => Number(item.id) === Number(params[0]));
            if (row) row.fail_count += 1;
          } else if (sql.includes('SET last_used_at = ?, fail_count = 0')) {
            const row = state.find((item) => Number(item.id) === Number(params[1]));
            if (row) {
              row.last_used_at = params[0];
              row.fail_count = 0;
            }
          }
        },
      };
      return db;
    };

    const vapid = await loadVapid(vapidEnv);
    check(MAX_PUSH_SUBSCRIPTIONS === 8 && MAX_PUSH_PER_INVOCATION >= MAX_PUSH_SUBSCRIPTIONS && PUSH_CONCURRENCY === 4,
      'batching constants stay inside the Workers Free limits');

    // No VAPID or no user: quietly zero requests.
    let fetched = 0;
    globalThis.fetch = async () => { fetched += 1; return new Response(null, { status: 201 }); };
    check(await deliverPush(makeDb([validSub(1)]), 1, { title: 'x' }, null) === 0 && fetched === 0,
      'deliverPush does nothing without VAPID keys');
    check(await deliverPush(makeDb([validSub(1)]), 0, { title: 'x' }, vapid) === 0 && fetched === 0,
      'deliverPush does nothing without a recipient');
    const brokenDb = { all: async () => { throw new Error('db down'); }, run: async () => {} };
    check(await deliverPush(brokenDb, 1, { title: 'x' }, vapid) === 0,
      'deliverPush never throws when the subscription lookup fails');

    // 12 subscriptions for two users: only the newest 8 for user 1 are contacted.
    const seed = [
      validSub(1), validSub(2), validSub(3), validSub(4),
      goneSub(5), missingSub(6), failSub(7), netSub(8), badSub(9),
      validSub(10), validSub(11),
      validSub(12, 2),
    ];
    const db = makeDb(seed);
    const requests = [];
    let inFlight = 0;
    let maxInFlight = 0;
    globalThis.fetch = async (url, init) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      requests.push({ url, init });
      inFlight -= 1;
      if (url.includes('/neterr/')) throw new TypeError('network down');
      if (url.includes('/gone/')) return new Response(null, { status: 410 });
      if (url.includes('/missing/')) return new Response(null, { status: 404 });
      if (url.includes('/fail/')) return new Response(null, { status: 500 });
      return new Response(null, { status: 201 });
    };
    const delivered = await deliverPush(db, 1, { hello: 'world' }, vapid);
    // Newest 8 for user 1 are ids 11..4. ids 10,11 ok; 9 bad; 8 net; 7 fail; 6 missing; 5 gone; 4 ok.
    check(delivered === 3, `deliverPush counts working devices only (got ${delivered})`);
    check(requests.length === 7, `encryption failures never reach fetch (got ${requests.length} requests)`);
    check(!requests.some((req) => /\/(1|2|3)$/.test(req.url)),
      'older subscriptions beyond the cap are not contacted');
    check(!requests.some((req) => req.url.includes('/ok/12')), 'other users’ subscriptions are never contacted');
    check(maxInFlight <= PUSH_CONCURRENCY && maxInFlight >= 2,
      `outgoing push requests stay within concurrency ${PUSH_CONCURRENCY} (peak ${maxInFlight})`);
    const endpoints = requests.map((req) => req.url).sort();
    check(endpoints.join(',') === [
      'https://push.test/fail/7', 'https://push.test/gone/5', 'https://push.test/missing/6',
      'https://push.test/neterr/8', 'https://push.test/ok/10', 'https://push.test/ok/11', 'https://push.test/ok/4',
    ].join(','), 'all valid-key endpoints in the newest 8 receive a request');
    const remaining = db.state.filter((row) => row.user_id === 1).map((row) => row.id).sort((a, b) => a - b);
    check(remaining.join(',') === '1,2,3,4,7,8,10,11',
      '410/404 endpoints and impossible keys are removed; transient failures stay stored');
    const failRow = db.state.find((row) => row.id === 7);
    const netRow = db.state.find((row) => row.id === 8);
    const okRows = db.state.filter((row) => row.id === 4 || row.id === 10 || row.id === 11);
    check(failRow.fail_count === 1 && netRow.fail_count === 1
      && okRows.every((row) => row.fail_count === 0 && row.last_used_at != null),
      'success resets fail_count and stamps last_used_at; 5xx/network errors increment fail_count');

    const first = requests.find((req) => req.url === 'https://push.test/ok/11');
    check(first.init.method === 'POST'
      && first.init.headers['content-encoding'] === 'aes128gcm'
      && first.init.headers['content-type'] === 'application/octet-stream'
      && first.init.headers.ttl === '2419200'
      && first.init.headers.authorization.startsWith('vapid t=')
      && first.init.headers.authorization.endsWith(`, k=${vapidPublicKey}`),
      'each outgoing request carries RFC 8291 headers and VAPID authorization');
    const decrypted = await decryptBody(keys, first.init.body);
    check(decrypted[decrypted.length - 1] === 2
      && JSON.parse(decrypted.subarray(0, decrypted.length - 1).toString('utf8')).hello === 'world',
      'delivered request body decrypts to the supplied payload');

    // Every endpoint fails transiently: nothing pruned, nothing delivered.
    const allFail = makeDb([failSub(1), netSub(2)]);
    globalThis.fetch = async (url) => {
      if (url.includes('/neterr/')) throw new TypeError('offline');
      return new Response(null, { status: 503 });
    };
    check(await deliverPush(allFail, 1, { a: 1 }, vapid) === 0
      && allFail.state.length === 2
      && allFail.state.every((row) => row.fail_count === 1),
      'a total push-service outage keeps subscriptions and counts the failures');
  }

  resetFetch();
  console.log(`\nPASS ${passed} checks (webpush unit)`);
} catch (error) {
  resetFetch();
  throw error;
}
