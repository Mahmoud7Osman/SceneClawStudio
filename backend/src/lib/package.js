// Share a project or a whole group as one ZIP, and bring such a ZIP into this SceneClaw.
//   sceneclaw-package.json          { format, version, kind: 'project' | 'group', name, projects: [{ id, name }] }
//   projects/<id>/...               the project folder (project.json, videos, transcripts, assets, examples, skills, outputs, src, .history)
//   global/...                      the Global files the projects point at ("global/logo.png"), so the references keep working
//   clips/<clipId>/...              the SceneClaw clips the projects use (Template nodes from a clip, clip nodes: data.clipId), with their assets
// Left out (like "Duplicate"): run logs, rendered videos, node previews, node_modules and the public/ symlinks. Tokens (webhook / MCP) live outside
// the project folder, so they never travel: the importer gets fresh ones.
// Options (the Share dialog's toggle switches, all on by default): which kinds of content travel. Nodes, settings, scenes and code always do.
//   videos / transcripts / assets / examples / outputs (generated notes and frames) / history / globals (Global files) / clips (SceneClaw clips)
//   missing: 'empty' (default when something is left out) clears every node setting that points at a file that does NOT travel, so the nodes arrive
//   as empty slots and the importer is never asked for files; 'prompt' keeps the references, the importer sees which files are missing and adds them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { ensureDir, readJson, writeJson, safeJoin, slug } from './fsx.js';
import { projectDir, getProject, listProjects, uniqueId } from './storage.js';
import { readGroups, writeGroups } from './groups.js';
import { scaffoldRemotion } from './remotion-scaffold.js';
import { clipsDir } from './clips.js';
import { writeZip, extractZip, safeEntry } from './zipio.js';
import { fileRefs, stripRefs, PROSE } from './presets.js';

export const FORMAT = 'sceneclaw-package';
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const TMP = () => path.join(os.tmpdir(), 'sceneclaw-packages');
const downloads = new Map(); // token -> { file, filename, dir }

// Same exclusions as duplicateProject (paths relative to the project folder, "/" separated).
const skip = (rel) => {
  const top = rel.split('/')[0];
  return ['.runs', 'node_modules', 'public', '.fired.json'].includes(top) || /^outputs\/(\.?(render|master)-.*\.(mp4|webm|gif|mp3|m4a)|previews)/.test(rel) || /\.(part|tmp)$/.test(rel) || /\.before-attachment-nodes$/.test(rel);
};
// The content kinds the Share dialog can leave out. Each project file belongs to one (or to "core": project.json, code, skills, always shared).
export const CATS = ['videos', 'transcripts', 'assets', 'examples', 'outputs', 'history', 'globals', 'clips'];
const FILE_KIND = { videos: 'videos', transcripts: 'transcripts', assets: 'assets', examples: 'examples' }; // the kinds node settings can point at
const catOf = (name) => {
  if (name.startsWith('global/')) return 'globals';
  if (name.startsWith('clips/')) return 'clips';
  const top = name.split('/')[2]; // projects/<id>/<top>/...
  return top === '.history' ? 'history' : CATS.includes(top) ? top : 'core';
};
const off = (v) => v === false || v === 0 || v === '0' || v === 'false' || v === 'off';
// -> { videos: bool, …, missing: 'empty' | 'prompt' } from a body / query object (anything not switched off stays on)
export function parseOptions(o = {}) {
  const out = {}; for (const c of CATS) out[c] = !off(o[c]);
  const left = CATS.some((c) => !out[c]); out.missing = o.missing === 'prompt' ? 'prompt' : o.missing === 'empty' ? 'empty' : left ? 'empty' : 'prompt';
  return out;
}
function projectFiles(id) {
  const base = projectDir(id); const out = [];
  const go = (abs, rel) => {
    for (const d of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name; if (skip(r)) continue;
      const a = path.join(abs, d.name);
      if (d.isDirectory()) go(a, r); else if (d.isFile()) out.push({ name: `projects/${id}/${r}`, file: a, size: fs.statSync(a).size }); // symlinks are neither: skipped
    }
  };
  go(base, ''); return out;
}
// Every string in project.json that names an existing Global file ("global/brand/logo.png").
function globalRefs(project) {
  const found = new Set();
  const walk = (v) => { if (typeof v === 'string') { if (v.startsWith('global/')) found.add(v.slice(7)); } else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(project);
  const out = [];
  for (const rel of found) {
    const parts = rel.split('/'); if (parts.some((x) => !x || x === '.' || x === '..') || ['clips', 'presets'].includes(parts[0])) continue;
    let file; try { file = safeJoin(config.globalDir, rel); } catch { continue; }
    if (fs.existsSync(file) && fs.statSync(file).isFile()) out.push({ name: `global/${rel}`, file, size: fs.statSync(file).size });
  }
  return out;
}

// Every SceneClaw clip a node of the project uses (data.clipId: a Template node made from a clip, or a clip node), its whole folder.
function clipRefs(project) {
  const out = [];
  for (const id of new Set(project.nodes.map((n) => n.data?.clipId).filter((x) => typeof x === 'string' && x))) {
    const b = path.basename(id); if (!b || b === '.' || b === '..' || b !== id) continue;
    const dir = path.join(clipsDir(), b); if (!fs.existsSync(path.join(dir, 'clip.json'))) continue;
    const go = (abs, rel) => { for (const d of fs.readdirSync(abs, { withFileTypes: true })) { const r = `${rel}/${d.name}`; const a = path.join(abs, d.name); if (d.isDirectory()) go(a, r); else if (d.isFile()) out.push({ name: `clips/${b}${r}`, file: a, size: fs.statSync(a).size }); } };
    go(dir, '');
  }
  return out;
}

// "empty" mode: project.json with every node setting that points at a file which does not travel cleared (the node becomes an empty slot).
// Only settings are touched: prose fields (prompts, notes), scene code and the graph itself stay as they are.
function globalStrings(data) { const out = new Set(); const walk = (v) => { if (typeof v === 'string') { if (v.startsWith('global/') && !v.startsWith('global/clips/') && !v.startsWith('global/presets/')) out.add(v); } else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => { if (!PROSE.has(k)) walk(x); }); }; walk(data); return out; }
export function emptyRefs(project, opts) {
  const dropKinds = new Set(Object.entries(FILE_KIND).filter(([c]) => !opts[c]).map(([, k]) => k));
  let cleared = 0;
  const nodes = project.nodes.map((n) => {
    if (!n.data || typeof n.data !== 'object') return n;
    const gone = new Set();
    for (const r of fileRefs(n.type, n.data)) if (dropKinds.has(r.kind)) gone.add(`${r.kind}/${r.name}`);
    if (!opts.globals && !n.data.clipId) for (const g of globalStrings(n.data)) gone.add(g);
    if (!gone.size) return n;
    const data = stripRefs(n.type, n.data, gone); cleared += gone.size;
    return { ...n, data };
  });
  return { project: { ...project, nodes }, cleared };
}

// Options of "Duplicate" (same switches as the ZIP's, for what is copied inside the project). Globals and clips stay shared on this computer, so
// nodes keep pointing at them. Anything switched off is not copied, and the node settings that pointed at it are cleared (empty slots).
export const DUP_CATS = ['videos', 'transcripts', 'assets', 'examples', 'outputs', 'history'];
export function duplicateOptions(body = {}) {
  const o = parseOptions({ ...body, globals: true, clips: true, missing: 'empty' });
  const left = DUP_CATS.filter((c) => !o[c]);
  if (!left.length) return {};
  return { leave: left.map((c) => (c === 'history' ? '.history' : c)), edit: (p) => emptyRefs(p, o).project };
}

// scope: { project: id } or { group: id }; opts: parseOptions(...)
export function describe(scope, rawOpts = {}) {
  const opts = parseOptions(rawOpts);
  let ids; let name; let kind;
  if (scope.group) { const g = readGroups().groups.find((x) => x.id === scope.group); if (!g) throw bad('Unknown group', 404); ids = g.projects; name = g.name; kind = 'group'; if (!ids.length) throw bad('This group has no projects to share.'); }
  else { const p = getProject(scope.project); ids = [p.id]; name = p.name; kind = 'project'; }
  const projects = ids.map((id) => ({ id, name: getProject(id).name }));
  const all = []; const seen = new Set();
  for (const p of projects) { all.push(...projectFiles(p.id)); for (const g of [...globalRefs(getProject(p.id)), ...clipRefs(getProject(p.id))]) if (!seen.has(g.name)) { seen.add(g.name); all.push(g); } }
  for (const e of all) e.cat = catOf(e.name);
  const cats = Object.fromEntries(CATS.map((c) => { const l = all.filter((e) => e.cat === c); return [c, { files: l.length, bytes: l.reduce((a, e) => a + e.size, 0) }]; }));
  const entries = all.filter((e) => e.cat === 'core' || opts[e.cat]);
  const left = all.filter((e) => !entries.includes(e));
  return { kind, name, projects, entries, left, cats, opts, bytes: entries.reduce((a, e) => a + e.size, 0), fullBytes: all.reduce((a, e) => a + e.size, 0), globals: entries.filter((e) => e.name.startsWith('global/')).length, clips: new Set(entries.filter((e) => e.name.startsWith('clips/')).map((e) => e.name.split('/')[1])).size };
}

export async function buildExport(scope, rawOpts = {}) {
  const d = describe(scope, rawOpts);
  const dir = path.join(TMP(), crypto.randomBytes(6).toString('hex')); ensureDir(dir);
  try {
    const entries = [...d.entries]; let cleared = 0;
    if (d.opts.missing === 'empty' && CATS.some((c) => !d.opts[c])) { // swap each project.json for a copy whose file references are cleared
      for (const p of d.projects) {
        const i = entries.findIndex((e) => e.name === `projects/${p.id}/project.json`); if (i < 0) continue;
        const r = emptyRefs(readJson(entries[i].file), d.opts); cleared += r.cleared;
        const tmp = path.join(dir, `project-${p.id}.json`); fs.writeFileSync(tmp, JSON.stringify(r.project, null, 2)); entries[i] = { name: entries[i].name, file: tmp, size: fs.statSync(tmp).size };
      }
    }
    const manifest = path.join(dir, `${FORMAT}.json`);
    const options = { ...d.opts, left: CATS.filter((c) => !d.opts[c]) };
    fs.writeFileSync(manifest, JSON.stringify({ format: FORMAT, version: 1, kind: d.kind, name: d.name, createdAt: new Date().toISOString(), projects: d.projects, options }, null, 2));
    const filename = `${slug(d.name).slice(0, 50) || 'sceneclaw'}-${d.kind}${options.left.length ? '-lite' : ''}.zip`; const file = path.join(dir, filename);
    await writeZip(file, [{ name: `${FORMAT}.json`, file: manifest, size: fs.statSync(manifest).size }, ...entries]);
    const token = crypto.randomBytes(12).toString('hex'); downloads.set(token, { file, filename, dir });
    setTimeout(() => { downloads.delete(token); fs.rmSync(dir, { recursive: true, force: true }); }, 30 * 60 * 1000).unref();
    return { token, filename, kind: d.kind, name: d.name, projects: d.projects.length, files: entries.length, globals: d.globals, clips: d.clips, cleared, left: options.left, size: fs.statSync(file).size };
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}
export const takeDownload = (token) => downloads.get(token);
export const releaseDownload = (token) => { const d = downloads.get(token); if (d) { downloads.delete(token); setTimeout(() => fs.rmSync(d.dir, { recursive: true, force: true }), 5000).unref(); } };
export const newUploadTmp = () => { ensureDir(TMP()); return path.join(TMP(), `up-${crypto.randomBytes(6).toString('hex')}`); };

// ---- import ------------------------------------------------------------------------------------------------------------------------------
// Extract inside the data home (same disk: projects are moved with a rename, however large) into a hidden folder that listProjects ignores.
export async function importPackage(zip, { intoGroup } = {}) {
  const head = Buffer.alloc(2); const fd = fs.openSync(zip, 'r'); try { fs.readSync(fd, head, 0, 2, 0); } finally { fs.closeSync(fd); }
  if (head.toString() !== 'PK') throw bad('This is not a ZIP file.');
  const work = path.join(config.home, '.imports', crypto.randomBytes(6).toString('hex')); ensureDir(work);
  const made = [];
  try {
    try { await extractZip(zip, work); } catch (e) { throw bad(`Could not read the ZIP: ${e.message}`); }
    const man = readJson(path.join(work, `${FORMAT}.json`));
    if (man?.format !== FORMAT || !Array.isArray(man.projects)) throw bad('This ZIP is not a SceneClaw project or group package.');
    if (man.version > 1) throw bad('This package was made by a newer SceneClaw. Update SceneClaw to import it.');
    const idMap = new Map(); // old id -> new id
    for (const p of man.projects) {
      const old = safeEntry(`projects/${p?.id}`)?.slice(9); if (!old || old.includes('/')) continue;
      const src = path.join(work, 'projects', old); const pj = readJson(path.join(src, 'project.json'));
      if (!pj || !Array.isArray(pj.nodes)) throw bad(`The project “${p?.name || old}” in this ZIP has no valid project.json.`);
      const name = String(pj.name || p.name || old); const id = uniqueId(name); const dst = path.join(config.home, id);
      fs.renameSync(src, dst); made.push(id);
      writeJson(path.join(dst, 'project.json'), { ...pj, id, name, updatedAt: new Date().toISOString() });
      for (const k of ['videos', 'transcripts', 'assets', 'examples', 'skills', 'outputs']) ensureDir(path.join(dst, k));
      scaffoldRemotion(dst, id); getProject(id); // regenerate the Remotion scaffold, run the graph migration
      idMap.set(old, { id, name });
    }
    const missingFiles = []; // references (in "prompt" packages) to files that did not travel: the importer adds them in Files and picks them again
    for (const { id, name } of idMap.values()) for (const n of getProject(id).nodes) for (const r of fileRefs(n.type, n.data || {})) { if (!fs.existsSync(path.join(config.home, id, r.kind, r.name))) missingFiles.push({ project: name, node: String(n.data?.title || n.type), kind: r.kind, name: r.name }); }
    if (!idMap.size) throw bad('This ZIP contains no projects.');
    // Global files: added when missing, never overwritten (the importer's own Global files win)
    const addedGlobal = []; const keptGlobal = [];
    const gdir = path.join(work, 'global');
    const go = (abs, rel) => { if (!fs.existsSync(abs)) return; for (const d of fs.readdirSync(abs, { withFileTypes: true })) { const r = rel ? `${rel}/${d.name}` : d.name; if (d.isDirectory()) go(path.join(abs, d.name), r); else if (d.isFile()) { let to; try { to = safeJoin(config.globalDir, r); } catch { continue; } if (['clips', 'presets'].includes(r.split('/')[0])) continue; if (fs.existsSync(to)) keptGlobal.push(r); else { ensureDir(path.dirname(to)); fs.renameSync(path.join(abs, d.name), to); addedGlobal.push(r); } } } };
    go(gdir, '');
    const clips = importClips(work, [...idMap.values()].map((x) => x.id));
    // a group package becomes a group (a free name); a single project joins the group the caller names (if any)
    let group = null;
    if (man.kind === 'group') {
      const cur = readGroups(); const names = new Set(cur.groups.map((g) => g.name.toLowerCase())); let gname = String(man.name || 'Imported group').trim() || 'Imported group'; let n = 2; const base = gname;
      while (names.has(gname.toLowerCase())) gname = `${base} (${n++})`;
      const out = writeGroups({ groups: [...cur.groups, { name: gname, projects: [...idMap.values()].map((x) => x.id) }] });
      group = out.groups.find((g) => !cur.groups.some((c) => c.id === g.id)) || null;
    } else if (intoGroup) {
      const cur = readGroups(); const g = cur.groups.find((x) => x.id === intoGroup);
      if (g) { writeGroups({ groups: cur.groups.map((x) => (x.id === g.id ? { ...x, projects: [...x.projects, ...[...idMap.values()].map((v) => v.id)] } : x)) }); group = { id: g.id, name: g.name }; }
    }
    return { kind: man.kind, projects: [...idMap.values()], group: group && { id: group.id, name: group.name }, addedGlobal, keptGlobal, addedClips: clips.added, keptClips: clips.kept, left: Array.isArray(man.options?.left) ? man.options.left : [], missingFiles };
  } catch (e) { for (const id of made) fs.rmSync(path.join(config.home, id), { recursive: true, force: true }); throw e; } // all or nothing
  finally { fs.rmSync(work, { recursive: true, force: true }); try { fs.rmdirSync(path.join(config.home, '.imports')); } catch { /* not empty / gone */ } }
}

// The package's SceneClaw clips go into Global's clips/. A clip already here with the SAME scene is reused; a different clip that happens
// to have the same id is imported under a new id, and the imported projects (clipId, scene paths global/clips/<id>/) point at the new one.
function importClips(work, projectIds) {
  const added = []; const kept = []; const src = path.join(work, 'clips');
  if (!fs.existsSync(src)) return { added, kept };
  const renames = new Map();
  for (const d of fs.readdirSync(src, { withFileTypes: true })) {
    const old = d.name; if (!d.isDirectory() || old === '.' || old === '..') continue;
    const from = path.join(src, old); const meta = readJson(path.join(from, 'clip.json')); if (!meta) continue;
    const sceneName = meta.engine === 'hyperframes' ? 'scene.html' : 'scene.tsx'; // a Hyperframe clip keeps its composition
    const scene = (dir) => { try { return fs.readFileSync(path.join(dir, sceneName), 'utf8'); } catch { return null; } };
    const here = path.join(clipsDir(), old);
    if (fs.existsSync(path.join(here, 'clip.json')) && scene(here) === scene(from)) { kept.push(meta.name || old); continue; } // the same clip: reuse it
    let id = old;
    if (fs.existsSync(here)) { const base = old.replace(/-[0-9a-f]{4}$/, ''); do id = `${base}-${crypto.randomBytes(2).toString('hex')}`; while (fs.existsSync(path.join(clipsDir(), id))); renames.set(old, id); }
    const to = path.join(clipsDir(), id); ensureDir(clipsDir()); fs.renameSync(from, to);
    if (id !== old) {
      const sc = scene(to); if (sc != null) fs.writeFileSync(path.join(to, sceneName), sc.split(`global/clips/${old}/`).join(`global/clips/${id}/`));
      writeJson(path.join(to, 'clip.json'), { ...meta, id });
    }
    added.push(meta.name || id);
  }
  if (renames.size) for (const pid of projectIds) { // point the imported projects at the renamed clips
    const dir = path.join(config.home, pid); const fix = (txt) => { for (const [o, n] of renames) txt = txt.split(`global/clips/${o}/`).join(`global/clips/${n}/`); return txt; };
    const pj = readJson(path.join(dir, 'project.json'));
    if (pj) writeJson(path.join(dir, 'project.json'), JSON.parse(fix(JSON.stringify({ ...pj, nodes: pj.nodes.map((n) => (renames.has(n.data?.clipId) ? { ...n, data: { ...n.data, clipId: renames.get(n.data.clipId) } } : n)) }))));
    for (const sub of ['src/scenes', 'manim', 'hyperframes']) { const sd = path.join(dir, sub); if (fs.existsSync(sd)) for (const f of fs.readdirSync(sd)) { const a = path.join(sd, f); if (fs.statSync(a).isFile()) { const t = fs.readFileSync(a, 'utf8'); const u = fix(t); if (u !== t) fs.writeFileSync(a, u); } } }
  }
  return { added, kept };
}
