// Saved Global items (node presets, SceneClaw clips, saved templates) are not files, but the user files them into Global's folders.
// Each keeps its folder as a field ('' or absent = Global's top level): presets/<id>.json and clips/<id>/clip.json.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { relPath, cleanSegment } from './storage.js';
import { readJson, writeJson } from './fsx.js';
import { presetsDir } from './presets.js';
import { clipsDir } from './clips.js';

const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const presetFile = (id) => path.join(presetsDir(), `${path.basename(String(id))}.json`);
const clipFile = (id) => path.join(clipsDir(), path.basename(String(id)), 'clip.json');

// kind: 'preset' | 'clip' (a saved template is a clip). folder: a Global folder that exists, or '' for the top level.
export function setSavedFolder(kind, id, folder) {
  const f = kind === 'preset' ? presetFile(id) : kind === 'clip' ? clipFile(id) : null; if (!f) throw bad('kind must be preset or clip');
  const rec = fs.existsSync(f) && readJson(f); if (!rec) throw bad('Not found', 404);
  const rel = relPath(folder);
  if (rel && !(fs.existsSync(path.join(config.globalDir, rel)) && fs.statSync(path.join(config.globalDir, rel)).isDirectory())) throw bad(`Folder “${rel}” does not exist in Global.`, 404);
  if (rel) rec.folder = rel; else delete rec.folder;
  writeJson(f, rec); return rec;
}
// A Global folder was renamed or moved (from -> to): the saved items filed in it (or below it) follow.
export function retargetSavedFolders(from, to) {
  // the folder name as relocate() wrote it on disk (":" replaced, trailing dots dropped…), not as typed
  const src = relPath(from); let dst; try { dst = relPath(to).split('/').filter(Boolean).map((x) => cleanSegment(x)).join('/'); } catch { return; } if (!src || !dst || src === dst) return;
  const files = [
    ...(fs.existsSync(presetsDir()) ? fs.readdirSync(presetsDir()).filter((x) => x.endsWith('.json')).map((x) => path.join(presetsDir(), x)) : []),
    ...(fs.existsSync(clipsDir()) ? fs.readdirSync(clipsDir()).map((x) => path.join(clipsDir(), x, 'clip.json')).filter((x) => fs.existsSync(x)) : []),
  ];
  for (const f of files) {
    const rec = readJson(f); const cur = rec?.folder;
    if (cur && (cur === src || cur.startsWith(`${src}/`))) { rec.folder = dst + cur.slice(src.length); writeJson(f, rec); }
  }
}
