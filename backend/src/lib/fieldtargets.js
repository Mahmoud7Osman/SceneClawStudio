// What an Incoming Webhook field or an MCP Tool parameter is wired to, what it accepts there, and how the value is applied.
// Shared by webhookin.js and mcpserver.js so both describe (API doc / OpenAPI / JSON schema / MCP inputSchema), validate and deliver the same way.
// A wire  source "out:<id>"  ->  one of:
//   input   a sub-node's "input" port. Text nodes take a string; file nodes take either an uploaded file (base64, webhook only) or,
//           in "pick" mode, an EXISTING file chosen from a Literal list of the files that exist right now (project folders + Global library)
//   option  a ToolBox node's "opt:<key>" port: an option of that tool (formats.js TOOL_OPTIONS): enum (Literal), boolean, text or number
// Rule for every kind: a value that is not sent leaves the node as it is.
import path from 'node:path';
import { INPUT_FORMATS, TOOL_OPTIONS, START_RATIOS, optionOf } from './formats.js';
import { listFiles, scopeDir } from './storage.js';
import { readJson } from './fsx.js';
import { getTool as getToolbox } from './toolbox.js';
import { getAgent } from './agents.js';
import { restProfiles } from './voicebox.js';
import { FISH_MODELS, voiceChoices, fishVoiceId } from './fish.js';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const OPT_PREFIX = 'opt:';

// ---- the target of a source handle
export function targetsOf(project, sourceId, handle) {
  return project.edges.filter((e) => e.source === sourceId && e.sourceHandle === handle).map((e) => {
    const node = project.nodes.find((n) => n.id === e.target); if (!node) return null;
    if (node.type === 'mediasplit' && String(e.targetHandle || '').startsWith('in:')) { // a Media Splitter split: its timing text, "(start-end)" in seconds
      const s = (node.data?.splits || []).find((x) => `in:${x.id}` === e.targetHandle); return s ? { kind: 'input', node, fmt: { kind: 'text', label: `Timing of “${s.name || s.id}” (start-end, seconds)`, split: s.id }, label: `${node.data?.title || 'Media Splitter'} → ${s.name || s.id}` } : null;
    }
    if (node.type === 'variable' && e.targetHandle === 'input') return variableTarget(project, node, lockOf(project, node)); // a Variable takes ONE webhook field / MCP parameter
    if (String(e.targetHandle || '').startsWith(OPT_PREFIX)) { const opt = optionOf(node.type, e.targetHandle.slice(OPT_PREFIX.length), project); return opt ? { kind: 'option', node, opt, label: `${node.data?.title || node.type} → ${opt.label}` } : null; }
    const fmt = INPUT_FORMATS[node.type]; return fmt ? { kind: 'input', node, fmt, label: fmt.label } : null;
  }).filter(Boolean);
}
export const targetOf = (project, sourceId, handle) => targetsOf(project, sourceId, handle)[0] || null;

// ---- Literal lists (computed on every call, so the docs always show what exists now)
const ext = (n) => path.extname(String(n)).slice(1).toLowerCase();
export function fileChoices(pid, fmt) {
  if (!fmt?.pick || fmt.kind !== 'file') return [];
  const out = [];
  for (const dir of fmt.pick) {
    let files = []; try { files = listFiles(dir === 'global' ? 'global' : pid, dir); } catch { files = []; }
    for (const f of files) if (fmt.types.includes(ext(f.name))) out.push(dir === 'global' ? `global/${f.name}` : fmt.list || fmt.ref ? `${dir}/${f.name}` : f.name);
  }
  return [...new Set(out)].sort((a, b) => a.localeCompare(b));
}
let voiceCache = null; // last list VoiceBox gave us (used while it is down)
async function voices() {
  try { const l = await Promise.race([restProfiles(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2500))]); voiceCache = l.map((p) => p.name).filter(Boolean); return { list: voiceCache }; }
  catch (e) { return { list: voiceCache, note: voiceCache ? 'VoiceBox is not reachable: this is the last known list of voices.' : `VoiceBox is not reachable (${e.message}), so the list of voices is unknown; any name is accepted.` }; }
}
function tones(pid) {
  const load = (scope) => { try { const v = readJson(path.join(scopeDir(scope), 'speech_instructions.json'), []); return Array.isArray(v) ? v.filter((x) => x?.name && x?.text) : []; } catch { return []; } };
  const m = new Map(); for (const x of [...load('global'), ...load(pid)]) m.set(x.name, x.text); // a project preset overrides a global one of the same name
  return m;
}
// { values: [...] | null (unknown: accept any), map: value -> stored value, note }
export async function choicesFor(pid, opt) {
  if (opt.kind !== 'enum') return { values: null };
  if (opt.values) return { values: opt.values.length ? opt.values : null }; // a Variable's own list of choices
  if (!opt.source) return { values: null };
  if (opt.source === 'voices') { const v = await voices(); return { values: v.list ? ['default', ...v.list] : null, map: (x) => (x === 'default' ? '' : x), note: v.note }; }
  if (opt.source === 'tones') { const t = tones(pid); return { values: ['neutral', ...t.keys()], map: (x) => (x === 'neutral' ? '' : t.get(x) ?? x), note: t.size ? undefined : 'No Saved Speech Instructions yet: save some in the VoiceBox panel to offer them here.' }; }
  if (opt.source === 'efforts') return { values: EFFORTS };
  if (opt.source === 'template-engines') return { values: ['remotion', 'hyperframes'] };
  if (opt.source === 'fish-models') return { values: FISH_MODELS };
  if (opt.source === 'fish-voices') { const v = await voiceChoices(); return { values: v.values, map: fishVoiceId, note: v.note }; } // your Fish Audio voices (GET /model?self=true): shown by title, stored as the voice ID
  if (opt.source === 'ratios') return { values: START_RATIOS, map: (x) => (x === 'source' ? '' : x) };
  if (opt.source.startsWith('models:')) { const t = getToolbox(opt.source.slice(7)) || getAgent(opt.source.slice(7)); return { values: (t?.models || [{ id: 'haiku' }, { id: 'sonnet' }, { id: 'opus' }]).map((m) => m.id) }; }
  return { values: null };
}

// ---- what a target accepts: JSON schema + a short description. mode: 'upload' | 'pick' (file inputs only)
export async function specOf(pid, t, mode = 'upload') {
  if (t.kind === 'option') {
    const o = t.opt; const c = await choicesFor(pid, o);
    const schema = o.kind === 'boolean' ? { type: 'boolean' } : o.kind === 'number' ? { type: o.integer ? 'integer' : 'number', ...(o.min != null ? { minimum: o.min } : {}), ...(o.max != null ? { maximum: o.max } : {}) } : { type: 'string', ...(c.values ? { enum: c.values } : {}) };
    // A Variable keeps the DISPLAY value ("default", a tone's name): syncVariables maps it (mapChoice) when it reaches the real option.
    // Mapping here too would store "" for "default" (which the sync skips) or a tone's whole instruction text (not in the Variable's list).
    return { kind: 'option', valueKind: o.kind, schema, allowed: c.values || null, note: c.note, about: `${o.label} of ${t.node.data?.title || t.node.type}: ${o.hint || ''}`.trim(), choices: t.node.type === 'variable' ? { ...c, map: undefined } : c };
  }
  const f = t.fmt;
  if (f.kind === 'text') return { kind: 'text', valueKind: 'text', schema: { type: 'string' }, about: `${f.label} text` };
  if (mode === 'pick' && f.pick) {
    const values = fileChoices(pid, f); const one = { type: 'string', enum: values };
    return { kind: 'pick', valueKind: 'pick', list: !!f.list, schema: f.list ? { anyOf: [one, { type: 'array', items: one, minItems: 1 }] } : one, allowed: values,
      about: `An existing file for the ${f.label} node${f.list ? ' (one name, or a list of names)' : ''}`, note: values.length ? undefined : `No ${f.label.toLowerCase()} files exist yet: upload some in the Files tab.` };
  }
  return { kind: 'file', valueKind: 'file', schema: { type: 'string', contentEncoding: 'base64' }, allowed: f.types, about: `${f.label} file as base64 (a data: URI is fine)` };
}

// ---- validation: returns { value } (ready to store) or { error }
export function checkValue(spec, v, name) {
  if (spec.kind === 'text') return typeof v === 'string' && v.trim() ? { value: v } : { error: `“${name}” must be a non-empty string` };
  if (spec.kind === 'pick') {
    const list = Array.isArray(v) && spec.list ? v : [v];
    if (!list.length || list.some((x) => typeof x !== 'string')) return { error: `“${name}” must be ${spec.list ? 'a file name or a list of file names' : 'a file name'}` };
    const bad = list.filter((x) => !spec.allowed.includes(x)); if (bad.length) return { error: `“${name}”: ${bad.map((x) => `“${x}”`).join(', ')} ${bad.length > 1 ? 'are' : 'is'} not an existing file; use one of: ${spec.allowed.join(', ') || '(none yet)'}` };
    return { value: list };
  }
  if (spec.kind === 'newfile') { // a new file sent by reference (MCP): only the shape is checked here, mcpfiles.js fetches it
    const list = Array.isArray(v) && spec.list ? v : [v];
    if (!list.length || list.some((x) => typeof x !== 'string' || !x.trim())) return { error: `“${name}” must be a file reference${spec.list ? ' or a list of them' : ''} (upload:<id>, a path or a URL)` };
    return { value: list };
  }
  if (spec.kind === 'option') {
    const o = spec.choices; const k = spec.valueKind;
    if (k === 'boolean') return typeof v === 'boolean' ? { value: v } : { error: `“${name}” must be true or false` };
    if (k === 'number') { const s = spec.schema; if (typeof v !== 'number' || !Number.isFinite(v)) return { error: `“${name}” must be a number` }; if (s.type === 'integer' && !Number.isInteger(v)) return { error: `“${name}” must be a whole number` }; if ((s.minimum != null && v < s.minimum) || (s.maximum != null && v > s.maximum)) return { error: `“${name}” must be between ${s.minimum} and ${s.maximum}` }; return { value: v }; }
    if (typeof v !== 'string' || (k === 'text' && !v.trim())) return { error: `“${name}” must be a ${k === 'text' ? 'non-empty ' : ''}string` };
    if (k === 'enum' && o.values && !o.values.includes(v)) return { error: `“${name}” must be one of: ${o.values.join(', ')}` };
    return { value: k === 'enum' && o.map ? o.map(v) : v };
  }
  return { error: `“${name}”: unsupported target` };
}

// ---- apply inside engine.mutate(). `stored` comes from checkValue (or, for uploads, the saved file name). listMode: 'replace' | 'append'
export function applyValue(node, spec, fmtOrOpt, stored, listMode = 'replace') {
  node.data ||= {};
  if (spec.kind === 'option') { node.data[fmtOrOpt.field] = stored; Object.assign(node.data, fmtOrOpt.also || {}); return; }
  const f = fmtOrOpt;
  if (spec.kind === 'text' && f.split) { const s = (node.data.splits || []).find((x) => x.id === f.split); if (s) s.range = String(stored); return; } // a Media Splitter split: its own timing
  if (spec.kind === 'text') { node.data[f.field] = String(stored); Object.assign(node.data, f.also || {}); return; }
  const refs = spec.kind === 'pick' || spec.kind === 'newfile' ? stored : [f.list || f.ref ? `${f.dir}/${stored}` : stored]; // uploads: the saved file name
  if (f.list) node.data.files = listMode === 'append' ? [...new Set([...(node.data.files || []), ...refs])] : refs;
  else node.data[f.field] = refs[refs.length - 1];
}

// the static option registry for the editor (ports + labels); the live Literal values come with each doc
export const optionRegistry = () => TOOL_OPTIONS;


// ---- Variable: a typed value other nodes read. Types: text, number, boolean, choice (a Literal list), file (an existing file).
// Its "value" port (shown as "give") feeds inputs; once wired, the Variable's type is LOCKED to that input's type (and for a choice, to its list).
// Its "input" port takes ONE Incoming Webhook field or MCP Tool parameter, typed the same way. A wired value is pushed into the inputs by syncVariables().
export const VAR_TYPES = ['text', 'number', 'boolean', 'choice', 'file', 'map', 'list']; // list: the JSON text of an array of items (lib/stringmap.js); map: the JSON text of a list of { key, value } rules (lib/stringmap.js)
export const varKind = (v) => (VAR_TYPES.includes(v?.data?.type) ? v.data.type : 'text');
const nameOf = (n) => n?.data?.title || n?.type;
// what an input port asks of a Variable: { type, key (two inputs with one key take the same values), source, opt, fmt, split, label }, or null when it is not a typed input
export function inputInfo(dst, handle) {
  const h = String(handle || ''); const label = (x) => `${nameOf(dst)} → ${x}`;
  if (h.startsWith(OPT_PREFIX)) { const o = optionOf(dst.type, h.slice(OPT_PREFIX.length)); if (!o) return null; const type = o.kind === 'enum' ? 'choice' : o.kind; return { type, key: type === 'choice' ? `choice:${o.source || ''}` : o.integer ? 'integer' : type, ...(o.integer ? { integer: true } : {}), source: o.source, opt: o, label: label(o.label) }; }
  if (dst.type === 'outwebhook' && h.startsWith('in:')) { const i = (dst.data?.inputs || []).find((x) => `in:${x.id}` === h); if (!i) return null; const type = i.type === 'file' || i.type === 'number' || i.type === 'boolean' ? i.type : 'text'; return { type, key: type === 'file' ? 'file:*' : type, label: label(i.name) }; }
  if (dst.type === 'randomnumber' && (h === 'in:min' || h === 'in:max')) return { type: 'number', key: 'integer', integer: true, label: label(h === 'in:min' ? 'min' : 'max') };
  if (dst.type === 'framepuller' && h === 'in:percent') return { type: 'number', key: 'integer', integer: true, label: label('percent') }; // Single-Frame Puller: whole number 0-100
  if (dst.type === 'arithmetic' && h.startsWith('in:')) { const k = (dst.data?.inputs || []).findIndex((x) => `in:${x.id}` === h); return k < 0 ? null : { type: 'number', key: 'integer', integer: true, label: label(`input ${k + 1}`) }; } // Arithmetic Operator: whole numbers only (read by its executor)
  if (dst.type === 'listiter' && h === 'in:list') return { type: 'list', key: 'list', label: label('list') }; // List / Map Iterator: the collection, and the Variable(s) that receive the current item
  if (dst.type === 'listiter' && h === 'in:item') return { type: 'text', key: 'text', label: label('item') };
  if (dst.type === 'mapiter' && h === 'in:map') return { type: 'map', key: 'map', label: label('map') };
  if (dst.type === 'mapiter' && (h === 'in:key' || h === 'in:value')) return { type: 'text', key: 'text', label: label(h.slice(3)) };
  if (dst.type === 'strsplit' && (h === 'in:text' || h === 'in:sep')) return { type: 'text', key: 'text', label: label(h === 'in:sep' ? 'split on' : 'text') }; // String Splitter: the text, and what to split on
  if (dst.type === 'fishhealth' && h === 'in:key') return { type: 'text', key: 'key', label: label('API key') }; // Fish Audio Health Check: the API key to check
  if (dst.type === 'strtransform' && h === 'in:text') return { type: 'text', key: 'text', label: label('text') }; // String Transformer: the text to change, and the map of rules
  if (dst.type === 'strtransform' && h === 'in:map') return { type: 'map', key: 'map', label: label('map') };
  if (dst.type === 'shellcmd' && h === 'in:cmd') return { type: 'text', key: 'text', label: label('command') };
  if (dst.type === 'mediasplit' && h.startsWith('in:')) { const sp = (dst.data?.splits || []).find((x) => `in:${x.id}` === h); return sp ? { type: 'text', key: 'text', split: sp, label: label(sp.name || 'split') } : null; }
  const fmt = h === 'input' ? INPUT_FORMATS[dst.type] : null;
  if (fmt) return fmt.kind === 'text' ? { type: 'text', key: 'text', fmt, label: nameOf(dst) } : { type: 'file', key: `file:${dst.type}`, fmt, label: nameOf(dst) };
  return null;
}
export function lockOf(project, v) {
  for (const e of project.edges) { if (e.source !== v.id || e.sourceHandle !== 'value') continue; const dst = project.nodes.find((n) => n.id === e.target); const i = dst && inputInfo(dst, e.targetHandle); if (i) return i; }
  return null;
}
const ALL_FILE_TYPES = [...new Set(Object.values(INPUT_FORMATS).flatMap((f) => f.types || []))];
const fmts = new Map(); // one object per shape: callers compare formats with ===
const pickFmt = (lock) => { const f = lock?.fmt; const dir = f?.dir || 'assets'; const pick = f?.pick || ['videos', 'assets', 'examples', 'transcripts', 'skills', 'global']; const types = f?.types || ALL_FILE_TYPES; const k = JSON.stringify([dir, pick, types]); if (!fmts.has(k)) fmts.set(k, { kind: 'file', label: 'Variable', field: 'value', ref: true, dir, pick, types }); return fmts.get(k); };
const TEXT_FMT = { kind: 'text', label: 'Variable', field: 'value' };
export function variableTarget(project, node, lock) {
  const t = lock?.type || varKind(node); const label = nameOf(node);
  if (t === 'file') return { kind: 'input', node, fmt: pickFmt(lock), label };
  if (t === 'text' || t === 'map' || t === 'list') return { kind: 'input', node, fmt: TEXT_FMT, label }; // a webhook / MCP parameter sets a map as its JSON text
  const values = (node.data?.choices || []).map(String).filter(Boolean);
  const opt = { key: 'value', label: 'Value', kind: t === 'choice' ? 'enum' : t, field: 'value', hint: `The value of the Variable “${label}”`, ...(t === 'choice' ? (lock?.source ? { source: lock.source } : { values }) : {}), ...(t === 'number' && lock?.opt?.min != null ? { min: lock.opt.min, max: lock.opt.max } : {}) };
  return { kind: 'option', node, opt, label };
}
// the values a Variable may take (for its dropdown): a choice -> the locked input's list (live) or its own; a file -> the existing files
const LIVE_SOURCES = /^(voices|tones|efforts|ratios|models:[\w-]+)$/;
export async function variableChoices(project, node, canvasSource = '') {
  let lock = lockOf(project, node);
  if (canvasSource && LIVE_SOURCES.test(canvasSource) && (!lock || lock.type !== 'choice')) lock = { type: 'choice', key: `choice:${canvasSource}`, source: canvasSource, label: null }; // wired on the canvas, not saved yet
  else if (canvasSource.startsWith('file:') && (!lock || lock.key !== canvasSource)) { // a file input wired on the canvas, not saved yet (file:<node type>, or file:* for an Outgoing Webhook input)
    const f = INPUT_FORMATS[canvasSource.slice(5)];
    if (canvasSource === 'file:*' || (f && f.kind !== 'text')) lock = { type: 'file', key: canvasSource, fmt: canvasSource === 'file:*' ? undefined : f, label: null };
  }
  const type = lock?.type || varKind(node); const base = { type, locked: !!lock, lockLabel: lock?.label || null };
  if (type === 'choice') { if (!lock?.source) return { ...base, values: (node.data?.choices || []).map(String).filter(Boolean) }; const c = await choicesFor(project.id, { kind: 'enum', source: lock.source }); return { ...base, values: c.values, note: c.note }; }
  if (type === 'file') return { ...base, values: fileChoices(project.id, pickFmt(lock)) };
  return { ...base, values: null };
}
// stored value of a choice (some lists show one thing and store another: "default" voice = "", "neutral" tone = "")
function mapChoice(pid, o, v) {
  if (o.source === 'voices') return v === 'default' ? '' : v;
  if (o.source === 'tones') return v === 'neutral' ? '' : tones(pid).get(v) ?? v;
  if (o.source === 'ratios') return v === 'source' ? '' : v;
  if (o.source === 'fish-voices') return fishVoiceId(v);
  return v;
}
// Push every Variable's value into the inputs its "value" port is wired to (a value that is empty leaves the input as it is). Inside engine.mutate() or on a draft.
export function syncVariables(project, touch = () => {}) {
  for (const v of project.nodes) {
    if (v.type !== 'variable') continue; const raw = v.data?.value; const s = raw == null ? '' : String(raw);
    for (const e of project.edges) {
      if (e.source !== v.id || e.sourceHandle !== 'value') continue;
      const dst = project.nodes.find((n) => n.id === e.target); const info = dst && inputInfo(dst, e.targetHandle); if (!info) continue;
      const before = JSON.stringify(dst.data);
      if (info.opt) {
        const o = info.opt; let stored;
        if (o.kind === 'number') { const x = Number(s); if (!s.trim() || !Number.isFinite(x)) continue; stored = o.integer ? x : o.min != null && x < o.min ? o.min : o.max != null && x > o.max ? o.max : x; } // a whole-number input keeps the value as it is (2.5, 0): the tool refuses it with a clear message instead of silently rounding or clamping it
        else if (o.kind === 'boolean') stored = raw === true || s === 'true';
        else if (!s.trim()) continue; else stored = o.kind === 'enum' ? mapChoice(project.id, o, s) : s;
        applyValue(dst, { kind: 'option' }, o, stored);
      } else if (info.split) { if (s.trim()) dst.data.splits = (dst.data.splits || []).map((x) => (x.id === info.split.id ? { ...x, range: s } : x)); }
      else if (info.fmt?.kind === 'text') { if (s.trim()) applyValue(dst, { kind: 'text' }, info.fmt, s); }
      else if (info.fmt?.kind === 'file') { if (s.trim()) applyValue(dst, { kind: 'pick' }, info.fmt, [info.fmt.list || info.fmt.ref ? s : s.replace(/^(videos|transcripts)\//, '')]); }
      if (JSON.stringify(dst.data) !== before) touch(dst.id);
    }
  }
}
