import { hfSource } from './hyperframes/index.js';
// Flow engine: everything that happens BETWEEN ToolBox nodes, on the server, so it works with the browser closed.
//   data wires     tool "output" -> sub-node "input": a finished tool REPLACES the content of the wired sub-nodes (or makes a new one if none is wired);
//                  the ToolBox nodes those sub-nodes are attached to then start by themselves (rules in AUTO below)
//   trigger wires  "On Finish" / "On Fail" (and the webhook's "On Receive") -> a tool's "Trigger", or Start's "Preview" / "Render" trigger
//   loops          every chain remembers which tools already ran in it (lineage): a tool never restarts itself or an earlier one
//   busy           an input that changes while its tool runs queues exactly one restart
// The editor keeps working on its own copy of project.json: every server-side change bumps `rev` and marks the nodes it touched
// (`engineTouched`), and the editor's next save keeps the engine's version of those nodes (see saveClientProject).
import { agentEngine, templateAgents, nodeEngine } from './engines.js';
import fs from 'node:fs';
import path from 'node:path';
import { getProject, saveProject, projectDir } from './storage.js';
import { dropStaleHfWrappers } from './hyperframes/index.js';
import { writeJson, inDir } from './fsx.js';
import { startRun, onRunEnd, listRuns, cancelRun } from './runs.js';
import { executors } from './executors/index.js';
import { isTool, attachmentsOf, sourceMediaOf, outputTargets, ATTACH_LABEL, nodeTitle, isTriggerEdge, CK_PREVIEW, CK_RENDER } from './graph.js';
import { listTools as listScripts } from './tools.js';
import { getTool as getToolbox } from './toolbox.js';
import { listAgents } from './agents.js';
import { restProfiles, profileEngine } from './voicebox.js';
import { readItems } from '../routes/transcript.js';
import { sceneFile } from './history.js';
import { logEvent } from './log.js';
import { recordFire, recordNode } from './progressgraph.js';
import { setLastError } from './placeholders.js';
import { delaySeconds } from './executors/delay.js';
import { shellCommandOf } from './executors/shellcmd.js';
import { SPLIT_PREFIX, TSPLIT_PREFIX, normalizeSplits } from './mediasplit.js';
import { normalizeTSplits } from './transcriptsplit.js';
import { syncVariables } from './fieldtargets.js';
import { syncLinks } from './links.js';
import { mergeSources } from './executors/mediamerge.js';
import { injectorTranscript } from './executors/mediainject.js';
import { syncInputs } from './executors/actionsync.js';
import { wpmInputs } from './executors/wpm.js';
import { narrationNode } from './executors/vdesktop.js';
import { modTranscript } from './executors/transmod.js';
import { checkModulation } from './transmod.js';
import { takeStash } from './executors/base64.js';
import { pullSource } from './executors/framepuller.js';
import { transformInputs } from './executors/strtransform.js';
import { missingPort } from './executors/iterate.js';
import { splitInputs } from './executors/strsplit.js';
import { repeatMissing } from './executors/repeat.js';
import { hooks as iterHooks, signalIteration, ITERATORS } from './iterator.js';
import { sampleSources, voiceNameOf } from './executors/fishprofile.js';
import { validVoice } from './executors/fishclone.js';
import { MAX_SAMPLES } from './fish.js';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const projFile = (pid) => path.join(projectDir(pid), 'project.json');

// ---- events shown as toasts by the editor
const events = new Map(); let evSeq = 1;
export function note(pid, title, body, kind = 'info') { const l = events.get(pid) || []; l.push({ id: evSeq++, ts: Date.now(), title, body, kind }); events.set(pid, l.slice(-60)); }
export const engineState = (pid, since = 0) => ({ rev: getProject(pid).rev || 0, last: evSeq - 1, events: (events.get(pid) || []).filter((e) => e.id > since) });

// ---- safe read-modify-write of project.json (synchronous: nothing can interleave inside fn)
export function mutate(pid, fn) {
  const cur = getProject(pid); const draft = structuredClone(cur); const touched = new Set();
  const res = fn(draft, (id) => touched.add(id));
  if ([...touched].some((id) => draft.nodes?.find((n) => n.id === id)?.type === 'variable')) syncVariables(draft, (id) => touched.add(id)); // a Variable changed (webhook / MCP): push it into its inputs
  if ([...touched].some((id) => ['media', 'transcript'].includes(draft.nodes?.find((n) => n.id === id)?.type))) syncLinks(draft, (id) => touched.add(id)); // a delivered Media / Transcript: its Video node takes it now (a preview may start next)
  if (!touched.size && !draft._force) return res;
  delete draft._force; const rev = (cur.rev || 0) + 1;
  const et = { ...(cur.engineTouched || {}) }; for (const id of touched) et[id] = rev;
  for (const k of Object.keys(et)) if (et[k] < rev - 200) delete et[k];
  writeJson(projFile(pid), { ...draft, rev, engineTouched: et, updatedAt: new Date().toISOString() });
  return res;
}
// The editor saves its whole project. If the engine changed nodes after the revision the editor started from, the engine's version of those nodes wins.
export function saveClientProject(pid, body) {
  const cur = getProject(pid); const { baseRev, ...data } = body || {}; let merged = false;
  if (baseRev != null && Number(baseRev) < (cur.rev || 0) && Array.isArray(data.nodes)) {
    const touched = cur.engineTouched || {}; const b = Number(baseRev);
    const nodes = data.nodes.map((n) => (touched[n.id] > b ? cur.nodes.find((x) => x.id === n.id) || n : n));
    for (const id of Object.keys(touched)) if (touched[id] > b && !nodes.some((n) => n.id === id)) { const sn = cur.nodes.find((x) => x.id === id); if (sn?.data?.madeBy) nodes.push(sn); } // nodes the engine created
    data.nodes = nodes; merged = true;
  }
  // Variables push their values into the inputs they are wired to IN THIS SAME WRITE: a second write would bump the revision behind the
  // editor's back (its next save would then look stale and lose its edits to the merge above) and make it refetch / rebuild the preview.
  const rev = (cur.rev || 0) + 1; const synced = new Set();
  if (Array.isArray(data.nodes) && Array.isArray(data.edges)) { const draft = structuredClone({ ...cur, ...data }); syncVariables(draft, (id) => synced.add(id));
    // a Variable that changed a Media / Transcript node: its Video node takes the new file now (as mutate() does for deliveries)
    if ([...synced].some((id) => ['media', 'transcript'].includes(draft.nodes.find((n) => n.id === id)?.type))) syncLinks(draft, (id) => synced.add(id));
    data.nodes = draft.nodes; }
  const et = { ...(cur.engineTouched || {}) }; for (const id of synced) et[id] = rev; // other editors with an older base get the synced values
  const next = saveProject(pid, { ...data, rev, engineTouched: et });
  try { dropStaleHfWrappers(next, projectDir(pid)); } catch { /* best effort: ensureHyperframes repeats it before previews and renders */ } // an engine switched away from HyperFrames
  return { ...next, merged, synced: next.nodes.filter((n) => synced.has(n.id)) };
}

// ---- delivery of a tool result
const REPLACE_KEYS = { media: ['file', 'in', 'out', 'filterFrom', 'label', 'alpha'], transcript: ['file'], context: ['text', 'urls', 'images', 'label'], assets: ['files'], template: ['code', 'lang', 'durationSec', 'mode', 'use', 'static'] };
export function deliver(pid, toolId, type, data, slot, msg, handle) { // slot: unused (kept so the callers keep their shape). Every node wired to the output port is replaced: a word-level and a plain transcript are never told apart by what the node held before
  let replaced = []; let screenHit = 0;
  mutate(pid, (p, touch) => {
    const screens = outputTargets(p.nodes, p.edges, toolId, 'previewscreen'); // a Preview Screen wired to the output port shows what the tool made (no new node)
    const shown = type === 'media' && data.file ? { ref: `videos/${data.file}`, label: String(data.file).split('/').pop(), in: data.in, out: data.out, alpha: data.alpha } : type === 'assets' && data.files?.[0] ? { ref: data.files[0], label: String(data.files[0]).split('/').pop() } : null;
    if (screens.length && shown) { for (const n of screens) { n.data = { ...n.data, shown }; touch(n.id); } screenHit = screens.length; }
    let hits = handle ? p.nodes.filter((n) => n.type === type && p.edges.some((g) => g.source === toolId && g.sourceHandle === handle && g.target === n.id)) : outputTargets(p.nodes, p.edges, toolId, type); // handle: a tool's own extra output port (the Fish Voice Clone's transcript dot)
    if (!hits.length && (type === 'assets' || p.nodes.find((n) => n.id === toolId)?.type === 'recorder')) { const ex = p.nodes.find((n) => n.type === type && n.data?.madeBy === toolId); if (ex) hits = [ex]; } // GLB Maker / Recorder: later versions swap the file in the same node (take after take must not pile up nodes)
    if (!hits.length && screenHit) return; // only a Preview Screen was wired: it has the picture, no extra node
    if (hits.length) {
      // A Media node that takes a NEW file also drops what described the old one (a Chroma Key it was keyed by, a split label, alpha):
      // those keys are cleared unless the tool sent them. Other types keep the keys the tool did not send.
      const keep = Object.fromEntries((REPLACE_KEYS[type] || Object.keys(data)).filter((k) => k in data || type === 'media').map((k) => [k, data[k]]));
      for (const n of hits) { Object.assign(n.data, keep); touch(n.id); } replaced = hits.map((n) => n.id); return;
    }
    const tool = p.nodes.find((n) => n.id === toolId); if (!tool) return;
    const k = p.nodes.filter((n) => n.data?.madeBy === toolId).length; let id = `${toolId}-out-${type}-${Date.now().toString(36)}`; for (let u = 2; p.nodes.some((n) => n.id === id); u++) id = `${toolId}-out-${type}-${Date.now().toString(36)}-${u}`; // two outputs of one run (media + transcript) must never share an id
    p.nodes.push({ id, type, position: { x: tool.position.x + 300, y: tool.position.y + k * 130 }, data: { ...data, madeBy: toolId } }); touch(id);
  });
  if (screenHit && !replaced.length) note(pid, 'Preview Screen updated', `It now shows the tool's output (${screenHit} screen${screenHit > 1 ? 's' : ''}).`);
  else if (replaced.length) note(pid, `${ATTACH_LABEL[type]} node${replaced.length > 1 ? 's' : ''} updated`, `The tool's output replaced the content of ${replaced.length} connected node${replaced.length > 1 ? 's' : ''}.`);
  else note(pid, `New ${ATTACH_LABEL[type]} node`, msg || 'Connect it where you need it.');
  return replaced;
}

// A value for the Variable(s) wired to a tool's output port (Script Writer: the script, text; Arithmetic Operator: the result, number).
// mutate() then pushes it through their give ports (e.g. into a VoiceBox's Script input) before On Finish fires.
// Nothing wired: one Variable of the tool's own, made once and wired to the output. `own` = data to keep on the tool itself.
export function deliverVariable(pid, toolId, value, { type = 'text', title = 'Value', own = {}, quiet = false, extra = {}, handle = 'output', at } = {}) { // handle: a tool's own extra output port; at: where a new Variable goes, relative to the tool
  let made = false; let n = 0;
  mutate(pid, (p, touch) => {
    const tool = p.nodes.find((x) => x.id === toolId); if (!tool) return;
    tool.data = { ...tool.data, ...own }; touch(tool.id);
    let hits = handle === 'output' ? outputTargets(p.nodes, p.edges, toolId, 'variable') : p.nodes.filter((x) => x.type === 'variable' && p.edges.some((g) => g.source === toolId && g.sourceHandle === handle && g.target === x.id));
    if (!hits.length) {
      let v = p.nodes.find((x) => x.type === 'variable' && x.data?.madeBy === toolId);
      if (!v) { v = { id: `${toolId}-var-${Date.now().toString(36)}`, type: 'variable', position: { x: tool.position.x + (at?.x ?? 400), y: tool.position.y + (at?.y ?? 0) }, data: { title, type, value: '', madeBy: toolId } }; p.nodes.push(v); made = true; }
      if (!p.edges.some((e) => e.target === v.id && e.targetHandle === 'input')) p.edges.push({ id: `e-${toolId}-${handle === 'output' ? 'out' : handle}-${v.id}`, source: toolId, sourceHandle: handle, target: v.id, targetHandle: 'input' });
      hits = [v];
    }
    for (const v of hits) { v.data = { ...v.data, ...extra, type, value: type === 'number' ? String(value) : value }; touch(v.id); n++; }
  });
  if (made) note(pid, `New Variable: ${title}`, 'The value is in a new Variable node: wire its give port where it is needed.');
  else if (!quiet) note(pid, `${title} delivered`, `It replaced the value of ${n} Variable${n === 1 ? '' : 's'} (and whatever their give port feeds).`);
}

// Splitters (Media Splitter, Transcript Splitter) deliver IN/OUT markers on the SAME file, never copies: each output goes into the node wired to its port
// (replacing its file + markers); a port with nothing wired gets a NEW node of that type, wired to it.
const k0 = (ports, id) => Math.max(0, ports.indexOf(id));
function putMarked(p, touch, tool, ports, o, { handle, type, data, x, count, noNew }) {
  const targets = p.edges.filter((e) => e.source === tool.id && e.sourceHandle === handle).map((e) => p.nodes.find((n) => n.id === e.target)).filter((n) => n?.type === type);
  if (targets.length) { for (const n of targets) { n.data = { ...n.data, ...data }; touch(n.id); count.updated++; } return; }
  if (p.edges.some((e) => e.source === tool.id && e.sourceHandle === handle)) return; // wired to something else (e.g. a Media Splitter's timing input): no extra node
  if (noNew) return; // the user wired outputs to their own nodes: the rest of the ports are left alone, nothing is added to the canvas
  const id = `${tool.id}-${type === 'media' ? 'split' : 'tsplit'}-${o.id}`;
  if (!p.nodes.some((n) => n.id === id)) p.nodes.push({ id, type, position: { x: tool.position.x + x, y: tool.position.y + k0(ports, o.id) * 110 }, data: { ...data, madeBy: tool.id } });
  else Object.assign(p.nodes.find((n) => n.id === id).data, data);
  if (!p.edges.some((e) => e.source === tool.id && e.sourceHandle === handle)) p.edges.push({ id: `e-${id}`, source: tool.id, sourceHandle: handle, target: id, targetHandle: 'input' });
  touch(id); count.made++;
}
// Chroma Key: each attached Media node has a Preview port (the same file + IN/OUT, tagged "filterFrom" so it is keyed live) and a Render port (the burned
// transparent file; "alpha" tells the timeline to read it with its alpha, filterFrom is dropped so it is never keyed twice). The wired Media node is replaced.
export function deliverChroma(pid, toolId, outputs, which) {
  let n = 0;
  mutate(pid, (p, touch) => {
    for (const o of outputs) {
      const handle = `${which === 'render' ? CK_RENDER : CK_PREVIEW}${o.id}`;
      const targets = p.edges.filter((e) => e.source === toolId && e.sourceHandle === handle).map((e) => p.nodes.find((x) => x.id === e.target)).filter((x) => x?.type === 'media');
      const data = which === 'render' ? { file: o.file, in: undefined, out: undefined, filterFrom: undefined, alpha: true } : { file: o.file, in: o.in, out: o.out, filterFrom: o.filterFrom, alpha: undefined };
      for (const t of targets) { t.data = { ...t.data, ...data }; touch(t.id); n++; }
    }
  });
  note(pid, which === 'render' ? 'Chroma Key burned' : 'Chroma Key preview ready', n ? `${n} Media node${n === 1 ? '' : 's'} ${which === 'render' ? 'now hold the keyed transparent video' : 'updated (keyed live in the preview)'}.` : `Nothing is wired to the ${which === 'render' ? 'Render' : 'Preview'} ports.`);
}
export function deliverSplits(pid, toolId, outputs) {
  const count = { updated: 0, made: 0 };
  mutate(pid, (p, touch) => {
    const tool = p.nodes.find((n) => n.id === toolId); if (!tool) return;
    const ports = normalizeSplits(tool.data?.splits).map((s) => s.id);
    // Nodes an earlier run made for splits that were deleted since go away (as in the Transcript Splitter), unless wired to anything else.
    const pre = [`${toolId}-split-`, `${toolId}-tsplit-`]; const keep = new Set([...ports, ...outputs.map((o) => o.id)]);
    const stale = p.nodes.filter((n) => n.data?.madeBy === toolId && pre.some((x) => n.id.startsWith(x) && !keep.has(n.id.slice(x.length)))
      && !p.edges.some((e) => (e.source === n.id || e.target === n.id) && e.source !== toolId));
    if (stale.length) { p._force = true; const ids = new Set(stale.map((n) => n.id)); p.nodes = p.nodes.filter((n) => !ids.has(n.id)); p.edges = p.edges.filter((e) => !ids.has(e.source) && !ids.has(e.target)); }
    // Media ports the USER wired (to a node this tool did not make): those nodes get the results and no extra media node is added for the other ports.
    // Transcript ports: when a split's timing came from a Transcript node wired to its input, no Transcript node is added. When it came from typed numbers (from-to) with a
    // Transcript attached, every split whose transcript output is not wired to a Transcript node gets one, wired from that output.
    const own = new Set(p.nodes.filter((n) => n.data?.madeBy === toolId).map((n) => n.id));
    const noNew = p.edges.some((e) => e.source === toolId && (String(e.sourceHandle).startsWith(SPLIT_PREFIX) || String(e.sourceHandle).startsWith(TSPLIT_PREFIX)) && !own.has(e.target));
    for (const o of outputs) {
      putMarked(p, touch, tool, ports, o, { handle: `${SPLIT_PREFIX}${o.id}`, type: 'media', x: 340, count, noNew, data: { file: o.file, in: o.in, out: o.out, label: o.name, filterFrom: o.filterFrom, keyedVia: o.filterFrom ? tool.id : undefined } }); // keyedVia: the key came from the splitter's source (graph.js mediaFilterOf)
      if (o.transcript) putMarked(p, touch, tool, ports, o, { handle: `${TSPLIT_PREFIX}${o.id}`, type: 'transcript', x: 640, count, noNew: !!o.transcript.fromInput, data: { file: o.transcript.file, in: o.transcript.in, out: o.transcript.out, label: o.name } });
    }
  });
  note(pid, 'Media Splitter finished', `${outputs.length} split${outputs.length === 1 ? '' : 's'} marked on the same file (nothing was copied)${count.updated ? `; ${count.updated} node${count.updated === 1 ? '' : 's'} updated` : ''}${count.made ? `; ${count.made} new node${count.made === 1 ? '' : 's'} added` : ''}.`);
}
// Transcript Splitter finished: one Transcript node per split (same transcript file, its own IN/OUT), wired from the split's port.
export function deliverTranscriptSplits(pid, toolId, outputs) {
  const count = { updated: 0, made: 0 };
  mutate(pid, (p, touch) => {
    const tool = p.nodes.find((n) => n.id === toolId); if (!tool) return; const ports = outputs.map((o) => o.id);
    // Nodes an earlier run made for splits that no longer exist (e.g. a "rest" that was recomputed) go away, unless wired to anything else.
    const stale = p.nodes.filter((n) => n.data?.madeBy === toolId && n.id.startsWith(`${toolId}-tsplit-`) && !ports.includes(n.id.slice(`${toolId}-tsplit-`.length))
      && !p.edges.some((e) => (e.source === n.id || e.target === n.id) && e.source !== toolId));
    if (stale.length) { p._force = true; const ids = new Set(stale.map((n) => n.id)); p.nodes = p.nodes.filter((n) => !ids.has(n.id)); p.edges = p.edges.filter((e) => !ids.has(e.source) && !ids.has(e.target)); }
    // outputs the USER wired (to a node this tool did not make): those nodes get the results and no new node is added for the other ports
    const own = new Set(p.nodes.filter((n) => n.data?.madeBy === toolId).map((n) => n.id));
    const noNew = p.edges.some((e) => e.source === toolId && String(e.sourceHandle).startsWith(SPLIT_PREFIX) && !own.has(e.target));
    for (const o of outputs) putMarked(p, touch, tool, ports, o, { handle: `${SPLIT_PREFIX}${o.id}`, type: 'transcript', x: 340, count, noNew, data: { file: o.file, in: o.in, out: o.out, label: o.name, ...(o.title ? { chapter: o.title } : {}) } });
  });
  note(pid, 'Transcript Splitter finished', `${outputs.length} split${outputs.length === 1 ? '' : 's'} marked on the same transcript${count.updated ? `; ${count.updated} node${count.updated === 1 ? '' : 's'} updated` : ''}${count.made ? `; ${count.made} new Transcript node${count.made === 1 ? '' : 's'} added` : ''}.`);
}

// Presentation as Template finished: ONE Assets node with every extracted visual selected, and ONE Examples node per slide (its picture).
// Replaces, in this order: nodes wired to the tool's output (an Examples node already holding slide N gets slide N again; other wired Examples
// nodes take the remaining slides in order), then the nodes an earlier run of this tool made. Anything else is created beside the tool.
export function deliverDeck(pid, toolId, meta) {
  const files = (meta.assets || []).map((a) => a.file); const slides = meta.slides || []; let made = 0; let replaced = 0;
  mutate(pid, (p, touch) => {
    const tool = p.nodes.find((n) => n.id === toolId); if (!tool) return;
    tool.data.slides = slides.length; tool.data.visuals = files.length; touch(tool.id); // shown on the node
    const wired = outputTargets(p.nodes, p.edges, toolId); const own = p.nodes.filter((n) => n.data?.madeBy === toolId);
    const t = Date.now().toString(36); const x0 = tool.position.x + 400; const y0 = tool.position.y;
    const put = (type, data, pos, n) => { if (n) { Object.assign(n.data, data); replaced++; touch(n.id); return n; }
      const id = `${toolId}-${type}-${t}${made++}`; p.nodes.push({ id, type, position: pos, data: { ...data, madeBy: toolId } }); touch(id); return null; };
    const asNode = wired.find((n) => n.type === 'assets') || own.find((n) => n.type === 'assets');
    put('assets', { files }, { x: x0, y: y0 }, asNode); if (asNode) for (const n of wired.filter((w) => w.type === 'assets' && w !== asNode)) { n.data.files = files; touch(n.id); }
    const pool = [...wired.filter((n) => n.type === 'examples'), ...own.filter((n) => n.type === 'examples' && !wired.includes(n))]; const taken = new Set();
    slides.forEach((s, i) => {
      let n = pool.find((x) => !taken.has(x) && x.data?.slide === s.index) || pool.find((x) => !taken.has(x) && wired.includes(x) && x.data?.slide == null) || pool.find((x) => !taken.has(x) && !wired.includes(x) && !slides.some((o) => o.index === x.data?.slide));
      if (n) taken.add(n);
      put('examples', { files: [s.image], slide: s.index, slideTitle: s.title || '' }, { x: x0 + 280 * (1 + (i % 5)), y: y0 + 140 * Math.floor(i / 5) }, n);
    });
  });
  note(pid, 'Presentation as Template', `${files.length} visual${files.length === 1 ? '' : 's'} in an Assets node and ${slides.length} slide${slides.length === 1 ? '' : 's'} as Examples nodes${replaced ? ` (${replaced} existing node${replaced === 1 ? '' : 's'} updated)` : ''}. Attach them to a Video or Template Generator node.`);
}

// ---- how each ToolBox node starts itself: the same run its own button starts, or { skip: reason }.
//      EVERY tool that can be started by another node must be listed here.
const pickModel = (id, node) => { const t = getToolbox(id); const models = t?.models || [{ id: 'haiku' }]; return models.some((m) => m.id === node.data?.model) ? node.data.model : (t?.defaultModel || models[0]?.id || 'haiku'); };
const atts = (p, node) => attachmentsOf(p, node.id);
const link = (s) => (String(s || '').match(/https?:\/\/\S+/) || [])[0];
export const AUTO = {
  // Transcript One-Way Modulator: a Transcript node in + a Modulation Value (a whole number >= 1) -> a coarser transcript
  transmod: async (p, node) => {
    const tf = modTranscript(p, node)?.data?.file; if (!tf) return { skip: 'no Transcript node (with a transcript file) is wired to its transcript input' };
    try { checkModulation(node.data?.modulation); } catch (e) { return { skip: e.message }; }
    return { kind: 'transmod', node: node.id };
  },
  transcribe: async (p, node) => {
    const media = atts(p, node).find((a) => a.type === 'media' && a.data?.file); const file = media?.data.file || node.data.file; if (!file) return { skip: 'it has no media' };
    const tools = listScripts(); const tool = tools.find((t) => t.id === 'transcribe') || tools.find((t) => /transcri/i.test(t.description || '')); if (!tool) return { skip: 'no transcription tool is installed' };
    const base = file.replace(/\.[^.]+$/, ''); const words = !!node.data.words && tools.some((t) => t.id === 'transcribe-words');
    // word-level on: ONLY <name>.words.srt is made (one transcription pass); off: the normal <name>.srt
    return words ? { kind: 'tool', tool: 'transcribe-words', node: node.id, file: `videos/${file}`, saveAs: `${base}.words.srt` }
      : { kind: 'tool', tool: tool.id, node: node.id, file: `videos/${file}`, saveAs: `${base}.srt` };
  },
  // an attached Transcript node (fed by a webhook / MCP / another tool) => the agent suggests the chapters AND the nodes are created; else the splits already marked are created
  transcriptsplit: async (p, node) => {
    const has = atts(p, node).some((a) => a.type === 'transcript' && a.data?.file);
    const unmarked = (node.data?.splits || []).some((s) => s?.planned && !(Number.isFinite(s.in) && Number.isFinite(s.out))); // defined splits still waiting for their timings
    if (has || (unmarked && node.data?.file)) return { kind: 'transcriptsplit', node: node.id, mode: 'auto', model: pickModel('transcriptsplit', node), effort: node.data.effort || undefined };
    return node.data?.file && normalizeTSplits(node.data?.splits).length ? { kind: 'transcriptsplit', node: node.id } : { skip: 'it has no transcript or no splits' };
  },
  mediainject: async (p, node) => (injectorTranscript(p, node)?.data?.file ? { kind: 'mediainject', node: node.id, ...(node.data.auto ? { model: pickModel('mediainject', node), effort: node.data.effort || undefined } : {}) } : { skip: 'no Transcript node is wired to its transcript input' }),
  mediamerge: async (p, node) => (mergeSources(p, node).length >= 2 ? { kind: 'mediamerge', node: node.id } : { skip: 'it needs at least 2 Media nodes (with a file) wired to its inputs' }),
  mediasplit: async (p, node) => {
    if (!sourceMediaOf(p, node.id).media && !node.data?.file) return { skip: 'it has no media' };
    return normalizeSplits(node.data?.splits).length ? { kind: 'mediasplit', node: node.id } : { skip: 'it has no splits' };
  },
  // Chroma Key: its Trigger hands the media to the Preview ports (keyed live, nothing rendered); its Render trigger burns the key into new transparent files
  chromakey: async (p, node, ctx = {}) => {
    const render = ctx.target === 'trigger-render'; const media = atts(p, node).filter((a) => a.type === 'media' && a.data?.file);
    if (!media.length) return { skip: 'it has no Media node attached' };
    if (render && !media.some((m) => p.edges.some((e) => e.source === node.id && e.sourceHandle === `${CK_RENDER}${m.id}`))) return { skip: 'no media has its Render output wired to a Media node' };
    return { kind: 'chromakey', node: node.id, mode: render ? 'render' : 'preview' };
  },
  autocut: async (p, node) => {
    const a = atts(p, node); const media = a.find((x) => x.type === 'media' && x.data?.file)?.data.file; const tr = a.find((x) => x.type === 'transcript' && x.data?.file)?.data.file;
    if (!media || !tr) return { skip: 'it needs a Media and a word-level Transcript' };
    let ok = false; try { const f = inDir(path.join(projectDir(p.id), 'transcripts'), tr); const r = readItems(f, fs.readFileSync(f, 'utf8')); ok = r.format === 'words' && r.items.length > 0; } catch { ok = false; }
    if (!ok) return { skip: 'the attached transcript is not word-level' };
    return { kind: 'autocut', node: node.id, model: pickModel('autocut', node), effort: node.data.effort || undefined };
  },
  research: async (p, node) => (atts(p, node).some((a) => ['prompt', 'context', 'transcript'].includes(a.type)) ? { kind: 'research', node: node.id, model: pickModel('research', node), effort: node.data.effort || undefined } : { skip: 'nothing is attached to it' }),
  webcontext: async (p, node) => {
    const url = (node.data.url || '').trim() || atts(p, node).filter((x) => x.type === 'context').map((x) => link(x.data?.urls)).find(Boolean); if (!url) return { skip: 'it has no link' };
    return { kind: 'webcontext', node: node.id, model: pickModel('webcontext', node), effort: node.data.effort || undefined, maxSteps: node.data.maxSteps || undefined };
  },
  glbmaker: async (p, node) => (atts(p, node).some((a) => ['prompt', 'context', 'transcript', 'examples'].includes(a.type)) ? { kind: 'glbmaker', node: node.id, model: pickModel('glbmaker', node), effort: node.data.effort || undefined } : { skip: 'nothing is attached to it' }),
  templategen: async (p, node) => {
    const agents = templateAgents(listAgents(), nodeEngine(node));
    return { kind: 'templategen', node: node.id, models: Object.fromEntries(agents.map((a) => [a.id, node.data.models?.[a.id] || a.defaultModel])), efforts: Object.fromEntries(agents.map((a) => [a.id, node.data.efforts?.[a.id] ?? '']).filter(([, v]) => EFFORTS.includes(v))) };
  },
  // VoiceBox only speaks: the script comes from its Script input (a Variable fed by a Script Writer) or is typed in its panel
  voicebox: async (p, node) => {
    const d = node.data; const text = (d.script || '').trim(); if (!text) return { skip: 'it has no script (wire a Script Writer\'s Variable to its Script input, or type one in its panel)' };
    const prof = (await restProfiles().catch(() => [])).find((x) => x.name === d.profile); const custom = profileEngine(prof) === 'qwen_custom_voice';
    return { kind: 'speech', node: node.id, profile: d.profile || '', importAudio: d.import !== false, instruct: custom ? (d.instruct || '').trim() : '', unloadAfter: d.unloadAfter !== false, deleteAfter: d.deleteAfter !== false && d.import !== false, fileName: (d.mediaName || '').trim(), text };
  },
  // Script Writer: Claude writes a narration script from what hangs below it (+ an optional node to narrate); it is delivered as a Variable
  scriptwriter: async (p, node) => {
    const d = node.data;
    if (!d.target && !atts(p, node).length && !(d.ctxNodes || []).length) return { skip: 'there is nothing to write the script from' };
    return { kind: 'narration', node: node.id, target: d.target || '', model: pickModel('scriptwriter', node), effort: d.effort || undefined, extraNodes: (d.ctxNodes || []).filter((x) => x !== d.target) };
  },
  // Fish Audio. Voice Profile: the samples wired to its inputs -> a voice on the account -> its ID as a text Variable.
  strsplit: async (p, node) => (splitInputs(p, node).text ? { kind: 'strsplit', node: node.id } : { skip: 'no Variable is wired to its text input' }),
  repeat: async (p, node) => { const m = repeatMissing(p, node); return m ? { skip: m } : { kind: 'repeat', node: node.id }; },
  listiter: async (p, node) => { const m = missingPort(p, node); return m ? { skip: m } : { kind: 'iterate', node: node.id }; },
  mapiter: async (p, node) => { const m = missingPort(p, node); return m ? { skip: m } : { kind: 'iterate', node: node.id }; },
  fishhealth: async (_p, node) => ({ kind: 'fishhealth', node: node.id }),
  strtransform: async (p, node) => { const i = transformInputs(p, node); return !i.text ? { skip: 'no Variable is wired to its text input' } : !i.map ? { skip: 'no map Variable is wired to its map input' } : { kind: 'strtransform', node: node.id }; },
  fishprofile: async (p, node) => { const n = sampleSources(p, node).length; return !n ? { skip: 'no Media node (with an audio file) is wired to its sample inputs' } : n > MAX_SAMPLES ? { skip: `Fish Audio takes at most ${MAX_SAMPLES} samples` } : { kind: 'fishprofile', node: node.id }; },
  // Voice Clone: speaks the script (its Script input) in the voice (its Voice ID input), saved as a Media node
  fishclone: async (p, node) => {
    const d = node.data; const text = (d.script || '').trim(); const voice = (d.voice || '').trim();
    if (!text) return { skip: 'it has no script (wire a Variable holding it to its Script input, or type one in its panel)' };
    if (!voice) return { skip: 'it has no voice ID (wire the Variable a Fish Voice Profile outputs to its Voice ID input, or pick a voice in its panel)' };
    if (!validVoice(voice)) return { skip: 'its voice ID is not a Fish Audio voice ID' };
    return { kind: 'fishclone', node: node.id, text, voice, model: d.model || '', format: d.format || '', fileName: (d.mediaName || '').trim(), srt: d.srt === true || d.srt === 'true', temperature: d.temperature, topP: d.topP };
  },
  // Fish Scripting Agent: Claude adds the Fish Audio tags ([break], <slow> ...) to the script on its Script input; delivered as a Variable
  agentnode: async (p, node) => ((node.data?.task || '').trim() ? { kind: 'agentnode', node: node.id, model: pickModel('agentnode', node), effort: node.data.effort || undefined } : { skip: 'it has no task (wire a text Variable to its Task input, or type one in its panel)' }),
  // Screencast Scripting Agent: a fact-checked voiceover that can be performed on screen. Virtual Desktop Agent: records itself following the speech's
  // transcript (or doing its Prompt's task). Action Sync: lines the recording up with the speech. WPM Calculator: how fast a voice speaks.
  screencast: async (p, node) => ((node.data?.script || '').trim() || atts(p, node).some((a) => (a.type === 'prompt' || a.type === 'context') && String(a.data?.text || '').trim()) ? { kind: 'screencast', node: node.id, model: pickModel('screencast', node), effort: node.data?.effort || undefined } : { skip: 'it has no script and no Prompt node (saying what to show)' }),
  wpm: async (p, node) => { const i = wpmInputs(p, node); return !i.media?.data?.file ? { skip: 'no Media node (with a file) is wired to its media input' } : !i.transcript?.data?.file ? { skip: 'no Transcript node (with a file) is wired to its transcript input' } : { kind: 'wpm', node: node.id }; },
  vdesktop: async (p, node) => { const t = narrationNode(p, node); if (t && !t.data?.file) return { skip: 'the Transcript node on its transcript input has no file yet' }; return t || atts(p, node).some((a) => (a.type === 'prompt' || a.type === 'context') && String(a.data?.text || '').trim()) ? { kind: 'vdesktop', node: node.id, model: pickModel('vdesktop', node), effort: node.data?.effort || undefined } : { skip: 'no narration Transcript is wired to it and no Prompt node (saying what to do on screen) is attached' }; },
  actionsync: async (p, node) => { const i = syncInputs(p, node); return !i.recording?.data?.file ? { skip: 'no Media node (with the recording) is wired to its recording input' } : !i.speech?.data?.file ? { skip: 'no Media node (with the speech) is wired to its speech input' } : !(node.data?.actions || '').trim() ? { skip: 'no action list is wired to its Actions input' } : { kind: 'actionsync', node: node.id }; },
  fishscript: async (p, node) => ((node.data?.script || '').trim() ? { kind: 'fishscript', node: node.id, model: pickModel('fishscript', node), effort: node.data.effort || undefined } : { skip: 'it has no script (wire a Variable holding it to its Script input, or type one in its panel)' }),
  outwebhook: async (p, node, ctx = {}) => ((node.data?.url || '').trim() ? { kind: 'outwebhook', node: node.id, event: ctx.event || 'manual', source: ctx.source || '' } : { skip: 'it has no URL' }),
  compare: async (p, node) => ({ kind: 'compare', node: node.id }),
  arithmetic: async (p, node) => ({ kind: 'arithmetic', node: node.id }),
  setvalue: async (p, node) => ({ kind: 'setvalue', node: node.id }),
  randomnumber: async (p, node) => ({ kind: 'randomnumber', node: node.id }),
  framepuller: async (p, node) => (pullSource(p, node) ? { kind: 'framepuller', node: node.id } : { skip: 'its input is not wired to the Finish node\'s Preview port or a Video node\'s right-hand connection' }),
  base64enc: async (p, node) => (p.edges.some((e) => e.target === node.id && e.targetHandle === 'in:src') ? { kind: 'base64enc', node: node.id } : { skip: 'nothing is wired to its input' }),
  base64dec: async (p, node) => (p.edges.some((e) => e.target === node.id && e.targetHandle === 'in:json') ? { kind: 'base64dec', node: node.id } : { skip: 'no Variable is wired to its input' }),
  delay: async (p, node) => (delaySeconds(node.data) ? { kind: 'delay', node: node.id } : { skip: 'it has no delay set' }),
  shellcmd: async (p, node) => { const { command } = shellCommandOf(p.id, node); return command ? { kind: 'shellcmd', node: node.id } : { skip: 'it has no command' }; },
  pptx: async () => ({ skip: 'turning a deck into video nodes is done from its panel' }),
  pptemplate: async (p, node) => (node.data?.file ? { kind: 'pptemplate', node: node.id, file: `assets/${node.data.file}` } : { skip: 'it has no presentation file' }),
};
// run kinds that mean "this tool finished its job" (for On Finish / On Fail)
const FINISH_KINDS = { transmod: ['transmod'], setvalue: ['setvalue'], randomnumber: ['randomnumber'], framepuller: ['framepuller'], base64enc: ['base64enc'], base64dec: ['base64dec'], voicebox: ['speech'], scriptwriter: ['narration'], transcribe: ['tool'], autocut: ['autocut', 'autocutcut'], research: ['research'], webcontext: ['webcontext'], glbmaker: ['glbmaker'], templategen: ['templategen'], pptx: ['pptx'], pptemplate: ['pptemplate'], outwebhook: ['outwebhook'], shellcmd: ['shellcmd'], delay: ['delay'], mediasplit: ['mediasplit'], mediamerge: ['mediamerge'], mediainject: ['mediainject'], transcriptsplit: ['transcriptsplit'], arithmetic: ['arithmetic'], chromakey: ['chromakey'], fishprofile: ['fishprofile'], fishclone: ['fishclone'], fishscript: ['fishscript'], agentnode: ['agentnode'], vdesktop: ['vdesktop'], screencast: ['screencast'], wpm: ['wpm'], actionsync: ['actionsync'], strtransform: ['strtransform'], fishhealth: ['fishhealth'], listiter: ['iterate'], mapiter: ['iterate'], repeat: ['repeat'], strsplit: ['strsplit'] };
const FAIL_KINDS = FINISH_KINDS;

// Startup Trigger: one startup chain at a time. A chain counts as running while a run it started (directly or through Delays / Comparisons) is live, or did something in the last 5 s (the gap between two runs of a loop).
const STARTUP = 'startup'; const startupAt = new Map();
export function fireStartup(pid) {
  let p; try { p = getProject(pid); } catch { return false; }
  const nodes = p.nodes.filter((n) => n.type === 'startup'); if (!nodes.length) return false;
  if (Date.now() - (startupAt.get(pid) || 0) < 5000 || listRuns(pid, { status: 'running' }).some((r) => (lineageOf.get(r.id) || []).includes(STARTUP))) return false;
  startupAt.set(pid, Date.now());
  for (const n of nodes) fire(pid, n.id, 'finish', [STARTUP, n.id]);
  return true;
}
const lineageOf = new Map(); const pending = new Map();
// Work started under a List / Map Iterator's "Next" carries the marker "iter:<run>:<item>" in its lineage. `inflight` counts that work (runs not yet through
// their own On Finish / On Fail handling, and starts waiting for a busy tool), so the iterator knows when the whole chain behind Next has ended.
const inflight = new Map(); const idle = new Map();
const markersOf = (lineage) => (lineage || []).filter((x) => typeof x === 'string' && x.startsWith('iter:'));
const hold = (lineage) => { for (const m of markersOf(lineage)) inflight.set(m, (inflight.get(m) || 0) + 1); };
const release = (lineage) => { for (const m of markersOf(lineage)) { const n = (inflight.get(m) || 0) - 1; if (n > 0) { inflight.set(m, n); continue; } inflight.delete(m); const w = idle.get(m); idle.delete(m); w?.forEach((cb) => { try { cb(); } catch { /* the waiter is gone */ } }); } };
const failures = new Map(); // a run that failed under a Repeat's marker: its error, for the loop to report (read once, then forgotten)
iterHooks.takeFailure = (marker) => { const f = failures.get(marker); failures.delete(marker); return f; };
iterHooks.whenIdle = (marker, cb) => { if (!(inflight.get(marker) > 0)) return cb(); (idle.get(marker) || idle.set(marker, new Set()).get(marker)).add(cb); };
iterHooks.lineageOf = (runId) => lineageOf.get(runId);
iterHooks.fire = (pid, id, handle, lineage) => fire(pid, id, handle, lineage);
iterHooks.setValues = (pid, nodeId, vars, patch) => { try { mutate(pid, (p, touch) => { for (const x of vars) { const v = p.nodes.find((n) => n.id === x.id && n.type === 'variable'); if (v) { v.data = { ...v.data, value: x.value }; touch(v.id); } } const n = p.nodes.find((q) => q.id === nodeId); if (n && patch) { n.data = { ...n.data, ...patch }; touch(n.id); } }); } catch { /* the project is gone */ } };
const running = (pid, nodeId) => listRuns(pid, { node: nodeId, status: 'running' }).length > 0;
function launch(pid, s, lineage) {
  if (lineage.includes(STARTUP)) startupAt.set(pid, Date.now());
  const { kind, ...params } = s;
  const meta = startRun(pid, { kind, agent: params.agent, model: params.model, node: kind === 'pipeline' ? (params.scope !== 'all' ? params.scope : undefined) : params.node, label: kind, params }, executors[kind]);
  lineageOf.set(meta.id, lineage); recordNode(pid, meta.node, meta, lineage.length > 0); hold(lineage); return meta;
}
export async function startTool(pid, toolId, lineage = [], why = 'Its input was updated by another tool.', force = false, ctx = {}) {
  let p; try { p = getProject(pid); } catch { return; }
  const t = p.nodes.find((n) => n.id === toolId); if (!t || !AUTO[t.type]) return;
  const title = nodeTitle(t); const key = `${pid}/${toolId}`;
  if (lineage.includes(toolId)) { note(pid, `${title} not restarted`, 'It already ran earlier in this chain (loop protection).'); return { skip: 'it already ran earlier in this chain' }; }
  if (running(pid, toolId)) { const old = pending.get(key); if (old) release(old.lineage); hold(lineage); pending.set(key, { lineage, ctx }); note(pid, `${title} is busy`, 'Its input changed while it was running: it will start again with the new input when it finishes.'); return { queued: true }; }
    try {
    const s = await AUTO[t.type](p, t, ctx); if (s.skip) { note(pid, `${title} not started`, `It was triggered, but ${s.skip}.`); return { skip: s.skip }; }
    const meta = launch(pid, s, lineage); if (t.type !== 'delay' && t.type !== 'compare' && t.type !== 'arithmetic' && t.type !== 'randomnumber' && t.type !== 'setvalue') note(pid, `${title} started`, why); // a Delay in a loop would flood the notices
    return { run: meta.id };
  } catch (e) { note(pid, `${title} could not start`, e.message, 'error'); logEvent('error', 'engine', `start ${toolId}: ${e.message}`, { project: pid }); return { skip: e.message }; }
}
// which: 'preview' (Generate Preview: only the nodes that changed), 'bulk' (Bulk Preview = "Regenerate all previews": every node again, changed or not), 'render'
export function fireStart(pid, which, lineage = []) {
  const mark = `start-${which}`; if (lineage.includes(mark)) { note(pid, `Start: ${which} not restarted`, 'It already ran earlier in this chain (loop protection).'); return; }
  lineage = [...lineage, mark];
  const kind = which === 'render' ? 'render' : 'pipeline';
  if (listRuns(pid, { kind, status: 'running' }).some((r) => kind !== 'pipeline' || !r.node)) { note(pid, `Start: ${which === 'bulk' ? 'bulk preview' : which} is already running`, 'The trigger was ignored.'); return; }
  launch(pid, kind === 'render' ? { kind: 'render' } : { kind: 'pipeline', scope: 'all', skipUnchanged: which !== 'bulk', render: 'none' }, lineage);
  note(pid, which === 'render' ? 'Render started' : which === 'bulk' ? 'Bulk preview started (every node is regenerated)' : 'Preview generation started', 'Started by a trigger from another node.');
}
// "Trigger" / "Stop" on one step of the Progress Graph (right-click menu). Triggering behaves like its trigger wire firing: the wires behind it follow as usual.
export async function triggerNode(pid, nodeId, which) {
  const p = getProject(pid); const n = p.nodes.find((x) => x.id === nodeId); if (!n) return { ok: false, error: 'That step does not exist (any more).' };
  const why = 'Triggered from the Progress Graph.';
  if (n.type === 'start' || n.type === 'finish') {
    const w = n.type === 'finish' ? 'render' : ['preview', 'bulk', 'render'].includes(which) ? which : 'preview'; const kind = w === 'render' ? 'render' : 'pipeline';
    if (listRuns(pid, { kind, status: 'running' }).some((r) => kind !== 'pipeline' || !r.node)) return { ok: false, error: 'It is already running.' };
    fireStart(pid, w); return { ok: true, message: w === 'render' ? 'Render started' : w === 'bulk' ? 'Regenerating all previews' : 'Preview generation started' };
  }
  if (['video', 'scene', 'transition'].includes(n.type)) {
    if (listRuns(pid, { kind: 'pipeline', status: 'running' }).some((r) => !r.node || r.node === nodeId)) return { ok: false, error: 'It is already being generated.' };
    launch(pid, { kind: 'pipeline', scope: nodeId, skipUnchanged: false, render: 'none' }, []); note(pid, `${nodeTitle(n)}: regenerating`, why);
    return { ok: true, message: 'Regenerating this scene' };
  }
  if (!AUTO[n.type]) return { ok: false, error: 'This step cannot be triggered.' };
  const r = await startTool(pid, nodeId, [], why);
  if (r?.queued) return { ok: true, message: 'It is busy: it will run again when it finishes' };
  if (r?.run) return { ok: true, message: `${nodeTitle(n)} started` };
  return { ok: false, error: r?.skip ? `Not started: ${r.skip}.` : 'It could not be started.' };
}
export function stopNode(pid, nodeId) {
  const n = getProject(pid).nodes.find((x) => x.id === nodeId); if (!n) return { ok: false, error: 'That step does not exist (any more).' };
  const runs = listRuns(pid, { status: 'running' }).filter((r) => r.node === nodeId || (n.type === 'start' && !r.node && (r.kind === 'pipeline' || r.kind === 'render')));
  const old = pending.get(`${pid}/${nodeId}`); if (old) { pending.delete(`${pid}/${nodeId}`); release(old.lineage); } // no queued restart either
  const count = runs.filter((r) => cancelRun(r.id)).length;
  return count ? { ok: true, message: 'Stopping…' } : { ok: false, error: 'It is not running.' };
}
// follow the trigger wires leaving `sourceId` through `handle` ('finish' | 'fail' | 'receive')
export function fire(pid, sourceId, handle, lineage = []) {
  let p; try { p = getProject(pid); } catch { return Promise.resolve(); }
  const started = []; // resolves when every wired tool has been launched (so a caller can then describe the new state)
  recordFire(pid, p.edges.filter((x) => x.source === sourceId && x.sourceHandle === handle)); // the Progress Graph shows which wires fired (which branch was taken)
  for (const e of p.edges.filter((x) => x.source === sourceId && x.sourceHandle === handle)) {
    const t = p.nodes.find((n) => n.id === e.target); if (!t) continue;
    if (ITERATORS.includes(t.type) && (e.targetHandle === 'trigger-break' || e.targetHandle === 'trigger-continue' || e.targetHandle === 'trigger-condition')) { // a signal to a running loop, not a start
      const what = e.targetHandle === 'trigger-break' ? 'break' : e.targetHandle === 'trigger-condition' ? 'condition' : 'continue';
      if (!signalIteration(pid, t.id, what)) note(pid, `${nodeTitle(t)}: ${what === 'break' ? 'Break' : what === 'condition' ? 'Condition' : 'Continue'} ignored`, 'It is not looping right now.');
    } else if (t.type === 'start') fireStart(pid, e.targetHandle === 'trigger-render' ? 'render' : e.targetHandle === 'trigger-bulk' ? 'bulk' : 'preview', lineage);
    else {
      const src = p.nodes.find((n) => n.id === sourceId); const label = { true: 'True', false: 'False', fail: 'On Fail', receive: 'On Finish', finish: 'On Finish', preview: 'Preview', render: 'Render', next: 'Next', do: 'Do', evaluate: 'Evaluate condition', intact: 'On Intact' }[handle] || handle;
      started.push(startTool(pid, t.id, lineage, `Triggered by "${label}" of ${nodeTitle(src)}.`, false, { event: handle === 'receive' ? 'webhook' : handle, source: nodeTitle(src), target: e.targetHandle }));
    }
  }
  return Promise.all(started).then(() => {});
}
// Updating a sub-node never starts its tool: only a connected Trigger does (On Finish / On Fail / Start).

const under = (f, dir) => String(f).replace(/\\/g, '/').replace(new RegExp(`^${dir}/`), ''); // "transcripts/intro/talk.srt" -> "intro/talk.srt": keeps the folder (a node's file is relative to its category folder)
const readOut = (pid, rel) => { try { return fs.readFileSync(path.join(projectDir(pid), rel), 'utf8').trim(); } catch { return ''; } };
// The Finish node's two ports: "Preview" when a preview generation (all nodes) finished, "Render" when a full, non-draft render finished.
function onTimelineEnd(meta, p) {
  const whole = meta.parent || /^Whole-video/.test(meta.label || ''); // the child pipeline of a whole-video change / frame fix is a revision, not "Generate Preview"
  const which = meta.kind === 'pipeline' && !meta.node && !whole ? 'preview' : meta.kind === 'render' && meta.scope !== 'node' && !meta.draft ? 'render' : null;
  if (!which || meta.status !== 'done') return;
  const fin = p.nodes.find((n) => n.type === 'finish'); if (fin) fire(meta.projectId, fin.id, which, [...(lineageOf.get(meta.id) || []), fin.id]);
  // "Send automatically after every full render" on the Finish node: deliver the finished file; a failed delivery is its own run and never fails the render
  const hook = fin?.data?.webhook;
  if (which === 'render' && hook?.enabled && hook?.auto && hook?.url && meta.output) {
    try { startRun(meta.projectId, { kind: 'webhook', label: 'webhook', params: { file: meta.output, runId: meta.id, format: meta.format } }, executors.webhook); }
    catch (e) { note(meta.projectId, 'Webhook not sent', e.message); }
  }
}
async function onEnd(meta) {
  const pid = meta.projectId; if (!pid) return; let p; try { p = getProject(pid); } catch { return; }
  if (p.remoteJob) return; // a render job running here for another SceneClaw: that client fires the Finish ports / webhooks when the result is back
  onTimelineEnd(meta, p);
  { const lin = lineageOf.get(meta.id); recordNode(pid, meta.node && p.nodes.some((n) => n.id === meta.node) ? meta.node : null, meta, lin ? lin.length > 0 : false); } // Progress Graph
  if (meta.status === 'failed') for (const m of markersOf(lineageOf.get(meta.id))) if (m.startsWith('iter:rep:')) failures.set(m, meta.error || 'it failed');
  const tool = p.nodes.find((n) => n.id === meta.node && isTool(n)); if (!tool) return;
  const lineage = lineageOf.get(meta.id) || []; const lin = [...lineage, tool.id]; if (lin.includes(STARTUP)) startupAt.set(pid, Date.now()); const done = meta.status === 'done';
  const key = `${pid}/${tool.id}`; const pend = pending.get(key); if (pend) { pending.delete(key); setTimeout(() => startTool(pid, tool.id, pend.lineage, 'It was triggered again while it was running.', true, pend.ctx).finally(() => release(pend.lineage)), 600); }
  if (done) {
    const add = (type, data, msg, slot, handle) => { deliver(pid, tool.id, type, data, slot, msg, handle); };
    if (meta.kind === 'narration' && meta.output && tool.type === 'scriptwriter') { const t = readOut(pid, meta.output); if (t) deliverVariable(pid, tool.id, t, { title: 'Script', own: { script: t, loadedRun: meta.id } }); }
    if (meta.kind === 'fishhealth' && tool.type === 'fishhealth' && meta.balance) deliverVariable(pid, tool.id, meta.balance, { type: meta.numeric ? 'number' : 'text', title: 'Fish balance', own: { balance: meta.balance, hasFreeCredit: !!meta.hasFreeCredit, keySource: meta.keySource, keyHint: meta.keyHint, checkedAt: new Date().toISOString() }, quiet: true });
    if (meta.kind === 'strsplit' && tool.type === 'strsplit' && meta.intact) mutate(pid, (pp, touch) => { const n = pp.nodes.find((q) => q.id === tool.id); if (n) { n.data = { ...n.data, intact: true, result: '', count: undefined }; touch(n.id); } }); // nothing split: no list, the output Variable is not touched
    if (meta.kind === 'strsplit' && tool.type === 'strsplit' && !meta.intact && typeof meta.list === 'string') deliverVariable(pid, tool.id, meta.list, { type: 'list', title: 'Split list', own: { result: meta.list, count: meta.count, intact: !!meta.intact }, quiet: true });
    if (meta.kind === 'strtransform' && tool.type === 'strtransform' && typeof meta.transformed === 'string') deliverVariable(pid, tool.id, meta.transformed, { title: 'Transformed text', own: { result: meta.transformed }, quiet: true });
    if (meta.kind === 'fishprofile' && meta.voiceId) deliverVariable(pid, tool.id, meta.voiceId, { title: 'Fish voice ID', own: { voiceId: meta.voiceId, voiceTitle: meta.voiceTitle || voiceNameOf(tool), samplesKey: meta.samplesKey } });
    if (meta.kind === 'agentnode' && meta.output && tool.type === 'agentnode') { const t = readOut(pid, meta.output); if (t) deliverVariable(pid, tool.id, t, { title: `${tool.data?.title || 'Agent'} output`, own: { result: t } }); }
    if (meta.kind === 'fishscript' && meta.output && tool.type === 'fishscript') { const t = readOut(pid, meta.output); if (t) deliverVariable(pid, tool.id, t, { title: 'Fish script', own: { result: t } }); }
    if (meta.kind === 'fishclone' && meta.audio) add('media', { file: under(meta.audio, 'videos') }, 'Connect it to a Video node to use the narration as its media.');
    if (meta.kind === 'fishclone' && meta.srt) add('transcript', { file: under(meta.srt, 'transcripts') }, 'Word-level SRT of the narration: connect it to a Video, VoiceBox, Research or Autocut Agent node.', undefined, 'transcript'); // the Clone's own Transcript dot, under the Audio dot
    if (meta.kind === 'vdesktop' && tool.type === 'vdesktop' && meta.media) { // the recording -> Media; what was done and when -> a text Variable on its own port
      add('media', { file: under(meta.media, 'videos'), in: undefined, out: undefined }, 'The recording: connect it to a Video node, or to Action Sync with a speech.');
      const t = meta.actionLog && readOut(pid, meta.actionLog); if (t) deliverVariable(pid, tool.id, t, { title: 'Actions', handle: 'actions', at: { x: 300, y: 190 }, own: { result: t, video: meta.media } });
    }
    if (meta.kind === 'screencast' && tool.type === 'screencast' && meta.scriptFile) { // the checked script -> the Variable on 'output'; the fact check stays on the node
      const t = readOut(pid, meta.scriptFile); if (t) deliverVariable(pid, tool.id, t, { title: 'Screencast script', own: { result: t, report: (meta.reportFile && readOut(pid, meta.reportFile)) || '', claims: meta.claims, changed: meta.changed, removed: meta.removed } });
    }
    if (meta.kind === 'wpm' && tool.type === 'wpm' && meta.wpm) deliverVariable(pid, tool.id, meta.wpm, { type: 'number', title: 'Words per minute', own: { result: meta.wpm, words: meta.words, seconds: meta.seconds } });
    if (meta.kind === 'actionsync' && meta.synced?.media) { add('media', { file: under(meta.synced.media, 'videos'), in: undefined, out: undefined }, 'The synced video: connect it to a Video node.'); add('transcript', { file: under(meta.synced.transcript, 'transcripts') }, 'The words of the synced video, with their new times.', undefined, 'transcript'); } // Action Sync's own Transcript dot
    if (meta.kind === 'framepuller' && meta.frame?.file) add('media', { file: meta.frame.file, in: undefined, out: undefined }, `Frame ${meta.frame.frame ?? ''} at ${meta.frame.percent}% (${meta.frame.scope === 'video' ? 'whole video' : meta.frame.scope}). Connect it where you need it.`);
    if (meta.kind === 'base64enc' && meta.encoded) deliverVariable(pid, tool.id, takeStash(meta.id), { title: 'Base64 JSON', quiet: false });
    if (meta.kind === 'base64dec' && meta.decoded) { const d = meta.decoded; if (d.type === 'context') add('context', { text: takeStash(meta.id) }, 'Decoded text.'); else if (d.type === 'assets') add('assets', { files: [d.file] }, 'Decoded file.'); else add(d.type, { file: d.file, ...(d.type === 'media' ? { in: undefined, out: undefined } : {}) }, 'Decoded file.'); }
    if (meta.kind === 'setvalue' && meta.setvalue) { const sv = meta.setvalue; deliverVariable(pid, tool.id, sv.type === 'boolean' ? sv.value === 'true' : sv.value, { type: sv.type, title: 'Value', quiet: true, extra: sv.choices ? { choices: sv.choices } : {} }); }
    if (meta.kind === 'randomnumber' && tool.type === 'randomnumber' && meta.result != null) deliverVariable(pid, tool.id, meta.result, { type: 'number', title: 'Random number', own: { result: meta.result }, quiet: true });
    if (meta.kind === 'arithmetic' && tool.type === 'arithmetic' && meta.result != null) deliverVariable(pid, tool.id, meta.result, { type: 'number', title: 'Result', own: { result: meta.result }, quiet: true });
    if (meta.kind === 'speech' && meta.audio) { if (meta.audio.startsWith('videos/')) add('media', { file: under(meta.audio, 'videos') }, 'Connect it to a Video node to use the narration as its media.'); else note(pid, 'Audio saved in Assets', 'Set Settings → Voice → import destination to Media to get a Media node.'); }
    if (meta.kind === 'tool' && (tool.type === 'transcribe' || tool.type === 'autocut') && meta.output) { if (!(tool.type === 'transcribe' && meta.words)) add('transcript', { file: under(meta.output, 'transcripts') }, 'Connect it to a Video, VoiceBox or Research node.'); } // word-level on: the plain .srt stays saved in transcripts/ only (no node)
    if (meta.kind === 'tool' && tool.type === 'transcribe' && meta.words) add('transcript', { file: under(meta.words, 'transcripts') }, 'Word-level transcript: connect it to a Video, VoiceBox, Research or Autocut Agent node.');
    if (meta.kind === 'mediamerge' && meta.merged?.file) add('media', { file: meta.merged.file, in: undefined, out: undefined }, `Merged ${meta.merged.count} media into one (${meta.merged.duration}s). Connect it to a Video node.`);
    if (meta.kind === 'transmod' && meta.modulated?.transcript) add('transcript', { file: meta.modulated.transcript }, `Modulated transcript: ${meta.modulated.from} cues in, ${meta.modulated.to} out (every ${meta.modulated.modulation}), same timing.`);
    if (meta.kind === 'mediainject' && meta.injected?.media) { add('media', { file: meta.injected.media, in: undefined, out: undefined }, `${meta.injected.pauses} pause${meta.injected.pauses === 1 ? '' : 's'} (+${meta.injected.added}s) inserted. Connect it to a Video node.`); add('transcript', { file: meta.injected.transcript }, 'The transcript of the new media: every cue after a pause has moved by its length.'); }
    if (meta.kind === 'autocutcut' && meta.cut?.media) { add('media', { file: meta.cut.media, in: undefined, out: undefined }, `Cut media (${meta.cut.seconds}s, ${meta.cut.removedSeconds}s removed). Connect it to a Video node.`); add('transcript', { file: meta.cut.transcript }, 'The word-level transcript of the cut media (every word after a cut has moved earlier).'); }
    if (meta.kind === 'chromakey' && meta.outputs?.length) deliverChroma(pid, tool.id, meta.outputs, 'preview');
    if (meta.kind === 'chromakey' && meta.burned?.length) deliverChroma(pid, tool.id, meta.burned, 'render');
    if (meta.kind === 'mediasplit' && meta.outputs?.length) deliverSplits(pid, tool.id, meta.outputs);
    if (meta.kind === 'transcriptsplit' && meta.suggested?.length) mutate(pid, (pp, touch) => { const t = pp.nodes.find((n) => n.id === tool.id); if (t) { t.data = { ...t.data, file: meta.file, splits: meta.suggested }; touch(t.id); } });
    if (meta.kind === 'transcriptsplit' && meta.outputs?.length) deliverTranscriptSplits(pid, tool.id, meta.outputs);
    if (meta.kind === 'glbmaker' && meta.output) add('assets', { files: [meta.output] }, 'The animated .glb is selected in it: connect it to a Video node and say in its Prompt what should play when.');
    if (meta.kind === 'research' && meta.output) { const t = readOut(pid, meta.output); if (t) add('context', { text: t, urls: '', images: [], label: 'Research notes' }, 'Connect it to any node as background context.'); }
    if (meta.kind === 'webcontext' && meta.output) { const t = readOut(pid, meta.output); if (t) add('context', { text: t, urls: '', images: [], label: 'Context from web' }, 'Connect it to any node as background context.'); }
    if (meta.kind === 'pptemplate' && meta.slides) deliverDeck(pid, tool.id, meta);
    if (meta.kind === 'templategen') {
      const lang = meta.lang === 'html' ? 'html' : '';
      let f = lang ? hfSource(projectDir(pid), tool.id) : sceneFile(pid, tool.id); // the run's own copy (outputs/templates/<id>-<run>.tsx|html) when it has one: the live scene may already belong to a newer run
      if (meta.templateFile) { try { const own = inDir(projectDir(pid), meta.templateFile); if (fs.existsSync(own)) f = own; } catch { /* bad path: old file */ } }
      const code = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
      if (code) {
        const sec = +tool.data.durationSec > 0 ? +tool.data.durationSec : 5; const st = !!tool.data.static;
        deliver(pid, tool.id, 'template', { code, lang, durationSec: sec, mode: 'code', use: 'example', static: st }, undefined, `A ${st ? 'static' : `${sec}s example`} Template node was added beside the generator: select it to preview, then attach it to a Video node.`);
      } else note(pid, 'Template Generator', 'The agents finished but wrote no scene.', 'error');
    }
  }
  if (done && meta.kind === 'strsplit' && tool.type === 'strsplit' && meta.intact) await fire(pid, tool.id, 'intact', lin); // the separator was not found: On Intact fires INSTEAD of On Finish
  if (tool.type === 'compare' && meta.kind === 'compare') { if (done) await fire(pid, tool.id, meta.result ? 'true' : 'false', lin); else if (meta.status === 'failed') note(pid, 'Comparison Operator failed', meta.error || 'It could not compare.', 'error'); }
  else if (done && !(meta.kind === 'strsplit' && meta.intact) && (FINISH_KINDS[tool.type] || []).includes(meta.kind)) await fire(pid, tool.id, 'finish', tool.type === 'delay' ? [...lin.filter((x) => x === STARTUP || String(x).startsWith('iter:')), 'after-delay'] : lin); // a Delay starts a fresh chain (that is what lets a loop webhook → Delay → webhook run again and again), but stays marked as started by the Startup Trigger
  else if (meta.status === 'failed' && (FAIL_KINDS[tool.type] || []).includes(meta.kind)) { setLastError(pid, meta.error); await fire(pid, tool.id, 'fail', lin); } // $$last_error$$ first, so a webhook fired by On Fail already sees it
}
onRunEnd((meta) => { const lin = lineageOf.get(meta.id); return onEnd(meta).finally(() => { lineageOf.delete(meta.id); release(lin); }); }); // an ended run's lineage is never read again: the maps must not grow forever in trigger loops
