// "Generate video": runs the agents stage by stage — every node through stage 1 (e.g. design) in parallel,
// then every node through stage 2 (e.g. Remotion), … — then renders. Each step is a normal child run, so it
// also shows up in that node's own history.
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { orderNodes, validateChain } from '../compose.js';
import { nodeTitle, mainEdges } from '../graph.js';
import { needsGeneration, nodeHash } from '../context.js';
import { listRuns } from '../runs.js';
import { getAgent, listAgents } from '../agents.js';

// params: { scope: 'all' | <nodeId>, agents?: [ids] (default: all enabled, by stage), skipUnchanged, feedback?,
//           render: 'full' | 'preview' | 'none', draft?: bool, concurrency?: 1..8, models?: {agentId: model} }
export default async function pipeline({ projectId, params, emit, child, signal }) {
  const project = getProject(projectId);
  if (!params.scope || params.scope === 'all') {
    const problems = validateChain(project);
    if (problems.length) throw new Error(`Generation refused — the timeline must run from Start to Finish:\n• ${problems.join('\n• ')}`);
  }
  const enabled = listAgents().filter((a) => a.enabled !== false);
  const agents = (params.agents ? params.agents.map(getAgent).filter(Boolean) : enabled).sort((a, b) => (a.stage ?? 9) - (b.stage ?? 9));
  const single = params.scope && params.scope !== 'all';
  if (single && project.nodes.find((n) => n.id === params.scope)?.data?.clipId) throw new Error('This node is a SceneFlow clip: clips never invoke agents.');
  const concurrency = Math.max(1, Math.min(8, Number(params.concurrency) || 3));
  let nodes = orderNodes(project);
  const start = project.nodes.find((n) => n.type === 'start'); const onTimeline = new Set(); // detached chains (made by a ToolBox node) are not generated with the video
  if (start) for (let cur = start.id; cur && !onTimeline.has(cur); cur = mainEdges(project).find((e) => e.source === cur)?.target) onTimeline.add(cur);
  nodes = single ? nodes.filter((n) => n.id === params.scope) : nodes.filter((n) => (!start || onTimeline.has(n.id)) && needsGeneration(project, n)); // prompt-less nodes stay plain
  if (!nodes.length) throw new Error('Nothing to generate: no video node has a prompt. Attach a Prompt node to a video node, or to Start to share it with every node.');
  const renderStep = params.render !== 'none';
  const total = Math.max(1, nodes.length * agents.length + (renderStep ? 1 : 0));
  let completed = 0; const failures = []; const rerun = new Set(); const failed = new Set();
  const tick = (label) => emit({ type: 'progress', value: completed / total, label });

  const stale = (node, agent) => {
    if (!params.skipUnchanged || rerun.has(node.id)) return true;
    const last = listRuns(projectId, { node: node.id, agent: agent.id, status: 'done' })[0];
    const sceneOk = !agent.producesScene || fs.existsSync(path.join(projectDir(projectId), 'src/scenes', `${node.id}.tsx`));
    return !(last && last.inputHash === nodeHash(project, node) && sceneOk);
  };

  // group agents into stages (same stage number = run side by side per node)
  const stages = [...new Map(agents.map((a) => [a.stage ?? 9, []])).keys()].map((s) => agents.filter((a) => (a.stage ?? 9) === s));
  for (const [si, stage] of stages.entries()) {
    if (signal.aborted) break;
    emit({ type: 'phase', phase: `stage ${si + 1}/${stages.length}: ${stage.map((a) => a.name).join(' + ')}` });
    const tasks = nodes.filter((n) => !failed.has(n.id)).flatMap((n) => stage.map((a) => ({ n, a })));
    const queue = [...tasks];
    const worker = async (i) => {
      if (i > 0) await new Promise((r) => setTimeout(r, i * 4000)); // staggered start: the first call writes the shared system prompt to the cache, the others read it
      while (queue.length && !signal.aborted) {
        const { n, a } = queue.shift(); const title = nodeTitle(n);
        if (!stale(n, a)) { emit({ type: 'log', text: `skip ${a.id} · ${title} (unchanged)` }); completed++; tick(`skipped ${a.id} · ${title}`); continue; }
        emit({ type: 'log', text: `▶ ${a.name} · ${title}` });
        const r = await child({ kind: 'agent', agent: a.id, model: params.models?.[a.id], node: n.id, label: single ? a.name : `${a.name} · ${title}`,
          params: { agent: a.id, model: params.models?.[a.id], node: n.id, feedback: a.producesScene ? params.feedback : undefined, feedbackAt: a.producesScene ? params.feedbackAt : undefined } });
        completed++; tick(`${a.id} · ${title}`);
        if (r.status !== 'done') { failed.add(n.id); failures.push(`${a.name} on "${title}": ${r.error || r.status}`); emit({ type: 'log', text: `✕ ${a.id} · ${title}: ${r.error || r.status}` }); }
        else rerun.add(n.id); // fresh output upstream invalidates later stages for this node
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, (_, i) => worker(i)));
  }
  if (signal.aborted) throw new Error('cancelled');
  if (failures.length) throw new Error(`Not rendering — ${failures.length} step(s) failed:\n${failures.join('\n')}`);

  if (!renderStep) return {};
  emit({ type: 'phase', phase: 'rendering' });
  const r = await child({ kind: 'render', node: single ? params.scope : undefined, params: { node: single ? params.scope : undefined, draft: !!params.draft } });
  completed++; tick('render');
  if (r.status !== 'done') throw new Error(`Render failed: ${r.error || r.status}`);
  return { output: r.output, renderRun: r.id };
}
