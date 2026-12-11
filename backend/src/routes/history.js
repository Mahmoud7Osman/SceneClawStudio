import express from 'express';
import fs from 'node:fs';
import { listVersions, readVersion, restoreVersion, sourceFile } from '../lib/history.js';

export const mount = '/api/projects/:id/nodes/:node';
export default function history() {
  const r = express.Router({ mergeParams: true });
  const wrap = (fn) => (q, res, next) => { try { fn(q, res); } catch (e) { next(e); } };
  r.get('/scene', wrap((q, res) => { const f = sourceFile(q.params.id, q.params.node); res.json({ lang: f.endsWith('.html') ? 'html' : 'tsx', code: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null }); }));
  r.get('/versions', wrap((q, res) => res.json(listVersions(q.params.id, q.params.node))));
  r.get('/versions/:v', wrap((q, res) => res.json({ code: readVersion(q.params.id, q.params.node, q.params.v) })));
  r.post('/versions/:v/restore', wrap((q, res) => res.json(restoreVersion(q.params.id, q.params.node, q.params.v))));
  return r;
}
