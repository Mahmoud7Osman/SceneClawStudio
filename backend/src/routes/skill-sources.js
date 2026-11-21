import express from 'express';
import { listSources, installSource, checkUpdates, removeSource } from '../lib/skill-sources.js';

export const mount = '/api/skill-sources';
export default function skillSources() {
  const r = express.Router(); const wrap = (f) => (q, res, next) => Promise.resolve(f(q, res)).catch(next);
  r.get('/', (_q, res) => res.json(listSources()));
  r.post('/check', wrap(async (_q, res) => res.json({ results: await checkUpdates(), ...listSources() })));
  r.post('/:id/install', wrap(async (q, res) => { await installSource(q.params.id); res.json(listSources()); })); // install or update
  r.delete('/:id', (q, res) => { removeSource(q.params.id); res.json(listSources()); });
  return r;
}
