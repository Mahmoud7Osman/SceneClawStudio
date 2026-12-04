// View a presentation from the Files tab: every slide as a PNG, with its title, speaker notes and hidden flag.
// Rendered once per file version (LibreOffice → PDF → pdftoppm) and cached in <scope>/cache/presentations/<key>/, served by /media.
// Formats: what the Presentation as Template tool reads (.pptx directly; .ppt / .odp / .key … through LibreOffice).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { scopeDir } from './storage.js';
import { safeJoin } from './fsx.js';
import { readDeck, slidesToPdf } from './executors/pptx.js';
import { PRESENTATION_TYPES } from './executors/pptemplate.js';

const exec = promisify(execFile);
const DIRECT = ['pptx', 'ppsx', 'potx', 'pptm'];
const busy = new Map(); // key -> promise (two viewers of the same deck share one render)

// scope: a project id or 'global'; ref: '<kind>/<name>' inside a project, '<name>' (or 'global/<name>') in Global
export function resolveDeck(scope, ref) {
  const base = scopeDir(scope); const parts = String(ref || '').replace(/^\/+/, '').split('/');
  const file = scope === 'global' ? safeJoin(base, ...(parts[0] === 'global' ? parts.slice(1) : parts)) : safeJoin(safeJoin(base, parts[0]), ...parts.slice(1)); // files may sit in folders
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!PRESENTATION_TYPES.includes(ext)) throw Object.assign(new Error(`Not a presentation (${PRESENTATION_TYPES.map((t) => '.' + t).join(', ')})`), { status: 400 });
  if (!fs.existsSync(file)) throw Object.assign(new Error('File not found'), { status: 404 });
  return { file, ext, base };
}

export async function viewDeck(scope, ref, { dpi = 96 } = {}) {
  const { file, ext, base } = resolveDeck(scope, ref); const st = fs.statSync(file);
  const id = crypto.createHash('sha1').update(file).digest('hex').slice(0, 12); const key = `${id}-${Math.round(st.mtimeMs)}-${st.size}`;
  const root = path.join(base, 'cache', 'presentations'); const out = path.join(root, key); const info = path.join(out, 'info.json');
  const urlBase = `/media/${scope === 'global' ? 'global' : scope}/cache/presentations/${key}`;
  if (fs.existsSync(info)) return { ...JSON.parse(fs.readFileSync(info, 'utf8')), base: urlBase, cached: true };
  if (busy.has(key)) return busy.get(key);
  const job = (async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-deckview-'));
    try {
      const stem = path.basename(file).replace(/\.[^.]+$/, '');
      let deck = [];
      try { // titles, notes, hidden slides (needs a .pptx; other formats are converted, and a failure only loses the titles)
        let pptx = file;
        if (!DIRECT.includes(ext)) { await exec('soffice', [`-env:UserInstallation=file://${path.join(tmp, 'lo-profile')}`, '--headless', '--convert-to', 'pptx', '--outdir', path.join(tmp, 'x'), file], { timeout: 240000 }); pptx = path.join(tmp, 'x', `${stem}.pptx`); }
        deck = readDeck(pptx);
      } catch { deck = []; }
      const pdf = await slidesToPdf(file, stem, tmp, () => {}, undefined);
      await exec('pdftoppm', ['-png', '-r', String(dpi), pdf, path.join(tmp, 'p')], { timeout: 240000 }).catch((e) => { throw new Error(e.code === 'ENOENT' ? 'pdftoppm (poppler-utils) is not installed.' : `pdftoppm failed: ${e.message}`); });
      const pngs = fs.readdirSync(tmp).filter((f) => /^p-\d+\.png$/.test(f)).sort((a, b) => parseInt(a.slice(2), 10) - parseInt(b.slice(2), 10));
      const visible = deck.filter((s) => !s.hidden);
      const list = pngs.length === visible.length ? visible : pngs.length === deck.length ? deck : pngs.map((_, i) => ({ index: i + 1 })); // LibreOffice leaves hidden slides out
      if (fs.existsSync(root)) for (const d of fs.readdirSync(root)) if (d.startsWith(`${id}-`) && d !== key) fs.rmSync(path.join(root, d), { recursive: true, force: true }); // older versions of this file
      fs.mkdirSync(out, { recursive: true });
      const slides = list.map((s, i) => { const img = `slide-${i + 1}.png`; fs.copyFileSync(path.join(tmp, pngs[i]), path.join(out, img)); return { index: s.index, title: s.title || '', notes: s.notes || '', hidden: !!s.hidden, image: img }; });
      const hidden = deck.filter((s) => s.hidden && !slides.some((x) => x.index === s.index)).map((s) => ({ index: s.index, title: s.title || '' }));
      const res = { name: path.basename(file), total: deck.length || slides.length, slides, hidden };
      fs.writeFileSync(info, JSON.stringify(res));
      return { ...res, base: urlBase, cached: false };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); busy.delete(key); }
  })();
  busy.set(key, job); return job;
}
