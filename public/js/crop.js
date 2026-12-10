/**
 * Shared, dependency-free crop maths.
 *
 * A crop is a tiny record `{ z, x, y, r }`:
 *   z  zoom, 1..4
 *   x  horizontal pan, -1..1
 *   y  vertical pan, -1..1
 *   r  rotation, 0 | 90 | 180 | 270
 *
 * Display layers apply it with CSS transforms on the untouched original, so
 * nothing is ever recompressed or destroyed.
 */

const ROTATIONS = [0, 90, 180, 270];
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function normalizeCrop(crop) {
  const source = crop && typeof crop === 'object' ? crop : {};
  const rawRotation = Number(source.r);
  return {
    z: clamp(Number(source.z) || 1, MIN_ZOOM, MAX_ZOOM),
    x: clamp(Number(source.x) || 0, -1, 1),
    y: clamp(Number(source.y) || 0, -1, 1),
    r: ROTATIONS.includes(rawRotation) ? rawRotation : 0,
  };
}

export function isIdentityCrop(crop) {
  const c = normalizeCrop(crop);
  return c.z === 1 && c.x === 0 && c.y === 0 && c.r === 0;
}

/** Serialise a crop for the API; '' means the centred default (no crop). */
export function cropPayload(crop) {
  const c = normalizeCrop(crop);
  if (isIdentityCrop(c)) return '';
  return JSON.stringify({
    z: Math.round(c.z * 1000) / 1000,
    x: Math.round(c.x * 1000) / 1000,
    y: Math.round(c.y * 1000) / 1000,
    r: c.r,
  });
}

/**
 * CSS custom properties for `.crop-img`. The default frame is square, so a
 * quarter turn maps the square image box onto itself and needs no extra zoom
 * (the box is already object-fit: cover, not the natural aspect ratio).
 *
 * A non-square frame (for example a 4:3 card) does need help: a 90°/270° turn
 * swaps the element's width and height, so a `ratio` of width/height adds the
 * exact cover scale the rotation would otherwise lose. Passing no ratio (or 1)
 * keeps the square behaviour byte-for-byte identical.
 */
export function cropVars(crop, ratio = 1) {
  const c = normalizeCrop(crop);
  let scale = c.z;
  const span = Number(ratio) > 0 ? Number(ratio) : 1;
  if ((c.r === 90 || c.r === 270) && span !== 1) scale *= Math.max(span, 1 / span);
  const spread = (scale - 1) / 2;
  return {
    '--crop-z': String(scale),
    '--crop-tx': `${(c.x * spread * 100).toFixed(4)}%`,
    '--crop-ty': `${(c.y * spread * 100).toFixed(4)}%`,
    '--crop-r': String(c.r),
  };
}

/** Apply crop variables to any element (adds the `.crop-img` class).
 *  `ratio` (width/height of the frame) only matters for rotated crops. */
export function applyCrop(node, crop, ratio = 1) {
  if (!node) return node;
  node.classList.add('crop-img');
  for (const [key, value] of Object.entries(cropVars(crop, ratio))) node.style.setProperty(key, value);
  return node;
}

/** Build an <img> that already carries its crop transform. */
export function croppedImg(src, crop, props = {}) {
  const img = document.createElement('img');
  img.src = src;
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') img.className = value;
    else if (key === 'text') img.textContent = value;
    else img.setAttribute(key, String(value));
  }
  return applyCrop(img, crop);
}