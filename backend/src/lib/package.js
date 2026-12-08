// Share a project or a whole group as one ZIP, and bring such a ZIP into this SceneClaw.
//   sceneclaw-package.json          { format, version, kind: 'project' | 'group', name, projects: [{ id, name }] }
//   projects/<id>/...               the project folder (project.json, videos, transcripts, assets, examples, skills, outputs, src, .history)
//   global/...                      the Global files the projects point at ("global/logo.png"), so the references keep working
// Left out (like "Duplicate"): run logs, rendered videos, node previews, node_modules and the public/ symlinks. Tokens (webhook / MCP) live outside
// the project folder, so they never travel: the importer gets fresh ones.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { ensureDir, readJson, writeJson, safeJoin, slug } from './fsx.js';
import { projectDir, getProject, listProjects, uniqueId } from './storage.js';
import { readGroups, writeGroups } from './groups.js';
import { scaffoldRemotion } from './remotion-scaffold.js';
import { writeZip, extractZip, safeEntry } from './zipio.js';

export const FORMAT = 'sceneclaw-package';
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const TMP = () => path.join(os.tmpdir(), 'sceneclaw-packages');
const downloads = new Map(); // token -> { file, filename, dir }

// Same exclusions as duplicateProject (paths relative to the project folder, "/" separated).
const skip = (rel) => {
  const top = rel.split('/')[0];
  return ['.runs', 'node_modules', 'public'].includes(top) || /^outputs\/(\.?(render|master)-.*\.(mp4|webm|gif|mp3|m4a)|previews)/.test(rel) || /\.(part|tmp)$/.test(rel) || /\.before-attachment-nodes$/.test(rel);
};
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

// scope: { project: id } or { group: id }
export function describe(scope) {
  let ids; let name; let kind;
  if (scope.group) { const g = readGroups().groups.find((x) => x.id === scope.group); if (!g) throw bad('Unknown group', 404); ids = g.projects; name = g.name; kind = 'group'; if (!ids.length) throw bad('This group has no projects to share.'); }
  else { const p = getProject(scope.project); ids = [p.id]; name = p.name; kind = 'project'; }
  const projects = ids.map((id) => ({ id, name: getProject(id).name }));
  const entries = []; const seen = new Set();
  for (const p of projects) { entries.push(...projectFiles(p.id)); for (const g of globalRefs(getProject(p.id))) if (!seen.has(g.name)) { seen.add(g.name); entries.push(g); } }
  return { kind, name, projects, entries, bytes: entries.reduce((a, e) => a + e.size, 0), globals: entries.filter((e) => e.name.startsWith('global/')).length };
}

export async function buildExport(scope) {
  const d = describe(scope);
  const dir = path.join(TMP(), crypto.randomBytes(6).toString('hex')); ensureDir(dir);
  try {
    const manifest = path.join(dir, `${FORMAT}.json`);
    fs.writeFileSync(manifest, JSON.stringify({ format: FORMAT, version: 1, kind: d.kind, name: d.name, createdAt: new Date().toISOString(), projects: d.projects }, null, 2));
    const filename = `${slug(d.name).slice(0, 50) || 'sceneclaw'}-${d.kind}.zip`; const file = path.join(dir, filename);
    await writeZip(file, [{ name: `${FORMAT}.json`, file: manifest, size: fs.statSync(manifest).size }, ...d.entries]);
    const token = crypto.randomBytes(12).toString('hex'); downloads.set(token, { file, filename, dir });
    setTimeout(() => { downloads.delete(token); fs.rmSync(dir, { recursive: true, force: true }); }, 30 * 60 * 1000).unref();
    return { token, filename, kind: d.kind, name: d.name, projects: d.projects.length, files: d.entries.length, globals: d.globals, size: fs.statSync(file).size };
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
    if (!idMap.size) throw bad('This ZIP contains no projects.');
    // Global files: added when missing, never overwritten (the importer's own Global files win)
    const addedGlobal = []; const keptGlobal = [];
    const gdir = path.join(work, 'global');
    const go = (abs, rel) => { if (!fs.existsSync(abs)) return; for (const d of fs.readdirSync(abs, { withFileTypes: true })) { const r = rel ? `${rel}/${d.name}` : d.name; if (d.isDirectory()) go(path.join(abs, d.name), r); else if (d.isFile()) { let to; try { to = safeJoin(config.globalDir, r); } catch { continue; } if (['clips', 'presets'].includes(r.split('/')[0])) continue; if (fs.existsSync(to)) keptGlobal.push(r); else { ensureDir(path.dirname(to)); fs.renameSync(path.join(abs, d.name), to); addedGlobal.push(r); } } } };
    go(gdir, '');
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
    return { kind: man.kind, projects: [...idMap.values()], group: group && { id: group.id, name: group.name }, addedGlobal, keptGlobal };
  } catch (e) { for (const id of made) fs.rmSync(path.join(config.home, id), { recursive: true, force: true }); throw e; } // all or nothing
  finally { fs.rmSync(work, { recursive: true, force: true }); try { fs.rmdirSync(path.join(config.home, '.imports')); } catch { /* not empty / gone */ } }
}
