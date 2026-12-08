// "Media Splitter": marks IN/OUT on the media. It never cuts or copies the file: every split becomes a Media node that points at the SAME file with its own IN and OUT markers
// (engine.js delivers them to the wired Media nodes; a Video node fed by one takes the markers as its timeline window).
// params: { node }  ->  result { outputs: [{ id, name, file, in, out, transcript?: { file, in, out } }] }
// With a Transcript (attached node, or the Transcript node wired to the split) each split also marks the same window on that transcript file.
// transcript.fromInput: the split's timing came from a Transcript node wired to its input (not typed numbers): then no Transcript node is added to the canvas.
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { attachmentsOf, sourceMediaOf, mediaFilterOf } from '../graph.js';
import { inDir } from '../fsx.js';
import { probe } from '../compose.js';
import { resolveSplits } from '../mediasplit.js';

export default async function mediasplitExecutor({ projectId, meta, params, emit }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'mediasplit');
  if (!node) throw new Error('Media Splitter node not found.');
  const { media: att } = sourceMediaOf(p, node.id); const file = att?.data.file || node.data.file; // the attached Media node
  const filter = mediaFilterOf(p, att); // a Media node keyed by a Chroma Key (filterFrom): every split carries it
  if (!file) throw new Error('It has no media: attach a Media node or pick a file in its panel.');
  const src = inDir(path.join(projectDir(projectId), 'videos'), file); if (!fs.existsSync(src)) throw new Error(`The media file “${file}” does not exist in Files → Videos.`);
  const rows = resolveSplits(projectId, node); if (!rows.length) throw new Error('It has no splits: add at least one in its panel.');
  const bad = rows.find((r) => r.error); if (bad) throw new Error(`Split “${bad.split.name || bad.split.id}”: ${bad.error}.`);
  const duration = probe(src).duration; if (!duration) throw new Error('Could not read the media duration (is ffprobe installed?).');
  const tAtt = attachmentsOf(p, node.id).find((a) => a.type === 'transcript' && a.data?.file); const tAttached = tAtt?.data.file || '';
  if (tAttached && !fs.existsSync(inDir(path.join(projectDir(projectId), 'transcripts'), tAttached))) throw new Error(`The transcript “${tAttached}” does not exist in Files → Transcripts.`);
  meta.label = `split · ${file}`;
  const outputs = []; emit({ type: 'phase', phase: 'marking' });
  for (const [i, r] of rows.entries()) {
    const name = r.split.name || `split ${i + 1}`; const start = +r.start.toFixed(3); let end = r.end;
    if (start >= duration) throw new Error(`Split “${name}”: it starts at ${start}s but the media is only ${duration.toFixed(1)}s long.`);
    if (end > duration) { emit({ type: 'log', text: `Split “${name}”: the end (${end}s) is past the media (${duration.toFixed(1)}s), marked at the end.` }); end = duration; }
    end = +end.toFixed(3); const tfile = tAttached || r.tfile || '';
    emit({ type: 'log', text: `${name}: IN ${start}s → OUT ${end}s of ${file}${tfile ? ` (and of ${tfile})` : ''}` });
    outputs.push({ id: r.split.id, name, file, in: start, out: end, filterFrom: filter?.id, ...(tfile ? { transcript: { file: tfile, in: start, out: end, fromInput: !!r.tfile } } : {}) });
  }
  if (filter) emit({ type: 'log', text: `Every output carries the Chroma Key “${filter.data?.title || 'Chroma Key'}”: a Video node fed by it is keyed with it.` });
  return { outputs };
}
