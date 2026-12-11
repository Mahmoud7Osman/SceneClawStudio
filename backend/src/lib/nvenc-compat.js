// EXPERIMENTAL: GPU (NVENC) encoding of the final MP4 on Remotion versions that cannot ask for it by themselves.
//
// Remotion encodes with ITS OWN bundled ffmpeg (CPU only) and picks libx264 itself. Two supported hooks let us change that without patching it:
//   --binaries-directory   a folder holding Remotion's binaries (compositor "remotion", ffmpeg, ffprobe)
//   Config.overrideFfmpegCommand   rewrites the ffmpeg arguments (libx264 -> h264_nvenc)
// Instead of pointing Remotion at /usr/bin, we build a private, self-contained folder (nvenv_compatibility): Remotion's compositor
// and its libraries are copied from core/, and the SYSTEM ffmpeg + ffprobe are copied next to them. Remotion never sees /usr/bin.
// The copy is verified (version, zscale filter, a real NVENC test encode) before it is ever used.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from '../config.js';

const exec = promisify(execFile);
export const COMPAT_DIR = path.join(config.home, 'nvenv_compatibility');
const MANIFEST = path.join(COMPAT_DIR, 'manifest.json');
const bad = (m) => Object.assign(new Error(m), { status: 400 });

function findOnPath(bin) {
  for (const d of String(process.env.PATH || '').split(path.delimiter)) { const p = path.join(d, bin); try { fs.accessSync(p, fs.constants.X_OK); return fs.realpathSync(p); } catch { /* next */ } }
  return null;
}
function compositorDir() {
  const base = path.join(config.coreDir, 'node_modules/@remotion');
  const hit = fs.existsSync(base) ? fs.readdirSync(base).find((n) => n.startsWith(`compositor-${process.platform}-${process.arch}`) && !n.endsWith('musl') && fs.existsSync(path.join(base, n, 'remotion'))) : null;
  if (!hit) throw bad(`Remotion's compositor for ${process.platform}-${process.arch} was not found in core/node_modules/@remotion (run npm install in core/).`);
  return path.join(base, hit);
}
const stat = (p) => { try { const s = fs.statSync(p); return `${s.size}:${Math.round(s.mtimeMs)}`; } catch { return null; } };

export function compatStatus() {
  let m = null; try { m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch { /* not prepared */ }
  if (!m) return { dir: COMPAT_DIR, prepared: false, ready: false };
  const here = fs.existsSync(path.join(COMPAT_DIR, 'ffmpeg')) && fs.existsSync(path.join(COMPAT_DIR, 'remotion'));
  const sys = findOnPath('ffmpeg');
  return { ...m, dir: COMPAT_DIR, prepared: true, ready: !!(m.ready && here), missing: !here, stale: !!(sys && m.ffmpegSourceStat && stat(sys) !== m.ffmpegSourceStat) || !('fdkAac' in (m.checks || {})) }; // stale = the system ffmpeg changed since the copy
}

// Renders using the folder right now: it is never deleted and rebuilt under them.
let users = 0; let building = null;
export function useCompat() { users++; let on = true; return () => { if (on) { on = false; users--; } }; }
// Build (or rebuild) the folder and verify it. Never throws for a failed verification: the result says why it is not ready.
export function prepareCompat() {
  if (building) return building; // one build at a time: a second caller waits for the same one
  if (users > 0) return Promise.reject(bad('The NVENC compatibility folder is in use by a running render. Try again when it has finished.'));
  building = buildCompat().finally(() => { building = null; });
  return building;
}
async function buildCompat() {
  if (process.platform !== 'linux') throw bad('The NVENC compatibility folder is only supported on Linux.');
  const src = compositorDir();
  const sysFfmpeg = findOnPath('ffmpeg'), sysFfprobe = findOnPath('ffprobe');
  if (!sysFfmpeg || !sysFfprobe) throw bad('ffmpeg and ffprobe must both be installed on the system (not found on PATH).');
  fs.rmSync(COMPAT_DIR, { recursive: true, force: true }); fs.mkdirSync(COMPAT_DIR, { recursive: true });
  // 1. Remotion's compositor + its libraries (everything except its bundled ffmpeg/ffprobe)
  for (const f of fs.readdirSync(src)) if (f === 'remotion' || /\.so(\.|$)/.test(f)) fs.cpSync(path.join(src, f), path.join(COMPAT_DIR, f));
  // 2. the system ffmpeg / ffprobe, copied (symlinks resolved) so the folder cannot change underneath a render
  for (const [name, from] of [['ffmpeg', sysFfmpeg], ['ffprobe', sysFfprobe]]) { fs.copyFileSync(from, path.join(COMPAT_DIR, name)); fs.chmodSync(path.join(COMPAT_DIR, name), 0o755); }
  // 3. verify the COPY: it runs, it has the zscale filter Remotion's colour handling needs, and NVENC really encodes
  const ff = path.join(COMPAT_DIR, 'ffmpeg'); const checks = {};
  try { checks.version = (await exec(ff, ['-version'])).stdout.split('\n')[0]; } catch (e) { checks.version = null; checks.error = `the copied ffmpeg does not run: ${String(e.stderr || e.message).slice(0, 200)}`; }
  if (checks.version) {
    try { checks.zscale = /\szscale\s/.test((await exec(ff, ['-hide_banner', '-filters'])).stdout); } catch { checks.zscale = false; }
    // Remotion encodes the AAC audio with libfdk_aac (and compensates exactly its 2048-sample encoder delay). Distribution ffmpeg builds
    // (Debian/Ubuntu, so the Docker image) cannot include it (licence), and swapping in ffmpeg's own 'aac' would shift the audio ~21 ms.
    try { checks.fdkAac = /\slibfdk_aac\s/.test((await exec(ff, ['-hide_banner', '-encoders'])).stdout); } catch { checks.fdkAac = false; }
    try { await exec(ff, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=640x360:rate=30', '-vf', 'format=yuv420p', '-c:v', 'h264_nvenc', '-f', 'null', '-'], { timeout: 60000 }); checks.nvenc = true; }
    catch (e) { checks.nvenc = false; checks.error = `NVENC test encode failed: ${String(e.stderr || e.message).trim().split('\n').slice(-1)[0].slice(0, 200)}`; }
  }
  const ready = !!(checks.version && checks.zscale && checks.fdkAac && checks.nvenc);
  if (checks.version && !checks.zscale && !checks.error) checks.error = 'the copied ffmpeg has no zscale filter (needed by Remotion for colour conversion)';
  if (checks.version && !checks.fdkAac && !checks.error) checks.error = 'the system ffmpeg has no libfdk_aac encoder, which Remotion uses for the audio (distribution builds such as Debian\'s, and so the Docker image, leave it out for licence reasons). The final MP4 is encoded on the CPU; frames still render on the GPU and node previews still use NVENC';
  const m = { ready, preparedAt: new Date().toISOString(), ffmpegVersion: checks.version, ffmpegSource: sysFfmpeg, ffmpegSourceStat: stat(sysFfmpeg), compositor: src, checks, error: checks.error || null };
  fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 2));
  return compatStatus();
}
// For a render: rebuilt only when never prepared, when files are missing or when the system ffmpeg changed. A folder that was built and failed
// its checks is NOT rebuilt on every render (that is what "Prepare" in Settings → Hardware is for), and never while another render uses it.
export async function ensureCompat() {
  const s = compatStatus();
  if (s.prepared && !s.stale && !s.missing) return s;
  if (users > 0) return { ...s, ready: false, error: 'the compatibility folder is being used by another render' };
  return prepareCompat();
}

// Per-project Remotion config for the NVENC render: the project's own remotion.config.ts + the ffmpeg override.
// Remotion's h264 arguments: `-c:v libx264 ... -crf N [-preset x264-name]`; NVENC has no -crf and different preset names.
export function writeNvencConfig(projectDir) {
  const rel = 'remotion.nvenc.config.ts';
  let base = ''; try { base = fs.readFileSync(path.join(projectDir, 'remotion.config.ts'), 'utf8'); } catch { /* none */ }
  fs.writeFileSync(path.join(projectDir, rel), `${base}
// ---- added by SceneClaw: experimental NVENC encoding (Settings → Hardware). Generated; do not edit. ----
const toNvenc = (args: string[]): string[] => {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-c:v' && args[i + 1] === 'libx264') { out.push('-c:v', 'h264_nvenc', '-profile:v', 'high'); i++; }
    else if (a === '-crf') { out.push('-rc', 'vbr', '-cq', args[i + 1], '-b:v', '0'); i++; }
    else if (a === '-preset') { out.push('-preset', 'p5'); i++; }
    else out.push(a);
  }
  return out;
};
Config.overrideFfmpegCommand(({ args }) => toNvenc(args));
`);
  return rel;
}
