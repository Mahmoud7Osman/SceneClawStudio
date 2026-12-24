// Editing a screen recording by its action list. Two uses:
//   cut   (Virtual Desktop Agent): between two actions the agent was thinking; wherever the screen stood still that time is dropped (what MOVED,
//         a page loading, stays)
//   sync  (Action Sync): the speech is the clock and is NEVER touched. Each action is put where its words are spoken by editing the picture only:
//         it holds (freezes) when there is too little of it, and is cut when there is too much (waiting time first, then a jump over the middle)
// The planning is pure (no files), so it can be checked on its own.
import fs from 'node:fs';
import path from 'node:path';
import { run, videoEncoder, SCREEN } from './desktop.js';

const PRE = 0.12;      // picture kept before an action starts
const POST = 0.3;      // ... and after it ends, always
const HOLD = 0.6;      // a still screen is shortened to this
const MAX_TAIL = 6;    // most that is kept after an action (animations never stand still)
const INTRO = 1.0;     // most of the opening screen kept before the first action
const KEEP_TAIL = 0.6; // the end of what follows an action (its result on screen) is what is cut last
const END_PAD = 0.9;
const SHOW = 0.6;      // where the picture has to jump, this much is still seen of the action just done
const GAP = 1.0;       // words closer together than this push their actions apart: an action needs this long to be seen at all
const BEAT = 0.4;      // short pause before an action that has no words
const sum = (ranges) => ranges.reduce((n, [s, e]) => n + (e - s), 0);

// ---- cut
export async function freezes(file) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vf', 'freezedetect=n=-60dB:d=0.4', '-an', '-f', 'null', '-']);
  const out = []; for (const m of stderr.matchAll(/freeze_(start|end): (\d+(?:\.\d+)?)/g)) { if (m[1] === 'start') out.push([Number(m[2]), Infinity]); else if (out.length) out[out.length - 1][1] = Number(m[2]); }
  return out;
}
// [s, e] without the middle of its still spans, at most `cap` seconds (the start and the final moment are kept)
export function compress(s, e, still, cap) {
  const out = []; let from = s;
  for (const [fs0, fe0] of still) {
    const a = Math.max(fs0, from); const b = Math.min(fe0, e);
    if (b - a <= HOLD) continue;
    if (a + HOLD / 2 > from) out.push([from, a + HOLD / 2]);
    from = b - HOLD / 2;
  }
  if (e > from) out.push([from, e]);
  if (sum(out) <= cap) return out;
  const head = []; let left = cap - 0.5;
  for (const [a, b] of out) { if (left <= 0) break; head.push([a, Math.min(b, a + left)]); left -= b - a; }
  const last = out[out.length - 1]; head.push([Math.max(last[0], last[1] - 0.5), last[1]]);
  return head;
}
const merge = (ranges) => ranges.filter(([s, e]) => e - s > 0.001).reduce((out, [s, e]) => { const p = out[out.length - 1]; if (p && s <= p[1] + 0.001) p[1] = Math.max(p[1], e); else out.push([s, e]); return out; }, []);
// -> the opening screen, then one segment per kept action: { id, head: ranges (of the raw take) with the action in them, tail: ranges of waiting after
// it, lead: seconds from the segment's start to the action itself, raw: when that is in the take }
export function segments(actions, still, duration, skip = []) {
  const from = []; actions.forEach((a, i) => from.push(Math.min(duration, Math.max(a.start - PRE, i ? from[i - 1] : 0))));
  const out = [{ id: null, head: [], tail: merge(compress(0, from[0] ?? duration, still, INTRO)), lead: 0 }];
  actions.forEach((a, i) => {
    if (skip.includes(a.id)) return; // a mistake: its whole stretch is left out
    const to = i + 1 < actions.length ? from[i + 1] : duration; const fixed = Math.min(to, a.end + POST);
    out.push({ id: a.id, head: merge([[from[i], fixed]]), tail: merge(compress(fixed, to, still, MAX_TAIL)), lead: Math.max(0, a.at - from[i]), raw: a.at });
  });
  return out;
}
// the ranges without their first `n` seconds / only their first `n` seconds
export const dropFront = (ranges, n) => ranges.flatMap(([s, e]) => { const cut = Math.min(n, e - s); n -= cut; return e - s - cut > 0.001 ? [[s + cut, e]] : []; });
const takeFront = (ranges, n) => ranges.flatMap(([s, e]) => { const keep = Math.min(n, e - s); n -= keep; return keep > 0.001 ? [[s, s + keep]] : []; });
const length = (groups) => groups.reduce((n, g) => n + sum(g.ranges), 0);

// ---- sync (cues from actions.js; none = the plain cut recording)
// When each action happens: at its words. Only words closer together than GAP push their actions apart, as little as possible, some earlier and
// some later (least squares with a minimum distance = pool adjacent violators).
export function spread(times, gap = GAP) {
  const blocks = [];
  times.forEach((time, i) => {
    let block = { total: time - i * gap, n: 1 };
    while (blocks.length && blocks[blocks.length - 1].total / blocks[blocks.length - 1].n >= block.total / block.n) { const b = blocks.pop(); block = { total: b.total + block.total, n: b.n + block.n }; }
    blocks.push(block);
  });
  let i = 0; return blocks.flatMap((b) => Array.from({ length: b.n }, () => Math.max(0, b.total / b.n) + gap * i++));
}
// a stretch of picture in at most `room` seconds: waiting goes first (from its start, so what it led to stays), then the middle is jumped over
function fit(groups, room) {
  let over = length(groups) - room;
  const out = groups.map((g) => { const cut = g.idle ? Math.max(0, Math.min(over, sum(g.ranges) - KEEP_TAIL)) : 0; over -= cut; return { ...g, ranges: dropFront(g.ranges, cut) }; });
  if (over <= 0.001) return out;
  const all = out.flatMap((g) => g.ranges); const first = Math.min(SHOW, room / 2);
  return [{ ranges: [...takeFront(all, first), ...dropFront(all, sum(all) - (room - first))] }];
}

// cues = Map(action id -> second of the speech). -> { atoms: [{s,e,hold}] of the take, at: Map(action id -> seconds in the video), total }
export function planSync({ segs, cues = new Map(), audioDur = 0 }) {
  let last = -1; // two actions on the same word: the second just follows
  const tied = segs.filter((s) => { const cue = cues.get(s.id); if (cue == null || cue <= last) return false; last = cue; return true; });
  const fixed = new Map(spread(tied.map((s) => cues.get(s.id))).map((time, i) => [tied[i].id, time]));

  const atoms = []; let t = 0; let span = []; // span = the picture not yet placed: [{ ranges, idle, beat, pointer }]
  const add = (ranges) => { for (const [s, e] of ranges) { const p = atoms[atoms.length - 1]; if (p && !p.hold && Math.abs(s - p.e) < 0.001) p.e = e; else atoms.push({ s, e, hold: 0 }); t += e - s; } };
  const hold = (d, first) => { // freeze the last frame (with nothing before it: the first frame of what comes, at `first`)
    if (d <= 0.001) return;
    if (!atoms.length) { const one = Math.min(d, 1 / SCREEN.fps); add([[first, first + one]]); d -= one; }
    atoms[atoms.length - 1].hold += d; t += d;
  };
  // the span goes into the video, `room` seconds long. `pointer` is the pointer on its way to the next tied action: any waiting is just before it
  const place = (room, pointer = []) => {
    const groups = fit([...span, ...pointer], room); span = [];
    let spare = room - length(groups);
    for (const g of groups) {
      if (g.beat && g.ranges.length) { const beat = Math.max(0, Math.min(BEAT, spare)); hold(beat, g.ranges[0][0]); spare -= beat; }
      if (g.pointer && g.ranges.length) { hold(spare, g.ranges[0][0]); spare = 0; }
      add(g.ranges);
    }
    hold(spare, 0);
  };
  for (const seg of segs) {
    if (fixed.has(seg.id)) { // everything up to the action itself takes exactly as long as the speech takes to get to its words
      place(fixed.get(seg.id) - t, [{ ranges: takeFront(seg.head, seg.lead), pointer: true }]);
      span.push({ ranges: dropFront(seg.head, seg.lead) }, { ranges: seg.tail, idle: true });
    } else span.push({ ranges: seg.head, beat: seg.id != null }, { ranges: seg.tail, idle: true });
  }
  // the end: with a speech the picture ends with it (but the last action is always seen); without one, everything as it is
  place(audioDur ? Math.max(audioDur + END_PAD - t, GAP + END_PAD) : length(span) + BEAT * span.filter((g) => g.beat).length + END_PAD);

  const videoTime = (raw) => { let v = 0; for (const a of atoms) { if (raw < a.e) return v + Math.max(0, raw - a.s); v += a.e - a.s + a.hold; } return v; };
  const at = new Map(segs.filter((s) => s.id != null).map((s) => [s.id, fixed.get(s.id) ?? videoTime(s.raw)]));
  return { atoms, at, total: t };
}

// ---- files
// every atom is rendered on its own (frame-exact, little memory), then they are joined without re-encoding
export async function renderVideo(take, atoms, work) {
  const enc = await videoEncoder(); const fps = SCREEN.fps; const dir = path.join(work, 'parts'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const list = []; let time = 0;
  for (const a of atoms) {
    const before = Math.round(time * fps); time += a.e - a.s + a.hold; const frames = Math.round(time * fps) - before;
    if (frames <= 0) continue;
    const file = path.join(dir, `${String(list.length).padStart(4, '0')}.mp4`);
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-ss', a.s.toFixed(3), '-t', Math.max(0.1, a.e - a.s).toFixed(3), '-i', take,
      '-vf', `setpts=PTS-STARTPTS,fps=${fps},scale=trunc(iw/2)*2:trunc(ih/2)*2,tpad=stop_mode=clone:stop_duration=${(a.hold + 2).toFixed(3)}`, '-frames:v', String(frames), '-an', ...enc, file]);
    list.push(`file '${path.basename(file)}'`);
  }
  if (!list.length) throw new Error('Nothing is left of the recording after cutting.');
  const lf = path.join(dir, 'list.txt'); fs.writeFileSync(lf, list.join('\n'));
  const video = path.join(work, 'video.mp4');
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'concat', '-safe', '0', '-i', lf, '-c', 'copy', video]);
  fs.rmSync(dir, { recursive: true, force: true });
  return video;
}
export async function durationOf(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return Number(stdout.toString().trim()) || 0;
}
// the take with the thinking time cut out. -> { video (in `work`), at: Map(action id -> seconds in it), total }
export async function tighten(take, actions, skip, work) {
  const plan = planSync({ segs: segments(actions, await freezes(take), await durationOf(take), skip) });
  return { video: await renderVideo(take, plan.atoms, work), at: plan.at, total: plan.total };
}
// the speech goes in whole, as it is: silence is only added after its end, up to the picture's
export const mux = (video, audio, total, out) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', video, '-i', audio, '-map', '0:v', '-map', '1:a:0', '-af', `apad=whole_dur=${total.toFixed(3)}`, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out]);
