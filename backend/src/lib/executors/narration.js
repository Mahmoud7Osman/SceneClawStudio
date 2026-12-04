// ToolBox → Script Writer: narration text written by Claude from the Prompt / Context / Transcript / Skill attached to the Script Writer node,
// plus (optional) the node it narrates and extra context nodes (never the source transcript of a video node). The engine delivers it as a Variable.
// params: { node, model?, instructions? (extra one-off wishes typed in the tool) }
import fs from 'node:fs';
import path from 'node:path';
import { getTool } from '../toolbox.js';
import { getProject, projectDir } from '../storage.js';
import { buildPromptParts, skillBlocks } from '../context.js';
import { effective } from '../graph.js';
import { runClaude, pickEffort } from '../claude.js';

export default async function narrationExecutor({ projectId, meta, params, emit, signal }) {
  // params.node comes from the request body and is used in file names (outputs/<node>-…, videos/narration-<node>-…):
  // strip anything but id characters so it can never contain a path separator.
  params = { ...params, node: params.node == null ? params.node : String(params.node).replace(/[^\w.-]/g, '_') };
  const tool = getTool('scriptwriter'); if (!tool) throw new Error('Script Writer tool definition is missing');
  const model = tool.models.some((m) => m.id === params.model) ? params.model : tool.defaultModel;
  meta.model = model; meta.label = 'narration script';
  const project = getProject(projectId); const cwd = projectDir(projectId);
  emit({ type: 'phase', phase: 'building-context' });
  // params.node = the Script Writer node; params.target = the node it narrates (optional); Prompt/Context attached to the tool node add to it
  const toolNode = project.nodes.find((n) => n.id === params.node);
  const target = params.target && project.nodes.some((n) => n.id === params.target) ? params.target : null;
  let stable = '', volatile = '';
  if (target) ({ stable, volatile } = buildPromptParts(project, target, tool.id));
  else volatile = '# Narration to write\nNo video node was chosen, so no duration is given. Write the narration the attached Prompt asks for, using only the material below. Do not shorten, pad or limit it to any length the Prompt does not ask for.';
  const own = toolNode ? effective(project, toolNode, tool.id, true) : {};
  const mine = [own.prompt && `### Prompt\n${own.prompt}`, own.context && `### Context\n${own.context}`, own.links?.length && `### Links\n${own.links.join('\n')}`, own.contextImages?.length && `### Images (Read them if useful)\n${own.contextImages.join('\n')}`].filter(Boolean);
  const extra = String(params.instructions || '').trim();
  const more = (Array.isArray(params.extraNodes) ? params.extraNodes : []).filter((id) => id !== target && id !== params.node).slice(0, 12).map((id) => {
    const n = project.nodes.find((x) => x.id === id); if (!n) return '';
    const e = effective(project, n, tool.id, true); const body = [e.prompt, e.context].filter(Boolean).join('\n\n');
    return body ? `### ${n.type === 'start' ? 'Start node (shared by every node)' : `Node "${n.data?.title || n.id}"`}\n${body.slice(0, 6000)}` : '';
  }).filter(Boolean);
  const prompt = [volatile, mine.length && `## Attached to the Script Writer node (what to write, tone, language, facts)\n${mine.join('\n\n')}`, extra && `## Extra wishes\n${extra.slice(0, 4000)}`, more.length && `## Extra context from other nodes\n${more.join('\n\n')}`].filter(Boolean).join('\n\n');
  if (!target && !mine.length && !more.length && !extra) throw new Error('Nothing to write from: pick a node to narrate, or attach a Prompt / Context node to the Script Writer node.');
  const skills = skillBlocks(project, (own.skills || []).map((r) => [r, false])); // Skill nodes attached to the Script Writer node
  const system = [tool.systemPrompt, stable, skills.length && `## Skills — follow these conventions when writing the script\n${skills.join('\n\n')}`].filter(Boolean).join('\n\n');
  emit({ type: 'prompt', text: prompt });
  emit({ type: 'phase', phase: 'thinking' });
  const out = await runClaude({ cwd, prompt, system, model, effort: pickEffort(params.effort), allowedTools: tool.allowedTools || ['Read'], signal, maxTurns: tool.maxTurns || 6, onEvent: emit });
  const text = String(out || '').trim(); if (!text) throw new Error('Claude returned an empty script.');
  const rel = `outputs/${params.node}-script-${meta.id}.md`;
  fs.writeFileSync(path.join(cwd, rel), text);
  emit({ type: 'file', path: rel, action: 'Output' });
  emit({ type: 'text', text, final: true });
  return { output: rel };
}
