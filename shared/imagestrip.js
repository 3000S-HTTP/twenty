/**
 * Server-side metadata stripping for Window of the Day uploads.
 *
 * The browser re-encodes every window photo through a canvas before upload, so
 * EXIF/GPS never reaches the server in the first place. This module is the
 * second line of defence: any image that still carries EXIF/XMP/IPTC/GPS or
 * text metadata chunks has those containers removed without touching the
 * compressed image data. It handles JPEG, PNG, GIF and WEBP and returns the
 * original bytes for anything it cannot parse (never throws).
 */

const asBytes = (input) => {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return null;
};

const startsWith = (bytes, sig, offset = 0) => {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
};

/** Detect the image format from magic bytes, mirroring server/util.js. */
export function imageExt(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'gif';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
  return null;
}

/* ---------------------------------------------------------------- JPEG */

function stripJpeg(bytes) {
  const out = [0xff, 0xd8];
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) break;
    // Skip fill bytes.
    while (i < bytes.length && bytes[i] === 0xff) i += 1;
    if (i >= bytes.length) break;
    const marker = bytes[i];
    i += 1;
    if (marker === 0xd9) {
      out.push(0xff, 0xd9);
      return Uint8Array.from(out);
    }
    // Standalone markers without a length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(0xff, marker);
      continue;
    }
    if (i + 2 > bytes.length) break;
    const length = (bytes[i] << 8) | bytes[i + 1];
    if (length < 2 || i + length > bytes.length) break;
    const segmentEnd = i + length;
    if (marker === 0xda) {
      // Start of Scan: copy the header and all entropy-coded data verbatim.
      out.push(0xff, marker);
      for (let j = i; j < bytes.length; j += 1) out.push(bytes[j]);
      return Uint8Array.from(out);
    }
    // Keep JFIF (APP0), ICC profile (APP2) and Adobe colour transform (APP14).
    // Drop APP1 (EXIF/XMP), APP3-APP13, APP15 and COM (FE) comments.
    const keep = marker === 0xe0 || marker === 0xe2 || marker === 0xee || !(marker >= 0xe1 && marker <= 0xef || marker === 0xfe);
    if (keep) {
      out.push(0xff, marker);
      for (let j = i; j < segmentEnd; j += 1) out.push(bytes[j]);
    }
    i = segmentEnd;
  }
  // Unparseable tail: return the original bytes rather than a broken image.
  return null;
}

/* ----------------------------------------------------------------- PNG */

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function stripPng(bytes) {
  const chunks = [];
  let i = 8;
  let sawEnd = false;
  while (i + 12 <= bytes.length) {
    const length = ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    const end = i + 12 + length;
    if (end > bytes.length) return null;
    if (!PNG_DROP.has(type)) chunks.push(bytes.subarray(i, end));
    i = end;
    if (type === 'IEND') { sawEnd = true; break; }
  }
  if (!sawEnd) return null;
  let total = 8;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  out.set(bytes.subarray(0, 8), 0);
  let offset = 8;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/* ----------------------------------------------------------------- GIF */

function gifSkipSubBlocks(bytes, i) {
  let pos = i;
  while (pos < bytes.length) {
    const len = bytes[pos];
    pos += 1;
    if (len === 0) return pos;
    pos += len;
  }
  return -1;
}

function stripGif(bytes) {
  if (bytes.length < 13) return null;
  const out = [];
  for (let i = 0; i < 13; i += 1) out.push(bytes[i]);
  let i = 13;
  while (i < bytes.length) {
    const block = bytes[i];
    if (block === 0x3b) {
      out.push(0x3b);
      return Uint8Array.from(out);
    }
    if (block === 0x21) {
      if (i + 1 >= bytes.length) return null;
      const label = bytes[i + 1];
      const end = gifSkipSubBlocks(bytes, i + 2);
      if (end < 0) return null;
      // Drop comment (FE), application (FF: XMP/loop metadata) and plain text (01).
      const drop = label === 0xfe || label === 0xff || label === 0x01;
      if (!drop) {
        for (let j = i; j < end; j += 1) out.push(bytes[j]);
      }
      i = end;
      continue;
    }
    if (block === 0x2c) {
      if (i + 10 > bytes.length) return null;
      const packed = bytes[i + 9];
      let end = i + 10;
      if (packed & 0x80) end += 3 * (1 << ((packed & 0x07) + 1));
      if (end >= bytes.length) return null;
      end += 1; // LZW minimum code size
      end = gifSkipSubBlocks(bytes, end);
      if (end < 0) return null;
      for (let j = i; j < end; j += 1) out.push(bytes[j]);
      i = end;
      continue;
    }
    return null;
  }
  return null;
}

/* ---------------------------------------------------------------- WEBP */

function stripWebp(bytes) {
  const chunks = [];
  let i = 12;
  while (i + 8 <= bytes.length) {
    const fourcc = String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
    const size = bytes[i + 4] | (bytes[i + 5] << 8) | (bytes[i + 6] << 16) | (bytes[i + 7] << 24);
    const dataEnd = i + 8 + size;
    if (size < 0 || dataEnd > bytes.length) return null;
    const paddedEnd = Math.min(bytes.length, dataEnd + (size & 1));
    if (fourcc !== 'EXIF' && fourcc !== 'XMP ') {
      const chunk = bytes.slice(i, paddedEnd);
      if (fourcc === 'VP8X' && chunk.length > 8) {
        // Clear the EXIF (0x08) and XMP (0x04) presence flags.
        chunk[8] &= ~(0x08 | 0x04);
      }
      chunks.push(chunk);
    }
    i = paddedEnd;
  }
  if (!chunks.length) return null;
  let body = 4; // 'WEBP'
  for (const chunk of chunks) body += chunk.length;
  const out = new Uint8Array(8 + body);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  out[4] = body & 0xff;
  out[5] = (body >> 8) & 0xff;
  out[6] = (body >> 16) & 0xff;
  out[7] = (body >> 24) & 0xff;
  out.set([0x57, 0x45, 0x42, 0x50], 8);
  let offset = 12;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Remove metadata containers from an image. Returns the original bytes when
 * the format is unknown or the container cannot be parsed safely.
 * @param {Uint8Array|ArrayBuffer|Buffer} input
 * @returns {Uint8Array}
 */
export function stripImageMetadata(input) {
  const bytes = asBytes(input);
  if (!bytes) return input;
  const ext = imageExt(bytes);
  let out = null;
  try {
    if (ext === 'jpg') out = stripJpeg(bytes);
    else if (ext === 'png') out = stripPng(bytes);
    else if (ext === 'gif') out = stripGif(bytes);
    else if (ext === 'webp') out = stripWebp(bytes);
  } catch {
    out = null;
  }
  if (!out || out.length < 8) return bytes;
  return out;
}
