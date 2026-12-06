/**
 * A tiny, dependency-free QR Code encoder (byte mode, error correction level L,
 * versions 1-10). It exists so the Profile Snapshot can embed a scannable link
 * to the real profile entirely in the browser — no external QR service and no
 * server round-trip.
 *
 * The algorithm follows the standard QR specification (ISO/IEC 18004) and the
 * well-known public-domain approach used by Nayuki's QR generator.
 */

/* ---- GF(256) arithmetic, primitive polynomial 0x11D ---- */
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
})();

const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

/* ---- Reed-Solomon ---- */
function rsDivisor(degree) {
  const result = new Array(degree - 1).fill(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < result.length; j += 1) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    for (let i = 0; i < divisor.length; i += 1) result[i] ^= gfMul(divisor[i], factor);
  }
  return result;
}

/* ---- Version tables (error correction level L) ---- */
/* blocks: [count, dataCodewordsPerBlock] groups; ecc = ECC codewords per block. */
const VERSIONS = [
  null, // v0 unused
  { ecc: 7, blocks: [[1, 19]] },
  { ecc: 10, blocks: [[1, 34]] },
  { ecc: 15, blocks: [[1, 55]] },
  { ecc: 20, blocks: [[1, 80]] },
  { ecc: 26, blocks: [[1, 108]] },
  { ecc: 18, blocks: [[2, 68]] },
  { ecc: 20, blocks: [[2, 78]] },
  { ecc: 24, blocks: [[2, 97]] },
  { ecc: 30, blocks: [[2, 116]] },
  { ecc: 18, blocks: [[2, 68], [2, 69]] },
];

const ALIGN = [
  null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
];

const dataCodewords = (version) => VERSIONS[version].blocks.reduce((n, [c, d]) => n + c * d, 0);

/* ---- Bit buffer ---- */
class BitBuffer {
  constructor() { this.bits = []; }
  put(value, length) {
    for (let i = length - 1; i >= 0; i -= 1) this.bits.push((value >>> i) & 1);
  }
}

function chooseVersion(bytes) {
  for (let v = 1; v < VERSIONS.length; v += 1) {
    const countBits = v < 10 ? 8 : 16;
    const needed = 4 + countBits + bytes.length * 8;
    if (needed <= dataCodewords(v) * 8) return v;
  }
  return null; // too long for this encoder
}

/* ---- Build the final codeword sequence (data + ECC, interleaved) ---- */
function buildCodewords(text, version) {
  const bytes = new TextEncoder().encode(text);
  const buffer = new BitBuffer();
  buffer.put(0b0100, 4); // byte mode
  buffer.put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) buffer.put(b, 8);

  const capacityBits = dataCodewords(version) * 8;
  buffer.put(0, Math.min(4, capacityBits - buffer.bits.length)); // terminator
  while (buffer.bits.length % 8 !== 0) buffer.bits.push(0);

  const dataCodewordsArr = [];
  for (let i = 0; i < buffer.bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j += 1) value = (value << 1) | buffer.bits[i + j];
    dataCodewordsArr.push(value);
  }
  let pad = 0xec;
  while (dataCodewordsArr.length < dataCodewords(version)) {
    dataCodewordsArr.push(pad);
    pad = pad === 0xec ? 0x11 : 0xec;
  }

  // Split into blocks, compute ECC, then interleave.
  const blocks = [];
  let offset = 0;
  for (const [count, size] of VERSIONS[version].blocks) {
    for (let i = 0; i < count; i += 1) {
      const data = dataCodewordsArr.slice(offset, offset + size);
      offset += size;
      const divisor = rsDivisor(VERSIONS[version].ecc);
      blocks.push({ data, ecc: rsRemainder(data, divisor) });
    }
  }

  const maxData = Math.max(...blocks.map((b) => b.data.length));
  const result = [];
  for (let i = 0; i < maxData; i += 1) {
    for (const block of blocks) if (i < block.data.length) result.push(block.data[i]);
  }
  for (let i = 0; i < VERSIONS[version].ecc; i += 1) {
    for (const block of blocks) result.push(block.ecc[i]);
  }
  return result;
}

/* ---- Matrix construction ---- */
function makeMatrix(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFinder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        modules[y][x] = dist !== 2 && dist !== 4;
        reserved[y][x] = true;
      }
    }
  };
  setFinder(3, 3);
  setFinder(size - 4, 3);
  setFinder(3, size - 4);

  // Alignment patterns.
  const pos = ALIGN[version];
  for (let i = 0; i < pos.length; i += 1) {
    for (let j = 0; j < pos.length; j += 1) {
      if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
      const cx = pos[j];
      const cy = pos[i];
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          modules[cy + dy][cx + dx] = dist !== 1;
          reserved[cy + dy][cx + dx] = true;
        }
      }
    }
  }

  // Timing patterns.
  for (let i = 8; i < size - 8; i += 1) {
    if (!reserved[6][i]) { modules[6][i] = i % 2 === 0; reserved[6][i] = true; }
    if (!reserved[i][6]) { modules[i][6] = i % 2 === 0; reserved[i][6] = true; }
  }

  // Reserve format-information areas.
  for (let i = 0; i < 9; i += 1) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }
  modules[size - 8][8] = true; // dark module

  // Version information (v7+).
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const bit = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      modules[b][a] = bit;
      modules[a][b] = bit;
      reserved[b][a] = true;
      reserved[a][b] = true;
    }
  }
  return { size, modules, reserved };
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function placeData(version, codewords, mask) {
  const { size, modules, reserved } = makeMatrix(version);
  const bits = [];
  for (const byte of codewords) {
    for (let i = 7; i >= 0; i -= 1) bits.push((byte >>> i) & 1);
  }
  let index = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip the vertical timing column
    for (let vert = 0; vert < size; vert += 1) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        if (reserved[y][x]) continue;
        const bit = index < bits.length ? bits[index] : 0;
        modules[y][x] = (bit === 1) !== MASKS[mask](x, y);
        index += 1;
      }
    }
    upward = !upward;
  }
  drawFormat(modules, size, mask);
  return { size, modules };
}

function drawFormat(modules, size, mask) {
  const data = (0b01 << 3) | mask; // EC level L = 01
  let rem = data;
  for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const set = (x, y, bit) => { modules[y][x] = bit; };

  // First copy: around the top-left finder.
  for (let i = 0; i <= 5; i += 1) set(8, i, ((bits >>> i) & 1) === 1);
  set(8, 7, ((bits >>> 6) & 1) === 1);
  set(8, 8, ((bits >>> 7) & 1) === 1);
  set(7, 8, ((bits >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, ((bits >>> i) & 1) === 1);

  // Second copy: split between the other two finders.
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, ((bits >>> i) & 1) === 1);
  for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, ((bits >>> i) & 1) === 1);
  modules[size - 8][8] = true; // fixed dark module
}

/* A compact penalty score so a reasonable mask is chosen. */
function penalty(modules, size) {
  let score = 0;
  const runScore = (line) => {
    let s = 0;
    let run = 1;
    for (let i = 1; i < line.length; i += 1) {
      if (line[i] === line[i - 1]) run += 1;
      else { if (run >= 5) s += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) s += 3 + (run - 5);
    return s;
  };
  for (let y = 0; y < size; y += 1) score += runScore(modules[y]);
  for (let x = 0; x < size; x += 1) score += runScore(modules.map((row) => row[x]));
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = modules[y][x];
      if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3;
    }
  }
  return score;
}

/**
 * Encode text into a QR matrix.
 * Returns { version, size, modules } where modules[y][x] is a boolean, or null
 * when the text does not fit this compact encoder.
 */
export function qrMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  const version = chooseVersion(bytes);
  if (!version) return null;
  const codewords = buildCodewords(text, version);
  let best = null;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = placeData(version, codewords, mask);
    const score = penalty(candidate.modules, candidate.size);
    if (!best || score < best.score) best = { ...candidate, score };
  }
  return { version, size: best.size, modules: best.modules };
}
