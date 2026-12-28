import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** An error that carries an HTTP status + a message safe to show the user. */
export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('hex');
}

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}

export function verifyPassword(password, saltHex, hashHex) {
  if (hashHex === '!disabled') return false;
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = scryptSync(password, salt, expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      out[key] = part.slice(eq + 1).trim();
    }
  }
  return out;
}

export function readBody(req, limit = 12 * 1024 * 1024, options = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    let settled = false;
    const rejectOnce = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > limit) {
        if (!tooLarge) {
          tooLarge = true;
          chunks.length = 0; // Release buffered bytes immediately.
          req.removeListener('data', onData);
          // Keep draining instead of destroying the socket so the client can
          // read the clean 413 response rather than a generic network error.
          req.resume();
        }
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    };
    req.on('data', onData);
    req.on('end', () => {
      if (settled) return;
      if (tooLarge) {
        const error = new HttpError(413, options.message || 'That file is too large.', options.code);
        error.size = size;
        rejectOnce(error);
      } else {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });
    req.on('error', (error) => rejectOnce(error));
    req.on('aborted', () => rejectOnce(new HttpError(400, 'Upload interrupted.')));
  });
}

export async function readJson(req, limit = 1024 * 1024, options = {}) {
  const body = await readBody(req, limit, options);
  if (!body.length) return {};
  try {
    const parsed = JSON.parse(body.toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw new HttpError(400, 'Invalid request body.');
  }
}

/**
 * Minimal but correct multipart/form-data parser working on Buffers.
 * Returns { fields: {name: string}, files: [{name, filename, contentType, data}] }.
 */
export function parseMultipart(buffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  const boundary = match && (match[1] || match[2]);
  if (!boundary) throw new HttpError(400, 'Malformed upload.');

  const marker = Buffer.from(`--${boundary}`);
  const fields = {};
  const files = [];

  let pos = buffer.indexOf(marker);
  if (pos < 0) return { fields, files };

  while (pos >= 0) {
    pos += marker.length;
    // A closing "--" immediately after the boundary marks the end of the body.
    if (buffer[pos] === 0x2d && buffer[pos + 1] === 0x2d) break;
    // Skip the CRLF that follows a boundary line.
    if (buffer[pos] === 0x0d && buffer[pos + 1] === 0x0a) pos += 2;

    const headerEnd = buffer.indexOf('\r\n\r\n', pos);
    if (headerEnd < 0) break;
    const headerText = buffer.slice(pos, headerEnd).toString('utf8');
    const dataStart = headerEnd + 4;

    const next = buffer.indexOf(marker, dataStart);
    if (next < 0) break;
    let dataEnd = next;
    // The payload is followed by CRLF before the next boundary.
    if (buffer[dataEnd - 2] === 0x0d && buffer[dataEnd - 1] === 0x0a) dataEnd -= 2;
    const data = buffer.slice(dataStart, dataEnd);

    const headers = {};
    for (const line of headerText.split('\r\n')) {
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
    const disposition = headers['content-disposition'] || '';
    const nameMatch = /name="([^"]*)"/i.exec(disposition);
    if (nameMatch) {
      const name = nameMatch[1];
      const filenameMatch = /filename="([^"]*)"/i.exec(disposition);
      if (filenameMatch && filenameMatch[1] !== '') {
        files.push({
          name,
          filename: filenameMatch[1],
          contentType: headers['content-type'] || '',
          data,
        });
      } else {
        fields[name] = data.toString('utf8');
      }
    }

    pos = next;
  }

  return { fields, files };
}

/** Sniff an image type from magic bytes. Returns 'jpg' | 'png' | 'gif' | 'webp' | null. */
export function detectImage(input) {
  if (!input) return null;
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  const head6 = buf.toString('ascii', 0, 6);
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'webp';
  }
  return null;
}

/** Sniff a common audio type from magic bytes. Returns 'mp3' | 'm4a' | 'ogg' | 'wav' | 'webm' | 'aac' | null. */
export function detectAudio(input) {
  if (!input) return null;
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length < 12) return null;
  if (buf.toString('ascii', 0, 3) === 'ID3') return 'mp3';
  // MPEG audio / AAC ADTS frame sync: 1111 1111 111x xxxx.
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) {
    if ((buf[1] & 0xf6) === 0xf0) return 'aac';
    return 'mp3';
  }
  if (buf.toString('ascii', 4, 8) === 'ftyp') return 'm4a';
  if (buf.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') {
    return 'wav';
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  return null;
}

export function clampText(value, max) {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

export function toStringId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}
