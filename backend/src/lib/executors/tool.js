// Runs a core/ script (e.g. transcribe.sh) as a background run; stdout streams to the terminal.
// params: { tool, file: "videos/x.mp4", saveAs?: "x.srt", alsoTool?: "transcribe-words", alsoSaveAs?: "x.words.srt" }
//   -> saveAs writes stdout into transcripts/; alsoTool then runs a second tool on the same file (after the first, never in parallel)
import fs from 'node:fs';
import path from 'node:path';
import { listTools, runTool } from '../tools.js';
import { projectDir } from '../storage.js';
import { safeJoin } from '../fsx.js';
// an output name that may carry folders ("intro/talk.srt"): no "..", no leading slash
const relOut = (n) => String(n || '').replace(/\\/g, '/').split('/').filter((x) => x && x !== '.' && x !== '..').join('/');
import { wordsJsonToSrt } from '../wordsSrt.js';

// transcribe-words prints word-level JSON on stdout (an internal pipe format). It is never stored: a <name>.words.srt (one word per cue) is saved instead.
// An empty word list ("[]") or one with no usable words is an error, never a file holding "[]".
const forSave = (rel, raw) => {
  if (!/\.words\.srt$/i.test(rel)) return raw;
  if (/^\s*\[\s*\]\s*$/.test(raw)) throw new Error('No words were recognised (empty word list), the word-level file was not saved.');
  const srt = wordsJsonToSrt(raw);
  if (srt === '') throw new Error('No usable words were recognised, the word-level file was not saved.');
  return srt ?? raw;
};

// The transcription tools were renamed when Parakeet was replaced by Cohere Transcribe 2: old ids (saved runs, webhooks, agents) still work
const RENAMED = { parakeet: 'transcribe', 'parakeet-words': 'transcribe-words' };
export const toolId = (id) => RENAMED[id] || id;

export default async function toolExecutor({ projectId, meta, params, emit, signal }) {
  if (RENAMED[params.tool]) params = { ...params, tool: RENAMED[params.tool] };
  if (RENAMED[params.alsoTool]) params = { ...params, alsoTool: RENAMED[params.alsoTool] };
  const tool = listTools().find((t) => t.id === params.tool);
  if (!tool) throw new Error(`unknown tool ${params.tool}`);
  const dir = projectDir(projectId);
  meta.label = `${tool.id} · ${params.file || ''}`; meta.tool = tool.id; // meta.tool: read by $$runtime_status$$
  emit({ type: 'phase', phase: 'running-tool' });
  emit({ type: 'log', text: `$ ${tool.file} ${params.file || ''}` });
  let buf = '';
  const output = await runTool(tool, params.file ? [safeJoin(dir, params.file)] : [], {
    cwd: dir, signal,
    onChunk: (c) => { buf += c; const lines = buf.split('\n'); buf = lines.pop(); lines.forEach((l) => l.trim() && emit({ type: 'log', text: l })); },
    onErr: (c) => c.split('\n').filter((l) => l.trim()).forEach((l) => emit({ type: 'log', text: `stderr: ${l}` })),
  });
  if (buf.trim()) emit({ type: 'log', text: buf });
  if (!params.saveAs) return {};
  if (!output.trim()) throw new Error('The tool produced no output, nothing saved.');
  const rel = `transcripts/${relOut(params.saveAs)}`; // media in a folder -> its transcript in the same folder of Transcripts
  const body = forSave(rel, output);
  fs.mkdirSync(path.dirname(safeJoin(dir, rel)), { recursive: true });
  fs.writeFileSync(safeJoin(dir, rel), body.trimEnd() + '\n');
  emit({ type: 'file', path: rel, action: 'Saved' });
  let words;
  if (params.alsoTool && params.alsoSaveAs) {
    const second = listTools().find((t) => t.id === params.alsoTool);
    if (!second) throw new Error(`unknown tool ${params.alsoTool}`);
    emit({ type: 'phase', phase: 'running-tool' });
    emit({ type: 'log', text: `$ ${second.file} ${params.file || ''}` });
    const out2 = await runTool(second, [safeJoin(dir, params.file)], { cwd: dir, signal, onErr: (c) => c.split('\n').filter((l) => l.trim()).forEach((l) => emit({ type: 'log', text: `stderr: ${l}` })) });
    if (!out2.trim()) throw new Error(`${second.id} produced no output (the transcript was saved, the word-level file was not).`);
    words = `transcripts/${relOut(params.alsoSaveAs)}`;
    const body = forSave(words, out2);
    fs.mkdirSync(path.dirname(safeJoin(dir, words)), { recursive: true });
    fs.writeFileSync(safeJoin(dir, words), body.trimEnd() + '\n');
    emit({ type: 'file', path: words, action: 'Saved' });
  }
  if (!words && /\.words\.srt$/i.test(rel)) words = rel; // a word-level-only run (Transcribe with word level on): its one file IS the word-level transcript
  return { output: rel, ...(words ? { words } : {}) };
}
