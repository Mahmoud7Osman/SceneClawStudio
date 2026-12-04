// ToolBox → Research node: quick web research from the Prompt (topic / question), Context (text, links) and Transcript nodes attached to it.
// params: { node (the research tool node), model? }. The notes are saved to outputs/ and the UI turns them into a new Context node.
import fs from 'node:fs';
import path from 'node:path';
import { getTool } from '../toolbox.js';
import { getProject, projectDir } from '../storage.js';
import { effective } from '../graph.js';
import { runClaude, pickEffort } from '../claude.js';

export default async function researchExecutor({ projectId, meta, params, emit, signal }) {
  const agent = getTool('research'); if (!agent) throw new Error('Research definition is missing (backend/toolbox/research.json)');
  const model = agent.models.some((m) => m.id === params.model) ? params.model : agent.defaultModel;
  meta.model = model; meta.label = 'research';
  const project = getProject(projectId); const cwd = projectDir(projectId);
  const node = project.nodes.find((n) => n.id === params.node); if (!node) throw new Error('Research node not found');
  const e = effective(project, node, 'tool:research', true);
  if (!e.prompt && !e.context && !e.links.length) throw new Error('Nothing to research: attach a Prompt (the topic or question), a Context node (text or links) or a Transcript to this node.');
  emit({ type: 'phase', phase: 'building-context' });
  const prompt = ['# Research task\nThis is a standalone research request (not a video node): answer it for the user.',
    e.prompt && `## Topic / question\n${e.prompt}`,
    e.context && `## Background\n${e.context}`,
    e.links.length && `## Reference links provided by the user (open and read each one)\n${e.links.map((u) => `- ${u}`).join('\n')}`,
    e.contextImages.length && `## Images (view them with the Read tool)\n${e.contextImages.map((r) => `- ${path.join(cwd, r)}`).join('\n')}`].filter(Boolean).join('\n\n');
  emit({ type: 'prompt', text: prompt });
  emit({ type: 'phase', phase: 'thinking' });
  const out = String(await runClaude({ cwd, prompt, system: agent.systemPrompt, model, effort: pickEffort(params.effort), allowedTools: agent.allowedTools, signal, maxTurns: agent.maxTurns || 14, onEvent: emit }) || '').trim();
  if (!out) throw new Error('The research came back empty.');
  const rel = `outputs/${params.node}-research-${meta.id}.md`;
  fs.writeFileSync(path.join(cwd, rel), out);
  emit({ type: 'file', path: rel, action: 'Output' });
  emit({ type: 'text', text: out, final: true });
  return { output: rel };
}
