// ToolBox → GLB Maker: an agent writes a Blender script (blender/<node>.py) from the Prompt, Context, Examples, Assets, Skill and Transcript
// nodes attached to the tool; SceneFlow runs it headless and exports an animated .glb to assets/<node>-v<N>.glb. The UI then adds a plain
// Assets node with that file selected.
// params: { node, model?, feedback? }   feedback = "Suggest changes": the agent REVISES the node's current script instead of starting over.
import fs from 'node:fs';
import path from 'node:path';
import { getTool } from '../toolbox.js';
import { getProject, projectDir } from '../storage.js';
import { skillBlocks } from '../context.js';
import { effective, nodeTitle, refPath } from '../graph.js';
import { planTimeline } from '../compose.js';
import { runClaude, pickEffort } from '../claude.js';
import { exportGlb, inspectGlb } from '../glb.js';

export const glbVersions = (cwd, node) => {
  const dir = path.join(cwd, 'assets'); if (!fs.existsSync(dir)) return [];
  const re = new RegExp(`^${node.replace(/[^\w-]/g, '_')}-v(\\d+)\\.glb$`);
  return fs.readdirSync(dir).map((f) => ({ f, m: f.match(re) })).filter((x) => x.m).map((x) => ({ n: +x.m[1], file: `assets/${x.f}` })).sort((a, b) => a.n - b.n);
};

export default async function glbmakerExecutor({ projectId, meta, params, emit, signal }) {
  const tool = getTool('glbmaker'); if (!tool) throw new Error('GLB Maker definition is missing (backend/toolbox/glbmaker.json)');
  const model = tool.models.some((m) => m.id === params.model) ? params.model : tool.defaultModel;
  meta.model = model; meta.label = 'GLB Maker';
  const project = getProject(projectId); const cwd = projectDir(projectId);
  const node = project.nodes.find((n) => n.id === params.node && n.type === 'glbmaker'); if (!node) throw new Error('GLB Maker node not found.');
  const safe = node.id.replace(/[^\w-]/g, '_');
  const script = path.join(cwd, 'blender', `${safe}.py`); const rel = path.relative(cwd, script);
  const seconds = Math.min(120, Math.max(1, +node.data?.durationSec || 5));
  let fps = 24; try { fps = planTimeline(project).fps || 24; } catch { /* no timeline yet */ }
  const revising = !!params.feedback;
  if (revising && !fs.existsSync(script)) throw new Error('There is no script to change yet: press Generate first.');

  emit({ type: 'phase', phase: 'building-context' });
  const e = effective(project, node, 'tool:glbmaker', false);
  const abs = (r) => refPath(cwd, r) || r;
  const skills = skillBlocks(project, [...e.skills, ...e.shared.skills].map((r) => [r, false]));
  const attached = [e.prompt && `## Brief (what to build and how it should move)\n${e.prompt}`,
    e.shared.prompt && `## Shared brief for every node\n${e.shared.prompt}`,
    e.context && `## Background and transcript\n${e.context}`,
    e.contextImages.length && `## Images (view them with the Read tool)\n${e.contextImages.map((r) => `- ${abs(r)}`).join('\n')}`,
    e.examples.length && `## Reference examples (view them with the Read tool)\n${e.examples.map((r) => `- ${abs(r)}`).join('\n')}`,
    e.assets.length && `## Files available (read-only reference)\n${e.assets.map((r) => `- ${r}  (${abs(r)})`).join('\n')}`].filter(Boolean);
  if (!attached.length && !revising) throw new Error('Nothing to build from: attach a Prompt (what the model is and how it moves), and optionally Context, Examples or a Transcript.');
  const prompt = [`# GLB Maker task\nNode id: ${node.id} (title "${nodeTitle(node)}"). Write the Blender script to ${rel}.\nThe animation lasts exactly ${seconds} seconds (sf.SECS) at ${fps} fps.`,
    ...attached,
    revising && `## Change requested on the existing model\n${params.feedback}\n\nThe current script is ${rel}: read it, then change only what was asked with small Edit calls.`].filter(Boolean).join('\n\n');
  emit({ type: 'prompt', text: prompt });
  const system = [tool.systemPrompt, skills.length && `## Skills — follow these conventions\n${skills.join('\n\n')}`].filter(Boolean).join('\n\n');

  // Fresh generation: move the old script aside (Claude Code refuses to Write over a file it has not Read).
  const prev = path.join(cwd, 'blender', '.prev', `${safe}.py`); let moved = false;
  fs.mkdirSync(path.dirname(script), { recursive: true });
  if (!revising && fs.existsSync(script)) { fs.mkdirSync(path.dirname(prev), { recursive: true }); fs.renameSync(script, prev); moved = true; }
  const restore = () => { if (moved && !fs.existsSync(script) && fs.existsSync(prev)) fs.renameSync(prev, script); };

  let sessionId = null; let wrote = false;
  const call = (p, resume) => runClaude({ cwd, prompt: p, system, model, effort: pickEffort(params.effort), allowedTools: tool.allowedTools, signal, maxTurns: tool.maxTurns || 14, resume, onSession: (s) => { sessionId = s; },
    onEvent: (ev) => { emit(ev); if (ev.type === 'tool' && ['Write', 'Edit', 'MultiEdit'].includes(ev.name) && ev.input?.file_path) { if (path.resolve(cwd, ev.input.file_path) === script) wrote = true; emit({ type: 'file', path: path.relative(cwd, path.resolve(cwd, ev.input.file_path)), action: ev.name }); } } });

  const version = (glbVersions(cwd, safe).at(-1)?.n || 0) + 1;
  const outRel = `assets/${safe}-v${version}.glb`; const out = path.join(cwd, outRel);
  let final;
  try {
    emit({ type: 'phase', phase: 'thinking' });
    final = await call(prompt);
    const check = async () => {
      if (!wrote || !fs.existsSync(script)) return `you did not write ${rel} in this run`;
      emit({ type: 'phase', phase: 'exporting-glb' });
      const r = await exportGlb({ cwd, script, out, fps, seconds, signal, onLog: (t) => emit({ type: 'log', text: t }) });
      if (r.fatal) throw new Error(r.error);
      if (!r.ok) return r.error;
      const g = inspectGlb(out);
      if (g.problems.length) return `The export worked but ${g.problems.join('; ')}.`;
      if (!g.animations.length) return 'The .glb has no animation clip: add keyframes (with sf.T(seconds)) to at least one object so that it moves.';
      return null;
    };
    let err = await check();
    if (signal?.aborted) throw new Error('cancelled');
    if (err) {
      emit({ type: 'log', text: `export check failed: ${err.split('\n').slice(-3).join(' ⏎ ').slice(0, 300)} — asking the agent to fix it` });
      emit({ type: 'phase', phase: 'repairing' });
      const fix = `## Problem with your previous attempt — fix it now\n${err}\nFix ${rel} with targeted Edit calls (or Write the corrected complete file). SceneFlow exports it again afterwards.`;
      try { if (!sessionId) throw new Error('no session'); final = await call(fix, sessionId); }
      catch (ex) { if (signal?.aborted) throw ex; final = await call(`${prompt}\n\n${fix}`); }
      err = await check();
      if (err) throw new Error(`The model is still not exportable after one repair attempt: ${err.slice(0, 600)}`);
    }
  } catch (ex) { restore(); try { fs.rmSync(out); } catch { /* nothing */ } throw ex; }

  fs.mkdirSync(path.join(cwd, 'blender', 'versions'), { recursive: true });
  fs.copyFileSync(script, path.join(cwd, 'blender', 'versions', `${safe}.v${version}.py`));
  const info = inspectGlb(out);
  emit({ type: 'file', path: outRel, action: 'GLB' });
  emit({ type: 'log', text: `${outRel}: ${info.meshes} meshes, ${info.triangles} triangles, ${info.animations.map((a) => `${a.name} ${a.duration}s`).join(', ')}` });
  emit({ type: 'text', text: String(final || ''), final: true });
  return { output: outRel, version, script: rel, durationSec: seconds, animations: info.animations.map((a) => ({ name: a.name, duration: a.duration })) };
}
