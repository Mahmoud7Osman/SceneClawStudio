// Renders ONE frame of a node (video + scene + overlays composited, as in the final render) to a PNG, for the "Include frame" option of
// Suggest changes. seconds = time from the START of the node. Output: <project>/outputs/frames/<node>-<run>.png (absolute path returned).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { getProject, projectDir } from './storage.js';
import fs from 'node:fs';
import { compose, nodeRange, templatePlan, manifestSource, writePlatformFiles, checkScene } from './compose.js';
import { templateCode, templateSeconds, writeTemplateScene } from './template.js';
import { withLock } from './executors/render.js';
import { ensureDir } from './fsx.js';
import { usesWebGl } from './engines.js';
import { ensureHyperframes } from './hyperframes/index.js';

// A still cancelled while it waited for the lock must not render (and must give the lock back at once).
const live = (signal) => { if (signal?.aborted) throw new Error('cancelled'); };

// A Template node is not on the timeline: its scene is played alone through a one-item manifest (under the project's render lock, then the timeline manifest is restored).
async function templateStill({ projectId, template, seconds, runId, signal, emit = () => {} }) {
  const cwd = projectDir(projectId);
  return withLock(projectId, emit, async () => {
    live(signal);
    const project = getProject(projectId); const node = project.nodes.find((n) => n.id === template && n.type === 'template');
    const t = node && templateCode(node.data || {}); if (!t) throw new Error('the template has no code');
    const sceneId = `tpl-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const err = await writeTemplateScene(cwd, project, sceneId, t); if (err) throw new Error(`the template does not compile: ${err}`); // a Hyperframe clip is compiled first
    const plan = templatePlan(project, sceneId, 'Template', templateSeconds(node.data || {}));
    writePlatformFiles(cwd, project); ensureDir(path.join(cwd, 'src/generated'));
    fs.writeFileSync(path.join(cwd, 'src/generated/manifest.ts'), manifestSource(project, plan).src);
    const frame = Math.min(plan.durationInFrames - 1, Math.max(0, Math.round(seconds * plan.fps)));
    try { return await still(cwd, `${path.basename(template)}-${runId || Date.now()}`, frame, signal); } finally { compose(project); }
  }, signal);
}
function still(cwd, name, frame, signal) {
  ensureDir(path.join(cwd, 'outputs/frames')); const rel = `outputs/frames/${name}.png`;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('cancelled')); // an abort listener added after the abort never fires
    const child = spawn('npx', ['remotion', 'still', 'src/index.ts', 'Main', rel, `--frame=${frame}`, '--color-space=bt709', ...(usesWebGl(cwd, getProject(path.basename(cwd))) ? [`--gl=${process.env.SCENECLAW_GL || 'swangle'}`] : [])], { cwd });
    let err = ''; child.stderr.on('data', (b) => { err = (err + b).slice(-400); });
    child.on('error', reject);
    const kill = () => child.kill('SIGTERM'); signal?.addEventListener('abort', kill, { once: true });
    child.on('close', (code) => { signal?.removeEventListener('abort', kill); if (signal?.aborted) return reject(new Error('cancelled')); code === 0 ? resolve(path.join(cwd, rel)) : reject(new Error(`remotion still failed (exit ${code}) ${err.trim().split('\n').pop()}`)); });
  });
}

export async function renderFrameStill({ projectId, node, seconds, percent, runId, signal, template, emit = () => {} }) {
  if (template) return templateStill({ projectId, template, seconds, runId, signal, emit });
  const cwd = projectDir(projectId);
  // compose() rewrites Main.tsx / the manifest: hold the project's render lock so a running render or template still
  // never bundles files that changed under it.
  return withLock(projectId, emit, () => timelineStill({ projectId, node, seconds, percent, runId, signal, cwd }), signal);
}
async function timelineStill({ projectId, node, seconds, percent, runId, signal, cwd }) {
  live(signal);
  await ensureHyperframes(getProject(projectId), cwd);
  const plan = compose(getProject(projectId));
  const range = nodeRange(plan, node); const it = plan.items.find((i) => i.id === node);
  if (!range || !it) throw new Error('this node is not part of the timeline');
  // seconds count from the node's own first frame (it.from). nodeRange pads a transition with 1 s of context on each side, so it is not the base.
  // percent (0-100) of the node's own length: 0 = its first frame, 100 = its last one
  const off = Number.isFinite(percent) ? Math.round((Math.min(100, Math.max(0, percent)) / 100) * Math.max(0, it.duration - 1)) : Math.max(0, Math.round(seconds * plan.fps));
  const frame = Math.max(range[0], Math.min(range[1], it.from + off));
  const file = await still(cwd, `${path.basename(node)}-${runId || Date.now()}`, frame, signal);
  return file;
}

// Whole-video frame (Video section): seconds = time from the start of the WHOLE video. Also says which video node is on screen then.
export async function renderVideoStill({ projectId, seconds, percent, runId, signal, emit = () => {} }) {
  const cwd = projectDir(projectId);
  return withLock(projectId, emit, async () => {
    live(signal);
    await ensureHyperframes(getProject(projectId), cwd);
    const plan = compose(getProject(projectId));
    // percent (0-100) of the WHOLE video: 0 = the first frame, 100 = the last one
    const frame = Number.isFinite(percent) ? Math.round((Math.min(100, Math.max(0, percent)) / 100) * (plan.durationInFrames - 1)) : Math.min(plan.durationInFrames - 1, Math.max(0, Math.round(seconds * plan.fps)));
    const it = plan.items.find((i) => i.kind === 'clip' && frame >= i.from && frame < i.from + i.duration) || plan.items.find((i) => frame >= i.from && frame < i.from + i.duration);
    const file = await still(cwd, `video-${runId || Date.now()}`, frame, signal);
    return { path: file, frame, frames: plan.durationInFrames, fps: plan.fps, node: it?.id, nodeSeconds: it ? (frame - it.from) / plan.fps : null };
  }, signal);
}
