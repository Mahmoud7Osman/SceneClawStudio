import express from 'express';
import { listAgents, getAgent, saveAgent, deleteAgent, TOOLS, PERMISSION_MODES } from '../lib/agents.js';

export const mount = '/api';
export default function agents() {
  const r = express.Router();
  r.get('/agents', (q, res) => res.json(listAgents().map(({ systemPrompt, ...a }) => (q.query.full ? { ...a, systemPrompt } : a))));
  r.get('/agents-meta', (_q, res) => res.json({ tools: TOOLS, permissionModes: PERMISSION_MODES }));
  r.get('/agents/:id', (q, res) => (getAgent(q.params.id) ? res.json(getAgent(q.params.id)) : res.sendStatus(404)));
  r.put('/agents/:id', express.json(), (q, res, next) => { try { res.json(saveAgent({ ...q.body, id: q.params.id })); } catch (e) { next(e); } });
  r.delete('/agents/:id', (q, res, next) => { try { deleteAgent(q.params.id); res.json({ ok: true }); } catch (e) { next(e); } });
  return r;
}
