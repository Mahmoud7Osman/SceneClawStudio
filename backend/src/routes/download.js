import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getRun } from '../lib/runs.js';
import { projectDir } from '../lib/storage.js';
import { safeJoin, writeJson } from '../lib/fsx.js';

export const mount = '/api/projects/:id/runs';
// GET /:run/download       -> streams the rendered video, then deletes it from the project folder once fully sent.
// GET /:run/download?keep=1 -> same download, but the file stays on disk (can be downloaded again).
export default function download() {
  const r = express.Router({ mergeParams: true });
  r.get('/:run/download', (q, res) => {
    const run = getRun(q.params.id, q.params.run);
    if (!run || run.kind !== 'render' || run.status !== 'done' || !run.output) return res.status(404).json({ error: 'no rendered video for this run' });
    const dir = projectDir(q.params.id);
    const file = safeJoin(dir, run.output);
    if (!fs.existsSync(file)) return res.status(410).json({ error: 'video already downloaded and removed' });
    const keep = q.query.keep === '1';
    const size = fs.statSync(file).size;
    res.set({ 'Content-Type': 'video/mp4', 'Content-Length': size, 'Content-Disposition': `attachment; filename="${q.params.id}-${run.id}.mp4"` });
    const stream = fs.createReadStream(file);
    let sent = 0; stream.on('data', (b) => { sent += b.length; });
    if (!keep) res.on('close', () => {
      if (sent < size || !res.writableFinished) return; // aborted: keep the file so the user can retry
      fs.rmSync(file, { force: true });
      const metaPath = path.join(dir, '.runs', `${path.basename(run.id)}.json`);
      writeJson(metaPath, { ...run, downloadedAt: Date.now() });
    });
    stream.pipe(res);
  });
  return r;
}
