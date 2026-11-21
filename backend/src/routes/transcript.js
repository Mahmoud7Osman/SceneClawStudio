import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { projectDir } from '../lib/storage.js';
import { parseTranscript, sliceTranscript } from '../lib/transcript.js';

export const mount = '/api';
// Maps a video window to transcript text: POST /api/projects/:id/transcript-slice {file,in,out,duration}
export default function transcript() {
  const r = express.Router();
  r.post('/projects/:id/transcript-slice', express.json(), (q, res) => {
    const { file, in: tin, out: tout, duration } = q.body;
    const f = path.join(projectDir(q.params.id), 'transcripts', path.basename(file || ''));
    if (!fs.existsSync(f)) return res.status(404).json({ error: 'transcript not found' });
    res.json(sliceTranscript(parseTranscript(fs.readFileSync(f, 'utf8'), path.extname(f), duration), tin, tout));
  });
  return r;
}
