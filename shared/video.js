/**
 * Strict byte-level validation for creator Video Posts and Station videos.
 *
 * Only three containers are accepted:
 *  - MP4 / ISO-BMFF with an H.264 (avc1/avc3) video track and, when present,
 *    an AAC (mp4a + MPEG-4 Audio) audio track.
 *  - QuickTime MOV with the same H.264 video track and AAC audio (or no audio).
 *  - WebM (EBML DocType "webm") with VP8/VP9 video and, when present,
 *    Opus/Vorbis audio.
 *
 * Matroska, HEVC/AV1/VP9-in-MP4/MP3-in-MP4 and every other container or codec
 * are rejected with a specific, human-readable error. Nothing here trusts a
 * filename, a browser MIME type or client metadata.
 */

export const MAX_POST_VIDEO_BYTES = 15 * 1024 * 1024;

const MESSAGES = {
  EMPTY: 'Please choose a video file.',
  TOO_LARGE: 'That video is too large. Please choose a file under 15 MB.',
  HEVC: 'HEVC (H.265) video is not supported because many browsers cannot play it. Please export as H.264 (MP4 or MOV) and try again.',
  CONTAINER: 'Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.',
  VIDEO_CODEC: 'Unsupported video codec. Please use H.264 in MP4 or MOV, or VP8/VP9 in WEBM.',
  AUDIO_CODEC: 'Unsupported audio codec. Please use AAC in MP4 or MOV, or Opus/Vorbis in WEBM.',
  INVALID: 'That video file could not be read. Please choose an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.',
};

function fail(code, extra = {}) {
  return { ok: false, code, message: MESSAGES[code] || MESSAGES.INVALID, ...extra };
}

function ascii(bytes, start, length) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[start + i] || 0);
  return out;
}

function u16(view, pos) {
  return view.getUint16(pos, false);
}

function u32(view, pos) {
  return view.getUint32(pos, false);
}

function u64(view, pos) {
  const hi = view.getUint32(pos, false);
  const lo = view.getUint32(pos + 4, false);
  return hi * 4294967296 + lo;
}

function viewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/* ------------------------------------------------------------------ */
/* MP4 / ISO-BMFF                                                      */
/* ------------------------------------------------------------------ */

function readBoxes(bytes, view, start, end, depth = 0) {
  if (depth > 8) return null;
  const boxes = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = u32(view, pos);
    const type = ascii(bytes, pos + 4, 4);
    let header = 8;
    if (size === 1) {
      if (pos + 16 > end) return null;
      size = u64(view, pos + 8);
      header = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (!Number.isFinite(size) || size < header || pos + size > end) return null;
    boxes.push({ type, start: pos, dataStart: pos + header, end: pos + size, size });
    if (size === 0) break;
    pos += size;
  }
  return boxes;
}

function findBox(boxes, type) {
  return boxes ? boxes.find((box) => box.type === type) || null : null;
}

/** Parse the objectTypeIndication from an esds box payload. */
function esdsObjectType(bytes, view, dataStart, end) {
  // FullBox header (version + flags) comes first.
  let pos = dataStart + 4;
  if (pos >= end) return null;

  const readTag = (at) => {
    if (at >= end) return null;
    const tag = bytes[at];
    let p = at + 1;
    let size = 0;
    let count = 0;
    while (p < end && count < 4) {
      const byte = bytes[p++];
      size = (size << 7) | (byte & 0x7f);
      count += 1;
      if (!(byte & 0x80)) break;
    }
    if (count === 0 || count > 4) return null;
    return { tag, size, start: p, end: Math.min(end, p + size) };
  };

  const outer = readTag(pos);
  if (!outer) return null;
  // esds may start directly with ES_Descriptor (0x03) or an optional tag.
  let cursor = outer.start;
  if (outer.tag !== 0x03) {
    // Some encoders wrap descriptors; scan for the ES descriptor tag.
    let scan = pos;
    let found = null;
    while (scan < end) {
      const candidate = readTag(scan);
      if (!candidate) break;
      if (candidate.tag === 0x03) { found = candidate; break; }
      scan = candidate.end;
    }
    if (!found) return null;
    cursor = found.start;
  }
  if (cursor + 3 > end) return null;
  const flags = bytes[cursor + 2];
  let p = cursor + 3;
  if (flags & 0x80) p += 2; // streamDependenceFlag
  if (flags & 0x40) { // URL_Flag
    if (p >= end) return null;
    const urlLen = bytes[p];
    p += 1 + urlLen;
  }
  if (flags & 0x20) p += 2; // OCRstreamFlag
  if (p >= end) return null;
  const decoder = readTag(p);
  if (!decoder || decoder.tag !== 0x04 || decoder.start >= decoder.end) return null;
  return bytes[decoder.start];
}

function parseStsd(handler, bytes, view, stsd) {
  const base = stsd.dataStart;
  if (base + 8 > stsd.end) return { error: 'INVALID' };
  const count = u32(view, base + 4);
  let pos = base + 8;
  const entries = [];
  for (let i = 0; i < count && pos + 8 <= stsd.end; i += 1) {
    const size = u32(view, pos);
    if (size < 8 || pos + size > stsd.end) return { error: 'INVALID' };
    entries.push({ type: ascii(bytes, pos + 4, 4), start: pos, end: pos + size });
    pos += size;
  }
  if (!entries.length) return { error: handler === 'vide' ? 'VIDEO_CODEC' : 'AUDIO_CODEC' };

  if (handler === 'vide') {
    let codec = '';
    let width = null;
    let height = null;
    for (const entry of entries) {
      if (entry.type === 'hvc1' || entry.type === 'hev1' || entry.type === 'hvc2' || entry.type === 'hev2') {
        // HEVC/H.265 (the iPhone MOV default): many browsers cannot play it.
        return { error: 'HEVC' };
      }
      if (entry.type === 'avc1' || entry.type === 'avc3') {
        if (entry.end - entry.start < 86) return { error: 'INVALID' };
        const children = readBoxes(bytes, view, entry.start + 86, entry.end);
        if (!findBox(children, 'avcC')) return { error: 'INVALID' };
        codec = 'h264';
        width = u16(view, entry.start + 32) || null;
        height = u16(view, entry.start + 34) || null;
      } else {
        // av01 (AV1), vp09 (VP9-in-MP4), mp4v, etc.
        return { error: 'VIDEO_CODEC' };
      }
    }
    return { codec, width, height };
  }

  if (handler === 'soun') {
    let codec = '';
    for (const entry of entries) {
      if (entry.type !== 'mp4a') return { error: 'AUDIO_CODEC' };
      if (entry.end - entry.start < 36) return { error: 'INVALID' };
      const version = u16(view, entry.start + 16);
      let childStart = entry.start + 36;
      if (version === 1) childStart += 16;
      else if (version === 2) childStart += 36;
      if (childStart > entry.end) return { error: 'INVALID' };
      const children = readBoxes(bytes, view, childStart, entry.end);
      let esds = findBox(children, 'esds');
      if (!esds) {
        // Some QuickTime encoders wrap the esds descriptor in a `wave` atom.
        const wave = findBox(children, 'wave');
        if (wave) {
          const waveChildren = readBoxes(bytes, view, wave.dataStart, wave.end);
          esds = findBox(waveChildren, 'esds');
        }
      }
      if (!esds) return { error: 'AUDIO_CODEC' };
      const objectType = esdsObjectType(bytes, view, esds.dataStart, esds.end);
      // 0x40 = MPEG-4 Audio (AAC-LC etc.), 0x66/0x67/0x68 = AAC profiles.
      if (![0x40, 0x66, 0x67, 0x68].includes(objectType)) return { error: 'AUDIO_CODEC' };
      codec = 'aac';
    }
    return { codec };
  }
  return { codec: '' };
}

function mediaDuration(bytes, view, box, kind) {
  // mvhd / mdhd share the same versioned creation/modification/timescale/duration layout.
  const base = box.dataStart;
  if (base + 20 > box.end) return null;
  const version = bytes[base];
  let timescale;
  let duration;
  if (version === 1) {
    if (base + 32 > box.end) return null;
    timescale = u32(view, base + 20);
    duration = u64(view, base + 24);
  } else {
    timescale = u32(view, base + 12);
    duration = u32(view, base + 16);
  }
  if (!timescale) return null;
  // All-ones duration means unknown/indefinite.
  if (duration === 0xffffffff || duration === 0xffffffffffffffff) return null;
  const seconds = duration / timescale;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function inspectIsoBmff(bytes, view) {
  const top = readBoxes(bytes, view, 0, bytes.length);
  if (!top) return fail('INVALID');
  const ftyp = findBox(top, 'ftyp');
  let quicktime = false;
  if (ftyp) {
    const brands = [];
    if (ftyp.end - ftyp.dataStart >= 8) {
      brands.push(ascii(bytes, ftyp.dataStart, 4));
      for (let pos = ftyp.dataStart + 8; pos + 4 <= ftyp.end; pos += 4) {
        brands.push(ascii(bytes, pos, 4));
      }
    }
    // QuickTime declares the `qt  ` brand in the major or compatible list.
    if (brands.some((brand) => brand === 'qt  ')) quicktime = true;
  } else {
    // Classic QuickTime files often start with wide/free/mdat/moov before ftyp.
    const first = top[0];
    if (!first || !['wide', 'free', 'skip', 'mdat', 'moov', 'pnot'].includes(first.type)) {
      return fail('CONTAINER');
    }
    quicktime = true;
  }
  const moov = findBox(top, 'moov');
  if (!moov) return fail('INVALID');
  const moovChildren = readBoxes(bytes, view, moov.dataStart, moov.end);
  if (!moovChildren) return fail('INVALID');

  let duration = null;
  const mvhd = findBox(moovChildren, 'mvhd');
  if (mvhd) duration = mediaDuration(bytes, view, mvhd, 'mvhd');

  let videoCodec = '';
  let audioCodec = '';
  let audioSeen = false;
  let width = null;
  let height = null;
  let videoTracks = 0;

  for (const box of moovChildren) {
    if (box.type !== 'trak') continue;
    const trak = readBoxes(bytes, view, box.dataStart, box.end);
    const mdia = findBox(trak, 'mdia');
    if (!mdia) continue;
    const mdiaChildren = readBoxes(bytes, view, mdia.dataStart, mdia.end);
    const hdlr = findBox(mdiaChildren, 'hdlr');
    if (!hdlr || hdlr.dataStart + 12 > hdlr.end) continue;
    const handler = ascii(bytes, hdlr.dataStart + 8, 4);
    const minf = findBox(mdiaChildren, 'minf');
    if (!minf) continue;
    const minfChildren = readBoxes(bytes, view, minf.dataStart, minf.end);
    const stbl = findBox(minfChildren, 'stbl');
    if (!stbl) continue;
    const stblChildren = readBoxes(bytes, view, stbl.dataStart, stbl.end);
    const stsd = findBox(stblChildren, 'stsd');
    if (!stsd) continue;
    const parsed = parseStsd(handler, bytes, view, stsd);
    if (handler === 'vide') {
      videoTracks += 1;
      if (parsed.error === 'HEVC') return fail('HEVC');
      if (parsed.error === 'VIDEO_CODEC') return fail('VIDEO_CODEC');
      if (parsed.error) return fail('INVALID');
      videoCodec = parsed.codec || videoCodec;
      if (parsed.width) width = parsed.width;
      if (parsed.height) height = parsed.height;
      if (!duration) {
        const mdhd = findBox(mdiaChildren, 'mdhd');
        if (mdhd) duration = mediaDuration(bytes, view, mdhd, 'mdhd');
      }
    } else if (handler === 'soun') {
      audioSeen = true;
      if (parsed.error === 'AUDIO_CODEC') return fail('AUDIO_CODEC');
      if (parsed.error) return fail('INVALID');
      audioCodec = parsed.codec || audioCodec;
    }
  }

  if (!videoTracks || videoCodec !== 'h264') return fail('VIDEO_CODEC');
  if (audioSeen && audioCodec !== 'aac') return fail('AUDIO_CODEC');
  return {
    ok: true,
    container: quicktime ? 'mov' : 'mp4',
    mime: quicktime ? 'video/quicktime' : 'video/mp4',
    ext: quicktime ? 'mov' : 'mp4',
    videoCodec,
    audioCodec: audioSeen ? audioCodec : null,
    duration,
    width,
    height,
  };
}

/* ------------------------------------------------------------------ */
/* WebM / EBML                                                         */
/* ------------------------------------------------------------------ */

function readElementId(bytes, pos, end) {
  if (pos >= end) return null;
  const first = bytes[pos];
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && !(first & mask)) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || pos + length > end) return null;
  let value = 0;
  for (let i = 0; i < length; i += 1) value = value * 256 + bytes[pos + i];
  return { length, value, next: pos + length };
}

function readElementSize(bytes, pos, end) {
  if (pos >= end) return null;
  const first = bytes[pos];
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && !(first & mask)) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || pos + length > end) return null;
  let value = first & (mask - 1);
  let allOnes = value === mask - 1;
  for (let i = 1; i < length; i += 1) {
    const byte = bytes[pos + i];
    value = value * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return { length, value, unknown: allOnes, next: pos + length };
}

function readChildren(bytes, start, end, max = 10000) {
  const out = [];
  let pos = start;
  let guard = 0;
  while (pos < end && guard < max) {
    guard += 1;
    const id = readElementId(bytes, pos, end);
    if (!id) return null;
    const size = readElementSize(bytes, id.next, end);
    if (!size) return null;
    const dataStart = size.next;
    const dataEnd = size.unknown ? end : dataStart + size.value;
    if (dataEnd > end || dataEnd < dataStart) return null;
    out.push({ id: id.value, dataStart, dataEnd, unknown: size.unknown });
    if (size.unknown) break;
    pos = dataEnd;
  }
  return out;
}

function ebmlUint(bytes, el) {
  let value = 0;
  const len = Math.min(el.dataEnd - el.dataStart, 8);
  for (let i = 0; i < len; i += 1) value = value * 256 + bytes[el.dataStart + i];
  return value;
}

function ebmlFloat(bytes, view, el) {
  const len = el.dataEnd - el.dataStart;
  if (len === 4) return view.getFloat32(el.dataStart, false);
  if (len === 8) return view.getFloat64(el.dataStart, false);
  return null;
}

function ebmlString(bytes, el) {
  let text = '';
  for (let i = el.dataStart; i < el.dataEnd; i += 1) {
    const byte = bytes[i];
    if (byte === 0) break;
    text += String.fromCharCode(byte);
  }
  return text.trim();
}

function inspectWebm(bytes, view) {
  const top = readChildren(bytes, 0, bytes.length, 64);
  if (!top) return fail('INVALID');
  const header = top.find((el) => el.id === 0x1a45dfa3);
  const segment = top.find((el) => el.id === 0x18538067);
  if (!header) return fail('INVALID');
  const headerChildren = readChildren(bytes, header.dataStart, header.dataEnd, 64);
  if (!headerChildren) return fail('INVALID');
  const docTypeEl = headerChildren.find((el) => el.id === 0x4282);
  const docType = docTypeEl ? ebmlString(bytes, docTypeEl).toLowerCase() : '';
  if (docType === 'matroska') {
    return fail('CONTAINER', { message: 'Matroska (.mkv) is not supported. Please upload an MP4 (H.264/AAC), MOV (H.264/AAC) or WEBM video.' });
  }
  if (docType !== 'webm') return fail('CONTAINER');
  if (!segment) return fail('INVALID');

  const segmentChildren = readChildren(bytes, segment.dataStart, segment.dataEnd, 20000);
  if (!segmentChildren) return fail('INVALID');

  let timecodeScale = 1000000;
  let rawDuration = null;
  const info = segmentChildren.find((el) => el.id === 0x1549a966);
  if (info) {
    const children = readChildren(bytes, info.dataStart, info.dataEnd, 256);
    if (children) {
      const scaleEl = children.find((el) => el.id === 0x2ad7b1);
      if (scaleEl) {
        const scale = ebmlUint(bytes, scaleEl);
        if (scale > 0) timecodeScale = scale;
      }
      const durationEl = children.find((el) => el.id === 0x4489);
      if (durationEl) rawDuration = ebmlFloat(bytes, view, durationEl);
    }
  }
  let duration = null;
  if (Number.isFinite(rawDuration) && rawDuration > 0) {
    duration = (rawDuration * timecodeScale) / 1e9;
    if (!Number.isFinite(duration) || duration <= 0) duration = null;
  }

  const tracks = segmentChildren.find((el) => el.id === 0x1654ae6b);
  if (!tracks) return fail('INVALID');
  const trackEntries = readChildren(bytes, tracks.dataStart, tracks.dataEnd, 512);
  if (!trackEntries) return fail('INVALID');

  let videoCodec = '';
  let audioCodec = '';
  let audioSeen = false;
  let videoTracks = 0;
  let width = null;
  let height = null;

  for (const entry of trackEntries) {
    if (entry.id !== 0xae) continue;
    const fields = readChildren(bytes, entry.dataStart, entry.dataEnd, 128);
    if (!fields) return fail('INVALID');
    const typeEl = fields.find((el) => el.id === 0xd7);
    const codecEl = fields.find((el) => el.id === 0x86);
    if (!typeEl || !codecEl) continue;
    const trackType = ebmlUint(bytes, typeEl);
    const codecId = ebmlString(bytes, codecEl);
    if (trackType === 1) {
      videoTracks += 1;
      if (codecId !== 'V_VP8' && codecId !== 'V_VP9') return fail('VIDEO_CODEC');
      videoCodec = codecId === 'V_VP8' ? 'vp8' : 'vp9';
      const videoEl = fields.find((el) => el.id === 0xe0);
      if (videoEl) {
        const videoFields = readChildren(bytes, videoEl.dataStart, videoEl.dataEnd, 32);
        if (videoFields) {
          const w = videoFields.find((el) => el.id === 0xb0);
          const h = videoFields.find((el) => el.id === 0xba);
          if (w) width = ebmlUint(bytes, w) || null;
          if (h) height = ebmlUint(bytes, h) || null;
        }
      }
    } else if (trackType === 2) {
      audioSeen = true;
      if (codecId !== 'A_OPUS' && codecId !== 'A_VORBIS') return fail('AUDIO_CODEC');
      audioCodec = codecId === 'A_OPUS' ? 'opus' : 'vorbis';
    }
  }

  if (!videoTracks || !videoCodec) return fail('VIDEO_CODEC');
  if (audioSeen && !audioCodec) return fail('AUDIO_CODEC');
  return {
    ok: true,
    container: 'webm',
    mime: 'video/webm',
    ext: 'webm',
    videoCodec,
    audioCodec: audioSeen ? audioCodec : null,
    duration,
    width,
    height,
  };
}

/**
 * Inspect a candidate Video Post upload.
 *
 * @param {Uint8Array|ArrayBuffer|ArrayBufferView} input raw bytes
 * @param {{name?: string, mime?: string}} [meta] optional client filename/MIME
 * @returns {{ok: true, container: string, mime: string, ext: string, videoCodec: string,
 *   audioCodec: string|null, duration: number|null, width: number|null, height: number|null}
 *   | {ok: false, code: string, message: string}}
 */
export function inspectPostVideo(input, meta = {}, options = {}) {
  let bytes;
  if (input instanceof Uint8Array) bytes = input;
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else return fail('EMPTY');

  const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes
    : MAX_POST_VIDEO_BYTES;
  if (!bytes.byteLength) return fail('EMPTY');
  if (bytes.byteLength > maxBytes) {
    const mb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
    const message = options.tooLargeMessage
      || (maxBytes === MAX_POST_VIDEO_BYTES
        ? MESSAGES.TOO_LARGE
        : `That video is too large. Please choose a file under ${mb} MB.`);
    return fail('TOO_LARGE', { message });
  }

  const view = viewOf(bytes);
  // WebM / Matroska begins with the EBML header magic.
  if (bytes.byteLength >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return inspectWebm(bytes, view);
  }

  // ISO-BMFF / QuickTime: walk the first top-level boxes to locate ftyp/moov.
  if (bytes.byteLength >= 8) {
    const firstType = ascii(bytes, 4, 4);
    if (firstType === 'ftyp') return inspectIsoBmff(bytes, view);
    // QuickTime files sometimes start with wide/free/mdat/moov before ftyp.
    if (['wide', 'free', 'skip', 'mdat', 'moov', 'pnot'].includes(firstType)) {
      return inspectIsoBmff(bytes, view);
    }
  }
  return fail('CONTAINER');
}

function concatBytes(parts) {
  let total = 0;
  for (const part of parts) total += part ? part.byteLength : 0;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    if (!part || !part.byteLength) continue;
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function encodeEbmlSize(value) {
  let length = 1;
  while (length <= 8 && value >= 2 ** (7 * length) - 1) length += 1;
  if (length > 8) throw new RangeError('EBML size too large');
  const out = new Uint8Array(length);
  let remaining = value;
  for (let i = length - 1; i >= 0; i -= 1) {
    out[i] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }
  out[0] |= 1 << (8 - length);
  return out;
}

async function readSourceBytes(source, start, length) {
  if (start >= source.size || length <= 0) return new Uint8Array(0);
  const want = Math.min(length, source.size - start);
  const value = await source.read(start, want);
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new Uint8Array(0);
}

/* Range-based ISO-BMFF inspection: walk only top-level box headers (and skip
 * mdat without reading it), then read just ftyp and moov (which may sit at
 * EOF) into a compact buffer and reuse the strict box/track parser. */
async function inspectIsoBmffRanges(source) {
  const size = source.size;
  let pos = 0;
  let first = null;
  let ftypBytes = null;
  let moovBytes = null;
  let guard = 0;
  while (pos < size) {
    if (guard++ >= 100000) return fail('INVALID');
    const header = await readSourceBytes(source, pos, 16);
    if (header.byteLength < 8) return fail('INVALID');
    const view = viewOf(header);
    let boxSize = u32(view, 0);
    const type = ascii(header, 4, 4);
    let headerLen = 8;
    if (boxSize === 1) {
      if (header.byteLength < 16) return fail('INVALID');
      boxSize = u64(view, 8);
      headerLen = 16;
    } else if (boxSize === 0) {
      boxSize = size - pos;
    }
    if (!Number.isFinite(boxSize) || boxSize < headerLen || pos + boxSize > size) return fail('INVALID');
    if (!first) first = { type, size: boxSize };
    if (type === 'ftyp' && !ftypBytes) {
      if (boxSize > 256 * 1024) return fail('INVALID');
      ftypBytes = await readSourceBytes(source, pos, boxSize);
    } else if (type === 'moov' && !moovBytes) {
      if (boxSize > 16 * 1024 * 1024) return fail('INVALID');
      moovBytes = await readSourceBytes(source, pos, boxSize);
    }
    pos += boxSize;
  }
  if (pos < size) return fail('INVALID');
  if (!moovBytes) return fail('INVALID');
  let compact;
  if (ftypBytes) {
    compact = concatBytes([ftypBytes, moovBytes]);
  } else {
    // Classic QuickTime may start with mdat/wide before moov. A tiny free box
    // keeps the same "non-MP4 => QuickTime" decision without reading mdat.
    if (!first || !['wide', 'free', 'skip', 'mdat', 'moov', 'pnot'].includes(first.type)) return fail('CONTAINER');
    const freeBox = new Uint8Array([0, 0, 0, 8, 0x66, 0x72, 0x65, 0x65]);
    compact = concatBytes([freeBox, moovBytes]);
  }
  return inspectIsoBmff(compact, viewOf(compact));
}

async function readEbmlHeaderAt(source, pos, parentEnd) {
  const avail = Math.min(12, parentEnd - pos);
  if (avail < 2) return null;
  const header = await readSourceBytes(source, pos, avail);
  if (header.byteLength < 2) return null;
  const id = readElementId(header, 0, header.byteLength);
  if (!id) return null;
  const size = readElementSize(header, id.next, header.byteLength);
  if (!size) return null;
  const totalHeader = size.next;
  const dataStart = pos + totalHeader;
  const dataEnd = size.unknown ? parentEnd : dataStart + size.value;
  if (dataEnd > parentEnd || dataEnd < dataStart) return null;
  return {
    id: id.value, dataStart, dataEnd, unknown: size.unknown,
    pos, totalSize: dataEnd - pos,
  };
}

/* Range-based WebM inspection: skip Clusters and read only the EBML header,
 * Info and Tracks elements, then let the strict WebM parser validate them. */
async function inspectWebmRanges(source) {
  const size = source.size;
  let pos = 0;
  let guard = 0;
  let headerEl = null;
  let segmentEl = null;
  while (pos < size && guard++ < 64) {
    const el = await readEbmlHeaderAt(source, pos, size);
    if (!el) return fail('INVALID');
    if (el.id === 0x1a45dfa3 && !headerEl) headerEl = el;
    else if (el.id === 0x18538067 && !segmentEl) segmentEl = el;
    if (el.unknown) break;
    pos = el.dataEnd;
    if (segmentEl) break;
  }
  if (!headerEl || headerEl.unknown || headerEl.totalSize > 1024 * 1024) return fail('INVALID');
  if (!segmentEl) return fail('INVALID');
  const ebmlHeaderBytes = await readSourceBytes(source, headerEl.pos, headerEl.totalSize);

  const segEnd = segmentEl.dataEnd;
  let p = segmentEl.dataStart;
  let infoBytes = null;
  let tracksBytes = null;
  let innerGuard = 0;
  while (p < segEnd && innerGuard++ < 20000) {
    const el = await readEbmlHeaderAt(source, p, segEnd);
    if (!el) return fail('INVALID');
    if (el.id === 0x1549a966 && !infoBytes) {
      if (el.unknown || el.totalSize > 1024 * 1024) return fail('INVALID');
      infoBytes = await readSourceBytes(source, p, el.totalSize);
      p = el.dataEnd;
    } else if (el.id === 0x1654ae6b && !tracksBytes) {
      if (el.unknown || el.totalSize > 4 * 1024 * 1024) return fail('INVALID');
      tracksBytes = await readSourceBytes(source, p, el.totalSize);
      p = el.dataEnd;
    } else if (el.unknown) {
      // Unknown-sized Clusters run to the next segment-level element; once
      // Tracks is found no further metadata is needed for validation.
      if (el.id === 0x1f43b675 && tracksBytes) break;
      return fail('INVALID');
    } else {
      // Clusters and other payloads are skipped by size, never read.
      if (el.id === 0x1f43b675 && tracksBytes && !infoBytes) break;
      p = el.dataEnd;
    }
    if (tracksBytes && infoBytes) break;
  }
  if (!tracksBytes) return fail('INVALID');

  const children = concatBytes([tracksBytes, infoBytes]);
  const segmentHeader = concatBytes([
    new Uint8Array([0x18, 0x53, 0x80, 0x67]),
    encodeEbmlSize(children.byteLength),
  ]);
  const compact = concatBytes([ebmlHeaderBytes, segmentHeader, children]);
  return inspectWebm(compact, viewOf(compact));
}

/**
 * Inspect a video whose bytes are stored out of process (e.g. chunked
 * Station upload parts), reading only the header and index ranges via
 * `readRange(start, length)`; never the whole file in memory.
 *
 * @param {(start: number, length: number) => Promise<Uint8Array>} readRange
 * @param {number} size total file size in bytes
 * @param {{maxBytes?: number, tooLargeMessage?: string}} [options]
 */
export async function inspectPostVideoRanges(readRange, size, options = {}) {
  const total = Number(size);
  const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes
    : MAX_POST_VIDEO_BYTES;
  if (!Number.isFinite(total) || total <= 0) return fail('EMPTY');
  if (total > maxBytes) {
    const mb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
    const message = options.tooLargeMessage
      || (maxBytes === MAX_POST_VIDEO_BYTES
        ? MESSAGES.TOO_LARGE
        : `That video is too large. Please choose a file under ${mb} MB.`);
    return fail('TOO_LARGE', { message });
  }
  const source = {
    size: total,
    async read(start, length) {
      const startAt = Math.max(0, Math.floor(Number(start) || 0));
      const want = Math.max(0, Math.floor(Number(length) || 0));
      if (want === 0 || startAt >= total) return new Uint8Array(0);
      const value = await readRange(startAt, Math.min(want, total - startAt));
      if (value instanceof Uint8Array) return value;
      if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      if (value instanceof ArrayBuffer) return new Uint8Array(value);
      return new Uint8Array(0);
    },
  };
  const head = await readSourceBytes(source, 0, Math.min(16, total));
  if (head.byteLength >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return inspectWebmRanges(source);
  }
  if (head.byteLength >= 8) {
    const firstType = ascii(head, 4, 4);
    if (firstType === 'ftyp') return inspectIsoBmffRanges(source);
    if (['wide', 'free', 'skip', 'mdat', 'moov', 'pnot'].includes(firstType)) {
      return inspectIsoBmffRanges(source);
    }
  }
  return fail('CONTAINER');
}

/** Backend convenience: inspect and also fold in the browser's duration/dimensions
 *  when the container does not carry them (MediaRecorder WebM often omits Duration). */
export function resolvePostVideoMeta(info, client = {}) {
  const pickNumber = (value, min, max) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  };
  const duration = info.duration && info.duration > 0
    ? info.duration
    : pickNumber(client.duration, 0.05, 86400);
  const width = info.width || pickNumber(client.width, 1, 16384);
  const height = info.height || pickNumber(client.height, 1, 16384);
  return {
    duration: duration ? Math.round(duration * 1000) / 1000 : null,
    width: width ? Math.round(width) : null,
    height: height ? Math.round(height) : null,
  };
}
