import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getClip, listClips, saveClip, saveTemplateClip, clipsDir, applyClip, deleteClip, renameClip } from '../lib/clips.js';

import { setSavedFolder } from '../lib/savedFolders.js';

export const mount = '/api';
export default function clips() {
  const r = express.Router(); const w = (f) => (q, res, next) => { try { res.json(f(q)); } catch (e) { next(e); } };
  r.get('/clips', w(() => listClips()));
  r.get('/clips/:id/scene', w((q) => { const f = path.join(clipsDir(), path.basename(q.params.id), getClip(q.params.id)?.engine === 'hyperframes' ? 'scene.html' : 'scene.tsx'); if (!fs.existsSync(f)) throw Object.assign(new Error('Not found'), { status: 404 }); return { lang: f.endsWith('.html') ? 'html' : '', code: fs.readFileSync(f, 'utf8') }; }));
  r.put('/clips/:id', express.json(), w((q) => (q.body && 'folder' in q.body ? setSavedFolder('clip', q.params.id, q.body.folder) : renameClip(q.params.id, q.body?.name)))); // { name } renames, { folder } files it in a Global folder
  r.delete('/clips/:id', w((q) => { deleteClip(q.params.id); return { ok: true }; }));
  r.post('/projects/:id/nodes/:node/save-clip', express.json(), w((q) => saveClip(q.params.id, q.params.node, q.body?.name)));
  r.post('/projects/:id/save-template', express.json({ limit: '5mb' }), w((q) => saveTemplateClip(q.params.id, q.body?.name, q.body?.code, q.body?.durationSec, !!q.body?.static, q.body?.lang)));
  r.post('/projects/:id/nodes/:node/use-clip', express.json(), (q, res, next) => { Promise.resolve().then(() => applyClip(q.params.id, q.body?.clipId, q.params.node)).then((c) => res.json(c), next); }); // async: a Hyperframe clip is compiled
  return r;
}
