import express from 'express';
import { listClips, saveClip, applyClip, deleteClip, renameClip } from '../lib/clips.js';

export const mount = '/api';
export default function clips() {
  const r = express.Router(); const w = (f) => (q, res, next) => { try { res.json(f(q)); } catch (e) { next(e); } };
  r.get('/clips', w(() => listClips()));
  r.put('/clips/:id', express.json(), w((q) => renameClip(q.params.id, q.body?.name)));
  r.delete('/clips/:id', w((q) => { deleteClip(q.params.id); return { ok: true }; }));
  r.post('/projects/:id/nodes/:node/save-clip', express.json(), w((q) => saveClip(q.params.id, q.params.node, q.body?.name)));
  r.post('/projects/:id/nodes/:node/use-clip', express.json(), w((q) => applyClip(q.params.id, q.body?.clipId, q.params.node)));
  return r;
}
