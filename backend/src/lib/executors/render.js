import { spawn, execFile } from 'node:child_process';
import { usesWebGl } from '../engines.js';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { getProject, projectDir } from '../storage.js';
import { compose, nodeRange, renderSettings, validateChain } from '../compose.js';
import { ensureDir } from '../fsx.js';
import { nvencAvailable, gpuBackend } from '../hardware.js';
import { COMPAT_DIR, ensureCompat, useCompat, writeNvencConfig } from '../nvenc-compat.js';
import { normalizeExport, isDirect, extOf, exportFile } from '../exporter.js';
import { remoteRender } from '../remoteclient.js';
import { getRenderPrefs } from '../renderprefs.js';
import { ensureHyperframes } from '../hyperframes/index.js';

const exec = promisify(execFile);
// One render at a time per project: renders share the generated manifest and are CPU-heavy.
const locks = new Map();
// signal: a job cancelled while it waits leaves the queue at once (the jobs behind it still wait for the one in front of it).
export async function withLock(key, emit, fn, signal) {
  const prev = locks.get(key);
  let release; const mine = new Promise((r) => { release = r; });
  const tail = (prev || Promise.resolve()).then(() => mine);
  locks.set(key, tail);
  try {
    if (prev) { emit({ type: 'phase', phase: 'queued' }); await untilFree(prev, signal); }
    if (signal?.aborted) throw new Error('cancelled');
    return await fn();
  } finally {
    release();
    // forget the queue only once everything up to this job has finished: a job cancelled while it waits must not drop the
    // lock while the job in front of it still holds it (the next job would then run beside it)
    tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  }
}
function untilFree(prev, signal) {
  if (!signal) return prev;
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('cancelled'));
    const stop = () => reject(new Error('cancelled')); signal.addEventListener('abort', stop, { once: true });
    prev.then(() => { signal.removeEventListener('abort', stop); resolve(); }, () => { signal.removeEventListener('abort', stop); resolve(); });
  });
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
  ctx.meta.scope = ctx.params.node ? 'node' : 'full'; // known while it waits in the queue: a queued node preview is not a full render
  return withLock(ctx.projectId, ctx.emit, () => render(ctx), ctx.signal);
}

async function render({ projectId, meta, params, emit, signal, child }) {
  if (signal.aborted) throw new Error('cancelled');
  const cwd = projectDir(projectId);
  meta.scope = params.node ? 'node' : 'full';
  emit({ type: 'phase', phase: 'composing' });
  const project = getProject(projectId);
  if (!params.node) {
    const problems = validateChain(project);
    if (problems.length) throw new Error(`Render refused — the timeline must run from Start to Finish:\n• ${problems.join('\n• ')}`);
  }
  await ensureHyperframes(project, cwd, { onLog: (text) => emit({ type: 'log', text }) }); // Hyperframe nodes: compiled pages up to date
  const plan = compose(project);
  meta.width = plan.width; meta.height = plan.height; meta.fps = plan.fps; // shown by $$runtime_status$$
  const rs = renderSettings(project);
  meta.draft = !!params.draft;
  // Export settings (format, quality, size controls) come from the Render dialog. Drafts and per-node previews are always plain MP4.
  // A trigger (Start / webhook) sends no export settings: it follows the ones remembered in the Render dialog (like Remote Rendering below).
  const ex = params.node || params.draft ? null : normalizeExport(params.export || (params.remote === undefined ? getRenderPrefs().export : undefined), rs.crf);
  const direct = !ex || isDirect(ex); // direct: Remotion writes the final file itself; otherwise it writes a near-lossless master that ffmpeg then encodes
  if (ex) { meta.format = ex.format; meta.quality = ex.quality; }
  // Remote rendering ("Remote Rendering" in the Render dialog): the pixels are made by another server, everything else is this same run.
  // A per-node preview is never offloaded; a trigger (Start / webhook) without its own choice follows the choice remembered in the dialog.
  if (!params.node && (params.remote ?? !!getRenderPrefs().export?.remote)) {
    emit({ type: 'log', text: `Timeline: ${plan.items.filter((i) => i.kind === 'clip').length} video nodes, ${(plan.durationInFrames / plan.fps).toFixed(1)}s, ${plan.width}x${plan.height}@${plan.fps}` });
    for (const w of plan.warnings) emit({ type: 'log', text: `${w}` });
    return remoteRender({ projectId, meta, params, emit, signal });
  }
  emit({ type: 'log', text: `Timeline: ${plan.items.filter((i) => i.kind === 'clip').length} video nodes, ${(plan.durationInFrames / plan.fps).toFixed(1)}s, ${plan.width}x${plan.height}@${plan.fps}` });
  for (const w of plan.warnings) emit({ type: 'log', text: `${w}` });
  for (const c of plan.items) emit({ type: 'log', text: `  ${c.kind === 'transition' ? 'transition' : 'clip'} ${c.title || c.id}: ${c.kind === 'clip' ? c.video || 'no video' : c.style}${c.hasScene ? ' + generated scene' : ''}` });

  const args = ['remotion', 'render', 'src/index.ts', 'Main'];
  let rel, finalRel;
  if (params.node) {
    const range = nodeRange(plan, params.node);
    if (!range) throw new Error('This node is not part of the timeline (is it connected, and is a transition placed between two video nodes?)');
    ensureDir(path.join(cwd, 'outputs/previews'));
    rel = `outputs/previews/${path.basename(params.node)}.mp4`;
    args.push(`${rel}.tmp.mp4`, `--frames=${range[0]}-${range[1]}`);
  } else {
    finalRel = `outputs/render-${meta.id}.${ex ? extOf(ex.format) : 'mp4'}`;
    rel = direct ? finalRel : ex.keepMaster ? `outputs/render-${meta.id}.master.mp4` : `outputs/.master-${meta.id}.mp4`;
    args.push(rel);
  }
  // quality: draft = half resolution, JPEG frames, higher CRF (much faster); otherwise the project's settings
  if (params.draft) args.push('--scale=0.5', '--image-format=jpeg', '--jpeg-quality=70', '--crf=30');
  else if (!ex) args.push(`--crf=${Math.min(51, Math.max(1, Number(rs.crf) || 18))}`); // per-node preview
  else if (direct) args.push(`--crf=${ex.crf}`, `--x264-preset=${ex.speed}`, `--audio-bitrate=${ex.audioKbps}k`);
  else args.push('--crf=12', '--x264-preset=veryfast'); // master: visually lossless, encoded once more by ffmpeg below
  // Tag the video as Rec.709 (what Chrome's sRGB frames are). Untagged output is decoded with a guessed matrix/range, which crushes
  // shadows: dark haze, glows and gradients that the live preview shows vanish in the MP4.
  args.push('--color-space=bt709');
  // Headless Chromium. Render video → Hardware acceleration → "Launch headless Chromium with GPU flags" (off by default) renders every frame on the GPU through
  // Vulkan (the only GPU backend: with ANGLE/EGL the headless shell silently stays on the CPU). WebGL scenes (@remotion/three) always have a
  // software backend (swangle) as the fallback, which works without a GPU.
  const hw = getRenderPrefs().hardware || {}; // app-wide (on a remote render job: THIS computer's own choice)
  const softGl = usesWebGl(cwd, project) ? [`--gl=${process.env.SCENECLAW_GL || 'swangle'}`] : []; // WebGL scenes (@remotion/three, react-three-fiber, the ThreeD node's ../three helpers)
  const gb = gpuBackend(); // Linux: Vulkan, macOS: Metal, Windows: Direct3D 11
  const gpuGl = hw.gpuChromium && gb ? [`--gl=${gb.gl}`] : [];
  if (hw.gpuChromium && !gb) emit({ type: 'log', text: `No GPU backend is known for this operating system (${process.platform}): rendering on the CPU.` });
  if (gpuGl.length) emit({ type: 'log', text: `Chromium GPU flags ON: ${gb.label} (--gl=${gb.gl}) (Render video → Hardware acceleration). If it is not available here (e.g. in Docker without --gpus and the graphics capability) the render is retried on the CPU automatically.` });
  else if (softGl.length) emit({ type: 'log', text: '3D scene detected: rendering with WebGL (swangle). 3D frames are slower than 2D.' });
  if (rs.concurrency) args.push(`--concurrency=${Math.max(1, Math.min(16, Number(rs.concurrency)))}`);
  emit({ type: 'log', text: `Output: ${params.draft ? 'DRAFT (half resolution)' : `${plan.width}x${plan.height}`} @ ${plan.fps}fps, CRF ${params.draft ? 30 : direct ? (ex?.crf ?? rs.crf) : '12 (master)'}${direct ? '' : ` → ${ex.format} export afterwards`}` });
  // With an export step the run's progress bar is 0–80% rendering, 80–100% encoding.
  const scale = direct ? 1 : 0.8;
  emit({ type: 'phase', phase: 'rendering' });
  // Remotion reports two counters (Rendered x/y and Encoded x/y, or Stitched x/y) that run side by side: the bar combines them, 75%
  // rendering + 25% encoding, so it never jumps back when encoding starts. It never goes back across a GPU→CPU retry either (best), and it
  // is sent at most every 400 ms or 1% (one event per frame made thousands of stored and streamed events per render).
  let best = 0; let sentAt = 0; let sentV = -1;
  const attempt = (argv) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('cancelled'));
    const child = spawn('npx', argv, { cwd }); const done = { rendered: 0, encoded: 0 };
    const onData = (b) => {
      const s = b.toString();
      for (const line of s.split(/[\r\n]+/).filter(Boolean)) {
        const m = line.match(PROGRESS);
        if (m) { // progress, not log spam
          if (+m[3] > 0) {
            const f = Math.min(1, +m[2] / +m[3]); if (m[1] === 'Rendered') done.rendered = f; else done.encoded = f;
            best = Math.max(best, scale * (0.75 * done.rendered + 0.25 * done.encoded)); const now = Date.now();
            if (best - sentV >= 0.01 || now - sentAt >= 400 || f === 1) { sentV = best; sentAt = now; emit({ type: 'progress', value: best, label: `${m[1]} ${m[2]}/${m[3]}` }); }
          }
          continue;
        }
        emit({ type: 'log', text: line.slice(0, 300) });
      }
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    const kill = () => child.kill('SIGTERM');
    signal.addEventListener('abort', kill, { once: true });
    child.on('error', (e) => { signal.removeEventListener('abort', kill); reject(e); });
    child.on('close', (code) => { signal.removeEventListener('abort', kill); return code === 0 ? resolve() : reject(new Error(`Remotion render failed (exit ${code}). Open the terminal log above for the error.`)); });
  });
  // EXPERIMENTAL (Settings → Hardware, off by default): encode the final MP4 with NVENC through the nvenv_compatibility folder.
  // Any problem, in preparing it or in the render itself, falls back to the normal CPU render automatically.
  let nv = null; let releaseCompat = () => {};
  if (hw.nvencFinal && !params.draft) {
    try {
      const c = await ensureCompat();
      if (signal.aborted) throw new Error('cancelled');
      if (c.ready) { releaseCompat = useCompat(); nv = ['--binaries-directory=' + COMPAT_DIR, '--config=' + writeNvencConfig(cwd)]; emit({ type: 'log', text: `NVENC encoding ON (experimental): ${c.ffmpegVersion || 'ffmpeg'} from ${COMPAT_DIR}` }); }
      else emit({ type: 'log', text: `NVENC option skipped: ${c.error || 'the compatibility folder is not ready'}. Rendering on the CPU.` });
    } catch (e) { if (signal.aborted) throw e; emit({ type: 'log', text: `NVENC option skipped: ${e.message}. Rendering on the CPU.` }); }
  } else if (hw.nvencFinal && params.draft) emit({ type: 'log', text: 'Draft render: NVENC option not used (drafts are small and fast on the CPU).' });
  // Attempts, most GPU first. A failure (or a cancel) moves down one step; the last step is always the plain CPU render.
  const tries = [];
  if (nv && gpuGl.length) tries.push({ label: `${gb.label} + NVENC`, extra: [...gpuGl, ...nv] });
  if (nv && !gpuGl.length) tries.push({ label: 'NVENC', extra: [...nv] });
  if (gpuGl.length) tries.push({ label: gb.label, extra: [...gpuGl] });
  tries.push({ label: tries.length ? 'CPU' : null, extra: [...softGl] });
  try {
    for (let i = 0; i < tries.length; i++) {
      try { await attempt([...args, ...tries[i].extra]); break; }
      catch (e) {
        if (signal.aborted || i === tries.length - 1) throw e;
        emit({ type: 'log', text: `The ${tries[i].label} render failed (${e.message.split('\n')[0]}). Retrying with ${tries[i + 1].label}…` });
      }
    }
  } finally { releaseCompat(); }

  if (params.node) {
    fs.renameSync(path.join(cwd, `${rel}.tmp.mp4`), path.join(cwd, rel));
    emit({ type: 'file', path: rel, action: 'Preview' });
    return { output: rel, previews: [params.node] };
  }
  if (direct) emit({ type: 'file', path: rel, action: 'Render' });

  // slice a preview per node out of the full render (fast, no second Remotion pass)
  emit({ type: 'phase', phase: 'slicing' });
  ensureDir(path.join(cwd, 'outputs/previews'));
  const previews = [];
  const useNvenc = !!hw.gpuEncode && await nvencAvailable();
  if (hw.gpuEncode) emit({ type: 'log', text: useNvenc ? 'Slicing node previews with NVENC (GPU).' : 'GPU encoding is switched on but NVENC is not usable here: slicing on the CPU.' });
  for (const it of plan.items) {
    if (signal.aborted) throw new Error('cancelled');
    const r = nodeRange(plan, it.id); if (!r) continue;
    try {
      const slice = (codec) => exec('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(r[0] / plan.fps), '-t', String((r[1] - r[0] + 1) / plan.fps), '-i', path.join(cwd, rel),
        ...codec, '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', path.join(cwd, `outputs/previews/${path.basename(it.id)}.mp4`)], { signal });
      if (useNvenc) await slice(NVENC).catch(async () => slice(await videoCodecArgs())); else await slice(await videoCodecArgs());
      previews.push(it.id);
    } catch (e) { if (signal.aborted) throw new Error('cancelled'); emit({ type: 'log', text: `preview for ${it.id} failed: ${(e.stderr || e.message).slice(0, 200)}` }); }
  }
  emit({ type: 'log', text: `Sliced ${previews.length} node previews` });
  if (direct) return { output: rel, previews, bytes: fs.statSync(path.join(cwd, rel)).size };
  if (signal.aborted) throw new Error('cancelled');

  // Export: encode the master into the chosen format. A failed export keeps the master so the (long) render is not lost.
  emit({ type: 'phase', phase: 'exporting' });
  const masterBytes = fs.statSync(path.join(cwd, rel)).size;
  let res;
  try { res = await exportFile({ input: path.join(cwd, rel), output: path.join(cwd, finalRel), ex, emit, signal, onProgress: (v) => emit({ type: 'progress', value: 0.8 + 0.2 * v, label: `Encoding ${Math.round(v * 100)}%` }) }); }
  catch (e) {
    if (signal.aborted) { if (!ex.keepMaster) fs.rmSync(path.join(cwd, rel), { force: true }); throw e; } // cancelled: the hidden master is not wanted
    // A failed export keeps the master so the (long) render is not lost: under a visible name, listed in the run's files
    let kept = rel;
    if (!ex.keepMaster) { kept = `outputs/render-${meta.id}.master.mp4`; try { fs.renameSync(path.join(cwd, rel), path.join(cwd, kept)); } catch { kept = rel; } }
    emit({ type: 'file', path: kept, action: 'Master' });
    emit({ type: 'log', text: `The export failed. The rendered master was kept: ${kept}` }); throw e;
  }
  emit({ type: 'file', path: finalRel, action: 'Render' });
  emit({ type: 'log', text: `Final file: ${(res.bytes / 1048576).toFixed(1)} MB (master ${(masterBytes / 1048576).toFixed(1)} MB, ${(100 * res.bytes / masterBytes).toFixed(0)}%)` });
  const out = { output: finalRel, previews, bytes: res.bytes, masterBytes };
  if (ex.keepMaster) { emit({ type: 'file', path: rel, action: 'Master' }); out.master = rel; } else fs.rmSync(path.join(cwd, rel), { force: true });
  return out;
}
