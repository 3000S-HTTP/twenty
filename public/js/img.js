/**
 * Client-side image optimisation: downscale large photos before upload so
 * transfers stay small and the feed stays fast. Animated GIFs are left as-is.
 */

const MAX_DIMENSION = 1280;
const JPEG_QUALITY = 0.85;
const SKIP_BELOW_BYTES = 700 * 1024;

/**
 * Largest upload the server accepts. Images are stored in D1, which caps a
 * row (and its BLOB) at 2 MB, so the deployment stays on the free plan.
 */
export const MAX_UPLOAD_BYTES = 1_800_000;

function loadBitmap(file) {
  if ('createImageBitmap' in window) {
    return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() =>
      createImageBitmap(file),
    );
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image.'));
    };
    image.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    if (canvas.toBlob) canvas.toBlob(resolve, type, quality);
    else resolve(null);
  });
}

/**
 * @returns {Promise<{ blob: Blob, width: number|null, height: number|null }>}
 */
export async function optimizeImage(file) {
  if (!file || !file.type || !file.type.startsWith('image/')) {
    throw new Error('Please choose an image file.');
  }
  // Preserve animated GIFs.
  if (file.type === 'image/gif') {
    return { blob: file, width: null, height: null };
  }

  let bitmap;
  try {
    bitmap = await loadBitmap(file);
  } catch {
    return { blob: file, width: null, height: null };
  }

  const sourceW = bitmap.width;
  const sourceH = bitmap.height;
  const scale = Math.min(1, MAX_DIMENSION / Math.max(sourceW, sourceH));
  const width = Math.max(1, Math.round(sourceW * scale));
  const height = Math.max(1, Math.round(sourceH * scale));

  const outputType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';

  if (scale === 1 && file.size <= SKIP_BELOW_BYTES && file.type === outputType) {
    if (bitmap.close) bitmap.close();
    return { blob: file, width: sourceW, height: sourceH };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (outputType === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  if (bitmap.close) bitmap.close();

  const blob = await canvasToBlob(canvas, outputType, JPEG_QUALITY);
  if (!blob) return { blob: file, width: sourceW, height: sourceH };
  // Only use the processed version if it actually helps.
  if (blob.size >= file.size && scale === 1) {
    return { blob: file, width: sourceW, height: sourceH };
  }
  return { blob, width, height };
}

export const WINDOW_MAX_DIMENSION = 1280;

/**
 * Window of the Day photos are ALWAYS re-encoded through a canvas. Drawing the
 * decoded pixels onto a fresh canvas drops every EXIF/GPS/text metadata block
 * and the original bytes are never uploaded, even for small or GIF files.
 * The result is a JPEG capped at WINDOW_MAX_DIMENSION and 1.8 MB; quality is
 * lowered step by step (and finally the size) only when needed.
 *
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
export async function optimizeWindowImage(file) {
  if (!file || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('Please choose an image file.');
  }
  let bitmap;
  try {
    bitmap = await loadBitmap(file);
  } catch {
    throw new Error('Could not read that image.');
  }
  const sourceW = bitmap.width || bitmap.naturalWidth || 0;
  const sourceH = bitmap.height || bitmap.naturalHeight || 0;
  if (!sourceW || !sourceH) {
    if (bitmap.close) bitmap.close();
    throw new Error('Could not read that image.');
  }
  let scale = Math.min(1, WINDOW_MAX_DIMENSION / Math.max(sourceW, sourceH));
  let width = Math.max(1, Math.round(sourceW * scale));
  let height = Math.max(1, Math.round(sourceH * scale));
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (bitmap.close) bitmap.close();
    throw new Error('That photo could not be prepared. Please choose another one.');
  }
  const qualities = [0.85, 0.74, 0.62, 0.5, 0.4, 0.32];
  let blob = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    canvas.width = width;
    canvas.height = height;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    for (const quality of qualities) {
      // eslint-disable-next-line no-await-in-loop
      blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      if (blob && blob.size > 0 && blob.size <= MAX_UPLOAD_BYTES) {
        if (bitmap.close) bitmap.close();
        return { blob, width, height };
      }
    }
    // Still too large at the lowest quality: shrink and try again.
    scale *= 0.75;
    width = Math.max(1, Math.round(width * 0.75));
    height = Math.max(1, Math.round(height * 0.75));
  }
  if (bitmap.close) bitmap.close();
  throw new Error('That photo could not be prepared. Please choose another one.');
}

/**
 * Roll of 20 frames are compressed on the device exactly like Window of the
 * Day photos: canvas re-encode (dropping EXIF/GPS), capped at 1280px and
 * 1.8 MB. The frame counts toward the account's storage limit on the server.
 */
export const optimizeRollImage = optimizeWindowImage;

export function blobToForm(blob, filename, fields = {}) {
  const form = new FormData();
  form.append('image', blob, filename);
  for (const [key, value] of Object.entries(fields)) {
    if (value !== null && value !== undefined) form.append(key, String(value));
  }
  return form;
}
