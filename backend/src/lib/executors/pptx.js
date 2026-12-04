// Presentation Parser → Video Nodes. Reads a .pptx and returns one entry per slide: a picture of the slide (saved to examples/),
// the speaker notes ("comments"), the on-slide text and a few per-slide metrics. The UI turns that into a chain of Video nodes,
// each with an Examples sub-node (the picture) and a Context sub-node (the notes).
// params: { file: "assets/deck.pptx", dpi?: 110 }
// Result (stored on the run): { deck, slides: [{ index, title, notes, text, image, metrics }], skipped: [index…] }
// Slide pictures need LibreOffice (`soffice`) to turn the deck into a PDF; poppler's `pdftoppm` then makes the PNGs.
// Without LibreOffice, a PDF export of the same deck next to it (same name, .pdf) is used instead.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { projectDir } from '../storage.js';
import { safeJoin } from '../fsx.js';

const exec = promisify(execFile);

// ---- minimal ZIP reader (central directory + raw inflate); a .pptx is a zip of XML parts ----
export function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a valid .pptx (zip directory not found).');
  const count = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const files = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), cmtLen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    files.set(buf.toString('utf8', p + 46, p + 46 + nameLen), { method, csize, off }); p += 46 + nameLen + extraLen + cmtLen;
  }
  const get = (name, raw = false) => { // raw: the bytes (pictures), else utf8 text (XML parts)
    const f = files.get(name); if (!f) return null;
    const start = f.off + 30 + buf.readUInt16LE(f.off + 26) + buf.readUInt16LE(f.off + 28); const data = buf.subarray(start, start + f.csize);
    const out = f.method === 0 ? data : zlib.inflateRawSync(data); return raw ? out : out.toString('utf8');
  };
  get.names = [...files.keys()];
  return get;
}

export const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()] ?? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1))));
const count = (xml, re) => (xml.match(re) || []).length;
const words = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);
export const attr = (tag, name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
export const rels = (xml) => Object.fromEntries([...(xml || '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id'), { target: attr(m[0], 'Target'), type: attr(m[0], 'Type') || '' }]));
export const resolve = (base, target) => path.posix.normalize(target.startsWith('/') ? target.slice(1) : path.posix.join(path.posix.dirname(base), target));

// paragraphs of one shape: <a:p> with <a:t> runs (<a:br/> = line break, <a:fld> text counts)
const paragraphs = (shapeXml) => [...shapeXml.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)].map((m) => decode([...m[0].matchAll(/<a:t>([\s\S]*?)<\/a:t>|<a:br\s*\/>/g)].map((t) => (t[1] === undefined ? '\n' : t[1])).join('')).trim()).filter(Boolean);
const shapes = (xml) => [...xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)].map((m) => m[0]);
const phType = (sp) => sp.match(/<p:ph\b([^>]*)\/?>/)?.[1].match(/\btype="([^"]*)"/)?.[1] ?? (/<p:ph\b/.test(sp) ? 'body' : null);

function readSlide(get, slidePath) {
  const xml = get(slidePath); if (xml == null) return null;
  const sps = shapes(xml); let title = '';
  for (const sp of sps) if (['title', 'ctrTitle'].includes(phType(sp))) { title = paragraphs(sp).join(' '); break; }
  const body = sps.filter((sp) => !['title', 'ctrTitle', 'sldNum', 'dt', 'ftr'].includes(phType(sp))).flatMap(paragraphs);
  const tables = [...xml.matchAll(/<a:tbl>[\s\S]*?<\/a:tbl>/g)].flatMap((m) => paragraphs(m[0]));
  const text = [...body, ...tables];
  const slideRels = rels(get(`${path.posix.dirname(slidePath)}/_rels/${path.posix.basename(slidePath)}.rels`));
  const notesRel = Object.values(slideRels).find((r) => /\/notesSlide$/.test(r.type));
  let notes = '';
  if (notesRel) { const nx = get(resolve(slidePath, notesRel.target)); if (nx) { const sps2 = shapes(nx); notes = sps2.filter((sp) => phType(sp) === 'body').flatMap(paragraphs).join('\n');
    if (!notes) notes = sps2.filter((sp) => !['sldImg', 'sldNum', 'hdr', 'dt', 'ftr'].includes(phType(sp))).flatMap(paragraphs).join('\n'); } } // notes in a plain text box (some exporters)
  const all = [title, ...text].join(' ');
  const speakSec = words(notes) ? words(notes) / 2.5 : 0; // ~150 words per minute
  return {
    title, notes, text: text.join('\n'),
    hidden: ['0', 'false'].includes(attr(xml.match(/<p:sld\b[^>]*>/)?.[0] || '', 'show')),
    metrics: {
      notesWords: words(notes), textWords: words(all), bulletLines: text.length,
      pictures: count(xml, /<p:pic\b/g), charts: count(xml, /drawingml\/2006\/chart/g), tables: count(xml, /<a:tbl>/g), diagrams: count(xml, /<dgm:|drawingml\/2006\/diagram/g),
      videos: count(xml, /<a:videoFile\b/g), audios: count(xml, /<a:audioFile\b/g), links: count(xml, /<a:hlinkClick\b/g),
      animated: /<p:timing\b/.test(xml), transition: /<p:transition\b/.test(xml),
      speakSec: Math.round(speakSec * 10) / 10,
      suggestedSec: Math.max(3, Math.round((speakSec || (words(all) ? Math.min(12, 3 + words(all) / 4) : 5)) * 2) / 2), // narration length, else a reading time for the on-slide text
    },
  };
}

export function readDeck(file, get = readZip(fs.readFileSync(file))) {
  const pres = get('ppt/presentation.xml'); if (!pres) throw new Error('Not a PowerPoint file (ppt/presentation.xml is missing). Old .ppt files must be saved as .pptx first.');
  const pr = rels(get('ppt/_rels/presentation.xml.rels'));
  const ids = [...pres.matchAll(/<p:sldId\b[^>]*>/g)].map((m) => attr(m[0], 'r:id'));
  return ids.map((id, i) => ({ index: i + 1, ...readSlide(get, resolve('ppt/presentation.xml', pr[id]?.target || '')) })).filter((s) => s.metrics);
}

// Prefix for the files a deck writes (slide pictures, extracted visuals): its name plus a short hash of its path in the project,
// so two decks with the same name (other folder, other extension, names that sanitise alike) never overwrite each other.
export const deckPrefix = (rel, stem) => `${stem.replace(/[^\w.-]+/g, '_')}-${crypto.createHash('sha1').update(String(rel)).digest('hex').slice(0, 6)}`;

export async function slidesToPdf(pptx, stem, dir, emit, signal) {
  const sibling = path.join(path.dirname(pptx), `${stem}.pdf`);
  try {
    const out = path.join(dir, 'pdf'); fs.mkdirSync(out, { recursive: true });
    await exec('soffice', [`-env:UserInstallation=file://${path.join(dir, 'lo-profile')}`, '--headless', '--convert-to', 'pdf', '--outdir', out, pptx], { timeout: 240000, signal });
    const pdf = path.join(out, `${stem}.pdf`); if (!fs.existsSync(pdf)) throw new Error('LibreOffice produced no PDF');
    return pdf;
  } catch (e) {
    if (signal?.aborted) throw e;
    if (fs.existsSync(sibling)) { emit({ type: 'log', text: `LibreOffice not usable (${e.code === 'ENOENT' ? 'not installed' : e.message}); using ${path.basename(sibling)} next to the deck.` }); return sibling; }
    throw new Error(e.code === 'ENOENT'
      ? 'Slide pictures need LibreOffice. Install it (Fedora: sudo dnf install libreoffice-impress · Debian/Ubuntu: sudo apt install libreoffice-impress), or upload a PDF export of the deck with the same name next to the .pptx (assets/' + stem + '.pdf).'
      : `LibreOffice could not convert the deck: ${e.message}`);
  }
}

export default async function pptxExecutor({ projectId, meta, params, emit, signal }) {
  const dir = projectDir(projectId);
  const rel = String(params.file || '').replace(/^\/+/, '');
  const [kind, ...rest] = rel.split('/'); const file = safeJoin(safeJoin(dir, kind), ...rest); // the deck may sit in a folder
  if (!/\.pptx$/i.test(file) || !fs.existsSync(file)) throw new Error('Pick a .pptx file (Files → Assets).');
  const stem = path.basename(file).replace(/\.pptx$/i, ''); const safe = deckPrefix(path.relative(dir, file), stem);
  meta.label = `pptx → nodes · ${path.basename(file)}`;

  emit({ type: 'phase', phase: 'reading slides' });
  const deck = readDeck(file); if (!deck.length) throw new Error('The deck has no slides.');
  const visible = deck.filter((s) => !s.hidden); const skipped = deck.filter((s) => s.hidden).map((s) => s.index);
  emit({ type: 'log', text: `${deck.length} slides, ${deck.filter((s) => s.notes).length} with speaker notes${skipped.length ? `, ${skipped.length} hidden (skipped: ${skipped.join(', ')})` : ''}` });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-pptx-'));
  try {
    emit({ type: 'phase', phase: 'rendering slides' }); emit({ type: 'progress', value: 0.1 });
    const pdf = await slidesToPdf(file, stem, tmp, emit, signal);
    emit({ type: 'progress', value: 0.6 });
    await exec('pdftoppm', ['-png', '-r', String(+params.dpi || 110), pdf, path.join(tmp, 'p')], { timeout: 240000, signal }).catch((e) => { throw new Error(e.code === 'ENOENT' ? 'pdftoppm (poppler-utils) is not installed.' : `pdftoppm failed: ${e.message}`); });
    const pngs = fs.readdirSync(tmp).filter((f) => /^p-\d+\.png$/.test(f)).sort((a, b) => parseInt(a.slice(2), 10) - parseInt(b.slice(2), 10));
    // LibreOffice leaves hidden slides out of the PDF; an externally exported PDF may include them
    const list = pngs.length === visible.length ? visible : pngs.length === deck.length ? deck : null;
    if (!list) throw new Error(`The PDF has ${pngs.length} pages but the deck has ${deck.length} slides (${visible.length} visible). They must match.`);
    const outDir = path.join(dir, 'examples'); fs.mkdirSync(outDir, { recursive: true });
    const pad = String(deck.length).length < 2 ? 2 : String(deck.length).length;
    const slides = list.map((s, i) => {
      const name = `${safe}-slide-${String(s.index).padStart(pad, '0')}.png`; fs.copyFileSync(path.join(tmp, pngs[i]), path.join(outDir, name));
      const { hidden, ...keep } = s; return { ...keep, image: `examples/${name}` };
    });
    emit({ type: 'progress', value: 1 });
    slides.forEach((s) => emit({ type: 'log', text: `slide ${s.index}: ${s.title || '(no title)'} · ${s.metrics.notesWords} note words · ~${s.metrics.suggestedSec}s` }));
    return { deck: path.basename(file), slides, skipped };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
