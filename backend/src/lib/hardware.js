// Hardware acceleration facts for the Settings → Hardware panel: what the GPU, the system ffmpeg and Remotion's own ffmpeg can do.
// Everything is read-only probing (nvidia-smi, `ffmpeg -encoders`, one 1-second NVENC test encode). Cached for a minute.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const exec = promisify(execFile);
const run = async (cmd, args, opts = {}) => {
  try { const { stdout, stderr } = await exec(cmd, args, { timeout: 60000, maxBuffer: 8e6, ...opts }); return { ok: true, out: `${stdout}\n${stderr}` }; }
  catch (e) { return { ok: false, missing: e.code === 'ENOENT', out: String(e.stderr || e.stdout || e.message || e) }; } // missing = the command is not installed (vs. it ran and failed)
};
let cache = null;

// The one GPU backend for headless Chromium on this OS. Remotion's `--gl=angle` uses ANGLE's native backend: Metal on macOS, Direct3D 11 on
// Windows. On Linux only Vulkan really reaches the GPU (ANGLE/EGL silently stay on the CPU in the headless shell: measured).
export const GPU_BACKENDS = {
  linux: { id: 'vulkan', label: 'Vulkan', gl: 'vulkan' },
  darwin: { id: 'metal', label: 'Metal', gl: 'angle' },
  win32: { id: 'd3d11', label: 'Direct3D 11', gl: 'angle' },
};
export const gpuBackend = (platform = process.platform) => GPU_BACKENDS[platform] || null;

export async function detectHardware(force = false) {
  if (!force && cache && Date.now() - cache.at < 60000) return cache.data;
  const platform = process.platform; const none = { ok: false, out: '' };
  const [smi, sys, bundled, vk, gfx] = await Promise.all([
    run('nvidia-smi', ['--query-gpu=name,driver_version,memory.total,memory.used', '--format=csv,noheader,nounits']),
    run('ffmpeg', ['-hide_banner', '-encoders']),
    run('npx', ['remotion', 'ffmpeg', '-hide_banner', '-encoders'], { cwd: config.coreDir }),
    platform === 'linux' ? run('vulkaninfo', ['--summary'], { timeout: 20000 }) : Promise.resolve(none),
    platform === 'darwin' ? run('system_profiler', ['SPDisplaysDataType'], { timeout: 20000 })
      : platform === 'win32' ? run('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join "; "'], { timeout: 20000 }) : Promise.resolve(none),
  ]);
  const [name, driver, total, used] = smi.ok ? smi.out.trim().split('\n')[0].split(',').map((x) => x.trim()) : [];
  const has = (txt, enc) => new RegExp(`\\s${enc}\\s`).test(txt);
  const sysNv = { h264: has(sys.out, 'h264_nvenc'), hevc: has(sys.out, 'hevc_nvenc'), av1: has(sys.out, 'av1_nvenc') };
  // Does it actually work (driver + GPU + library), not only "compiled in"?
  let test = { state: 'skipped', detail: 'This ffmpeg has no h264_nvenc encoder.' };
  if (sysNv.h264) {
    const t = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=640x360:rate=30', '-c:v', 'h264_nvenc', '-f', 'null', '-']);
    test = t.ok ? { state: 'ok', detail: 'A 1-second test encode with h264_nvenc succeeded.' } : { state: 'failed', detail: t.out.trim().split('\n').slice(-2).join(' ').slice(0, 240) };
  }
  let remotionVersion = null, remotionNvenc = false;
  try {
    const r = path.join(config.coreDir, 'node_modules/@remotion/renderer');
    remotionVersion = JSON.parse(fs.readFileSync(path.join(r, 'package.json'), 'utf8')).version;
    remotionNvenc = /nvenc/.test(fs.readFileSync(path.join(r, 'dist/get-codec-name.js'), 'utf8'));
  } catch { /* core/ not installed */ }
  // Vulkan (what Chromium needs for the GPU option): a real GPU device, not a CPU rasterizer such as llvmpipe.
  const icdDirs = ['/etc/vulkan/icd.d', '/usr/share/vulkan/icd.d', '/usr/local/share/vulkan/icd.d'];
  const nvidiaIcd = icdDirs.some((d) => { try { return fs.readdirSync(d).some((f) => /nvidia/i.test(f)); } catch { return false; } });
  const devs = [...vk.out.matchAll(/deviceName\s*=\s*(.+)\s*\n[\s\S]*?deviceType\s*=\s*(\S+)/g)].map((m) => ({ name: m[1].trim(), type: m[2] }));
  const realGpu = devs.find((d) => /DISCRETE_GPU|INTEGRATED_GPU|VIRTUAL_GPU/.test(d.type));
  // vulkaninfo exits with an error when there is no usable device: that is "installed, no GPU", not "not installed".
  const vulkan = !vk.missing && (vk.ok || /vulkaninfo|Vulkan|vkCreateInstance|Loader Message/i.test(vk.out)) ? { tool: true, gpu: !!realGpu, device: realGpu?.name || devs[0]?.name || null, detail: realGpu ? null : (devs.length ? `only a CPU Vulkan device was found (${devs[0].name})` : 'no Vulkan device found: the container/host has no usable Vulkan GPU' + (/libGLX_nvidia/.test(vk.out) ? ' (the NVIDIA driver library is missing: start the container with --gpus all)' : '')) }
    : { tool: false, gpu: null, device: null, nvidiaIcd, detail: 'vulkaninfo is not installed here, so Vulkan could not be tested directly' + (nvidiaIcd ? ' (an NVIDIA Vulkan driver file is present)' : ' (no NVIDIA Vulkan driver file found)') };
  // macOS: the Metal-capable GPU(s); Windows: the video controllers. (Direct3D 11 / Metal are what ANGLE uses there.)
  const graphics = platform === 'darwin'
    ? { name: (gfx.out.match(/Chipset Model:\s*(.+)/g) || []).map((l) => l.replace(/Chipset Model:\s*/, '').trim()).join(', ') || null, metal: /Metal(?: Support)?:\s*Metal/i.test(gfx.out) || /Metal Family/i.test(gfx.out) }
    : platform === 'win32' ? { name: gfx.ok ? gfx.out.trim().split('\n')[0].trim() || null : null, metal: null } : null;
  const data = {
    platform, backend: gpuBackend(platform), graphics,
    vulkan,
    gpu: smi.ok ? { found: true, name, driver, memoryMB: Number(total) || null, usedMB: Number(used) || null } : { found: false, detail: smi.out.trim().slice(0, 160) },
    systemFfmpeg: { available: sys.ok, nvenc: sysNv, vaapi: has(sys.out, 'h264_vaapi'), test },
    remotionFfmpeg: { available: bundled.ok, nvenc: /nvenc/.test(bundled.out), encoders: (bundled.out.match(/\s(libx26[45]|libopenh264|h264_[a-z0-9]+|hevc_[a-z0-9]+)\s/g) || []).map((x) => x.trim()) },
    remotion: { version: remotionVersion, nvencSupport: remotionNvenc },
  };
  cache = { at: Date.now(), data }; return data;
}

// Encoder arguments for the ffmpeg steps SceneFlow runs itself (slicing node previews out of a render).
export async function nvencAvailable() { const d = await detectHardware(); return d.systemFfmpeg.test.state === 'ok'; }
