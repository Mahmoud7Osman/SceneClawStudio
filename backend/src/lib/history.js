// Version history of agent-written scenes: <project>/.history/<nodeId>/<version>.tsx + index.json.
// A Hyperframe Video node's history holds its composition (hyperframes/<node>.html, see sourceFile); the version files keep the .tsx name.
// Every successful scene-producing run adds a version; restoring is itself recorded as a new version.
import fs from 'node:fs';
import path from 'node:path';
import { projectDir, getProject } from './storage.js';
import { ensureDir, readJson, writeJson } from './fsx.js';
import { hfSource, isHfWrapper } from './hyperframes/index.js';

const hdir = (pid, node) => path.join(projectDir(pid), '.history', path.basename(node));
export const sceneFile = (pid, node) => path.join(projectDir(pid), 'src/scenes', `${path.basename(node)}.tsx`);
// What the agent writes and the user versions: the Remotion scene, or a Hyperframe node's composition (its scene is generated from it)
// Only while the node IS a Hyperframe node: switched to another engine, its scene file is versioned again (not the old composition).
export const sourceFile = (pid, node) => {
  let hf = true; try { const n = getProject(pid)?.nodes?.find((x) => x.id === node); if (n) hf = n.data?.engine === 'hyperframes'; } catch { /* no project: keep the file check */ }
  const h = hfSource(projectDir(pid), node); return hf && fs.existsSync(h) && isHfWrapper(sceneFile(pid, node)) ? h : sceneFile(pid, node);
};

export function listVersions(pid, node) {
  return readJson(path.join(hdir(pid, node), 'index.json'), []).slice().reverse(); // newest first
}

export function snapshot(pid, node, info = {}) {
  const src = sourceFile(pid, node);
  if (!fs.existsSync(src)) return null;
  const dir = hdir(pid, node); ensureDir(dir);
  const index = readJson(path.join(dir, 'index.json'), []);
  const code = fs.readFileSync(src, 'utf8');
  if (index.length && fs.readFileSync(path.join(dir, `${index.at(-1).id}.tsx`), 'utf8') === code) return index.at(-1); // unchanged
  const v = { id: `v${index.length + 1}-${Date.now().toString(36)}`, n: index.length + 1, at: Date.now(), ...info };
  fs.writeFileSync(path.join(dir, `${v.id}.tsx`), code);
  index.push(v); writeJson(path.join(dir, 'index.json'), index);
  return v;
}

export function readVersion(pid, node, id) {
  const f = path.join(hdir(pid, node), `${path.basename(id)}.tsx`);
  if (!fs.existsSync(f)) throw Object.assign(new Error('version not found'), { status: 404 });
  return fs.readFileSync(f, 'utf8');
}

export function restoreVersion(pid, node, id) {
  const code = readVersion(pid, node, id);
  const v = listVersions(pid, node).find((x) => x.id === id);
  const f = sourceFile(pid, node); ensureDir(path.dirname(f));
  fs.writeFileSync(f, code); // a Hyperframe composition is recompiled before the next preview / render (lib/hyperframes ensureHyperframes)
  return snapshot(pid, node, { source: 'restore', note: `Restored v${v?.n ?? '?'}` });
}
