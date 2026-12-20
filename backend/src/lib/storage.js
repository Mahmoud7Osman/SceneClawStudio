// Everything on disk lives under ~/sceneclaw-studio. This is the only module that knows the layout.
//   global/                     favourite assets shared by every project
//   agents/                     optional user-defined agent JSON files
//   <project>/project.json      graph (nodes + edges) + settings
//   <project>/{videos,transcripts,assets,examples,outputs}/
//   <project>/{package.json,src/,public/}   standalone Remotion project
import { managedEntries } from './skill-sources.js';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { ensureDir, readJson, writeJson, safeJoin, slug } from './fsx.js';
import { scaffoldRemotion, ensureProjectScaffold } from './remotion-scaffold.js';
import { migrateGraph } from './graph.js';

export const ASSET_KINDS = ['videos', 'transcripts', 'assets', 'examples', 'skills', 'outputs'];

export function bootstrap() {
  ensureDir(config.home);
  ensureDir(config.globalDir);
  ensureDir(config.userAgentsDir);
}

export const projectDir = (id) => safeJoin(config.home, slug(id));
const RESERVED = new Set(['global', 'agents']);

export function listProjects() {
  return fs.readdirSync(config.home, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !RESERVED.has(d.name) && fs.existsSync(path.join(config.home, d.name, 'project.json')))
    .map((d) => {
      const p = readJson(path.join(config.home, d.name, 'project.json'), {});
      return { id: d.name, name: p.name || d.name, updatedAt: p.updatedAt, remoteJob: !!p.remoteJob };
    }).filter((p) => !p.remoteJob).map(({ remoteJob, ...p }) => p);
}

export function createProject(name) {
  const id = uniqueId(name); // never refused for a taken or reserved slug: the next free one is used
  const dir = projectDir(id);
  ensureDir(dir);
  ASSET_KINDS.forEach((k) => ensureDir(path.join(dir, k)));
  // every timeline begins with Start and ends with Finish
  const nodes = [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: { title: 'Start' } },
    { id: 'finish', type: 'finish', position: { x: 600, y: 0 }, data: { title: 'Finish' } },
  ];
  const edges = [{ id: 'e-start-finish', source: 'start', target: 'finish', animated: true }];
  const project = { version: 1, id, name, nodes, edges, settings: {}, updatedAt: new Date().toISOString() };
  writeJson(path.join(dir, 'project.json'), project);
  scaffoldRemotion(dir, id);
  return project;
}

export function getProject(id) {
  const file = path.join(projectDir(id), 'project.json');
  const raw = readJson(file);
  if (!raw) throw Object.assign(new Error('Not found'), { status: 404 });
  ensureProjectScaffold(projectDir(id), raw.id || id); // a hand-copied project folder gets its node_modules link
  // old projects kept prompt/examples/assets/sfx on the node and music in settings: convert them to attachment nodes
  const { project, changed } = migrateGraph(raw);
  if (changed) {
    const bak = `${file}.before-attachment-nodes`; // one-time safety copy of the pre-migration graph
    if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);
    writeJson(file, { ...project, updatedAt: new Date().toISOString() });
  }
  return project;
}

export function saveProject(id, data) {
  const cur = getProject(id);
  // Unknown fields are preserved on purpose: new features can add data without touching this module.
  const next = { ...cur, ...data, id: cur.id, updatedAt: new Date().toISOString() };
  writeJson(path.join(projectDir(id), 'project.json'), next);
  return next;
}

// scope: project id or "global"
export const scopeDir = (scope) => (scope === 'global' ? config.globalDir : projectDir(scope));

// ---- folders ---------------------------------------------------------------------------------------------
// Every Files category (and global/) may hold nested folders. A file is named by its path RELATIVE to its category,
// with "/" between folders ("logos/dark/acme.png"); a reference is "<category>/<that path>" ("assets/logos/dark/acme.png").
// Hidden: dot-entries, unfinished uploads (.part), and in global/ the saved clips folder and the entry files of hidden skill packs.
const GLOBAL_RESERVED = new Set(['clips', 'presets']);
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
export const kindDir = (scope, kind) => (scope === 'global' ? config.globalDir : safeJoin(projectDir(scope), kind));
// A user-typed folder or file name: no slashes, control chars or characters Windows refuses; no leading dots.
export function cleanSegment(typed, what = 'name') {
  const s = String(typed || '').normalize('NFC').replace(/[\\/\u0000-\u001f<>:"|?*]/g, '-').trim().replace(/^\.+/, '').replace(/\s+/g, ' ').replace(/[. ]+$/, '');
  if (!s) throw bad(`Type a ${what}.`); if (s.length > 120) throw bad(`That ${what} is too long (max 120 characters).`);
  return s;
}
// A relative path inside a category: "a/b/c.png". Refuses "..", absolute paths and empty segments. '' = the category itself.
export function relPath(v) {
  const parts = String(v ?? '').replace(/\\/g, '/').split('/').filter((x) => x !== '' && x !== '.');
  if (parts.some((x) => x === '..' || /[\u0000-\u001f]/.test(x))) throw bad('Invalid path');
  return parts.join('/');
}
const hiddenTop = (scope) => (scope === 'global' ? new Set([...GLOBAL_RESERVED, ...managedEntries()]) : new Set());
function walk(scope, kind, onFile, onDir) {
  const base = kindDir(scope, kind); if (!fs.existsSync(base)) return;
  const hide = hiddenTop(scope);
  const go = (abs, rel) => {
    for (const d of fs.readdirSync(abs, { withFileTypes: true })) {
      if (d.name.startsWith('.') || d.name.endsWith('.part') || (!rel && hide.has(d.name))) continue;
      const r = rel ? `${rel}/${d.name}` : d.name; const a = path.join(abs, d.name);
      if (d.isDirectory()) { onDir?.(r, a); go(a, r); } else if (d.isFile()) onFile?.(r, a);
    }
  };
  go(base, '');
}
// Every file of a category, in all its folders. name = path relative to the category.
export function listFiles(scope, kind) {
  const out = [];
  walk(scope, kind, (r, a) => { const st = fs.statSync(a); out.push({ name: r, size: st.size, mtime: st.mtimeMs, path: scope === 'global' ? `global/${r}` : `${scope}/${kind}/${r}` }); });
  return out;
}
// Every folder of a category (also empty ones), as relative paths.
export function listFolders(scope, kind) {
  const out = []; walk(scope, kind, null, (r, a) => out.push({ path: r, mtime: fs.statSync(a).mtimeMs })); return out;
}
export const checkTop = (scope, rel) => { if (scope === 'global' && GLOBAL_RESERVED.has(rel.split('/')[0])) throw bad(`“${rel.split('/')[0]}” is reserved in Global (saved clips live there). Pick another name.`); };
export function createFolder(scope, kind, parent, name) {
  const rel = [relPath(parent), cleanSegment(name, 'folder name')].filter(Boolean).join('/'); checkTop(scope, rel);
  const abs = safeJoin(kindDir(scope, kind), rel);
  if (fs.existsSync(abs)) throw bad(`“${rel}” already exists.`, 409);
  ensureDir(abs); return { ok: true, path: rel };
}
// Delete a folder and everything in it. Returns the files that were inside (so the editor can warn / clean references).
export function deleteFolder(scope, kind, folder) {
  const rel = relPath(folder); if (!rel) throw bad('Pick a folder.'); checkTop(scope, rel);
  const abs = safeJoin(kindDir(scope, kind), rel); if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw bad(`Folder “${rel}” does not exist.`, 404);
  const files = listFiles(scope, kind).filter((f) => f.name.startsWith(`${rel}/`)).map((f) => f.name);
  fs.rmSync(abs, { recursive: true, force: true }); return { ok: true, files };
}
// true when two paths are the same file on disk: "Logo.png" and "logo.png" on a case-insensitive disk (macOS, Windows)
export const sameFile = (a, b) => { try { const x = fs.statSync(a), y = fs.statSync(b); return x.dev === y.dev && x.ino === y.ino && x.ino !== 0; } catch { return false; } };
const moveOnDisk = (src, dst) => { ensureDir(path.dirname(dst)); try { fs.renameSync(src, dst); } catch (e) { if (e.code !== 'EXDEV') throw e; fs.cpSync(src, dst, { recursive: true }); fs.rmSync(src, { recursive: true, force: true }); } };
// Move / rename a file or a folder inside ONE category: "logo.png" -> "brand/logo.png", folder "old" -> "new", "a/b" -> "b".
// In Media, the transcripts named like a moved media file move along into the matching folder of Transcripts (so they stay paired).
// -> { moved: [{ dir, from, to }] } every FILE that changed path (dir = category), for the editor to update node references.
export function relocate(scope, kind, from, to) {
  const src = relPath(from); const dst = relPath(to).split('/').filter(Boolean).map((x) => cleanSegment(x)).join('/'); if (!src || !dst) throw bad('from and to are required');
  if (src === dst) return { moved: [] };
  if (dst.startsWith(`${src}/`)) throw bad('A folder cannot be moved into itself.');
  checkTop(scope, src); checkTop(scope, dst);
  const base = kindDir(scope, kind); const a = safeJoin(base, src), b = safeJoin(base, dst);
  if (!fs.existsSync(a)) throw bad(`${src} does not exist.`, 404);
  // a case-only rename is fine where both names are the same file (case-insensitive disk); on Linux they are two files: never overwrite one
  if (fs.existsSync(b) && !sameFile(a, b)) throw bad(`${dst} already exists. Rename one of them first.`, 409);
  const isDir = fs.statSync(a).isDirectory(); const dirKey = scope === 'global' ? 'global' : kind;
  const files = isDir ? listFiles(scope, kind).filter((f) => f.name.startsWith(`${src}/`)).map((f) => f.name) : [src];
  const moved = files.map((f) => ({ dir: dirKey, from: f, to: dst + f.slice(src.length) }));
  // transcripts that follow media files (project Media only)
  const tplan = [];
  if (scope !== 'global' && kind === 'videos') {
    const tbase = kindDir(scope, 'transcripts');
    for (const m of moved) {
      const oldStem = stemOf(m.from), newStem = stemOf(m.to);
      for (const t of transcriptsOf(scope, m.from)) { const tTo = newStem + t.slice(oldStem.length); if (t !== tTo && (!fs.existsSync(safeJoin(tbase, tTo)) || sameFile(safeJoin(tbase, t), safeJoin(tbase, tTo)))) tplan.push({ dir: 'transcripts', from: t, to: tTo }); }
    }
  }
  moveOnDisk(a, b);
  for (const t of tplan) { try { moveOnDisk(safeJoin(kindDir(scope, 'transcripts'), t.from), safeJoin(kindDir(scope, 'transcripts'), t.to)); moved.push(t); } catch { /* the media moved; a transcript that cannot follow stays put */ } }
  if (scope === 'global' && moved.length) retargetGlobal(moved);
  return { moved };
}
// A Global file is shared: when it moves, every project (and the brand kit) that points at "global/<old>" is pointed at "global/<new>".
// (The open editor applies the same change to its own copy, so its next save agrees.)
function retargetGlobal(moved) {
  const map = new Map(moved.map((m) => [`global/${m.from}`, `global/${m.to}`]));
  const walkJ = (v) => (typeof v === 'string' ? map.get(v) ?? v : Array.isArray(v) ? v.map(walkJ) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walkJ(x)])) : v);
  const fix = (file) => { try { const cur = readJson(file); if (!cur) return; const next = walkJ(cur); if (JSON.stringify(next) !== JSON.stringify(cur)) writeJson(file, next); } catch { /* skip an unreadable file */ } };
  for (const d of fs.readdirSync(config.home, { withFileTypes: true })) if (d.isDirectory()) { const f = path.join(config.home, d.name, 'project.json'); if (fs.existsSync(f)) fix(f); }
  fix(path.join(config.globalDir, 'brand.json'));
}

// ---- move between Files categories ---------------------------------------------------------------------
// Which categories may hold a file? By what it is: media (video/audio) can be Media, an Asset or Global but never a Transcript; an image is
// an Example, an Asset or Global; subtitles/word files are Transcripts or Global; a .md is a Skill or Global; everything else is an Asset or Global.
// Keep in sync with frontend/src/lib/fileGroups.js (moveTargets).
const extLower = (n) => (String(n).match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
export function moveTargets(name, from) {
  const e = extLower(name); let ok;
  if (['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus'].includes(e)) ok = ['videos', 'assets', 'global'];
  else if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'].includes(e)) ok = ['examples', 'assets', 'global'];
  else if (e === 'srt' || e === 'vtt') ok = ['transcripts', 'global'];
  else if (e === 'json') ok = ['transcripts', 'assets', 'global'];
  else if (e === 'md') ok = ['skills', 'global'];
  else ok = ['assets', 'global'];
  return ok.filter((k) => k !== from);
}
export function moveFile(projectId, from, name, to) {
  if (!ASSET_KINDS.includes(from) && from !== 'global') throw Object.assign(new Error('bad source category'), { status: 400 });
  if (to !== 'global' && (!ASSET_KINDS.includes(to) || to === 'outputs')) throw Object.assign(new Error('bad target category'), { status: 400 });
  const base = relPath(name); if (!base) throw Object.assign(new Error('name required'), { status: 400 });
  if (to === 'global' || from === 'global') checkTop('global', base);
  if (!moveTargets(base, from).includes(to)) throw Object.assign(new Error(`${base} cannot be moved to ${to}: a ${extLower(base) || 'file'} file does not belong there.`), { status: 400 });
  const dirOf = (k) => (k === 'global' ? config.globalDir : safeJoin(projectDir(projectId), k));
  const src = safeJoin(dirOf(from), base), dst = safeJoin(dirOf(to), base);
  if (!fs.existsSync(src)) throw Object.assign(new Error(`${base} does not exist in ${from}.`), { status: 404 });
  if (fs.existsSync(dst)) throw Object.assign(new Error(`${base} already exists in ${to}. Rename one of them first.`), { status: 409 });
  moveOnDisk(src, dst); // keeps the file's folders ("logos/a.png" -> "<to>/logos/a.png"); global may sit on another disk
  return { ok: true, from: { kind: from, name: base }, to: { kind: to, name: base } };
}

// ---- media rename -------------------------------------------------------------------------------------
// Transcript files that belong to a media file: <stem>.srt|vtt|json|txt and <stem>.words.srt (word-level).
const TRANSCRIPT_SUFFIX = /^\.(srt|vtt|json|txt|words\.srt)$/i;
const extOf = (f) => path.extname(f);
const stemOf = (f) => f.slice(0, f.length - extOf(path.posix.basename(f)).length);
export function transcriptsOf(projectId, mediaName) {
  // a media file in a folder ("intro/talk.mp4") pairs with transcripts in the same folder of Transcripts ("intro/talk.srt")
  const rel = relPath(mediaName); const sub = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel); const stem = stemOf(path.posix.basename(rel));
  const dir = safeJoin(path.join(projectDir(projectId), 'transcripts'), sub);
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && d.name.startsWith(`${stem}.`) && TRANSCRIPT_SUFFIX.test(d.name.slice(stem.length))).map((d) => (sub ? `${sub}/${d.name}` : d.name)) : [];
}
// Clean a user-typed name: no folders, no control chars, no leading dots; the extension of the original file is kept.
export function cleanMediaName(typed, original) {
  let s = String(typed || '').normalize('NFC').replace(/[\\/\u0000-\u001f<>:"|?*]/g, '-').trim().replace(/^\.+/, '').replace(/\s+/g, ' ');
  const ext = extOf(original);
  if (ext && s.toLowerCase().endsWith(ext.toLowerCase())) s = s.slice(0, s.length - ext.length);
  s = s.trim().replace(/[. ]+$/, '');
  if (!s) throw Object.assign(new Error('Type a name.'), { status: 400 });
  if (s.length > 120) throw Object.assign(new Error('That name is too long (max 120 characters).'), { status: 400 });
  return s + ext;
}
// Rename a media file and (optionally) its transcripts so media and transcript keep the same name apart from the extension.
// Nothing is touched unless every target is free. The caller updates the nodes that reference the old names.
export function renameMedia(projectId, from, to, withTranscripts = true) {
  const dir = path.join(projectDir(projectId), 'videos'); const fromRel = relPath(from); const src = safeJoin(dir, fromRel);
  if (!fromRel || !fs.existsSync(src)) throw Object.assign(new Error(`${from} does not exist.`), { status: 404 });
  const sub = path.posix.dirname(fromRel) === '.' ? '' : `${path.posix.dirname(fromRel)}/`; // renaming keeps the file in its folder
  const newName = sub + cleanMediaName(to, fromRel); const plan = [{ dir: 'videos', from: fromRel, to: newName }];
  if (withTranscripts) {
    const oldStem = stemOf(fromRel), newStem = stemOf(newName);
    for (const t of transcriptsOf(projectId, fromRel)) plan.push({ dir: 'transcripts', from: t, to: newStem + t.slice(oldStem.length) });
  }
  if (plan[0].from === plan[0].to) return { renamed: [] };
  const at = (p, n) => path.join(projectDir(projectId), p.dir, n);
  const taken = plan.filter((p) => p.from !== p.to && fs.existsSync(at(p, p.to)) && !sameFile(at(p, p.from), at(p, p.to))); // a case-only rename on a case-insensitive disk is not "taken"
  if (taken.length) throw Object.assign(new Error(`Already exists: ${taken.map((p) => `${p.dir}/${p.to}`).join(', ')}`), { status: 409 });
  const done = [];
  try { for (const p of plan) { fs.renameSync(path.join(projectDir(projectId), p.dir, p.from), path.join(projectDir(projectId), p.dir, p.to)); done.push(p); } }
  catch (e) { for (const p of done.reverse()) fs.renameSync(path.join(projectDir(projectId), p.dir, p.to), path.join(projectDir(projectId), p.dir, p.from)); throw e; } // roll back
  return { renamed: plan };
}

// ---- project management -------------------------------------------------------------------------------
// A free folder name for a new project: "My Video" -> my-video, then my-video-2… when taken (by a project, or any other folder in the
// data home such as logs/ or backup/). A name with no Latin letters or digits ("درس ١") becomes "project", not "untitled"; the typed name
// is kept as the project's display name. "zz-remote-…" is the remote render server's (it sweeps those folders), so it gets a prefix.
export const uniqueId = (name) => {
  let b = slug(name).replace(/^[.]+/, ''); if (!b || (b === 'untitled' && !/untitled/i.test(String(name)))) b = 'project'; if (b.startsWith('zz-remote-')) b = `p-${b}`;
  let id = b, i = 2; while (RESERVED.has(id) || fs.existsSync(path.join(config.home, id))) id = `${b}-${i++}`; return id;
};

// opts (optional, "Workflow only"): leave = top-level folders not copied (videos, transcripts, assets, examples, outputs, .history),
// edit = (project) => project, applied to the copy's project.json (lib/package.js clears the node settings that pointed at left-out files).
export function duplicateProject(id, name, opts = {}) {
  const leave = new Set(opts.leave || []);
  const src = projectDir(id); getProject(id);
  const nid = uniqueId(name || `${id}-copy`); const dst = path.join(config.home, nid);
  // run logs, rendered videos and previews are not copied
  fs.cpSync(src, dst, { recursive: true, filter: (f) => { const r = path.relative(src, f); const top = r.split(path.sep)[0];
    // symlinks (node_modules, public/*) are recreated by scaffoldRemotion: cpSync would make them absolute → pointing at the original
    // likewise the HyperFrames asset links (hyperframes/assets, cache/hyperframes/assets -> public): ensureHfDirs recreates them relative
    if (/^(cache[\\/])?hyperframes[\\/]assets$/.test(r)) return false;
    return !(['.runs', 'node_modules', 'public', '.fired.json'].includes(top) || leave.has(top) || /^outputs[\\/](\.?(render|master)-.*\.(mp4|webm|gif|mp3|m4a)|previews)/.test(r)); } });
  for (const k of leave) if (k !== '.history') ensureDir(path.join(dst, k)); // the folders stay, empty
  const p = readJson(path.join(dst, 'project.json'));
  const q = { ...p, id: nid, name: name || `${p.name} (copy)`, updatedAt: new Date().toISOString() };
  writeJson(path.join(dst, 'project.json'), opts.edit ? opts.edit(q) : q);
  scaffoldRemotion(dst, nid);
  return getProject(nid);
}

// fs.rmSync does not follow symlinks, so node_modules (core) and public/global are never touched.
export function deleteProject(id) { getProject(id); fs.rmSync(projectDir(id), { recursive: true, force: true }); }

function du(p) {
  let st; try { st = fs.lstatSync(p); } catch { return 0; }
  if (st.isSymbolicLink()) return 0;
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((s, f) => s + du(path.join(p, f)), 0);
}
const CLEANUP = {
  renders: { label: 'Rendered videos (not yet downloaded)', files: (d) => glob(path.join(d, 'outputs'), /^\.?(render|master)-.*\.(mp4|webm|gif|mp3|m4a)$/) },
  previews: { label: 'Node previews', files: (d) => [path.join(d, 'outputs/previews')] },
  outputs: { label: 'Agent text outputs (design plans used as context by later agents)', files: (d) => glob(path.join(d, 'outputs'), /\.md$/) },
  runs: { label: 'Run logs (terminal history)', files: (d) => [path.join(d, '.runs')] },
  history: { label: 'Scene version history', files: (d) => [path.join(d, '.history')] },
};
const glob = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => re.test(f)).map((f) => path.join(dir, f)) : []);

export function projectUsage(id) {
  const d = projectDir(id); getProject(id);
  const sources = Object.fromEntries(['videos', 'transcripts', 'assets', 'examples'].map((k) => [k, du(path.join(d, k))]));
  const cleanable = Object.fromEntries(Object.entries(CLEANUP).map(([k, c]) => [k, { label: c.label, bytes: c.files(d).reduce((s, f) => s + du(f), 0) }]));
  return { total: du(d), sources, cleanable };
}
export function cleanupProject(id, targets) {
  const d = projectDir(id); getProject(id); let freed = 0;
  for (const t of targets) for (const f of CLEANUP[t]?.files(d) || []) { freed += du(f); fs.rmSync(f, { recursive: true, force: true }); }
  return { freed };
}
