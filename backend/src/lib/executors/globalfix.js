// Whole-video changes, started from the Video section (not from one node). Every node's scene agent revises its own scene.
// params: { mode: 'suggest' | 'framefix', seconds?: time in the WHOLE video, concurrency?,
//   suggest : feedback, includeFrame?, agents?: [ids], models?, efforts?   (like a node's Suggest changes, applied to every node)
//   framefix: detectModel, detectEffort?, fixModel, fixEffort?, note?  (the frame at `seconds` is reviewed; every node is fixed by its own engine's worker agent, never the Visual Design Agent) }
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { listAgents } from '../agents.js';
import { engineWorker, SCENE_ENGINES } from '../engines.js';
import { nodeTitle } from '../graph.js';
import { renderVideoStill } from '../frameStill.js';
import { ensureDir } from '../fsx.js';
import { detectFrame, pickModel, mmss, NO_ISSUES } from './framefix.js';

const GLOBAL = 'This request comes from the WHOLE-VIDEO view: it is a GLOBAL change for the whole video, sent to every node. Apply it in THIS node wherever it is relevant, consistently with the other nodes; if nothing in this node is concerned, change nothing and say so.';

// a picture already taken (only a PNG inside this project's outputs/frames/): { path, frame, fps, node?, nodeSeconds? } like renderVideoStill gives
function storedFrame(cwd, p, seconds) {
  const f = path.resolve(cwd, String(p.framePath || ''));
  if (!f.startsWith(path.join(cwd, 'outputs/frames') + path.sep) || !f.endsWith('.png') || !fs.existsSync(f)) return null;
  const fps = Number(p.frameFps) > 0 ? Number(p.frameFps) : 30;
  return { path: f, frame: Math.round(seconds * fps), fps, node: typeof p.frameNode === 'string' && p.frameNode ? p.frameNode : undefined, nodeSeconds: p.frameNodeSeconds != null && Number.isFinite(+p.frameNodeSeconds) ? +p.frameNodeSeconds : null };
}

export default async function globalfixExecutor({ projectId, meta, params, emit, child, signal }) {
  const project = getProject(projectId); const cwd = projectDir(projectId);
  const framefix = params.mode === 'framefix';
  let seconds = params.seconds == null || params.seconds === '' ? null : +params.seconds;
  if (seconds != null && (!Number.isFinite(seconds) || seconds < 0)) throw new Error('Pick a valid time in the video.');
  if (framefix && seconds == null) throw new Error('Pick the frame to review.');
  if (!framefix && !String(params.feedback || '').trim()) throw new Error('Describe the change.');
  const scenes = listAgents().filter((a) => a.enabled !== false && a.producesScene);
  if (!scenes.length) throw new Error('No enabled agent writes scenes (enable the Remotion Agent in Settings → Agents).');
  Object.assign(meta, { mode: framefix ? 'framefix' : 'suggest', frameAt: seconds ?? undefined, label: framefix ? `Whole-video frame fix · ${mmss(seconds)}` : 'Whole-video change', ...(framefix ? {} : { feedback: String(params.feedback).trim().slice(0, 500) }) });

  // the frame (frame fix always; suggest only with "include frame")
  let frame = null;
  const stored = !framefix && seconds != null && params.includeFrame && params.framePath ? storedFrame(cwd, params, seconds) : null; // the picture taken when the change was added to a fix list: no new render
  if (stored) { frame = stored; emit({ type: 'file', path: path.relative(cwd, frame.path), action: 'Frame' }); }
  else if (seconds != null && (framefix || params.includeFrame)) {
    emit({ type: 'phase', phase: 'rendering-frame' }); emit({ type: 'progress', value: 0.03, label: 'rendering the frame' });
    try {
      frame = await renderVideoStill({ projectId, seconds, runId: meta.id, signal, emit }); emit({ type: 'file', path: path.relative(cwd, frame.path), action: 'Frame' });
      // a time past the end is clamped to the last frame: the label, the findings and the agents' prompt name the frame really reviewed
      const at = frame.frame / frame.fps; if (Math.abs(at - seconds) > 1 / frame.fps) { emit({ type: 'log', text: `${mmss(seconds)} is past the end of the video: the last frame (${mmss(at)}) is used.` }); seconds = at; meta.frameAt = at; if (framefix) meta.label = `Whole-video frame fix · ${mmss(at)}`; }
    }
    catch (e) { if (framefix || signal?.aborted) throw e; emit({ type: 'log', text: `Could not render the frame, continuing without it: ${e.message}` }); }
  }
  const on = frame?.node && project.nodes.find((n) => n.id === frame.node);
  const where = frame ? `the frame at ${mmss(seconds)} of the whole video${on ? `, which shows node "${nodeTitle(on)}" (${mmss(frame.nodeSeconds)} into that node)` : ''}` : '';
  const frameNote = frame ? `${params.frameNote && stored ? params.frameNote : `This image is ${where}, rendered as the viewer sees it.`} It may come from ANOTHER node than yours: use it to understand the problem, then fix the same kind of problem in this node's own scene wherever it occurs.` : undefined;

  let feedback; let models = params.models || {}; let efforts = params.efforts || {}; const sceneIds = new Set(scenes.map((a) => a.id)); let agents = (Array.isArray(params.agents) && params.agents.length ? params.agents : [...sceneIds]).filter((id) => sceneIds.has(id)); // the Visual Design Agent (or any non-scene agent) never takes part in a change
  if (framefix) {
    const detectModel = pickModel(params.detectModel, 'sonnet'); const fixModel = pickModel(params.fixModel, 'opus');
    Object.assign(meta, { detectModel, fixModel });
    emit({ type: 'phase', phase: 'detecting' }); emit({ type: 'progress', value: 0.1, label: `${detectModel} is inspecting the frame` });
    const sceneRel = !on ? null : on.data?.engine === 'hyperframes' && fs.existsSync(path.join(cwd, 'hyperframes', `${on.id}.html`)) ? `hyperframes/${on.id}.html` : fs.existsSync(path.join(cwd, 'src/scenes', `${on.id}.tsx`)) ? `src/scenes/${on.id}.tsx` : null; // the source the detector should read
    const findings = await detectFrame({ cwd, framePath: frame.path, what: where, sceneRels: sceneRel ? [sceneRel] : [], note: params.note, model: detectModel, effort: params.detectEffort, signal, emit });
    if (!findings) throw new Error('The detector returned no findings.');
    ensureDir(path.join(cwd, 'outputs/framefix'));
    const rel = `outputs/framefix/video-${meta.id}.md`;
    fs.writeFileSync(path.join(cwd, rel), `# Whole-video frame review · ${mmss(seconds)}\n\nDetector: ${detectModel}${params.detectEffort ? ` / ${params.detectEffort}` : ''}${on ? ` · node "${nodeTitle(on)}"` : ''}\n\n![frame](../frames/${path.basename(frame.path)})\n\n${findings}\n`);
    emit({ type: 'file', path: rel, action: 'Findings' }); emit({ type: 'text', text: `## Findings (${detectModel})\n\n${findings}` });
    meta.findings = rel;
    if (findings.startsWith(NO_ISSUES)) { emit({ type: 'text', text: 'The detector found no problems in this frame: nothing to fix.', final: true }); emit({ type: 'progress', value: 1, label: 'no problems' }); return { output: rel, clean: true }; }
    feedback = `## Frame review findings (whole video)\n${GLOBAL}\nA reviewer (${detectModel}) looked at ${where} and found these problems:\n\n${findings}\n\n` +
      'Fix the CAUSE wherever the same problem occurs in THIS node (the same element, style, layout or animation), so it holds for the whole node. Keep everything that is not broken unchanged.' +
      (params.note?.trim() ? `\nThe user's focus: ${params.note.trim()}` : '');
    const all = listAgents(); // one worker per engine (Remotion / ThreeD / Manim), each on the nodes of its engine: no choice, no Visual Design Agent
    agents = ['remotion', ...SCENE_ENGINES].map((e) => engineWorker(all, e)).filter(Boolean).map((a) => a.id); models = Object.fromEntries(agents.map((id) => [id, fixModel])); efforts = params.fixEffort ? Object.fromEntries(agents.map((id) => [id, params.fixEffort])) : {};
  } else feedback = `${GLOBAL}\n\n${String(params.feedback).trim()}`;

  emit({ type: 'phase', phase: 'fixing' }); emit({ type: 'progress', value: framefix ? 0.3 : 0.1, label: 'every node is being revised' });
  const base = framefix ? 0.3 : 0.1;
  const r = await child({ kind: 'pipeline', label: framefix ? 'Whole-video frame fix' : 'Whole-video change',
    params: { scope: 'all', agents, skipUnchanged: false, feedback, render: 'none', concurrency: params.concurrency, models, efforts,
      ...(frame ? { framePath: path.relative(cwd, frame.path), frameNote } : {}), ...(framefix ? { anyModel: true } : {}) },
    onProgress: (e) => emit({ type: 'progress', value: base + (1 - base) * (e.value || 0), label: e.label }) });
  if (r.status !== 'done') throw new Error(r.error || r.status);
  emit({ type: 'text', text: framefix ? `Every node was revised with these findings (${meta.findings}).` : 'Every node was revised.', final: true });
  emit({ type: 'progress', value: 1, label: 'done' });
  return { output: meta.findings, pipelineRun: r.id };
}
