import express from 'express';
import { getProject } from '../lib/storage.js';
import { INPUT_FORMATS, TOOL_OPTIONS } from '../lib/formats.js';
import { buildDoc, tokenFor, logOf, receive, webhookConfig, DEFAULTS, baseUrl, directUrl, startListener, restartListener } from '../lib/webhookin.js';
import { engineState } from '../lib/engine.js';
import { writeJson } from '../lib/fsx.js';
import { config } from '../config.js';

export const mount = '/api';
startListener();
export default function webhookin() {
  const r = express.Router();
  const wrap = (fn) => (q, res, next) => { Promise.resolve(fn(q, res)).catch(next); };
  const node = (q) => { const p = getProject(q.params.id); const n = p.nodes.find((x) => x.id === q.params.node && x.type === 'inwebhook'); if (!n) throw Object.assign(new Error('Incoming Webhook node not found (is the project saved?)'), { status: 404 }); return { p, n }; };
  // what each sub-node can receive: the single source for validation, the API doc and the UI
  r.get('/webhook-in/formats', (_q, res) => res.json(INPUT_FORMATS));
  // options on ToolBox nodes a webhook field / MCP parameter can set (the ports "opt:<key>"); live Literal values come with each doc
  r.get('/webhook-in/options', (_q, res) => res.json(TOOL_OPTIONS));
  r.get('/webhook-in/config', (_q, res) => res.json({ ...webhookConfig(), defaults: DEFAULTS, base: baseUrl(), direct: directUrl() }));
  r.put('/webhook-in/config', express.json(), wrap(async (q, res) => {
    const host = String(q.body?.host || DEFAULTS.host).trim(); const port = Number(q.body?.port) || DEFAULTS.port;
    if (!/^[A-Za-z0-9._:-]+$/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) return res.status(400).json({ error: 'Invalid host or port.' });
    writeJson(`${config.home}/webhook_in_config.json`, { host, port });
    const error = await restartListener(); // answer only once the listener is up, or say why it is not (port in use…)
    if (error) return res.status(409).json({ error: `Saved, but the listener could not start on ${host}:${port}: ${error}`, ...webhookConfig(), base: baseUrl() });
    res.json({ ...webhookConfig(), base: baseUrl() });
  }));
  r.get('/projects/:id/webhook-in/:node', wrap(async (q, res) => { const { p, n } = node(q); const url = `${baseUrl()}/hooks/${p.id}/${n.id}`; const token = tokenFor(p.id, n.id); res.json({ doc: await buildDoc(p, n, url, token), log: logOf(p.id, n.id), base: baseUrl(), config: webhookConfig() }); }));
  // the doc for the editor's CURRENT state (unsaved edits included): the panel sends this node + the nodes/edges it is wired with
  r.post('/projects/:id/webhook-in/:node/doc', express.json({ limit: '2mb' }), wrap(async (q, res) => {
    const { p, n } = node(q); const b = q.body || {}; const byId = new Map(p.nodes.map((x) => [x.id, x]));
    for (const x of b.nodes || []) if (x?.id && x.type) byId.set(x.id, { ...(byId.get(x.id) || {}), id: x.id, type: x.type, data: x.data ?? byId.get(x.id)?.data });
    const live = { ...p, nodes: [...byId.values()], edges: Array.isArray(b.edges) ? b.edges : p.edges }; const ln = live.nodes.find((x) => x.id === n.id);
    const url = `${baseUrl()}/hooks/${p.id}/${n.id}`; res.json({ doc: await buildDoc(live, ln, url, tokenFor(p.id, n.id)) });
  }));
  r.post('/projects/:id/webhook-in/:node/token', wrap((q, res) => { const { p, n } = node(q); tokenFor(p.id, n.id, true); res.json({ ok: true }); }));
  // runs a request through exactly the same path as a real one (used by the "Send test" button)
  r.post('/projects/:id/webhook-in/:node/test', express.json({ limit: '256mb' }), wrap(async (q, res) => { const { p, n } = node(q); const out = await receive(p.id, n.id, q.body?.body); res.status(200).json({ status: out.status, ...out.body }); }));
  r.get('/projects/:id/engine', wrap((q, res) => res.json(engineState(q.params.id, Number(q.query.since) || 0))));
  return r;
}
