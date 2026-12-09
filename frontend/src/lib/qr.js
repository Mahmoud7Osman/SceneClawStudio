// A small QR Code encoder (ISO/IEC 18004): byte mode, error correction level L, versions 1-10 (up to 271 bytes), no dependencies.
// qrMatrix(text) -> array of rows, each an array of booleans (true = dark module). Throws when the text does not fit.

// per version (1..10): [error-correction codewords per block, [[blocks, data codewords per block], ...]]
const EC_L = [null, [7, [[1, 19]]], [10, [[1, 34]]], [15, [[1, 55]]], [20, [[1, 80]]], [26, [[1, 108]]], [18, [[2, 68]]], [20, [[2, 78]]], [24, [[2, 97]]], [30, [[2, 116]]], [18, [[2, 68], [2, 69]]]];
export const MAX_BYTES = 271;

// ---- Reed-Solomon over GF(256), polynomial 0x11D
const EXP = new Array(512), LOG = new Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsGenerator(deg) { let g = [1]; for (let i = 0; i < deg; i++) { const n = new Array(g.length + 1).fill(0); for (let j = 0; j < g.length; j++) { n[j] ^= g[j]; n[j + 1] ^= mul(g[j], EXP[i]); } g = n; } return g; }
function rsRemainder(data, deg) { const g = rsGenerator(deg); const r = new Array(deg).fill(0); for (const b of data) { const f = b ^ r.shift(); r.push(0); if (f) for (let i = 0; i < deg; i++) r[i] ^= mul(g[i + 1], f); } return r; }

const dataCodewords = (v) => EC_L[v][1].reduce((s, [n, d]) => s + n * d, 0);
const alignPositions = (v) => { if (v === 1) return []; const n = Math.floor(v / 7) + 2; const step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2; const out = [6]; for (let p = v * 4 + 10; out.length < n; p -= step) out.splice(1, 0, p); return out; };
const bit = (x, i) => ((x >>> i) & 1) === 1;

function codewords(bytes, v) {
  const bits = []; const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); for (const b of bytes) put(b, 8);
  const cap = dataCodewords(v) * 8; put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  const [ecLen, groups] = EC_L[v]; const blocks = []; let at = 0;
  for (const [n, d] of groups) for (let i = 0; i < n; i++) { const blk = data.slice(at, at + d); at += d; blocks.push({ blk, ec: rsRemainder(blk, ecLen) }); }
  const out = []; const maxD = Math.max(...blocks.map((b) => b.blk.length));
  for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.blk.length) out.push(b.blk[i]);
  for (let i = 0; i < ecLen; i++) for (const b of blocks) out.push(b.ec[i]);
  return out;
}

const MASKS = [(i, j) => (i + j) % 2 === 0, (i) => i % 2 === 0, (i, j) => j % 3 === 0, (i, j) => (i + j) % 3 === 0, (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0, (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0, (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0];

function build(v, words, mask) {
  const size = 17 + 4 * v; const m = Array.from({ length: size }, () => new Array(size).fill(false)); const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < size && y < size) { m[y][x] = dark; fn[y][x] = true; } }; // x = column, y = row
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); } // timing
  const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); } };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const pos = alignPositions(v); const last = pos.length - 1;
  pos.forEach((px, a) => pos.forEach((py, b) => { if ((a === 0 && b === 0) || (a === 0 && b === last) || (a === last && b === 0)) return; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(px + dx, py + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }));
  // format bits (level L = 01) and, from version 7, the version bits
  let rem = (1 << 3) | mask; const fdata = rem; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537); const fbits = ((fdata << 10) | rem) ^ 0x5412;
  for (let i = 0; i <= 5; i++) set(8, i, bit(fbits, i)); set(8, 7, bit(fbits, 6)); set(8, 8, bit(fbits, 7)); set(7, 8, bit(fbits, 8)); for (let i = 9; i < 15; i++) set(14 - i, 8, bit(fbits, i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(fbits, i)); for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(fbits, i)); set(8, size - 8, true);
  if (v >= 7) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25); const vbits = (v << 12) | r; for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3); const b = Math.floor(i / 3); set(a, b, bit(vbits, i)); set(b, a, bit(vbits, i)); } }
  // data, zigzag from the bottom right
  let k = 0; for (let right = size - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) { const x = right - j; const up = ((right + 1) & 2) === 0; const y = up ? size - 1 - vert : vert; if (!fn[y][x] && k < words.length * 8) { m[y][x] = bit(words[k >>> 3], 7 - (k & 7)); k++; } } }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[mask](y, x)) m[y][x] = !m[y][x];
  return m;
}

function penalty(m) {
  const n = m.length; let p = 0;
  const run = (get) => { for (let a = 0; a < n; a++) { let len = 1; for (let b = 1; b <= n; b++) { if (b < n && get(a, b) === get(a, b - 1)) len++; else { if (len >= 5) p += 3 + len - 5; len = 1; } } } };
  run((a, b) => m[a][b]); run((a, b) => m[b][a]);
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
  const pat = [true, false, true, true, true, false, true]; const light = (get, a, from, to) => { for (let i = from; i < to; i++) if (i >= 0 && i < n && get(a, i)) return false; return true; }; // out of the symbol counts as light
  const line = (get) => { for (let a = 0; a < n; a++) for (let b = 0; b + 7 <= n; b++) if (pat.every((c, i) => get(a, b + i) === c) && (light(get, a, b - 4, b) || light(get, a, b + 7, b + 11))) p += 40; };
  line((a, b) => m[a][b]); line((a, b) => m[b][a]);
  let dark = 0; for (const r of m) for (const c of r) if (c) dark++; p += (Math.ceil(Math.abs(dark * 20 - n * n * 10) / (n * n)) - 1) * 10;
  return p;
}

export function qrMatrix(text, forceMask) {
  const bytes = Array.from(new TextEncoder().encode(String(text)));
  let v = 1; while (v <= 10 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > dataCodewords(v) * 8) v++;
  if (v > 10) throw new Error('This link is too long for a QR code.');
  const words = codewords(bytes, v);
  if (forceMask !== undefined) return build(v, words, forceMask);
  let best = null, bestP = Infinity; for (let mask = 0; mask < 8; mask++) { const m = build(v, words, mask); const p = penalty(m); if (p < bestP) { bestP = p; best = m; } }
  return best;
}
