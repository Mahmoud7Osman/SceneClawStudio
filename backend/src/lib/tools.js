// Tools = executable scripts in core/ (and core/tools/). Optional header comments:
//   # description: what it does
//   # input: file        (UI offers a file picker from the project's videos/assets)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from '../config.js';

const dirs = () => [config.coreDir, path.join(config.coreDir, 'tools')].filter((d) => fs.existsSync(d));

export function listTools() {
  const tools = [];
  for (const dir of dirs()) {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (!/\.(sh|py|mjs|js)$/.test(f) || !fs.statSync(full).isFile()) continue;
      const head = fs.readFileSync(full, 'utf8').split('\n').slice(0, 15).join('\n');
      const get = (k) => head.match(new RegExp(`^#\\s*${k}:\\s*(.+)$`, 'mi'))?.[1]?.trim();
      tools.push({
        id: f.replace(/\.[^.]+$/, ''), file: f, path: full,
        description: get('description') || `Runs core/${f}`,
        input: get('input') || 'file',
      });
    }
  }
  return tools;
}

export function runTool(tool, args, { cwd, onChunk, onErr, signal }) {
  const interp = { '.sh': ['bash'], '.py': ['python3'], '.mjs': ['node'], '.js': ['node'] }[path.extname(tool.path)];
  return new Promise((resolve, reject) => {
    const child = spawn(interp[0], [tool.path, ...args], { cwd });
    let out = '', err = '';
    child.stdout.on('data', (b) => { out += b; onChunk?.(b.toString()); });
    child.stderr.on('data', (b) => { err += b; onErr?.(b.toString()); });
    signal?.addEventListener('abort', () => child.kill('SIGTERM'));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err.trim() || `exit ${code}`))));
  });
}
