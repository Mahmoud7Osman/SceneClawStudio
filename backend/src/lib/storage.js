// Everything on disk lives under ~/sceneflow-studio. This is the only module that knows the layout.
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
import { scaffoldRemotion } from './remotion-scaffold.js';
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
      return { id: d.name, name: p.name || d.name, updatedAt: p.updatedAt };
    });
}

export function createProject(name) {
  const id = slug(name);
  if (RESERVED.has(id)) throw Object.assign(new Error('Reserved name'), { status: 400 });
  const dir = projectDir(id);
  if (fs.existsSync(dir)) throw Object.assign(new Error('Project exists'), { status: 409 });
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

export function listFiles(scope, kind) {
  const base = scope === 'global' ? config.globalDir : safeJoin(projectDir(scope), kind);
  if (!fs.existsSync(base)) return [];
  const hidden = scope === 'global' ? managedEntries() : new Set();
  return fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isFile() && !hidden.has(d.name)).map((d) => {
    const st = fs.statSync(path.join(base, d.name));
    return { name: d.name, size: st.size, mtime: st.mtimeMs, path: scope === 'global' ? `global/${d.name}` : `${scope}/${kind}/${d.name}` };
  });
}

// ---- media rename -------------------------------------------------------------------------------------
// Transcript files that belong to a media file: <stem>.srt|vtt|json|txt and <stem>.words.json (word-level).
const TRANSCRIPT_SUFFIX = /^\.(srt|vtt|json|txt|words\.json)$/i;
const extOf = (f) => path.extname(f);
const stemOf = (f) => f.slice(0, f.length - extOf(f).length);
export function transcriptsOf(projectId, mediaName) {
  const dir = path.join(projectDir(projectId), 'transcripts'); const stem = stemOf(mediaName);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith(`${stem}.`) && TRANSCRIPT_SUFFIX.test(n.slice(stem.length))) : [];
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
  const dir = path.join(projectDir(projectId), 'videos'); const src = safeJoin(dir, path.basename(from));
  if (!fs.existsSync(src)) throw Object.assign(new Error(`${from} does not exist.`), { status: 404 });
  const newName = cleanMediaName(to, from); const plan = [{ dir: 'videos', from: path.basename(from), to: newName }];
  if (withTranscripts) {
    const oldStem = stemOf(path.basename(from)), newStem = stemOf(newName);
    for (const t of transcriptsOf(projectId, path.basename(from))) plan.push({ dir: 'transcripts', from: t, to: newStem + t.slice(oldStem.length) });
  }
  if (plan[0].from === plan[0].to) return { renamed: [] };
  const taken = plan.filter((p) => p.from !== p.to && fs.existsSync(path.join(projectDir(projectId), p.dir, p.to)));
  if (taken.length) throw Object.assign(new Error(`Already exists: ${taken.map((p) => `${p.dir}/${p.to}`).join(', ')}`), { status: 409 });
  const done = [];
  try { for (const p of plan) { fs.renameSync(path.join(projectDir(projectId), p.dir, p.from), path.join(projectDir(projectId), p.dir, p.to)); done.push(p); } }
  catch (e) { for (const p of done.reverse()) fs.renameSync(path.join(projectDir(projectId), p.dir, p.to), path.join(projectDir(projectId), p.dir, p.from)); throw e; } // roll back
  return { renamed: plan };
}

// ---- project management -------------------------------------------------------------------------------
const uniqueId = (name) => { const b = slug(name); let id = b, i = 2; while (RESERVED.has(id) || fs.existsSync(path.join(config.home, id))) id = `${b}-${i++}`; return id; };

export function duplicateProject(id, name) {
  const src = projectDir(id); getProject(id);
  const nid = uniqueId(name || `${id}-copy`); const dst = path.join(config.home, nid);
  // run logs, rendered videos and previews are not copied
  fs.cpSync(src, dst, { recursive: true, filter: (f) => { const r = path.relative(src, f); const top = r.split(path.sep)[0];
    // symlinks (node_modules, public/*) are recreated by scaffoldRemotion: cpSync would make them absolute → pointing at the original
    return !(['.runs', 'node_modules', 'public'].includes(top) || /^outputs[\\/](render-.*\.mp4|previews)/.test(r)); } });
  const p = readJson(path.join(dst, 'project.json'));
  writeJson(path.join(dst, 'project.json'), { ...p, id: nid, name: name || `${p.name} (copy)`, updatedAt: new Date().toISOString() });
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
  renders: { label: 'Rendered videos (not yet downloaded)', files: (d) => glob(path.join(d, 'outputs'), /^render-.*\.mp4$/) },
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
