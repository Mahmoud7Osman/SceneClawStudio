// Fish Voice Profile: the audio samples wired to its inputs become a voice on the user's Fish Audio account (POST /model, SDK voices.ivc.create).
// The result is the voice's ID: the string "_id" of the returned model (a text Variable on the output port). That ID is what the Fish Voice Clone node
// (and any Fish Audio TTS request) takes as `reference_id`. Training is asynchronous (state created -> training -> trained | failed): this waits until
// the voice is "trained" so the ID that comes out can be used right away.
// Samples: wav, mp3, m4a or opus go up as they are; anything else (a video, flac, ogg ...) and any Media node with IN/OUT markers is cut / converted to
// wav with ffmpeg first. Docs: 1 to 20 clips, at least ~10 seconds each.
// Running it again with the same samples and name reuses the voice it already made (no second voice, nothing to pay twice); params.force = a new one.
// params: { node, force? }  ->  { voiceId, voiceTitle, voiceState, reused, samplesKey }
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getProject, projectDir } from '../storage.js';
import { refPath } from '../graph.js';
import { fishClient, fishError, sleep, MAX_SAMPLES } from '../fish.js';

const exec = promisify(execFile);
const DIRECT = new Set(['.wav', '.mp3', '.m4a', '.opus']); // the formats the docs list for samples
const MIN_SECONDS = 10; // docs: "Aim for at least 10 seconds per clip"
const mimeOf = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.opus': 'audio/opus' };

// The Media nodes wired to the inputs (left dots "sample 1..N"), in port order: [{ input, media, ref, start, end }]. A dot with nothing wired is skipped.
export function sampleSources(project, node) {
  const out = [];
  for (const input of (node.data?.inputs || []).filter((i) => i?.id)) {
    const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${input.id}` && x.sourceHandle === 'give');
    const media = e && project.nodes.find((n) => n.id === e.source && n.type === 'media'); if (!media?.data?.file) continue;
    const f = String(media.data.file);
    out.push({ input, media, ref: f.includes('/') ? f : `videos/${f}`, start: Number.isFinite(media.data.in) ? media.data.in : null, end: Number.isFinite(media.data.out) ? media.data.out : null });
  }
  return out;
}
export const voiceNameOf = (node) => String(node.data?.voiceName || '').trim() || String(node.data?.title || '').trim() || 'My voice';

async function seconds(file) {
  try { const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]); const s = Number(String(stdout).trim()); return Number.isFinite(s) ? s : null; } catch { return null; }
}
// -> { bytes: Buffer, name, secs }
async function prepare(s, i, dir, signal) {
  const file = refPath(dir, s.ref); if (!file || !fs.existsSync(file)) throw new Error(`Sample ${i + 1}: the file “${s.media.data.file}” does not exist.`);
  const ext = path.extname(file).toLowerCase(); const cut = s.start != null || s.end != null;
  if (DIRECT.has(ext) && !cut) return { bytes: fs.readFileSync(file), name: path.basename(file), mime: mimeOf[ext], secs: await seconds(file) };
  let out;
  try { out = (await exec('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', ...(s.start != null ? ['-ss', String(s.start)] : []), ...(s.end != null ? ['-to', String(s.end)] : []), '-i', file, '-vn', '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'], { encoding: 'buffer', maxBuffer: 512 << 20, signal })).stdout; }
  catch (e) { if (signal?.aborted) throw e; throw new Error(`Sample ${i + 1}: ffmpeg could not read “${s.media.data.file}” as audio: ${String(e.stderr || e.message).trim().split('\n').slice(-2).join(' ').slice(0, 300)}`); }
  if (!out?.length) throw new Error(`Sample ${i + 1}: “${s.media.data.file}” has no audio to use${cut ? ' between its IN and OUT markers' : ''}.`);
  const secs = out.length > 44 ? (out.length - 44) / (44100 * 2) : null; // 16-bit mono: the length from the byte count
  return { bytes: out, name: `${path.basename(file, ext)}-sample${i + 1}.wav`, mime: 'audio/wav', secs };
}

export default async function fishProfileExecutor({ projectId, meta, params, emit, signal }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'fishprofile'); if (!node) throw new Error('Fish Voice Profile node not found.');
  const srcs = sampleSources(p, node);
  if (!srcs.length) throw new Error('Wire at least one Media node (with an audio file) to its sample inputs.');
  if (srcs.length > MAX_SAMPLES) throw new Error(`Fish Audio takes at most ${MAX_SAMPLES} samples for one voice (${srcs.length} are wired).`);
  const dir = projectDir(projectId); const title = voiceNameOf(node).slice(0, 100); const enhance = node.data?.enhance !== false;
  meta.label = `fish voice · ${title}`;
  emit({ type: 'phase', phase: 'reading samples' });
  const prepared = []; for (let i = 0; i < srcs.length; i++) { prepared.push(await prepare(srcs[i], i, dir, signal)); emit({ type: 'log', text: `sample ${i + 1}: ${prepared[i].name}${prepared[i].secs != null ? ` (${prepared[i].secs.toFixed(1)}s)` : ''}` }); }
  const total = prepared.reduce((s, x) => s + (x.secs || 0), 0);
  prepared.forEach((x, i) => { if (x.secs != null && x.secs < MIN_SECONDS) emit({ type: 'log', text: `Warning: sample ${i + 1} is only ${x.secs.toFixed(1)}s: Fish Audio recommends at least ${MIN_SECONDS}s per clip for a good clone.` }); });
  const samplesKey = crypto.createHash('sha1').update(JSON.stringify([title, enhance])).update(Buffer.concat(prepared.map((x) => crypto.createHash('sha1').update(x.bytes).digest()))).digest('hex');

  const client = fishClient();
  // the same samples and name as last time: hand back that voice, as long as it still exists and is trained
  const prev = String(node.data?.voiceId || '').trim();
  if (prev && node.data?.samplesKey === samplesKey && !params.force) {
    try {
      const v = await client.voices.get(prev, { abortSignal: signal });
      if (v?.state === 'trained') { emit({ type: 'log', text: `These samples already made the voice “${v.title}” (${prev}): reusing it, nothing was created. (Use “Create a new voice” in the panel to make another.)` }); emit({ type: 'text', text: `Voice ID: ${prev} (reused)`, final: true }); return { voiceId: prev, voiceTitle: v.title, voiceState: v.state, reused: true, samplesKey }; }
    } catch (e) { if (signal?.aborted) throw e; /* gone (deleted on fish.audio) or unreadable: make a new one */ }
  }
  emit({ type: 'phase', phase: 'creating voice' });
  emit({ type: 'log', text: `Creating the voice “${title}” from ${prepared.length} sample${prepared.length === 1 ? '' : 's'} (${total.toFixed(1)}s of audio)…` });
  let voice;
  try {
    voice = await client.voices.ivc.create({ title, visibility: 'private', train_mode: 'fast', enhance_audio_quality: enhance, voices: prepared.map((x) => new File([x.bytes], x.name, { type: x.mime })) }, { abortSignal: signal });
  } catch (e) { if (signal?.aborted) throw e; throw new Error(fishError(e)); }
  const id = voice?._id; if (!id) throw new Error('Fish Audio created the voice but returned no ID.');
  emit({ type: 'log', text: `Voice created: ${id} (state: ${voice.state})` });
  emit({ type: 'phase', phase: 'training' });
  const deadline = Date.now() + 5 * 60_000;
  while (voice.state !== 'trained') {
    if (voice.state === 'failed') throw new Error(`Fish Audio could not train the voice ${id} from these samples. Try clearer, longer audio (10+ seconds of one voice, no music).`);
    if (Date.now() > deadline) throw new Error(`The voice ${id} is still “${voice.state}” after 5 minutes. It was created: run this node again later and it will be reused once trained.`);
    await sleep(3000, signal);
    try { voice = await client.voices.get(id, { abortSignal: signal }); } catch (e) { if (signal?.aborted) throw e; throw new Error(fishError(e)); }
    emit({ type: 'log', text: `state: ${voice.state}` });
  }
  emit({ type: 'text', text: `Voice ID: ${id}`, final: true });
  return { voiceId: id, voiceTitle: voice.title || title, voiceState: voice.state, reused: false, samplesKey };
}
