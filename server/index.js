import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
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

async function serveFile(res, filePath, { immutable = false, range = '' } = {}) {
  try {
    const data = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const total = data.length;
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(range || '').trim());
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
        res.writeHead(206, {
          'content-type': type,
          'content-length': end - start + 1,
          'content-range': `bytes ${start}-${end}/${total}`,
          'accept-ranges': 'bytes',
          'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
          ...SECURITY_HEADERS,
        });
        res.end(data.subarray(start, end + 1));
        return true;
      }
    }
    res.writeHead(200, {
      'content-type': type,
      'content-length': total,
      'accept-ranges': 'bytes',
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...SECURITY_HEADERS,
    });
    res.end(data);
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

    // Uploaded images.
    if (url.pathname.startsWith('/img/')) {
      const name = decodeURIComponent(url.pathname.slice('/img/'.length));
      const filePath = join(UPLOAD_DIR, name);
      if (!withinDir(UPLOAD_DIR, filePath) || !(await serveFile(res, filePath, { immutable: true, range: req.headers.range }))) {
        res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS });
        res.end('Not found');
      }
      return;
    }

    // Static assets.
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const assetPath = join(PUBLIC_DIR, pathname);
    if (withinDir(PUBLIC_DIR, assetPath) && (await serveFile(res, assetPath))) return;

    // Single-page fallback.
    if (await serveFile(res, join(PUBLIC_DIR, 'index.html'))) return;

    res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS });
    res.end('Not found');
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
