// Fish Scripting Agent: Claude adds Fish Audio control tags to a finished script and never changes its words. Tags (Fish Audio docs, S3 Pro):
//   [break] short pause · [long-break] extended pause · natural-language [bracket] cues ([calm], [whispering] ...) · paired scoped tags
//   <slow>..</slow> <whisper> <emphasis> <soft> <fast> <stress> <forceful>.
// Input: node.data.script (a Variable wired to its Script input, or typed) + extra instructions (node.data.instructions: typed or wired to its Instructions
// input, plus the text of a Prompt / Context node wired to its Prompt dot). Output: the tagged script, delivered by the engine as a Variable.
// Safety net: the words are compared with the input after the tags are stripped; a changed script is retried once, then refused.
// params: { node, model?, effort? }  ->  { output: 'outputs/<node>-fish-script-<run>.md', tags: n }
import fs from 'node:fs';
import path from 'node:path';
import { getTool } from '../toolbox.js';
import { getProject, projectDir } from '../storage.js';
import { runClaude, pickEffort } from '../claude.js';

const SCOPED = '(?:whisper|emphasis|soft|fast|slow|stress|forceful)';
const TAG = new RegExp(`\\[[^\\]\\n]{1,80}\\]|</?${SCOPED}>`, 'gi');
export const stripTags = (t) => String(t || '').replace(TAG, ' ');
const wordsOf = (t) => stripTags(t).toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || [];
export const countTags = (t) => (String(t || '').match(TAG) || []).length;
const unfence = (t) => String(t || '').trim().replace(/^```[a-z]*\n([\s\S]*?)\n```$/i, '$1').trim();
// the first place where the tagged text no longer says what the original said (for the retry message)
function firstDiff(a, b) { const x = wordsOf(a), y = wordsOf(b); const n = Math.min(x.length, y.length); let i = 0; while (i < n && x[i] === y[i]) i++; return i === x.length && i === y.length ? null : { at: i, was: x.slice(Math.max(0, i - 3), i + 4).join(' '), now: y.slice(Math.max(0, i - 3), i + 4).join(' ') }; }

// The extra instructions: typed / wired text on the node + a Prompt or Context node wired to its Prompt dot (in:prompt, "give")
export function instructionsOf(project, node) {
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:prompt' && x.sourceHandle === 'give');
  const src = e && project.nodes.find((n) => n.id === e.source && ['prompt', 'context'].includes(n.type) && !n.data?.isolated);
  return [String(node.data?.instructions || '').trim(), String(src?.data?.text || '').trim()].filter(Boolean).join('\n\n');
}

export default async function fishScriptExecutor({ projectId, meta, params, emit, signal }) {
  const tool = getTool('fishscript'); if (!tool) throw new Error('Fish Scripting Agent tool definition is missing');
  const project = getProject(projectId); const node = project.nodes.find((n) => n.id === params.node && n.type === 'fishscript'); if (!node) throw new Error('Fish Scripting Agent node not found.');
  const script = String(node.data?.script || '').trim(); if (!script) throw new Error('There is no script to tag: wire a Variable holding it to the Script input, or type it in the panel.');
  const model = tool.models.some((m) => m.id === params.model) ? params.model : tool.defaultModel;
  meta.model = model; meta.label = 'fish script tags';
  const cwd = projectDir(projectId); const extra = instructionsOf(project, node);
  const ask = (note) => [
    extra ? `## Extra instructions (they win over your defaults)\n${extra.slice(0, 4000)}` : '## Extra instructions\nNone: slow the narration down with natural pauses.',
    note, `## The script (add tags to it, change no words)\n<<<\n${script}\n>>>`,
  ].filter(Boolean).join('\n\n');
  let prompt = ask(''); let text = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    emit({ type: 'prompt', text: prompt }); emit({ type: 'phase', phase: attempt ? 'thinking (second try)' : 'thinking' });
    const out = await runClaude({ cwd, prompt, system: tool.systemPrompt, model, effort: pickEffort(params.effort), allowedTools: tool.allowedTools || [], signal, maxTurns: tool.maxTurns || 2, onEvent: emit });
    text = unfence(out); if (!text) throw new Error('Claude returned an empty script.');
    const diff = firstDiff(script, text); if (!diff) break;
    emit({ type: 'log', text: `The agent changed the words (around “${diff.was}” → “${diff.now}”).` });
    if (attempt) throw new Error(`The agent changed the words of the script (around “${diff.was}” → “${diff.now}”), which it must never do. Run it again, or add to the instructions that it may only insert tags.`);
    prompt = ask(`## Your previous answer changed the words\nAround “${diff.was}” you wrote “${diff.now}”. Do it again: copy the script word for word and ONLY insert tags between words.`);
  }
  const tags = countTags(text);
  if (!tags) emit({ type: 'log', text: 'The agent added no tags (the script needed none, or the instructions asked for none).' });
  const rel = `outputs/${String(params.node).replace(/[^\w.-]/g, '_')}-fish-script-${meta.id}.md`;
  fs.mkdirSync(path.join(cwd, 'outputs'), { recursive: true }); fs.writeFileSync(path.join(cwd, rel), text);
  emit({ type: 'file', path: rel, action: 'Output' });
  emit({ type: 'text', text, final: true });
  return { output: rel, tags };
}
