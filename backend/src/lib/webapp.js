// Web Interface node (type 'webapp'): a small web page (one fixed, universal dashboard template: no model is involved) that gives the project inputs from any device. It is ONLY a front end:
// every action is a request to this server, served by the webhook listener (and, through the frontend port, by the reverse proxy):
//   GET  /webapp/<project>/<node>/?reverse_proxy=<token>      the page (always lib/webapp-template.html; it renders everything from api/config)
//   GET  /webapp/<project>/<node>/api/config          what to show: the inputs, typed by what each one is wired to
//   POST /webapp/<project>/<node>/api/submit          { values: { <input id>: value } } -> delivered into the wired sub-nodes / options (the page sends the filled-in inputs when one of its buttons is pressed)
//   POST /webapp/<project>/<node>/api/press/<input>   a button input: fires the trigger(s) it is wired to (Start → Preview / Render, a tool's Trigger…)
//   GET  /webapp/<project>/<node>/api/outputs         the OUTPUTS: what the wired nodes hold now (text, numbers, lists, files...), shown on the page's Outputs page (lib/weboutputs.js)
//   GET  /webapp/<project>/<node>/api/output/<id>/file/<n>   one file of an output (add ?download=1 to download); for a "To file" output: the file written for it (lib/webfiles.js)
//   POST /webapp/<project>/<node>/api/output/<id>/downloaded   { name }: the page finished downloading a "To file" file; with "Delete when download successful" it is removed from the project
//   GET  /webapp/<project>/<node>/api/status          what the project is doing now + the latest video
//   GET  /webapp/<project>/<node>/api/video           the latest rendered video (add ?download=1 to download)
//   GET  /webapp/<project>/<node>/player/             the LIVE preview of the whole project (the editor's own player; nothing is rendered), with api/bundle + media/ behind it
//   GET  /webapp/<project>/<node>/api/graph          the Progress Graph tab: the workflow and the state of its latest pass (read-only). ?since=<stamp> answers
//                                                    { same: true } when nothing changed; ?have=<layoutKey> leaves out the picture the page already has;
//                                                    ?wait=1 holds the answer until something changes (at most 25 s)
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
import { fire, note, triggerNode, stopNode } from './engine.js';
import { listAgents } from './agents.js';
import { EFFORTS } from './claude.js';
import { listRuns } from './runs.js';
import { nodeTitle } from './graph.js';
import { orderNodes } from './compose.js';
import { agentFitsNode } from './engines.js';
import * as fixlist from './fixlist.js';
import * as fixhistory from './fixhistory.js';
import { graphOf, graphWait } from './progressgraph.js';
import zlib from 'node:zlib';
import { latestVideo } from './placeholders.js';
import { slug } from './fsx.js';
import { mountPlayer } from './player.js';
import { resolveOutputs, publicOf, outputById } from './weboutputs.js';
import { ensureFile, consume, toFileOf } from './webfiles.js';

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
      else if (spec.valueKind === 'number') out.push({ ...item, kind: 'number', ...(spec.schema.type === 'integer' ? { step: 1 } : { float: true }), ...(spec.schema.minimum != null ? { min: spec.schema.minimum } : {}), ...(spec.schema.maximum != null ? { max: spec.schema.maximum } : {}) });
      else if (spec.valueKind === 'enum' && spec.allowed?.length) out.push({ ...item, kind: 'choice', options: spec.allowed });
      else out.push({ ...item, kind: 'text' });
    } else if (spec.kind === 'pick') out.push({ ...item, kind: 'choice', options: spec.allowed, multiple: !!spec.list });
    else out.push({ ...item, kind: 'file', accept: t.fmt.types, multiple: false });
  }
  return out.map((x) => (['textarea', 'text', 'number'].includes(x.kind) && (node.data.inputs || []).find((i) => i?.id === x.id)?.fromFile === true ? { ...x, fromFile: true } : x)); // "From file": the page asks for a text file instead of typing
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
const BAD_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFD]/; const FROM_FILE_MAX = 2 * 1024 * 1024; // characters that do not belong in a text file (binary data); the largest text a page may send from a file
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
    } else { if (i.fromFile && typeof v === 'string' && (v.length > FROM_FILE_MAX || BAD_TEXT.test(v))) { errors.push(`“${i.name}” must come from a plain text file (no binary data${v.length > FROM_FILE_MAX ? ', at most 2 MB' : ''}).`); continue; } hook[i.id] = v; }
  }
  if (errors.length) { addLog(pid, nodeId, { ok: false, status: 422, summary: errors[0] }); return { status: 422, body: { ok: false, errors } }; }
  const r = await receive(pid, nodeId, hook);
  if (r.body?.errors) r.body.errors = r.body.errors.map((m) => data.reduce((s, i) => s.split(`"${i.id}"`).join(`“${i.name}”`).split(`output "${i.id}"`).join(`“${i.name}”`), String(m)));
  return r;
}

// Suggest Changes / Auto Fix from the page: the same whole-video runs as the Video section (globalfix), optionally followed by a render,
// because the page shows the rendered file. mode 'suggest': { feedback, seconds?, includeFrame? }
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
    : { mode, feedback: feedback.slice(0, 8000), agents: scenes.map((a) => a.id), ...(secs !== null ? { seconds: secs, includeFrame: b.includeFrame !== false } : {}) };
  const { executors } = await import('./executors/index.js'); const { startRunFull } = await import('./runs.js'); // lazy: the executors import this file
  let spec = { kind: 'globalfix', label: mode === 'framefix' ? 'Auto Fix' : 'Suggest Changes', params }, exec = executors.globalfix;
  if (target) { // only this node: its own Frame fix / Suggest changes
    const nodeParams = mode === 'framefix' ? { node: target.id, seconds: params.seconds, detectModel: params.detectModel, fixModel: params.fixModel, detectEffort: params.detectEffort, fixEffort: params.fixEffort, note: params.note }
      : { scope: target.id, agents: params.agents, skipUnchanged: false, feedback: params.feedback, ...(secs !== null ? { feedbackAt: { start: secs }, ...(params.includeFrame ? { includeFrame: true } : {}) } : {}), render: 'none' };
    spec = { kind: mode === 'framefix' ? 'framefix' : 'pipeline', node: target.id, label: `${mode === 'framefix' ? 'Auto Fix' : 'Suggest Changes'} · ${nodeTitle(target)}`, params: nodeParams }; exec = executors[spec.kind];
  }
  const { meta, done } = startRunFull(pid, spec, exec);
  done.then((m) => { // a fix that finished successfully (and changed something) is kept in "Fixes made", with the frame and its moment
    if (m.status !== 'done' || m.clean) return;
    const ids = [meta.id, ...listRuns(pid).filter((r) => r.parent === meta.id).map((r) => r.id)];
    fixhistory.record(pid, { kind: mode === 'framefix' ? 'autofix' : 'suggest', from: 'web', text: mode === 'suggest' ? feedback : params.note, detail: mode === 'framefix' ? fixhistory.titlesOf(pid, m.findings) : undefined,
      at: secs, base: target ? 'node' : 'video', node: target?.id, nodeTitle: target ? nodeTitle(target) : undefined, frameFrom: secs !== null ? fixhistory.findFrame(pid, ids) : null,
      detect: mode === 'framefix' ? params.detectModel : undefined, fix: mode === 'framefix' ? params.fixModel : undefined, runId: meta.id });
  }).catch(() => {});
  note(pid, `${node.data?.title || 'Web Interface'}: ${mode === 'framefix' ? 'Auto Fix' : 'Suggest Changes'}`, 'Started from the web page.');
  return { status: 200, body: { ok: true, run: meta.id } };
}

// The fix list (Suggest Changes in its Accumulative mode) from the page: the same list the editor shows. method/sub: GET '' | POST '' (add) | POST reorder | POST clear | POST run | PUT <item> | DELETE <item>
// "Fixes made" for the page: GET '' | DELETE <id> | POST clear. The frame of an entry is served by its own route (an <img> cannot send the token header).
export function fixesApi(pid, node, method, sub) {
  if (node.data?.improve === false) return { status: 403, body: { ok: false, error: 'Changing the video from this page is switched off.' } };
  try {
    if (method === 'GET' && !sub) return { status: 200, body: { ok: true, items: fixhistory.list(pid), fps: fixhistory.fpsOf(pid) } };
    if (method === 'POST' && sub === 'clear') { fixhistory.clear(pid); return { status: 200, body: { ok: true, items: [] } }; }
    if (method === 'DELETE' && sub) return fixhistory.remove(pid, sub) ? { status: 200, body: { ok: true } } : { status: 404, body: { ok: false, error: 'That fix does not exist (any more).' } };
  } catch (e) { return { status: e.status || 500, body: { ok: false, error: String(e.message || e) } }; }
  return { status: 404, body: { ok: false, error: 'No such request.' } };
}
export async function fixlistApi(pid, node, method, sub, body) {
  if (node.data?.improve === false) return { status: 403, body: { ok: false, error: 'Changing the video from this page is switched off.' } };
  const b = body && typeof body === 'object' ? body : {};
  try {
    if (method === 'GET' && !sub) return { status: 200, body: { ok: true, ...fixlist.view(pid) } };
    if (method === 'POST' && !sub) return { status: 200, body: { ok: true, item: fixlist.add(pid, b, 'web') } };
    if (method === 'POST' && sub === 'reorder') return { status: 200, body: { ok: true, ...fixlist.reorder(pid, b.ids) } };
    if (method === 'POST' && sub === 'clear') return { status: 200, body: { ok: true, ...fixlist.clear(pid, b.which === 'all' ? 'all' : 'finished') } };
    if (method === 'POST' && sub === 'run') {
      if (listRuns(pid, { status: 'running' }).some((r) => r.kind !== 'webapp' && r.kind !== 'delay')) return { status: 409, body: { ok: false, error: 'Something is already running: wait for it to finish.' } };
      const only = b.node ? getProject(pid).nodes.find((n) => n.id === String(b.node) && (n.type === 'video' || n.type === 'scene')) : null;
      if (b.node && !only) return { status: 404, body: { ok: false, error: 'That video node does not exist (any more).' } };
      const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 200) : undefined; // only these items (Instant Auto Fix runs the one frame it just added)
      if (!fixlist.todo(pid, { node: only?.id, ids }).length) return { status: 422, body: { ok: false, error: 'There is nothing to fix: add a change to the list first.' } };
      const { executors } = await import('./executors/index.js'); const { startRun } = await import('./runs.js'); // lazy: the executors import this file
      const meta = startRun(pid, { kind: 'fixlist', node: only?.id, label: 'Fix List', params: { ...(only ? { node: only.id } : {}), ...(ids ? { ids } : {}), ...(b.how === 'instant' ? { how: 'instant' } : {}) } }, executors.fixlist);
      note(pid, `${node.data?.title || 'Web Interface'}: Fix List`, 'Started from the web page.');
      return { status: 200, body: { ok: true, run: meta.id } };
    }
    if (method === 'PUT' && sub) return { status: 200, body: { ok: true, item: fixlist.update(pid, sub, b) } };
    if (method === 'DELETE' && sub) return { status: 200, body: { ok: true, ...fixlist.remove(pid, sub) } };
    return { status: 404, body: { ok: false, error: 'Unknown request.' } };
  } catch (e) { return { status: e.status || 500, body: { ok: false, error: e.message } }; }
}

// What the project is doing and the latest video: the page polls this while something runs.
// Quick helper runs (logic nodes, checks, the page's own runs): they say nothing about whether the video got made
const MINOR_RUNS = new Set(['webapp', 'delay', 'compare', 'arithmetic', 'randomnumber', 'setvalue', 'strtransform', 'fishhealth', 'strsplit']);
export function statusOf(pid) {
  const all = listRuns(pid);
  const running = all.filter((r) => r.status === 'running' && r.kind !== 'webapp' && r.kind !== 'delay').map((r) => ({ id: r.id, kind: r.kind, label: r.label || r.kind, progress: typeof r.progress === 'number' ? r.progress : undefined }));
  const pick = (v) => (v ? { name: v.name, size: v.size, mime: v.mime, at: v.at, runId: v.runId } : null);
  let rev = 0; try { rev = getProject(pid).rev || 0; } catch { /* unreadable project */ }
  // stamp changes whenever the project or a finished run could have changed what the live preview shows (the player re-reads the bundle then)
  const ended = all.reduce((m, r) => Math.max(m, r.status === 'running' ? 0 : r.endedAt || 0), 0);
  // how the last real job (not a step of another one) ended: the page shows it as a green / red dot in the browser tab
  const l = all.filter((r) => r.status !== 'running' && r.endedAt && !r.parent && !MINOR_RUNS.has(r.kind)).sort((a, b) => b.endedAt - a.endedAt)[0];
  const last = l ? { status: l.status === 'done' ? 'done' : l.status === 'cancelled' ? 'stopped' : 'failed', label: l.label || l.kind, at: l.endedAt, ...(l.error ? { error: String(l.error).slice(0, 200) } : {}) } : null;
  return { busy: running.length > 0, running, video: pick(latestVideo(pid)), stamp: `${rev}:${ended}`, last, fixes: fixhistory.stamp(pid) };
}

// ---- the page and its API on the webhook listener. auth = the listener's token check; receive = webhookin.js receive()
// The page may only talk to its own server: a generated page cannot send the token (or anything) elsewhere.
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

// The Outputs page's data. An output set to "To file" carries no value: only the file made for it (lib/webfiles.js).
function outputsForPage(project, node) {
  return resolveOutputs(project, node).filter((r) => r.kind !== 'none').map((r) => {
    const o = (node.data?.outputs || []).find((x) => x?.id === r.id); const cfg = toFileOf(o); if (!cfg) return publicOf(r);
    const base = { id: r.id, name: r.name, description: r.description, supplier: r.supplier }; let w;
    try { w = ensureFile(project, node, o, r); } catch (e) { return { ...base, kind: 'empty', note: `The file could not be made: ${String(e.message || e).slice(0, 120)}` }; }
    if (w.state === 'ready') return { ...base, kind: 'download', download: { name: w.name, size: w.size, auto: cfg.auto, del: cfg.del, ...(w.more ? { more: true } : {}) } };
    if (w.state === 'consumed') return { ...base, kind: 'download', download: { consumed: true, auto: cfg.auto, del: true } };
    return { ...base, kind: 'empty', note: r.note || 'Nothing to download yet.' };
  });
}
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
  app.get(`${base}/api/outputs`, auth, gate, wrap((q, res) => { res.set('Cache-Control', 'no-store'); res.json({ outputs: outputsForPage(q.webapp.project, q.webapp.node) }); }));
  app.get(`${base}/api/output/:out/file/:n`, auth, gate, wrap((q, res) => { // the file this output holds NOW (the page names an output and a position, never a path)
    const cfgO = (q.webapp.node.data?.outputs || []).find((x) => x?.id === String(q.params.out));
    if (toFileOf(cfgO)) { // "To file": the file written for this output, always as a download
      let w; try { w = ensureFile(q.webapp.project, q.webapp.node, cfgO, resolveOutputs(q.webapp.project, q.webapp.node).find((x) => x.id === cfgO.id)); } catch { w = null; }
      if (!w || w.state !== 'ready' || Number(q.params.n) !== 0) return res.status(404).json({ ok: false, error: 'There is no file for this output (any more).' });
      return res.sendFile(w.file, { dotfiles: 'allow', headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(w.name)}` } }, (err) => { if (err && !res.headersSent) res.status(err.status || 500).json({ ok: false, error: 'Could not read the file.' }); });
    }
    const o = outputById(q.webapp.project, q.webapp.node, String(q.params.out)); const f = o?.files?.[Number(q.params.n)];
    if (!f) return res.status(404).json({ ok: false, error: 'That file does not exist (any more).' });
    const inline = q.query.download !== '1' && f.view !== 'none' ? 'inline' : 'attachment';
    res.sendFile(f.file, { dotfiles: 'allow', headers: { 'Content-Type': f.mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'Content-Disposition': `${inline}; filename*=UTF-8''${encodeURIComponent(f.name)}` } }, (err) => { if (err && !res.headersSent) res.status(404).json({ ok: false, error: 'That file could not be read.' }); });
  }));
  app.post(`${base}/api/output/:out/downloaded`, auth, gate, json, wrap((q, res) => { // the page saved the file: "Delete when download successful" removes it from the project
    const cfgO = (q.webapp.node.data?.outputs || []).find((x) => x?.id === String(q.params.out)); if (!cfgO) return res.status(404).json({ ok: false, error: 'No such output.' });
    res.json({ ok: true, deleted: consume(q.webapp.project, q.webapp.node, cfgO, String(q.body?.name || '')) });
  }));
  app.get(`${base}/api/status`, auth, gate, wrap((q, res) => { res.set('Cache-Control', 'no-store'); res.json(statusOf(q.params.project)); }));
  mountPlayer(app, base, { auth, gate, wrap });
  app.post(`${base}/api/submit`, auth, gate, json, wrap(async (q, res) => { const r = await submit(q.params.project, q.params.node, q.body, receive); res.status(r.status).json(r.body); }));
  app.post(`${base}/api/improve`, auth, gate, json, wrap(async (q, res) => { const r = await improve(q.params.project, q.webapp.node, q.body); res.status(r.status).json(r.body); }));
  { // the fix list (Accumulative Suggest Changes): the page lists, adds, edits, reorders, clears and runs it
    const fx = (method, sub) => wrap(async (q, res) => { const r = await fixlistApi(q.params.project, q.webapp.node, method, typeof sub === 'function' ? sub(q) : sub, q.body); res.set('Cache-Control', 'no-store'); res.status(r.status).json(r.body); });
    app.get(`${base}/api/fixlist`, auth, gate, fx('GET', ''));
    app.post(`${base}/api/fixlist`, auth, gate, json, fx('POST', ''));
    app.post(`${base}/api/fixlist/reorder`, auth, gate, json, fx('POST', 'reorder'));
    app.post(`${base}/api/fixlist/clear`, auth, gate, json, fx('POST', 'clear'));
    app.post(`${base}/api/fixlist/run`, auth, gate, json, fx('POST', 'run'));
    app.put(`${base}/api/fixlist/:item`, auth, gate, json, fx('PUT', (q) => String(q.params.item)));
    app.delete(`${base}/api/fixlist/:item`, auth, gate, fx('DELETE', (q) => String(q.params.item)));
    app.get(`${base}/api/graph`, auth, gate, wrap(async (q, res) => { // the Progress Graph tab: read-only
      res.set('Cache-Control', 'no-store'); const since = String(q.query.since || ''), have = String(q.query.have || '');
      const ac = new AbortController(); res.on('close', () => ac.abort()); // the page went away while it waited
      const g = q.query.wait === '1' && since ? await graphWait(q.params.project, q.params.node, since, ac.signal) : graphOf(q.params.project, q.params.node);
      if (res.writableEnded || res.destroyed) return;
      const out = since && g.stamp === since ? { ok: true, same: true, stamp: g.stamp } : have && have === g.layoutKey ? { ...g, nodes: undefined, edges: undefined, geo: undefined, slim: true } : g;
      const json = JSON.stringify({ ...out, now: Date.now() });
      if (json.length > 8192 && /\bgzip\b/.test(q.headers['accept-encoding'] || '')) { res.set({ 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }); res.type('application/json').send(zlib.gzipSync(json)); } else res.type('application/json').send(json);
    }));
    app.post(`${base}/api/graph/node/:step/:action`, auth, gate, json, wrap(async (q, res) => { // the graph's right-click menu: only steps that are in THIS interface's picture
      const g = graphOf(q.params.project, q.params.node); const step = g.nodes.find((n) => n.id === q.params.step);
      if (!step || step.passive) return res.status(404).json({ ok: false, error: 'That step is not part of this workflow (any more).' });
      if (!['trigger', 'stop'].includes(q.params.action)) return res.status(404).json({ ok: false, error: 'Unknown action.' });
      const r = q.params.action === 'stop' ? stopNode(q.params.project, step.id) : await triggerNode(q.params.project, step.id, String(q.body?.which || ''));
      if (r.ok) addLog(q.params.project, q.params.node, { ok: true, status: 200, summary: `${q.params.action === 'stop' ? 'Stopped' : 'Triggered'} “${step.title}” from the Progress Graph`, what: [] });
      res.status(r.ok ? 200 : 409).json(r);
    }));
    const fh = (method, sub) => wrap(async (q, res) => { const r = fixesApi(q.params.project, q.webapp.node, method, typeof sub === 'function' ? sub(q) : sub); res.set('Cache-Control', 'no-store'); res.status(r.status).json(r.body); });
    app.get(`${base}/api/fixes`, auth, gate, fh('GET', ''));
    app.post(`${base}/api/fixes/clear`, auth, gate, fh('POST', 'clear'));
    app.delete(`${base}/api/fixes/:item`, auth, gate, fh('DELETE', (q) => String(q.params.item)));
    app.get(`${base}/api/fixes/:item/frame`, auth, gate, (q, res) => { // the frame saved with a fix
      if (q.webapp.node.data?.improve === false) return res.sendStatus(403);
      let f = null; try { f = fixhistory.frameFile(q.params.project, String(q.params.item)); } catch { /* unknown */ }
      if (!f) return res.sendStatus(404); res.sendFile(f, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-cache' } });
    });
    app.get(`${base}/api/fixlist/:item/frame`, auth, gate, (q, res) => { // the picture taken when the item was added
      if (q.webapp.node.data?.improve === false) return res.sendStatus(403);
      let f = null; try { f = fixlist.frameFile(q.params.project, String(q.params.item)); } catch { /* unknown */ }
      if (!f) return res.sendStatus(404);
      res.sendFile(f, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'image/png' } });
    });
  }
  app.post(`${base}/api/press/:input`, auth, gate, wrap(async (q, res) => { const r = await press(q.params.project, q.params.node, q.params.input); res.status(r.status).json(r.body); }));
  app.get(`${base}/api/video`, auth, gate, (q, res) => {
    const v = latestVideo(q.params.project); if (!v) return res.status(404).json({ ok: false, error: 'No rendered video yet.' });
    const name = `${slug(q.webapp.project.name || q.params.project) || 'video'}.${v.ext}`;
    res.sendFile(v.file, { dotfiles: 'allow', headers: { 'Content-Type': v.mime, 'Cache-Control': 'no-store', 'Content-Disposition': `${q.query.download === '1' ? 'attachment' : 'inline'}; filename="${name}"` } }, (err) => { if (err && !res.headersSent) res.status(err.status || 500).json({ ok: false, error: 'The video could not be sent.' }); });
  });
}
