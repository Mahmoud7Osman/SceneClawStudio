// "Media Injector": inserts pauses into a media file where its transcript says so, with ffmpeg only.
// Input: ONE Transcript node wired to its "transcript" input (left). The media is the file in Files → Videos with the same name
// (talk.srt / talk.words.srt -> talk.mp4 / talk.wav), or the one picked in the panel.
// Pauses: <delay N> tags in the transcript (N seconds), and/or, with "Agent sets the delays" on, pauses an agent chooses
// (the model sees ONLY the numbered transcript lines and the node's optional prompt, with no tools and no project context).
// Each pause is cut at the quietest spot of its window (between the two words), audio gets silence, video holds the frame.
// Output: <stem>_delayed.<ext> in Files → Videos and <stem>_delayed(.words).srt in Files → Transcripts, every cue after a pause
// moved by its length. params: { node, model?, effort? }  ->  { injected: { media, transcript, pauses, added, duration, video } }
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getProject, projectDir } from '../storage.js';
import { getTool } from '../toolbox.js';
import { inDir } from '../fsx.js';
import { runClaude, pickEffort } from '../claude.js';
import { videoCodec } from './mediamerge.js';
import { readSrtCues, isWordLevel, tagsOf, planCuts, writeShiftedSrt, agentLines, renderLines, parseAgentPauses, ANY_DELAY_TAG } from '../mediainject.js';

const exec = promisify(execFile);
const MEDIA = /\.(mp4|mov|mkv|webm|m4v|avi|mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i;
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i;
const AUDIO_OUT = { '.wav': ['-c:a', 'pcm_s16le'], '.flac': ['-c:a', 'flac'], '.mp3': ['-c:a', 'libmp3lame', '-q:a', '2'], '.opus': ['-c:a', 'libopus', '-b:a', '128k'], '.ogg': ['-c:a', 'libopus', '-b:a', '128k'] }; // anything else -> .m4a (AAC)
const STEP = 0.01; // loudness envelope: one value per 10 ms
const MAX_LINES = 8000;
const FADE = 0.012; // a short fade either side of every cut: no click at the join

export const transcriptStem = (f) => String(f).replace(/\.words\.srt$/i, '').replace(/\.[^./]+$/, '');
const mmss = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

// The Transcript node wired to the "transcript" input.
export function injectorTranscript(project, node) {
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:transcript' && x.sourceHandle === 'give');
  return (e && project.nodes.find((n) => n.id === e.source && n.type === 'transcript')) || null;
}
// The media file for a transcript: same folder and name in Files → Videos (a video before an audio file when both exist), or the panel's pick.
export function injectorMedia(projectId, node, transcriptFile) {
  const dir = path.join(projectDir(projectId), 'videos');
  if (node.data?.media) return node.data.media;
  const stem = transcriptStem(transcriptFile); const sub = path.posix.dirname(stem) === '.' ? '' : `${path.posix.dirname(stem)}/`; const base = path.posix.basename(stem);
  let names = []; try { names = fs.readdirSync(inDir(dir, sub || '.')).filter((f) => MEDIA.test(f) && f.slice(0, f.lastIndexOf('.')) === base); } catch { /* no folder */ }
  names.sort((a, b) => Number(AUDIO.test(a)) - Number(AUDIO.test(b)));
  return names.length ? sub + names[0] : null;
}

async function inspect(file) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,r_frame_rate,avg_frame_rate:stream_disposition=attached_pic:format=duration', '-of', 'json', file]);
  const j = JSON.parse(stdout); const st = j.streams || [];
  const v = AUDIO.test(file) ? null : st.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic); // cover art in an mp3 is not a video
  const rate = (r) => { const [a, b] = String(r || '').split('/').map(Number); return a > 0 && b > 0 ? a / b : 0; };
  let fps = v ? rate(v.r_frame_rate) || rate(v.avg_frame_rate) || 30 : 0; if (fps > 120) fps = rate(v.avg_frame_rate) || 30; // some containers report a 1/1000 timebase
  return { hasV: !!v, hasA: st.some((s) => s.codec_type === 'audio'), fps, dur: Number(j.format?.duration) || 0 };
}
// Loudness envelope (RMS per 10 ms) of the whole audio, from 8 kHz mono PCM.
async function envelope(file, signal) {
  const { stdout } = await exec('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { encoding: 'buffer', maxBuffer: 1 << 30, signal });
  const per = Math.round(8000 * STEP); const n = Math.floor(stdout.length / 2 / per); const env = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < per; k++) { const x = stdout.readInt16LE((i * per + k) * 2); s += x * x; } env[i] = Math.sqrt(s / per); }
  return env;
}

// ffmpeg filter graph: the media split at every cut, each pause added to the end of the part before it (silence / the last frame held),
// a pause at 0 added to the start of the first part, then all parts joined.
export function injectGraph(cuts, { hasV, hasA, dur, fps }) {
  const vt = (t, edge) => (fps && t > 0 && !edge ? Math.max(0, t - 0.5 / fps) : t); // video cuts sit half a frame early, between two frames: a frame exactly on a cut can't be lost or doubled by rounding
  const pts = [0, ...cuts.map((c) => c.at).filter((t) => t > 0.0005 && t < dur - 0.0005), dur]; const parts = [];
  for (let i = 0; i < pts.length - 1; i++) parts.push({ s: pts[i], e: pts[i + 1], head: 0, tail: 0 });
  for (const c of cuts) {
    if (c.at <= 0.0005) parts[0].head += c.seconds;
    else if (c.at >= dur - 0.0005) parts[parts.length - 1].tail += c.seconds;
    else parts.find((p) => Math.abs(p.e - c.at) < 0.0005).tail += c.seconds;
  }
  const n = parts.length; const f = [];
  if (hasV) f.push(`[0:v:0]split=${n}${parts.map((_, i) => `[vs${i}]`).join('')}`);
  if (hasA) f.push(`[0:a:0]asplit=${n}${parts.map((_, i) => `[as${i}]`).join('')}`);
  parts.forEach((p, i) => {
    const len = p.e - p.s; const fade = Math.min(FADE, len / 3);
    if (hasV) f.push(`[vs${i}]trim=start=${vt(p.s, i === 0).toFixed(6)}${i === n - 1 ? '' : `:end=${vt(p.e).toFixed(6)}`},setpts=PTS-STARTPTS${p.head ? `,tpad=start_mode=clone:start_duration=${p.head.toFixed(6)}` : ''}${p.tail ? `,tpad=stop_mode=clone:stop_duration=${p.tail.toFixed(6)}` : ''}[v${i}]`);
    if (hasA) {
      const fx = [`atrim=start=${p.s.toFixed(6)}:end=${p.e.toFixed(6)}`, 'asetpts=PTS-STARTPTS'];
      if (i > 0 || p.head) fx.push(`afade=t=in:st=0:d=${fade.toFixed(4)}`);
      if (p.tail || i < n - 1) fx.push(`afade=t=out:st=${Math.max(0, len - fade).toFixed(6)}:d=${fade.toFixed(4)}`);
      if (p.head) fx.push(`adelay=delays=${Math.round(p.head * 1000)}:all=1`);
      if (p.tail) fx.push(`apad=pad_dur=${p.tail.toFixed(6)}`);
      f.push(`[as${i}]${fx.join(',')}[a${i}]`);
    }
  });
  f.push(`${parts.map((_, i) => `${hasV ? `[v${i}]` : ''}${hasA ? `[a${i}]` : ''}`).join('')}concat=n=${n}:v=${hasV ? 1 : 0}:a=${hasA ? 1 : 0}${hasV ? '[v]' : ''}${hasA ? '[a]' : ''}`);
  return f.join(';\n');
}

export default async function mediainjectExecutor({ projectId, meta, params, emit, signal }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'mediainject'); if (!node) throw new Error('Media Injector node not found.');
  const dir = projectDir(projectId);
  const tn = injectorTranscript(p, node); const tfile = tn?.data?.file;
  if (!tfile) throw new Error('Wire a Transcript node (with a transcript file) to its “transcript” input.');
  if (!/\.srt$/i.test(tfile)) throw new Error(`“${tfile}” is not an SRT: the Media Injector reads .srt transcripts (word-level or normal).`);
  const tabs = inDir(path.join(dir, 'transcripts'), tfile); if (!fs.existsSync(tabs)) throw new Error(`The transcript “${tfile}” does not exist in Files → Transcripts.`);
  const mediaRel = injectorMedia(projectId, node, tfile);
  if (!mediaRel) throw new Error(`No media named like “${path.posix.basename(transcriptStem(tfile))}” in Files → Videos: name the media like the transcript, or pick it in the panel.`);
  const mabs = inDir(path.join(dir, 'videos'), mediaRel); if (!fs.existsSync(mabs)) throw new Error(`The media file “${mediaRel}” does not exist in Files → Videos.`);
  meta.label = `inject · ${path.posix.basename(mediaRel)}`;

  const cues = readSrtCues(fs.readFileSync(tabs, 'utf8')); if (!cues.length) throw new Error(`“${tfile}” has no timed cues.`);
  const words = isWordLevel(cues);
  const { tags, bad } = tagsOf(cues);
  for (const b of bad) emit({ type: 'log', text: `Ignored ${b.tag} at ${mmss(cues[b.cue].start)}: write it as <delay N>, N in seconds (0.01 to 60).` });
  let info; try { info = await inspect(mabs); } catch { throw new Error(`Could not read “${mediaRel}” (is ffprobe installed?).`); }
  if (!info.hasV && !info.hasA) throw new Error(`“${mediaRel}” has no audio or video stream.`);
  emit({ type: 'log', text: `${tfile} (${words ? 'word-level' : 'normal'} SRT, ${cues.length} cues, ${tags.length} <delay> tag${tags.length === 1 ? '' : 's'}) → ${mediaRel} (${info.hasV ? `video ${+info.fps.toFixed(3)} fps` : 'audio'}, ${info.dur.toFixed(2)}s)` });

  let pauses = [...tags];
  if (node.data?.auto) {
    const tool = getTool('mediainject'); if (!tool) throw new Error('Media Injector definition is missing (backend/toolbox/mediainject.json)');
    const model = tool.models.some((m) => m.id === (params.model || node.data?.model)) ? (params.model || node.data?.model) : tool.defaultModel; meta.model = model;
    const win = Number.isFinite(tn.data.in) && Number.isFinite(tn.data.out) ? tn.data : null;
    const lines = agentLines(cues, words, win); if (!lines.length) throw new Error('The transcript has no words for the agent to read.');
    if (lines.length > MAX_LINES) throw new Error(`The transcript is too long for one request (${lines.length} lines, the limit is ${MAX_LINES}).`);
    const wish = String(node.data?.prompt || '').trim();
    const prompt = `${wish ? `## How the user wants the pauses\n${wish}\n\n` : ''}## Transcript (${lines.length} lines, \`index|start-end|[n]word …\`)\n${renderLines(lines, cues)}`;
    emit({ type: 'phase', phase: 'thinking' });
    emit({ type: 'log', text: `${lines.length} lines → ${model}. The model sees only the numbered transcript${wish ? ' and your prompt' : ''}.` });
    emit({ type: 'prompt', text: `----- system prompt -----\n${tool.systemPrompt}\n\n----- prompt -----\n${prompt}` });
    const reply = await runClaude({ cwd: dir, prompt, system: tool.systemPrompt, model, effort: pickEffort(params.effort || node.data?.effort), allowedTools: [], signal, maxTurns: 1, onEvent: emit });
    const chosen = parseAgentPauses(reply, lines, cues);
    emit({ type: 'text', text: chosen.length ? `The agent added ${chosen.length} pause${chosen.length === 1 ? '' : 's'}:\n${chosen.map((c) => `- ~${mmss(cues[c.cue].start + (cues[c.cue].end - cues[c.cue].start) * c.frac)} ${c.word}: +${c.seconds}s${c.why ? ` (${c.why})` : ''}`).join('\n')}` : 'The agent added no pauses.' });
    pauses = [...pauses, ...chosen];
  }
  if (!pauses.length) { // (an agent pause is never stacked on one of your tags: see planCuts)
    if (node.data?.auto) { emit({ type: 'text', text: 'No pauses to insert (no <delay> tags, and the agent chose none). Nothing was written.', final: true }); return { injected: null }; }
    throw new Error('The transcript has no <delay N> tags. Add one after a word, e.g. “there <delay 0.5>”, or turn on “Agent sets the delays”.');
  }

  emit({ type: 'phase', phase: 'analysing' }); emit({ type: 'progress', value: 0.2, label: 'finding the quiet spots' });
  let env = null; if (info.hasA) { try { env = await envelope(mabs, signal); } catch (e) { if (signal?.aborted) throw e; emit({ type: 'log', text: `Could not analyse the audio (${e.message.slice(0, 120)}): pauses go in the middle of each gap.` }); } }
  const skipped = []; const cuts = planCuts(cues, pauses, { duration: info.dur, env, step: STEP, fps: info.hasV ? info.fps : 0, skipped });
  for (const s of skipped) emit({ type: 'log', text: `Agent pause ${s.word} (+${s.seconds}s) dropped: ${s.by === 'tag' ? 'you already put a <delay> tag in that gap' : 'the agent already put a pause in that gap'}.` });
  const near = (it) => it.word || `${it.where} “${String(cues[it.cue].text).replace(ANY_DELAY_TAG, '').replace(/\s+/g, ' ').trim().slice(0, 40)}”`; // the agent names its word; a tag: its cue
  for (const c of cuts) for (const it of c.items) emit({ type: 'log', text: `+${it.seconds}s ${near(it)}${it.where === 'inside' ? ' (estimated inside the cue)' : ''} → cut at ${mmss(c.at)}${it.source === 'agent' ? ' · agent' : ''}` });

  // output names: <stem>_delayed.<ext> next to the input, in the same folders
  const mstem = mediaRel.slice(0, mediaRel.lastIndexOf('.')); const mext = path.extname(mediaRel).toLowerCase();
  const outExt = info.hasV ? '.mp4' : AUDIO_OUT[mext] ? mext : '.m4a';
  const outMedia = `${mstem}_delayed${outExt}`; const outTr = `${transcriptStem(tfile)}_delayed${words ? '.words.srt' : '.srt'}`;
  const outAbs = inDir(path.join(dir, 'videos'), outMedia); const trAbs = inDir(path.join(dir, 'transcripts'), outTr);
  if (outAbs === mabs || trAbs === tabs) throw new Error('The output would overwrite the input.');
  fs.mkdirSync(path.dirname(outAbs), { recursive: true }); fs.mkdirSync(path.dirname(trAbs), { recursive: true });

  emit({ type: 'phase', phase: 'injecting' }); emit({ type: 'progress', value: 0.35, label: `ffmpeg: ${cuts.length} pause${cuts.length === 1 ? '' : 's'}` });
  const graph = injectGraph(cuts, { ...info, fps: info.hasV ? info.fps : 0 }); const tmp = `${outAbs}.part${outExt}`; const graphFile = `${outAbs}.filter.txt`; fs.writeFileSync(graphFile, graph);
  const codec = info.hasV ? [...(await videoCodec()), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', ...(info.hasA ? ['-c:a', 'aac', '-b:a', '192k'] : [])] : AUDIO_OUT[outExt] || ['-c:a', 'aac', '-b:a', '192k'];
  const args = ['-hide_banner', '-nostats', '-y', '-i', mabs, '-/filter_complex', graphFile, ...(info.hasV ? ['-map', '[v]'] : []), ...(info.hasA ? ['-map', '[a]'] : []), ...codec, tmp];
  try { await exec('ffmpeg', args, { maxBuffer: 64 << 20, signal }); fs.renameSync(tmp, outAbs); }
  catch (e) { try { fs.rmSync(tmp, { force: true }); } catch { /* none */ } if (signal?.aborted) throw e; throw new Error(`ffmpeg failed: ${String(e.stderr || e.message).trim().split('\n').slice(-3).join(' ').slice(0, 400)}`); }
  finally { try { fs.rmSync(graphFile, { force: true }); } catch { /* none */ } }
  fs.writeFileSync(trAbs, writeShiftedSrt(cues, cuts));

  if (!cuts.length) throw new Error('No pause left to insert.');
  const added = +cuts.reduce((s, c) => s + c.seconds, 0).toFixed(3); let duration = +(info.dur + added).toFixed(3);
  try { duration = +(await inspect(outAbs)).dur.toFixed(3); } catch { /* keep the estimate */ }
  emit({ type: 'file', path: `videos/${outMedia}`, action: 'Media' }); emit({ type: 'file', path: `transcripts/${outTr}`, action: 'Transcript' });
  emit({ type: 'text', text: `${cuts.length} pause${cuts.length === 1 ? '' : 's'} (+${added}s) inserted → ${outMedia} (${duration}s) and ${outTr}.`, final: true });
  emit({ type: 'progress', value: 1, label: 'done' });
  return { injected: { media: outMedia, transcript: outTr, pauses: cuts.length, added, duration, video: info.hasV }, output: `videos/${outMedia}` };
}
