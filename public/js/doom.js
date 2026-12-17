/* DOOM's device-only variation control. No API calls or animation dependency. */
import { el, icon } from './ui.js';
import { t } from './i18n.js';
import { getTheme, getDoomMode, setDoomMode } from './theme.js';

let sequence = 0;
let pendingMode = null;
let waveAnimation = null;
let wave = null;
let surfaces = [];

function stopTransition() {
  waveAnimation?.cancel();
  waveAnimation = null;
  wave?.remove();
  wave = null;
  surfaces.forEach((surface) => surface.classList.remove('doom-shift-surface'));
  surfaces = [];
  document.documentElement.classList.remove('doom-shifting');
}

document.addEventListener('twenty:theme', () => {
  if (getTheme() === 'doom') return;
  ++sequence;
  pendingMode = null;
  stopTransition();
});

async function toggleMode(button) {
  if (getTheme() !== 'doom') return;
  const next = (pendingMode || getDoomMode()) === 'dark' ? 'light' : 'dark';
  const run = ++sequence;
  pendingMode = next;
  stopTransition();
  const change = () => { if (run === sequence && getTheme() === 'doom') setDoomMode(next); };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) { change(); pendingMode = null; return; }

  const rect = button.getBoundingClientRect();
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  // Limit paint work to visible controls rather than every preview and input
  // down a long Settings page. Collect geometry before changing any classes.
  surfaces = [...document.querySelectorAll('.frame, .modal, .btn, .icon-btn, .nav-item, .mobile-nav, input, textarea, select, .msg, .doom-mode-toggle')]
    .filter((surface) => { const box = surface.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.height <= innerHeight && box.bottom > 0 && box.top < innerHeight; });
  surfaces.forEach((surface) => surface.classList.add('doom-shift-surface'));
  document.documentElement.classList.add('doom-shifting');
  // One composited wave; no blur, timers, particles or pointer interception.
  const energy = el('span', { class: 'doom-energy-wave', 'aria-hidden': 'true',
    style: { left: `${x - 160}px`, top: `${y - 160}px` } });
  document.body.append(energy);
  wave = energy;
  const pulse = energy.animate([
    { transform: 'scale(.1)', opacity: 0 },
    { transform: 'scale(.6)', opacity: .3, offset: .18 },
    { transform: `scale(${radius / 160})`, opacity: 0 },
  ], { duration: 850, easing: 'cubic-bezier(.18,.65,.2,1)' });
  waveAnimation = pulse;

  try {
    // Keep the live interface interactive. Root view-transition snapshots can
    // suppress hit testing in browsers even when their overlay is click-through.
    change();
    await pulse.finished;
  } catch {
    // Rapid toggles and leaving DOOM deliberately cancel the previous wave.
  } finally {
    energy.remove();
    if (run === sequence) { pendingMode = null; stopTransition(); }
  }
}

export function doomModeControl({ compact = false } = {}) {
  const label = t('settings.doomLight');
  const button = el('button', {
    class: `doom-mode-toggle${compact ? ' compact' : ''}`, type: 'button', role: 'switch',
    'data-doom-toggle': '', 'aria-label': `DOOM · ${label}`, 'aria-checked': String(getDoomMode() === 'light'),
    title: `DOOM · ${label}`,
  },
    el('span', { class: 'doom-toggle-orbit', 'aria-hidden': 'true' }, icon('sun'), icon('moon')),
    el('span', { class: 'doom-toggle-copy', text: compact ? t('settings.doomLightShort') : `DOOM · ${label}` }),
    el('span', { class: 'doom-toggle-led', 'aria-hidden': 'true' }));
  button.addEventListener('click', () => { toggleMode(button).catch(() => { stopTransition(); }); });
  return button;
}
