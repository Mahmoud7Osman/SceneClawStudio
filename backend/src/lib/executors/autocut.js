// ToolBox → Autocut Agent, step 1 (analysis): asks Claude (Haiku by default) which words of a WORD-LEVEL transcript to cut.
// Privacy by construction: the model receives ONLY the numbered words (`index|word`) and the system prompt from toolbox/autocut.json,
// with no tools, no project context, no brand, no prompts. Nothing is cut here: the proposal is saved for the user to review/approve,
// and the cut itself is step 2 (executors/autocutcut.js, ffmpeg). Besides fillers the agent obeys instructions the speaker addresses to the "Autocut agent" in the
// transcript ("Autocut agent, cut from here" ... "Autocut agent, end cut here"); toolbox/autocut.json has the rules.
// params: { node (the autocut node), model? }  ->  outputs/<node>-autocut-<run>.json = { media, transcript, words, cuts:[{from,to,reason}], model }
import fs from 'node:fs';
import path from 'node:path';
import { getTool } from '../toolbox.js';
import { getProject, projectDir } from '../storage.js';
import { attachmentsOf } from '../graph.js';
import { safeJoin } from '../fsx.js';
import { srtToWords } from '../wordsSrt.js';
import { runClaude, pickEffort } from '../claude.js';

const CHUNK = 3000; // words per request. A cut instruction can run across parts: an item with "open": true carries into the next request

// Word-level transcript = an SRT with ONE WORD PER CUE (<name>.words.srt, made by core/tools/transcribe-words.sh). Ordinary subtitle SRTs cannot be cut word by word.
export function readWords(file) {
  const words = srtToWords(fs.readFileSync(file, 'utf8'));
  if (!words) throw new Error('This transcript is not word-level. Autocut needs an SRT with one word per cue (.words.srt): use “Create word-level transcript” in the Autocut node.');
  return words;
}

// Pull a JSON array out of the model's reply (tolerates ```fences``` or a sentence around it).
export function parseCuts(text, n) {
  const m = String(text).match(/\[[\s\S]*\]/); if (!m) throw new Error('Claude did not return a cut list.');
  let a; try { a = JSON.parse(m[0]); } catch { throw new Error('Claude returned an unreadable cut list.'); }
  const cuts = (Array.isArray(a) ? a : []).map((c) => ({ from: Math.trunc(+c.from), to: Math.trunc(+c.to), reason: String(c.reason || 'other').slice(0, 40), ...(c.open ? { open: true } : {}) }))
    .filter((c) => Number.isInteger(c.from) && Number.isInteger(c.to) && c.from >= 0 && c.to >= c.from && c.to < n)
    .sort((x, y) => x.from - y.from);
  const out = []; for (const c of cuts) { if (!out.length || c.from > out[out.length - 1].to) out.push(c); } // drop overlaps
  return out;
}

export default async function autocutExecutor({ projectId, meta, params, emit, signal }) {
  const tool = getTool('autocut'); if (!tool) throw new Error('Autocut definition is missing (backend/toolbox/autocut.json)');
  const model = tool.models.some((m) => m.id === params.model) ? params.model : tool.defaultModel;
  meta.model = model; meta.label = 'autocut';
  const project = getProject(projectId); const cwd = projectDir(projectId);
  const atts = attachmentsOf(project, params.node);
  const media = atts.find((a) => a.type === 'media' && a.data?.file)?.data.file;
  const transcript = atts.find((a) => a.type === 'transcript' && a.data?.file)?.data.file;
  if (!media) throw new Error('Attach a Media node (audio or video) to this node.');
  if (!transcript) throw new Error('Attach a Transcript node (word-level .words.srt) to this node.');
  const words = readWords(safeJoin(cwd, `transcripts/${transcript}`));
  const extra = atts.filter((a) => a.type === 'prompt').map((a) => String(a.data?.text || '').trim()).filter(Boolean).join('\n\n'); // Prompt node(s): the user's extra instructions
  const system = extra ? `${tool.systemPrompt}\n\nEXTRA INSTRUCTIONS FROM THE USER (follow them in addition to the rules above; they never override the rule that every spoken "Autocut agent" command is cut itself, and the output format stays exactly the same):\n${extra}` : tool.systemPrompt;
  if (extra) emit({ type: 'log', text: `A Prompt node adds ${extra.length} characters of extra instructions to the system prompt.` });
  emit({ type: 'phase', phase: 'thinking' });
  emit({ type: 'log', text: `${words.length} words → ${model}, ${Math.ceil(words.length / CHUNK)} request(s). The model sees only the numbered words (it also follows “Autocut agent, …” instructions spoken in them).` });
  const cuts = []; let open = false; // an "Autocut agent" cut instruction still running at the end of the previous part
  for (let off = 0; off < words.length; off += CHUNK) {
    const prompt = (open ? `[An "Autocut agent" cut instruction from the previous part is STILL OPEN: cut from index ${off} until the speaker ends it ("end cut" or similar), and cut that end command too. If it never ends in this part, cut through the last index and set "open": true.]\n` : '') + words.slice(off, off + CHUNK).map((w, i) => `${off + i}|${w.word}`).join('\n');
    emit({ type: 'prompt', text: `----- system prompt -----\n${system}\n\n----- prompt (words ${off}–${Math.min(off + CHUNK, words.length) - 1}) -----\n${prompt}` });
    const reply = await runClaude({ cwd, prompt, system, model, effort: pickEffort(params.effort), allowedTools: [], signal, maxTurns: 1, onEvent: emit });
    const got = parseCuts(reply, words.length).filter((c) => c.from >= off && c.to < off + CHUNK); // a range must stay inside its chunk
    for (const c of got) cuts.push(c);
    open = got.some((c) => c.open && c.to === Math.min(off + CHUNK, words.length) - 1);
  }
  const rel = `outputs/${params.node}-autocut-${meta.id}.json`;
  fs.writeFileSync(path.join(cwd, rel), JSON.stringify({ media, transcript, model, words, cuts }));
  emit({ type: 'file', path: rel, action: 'Proposal' });
  emit({ type: 'text', text: `${cuts.length} cut(s) proposed. Open the node to review and approve.`, final: true });
  return { output: rel };
}
