// Frame fix: ONE frame of a node is rendered, a detector model looks at it and writes its findings, then the node's scene agent
// (with its own model) gets the same frame plus those findings and fixes the scene CODE, so the fix holds for the whole node.
// params: { node, template?, seconds, detectModel, detectEffort?, fixModel, fixEffort?, note?: what to look for }
// The fixer is always the node's own worker agent (Remotion / ThreeD / Manim by the node's engine), never chosen, never the Visual Design Agent.
// Template node: node = its Template Generator, template = the Template node. The template's code is put in the generator's scene file and
// revised there (like Suggest changes); the editor then writes the result back into the SAME Template node.
// Output: outputs/framefix/<node>-<run>.md (the findings), the fixed scene (a new version), the frame PNG.
import { engineWorker, nodeWorker } from '../engines.js';
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { listAgents } from '../agents.js';
import { runClaude, pickEffort } from '../claude.js';
import { renderFrameStill } from '../frameStill.js';
import { ensureDir } from '../fsx.js';
import { templateCode } from '../template.js';
import { acquireLock } from '../runs.js';

export const FRAME_MODELS = ['haiku', 'sonnet', 'opus'];
export const pickModel = (m, fallback) => (FRAME_MODELS.includes(m) ? m : fallback);
export const mmss = (s) => { const t = Math.round(s * 10) / 10; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(1).padStart(4, '0')}`; }; // rounded first: 59.96 is 01:00.0, never 00:60.0
export const NO_ISSUES = 'NO_ISSUES';

const DETECT_SYSTEM = `You are a meticulous video QA reviewer. You are shown ONE frame of a rendered video scene (Remotion or Manim) and you list its visual problems.
Look for: text that is clipped, cut off, overflowing or overlapping; elements off-screen or touching the edges; overlapping or colliding elements; illegible text (size, contrast, color on background); misalignment and uneven spacing; wrong z-order (something hidden behind something else); broken or missing images/assets; layout that ignores safe margins; visual glitches, artifacts, stray elements; anything that looks unintended or unprofessional.
Do not invent problems. Do not comment on taste unless it hurts readability. Never edit any file.`;

export default async function framefixExecutor({ projectId, meta, params, emit, child, signal }) {
  const project = getProject(projectId);
  const node = project.nodes.find((n) => n.id === params.node);
  if (!node) throw new Error('Node not found.');
  const tpl = params.template ? project.nodes.find((n) => n.id === params.template && n.type === 'template') : null;
  if (params.template && (!tpl || node.type !== 'templategen')) throw new Error('Template node or its Template Generator not found.');
  const tplT = tpl && templateCode(tpl.data || {}); const tplCode = tplT?.code;
  if (tplT?.lang === 'html') throw new Error('This template is a Hyperframe clip (HTML): frame fix revises Remotion templates only. Fix the clip on its Hyperframe Video node, then save it as a clip again.');
  if (tpl && !tplCode?.trim()) throw new Error('The template has no code to fix.');
  if (node.data?.clipId) throw new Error('This node is a SceneClaw clip: clips never invoke agents.');
  const seconds = +params.seconds;
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error('Pick a valid time in the node.');
  const fixer = tpl ? engineWorker(listAgents(), 'remotion') : nodeWorker(listAgents(), node); // a template is always Remotion; a node is fixed only by its own engine's worker
  if (!fixer) throw new Error(`No enabled agent writes ${tpl ? 'Remotion' : 'this node\'s'} scenes (enable it in Settings → Agents).`);
  const detectModel = pickModel(params.detectModel, 'sonnet'); const fixModel = pickModel(params.fixModel, 'opus');
  Object.assign(meta, { frameAt: seconds, detectModel, fixModel, fixAgent: fixer.id, label: `Frame fix · ${mmss(seconds)}`, template: tpl?.id });
  const title = (tpl || node).data?.title || (tpl || node).data?.name || (tpl || node).id;
  const cwd = projectDir(projectId);

  // 1. the frame
  emit({ type: 'phase', phase: 'rendering-frame' }); emit({ type: 'progress', value: 0.05, label: 'rendering the frame' });
  emit({ type: 'log', text: `Rendering the frame at ${mmss(seconds)}…` });
  const framePath = await renderFrameStill({ projectId, node: node.id, template: tpl?.id, seconds, runId: meta.id, signal, emit });
  emit({ type: 'file', path: path.relative(cwd, framePath), action: 'Frame' });

  // 2. detection
  emit({ type: 'phase', phase: 'detecting' }); emit({ type: 'progress', value: 0.2, label: `${detectModel} is inspecting the frame` });
  const sceneRel = tpl ? `src/scenes/tpl-${tpl.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.tsx` : fixer.engine === 'manim' ? `manim/${node.id}.py` : fixer.engine === 'hyperframes' ? `hyperframes/${node.id}.html` : `src/scenes/${node.id}.tsx`; // frameStill wrote the template there; a Hyperframe node's source is its composition
  const hasScene = fs.existsSync(path.join(cwd, sceneRel));
  const findings = await detectFrame({ cwd, framePath, what: `the frame at ${mmss(seconds)} (from the start of this node) of the scene "${title}"`, sceneRels: hasScene ? [sceneRel] : [], note: params.note, model: detectModel, effort: params.detectEffort, signal, emit });
  if (!findings) throw new Error('The detector returned no findings.');
  ensureDir(path.join(cwd, 'outputs/framefix'));
  const rel = `outputs/framefix/${(tpl || node).id}-${meta.id}.md`;
  fs.writeFileSync(path.join(cwd, rel), `# Frame review · ${title} · ${mmss(seconds)}\n\nDetector: ${detectModel}${params.detectEffort ? ` / ${params.detectEffort}` : ''}\n\n![frame](../frames/${path.basename(framePath)})\n\n${findings}\n`);
  emit({ type: 'file', path: rel, action: 'Findings' });
  emit({ type: 'text', text: `## Findings (${detectModel})\n\n${findings}` });
  meta.findings = rel;
  if (findings.startsWith(NO_ISSUES)) { emit({ type: 'text', text: 'The detector found no problems in this frame: nothing to fix.', final: true }); emit({ type: 'progress', value: 1, label: 'no problems' }); return { output: rel, clean: true }; }

  // 3. the fix: the node's scene agent revises the scene with the frame + findings
  emit({ type: 'phase', phase: 'fixing' }); emit({ type: 'progress', value: 0.45, label: `${fixer.name} (${fixModel}) is fixing` });
  const feedback = `## Frame review findings\nA reviewer (${detectModel}) looked at the attached frame at ${mmss(seconds)} and found these problems:\n\n${findings}\n\n` +
    `Fix every problem listed. Fix the CAUSE in the scene code so the fix holds for the whole node, not just this frame: check every other moment that uses the same element, style or animation, and keep everything that is not broken unchanged.` +
    (params.note?.trim() ? `\nThe user's focus: ${params.note.trim()}` : '');
  // Template: the generator's scene file is shared by every template it made, so one template run at a time (the same lock as the Template Generator)
  const genScene = path.join(cwd, 'src/scenes', `${node.id}.tsx`);
  const unlock = tpl ? await acquireLock(`tpl:${genScene}`, { signal, emit }) : () => {};
  try {
  if (tpl) { ensureDir(path.dirname(genScene)); fs.writeFileSync(genScene, tplCode); } // revise the template's CURRENT code
  const r = await child({ kind: 'agent', agent: fixer.id, model: fixModel, node: node.id, label: `${fixer.name} · frame fix`,
    params: { agent: fixer.id, model: fixModel, anyModel: true, effort: params.fixEffort, node: node.id, template: tpl?.id, feedback, feedbackAt: { start: seconds }, includeFrame: true, framePath: path.relative(cwd, framePath) },
    onProgress: (e) => emit({ type: 'progress', value: 0.45 + 0.55 * (e.value || 0), label: e.label }) });
  if (r.status !== 'done') throw new Error(`${fixer.name}: ${r.error || r.status}`);
  // Template: a copy of the result for THIS run (the generator's scene file may be rewritten by the next template run right after)
  let templateFile;
  if (tpl && fs.existsSync(genScene)) { templateFile = `outputs/templates/${tpl.id.replace(/[^\w-]/g, '_')}-${meta.id}.tsx`; ensureDir(path.join(cwd, 'outputs/templates')); fs.copyFileSync(genScene, path.join(cwd, templateFile)); }
  emit({ type: 'text', text: `Fixed by ${fixer.name} (${fixModel}). Findings: ${rel}`, final: true });
  emit({ type: 'progress', value: 1, label: 'done' });
  return { output: rel, fixRun: r.id, ...(tpl ? { scene: `src/scenes/${node.id}.tsx`, templateFile } : {}) };
  } finally { unlock(); }
}

// One detector pass over a rendered frame -> Markdown findings (or NO_ISSUES). sceneRels: scene files it may Read to point at the code.
export async function detectFrame({ cwd, framePath, what, sceneRels = [], note, model, effort, signal, emit }) {
  const prompt = [
    `Read the image ${framePath} — it is ${what}.`,
    sceneRels.length ? `The source of the scene${sceneRels.length > 1 ? 's' : ''}: ${sceneRels.join(', ')}. Read ${sceneRels.length > 1 ? 'them' : 'it'} only to point each problem at the code responsible; do not change anything.` : '',
    note?.trim() ? `The user asks you to pay special attention to: ${note.trim()}` : '',
    `Answer in Markdown, nothing else. If the frame has no real problem, answer exactly ${NO_ISSUES} on the first line, then one sentence why.
Otherwise a numbered list, most severe first; for each problem:
**<short title>** (severity: high | medium | low)
- What: what is wrong and where in the frame (e.g. top-left, the second bullet)
- Cause: the likely cause in the code (element, style, animation, timing)${sceneRels.length ? ', with the line or identifier' : ''}
- Fix: the concrete change`,
  ].filter(Boolean).join('\n\n');
  return (await runClaude({ cwd, prompt, system: DETECT_SYSTEM, model, effort: pickEffort(effort), allowedTools: ['Read'], maxTurns: 6, signal,
    onEvent: (e) => { if (e.type !== 'text') emit({ ...e, sub: `detector · ${model}` }); } })).trim();
}
