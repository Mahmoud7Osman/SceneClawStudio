// Manim (Community Edition) rendering for Manim nodes. The Manim agent writes <project>/manim/<nodeId>.py; SceneFlow renders it to
// <project>/cache/manim/<nodeId>-<stamp>.mp4 (served through public/cache like other cached media). The timeline plan then plays that
// file as the node's picture, so every other video-node feature (media audio, sub-nodes, transitions, music) keeps working.
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';
import { projectDir } from './storage.js';
import { ensureDir } from './fsx.js';

const VENV = path.join(config.home, 'manim-venv'); // the venv findManim() looks for: inside the data home actually in use
const shown = VENV.startsWith(os.homedir() + path.sep) ? `~${VENV.slice(os.homedir().length)}` : VENV;
export const INSTALL_HINT = `Manim is not installed. Install it for the user running SceneClaw, e.g. \`python3 -m venv ${shown} && ${shown}/bin/pip install manim\` (needs the cairo and pango system libraries: Fedora \`sudo dnf install cairo-devel pango-devel\`, Debian/Ubuntu \`sudo apt install libcairo2-dev libpango1.0-dev\`), or \`pip install manim\` anywhere on PATH. Set MANIM_BIN to use another executable.`;

// [command, ...prefixArgs] of the first working Manim, or null. Probed asynchronously (each probe starts Python, ~1 s): never blocks the server.
// A found Manim is kept; a missing one is re-checked (it may be installed later), at most every 15 s, and concurrent checks share one probe.
let found; let checking = null; let checkedAt = 0;
const probeOne = (c) => new Promise((resolve) => execFile(c[0], [...c.slice(1), '--version'], { timeout: 30000 }, (err, out) => resolve(err ? null : { cmd: c, version: String(out).trim().split('\n').pop() })));
export function findManim(refresh = false) {
  if (found && !refresh) return Promise.resolve(found);
  if (checking) return checking;
  if (!found && Date.now() - checkedAt < 15000) return Promise.resolve(null);
  const cands = [process.env.MANIM_BIN && [process.env.MANIM_BIN], [path.join(VENV, 'bin/manim')], ['manim'], [path.join(VENV, 'bin/python'), '-m', 'manim'], ['python3', '-m', 'manim']].filter(Boolean);
  checking = (async () => { let r = null; for (const c of cands) { r = await probeOne(c); if (r) break; } found = r; checkedAt = Date.now(); checking = null; return r; })();
  return checking;
}
export const manimStatus = async () => { const m = await findManim(true); return m ? { available: true, version: m.version } : { available: false, hint: INSTALL_HINT }; };

export const manimSource = (projectId, nodeId) => path.join(projectDir(projectId), 'manim', `${path.basename(nodeId)}.py`);
const outDir = (projectId) => path.join(projectDir(projectId), 'cache', 'manim');
// Newest rendered file of a node (relative to the project dir, as staticFile() expects), or null.
export function manimOutput(dir, nodeId) {
  const d = path.join(dir, 'cache', 'manim'); if (!fs.existsSync(d)) return null;
  const pre = `${path.basename(nodeId)}-`;
  const f = fs.readdirSync(d).filter((x) => x.startsWith(pre) && x.endsWith('.mp4')).map((x) => ({ x, t: fs.statSync(path.join(d, x)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
  return f ? `cache/manim/${f.x}` : null;
}

// Syntax check + render. Resolves { rel } or { error } (error = text the agent can act on).
export async function renderManim({ projectId, nodeId, width, height, fps, signal, onLog = () => {} }) {
  const file = manimSource(projectId, nodeId);
  if (!fs.existsSync(file)) return { error: `file was not written (expected manim/${nodeId}.py)` };
  const code = fs.readFileSync(file, 'utf8');
  const cls = [...code.matchAll(/^class\s+(\w+)\s*\(([^)]*)\)\s*:/gm)].filter((m) => /Scene\b/.test(m[2])).map((m) => m[1]);
  if (!cls.length) return { error: 'no Scene subclass found (define exactly one `class NodeScene(Scene):` with a construct method)' };
  if (cls.length > 1) return { error: `found ${cls.length} Scene classes (${cls.join(', ')}); define exactly one` };
  const m = await findManim(); if (!m) return { error: INSTALL_HINT, fatal: true };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-manim-'));
  try {
    const args = [...m.cmd.slice(1), 'render', '--format', 'mp4', '-r', `${width},${height}`, '--fps', String(fps), '--media_dir', tmp, '--disable_caching', '-o', 'out', file, cls[0]];
    onLog(`$ ${path.basename(m.cmd[0])} render … ${path.basename(file)} ${cls[0]} (${width}x${height}@${fps})`);
    const r = await new Promise((resolve) => {
      const c = spawn(m.cmd[0], args, { cwd: path.dirname(file), env: { ...process.env, PYTHONUNBUFFERED: '1' } });
      let out = ''; const take = (b) => { out = (out + b).slice(-12000); };
      c.stdout.on('data', take); c.stderr.on('data', take);
      const kill = () => c.kill('SIGTERM'); signal?.addEventListener('abort', kill);
      // no time limit: a long scene may legitimately render for a long time; only the run's Cancel button (the abort signal) stops it
      c.on('error', (e) => resolve({ code: -1, out: e.message }));
      c.on('close', (code) => { signal?.removeEventListener('abort', kill); resolve({ code, out }); });
    });
    if (signal?.aborted) throw new Error('cancelled');
    const mp4 = find(tmp, (f) => f.endsWith('.mp4') && !f.includes('partial_movie_files'));
    if (r.code !== 0 || !mp4) {
      const tail = r.out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split('\n').filter((l) => l.trim()).slice(-40).join('\n');
      return { error: `manim failed (exit ${r.code}):\n${tail}` };
    }
    ensureDir(outDir(projectId));
    const name = `${path.basename(nodeId)}-${Date.now().toString(36)}.mp4`;
    fs.copyFileSync(mp4, path.join(outDir(projectId), name));
    for (const old of fs.readdirSync(outDir(projectId))) if (old.startsWith(`${path.basename(nodeId)}-`) && old !== name) fs.rmSync(path.join(outDir(projectId), old), { force: true });
    return { rel: `cache/manim/${name}` };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
function find(dir, pred) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { const r = find(f, pred); if (r) return r; } else if (pred(f)) return f;
  }
  return null;
}
