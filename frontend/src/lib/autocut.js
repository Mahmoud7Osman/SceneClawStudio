// Autocut logic (pure, no DOM): words + removed word indices -> time ranges to drop / keep.
// Word timestamps come from Cohere Transcribe 2's own timing heads (10 ms grid). Starts are the dependable edge; a word's end can stop
// short of its trailing sound. So a cut runs from the first removed word's START to the NEXT kept word's START (this also drops the pause after a filler),
// and both edges are snapped to the quietest 10 ms of audio nearby so we never slice through a syllable.
export const HOP = 0.01;

// Removed word indices (Set) -> [{from,to}] runs of consecutive removed words.
export function runsOf(removed, n) {
  const out = []; let s = -1;
  for (let i = 0; i <= n; i++) {
    const r = i < n && removed.has(i);
    if (r && s < 0) s = i;
    if (!r && s >= 0) { out.push({ from: s, to: i - 1 }); s = -1; }
  }
  return out;
}

// RMS envelope, one value per 10 ms hop (mono mix of the decoded channels).
export function envelope(channels, sampleRate) {
  const hop = Math.round(sampleRate * HOP), win = hop * 2, n = Math.max(0, Math.floor((channels[0].length - win) / hop));
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = i * hop; k < i * hop + win; k++) { let v = 0; for (const c of channels) v += c[k]; v /= channels.length; s += v * v; }
    env[i] = Math.sqrt(s / win);
  }
  return env;
}

// Quietest hop inside [a,b] seconds (ties -> closest to `prefer`).
function quietest(env, a, b, prefer) {
  if (!env || !env.length) return prefer;
  const lo = Math.max(0, Math.round(a / HOP)), hi = Math.min(env.length - 1, Math.round(b / HOP));
  if (hi < lo) return prefer;
  let best = lo;
  for (let i = lo; i <= hi; i++) if (env[i] < env[best] - 1e-6 || (Math.abs(env[i] - env[best]) <= 1e-6 && Math.abs(i * HOP - prefer) < Math.abs(best * HOP - prefer))) best = i;
  return best * HOP;
}

// Silence level of this recording: 9 dB above its quiet floor (10th percentile of all frames), kept between -55 dB and -40 dB
// so digital silence or a very noisy room cannot make the threshold meaningless.
export function silenceLevel(env) {
  const sorted = Array.from(env).sort((x, y) => x - y);
  const floor = sorted[Math.floor(sorted.length * 0.1)] || 0;
  return Math.min(Math.max(floor * 2.8, 10 ** (-55 / 20)), 10 ** (-40 / 20));
}

// A word's reported start is the decoder's emission time and is often 100-150 ms AFTER the sound began (measured on drawn-out "um"s).
// Walk back from it to the real onset: the last quiet frame before the sound, never earlier than `floor`, at most `maxBack` s.
// Returns null when the start is already quiet or no silence is found in range.
function onsetBefore(env, t, floor, maxBack, thr) {
  let i = Math.min(env.length - 1, Math.round(t / HOP));
  if (i < 0 || env[i] <= thr) return null;
  const stop = Math.max(0, Math.round(Math.max(floor, t - maxBack) / HOP));
  while (i > stop && env[i] > thr) i--;
  return env[i] <= thr ? i * HOP : null;
}

// Time ranges to remove. snap: seconds of search window (0 = no snapping). maxBack: how far a cut start may move earlier.
export function cutRanges(words, removed, { duration, env = null, snap = 0.06, maxBack = 0.25 } = {}) {
  const n = words.length, out = [];
  const thr = env && env.length ? silenceLevel(env) : 0;
  for (const { from, to } of runsOf(removed, n)) {
    let a = words[from].start;
    let b = to + 1 < n ? words[to + 1].start : Number.isFinite(duration) && duration > words[to].end ? duration : words[to].end; // the final word removed: cut to the end of the media (word ends are reported too early, so `end` would leave its tail)
    if (snap) {
      const floorA = from > 0 ? words[from - 1].start + HOP : 0; // never move into the previous kept word's onset
      const onset = thr ? onsetBefore(env, a, from > 0 ? Math.max(floorA, words[from - 1].end) : 0, maxBack, thr) : null;
      a = onset ?? Math.max(floorA, quietest(env, a - snap, a + snap, a));
      b = to + 1 < n ? Math.min(b, quietest(env, b - snap, b, b)) : b; // only earlier: the next kept word starts at b
    }
    if (b > a) out.push({ from: +a.toFixed(3), to: +b.toFixed(3), words: [from, to] });
  }
  return out;
}

// Complement of the cuts over [0,duration], ignoring slivers < 30 ms.
export function keepRanges(cuts, duration) {
  const out = []; let t = 0;
  for (const c of cuts) { if (c.from - t >= 0.03) out.push({ from: t, to: c.from }); t = Math.max(t, c.to); }
  if (duration - t >= 0.03) out.push({ from: t, to: duration });
  return out;
}

export const removedSeconds = (cuts) => cuts.reduce((s, c) => s + (c.to - c.from), 0);

// Cleaned word list for the CUT media: removed words dropped, the rest shifted earlier by the cut time before them.
export function retime(words, removed, cuts) {
  const shift = (t) => cuts.reduce((s, c) => s + (t >= c.to ? c.to - c.from : t > c.from ? t - c.from : 0), 0);
  return words.map((w, i) => ({ w, i })).filter(({ i }) => !removed.has(i))
    .map(({ w }) => ({ word: w.word, start: +(w.start - shift(w.start)).toFixed(3), end: +(w.end - shift(w.end)).toFixed(3) }));
}

// Silence removal: runs of quiet audio >= minSilence seconds are shortened, keeping `keep` seconds of pause on each side so
// speech is never clipped and the rhythm stays natural. Energy-based on purpose: word end times are not reliable.
export function silenceRanges(env, duration, { minSilence = 0.35, keep = 0.12 } = {}) {
  if (!env || !env.length) return [];
  const thr = silenceLevel(env), out = []; let s = -1;
  for (let i = 0; i <= env.length; i++) {
    const q = i < env.length && env[i] <= thr;
    if (q && s < 0) s = i;
    if (!q && s >= 0) {
      const a = s * HOP, b = Math.min(i * HOP, duration ?? Infinity);
      if (b - a >= minSilence && b - a - 2 * keep > 0.02) out.push({ from: +(a + keep).toFixed(3), to: +(b - keep).toFixed(3), silence: true });
      s = -1;
    }
  }
  return out;
}

// Merge two lists of cut ranges (sorted, overlapping/touching ranges become one).
export function mergeCuts(...lists) {
  const all = lists.flat().sort((x, y) => x.from - y.from), out = [];
  for (const c of all) {
    const last = out[out.length - 1];
    if (last && c.from <= last.to + 0.001) { last.to = Math.max(last.to, c.to); if (c.words) last.words = last.words ? [Math.min(last.words[0], c.words[0]), Math.max(last.words[1], c.words[1])] : c.words; if (!c.silence) delete last.silence; }
    else out.push({ ...c });
  }
  return out;
}

export const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
// Audio energy envelope used to snap cuts to quiet spots (null if the browser cannot decode the file). Only the ANALYSIS runs in the browser: the cut itself is ffmpeg on the backend.
export async function loadEnvelope(url) {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
    const a = await ctx.decodeAudioData(buf);
    return { env: envelope(Array.from({ length: a.numberOfChannels }, (_, i) => a.getChannelData(i)), a.sampleRate), duration: a.duration };
  } catch { return null; }
}
