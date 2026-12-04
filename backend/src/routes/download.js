import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { getRun } from '../lib/runs.js';
import { projectDir } from '../lib/storage.js';
import { safeJoin, writeJson } from '../lib/fsx.js';
import { MIME } from '../lib/exporter.js';

export const mount = '/api/projects/:id/runs';
// GET /:run/download       -> streams the rendered video, then deletes it from the project folder once fully sent.
// GET /:run/download?keep=1 -> same download, but the file stays on disk (can be downloaded again).
export default function download() {
  const r = express.Router({ mergeParams: true });
  r.get('/:run/download', (q, res) => {
    const run = getRun(q.params.id, q.params.run);
    if (!run || !['render', 'export'].includes(run.kind) || run.status !== 'done' || !run.output) return res.status(404).json({ error: 'no rendered video for this run' });
    const dir = projectDir(q.params.id);
    const file = safeJoin(dir, run.output);
    if (!fs.existsSync(file)) return res.status(410).json({ error: 'video already downloaded and removed' });
    const keep = q.query.keep === '1';
    const size = fs.statSync(file).size;
    const ext = path.extname(file).slice(1).toLowerCase() || 'mp4';
    res.set({ 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': size, 'Content-Disposition': `attachment; filename="${q.params.id}-${run.id}.${ext}"` });
    const stream = fs.createReadStream(file);
    let sent = 0; stream.on('data', (b) => { sent += b.length; });
    // pipeline() destroys the read stream when the client aborts (no leaked fd) and handles read errors.
    pipeline(stream, res, (err) => {
      if (err) { if (!res.headersSent) res.status(500).json({ error: err.message }); else res.destroy(); return; }
      if (keep || sent < size) return; // aborted: keep the file so the user can retry
      fs.rmSync(file, { force: true });
      const metaPath = path.join(dir, '.runs', `${path.basename(run.id)}.json`);
      writeJson(metaPath, { ...run, downloadedAt: Date.now() });
    });
  });
  return r;
}
