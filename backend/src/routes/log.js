import express from 'express';
import { logEvent, readLog, logFile } from '../lib/log.js';

export const mount = '/api/log';
// POST: the browser reports its errors/warnings (see frontend/src/lib/clientlog.js). GET: read the log back.
export default function log() {
  const r = express.Router();
  r.post('/', express.json({ limit: '512kb' }), (q, res) => {
    const list = Array.isArray(q.body) ? q.body.slice(0, 50) : [];
    for (const e of list) {
      const level = ['error', 'warn', 'info'].includes(e?.level) ? e.level : 'error';
      logEvent(level, 'client', e?.message, { project: e?.project, data: { url: e?.url, ...(e?.data || {}) } });
    }
    res.json({ ok: true });
  });
  r.get('/', (q, res) => res.json({ file: logFile, entries: readLog({ limit: Number(q.query.limit) || 100, level: q.query.level, project: q.query.project }) }));
  return r;
}
