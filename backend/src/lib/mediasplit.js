// Media Splitter: cuts ONE media file into several clips. Each split is a named string "(start-end)" in seconds, e.g. "(0-30)" or "30 - 65.5".
// A split's text is its own panel value, unless a Prompt / Context / Transcript node is wired to the split's input port ("in:<id>", the "give" dot):
// then that node's current text is used. A Transcript node wired there splits by ITS part of the transcript (its IN/OUT markers, else the span its file covers),
// the splitter only marks IN/OUT on the same media, it never copies files. Each split has an output port "split:<id>" that goes to ONE Media node.
import fs from 'node:fs';
import path from 'node:path';
import { resolveInputs } from './outinputs.js';
import { getProject, projectDir } from './storage.js';
import { inDir } from './fsx.js';
import { parseTranscript, spanOf } from './transcript.js';
import { attachmentsOf } from './graph.js';

export const SPLIT_PREFIX = 'split:';
export const TSPLIT_PREFIX = 'tsplit:'; // the split's transcript output (only with a transcript input): goes to ONE Transcript node
const NUM = '(\\d+(?:\\.\\d+)?)'; const DASH = '(?:-|–|—|to)';
const IN_PAREN = new RegExp(`\\(\\s*${NUM}\\s*${DASH}\\s*${NUM}\\s*\\)`, 'i'); const ANY = new RegExp(`${NUM}\\s*${DASH}\\s*${NUM}`, 'i');

// "(0-30)" -> { start: 0, end: 30 } | { error }. Tolerates text around it ("split 1: (0-30)").
export function parseRange(text) {
  const t = String(text ?? '').trim(); if (!t) return { error: 'no timing given' };
  const m = t.match(IN_PAREN) || t.match(ANY); if (!m) return { error: `“${t.slice(0, 40)}” is not a timing: write it as (start-end) in seconds, e.g. (0-30)` };
  const start = Number(m[1]); const end = Number(m[2]);
  if (!(end > start)) return { error: `the end (${end}) must be after the start (${start})` };
  return { start, end };
}
export function normalizeSplits(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map((s) => ({ id: String(s?.id || '').replace(/[^A-Za-z0-9_-]/g, ''), name: String(s?.name || '').trim(), range: String(s?.range ?? '') }))
    .filter((s) => s.id && !seen.has(s.id) && seen.add(s.id));
}
// -> [{ split, text, source: 'wire'|'own', supplier?, range?|error? }]
const hasMarks = (d) => Number.isFinite(d?.in) && Number.isFinite(d?.out);
// A Transcript node wired to a split -> { start, end, tfile } | { error }
function rangeFrom(pid, sup) {
  const d = sup.data || {};
  if (!d.file) return { error: 'the Transcript node has no file yet' };
  if (hasMarks(d)) return { start: d.in, end: d.out, tfile: d.file };
  let span = null; try { const f = inDir(path.join(projectDir(pid), 'transcripts'), d.file); span = spanOf(parseTranscript(fs.readFileSync(f, 'utf8'), path.extname(f)).segments); } catch { /* handled below */ }
  return span ? { start: span.start, end: span.end, tfile: d.file } : { error: `the transcript “${d.file}” has no timing to read a range from (use .srt, .vtt or .json, or mark IN/OUT on the node)` };
}
// A splitter's transcript output wired to a split's input ("split:<id>" of a Transcript Splitter, "tsplit:<id>" of a Media Splitter): its IN/OUT on its transcript
function rangeFromSplitter(pid, proj, src, handle, seen) {
  const id = handle.slice(handle.indexOf(':') + 1); const name = src.data?.title || src.type;
  if (src.type === 'transcriptsplit') {
    const s = (src.data?.splits || []).find((x) => x.id === id); if (!s) return { error: `the split no longer exists on “${name}”` };
    if (!(Number.isFinite(s.in) && Number.isFinite(s.out) && s.out > s.in)) return { error: `“${name}” has not marked the IN/OUT of “${s.name || s.suffix}” yet: run it first` };
    const att = attachmentsOf(proj, src.id).find((a) => a.type === 'transcript' && a.data?.file);
    return { start: s.in, end: s.out, tfile: att?.data.file || src.data?.file || '' };
  }
  if (src.type === 'mediasplit') {
    if (seen.has(src.id)) return { error: 'Media Splitters feed each other in a loop' };
    const r = resolveSplits(pid, src, new Set([...seen, src.id])).find((x) => x.split.id === id); if (!r) return { error: `the split no longer exists on “${name}”` };
    return r.error ? { error: `“${name}”: ${r.error}` } : { start: r.start, end: r.end, tfile: r.tfile || '' };
  }
  return { error: `a ${src.type} node cannot supply a timing` };
}
export function resolveSplits(pid, node, seen = new Set([node.id])) {
  const splits = normalizeSplits(node.data?.splits); const proj = getProject(pid);
  const wired = resolveInputs(pid, node.id, splits.map((s) => ({ id: s.id, name: s.name || s.id, type: 'text' })));
  return splits.map((s, i) => {
    const e = proj.edges.find((x) => x.target === node.id && x.targetHandle === `in:${s.id}` && x.sourceHandle === 'give'); const sup = e && proj.nodes.find((n) => n.id === e.source);
    const se = proj.edges.find((x) => x.target === node.id && x.targetHandle === `in:${s.id}` && /^t?split:/.test(String(x.sourceHandle))); const ss = se && proj.nodes.find((n) => n.id === se.source);
    if (ss) { const title = ss.data?.title || ss.type; return { split: s, source: 'transcript', supplier: title, ...rangeFromSplitter(pid, proj, ss, se.sourceHandle, seen) }; }
    if (sup && sup.type === 'transcript') { const title = sup.data?.label || sup.data?.title || sup.data?.file || sup.type; const r = rangeFrom(pid, sup); return { split: s, source: sup.type, supplier: title, ...r }; }
    const w = wired[i]; let text = s.range; let source = 'own';
    if (w.text !== undefined) { text = w.text; source = 'wire'; } else if (w.error) return { split: s, source: 'wire', supplier: w.supplier, error: w.error };
    return { split: s, text, source, supplier: w.supplier, ...parseRange(text) };
  });
}
