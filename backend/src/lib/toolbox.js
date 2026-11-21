// ToolBox: tools the user runs by hand on a node (not agents, not part of "Generate preview").
// Plain JSON in backend/toolbox/ (built-ins) and ~/sceneflow-studio/toolbox/ (same id = override, e.g. a custom system prompt).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { readJson } from './fsx.js';

const builtIn = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../toolbox');
const userDir = path.join(config.home, 'toolbox');
const load = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json')).map((f) => readJson(path.join(dir, f))).filter((t) => t?.id) : []);
export function listTools() {
  const m = new Map(load(builtIn).map((t) => [t.id, t]));
  for (const t of load(userDir)) m.set(t.id, { ...(m.get(t.id) || {}), ...t });
  return [...m.values()];
}
export const getTool = (id) => listTools().find((t) => t.id === id);
