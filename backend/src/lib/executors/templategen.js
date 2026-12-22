// Template Generator: runs the scene agents (design, then Remotion) on the generator node, with a chosen length, and leaves the scene in
// src/scenes/<generatorId>.tsx (Engine "hyperframes": hyperframes/<generatorId>.html, written by the Hyperframe Agent). The editor then turns that code into a Template node (previewable, usable by video nodes).
// params: { node, models?: {agentId: model}, efforts?: {agentId: effort} }
// Suggest changes on a generated Template node: { node: generatorId, template: templateNodeId, feedback, feedbackAt?, includeFrame?, agents?: [ids] }.
//   The template's current code is put back into the generator's scene file so the agent REVISES it; the editor then writes the result into the SAME Template node.
import { templateAgents, nodeEngine } from '../engines.js';
import { hfSource } from '../hyperframes/index.js';
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { listAgents } from '../agents.js';
import { acquireLock } from '../runs.js';

export default async function templategenExecutor({ projectId, meta, params, emit, child, signal }) {
  const project = getProject(projectId); const node = project.nodes.find((n) => n.id === params.node && n.type === 'templategen');
  if (!node) throw new Error('Template Generator node not found.');
  // The generator's scene file is shared by every run on it (Generate, and changes to each of its Template nodes): one at a time.
  const revising = !!(params.template && params.feedback);
  const tpl = revising ? project.nodes.find((n) => n.id === params.template && n.type === 'template') : null;
  // a change to an existing template keeps THAT template's language, whatever the generator is set to now
  const hf = revising ? tpl?.data?.lang === 'html' : nodeEngine(node) === 'hyperframes';
  const scene = hf ? hfSource(projectDir(projectId), node.id) : path.join(projectDir(projectId), 'src/scenes', `${node.id}.tsx`);
  const unlock = await acquireLock(`tpl:${scene}`, { signal, emit });
  try {
  let agents = templateAgents(listAgents(), hf ? 'hyperframes' : 'remotion');
  if (revising) {
    const code = tpl?.data?.code;
    if (!code?.trim()) throw new Error('The template has no code to change.');
    if (Array.isArray(params.agents)) agents = agents.filter((a) => params.agents.includes(a.id));
    fs.mkdirSync(path.dirname(scene), { recursive: true }); fs.writeFileSync(scene, code);
  }
  if (!agents.some((a) => a.producesScene)) throw new Error(`No enabled agent writes ${hf ? 'HyperFrames' : 'Remotion'} scenes (enable the ${hf ? 'Hyperframe' : 'Remotion'} Agent in Settings → Agents).`);
  meta.label = 'Template generator';
  const total = agents.length; let done = 0;
  for (const a of agents) {
    if (signal.aborted) throw new Error('cancelled');
    emit({ type: 'phase', phase: `${a.name}` }); emit({ type: 'log', text: `${a.name} · ${revising ? 'changing the template' : (node.data?.static ? 'static template' : `template (${node.data?.durationSec || 5}s)`)}` });
    const r = await child({ kind: 'agent', agent: a.id, model: params.models?.[a.id], node: node.id, label: a.name,
      params: { agent: a.id, model: params.models?.[a.id], effort: params.efforts?.[a.id], node: node.id, template: revising ? params.template : undefined,
        ...(revising && a.producesScene ? { feedback: params.feedback, feedbackAt: params.feedbackAt, includeFrame: !!params.includeFrame } : {}) } });
    done++; emit({ type: 'progress', value: done / total, label: a.name });
    if (r.status !== 'done') throw new Error(`${a.name}: ${r.error || r.status}`);
  }
  if (!fs.existsSync(scene)) throw new Error('The agents finished but no scene was written.');
  emit({ type: 'file', path: path.relative(projectDir(projectId), scene), action: 'Scene' });
  // a copy of the result for THIS run: the scene file may be rewritten by the next queued run on this generator right after this one ends
  const templateFile = `outputs/templates/${path.basename(node.id).replace(/[^\w-]/g, '_')}-${meta.id}.${hf ? 'html' : 'tsx'}`;
  fs.mkdirSync(path.join(projectDir(projectId), 'outputs/templates'), { recursive: true }); fs.copyFileSync(scene, path.join(projectDir(projectId), templateFile));
  return { scene: path.relative(projectDir(projectId), scene), templateFile, durationSec: node.data?.durationSec || 5, static: !!node.data?.static, lang: hf ? 'html' : '' };
  } finally { unlock(); }
}
