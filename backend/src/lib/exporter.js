// Export: turns a rendered master video into the file you actually publish (MP4/H.264, MP4/HEVC, WebM/VP9, MP4/AV1, GIF, audio only),
// with the controls that matter for file size: one quality slider, encoder speed, tune, a target file size (two-pass), a size cap,
// downscaling, audio bitrate, mono and loudness normalisation.
//
// Which ffmpeg: Remotion's own bundled ffmpeg (`npx remotion ffmpeg`, in core/) has libx264, libx265 and libvpx-vp9 everywhere, while many
// distro ffmpeg builds lack libx264 (Fedora ships libopenh264 only). The SYSTEM ffmpeg is used for what Remotion's lacks (SVT-AV1).
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from '../config.js';

const exec = promisify(execFile);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

// range = [crf at quality 100, crf at quality 0]. The CRF scales of the encoders are different; one 0-100 "quality" maps onto each of them.
export const FORMATS = {
  mp4:  { label: 'MP4 · H.264',        ext: 'mp4',  kind: 'video', vcodec: 'libx264',    range: [12, 32], note: 'Plays everywhere.' },
  hevc: { label: 'MP4 · H.265 (HEVC)', ext: 'mp4',  kind: 'video', vcodec: 'libx265',    range: [16, 36], note: 'About 30–40% smaller than H.264 at the same quality. Not supported by every browser.' },
  webm: { label: 'WebM · VP9',         ext: 'webm', kind: 'video', vcodec: 'libvpx-vp9', range: [15, 45], note: 'About 30–40% smaller than H.264 at the same quality. Web and YouTube friendly.' },
  av1:  { label: 'MP4 · AV1',          ext: 'mp4',  kind: 'video', vcodec: 'libsvtav1',  range: [18, 52], note: 'Smallest files, slow to encode. Needs an ffmpeg with SVT-AV1.' },
  gif:  { label: 'GIF',                ext: 'gif',  kind: 'gif',   vcodec: 'gif',        note: 'Palette based, no sound. Keep it short.' },
  m4a:  { label: 'Audio · M4A (AAC)',  ext: 'm4a',  kind: 'audio', acodec: 'aac',        note: 'Audio only.' },
  mp3:  { label: 'Audio · MP3',        ext: 'mp3',  kind: 'audio', acodec: 'libmp3lame', note: 'Audio only.' },
};
export const DEFAULTS = { format: 'mp4', quality: 70, speed: 'slow', tune: 'auto', targetMB: null, maxHeight: null, audioKbps: 192, mono: false, loudnorm: false, gifFps: 15, gifWidth: 640, gifColors: 256, keepMaster: false };
export const SPEEDS = ['fast', 'medium', 'slow', 'veryslow'];
export const crfFor = (format, quality) => { const [best, worst] = FORMATS[format].range; return Math.round(worst - (clamp(quality, 0, 100) / 100) * (worst - best)); };

// Sanitise whatever the client sent. `legacyCrf` (the old Settings → Render slider) seeds the quality when nothing was sent.
export function normalizeExport(input, legacyCrf) {
  const o = { ...DEFAULTS, ...(input || {}) };
  if ((input?.quality == null || input.quality === '') && legacyCrf) o.quality = Math.round(((32 - clamp(Number(legacyCrf) || 18, 12, 32)) / 20) * 100);
  const format = FORMATS[o.format] ? o.format : 'mp4';
  const out = {
    format,
    quality: clamp(Math.round(num(o.quality, 70)), 0, 100),
    speed: SPEEDS.includes(o.speed) ? o.speed : 'slow',
    tune: ['auto', 'animation', 'film'].includes(o.tune) ? o.tune : 'auto',
    targetMB: o.targetMB && num(o.targetMB, 0) > 0 ? clamp(num(o.targetMB, 0), 0.2, 20000) : null,
    maxHeight: [2160, 1440, 1080, 720, 480].includes(Number(o.maxHeight)) ? Number(o.maxHeight) : null,
    audioKbps: clamp(Math.round(num(o.audioKbps, 192)), 32, 320),
    mono: !!o.mono, loudnorm: !!o.loudnorm, keepMaster: !!o.keepMaster,
    gifFps: clamp(Math.round(num(o.gifFps, 15)), 5, 30), gifWidth: clamp(Math.round(num(o.gifWidth, 640)), 160, 1920), gifColors: clamp(Math.round(num(o.gifColors, 256)), 16, 256),
  };
  out.crf = FORMATS[format].range ? crfFor(format, out.quality) : null;
  return out;
}
// Can Remotion itself write the final file (no second encode)? Only for plain H.264 with nothing that needs ffmpeg afterwards.
export const isDirect = (ex) => ex.format === 'mp4' && !ex.targetMB && !ex.maxHeight && ex.tune === 'auto' && !ex.mono && !ex.loudnorm && !ex.keepMaster;
export const extOf = (format) => FORMATS[format]?.ext || 'mp4';
export const MIME = { mp4: 'video/mp4', webm: 'video/webm', gif: 'image/gif', mp3: 'audio/mpeg', m4a: 'audio/mp4' };

// ---- which encoders exist ------------------------------------------------------------------------------------
const ENGINES = { remotion: { cmd: 'npx', pre: ['remotion', 'ffmpeg'], cwd: config.coreDir }, system: { cmd: 'ffmpeg', pre: [], cwd: undefined } };
const run = async (engine, args, opts = {}) => {
  const e = ENGINES[engine];
  try { const { stdout, stderr } = await exec(e.cmd, [...e.pre, ...args], { cwd: e.cwd, timeout: 60000, maxBuffer: 16e6, ...opts }); return { ok: true, out: `${stdout}\n${stderr}` }; }
  catch (err) { return { ok: false, out: String(err.stderr || err.stdout || err.message || err) }; }
};
const hasEnc = (txt, enc) => new RegExp(`\\s${enc}\\s`).test(txt);
let capCache = null;
export async function exportCapabilities(force = false) {
  if (!force && capCache && Date.now() - capCache.at < 5 * 60000) return capCache.data;
  const [rem, sys] = await Promise.all([run('remotion', ['-hide_banner', '-encoders']), run('system', ['-hide_banner', '-encoders'])]);
  const encs = { remotion: rem.ok ? rem.out : '', system: sys.ok ? sys.out : '' };
  const pick = (...names) => { for (const eng of ['remotion', 'system']) if (names.every((n) => hasEnc(encs[eng], n))) return eng; return null; };
  const engines = {
    mp4: pick('libx264', 'aac'), hevc: pick('libx265', 'aac'), webm: pick('libvpx-vp9', 'libopus'), av1: pick('libsvtav1', 'aac'),
    gif: pick('gif'), m4a: pick('aac'), mp3: pick('libmp3lame'),
  };
  const why = { av1: 'This computer\'s ffmpeg has no SVT-AV1 encoder (libsvtav1).', default: 'No ffmpeg with this encoder was found.' };
  const formats = Object.entries(FORMATS).map(([id, f]) => ({ id, label: f.label, ext: f.ext, kind: f.kind, note: f.note, range: f.range || null, ok: !!engines[id], engine: engines[id], why: engines[id] ? null : (why[id] || why.default) }));
  const data = { formats, speeds: SPEEDS, defaults: DEFAULTS };
  capCache = { at: Date.now(), data, engines }; return data;
}
const engineFor = async (format) => { await exportCapabilities(); return capCache.engines[format]; };

// ---- probing -------------------------------------------------------------------------------------------------
export async function probe(file, engine = 'remotion') {
  const r = await run(engine, ['-hide_banner', '-i', file]); // exits 1 (no output file) but prints the streams
  const d = r.out.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const v = r.out.match(/Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})/);
  return { durationSec: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : null, width: v ? +v[1] : null, height: v ? +v[2] : null, hasVideo: !!v, hasAudio: /Audio:/.test(r.out) };
}

// ---- ffmpeg execution ----------------------------------------------------------------------------------------
function ffmpeg(engine, args, { signal, durationSec, onProgress }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('cancelled')); // a listener added to an aborted signal never fires
    const e = ENGINES[engine];
    const child = spawn(e.cmd, [...e.pre, '-hide_banner', '-y', '-nostats', '-loglevel', 'error', '-progress', 'pipe:1', ...args], { cwd: e.cwd });
    let err = '';
    child.stdout.on('data', (b) => {
      const m = [...b.toString().matchAll(/out_time_(?:us|ms)=(\d+)/g)].pop();
      if (m && durationSec && onProgress) onProgress(clamp(Number(m[1]) / 1e6 / durationSec, 0, 1));
    });
    child.stderr.on('data', (b) => { err = (err + b.toString()).slice(-2000); });
    child.on('error', reject);
    const onAbort = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', onAbort);
    child.on('close', (code) => { signal?.removeEventListener('abort', onAbort); code === 0 ? resolve() : reject(new Error(signal?.aborted ? 'cancelled' : `ffmpeg failed (exit ${code}): ${err.trim().split('\n').slice(-3).join(' ').slice(0, 400)}`)); });
  });
}

const audioArgs = (ex, format, src) => {
  if (!src.hasAudio) return ['-an'];
  const opus = format === 'webm';
  const af = ex.loudnorm ? ['-af', 'loudnorm=I=-16:TP=-1.5:LRA=11'] : [];
  return [...af, '-c:a', opus ? 'libopus' : 'aac', '-b:a', `${ex.audioKbps}k`, ...(ex.mono ? ['-ac', '1'] : []), '-ar', '48000'];
};
const colorTags = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
const vfScale = (h) => (h ? ['-vf', `scale=-2:min(ih\\,${h}):flags=lanczos`] : []);

// The video-encoding arguments for one pass. `bitrateK` set = average-bitrate mode (target size), otherwise constant quality (CRF).
function videoArgs(ex, bitrateK, pass, passLog) {
  const f = ex.format; const preset = ex.speed;
  const rate = bitrateK ? ['-b:v', `${bitrateK}k`] : null;
  const tune = ex.tune === 'auto' ? [] : [ex.tune];
  if (f === 'mp4') return ['-c:v', 'libx264', '-preset', preset, ...(rate || ['-crf', String(ex.crf)]), ...(tune.length ? ['-tune', tune[0]] : []), '-profile:v', 'high', '-pix_fmt', 'yuv420p', ...(pass ? ['-pass', String(pass), '-passlogfile', passLog] : []), '-movflags', '+faststart'];
  if (f === 'hevc') return ['-c:v', 'libx265', '-preset', preset, ...(rate || ['-crf', String(ex.crf)]), ...(tune.length && tune[0] === 'animation' ? ['-tune', 'animation'] : []), '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p',
    '-x265-params', ['log-level=error', pass ? `pass=${pass}:stats=${passLog}.x265` : null].filter(Boolean).join(':'), '-movflags', '+faststart'];
  if (f === 'webm') return ['-c:v', 'libvpx-vp9', ...(rate || ['-crf', String(ex.crf), '-b:v', '0']), '-row-mt', '1', '-deadline', 'good', '-cpu-used', String({ fast: 4, medium: 3, slow: 2, veryslow: 1 }[preset]), '-pix_fmt', 'yuv420p', ...(pass ? ['-pass', String(pass), '-passlogfile', passLog] : [])];
  if (f === 'av1') return ['-c:v', 'libsvtav1', '-preset', String({ fast: 8, medium: 6, slow: 4, veryslow: 2 }[preset]), ...(rate || ['-crf', String(ex.crf)]), '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
  throw new Error(`no video encoder for ${f}`);
}

// Encode `input` (the master) to `output` (final file). Returns { bytes, note }. Writes to a hidden temp file first and renames at the end.
export async function exportFile({ input, output, ex, emit = () => {}, signal, onProgress = () => {} }) {
  const fmt = FORMATS[ex.format]; const engine = await engineFor(ex.format);
  if (!engine) throw new Error(`${fmt.label}: this computer has no encoder for it (${(await exportCapabilities()).formats.find((x) => x.id === ex.format)?.why}).`);
  const src = await probe(input, engine === 'system' ? 'system' : 'remotion');
  const dur = src.durationSec || null;
  const tmp = path.join(path.dirname(output), `.${path.basename(output)}.part.${fmt.ext}`);
  const passLog = path.join(path.dirname(output), `.${path.basename(output)}.pass`);
  const clean = () => { fs.rmSync(tmp, { force: true }); for (const f of fs.readdirSync(path.dirname(output))) if (f.startsWith(`.${path.basename(output)}.pass`)) fs.rmSync(path.join(path.dirname(output), f), { force: true }); };
  const opts = { signal, durationSec: dur, onProgress };
  const nullDev = process.platform === 'win32' ? 'NUL' : '/dev/null';
  try {
    if (fmt.kind === 'audio') {
      if (!src.hasAudio) throw new Error('The video has no audio track, so there is nothing to export as audio.');
      emit({ type: 'log', text: `Export: ${fmt.label}, ${ex.audioKbps} kbps${ex.mono ? ' mono' : ''}${ex.loudnorm ? ', loudness normalised' : ''}` });
      await ffmpeg(engine, ['-i', input, '-vn', ...(ex.loudnorm ? ['-af', 'loudnorm=I=-16:TP=-1.5:LRA=11'] : []), '-c:a', fmt.acodec, '-b:a', `${ex.audioKbps}k`, ...(ex.mono ? ['-ac', '1'] : []), '-ar', '48000', '-f', ex.format === 'm4a' ? 'mp4' : 'mp3', tmp], opts);
    } else if (fmt.kind === 'gif') {
      // Optional size cap: step the width and frame rate down until the GIF fits.
      const cap = ex.targetMB ? ex.targetMB * 1048576 : null; let w = ex.gifWidth, fps = ex.gifFps;
      for (let i = 0; i < 5; i++) {
        emit({ type: 'log', text: `Export: GIF ${w}px wide, ${fps} fps, ${ex.gifColors} colours${cap ? `, cap ${ex.targetMB} MB (try ${i + 1})` : ''}` });
        const vf = `scale=${w}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=${ex.gifColors}:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`;
        await ffmpeg(engine, ['-i', input, '-an', '-r', String(fps), '-vf', vf, '-loop', '0', '-f', 'gif', tmp], opts);
        if (!cap || fs.statSync(tmp).size <= cap) break;
        w = Math.max(160, Math.round(w * 0.8 / 2) * 2); fps = Math.max(8, Math.round(fps * 0.85));
      }
    } else {
      let bitrateK = null;
      if (ex.targetMB) {
        if (!dur) throw new Error('Cannot aim for a file size: the video length could not be read.');
        const audioK = src.hasAudio ? ex.audioKbps : 0;
        bitrateK = Math.max(80, Math.floor((ex.targetMB * 8192 * 0.97) / dur - audioK));
        emit({ type: 'log', text: `Export: ${fmt.label}, aiming for ${ex.targetMB} MB over ${dur.toFixed(1)}s → about ${bitrateK} kbps video + ${audioK} kbps audio (two passes)` });
      } else emit({ type: 'log', text: `Export: ${fmt.label}, quality ${ex.quality} (CRF ${ex.crf}), speed ${ex.speed}${ex.tune !== 'auto' ? `, tune ${ex.tune}` : ''}` });
      if (ex.maxHeight) emit({ type: 'log', text: `Downscaling to at most ${ex.maxHeight}p (never upscaled)` });
      const common = [...vfScale(ex.maxHeight), ...colorTags];
      const two = bitrateK && ex.format !== 'av1';
      if (two) {
        await ffmpeg(engine, ['-i', input, ...common, ...videoArgs(ex, bitrateK, 1, passLog), '-an', '-f', 'null', nullDev], { ...opts, onProgress: (v) => onProgress(v * 0.5) });
        await ffmpeg(engine, ['-i', input, ...common, ...videoArgs(ex, bitrateK, 2, passLog), ...audioArgs(ex, ex.format, src), tmp], { ...opts, onProgress: (v) => onProgress(0.5 + v * 0.5) });
      } else await ffmpeg(engine, ['-i', input, ...common, ...videoArgs(ex, bitrateK, 0, passLog), ...audioArgs(ex, ex.format, src), tmp], opts);
    }
    fs.renameSync(tmp, output);
    return { bytes: fs.statSync(output).size, sourceHeight: src.height, durationSec: dur };
  } finally { clean(); }
}
