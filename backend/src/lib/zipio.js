// Minimal streaming ZIP writer / reader (no dependencies). Archives are written as ZIP64 (sizes and offsets are 64-bit, so files and archives of any
// size work); the reader also accepts ordinary 32-bit zips.
//   writeZip(dest, [{ name, file }], { onProgress, signal })   entries are streamed one by one, deflated (level 0 for already-compressed media)
//   extractZip(zip, destDir, { maxBytes, signal })              every entry name is checked: nothing can be written outside destDir
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { once } from 'node:events';

const M32 = 0xffffffff;
const STORE_EXT = /\.(mp4|mov|m4v|webm|mkv|mp3|m4a|aac|ogg|opus|flac|png|jpe?g|webp|gif|zip|gz|glb)$/i;
const dosTime = (d) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d) => ((Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const Z64_LOCAL = Buffer.concat([u16(1), u16(16), u64(0), u64(0)]); // zip64 extra of a local header: the real sizes follow in the data descriptor

export async function writeZip(dest, entries, { onProgress, signal } = {}) {
  const out = fs.createWriteStream(dest); let pos = 0; const central = []; let done = 0;
  const total = entries.reduce((a, e) => a + (e.size || 0), 0); let sent = 0;
  const put = async (buf) => { pos += buf.length; if (!out.write(buf)) await once(out, 'drain'); };
  try {
    for (const e of entries) {
      if (signal?.aborted) throw new Error('cancelled');
      const name = Buffer.from(e.name.replace(/\\/g, '/'), 'utf8'); const st = fs.statSync(e.file); const when = st.mtime;
      const method = 8; const level = STORE_EXT.test(e.name) ? 0 : 1; const offset = pos;
      await put(Buffer.concat([u32(0x04034b50), u16(45), u16(0x0808), u16(method), u16(dosTime(when)), u16(dosDate(when)), u32(0), u32(M32), u32(M32), u16(name.length), u16(Z64_LOCAL.length), name, Z64_LOCAL]));
      let crc = 0; let usize = 0; let csize = 0;
      const deflate = zlib.createDeflateRaw({ level }); const src = fs.createReadStream(e.file);
      const finished = new Promise((res, rej) => { deflate.on('end', res); deflate.on('error', rej); src.on('error', rej); });
      src.on('data', (c) => { crc = zlib.crc32(c, crc); usize += c.length; sent += c.length; onProgress?.(sent, total); });
      src.pipe(deflate);
      for await (const chunk of deflate) { csize += chunk.length; await put(chunk); if (signal?.aborted) { src.destroy(); throw new Error('cancelled'); } }
      await finished;
      await put(Buffer.concat([u32(0x08074b50), u32(crc), u64(csize), u64(usize)]));
      central.push({ name, method, when, crc, csize, usize, offset }); done++;
    }
    const cdStart = pos;
    for (const c of central) {
      const extra = Buffer.concat([u16(1), u16(24), u64(c.usize), u64(c.csize), u64(c.offset)]);
      await put(Buffer.concat([u32(0x02014b50), u16(45), u16(45), u16(0x0808), u16(c.method), u16(dosTime(c.when)), u16(dosDate(c.when)), u32(c.crc), u32(M32), u32(M32), u16(c.name.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0), u32(M32), c.name, extra]));
    }
    const cdSize = pos - cdStart; const z64End = pos;
    await put(Buffer.concat([u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(done), u64(done), u64(cdSize), u64(cdStart)])); // zip64 end of central directory
    await put(Buffer.concat([u32(0x07064b50), u32(0), u64(z64End), u32(1)])); // its locator
    await put(Buffer.concat([u32(0x06054b50), u16(0xffff), u16(0xffff), u16(0xffff), u16(0xffff), u32(M32), u32(M32), u16(0)])); // classic end record: "look in the zip64 one"
    out.end(); await once(out, 'finish');
    return { files: done, bytes: pos };
  } catch (e) { out.destroy(); fs.rmSync(dest, { force: true }); throw e; }
}

// -> [{ name, method, crc, csize, usize, offset }]  (zip64 and plain zips)
function readDirectory(fd, size) {
  const tail = Math.min(size, 65557 + 76); const buf = Buffer.alloc(tail); fs.readSync(fd, buf, 0, tail, size - tail);
  const i = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])); if (i < 0) throw new Error('not a zip file');
  let count = buf.readUInt16LE(i + 10); let cdSize = buf.readUInt32LE(i + 12); let cdOff = buf.readUInt32LE(i + 16);
  if (count === 0xffff || cdSize === M32 || cdOff === M32) { // zip64: the real numbers are in the zip64 end record, which its locator (20 bytes before the end record) points to
    if (i < 20 || buf.readUInt32LE(i - 20) !== 0x07064b50) throw new Error('damaged zip64 directory');
    const at = Number(buf.readBigUInt64LE(i - 20 + 8)); const z = Buffer.alloc(56); fs.readSync(fd, z, 0, 56, at);
    if (z.readUInt32LE(0) !== 0x06064b50) throw new Error('damaged zip64 directory');
    count = Number(z.readBigUInt64LE(32)); cdSize = Number(z.readBigUInt64LE(40)); cdOff = Number(z.readBigUInt64LE(48));
  }
  const cd = Buffer.alloc(cdSize); fs.readSync(fd, cd, 0, cdSize, cdOff); const list = []; let p = 0;
  for (let n = 0; n < count; n++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('damaged zip directory');
    const flags = cd.readUInt16LE(p + 8); const nl = cd.readUInt16LE(p + 28); const el = cd.readUInt16LE(p + 30); const cl = cd.readUInt16LE(p + 32);
    const e = { name: cd.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nl), method: cd.readUInt16LE(p + 10), crc: cd.readUInt32LE(p + 16), csize: cd.readUInt32LE(p + 20), usize: cd.readUInt32LE(p + 24), offset: cd.readUInt32LE(p + 42) };
    let x = p + 46 + nl; const xEnd = x + el; // zip64 extra: only the fields that are 0xFFFFFFFF are present, in this order
    while (x + 4 <= xEnd) { const id = cd.readUInt16LE(x); const len = cd.readUInt16LE(x + 2); if (id === 1) { let q = x + 4; if (e.usize === M32) { e.usize = Number(cd.readBigUInt64LE(q)); q += 8; } if (e.csize === M32) { e.csize = Number(cd.readBigUInt64LE(q)); q += 8; } if (e.offset === M32) { e.offset = Number(cd.readBigUInt64LE(q)); } } x += 4 + len; }
    list.push(e); p += 46 + nl + el + cl;
  }
  return list;
}
// A safe relative path ("a/b.png") or null: no absolute paths, no "..", no drive letters, no NUL.
export function safeEntry(name) {
  const n = String(name).replace(/\\/g, '/'); if (!n || n.includes('\0') || n.startsWith('/') || /^[A-Za-z]:/.test(n)) return null;
  const parts = n.split('/').filter((x) => x && x !== '.'); return parts.length && !parts.includes('..') ? parts.join('/') : null;
}
export async function extractZip(zip, destDir, { maxBytes = 40 * 2 ** 30, signal } = {}) {
  const size = fs.statSync(zip).size; const fd = fs.openSync(zip, 'r'); const files = []; let bytes = 0;
  try {
    const list = readDirectory(fd, size); const root = path.resolve(destDir);
    for (const e of list) {
      if (signal?.aborted) throw new Error('cancelled');
      if (e.name.endsWith('/')) continue;
      const rel = safeEntry(e.name); if (!rel) throw new Error(`unsafe path in the zip: ${e.name}`);
      const target = path.resolve(root, rel); if (!target.startsWith(root + path.sep)) throw new Error(`unsafe path in the zip: ${e.name}`);
      bytes += e.usize; if (bytes > maxBytes) throw new Error('the zip expands to more than the allowed size');
      const hdr = Buffer.alloc(30); fs.readSync(fd, hdr, 0, 30, e.offset); if (hdr.readUInt32LE(0) !== 0x04034b50) throw new Error('damaged zip entry');
      const start = e.offset + 30 + hdr.readUInt16LE(26) + hdr.readUInt16LE(28);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (e.method !== 8 && e.method !== 0) throw new Error(`unsupported compression in the zip (${e.method})`);
      const out = fs.createWriteStream(target); let crc = 0; let n = 0;
      if (e.csize === 0) { if (e.usize !== 0) throw new Error(`the zip entry ${rel} is damaged`); out.end(); await once(out, 'finish'); } // an empty file: there is no data to read (a 0-byte read range throws)
      else {
        const src = fs.createReadStream(zip, { start, end: start + e.csize - 1 }); const stream = e.method === 8 ? src.pipe(zlib.createInflateRaw()) : src;
        // count the bytes really produced: a zip bomb can declare small sizes and inflate far beyond them
        stream.on('data', (c) => { crc = zlib.crc32(c, crc); n += c.length; if (n > e.usize) stream.destroy(new Error(`the zip entry ${rel} is larger than it says (damaged or a zip bomb)`)); });
        const ended = new Promise((res, rej) => { out.on('finish', res); out.on('error', rej); stream.on('error', rej); src.on('error', rej); });
        stream.pipe(out);
        try { await ended; } catch (err) { src.destroy(); out.destroy(); fs.rmSync(target, { force: true }); throw err; }
      }
      if (n !== e.usize || (crc >>> 0) !== e.crc) { fs.rmSync(target, { force: true }); throw new Error(`the zip entry ${rel} is damaged`); }
      files.push(rel);
    }
  } finally { fs.closeSync(fd); }
  return { files, bytes };
}
