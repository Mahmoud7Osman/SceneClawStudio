import express from 'express';
import { getProject } from '../lib/storage.js';
import { PLACEHOLDERS, projectVars } from '../lib/placeholders.js';
import { INPUT_TYPES } from '../lib/outinputs.js';
import { normalizeOut, buildRequest, METHODS, BODIES, TYPES } from '../lib/outwebhook.js';

export const mount = '/api';
export default function outwebhook() {
  const r = express.Router();
  const wrap = (fn) => (q, res, next) => { Promise.resolve(fn(q, res)).catch(next); };
  // the placeholder reference (names, meaning, and their CURRENT values for this project): the single source for the panel
  r.get('/outwebhook/placeholders', (_q, res) => res.json({ placeholders: PLACEHOLDERS, methods: METHODS, bodies: BODIES, types: TYPES, inputTypes: INPUT_TYPES }));
  r.get('/projects/:id/outwebhook/values', wrap((q, res) => { const { vars, video } = projectVars(q.params.id, { event: 'manual' }); res.json({ vars, videoAvailable: !!video }); }));
  // dry run: the exact request this node would send now (the panel sends its CURRENT, unsaved settings); the video is described, not read
  r.post('/projects/:id/outwebhook/preview', express.json({ limit: '1mb' }), wrap(async (q, res) => {
    getProject(q.params.id); const cfg = normalizeOut(q.body?.data, q.body?.nodeId); const logs = [];
    try {
      const rq = await buildRequest(q.params.id, cfg, { event: q.body?.event || 'manual', source: '' }, { preview: true, log: (m) => logs.push(m) });
      res.json({ ok: true, method: rq.method, url: rq.url, headers: rq.headers, body: rq.shown, bodyKind: cfg.body, warnings: logs });
    } catch (e) { res.json({ ok: false, error: e.message, warnings: logs }); }
  }));
  return r;
}
