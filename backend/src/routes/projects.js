import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { listProjects, createProject, renameMedia, transcriptsOf, getProject, saveProject, listFiles, scopeDir, ASSET_KINDS, projectDir, duplicateProject, deleteProject, projectUsage, cleanupProject } from '../lib/storage.js';
import { hasLiveRuns } from '../lib/runs.js';
import { safeJoin } from '../lib/fsx.js';

export const mount = '/api';
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

export default function projects() {
  const r = express.Router();
  r.get('/projects', (_q, res) => res.json(listProjects()));
  r.post('/projects', express.json(), wrap((q, res) => res.json(createProject(q.body.name || 'untitled'))));
  r.get('/projects/:id', wrap((q, res) => res.json(getProject(q.params.id))));
  r.put('/projects/:id', express.json({ limit: '10mb' }), wrap((q, res) => res.json(saveProject(q.params.id, q.body))));
  const idle = (id) => { if (hasLiveRuns(id)) throw Object.assign(new Error('Wait for running jobs to finish (or cancel them) first.'), { status: 409 }); };
  r.post('/projects/:id/duplicate', express.json(), wrap((q, res) => res.json(duplicateProject(q.params.id, q.body?.name))));
  r.delete('/projects/:id', wrap((q, res) => { idle(q.params.id); deleteProject(q.params.id); res.json({ ok: true }); }));
  r.get('/projects/:id/usage', wrap((q, res) => res.json(projectUsage(q.params.id))));
  r.post('/projects/:id/cleanup', express.json(), wrap((q, res) => { idle(q.params.id); res.json(cleanupProject(q.params.id, q.body?.targets || [])); }));

  // files: scope = project id | "global"; kind = videos|transcripts|assets|examples|outputs (ignored for global)
  r.get('/files/:scope/:kind?', wrap((q, res) => {
    if (q.params.kind && !ASSET_KINDS.includes(q.params.kind)) return res.status(400).json({ error: 'bad kind' });
    res.json(listFiles(q.params.scope, q.params.kind));
  }));
  // Raw-body upload (no multipart dependency): POST /api/files/:scope/:kind?name=foo.mp4
  r.post('/files/:scope/:kind', wrap(async (q, res) => {
    const { scope, kind } = q.params;
    if (scope !== 'global' && !ASSET_KINDS.includes(kind)) return res.status(400).json({ error: 'bad kind' });
    const name = path.basename(String(q.query.name || ''));
    if (!name) return res.status(400).json({ error: 'name required' });
    const dest = scope === 'global' ? safeJoin(scopeDir('global'), name) : safeJoin(projectDir(scope), kind, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    await new Promise((ok, no) => { const w = fs.createWriteStream(dest); q.pipe(w); w.on('finish', ok); w.on('error', no); q.on('error', no); });
    res.json({ ok: true, path: scope === 'global' ? `global/${name}` : `${scope}/${kind}/${name}` });
  }));
  // Rename a media file (+ its transcripts). The editor then updates the nodes that point at the old names.
  r.post('/files/:scope/videos/rename', express.json(), wrap((q, res) => {
    const { from, to, renameTranscripts } = q.body || {};
    if (q.params.scope === 'global' || !from || !to) return res.status(400).json({ error: 'from and to are required (project media only)' });
    if (hasLiveRuns(q.params.scope)) return res.status(409).json({ error: 'A run is using this project right now. Wait for it to finish, then rename.' });
    res.json(renameMedia(q.params.scope, from, to, renameTranscripts !== false));
  }));
  r.get('/files/:scope/videos/transcripts-of', wrap((q, res) => res.json({ transcripts: q.params.scope === 'global' ? [] : transcriptsOf(q.params.scope, String(q.query.name || '')) })));
  r.delete('/files/:scope/:kind/:name', wrap((q, res) => {
    const { scope, kind, name } = q.params;
    fs.rmSync(scope === 'global' ? safeJoin(scopeDir('global'), name) : safeJoin(projectDir(scope), kind, name), { force: true });
    res.json({ ok: true });
  }));
  return r;
}
