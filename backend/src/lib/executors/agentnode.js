// ToolBox → Agent: a general Claude agent. Its INSTRUCTIONS are the Skill node(s) attached below it (a skill is the instructions and everything it
// needs: no Prompt node); the TASK is the text Variable wired to its Task input (or typed in its panel). Model and Effort are choice inputs.
// The final system prompt (base + skill) is shown in the run terminal, and in the backend console by claude.js.
// The answer is delivered by the engine into the text Variable wired to its output port (a new one when nothing is wired).
// params: { node, model?, effort?, task? }  ->  { output: 'outputs/<node>-agent-<run>.md' }
import fs from 'node:fs';
import path from 'node:path';
import { getTool } from '../toolbox.js';
import { getProject, projectDir } from '../storage.js';
import { skillBlocks } from '../context.js';
import { effective, nodeTitle } from '../graph.js';
import { runClaude, pickEffort } from '../claude.js';

// The tools an Agent may use: the node's own switches (data.tools), else the tool definition's default. Only these names are ever passed on.
export const AGENT_TOOLS = ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Write', 'Edit', 'Bash'];
export const toolsOf = (node, tool) => { const l = Array.isArray(node?.data?.tools) ? node.data.tools : tool.allowedTools || ['Read']; return AGENT_TOOLS.filter((t) => l.includes(t)); };

// the Skill node(s) attached to the node -> the system prompt text
export function systemOf(project, node, tool) {
  const own = effective(project, node, 'agentnode', true);
  const skills = skillBlocks(project, (own.skills || []).map((r) => [r, false]));
  const system = [tool.systemPrompt, skills.length && `## Your skill: these are your instructions, follow them\n${skills.join('\n\n')}`].filter(Boolean).join('\n\n');
  return { system, hasInstructions: skills.length > 0, skills: skills.length };
}

export default async function agentNodeExecutor({ projectId, meta, params, emit, signal }) {
  const safe = params.node == null ? '' : String(params.node).replace(/[^\w.-]/g, '_'); // used in a file name: never a path separator
  const tool = getTool('agentnode'); if (!tool) throw new Error('Agent tool definition is missing');
  const project = getProject(projectId); const node = project.nodes.find((n) => n.id === params.node && n.type === 'agentnode'); if (!node) throw new Error('Agent node not found.');
  const task = String(params.task ?? node.data?.task ?? '').trim();
  if (!task) throw new Error('The Agent has no task: wire a text Variable to its Task input, or type the task in its panel.');
  const model = tool.models.some((m) => m.id === params.model) ? params.model : tool.models.some((m) => m.id === node.data?.model) ? node.data.model : tool.defaultModel;
  const effort = pickEffort(params.effort ?? node.data?.effort);
  meta.model = model; meta.label = `agent · ${nodeTitle(node)}`;
  const cwd = projectDir(projectId);
  emit({ type: 'phase', phase: 'building-context' });
  const { system, hasInstructions, skills } = systemOf(project, node, tool);
  if (!hasInstructions) emit({ type: 'log', text: 'No Skill node is attached below the Agent, so it has no instructions of its own: only the task.' });
  const tools = toolsOf(node, tool);
  emit({ type: 'log', text: `Tools allowed: ${tools.join(', ') || 'none'}` });
  emit({ type: 'log', text: `Model: ${model}${effort ? ` · effort: ${effort}` : ''} · ${skills} skill${skills === 1 ? '' : 's'}` });
  emit({ type: 'prompt', open: true, text: `----- final system prompt -----\n${system}` }); // shown open in the run terminal
  emit({ type: 'prompt', open: true, text: `----- task (user message) -----\n${task}` });
  emit({ type: 'phase', phase: 'thinking' });
  const out = await runClaude({ cwd, prompt: task, system, model, effort, allowedTools: tools, signal, maxTurns: tool.maxTurns || 8, onEvent: emit });
  const text = String(out || '').trim(); if (!text) throw new Error('The agent returned an empty answer.');
  const rel = `outputs/${safe}-agent-${meta.id}.md`;
  fs.mkdirSync(path.join(cwd, 'outputs'), { recursive: true }); fs.writeFileSync(path.join(cwd, rel), text);
  emit({ type: 'file', path: rel, action: 'Output' });
  emit({ type: 'text', text, final: true });
  return { output: rel };
}
