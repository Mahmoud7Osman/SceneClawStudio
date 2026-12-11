import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { getProject, projectDir } from '../storage.js';
import { refPath } from '../graph.js';
import { inDir, slug } from '../fsx.js';

const exec = promisify(execFile);
const AUDIO = /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i;
const FPS = 30; const RATE = 48000;

export const gapOf = (node) => { const g = Number(node?.data?.gap); return Number.isFinite(g) && g > 0 ? g : 0; };

// The Media nodes wired to the node's inputs, in port order: [{ input, media, ref, start, end }]. An input with nothing wired is skipped.
export function mergeSources(project, node) {
  const out = [];
  for (const input of (node.data?.inputs || []).filter((i) => i?.id)) {
    const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${input.id}` && x.sourceHandle === 'give');
    const media = e && project.nodes.find((n) => n.id === e.source && n.type === 'media'); if (!media?.data?.file) continue;
    const f = String(media.data.file); out.push({ input, media, ref: f.includes('/') ? f : `videos/${f}`, start: Number.isFinite(media.data.in) ? media.data.in : null, end: Number.isFinite(media.data.out) ? media.data.out : null });
  }
  return out;
}

function inspect(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height', '-show_entries', 'format=duration', '-of', 'json', file], { encoding: 'utf8' }));
  const st = j.streams || [];
  return { hasV: !AUDIO.test(file) && st.some((s) => s.codec_type === 'video'), hasA: st.some((s) => s.codec_type === 'audio'), w: st.find((s) => s.codec_type === 'video')?.width, h: st.find((s) => s.codec_type === 'video')?.height, dur: Number(j.format?.duration) || 0 };
}
// Distro ffmpeg builds often lack libx264 (Fedora ships libopenh264): use whatever H.264 encoder exists
let vcodec;
export async function videoCodec() {
  if (!vcodec) { const { stdout } = await exec('ffmpeg', ['-hide_banner', '-encoders']); vcodec = /libx264\s/.test(stdout) ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'] : ['-c:v', 'libopenh264', '-b:v', '6M']; }
  return vcodec;
}
const f3 = (x) => +x.toFixed(3);

// "Media Merger": joins the wired media, in port order, into ONE new media file. The gap (seconds) is silence / black placed BETWEEN neighbours only:
// nothing before the first media, nothing after the last. A media with IN/OUT markers (from a Media Splitter) contributes just that part.
// All audio -> .m4a; any video -> .mp4 (the first video's size, 30 fps; audio-only parts show black). params: { node }  ->  { merged: { file, video, duration, count } }
export default async function mediamergeExecutor({ projectId, meta, params, emit, signal }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'mediamerge'); if (!node) throw new Error('Media Merger node not found.');
  const srcs = mergeSources(p, node); if (srcs.length < 2) throw new Error('Wire at least 2 Media nodes (with a file) to its inputs.');
  const gap = gapOf(node); const dir = projectDir(projectId);
  const items = srcs.map((s, i) => {
    const name = s.media.data?.label || s.media.data?.title || s.media.data.file;
    let file; try { file = refPath(dir, s.ref); } catch { throw new Error(`Input ${i + 1}: “${s.media.data.file}” is not a usable path.`); }
    if (!file || !fs.existsSync(file)) throw new Error(`Input ${i + 1}: the file “${s.media.data.file}” does not exist.`);
    let info; try { info = inspect(file); } catch { throw new Error(`Input ${i + 1}: could not read “${s.media.data.file}” (is ffprobe installed?).`); }
    const start = Math.max(0, s.start ?? 0); const end = Math.min(info.dur || Infinity, s.end ?? Infinity);
    if (!Number.isFinite(end)) throw new Error(`Input ${i + 1} (${name}): could not read the length of “${s.media.data.file}” (an image, or a stream without a duration). The Media Merger joins audio and video files whose length can be read.`);
    const len = end - start;
    if (!(len > 0)) throw new Error(`Input ${i + 1} (${name}): nothing to take, the IN/OUT is outside the media (${f3(info.dur)}s long).`);
    return { ...info, file, start: f3(start), end: f3(end), len: f3(len), name };
  });
  const video = items.some((x) => x.hasV); const first = items.find((x) => x.hasV);
  const W = video ? (first.w - (first.w % 2)) || 1920 : 0; const H = video ? (first.h - (first.h % 2)) || 1080 : 0;
  meta.label = `merge · ${items.length} media`;
  emit({ type: 'phase', phase: 'merging' });
  const parts = []; const labels = []; const seg = (v, a) => { if (video) labels.push(`[${v}]`); labels.push(`[${a}]`); };
  const silence = (len, name) => `anullsrc=r=${RATE}:cl=stereo,atrim=duration=${len},asetpts=PTS-STARTPTS[${name}]`;
  items.forEach((x, i) => {
    if (i > 0 && gap > 0) { if (video) parts.push(`color=c=black:s=${W}x${H}:r=${FPS}:d=${gap},format=yuv420p,setsar=1[vg${i}]`); parts.push(silence(gap, `ag${i}`)); seg(`vg${i}`, `ag${i}`); }
    if (video) parts.push(x.hasV
      ? `[${i}:v:0]trim=start=${x.start}:end=${x.end},setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${FPS},format=yuv420p[v${i}]`
      : `color=c=black:s=${W}x${H}:r=${FPS}:d=${x.len},format=yuv420p,setsar=1[v${i}]`);
    parts.push(x.hasA ? `[${i}:a:0]atrim=start=${x.start}:end=${x.end},asetpts=PTS-STARTPTS,aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]` : silence(x.len, `a${i}`));
    seg(`v${i}`, `a${i}`);
  });
  const n = labels.length / (video ? 2 : 1);
  parts.push(`${labels.join('')}concat=n=${n}:v=${video ? 1 : 0}:a=1${video ? '[v][a]' : '[a]'}`);
  const base = `${slug(node.data?.title || 'merged') || 'merged'}_${Date.now().toString(36)}`; const name = `${base}.${video ? 'mp4' : 'm4a'}`;
  const outFile = inDir(path.join(dir, 'videos'), name); fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const args = ['-hide_banner', '-nostats', '-y', ...items.flatMap((x) => ['-i', x.file]), '-filter_complex', parts.join(';'), ...(video ? ['-map', '[v]', '-map', '[a]', ...(await videoCodec()), '-pix_fmt', 'yuv420p', '-movflags', '+faststart'] : ['-map', '[a]']), '-c:a', 'aac', '-b:a', '192k', outFile];
  emit({ type: 'log', text: `${items.length} media${gap > 0 ? `, ${gap}s between each` : ''} → ${name}` });
  items.forEach((x, i) => emit({ type: 'log', text: `${i + 1}. ${x.name} (${x.len}s${x.hasV ? ', video' : ', audio'})` }));
  try { await exec('ffmpeg', args, { maxBuffer: 64 << 20, signal }); }
  catch (e) { try { fs.rmSync(outFile, { force: true }); } catch { /* none */ } if (signal?.aborted) throw e; throw new Error(`ffmpeg failed: ${String(e.stderr || e.message).trim().split('\n').slice(-3).join(' ').slice(0, 400)}`); }
  const duration = f3(items.reduce((s, x) => s + x.len, 0) + gap * (items.length - 1));
  emit({ type: 'log', text: `Done: ${name} (${duration}s)` });
  return { merged: { file: name, video, duration, count: items.length } };
}
