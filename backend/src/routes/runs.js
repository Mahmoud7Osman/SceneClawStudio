import express from 'express';
import { startRun, listRuns, getRun, cancelRun, follow } from '../lib/runs.js';
import { executors } from '../lib/executors/index.js';

export const mount = '/api/projects/:id/runs';
export default function runs() {
  const r = express.Router({ mergeParams: true });
  r.get('/', (q, res) => res.json(listRuns(q.params.id, { agent: q.query.agent, node: q.query.node, kind: q.query.kind, status: q.query.status })));
  // POST {kind:'agent', agent, model, node, feedback?} | {kind:'render', node?} | {kind:'pipeline', ...}
  r.post('/', express.json(), (q, res) => {
    const { kind = 'agent', ...params } = q.body;
    if (!executors[kind]) return res.status(400).json({ error: `unknown run kind ${kind}` });
    const label = kind === 'agent' ? `${params.agent} · ${params.node}` : kind === 'globalfix' ? (params.mode === 'framefix' ? 'Whole-video frame fix' : 'Whole-video change') : kind === 'framefix' ? 'Frame fix' : kind === 'fixlist' ? 'Fix List' : kind;
    res.json(startRun(q.params.id, { kind, agent: params.agent, model: params.model, node: kind === 'pipeline' ? (params.scope !== 'all' ? params.scope : undefined) : params.node, label, params }, executors[kind]));
  });
  r.get('/:run', (q, res) => (getRun(q.params.id, q.params.run) ? res.json(getRun(q.params.id, q.params.run)) : res.sendStatus(404)));
  r.post('/:run/cancel', (q, res) => res.json({ cancelled: cancelRun(q.params.run) }));
  // SSE: replays history then streams live. ?after=<seq> to resume.
  r.get('/:run/events', (q, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.flushHeaders();
    const hb = setInterval(() => res.write(': ping\n\n'), 5000); // the editor treats ~12 s of silence as a lost backend (api.js followRun)
    const off = follow(q.params.id, q.params.run, Number(q.query.after ?? -1), (e) => res.write(`data: ${JSON.stringify(e)}\n\n`), () => { clearInterval(hb); res.end(); });
    res.on('close', () => { clearInterval(hb); off?.(); });
  });
  return r;
}
