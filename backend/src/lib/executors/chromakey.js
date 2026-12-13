// "Chroma Key" ToolBox node. Two modes (params.mode):
//   preview (its normal Trigger): hands every attached Media node to the Media node wired to its Preview port, tagged "filterFrom" = this tool.
//     Nothing is rendered: the preview / render pipeline keys that Media node live, exactly as the old Filter node did.
//   render (its Render trigger): burns the key into a NEW transparent video (WebM VP9 + alpha) per attached Media node that has a Render port wired,
//     and the engine replaces the wired Media node with it (file, alpha: true, no filterFrom). The frames are keyed with the SAME maths as the live key
//     (subject.js keyAlpha = compose.js keyPixels), so what you tuned in the preview is what gets burned.
// result: preview -> { outputs: [{ id, file, in, out, filterFrom }] }   render -> { burned: [{ id, file }] }
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { getProject, projectDir } from '../storage.js';
import { chromaMedia, chromaParams, CK_RENDER } from '../graph.js';
import { inDir } from '../fsx.js';
import { keyAlpha } from '../subject.js';

const AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus)$/i;
// VP9 alpha is slow to encode; quality is a speed / softness trade (measured on 1080x1080: fast ~110 fps, balanced ~48 fps, best ~21 fps).
export const QUALITY = { fast: ['-crf', '30', '-deadline', 'realtime', '-cpu-used', '8'], balanced: ['-crf', '28', '-deadline', 'realtime', '-cpu-used', '4'], best: ['-crf', '28', '-deadline', 'good', '-cpu-used', '5'] };
const even = (n) => Math.max(2, Math.floor(n / 2) * 2);

function inspect(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate', '-show_entries', 'format=duration', '-of', 'json', file], { encoding: 'utf8' }));
  const v = (j.streams || []).find((s) => s.codec_type === 'video'); const [a, b] = String(v?.r_frame_rate || '30/1').split('/').map(Number);
  const fps = b ? a / b : a; return { hasV: !!v, hasA: (j.streams || []).some((s) => s.codec_type === 'audio'), w: v?.width, h: v?.height, fps: fps > 1 && fps <= 120 ? fps : 30, dur: Number(j.format?.duration) || 0 };
}

async function burn({ src, out, win, key, quality, signal, onProgress }) {
  const info = inspect(src); if (!info.hasV || !info.w) throw new Error('it has no video picture to key.');
  const W = even(info.w), H = even(info.h), fps = +info.fps.toFixed(3); const frameBytes = W * H * 4;
  const t0 = win.in || 0; const len = (win.out != null ? win.out : info.dur) - t0; const total = Math.max(1, Math.round(len * fps));
  const seek = win.in != null || win.out != null ? ['-ss', String(t0), '-t', String(len)] : [];
  const dec = spawn('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', ...seek, '-i', src, '-an', '-vf', `fps=${fps},scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const enc = spawn('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(fps), '-i', '-',
    ...(info.hasA ? [...seek, '-i', src, '-map', '0:v', '-map', '1:a:0', '-c:a', 'libopus', '-b:a', '160k'] : ['-map', '0:v']),
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '0', ...(QUALITY[quality] || QUALITY.fast), '-row-mt', '1', '-tile-columns', '2', '-threads', '0', '-shortest', out], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; for (const c of [dec, enc]) c.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  const kill = () => { dec.kill('SIGKILL'); enc.kill('SIGKILL'); }; signal?.addEventListener('abort', kill, { once: true });
  const done = new Promise((res, rej) => { enc.on('error', rej); enc.on('close', (code) => (code === 0 ? res() : rej(new Error(`ffmpeg failed: ${err.trim().split('\n').slice(-2).join(' ').slice(0, 300)}`)))); });
  enc.stdin.on('error', () => { /* the encoder died: its close handler reports why */ });
  let buf = Buffer.alloc(0); let n = 0;
  let encEnded = false; done.then(() => { encEnded = true; }, () => { encEnded = true; }); // the encoder can stop reading early (-shortest, a crash): then 'drain' never comes
  try {
    pump: for await (const chunk of dec.stdout) {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      while (buf.length >= frameBytes) {
        const frame = Buffer.from(buf.subarray(0, frameBytes)); buf = buf.subarray(frameBytes);
        keyAlpha(new Uint8ClampedArray(frame.buffer, frame.byteOffset, frameBytes), key);
        if (!enc.stdin.write(frame)) await Promise.race([new Promise((r) => enc.stdin.once('drain', r)), done.catch(() => {})]);
        if (encEnded) { dec.kill('SIGKILL'); break pump; } // the encoder is gone: stop decoding; `await done` below reports its result
        if (++n % 15 === 0) onProgress(Math.min(99, Math.round((n / total) * 100)));
      }
    }
    enc.stdin.end(); await done;
  } catch (e) { kill(); throw signal?.aborted ? e : e; } finally { signal?.removeEventListener('abort', kill); }
  if (!n) throw new Error(`no frames could be read from the media${err ? ` (${err.trim().slice(-200)})` : ''}.`);
  return { frames: n, seconds: +(n / fps).toFixed(2) };
}

export default async function chromakeyExecutor({ projectId, meta, params, emit, signal }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'chromakey');
  if (!node) throw new Error('Chroma Key node not found.');
  const media = chromaMedia(p, node.id); if (!media.length) throw new Error('attach at least one Media node (with a file) to it.');
  const on = node.data?.enabled !== false; const key = chromaParams(node.data);
  if (params.mode !== 'render') {
    meta.label = 'chroma key · preview';
    const outputs = media.map((m) => ({ id: m.id, file: m.data.file, in: Number.isFinite(m.data.in) ? m.data.in : undefined, out: Number.isFinite(m.data.out) ? m.data.out : undefined, filterFrom: on ? node.id : undefined }));
    emit({ type: 'log', text: `${outputs.length} media → Preview port${on ? ' (keyed live in the preview, nothing is rendered)' : ' (the key is switched off: shown as it is)'}` });
    return { outputs };
  }
  meta.label = 'chroma key · render';
  const wired = media.filter((m) => p.edges.some((e) => e.source === node.id && e.sourceHandle === `${CK_RENDER}${m.id}`));
  if (!wired.length) throw new Error('no Media node has a Render output wired: drag a media\'s Render port to the Media node that should receive the keyed video.');
  const quality = QUALITY[node.data?.quality] ? node.data.quality : 'fast'; const burned = [];
  for (const [i, m] of wired.entries()) {
    const f = String(m.data.file); const name0 = path.basename(f);
    if (AUDIO.test(f)) { emit({ type: 'log', text: `${name0}: an audio file cannot be keyed, skipped.` }); continue; }
    const src = inDir(path.join(projectDir(projectId), 'videos'), f); if (!fs.existsSync(src)) throw new Error(`The media file “${f}” does not exist in Files → Videos.`);
    const out = `${name0.replace(/\.[^.]+$/, '').replace(/-keyed-[a-z0-9]+$/, '')}-keyed-${Date.now().toString(36)}.webm`; const outFile = inDir(path.join(projectDir(projectId), 'videos'), out);
    emit({ type: 'phase', phase: `keying ${name0}` }); emit({ type: 'log', text: `${i + 1}/${wired.length} ${name0} → ${out} (key ${key.keyColor}, similarity ${key.similarity}, smoothness ${key.smoothness}, spill ${key.spillSuppression}, quality ${quality})` });
    let last = -1;
    try { const r = await burn({ src, out: outFile, quality, win: { in: Number.isFinite(m.data.in) ? m.data.in : null, out: Number.isFinite(m.data.out) ? m.data.out : null }, key, signal, onProgress: (pc) => { if (pc !== last) { last = pc; emit({ type: 'log', text: `${name0}: ${pc}%` }); } } }); emit({ type: 'log', text: `Done: ${out} (${r.seconds}s, ${r.frames} frames)` }); }
    catch (e) { try { fs.rmSync(outFile, { force: true }); } catch { /* none */ } throw new Error(`${name0}: ${e.message}`); }
    burned.push({ id: m.id, file: out });
  }
  if (!burned.length) throw new Error('nothing to burn: only audio files are attached.');
  return { burned };
}
