// MCP Server node: the project itself becomes an MCP server (Streamable HTTP, JSON responses) served by the webhook listener at
//   POST <base>/mcp/<project>/<server node>      Authorization: Bearer <token>
// Its tools are the "MCP Tool" sub-nodes attached to the server node. A tool call
//   1. validates the arguments against the parameters defined on the node,
//   2. delivers each parameter into what its port is wired to: a text sub-node (replacing its text), a file sub-node (an EXISTING file picked
//      from a Literal list, or a NEW file sent by reference: mcpfiles.js) or a ToolBox option (enum Literal / boolean / text / number). The
//      parameter's type and enum come from the wired target (fieldtargets.js), so the inputSchema always lists what exists now. Not sent = no change.
//   3. fires the tool's "On Finish" trigger, which starts the wired tools / Start triggers. A refused call only answers the caller with the
//      error (isError): there is no "On Fail" port, the caller is the one who must react.
//   4. answers with the tool's result template ($$placeholders$$ incl. $$runtime_status$$, $$video_url$$ and $$arg_<param>$$).
import fs from 'node:fs';
import { getProject } from './storage.js';
import { targetsOf, specOf, checkValue, applyValue } from './fieldtargets.js';
import { mutate, fire, note } from './engine.js';
import { projectVars, expand, latestVideo } from './placeholders.js';
import { slug } from './fsx.js';
import { UPLOAD_TOOL, uploadToolDef, newUpload, materialize, fileAbout } from './mcpfiles.js';

export const PARAM_TYPES = ['string', 'number', 'integer', 'boolean'];
export const RETURN_VIDEO = ['none', 'link', 'embed'];
const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/; const PARAM_RE = /^[a-z][a-z0-9_]*$/;
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const EMBED_MAX = 30 * 1024 * 1024;

// ---- the tools of a server: MCP Tool nodes attached to it (attach edge: no source handle, target handle "attach")
export function toolNodes(project, server) {
  const ids = new Set(project.edges.filter((e) => e.target === server.id && !e.sourceHandle).map((e) => e.source));
  return project.nodes.filter((n) => n.type === 'mcptool' && ids.has(n.id)).sort((a, b) => a.position.y - b.position.y);
}
export const paramsOf = (tool) => (Array.isArray(tool.data?.params) ? tool.data.params : []).filter((p) => p && PARAM_RE.test(String(p.name || '')));
const choices = (p) => String(p.choices || '').split(',').map((s) => s.trim()).filter(Boolean);
// A parameter wired to a file sub-node: 'pick' = an existing file from a Literal list, 'new' = a new file sent by reference (mcpfiles.js).
// Nodes whose files cannot be picked (e.g. the Presentation Parser's .pptx) always take a new file.
export const fileModeOf = (p, fmt) => (p.fileMode === 'new' || !fmt.pick ? 'new' : 'pick');
const newFileSpec = (fmt) => { const one = { type: 'string' }; return { kind: 'newfile', valueKind: 'file', list: !!fmt.list, types: fmt.types, schema: fmt.list ? { anyOf: [one, { type: 'array', items: one, minItems: 1 }] } : one, allowed: null, about: fileAbout(fmt) }; };
// The parameter's "derived" spec: when it is wired to a tool option or a file sub-node, its type / enum come from there (not from the panel).
async function derivedSpecs(project, tool) {
  const out = {};
  for (const p of paramsOf(tool)) {
    const t = targetsOf(project, tool.id, `out:${p.id}`).find((x) => x.kind === 'option' || x.fmt.kind === 'file'); if (!t) continue;
    out[p.name] = { target: t, spec: t.kind === 'input' && fileModeOf(p, t.fmt) === 'new' ? newFileSpec(t.fmt) : await specOf(project.id, t, 'pick') };
  }
  return out;
}
export function inputSchema(tool, derived = {}) {
  const properties = {}; const required = [];
  for (const p of paramsOf(tool)) {
    const dv = derived[p.name];
    if (dv) {
      const desc = [String(p.description || '').trim(), `${dv.spec.about}.`, dv.spec.note].filter(Boolean).join(' ');
      const def = p.default !== undefined && p.default !== '' && !checkValue(dv.spec, coerceDefault(dv.spec.schema.type || 'string', p.default), p.name).error ? { default: coerceDefault(dv.spec.schema.type || 'string', p.default) } : {};
      properties[p.name] = { ...dv.spec.schema, description: desc, ...def };
      if (p.required === true && !('default' in def)) required.push(p.name); // wired to an option / file: optional unless marked required (not sent = unchanged)
      continue;
    }
    const t = PARAM_TYPES.includes(p.type) ? p.type : 'string'; const c = t === 'string' ? choices(p) : [];
    properties[p.name] = { type: t, ...(p.description ? { description: String(p.description) } : {}), ...(c.length ? { enum: c } : {}), ...(p.default !== undefined && p.default !== '' ? { default: coerceDefault(t, p.default) } : {}) };
    if (p.required !== false && (p.default === undefined || p.default === '')) required.push(p.name);
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false };
}
const coerceDefault = (t, v) => (t === 'number' || t === 'integer' ? Number(v) : t === 'boolean' ? String(v) === 'true' : String(v));
export async function buildTools(project, server) {
  const tools = []; const problems = []; const seen = new Set();
  for (const n of toolNodes(project, server)) {
    const name = String(n.data?.name || '').trim();
    if (!NAME_RE.test(name)) { problems.push(`An MCP Tool has no valid name (“${name}”): use letters, digits, _ and -, up to 64 characters.`); continue; }
    if (name === UPLOAD_TOOL) { problems.push(`“${UPLOAD_TOOL}” is reserved (the built-in tool that gives upload URLs for file parameters): rename that MCP Tool.`); continue; }
    if (seen.has(name)) { problems.push(`Two tools are called “${name}”: only the first is served.`); continue; }
    seen.add(name);
    for (const p of n.data?.params || []) if (p?.name && !PARAM_RE.test(p.name)) problems.push(`${name}: parameter “${p.name}” is ignored (lowercase letters, digits and _, starting with a letter).`);
    const derived = await derivedSpecs(project, n);
    tools.push({ node: n, name, description: String(n.data?.description || '').trim() || `Tool “${name}” of ${server.data?.title || 'this project'}`, inputSchema: inputSchema(n, derived), derived });
  }
  const types = [...new Set(tools.flatMap((t) => Object.values(t.derived).filter((d) => d.spec.kind === 'newfile').flatMap((d) => d.spec.types)))];
  return { tools, problems, upload: types.length ? uploadToolDef(types) : null }; // the built-in upload tool exists only while some parameter takes a new file
}
export const listResult = async (project, server) => { const b = await buildTools(project, server); return { tools: [...b.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })), ...(b.upload ? [b.upload] : [])] }; };

// ---- arguments
export function validateArgs(tool, args, derived = {}) {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {}; const errors = []; const values = {}; const stored = {}; const defs = paramsOf(tool);
  for (const k of Object.keys(a)) if (!defs.some((p) => p.name === k)) errors.push(`unknown parameter “${k}”`);
  for (const p of defs) {
    const dv = derived[p.name];
    if (dv) { // wired to an option / file: checked against the live Literal list; not sent = nothing changes
      let v = a[p.name];
      if (v === undefined || v === null || v === '') { if (p.default !== undefined && p.default !== '') v = coerceDefault(dv.spec.schema.type || 'string', p.default); else { if (p.required === true) errors.push(`missing required parameter “${p.name}”`); continue; } }
      const r = checkValue(dv.spec, v, p.name); if (r.error) errors.push(r.error); else { values[p.name] = v; stored[p.name] = r.value; }
      continue;
    }
    const t = PARAM_TYPES.includes(p.type) ? p.type : 'string'; let v = a[p.name];
    if (v === undefined || v === null || v === '') {
      if (p.default !== undefined && p.default !== '') v = coerceDefault(t, p.default);
      else { if (p.required !== false) errors.push(`missing required parameter “${p.name}”`); continue; }
    }
    if (t === 'string' && typeof v !== 'string') errors.push(`“${p.name}” must be a string`);
    else if (t === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) errors.push(`“${p.name}” must be a number`);
    else if (t === 'integer' && !Number.isInteger(v)) errors.push(`“${p.name}” must be an integer`);
    else if (t === 'boolean' && typeof v !== 'boolean') errors.push(`“${p.name}” must be true or false`);
    else if (t === 'string' && choices(p).length && !choices(p).includes(v)) errors.push(`“${p.name}” must be one of: ${choices(p).join(', ')}`);
    else values[p.name] = v;
  }
  return { values, stored, errors };
}

// ---- recent calls, per server (memory only)
const logs = new Map();
const addLog = (pid, id, e) => { const k = `${pid}/${id}`; const l = logs.get(k) || []; l.unshift({ ts: Date.now(), ...e }); logs.set(k, l.slice(0, 40)); };
export const callLog = (pid, id) => logs.get(`${pid}/${id}`) || [];

const textResult = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });

// Deliver parameter values into what their ports are wired to: text sub-nodes, file sub-nodes (picked files) and tool options.
function deliver(pid, tool, values, stored, derived) {
  const hit = [];
  mutate(pid, (p, touch) => {
    for (const prm of paramsOf(tool)) {
      if (!(prm.name in values)) continue; const dv = derived[prm.name];
      for (const t of targetsOf(p, tool.id, `out:${prm.id}`)) {
        const node = t.node; // from the draft: safe to change
        if (t.kind === 'input' && t.fmt.kind === 'text') { const v = values[prm.name]; applyValue(node, { kind: 'text' }, t.fmt, Array.isArray(v) ? v.join(', ') : String(v)); }
        else if (dv && t.kind === dv.target.kind && (t.kind === 'option' ? t.opt.key === dv.target.opt.key && node.type === dv.target.node.type : t.fmt === dv.target.fmt)) applyValue(node, dv.spec, t.kind === 'option' ? t.opt : t.fmt, stored[prm.name], tool.data?.listMode?.[prm.id] || 'replace');
        else continue; // a second target of another kind: its values were not checked against it
        touch(node.id); hit.push(node.id);
      }
    }
  });
  return hit;
}

// Run one tool call. `from`: 'mcp' (a client) or 'editor' (the panel's "Try it"). Returns an MCP tool result.
export async function callTool(pid, serverId, name, args, { from = 'mcp', local = false } = {}) {
  const t0 = Date.now(); let project; try { project = getProject(pid); } catch { return textResult('Project not found.', true); }
  const server = project.nodes.find((n) => n.id === serverId && n.type === 'mcpserver'); if (!server) return textResult('MCP Server node not found.', true);
  const built = await buildTools(project, server);
  if (name === UPLOAD_TOOL && built.upload) { // built-in: a one-time upload URL (no node, no triggers)
    const fn = args?.file_name; if (typeof fn !== 'string' || !fn.trim()) return textResult('“file_name” is required (e.g. logo.png).', true);
    const u = newUpload(pid, serverId, fn); addLog(pid, serverId, { tool: name, ok: true, from, args, result: u.ref, ms: Date.now() - t0 });
    return { content: [{ type: 'text', text: JSON.stringify(u, null, 2) }], structuredContent: u, isError: false };
  }
  const def = built.tools.find((x) => x.name === name);
  if (!def) return Object.assign(textResult(`Unknown tool “${name}”.`, true), { unknown: true });
  const tool = def.node; const lin = [`mcp:${tool.id}`]; const title = server.data?.title || 'MCP Server';
  const fail = (msg) => { addLog(pid, serverId, { tool: name, ok: false, from, args, error: msg, ms: Date.now() - t0 }); return textResult(msg, true); }; // the caller gets the error; nothing fires here
  const { values, stored, errors } = validateArgs(tool, args, def.derived);
  if (errors.length) return fail(`Invalid arguments: ${errors.join('; ')}.`);
  const rv = RETURN_VIDEO.includes(tool.data?.returnVideo) ? tool.data.returnVideo : 'none'; const video = latestVideo(pid);
  if (rv !== 'none' && !video) return fail('No rendered video exists yet. Render the project first.');
  for (const [k, dv] of Object.entries(def.derived)) { // new files: fetch each reference and save it into the sub-node's folder
    if (dv.spec.kind !== 'newfile' || !(k in stored)) continue;
    try { const got = []; for (const r of stored[k]) got.push(await materialize(r, dv.target.fmt, { pid, server: serverId, local: local || from === 'editor' }, k)); stored[k] = got.map((g) => g.ref); values[k] = got.map((g) => g.name); }
    catch (e) { return fail(e.message); }
  }
  const hit = deliver(pid, tool, values, stored, def.derived);
  note(pid, `MCP tool “${name}” called`, `${from === 'editor' ? 'Tried from the editor' : `Called through ${title}`}${hit.length ? `; ${hit.length} node${hit.length > 1 ? 's' : ''} updated` : ''}.`);
  await fire(pid, tool.id, 'finish', lin); // starts whatever is wired to On Finish; resolves once those runs exist, so the status below is current
  // the answer: the result template with project-wide placeholders and this call's arguments ($$arg_<name>$$)
  const pv = projectVars(pid, { event: 'mcp', source: name }); const vars = { ...pv.vars, tool: name, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [`arg_${k}`, Array.isArray(v) ? v.join(', ') : String(v)])) };
  let text; try { text = (await expand(tool.data?.result || 'OK', { vars, video: pv.video }, 'plain')).trim() || 'OK'; } catch (e) { return fail(`The result template failed: ${e.message}`); }
  const content = [{ type: 'text', text }];
  if (rv === 'link' && pv.video) { const u = vars.video_url; content.push(u ? { type: 'resource_link', uri: u, name: pv.video.name, mimeType: pv.video.mime, description: `Latest render (${pv.video.size} bytes)` } : { type: 'text', text: '(No download link: add an MCP Server node to this project.)' }); }
  if (rv === 'embed' && pv.video) {
    if (pv.video.size > EMBED_MAX) content.push({ type: 'text', text: `(The video is ${(pv.video.size / 1048576).toFixed(0)} MB, too large to embed; use the link mode.)` });
    else content.push({ type: 'resource', resource: { uri: `sceneclaw://${pid}/${pv.video.name}`, mimeType: pv.video.mime, blob: (await fs.promises.readFile(pv.video.file)).toString('base64') } });
  }
  addLog(pid, serverId, { tool: name, ok: true, from, args, result: text.slice(0, 300), ms: Date.now() - t0 });
  return { content, isError: false };
}

// ---- JSON-RPC
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
// Returns the response object, or null for a notification.
export async function handleMessage(pid, serverId, msg, ctx = {}) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcErr(msg?.id ?? null, -32600, 'Invalid Request');
  const { id, method, params } = msg; if (id === undefined) return null; // notification (notifications/initialized, …)
  let project, server; try { project = getProject(pid); server = project.nodes.find((n) => n.id === serverId && n.type === 'mcpserver'); } catch { /* handled below */ }
  if (!server) return rpcErr(id, -32000, 'MCP Server node not found');
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  switch (method) {
    case 'initialize': {
      const want = params?.protocolVersion; const name = server.data?.title || 'SceneClaw project';
      return ok({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: slug(name) || 'sceneclaw-project', title: name, version: '1.0.0' }, ...(server.data?.instructions?.trim() ? { instructions: server.data.instructions.trim() } : {}) });
    }
    case 'ping': return ok({});
    case 'tools/list': return ok(await listResult(project, server));
    case 'tools/call': {
      if (typeof params?.name !== 'string') return rpcErr(id, -32602, 'tools/call needs a tool name');
      const r = await callTool(pid, serverId, params.name, params.arguments, { from: 'mcp', local: !!ctx.local });
      if (r.unknown) return rpcErr(id, -32602, r.content[0].text);
      return ok({ content: r.content, ...(r.structuredContent ? { structuredContent: r.structuredContent } : {}), isError: r.isError });
    }
    default: return rpcErr(id, -32601, `Method not found: ${method}`);
  }
}

// ---- panel document (built from the editor's live nodes, like the webhook doc)
export async function buildDoc(project, server, url, token) {
  const { tools, problems, upload } = await buildTools(project, server); const name = slug(server.data?.title || 'sceneclaw') || 'sceneclaw';
  return {
    url, token, enabled: server.data?.enabled !== false, name, problems,
    tools: tools.map((t) => ({ id: t.node.id, name: t.name, description: t.description, inputSchema: t.inputSchema, wiredTo: Object.fromEntries(Object.entries(t.derived).map(([k, d]) => [k, { label: d.target.label, kind: d.spec.kind, valueKind: d.spec.valueKind, allowed: d.spec.allowed || null, list: !!d.spec.list, note: d.spec.note || null, types: d.spec.types || null, canPick: d.target.kind === 'input' && !!d.target.fmt.pick }])) })),
    upload,
    claudeCode: `claude mcp add --transport http ${name} ${url} --header "Authorization: Bearer ${token}"`,
    json: { mcpServers: { [name]: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } },
  };
}
