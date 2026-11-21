import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT || 9899),
  // Localhost only by default: this server can run Claude with edit rights and shell tools.
  host: process.env.HOST || '127.0.0.1',
  repoRoot: path.resolve(here, '../..'),
  coreDir: path.resolve(here, '../../core'),
  backendAgentsDir: path.resolve(here, '../agents'),
  // Data folder: SCENEFLOW_HOME, else ~/sceneflow-studio. Installs that predate the rename keep using ~/claude-sceneflow-studio (nothing is moved).
  home: process.env.SCENEFLOW_HOME || (fs.existsSync(path.join(os.homedir(), 'claude-sceneflow-studio')) && !fs.existsSync(path.join(os.homedir(), 'sceneflow-studio')) ? path.join(os.homedir(), 'claude-sceneflow-studio') : path.join(os.homedir(), 'sceneflow-studio')),
  claudeBin: process.env.CLAUDE_BIN || 'claude',
};
config.globalDir = path.join(config.home, 'global');
config.userAgentsDir = path.join(config.home, 'agents'); // user-defined agents, same JSON format
