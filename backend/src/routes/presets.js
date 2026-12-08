import express from 'express';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { getProject } from '../lib/storage.js';
import { fromNode, fromNodes, listPresets, getPreset, savePreset, renamePreset, deletePreset, resolvePreset, inspect, buildExport, takeDownload, releaseDownload, importFile, newUploadTmp } from '../lib/presets.js';

export const mount = '/api';
// Node presets (Global): see lib/presets.js
import { setSavedFolder } from '../lib/savedFolders.js';

export default function presets() {
  const r = express.Router(); const j = express.json({ limit: '5mb' });
  const w = (f) => (q, res, next) => { Promise.resolve().then(() => f(q, res)).then((v) => v !== undefined && res.json(v)).catch(next); };
  // the preset a request talks about: a saved one (presetId) or a live node of the project ({ type, data })
  const target = (q) => (q.body?.presetId ? getPreset(q.body.presetId) : q.body?.group ? fromNodes(q.body.group.nodes, q.body.group.edges, q.body.name) : fromNode(q.body?.node, q.body?.name));
  r.get('/presets', w(() => listPresets()));
  r.post('/projects/:id/presets', j, w((q) => { getProject(q.params.id); return savePreset(target(q)); }));
  r.put('/presets/:pid', j, w((q) => (q.body && 'folder' in q.body ? setSavedFolder('preset', q.params.pid, q.body.folder) : renamePreset(q.params.pid, q.body?.name)))); // { name } renames, { folder } files it in a Global folder
  r.delete('/presets/:pid', w((q) => { deletePreset(q.params.pid); return { ok: true }; }));
  r.post('/projects/:id/presets/:pid/resolve', w((q) => { getProject(q.params.id); return resolvePreset(q.params.id, q.params.pid); }));
  r.post('/projects/:id/presets/inspect', j, w((q) => { getProject(q.params.id); const p = target(q); return { name: p.name, type: p.type, files: inspect(q.params.id, p) }; }));
  r.post('/projects/:id/presets/export', j, w(async (q) => { getProject(q.params.id); return buildExport(q.params.id, target(q), !!q.body?.includeFiles); }));
  r.get('/presets/download/:token', (q, res, next) => {
    const d = takeDownload(q.params.token); if (!d || !fs.existsSync(d.file)) return res.status(404).type('text').send('This download expired. Share again.');
    res.set({ 'Content-Type': d.file.endsWith('.zip') ? 'application/zip' : 'application/json', 'Content-Length': fs.statSync(d.file).size, 'Content-Disposition': `attachment; filename="${d.filename}"`, 'Cache-Control': 'no-store' });
    pipeline(fs.createReadStream(d.file), res).catch(() => {}).finally(() => releaseDownload(q.params.token));
  });
  // the file arrives as the raw request body (it may be a large ZIP): it is streamed to disk, never buffered
  r.post('/projects/:id/presets/import', async (q, res, next) => {
    const tmp = newUploadTmp();
    try { getProject(q.params.id); await pipeline(q, fs.createWriteStream(tmp)); res.json(await importFile(q.params.id, tmp, String(q.query.name || ''))); }
    catch (e) { next(e); } finally { fs.rmSync(tmp, { force: true }); }
  });
  return r;
}
