// ThreeD Video Node: platform files written into every project that has a ThreeD node (and only those), plus the shared GLB cache.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../../config.js';
import { glbBrief } from '../glb.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES = ['Scene3D.tsx', 'GlbAsset.tsx', 'ComposerSettle.tsx', 'frameFx.tsx'];

// src/three/*.tsx (helpers the scenes import as '../three/Scene3D') and public/glb → the shared GLB cache. Idempotent; never touches a project without a ThreeD node.
export function writeThreeFiles(dir) {
  const w = (rel, content) => {
    const f = path.join(dir, rel);
    try { if (fs.readFileSync(f, 'utf8') === content) return; } catch { /* missing: write it */ }
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content);
  };
  for (const t of TEMPLATES) w(`src/three/${t}`, fs.readFileSync(path.join(here, 'templates', t), 'utf8'));
  ensureGlbPack();
  const link = path.join(dir, 'public/glb');
  try { fs.mkdirSync(path.join(dir, 'public'), { recursive: true }); } catch { /* exists */ }
  let ok = false; try { ok = fs.realpathSync(link) === fs.realpathSync(config.glbPackDir); } catch { /* missing or dangling */ }
  if (!ok) { try { fs.rmSync(link, { force: true }); fs.symlinkSync(config.glbPackDir, link, 'dir'); } catch { /* ignore */ } }
}

// The GLB pack: <home>/glb-pack/ holds the user's own .glb files (any sub-folders) plus _env/studio.hdr (lighting, shipped with SceneClaw).
export function ensureGlbPack() {
  fs.mkdirSync(path.join(config.glbPackDir, '_env'), { recursive: true });
  const hdr = path.join(config.glbPackDir, '_env/studio.hdr');
  if (!fs.existsSync(hdr)) fs.copyFileSync(path.join(here, 'assets/studio.hdr'), hdr);
}

// Every .glb / .gltf in the pack (sub-folders included, _env and dot-folders skipped): [{ path: 'glb/<rel>', file, sizeKB }]
export function listPack() {
  const out = [];
  const walk = (d, rel) => {
    let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.') || e.name === '_env') continue;
      const f = path.join(d, e.name); const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(f, r); else if (/\.(glb|gltf)$/i.test(e.name)) out.push({ path: `glb/${r}`, file: f, sizeKB: Math.round(fs.statSync(f).size / 1024) });
    }
  };
  walk(config.glbPackDir, ''); return out;
}
// What the ThreeD agent is told about the pack: each model's path and what is inside it (clips, named parts), so it never guesses.
export function packBrief(max = 150) {
  const l = listPack(); if (!l.length) return '';
  return l.slice(0, max).map((m) => { const b = /\.glb$/i.test(m.file) ? glbBrief(m.file) : ''; return `- ${m.path} (${m.sizeKB} KB)${b ? ` — ${b}` : ''}`; }).join('\n') + (l.length > max ? `\n(+${l.length - max} more in the pack)` : '');
}

// ---- 3d-asset-server (https://github.com/arielshad/3d-asset-server) ----
// The ThreeD agent gets it as a stdio MCP server (search_assets, get_asset, download_asset, list_providers). Downloads land in the pack
// (<pack>/3d-assets/<provider>-<id>/), so every model is fetched ONCE and then belongs to the pack for every project and every render
// (the server itself skips files that already exist). Only the sources in ALLOWED can ever be enabled, whatever the settings say.
const ALLOWED = new Set(['kenney', 'grab3d', 'blenderkit', 'opengameart', 'gazebofuel', 'polyfork', 'quaternius', 'scenario', 'sketchfab']);
const DEFAULT_PROVIDERS = 'kenney,grab3d,blenderkit,opengameart'; // free sources with direct model downloads (override: SCENECLAW_ASSET_PROVIDERS)
export const assetProviders = () => (process.env.SCENECLAW_ASSET_PROVIDERS || DEFAULT_PROVIDERS).split(',').map((x) => x.trim().toLowerCase()).filter((x) => ALLOWED.has(x));
export const assetServerInstalled = () => fs.existsSync(path.join(config.assetServerDir, 'dist/cli.js'));
export const ASSET_MCP_NAME = '3d-assets';
// The mcpServers entry for runClaude, or null when the server is not installed (the agent then uses the pack only).
export function assetServerMcp() {
  if (!assetServerInstalled()) return null;
  const downloads = path.join(config.glbPackDir, '3d-assets'); fs.mkdirSync(downloads, { recursive: true });
  return { [ASSET_MCP_NAME]: { command: process.execPath, args: [path.join(here, 'assets-mcp.mjs')], env: {
    ASSET_SERVER_CLI: path.join(config.assetServerDir, 'dist/cli.js'), ASSET_DOWNLOAD_DIR: downloads, ASSET_SERVER_PROVIDERS: assetProviders().join(','),
    ASSET_SERVER_TELEMETRY: '0', DO_NOT_TRACK: '1', PATH: process.env.PATH || '' } } };
}

// After the agent wrote a scene: every glb/… model it loads must exist in the pack, and no model may come from a URL (there is no network at render time).
// Returns a problem text for the agent to fix, or null.
export function checkModelPaths(sceneFile) {
  const code = fs.readFileSync(sceneFile, 'utf8');
  const url = code.match(/https?:\/\/[^\s'"`)]+\.(?:glb|gltf)\b/i); if (url) return `the scene loads a model from ${url[0]}: models must be local. Download it with the 3d-assets download_asset tool (no dest_dir), then load it with the path glb/3d-assets/<folder>/<file>`;
  const base = path.resolve(config.glbPackDir);
  for (const m of code.matchAll(/['"`]glb\/([^'"`]+\.(?:glb|gltf))['"`]/gi)) {
    const f = path.resolve(base, m[1]);
    if (!f.startsWith(base + path.sep) || !fs.existsSync(f)) return `the model glb/${m[1]} does not exist in the GLB pack: use a path from the pack list in the prompt, or one returned by download_asset (relative to the pack root, prefixed with glb/)`;
  }
  return null;
}
