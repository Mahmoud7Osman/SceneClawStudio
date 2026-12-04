import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { projectDir } from '../lib/storage.js';
import { inDir } from '../lib/fsx.js';
import { parseTranscript, sliceTranscript, CUE_GAP } from '../lib/transcript.js';
import { srtToWords } from '../lib/wordsSrt.js';

const tfile = (id, name) => inDir(path.join(projectDir(id), 'transcripts'), name || ''); // may be in a folder: "intro/talk.srt"
const bad = (res, code, error) => res.status(code).json({ error });
// An .srt/.vtt block that carries a time range (others, e.g. a WEBVTT header, are left untouched).
const timeLine = (lines) => lines.findIndex((l) => l.includes('-->'));
// Read a transcript as editable items [{text,start,end}] in file order. format: 'words' (one-word-per-cue srt) | 'cues' (other srt/vtt/segment json).
export function readItems(f, raw) {
  const ext = path.extname(f).toLowerCase(); raw = raw.replace(/^\uFEFF/, '');
  if (ext === '.json') {
    const j = JSON.parse(raw);
    const arr = Array.isArray(j) ? j : j.segments;
    if (Array.isArray(arr)) return { format: 'cues', items: arr.map((c) => ({ text: String(c.text ?? c.word ?? ''), start: +c.start, end: +c.end })) };
    throw new Error('unrecognised JSON transcript');
  }
  if (ext === '.srt' || ext === '.vtt') { const items = parseTranscript(raw, ext, undefined, { keepDelay: true }).segments.map((c) => ({ text: c.text, start: c.start, end: c.end })); return { format: ext === '.srt' && srtToWords(raw) ? 'words' : 'cues', items }; }
  throw new Error('Only .srt, .vtt and .json transcripts can be edited (plain .txt has no timing).');
}
// Same file with the text of item i replaced by texts[i]; timing and everything else is preserved.
function applyTexts(f, raw, texts) {
  const ext = path.extname(f).toLowerCase(); const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : ''; raw = raw.replace(/^\uFEFF/, '');
  if (ext === '.json') {
    const j = JSON.parse(raw);
    const arr = Array.isArray(j) ? j : j.segments; arr.forEach((c, i) => { if (c.text === undefined && c.word !== undefined) c.word = texts[i]; else c.text = texts[i]; }); // old word-level files: {word,start,end} return bom + JSON.stringify(j) + '\n';
  }
  let i = 0; const nl = raw.includes('\r\n') ? '\r\n' : '\n';
  const blocks = raw.replace(/\r/g, '').split(CUE_GAP).map((block) => {
    const lines = block.split('\n'); const t = timeLine(lines); if (t < 0) return block;
    const [a, b] = lines[t].split('-->'); if (!Number.isFinite(+parseTranscript(`1\n${a} --> ${b}\nx`, ext).segments[0]?.start)) return block;
    return [...lines.slice(0, t + 1), String(texts[i++] ?? '').replace(/\n+/g, ' ')].join('\n');
  });
  return bom + (blocks.join('\n\n').replace(/\n*$/, '\n')).replace(/\n/g, nl); // join with \n first: joining with nl and then converting would write \r\r\n
}

export const mount = '/api';
// Maps a video window to transcript text: POST /api/projects/:id/transcript-slice {file,in,out,duration}
export default function transcript() {
  const r = express.Router();
  r.post('/projects/:id/transcript-slice', express.json(), (q, res) => {
    const { file, in: tin, out: tout, duration } = q.body;
    let f; try { f = tfile(q.params.id, file); } catch { return res.status(400).json({ error: 'bad path' }); }
    if (!fs.existsSync(f)) return res.status(404).json({ error: 'transcript not found' });
    res.json(sliceTranscript(parseTranscript(fs.readFileSync(f, 'utf8'), path.extname(f), duration), tin, tout));
  });
  // GET /api/projects/:id/transcript-items?file=x.words.srt -> { format, items:[{text,start,end}] }
  r.get('/projects/:id/transcript-items', (q, res) => {
    let f; try { f = tfile(q.params.id, q.query.file); } catch { return bad(res, 400, 'bad path'); }
    if (!fs.existsSync(f)) return bad(res, 404, 'transcript not found');
    try { res.json(readItems(f, fs.readFileSync(f, 'utf8'))); } catch (e) { bad(res, 400, e.message); }
  });
  // PUT /api/projects/:id/transcript-items { file, texts:[...] }: replaces the text of every item (same count), keeps all timing.
    r.put('/projects/:id/transcript-items', express.json({ limit: '20mb' }), (q, res) => {
    let f; try { f = tfile(q.params.id, q.body.file); } catch { return bad(res, 400, 'bad path'); } const texts = q.body.texts;
    if (!fs.existsSync(f)) return bad(res, 404, 'transcript not found');
    try {
      const raw = fs.readFileSync(f, 'utf8'); const cur = readItems(f, raw);
      if (!Array.isArray(texts) || texts.length !== cur.items.length) return bad(res, 400, `expected ${cur.items.length} items, got ${Array.isArray(texts) ? texts.length : 'none'}`);
      const clean = texts.map((t) => String(t ?? '').replace(/\s+/g, ' ').trim());
      const bare = (t) => t.replace(/<\s*delay\b[^>]*>/gi, ' ').trim(); // a Media Injector tag may sit beside the word: “there <delay 1>”
      if (cur.format === 'words' && clean.some((t) => !bare(t) || /\s/.test(bare(t)))) return bad(res, 400, 'In a word-level transcript every word must be a single non-empty word (no spaces); a <delay N> tag may go before or after it.');
      fs.writeFileSync(f, applyTexts(f, raw, clean));
      res.json({ ok: true, updated: [String(q.body.file)] });
    } catch (e) { bad(res, 400, e.message); }
  });
  return r;
}
