// Web Interface node (type 'webapp'): a small web page (one fixed, universal dashboard template: no model is involved) that gives the project inputs from any device. It is ONLY a front end:
// every action is a request to this server, served by the webhook listener (and, through the frontend port, by the reverse proxy):
//   GET  /webapp/<project>/<node>/?reverse_proxy=<token>      the page (always lib/webapp-template.html; it renders everything from api/config)
//   GET  /webapp/<project>/<node>/api/config          what to show: the inputs, typed by what each one is wired to
//   POST /webapp/<project>/<node>/api/submit          { values: { <input id>: value } } -> delivered into the wired sub-nodes / options (the page sends the filled-in inputs when one of its buttons is pressed)
//   POST /webapp/<project>/<node>/api/press/<input>   a button input: fires the trigger(s) it is wired to (Start → Preview / Render, a tool's Trigger…)
//   GET  /webapp/<project>/<node>/api/status          what the project is doing now + the latest video
//   GET  /webapp/<project>/<node>/api/video           the latest rendered video (add ?download=1 to download)
//   GET  /webapp/<project>/<node>/player/             the LIVE preview of the whole project (the editor's own player; nothing is rendered), with api/bundle + media/ behind it
//   POST /webapp/<project>/<node>/api/improve        Home page "Suggest Changes" / "Auto Fix" on the whole video (the Video section's whole-video change / frame fix), then optionally a render
// Every request carries the node's token: "Authorization: Bearer <token>" or "?reverse_proxy=<token>" (the page's link has it; the old "?token=" still works).
//
// An input is ONE output port of the node (out:<id>); what it is wired to decides what it is on the page:
//   a trigger (Start's Preview / Render, a tool's Trigger)         -> a BUTTON (pressing it sends the trigger)
//   a text sub-node (Prompt, Context…)                              -> a text area
//   a tool option (choice / true-false / text / number)             -> the matching control, with the live list of choices
//   a file sub-node (Media, Assets…)                                -> a file upload, or (file mode "pick") a choice among the existing files
// Values are validated and delivered by the Incoming Webhook code (webhookin.js receive()): an input is a webhook field whose JSON path is its id.
import fs from 'node:fs';
import path from 'node:path';
import { getProject } from './storage.js';
import { targetsOf, specOf } from './fieldtargets.js';
import { fire, note } from './engine.js';
import { listAgents } from './agents.js';
import { EFFORTS } from './claude.js';
import { listRuns } from './runs.js';
import { nodeTitle } from './graph.js';
import { orderNodes } from './compose.js';
import { agentFitsNode } from './engines.js';
import { latestVideo } from './placeholders.js';
import { slug } from './fsx.js';
import { mountPlayer } from './player.js';

export const PREFIX = '/webapp';
const bad = (m, status = 400) => Object.assign(new Error(m), { status });

export const TEMPLATE = new URL('./webapp-template.html', import.meta.url);

// A wire from an input to a TRIGGER: Start's Preview / Render, or a tool's Trigger port.
const isTriggerWire = (e) => e.targetHandle === 'trigger' || String(e.targetHandle || '').startsWith('trigger-');
const triggerLabel = (project, e) => {
  const t = project.nodes.find((n) => n.id === e.target); if (!t) return null;
  if (t.type === 'start') return `Start → ${e.targetHandle === 'trigger-render' ? 'Render' : e.targetHandle === 'trigger-bulk' ? 'Bulk Preview' : 'Preview'}`;
  return `${nodeTitle(t)} → ${e.targetHandle === 'trigger-render' ? 'Render' : 'Trigger'}`;
};

// The inputs as the page sees them. kind: button | text | textarea | choice | boolean | number | file | none (not wired: hidden on the page)
export async function inputsOf(project, node) {
  const out = [];
  for (const i of Array.isArray(node.data?.inputs) ? node.data.inputs : []) {
    if (!i || !i.id) continue;
    const handle = `out:${i.id}`; const wires = project.edges.filter((e) => e.source === node.id && e.sourceHandle === handle);
    const base = { id: i.id, name: String(i.name || '').trim() || 'Input', description: String(i.description || '').trim() };
    const triggers = wires.filter(isTriggerWire);
    if (triggers.length) { out.push({ ...base, kind: 'button', what: triggers.map((e) => triggerLabel(project, e)).filter(Boolean), required: false }); continue; }
    const t = targetsOf(project, node.id, handle)[0];
    if (!t) { out.push({ ...base, kind: 'none', problem: 'Not connected: wire this input to a trigger (a button), a text sub-node, a tool option or a file sub-node.' }); continue; }
    const fileMode = t.kind === 'input' && t.fmt.kind === 'file' && i.fileMode === 'pick' && t.fmt.pick ? 'pick' : 'upload';
    const spec = await specOf(project.id, t, fileMode);
    const required = t.kind === 'option' || fileMode === 'pick' ? i.required === true : i.required !== false;
    const canPick = t.kind === 'input' && t.fmt.kind === 'file' && !!t.fmt.pick; // a file sub-node can also be given an EXISTING file (a choice) instead of an upload
    const semantic = t.kind === 'option' && t.node.type === 'start' && t.opt.key === 'ratio' ? 'ratio' : undefined; // the page draws the video-ratio choice as shape cards
    const item = { ...base, required, target: t.label, ...(semantic ? { semantic } : {}), ...(canPick ? { canPick: true, fileMode } : {}), ...(i.default !== undefined && i.default !== '' ? { default: i.default } : {}), ...(spec.note ? { note: spec.note } : {}) };
    if (spec.kind === 'text') out.push({ ...item, kind: 'textarea' });
    else if (spec.kind === 'option') {
      if (spec.valueKind === 'boolean') out.push({ ...item, kind: 'boolean' });
      else if (spec.valueKind === 'number') out.push({ ...item, kind: 'number', ...(spec.schema.minimum != null ? { min: spec.schema.minimum } : {}), ...(spec.schema.maximum != null ? { max: spec.schema.maximum } : {}) });
      else if (spec.valueKind === 'enum' && spec.allowed?.length) out.push({ ...item, kind: 'choice', options: spec.allowed });
      else out.push({ ...item, kind: 'text' });
    } else if (spec.kind === 'pick') out.push({ ...item, kind: 'choice', options: spec.allowed, multiple: !!spec.list });
    else out.push({ ...item, kind: 'file', accept: t.fmt.types, multiple: false });
  }
  return out;
}

// What the page renders from (GET api/config) and what the editor panel shows.
export async function configOf(project, node) {
  const inputs = await inputsOf(project, node);
  const shown = inputs.filter((i) => i.kind !== 'none');
  const problems = [];
  for (const i of inputs) { if (i.kind === 'none') problems.push(`“${i.name}”: ${i.problem}`); }
  if (inputs.some((i) => !['button', 'none'].includes(i.kind)) && !inputs.some((i) => i.kind === 'button')) problems.push('The page has fields but no button: fields are sent when a button is pressed. Add an input wired to a trigger (e.g. Start → Preview).');
  const names = new Map(); for (const i of inputs) names.set(i.name.toLowerCase(), (names.get(i.name.toLowerCase()) || 0) + 1);
  for (const [n, c] of names) if (c > 1) problems.push(`Two inputs are called “${n}”: give each one its own name.`);
  return {
    title: String(node.data?.appName || '').trim() || project.name || 'Web Interface', description: String(node.data?.description || '').trim(),
    inputs: shown, problems,
    chapters: (() => { try { return orderNodes(project).filter((n) => n.type === 'video' || n.type === 'scene').map((n) => ({ id: n.id, title: nodeTitle(n) })); } catch { return []; } })(), // the Live Nodes tab: one chapter per video node, in timeline order
    improve: node.data?.improve === false ? null : { agents: listAgents().filter((a) => a.enabled !== false && a.producesScene).map((a) => ({ id: a.id, name: a.name })), models: ['haiku', 'sonnet', 'opus'], efforts: EFFORTS },
  };
}

// ---- recent button presses, per node (memory only; submissions are logged by the webhook code)
const logs = new Map();
const addLog = (pid, id, e) => { const k = `${pid}/${id}`; const l = logs.get(k) || []; l.unshift({ ts: Date.now(), ...e }); logs.set(k, l.slice(0, 30)); };
export const pressLog = (pid, id) => logs.get(`${pid}/${id}`) || [];

const getNode = (pid, nodeId) => {
  const project = getProject(pid); const node = project.nodes.find((n) => n.id === nodeId && n.type === 'webapp');
  if (!node) throw bad('Web Interface node not found.', 404);
  return { project, node };
};

// A button was pressed: fire the triggers its port is wired to.
export async function press(pid, nodeId, inputId) {
  const { project, node } = getNode(pid, nodeId); const cfg = await configOf(project, node);
  const i = cfg.inputs.find((x) => x.id === inputId && x.kind === 'button');
  if (!i) return { status: 404, body: { ok: false, error: 'This button does not exist (any more).' } };
  addLog(pid, nodeId, { ok: true, status: 200, summary: `Button “${i.name}” pressed`, what: i.what });
  note(pid, `${node.data?.title || 'Web Interface'}: “${i.name}”`, `Button pressed from the web page${i.what.length ? ` → ${i.what.join(', ')}` : ''}.`);
  fire(pid, nodeId, `out:${i.id}`, [nodeId]);
  return { status: 200, body: { ok: true, started: i.what } };
}

// The form was sent: { values: { <id>: value } }. Files: { name, data: <base64> }. Required inputs are checked here (with the input's name), the rest
// (types, choices, file types) by the webhook code that delivers the values; its messages get the input's name instead of its id.
export async function submit(pid, nodeId, body, receive) {
  const { project, node } = getNode(pid, nodeId); const cfg = await configOf(project, node);
  const values = body && typeof body === 'object' && body.values && typeof body.values === 'object' && !Array.isArray(body.values) ? body.values : null;
  if (!values) return { status: 400, body: { ok: false, error: 'The body must be {"values": {...}}.' } };
  const data = cfg.inputs.filter((i) => i.kind !== 'button'); const errors = []; const hook = {};
  for (const k of Object.keys(values)) if (!data.some((i) => i.id === k)) errors.push(`Unknown input “${k}”.`);
  for (const i of data) {
    let v = values[i.id]; const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    if (empty && i.default !== undefined && i.kind !== 'file') v = i.default;
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) { if (i.required) errors.push(`“${i.name}” is required.`); continue; }
    if (i.kind === 'file') {
      if (!v || typeof v !== 'object' || typeof v.data !== 'string' || typeof v.name !== 'string') { errors.push(`“${i.name}” must be a file ({name, data}).`); continue; }
      hook[i.id] = v.data; hook[`${i.id}__type`] = path.extname(v.name).slice(1).toLowerCase();
    } else hook[i.id] = v;
  }
  if (errors.length) { addLog(pid, nodeId, { ok: false, status: 422, summary: errors[0] }); return { status: 422, body: { ok: false, errors } }; }
  const r = await receive(pid, nodeId, hook);
  if (r.body?.errors) r.body.errors = r.body.errors.map((m) => data.reduce((s, i) => s.split(`"${i.id}"`).join(`“${i.name}”`).split(`output "${i.id}"`).join(`“${i.name}”`), String(m)));
  return r;
}

// Suggest Changes / Auto Fix from the page: the same whole-video runs as the Video section (globalfix), optionally followed by a render,
// because the page shows the rendered file. mode 'suggest': { feedback, seconds?, includeFrame?, redesign? }
// mode 'framefix': { seconds, note?, detectModel?, fixModel?, detectEffort?, fixEffort? } (fixed by each node's own worker agent).   
export async function improve(pid, node, body) {
  if (node.data?.improve === false) return { status: 403, body: { ok: false, error: 'Changing the video from this page is switched off.' } };
  const b = body && typeof body === 'object' ? body : {};
  const mode = b.mode === 'framefix' ? 'framefix' : 'suggest';
  const secs = b.seconds === undefined || b.seconds === null || b.seconds === '' ? null : Number(b.seconds);
  if (secs !== null && (!Number.isFinite(secs) || secs < 0)) return { status: 422, body: { ok: false, error: 'Pick a valid time in the video.' } };
  if (mode === 'framefix' && secs === null) return { status: 422, body: { ok: false, error: 'Pick the moment to check (play the video and press “Use current time”).' } };
  const feedback = String(b.feedback || '').trim();
  if (mode === 'suggest' && !feedback) return { status: 422, body: { ok: false, error: 'Describe the change you want.' } };
  if (listRuns(pid, { status: 'running' }).some((r) => r.kind !== 'webapp' && r.kind !== 'delay')) return { status: 409, body: { ok: false, error: 'Something is already running: wait for it to finish.' } };
  // one video node (the Live Nodes tab): the same runs as that node's own Suggest changes / Frame fix; times are inside that node
  const target = b.node ? getProject(pid).nodes.find((n) => n.id === String(b.node) && (n.type === 'video' || n.type === 'scene')) : null;
  if (b.node && !target) return { status: 404, body: { ok: false, error: 'That video node does not exist (any more).' } };
  const agents = listAgents().filter((a) => a.enabled !== false && (!target || agentFitsNode(a, target)));
  const scenes = agents.filter((a) => a.producesScene);
  if (!scenes.length) return { status: 422, body: { ok: false, error: 'No scene agent is enabled in SceneClaw.' } };
  const model = (m, d) => (['haiku', 'sonnet', 'opus'].includes(m) ? m : d); const effort = (e) => (EFFORTS.includes(e) ? e : undefined);
  const params = mode === 'framefix'
    ? { mode, seconds: secs, detectModel: model(b.detectModel, 'sonnet'), fixModel: model(b.fixModel, 'opus'), detectEffort: effort(b.detectEffort), fixEffort: effort(b.fixEffort), note: String(b.note || '').trim().slice(0, 2000) || undefined } // the fixer is each node's own worker agent: never chosen here
    : { mode, feedback: feedback.slice(0, 8000), agents: (b.redesign ? agents : scenes).map((a) => a.id), ...(secs !== null ? { seconds: secs, includeFrame: b.includeFrame !== false } : {}) };
  const { executors } = await import('./executors/index.js'); const { startRunFull } = await import('./runs.js'); // lazy: the executors import this file
  let spec = { kind: 'globalfix', label: mode === 'framefix' ? 'Auto Fix' : 'Suggest Changes', params }, exec = executors.globalfix;
  if (target) { // only this node: its own Frame fix / Suggest changes
    const nodeParams = mode === 'framefix' ? { node: target.id, seconds: params.seconds, detectModel: params.detectModel, fixModel: params.fixModel, detectEffort: params.detectEffort, fixEffort: params.fixEffort, note: params.note }
      : { scope: target.id, agents: params.agents, skipUnchanged: false, feedback: params.feedback, ...(secs !== null ? { feedbackAt: { start: secs }, ...(params.includeFrame ? { includeFrame: true } : {}) } : {}), render: 'none' };
    spec = { kind: mode === 'framefix' ? 'framefix' : 'pipeline', node: target.id, label: `${mode === 'framefix' ? 'Auto Fix' : 'Suggest Changes'} · ${nodeTitle(target)}`, params: nodeParams }; exec = executors[spec.kind];
  }
  const { meta, done } = startRunFull(pid, spec, exec);
  note(pid, `${node.data?.title || 'Web Interface'}: ${mode === 'framefix' ? 'Auto Fix' : 'Suggest Changes'}`, 'Started from the web page.');
  return { status: 200, body: { ok: true, run: meta.id } };
}

// What the project is doing and the latest video: the page polls this while something runs.
export function statusOf(pid) {
  const running = listRuns(pid, { status: 'running' }).filter((r) => r.kind !== 'webapp' && r.kind !== 'delay').map((r) => ({ id: r.id, kind: r.kind, label: r.label || r.kind, progress: typeof r.progress === 'number' ? r.progress : undefined }));
  const pick = (v) => (v ? { name: v.name, size: v.size, mime: v.mime, at: v.at, runId: v.runId } : null);
  let rev = 0; try { rev = getProject(pid).rev || 0; } catch { /* unreadable project */ }
  // stamp changes whenever the project or a finished run could have changed what the live preview shows (the player re-reads the bundle then)
  const ended = listRuns(pid).reduce((m, r) => Math.max(m, r.status === 'running' ? 0 : r.endedAt || 0), 0);
  return { busy: running.length > 0, running, video: pick(latestVideo(pid)), stamp: `${rev}:${ended}` };
}

// ---- the page and its API on the webhook listener. auth = the listener's token check; receive = webhookin.js receive()
// The page may only talk to its own server: a generated page cannot send the token (or anything) elsewhere.
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

export function mountWebapp(app, { auth, receive, json }) {
  const base = `${PREFIX}/:project/:node`;
  const gate = (q, res, next) => {
    let project; try { project = getProject(q.params.project); } catch { return res.status(404).json({ ok: false, error: 'project not found' }); }
    const node = project.nodes.find((n) => n.id === q.params.node && n.type === 'webapp');
    if (!node) return res.status(404).json({ ok: false, error: 'web application not found' });
    if (node.data?.enabled === false) return res.status(503).json({ ok: false, error: 'This web application is switched off.' });
    q.webapp = { project, node }; next();
  };
  const wrap = (fn) => (q, res) => Promise.resolve(fn(q, res)).catch((e) => res.status(e.status || 500).json({ ok: false, error: e.message }));
  app.get(base, (q, res, next) => { // the page must live under ".../" so its relative api/ URLs resolve; "...node" is sent there with the same query (the token)
    if (!q.path.endsWith('/')) return res.redirect(307, `${q.path}/${q.url.slice(q.path.length)}`);
    next();
  }, auth, gate, (q, res) => {
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    res.send(fs.readFileSync(TEMPLATE, 'utf8'));
  });
  app.get(`${base}/api/config`, auth, gate, wrap(async (q, res) => { res.set('Cache-Control', 'no-store'); const { problems, ...cfg } = await configOf(q.webapp.project, q.webapp.node); res.json(cfg); }));
  app.get(`${base}/api/status`, auth, gate, wrap((q, res) => { res.set('Cache-Control', 'no-store'); res.json(statusOf(q.params.project)); }));
  mountPlayer(app, base, { auth, gate, wrap });
  app.post(`${base}/api/submit`, auth, gate, json, wrap(async (q, res) => { const r = await submit(q.params.project, q.params.node, q.body, receive); res.status(r.status).json(r.body); }));
  app.post(`${base}/api/improve`, auth, gate, json, wrap(async (q, res) => { const r = await improve(q.params.project, q.webapp.node, q.body); res.status(r.status).json(r.body); }));
  app.post(`${base}/api/press/:input`, auth, gate, wrap(async (q, res) => { const r = await press(q.params.project, q.params.node, q.params.input); res.status(r.status).json(r.body); }));
  app.get(`${base}/api/video`, auth, gate, (q, res) => {
    const v = latestVideo(q.params.project); if (!v) return res.status(404).json({ ok: false, error: 'No rendered video yet.' });
    const name = `${slug(q.webapp.project.name || q.params.project) || 'video'}.${v.ext}`;
    res.sendFile(v.file, { dotfiles: 'allow', headers: { 'Content-Type': v.mime, 'Cache-Control': 'no-store', 'Content-Disposition': `${q.query.download === '1' ? 'attachment' : 'inline'}; filename="${name}"` } }, (err) => { if (err && !res.headersSent) res.status(err.status || 500).json({ ok: false, error: 'The video could not be sent.' }); });
  });
}
