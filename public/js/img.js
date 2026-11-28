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

export function blobToForm(blob, filename, fields = {}) {
  const form = new FormData();
  form.append('image', blob, filename);
  for (const [key, value] of Object.entries(fields)) {
    if (value !== null && value !== undefined) form.append(key, String(value));
  }
  return form;
}
