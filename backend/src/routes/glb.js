import express from 'express';
import { projectDir } from '../lib/storage.js';
import { safeJoin } from '../lib/fsx.js';
import { inspectGlb } from '../lib/glb.js';
import { glbVersions } from '../lib/executors/glbmaker.js';

export const mount = '/api/glb';
export default function glb() {
  const r = express.Router();
  // GET /api/glb/inspect?project=<id>&file=assets/x.glb -> what is inside the file (materials, clips, parts) for the inspector's summary tab
  r.get('/inspect', (q, res) => {
    try { res.json(inspectGlb(safeJoin(projectDir(String(q.query.project)), String(q.query.file)))); }
    catch (e) { res.status(e.status || 400).json({ error: e.message }); }
  });
  // GET /api/glb/versions?project=<id>&node=<glb maker node> -> every exported version, oldest first
  r.get('/versions', (q, res) => res.json(glbVersions(projectDir(String(q.query.project)), String(q.query.node).replace(/[^\w-]/g, '_'))));
  return r;
}
