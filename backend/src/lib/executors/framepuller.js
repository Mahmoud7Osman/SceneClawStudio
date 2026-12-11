// "Single-Frame Puller" ToolBox node: renders ONE frame of the video as a picture, picked by a percentage of the video's length
// (0 = the first frame, 100 = the last one) -> frame = round(percent/100 × (frames − 1)).
// Its "input" port takes (a) the Finish node's Preview port: the WHOLE video, pulled once the full preview is done; or (b) a Video node's right-hand
// connection: that node only, pulled once its preview exists. The still is rendered by Remotion in headless Chrome (no editor / browser tab needed).
// result: { frame: { file (in Files → Videos), frame, frames, percent, scope } }; the engine puts the picture into the Media node wired to its output.
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { listRuns } from '../runs.js';
import { ensureDir, inDir } from '../fsx.js';
import { isMain, isVideo } from '../graph.js';
import { renderFrameStill, renderVideoStill } from '../frameStill.js';

export const clampPercent = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 50; };
// what its input port is wired to: { whole: true } (Finish → Preview) | { node } (a Video node's right-hand connection) | null
export function pullSource(project, node) {
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'input'); if (!e) return null;
  const src = project.nodes.find((n) => n.id === e.source); if (!src) return null;
  if (src.type === 'finish') return e.sourceHandle === 'preview' ? { whole: true, from: src } : null;
  return isMain(src) && isVideo(src) ? { node: src.id, from: src } : null;
}
const previewBusy = (pid) => listRuns(pid, { status: 'running' }).some((r) => r.kind === 'pipeline' || (r.kind === 'render' && r.scope !== 'node'));
const hasPrompt = (p, id) => p.edges.some((e) => e.target === id && !e.sourceHandle && p.nodes.find((n) => n.id === e.source)?.type === 'prompt');

export default async function framePullerExecutor({ projectId, meta, params, emit, signal }) {
  let p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'framepuller'); if (!node) throw new Error('Single-Frame Puller node not found.');
  meta.label = 'single frame';
  const src = pullSource(p, node); if (!src) throw new Error('Wire the Finish node\'s Preview port, or a Video node\'s right-hand connection, to its input.');
  const pe = p.edges.find((x) => x.target === node.id && x.targetHandle === 'in:percent' && x.sourceHandle === 'value'); const pv = pe && p.nodes.find((n) => n.id === pe.source && n.type === 'variable');
  if (pe && !pv) throw new Error('Wire a Variable (a whole number 0-100) to its percent input.');
  if (pv && !Number.isFinite(Number(pv.data?.value)) || pv && String(pv.data?.value ?? '').trim() === '') throw new Error(`The percent Variable holds “${pv.data?.value ?? ''}”, not a number from 0 to 100.`);
  const percent = clampPercent(pv ? Math.round(Number(pv.data.value)) : node.data?.percent); // a wired Variable wins over the typed value
  // the preview has to be finished first: wait while a preview generation / full render is still running
  let waited = false; const t0 = Date.now();
  while (previewBusy(projectId)) {
    if (signal?.aborted) throw new Error('cancelled'); if (Date.now() - t0 > 30 * 60 * 1000) throw new Error('the preview did not finish within 30 minutes.');
    if (!waited) { waited = true; emit({ type: 'log', text: 'Waiting for the preview to finish before pulling the frame…' }); }
    await new Promise((r) => setTimeout(r, 1500));
  }
  p = getProject(projectId);
  if (src.node) { // a Video node with agent work needs its scene (= its generated preview) first
    const scene = path.join(projectDir(projectId), 'src/scenes', `${src.node}.tsx`);
    if (hasPrompt(p, src.node) && !fs.existsSync(scene)) throw new Error(`“${src.from.data?.title || src.node}” has no generated preview yet: run Generate Preview first.`);
  }
  emit({ type: 'log', text: `Pulling the frame at ${percent}% of ${src.whole ? 'the whole video' : `“${src.from.data?.title || src.node}”`}…` });
  const r = src.whole ? await renderVideoStill({ projectId, percent, runId: meta.id, signal, emit }) : { path: await renderFrameStill({ projectId, node: src.node, percent, runId: meta.id, signal, emit }) };
  const dir = path.join(projectDir(projectId), 'videos'); ensureDir(dir);
  const name = `frame-${String(src.node || 'video').replace(/[^\w.-]+/g, '_')}-${String(percent).replace('.', '_')}pct-${Date.now().toString(36)}.png`;
  fs.copyFileSync(r.path, inDir(dir, name));
  emit({ type: 'log', text: `Saved ${name}${r.frame != null ? ` (frame ${r.frame} of ${r.frames})` : ''}.` });
  return { frame: { file: name, percent, frame: r.frame ?? null, frames: r.frames ?? null, scope: src.whole ? 'video' : src.node } };
}
