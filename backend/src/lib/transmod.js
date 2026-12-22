// Transcript One-Way Modulator: pure logic (no files, no Claude). It makes a transcript COARSER, never finer:
// every group of `modulation` neighbouring cues becomes ONE cue that starts when the first of them starts and ends when the last of them ends,
// with their text joined by a space. So a word-by-word SRT with modulation 5 becomes 5-word cues, and an ordinary SRT with modulation 2 becomes
// cues that each hold two of the original ones. Timings are never calculated or rounded: they are the original cue times (the group's earliest
// start and latest end), so the output covers exactly the same time as the input, and the audio / video they belong to is not touched.
// Edge case: when the number of cues is not a multiple of the modulation (10 cues, modulation 4 -> 4 + 4 + 2), the last group is shorter.
//   mergeLeftover false (default): the short group stays its own cue, so no cue is ever longer than asked for.
//   mergeLeftover true: it is folded into the group before it (4 + 6), so no cue is ever SHORTER than asked for (except when there is only one group).
// A modulation of 1 gives the same cues back; a modulation larger than the number of cues gives one cue with everything in it.
import { readSrtCues, srtTs } from './mediainject.js';
import { parseTranscript } from './transcript.js';

export const MAX_MODULATION = 100000;
const clean = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

// -> an integer >= 1, or throws. Accepts 5, "5", "5.0", " 5 "; refuses 2.5, 0, -1, "", "abc" (it never rounds for you: 2.5 words per cue is not a thing)
export function checkModulation(v) {
  const s = String(v ?? '').trim();
  if (s === '') throw new Error('The Modulation Value is empty: give a whole number of 1 or more.');
  const x = Number(s);
  if (!Number.isFinite(x)) throw new Error(`The Modulation Value “${s.slice(0, 30)}” is not a number: give a whole number of 1 or more.`);
  if (!Number.isInteger(x)) throw new Error(`The Modulation Value ${s.slice(0, 30)} is not a whole number: give a whole number of 1 or more (a group is made of whole cues).`);
  if (x < 1) throw new Error(`The Modulation Value is ${x}: it must be 1 or more (1 keeps the transcript as it is).`);
  if (x > MAX_MODULATION) throw new Error(`The Modulation Value ${x} is too large (the limit is ${MAX_MODULATION}).`);
  return x;
}

// cues [{ start, end, text }] (seconds) -> { cues: [{ start, end, text, count }], from, to, full, leftover, dropped }
//   from: cues read (empty ones are not counted), to: cues written, full: groups of exactly `modulation`, leftover: size of the short group (0: none)
export function modulate(input, modulation, { mergeLeftover = false } = {}) {
  const m = checkModulation(modulation);
  const all = (input || []).filter((c) => c && Number.isFinite(c.start) && Number.isFinite(c.end));
  const units = all.map((c) => ({ start: c.start, end: Math.max(c.start, c.end), text: clean(c.text) })).filter((c) => c.text); // a cue with no words in it is not a unit
  const dropped = all.length - units.length;
  if (!units.length) throw new Error('The transcript has no cues with text, so there is nothing to modulate.');
  const groups = [];
  for (let i = 0; i < units.length; i += m) groups.push(units.slice(i, i + m));
  const leftover = groups.length && groups[groups.length - 1].length < m ? groups[groups.length - 1].length : 0;
  const full = groups.length - (leftover ? 1 : 0);
  if (mergeLeftover && leftover && groups.length > 1) { const tail = groups.pop(); groups[groups.length - 1] = groups[groups.length - 1].concat(tail); }
  const cues = groups.map((g) => ({ start: Math.min(...g.map((c) => c.start)), end: Math.max(...g.map((c) => c.end)), text: g.map((c) => c.text).join(' '), count: g.length }));
  return { cues, from: units.length, to: cues.length, full, leftover, dropped, modulation: m, merged: !!(mergeLeftover && leftover && full > 0) };
}

export const writeSrt = (cues) => cues.map((c, i) => `${i + 1}\n${srtTs(c.start)} --> ${srtTs(c.end)}\n${c.text}\n`).join('\n');

// a transcript file's text -> cues (the .srt keeps its text exactly; .vtt / .json go through the shared reader). Plain text has no times: refused.
export function readCues(raw, ext) {
  ext = String(ext ?? '').toLowerCase();
  if (ext === '.srt') return readSrtCues(raw).map((c) => ({ start: c.start, end: c.end, text: c.text }));
  if (ext === '.vtt' || ext === '.json') { const r = parseTranscript(String(raw), ext, 0, { keepDelay: true }); if (!r.exact) throw new Error('This transcript has no timings.'); return r.segments; }
  throw new Error(`A ${ext || 'plain-text'} transcript has no timestamps, so it cannot be modulated: use an .srt, .vtt or .json transcript.`);
}
