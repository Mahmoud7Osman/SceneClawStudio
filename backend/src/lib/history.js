// Version history of agent-written scenes: <project>/.history/<nodeId>/<version>.tsx + index.json.
// Every successful scene-producing run adds a version; restoring is itself recorded as a new version.
import fs from 'node:fs';
import path from 'node:path';
import { projectDir } from './storage.js';
import { ensureDir, readJson, writeJson } from './fsx.js';

const hdir = (pid, node) => path.join(projectDir(pid), '.history', path.basename(node));
export const sceneFile = (pid, node) => path.join(projectDir(pid), 'src/scenes', `${path.basename(node)}.tsx`);

export function listVersions(pid, node) {
  return readJson(path.join(hdir(pid, node), 'index.json'), []).slice().reverse(); // newest first
}

export function snapshot(pid, node, info = {}) {
  const src = sceneFile(pid, node);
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
  ensureDir(path.dirname(sceneFile(pid, node)));
  fs.writeFileSync(sceneFile(pid, node), code);
  return snapshot(pid, node, { source: 'restore', note: `Restored v${v?.n ?? '?'}` });
}
