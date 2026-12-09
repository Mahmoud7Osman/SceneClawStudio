import express from 'express';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { describe, buildExport, takeDownload, releaseDownload, importPackage, newUploadTmp } from '../lib/package.js';

export const mount = '/api';
// Share a project / group as a ZIP and import such a ZIP: see lib/package.js
export default function pkg() {
  const r = express.Router(); const j = express.json();
  const w = (f) => (q, res, next) => { Promise.resolve().then(() => f(q, res)).then((v) => v !== undefined && res.json(v)).catch(next); };
  const info = (d) => ({ kind: d.kind, name: d.name, projects: d.projects.length, files: d.entries.length, bytes: d.bytes, fullBytes: d.fullBytes, globals: d.globals, clips: d.clips, cats: d.cats, options: d.opts });
  r.get('/projects/:id/package', w((q) => info(describe({ project: q.params.id }, q.query))));          // what would be in the ZIP (size, files)
  r.get('/groups/:gid/package', w((q) => info(describe({ group: q.params.gid }, q.query))));
  r.post('/projects/:id/package', j, w((q) => buildExport({ project: q.params.id }, q.body)));          // builds the ZIP -> { token, filename, size }
  r.post('/groups/:gid/package', j, w((q) => buildExport({ group: q.params.gid }, q.body)));
  r.get('/package/download/:token', (q, res) => {
    const d = takeDownload(q.params.token); if (!d || !fs.existsSync(d.file)) return res.status(404).type('text').send('This download expired. Share again.');
    res.set({ 'Content-Type': 'application/zip', 'Content-Length': fs.statSync(d.file).size, 'Content-Disposition': `attachment; filename="${d.filename}"`, 'Cache-Control': 'no-store' });
    pipeline(fs.createReadStream(d.file), res).catch(() => {}).finally(() => releaseDownload(q.params.token));
  });
  // the ZIP arrives as the raw request body (it can be huge): streamed to disk, never buffered. ?group=<id> files a single project into that group.
  r.post('/package/import', async (q, res, next) => {
    const tmp = newUploadTmp();
    try { await pipeline(q, fs.createWriteStream(tmp)); res.json(await importPackage(tmp, { intoGroup: q.query.group ? String(q.query.group) : undefined })); }
    catch (e) { next(e); } finally { fs.rmSync(tmp, { force: true }); }
  });
  return r;
}
