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
    // detached: the tool gets its own process group, so cancelling also stops the ffmpeg/python it spawned
    // (killing only bash would orphan them; they keep the pipes open and the run stays "running").
    const child = spawn(interp[0], [tool.path, ...args], { cwd, detached: true });
    let out = '', err = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); // decode across chunk boundaries (multi-byte chars)
    child.stdout.on('data', (s) => { out += s; onChunk?.(s); });
    child.stderr.on('data', (s) => { err += s; onErr?.(s); });
    const kill = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* already gone */ } } };
    if (signal?.aborted) kill(); else signal?.addEventListener('abort', kill, { once: true });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err.trim() || `exit ${code}`))));
  });
}
