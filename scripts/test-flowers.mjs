// node scripts/test-flowers.mjs — no external services or existing databases.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { onRequest } from '../functions/api/[[path]].js';
import {
  CACTUS_SPECIES_ORDER, FLOWER_SPECIES_ORDER, FLOWER_COLORS, FLOWER_SPECIES,
  flowerStage, flowerSpeciesName, flowerColorName, flowerBadgeLabel, flowerClientView, isValidFlowerSpecies,
} from '../shared/flowers.js';
import { tehranDayKey, tehranWallToUtc } from '../shared/window.js';
import { flowerSpriteGrid, flowerBadgeGrid } from '../public/js/flower-art.js';
import { flowerCopy } from '../public/js/i18n/flower-copy.js';
import { flowerD1, flowerFixture } from './lib/flower-fixture.mjs';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const expected = ['barrel', 'saguaro', 'opuntia', 'mammillaria', 'oldman', 'astrophytum', 'moon', 'schlumbergera'];
assert.deepEqual(CACTUS_SPECIES_ORDER, expected);
assert.equal(FLOWER_SPECIES_ORDER.length, 20);
assert.equal(new Set(FLOWER_SPECIES_ORDER).size, 20);
assert.deepEqual(Array.from({ length: 8 }, (_, n) => flowerStage(n)), ['plant', 'plant', 'plant', 'bud', 'bud', 'bud', 'bud', 'flower']);
for (const species of expected) {
  assert.ok(isValidFlowerSpecies(species));
  for (const [base, region] of [['en', 'en-US'], ['fa', 'fa-IR'], ['fr', 'fr-FR']]) {
    assert.equal(flowerSpeciesName(species, region), FLOWER_SPECIES[species].name[base]);
    for (const stage of ['plant', 'bud', 'flower']) {
      const label = flowerBadgeLabel({ species, stage }, region);
      assert.ok(label.startsWith(FLOWER_SPECIES[species].name[base]));
      assert.ok(label.length > FLOWER_SPECIES[species].name[base].length + 2);
    }
  }
  for (const stage of ['plant', 'bud', 'flower']) {
    const natural = flowerSpriteGrid(species, stage, false, 'natural');
    assert.deepEqual([natural.w, natural.h, natural.d.length], [36, 44, 1584]);
    const thirsty = flowerSpriteGrid(species, stage, true, 'natural');
    assert.notDeepEqual(natural.d.slice(0, 34 * 36), thirsty.d.slice(0, 34 * 36));
    assert.deepEqual(natural.d.slice(35 * 36), thirsty.d.slice(35 * 36));
    for (const color of Object.keys(FLOWER_COLORS)) {
      const tinted = flowerSpriteGrid(species, stage, false, color);
      assert.deepEqual(tinted.d.slice(34 * 36), natural.d.slice(34 * 36));
      if (stage === 'plant' && species !== 'moon') assert.deepEqual(tinted.d, natural.d);
      const allowed = new Set([FLOWER_SPECIES[species].color]);
      const toHex = (values) => `#${values.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
      const base = [1, 3, 5].map((i) => parseInt(FLOWER_SPECIES[species].color.slice(i, i + 2), 16));
      allowed.add(toHex(base.map((v) => v + (255 - v) * (species === 'moon' ? .3 : .35))));
      if (species === 'moon') allowed.add(toHex(base.map((v) => v * .72)));
      natural.d.forEach((pixel, i) => {
        if (pixel !== tinted.d[i]) {
          assert.ok(allowed.has(pixel), `${species}/${stage}/${color}: fixed pixel changed at ${i}`);
          assert.ok(tinted.d[i], 'Tint must not erase pixels');
        }
      });
      const badge = flowerBadgeGrid(species, stage, color);
      assert.deepEqual([badge.w, badge.h, badge.d.length], [11, 11, 121]);
      assert.ok(badge.d.includes('var(--ink)'));
      const naturalBadge = flowerBadgeGrid(species, stage, 'natural');
      if (stage === 'plant') assert.deepEqual(badge.d, naturalBadge.d);
      else {
        assert.ok(badge.d.includes(FLOWER_COLORS[color].hex || FLOWER_SPECIES[species].color));
        naturalBadge.d.forEach((pixel, i) => {
          if (pixel !== badge.d[i]) assert.equal(pixel, FLOWER_SPECIES[species].color, 'Badge body must not be tinted');
        });
      }
    }
    assert.notDeepEqual(flowerSpriteGrid(species, 'flower', false, 'sky').d, flowerSpriteGrid(species, 'flower', false, 'lemon').d);
  }
}
// Freeze every original flower sprite and badge, all 17 colours, stages, thirst.
const hash = createHash('sha256');
for (const species of FLOWER_SPECIES_ORDER.slice(0, 12)) for (const stage of ['plant', 'bud', 'flower']) {
  for (const color of Object.keys(FLOWER_COLORS)) {
    for (const droop of [false, true]) hash.update(JSON.stringify(flowerSpriteGrid(species, stage, droop, color).d));
    hash.update(JSON.stringify(flowerBadgeGrid(species, stage, color).d));
  }
}
assert.equal(hash.digest('hex'), 'c2594f0ed57b6a21d1ad67f725b6cdec85ea083f087ad64d00a302ae666b2c0d');
assert.equal(flowerColorName('sky', 'fa-IR'), 'آبی آسمانی');
assert.equal(flowerColorName('sky', 'fr-FR'), 'Bleu ciel');
const keys = Object.keys(flowerCopy.en).sort();
for (const lang of ['fa', 'fr']) assert.deepEqual(Object.keys(flowerCopy[lang]).sort(), keys);
console.log('ok  catalogue, locale regions, badge labels, stages, pixel dimensions, colour isolation, original art unchanged');

function preserved(db) {
  return [
    ...['users', 'sessions', 'conversations', 'messages', 'message_attachments', 'reads', 'uploads', 'upload_parts']
      .map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()),
    db.prepare('SELECT * FROM user_flowers WHERE user_id = 1 ORDER BY id').all(),
    db.prepare('SELECT * FROM flower_garden_settings WHERE user_id = 1').all(),
  ];
}

let clock = tehranWallToUtc('2026-12-01', 23 * 60 + 59);
const realNow = Date.now;
Date.now = () => clock;
async function exercise(db, dispatch) {
  flowerFixture(db);
  const before = preserved(db);
  async function call(path = 'flower', method = 'GET', data, status = 200, token = 'flower-grower') {
    const response = await dispatch(`/api/${path}`, {
      method, headers: { cookie: `pg_session=${token}`, 'content-type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const body = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  }
  for (const species of ['unknown-cactus', '__proto__', 'toString', '', null]) {
    assert.equal((await call('flower', 'POST', { species }, 400)).code, 'FLOWER_INVALID_SPECIES');
  }
  assert.equal((await call('flower', 'POST', {}, 400)).code, 'FLOWER_INVALID_SPECIES');
  assert.equal((await call('flower', 'POST', { species: 'barrel' }, 401, '')).code, undefined);
  const original = (await call('flower', 'GET', undefined, 200, 'flower-legacy')).flower;
  assert.equal(original.active.species, 'rose');
  assert.equal(original.garden[0].color, 'sky');
  for (let index = 0; index < expected.length; index++) {
    const species = expected[index];
    let view = (await call('flower', 'POST', { species }, 201)).flower;
    assert.equal(view.active.species, species);
    assert.equal(view.active.stage, 'plant');
    assert.equal(view.active.waterCount, 0);
    assert.equal(view.visibility, 'only_me');
    assert.equal(view.garden.length, index);
    const id = view.active.id;
    const stored = () => db.prepare('SELECT * FROM user_flowers WHERE id = ?').get(id);
    await call('flower', 'POST', { species: 'rose' }, 409);
    await call('flower/move', 'POST', {}, 409);
    await call('flower/color', 'PATCH', { color: 'invalid' }, 400);
    view = (await call('flower/color', 'PATCH', { color: 'sky' })).flower;
    assert.equal(view.active.color, 'sky');
    for (let n = 1; n <= 7; n++) {
      if (n === 2) {
        clock += 2 * 86400000;
        const missed = (await call()).flower.active;
        assert.equal(missed.droop, true);
        assert.equal(missed.waterCount, 1);
        assert.equal(missed.canWater, true);
        assert.equal(stored().water_count, 1);
      } else if (n > 1) clock += 86400000;
      view = (await call('flower/water', 'POST', {})).flower;
      assert.equal(view.active.waterCount, n);
      assert.equal(view.active.stage, flowerStage(n));
      assert.equal(view.active.droop, false);
      assert.equal(view.active.wateredToday, true);
      assert.equal(view.active.canWater, false);
      assert.equal(stored().last_watered_day, tehranDayKey(clock));
      await call('flower/water', 'POST', {}, 409);
      if (n === 1) {
        const badge = (await call('auth/me')).user.flowerBadge;
        assert.deepEqual(badge, { species, stage: 'plant', color: 'sky' });
        // Cross Tehran midnight without waiting 24 hours.
        clock = tehranWallToUtc(tehranDayKey(clock), 23 * 60 + 59) + 60001;
        assert.equal((await call()).flower.active.canWater, true);
      }
    }
    assert.equal(view.active.canMove, true);
    const bloom = stored().bloomed_at;
    clock += 30 * 86400000;
    assert.equal((await call()).flower.active.droop, false);
    view = (await call('flower/move', 'POST', {})).flower;
    assert.equal(view.active, null);
    assert.equal(view.garden.length, index + 1);
    assert.equal(view.garden[0].id, id);
    assert.equal(view.garden[0].color, 'sky');
    assert.equal(stored().bloomed_at, bloom);
    assert.ok(stored().moved_at);
    const snapshot = stored();
    await call('flower/color', 'PATCH', { color: 'lemon' }, 404);
    await call('flower/water', 'POST', {}, 404);
    assert.deepEqual(stored(), snapshot);
    assert.deepEqual(preserved(db), before);
  }
  await call('flower', 'POST', { species: 'rose' }, 201);
  assert.equal((await call('auth/me')).user.id, 3);
  assert.equal((await call('auth/me', 'GET', undefined, 200, 'flower-legacy')).user.id, 1);
  assert.deepEqual(preserved(db), before);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  const row = db.prepare('SELECT * FROM user_flowers WHERE user_id = 1 AND moved_at IS NULL').get();
  assert.equal(flowerClientView(row, '2030-01-01').waterCount, 4);
  console.log('ok  eight cactus keys, invalid keys, auth, daily limits/Tehran midnight, missed days, 0–7 stages, colours, garden, old flowers/messages/media intact');
}

try {
  const temp = join(tmpdir(), 'opencode');
  mkdirSync(temp, { recursive: true });
  const work = mkdtempSync(join(temp, 'twenty-flowers-'));
  try {
    for (const dir of ['package.json', 'server', 'shared', 'functions/_lib']) {
      cpSync(new URL(`../${dir}`, import.meta.url), join(work, dir), { recursive: true });
    }
    mkdirSync(join(work, 'data'));
    const initial = new DatabaseSync(join(work, 'data/pixelgram.db'));
    initial.exec(source('schema.sql').split('-- Built-in profile:')[0]);
    initial.close();
    const { db } = await import(pathToFileURL(join(work, 'server/db.js')));
    const { handleApi } = await import(pathToFileURL(join(work, 'server/api.js')));
    const server = createServer((req, res) => handleApi(req, res, new URL(req.url, 'http://localhost')));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      console.log('Node HTTP / isolated temporary database');
      await exercise(db, (path, init) => fetch(`http://127.0.0.1:${server.address().port}${path}`, init));
    } finally {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(source('schema.sql').split('-- Built-in profile:')[0]);
    const DB = flowerD1(db);
    console.log('Pages handler / in-memory SQLite D1 adapter');
    await exercise(db, (path, init) => onRequest({ request: new Request(`http://localhost${path}`, init), env: { DB } }));
  } finally {
    db.close();
  }
} finally {
  Date.now = realNow;
}
console.log('PASS My Flower cacti on both backends');
