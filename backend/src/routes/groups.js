import express from 'express';
import { readGroups, writeGroups, assignProject } from '../lib/groups.js';

export const mount = '/api';
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

export default function groups() {
  const r = express.Router();
  r.get('/groups', wrap((_q, res) => res.json(readGroups())));
  r.put('/groups', express.json(), wrap((q, res) => res.json(writeGroups(q.body))));
  r.post('/groups/assign', express.json(), wrap((q, res) => res.json(assignProject(q.body?.project, q.body?.group ?? null, q.body?.after))));
  return r;
}
