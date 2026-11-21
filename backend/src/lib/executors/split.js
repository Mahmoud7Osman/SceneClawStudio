// Auto-split a source video into node windows.
// params: { video, mode: 'silence' | 'cues' | 'topic', transcript?, minSec=2, maxSec=30, noiseDb=-32, silenceSec=0.6, gapSec=1.2, model='haiku' }
// Result (stored on the run): { segments: [{ in, out, title }] } — the UI turns them into a chain of video nodes.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { projectDir } from '../storage.js';
import { probe } from '../compose.js';
import { parseTranscript } from '../transcript.js';
import { runClaude } from '../claude.js';
import { safeJoin } from '../fsx.js';

const exec = promisify(execFile);
const r1 = (x) => Math.round(x * 10) / 10;

function merge(segs, minSec, maxSec) {
  const out = [];
  for (const s of segs) {
    const last = out[out.length - 1];
    if (last && (s.out - s.in < minSec || last.out - last.in < minSec) && s.out - last.in <= maxSec) { last.out = s.out; if (s.text) last.text = `${last.text || ''} ${s.text}`.trim(); }
    else out.push({ ...s });
  }
  return out;
}

export default async function splitExecutor({ projectId, meta, params, emit, signal }) {
  const dir = projectDir(projectId);
  const video = safeJoin(dir, 'videos', path.basename(params.video || ''));
  if (!fs.existsSync(video)) throw new Error('Pick a video first.');
  const duration = probe(video).duration;
  if (!duration) throw new Error('Could not read the video duration (is ffprobe installed?).');
  const minSec = +params.minSec || 2, maxSec = +params.maxSec || 30;
  meta.label = `split · ${params.mode} · ${params.video}`;
  let segments;

  if (params.mode === 'silence') {
    emit({ type: 'phase', phase: 'detecting silence' });
    const { stderr } = await exec('ffmpeg', ['-hide_banner', '-nostats', '-i', video, '-af', `silencedetect=noise=${+params.noiseDb || -32}dB:d=${+params.silenceSec || 0.6}`, '-f', 'null', '-'], { maxBuffer: 64 << 20, signal });
    const silences = [...stderr.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)].map((m) => [+m[1], +m[2]]);
    emit({ type: 'log', text: `found ${silences.length} silences` });
    let at = 0; const raw = [];
    for (const [a, b] of silences) { if (a - at > 0.2) raw.push({ in: at, out: (a + b) / 2 }); at = (a + b) / 2; }
    if (duration - at > 0.2) raw.push({ in: at, out: duration });
    segments = merge(raw, minSec, maxSec);
  } else {
    const tf = safeJoin(dir, 'transcripts', path.basename(params.transcript || ''));
    if (!params.transcript || !fs.existsSync(tf)) throw new Error('This mode needs a transcript (.srt/.vtt/.json) — run parakeet on the video first.');
    const { segments: cues, exact } = parseTranscript(fs.readFileSync(tf, 'utf8'), path.extname(tf), duration);
    if (!cues.length) throw new Error('The transcript has no cues.');
    if (!exact) emit({ type: 'log', text: '⚠ plain-text transcript: timing is approximate' });

    if (params.mode === 'cues') {
      const gap = +params.gapSec || 1.2; const raw = [];
      for (const c of cues) {
        const last = raw[raw.length - 1];
        if (last && c.start - last.out < gap && c.end - last.in <= maxSec) { last.out = c.end; last.text += ` ${c.text}`; }
        else raw.push({ in: c.start, out: c.end, text: c.text });
      }
      segments = merge(raw, minSec, maxSec);
    } else if (params.mode === 'topic') {
      emit({ type: 'phase', phase: 'thinking' });
      const lines = cues.map((c) => `[${c.start.toFixed(2)}-${c.end.toFixed(2)}] ${c.text}`).join('\n');
      const prompt = `Split this ${duration.toFixed(1)}s video into scenes by topic, using the timed transcript below. Scenes must be contiguous, in order, cover the speech, each between ${minSec}s and ${maxSec}s when possible, and boundaries should fall between sentences.\nRespond with ONLY a JSON array, no prose: [{"title": "short scene title", "in": <seconds>, "out": <seconds>}]\n\nTranscript:\n${lines.slice(0, 60000)}`;
      emit({ type: 'prompt', text: prompt });
      const out = await runClaude({ cwd: dir, prompt, model: params.model || 'haiku', signal, onEvent: (e) => e.type === 'usage' && emit(e) });
      const json = out.match(/\[[\s\S]*\]/)?.[0];
      let arr; try { arr = JSON.parse(json); } catch { throw new Error(`Claude did not return valid JSON: ${out.slice(0, 200)}`); }
      segments = arr.map((s) => ({ in: Math.max(0, +s.in), out: Math.min(duration, +s.out), title: String(s.title || '').slice(0, 60) }))
        .filter((s) => Number.isFinite(s.in) && Number.isFinite(s.out) && s.out - s.in > 0.3).sort((a, b) => a.in - b.in);
    } else throw new Error(`unknown mode ${params.mode}`);
  }

  segments = segments.map((s, i) => ({ in: r1(s.in), out: r1(s.out), title: s.title || (s.text ? s.text.split(/\s+/).slice(0, 6).join(' ') : `Part ${i + 1}`) }));
  segments.forEach((s) => emit({ type: 'log', text: `${s.in.toFixed(1)}s → ${s.out.toFixed(1)}s  ${s.title}` }));
  if (!segments.length) throw new Error('No segments found — try other settings.');
  return { segments };
}
