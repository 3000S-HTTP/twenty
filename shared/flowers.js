/**
 * Shared, runtime-agnostic catalogue and rules for My Flower.
 *
 * Both backends (`server/api.js` on Node and `functions/api/[[path]].js` on
 * Cloudflare) and the browser client import this file, so the species, colours,
 * growth thresholds and badge labels can never drift apart. Species and colour
 * keys are validated here; the database intentionally has no CHECK constraint
 * on them so more can be added later without a migration.
 */
import { tehranDayKey, addDays } from './window.js';

/* Growth counts days watered, not days passed. */
export const FLOWER_PLANT_MAX = 2; // 0..2 -> plant
export const FLOWER_BUD_MAX = 6;   // 3..6 -> bud
export const FLOWER_BLOOM_AT = 7;  // 7 -> flower
export const FLOWER_STAGE_ORDER = ['plant', 'bud', 'flower'];

export const CACTUS_SPECIES_ORDER = [
  'barrel', 'saguaro', 'opuntia', 'mammillaria', 'oldman', 'astrophytum', 'moon', 'schlumbergera',
];

export const FLOWER_SPECIES_ORDER = [
  'rose', 'lilium', 'tulip', 'narcissus', 'sunflower', 'geranium',
  'poppy', 'iris', 'orchid', 'jasmine', 'hyacinth', 'carnation',
  ...CACTUS_SPECIES_ORDER,
];

/** Natural bloom colour (or grafted head for moon); existing keys stay unchanged. */
export const FLOWER_SPECIES = {
  rose: { color: '#c9354f', name: { en: 'Rose', fa: 'رز', fr: 'Rose' } },
  lilium: { color: '#ec6a9c', name: { en: 'Lilium', fa: 'لیلیوم', fr: 'Lis' } },
  tulip: { color: '#e8512f', name: { en: 'Tulip', fa: 'لاله', fr: 'Tulipe' } },
  narcissus: { color: '#f2b632', name: { en: 'Narcissus', fa: 'نرگس', fr: 'Narcisse' } },
  sunflower: { color: '#f4c020', name: { en: 'Sunflower', fa: 'آفتابگردان', fr: 'Tournesol' } },
  geranium: { color: '#ef4a63', name: { en: 'Geranium', fa: 'شمعدانی', fr: 'Géranium' } },
  poppy: { color: '#e3262b', name: { en: 'Poppy', fa: 'شقایق', fr: 'Coquelicot' } },
  iris: { color: '#6b4fc4', name: { en: 'Iris', fa: 'زنبق', fr: 'Iris' } },
  orchid: { color: '#b45bc0', name: { en: 'Orchid', fa: 'ارکیده', fr: 'Orchidée' } },
  jasmine: { color: '#f4f1e4', name: { en: 'Jasmine', fa: 'یاس', fr: 'Jasmin' } },
  hyacinth: { color: '#4a78d6', name: { en: 'Hyacinth', fa: 'سنبل', fr: 'Jacinthe' } },
  carnation: { color: '#f07f8f', name: { en: 'Carnation', fa: 'میخک', fr: 'Œillet' } },
  barrel: { family: 'cactus', color: '#f1d43a', name: { en: 'Golden barrel', fa: 'کاکتوس طلایی', fr: 'Coussin de belle-mère' } },
  saguaro: { family: 'cactus', color: '#fffdf4', name: { en: 'Saguaro', fa: 'ساگوارو', fr: 'Saguaro' } },
  opuntia: { family: 'cactus', color: '#ee7a1c', name: { en: 'Prickly pear', fa: 'کاکتوس گلابی', fr: 'Figuier de Barbarie' } },
  mammillaria: { family: 'cactus', color: '#ee8fb4', name: { en: 'Pincushion', fa: 'کاکتوس سوزن‌دان', fr: 'Mammillaria' } },
  oldman: { family: 'cactus', color: '#d96d94', name: { en: 'Old man cactus', fa: 'کاکتوس پیرمرد', fr: 'Tête de vieillard' } },
  astrophytum: { family: 'cactus', color: '#f6e7a0', name: { en: 'Bishop’s cap', fa: 'کلاه اسقف', fr: 'Bonnet d’évêque' } },
  moon: { family: 'cactus', color: '#e54848', name: { en: 'Moon cactus', fa: 'کاکتوس ماه', fr: 'Cactus lune' } },
  schlumbergera: { family: 'cactus', color: '#d1247f', name: { en: 'Christmas cactus', fa: 'کاکتوس کریسمس', fr: 'Cactus de Noël' } },
};

export const FLOWER_COLOR_ORDER = [
  'natural', 'anar', 'cherry', 'magenta', 'pink', 'peach', 'orange', 'lemon',
  'mint', 'turq', 'sky', 'petrol', 'navy', 'lilac', 'plum', 'pearl', 'velvet',
];

/** Seventeen colour options; only blooms (or the moon cactus head) are tinted. */
export const FLOWER_COLORS = {
  natural: { name: { en: 'Natural', fa: 'طبیعی', fr: 'Naturel' } },
  anar: { hex: '#a3132f', name: { en: 'Pomegranate', fa: 'اناری', fr: 'Grenade' } },
  cherry: { hex: '#6e0f2e', name: { en: 'Cherry', fa: 'چری', fr: 'Cerise' } },
  magenta: { hex: '#d1247f', name: { en: 'Magenta', fa: 'سرخابی', fr: 'Magenta' } },
  pink: { hex: '#ee8fb4', name: { en: 'Blush', fa: 'صورتی', fr: 'Rose tendre' } },
  peach: { hex: '#f4977a', name: { en: 'Peach', fa: 'گلبهی', fr: 'Pêche' } },
  orange: { hex: '#ee7a1c', name: { en: 'Tangerine', fa: 'نارنجی', fr: 'Mandarine' } },
  lemon: { hex: '#f1d43a', name: { en: 'Lemon', fa: 'لیمویی', fr: 'Citron' } },
  mint: { hex: '#9fc98a', name: { en: 'Mint', fa: 'سبز پسته‌ای', fr: 'Menthe' } },
  turq: { hex: '#1fa9a6', name: { en: 'Turquoise', fa: 'فیروزه‌ای', fr: 'Turquoise' } },
  sky: { hex: '#6cb4ee', name: { en: 'Sky', fa: 'آبی آسمانی', fr: 'Bleu ciel' } },
  petrol: { hex: '#14586b', name: { en: 'Petrol blue', fa: 'آبی نفتی', fr: 'Bleu pétrole' } },
  navy: { hex: '#26357c', name: { en: 'Navy', fa: 'سرمه‌ای', fr: 'Bleu marine' } },
  lilac: { hex: '#b9a0e0', name: { en: 'Lilac', fa: 'یاسی', fr: 'Lilas' } },
  plum: { hex: '#55205f', name: { en: 'Aubergine', fa: 'بادمجانی', fr: 'Aubergine' } },
  pearl: { hex: '#f3ece0', name: { en: 'Pearl', fa: 'صدفی', fr: 'Perle' } },
  velvet: { hex: '#38232f', name: { en: 'Velvet black', fa: 'مشکی مخملی', fr: 'Noir velours' } },
};

export const FLOWER_STAGE_NAMES = {
  plant: { en: 'Plant', fa: 'گیاه', fr: 'Plant' },
  bud: { en: 'Bud', fa: 'غنچه', fr: 'Bouton' },
  flower: { en: 'Flower', fa: 'گل', fr: 'Fleur' },
};

const CACTUS_STAGE_NAMES = {
  plant: { en: 'Cactus', fa: 'کاکتوس', fr: 'Cactus' },
  bud: { en: 'Budding', fa: 'غنچه‌دار', fr: 'En bouton' },
  flower: { en: 'In bloom', fa: 'شکوفه‌دار', fr: 'En fleurs' },
};

export const FLOWER_GARDEN_VISIBILITY = Object.freeze({
  ONLY_ME: 'only_me',
  EVERYONE: 'everyone',
});
export const FLOWER_GARDEN_VISIBILITIES = new Set(Object.values(FLOWER_GARDEN_VISIBILITY));

export const isValidFlowerSpecies = (value) => Object.prototype.hasOwnProperty.call(FLOWER_SPECIES, String(value || ''));
export const isCactusSpecies = (species) => isValidFlowerSpecies(species) && FLOWER_SPECIES[species].family === 'cactus';
export const isValidFlowerColor = (value) => Object.prototype.hasOwnProperty.call(FLOWER_COLORS, String(value || ''));
export const isValidFlowerVisibility = (value) => FLOWER_GARDEN_VISIBILITIES.has(String(value || ''));

/** 0..2 plant, 3..6 bud, 7 flower. */
export function flowerStage(waterCount) {
  const n = Number(waterCount) || 0;
  if (n >= FLOWER_BLOOM_AT) return 'flower';
  if (n > FLOWER_PLANT_MAX) return 'bud';
  return 'plant';
}

function pickLang(lang) {
  const base = String(lang).split('-')[0];
  return base === 'fa' || base === 'fr' ? base : 'en';
}

export function flowerSpeciesName(species, lang = 'en') {
  const row = FLOWER_SPECIES[species];
  return row ? row.name[pickLang(lang)] || row.name.en : '';
}

export function flowerColorName(color, lang = 'en') {
  const row = FLOWER_COLORS[color];
  return row ? row.name[pickLang(lang)] || row.name.en : '';
}

export function flowerStageName(stage, lang = 'en', species = '') {
  const row = (isCactusSpecies(species) ? CACTUS_STAGE_NAMES : FLOWER_STAGE_NAMES)[stage];
  return row ? row[pickLang(lang)] || row.en : '';
}

export function flowerBadgeLabel(badge, lang = 'en') {
  if (!badge || !isValidFlowerSpecies(badge.species)) return '';
  const sep = pickLang(lang) === 'fa' ? '، ' : ', ';
  return `${flowerSpeciesName(badge.species, lang)}${sep}${flowerStageName(badge.stage, lang, badge.species)}`;
}

/** SQL fragment selecting the active flower of `alias` as JSON, for the same
 *  user queries that already load names. `alias` is always an internal table
 *  alias, never user input. */
export function flowerBadgeSubquery(alias = 'u') {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error('Invalid SQL alias');
  return `(SELECT json_object('species', f.species, 'color', f.color, 'waterCount', f.water_count)
           FROM user_flowers f
          WHERE f.user_id = ${alias}.id AND f.moved_at IS NULL
          LIMIT 1)`;
}

/** Convert a JSON string or object from a query into the public badge shape. */
export function flowerBadgeFromValue(value) {
  if (!value) return null;
  let data = value;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return null; }
  }
  if (!data || typeof data !== 'object' || !isValidFlowerSpecies(data.species)) return null;
  return {
    species: data.species,
    stage: flowerStage(data.waterCount),
    color: isValidFlowerColor(data.color) ? data.color : 'natural',
  };
}

export function flowerBadgeFromRow(row, key = 'flower_json') {
  return row ? flowerBadgeFromValue(row[key]) : null;
}

/** A missed full day makes the plant thirsty until watered; growth never
 *  regresses and nothing dies. Bloomed plants stop showing thirst. */
export function flowerDroop(row, today = tehranDayKey()) {
  if (!row || row.moved_at) return false;
  if ((Number(row.water_count) || 0) >= FLOWER_BLOOM_AT) return false;
  const anchor = row.last_watered_day || tehranDayKey(Number(row.planted_at) || Date.now());
  try {
    return String(today) > addDays(anchor, 1);
  } catch {
    return false;
  }
}

/** Public view of one stored flower row. */
export function flowerClientView(row, today = tehranDayKey()) {
  if (!row) return null;
  const waterCount = Math.max(0, Math.min(FLOWER_BLOOM_AT, Number(row.water_count) || 0));
  const bloomed = waterCount >= FLOWER_BLOOM_AT;
  const moved = !!row.moved_at;
  const wateredToday = row.last_watered_day === today;
  return {
    id: Number(row.id),
    species: row.species,
    color: isValidFlowerColor(row.color) ? row.color : 'natural',
    waterCount,
    stage: flowerStage(waterCount),
    plantedAt: Number(row.planted_at) || 0,
    bloomedAt: row.bloomed_at ? Number(row.bloomed_at) : null,
    movedAt: row.moved_at ? Number(row.moved_at) : null,
    wateredToday,
    droop: flowerDroop(row, today),
    canWater: !moved && !bloomed && !wateredToday,
    canMove: !moved && bloomed,
    canChangeColor: !moved,
  };
}
