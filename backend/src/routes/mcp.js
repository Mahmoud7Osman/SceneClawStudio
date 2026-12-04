import express from 'express';
import { getProject } from '../lib/storage.js';
import { baseUrl, tokenFor } from '../lib/hookcfg.js';
import { buildDoc, callTool, callLog, PARAM_TYPES, RETURN_VIDEO } from '../lib/mcpserver.js';

export const mount = '/api';
export default function mcp() {
  const r = express.Router();
  const wrap = (fn) => (q, res, next) => { Promise.resolve(fn(q, res)).catch(next); };
  const server = (q) => { const p = getProject(q.params.id); const n = p.nodes.find((x) => x.id === q.params.node && x.type === 'mcpserver'); if (!n) throw Object.assign(new Error('MCP Server node not found (is the project saved?)'), { status: 404 }); return { p, n }; };
  r.get('/mcp/info', (_q, res) => res.json({ paramTypes: PARAM_TYPES, returnVideo: RETURN_VIDEO }));
  // the panel's document, from the editor's CURRENT nodes (unsaved edits included): the server node + its tool nodes + the attach edges
  r.post('/projects/:id/mcp/:node/doc', express.json({ limit: '2mb' }), wrap(async (q, res) => {
    const b = q.body || {}; const p = getProject(q.params.id); const n = p.nodes.find((x) => x.id === q.params.node && x.type === 'mcpserver') || (b.nodes || []).find((x) => x?.id === q.params.node && x.type === 'mcpserver'); // a node added a moment ago may not be saved yet
    if (!n) throw Object.assign(new Error('MCP Server node not found.'), { status: 404 });
    const byId = new Map(p.nodes.map((x) => [x.id, x]));
    for (const x of b.nodes || []) if (x?.id && x.type) byId.set(x.id, { ...(byId.get(x.id) || {}), id: x.id, type: x.type, position: x.position || byId.get(x.id)?.position || { x: 0, y: 0 }, data: x.data ?? byId.get(x.id)?.data });
    const live = { ...p, nodes: [...byId.values()], edges: Array.isArray(b.edges) ? b.edges : p.edges };
    res.json({ doc: await buildDoc(live, live.nodes.find((x) => x.id === n.id), `${baseUrl()}/mcp/${p.id}/${n.id}`, tokenFor(p.id, n.id)), log: callLog(p.id, n.id) });
  }));
  r.get('/projects/:id/mcp/:node/log', wrap((q, res) => { const { p, n } = server(q); res.json({ log: callLog(p.id, n.id) }); }));
  r.post('/projects/:id/mcp/:node/token', wrap((q, res) => { const { p, n } = server(q); tokenFor(p.id, n.id, true); res.json({ ok: true }); }));
  // "Try it" in the panel: exactly the path a real MCP call takes (arguments validated, sub-nodes updated, triggers fired)
  r.post('/projects/:id/mcp/:node/call', express.json({ limit: '2mb' }), wrap(async (q, res) => { const { p, n } = server(q); res.json(await callTool(p.id, n.id, String(q.body?.name || ''), q.body?.arguments, { from: 'editor' })); }));
  return r;
}
