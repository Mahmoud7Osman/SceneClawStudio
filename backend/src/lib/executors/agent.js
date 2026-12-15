import fs from 'node:fs';
import path from 'node:path';
import { getAgent } from '../agents.js';
import { getProject, projectDir } from '../storage.js';
import { buildPromptParts, nodeHash } from '../context.js';
import { runClaude, pickEffort } from '../claude.js';
import { checkScene, planTimeline, writePlatformFiles } from '../compose.js';
import { renderManim } from '../manim.js';
import { renderFrameStill } from '../frameStill.js';
import { FRAME_MODELS } from './framefix.js';
import { snapshot, listVersions } from '../history.js';
import { VDA_MAX_PRECISION_PROMPT } from '../vdaPrecision.js';
import { REMOTION_CRASH_PROOF_PROMPT } from '../sceneRules.js';
import { agentEngine } from '../engines.js';
import { expectedMs, runTracker } from '../progress.js';
import { acquireLock, onRunInterrupted } from '../runs.js';
import { checkModelPaths, assetServerMcp } from '../threed/index.js';
import { hfSource, hfCompiled, lintHf, compileHf, runtimeCheckHf } from '../hyperframes/index.js';

// Put a backed-up scene back (failed, cancelled or interrupted run). A different file in its place (the failed attempt) is kept in
// .failed-scenes/ for inspection, outside src/scenes so it is never compiled into the timeline.
function restoreScene(cwd, sceneFile, backup, tag, log) {
  if (!fs.existsSync(backup)) return;
  try {
    if (fs.existsSync(sceneFile)) {
      if (fs.readFileSync(sceneFile).equals(fs.readFileSync(backup))) { fs.rmSync(backup, { force: true }); return; } // nothing changed
      const failed = path.join(cwd, '.failed-scenes', `${tag}${path.extname(sceneFile)}`);
      fs.mkdirSync(path.dirname(failed), { recursive: true });
      fs.renameSync(sceneFile, failed);
      log(`restored the previous scene; the failed attempt was kept as ${path.relative(cwd, failed)}`);
    } else log('restored the previous scene');
    fs.renameSync(backup, sceneFile);
  } catch (e) { log(`could not restore the previous scene: ${e.message} (it is in ${path.relative(cwd, backup)})`); }
}
const sceneFileOf = (cwd, node, ext) => (ext === 'py' ? path.join(cwd, 'manim', `${node}.py`) : ext === 'html' ? hfSource(cwd, node) : path.join(cwd, 'src/scenes', `${node}.tsx`));
// Backend restarted mid-run: the run's backup (.prev-scenes/<node>.<run>.<ext>) is put back, so the node does not lose its scene.
onRunInterrupted((m) => {
  if (m.kind !== 'agent') return;
  let cwd; try { cwd = projectDir(m.projectId); } catch { return; }
  const dir = path.join(cwd, '.prev-scenes'); if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir)) {
    const i = f.indexOf(`.${m.id}.`); if (i <= 0) continue;
    const node = f.slice(0, i); const ext = f.slice(i + m.id.length + 2);
    restoreScene(cwd, sceneFileOf(cwd, node, ext), path.join(dir, f), `${node}-${m.id}`, (t) => console.log(`[agent ${m.id}] ${t}`));
    if (ext === 'html') compileHf(cwd, node).catch((e) => console.log(`[agent ${m.id}] could not recompile ${node}: ${e.message}`)); // the restored composition is what plays again
  }
});

const project0 = (pid, node) => !!getProject(pid).nodes.find((n) => n.id === node)?.data?.clipId;

export default async function agentExecutor({ projectId, meta, params, emit: rawEmit, signal }) {
  const agent = getAgent(params.agent);
  if (!agent) throw new Error('unknown agent');
  if (project0(projectId, params.node)) throw new Error('This node is a SceneClaw clip: clips never invoke agents. Edit the original node and save it as a new clip instead.');
  // Live progress: an estimate from this agent's usual duration plus milestones (see lib/progress.js), emitted every 1.5s so the bar and its label keep moving.
  const tracker = runTracker(expectedMs(projectId, { kind: 'agent', agent })); let lastP = -1, lastL = '';
  const emit = (e) => { if (e.type === 'phase') tracker.phase(e.phase); if (e.type === 'file' && /^(src\/scenes|manim|hyperframes)\//.test(e.path || '')) tracker.wrote(); rawEmit(e); };
  const beat = () => { const p = tracker.tick(); if (Math.abs(p.value - lastP) >= 0.005 || p.label.split(' · ')[0] !== lastL) { lastP = p.value; lastL = p.label.split(' · ')[0]; rawEmit({ type: 'progress', value: p.value, label: p.label }); } };
  const heartbeat = setInterval(beat, 1500); beat();
  let unlock = () => {};
  try {
  // anyModel: Frame fix lets the user pick the fixing model from FRAME_MODELS, beyond the agent's own list
  const model = agent.models.some((m) => m.id === params.model) || (params.anyModel && FRAME_MODELS.includes(params.model)) ? params.model : agent.defaultModel;
  meta.model = model;
  const project = getProject(projectId);
  const cwd = projectDir(projectId);
  if (agent.engine === 'three' || agent.engine === 'hyperframes') writePlatformFiles(cwd, project, { prune: false }); // ThreeD: ../three/* and glb/…; Hyperframe: src/HyperFrame.tsx and the assets links, before the file is checked
  meta.template = params.template; meta.feedback = params.feedback; meta.feedbackAt = params.feedbackAt; meta.includeFrame = !!params.includeFrame;
  meta.inputHash = nodeHash(project, project.nodes.find((n) => n.id === params.node) || {});
  const manim = agent.engine === 'manim'; const hfx = agent.engine === 'hyperframes'; const ext = manim ? 'py' : hfx ? 'html' : 'tsx'; // Manim agent: manim/<node>.py, rendered to a video by SceneClaw; Hyperframe Agent: hyperframes/<node>.html, compiled to a Remotion scene
  const sceneFile = sceneFileOf(cwd, params.node, ext);
  // One scene run per scene file at a time: two runs on the same node would overwrite each other's scene and backup.
  if (agent.producesScene) unlock = await acquireLock(`scene:${sceneFile}`, { signal, emit });
  emit({ type: 'phase', phase: 'building-context' });
  // "Include frame" (Suggest changes): only for ONE single frame (a time without an end). A failed capture never blocks the revision.
  let framePath;
  // Frame fix already rendered the frame: reuse it (only a PNG inside this project's outputs/frames/)
  if (params.framePath) { const f = path.resolve(cwd, String(params.framePath)); if (f.startsWith(path.join(cwd, 'outputs/frames') + path.sep) && f.endsWith('.png') && fs.existsSync(f)) framePath = f; }
  if (!framePath && params.includeFrame && params.feedback && params.feedbackAt && Number.isFinite(+params.feedbackAt.start) && !(+params.feedbackAt.end > +params.feedbackAt.start)) {
    try { emit({ type: 'log', text: 'Rendering the selected frame for the agent…' }); framePath = await renderFrameStill({ projectId, node: params.node, template: params.template, seconds: +params.feedbackAt.start, runId: meta.id, signal , emit }); emit({ type: 'file', path: path.relative(cwd, framePath), action: 'Frame' }); }
    catch (e) { if (signal?.aborted) throw e; emit({ type: 'log', text: `Could not render the frame, continuing without it: ${e.message}` }); }
  }
  const { stable, volatile: prompt } = buildPromptParts(project, params.node, agent.id, { feedback: params.feedback, feedbackAt: params.feedbackAt, framePath, frameNote: params.frameNote, regenerate: !params.feedback }); // no feedback = "Generate": rebuild from the current plan; feedback = a targeted revision
  // project-level material rides in the system prompt (identical across nodes/runs → prompt-cache hits); the node-specific part is the user prompt
  // Settings → Agents → "Max Visual Perfectness Planning Mode" (off by default): the Visual Design Agent plans every visual and motion precisely
  const sysPrompt = agent.id === 'vda' && project.settings?.vda?.maxPrecision ? `${agent.systemPrompt}\n\n${VDA_MAX_PRECISION_PROMPT}` : agent.systemPrompt;
  const rules = agent.producesScene && agentEngine(agent) === 'remotion' ? REMOTION_CRASH_PROOF_PROMPT : ''; // platform rules for every Remotion scene writer, even a user-edited one
  const added = [rules, stable].filter(Boolean).join('\n\n');
  const system = added ? `${sysPrompt}\n\n${added}` : sysPrompt;
  emit({ type: 'prompt', text: `${prompt}${added ? `\n\n----- added to the system prompt (shared by all nodes) -----\n${added}` : ''}` });
  let wroteScene = false;
  let sessionId = null; const maxTurns = agent.maxTurns || (agent.producesScene ? 16 : 10);
  const call = (p, resume) => runClaude({
    cwd, prompt: p, system, model, effort: pickEffort(params.effort), allowedTools: agent.allowedTools, mcpServers: agent.engine === 'three' ? assetServerMcp() || undefined : agent.mcpServers, permissionMode: agent.permissionMode, signal, maxTurns, resume, onSession: (s) => { sessionId = s; },
    onEvent: (e) => {
      emit(e);
      if (e.type === 'tool') {
        const writes = ['Write', 'Edit', 'MultiEdit'].includes(e.name);
        emit({ type: 'phase', phase: writes ? 'creating-content' : 'gathering-context' });
        if (writes && e.input?.file_path) {
          const abs = path.resolve(cwd, e.input.file_path);
          if (abs === sceneFile) wroteScene = true;
          else if (agent.producesScene) emit({ type: 'log', text: `agent wrote outside its scene file: ${path.relative(cwd, abs)}` });
          emit({ type: 'file', path: path.relative(cwd, abs), action: e.name });
        }
      }
    },
  });

  const log = (text) => emit({ type: 'log', text });
  if (agent.producesScene && !manim && fs.existsSync(sceneFile) && !listVersions(projectId, params.node).length) snapshot(projectId, params.node, { source: 'initial', note: 'Before version history' });
  // Fresh generation (no feedback) = the agent Writes a whole new file. Claude Code refuses a Write over an existing file it has not fully
  // Read ("File has not been read yet"), and a long scene is truncated by Read, so the agent loses a whole generation. Move the old scene
  // aside: Write to a path that does not exist has no read requirement. A revision keeps the scene in place and backs up a copy.
  // Either way the previous scene comes back if the run fails, is cancelled, or the backend restarts mid-run (backup named per run).
  const prevFile = path.join(cwd, '.prev-scenes', `${params.node}.${meta.id}.${ext}`);
  if (agent.producesScene && fs.existsSync(sceneFile)) {
    fs.mkdirSync(path.dirname(prevFile), { recursive: true });
    if (params.feedback) fs.copyFileSync(sceneFile, prevFile); else fs.renameSync(sceneFile, prevFile);
  }
  const restorePrev = () => restoreScene(cwd, sceneFile, prevFile, `${params.node}-${meta.id}`, log);
  emit({ type: 'phase', phase: 'thinking' });
  let out;
  try {
  out = await call(prompt);

  // Agents that produce a scene must leave a file that compiles. One automatic repair round, then fail loudly.
  if (agent.producesScene) {
    const rel = path.relative(cwd, sceneFile);
    // Manim: the check IS a render (syntax, runtime errors and the real video in one go); a missing Manim install is fatal, not the agent's fault.
    // A REVISION (feedback) may legitimately need no change in this node (e.g. a whole-video change that does not concern it):
    // leaving the existing scene untouched is fine as long as it is still valid. A fresh generation must write a scene.
    const unchanged = () => !wroteScene && !!params.feedback && fs.existsSync(sceneFile);
    // Hyperframe: HyperFrames' linter + the frame/length SceneClaw needs, then compile (bundle, GSAP inlined, scene wrapper), then load it in Chrome and seek through it
    const hfCheck = async () => {
      const plan = planTimeline(getProject(projectId)); const it = plan.items.find((x) => x.id === params.node);
      emit({ type: 'phase', phase: 'checking-composition' });
      const lint = await lintHf(cwd, params.node, { width: plan.width, height: plan.height, seconds: it ? it.duration / plan.fps : undefined }); if (lint) return lint;
      try { await compileHf(cwd, params.node); } catch (e) { return `it does not compile: ${e.message}`; }
      emit({ type: 'file', path: path.relative(cwd, hfCompiled(cwd, params.node)), action: 'Compiled' });
      const w = checkScene(path.join(cwd, 'src/scenes', `${params.node}.tsx`)); if (w) return `the generated scene wrapper does not compile: ${w}`;
      return runtimeCheckHf(cwd, params.node, { signal });
    };
    const problem = async () => {
      if (hfx) return !wroteScene && !(params.feedback && fs.existsSync(sceneFile)) ? `you did not write ${rel} in this run` : hfCheck();
      if (unchanged()) return manim ? null : checkScene(sceneFile);
      if (!wroteScene) return `you did not write ${rel} in this run`;
      if (agent.engine === 'three') { const bad = checkModelPaths(sceneFile); if (bad) return bad; } // models must exist in the pack
      if (!manim) return checkScene(sceneFile);
      const plan = planTimeline(getProject(projectId));
      emit({ type: 'phase', phase: 'rendering-manim' });
      const r = await renderManim({ projectId, nodeId: params.node, width: plan.width, height: plan.height, fps: plan.fps, signal, onLog: (t) => emit({ type: 'log', text: t }) });
      if (r.fatal) throw new Error(r.error);
      if (r.rel) emit({ type: 'file', path: r.rel, action: 'Rendered' });
      return r.error || null;
    };
    let err = await problem();
    if (err) {
      emit({ type: 'log', text: `scene check failed: ${err} — asking the agent to fix it` });
      emit({ type: 'phase', phase: 'repairing' });
      const fix = `## Problem with your previous attempt — fix it now\n${err}\nFix ${rel} with targeted Edit calls (or Write the corrected complete file).${manim ? ' SceneClaw re-renders it afterwards.' : hfx ? ' SceneClaw lints, compiles and plays it again afterwards.' : ''}`;
      // Continue the same session: only the error is sent, the context is already cached. Fall back to a full replay if resuming fails.
      try { if (!sessionId) throw new Error('no session'); out = await call(fix, sessionId); }
      catch (e) { if (signal?.aborted) throw e; emit({ type: 'log', text: `(could not resume the session: ${e.message}; replaying the prompt)` }); out = await call(`${prompt}\n\n${fix}`); }
      err = await problem();
      if (err) throw new Error(`Scene is still invalid after one repair attempt: ${err}`);
    }
    if (unchanged()) { emit({ type: 'log', text: `no change: the agent left ${rel} as it was (nothing in this node needed this change)` }); meta.unchanged = true; }
    else emit({ type: 'log', text: manim ? `${rel} rendered to a video` : hfx ? `${rel} passes the HyperFrames lint, compiles and plays` : `src/scenes/${params.node}.tsx compiles` });
    const v = manim || meta.unchanged ? null : snapshot(projectId, params.node, { source: 'agent', run: meta.id, agent: agent.key, model, note: params.feedback || 'Generated' });
    if (v) emit({ type: 'log', text: `saved as version ${v.n}` });
  }
  } catch (e) { restorePrev(); if (hfx && fs.existsSync(sceneFile)) await compileHf(cwd, params.node).catch(() => {}); throw e; } // Hyperframe: the restored composition plays again
  // success: the backup is not needed any more (a Remotion scene's old version is in the version history; Manim has none, keep its last one)
  if (manim && fs.existsSync(prevFile)) fs.renameSync(prevFile, path.join(cwd, '.prev-scenes', `${params.node}.py`)); else fs.rmSync(prevFile, { force: true });

  const rel = `outputs/${params.node}-${agent.key}-${meta.id}.md`;
  fs.writeFileSync(path.join(cwd, rel), out);
  emit({ type: 'file', path: rel, action: 'Output' });
  emit({ type: 'text', text: out, final: true });
  rawEmit({ type: 'progress', value: 1, label: 'done' });
  return { output: rel };
  } finally { clearInterval(heartbeat); unlock(); }
}
