// ToolBox → WPM Calculator: how fast a voice speaks. A Media node (its audio, between its IN/OUT markers if any) and a Transcript node of it
// go in; words per minute come out, as a number Variable. No model.
// params: { node }  ->  { wpm, words, seconds }
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { safeJoin } from '../fsx.js';
import { parseTranscript } from '../transcript.js';
import { durationOf } from '../vdesktop/edit.js';
import { spokenWords } from '../vdesktop/actions.js';

export function wpmInputs(project, node) {
  const from = (port, type) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${port}` && x.sourceHandle === 'give'); return (e && project.nodes.find((n) => n.id === e.source && n.type === type)) || null; };
  return { media: from('media', 'media'), transcript: from('transcript', 'transcript') };
}

export default async function wpmExecutor({ projectId, meta, params, emit }) {
  const project = getProject(projectId); const node = project.nodes.find((n) => n.id === params.node && n.type === 'wpm'); if (!node) throw new Error('WPM Calculator node not found.');
  const dir = projectDir(projectId); const { media, transcript } = wpmInputs(project, node);
  const f = media?.data?.file; if (!f) throw new Error('Wire a Media node with a file to its “media” input.');
  const t = transcript?.data?.file; if (!t) throw new Error('Wire a Transcript node with a file to its “transcript” input.');
  const audio = safeJoin(dir, String(f).includes('/') ? String(f) : `videos/${f}`); if (!fs.existsSync(audio)) throw new Error(`The media “${f}” is not in the project's files.`);
  const file = safeJoin(path.join(dir, 'transcripts'), String(t)); if (!fs.existsSync(file)) throw new Error(`The transcript “${t}” does not exist in Files → Transcripts.`);
  meta.label = 'words per minute';
  const length = await durationOf(audio); if (!(length > 0)) throw new Error('The media has no measurable length.');
  const raw = fs.readFileSync(file, 'utf8'); const cues = parseTranscript(raw, path.extname(file)).segments;
  if (cues.length && cues[cues.length - 1].end > length + 1.5) throw new Error('The transcript does not belong to this media (its words run past the end).');
  const { in: a, out: b } = media.data; const trim = Number.isFinite(a) && Number.isFinite(b) && b > a;
  const seconds = trim ? Math.min(b, length) - a : length;
  const text = cues.length ? cues.filter((c) => !trim || (c.end > a && c.start < b)).map((c) => c.text).join(' ') : raw;
  const words = spokenWords(text).length; if (!words) throw new Error('The transcript has no words in this stretch.');
  const wpm = Math.round((words / seconds) * 600) / 10;
  emit({ type: 'log', text: `${words} words in ${seconds.toFixed(1)}s of ${path.basename(String(f))}` });
  emit({ type: 'text', text: `${wpm} words per minute`, final: true });
  return { wpm, words, seconds: +seconds.toFixed(1) };
}
