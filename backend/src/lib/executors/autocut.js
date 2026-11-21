// ToolBox → WebAV Autocut, step 1 (analysis): asks Claude (Haiku by default) which words of a WORD-LEVEL transcript to cut.
// Privacy by construction: the model receives ONLY the numbered words (`index|word`) and the system prompt from toolbox/autocut.json,
// with no tools, no project context, no brand, no prompts. Nothing is cut here: the proposal is saved for the user to review/approve,
// and the cut itself runs in the browser with WebAV (needs WebCodecs).
// params: { node (the autocut node), model? }  ->  outputs/<node>-autocut-<run>.json = { media, transcript, words, cuts:[{from,to,reason}], model }
import fs from 'node:fs';
import path from 'node:path';
import { getTool } from '../toolbox.js';
import { getProject, projectDir } from '../storage.js';
import { attachmentsOf } from '../graph.js';
import { safeJoin } from '../fsx.js';
import { runClaude } from '../claude.js';

const CHUNK = 1500;

// Word-level transcript = JSON [{word,start,end}] (core/tools/parakeet-words.sh). SRT/segment files cannot be cut word by word.
export function readWords(file) {
  let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { j = null; }
  const arr = Array.isArray(j) ? j : j?.words;
  if (!Array.isArray(arr) || !arr.length || arr.some((w) => typeof w.word !== 'string' || !Number.isFinite(+w.start) || !Number.isFinite(+w.end))) {
    throw new Error('This transcript is not word-level. Autocut needs a JSON file of [{word,start,end}]: use “Create word-level transcript” in the Autocut node (parakeet-words).');
  }
  return arr.map((w) => ({ word: w.word, start: +w.start, end: +w.end }));
}

// Pull a JSON array out of the model's reply (tolerates ```fences``` or a sentence around it).
export function parseCuts(text, n) {
  const m = String(text).match(/\[[\s\S]*\]/); if (!m) throw new Error('Claude did not return a cut list.');
  let a; try { a = JSON.parse(m[0]); } catch { throw new Error('Claude returned an unreadable cut list.'); }
  const cuts = (Array.isArray(a) ? a : []).map((c) => ({ from: Math.trunc(+c.from), to: Math.trunc(+c.to), reason: String(c.reason || 'other').slice(0, 40) }))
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
  if (!transcript) throw new Error('Attach a Transcript node (word-level JSON) to this node.');
  const words = readWords(safeJoin(cwd, `transcripts/${transcript}`));
  emit({ type: 'phase', phase: 'thinking' });
  emit({ type: 'log', text: `${words.length} words → ${model}, ${Math.ceil(words.length / CHUNK)} request(s). The model sees only the numbered words.` });
  const cuts = [];
  for (let off = 0; off < words.length; off += CHUNK) {
    const prompt = words.slice(off, off + CHUNK).map((w, i) => `${off + i}|${w.word}`).join('\n');
    emit({ type: 'prompt', text: `----- system prompt -----\n${tool.systemPrompt}\n\n----- prompt (words ${off}–${Math.min(off + CHUNK, words.length) - 1}) -----\n${prompt}` });
    const reply = await runClaude({ cwd, prompt, system: tool.systemPrompt, model, allowedTools: [], signal, maxTurns: 1, onEvent: emit });
    for (const c of parseCuts(reply, words.length)) if (c.from >= off && c.to < off + CHUNK) cuts.push(c); // a range must stay inside its chunk
  }
  const rel = `outputs/${params.node}-autocut-${meta.id}.json`;
  fs.writeFileSync(path.join(cwd, rel), JSON.stringify({ media, transcript, model, words, cuts }));
  emit({ type: 'file', path: rel, action: 'Proposal' });
  emit({ type: 'text', text: `${cuts.length} cut(s) proposed. Open the node to review and approve.`, final: true });
  return { output: rel };
}
