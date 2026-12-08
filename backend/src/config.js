import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const hasData = (d) => { try { return fs.readdirSync(d).some((x) => x !== 'manim-venv' && !x.startsWith('.')); } catch { return false; } };

export const config = {
  port: Number(process.env.PORT || 9899),
  // Localhost only by default: this server can run Claude with edit rights and shell tools.
  host: process.env.HOST || '127.0.0.1',
  repoRoot: path.resolve(here, '../..'),
  coreDir: path.resolve(here, '../../core'),
  backendAgentsDir: path.resolve(here, '../agents'),
  // Data folder: SCENECLAW_HOME (or the old SCENEFLOW_HOME), else ~/sceneclaw-studio. Installs that predate the SceneClaw rename keep using
  // ~/sceneflow-studio or ~/claude-sceneflow-studio (nothing is moved or renamed on disk).
  // A folder that holds nothing but a manim-venv (made by following an old install hint) is not a data home: it would hide the real one.
  home: process.env.SCENECLAW_HOME || process.env.SCENEFLOW_HOME || ((c) => c.find(hasData) || c.find((d) => fs.existsSync(d)))([path.join(os.homedir(), 'sceneclaw-studio'), path.join(os.homedir(), 'sceneflow-studio'), path.join(os.homedir(), 'claude-sceneflow-studio')]) || path.join(os.homedir(), 'sceneclaw-studio'),
  claudeBin: process.env.CLAUDE_BIN || 'claude',
  blenderBin: process.env.BLENDER_BIN || 'blender', // GLB Maker runs it headless (blender -b), no GPU or display needed
};
config.globalDir = path.join(config.home, 'global');
config.userAgentsDir = path.join(config.home, 'agents'); // user-defined agents, same JSON format
config.glbPackDir = process.env.SCENECLAW_GLB_PACK || path.join(config.home, 'glb-pack'); // ThreeD Video Node: the user's own GLB pack, shared by every project (symlinked as public/glb). Nothing is ever downloaded into it automatically (symlinked as public/glb)
config.assetServerDir = process.env.ASSET_SERVER_DIR || path.join(config.home, 'tools', '3d-asset-server'); // 3d-asset-server (arielshad), installed by scripts/install-asset-server.sh (in Docker: /opt/3d-asset-server)
