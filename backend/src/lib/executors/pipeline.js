// "Generate video": runs the agents stage by stage — every node through stage 1 (e.g. design) in parallel,
// then every node through stage 2 (e.g. Remotion), … — then renders. Each step is a normal child run, so it
// also shows up in that node's own history.
import { agentFitsNode } from '../engines.js';
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { orderNodes, validateChain } from '../compose.js';
import { nodeTitle, mainEdges } from '../graph.js';
import { needsGeneration, nodeHash, inputsChangedSince } from '../context.js';
import { listRuns } from '../runs.js';
import { getAgent, listAgents } from '../agents.js';
import { expectedMs } from '../progress.js';

// params: { scope: 'all' | <nodeId>, agents?: [ids] (default: all enabled, by stage), skipUnchanged, feedback?,
//           framePath?, frameNote?, anyModel? (whole-video fixes: a reference frame for every scene agent, any FRAME_MODELS model)
//           render: 'full' | 'preview' | 'none', draft?: bool, concurrency?: 1..8, models?: {agentId: model}, efforts?: {agentId: effort} }
const EFFORT_IDS = ['low', 'medium', 'high', 'xhigh', 'max'];
export default async function pipeline({ projectId, params, emit, child, signal }) {
  const project = getProject(projectId);
  if (!params.scope || params.scope === 'all') {
    const problems = validateChain(project);
    if (problems.length) throw new Error(`Generation refused — the timeline must run from Start to Finish:\n• ${problems.join('\n• ')}`);
  }
  const enabled = listAgents().filter((a) => a.enabled !== false);
  const agents = (params.agents ? params.agents.map(getAgent).filter(Boolean) : enabled).filter((a) => !params.feedback || a.producesScene).sort((a, b) => (a.stage ?? 9) - (b.stage ?? 9));
  const single = params.scope && params.scope !== 'all';
  if (single && project.nodes.find((n) => n.id === params.scope)?.data?.clipId) throw new Error('This node is a SceneClaw clip: clips never invoke agents.');
  const concurrency = Math.max(1, Math.min(8, Number(params.concurrency) || 3));
  let nodes = orderNodes(project);
  const start = project.nodes.find((n) => n.type === 'start'); const onTimeline = new Set(); // detached chains (made by a ToolBox node) are not generated with the video
  if (start) for (let cur = start.id; cur && !onTimeline.has(cur); cur = mainEdges(project).find((e) => e.source === cur)?.target) onTimeline.add(cur);
  nodes = single ? nodes.filter((n) => n.id === params.scope) : nodes.filter((n) => (!start || onTimeline.has(n.id)) && needsGeneration(project, n)); // prompt-less nodes stay plain
  if (!nodes.length) throw new Error('Nothing to generate: no video node has a prompt. Attach a Prompt node to a video node, or to Start to share it with every node.');
  // the Start node's own choices (its Model / Effort ports): used when the run does not name one (a trigger-started preview)
  const startData = start?.data || {}; const fromStart = (prefix, ok) => Object.fromEntries(Object.entries(startData).filter(([k, v]) => k.startsWith(prefix) && v && ok(k.slice(prefix.length), v)).map(([k, v]) => [k.slice(prefix.length), v]));
  const models = { ...fromStart('agentModel_', (id, v) => listAgents().find((a) => a.id === id)?.models.some((m) => m.id === v)), ...(params.models || {}) };
  const efforts = { ...fromStart('agentEffort_', (_id, v) => EFFORT_IDS.includes(v)), ...(params.efforts || {}) };
  const renderStep = params.render !== 'none';
  let completed = 0; const failures = []; const rerun = new Set(); const failed = new Set();
  // Progress is a WEIGHTED estimate, not "steps done / steps": each step weighs what it usually takes (a Remotion agent run is several times a design run),
  // and a running step contributes its own live fraction (agent runs report one, see lib/progress.js), so the bar keeps moving inside a step.
  const wAgent = new Map(listAgents().map((a) => [a.id, expectedMs(projectId, { kind: 'agent', agent: a })]));
  const wRender = expectedMs(projectId, { kind: 'render' });
  let totalW = 0; let doneW = 0; let best = 0; const running = new Map(); // key -> { w, frac, label }
  const planned = new Set();
  const addTask = (key, w) => { if (!planned.has(key)) { planned.add(key); totalW += w; } };
  let sentAt = 0; let sentV = -1; let sentL = ''; // throttled: every child's progress (heartbeats, render frames) lands here
  const report = (fallbackLabel) => {
    const live = [...running.values()]; const sum = live.reduce((x, r) => x + r.w * r.frac, 0);
    best = Math.max(best, Math.min(0.99, (doneW + sum) / Math.max(1, totalW)));
    const top = live.sort((a, b) => b.frac - a.frac)[0];
    const label = top ? `${top.label}${live.length > 1 ? ` (+${live.length - 1} more running)` : ''}` : fallbackLabel; const now = Date.now();
    if (best - sentV < 0.005 && now - sentAt < 1000 && (label === sentL || now - sentAt < 400)) return;
    sentV = best; sentAt = now; sentL = label; emit({ type: 'progress', value: best, label });
  };
  const tick = report;

  const stale = (node, agent) => {
    if (!params.skipUnchanged || rerun.has(node.id)) return true;
    const last = listRuns(projectId, { node: node.id, agent: agent.id, status: 'done' })[0];
    const sceneOk = !agent.producesScene || fs.existsSync(path.join(projectDir(projectId), agent.engine === 'manim' ? 'manim' : agent.engine === 'hyperframes' ? 'hyperframes' : 'src/scenes', `${node.id}.${agent.engine === 'manim' ? 'py' : agent.engine === 'hyperframes' ? 'html' : 'tsx'}`));
    return !(last && last.inputHash === nodeHash(project, node) && sceneOk && !inputsChangedSince(project, node, last.startedAt));
  };

  // group agents into stages (same stage number = run side by side per node)
  const stages = [...new Map(agents.map((a) => [a.stage ?? 9, []])).keys()].map((s) => agents.filter((a) => (a.stage ?? 9) === s));
  const fitsAgent = (n, a) => agentFitsNode(a, n); // a scene-writing agent only works on nodes of its own engine (Remotion / Manim / ThreeD)
  for (const n of nodes) { let invalidated = false; for (const a of agents) { if (!fitsAgent(n, a)) continue; if (!params.skipUnchanged || invalidated || stale(n, a)) { invalidated = true; addTask(`${n.id}|${a.id}`, wAgent.get(a.id) || 90_000); } } }
  if (renderStep) addTask('render', wRender);
  for (const [si, stage] of stages.entries()) {
    if (signal.aborted) break;
    emit({ type: 'phase', phase: `stage ${si + 1}/${stages.length}: ${stage.map((a) => a.name).join(' + ')}` });
    // engine routing: each scene-writing agent (Remotion, Manim, ThreeD) only works on nodes of its own engine
    const fits = (n, a) => agentFitsNode(a, n);
    const tasks = nodes.filter((n) => !failed.has(n.id)).flatMap((n) => stage.filter((a) => fits(n, a)).map((a) => ({ n, a })));
    const queue = [...tasks];
    const worker = async (i) => {
      if (i > 0) await new Promise((r) => setTimeout(r, i * 4000)); // staggered start: the first call writes the shared system prompt to the cache, the others read it
      while (queue.length && !signal.aborted) {
        const { n, a } = queue.shift(); const title = nodeTitle(n);
        if (!stale(n, a)) { emit({ type: 'log', text: `skip ${a.id} · ${title} (unchanged)` }); completed++; tick(`skipped ${a.id} · ${title}`); continue; }
        const key = `${n.id}|${a.id}`; const w = wAgent.get(a.id) || 90_000; addTask(key, w); running.set(key, { w, frac: 0, label: `${a.name} · ${title}` }); report(`${a.name} · ${title}`);
        emit({ type: 'log', text: `${a.name} · ${title}` });
        const r = await child({ kind: 'agent', agent: a.id, model: models[a.id], node: n.id, label: single ? a.name : `${a.name} · ${title}`,
          onProgress: (e) => { const r = running.get(key); if (r) { r.frac = Math.min(1, e.value || 0); r.label = `${a.name} · ${title} — ${e.label}`; report(); } },
          params: { agent: a.id, model: models[a.id], effort: efforts[a.id], node: n.id, feedback: a.producesScene ? params.feedback : undefined, feedbackAt: a.producesScene ? params.feedbackAt : undefined, includeFrame: a.producesScene ? !!params.includeFrame : undefined,
            ...(a.producesScene && params.framePath ? { framePath: params.framePath, frameNote: params.frameNote } : {}), ...(params.anyModel ? { anyModel: true } : {}) } });
        running.delete(key); doneW += w; completed++; tick(`${a.id} · ${title}`);
        if (r.status !== 'done') { failed.add(n.id); failures.push(`${a.name} on "${title}": ${r.error || r.status}`); emit({ type: 'log', text: `${a.id} · ${title}: ${r.error || r.status}` }); }
        else rerun.add(n.id); // fresh output upstream invalidates later stages for this node
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, (_, i) => worker(i)));
  }
  if (signal.aborted) throw new Error('cancelled');
  if (failures.length) throw new Error(`${renderStep ? 'Not rendering — ' : ''}${failures.length} step(s) failed${renderStep ? '' : ' (the other nodes were updated)'}:\n${failures.join('\n')}`);

  if (!renderStep) return {};
  emit({ type: 'phase', phase: 'rendering' });
  running.set('render', { w: wRender, frac: 0, label: 'Rendering' }); report('Rendering');
  const r = await child({ kind: 'render', node: single ? params.scope : undefined, params: { node: single ? params.scope : undefined, draft: !!params.draft },
    onProgress: (e) => { const x = running.get('render'); if (x) { x.frac = Math.min(1, e.value || 0); x.label = `Rendering ${e.label || ''}`.trim(); report(); } } });
  running.delete('render'); doneW += wRender; completed++; tick('render');
  if (r.status !== 'done') throw new Error(`Render failed: ${r.error || r.status}`);
  return { output: r.output, renderRun: r.id };
}
