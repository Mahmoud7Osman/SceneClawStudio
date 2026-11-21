// SceneFlow clips: a node's Remotion scene saved WITHOUT rendering, reusable in any project.
//   <home>/global/clips/<id>/clip.json     { id, name, type: 'video'|'transition', durationSec, createdAt, source, assets[] }
//   <home>/global/clips/<id>/scene.tsx     the scene component (staticFile paths rewritten to the clip's own folder)
//   <home>/global/clips/<id>/assets/…      project assets/examples the scene uses (served through public/global)
// A clip node in a project (data.clipId) never invokes agents; it is only rendered by "Render video".
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { getProject, projectDir } from './storage.js';
import { ensureDir, readJson, writeJson, slug } from './fsx.js';
import { sceneFile, snapshot } from './history.js';
import { planTimeline } from './compose.js';
import { isTransition, nodeTitle } from './graph.js';

export const clipsDir = () => path.join(config.globalDir, 'clips');
const cdir = (id) => path.join(clipsDir(), path.basename(id));

export function listClips() {
  if (!fs.existsSync(clipsDir())) return [];
  return fs.readdirSync(clipsDir(), { withFileTypes: true }).filter((d) => d.isDirectory())
    .map((d) => readJson(path.join(clipsDir(), d.name, 'clip.json'))).filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
}
export const getClip = (id) => readJson(path.join(cdir(id), 'clip.json'));

export function saveClip(projectId, nodeId, name) {
  const project = getProject(projectId); const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) throw Object.assign(new Error('Node not found'), { status: 404 });
  const src = sceneFile(projectId, nodeId);
  if (!fs.existsSync(src)) throw Object.assign(new Error('This node has no scene yet — generate one with the agents first.'), { status: 400 });
  const title = String(name || '').trim().slice(0, 80) || nodeTitle(node);
  const id = `${slug(title).slice(0, 40)}-${crypto.randomBytes(2).toString('hex')}`;
  const dir = cdir(id); ensureDir(path.join(dir, 'assets'));
  const pdir = projectDir(projectId); const copied = []; const missing = [];
  // Project files the scene uses move into the clip folder; the code then points at it (global/ is linked into every project).
  let code = fs.readFileSync(src, 'utf8').replace(/staticFile\(\s*(['"`])(assets|examples)\/([^'"`$]+)\1\s*\)/g, (m, q, kind, file) => {
    const from = path.join(pdir, kind, file);
    if (!fs.existsSync(from)) { missing.push(`${kind}/${file}`); return m; }
    ensureDir(path.join(dir, 'assets', kind)); fs.copyFileSync(from, path.join(dir, 'assets', kind, path.basename(file)));
    copied.push(`${kind}/${path.basename(file)}`);
    return `staticFile(${q}global/clips/${id}/assets/${kind}/${path.basename(file)}${q})`;
  });
  fs.writeFileSync(path.join(dir, 'scene.tsx'), code);
  let durationSec;
  try { const plan = planTimeline(project); const it = plan.items.find((x) => x.id === nodeId); if (it) durationSec = it.duration / plan.fps; } catch { /* fall back below */ }
  const d = node.data || {};
  durationSec ||= isTransition(node) ? d.durationSec ?? 1 : d.in != null && d.out != null ? d.out - d.in : 5;
  const clip = { id, name: title, type: isTransition(node) ? 'transition' : 'video', style: d.style, durationSec: Math.round(durationSec * 100) / 100, createdAt: Date.now(), source: { project: projectId, node: nodeId }, assets: copied, missing };
  writeJson(path.join(dir, 'clip.json'), clip);
  return clip;
}

// Put a clip's scene into a project as the scene of `nodeId` (no agent involved).
export function applyClip(projectId, clipId, nodeId) {
  const clip = getClip(clipId); if (!clip) throw Object.assign(new Error('Clip not found'), { status: 404 });
  const out = sceneFile(projectId, nodeId); ensureDir(path.dirname(out));
  fs.copyFileSync(path.join(cdir(clipId), 'scene.tsx'), out);
  snapshot(projectId, nodeId, { source: 'clip', note: `SceneFlow clip: ${clip.name}` });
  return clip;
}
export function deleteClip(id) { fs.rmSync(cdir(id), { recursive: true, force: true }); }
export function renameClip(id, name) { const c = getClip(id); if (!c) throw Object.assign(new Error('Clip not found'), { status: 404 }); c.name = String(name).trim().slice(0, 80) || c.name; writeJson(path.join(cdir(id), 'clip.json'), c); return c; }
