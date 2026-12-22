// SceneClaw clips: a node's Remotion scene saved WITHOUT rendering, reusable in any project.
//   <home>/global/clips/<id>/clip.json     { id, name, type: 'video'|'transition', durationSec, createdAt, source, assets[] }
//   <home>/global/clips/<id>/scene.tsx     the scene component (staticFile paths rewritten to the clip's own folder)
//   <home>/global/clips/<id>/assets/…      project assets/examples the scene uses (served through public/global)
// A clip node in a project (data.clipId) never invokes agents; it is only rendered by "Render video".
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { getProject, projectDir } from './storage.js';
import { ensureDir, readJson, writeJson, slug, safeJoin } from './fsx.js';
import { sceneFile, snapshot } from './history.js';
import { hfSource, compileHf } from './hyperframes/index.js';
import { planTimeline } from './compose.js';
import { isTransition, nodeTitle } from './graph.js';

export const clipsDir = () => path.join(config.globalDir, 'clips');
// a clip's folder; ".", ".." or an empty id would be clips/ itself or global/ (DELETE /clips/%2E%2E wiped all of Global)
const cdir = (id) => { const b = path.basename(String(id ?? '')); if (!b || b === '.' || b === '..') throw Object.assign(new Error('Clip not found'), { status: 404 }); return path.join(clipsDir(), b); };

export function listClips() {
  if (!fs.existsSync(clipsDir())) return [];
  return fs.readdirSync(clipsDir(), { withFileTypes: true }).filter((d) => d.isDirectory())
    .map((d) => readJson(path.join(clipsDir(), d.name, 'clip.json'))).filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
}
export const getClip = (id) => { let d; try { d = cdir(id); } catch { return null; } return readJson(path.join(d, 'clip.json')); };

// Copy the project files a scene references with staticFile('assets/…' | 'examples/…') into the clip folder and point the
// code at the copies. Paths are confined to the project's assets/ or examples/ folder (a '../' path is reported as missing,
// never copied), and the sub-path is kept so assets/a/logo.png and assets/b/logo.png don't overwrite each other.
function copyClipAssets(code, pdir, dir, id, copied, missing) {
  return code.replace(/staticFile\(\s*(['"`])(assets|examples)\/([^'"`$]+)\1\s*\)/g, (m, q, kind, file) => {
    let from, rel;
    try {
      from = safeJoin(path.resolve(pdir, kind), file);
      rel = path.relative(path.resolve(pdir, kind), from).split(path.sep).join('/');
    } catch { missing.push(`${kind}/${file}`); return m; }
    if (!rel || !fs.existsSync(from) || !fs.statSync(from).isFile()) { missing.push(`${kind}/${file}`); return m; }
    const to = path.join(dir, 'assets', kind, rel);
    ensureDir(path.dirname(to)); fs.copyFileSync(from, to);
    copied.push(`${kind}/${rel}`);
    return `staticFile(${q}global/clips/${id}/assets/${kind}/${rel}${q})`;
  });
}

// The same for a Hyperframe composition: assets/assets/… and assets/examples/… (the project's files, through hyperframes/assets → public/)
// are copied into the clip and pointed at its copy, assets/global/clips/<id>/assets/<kind>/<path>, which every project reaches.
function copyHfAssets(code, pdir, dir, id, copied, missing) {
  return code.replace(/(["'(])assets\/(assets|examples)\/([^"'()?#\s]+)/g, (m, q, kind, file) => {
    let from, rel;
    try { from = safeJoin(path.resolve(pdir, kind), decodeURIComponent(file)); rel = path.relative(path.resolve(pdir, kind), from).split(path.sep).join('/'); } catch { missing.push(`${kind}/${file}`); return m; }
    if (!rel || !fs.existsSync(from) || !fs.statSync(from).isFile()) { missing.push(`${kind}/${file}`); return m; }
    const to = path.join(dir, 'assets', kind, rel); ensureDir(path.dirname(to)); fs.copyFileSync(from, to);
    copied.push(`${kind}/${rel}`);
    return `${q}assets/global/clips/${id}/assets/${kind}/${rel}`;
  });
}

export function saveClip(projectId, nodeId, name) {
  const project = getProject(projectId); const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) throw Object.assign(new Error('Node not found'), { status: 404 });
  const hf = node.data?.engine === 'hyperframes'; // a Hyperframe clip keeps its composition (scene.html); it is compiled in the project it is used in
  const src = hf ? hfSource(projectDir(projectId), nodeId) : sceneFile(projectId, nodeId);
  if (!fs.existsSync(src)) throw Object.assign(new Error('This node has no scene yet — generate one with the agents first.'), { status: 400 });
  const title = String(name || '').trim().slice(0, 80) || nodeTitle(node);
  const id = `${slug(title).slice(0, 40)}-${crypto.randomBytes(2).toString('hex')}`;
  const dir = cdir(id); ensureDir(path.join(dir, 'assets'));
  const pdir = projectDir(projectId); const copied = []; const missing = [];
  // Project files the scene uses move into the clip folder; the code then points at it (global/ is linked into every project).
  const raw = fs.readFileSync(src, 'utf8');
  if (hf) fs.writeFileSync(path.join(dir, 'scene.html'), copyHfAssets(raw, pdir, dir, id, copied, missing));
  else fs.writeFileSync(path.join(dir, 'scene.tsx'), copyClipAssets(raw, pdir, dir, id, copied, missing));
  let durationSec;
  try { const plan = planTimeline(project); const it = plan.items.find((x) => x.id === nodeId); if (it) durationSec = it.duration / plan.fps; } catch { /* fall back below */ }
  const d = node.data || {};
  durationSec ||= isTransition(node) ? d.durationSec ?? 1 : d.in != null && d.out != null ? d.out - d.in : 5;
  const clip = { id, name: title, type: isTransition(node) ? 'transition' : 'video', style: d.style, durationSec: Math.round(durationSec * 100) / 100, createdAt: Date.now(), source: { project: projectId, node: nodeId }, assets: copied, missing, ...(hf ? { engine: 'hyperframes' } : {}) };
  writeJson(path.join(dir, 'clip.json'), clip);
  return clip;
}

// Save a Template node's code (pasted, generated, or from a clip) to Global as a SceneClaw clip. Project files it uses are copied like in saveClip.
export function saveTemplateClip(projectId, name, code, durationSec, isStatic = false, lang = '') {
  const hf = lang === 'html';
  if (!String(code || '').trim()) throw Object.assign(new Error('This template has no code to save.'), { status: 400 });
  const title = String(name || '').trim().slice(0, 80) || 'Template';
  const id = `${slug(title).slice(0, 40)}-${crypto.randomBytes(2).toString('hex')}`;
  const dir = cdir(id); ensureDir(path.join(dir, 'assets'));
  const pdir = projectDir(projectId); const copied = []; const missing = [];
  const out = (hf ? copyHfAssets : copyClipAssets)(String(code), pdir, dir, id, copied, missing);
  fs.writeFileSync(path.join(dir, hf ? 'scene.html' : 'scene.tsx'), out);
  const clip = { id, name: title, type: 'video', template: true, ...(isStatic ? { static: true } : {}), durationSec: isStatic ? 2 : Math.round((+durationSec > 0 ? +durationSec : 5) * 100) / 100, createdAt: Date.now(), source: { project: projectId, template: true }, assets: copied, missing, ...(hf ? { engine: 'hyperframes' } : {}) };
  writeJson(path.join(dir, 'clip.json'), clip);
  return clip;
}

// Put a clip's scene into a project as the scene of `nodeId` (no agent involved).
export async function applyClip(projectId, clipId, nodeId) {
  const clip = getClip(clipId); if (!clip) throw Object.assign(new Error('Clip not found'), { status: 404 });
  if (clip.engine === 'hyperframes') { // the composition becomes this node's, compiled here (its scene wrapper and page)
    const cwd = projectDir(projectId); const out = hfSource(cwd, nodeId); ensureDir(path.dirname(out));
    fs.copyFileSync(path.join(cdir(clipId), 'scene.html'), out); await compileHf(cwd, nodeId);
    snapshot(projectId, nodeId, { source: 'clip', note: `SceneClaw clip: ${clip.name}` });
    return clip;
  }
  const out = sceneFile(projectId, nodeId); ensureDir(path.dirname(out));
  fs.copyFileSync(path.join(cdir(clipId), 'scene.tsx'), out);
  snapshot(projectId, nodeId, { source: 'clip', note: `SceneClaw clip: ${clip.name}` });
  return clip;
}
export function deleteClip(id) { fs.rmSync(cdir(id), { recursive: true, force: true }); }
export function renameClip(id, name) { const c = getClip(id); if (!c) throw Object.assign(new Error('Clip not found'), { status: 404 }); c.name = String(name ?? '').trim().slice(0, 80) || c.name; /* no name: keep the old one (never "undefined") */ writeJson(path.join(cdir(id), 'clip.json'), c); return c; }
