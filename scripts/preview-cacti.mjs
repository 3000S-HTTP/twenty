// Local visual review: node scripts/preview-cacti.mjs
// API code is copied into a fresh temporary directory. No existing DB is opened.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, extname, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { flowerFixture } from './lib/flower-fixture.mjs';
import { isValidFlowerSpecies, flowerStage } from '../shared/flowers.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = join(tmpdir(), 'opencode');
mkdirSync(temp, { recursive: true });
const work = mkdtempSync(join(temp, 'twenty-cacti-preview-'));
for (const dir of ['package.json', 'server', 'shared', 'functions/_lib']) {
  cpSync(join(root, dir), join(work, dir), { recursive: true });
}
mkdirSync(join(work, 'data'));
const initial = new DatabaseSync(join(work, 'data/pixelgram.db'));
initial.exec(readFileSync(join(root, 'schema.sql'), 'utf8').split('-- Built-in profile:')[0]);
initial.close();
const { db } = await import(pathToFileURL(join(work, 'server/db.js')));
const { handleApi } = await import(pathToFileURL(join(work, 'server/api.js')));
flowerFixture(db);
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/__stop') { res.end('Preview stopped'); stop(); return; }
  if (url.pathname === '/__fixture') {
    const species = url.searchParams.get('species');
    const n = Math.max(0, Math.min(7, Number(url.searchParams.get('water')) || 0));
    if (species && isValidFlowerSpecies(species)) {
      // This route edits only the one disposable preview account, never legacy fixtures.
      const stamp = Date.now();
      db.prepare('UPDATE user_flowers SET moved_at = ? WHERE user_id = 3 AND moved_at IS NULL').run(stamp);
      db.prepare(`INSERT INTO user_flowers
        (user_id, species, color, water_count, last_watered_day, planted_at, bloomed_at, created_at, updated_at)
        VALUES (3, ?, ?, ?, '2020-01-01', ?, ?, ?, ?)`).run(species, url.searchParams.get('color') || 'natural', n, stamp, flowerStage(n) === 'flower' ? stamp : null, stamp, stamp);
    }
    res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': 'pg_session=flower-grower; HttpOnly; SameSite=Lax; Path=/' });
    res.end('Disposable preview ready');
    return;
  }
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  const fixture = ['/__cacti', '/__flower'].includes(url.pathname);
  const base = fixture ? join(root, 'scripts/fixtures') : url.pathname.startsWith('/shared/') ? root : join(root, 'public');
  const path = fixture ? join(base, 'cacti-preview.html') : resolve(base, `.${url.pathname === '/' ? '/index.html' : url.pathname}`);
  if (!path.startsWith(resolve(base) + sep)) { res.writeHead(403); res.end(); return; }
  try {
    const bytes = readFileSync(path);
    res.writeHead(200, { 'content-type': `${mime[extname(path)] || 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store' });
    res.end(bytes);
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
});
server.listen(3197, '127.0.0.1', () => console.log('Disposable cactus preview: http://127.0.0.1:3197/__cacti'));
function stop() {
  server.close(() => { db.close(); rmSync(work, { recursive: true, force: true }); process.exit(0); });
  server.closeAllConnections();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
