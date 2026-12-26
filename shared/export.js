/**
 * Owner-only data export helpers shared by the dev server and the Cloudflare
 * Pages Functions backend.
 *
 * Two pieces live here:
 *  - buildZip(): a tiny, dependency-free ZIP writer. Entries are compressed
 *    with deflate-raw through the standard CompressionStream API (available in
 *    modern browsers, Node 22+ and Workers) and fall back to stored bytes when
 *    compression is unavailable or not helpful.
 *  - collectExport(): reads only the requesting user's own rows through a
 *    small query adapter, paginates the big tables and never touches secrets
 *    (password hashes, reset tokens, sessions, push subscriptions) or other
 *    people's private data.
 *
 * Nothing in here writes to the database or to the filesystem.
 */

const encoder = new TextEncoder();

const OFFSETS = [
  0x00000000, 0x77073096, 0xee0e612c, 0x990951ba, 0x076dc419, 0x706af48f,
  0xe963a535, 0x9e6495a3, 0x0edb8832, 0x79dcb8a4, 0xe0d5e91e, 0x97d2d988,
  0x09b64c2b, 0x7eb17cbd, 0xe7b82d07, 0x90bf1d91, 0x1db71064, 0x6ab020f2,
  0xf3b97148, 0x84be41de, 0x1adad47d, 0x6ddde4eb, 0xf4d4b551, 0x83d385c7,
  0x136c9856, 0x646ba8c0, 0xfd62f97a, 0x8a65c9ec, 0x14015c4f, 0x63066cd9,
  0xfa0f3d63, 0x8d080df5, 0x3b6e20c8, 0x4c69105e, 0xd56041e4, 0xa2677172,
  0x3c03e4d1, 0x4b04d447, 0xd20d85fd, 0xa50ab56b, 0x35b5a8fa, 0x42b2986c,
  0xdbbbc9d6, 0xacbcf940, 0x32d86ce3, 0x45df5c75, 0xdcd60dcf, 0xabd13d59,
  0x26d930ac, 0x51de003a, 0xc8d75180, 0xbfd06116, 0x21b4f4b5, 0x56b3c423,
  0xcfba9599, 0xb8bda50f, 0x2802b89e, 0x5f058808, 0xc60cd9b2, 0xb10be924,
  0x2f6f7c87, 0x58684c11, 0xc1611dab, 0xb6662d3d, 0x76dc4190, 0x01db7106,
  0x98d220bc, 0xefd5102a, 0x71b18589, 0x06b6b51f, 0x9fbfe4a5, 0xe8b8d433,
  0x7807c9a2, 0x0f00f934, 0x9609a88e, 0xe10e9818, 0x7f6a0dbb, 0x086d3d2d,
  0x91646c97, 0xe6635c01, 0x6b6b51f4, 0x1c6c6162, 0x856530d8, 0xf262004e,
  0x6c0695ed, 0x1b01a57b, 0x8208f4c1, 0xf50fc457, 0x65b0d9c6, 0x12b7e950,
  0x8bbeb8ea, 0xfcb9887c, 0x62dd1ddf, 0x15da2d49, 0x8cd37cf3, 0xfbd44c65,
  0x4db26158, 0x3ab551ce, 0xa3bc0074, 0xd4bb30e2, 0x4adfa541, 0x3dd895d7,
  0xa4d1c46d, 0xd3d6f4fb, 0x4369e96a, 0x346ed9fc, 0xad678846, 0xda60b8d0,
  0x44042d73, 0x33031de5, 0xaa0a4c5f, 0xdd0d7cc9, 0x5005713c, 0x270241aa,
  0xbe0b1010, 0xc90c2086, 0x5768b525, 0x206f85b3, 0xb966d409, 0xce61e49f,
  0x5edef90e, 0x29d9c998, 0xb0d09822, 0xc7d7a8b4, 0x59b33d17, 0x2eb40d81,
  0xb7bd5c3b, 0xc0ba6cad, 0xedb88320, 0x9abfb3b6, 0x03b6e20c, 0x74b1d29a,
  0xead54739, 0x9dd277af, 0x04db2615, 0x73dc1683, 0xe3630b12, 0x94643b84,
  0x0d6d6a3e, 0x7a6a5aa8, 0xe40ecf0b, 0x9309ff9d, 0x0a00ae27, 0x7d079eb1,
  0xf00f9344, 0x8708a3d2, 0x1e01f268, 0x6906c2fe, 0xf762575d, 0x806567cb,
  0x196c3671, 0x6e6b06e7, 0xfed41b76, 0x89d32be0, 0x10da7a5a, 0x67dd4acc,
  0xf9b9df6f, 0x8ebeeff9, 0x17b7be43, 0x60b08ed5, 0xd6d6a3e8, 0xa1d1937e,
  0x38d8c2c4, 0x4fdff252, 0xd1bb67f1, 0xa6bc5767, 0x3fb506dd, 0x48b2364b,
  0xd80d2bda, 0xaf0a1b4c, 0x36034af6, 0x41047a60, 0xdf60efc3, 0xa867df55,
  0x316e8eef, 0x4669be79, 0xcb61b38c, 0xbc66831a, 0x256fd2a0, 0x5268e236,
  0xcc0c7795, 0xbb0b4703, 0x220216b9, 0x5505262f, 0xc5ba3bbe, 0xb2bd0b28,
  0x2bb45a92, 0x5cb36a04, 0xc2d7ffa7, 0xb5d0cf31, 0x2cd99e8b, 0x5bdeae1d,
  0x9b64c2b0, 0xec63f226, 0x756aa39c, 0x026d930a, 0x9c0906a9, 0xeb0e363f,
  0x72076785, 0x05005713, 0x95bf4a82, 0xe2b87a14, 0x7bb12bae, 0x0cb61b38,
  0x92d28e9b, 0xe5d5be0d, 0x7cdcefb7, 0x0bdbdf21, 0x86d3d2d4, 0xf1d4e242,
  0x68ddb3f8, 0x1fda836e, 0x81be16cd, 0xf6b9265b, 0x6fb077e1, 0x18b74777,
  0x88085ae6, 0xff0f6a70, 0x66063bca, 0x11010b5c, 0x8f659eff, 0xf862ae69,
  0x616bffd3, 0x166ccf45, 0xa00ae278, 0xd70dd2ee, 0x4e048354, 0x3903b3c2,
  0xa7672661, 0xd06016f7, 0x4969474d, 0x3e6e77db, 0xaed16a4a, 0xd9d65adc,
  0x40df0b66, 0x37d83bf0, 0xa9bcae53, 0xdebb9ec5, 0x47b2cf7f, 0x30b5ffe9,
  0xbdbdf21c, 0xcabac28a, 0x53b39330, 0x24b4a3a6, 0xbad03605, 0xcdd70693,
  0x54de5729, 0x23d967bf, 0xb3667a2e, 0xc4614ab8, 0x5d681b02, 0x2a6f2b94,
  0xb40bbe37, 0xc30c8ea1, 0x5a05df1b, 0x2d02ef8d,
];

/** Standard CRC-32, used by the ZIP format for every entry. */
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = OFFSETS[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function asBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return encoder.encode(String(data ?? ''));
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

function dosStamp(input) {
  const date = input instanceof Date ? input : new Date(input || Date.now());
  const year = Math.max(1980, date.getFullYear());
  return {
    time: ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() & 0x3e) >> 1),
    date: ((year - 1980) << 9) | (((date.getMonth() + 1) & 0xf) << 5) | (date.getDate() & 0x1f),
  };
}

/**
 * Build a real ZIP archive in memory.
 * @param {{name: string, data: Uint8Array|string, date?: Date|number}[]} entries
 * @param {{compress?: boolean}} options
 * @returns {Promise<Uint8Array>}
 */
export async function buildZip(entries, options = {}) {
  const compress = options.compress !== false;
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(String(entry.name).replace(/\\/g, '/').replace(/^\/+/, ''));
    const raw = asBytes(entry.data);
    let method = 0;
    let payload = raw;
    if (compress && raw.length > 256) {
      const squeezed = await deflateRaw(raw);
      if (squeezed && squeezed.length < raw.length) {
        method = 8;
        payload = squeezed;
      }
    }
    const stamp = dosStamp(entry.date);
    const checksum = crc32(raw);

    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true); // names are UTF-8
    localView.setUint16(8, method, true);
    localView.setUint16(10, stamp.time, true);
    localView.setUint16(12, stamp.date, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, payload.length, true);
    localView.setUint32(22, raw.length, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, method, true);
    centralView.setUint16(12, stamp.time, true);
    centralView.setUint16(14, stamp.date, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, payload.length, true);
    centralView.setUint32(24, raw.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);

    locals.push(local, payload);
    centrals.push(central);
    offset += local.length + payload.length;
  }

  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, centrals.length, true);
  endView.setUint16(10, centrals.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  endView.setUint16(20, 0, true);

  const total = offset + centralSize + end.length;
  const zip = new Uint8Array(total);
  let cursor = 0;
  for (const part of locals) {
    zip.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centrals) {
    zip.set(part, cursor);
    cursor += part.length;
  }
  zip.set(end, cursor);
  return zip;
}

/* ------------------------------------------------------------------ */
/* Own-data collector                                                  */
/* ------------------------------------------------------------------ */

const MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/avif': 'avif',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'text/plain': 'txt',
};

const EXT_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', heic: 'image/heic', avif: 'image/avif',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg',
  wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', webmv: 'video/webm',
  mov: 'video/quicktime', pdf: 'application/pdf', zip: 'application/zip',
  txt: 'text/plain',
};

export function baseName(value) {
  return String(value || '').split(/[\\/]/).pop();
}

function extensionOf(key, mime) {
  if (mime && MIME_EXT[mime]) return MIME_EXT[mime];
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(baseName(key));
  return match ? match[1].toLowerCase() : 'bin';
}

function decodeDataUrl(value) {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(value));
  if (!match) return null;
  try {
    if (match[2]) {
      const binary = atob(match[3]);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
      return { bytes: out, mime: match[1] || 'application/octet-stream' };
    }
    return { bytes: encoder.encode(decodeURIComponent(match[3])), mime: match[1] || 'text/plain' };
  } catch {
    return null;
  }
}

/** Return the upload key for a stored media reference, or null for assets we
 *  do not own (seeded /assets images, remote URLs). */
export function uploadKeyOf(value) {
  if (!value) return null;
  const text = String(value);
  if (/^data:/i.test(text) || /^https?:/i.test(text)) return null;
  const bare = text.startsWith('/img/') ? text.slice(5) : text;
  if (bare.startsWith('/')) return null;
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{1,180}$/.test(bare) ? bare : null;
}

async function paged(q, sql, params, order, size = 200) {
  const rows = [];
  let offset = 0;
  for (;;) {
    const page = await q(`${sql} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, size, offset]);
    rows.push(...page);
    if (page.length < size) break;
    offset += size;
    if (offset > 200000) break;
  }
  return rows;
}

/**
 * Collect a user's own data and return ZIP-ready entries.
 *
 * @param {object} options
 * @param {number} options.userId
 * @param {(sql: string, params?: any[]) => Promise<object[]>} options.q
 * @param {(key: string, type?: string) => Promise<Uint8Array|null>} options.blob
 * @param {number} [options.maxBytes] total media budget
 */
export async function collectExport({ userId, q, blob, maxBytes = 60 * 1024 * 1024 }) {
  const [user] = await q('SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) throw new Error('Account not found.');

  const posts = await paged(q, 'SELECT * FROM posts WHERE user_id = ?', [userId], 'id');
  const postMedia = posts.length
    ? await paged(
        q,
        'SELECT pm.* FROM post_media pm JOIN posts p ON p.id = pm.post_id WHERE p.user_id = ?',
        [userId],
        'pm.id',
      )
    : [];
  // Creator Video Posts. The table arrives with an additive migration, so a
  // schema that predates it simply exports no videos.
  let postVideos = [];
  try {
    postVideos = await q(
      'SELECT pv.* FROM post_videos pv JOIN posts p ON p.id = pv.post_id WHERE p.user_id = ?',
      [userId],
    );
  } catch {
    postVideos = [];
  }
  const postVideosByPost = new Map(postVideos.map((row) => [Number(row.post_id), row]));
  // Creator Station: uploaded Station media (never posts) and the mixed
  // playlist. These tables arrive with an additive migration, so a schema that
  // predates them simply exports an empty Station.
  let stationSettings = null;
  let stationMedia = [];
  let stationPlaylist = [];
  try {
    stationSettings = await q('SELECT * FROM station_settings WHERE user_id = ?', [userId]);
    stationMedia = await q('SELECT * FROM station_media WHERE user_id = ? ORDER BY id ASC', [userId]);
    stationPlaylist = await q(
      'SELECT * FROM station_playlist WHERE user_id = ? ORDER BY position ASC, id ASC',
      [userId],
    );
  } catch {
    stationSettings = null;
    stationMedia = [];
    stationPlaylist = [];
  }
  const comments = await paged(q, 'SELECT * FROM comments WHERE user_id = ?', [userId], 'id');
  const postLikes = await paged(q, 'SELECT * FROM likes WHERE user_id = ?', [userId], 'post_id');
  const commentLikes = await paged(q, 'SELECT * FROM comment_likes WHERE user_id = ?', [userId], 'comment_id');
  const messageReactions = await paged(
    q,
    'SELECT * FROM message_reactions WHERE user_id = ?',
    [userId],
    'message_id',
  );
  const friendships = await paged(
    q,
    `SELECT requester_id, addressee_id, status, created_at, updated_at,
            CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END AS other_id
       FROM friendships WHERE requester_id = ? OR addressee_id = ?`,
    [userId, userId, userId],
    'created_at',
  );
  const mutes = await paged(
    q,
    'SELECT muted_id, created_at FROM mutes WHERE user_id = ?',
    [userId],
    'muted_id',
  );
  const conversations = await paged(
    q,
    'SELECT * FROM conversations WHERE user_a = ? OR user_b = ?',
    [userId, userId],
    'id',
  );
  const messages = await paged(q, 'SELECT * FROM messages WHERE sender_id = ?', [userId], 'id');
  const attachments = messages.length
    ? await paged(
        q,
        'SELECT ma.* FROM message_attachments ma JOIN messages m ON m.id = ma.message_id WHERE m.sender_id = ?',
        [userId],
        'ma.message_id',
      )
    : [];
  const savedItems = await paged(q, 'SELECT * FROM saved_items WHERE owner_id = ?', [userId], 'id');
  const savedAttachments = savedItems.length
    ? await paged(
        q,
        `SELECT sa.* FROM saved_item_attachments sa
           JOIN saved_items si ON si.id = sa.item_id WHERE si.owner_id = ?`,
        [userId],
        'sa.item_id',
      )
    : [];
  const notifications = await paged(q, 'SELECT * FROM notifications WHERE user_id = ?', [userId], 'id');
  const polls = await paged(q, 'SELECT * FROM polls WHERE owner_id = ?', [userId], 'id');
  const pollOptions = polls.length
    ? await paged(
        q,
        'SELECT po.* FROM poll_options po JOIN polls p ON p.id = po.poll_id WHERE p.owner_id = ?',
        [userId],
        'po.poll_id, po.position',
      )
    : [];
  const pollVotes = await paged(q, 'SELECT * FROM poll_votes WHERE user_id = ?', [userId], 'poll_id');
  const feedPrefs = await q('SELECT * FROM feed_prefs WHERE user_id = ?', [userId]);
  const releaseViews = await q('SELECT * FROM release_views WHERE user_id = ?', [userId]);
  const postViews = await paged(q, 'SELECT * FROM post_views WHERE user_id = ?', [userId], 'post_id');
  const profileOrder = await paged(q, 'SELECT * FROM profile_order WHERE user_id = ?', [userId], 'kind, position');
  const favorites = await paged(
    q,
    'SELECT * FROM profile_favorites WHERE user_id = ?',
    [userId],
    'position, id',
  );
  // Per-category cover references. The table arrives with an additive
  // migration, so a schema that predates it simply exports none.
  let favoriteCovers = [];
  try {
    favoriteCovers = await q(
      'SELECT category, image_key, crop, created_at FROM favorite_category_covers WHERE user_id = ?',
      [userId],
    );
  } catch {
    favoriteCovers = [];
  }

  // Each item's optional custom cover. The table arrives with an additive
  // migration, so a schema that predates it simply exports none.
  let favoriteItemCovers = [];
  try {
    favoriteItemCovers = await q(
      `SELECT c.favorite_id, c.image_key, c.crop, c.created_at
       FROM favorite_item_covers c
       JOIN profile_favorites f ON f.id = c.favorite_id
       WHERE f.user_id = ?`,
      [userId],
    );
  } catch {
    favoriteItemCovers = [];
  }
  // My Flower: active flower, garden and visibility. The table arrives with an
  // additive migration, so a schema that predates it simply exports none.
  let flowers = [];
  let flowerGardenSettings = null;
  try {
    flowers = await q('SELECT * FROM user_flowers WHERE user_id = ? ORDER BY id ASC', [userId]);
    flowerGardenSettings = await q('SELECT * FROM flower_garden_settings WHERE user_id = ?', [userId]);
  } catch {
    flowers = [];
    flowerGardenSettings = null;
  }
  const itemCoverByFavorite = new Map(favoriteItemCovers.map((row) => [row.favorite_id, row]));

  // Public names for the other people we reference. Never their email, tokens
  // or private rows.
  const relatedIds = new Set();
  friendships.forEach((row) => relatedIds.add(Number(row.other_id)));
  mutes.forEach((row) => relatedIds.add(Number(row.muted_id)));
  conversations.forEach((row) => relatedIds.add(Number(row.user_a === userId ? row.user_b : row.user_a)));
  notifications.forEach((row) => relatedIds.add(Number(row.actor_id)));
  relatedIds.delete(Number(userId));
  const related = {};
  if (relatedIds.size) {
    const ids = [...relatedIds];
    const marks = ids.map(() => '?').join(',');
    const rows = await q(`SELECT id, username, display_name, avatar FROM users WHERE id IN (${marks})`, ids);
    rows.forEach((row) => {
      related[row.id] = {
        id: row.id,
        username: row.username,
        displayName: row.display_name || row.username,
      };
    });
  }

  const postById = new Map(posts.map((row) => [row.id, row]));
  const conversationById = new Map(conversations.map((row) => [row.id, row]));

  const media = [];
  const skippedMedia = [];
  const seen = new Set();
  let budget = Math.max(0, Number(maxBytes) || 0);

  async function addMedia(value, type, label) {
    const key = uploadKeyOf(value);
    if (key) {
      if (seen.has(key)) return `media/${baseName(key)}`;
      seen.add(key);
      let bytes = null;
      try {
        bytes = await blob(key, type);
      } catch {
        bytes = null;
      }
      if (!bytes || !bytes.length) {
        skippedMedia.push({ label, key, reason: 'missing' });
        return null;
      }
      if (bytes.length > budget) {
        skippedMedia.push({ label, key, reason: 'size-budget' });
        return null;
      }
      budget -= bytes.length;
      const file = `media/${baseName(key)}`;
      media.push({
        file,
        key,
        label,
        size: bytes.length,
        type: type || EXT_MIME[extensionOf(key)] || 'application/octet-stream',
        data: bytes,
        date: user.created_at,
      });
      return file;
    }

    if (typeof value === 'string' && value.startsWith('data:')) {
      const decoded = decodeDataUrl(value);
      if (!decoded) {
        skippedMedia.push({ label, reason: 'invalid-data-url' });
        return null;
      }
      if (decoded.bytes.length > budget) {
        skippedMedia.push({ label, reason: 'size-budget' });
        return null;
      }
      budget -= decoded.bytes.length;
      const file = `media/inline-${media.length + 1}.${extensionOf('', decoded.mime)}`;
      media.push({
        file,
        key: null,
        label,
        size: decoded.bytes.length,
        type: decoded.mime,
        data: decoded.bytes,
        date: user.created_at,
      });
      return file;
    }
    return null;
  }

  const postFiles = new Map();
  for (const post of posts) {
    const gallery = postMedia.filter((row) => row.post_id === post.id);
    const files = [];
    const source = gallery.length ? gallery : [{ image: post.image }];
    for (const item of source) {
      const file = await addMedia(item.image, null, `post-${post.id}`);
      if (file) files.push(file);
    }
    postFiles.set(post.id, files);
  }
  const videoFiles = new Map();
  for (const post of posts) {
    const row = postVideosByPost.get(Number(post.id));
    if (!row) continue;
    const file = await addMedia(row.key, row.mime, `post-${post.id}-video`);
    videoFiles.set(Number(post.id), file);
  }
  const stationFiles = new Map();
  for (const row of stationMedia) {
    const file = await addMedia(row.media_key, row.media_mime, `station-${row.id}-${row.kind}`);
    const image = row.image_key ? await addMedia(row.image_key, null, `station-${row.id}-image`) : null;
    stationFiles.set(Number(row.id), { file, image });
  }
  const avatarFile = user.avatar ? await addMedia(user.avatar, null, 'avatar') : null;

  const attachmentFiles = new Map();
  for (const row of attachments) {
    const file = await addMedia(row.key, row.mime, `message-${row.message_id}`);
    let thumb = null;
    if (row.thumb) thumb = await addMedia(row.thumb, null, `message-${row.message_id}-thumb`);
    attachmentFiles.set(row.message_id, { file, thumb });
  }
  const savedFiles = new Map();
  for (const row of savedAttachments) {
    const file = await addMedia(row.key, row.mime, `saved-${row.item_id}`);
    let thumb = null;
    if (row.thumb) thumb = await addMedia(row.thumb, null, `saved-${row.item_id}-thumb`);
    savedFiles.set(row.item_id, { file, thumb });
  }

  const date = new Date();
  const iso = date.toISOString();

  const profile = {
    id: user.id,
    username: user.username,
    email: user.email,
    displayName: user.display_name || user.username,
    bio: user.bio || '',
    pronouns: user.pronouns || '',
    link: user.profile_link || '',
    avatarFile,
    createdAt: user.created_at,
    deactivatedAt: user.deactivated_at || null,
    isCreator: !!user.is_creator,
  };

  const settings = {
    privacy: {
      readReceipts: user.read_receipts === undefined || user.read_receipts === null ? true : !!Number(user.read_receipts),
      typingIndicators: user.typing_indicators === undefined || user.typing_indicators === null ? true : !!Number(user.typing_indicators),
      linkPreviews: user.link_previews === undefined || user.link_previews === null ? true : !!Number(user.link_previews),
      mentionNotifications: user.mention_notifications === undefined || user.mention_notifications === null ? true : !!Number(user.mention_notifications),
    },
    notificationsEnabled: user.notifications_enabled === undefined || user.notifications_enabled === null
      ? true : !!Number(user.notifications_enabled),
    notificationPreview: user.notification_preview === undefined || user.notification_preview === null
      ? true : !!Number(user.notification_preview),
    feed: feedPrefs[0]
      ? {
          mode: feedPrefs[0].mode,
          showReposts: !!Number(feedPrefs[0].show_reposts),
          newestFirst: !!Number(feedPrefs[0].newest_first),
          updatedAt: feedPrefs[0].updated_at,
        }
      : null,
  };

  const postsJson = posts.map((post) => {
    const videoRow = postVideosByPost.get(Number(post.id));
    const video = videoRow
      ? {
          file: videoFiles.get(Number(post.id)) || null,
          mime: videoRow.mime,
          size: videoRow.size,
          duration: videoRow.duration,
          width: videoRow.width ?? null,
          height: videoRow.height ?? null,
          createdAt: videoRow.created_at,
        }
      : null;
    return {
      id: post.id,
      caption: post.caption || '',
      commentsEnabled: !!Number(post.comments_enabled),
      previewDisabled: !!Number(post.preview_disabled),
      createdAt: post.created_at,
      pollId: post.poll_id || null,
      files: postFiles.get(post.id) || [],
      video,
    };
  });

  const messagesJson = messages.map((message) => {
    const conversation = conversationById.get(message.conversation_id);
    let counterpart = null;
    if (conversation) {
      const otherId = conversation.user_a === userId ? conversation.user_b : conversation.user_a;
      counterpart = related[otherId] || null;
    }
    const files = attachmentFiles.get(message.id) || { file: null, thumb: null };
    return {
      id: message.id,
      conversationId: message.conversation_id,
      counterpart,
      body: message.body || '',
      replyToId: message.reply_to_id || null,
      pollId: message.poll_id || null,
      createdAt: message.created_at,
      editedAt: message.edited_at || null,
      attachmentFile: files.file,
      attachmentThumbFile: files.thumb,
    };
  });

  const conversationsJson = conversations.map((conversation) => {
    const otherId = conversation.user_a === userId ? conversation.user_b : conversation.user_a;
    return {
      id: conversation.id,
      counterpart: related[otherId] || null,
      createdAt: conversation.created_at,
      lastMessageAt: conversation.last_message_at,
      myMessageCount: messages.filter((m) => m.conversation_id === conversation.id).length,
    };
  });

  const entries = [
    {
      name: 'README.txt',
      data: [
        '.twenty data export',
        `Generated: ${iso}`,
        `Account: @${user.username}`,
        '',
        'This archive contains only data that belongs to you:',
        '  profile.json          your profile fields (no password or login tokens)',
        '  posts.json            your posts, captions and media references',
        '  comments.json         comments you wrote',
        '  reactions.json        likes and reactions you gave',
        '  relationships.json    friendships and mutes',
        '  conversations.json    conversations you are part of (participants only)',
        '  messages.json         messages you sent, with attachment references',
        '  saved.json            items you saved',
        '  notifications.json    notifications addressed to you',
        '  polls.json            polls you created and your votes',
        '  station.json          your Station playlist and uploaded Station media',
        '  flowers.json          your My Flower state and garden',
        '  settings.json         your privacy and feed preferences',
        '  activity.json         your viewing history and release notes seen',
        '  media/                your own uploaded photos, videos, avatars and attachments',
        '  manifest.json         counts, skipped files and excluded data',
        '',
        'Not included on purpose: password hashes, reset tokens, session tokens,',
        'push subscription secrets, and other people\'s private messages, emails,',
        'notifications or settings.',
        '',
        'Your data was read only; nothing was changed by this export.',
      ].join('\n'),
    },
    { name: 'profile.json', data: JSON.stringify(profile, null, 2) },
    { name: 'settings.json', data: JSON.stringify(settings, null, 2) },
    { name: 'posts.json', data: JSON.stringify(postsJson, null, 2) },
    {
      name: 'comments.json',
      data: JSON.stringify(
        comments.map((row) => ({
          id: row.id,
          postId: row.post_id,
          parentId: row.parent_id || null,
          body: row.body,
          createdAt: row.created_at,
        })),
        null,
        2,
      ),
    },
    {
      name: 'reactions.json',
      data: JSON.stringify(
        {
          postLikes: postLikes.map((row) => ({ postId: row.post_id, createdAt: row.created_at })),
          commentReactions: commentLikes.map((row) => ({
            commentId: row.comment_id,
            reaction: row.reaction || 'heart',
            createdAt: row.created_at,
          })),
          messageReactions: messageReactions.map((row) => ({
            messageId: row.message_id,
            reaction: row.reaction,
            createdAt: row.created_at,
          })),
        },
        null,
        2,
      ),
    },
    {
      name: 'relationships.json',
      data: JSON.stringify(
        {
          friendships: friendships.map((row) => ({
            other: related[row.other_id] || { id: row.other_id },
            direction: row.requester_id === userId ? 'outgoing' : 'incoming',
            status: row.status,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          })),
          mutes: mutes.map((row) => ({
            other: related[row.muted_id] || { id: row.muted_id },
            createdAt: row.created_at,
          })),
        },
        null,
        2,
      ),
    },
    { name: 'conversations.json', data: JSON.stringify(conversationsJson, null, 2) },
    { name: 'messages.json', data: JSON.stringify(messagesJson, null, 2) },
    {
      name: 'saved.json',
      data: JSON.stringify(
        savedItems.map((row) => {
          const files = savedFiles.get(row.id) || { file: null, thumb: null };
          return {
            id: row.id,
            body: row.body,
            forwardedFrom: row.forwarded_from,
            originalCreatedAt: row.original_created_at,
            createdAt: row.created_at,
            attachmentFile: files.file,
            attachmentThumbFile: files.thumb,
          };
        }),
        null,
        2,
      ),
    },
    {
      name: 'notifications.json',
      data: JSON.stringify(
        notifications.map((row) => ({
          id: row.id,
          type: row.type,
          actor: related[row.actor_id] || { id: row.actor_id },
          postId: row.post_id || null,
          commentId: row.comment_id || null,
          messageId: row.message_id || null,
          body: row.body || '',
          readAt: row.read_at || null,
          createdAt: row.created_at,
        })),
        null,
        2,
      ),
    },
    {
      name: 'polls.json',
      data: JSON.stringify(
        {
          owned: polls.map((poll) => ({
            id: poll.id,
            question: poll.question,
            description: poll.description,
            anonymous: !!Number(poll.anonymous),
            multiple: !!Number(poll.multiple),
            closedAt: poll.closed_at || null,
            createdAt: poll.created_at,
            options: pollOptions
              .filter((option) => option.poll_id === poll.id)
              .map((option) => ({ id: option.id, position: option.position, text: option.text })),
          })),
          votes: pollVotes.map((vote) => ({
            pollId: vote.poll_id,
            optionId: vote.option_id,
            createdAt: vote.created_at,
          })),
        },
        null,
        2,
      ),
    },
    {
      name: 'station.json',
      data: JSON.stringify(
        {
          enabled: !!(stationSettings && stationSettings[0] && Number(stationSettings[0].enabled)),
          startedAt: stationSettings && stationSettings[0] && stationSettings[0].started_at !== null
            ? stationSettings[0].started_at : null,
          media: stationMedia.map((row) => {
            const files = stationFiles.get(Number(row.id)) || { file: null, image: null };
            return {
              id: row.id,
              kind: row.kind,
              title: row.title || '',
              artist: row.artist || '',
              mime: row.media_mime,
              size: row.media_size,
              duration: row.duration,
              width: row.width ?? null,
              height: row.height ?? null,
              createdAt: row.created_at,
              file: files.file,
              imageFile: files.image,
            };
          }),
          playlist: stationPlaylist.map((row) => ({
            kind: row.kind,
            source: row.source,
            postId: row.post_id ?? null,
            mediaId: row.media_id ?? null,
            position: row.position,
            createdAt: row.created_at,
          })),
        },
        null,
        2,
      ),
    },
    {
      name: 'flowers.json',
      data: JSON.stringify(
        {
          visibility: flowerGardenSettings && flowerGardenSettings[0]
            ? flowerGardenSettings[0].visibility || 'only_me' : 'only_me',
          active: flowers.find((row) => row.moved_at === null || row.moved_at === undefined) || null,
          garden: flowers.filter((row) => row.moved_at !== null && row.moved_at !== undefined),
          flowers,
        },
        null,
        2,
      ),
    },
    {
      name: 'activity.json',
      data: JSON.stringify(
        {
          postViews: postViews.map((row) => ({
            postId: row.post_id,
            viewCount: row.view_count,
            firstViewedAt: row.first_viewed_at,
            lastViewedAt: row.last_viewed_at,
          })),
          releaseNotesSeen: releaseViews.map((row) => ({ version: row.version, viewedAt: row.viewed_at })),
          profileOrder: profileOrder.map((row) => ({ kind: row.kind, itemId: row.item_id, position: row.position })),
          favorites: favorites.map((row) => {
            const cover = itemCoverByFavorite.get(row.id);
            return {
              id: row.id,
              category: row.category,
              title: row.title,
              subtitle: row.subtitle,
              detail: row.detail,
              visibility: row.visibility,
              position: row.position,
              createdAt: row.created_at,
              cover: cover
                ? { imageKey: cover.image_key, crop: cover.crop || '', createdAt: cover.created_at }
                : null,
            };
          }),
          favoriteCovers: favoriteCovers.map((row) => ({
            category: row.category,
            imageKey: row.image_key,
            crop: row.crop || '',
            createdAt: row.created_at,
          })),
        },
        null,
        2,
      ),
    },
  ];

  const manifest = {
    app: 'twenty',
    formatVersion: 1,
    generatedAt: iso,
    account: { id: user.id, username: user.username },
    counts: {
      posts: posts.length,
      postMedia: postMedia.length,
      postVideos: postVideos.length,
      stationMedia: stationMedia.length,
      stationPlaylist: stationPlaylist.length,
      comments: comments.length,
      postLikes: postLikes.length,
      commentReactions: commentLikes.length,
      messageReactions: messageReactions.length,
      friendships: friendships.length,
      mutes: mutes.length,
      conversations: conversations.length,
      messages: messages.length,
      savedItems: savedItems.length,
      notifications: notifications.length,
      polls: polls.length,
      mediaFiles: media.length,
    },
    mediaBytes: media.reduce((sum, item) => sum + item.size, 0),
    skippedMedia,
    excluded: [
      'password hashes and salts',
      'password reset tokens',
      'session tokens',
      'push subscription endpoints and keys',
      'other people\'s messages, emails, notifications and private settings',
    ],
  };
  entries.push({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
  media.forEach((item) => entries.push({ name: item.file, data: item.data, date: item.date }));

  return { entries, manifest };
}
