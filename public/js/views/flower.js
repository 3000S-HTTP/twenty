/**
 * My Flower: choose one personal flower, water it once a day, tint it, move it
 * to a private-by-default garden when it blooms, and grow the next one.
 *
 * The reference drawing code is reused through flower-art.js; all state and
 * checks live on the server. Garden shelves are read-only when visited by
 * someone else and the owner controls visibility from their own garden.
 */
import {
  el, icon, clear, spinner, emptyState, toast, avatar, userLink, flowerBadge, creatorBadge, authorName,
} from '../ui.js';
import { flowerSpriteSvg, flowerSwatchBackground } from '../flower-art.js';
import {
  FLOWER_SPECIES_ORDER, FLOWER_COLOR_ORDER, FLOWER_GARDEN_VISIBILITY,
  FLOWER_BLOOM_AT, flowerSpeciesName, flowerColorName, flowerStageName, isCactusSpecies,
} from '../../../shared/flowers.js';
import { api } from '../api.js';
import { state, navigate, onRouteCleanup } from '../store.js';
import { t, formatNumber, locale } from '../i18n.js';

const VISIBILITY_VALUES = [FLOWER_GARDEN_VISIBILITY.ONLY_ME, FLOWER_GARDEN_VISIBILITY.EVERYONE];

const plantText = (species, key, vars) => t(`${isCactusSpecies(species) ? 'cactus' : 'flower'}.${key}`, vars);

function formatFlowerDate(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  try {
    return new Date(n).toLocaleDateString(locale(), {
      year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Tehran',
    });
  } catch {
    return new Date(n).toLocaleDateString();
  }
}

function visibilityLabel(value) {
  return value === FLOWER_GARDEN_VISIBILITY.EVERYONE ? t('flower.all') : t('flower.only');
}

function buildGardenView(flowers, { editable = false, visibility = 'only_me', onVisibility = null } = {}) {
  const card = el('section', { class: 'frame flower-card flower-garden-card' });
  if (editable) {
    card.appendChild(el('b', { class: 'flower-label', text: t('flower.who') }));
    const row = el('div', { class: 'flower-visibility' });
    for (const value of VISIBILITY_VALUES) {
      const active = visibility === value;
      row.appendChild(el('button', {
        class: `btn sm${active ? ' btn-primary' : ''}`, type: 'button',
        'aria-pressed': active ? 'true' : 'false',
        onClick: () => { if (!active && onVisibility) onVisibility(value); },
      }, value === FLOWER_GARDEN_VISIBILITY.ONLY_ME ? icon('lock', 'sm') : icon('people', 'sm'),
        el('span', { text: visibilityLabel(value) })));
    }
    card.appendChild(row);
  }

  const shelves = el('div', { class: 'flower-shelves' });
  const rowCount = Math.max(2, Math.ceil(flowers.length / 3));
  for (let r = 0; r < rowCount; r += 1) {
    const shelf = el('div', { class: 'flower-shelf' });
    for (const flower of flowers.slice(r * 3, r * 3 + 3)) {
      const speciesName = flowerSpeciesName(flower.species, locale());
      const figure = el('figure', { class: 'flower-plant' },
        flowerSpriteSvg(flower.species, 'flower', false, flower.color, 'flower-sprite flower-shelf-art'),
        el('figcaption', {},
          el('b', { text: speciesName }),
          el('span', { class: 'flower-meta', text: flowerColorName(flower.color, locale()) }),
          el('span', { class: 'flower-meta', text: plantText(flower.species, 'planted', { date: formatFlowerDate(flower.plantedAt) }) }),
          el('span', { class: 'flower-meta', text: plantText(flower.species, 'bloomed', { date: formatFlowerDate(flower.bloomedAt || flower.movedAt || flower.plantedAt) }) }),
        ),
      );
      shelf.appendChild(figure);
    }
    shelves.appendChild(shelf);
  }
  card.appendChild(shelves);
  if (!flowers.length) card.appendChild(el('p', { class: 'hint flower-empty', text: t('flower.empty') }));
  return card;
}

export async function renderFlower(mount, { tab: initialTab } = {}) {
  const wrap = el('div', { class: 'container flower-page' });
  mount.appendChild(wrap);
  let alive = true;
  let data = null;
  let busy = false;
  let tab = ['pick', 'care', 'garden'].includes(initialTab) ? initialTab : 'pick';
  let category = null;

  onRouteCleanup(() => { alive = false; });

  const header = el('div', { class: 'page-header flower-header' },
    el('h1', { class: 'page-title' }, icon('flower'), t('flower.title')),
  );
  const tabsBox = el('div', { class: 'flower-tabs', role: 'tablist', 'aria-label': t('flower.title') });
  const body = el('div', { id: 'flower-tab-panel', class: 'flower-body', role: 'tabpanel' });
  wrap.append(header, tabsBox, body);

  function paintTabs() {
    clear(tabsBox);
    const items = [
      ['pick', 'flower.pick'],
      ['care', 'flower.care'],
      ['garden', 'flower.garden'],
    ];
    for (const [id, key] of items) {
      const active = tab === id;
      const selectTab = (next) => {
        if (busy) return;
        tab = next;
        render();
        tabsBox.querySelector(`#flower-tab-${next}`)?.focus();
      };
      tabsBox.appendChild(el('button', {
        id: `flower-tab-${id}`, class: `flower-tab${active ? ' is-active' : ''}`, type: 'button', role: 'tab',
        'aria-controls': 'flower-tab-panel',
        'aria-selected': active ? 'true' : 'false', tabIndex: active ? '0' : '-1',
        onClick: () => selectTab(id),
        onKeydown: (event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const direction = document.documentElement.dir === 'rtl' ? -1 : 1;
          const step = event.key === 'ArrowRight' ? direction : -direction;
          const index = items.findIndex(([value]) => value === id);
          selectTab(event.key === 'Home' ? 'pick' : event.key === 'End' ? 'garden' : items[(index + step + items.length) % items.length][0]);
        },
      }, t(key)));
    }
  }

  async function load() {
    try {
      const result = await api.flowerState();
      if (!alive) return;
      data = result.flower;
      if (category === null) category = isCactusSpecies(data.active?.species) ? 'cacti' : 'flowers';
      if (!data.active && tab === 'care') tab = 'pick';
      render();
    } catch (error) {
      if (!alive) return;
      clear(wrap);
      wrap.appendChild(emptyState('flower', t('flower.title'), error.message || t('flower.loadError'),
        el('button', { class: 'btn btn-primary', type: 'button', onClick: () => { clear(wrap); wrap.append(header, tabsBox, body); load(); } },
          icon('retry', 'sm'), t('app.retry'))));
    }
  }

  async function pick(species) {
    if (busy || data?.active) return;
    busy = true;
    render();
    try {
      const result = await api.pickFlower(species);
      if (!alive) return;
      data = result.flower;
      busy = false;
      tab = 'care';
      toast(plantText(species, 'pickedToast', { name: flowerSpeciesName(species, locale()) }), 'success');
      render();
    } catch (error) {
      if (!alive) return;
      busy = false;
      toast(error.message, 'error');
      render();
    }
  }

  async function water() {
    if (busy || !data?.active?.canWater) return;
    busy = true;
    render();
    const stageEl = body.querySelector('.flower-stage');
    const reduce = typeof window !== 'undefined' && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (stageEl && !reduce) {
      for (let i = 0; i < 9; i += 1) {
        const drop = el('i', { class: 'flower-drop', 'aria-hidden': 'true' });
        drop.style.left = `calc(50% + ${(i % 5 - 2) * 18}px)`;
        drop.style.top = `${20 + (i % 3) * 14}px`;
        drop.style.animationDelay = `${i * 0.05}s`;
        stageEl.appendChild(drop);
      }
    }
    try {
      const result = await api.waterFlower();
      if (!alive) return;
      data = result.flower;
      if (!reduce) await new Promise((resolve) => { setTimeout(resolve, 620); });
      if (!alive) return;
      busy = false;
      render();
      if (data.active && data.active.waterCount >= FLOWER_BLOOM_AT) {
        toast(plantText(data.active.species, 'bloomedToast', { name: flowerSpeciesName(data.active.species, locale()) }), 'success');
      }
    } catch (error) {
      if (!alive) return;
      busy = false;
      toast(error.message, 'error');
      render();
    }
  }

  async function setColor(color) {
    if (busy || !data?.active || !data.active.canChangeColor) return;
    busy = true;
    try {
      const result = await api.setFlowerColor(color);
      if (!alive) return;
      data = result.flower;
      busy = false;
      render();
    } catch (error) {
      if (!alive) return;
      busy = false;
      toast(error.message, 'error');
    }
  }

  async function moveToGarden() {
    if (busy || !data?.active?.canMove) return;
    const species = data.active.species;
    busy = true;
    render();
    try {
      const result = await api.moveFlowerToGarden();
      if (!alive) return;
      data = result.flower;
      busy = false;
      tab = 'garden';
      toast(plantText(species, 'movedToast'), 'success');
      render();
    } catch (error) {
      if (!alive) return;
      busy = false;
      toast(error.message, 'error');
      render();
    }
  }

  async function setVisibility(visibility) {
    if (busy) return;
    busy = true;
    try {
      const result = await api.setGardenVisibility(visibility);
      if (!alive) return;
      data = result.flower;
      busy = false;
      render();
    } catch (error) {
      if (!alive) return;
      busy = false;
      toast(error.message, 'error');
    }
  }

  function renderPick() {
    const card = el('section', { class: 'frame flower-card' });
    card.appendChild(el('p', { class: 'flower-ask', text: data.active ? plantText(data.active.species, 'busy') : t('flower.ask') }));
    const categories = el('div', { class: 'flower-tabs flower-category-tabs', role: 'tablist', 'aria-label': t('flower.categories') });
    const selectCategory = (id, focus = false) => {
      category = id;
      render();
      if (focus) body.querySelector(`#flower-category-${id}`)?.focus();
    };
    for (const id of ['flowers', 'cacti']) {
      const selected = category === id;
      categories.appendChild(el('button', {
        id: `flower-category-${id}`, class: `flower-tab${selected ? ' is-active' : ''}`,
        type: 'button', role: 'tab', 'aria-selected': String(selected),
        'aria-controls': 'flower-species-panel', tabIndex: selected ? 0 : -1,
        onClick: () => selectCategory(id, true),
        onKeydown: (event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          selectCategory(event.key === 'Home' ? 'flowers' : event.key === 'End' ? 'cacti' : id === 'flowers' ? 'cacti' : 'flowers', true);
        },
      }, t(`flower.${id}`)));
    }
    card.appendChild(categories);
    const picker = el('div', { id: 'flower-species-panel', class: 'flower-picker', role: 'tabpanel', 'aria-labelledby': `flower-category-${category}` });
    for (const species of FLOWER_SPECIES_ORDER.filter((key) => isCactusSpecies(key) === (category === 'cacti'))) {
      const selected = !!data.active && data.active.species === species;
      const disabled = !!data.active && !selected;
      const color = selected ? data.active.color : 'natural';
      const button = el('button', {
        class: `flower-pick${selected ? ' is-selected' : ''}`, type: 'button',
        disabled: disabled || busy || !!data.active,
        'aria-pressed': selected ? 'true' : 'false',
        onClick: () => pick(species),
      },
        flowerSpriteSvg(species, 'flower', false, color, 'flower-sprite flower-pick-art'),
        el('span', { text: flowerSpeciesName(species, locale()) }),
      );
      picker.appendChild(button);
    }
    card.appendChild(picker);
    return card;
  }

  function renderCare() {
    const active = data.active;
    const card = el('section', { class: 'frame flower-card flower-care-card' });
    if (!active) {
      card.appendChild(el('p', { class: 'flower-none', text: t('flower.none') }));
      card.appendChild(el('div', { class: 'flower-row' },
        el('button', { class: 'btn btn-primary', type: 'button', onClick: () => { tab = 'pick'; render(); } },
          icon('flower', 'sm'), t('flower.pick'))));
      return card;
    }
    const speciesName = flowerSpeciesName(active.species, locale());
    const stageName = flowerStageName(active.stage, locale(), active.species);
    card.appendChild(el('h2', { class: 'flower-care-title', text: `${speciesName} · ${stageName}` }));

    const stage = el('div', { class: 'flower-stage' },
      flowerSpriteSvg(active.species, active.stage, active.droop, active.color, 'flower-sprite flower-stage-art'),
    );
    card.appendChild(stage);

    const steps = el('div', { class: 'flower-steps', 'aria-hidden': 'true' });
    for (let i = 0; i < FLOWER_BLOOM_AT; i += 1) {
      steps.appendChild(el('i', { class: i < active.waterCount ? 'is-filled' : '' }));
    }
    card.appendChild(steps);
    card.appendChild(el('p', { class: `flower-days${active.droop ? ' is-droopy' : ''}`, text: active.droop ? plantText(active.species, 'thirsty') : t('flower.days', { n: formatNumber(active.waterCount) }) }));

    const row = el('div', { class: 'flower-row' });
    if (active.waterCount >= FLOWER_BLOOM_AT) {
      row.appendChild(el('button', {
        class: 'btn btn-primary flower-main-btn', type: 'button', disabled: busy, onClick: moveToGarden,
      }, icon('sprout', 'sm'), plantText(active.species, 'move')));
    } else {
      const done = active.wateredToday || !active.canWater;
      row.appendChild(el('button', {
        class: 'btn btn-primary flower-main-btn', type: 'button', disabled: busy || done, onClick: water,
      }, icon('drop', 'sm'), plantText(active.species, done ? 'done' : 'water')));
    }
    card.appendChild(row);

    if (active.canChangeColor) {
      const colorName = flowerColorName(active.color, locale());
      const colorLabel = active.species === 'moon' ? t('cactus.headColor') : plantText(active.species, 'color');
      card.appendChild(el('p', { class: 'flower-color-label' },
        el('b', { text: colorLabel }), el('span', { text: `: ${colorName}` })));
      const swatches = el('div', { class: 'flower-swatches', role: 'group', 'aria-label': colorLabel });
      for (const key of FLOWER_COLOR_ORDER) {
        const name = flowerColorName(key, locale());
        const selected = active.color === key;
        const button = el('button', {
          class: `flower-swatch${selected ? ' is-selected' : ''}`, type: 'button',
          style: { background: flowerSwatchBackground(active.species, key) },
          title: name, 'aria-label': name, 'aria-pressed': selected ? 'true' : 'false',
          disabled: busy, onClick: () => setColor(key),
        });
        swatches.appendChild(button);
      }
      card.appendChild(swatches);
    }
    return card;
  }

  function render() {
    if (!data) return;
    paintTabs();
    body.setAttribute('aria-labelledby', `flower-tab-${tab}`);
    clear(body);
    if (tab === 'pick') body.appendChild(renderPick());
    else if (tab === 'care') body.appendChild(renderCare());
    else body.appendChild(buildGardenView(data.garden || [], {
      editable: true,
      visibility: data.visibility,
      onVisibility: setVisibility,
    }));
  }

  await load();
}

export async function renderGarden(mount, { username } = {}) {
  const wrap = el('div', { class: 'container flower-page flower-garden-page' });
  mount.appendChild(wrap);
  let alive = true;
  let data = null;
  let busy = false;
  onRouteCleanup(() => { alive = false; });

  const header = el('div', { class: 'page-header flower-header' },
    el('h1', { class: 'page-title' }, icon('sprout'), t('flower.garden')),
  );
  const ownerBox = el('div', { class: 'flower-owner-slot' });
  const body = el('div', { class: 'flower-body' });
  wrap.append(header, ownerBox, body);

  function render() {
    if (!data) return;
    clear(ownerBox);
    const owner = data.owner;
    if (owner) {
      ownerBox.appendChild(el('section', { class: 'frame flower-owner' },
        avatar(owner, 40),
        el('div', { class: 'flower-owner-who' },
          el('span', { class: 'name-row flower-owner-name' },
            userLink(owner, 'flower-owner-link'),
            flowerBadge(owner),
            creatorBadge(owner),
          ),
          el('span', { class: 'handle', text: `@${owner.username}` }),
        ),
        data.canEdit
          ? el('button', {
              class: 'btn sm btn-ghost', type: 'button',
              onClick: () => navigate('/flower'),
            }, icon('flower', 'sm'), t('flower.myFlower'))
          : null,
      ));
    }
    clear(body);
    body.appendChild(buildGardenView(data.flowers || [], {
      editable: !!data.canEdit,
      visibility: data.visibility,
      onVisibility: setVisibility,
    }));
  }

  async function setVisibility(visibility) {
    if (busy || !data?.canEdit) return;
    busy = true;
    try {
      const result = await api.setGardenVisibility(visibility);
      if (!alive) return;
      data.visibility = result.flower.visibility;
      data.flowers = result.flower.garden || [];
      busy = false;
      render();
    } catch (error) {
      if (!alive) return;
      busy = false;
      toast(error.message, 'error');
    }
  }

  async function load() {
    ownerBox.replaceChildren(spinner());
    try {
      const result = await api.garden(username);
      if (!alive) return;
      data = result;
      render();
    } catch (error) {
      if (!alive) return;
      clear(wrap);
      wrap.appendChild(emptyState('sprout', t('flower.garden'), error.message || t('flower.errPrivate'),
        el('button', {
          class: 'btn btn-primary', type: 'button',
          onClick: () => navigate(state.user ? `/u/${encodeURIComponent(state.user.username)}` : '/'),
        }, icon('back', 'sm'), t('flower.backProfile'))));
    }
  }

  await load();
}
