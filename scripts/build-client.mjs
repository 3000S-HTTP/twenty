/**
 * Builds the production front-end bundles into public/assets/app/.
 *
 * - JavaScript: bundles public/js/app.js with esbuild (ESM, code splitting per
 *   route/view, minified, content-hashed filenames). Lazy views and locale
 *   files stay separate chunks loaded on demand.
 * - CSS: concatenates app.css, digits.css and doom.css in the exact link order
 *   used before, then minifies and hashes the result.
 * - index.html: rewrites the marked build blocks with the hashed filenames.
 *
 * esbuild is NOT a project dependency. The script uses ESBUILD_BIN when set,
 * otherwise a local/global install, otherwise an esbuild binary already in the
 * npm/npx cache. Set ESBUILD_BIN to pin a specific binary.
 *
 * Usage: node scripts/build-client.mjs
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = join(ROOT, 'public');
const OUT_DIR = join(PUBLIC_DIR, 'assets', 'app');
const JS_ENTRY = join(PUBLIC_DIR, 'js', 'app.js');

function candidateBinaries() {
  const exe = process.platform === 'win32' ? 'esbuild.exe' : 'esbuild';
  const list = [];
  if (process.env.ESBUILD_BIN) list.push(process.env.ESBUILD_BIN);
  list.push(join(ROOT, 'node_modules', '.bin', exe));
  list.push(join(ROOT, 'node_modules', '@esbuild', `${process.platform}-${process.arch}`, exe));
  // esbuild ships as a transitive dependency of wrangler; reuse its npx cache
  // copy instead of adding a new project dependency.
  const cacheRoots = [
    process.env.npm_config_cache,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'npm-cache'),
    join(homedir(), '.npm'),
  ].filter(Boolean);
  for (const cache of new Set(cacheRoots)) {
    const npx = join(cache, '_npx');
    if (!existsSync(npx)) continue;
    for (const entry of readdirSync(npx)) {
      const base = join(npx, entry, 'node_modules');
      list.push(join(base, '@esbuild', `${process.platform}-${process.arch}`, exe));
      list.push(join(base, 'esbuild', 'bin', exe));
    }
  }
  return [...new Set(list)];
}

function versionParts(text) {
  return String(text || '').trim().split('.').map((part) => Number(part) || 0);
}

function findEsbuild() {
  const working = [];
  for (const candidate of candidateBinaries()) {
    if (!existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) working.push({ bin: candidate, version: probe.stdout.trim() });
  }
  if (!working.length) {
    throw new Error('esbuild not found. Set ESBUILD_BIN to an esbuild binary and run again.');
  }
  working.sort((a, b) => {
    const va = versionParts(a.version);
    const vb = versionParts(b.version);
    for (let i = 0; i < 3; i += 1) {
      if ((va[i] || 0) !== (vb[i] || 0)) return (vb[i] || 0) - (va[i] || 0);
    }
    return 0;
  });
  return working[0];
}

const picked = findEsbuild();
const esbuild = picked.bin;
console.log(`esbuild: ${esbuild} (${picked.version})`);

rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });

/* ---- JavaScript ---------------------------------------------------------- */
const metaFile = join(tmpdir(), `twenty-client-meta-${process.pid}.json`);
const jsRun = spawnSync(esbuild, [
  JS_ENTRY,
  '--bundle',
  '--format=esm',
  '--splitting',
  '--minify',
  '--charset=utf8',
  '--target=es2022',
  '--legal-comments=none',
  '--entry-names=[name]-[hash]',
  '--chunk-names=[name]-[hash]',
  '--asset-names=[name]-[hash]',
  `--outdir=${OUT_DIR}`,
  `--metafile=${metaFile}`,
  '--log-level=warning',
], { cwd: ROOT, encoding: 'utf8' });
if (jsRun.stderr) process.stderr.write(jsRun.stderr);
if (jsRun.status !== 0) throw new Error(`esbuild JS build failed (${jsRun.status})`);

const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
rmSync(metaFile, { force: true });
const outputs = Object.keys(meta.outputs).map((file) => file.replace(/\\/g, '/'));
const entryOutput = outputs.find((file) => /\/app-[A-Z0-9]+\.js$/.test(file));
if (!entryOutput) throw new Error('could not find the hashed app entry in esbuild metafile');
const jsEntryName = entryOutput.split('/').pop();

/* ---- CSS ----------------------------------------------------------------- */
const cssSource = [
  readFileSync(join(PUBLIC_DIR, 'css', 'app.css'), 'utf8'),
  readFileSync(join(PUBLIC_DIR, 'css', 'digits.css'), 'utf8'),
  readFileSync(join(PUBLIC_DIR, 'css', 'doom.css'), 'utf8'),
].join('\n');
const cssRun = spawnSync(esbuild, [
  '--minify', '--charset=utf8', '--loader=css', '--log-level=warning',
], { cwd: ROOT, input: cssSource, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
if (cssRun.stderr) process.stderr.write(cssRun.stderr);
if (cssRun.status !== 0) throw new Error(`esbuild CSS build failed (${cssRun.status})`);
const cssOutput = cssRun.stdout;
const cssHash = createHash('sha256').update(cssOutput).digest('hex').slice(0, 8).toUpperCase();
const cssName = `app-${cssHash}.css`;
writeFileSync(join(OUT_DIR, cssName), cssOutput);

/* ---- index.html ---------------------------------------------------------- */
const indexPath = join(PUBLIC_DIR, 'index.html');
let html = readFileSync(indexPath, 'utf8');
const cssBlock = /(<!-- build:css -->)[\s\S]*?(<!-- \/build:css -->)/;
const jsBlock = /(<!-- build:js -->)[\s\S]*?(<!-- \/build:js -->)/;
if (!cssBlock.test(html) || !jsBlock.test(html)) {
  throw new Error('index.html is missing the build:css / build:js markers');
}
html = html
  .replace(cssBlock, `$1\n  <link rel="stylesheet" href="assets/app/${cssName}">\n  $2`)
  .replace(jsBlock, `$1\n  <script type="module" src="assets/app/${jsEntryName}"></script>\n  $2`);
writeFileSync(indexPath, html);

/* ---- report -------------------------------------------------------------- */
const files = readdirSync(OUT_DIR).sort();
const totalBytes = files.reduce((sum, name) => sum + readFileSync(join(OUT_DIR, name)).length, 0);
console.log(`css:  ${cssName} (${(cssOutput.length / 1024).toFixed(1)} KB)`);
console.log(`js:   ${jsEntryName} + ${files.length - 2} chunks (${(totalBytes / 1024).toFixed(1)} KB total)`);
console.log(`wrote ${files.length} files to public/assets/app and updated public/index.html`);
