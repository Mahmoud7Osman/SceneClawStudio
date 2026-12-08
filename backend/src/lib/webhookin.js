// Incoming Webhook: an outside system POSTs JSON; each OUTPUT of the node picks a value out of that JSON (by path) and delivers it into the
// sub-node it is wired to (replacing its content); and then its "On Finish" trigger fires (handle id stays "receive" for saved projects); a tool starts only from a Trigger wire (engine.js).
// Binary data travels as base64 inside the JSON, with a TYPE (png, jpg, mp3, pptx...) that the sender states at a JSON path chosen in the node
// (or a fixed type). The accepted types come from formats.js, which also generates the API doc / JSON schema, so the doc is always current.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import { config } from '../config.js';
import { getProject, projectDir } from './storage.js';
import { readJson, writeJson, ensureDir, safeJoin, slug } from './fsx.js';
import { normalizeType } from './formats.js';
import { targetOf, specOf, checkValue, applyValue } from './fieldtargets.js';
import { mutate, fire, note } from './engine.js';
import { logEvent } from './log.js';
import { handleMessage } from './mcpserver.js';
import { mountWebapp } from './webapp.js';
import { receiveUpload } from './mcpfiles.js';
import { latestVideo } from './placeholders.js';

import { DEFAULTS, MAX_BYTES, webhookConfig, tokenFor, existingToken, videoLinkKey, baseUrl, directUrl } from './hookcfg.js';
export { DEFAULTS, webhookConfig, tokenFor, baseUrl, directUrl };

// ---- JSON paths: a.b[0].c
const toks = (p) => String(p || '').replace(/\[(\d+)\]/g, '.$1').split('.').map((s) => s.trim()).filter(Boolean);
const BAD_KEY = new Set(['__proto__', 'prototype', 'constructor']); // never walk into or create these (prototype pollution)
export const getPath = (obj, p) => toks(p).reduce((o, k) => (o == null || BAD_KEY.has(k) || !Object.hasOwn(Object(o), k) ? undefined : o[k]), obj);
// false when the path cannot be set: a forbidden key, or it runs through a value another path already set ("a" and "a.b")
const setPath = (obj, p, v) => {
  const t = toks(p); if (!t.length || t.some((k) => BAD_KEY.has(k))) return false; let o = obj;
  for (let i = 0; i < t.length - 1; i++) { const k = t[i]; if (!Object.hasOwn(o, k)) o[k] = /^\d+$/.test(t[i + 1]) ? [] : {}; o = o[k]; if (o === null || typeof o !== 'object' || o.$leaf) return false; }
  const k = t[t.length - 1]; if (Object.hasOwn(o, k)) return false; o[k] = v; return true;
};

// ---- the node's outputs and what each is wired to (a sub-node's input, or a tool option: fieldtargets.js)
// output.valueMode: 'upload' (default: base64 file) | 'pick' (choose an existing file, a Literal) — only for file sub-nodes
// A Web Interface node is a webhook whose fields are its inputs: the JSON path of an input is its id (a file's type travels as "<id>__type").
const listOf = (node) => (node.type === 'webapp'
  ? (Array.isArray(node.data?.inputs) ? node.data.inputs : []).filter((i) => i?.id).map((i) => ({ ...i, path: i.id, valueMode: i.fileMode === 'pick' ? 'pick' : 'upload', typeMode: 'path', typePath: `${i.id}__type` }))
  : node.data?.outputs || []);
export function outputsOf(project, node) {
  return listOf(node).map((o) => {
    const t = targetOf(project, node.id, `out:${o.id}`);
    return { ...o, t, target: t ? t.node : null, fmt: t?.kind === 'input' ? t.fmt : null, opt: t?.kind === 'option' ? t.opt : null };
  });
}
const modeOf = (o) => (o.fmt?.kind === 'file' && o.valueMode === 'pick' && o.fmt.pick ? 'pick' : 'upload');
const isUpload = (o, spec) => spec?.kind === 'file';
// options and picked files: optional unless marked required (not sent = the node keeps its value); text / uploads: required unless unticked (as before)
const isRequired = (o) => (o.opt || modeOf(o) === 'pick' ? o.required === true : o.required !== false);
export async function buildDoc(project, node, url, token) {
  const outs = outputsOf(project, node); const props = {}; const required = []; const example = {}; const listed = [];
  for (const o of outs) {
    const wired = !!o.t; const spec = wired ? await specOf(project.id, o.t, modeOf(o)) : null; const up = isUpload(o, spec);
    const types = up ? o.fmt.types : null; const typeAt = up && o.typeMode !== 'fixed' ? (o.typePath || '').trim() : '';
    const req = isRequired(o);
    let clash = false;
    if (wired && o.path) {
      const about = String(o.description || '').trim(); const auto = spec.about + (spec.note ? ` (${spec.note})` : '');
      clash = !setPath(props, o.path, { $leaf: { ...spec.schema, title: o.name || o.id, description: about ? `${about} (${auto})` : auto } });
      if (!clash) setPath(example, o.path, exampleOf(o, spec));
      if (typeAt && !clash) { setPath(props, typeAt, { $leaf: { type: 'string', enum: types, title: `${o.name || o.id} type`, description: `File type of "${o.path}". One of: ${types.join(', ')}.` } }); setPath(example, typeAt, types[0]); }
      if (req && !clash) required.push(o.path);
    }
    listed.push({ id: o.id, name: o.name, description: String(o.description || '').trim(), path: o.path, typePath: typeAt || null, fixedType: types && o.typeMode === 'fixed' ? normalizeType(o.fixedType) || null : null, wired,
      target: o.t ? { id: o.t.node.id, type: o.t.node.type, label: o.t.label, option: o.opt?.key || null } : null, valueKind: spec?.valueKind || null, canPick: !!o.fmt?.pick && o.fmt.kind === 'file', mode: modeOf(o), list: !!spec?.list,
      allowedValues: spec && spec.kind !== 'file' ? spec.allowed || null : null, note: spec?.note || null, schemaType: spec ? (spec.schema.type || 'string | string[]') : null,
      typeSource: !types ? null : o.typeMode === 'fixed' ? `fixed: ${o.fixedType || '(not set)'}` : `request key "${o.typePath || '(not set)'}"`, allowedTypes: types, required: req,
      problem: !o.path ? 'no JSON path set' : clash ? `the JSON path "${o.path}" overlaps another output's path (or uses a reserved name)` : !wired ? 'not connected to a sub-node or a tool option' : (types && o.typeMode !== 'fixed' && !typeAt) ? 'no "type" key set' : (types && o.typeMode === 'fixed' && !types.includes(normalizeType(o.fixedType))) ? `fixed type must be one of ${types.join(', ')}` : null });
  }
  const toTree = (t) => (t.$leaf ? t.$leaf : { type: 'object', properties: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, toTree(v)])) });
  const schema = { $schema: 'https://json-schema.org/draft/2020-12/schema', title: node.data?.title || 'Incoming Webhook', ...toTree(props), required };
  const body = JSON.stringify(example);
  const title = node.data?.title || 'Incoming Webhook'; const { $schema, ...bodySchema } = schema; let pathname = url; try { pathname = new URL(url).pathname; } catch { /* keep as is */ }
  const err = (d) => ({ description: d, content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean', const: false }, error: { type: 'string' } } } } } });
  const openapi = { openapi: '3.1.0', info: { title, version: '1.0.0', description: String(node.data?.description || '').trim() || `Send JSON to this SceneClaw project. Each field is delivered into the sub-node or tool option it is wired to; a field that is not sent leaves that node unchanged.` },
    servers: [{ url: url.slice(0, url.length - pathname.length) || url }],
    paths: { [pathname]: { post: { summary: `Send data to ${title}`, operationId: 'receive', security: [{ bearerAuth: [] }],
      requestBody: { required: true, content: { 'application/json': { schema: bodySchema, example } } },
      responses: { 200: { description: 'Accepted: every field was delivered', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean', const: true }, delivered: { type: 'array', items: { type: 'object', properties: { output: { type: 'string' }, node: { type: 'string' } } } } } } } } },
        400: err('The body is not valid JSON'), 401: err('Missing or wrong token'), 422: err('A field is missing, or a file type / value is not accepted') } } } },
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'The token of this node (Endpoint tab)' } } } };
  return { url, token, outputs: listed, schema, example, openapi, curl: `curl -X POST '${url}' \\\n  -H 'Authorization: Bearer ${token}' \\\n  -H 'Content-Type: application/json' \\\n  -d '${body.replace(/'/g, "'\\''")}'` };
}
function exampleOf(o, spec) {
  if (spec.kind === 'text') return `Your ${o.fmt.label.toLowerCase()} text`;
  if (spec.kind === 'file') return '<base64 data>';
  if (spec.kind === 'pick') return spec.allowed[0] || '<file name>';
  const k = spec.valueKind; return k === 'boolean' ? true : k === 'number' ? (spec.schema.minimum ?? 5) : k === 'enum' ? (spec.allowed?.[0] ?? 'value') : `Your ${o.opt.label.toLowerCase()}`;
}

// ---- receiving
const logs = new Map();
const addLog = (key, e) => { const l = logs.get(key) || []; l.unshift({ ts: Date.now(), ...e }); logs.set(key, l.slice(0, 30)); };
export const logOf = (pid, nodeId) => logs.get(`${pid}/${nodeId}`) || [];
async function validate(project, node, body) {
  const ops = []; const errors = [];
  for (const o of outputsOf(project, node)) {
    const where = `output "${o.name || o.id}"`;
    if (!o.t) continue; // not connected: ignored
    if (!o.path) { errors.push(`${where}: no JSON path is set in the node`); continue; }
    const v = getPath(body, o.path); const req = isRequired(o);
    if (v === undefined || v === null) { if (req) errors.push(`${where}: "${o.path}" is missing`); continue; } // not sent: the node keeps its value
    const spec = await specOf(project.id, o.t, modeOf(o));
    if (spec.kind !== 'file') { const r = checkValue(spec, v, o.path); if (r.error) errors.push(`${where}: ${r.error}`); else ops.push({ o, spec, value: r.value }); continue; }
    const rawType = o.typeMode === 'fixed' ? o.fixedType : String(o.typePath || '').trim() ? getPath(body, o.typePath) : undefined; const type = typeof rawType === 'string' ? normalizeType(rawType) : '';
    if (!type) { errors.push(`${where}: the file type is missing${o.typeMode === 'fixed' ? ' (set it in the node)' : ` ("${o.typePath || 'type key not set'}")`}; one of ${o.fmt.types.join(', ')}`); continue; }
    if (!o.fmt.types.includes(type)) { errors.push(`${where}: type ${JSON.stringify(rawType)} is not accepted here; use one of ${o.fmt.types.join(', ')}`); continue; }
    if (typeof v !== 'string') { errors.push(`${where}: "${o.path}" must be the file as a base64 string`); continue; }
    const buf = Buffer.from(v.replace(/^data:[^,]*;base64,/, ''), 'base64');
    if (!buf.length) errors.push(`${where}: "${o.path}" is empty or not valid base64`); else if (buf.length > MAX_BYTES) errors.push(`${where}: file is larger than ${MAX_BYTES / 1048576} MB`); else ops.push({ o, spec, type, buf });
  }
  return { ops, errors };
}
export async function receive(pid, nodeId, body) {
  const key = `${pid}/${nodeId}`; let project, node;
  try { project = getProject(pid); } catch { return { status: 404, body: { ok: false, error: 'project not found' } }; }
  node = project.nodes.find((n) => n.id === nodeId && (n.type === 'inwebhook' || n.type === 'webapp'));
  if (!node) return { status: 404, body: { ok: false, error: 'webhook node not found' } };
  if (body === null || typeof body !== 'object' || Array.isArray(body)) { addLog(key, { ok: false, status: 400, summary: 'body is not a JSON object' }); return { status: 400, body: { ok: false, error: 'the body must be a JSON object' } }; }
  const { ops, errors } = await validate(project, node, body);
  if (errors.length) { addLog(key, { ok: false, status: 422, summary: errors[0], errors }); return { status: 422, body: { ok: false, errors } }; }
  for (const op of ops) { // write files first, then change the project in one step
    const f = op.o.fmt;
    if (op.spec.kind === 'file') { const name = `${slug(op.o.name || 'webhook')}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}.${op.type}`; ensureDir(path.join(projectDir(pid), f.dir)); fs.writeFileSync(safeJoin(projectDir(pid), f.dir, name), op.buf); op.value = name; }
  }
  mutate(pid, (p, touch) => {
    for (const op of ops) {
      const t = p.nodes.find((n) => n.id === op.o.t.node.id); if (!t) continue;
      applyValue(t, op.spec, op.o.opt || op.o.fmt, op.value, op.o.listMode); touch(t.id);
    }
  });
  const title = node.data?.title || (node.type === 'webapp' ? 'Web Interface' : 'Incoming Webhook');
  note(pid, `${title} received a request`, `${ops.length} output${ops.length === 1 ? '' : 's'} delivered.`);
  addLog(key, { ok: true, status: 200, summary: `${ops.length} output${ops.length === 1 ? '' : 's'} delivered`, delivered: ops.map((o) => o.o.name || o.o.id) });
  fire(pid, nodeId, 'receive', [nodeId]);
  return { status: 200, body: { ok: true, delivered: ops.map((o) => ({ output: o.o.name || o.o.id, node: o.o.t.node.id, ...(o.o.opt ? { option: o.o.opt.key } : {}) })) } };
}

// ---- the listener (separate from the editor's localhost-only API)
const sameToken = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };
let server;
export function startListener() {
  const c = webhookConfig(); const app = express();
  const auth = (q, res, next) => {
    const t = (q.headers.authorization || '').replace(/^Bearer\s+/i, '') || q.headers['x-webhook-token'] || q.query.reverse_proxy || q.query.token; // ?reverse_proxy= (the old ?token= still works)
    const want = existingToken(q.params.project, q.params.node); // never created here: unknown ids cannot grow the token file
    if (!want || !sameToken(t, want)) return res.status(401).json({ ok: false, error: 'missing or wrong token (Authorization: Bearer <token>)' });
    next();
  };
  // ---- MCP Server nodes (Streamable HTTP; every reply is plain JSON)
  // local file paths in file parameters: only for clients on this machine. A loopback socket is not enough on its own: a tunnel or reverse
  // proxy on this machine also connects from 127.0.0.1, so a forwarded request (proxy headers, or a Host that is not a loopback name) is remote.
  const FWD = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip', 'via'];
  const isLoopback = (q) => /^(::1|127\.|::ffff:127\.)/.test(q.socket.remoteAddress || '') && !FWD.some((h) => q.headers[h])
    && /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(:\d+)?$/i.test(String(q.headers.host || ''));
  // one-time upload URLs handed out by the built-in get_upload_url tool (mcpfiles.js): raw body, the id is the credential
  app.put('/mcp-upload/:id', async (q, res) => { try { const r = await receiveUpload(q.params.id, q); res.status(r.status).json(r.body); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
  app.post('/mcp-upload/:id', async (q, res) => { try { const r = await receiveUpload(q.params.id, q); res.status(r.status).json(r.body); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
  const serverOn = (pid, id) => { try { const n = getProject(pid).nodes.find((x) => x.id === id && x.type === 'mcpserver'); return n ? n.data?.enabled !== false : null; } catch { return null; } };
  app.post('/mcp/:project/:node', auth, express.json({ limit: '8mb' }), async (q, res) => {
    const on = serverOn(q.params.project, q.params.node);
    if (on === null) return res.status(404).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'MCP Server node not found' } });
    if (!on) return res.status(503).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'This MCP server is switched off in the node' } });
    const batch = Array.isArray(q.body); const msgs = batch ? q.body : [q.body]; const out = [];
    for (const m of msgs) { try { const r = await handleMessage(q.params.project, q.params.node, m, { local: isLoopback(q) }); if (r) out.push(r); } catch (e) { out.push({ jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32603, message: e.message } }); } }
    if (msgs.some((m) => m?.method === 'initialize')) res.setHeader('Mcp-Session-Id', crypto.randomBytes(12).toString('hex'));
    if (!out.length) return res.status(202).end(); // only notifications
    res.json(batch ? out : out[0]);
  });
  app.all('/mcp/:project/:node', (_q, res) => res.status(405).set('Allow', 'POST').json({ ok: false, error: 'This MCP endpoint takes POST requests (Streamable HTTP, no server-initiated stream).' }));
  // the latest render, for $$video_url$$ / MCP "link" results: opened by an enabled MCP Server node's download-only link key (hookcfg.js
  // videoLinkKey: what the link carries, so a shared link cannot call tools) or by that node's own token in an Authorization header
  app.get('/mcp-files/:project/video', (q, res) => {
    let p; try { p = getProject(q.params.project); } catch { return res.status(404).json({ ok: false, error: 'not found' }); }
    const bearer = (q.headers.authorization || '').replace(/^Bearer\s+/i, ''); const key = String(q.query.reverse_proxy || q.query.token || '');
    const opens = (n) => { const nt = existingToken(p.id, n.id); return !!nt && ((bearer && sameToken(bearer, nt)) || (key && sameToken(key, videoLinkKey(nt)))); };
    if (!p.nodes.some((n) => n.type === 'mcpserver' && n.data?.enabled !== false && opens(n))) return res.status(401).json({ ok: false, error: 'missing or wrong token' });
    const v = latestVideo(p.id); if (!v) return res.status(404).json({ ok: false, error: 'no rendered video yet' });
    res.download(v.file, v.name);
  });
  const docOf = async (q) => { const p = getProject(q.params.project); const n = p.nodes.find((x) => x.id === q.params.node && x.type === 'inwebhook'); return n ? buildDoc(p, n, `${baseUrl()}/hooks/${q.params.project}/${q.params.node}`, '<token>') : null; };
  app.get('/hooks/:project/:node/openapi.json', auth, async (q, res) => { try { const d = await docOf(q); if (!d) return res.status(404).json({ ok: false, error: 'not found' }); res.json(d.openapi); } catch { res.status(404).json({ ok: false, error: 'not found' }); } });
  app.get('/hooks/:project/:node/schema', auth, async (q, res) => { try { const d = await docOf(q); if (!d) return res.status(404).json({ ok: false, error: 'not found' }); res.json(d.schema); } catch { res.status(404).json({ ok: false, error: 'not found' }); } });
  app.post('/hooks/:project/:node', auth, express.json({ limit: Math.ceil(MAX_BYTES * 4 / 3) + 1048576 }), async (q, res) => { try { const r = await receive(q.params.project, q.params.node, q.body); res.status(r.status).json(r.body); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
  // Web Interface nodes: the page and its API (webapp.js). Behind the same token check; the page is reached through the frontend port's proxy too.
  mountWebapp(app, { auth, receive, json: express.json({ limit: Math.ceil(MAX_BYTES * 4 / 3) + 1048576 }) });
  app.use((err, q, res, _n) => (q.path.startsWith('/mcp/') ? res.status(err.status || 400).json({ jsonrpc: '2.0', id: null, error: { code: err.type === 'entity.parse.failed' ? -32700 : -32600, message: err.type === 'entity.parse.failed' ? 'Parse error: the body is not valid JSON' : err.message } }) : res.status(err.status || 400).json({ ok: false, error: err.type === 'entity.parse.failed' ? 'the body is not valid JSON' : err.message })));
  const s = http.createServer(app); server = s;
  // resolves with null once listening, or with the error message (port in use, bad host…)
  return new Promise((resolve) => {
    s.on('error', (e) => { logEvent('error', 'webhook-in', `listener ${c.host}:${c.port}: ${e.message}`); if (server === s) server = null; resolve(e.code === 'EADDRINUSE' ? `port ${c.port} is already in use` : e.message); });
    s.listen(c.port, c.host, () => { console.log(`Incoming webhooks http://${c.host}:${c.port}/hooks/<project>/<node>`); resolve(null); });
  });
}
export function restartListener() { const s = server; server = null; return new Promise((resolve) => { const go = () => startListener().then(resolve); if (s) { s.close(go); s.closeAllConnections?.(); } else go(); }); }
