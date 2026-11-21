// Runs a core/ script (e.g. parakeet.sh) as a background run; stdout streams to the terminal.
// params: { tool, file: "videos/x.mp4", saveAs?: "x.srt", alsoTool?: "parakeet-words", alsoSaveAs?: "x.words.json" }
//   -> saveAs writes stdout into transcripts/; alsoTool then runs a second tool on the same file (after the first, never in parallel)
import fs from 'node:fs';
import path from 'node:path';
import { listTools, runTool } from '../tools.js';
import { projectDir } from '../storage.js';
import { safeJoin } from '../fsx.js';

export default async function toolExecutor({ projectId, meta, params, emit, signal }) {
  const tool = listTools().find((t) => t.id === params.tool);
  if (!tool) throw new Error(`unknown tool ${params.tool}`);
  const dir = projectDir(projectId);
  meta.label = `${tool.id} · ${params.file || ''}`;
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
  const rel = `transcripts/${path.basename(params.saveAs)}`;
  fs.writeFileSync(safeJoin(dir, rel), output + '\n');
  emit({ type: 'file', path: rel, action: 'Saved' });
  let words;
  if (params.alsoTool && params.alsoSaveAs) {
    const second = listTools().find((t) => t.id === params.alsoTool);
    if (!second) throw new Error(`unknown tool ${params.alsoTool}`);
    emit({ type: 'phase', phase: 'running-tool' });
    emit({ type: 'log', text: `$ ${second.file} ${params.file || ''}` });
    const out2 = await runTool(second, [safeJoin(dir, params.file)], { cwd: dir, signal, onErr: (c) => c.split('\n').filter((l) => l.trim()).forEach((l) => emit({ type: 'log', text: `stderr: ${l}` })) });
    if (!out2.trim()) throw new Error(`${second.id} produced no output (the transcript was saved, the word-level file was not).`);
    words = `transcripts/${path.basename(params.alsoSaveAs)}`;
    fs.writeFileSync(safeJoin(dir, words), out2 + '\n');
    emit({ type: 'file', path: words, action: 'Saved' });
  }
  return { output: rel, ...(words ? { words } : {}) };
}
