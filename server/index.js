import { createServer } from 'node:http';
import { open, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { PUBLIC_DIR, UPLOAD_DIR } from './db.js';
import { handleApi } from './api.js';

const PORT = Number(process.env.PORT) || 3000;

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

async function serveFile(res, filePath, { immutable = false, range = '', method = 'GET' } = {}) {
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
  const parsed = parseRange(range, total);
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
        || !(await serveFile(res, filePath, { immutable: true, range: req.headers.range, method: req.method }))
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
    if (withinDir(PUBLIC_DIR, assetPath) && (await serveFile(res, assetPath, { method: req.method }))) return;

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

server.listen(PORT, () => {
  console.log(`\n  Pixelgram is running → http://localhost:${PORT}\n`);
});
