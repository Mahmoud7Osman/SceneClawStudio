import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { getProject, projectDir } from '../storage.js';
import { compose, nodeRange, renderSettings, validateChain } from '../compose.js';
import { ensureDir } from '../fsx.js';
import { nvencAvailable, gpuBackend } from '../hardware.js';
import { COMPAT_DIR, ensureCompat, writeNvencConfig } from '../nvenc-compat.js';

const exec = promisify(execFile);
// One render at a time per project: renders share the generated manifest and are CPU-heavy.
const locks = new Map();
async function withLock(key, emit, fn) {
  const prev = locks.get(key);
  let release; const mine = new Promise((r) => { release = r; });
  const tail = (prev || Promise.resolve()).then(() => mine);
  locks.set(key, tail);
  if (prev) { emit({ type: 'phase', phase: 'queued' }); await prev; }
  try { return await fn(); } finally { release(); if (locks.get(key) === tail) locks.delete(key); }
}
const PROGRESS = /(Rendered|Encoded|Stitched)\s+(\d+)\/(\d+)/;
// Distro ffmpeg builds often lack libx264 (Fedora ships libopenh264), so pick whatever H.264 encoder exists.
let vcodec;
const NVENC = ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '24', '-b:v', '0'];
async function videoCodecArgs() {
  if (!vcodec) {
    const { stdout } = await exec('ffmpeg', ['-hide_banner', '-encoders']);
    vcodec = /libx264\s/.test(stdout) ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24'] : ['-c:v', 'libopenh264', '-b:v', '6M'];
  }
  return vcodec;
}

// Renders the project's Remotion composition.
//  - no params.node: the full video -> outputs/render-<run>.mp4, then every node's preview is sliced out of it
//  - params.node:    just that node's frame range -> outputs/previews/<node>.mp4
export default function renderExecutor(ctx) {
  return withLock(ctx.projectId, ctx.emit, () => render(ctx));
}

async function render({ projectId, meta, params, emit, signal }) {
  if (signal.aborted) throw new Error('cancelled');
  const cwd = projectDir(projectId);
  meta.scope = params.node ? 'node' : 'full';
  emit({ type: 'phase', phase: 'composing' });
  const project = getProject(projectId);
  if (!params.node) {
    const problems = validateChain(project);
    if (problems.length) throw new Error(`Render refused — the timeline must run from Start to Finish:\n• ${problems.join('\n• ')}`);
  }
  const plan = compose(project);
  const rs = renderSettings(project);
  meta.draft = !!params.draft;
  emit({ type: 'log', text: `Timeline: ${plan.items.filter((i) => i.kind === 'clip').length} video nodes, ${(plan.durationInFrames / plan.fps).toFixed(1)}s, ${plan.width}x${plan.height}@${plan.fps}` });
  for (const w of plan.warnings) emit({ type: 'log', text: `⚠ ${w}` });
  for (const c of plan.items) emit({ type: 'log', text: `  ${c.kind === 'transition' ? '↔' : '▶'} ${c.title || c.id}: ${c.kind === 'clip' ? c.video || 'no video' : c.style}${c.hasScene ? ' + generated scene' : ''}` });

  const args = ['remotion', 'render', 'src/index.ts', 'Main'];
  let rel;
  if (params.node) {
    const range = nodeRange(plan, params.node);
    if (!range) throw new Error('This node is not part of the timeline (is it connected, and is a transition placed between two video nodes?)');
    ensureDir(path.join(cwd, 'outputs/previews'));
    rel = `outputs/previews/${path.basename(params.node)}.mp4`;
    args.push(`${rel}.tmp.mp4`, `--frames=${range[0]}-${range[1]}`);
  } else {
    rel = `outputs/render-${meta.id}.mp4`;
    args.push(rel);
  }
  // quality: draft = half resolution, JPEG frames, higher CRF (much faster); otherwise the project's settings
  if (params.draft) args.push('--scale=0.5', '--image-format=jpeg', '--jpeg-quality=70', '--crf=30');
  else args.push(`--crf=${Math.min(51, Math.max(1, Number(rs.crf) || 18))}`);
  // Tag the video as Rec.709 (what Chrome's sRGB frames are). Untagged output is decoded with a guessed matrix/range, which crushes
  // shadows: dark haze, glows and gradients that the live preview shows vanish in the MP4.
  args.push('--color-space=bt709');
  // Headless Chromium. Settings → Hardware → "Launch headless Chromium with GPU flags" (off by default) renders every frame on the GPU through
  // Vulkan (the only GPU backend: with ANGLE/EGL the headless shell silently stays on the CPU). WebGL scenes (@remotion/three) always have a
  // software backend (swangle) as the fallback, which works without a GPU.
  const hw = project.settings?.hardware || {};
  let softGl = [];
  try {
    const sd = path.join(cwd, 'src/scenes');
    if (fs.existsSync(sd) && fs.readdirSync(sd).some((f) => /@remotion\/three/.test(fs.readFileSync(path.join(sd, f), 'utf8')))) softGl = [`--gl=${process.env.SCENEFLOW_GL || 'swangle'}`];
  } catch { /* no scenes yet */ }
  const gb = gpuBackend(); // Linux: Vulkan, macOS: Metal, Windows: Direct3D 11
  const gpuGl = hw.gpuChromium && gb ? [`--gl=${gb.gl}`] : [];
  if (hw.gpuChromium && !gb) emit({ type: 'log', text: `⚠ No GPU backend is known for this operating system (${process.platform}): rendering on the CPU.` });
  if (gpuGl.length) emit({ type: 'log', text: `Chromium GPU flags ON: ${gb.label} (--gl=${gb.gl}) (Settings → Hardware). If it is not available here (e.g. in Docker without --gpus and the graphics capability) the render is retried on the CPU automatically.` });
  else if (softGl.length) emit({ type: 'log', text: '3D scene detected: rendering with WebGL (swangle). 3D frames are slower than 2D.' });
  if (rs.concurrency) args.push(`--concurrency=${Math.max(1, Math.min(16, Number(rs.concurrency)))}`);
  emit({ type: 'log', text: `Output: ${params.draft ? 'DRAFT (half resolution)' : `${plan.width}x${plan.height}`} @ ${plan.fps}fps, CRF ${params.draft ? 30 : rs.crf}` });
  emit({ type: 'phase', phase: 'rendering' });
  const attempt = (argv) => new Promise((resolve, reject) => {
    const child = spawn('npx', argv, { cwd });
    const onData = (b) => {
      const s = b.toString();
      for (const line of s.split(/[\r\n]+/).filter(Boolean)) {
        const m = line.match(PROGRESS);
        if (m) { if (+m[3] > 0) emit({ type: 'progress', value: +m[2] / +m[3], label: `${m[1]} ${m[2]}/${m[3]}` }); continue; } // progress, not log spam
        emit({ type: 'log', text: line.slice(0, 300) });
      }
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.on('error', reject);
    signal.addEventListener('abort', () => child.kill('SIGTERM'));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Remotion render failed (exit ${code}). Open the terminal log above for the error.`))));
  });
  // EXPERIMENTAL (Settings → Hardware, off by default): encode the final MP4 with NVENC through the nvenv_compatibility folder.
  // Any problem, in preparing it or in the render itself, falls back to the normal CPU render automatically.
  let nv = null;
  if (hw.nvencFinal && !params.draft) {
    try {
      const c = await ensureCompat();
      if (c.ready) { nv = ['--binaries-directory=' + COMPAT_DIR, '--config=' + writeNvencConfig(cwd)]; emit({ type: 'log', text: `NVENC encoding ON (experimental): ${c.ffmpegVersion || 'ffmpeg'} from ${COMPAT_DIR}` }); }
      else emit({ type: 'log', text: `⚠ NVENC option skipped: ${c.error || 'the compatibility folder is not ready'}. Rendering on the CPU.` });
    } catch (e) { emit({ type: 'log', text: `⚠ NVENC option skipped: ${e.message}. Rendering on the CPU.` }); }
  } else if (hw.nvencFinal && params.draft) emit({ type: 'log', text: 'Draft render: NVENC option not used (drafts are small and fast on the CPU).' });
  // Attempts, most GPU first. A failure (or a cancel) moves down one step; the last step is always the plain CPU render.
  const tries = [];
  if (nv && gpuGl.length) tries.push({ label: `${gb.label} + NVENC`, extra: [...gpuGl, ...nv] });
  if (nv && !gpuGl.length) tries.push({ label: 'NVENC', extra: [...nv] });
  if (gpuGl.length) tries.push({ label: gb.label, extra: [...gpuGl] });
  tries.push({ label: tries.length ? 'CPU' : null, extra: [...softGl] });
  for (let i = 0; i < tries.length; i++) {
    try { await attempt([...args, ...tries[i].extra]); break; }
    catch (e) {
      if (signal.aborted || i === tries.length - 1) throw e;
      emit({ type: 'log', text: `⚠ The ${tries[i].label} render failed (${e.message.split('\n')[0]}). Retrying with ${tries[i + 1].label}…` });
    }
  }

  if (params.node) {
    fs.renameSync(path.join(cwd, `${rel}.tmp.mp4`), path.join(cwd, rel));
    emit({ type: 'file', path: rel, action: 'Preview' });
    return { output: rel, previews: [params.node] };
  }
  emit({ type: 'file', path: rel, action: 'Render' });

  // slice a preview per node out of the full render (fast, no second Remotion pass)
  emit({ type: 'phase', phase: 'slicing' });
  ensureDir(path.join(cwd, 'outputs/previews'));
  const previews = [];
  const useNvenc = !!hw.gpuEncode && await nvencAvailable();
  if (hw.gpuEncode) emit({ type: 'log', text: useNvenc ? 'Slicing node previews with NVENC (GPU).' : '⚠ GPU encoding is switched on but NVENC is not usable here: slicing on the CPU.' });
  for (const it of plan.items) {
    const r = nodeRange(plan, it.id); if (!r) continue;
    try {
      const slice = (codec) => exec('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(r[0] / plan.fps), '-t', String((r[1] - r[0] + 1) / plan.fps), '-i', path.join(cwd, rel),
        ...codec, '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', path.join(cwd, `outputs/previews/${path.basename(it.id)}.mp4`)]);
      if (useNvenc) await slice(NVENC).catch(async () => slice(await videoCodecArgs())); else await slice(await videoCodecArgs());
      previews.push(it.id);
    } catch (e) { emit({ type: 'log', text: `preview for ${it.id} failed: ${(e.stderr || e.message).slice(0, 200)}` }); }
  }
  emit({ type: 'log', text: `Sliced ${previews.length} node previews` });
  return { output: rel, previews };
}
