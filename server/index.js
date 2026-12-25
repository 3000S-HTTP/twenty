import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { PUBLIC_DIR, UPLOAD_DIR } from './db.js';
import { handleApi, uploadIsHidden, tickWindowPush } from './api.js';

const PORT = Number(process.env.PORT) || 3000;
/** Uploaded media Range responses are clamped to this size; full responses
 *  stream in chunks of this size instead of buffering the whole file. */
const MEDIA_RANGE_BYTES = 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.webm': 'audio/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webmv': 'video/webm',
  '.ogv': 'video/ogg',
  '.avi': 'video/x-msvideo',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.bin': 'application/octet-stream',
};

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'geolocation=(), microphone=(self), camera=(self)',
};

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

function clampRange(parsed, maxBytes) {
  if (parsed.type !== 'range' || !maxBytes) return parsed;
  if (parsed.end - parsed.start + 1 <= maxBytes) return parsed;
  if (parsed.suffix) {
    return { type: 'range', start: parsed.end - maxBytes + 1, end: parsed.end, suffix: true };
  }
  return { type: 'range', start: parsed.start, end: parsed.start + maxBytes - 1, suffix: false };
}

/** Read only the requested slice of a file from disk. */
async function readSlice(filePath, start, length) {
  const handle = await open(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(length);
    let read = 0;
    while (read < length) {
      const { bytesRead } = await handle.read(buffer, read, length - read, start + read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    return read === length ? buffer : buffer.subarray(0, read);
  } finally {
    await handle.close();
  }
}

async function serveFile(res, filePath, { immutable = false, range = '', method = 'GET', maxRangeBytes = 0 } = {}) {
  let info;
  try {
    info = await stat(filePath);
  } catch {
    return false;
  }
  if (!info.isFile()) return false;
  const total = info.size;
  const ext = extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const baseHeaders = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...SECURITY_HEADERS,
  };
  const parsed = clampRange(parseRange(range, total), maxRangeBytes);
  if (parsed.type === 'unsatisfiable') {
    res.writeHead(416, { ...baseHeaders, 'content-range': `bytes */${total}`, 'content-length': '0' });
    res.end();
    return true;
  }
  const status = parsed.type === 'range' ? 206 : 200;
  const start = parsed.type === 'range' ? parsed.start : 0;
  const end = parsed.type === 'range' ? parsed.end : total - 1;
  const length = total === 0 ? 0 : end - start + 1;
  const headers = { ...baseHeaders, 'content-length': String(length) };
  if (parsed.type === 'range') headers['content-range'] = `bytes ${start}-${end}/${total}`;

  if (method === 'HEAD' || length === 0) {
    res.writeHead(status, headers);
    res.end();
    return true;
  }
  if (parsed.type === 'full' && length > MEDIA_RANGE_BYTES) {
    const stream = createReadStream(filePath, { start, end, highWaterMark: MEDIA_RANGE_BYTES });
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'text/plain', ...SECURITY_HEADERS });
        res.end('Server error.');
      } else {
        res.destroy();
      }
    });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    res.writeHead(status, headers);
    stream.pipe(res);
    return true;
  }
  try {
    const slice = await readSlice(filePath, start, length);
    res.writeHead(status, headers);
    res.end(slice);
    return true;
  } catch {
    return false;
  }
}

function withinDir(base, target) {
  const normalized = normalize(target);
  return normalized === base || normalized.startsWith(base + sep);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (await handleApi(req, res, url)) return;

    // Uploaded images, audio and videos.
    if (url.pathname.startsWith('/img/')) {
      const name = decodeURIComponent(url.pathname.slice('/img/'.length));
      const filePath = join(UPLOAD_DIR, name);
      if (
        !withinDir(UPLOAD_DIR, filePath)
        || uploadIsHidden(name)
        || !(await serveFile(res, filePath, {
          immutable: true, range: req.headers.range, method: req.method, maxRangeBytes: MEDIA_RANGE_BYTES,
        }))
      ) {
        res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS });
        res.end(req.method === 'HEAD' ? undefined : 'Not found');
      }
      return;
    }

    // Static assets.
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const assetPath = join(PUBLIC_DIR, pathname);
    const immutable = withinDir(join(PUBLIC_DIR, 'assets', 'app'), assetPath);
    if (withinDir(PUBLIC_DIR, assetPath) && (await serveFile(res, assetPath, { method: req.method, immutable }))) return;

    // Single-page fallback.
    if (await serveFile(res, join(PUBLIC_DIR, 'index.html'), { method: req.method })) return;

    res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS });
    res.end(req.method === 'HEAD' ? undefined : 'Not found');
  } catch (error) {
    console.error('[pixelgram] unhandled:', error);
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Server error.' }));
    } else {
      res.end();
    }
  }
});

// Window of the Day daily push: keep draining due fan-out batches in the
// background (bounded per tick, compare-and-swap claimed). Disable with
// WINDOW_TICK=off; API requests also trigger a lazy tick.
if (process.env.WINDOW_TICK !== 'off') {
  const windowOrigin = process.env.PUBLIC_ORIGIN || `http://localhost:${PORT}`;
  const windowTimer = setInterval(() => {
    tickWindowPush({ origin: windowOrigin }).catch(() => {});
  }, 60 * 1000);
  windowTimer.unref();
}

server.listen(PORT, () => {
  console.log(`\n  Pixelgram is running → http://localhost:${PORT}\n`);
});
