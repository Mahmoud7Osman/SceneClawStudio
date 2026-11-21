import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { projectDir } from '../lib/storage.js';

export const mount = '/api/projects/:id/previews';
// node id -> preview video info (written by renders; `v` busts the browser cache)
export default function previews() {
  const r = express.Router({ mergeParams: true });
  r.get('/', (q, res) => {
    const dir = path.join(projectDir(q.params.id), 'outputs/previews');
    if (!fs.existsSync(dir)) return res.json({});
    res.json(Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.mp4') && !f.endsWith('.tmp.mp4')).map((f) => [f.replace(/\.mp4$/, ''), { url: `/media/${q.params.id}/outputs/previews/${f}`, v: fs.statSync(path.join(dir, f)).mtimeMs }])));
  });
  return r;
}
