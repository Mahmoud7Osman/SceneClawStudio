// Fish Voice Clone: speaks a script in a voice that already exists on the user's Fish Audio account (a Fish Voice Profile's ID, or any voice ID),
// with POST /v1/tts (SDK textToSpeech.convert, reference_id = the voice ID). The audio is saved in <project>/videos/ and delivered as a Media node.
// Cost: generation only (the voice itself was made by the Fish Voice Profile): s3-pro $15 per million UTF-8 bytes of text; s3-pro-free $0 (fair-use limits).
// params: { node, text, voice, model?, format?, fileName?, srt?, temperature?, topP? }  (temperature / topP: 0..1, decimals; unset = Fish's default 0.7)  ->  { audio: 'videos/<file>', srt?: 'transcripts/<name>.words.srt', words?, voice, model, bytes }
// srt: speaks through the timestamp stream instead (same voice, same price, the audio comes in the same stream) and also writes the word-level SRT
// (one cue per word, the timings Fish measured on the audio it generated) next to it in transcripts/.
import fs from 'node:fs';
import path from 'node:path';
import { projectDir, cleanMediaName } from '../storage.js';
import { fishClient, fishError, fishSpeakTimed, FISH_MODELS, FISH_FORMATS } from '../fish.js';
import { wordsToSrt } from '../wordsSrt.js';

export const VOICE_ID = /^[A-Za-z0-9_-]{8,64}$/; // Fish voice IDs are 32 hex characters; this only keeps spaces, quotes and paths out
// 0..1 or nothing: an empty / missing / non-numeric value means "Fish Audio's default" (the field is not sent)
export const unit = (v) => { if (v == null || String(v).trim() === '') return undefined; const x = Number(v); return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : undefined; };
export const validVoice = (v) => VOICE_ID.test(String(v || '').trim());

export default async function fishCloneExecutor({ projectId, meta, params, emit, signal }) {
  params = { ...params, node: params.node == null ? params.node : String(params.node).replace(/[^\w.-]/g, '_') }; // used in a file name
  const text = String(params.text || '').trim(); if (!text) throw new Error('The script is empty.');
  const voice = String(params.voice || '').trim(); if (!voice) throw new Error('No voice ID: wire a Fish Voice Profile\'s Variable to its Voice input, or pick a voice in the panel.');
  if (!validVoice(voice)) throw new Error(`“${voice.slice(0, 40)}” is not a Fish Audio voice ID (it is a 32-character code like the one a Fish Voice Profile outputs).`);
  const model = FISH_MODELS.includes(params.model) ? params.model : 's3-pro'; const format = FISH_FORMATS.includes(params.format) ? params.format : 'mp3';
  const bytes = Buffer.byteLength(text, 'utf8'); const temperature = unit(params.temperature); const topP = unit(params.topP);
  meta.label = 'speech · Fish Audio';
  emit({ type: 'phase', phase: 'speaking' });
  emit({ type: 'log', text: `Fish Audio ${model}, voice ${voice}: ${text.slice(0, 160)}${text.length > 160 ? '…' : ''}` });
  emit({ type: 'log', text: `${bytes} UTF-8 bytes${model === 's3-pro' ? ` ≈ $${(bytes / 1e6 * 15).toFixed(4)} (s3-pro: $15 per million bytes)` : ' (s3-pro-free: no charge, fair-use limits)'}` });
  if (temperature != null || topP != null) emit({ type: 'log', text: `Sampling: ${[temperature != null && `temperature ${temperature}`, topP != null && `top_p ${topP}`].filter(Boolean).join(', ')} (empty = Fish Audio's default, 0.7)` });
  const wantSrt = params.srt === true || params.srt === 'true'; let audio; let words = null;
  if (wantSrt) {
    emit({ type: 'log', text: 'Word-level SRT on: speaking through the timestamp stream.' });
    try { ({ audio, words } = await fishSpeakTimed({ text, voice, model, format, temperature, topP, signal })); } catch (e) { if (signal?.aborted) throw e; throw new Error(fishError(e)); }
  } else {
    const chunks = [];
    try {
      const stream = await fishClient().textToSpeech.convert({ text, reference_id: voice, format, ...(temperature != null ? { temperature } : {}), ...(topP != null ? { top_p: topP } : {}) }, model, { abortSignal: signal });
      for await (const c of stream) chunks.push(Buffer.from(c));
    } catch (e) { if (signal?.aborted) throw e; throw new Error(fishError(e)); }
    audio = Buffer.concat(chunks);
  }
  if (!audio.length) throw new Error('Fish Audio returned no audio.');
  if (wantSrt && !words.length) throw new Error('Fish Audio returned the audio but no word timings, so there is no SRT.');
  emit({ type: 'phase', phase: 'saving audio' });
  const cwd = projectDir(projectId); const dir = 'videos'; fs.mkdirSync(path.join(cwd, dir), { recursive: true });
  let rel = `${dir}/fish-${params.node}-${Date.now().toString(36)}.${format}`;
  if (params.fileName && String(params.fileName).trim()) { // the user's own name for the media; never overwrite an existing file
    const wanted = cleanMediaName(String(params.fileName), `x.${format}`); const stem = wanted.slice(0, -(format.length + 1));
    let n = 1; rel = `${dir}/${wanted}`; while (fs.existsSync(path.join(cwd, rel))) rel = `${dir}/${stem}-${++n}.${format}`;
    if (n > 1) emit({ type: 'log', text: `“${wanted}” already exists, saved as ${path.basename(rel)}` });
  }
  fs.writeFileSync(path.join(cwd, rel), audio);
  emit({ type: 'file', path: rel, action: 'Audio' });
  let srt;
  if (wantSrt) { // <audio name>.words.srt in transcripts/: the same name as the audio, so it stays with it
    const tdir = 'transcripts'; fs.mkdirSync(path.join(cwd, tdir), { recursive: true });
    srt = `${tdir}/${path.basename(rel).replace(/\.[^.]+$/, '')}.words.srt`; fs.writeFileSync(path.join(cwd, srt), wordsToSrt(words));
    emit({ type: 'file', path: srt, action: 'Word-level SRT' });
    emit({ type: 'log', text: `${words.length} words, ${words[0].start.toFixed(2)}s to ${words[words.length - 1].end.toFixed(2)}s → ${srt}` });
  }
  emit({ type: 'text', text: `Spoken with Fish Audio and saved as ${rel} (Files → Media).${srt ? ` Word-level SRT: ${srt} (Files → Transcripts).` : ''}`, final: true });
  return { audio: rel, voice, model, bytes, ...(srt ? { srt, words: words.length } : {}) };
}
