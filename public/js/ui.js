/**
 * Pixel-art UI toolkit: hand-drawn 16x16 icons, DOM helpers, toasts, modals.
 */

import { t, locale, formatNumber } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';

/* ------------------------------------------------------------------ */
/* Icons — each is a 16x16 grid where '#' marks a lit pixel.          */
/* ------------------------------------------------------------------ */

export const ICONS = {
  home: [
    '................',
    '.......##.......',
    '......####......',
    '.....######.....',
    '....########....',
    '...##########...',
    '..############..',
    '.##############.',
    '.##############.',
    '.##############.',
    '.#####....#####.',
    '.#####....#####.',
    '.#####....#####.',
    '.#####....#####.',
    '.##############.',
    '................',
  ],
  compass: [
    '................',
    '.....######.....',
    '...##......##...',
    '..#..........#..',
    '.##..........##.',
    '.#.....##.....#.',
    '.#....####....#.',
    '.#...##..##...#.',
    '.#...##..##...#.',
    '.#....####....#.',
    '.#.....##.....#.',
    '.##..........##.',
    '..#..........#..',
    '...##......##...',
    '.....######.....',
    '................',
  ],
  plus: [
    '................',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '...##########...',
    '...##########...',
    '...##########...',
    '...##########...',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '................',
  ],
  chat: [
    '................',
    '..############..',
    '.##############.',
    '.##############.',
    '.##############.',
    '.##############.',
    '.##..##..##..##.',
    '.##############.',
    '.##############.',
    '.##############.',
    '.##############.',
    '.#####..#####...',
    '..###....###....',
    '...#......#.....',
    '................',
    '................',
  ],
  user: [
    '................',
    '......####......',
    '.....######.....',
    '.....######.....',
    '.....######.....',
    '......####......',
    '................',
    '....########....',
    '...##########...',
    '..############..',
    '.##############.',
    '.##############.',
    '.##############.',
    '.##############.',
    '.##############.',
    '................',
  ],
  heart: [
    '................',
    '................',
    '...##....##.....',
    '..####..####....',
    '.###############',
    '.###############',
    '.###############',
    '.###############',
    '..#############.',
    '...###########..',
    '....#########...',
    '.....#######....',
    '......#####.....',
    '.......###......',
    '........#.......',
    '................',
  ],
  search: [
    '................',
    '...#####........',
    '..#.....#.......',
    '.#.......#......',
    '.#.......#......',
    '.#.......#......',
    '..#.....#.......',
    '...#####........',
    '.....###........',
    '.......###......',
    '.........###....',
    '...........##...',
    '............##..',
    '.............##.',
    '..............#.',
    '................',
  ],
  send: [
    '................',
    '................',
    '.##.............',
    '.####...........',
    '.######.........',
    '.########.......',
    '.##########.....',
    '.############...',
    '.##########.....',
    '.########.......',
    '.######.........',
    '.####...........',
    '.##.............',
    '................',
    '................',
    '................',
  ],
  image: [
    '................',
    '................',
    '....##....##....',
    '.##############.',
    '.##############.',
    '.##..........##.',
    '.##....##....##.',
    '.##...####...##.',
    '.##...####...##.',
    '.##....##....##.',
    '.##..........##.',
    '.##############.',
    '................',
    '................',
    '................',
    '................',
  ],
  pencil: [
    '................',
    '.............##.',
    '............###.',
    '...........###..',
    '..........###...',
    '.........###....',
    '........###.....',
    '.......###......',
    '......###.......',
    '.....###........',
    '....###.........',
    '...###..........',
    '..###...........',
    '.###............',
    '##..............',
    '................',
  ],
  trash: [
    '................',
    '.....######.....',
    '.....######.....',
    '...##########...',
    '...##########...',
    '....########....',
    '....#.#.#.#.....',
    '....#.#.#.#.....',
    '....#.#.#.#.....',
    '....#.#.#.#.....',
    '....#.#.#.#.....',
    '....########....',
    '.....######.....',
    '................',
    '................',
    '................',
  ],
  close: [
    '................',
    '................',
    '..##........##..',
    '..###......###..',
    '...###....###...',
    '....###..###....',
    '.....######.....',
    '......####......',
    '......####......',
    '.....######.....',
    '....###..###....',
    '...###....###...',
    '..###......###..',
    '..##........##..',
    '................',
    '................',
  ],
  back: [
    '................',
    '................',
    '................',
    '.......##.......',
    '......##........',
    '.....##.........',
    '....##..........',
    '..###...........',
    '.##############.',
    '..###...........',
    '....##..........',
    '.....##.........',
    '......##........',
    '.......##.......',
    '................',
    '................',
  ],
  check: [
    '................',
    '................',
    '..............##',
    '.............##.',
    '............##..',
    '...........##...',
    '..........##....',
    '..##.....##.....',
    '..###...##......',
    '...###.##.......',
    '....#####.......',
    '.....###........',
    '......#.........',
    '................',
    '................',
    '................',
  ],
  logout: [
    '................',
    '................',
    '..........#.....',
    '..........##....',
    '..........###...',
    '..........####..',
    '##############..',
    '##############..',
    '..........####..',
    '..........###...',
    '..........##....',
    '..........#.....',
    '................',
    '................',
    '................',
    '................',
  ],
  sparkle: [
    '................',
    '.......##.......',
    '.......##.......',
    '......####......',
    '...##.####.##...',
    '...##########...',
    '....########....',
    '..############..',
    '....########....',
    '...##########...',
    '...##.####.##...',
    '......####......',
    '.......##.......',
    '.......##.......',
    '................',
    '................',
  ],
  dots: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '..##..##..##....',
    '..##..##..##....',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
  ],
  gear: [
    '................',
    '................',
    '..############..',
    '......##........',
    '......##........',
    '..############..',
    '....##..........',
    '....##..........',
    '..############..',
    '........##......',
    '........##......',
    '..############..',
    '................',
    '................',
    '................',
    '................',
  ],
  lock: [
    '................',
    '.....######.....',
    '....##....##....',
    '....##....##....',
    '....##....##....',
    '..############..',
    '..############..',
    '..#..######..#..',
    '..#..######..#..',
    '..#..#....#..#..',
    '..#..#.##.#..#..',
    '..#..#....#..#..',
    '..#..######..#..',
    '..############..',
    '................',
    '................',
  ],
  share: [
    '................',
    '.......##.......',
    '......####......',
    '.....######.....',
    '....##.##.##....',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '..############..',
    '..############..',
    '..##........##..',
    '..##........##..',
    '..##........##..',
    '..############..',
    '..############..',
    '................',
  ],
  star: [
    '................',
    '.......##.......',
    '.......##.......',
    '......####......',
    '......####......',
    '################',
    '.##############.',
    '..############..',
    '...##########...',
    '....########....',
    '...##########...',
    '..###..##..###..',
    '.##....##....##.',
    '##.....##.....##',
    '................',
    '................',
  ],
  bell: [
    '................',
    '......####......',
    '.....######.....',
    '.....######.....',
    '....########....',
    '....########....',
    '....########....',
    '...##########...',
    '...##########...',
    '..############..',
    '..############..',
    '.##############.',
    '.##############.',
    '......####......',
    '................',
    '................',
  ],
  people: [
    '................',
    '..###....###....',
    '.#####..#####...',
    '.#####..#####...',
    '..###....###....',
    '................',
    '.#####..#####...',
    '##############..',
    '##############..',
    '##############..',
    '##############..',
    '.############...',
    '................',
    '................',
    '................',
    '................',
  ],
};

/** Build an inline SVG from a 16x16 character grid, merging runs. */
export function icon(name, className = '') {
  const grid = ICONS[name] || ICONS.sparkle;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${grid[0].length} ${grid.length}`);
  svg.setAttribute('class', `pixel-icon ${className}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('fill', 'currentColor');

  for (let y = 0; y < grid.length; y += 1) {
    const row = grid[y];
    let runStart = -1;
    for (let x = 0; x <= row.length; x += 1) {
      const lit = row[x] === '#';
      if (lit && runStart < 0) runStart = x;
      if (!lit && runStart >= 0) {
        const rect = document.createElementNS(NS, 'rect');
        rect.setAttribute('x', runStart);
        rect.setAttribute('y', y);
        rect.setAttribute('width', x - runStart);
        rect.setAttribute('height', 1);
        svg.appendChild(rect);
        runStart = -1;
      }
    }
  }
  return svg;
}

/* ------------------------------------------------------------------ */
/* DOM helpers                                                         */
/* ------------------------------------------------------------------ */

function appendChildren(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

/** Create an element. `props` supports class, text, html, style, dataset, on*, and attributes. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'style') {
      if (typeof value === 'string') node.style.cssText = value;
      else {
        for (const [prop, val] of Object.entries(value)) {
          if (val === null || val === undefined) continue;
          // Custom properties must go through setProperty.
          if (prop.startsWith('--')) node.style.setProperty(prop, val);
          else node.style[prop] = val;
        }
      }
    } else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'for') node.htmlFor = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key in node && typeof value !== 'object') {
      node[key] = value;
    } else {
      node.setAttribute(key, value);
    }
  }
  appendChildren(node, children);
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function fragment(...children) {
  const f = document.createDocumentFragment();
  appendChildren(f, children);
  return f;
}

/* ------------------------------------------------------------------ */
/* Avatars, links, time                                                */
/* ------------------------------------------------------------------ */

export function avatar(user, size = 40) {
  const box = el('span', { class: 'avatar', style: { '--av-size': `${size}px` } });
  if (user && user.avatar) {
    box.appendChild(el('img', { src: user.avatar, alt: '', loading: 'lazy', decoding: 'async' }));
  } else {
    box.classList.add('is-fallback');
    box.textContent = (user && user.username ? user.username[0] : '?');
  }
  return box;
}

export function userLink(user, extraClass = '') {
  return el('a', { href: `#/u/${encodeURIComponent(user.username)}`, class: extraClass, text: user.displayName || user.username });
}

/** A small red light that blinks next to the creator's name. */
export function creatorBadge(user) {
  if (!user || !user.isCreator) return null;
  return el('span', {
    class: 'creator-light',
    role: 'img',
    title: t('settings.creator'),
    'aria-label': t('settings.creator'),
  });
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < MINUTE) return t('time.justNow');
  if (diff < HOUR) return t('time.min', { count: formatNumber(Math.floor(diff / MINUTE)) });
  if (diff < DAY) return t('time.hour', { count: formatNumber(Math.floor(diff / HOUR)) });
  if (diff < 7 * DAY) return t('time.day', { count: formatNumber(Math.floor(diff / DAY)) });
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(locale(), { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

export function fullDate(ts) {
  return new Date(ts).toLocaleString(locale(), {
    year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

export function clockTime(ts) {
  return new Date(ts).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
}

export function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const isToday = d.toDateString() === today.toDateString();
  if (isToday) return t('time.today');
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return t('time.yesterday');
  return d.toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' });
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

const toastRoot = () => document.getElementById('toasts');

export function toast(message, type = '') {
  const root = toastRoot();
  if (!root) return;
  const node = el('div', { class: `toast ${type}`.trim(), role: 'status' },
    icon(type === 'error' ? 'close' : type === 'success' ? 'check' : 'sparkle', 'sm'),
    el('span', { text: message }),
  );
  root.appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity .2s ease';
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 220);
  }, 3200);
}

/* ------------------------------------------------------------------ */
/* Modal + confirm                                                     */
/* ------------------------------------------------------------------ */

export function openModal(render, { onClose } = {}) {
  const root = document.getElementById('modal-root');
  const overlay = el('div', { class: 'modal-overlay' });
  const box = el('div', { class: 'modal frame', role: 'dialog', 'aria-modal': 'true' });

  const close = () => {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    if (onClose) onClose();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) close();
  });
  document.addEventListener('keydown', onKey);

  render(box, close);
  overlay.appendChild(box);
  root.appendChild(overlay);
  const focusable = box.querySelector('input, textarea, select, button');
  if (focusable) focusable.focus();
  return { close, box };
}

export function confirmDialog({ title = t('action.confirm'), message = '', confirmLabel = t('action.confirm'), cancelLabel = t('action.cancel'), danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    openModal((box, close) => {
      box.appendChild(el('div', { class: 'modal-head' }, el('h2', { text: title })));
      if (message) box.appendChild(el('p', { class: 'muted', text: message }));
      box.appendChild(el('div', { class: 'modal-actions' },
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: () => { done(false); close(); } }, cancelLabel),
        el('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'button', onClick: () => { done(true); close(); } }, confirmLabel),
      ));
    }, { onClose: () => done(false) });
  });
}

/* ------------------------------------------------------------------ */
/* Small shared pieces                                                 */
/* ------------------------------------------------------------------ */

export function spinner(label = 'Loading…') {
  return el('div', { class: 'center-load' },
    el('span', { class: 'spinner', role: 'status', 'aria-label': label }),
  );
}

export function emptyState(iconName, title, message, action) {
  return el('div', { class: 'empty-state frame' },
    icon(iconName, 'lg'),
    el('h3', { text: title }),
    message ? el('p', { text: message }) : null,
    action || null,
  );
}

export function errorText(node, message) {
  clear(node);
  if (message) node.appendChild(el('div', { class: 'form-error', text: message }));
}

export function debounce(fn, wait = 250) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}
