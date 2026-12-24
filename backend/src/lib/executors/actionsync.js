// ToolBox → Action Sync. Lines a screen recording up with a speech: each action happens when its words are said. No model is involved.
//   inputs   recording (a Media node) · speech (a Media node: Fish Voice Clone, VoiceBox, Recorder, an upload…) · actions (the text the Virtual
//            Desktop Agent outputs, on its Actions option) · transcript (optional: a word-level Transcript node of the speech)
//   Without a transcript input, transcripts/<speech>.words.srt is used, else the speech is transcribed now (core/tools/transcribe-words).
// The speech goes into the video exactly as it is. Only the picture is edited to fit it: held when the voice is behind, cut when it is ahead.
// params: { node }  -> { synced: { media, transcript, matched, actions, seconds } }
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir, cleanMediaName } from '../storage.js';
import { safeJoin } from '../fsx.js';
import { listTools, runTool } from '../tools.js';
import { wordsToSrt, wordsJsonToSrt, srtToWords } from '../wordsSrt.js';
import { run, videoEncoder } from '../vdesktop/desktop.js';
import { freezes, segments, planSync, renderVideo, durationOf, mux } from '../vdesktop/edit.js';
import { parseActions, cuesOf, clock } from '../vdesktop/actions.js';

// the nodes wired to its input ports
export function syncInputs(project, node) {
  const from = (port, type) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${port}` && x.sourceHandle === 'give'); return (e && project.nodes.find((n) => n.id === e.source && n.type === type)) || null; };
  return { recording: from('recording', 'media'), speech: from('speech', 'media'), transcript: from('transcript', 'transcript') };
}
// a Media node's file in the project, with its IN/OUT markers
function mediaOf(dir, node, what) {
  const f = node?.data?.file; if (!f) throw new Error(`Wire a Media node with a file to its “${what}” input.`);
  const file = safeJoin(dir, String(f).includes('/') ? String(f) : `videos/${f}`);
  if (!fs.existsSync(file)) throw new Error(`The ${what} “${f}” is not in the project's files.`);
  const trim = Number.isFinite(node.data.in) && Number.isFinite(node.data.out) && node.data.out > node.data.in ? [node.data.in, node.data.out] : null;
  return { file, name: String(f), trim };
}
const has = async (file, kind) => (await run('ffprobe', ['-v', 'error', '-select_streams', `${kind}:0`, '-show_entries', 'stream=index', '-of', 'csv=p=0', file])).stdout.toString().trim() !== '';

async function transcribe(dir, speech, emit, signal) {
  const tool = listTools().find((t) => t.id === 'transcribe-words'); if (!tool) throw new Error('The word-level transcription tool is not installed: wire a word-level Transcript of the speech to the “transcript” input.');
  emit({ type: 'log', text: `$ ${tool.file} ${path.basename(speech)}` });
  const out = await runTool(tool, [speech], { cwd: dir, signal, onErr: (c) => c.split('\n').filter((l) => l.trim()).forEach((l) => emit({ type: 'log', text: `stderr: ${l}` })) });
  const srt = wordsJsonToSrt(out); const words = srt ? srtToWords(srt) : null;
  if (!words) throw new Error('No words were recognised in the speech.');
  return words;
}

export default async function actionSyncExecutor({ projectId, meta, params, emit, signal }) {
  const safe = params.node == null ? '' : String(params.node).replace(/[^\w.-]/g, '_'); // used in a file name
  const project = getProject(projectId); const node = project.nodes.find((n) => n.id === params.node && n.type === 'actionsync'); if (!node) throw new Error('Action Sync node not found.');
  const dir = projectDir(projectId); const inputs = syncInputs(project, node);
  const recording = mediaOf(dir, inputs.recording, 'recording'); const speech = mediaOf(dir, inputs.speech, 'speech');
  let actions = parseActions(node.data?.actions);
  if (!actions.length) throw new Error('No actions: wire the Variable the Virtual Desktop Agent outputs on “actions” to its Actions input.');
  if (!actions.some((a) => a.say)) throw new Error('No action says which words it goes with (| say: "…"). Record with the speech’s Transcript wired to the Virtual Desktop Agent’s “transcript” input, or add say: to the lines.');
  if (!await has(recording.file, 'v')) throw new Error('The recording input has no video.');
  if (!await has(speech.file, 'a')) throw new Error('The speech input has no audio.');
  meta.label = 'action sync';
  const work = path.join(dir, 'outputs', 'actionsync', `${safe}-${meta.id}`); fs.mkdirSync(work, { recursive: true });
  try {
    emit({ type: 'phase', phase: 'listening to the speech' });
    // the words and when they are said: the wired transcript, the speech's own word-level file, or a transcription made now
    const stem = path.basename(speech.name).replace(/\.[^.]+$/, ''); const own = path.join(dir, 'transcripts', `${stem}.words.srt`);
    const wired = inputs.transcript?.data?.file; let words;
    if (wired) {
      const file = safeJoin(path.join(dir, 'transcripts'), String(wired));
      words = fs.existsSync(file) ? srtToWords(fs.readFileSync(file, 'utf8')) : null;
      if (!words) throw new Error(`“${wired}” is not a word-level transcript (one word per cue): wire the word-level one, or nothing.`);
      emit({ type: 'log', text: `Words from the Transcript node: ${wired}` });
    } else if (fs.existsSync(own) && fs.statSync(own).mtimeMs >= fs.statSync(speech.file).mtimeMs - 2000 && (words = srtToWords(fs.readFileSync(own, 'utf8')))) {
      emit({ type: 'log', text: `Words from transcripts/${stem}.words.srt` });
    } else {
      words = await transcribe(dir, speech.file, emit, signal);
      if (!fs.existsSync(own)) { fs.mkdirSync(path.dirname(own), { recursive: true }); fs.writeFileSync(own, wordsToSrt(words)); emit({ type: 'file', path: `transcripts/${stem}.words.srt`, action: 'Word-level SRT' }); }
    }
    let voice = speech.file;
    if (speech.trim) {
      const [a, b] = speech.trim; voice = path.join(work, 'speech.wav');
      await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-ss', String(a), '-t', String(b - a), '-i', speech.file, '-vn', voice]);
      words = words.filter((w) => w.start >= a - 0.05 && w.end <= b + 0.05).map((w) => ({ word: w.word, start: Math.max(0, w.start - a), end: w.end - a }));
    }
    const audioDur = await durationOf(voice);
    if (!words.length || words[words.length - 1].end > audioDur + 1.5) throw new Error('The transcript does not belong to this speech (its words do not fit in the audio).');
    let take = recording.file;
    if (recording.trim) {
      const [a, b] = recording.trim; take = path.join(work, 'recording.mp4');
      await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-ss', String(a), '-t', String(b - a), '-i', recording.file, '-an', ...await videoEncoder(), take]);
      actions = actions.filter((x) => x.at >= a && x.at < b).map((x) => ({ ...x, start: Math.max(0, x.start - a), at: x.at - a, end: Math.min(x.end, b) - a }));
    }
    const duration = await durationOf(take);
    const late = actions.filter((a) => a.at > duration + 0.5);
    if (late.length) throw new Error(`The action list does not belong to this recording: it has actions after its end (${clock(late[0].at)} in a ${duration.toFixed(1)}s video).`);

    emit({ type: 'phase', phase: 'syncing' });
    const { cues, missed } = cuesOf(actions, words);
    for (const a of missed) emit({ type: 'log', text: `Not heard in the speech: “${a.say}” (${a.text}): that action just follows the one before it.` });
    if (!cues.size) throw new Error('None of the actions’ words are said in this speech: is it the speech of the script that was recorded?');
    const plan = planSync({ segs: segments(actions, await freezes(take), duration), cues, audioDur });
    const [used, held] = plan.atoms.reduce(([u, h], a) => [u + a.e - a.s, h + a.hold], [0, 0]);
    emit({ type: 'log', text: `Speech ${audioDur.toFixed(1)}s (kept as it is) → video ${plan.total.toFixed(1)}s. Recording ${duration.toFixed(1)}s: ${Math.max(0, duration - used).toFixed(1)}s cut out, ${held.toFixed(1)}s held still.` });
    const video = await renderVideo(take, plan.atoms, work);
    if (signal?.aborted) throw new Error('cancelled');

    const taken = (s) => fs.existsSync(path.join(dir, 'videos', `${s}.mp4`)) || fs.existsSync(path.join(dir, 'transcripts', `${s}.words.srt`));
    let name; try { name = cleanMediaName(String(node.data?.mediaName || `${path.basename(recording.name).replace(/\.[^.]+$/, '')}-synced`), 'x.mp4').slice(0, -4); } catch { name = `synced-${safe}`; }
    for (let n = 1, base = name; taken(name); ) name = `${base}-${++n}`;
    const media = `videos/${name}.mp4`; const transcript = `transcripts/${name}.words.srt`;
    fs.mkdirSync(path.join(dir, 'videos'), { recursive: true }); fs.mkdirSync(path.join(dir, 'transcripts'), { recursive: true });
    await mux(video, voice, plan.total, path.join(dir, media));
    fs.writeFileSync(path.join(dir, transcript), wordsToSrt(words)); // the speech is untouched, so are its words' times
    emit({ type: 'file', path: media, action: 'Video' }); emit({ type: 'file', path: transcript, action: 'Word-level SRT' });
    const table = actions.map((a) => { const cue = cues.get(a.id); const at = plan.at.get(a.id); return `${clock(at)}  ${a.text}${cue != null ? `  (words at ${clock(cue)})` : ''}`; }).join('\n');
    emit({ type: 'text', text: `Synced ${cues.size} of ${actions.length} actions into ${media} (${plan.total.toFixed(1)}s).\n${table}`, final: true });
    return { synced: { media, transcript, matched: cues.size, actions: actions.length, seconds: +plan.total.toFixed(1) } };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
