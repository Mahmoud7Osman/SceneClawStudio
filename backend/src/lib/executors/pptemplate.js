// ToolBox → Presentation as Template. A presentation from Files → Assets (.pptx, or .ppt / .odp / .pps(x) / .pot(x) / .key via LibreOffice) in →
//   1. a picture of every slide (examples/<deck>-slide-NN.png): the engine puts each one in its own Examples node, so the agents SEE the slides
//   2. every visual the deck uses (logos, pictures, icons, backgrounds), extracted ONCE (deduplicated by content) into assets/: the engine
//      delivers them, all selected, in one Assets node
// params: { file: "assets/deck.pptx", dpi?: 110 }
// Result (stored on the run): { deck, slides: [{ index, title, image }], assets: [{ file, name, where, uses, bytes, width, height }], skipped, notExtracted }
// Naming of extracted visuals: the shape's own name when the author set one (Selection Pane), else its alt text, else where it sits
// (master-img1, layout2-img1, repeated-img1, slide3-img2). Visuals on the slide master / a layout appear on every slide using it, and visuals placed
// on at least 3 slides and 40% of them (decks exported from Canva / Google Slides repeat the logo slide by slide): usually a logo or branding, listed first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { projectDir } from '../storage.js';
import { safeJoin } from '../fsx.js';
import { readZip, readDeck, slidesToPdf, decode, attr, resolve, deckPrefix } from './pptx.js';

const exec = promisify(execFile);
export const PRESENTATION_TYPES = ['pptx', 'ppt', 'pps', 'ppsx', 'pot', 'potx', 'pptm', 'odp', 'otp', 'key'];
const KEEP = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']); // stored as they are
const CONVERT = new Set(['emf', 'wmf', 'bmp', 'tif', 'tiff']); // turned into PNG with LibreOffice (corporate logos are often EMF)

// relationships of one part, with external links marked (a linked picture is not inside the file)
const relsOf = (get, part) => Object.fromEntries([...(get(`${path.posix.dirname(part)}/_rels/${path.posix.basename(part)}.rels`) || '').matchAll(/<Relationship\b[^>]*>/g)]
  .map((m) => [attr(m[0], 'Id'), { target: attr(m[0], 'Target') || '', type: attr(m[0], 'Type') || '', external: attr(m[0], 'TargetMode') === 'External' }]));

// names PowerPoint / Google Slides / Keynote give by default: they say nothing about the picture
const DEFAULT_NAME = /^(picture|image|graphic|grafik|bild|imagen|immagine|imagem|objet|object|content placeholder|picture placeholder|rectangle|oval|freeform|group|textbox|text placeholder|title|subtitle|slide image|google shape|shape|logo placeholder)\b[\s\d]*$|;|^[\s\d]*$|^image\d*\.\w+$/i;
const slug = (s) => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

// every picture reference in one part: { rid, svgRid, name, descr, background }
function picturesIn(xml) {
  const out = []; const bg = xml.match(/<p:bg\b[\s\S]*?<\/p:bg>/)?.[0] || '';
  for (const m of xml.matchAll(/<a:blip\b([^>]*?)(\/>|>([\s\S]*?)<\/a:blip>)/g)) {
    const rid = attr(m[1], 'r:embed'); const svgRid = m[3] ? attr(m[3].match(/<asvg:svgBlip\b[^>]*>/)?.[0] || '', 'r:embed') : undefined;
    if (!rid && !svgRid) continue;
    const at = xml.lastIndexOf('<p:cNvPr', m.index); const nv = at >= 0 ? xml.slice(at, xml.indexOf('>', at) + 1) : ''; // the shape this picture belongs to
    out.push({ rid, svgRid, name: decode(attr(nv, 'name') || ''), descr: decode(attr(nv, 'descr') || attr(nv, 'title') || ''), background: !!bg && bg.includes(m[0]) });
  }
  return out;
}
// picture size from the header (png / gif / jpeg); null when unknown
function sizeOf(b, ext) {
  try {
    if (ext === 'png' && b.readUInt32BE(12) === 0x49484452) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (ext === 'gif') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (ext === 'jpg' || ext === 'jpeg') { for (let i = 2; i < b.length - 9;) { if (b[i] !== 0xff) { i++; continue; } const mk = b[i + 1]; if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) }; i += 2 + b.readUInt16BE(i + 2); } }
  } catch { /* unknown */ }
  return null;
}

// The deck's visuals, deduplicated: [{ hash, ext, bytes(Buffer), uses: [{ where, scope, name, descr, background }] }]
export function collectVisuals(get) {
  const pres = get('ppt/presentation.xml'); if (!pres) return { visuals: [], parts: 0 };
  const pr = relsOf(get, 'ppt/presentation.xml');
  const slides = [...pres.matchAll(/<p:sldId\b[^>]*>/g)].map((m) => resolve('ppt/presentation.xml', pr[attr(m[0], 'r:id')]?.target || '')).filter((s) => get(s) != null);
  // the slides, then only the layouts and masters they actually use (unused layouts often carry stray pictures)
  const parts = []; const seen = new Set(); const layoutNo = new Map();
  const add = (part, where, scope) => { if (!seen.has(part) && get(part) != null) { seen.add(part); parts.push({ part, where, scope }); } };
  slides.forEach((s, i) => add(s, `slide ${i + 1}`, 'slide'));
  for (const s of slides) for (const r of Object.values(relsOf(get, s))) if (/\/slideLayout$/.test(r.type)) {
    const lay = resolve(s, r.target); if (!layoutNo.has(lay)) layoutNo.set(lay, layoutNo.size + 1); add(lay, `layout ${layoutNo.get(lay)}`, 'layout');
    for (const r2 of Object.values(relsOf(get, lay))) if (/\/slideMaster$/.test(r2.type)) add(resolve(lay, r2.target), 'master', 'master');
  }
  const byPath = new Map(); // media path -> { uses, svgFallback }
  for (const { part, where, scope } of parts) {
    const r = relsOf(get, part); const xml = get(part);
    for (const pic of picturesIn(xml)) {
      const use = { where, scope, name: pic.name, descr: pic.descr, background: pic.background };
      const target = (rid) => (rid && r[rid] && !r[rid].external ? resolve(part, r[rid].target) : null);
      const svg = target(pic.svgRid); const raster = target(pic.rid);
      if (svg) { const e = byPath.get(svg) || { uses: [], fallbackOnly: true }; e.uses.push(use); e.fallbackOnly = false; byPath.set(svg, e); }
      if (raster) { const e = byPath.get(raster) || { uses: [], fallbackOnly: true }; if (!svg) { e.fallbackOnly = false; e.uses.push(use); } byPath.set(raster, e); } // a PNG that only backs an SVG is not kept
    }
  }
  const byHash = new Map();
  for (const [p, e] of byPath) {
    if (e.fallbackOnly) continue;
    const bytes = get(p, true); if (!bytes || bytes.length < 100) continue; // spacer pixels
    const ext = path.posix.extname(p).slice(1).toLowerCase(); const hash = crypto.createHash('sha1').update(bytes).digest('hex');
    const v = byHash.get(hash); if (v) v.uses.push(...e.uses); else byHash.set(hash, { hash, ext: ext === 'jpeg' ? 'jpg' : ext, bytes, uses: [...e.uses] });
  }
  return { visuals: [...byHash.values()], parts: parts.length };
}

// on many slides (not via the master): a logo or brand element placed slide by slide, as Canva / Google Slides exports do
const slideCount = (v) => new Set(v.uses.filter((u) => u.scope === 'slide').map((u) => u.where)).size;
const isRepeated = (v, total) => { const n = slideCount(v); return n >= 3 && n >= 0.4 * total; };
// a readable file name for one visual (without extension)
function nameOf(v, counters, repeated) {
  const own = v.uses.find((u) => u.name && !DEFAULT_NAME.test(u.name.trim()))?.name;
  const alt = v.uses.map((u) => u.descr.split(/[.\n]/)[0]).find((d) => d && d.trim().length > 2 && !/^(a picture containing|image result)/i.test(d.trim()));
  const pick = slug(own || '') || slug(alt || '');
  if (pick) return v.uses.some((u) => u.background) && !own ? `background-${pick}` : pick;
  const best = v.uses.find((u) => u.scope === 'master') || v.uses.find((u) => u.scope === 'layout') || v.uses[0];
  const base = best.scope === 'slide' && repeated ? `repeated${best.background ? '-background' : ''}` : `${slug(best.where).replace('-', '')}${best.background ? '-background' : ''}`; counters[base] = (counters[base] || 0) + 1;
  return best.background ? base : `${base}-img${counters[base]}`;
}

export default async function pptemplateExecutor({ projectId, meta, params, emit, signal }) {
  const dir = projectDir(projectId);
  const rel = String(params.file || '').replace(/^\/+/, '');
  const [kind, ...rest] = rel.split('/'); const file = safeJoin(safeJoin(dir, kind), ...rest); // the deck may sit in a folder
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!PRESENTATION_TYPES.includes(ext) || !fs.existsSync(file)) throw new Error(`Pick a presentation file in Files → Assets (${PRESENTATION_TYPES.map((t) => '.' + t).join(', ')}).`);
  const stem = path.basename(file).replace(/\.[^.]+$/, ''); const safe = deckPrefix(path.relative(dir, file), stem);
  meta.label = `presentation → template · ${path.basename(file)}`;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-pptpl-'));
  const soffice = (args, timeout = 240000) => exec('soffice', [`-env:UserInstallation=file://${path.join(tmp, 'lo-profile')}`, '--headless', ...args], { timeout, signal });
  try {
    // 1. the deck as .pptx (the format whose parts we read). Other formats are converted by LibreOffice.
    emit({ type: 'phase', phase: 'reading the presentation' }); emit({ type: 'progress', value: 0.05 });
    let pptx = file;
    if (!['pptx', 'ppsx', 'potx', 'pptm'].includes(ext)) {
      const out = path.join(tmp, 'pptx'); fs.mkdirSync(out, { recursive: true });
      await soffice(['--convert-to', 'pptx', '--outdir', out, file]).catch((e) => { throw new Error(e.code === 'ENOENT' ? `A .${ext} needs LibreOffice to be read. Install it (Fedora: sudo dnf install libreoffice-impress · Debian/Ubuntu: sudo apt install libreoffice-impress), or save the deck as .pptx.` : `LibreOffice could not read the .${ext}: ${e.message}`); });
      pptx = path.join(out, `${stem}.pptx`); if (!fs.existsSync(pptx)) throw new Error(`LibreOffice could not convert the .${ext} to .pptx.`);
      emit({ type: 'log', text: `.${ext} converted to .pptx with LibreOffice` });
    }
    const get = readZip(fs.readFileSync(pptx));
    const deck = readDeck(pptx, get); if (!deck.length) throw new Error('The presentation has no slides.');
    const visible = deck.filter((s) => !s.hidden); const skipped = deck.filter((s) => s.hidden).map((s) => s.index);
    emit({ type: 'log', text: `${deck.length} slides${skipped.length ? `, ${skipped.length} hidden (skipped: ${skipped.join(', ')})` : ''}` });

    // 2. a picture of every slide
    emit({ type: 'phase', phase: 'rendering slides' }); emit({ type: 'progress', value: 0.15 });
    const pdf = await slidesToPdf(file, stem, tmp, emit, signal);
    emit({ type: 'progress', value: 0.55 });
    await exec('pdftoppm', ['-png', '-r', String(+params.dpi || 110), pdf, path.join(tmp, 'p')], { timeout: 240000, signal }).catch((e) => { throw new Error(e.code === 'ENOENT' ? 'pdftoppm (poppler-utils) is not installed.' : `pdftoppm failed: ${e.message}`); });
    const pngs = fs.readdirSync(tmp).filter((f) => /^p-\d+\.png$/.test(f)).sort((a, b) => parseInt(a.slice(2), 10) - parseInt(b.slice(2), 10));
    const list = pngs.length === visible.length ? visible : pngs.length === deck.length ? deck : null; // LibreOffice leaves hidden slides out of the PDF
    if (!list) throw new Error(`The PDF has ${pngs.length} pages but the deck has ${deck.length} slides (${visible.length} visible). They must match.`);
    const exDir = path.join(dir, 'examples'); fs.mkdirSync(exDir, { recursive: true });
    const pad = Math.max(2, String(deck.length).length);
    const slides = list.map((s, i) => { const name = `${safe}-slide-${String(s.index).padStart(pad, '0')}.png`; fs.copyFileSync(path.join(tmp, pngs[i]), path.join(exDir, name)); return { index: s.index, title: s.title, image: `examples/${name}` }; });
    emit({ type: 'log', text: `${slides.length} slide pictures saved in Files → Examples` });

    // 3. the visuals, once each
    emit({ type: 'phase', phase: 'extracting visuals' }); emit({ type: 'progress', value: 0.7 });
    const { visuals } = collectVisuals(get);
    const conv = visuals.filter((v) => CONVERT.has(v.ext)); const notExtracted = [];
    if (conv.length) { // EMF / WMF / BMP / TIFF -> PNG in one LibreOffice call
      const cin = path.join(tmp, 'conv-in'); const cout = path.join(tmp, 'conv-out'); fs.mkdirSync(cin); fs.mkdirSync(cout);
      conv.forEach((v) => fs.writeFileSync(path.join(cin, `${v.hash}.${v.ext}`), v.bytes));
      await soffice(['--convert-to', 'png', '--outdir', cout, ...conv.map((v) => path.join(cin, `${v.hash}.${v.ext}`))]).catch((e) => emit({ type: 'log', text: `could not convert ${conv.length} EMF/WMF/BMP/TIFF picture(s) to PNG (${e.code === 'ENOENT' ? 'LibreOffice is not installed' : e.message})` }));
      for (const v of conv) { const f = path.join(cout, `${v.hash}.png`); if (fs.existsSync(f)) { v.bytes = fs.readFileSync(f); v.ext = 'png'; } }
    }
    const asDir = path.join(dir, 'assets'); fs.mkdirSync(asDir, { recursive: true });
    const counters = {}; const used = new Set(); const assets = [];
    // branding first: master / layout visuals, then visuals repeated on many slides; the rest by first appearance
    const total = deck.length; const order = (v) => (v.uses.some((u) => u.scope === 'master') ? 0 : v.uses.some((u) => u.scope === 'layout') ? 1 : isRepeated(v, total) ? 2 : 3);
    for (const v of [...visuals].sort((a, b) => order(a) - order(b))) {
      if (!KEEP.has(v.ext)) { notExtracted.push({ format: v.ext, where: [...new Set(v.uses.map((u) => u.where))] }); continue; }
      const rep = order(v) === 2; let name = `${safe}-${nameOf(v, counters, rep)}`; for (let k = 2; used.has(name); k++) name = `${safe}-${nameOf(v, {}, rep)}-${k}`; used.add(name);
      const fname = `${name}.${v.ext}`; fs.writeFileSync(path.join(asDir, fname), v.bytes);
      const where = [...new Set(v.uses.map((u) => u.where))];
      assets.push({ file: `assets/${fname}`, name: fname, where, uses: v.uses.length, bytes: v.bytes.length, ...(sizeOf(v.bytes, v.ext) || {}), branding: order(v) < 3, repeated: order(v) === 2 });
    }
    emit({ type: 'progress', value: 1 });
    assets.forEach((a) => emit({ type: 'log', text: `visual: ${a.name}${a.width ? ` · ${a.width}×${a.height}` : ''} · ${a.repeated ? `on ${a.where.length} slides (logo / branding?)` : a.branding ? 'on the master/layout (every slide using it)' : a.where.join(', ')}` }));
    if (notExtracted.length) emit({ type: 'log', text: `not extracted (format not usable as an asset): ${notExtracted.map((x) => `.${x.format} on ${x.where.join(', ')}`).join('; ')}` });
    emit({ type: 'log', text: `${assets.length} distinct visual${assets.length === 1 ? '' : 's'} saved in Files → Assets` });
    return { deck: path.basename(file), slides, assets, skipped, notExtracted };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
