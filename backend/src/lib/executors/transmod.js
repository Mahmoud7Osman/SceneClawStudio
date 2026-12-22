// "Transcript One-Way Modulator" ToolBox node: a transcript in (a Transcript node wired to its "transcript" input) -> a COARSER transcript out
// (every `Modulation Value` neighbouring cues merged into one that spans exactly the same time). Pure logic: lib/transmod.js. No Claude, no ffmpeg.
// The Modulation Value is the node's own value, or a whole-number Variable wired to its Modulation Value input (synced into node.data.modulation).
// Output: <stem>-by-<N>.srt in Files → Transcripts (…-by-<N>m.srt when the short last group is merged), delivered as a Transcript node.
// params: { node }  ->  { modulated: { transcript, from, to, modulation, full, leftover, merged, dropped } }
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { inDir } from '../fsx.js';
import { modulate, writeSrt, readCues, checkModulation } from '../transmod.js';

export const transcriptStem = (f) => String(f).replace(/\.words\.srt$/i, '').replace(/\.[^./]+$/, '');
// The Transcript node wired to the "transcript" input.
export function modTranscript(project, node) {
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:transcript' && x.sourceHandle === 'give');
  return (e && project.nodes.find((n) => n.id === e.source && n.type === 'transcript')) || null;
}
export const isOn = (v) => v === true || v === 'true';

export default async function transmodExecutor({ projectId, meta, params, emit }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'transmod'); if (!node) throw new Error('Transcript One-Way Modulator node not found.');
  const tn = modTranscript(p, node); const tfile = tn?.data?.file;
  if (!tfile) throw new Error('Wire a Transcript node (with a transcript file) to its “transcript” input.');
  const m = checkModulation(node.data?.modulation); const mergeLeftover = isOn(node.data?.mergeLeftover);
  const dir = path.join(projectDir(projectId), 'transcripts');
  const abs = inDir(dir, tfile); if (!fs.existsSync(abs)) throw new Error(`The transcript “${tfile}” does not exist in Files → Transcripts.`);
  meta.label = `modulate · ${path.posix.basename(tfile)} × ${m}`;
  const cues = readCues(fs.readFileSync(abs, 'utf8'), path.extname(tfile));
  const r = modulate(cues, m, { mergeLeftover });
  const outRel = `${transcriptStem(tfile)}-by-${m}${r.merged ? 'm' : ''}.srt`; const outAbs = inDir(dir, outRel);
  if (outAbs === abs) throw new Error('The output would overwrite the input.');
  fs.mkdirSync(path.dirname(outAbs), { recursive: true }); fs.writeFileSync(outAbs, writeSrt(r.cues));
  emit({ type: 'file', path: outRel, action: 'Modulated transcript' });
  emit({ type: 'log', text: `${r.from} cue${r.from === 1 ? '' : 's'} in, modulation ${m} → ${r.to} cue${r.to === 1 ? '' : 's'} out (${r.full} group${r.full === 1 ? '' : 's'} of ${m}${r.leftover ? r.merged ? `, the last ${r.leftover} folded into the group before it (${r.cues[r.cues.length - 1].count} cues)` : `, then one short group of ${r.leftover}` : ''}).` });
  if (m === 1) emit({ type: 'log', text: 'Modulation 1 keeps every cue as it is.' });
  if (m > r.from) emit({ type: 'log', text: `The Modulation Value (${m}) is larger than the number of cues (${r.from}), so everything is in one cue.` });
  if (r.dropped) emit({ type: 'log', text: `${r.dropped} cue${r.dropped === 1 ? ' has' : 's have'} no text and ${r.dropped === 1 ? 'was' : 'were'} skipped (not counted as a group member).` });
  emit({ type: 'text', text: `Modulated ${tfile} (${r.from} cues) by ${m} into ${outRel} (${r.to} cues). Same timing, coarser cues.`, final: true });
  return { modulated: { transcript: outRel, from: r.from, to: r.to, modulation: m, full: r.full, leftover: r.leftover, merged: r.merged, dropped: r.dropped }, output: `transcripts/${outRel}` };
}
