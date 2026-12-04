// Media Injector: pure logic (no ffmpeg, no Claude). Reads an SRT with <delay N> tags (N in seconds), works out WHERE in time each
// pause goes, and shifts every cue after it. Works on word-level SRTs (one word per cue) and on ordinary subtitle SRTs.
//   word-level   "there <delay 1>"  -> after that word        "<delay 1> there" -> before it
//   normal SRT   a tag at the start / end of a cue -> before / after that cue (exact: in the gap between the cues)
//                a tag between two words of a cue  -> estimated from the characters before it, then moved to the quietest spot nearby
import { CUE_GAP } from './transcript.js';

export const DELAY_TAG = /<\s*delay\s*[:=]?\s*(\d+(?:\.\d+)?|\.\d+)\s*s?\s*>/gi; // <delay 1>  <delay 0.5>  <delay .3s>  <delay=2>
export const ANY_DELAY_TAG = /<\s*delay\b[^>]*>/gi; // also the malformed ones, so they never reach the output
export const MAX_DELAY = 60; export const MIN_DELAY = 0.01;
const MID_SEARCH = 0.35; // seconds either side of an estimated spot inside a cue
const EDGE_SEARCH = 0.5; // before the first / after the last cue: how far into the silence to look

const r3 = (x) => Math.round(x * 1000) / 1000;
const parseTs = (t) => { const m = String(t).trim().replace(',', '.').split(':').map(Number); while (m.length < 3) m.unshift(0); return m.some((x) => !Number.isFinite(x)) ? NaN : m[0] * 3600 + m[1] * 60 + m[2]; };
export const srtTs = (s) => { const ms = Math.max(0, Math.round(s * 1000)); const p = (n, l = 2) => String(n).padStart(l, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
const plain = (s) => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); // visible text: no tags of any kind
const wordsOf = (s) => (plain(s) ? plain(s).split(' ') : []);

// SRT -> cues [{ start, end, text, settings }] with the RAW text (tags kept, lines joined by \n).
export function readSrtCues(raw) {
  const cues = [];
  for (const block of String(raw).replace(/^﻿/, '').replace(/\r/g, '').split(CUE_GAP)) {
    const lines = block.split('\n'); const i = lines.findIndex((l) => l.includes('-->')); if (i < 0) continue;
    const [a, b = ''] = lines[i].split('-->'); const [endTxt, ...rest] = b.trim().split(/\s+/);
    const start = parseTs(a); const end = parseTs(endTxt || 'x'); if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    cues.push({ start, end: Math.max(start, end), text: lines.slice(i + 1).join('\n').trim(), settings: rest.join(' ') });
  }
  return cues;
}
// One word per cue (tags aside) = a word-level transcript.
export const isWordLevel = (cues) => cues.length > 0 && cues.every((c) => wordsOf(String(c.text).replace(ANY_DELAY_TAG, ' ')).length <= 1) && cues.some((c) => wordsOf(c.text).length === 1);

// Every <delay N> tag -> { cue, pos (words of the cue before it), n (words in the cue), frac (share of the cue's characters before it), seconds }
export function tagsOf(cues) {
  const out = []; const bad = [];
  cues.forEach((c, ci) => {
    const text = String(c.text); const n = wordsOf(text.replace(ANY_DELAY_TAG, ' ')).length; const total = plain(text.replace(ANY_DELAY_TAG, ' ')).length || 1;
    for (const m of text.matchAll(ANY_DELAY_TAG)) {
      const ok = m[0].match(new RegExp(DELAY_TAG.source, 'i')); const sec = ok ? Number(ok[1]) : NaN;
      if (!(sec >= MIN_DELAY && sec <= MAX_DELAY)) { bad.push({ cue: ci, tag: m[0] }); continue; }
      const before = text.slice(0, m.index).replace(ANY_DELAY_TAG, ' ');
      const ws = wordsOf(text.replace(ANY_DELAY_TAG, ' ')); const pos = wordsOf(before).length;
      out.push({ cue: ci, pos, n, frac: Math.min(1, plain(before).length / total), seconds: sec, source: 'tag', word: pos > 0 ? `after “${ws[pos - 1]}”` : ws[0] ? `before “${ws[0]}”` : '' });
    }
  });
  return { tags: out, bad };
}

// Where an insertion may go: { from, to, exact } (a window of time to search for the quietest spot), from its cue and word position.
export function windowOf(cues, ins, duration) {
  const c = cues[ins.cue]; const prev = cues[ins.cue - 1]; const next = cues[ins.cue + 1]; const dur = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  const n = ins.n ?? wordsOf(String(c.text).replace(ANY_DELAY_TAG, ' ')).length;
  if (ins.pos <= 0 || n === 0) { const from = prev ? Math.min(prev.end, c.start) : Math.max(0, c.start - EDGE_SEARCH); return { from, to: c.start, exact: true, where: 'before' }; }
  if (ins.pos >= n) { const to = next ? Math.max(next.start, c.end) : Math.min(dur, c.end + EDGE_SEARCH); return { from: c.end, to: Math.max(c.end, to), exact: true, where: 'after' }; }
  const est = c.start + (c.end - c.start) * (ins.frac ?? ins.pos / n);
  return { from: Math.max(c.start, est - MID_SEARCH), to: Math.min(c.end, est + MID_SEARCH), est, exact: false, where: 'inside' };
}

// The quietest point of [from, to] in a loudness envelope (one value per `step` seconds); ties go to the middle. No envelope: the middle.
export function quietest(env, step, from, to) {
  const mid = (from + to) / 2; if (!env?.length || !(to - from > step * 2)) return mid;
  const a = Math.max(0, Math.floor(from / step)); const b = Math.min(env.length - 1, Math.ceil(to / step)); if (b <= a) return mid;
  const sm = (i) => (env[Math.max(a, i - 1)] + env[i] * 2 + env[Math.min(b, i + 1)]) / 4; // a little smoothing: one quiet sample inside a word is not a gap
  let best = a; let bv = Infinity;
  for (let i = a; i <= b; i++) { const v = sm(i); const t = (i + 0.5) * step; if (v < bv - 1e-9 || (Math.abs(v - bv) <= 1e-9 && Math.abs(t - mid) < Math.abs((best + 0.5) * step - mid))) { bv = v; best = i; } }
  return Math.min(to, Math.max(from, (best + 0.5) * step));
}

// Insertions -> cut points [{ at, seconds, items }] sorted, same spot merged. fps: snap to whole frames (video), so audio and picture stay in step.
export function planCuts(cues, insertions, { duration, env, step = 0.01, fps, skipped } = {}) {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  const snap = (t) => (fps ? Math.round(t * fps) / fps : t);
  const cuts = [];
  for (const ins of insertions) {
    const w = windowOf(cues, ins, duration); let at = !w.exact && !env?.length ? w.est : quietest(env, step, w.from, w.to); // a gap without an envelope: its middle
    at = Math.max(0, Math.min(dur, snap(at))); if (fps && at > dur) at = Math.floor(dur * fps) / fps;
    const seconds = fps ? Math.max(1, Math.round(ins.seconds * fps)) / fps : ins.seconds;
    const hit = cuts.find((c) => Math.abs(c.at - at) < 0.0005);
    if (hit && ins.source === 'agent') { skipped?.push({ ...ins, by: hit.items.some((it) => it.source === 'tag') ? 'tag' : 'agent' }); continue; } // one pause per gap from the agent; the user's own tag always wins (two tags of the user's in one gap add up)
    if (hit) { hit.seconds += seconds; hit.items.push({ ...ins, where: w.where, exact: w.exact }); } else cuts.push({ at: r3(at), seconds, items: [{ ...ins, where: w.where, exact: w.exact }] });
  }
  return cuts.sort((a, b) => a.at - b.at).map((c) => ({ ...c, seconds: r3(c.seconds) }));
}

// Time t of the original -> time in the result. A cut AT t moves a start (the pause comes before it) but not an end (it comes after).
export const shiftStart = (cuts, t) => t + cuts.reduce((s, c) => s + (c.at <= t + 1e-6 ? c.seconds : 0), 0);
export const shiftEnd = (cuts, t) => t + cuts.reduce((s, c) => s + (c.at < t - 1e-6 ? c.seconds : 0), 0);

// The shifted SRT, tags removed, renumbered. A cue that held nothing but a tag is dropped.
export function writeShiftedSrt(cues, cuts) {
  const out = []; let k = 0;
  for (const c of cues) {
    const text = String(c.text).replace(ANY_DELAY_TAG, ' ').split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n'); if (!text) continue;
    const s = shiftStart(cuts, c.start); const e = Math.max(s, shiftEnd(cuts, c.end));
    out.push(`${++k}\n${srtTs(s)} --> ${srtTs(e)}${c.settings ? ` ${c.settings}` : ''}\n${text}\n`);
  }
  return out.join('\n');
}

// ---- agent mode: lines the model reads, with every word numbered, and its answer mapped back to cue positions
// Word-level: words grouped into short lines (a sentence end, a long silence or 14 words). Normal SRT: one line per cue.
export function agentLines(cues, words, win) {
  const inWin = (c) => !win || (c.end > win.in && c.start < win.out);
  const lines = []; let cur = null;
  const tagsIn = (text) => [...String(text).matchAll(DELAY_TAG)].map((m) => Number(m[1]));
  cues.forEach((c, ci) => {
    if (!inWin(c)) { if (cur) { lines.push(cur); cur = null; } return; }
    if (!words) { const toks = wordsOf(String(c.text).replace(ANY_DELAY_TAG, ' ')).map((w, k) => ({ cue: ci, k, w })); if (toks.length) lines.push({ start: c.start, end: c.end, toks, raw: c.text }); return; }
    const w = wordsOf(String(c.text).replace(ANY_DELAY_TAG, ' '))[0]; if (!w) return;
    if (!cur) cur = { start: c.start, end: c.end, toks: [], marks: {} };
    const pre = String(c.text).trim().match(/^<\s*delay/i) ? tagsIn(c.text) : []; const post = pre.length ? [] : tagsIn(c.text);
    if (pre.length) cur.marks[cur.toks.length - 0.5] = pre;
    cur.toks.push({ cue: ci, k: 0, w }); cur.end = c.end;
    if (post.length) cur.marks[cur.toks.length - 1] = post;
    const nx = cues[ci + 1];
    if (/[.!?…]["')\]]*$/.test(w) || cur.toks.length >= 14 || !nx || nx.start - c.end > 1.2) { lines.push(cur); cur = null; }
  });
  if (cur) lines.push(cur);
  return lines;
}
const mmss = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
// "index|start-end|[1]word [2]word ⟨pause 1s⟩ [3]word"  (⟨pause⟩ = a pause the user already marked)
export function renderLines(lines, cues) {
  return lines.map((l, i) => {
    let body;
    if (l.marks) body = l.toks.map((t, k) => `${(l.marks[k - 0.5] || []).map((s) => `⟨pause ${s}s⟩ `).join('')}[${k + 1}]${t.w}${(l.marks[k] || []).map((s) => ` ⟨pause ${s}s⟩`).join('')}`).join(' ');
    else { // a normal cue: number the words, show the user's tags where they are
      let k = 0; body = String(cues[l.toks[0].cue].text).replace(/\n/g, ' ').split(/(<\s*delay[^>]*>)/i).map((part) => {
        const m = part.match(new RegExp(`^${DELAY_TAG.source}$`, 'i')); if (m) return `⟨pause ${Number(m[1])}s⟩`;
        return wordsOf(part).map((w) => `[${++k}]${w}`).join(' ');
      }).filter(Boolean).join(' ');
    }
    return `${i}|${mmss(l.start)}-${mmss(l.end)}|${body}`;
  }).join('\n');
}
// The model's reply -> insertions in the same shape as tagsOf(). Out-of-range items are dropped.
export function parseAgentPauses(text, lines, cues) {
  const m = String(text).match(/\[[\s\S]*\]/); if (!m) throw new Error('The agent did not return a list of pauses.');
  let a; try { a = JSON.parse(m[0]); } catch { throw new Error('The agent returned an unreadable list of pauses.'); }
  const out = [];
  for (const p of Array.isArray(a) ? a : []) {
    const l = lines[Math.trunc(+p?.line)]; let after = Math.trunc(+p?.after); const sec = Math.min(MAX_DELAY, Number(p?.seconds));
    if (!l || !Number.isInteger(after) || after < 0 || after > l.toks.length || !(sec >= MIN_DELAY)) continue;
    // the model also names the word: models miscount, so the nearest word of that line with that text wins over the number
    const norm = (w) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '');
    const want = norm(p?.word);
    if (want && after > 0 && norm(l.toks[after - 1].w) !== want) { const k = l.toks.map((t, i) => (norm(t.w) === want ? i + 1 : -1)).filter((i) => i > 0).sort((a, b) => Math.abs(a - after) - Math.abs(b - after))[0]; if (k) after = k; }
    const tok = after === 0 ? l.toks[0] : l.toks[after - 1]; const pos = after === 0 ? tok.k : tok.k + 1;
    const c = cues[tok.cue]; const n = wordsOf(String(c.text).replace(ANY_DELAY_TAG, ' ')).length; const ws = wordsOf(String(c.text).replace(ANY_DELAY_TAG, ' '));
    const total = ws.join(' ').length || 1; const frac = Math.min(1, ws.slice(0, pos).join(' ').length / total);
    out.push({ cue: tok.cue, pos, n, frac, seconds: r3(sec), source: 'agent', why: String(p?.why || '').replace(/\s+/g, ' ').slice(0, 80), word: after === 0 ? `before “${tok.w}”` : `after “${tok.w}”` });
  }
  return out;
}
