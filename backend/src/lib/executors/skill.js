// "Save result as skill": Claude studies one node (its transcript window, the user's prompts, the agents' design plan and
// the final Remotion scene) and writes a reusable Claude skill (SKILL.md format) into <project>/skills/<name>.md.
// params: { node, model? }  ->  { output: "skills/<name>.md" }
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { buildSkillPrompt } from '../context.js';
import { runClaude, pickEffort } from '../claude.js';
import { nodeTitle } from '../graph.js';

const SYSTEM = `You write reusable Claude skills. Given ONE finished video-editing node (its intent, the visual design plan and the Remotion implementation), distil it into a skill another run can apply to a different clip.
Respond with ONLY the contents of a single Markdown file, nothing before or after it, in exactly this shape:
---
name: kebab-case-skill-name
description: One or two sentences: what the skill does and when to use it.
---
# Title
## When to use
## Inputs (what to ask for / what to read: transcript window, assets, brand)
## Recipe (numbered, concrete steps; layout, typography, motion, timing as parameters, not hard-coded values from this clip)
## Remotion implementation notes (reusable, parameterised snippets and pitfalls)
## Checklist
Generalise: replace this clip's specific text, names and timecodes with parameters. Keep it under about 250 lines.`;

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'skill';

export default async function skillExecutor({ projectId, meta, params, emit, signal }) {
  const project = getProject(projectId); const node = project.nodes.find((n) => n.id === params.node);
  if (!node) throw new Error('Node not found');
  const cwd = projectDir(projectId);
  meta.label = `skill · ${nodeTitle(node)}`;
  meta.model = ['sonnet', 'opus', 'haiku'].includes(params.model) ? params.model : 'sonnet';
  emit({ type: 'phase', phase: 'building-context' });
  const prompt = buildSkillPrompt(project, node.id);
  emit({ type: 'prompt', text: prompt });
  emit({ type: 'phase', phase: 'thinking' });
  let out = await runClaude({ cwd, prompt, system: SYSTEM, model: meta.model, effort: pickEffort(params.effort), allowedTools: [], signal, onEvent: (e) => e.type === 'usage' && emit(e) });
  out = out.trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, '$1').trim();
  if (!out) throw new Error('Claude returned an empty skill.');
  if (!/^---\n[\s\S]*?\n---/.test(out)) out = `---\nname: ${slug(nodeTitle(node))}\ndescription: Skill saved from the node "${nodeTitle(node)}".\n---\n\n${out}`;
  const name = slug(out.match(/^name:\s*(.+)$/m)?.[1] || nodeTitle(node));
  fs.mkdirSync(path.join(cwd, 'skills'), { recursive: true });
  let rel = `skills/${name}.md`;
  for (let i = 2; fs.existsSync(path.join(cwd, rel)); i++) rel = `skills/${name}-${i}.md`; // never overwrite an earlier skill
  fs.writeFileSync(path.join(cwd, rel), out + '\n');
  emit({ type: 'file', path: rel, action: 'Skill' });
  emit({ type: 'text', text: out, final: true });
  return { output: rel };
}
