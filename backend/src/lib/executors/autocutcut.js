// "Autocut Agent", step 2 (the cut): joins the KEEP ranges the user approved into ONE new media file with ffmpeg (trim + concat, a 10 ms fade on every
// joint so nothing clicks) and writes the matching word-level transcript (removed words dropped, the rest shifted earlier by the cut time before them).
// params: { node, proposal: 'outputs/<node>-autocut-<run>.json', keep: [{from,to}] (seconds), cuts: [{from,to}] (seconds, what is removed), removed: [word index] }
//   -> { cut: { media, transcript, seconds, removedSeconds } }   (engine.js delivers them to the wired Media / Transcript nodes)
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { projectDir } from '../storage.js';
import { inDir, safeJoin } from '../fsx.js';
import { wordsToSrt } from '../wordsSrt.js';
import { videoCodec } from './mediamerge.js';

const AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus)$/i;
const FADE = 0.01; const RATE = 48000;
const f3 = (x) => +x.toFixed(3);

// Cleaned word list for the CUT media: removed words dropped, the rest shifted earlier by the cut time before them (same maths as frontend/src/lib/autocut.js retime).
export function retime(words, removed, cuts) {
  const shift = (t) => cuts.reduce((s, c) => s + (t >= c.to ? c.to - c.from : t > c.from ? t - c.from : 0), 0);
  return words.map((w, i) => ({ w, i })).filter(({ i }) => !removed.has(i))
    .map(({ w }) => ({ word: w.word, start: f3(w.start - shift(w.start)), end: f3(w.end - shift(w.end)) }));
}

function probeMedia(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-show_entries', 'format=duration', '-of', 'json', file], { encoding: 'utf8' }));
  const st = j.streams || [];
  return { hasV: !AUDIO.test(file) && st.some((s) => s.codec_type === 'video'), hasA: st.some((s) => s.codec_type === 'audio'), dur: Number(j.format?.duration) || 0 };
}

export default async function autocutcutExecutor({ projectId, meta, params, emit, signal }) {
  const dir = projectDir(projectId); meta.label = 'autocut · cutting';
  const proposal = JSON.parse(fs.readFileSync(safeJoin(dir, String(params.proposal || '')), 'utf8'));
  const media = String(proposal.media || ''); const src = inDir(path.join(dir, 'videos'), media);
  if (!fs.existsSync(src)) throw new Error(`The media file “${media}” does not exist in Files → Videos.`);
  const info = probeMedia(src); const dur = info.dur;
  const keep = (Array.isArray(params.keep) ? params.keep : []).map((k) => ({ from: Math.max(0, +k.from), to: dur ? Math.min(dur, +k.to) : +k.to })).filter((k) => Number.isFinite(k.from) && Number.isFinite(k.to) && k.to - k.from >= 0.03).sort((a, b) => a.from - b.from);
  if (!keep.length) throw new Error('nothing is left to keep: every range was cut.');
  const cuts = (Array.isArray(params.cuts) ? params.cuts : []).map((c) => ({ from: +c.from, to: +c.to })).filter((c) => Number.isFinite(c.from) && Number.isFinite(c.to) && c.to > c.from);
  const removed = new Set((Array.isArray(params.removed) ? params.removed : []).map(Number));
  const video = info.hasV; const audio = info.hasA; if (!video && !audio) throw new Error('the media has no audio or video stream.');
  const total = keep.reduce((s, k) => s + k.to - k.from, 0);
  emit({ type: 'phase', phase: 'cutting' });
  emit({ type: 'log', text: `${media}: keeping ${keep.length} range${keep.length === 1 ? '' : 's'} (${f3(total)}s of ${f3(dur)}s), removing ${f3(Math.max(0, dur - total))}s` });
  // one trim per kept range, joined with concat; a script file because a long recording can have hundreds of ranges
  const parts = []; const labels = [];
  keep.forEach((k, i) => {
    const len = k.to - k.from; const fd = Math.min(FADE, len / 2);
    if (video) parts.push(`[0:v:0]trim=start=${k.from}:end=${k.to},setpts=PTS-STARTPTS[v${i}]`);
    if (audio) parts.push(`[0:a:0]atrim=start=${k.from}:end=${k.to},asetpts=PTS-STARTPTS,aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,afade=t=in:d=${fd},afade=t=out:st=${f3(len - fd)}:d=${fd}[a${i}]`);
    labels.push(`${video ? `[v${i}]` : ''}${audio ? `[a${i}]` : ''}`);
  });
  parts.push(`${labels.join('')}concat=n=${keep.length}:v=${video ? 1 : 0}:a=${audio ? 1 : 0}${video ? '[v]' : ''}${audio ? '[a]' : ''}`);
  const base = media.replace(/\.[^.]+$/, '').replace(/-autocut(-\d+)?$/, ''); const ext = video ? 'mp4' : 'm4a';
  let name = `${base}-autocut.${ext}`; for (let n = 2; fs.existsSync(inDir(path.join(dir, 'videos'), name)); n++) name = `${base}-autocut-${n}.${ext}`;
  const outFile = inDir(path.join(dir, 'videos'), name); fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const script = path.join(dir, 'cache', `${meta.id}-autocut.filter`); fs.mkdirSync(path.dirname(script), { recursive: true }); fs.writeFileSync(script, parts.join(';\n'));
  const args = ['-hide_banner', '-nostats', '-loglevel', 'error', '-progress', 'pipe:1', '-y', '-i', src, '-filter_complex_script', script,
    ...(video ? ['-map', '[v]', ...(await videoCodec()), '-pix_fmt', 'yuv420p', '-movflags', '+faststart'] : []), ...(audio ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '192k'] : []), outFile];
  await new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] }); let err = ''; let last = -1; let buf = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-800); });
    p.stdout.on('data', (d) => { buf += d; let m; const re = /out_time_us=(\d+)/g; while ((m = re.exec(buf))) { const pc = Math.min(99, Math.round((+m[1] / 1e6 / total) * 100)); if (pc !== last && pc % 5 === 0) { last = pc; emit({ type: 'log', text: `cutting: ${pc}%` }); } } buf = buf.slice(-200); });
    signal?.addEventListener('abort', () => p.kill('SIGKILL'), { once: true });
    p.on('error', reject); p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(signal?.aborted ? 'cancelled' : `ffmpeg failed: ${err.trim().split('\n').slice(-3).join(' ').slice(0, 400)}`))));
  }).catch((e) => { try { fs.rmSync(outFile, { force: true }); } catch { /* none */ } throw e; }).finally(() => { try { fs.rmSync(script, { force: true }); } catch { /* none */ } });
  emit({ type: 'file', path: `videos/${name}`, action: 'Cut' });
  const words = retime(proposal.words || [], removed, cuts); const tname = `${base}-autocut.words.srt`; let tn = tname;
  for (let n = 2; fs.existsSync(path.join(dir, 'transcripts', tn)); n++) tn = `${base}-autocut-${n}.words.srt`;
  fs.mkdirSync(path.join(dir, 'transcripts'), { recursive: true }); fs.writeFileSync(path.join(dir, 'transcripts', tn), wordsToSrt(words));
  emit({ type: 'text', text: `Saved videos/${name} (${f3(total)}s) and transcripts/${tn} (${words.length} words).`, final: true });
  return { cut: { media: name, transcript: tn, seconds: f3(total), removedSeconds: f3(Math.max(0, dur - total)) } };
}
