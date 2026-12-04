// Render preferences: ONE set for the whole app, not per project (Render video dialog: format / quality / size, render engine, hardware acceleration,
// "render on another SceneClaw"). Kept in <home>/render_prefs.json so no project reload, undo, duplicate or new project can lose them.
//   { export: {...}, render: { fps, concurrency, … }, hardware: { gpuChromium, gpuEncode, nvencFinal } }
// The first time, they are taken over from the most recently saved project that had any (they used to live in project.json → settings).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { readJson } from './fsx.js';

const file = () => path.join(config.home, 'render_prefs.json');
const SECTIONS = ['export', 'render', 'hardware'];
const clean = (j) => Object.fromEntries(SECTIONS.map((k) => [k, j?.[k] && typeof j[k] === 'object' && !Array.isArray(j[k]) ? j[k] : {}]));

function seed() {
  const best = {}; // per section: the most recently saved project that had it
  try {
    for (const d of fs.readdirSync(config.home, { withFileTypes: true })) {
      if (!d.isDirectory()) continue; const p = readJson(path.join(config.home, d.name, 'project.json')); if (!p?.settings || p.remoteJob) continue;
      for (const k of SECTIONS) if (p.settings[k] && Object.keys(p.settings[k]).length && (!best[k] || String(p.updatedAt || '') > best[k].at)) best[k] = { at: String(p.updatedAt || ''), v: p.settings[k] };
    }
  } catch { /* no projects yet */ }
  const prefs = clean(Object.fromEntries(SECTIONS.map((k) => [k, best[k]?.v])));
  try { fs.writeFileSync(file(), JSON.stringify(prefs, null, 2)); } catch { /* read-only home: defaults every time */ }
  return prefs;
}
export function getRenderPrefs() {
  if (!fs.existsSync(file())) return seed();
  return clean(readJson(file(), {}));
}
// patch: { export?, render?, hardware? } — each given section is replaced as a whole
export function saveRenderPrefs(patch) {
  const next = { ...getRenderPrefs() };
  for (const k of SECTIONS) if (patch?.[k] && typeof patch[k] === 'object') next[k] = patch[k];
  fs.writeFileSync(file(), JSON.stringify(next, null, 2));
  return next;
}
