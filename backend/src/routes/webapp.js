import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import { getProject } from '../lib/storage.js';
import { baseUrl, tokenFor } from '../lib/hookcfg.js';
import { configOf, pressLog, PREFIX } from '../lib/webapp.js';
import { resolveOutputs } from '../lib/weboutputs.js';
import { logOf } from '../lib/webhookin.js';

export const mount = '/api';
// Web Interface node (see lib/webapp.js): the panel's document and a new token. The page is the fixed template, served by the webhook listener.
export default function webapp() {
  const r = express.Router();
  const wrap = (fn) => (q, res, next) => { Promise.resolve(fn(q, res)).catch(next); };
  const find = (q) => { const p = getProject(q.params.id); const n = p.nodes.find((x) => x.id === q.params.node && x.type === 'webapp'); if (!n) throw Object.assign(new Error('Web Interface node not found (is the project saved?)'), { status: 404 }); return { p, n }; };
  // other computers on this network reach the editor's port at this machine's address, not at "localhost" (not shown inside Docker: the container's own addresses are no use outside it)
  const lanBases = () => {
    if (String(process.env.WEBHOOK_PUBLIC_URL || '').trim() || fs.existsSync('/.dockerenv')) return [];
    const port = Number(process.env.FRONTEND_PORT) || 9898;
    return Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => `http://${a.address}:${port}`);
  };
  // the panel's document, from the editor's CURRENT nodes (unsaved edits included): the node + the edges
  r.post('/projects/:id/webapp/:node/doc', express.json({ limit: '2mb' }), wrap(async (q, res) => {
    const b = q.body || {}; const p = getProject(q.params.id);
    const n = p.nodes.find((x) => x.id === q.params.node && x.type === 'webapp') || (b.nodes || []).find((x) => x?.id === q.params.node && x.type === 'webapp');
    if (!n) throw Object.assign(new Error('Web Interface node not found.'), { status: 404 });
    const byId = new Map(p.nodes.map((x) => [x.id, x]));
    for (const x of b.nodes || []) if (x?.id && x.type) byId.set(x.id, { ...(byId.get(x.id) || {}), id: x.id, type: x.type, position: x.position || byId.get(x.id)?.position || { x: 0, y: 0 }, data: x.data ?? byId.get(x.id)?.data });
    const live = { ...p, nodes: [...byId.values()], edges: Array.isArray(b.edges) ? b.edges : p.edges };
    const node = live.nodes.find((x) => x.id === n.id); const token = tokenFor(p.id, n.id); const path = `${PREFIX}/${encodeURIComponent(p.id)}/${encodeURIComponent(n.id)}/?reverse_proxy=${token}`;
    res.json({
      doc: { ...(await configOf(live, node)), outputs: resolveOutputs(live, node, { values: false }).map(({ files, ...o }) => ({ ...o, ...(files ? { count: files.length, files: files.map((f) => ({ name: f.name, view: f.view })) } : {}) })), enabled: node.data?.enabled !== false, token, url: `${baseUrl()}${path}`, lan: lanBases().map((x) => `${x}${path}`),},
      log: [...logOf(p.id, n.id), ...pressLog(p.id, n.id)].sort((a, c) => c.ts - a.ts).slice(0, 40),
    });
  }));
  r.post('/projects/:id/webapp/:node/token', wrap((q, res) => { const { p, n } = find(q); tokenFor(p.id, n.id, true); res.json({ ok: true }); }));
  return r;
}
