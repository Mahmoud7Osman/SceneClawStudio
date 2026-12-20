import express from 'express';
import { retargetSavedFolders } from '../lib/savedFolders.js';
import { importFiles } from '../lib/importFiles.js';
import { saveClientProject, fireStartup } from '../lib/engine.js';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { duplicateOptions } from '../lib/package.js';
import { listProjects, createProject, renameMedia, moveFile, transcriptsOf, getProject, saveProject, listFiles, listFolders, createFolder, deleteFolder, relocate, relPath, kindDir, checkTop, ASSET_KINDS, projectDir, duplicateProject, deleteProject, projectUsage, cleanupProject } from '../lib/storage.js';
import { hasLiveRuns, cancelProjectRuns } from '../lib/runs.js';
import { forget as forgetGraph } from '../lib/progressgraph.js';
import { safeJoin } from '../lib/fsx.js';
import { variableChoices } from '../lib/fieldtargets.js';

export const mount = '/api';
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

export default function projects() {
  const r = express.Router();
  r.get('/projects', (_q, res) => res.json(listProjects()));
  r.post('/projects', express.json(), wrap((q, res) => res.json(createProject(q.body.name || 'untitled'))));
  r.get('/projects/:id', wrap((q, res) => { const p = getProject(q.params.id); res.json(p); if (q.query.open === '1') { try { fireStartup(q.params.id); } catch { /* a startup problem must never break opening the project */ } } })); // ?open=1: the project was opened -> its Startup Trigger fires
  r.put('/projects/:id', express.json({ limit: '10mb' }), wrap((q, res) => res.json(saveClientProject(q.params.id, q.body))));
  const idle = (id) => { if (hasLiveRuns(id)) throw Object.assign(new Error('Wait for running jobs to finish (or cancel them) first.'), { status: 409 }); };
  r.get('/projects/:id/variables/:nodeId/choices', wrap(async (q, res) => { const p = getProject(q.params.id); const n = p.nodes.find((x) => x.id === q.params.nodeId && (x.type === 'variable' || x.type === 'setvalue')); if (!n) throw Object.assign(new Error('Variable not found'), { status: 404 }); res.json(await variableChoices(p, n, String(q.query.source || ''))); })); // ?source = the choice input it is locked to on the canvas (may not be saved yet)
  r.post('/projects/:id/duplicate', express.json(), wrap((q, res) => res.json(duplicateProject(q.params.id, q.body?.name, duplicateOptions(q.body)))));
  r.delete('/projects/:id', wrap((q, res) => { idle(q.params.id); cancelProjectRuns(q.params.id); deleteProject(q.params.id); forgetGraph(q.params.id); res.json({ ok: true }); })); // a waiting Delay is stopped first
  r.get('/projects/:id/usage', wrap((q, res) => res.json(projectUsage(q.params.id))));
  r.post('/projects/:id/cleanup', express.json(), wrap((q, res) => { idle(q.params.id); res.json(cleanupProject(q.params.id, q.body?.targets || [])); }));

  // files: scope = project id | "global"; kind = videos|transcripts|assets|examples|outputs (ignored for global)
  r.get('/files/:scope{/:kind}', wrap((q, res) => {
    if (q.params.kind && !ASSET_KINDS.includes(q.params.kind)) return res.status(400).json({ error: 'bad kind' });
    res.json(listFiles(q.params.scope, q.params.kind));
  }));
  // folders inside a category (nested; also empty ones). Global ignores :kind.
  const kindOk = (q) => { if (q.params.scope !== 'global' && (!ASSET_KINDS.includes(q.params.kind) || q.params.kind === 'outputs')) throw Object.assign(new Error('bad kind'), { status: 400 }); return q.params.scope === 'global' ? 'global' : q.params.kind; };
  r.get('/folders/:scope{/:kind}', wrap((q, res) => { if (q.params.scope !== 'global') kindOk(q); res.json(listFolders(q.params.scope, q.params.kind)); }));
  r.post('/folders/:scope/:kind', express.json(), wrap((q, res) => res.json(createFolder(q.params.scope, kindOk(q), q.body?.parent, q.body?.name))));
  r.delete('/folders/:scope/:kind', wrap((q, res) => {
    if (q.params.scope !== 'global' && hasLiveRuns(q.params.scope)) return res.status(409).json({ error: 'A run is using this project right now. Wait for it to finish, then delete folders.' });
    res.json(deleteFolder(q.params.scope, kindOk(q), q.query.path));
  }));
  // Move / rename a file or folder inside one category ("logo.png" -> "brand/logo.png"). Returns every file that changed path.
  r.post('/files/:scope/:kind/relocate', express.json(), wrap((q, res) => {
    if (q.params.scope !== 'global' && hasLiveRuns(q.params.scope)) return res.status(409).json({ error: 'A run is using this project right now. Wait for it to finish, then move files.' });
    const out = relocate(q.params.scope, kindOk(q), q.body?.from, q.body?.to);
    if (q.params.scope === 'global') retargetSavedFolders(q.body?.from, q.body?.to); // saved presets / clips filed in a moved Global folder follow it
    res.json(out);
  }));
  // Import files from another project: { from: projectId, files: [{ kind, name }], withTranscripts? } (see lib/importFiles.js)
  r.post('/projects/:id/import-files', express.json(), wrap((q, res) => res.json(importFiles(q.params.id, String(q.body?.from || ''), q.body?.files, { withTranscripts: q.body?.withTranscripts !== false }))));
  // Move a file to another category (Media / Transcripts / Examples / Skills / Assets / Global), only where its type belongs.
  r.post('/files/:scope/move', express.json(), wrap((q, res) => {
    const { kind, name, to } = q.body || {};
    if (q.params.scope === 'global') return res.status(400).json({ error: 'scope must be a project' });
    if (hasLiveRuns(q.params.scope)) return res.status(409).json({ error: 'A run is using this project right now. Wait for it to finish, then move files.' });
    res.json(moveFile(q.params.scope, kind, name, to));
  }));
  // Raw-body upload (no multipart dependency): POST /api/files/:scope/:kind?name=foo.mp4
  r.post('/files/:scope/:kind', wrap(async (q, res) => {
    const { scope, kind } = q.params;
    if (scope !== 'global' && !ASSET_KINDS.includes(kind)) return res.status(400).json({ error: 'bad kind' });
    const base = path.basename(String(q.query.name || '').replace(/\\/g, '/'));
    if (!base) return res.status(400).json({ error: 'name required' });
    const name = [relPath(q.query.dir), base].filter(Boolean).join('/'); // ?dir=logos/dark uploads into that folder (created if missing)
    if (scope === 'global') checkTop('global', name); // “clips” and “presets” hold the saved clips / presets
    const dest = safeJoin(kindDir(scope, kind), name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    // Write to a .part file and rename only when complete: an aborted upload must not leave a truncated file
    // under the real name, and pipeline() closes the write stream (no leaked fd) on abort or error.
    const part = `${dest}.${process.pid}-${Date.now()}.part`;
    try { await pipeline(q, fs.createWriteStream(part)); fs.renameSync(part, dest); }
    catch (e) { fs.rmSync(part, { force: true }); throw e; }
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
    if (scope !== 'global' && !ASSET_KINDS.includes(kind)) return res.status(400).json({ error: 'bad kind' }); // "%2E" would be the project folder itself (project.json, src/)
    if (scope !== 'global' && hasLiveRuns(scope)) return res.status(409).json({ error: 'A run is using this project right now. Wait for it to finish, then delete files.' });
    const rel = relPath(name); if (!rel) return res.status(400).json({ error: 'name required' }); // a file in a folder: "logos/a.png" (sent as logos%2Fa.png)
    if (scope === 'global') checkTop('global', rel);
    const f = safeJoin(kindDir(scope, kind), rel); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) return res.status(400).json({ error: 'That is a folder: delete it from the folder menu.' });
    fs.rmSync(f, { force: true });
    res.json({ ok: true });
  }));
  return r;
}
