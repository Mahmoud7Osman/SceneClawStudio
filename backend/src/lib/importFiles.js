// Import files from ANOTHER project into this one (Files → Import from project). Each file keeps its category and its folder path
// ("assets/logos/acme.svg" -> this project's assets/logos/acme.svg). A file that already exists here is kept: identical content is
// skipped, different content is imported as "name (2).ext". withTranscripts: a media file brings the transcripts paired with it.
import fs from 'node:fs';
import path from 'node:path';
import { getProject, kindDir, relPath, transcriptsOf } from './storage.js';
import { safeJoin, ensureDir } from './fsx.js';

export const IMPORT_KINDS = ['videos', 'transcripts', 'examples', 'skills', 'assets'];
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const same = (a, b) => { const x = fs.statSync(a), y = fs.statSync(b); return x.size === y.size && fs.readFileSync(a).equals(fs.readFileSync(b)); };

export function importFiles(toId, fromId, files, { withTranscripts = true } = {}) {
  if (!fromId || fromId === toId) throw bad('Pick another project to import from.');
  getProject(toId); getProject(fromId); // both must exist
  if (!Array.isArray(files) || !files.length) throw bad('Pick at least one file.');
  const want = new Map();
  const add = (kind, name) => { if (!IMPORT_KINDS.includes(kind)) throw bad(`Cannot import from ${kind}.`); const rel = relPath(name); if (rel) want.set(`${kind}/${rel}`, { kind, name: rel }); };
  for (const f of files) add(f?.kind, f?.name);
  if (withTranscripts) for (const f of [...want.values()]) if (f.kind === 'videos') for (const t of transcriptsOf(fromId, f.name)) add('transcripts', t);
  // transcripts travel with their media file: when "talk.mp4" has to become "talk (2).mp4", its "talk.srt" becomes "talk (2).srt"
  const pairs = new Map(); // videos/<rel> -> [transcript rel]
  for (const f of want.values()) if (f.kind === 'videos') { const ts = transcriptsOf(fromId, f.name).filter((t) => want.has(`transcripts/${t}`)); pairs.set(f.name, ts); ts.forEach((t) => { want.get(`transcripts/${t}`).follows = f.name; }); }
  const split = (name) => { const dir = path.posix.dirname(name) === '.' ? '' : `${path.posix.dirname(name)}/`; const ext = path.posix.extname(name); return { dir, ext, stem: path.posix.basename(name, ext) }; };
  const moved = new Map(); // video rel -> { from: old path without extension, to: new one }
  const imported = [], skipped = [], renamed = [], missing = [];
  const order = [...want.values()].sort((a, b) => (a.kind === 'videos' ? 0 : 1) - (b.kind === 'videos' ? 0 : 1)); // media first, so their transcripts can follow
  for (const { kind, name, follows } of order) {
    const src = safeJoin(kindDir(fromId, kind), name);
    if (!fs.existsSync(src) || !fs.statSync(src).isFile()) { missing.push(`${kind}/${name}`); continue; }
    let rel = name; let dst = safeJoin(kindDir(toId, kind), rel);
    const m = follows && moved.get(follows);
    if (m && name.startsWith(m.from)) { rel = m.to + name.slice(m.from.length); dst = safeJoin(kindDir(toId, kind), rel); if (rel !== name) renamed.push({ from: `${kind}/${name}`, to: `${kind}/${rel}` }); }
    if (fs.existsSync(dst) && same(src, dst)) { skipped.push(`${kind}/${name}`); continue; }
    // a taken name: the first number that is free. For a media file, free for it AND for each of its transcripts (a different
    // "talk.srt" already here would otherwise pair with the imported "talk.mp4")
    const { dir, ext, stem } = split(rel); const base = rel; const from = name.slice(0, name.length - ext.length);
    const tFree = (to) => (pairs.get(name) || []).every((t) => { const d = safeJoin(kindDir(toId, 'transcripts'), to + t.slice(from.length)); return !fs.existsSync(d) || same(safeJoin(kindDir(fromId, 'transcripts'), t), d); });
    const free = (r) => !fs.existsSync(safeJoin(kindDir(toId, kind), r)) && (kind !== 'videos' || tFree(r.slice(0, r.length - ext.length)));
    if (!free(rel)) {
      for (let i = 2; !free(rel); i++) rel = `${dir}${stem} (${i})${ext}`;
      dst = safeJoin(kindDir(toId, kind), rel);
      if (kind === 'videos') moved.set(name, { from, to: rel.slice(0, rel.length - ext.length) });
      const prev = renamed.findIndex((x) => x.to === `${kind}/${base}`); if (prev >= 0) renamed.splice(prev, 1);
      renamed.push({ from: `${kind}/${name}`, to: `${kind}/${rel}` });
    }
    ensureDir(path.dirname(dst)); fs.copyFileSync(src, dst); imported.push(`${kind}/${rel}`);
  }
  return { imported, skipped, renamed, missing };
}
