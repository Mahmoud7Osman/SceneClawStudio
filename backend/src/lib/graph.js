// Graph model.
//   Timeline nodes (one chain, Start → … → Finish):  start, finish, video, transition   ("scene" = legacy video)
//   Attachment nodes (hang off one timeline node):    prompt, examples, assets, music, sfx
// An attachment is connected with an edge  attachment → parent  (target handle "attach").
// Attachment nodes have fixed titles; only video and transition nodes have user-chosen titles.
import path from 'node:path';
import { config } from '../config.js';
import { inDir } from './fsx.js';
import fs from 'node:fs';
import { sfxFile, upgradeRef } from './sfx.js';
import { parseTranscript } from './transcript.js';

export const MAIN_TYPES = ['start', 'finish', 'video', 'transition', 'scene'];
export const ATTACH_TYPES = ['prompt', 'examples', 'assets', 'skill', 'context', 'music', 'sfx', 'media', 'transcript', 'brand', 'template', 'mcptool'];
export const TOOL_TYPES = ['screencast', 'wpm', 'transmod', 'setvalue', 'randomnumber', 'framepuller', 'base64enc', 'base64dec', 'scriptwriter', 'voicebox', 'transcribe', 'research', 'autocut', 'webcontext', 'pptx', 'pptemplate', 'recorder', 'templategen', 'glbmaker', 'inwebhook', 'webapp', 'outwebhook', 'mediasplit', 'mediamerge', 'mediainject', 'transcriptsplit', 'shellcmd', 'delay', 'startup', 'variable', 'compare', 'arithmetic', 'mcpserver', 'chromakey', 'previewscreen', 'fishprofile', 'fishclone', 'fishscript', 'fishhealth', 'strtransform', 'listiter', 'mapiter', 'repeat', 'strsplit', 'agentnode', 'vdesktop', 'actionsync']; // ToolBox nodes: independent of the timeline chain, may have attachments (prompt, context)
// ToolBox nodes where Claude does the work (writes, decides, makes): shown as "Agent" nodes in the editor
export const AGENT_TYPES = ['scriptwriter', 'research', 'webcontext', 'templategen', 'glbmaker', 'autocut', 'transcriptsplit', 'mediainject', 'fishscript', 'agentnode', 'vdesktop', 'screencast'];
export const isMain = (n) => MAIN_TYPES.includes(n?.type);
export const isTool = (n) => TOOL_TYPES.includes(n?.type);
export const isAttachment = (n) => ATTACH_TYPES.includes(n?.type);
export const isTransition = (n) => n?.type === 'transition';
export const isTerminal = (n) => n?.type === 'start' || n?.type === 'finish';
export const isVideo = (n) => n?.type === 'video' || n?.type === 'scene';

// Which timeline nodes each attachment may hang off.
// Attachments on the START node are shared with every node; on any other node they are private to that node.
export const PARENTS = { prompt: ['start', 'video', 'transition', 'scriptwriter', 'research', 'webcontext', 'templategen', 'glbmaker', 'transcriptsplit', 'autocut', 'vdesktop', 'screencast'], examples: ['start', 'video', 'transition', 'templategen', 'glbmaker'], assets: ['start', 'video', 'transition', 'vdesktop', 'templategen', 'glbmaker'], skill: ['start', 'video', 'transition', 'agentnode', 'vdesktop', 'screencast', 'scriptwriter', 'templategen', 'glbmaker'], context: ['start', 'video', 'transition', 'scriptwriter', 'research', 'webcontext', 'templategen', 'glbmaker', 'vdesktop', 'screencast'], music: ['video', 'templategen'], sfx: ['start', 'video', 'transition', 'templategen'],
  media: ['video', 'transcribe', 'autocut', 'templategen', 'mediasplit', 'chromakey'], transcript: ['video', 'scriptwriter', 'screencast', 'research', 'autocut', 'templategen', 'glbmaker', 'mediasplit', 'transcriptsplit'], brand: ['start', 'video', 'transition', 'templategen'], template: ['video', 'transition', 'templategen'],
  mcptool: ['mcpserver'] }; // MCP Tool: only on an MCP Server node
export const ATTACH_LABEL = { prompt: 'Prompt', examples: 'Examples', assets: 'Assets', skill: 'Skill', context: 'Context', music: 'Background Track', sfx: 'Sound Pack', media: 'Media', transcript: 'Transcript', brand: 'Brand', template: 'Template', mcptool: 'MCP Tool' };

// Default titles of ToolBox nodes (mirror of TOOL_LABEL in frontend/src/lib/graph.js).
export const TOOL_LABEL = { transmod: 'Transcript One-Way Modulator', setvalue: 'Set Value', randomnumber: 'Random Number', framepuller: 'Single-Frame Puller', base64enc: 'Base64 Encoder', base64dec: 'Base64 Decoder', chromakey: 'Chroma Key', previewscreen: 'Preview Screen', scriptwriter: 'Script Writer Agent', voicebox: 'VoiceBox', transcribe: 'Transcribe', research: 'Research Agent', autocut: 'Autocut Agent', webcontext: 'Web Context Agent', pptx: 'Presentation Parser → Video Nodes', pptemplate: 'Presentation as Template', recorder: 'Recorder', templategen: 'Template Generator Agent', glbmaker: 'GLB Agent', inwebhook: 'Incoming Webhook', webapp: 'Web Interface', outwebhook: 'Outgoing Webhook', mediasplit: 'Media Splitter', mediamerge: 'Media Merger', mediainject: 'Media Injector Agent', transcriptsplit: 'Transcript Splitter Agent', shellcmd: 'Run Shell Command', delay: 'Delay', startup: 'Startup Trigger', variable: 'Variable', compare: 'Comparison Operator', arithmetic: 'Arithmetic Operator', mcpserver: 'MCP Server', fishprofile: 'Fish Voice Profile', fishclone: 'Fish Voice Clone', fishscript: 'Fish Scripting Agent', strtransform: 'String Transformer', fishhealth: 'Fish Audio Health Check', listiter: 'List Iterator', mapiter: 'Map Iterator', repeat: 'Repeat', strsplit: 'String Splitter', agentnode: 'Agent', vdesktop: 'Virtual Desktop Agent', screencast: 'Screencast Scripting Agent', wpm: 'WPM Calculator', actionsync: 'Action Sync' };
export const TRANSITION_LABEL = { fade: 'Fade', slide: 'Slide', wipe: 'Wipe', flip: 'Flip', 'clock-wipe': 'Clock-wipe', cut: 'Hard-cut', custom: 'Custom' };
export const transitionTitle = (style) => `${TRANSITION_LABEL[style] || 'Fade'} Transition`;
// User-facing title of a timeline node.
export function nodeTitle(n) {
  if (!n) return '';
  if (isTransition(n)) return n.data?.titleAuto === false && n.data?.title ? n.data.title : transitionTitle(n.data?.style || 'fade');
  if (isTerminal(n)) return n.type === 'start' ? 'Start' : 'Finish';
  if (n.type === 'mcptool') return n.data?.name || 'MCP Tool';
  if (isAttachment(n)) return ATTACH_LABEL[n.type]; // same rules as frontend/src/lib/graph.js nodeTitle
  if (isTool(n)) return n.data?.title || TOOL_LABEL[n.type] || n.type; // a tool whose title was cleared is not a "Video Node"
  return n.data?.title || 'Video Node';
}

export const mainNodes = (p) => p.nodes.filter(isMain);
export function mainEdges(p) {
  const ids = new Set(mainNodes(p).map((n) => n.id));
  return p.edges.filter((e) => ids.has(e.source) && ids.has(e.target) && !TRIGGER_OUT.includes(e.sourceHandle)); // trigger wires (Finish -> Start trigger) are not timeline edges
}
// attachment nodes connected to `parentId`, in top-to-bottom order
export function attachmentsOf(p, parentId) {
  const ids = new Set(p.edges.filter((e) => e.target === parentId && !e.sourceHandle).map((e) => e.source));
  return p.nodes.filter((n) => isAttachment(n) && ids.has(n.id)).sort((a, b) => a.position.y - b.position.y);
}
export function parentOf(p, attId) {
  const e = p.edges.find((x) => x.source === attId && !x.sourceHandle); // an attach edge has no source handle (an MCP Tool's parameter / trigger wires do)
  return e ? p.nodes.find((n) => n.id === e.target && (isMain(n) || isTool(n))) || null : null;
}

// ---- Chroma key. The Chroma Key ToolBox node (see chromakey.js executor) hands a Media node "filterFrom" = its own id: a Video node fed by that Media node is keyed live with it.
// Same four controls as Remotion's colorKey() (@remotion/effects); defaults are the ones its docs list.
export const CHROMA_DEFAULTS = { keyColor: '#00ff00', similarity: 0.18, smoothness: 0.08, spillSuppression: 0.25 };
const clamp01 = (v, d) => (Number.isFinite(+v) ? Math.max(0, Math.min(1, +v)) : d);
export const chromaParams = (d = {}) => ({ keyColor: /^#[0-9a-f]{6}$/i.test(d.keyColor || '') ? d.keyColor.toLowerCase() : CHROMA_DEFAULTS.keyColor, similarity: clamp01(d.similarity, CHROMA_DEFAULTS.similarity), smoothness: clamp01(d.smoothness, CHROMA_DEFAULTS.smoothness), spillSuppression: clamp01(d.spillSuppression, CHROMA_DEFAULTS.spillSuppression) });
// The Media node a node takes its picture from (attached directly). -> { media }
export function sourceMediaOf(p, nodeId) { return { media: attachmentsOf(p, nodeId).find((a) => a.type === 'media' && a.data?.file) || null }; }
// The Chroma Key node that keys a Media node (its "filterFrom"), or null
// A Media Splitter output (keyedVia = that splitter) is keyed only while the splitter's source Media is still keyed by the same Chroma Key:
// detaching or switching the key on the source un-keys the outputs at once, without running the splitter again.
// The editor's unsaved slice of the graph (frontend graph.js liveSlice) laid over the saved project: its nodes replace the saved ones, and
// the saved edges BETWEEN those nodes are replaced by the slice's edges (an unsaved wire counts, a wire removed in the editor is gone).
export function overlaySlice(p, slice) {
  const nodes = Array.isArray(slice?.nodes) ? slice.nodes.filter((x) => x?.id && x.type) : []; if (!nodes.length) return p;
  const byId = new Map(p.nodes.map((x) => [x.id, x])); const ids = new Set(nodes.map((x) => x.id));
  for (const x of nodes) byId.set(x.id, { ...(byId.get(x.id) || {}), id: x.id, type: x.type, position: x.position || byId.get(x.id)?.position || { x: 0, y: 0 }, data: x.data ?? byId.get(x.id)?.data });
  const edges = Array.isArray(slice.edges) ? [...p.edges.filter((e) => !(ids.has(e.source) && ids.has(e.target))), ...slice.edges.filter((e) => e?.source && e?.target)] : p.edges;
  return { ...p, nodes: [...byId.values()], edges };
}
export const mediaFilterOf = (p, media) => {
  const f = media?.data?.filterFrom ? p.nodes.find((n) => n.id === media.data.filterFrom && n.type === 'chromakey') || null : null;
  const via = f && media.data.keyedVia && p.nodes.find((n) => n.id === media.data.keyedVia && n.type === 'mediasplit');
  if (via) { const src = sourceMediaOf(p, via.id).media; if (src && src.data?.filterFrom !== f.id) return null; }
  return f;
};
// Chroma Key (ToolBox node): the Media nodes attached to it, each with a Preview and a Render output port (handles ck-preview:<id> / ck-render:<id>).
export const CK_PREVIEW = 'ck-preview:'; export const CK_RENDER = 'ck-render:';
export const chromaMedia = (p, toolId) => attachmentsOf(p, toolId).filter((a) => a.type === 'media' && a.data?.file);

// ToolBox output ports. A tool that produces a sub-node has an "output" port (right side); a sub-node of one of these types has an "input" port (left side).
// Drawing an edge  tool(output) -> sub-node(input)  means: when the tool finishes, REPLACE that sub-node's content with the new result (no new node).
// With nothing connected, a new sub-node is created beside the tool, as before. EVERY new tool that makes a sub-node must be listed here.
export const TOOL_OUTPUTS = { transmod: ['transcript'], setvalue: ['variable'], randomnumber: ['variable'], framepuller: ['media'], base64enc: ['variable'], base64dec: ['media', 'assets', 'transcript', 'context'], scriptwriter: ['variable'], arithmetic: ['variable'], voicebox: ['media'], mediamerge: ['media'], mediainject: ['media', 'transcript'], transcribe: ['transcript'], autocut: ['transcript', 'media'], research: ['context'], webcontext: ['context'], glbmaker: ['assets'], templategen: ['template'], pptemplate: ['assets', 'examples'], fishprofile: ['variable'], fishclone: ['media'], recorder: ['media'], fishscript: ['variable'], strtransform: ['variable'], fishhealth: ['variable'], strsplit: ['variable'], agentnode: ['variable'], vdesktop: ['media', 'variable'], screencast: ['variable'], wpm: ['variable'], actionsync: ['media', 'transcript'] }; // vdesktop: recording on 'output', the action list on its own 'actions' port
export const INPUT_TYPES = [...new Set(Object.values(TOOL_OUTPUTS).flat())];
export const isOutputEdge = (e) => e?.sourceHandle === 'output';
// sub-nodes of `type` wired to the tool's output port
export const outputTargets = (nodes, edges, toolId, type) => { const ids = new Set(edges.filter((e) => e.source === toolId && isOutputEdge(e)).map((e) => e.target)); return nodes.filter((n) => ids.has(n.id) && (!type || n.type === type)); };

// Everything an attachment contributes to a timeline node.
// Top-level fields (prompt, examples, assets, skills, music, sfx) are what is attached to THIS node only.
// `shared` is what is attached to the Start node: it reaches every node's context (never another node's own attachments).
// Plain text of a transcript file (for tool nodes that use it as context).
const transcriptText = (dir, name, win) => { // win: a Transcript node's IN/OUT markers (seconds) -> only that part of the file
  const marked = Number.isFinite(win?.in) && Number.isFinite(win?.out);
  try {
    const f = inDir(path.join(dir, 'transcripts'), String(name));
    const raw = fs.readFileSync(f, 'utf8'); const t = parseTranscript(raw, path.extname(f));
    if (marked && t.segments.length) return t.segments.filter((s) => s.end > win.in && s.start < win.out).map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, 15000);
    return (t.segments.length ? t.segments.map((s) => s.text).join(' ') : raw).replace(/\s+/g, ' ').trim().slice(0, 15000);
  } catch { return ''; }
};
const collect = (atts, dir = '', withTranscripts = false) => {
  const by = (t) => atts.filter((a) => a.type === t);
  const files = (t) => [...new Set(by(t).flatMap((a) => a.data?.files || []))];
  return {
    prompt: by('prompt').map((a) => a.data?.text?.trim()).filter(Boolean).join('\n\n'),
    links: [...new Set(by('context').flatMap((a) => String(a.data?.urls || '').split(/\s+/).filter((u) => /^https?:\/\//i.test(u))))],
    context: [...by('context').map((a) => a.data?.text?.trim()), ...(withTranscripts ? by('transcript').map((a) => a.data?.file && `[Transcript: ${a.data.file}${Number.isFinite(a.data.in) && Number.isFinite(a.data.out) ? ` ${a.data.in}s–${a.data.out}s` : ''}]\n${transcriptText(dir, a.data.file, a.data)}`) : [])].filter(Boolean).join('\n\n---\n\n'),
    brand: by('brand').map((a) => a.data || {}),
    templates: by('template').map((a) => a.data || {}),
    contextImages: [...new Set(by('context').flatMap((a) => a.data?.images || []))],
    examples: files('examples'), assets: files('assets'), skills: files('skill'),
    sfx: by('sfx').map((a) => ({ id: a.id, ...a.data })).filter((d) => d.file),          // legacy: one specific file at a time
    sfxPacks: by('sfx').filter((a) => !a.data?.file && a.data?.pack).map((a) => ({ id: a.id, ...a.data })), // sound packs: agents pick the sounds
    music: by('music').map((a) => ({ id: a.id, ...a.data })).filter((d) => d.file),
  };
};
// Which agents an attachment is sent to: data.agents = explicit list of agent ids; empty/missing = every agent; data.isolated = none at all.
// "lean" (text-only) agents such as the Narrator by default only get the node's own Prompt and any Context; they
// get anything else (shared prompt, examples, assets, skills…) only when it is explicitly routed to them.
// agentId PLAYBACK ('*') = what the video itself plays (Background Track / Sound Effect audio): every attachment, whatever agents it is routed to.
export const PLAYBACK = '*';
const routed = (a, agentId, lean, shared) => {
  if (agentId === PLAYBACK) return true; // "Send to agents" only decides what agents are told: the audio still plays
  if (a.data?.isolated) return false; // "Out of agentic context": hidden from every agent (and tool agent), kept in the project for testing
  if (!agentId) return true;
  if (agentId === 'agentnode') return a.type === 'skill' && !shared; // the Agent node: its OWN Skill node(s) are its instructions, nothing shared from Start
  if (agentId === 'tool:vdesktop' && a.type === 'assets') return !shared; // the recorder's own Assets: copied into its desktop, to read and upload
  if (agentId === 'scriptwriter' || agentId === 'tool:research' || agentId === 'tool:webcontext' || agentId === 'tool:vdesktop' || agentId === 'tool:screencast') return a.type === 'context' || a.type === 'transcript' || (a.type === 'skill' && !shared) || (a.type === 'prompt' && !shared); // ToolBox Script Writer / Research / Context from web: the node's own Prompt + Context, whatever agents they are routed to
  const ag = a.data?.agents;
  if (Array.isArray(ag) && ag.length) return ag.includes(agentId);
  return !lean || a.type === 'context' || (a.type === 'prompt' && !shared);
};
export function effective(p, node, agentId, lean = false) {
  const start = p.nodes.find((n) => n.type === 'start');
  const own = attachmentsOf(p, node.id).filter((a) => routed(a, agentId, lean, false));
  const shared = start && node.id !== start.id ? attachmentsOf(p, start.id).filter((a) => routed(a, agentId, lean, true)) : [];
  const dir = path.join(config.home, p.id || '');
  return { ...collect(own, dir, isTool(node)), shared: collect(shared, dir) };
}

// Absolute path of a project file reference ("assets/x.png" or "global/x.png").
export function refPath(projectDirPath, ref) {
  const clean = String(ref).replace(/\\/g, '/');
  if (clean.startsWith('sfx/')) return sfxFile(clean); // built-in SFX library (uisfx)
  if (clean.startsWith('global/')) { try { const own = path.join(projectDirPath, 'public', 'global'); const real = fs.existsSync(own) && !fs.lstatSync(own).isSymbolicLink(); return inDir(real ? own : config.globalDir, clean.slice(7)); } catch { return null; } } // a remote render job has the client's Global files as a real folder here // may sit in folders: global/logos/a.png
  const abs = path.resolve(projectDirPath, clean);
  return abs.startsWith(projectDirPath + path.sep) ? abs : null;
}

// Sound Pack nodes (no file) may sit on Start/video/transition; legacy single-file ones only make sense on video nodes.
// ---- migration (old projects kept prompt/examples/assets/sfx on the node and music in settings) ---------------
// Idempotent: legacy fields are removed once converted into attachment nodes. Returns { project, changed }.
export function migrateGraph(project) {
  let changed = false;
  const nodes = project.nodes.map((n) => ({ ...n, data: { ...(n.data || {}) } }));
  const edges = [...project.edges];
  const slot = new Map(); // parentId -> number of attachments placed
  const add = (parent, type, data) => {
    const k = slot.get(parent.id) ?? attachmentsOf({ nodes, edges }, parent.id).length; slot.set(parent.id, k + 1);
    const id = `${parent.id}-${type}${k ? `-${k}` : ''}`;
    nodes.push({ id, type, position: { x: parent.position.x, y: parent.position.y + 170 + k * 120 }, data });
    edges.push({ id: `e-${id}`, source: id, target: parent.id, targetHandle: 'attach' });
    changed = true;
  };
  for (const n of [...nodes]) {
    if (n.type === 'scene') { n.type = 'video'; changed = true; }
    if (n.type === 'webcapture') { n.type = 'webcontext'; n.data = { title: 'Context from web', model: n.data?.model || '', url: n.data?.url || '', maxSteps: Math.min(+n.data?.maxSteps || 8, 8) }; changed = true; } // Web capture (snapshots) became Context from web (text only)
    if (n.type === 'links') { n.data = { text: '', images: [], urls: n.data?.urls || '' }; n.type = 'context'; changed = true; } // Links node was merged into Context
    if (!isVideo(n) && !isTransition(n)) continue;
    const d = n.data;
    if (typeof d.prompt === 'string') { if (d.prompt.trim()) add(n, 'prompt', { text: d.prompt }); delete d.prompt; changed = true; }
    if (Array.isArray(d.examples)) { if (d.examples.length) add(n, 'examples', { files: d.examples }); delete d.examples; changed = true; }
    if (Array.isArray(d.assets)) { if (d.assets.length) add(n, 'assets', { files: d.assets }); delete d.assets; changed = true; }
    if (Array.isArray(d.sfx)) { for (const s of d.sfx) if (s.file) add(n, 'sfx', { file: s.file, atSec: s.atSec ?? 0, volume: s.volume ?? 1, fadeInSec: 0, fadeOutSec: 0 }); delete d.sfx; changed = true; }
    if (isTransition(n) && d.titleAuto === undefined) { d.titleAuto = !d.title || d.title === 'Transition' || d.title === transitionTitle(d.style || 'fade'); if (d.titleAuto) d.title = transitionTitle(d.style || 'fade'); changed = true; }
    if (isVideo(n) && (!d.title || d.title === 'New video node')) { d.title = 'Video Node'; changed = true; }
  }
  // Action Sync had one output for both its video and its words: a wire from it to a Transcript node moves to the “transcript” dot
  { const as = new Set(nodes.filter((n) => n.type === 'actionsync').map((n) => n.id)); const tr = new Set(nodes.filter((n) => n.type === 'transcript').map((n) => n.id));
    edges.forEach((e, i) => { if (as.has(e.source) && tr.has(e.target) && e.sourceHandle === 'output') { edges[i] = { ...e, sourceHandle: 'transcript' }; changed = true; } }); }
  // VoiceBox used to write its script AND speak it. Writing moved to a Script Writer node: an old VoiceBox with things to write from gets one,
  // with its Prompt / Context / Transcript / Skill nodes moved under it, its output in a Variable wired to the VoiceBox's Script input,
  // its On Finish wired to the VoiceBox's Trigger, and the wires that triggered the VoiceBox now triggering the writer.
  for (const vb of nodes.filter((n) => n.type === 'voicebox')) {
    const d = vb.data; if (!('own' in d) && !('target' in d) && !('ctxNodes' in d)) continue; // already the speaking-only VoiceBox
    const attE = edges.filter((e) => e.target === vb.id && !e.sourceHandle && ['prompt', 'context', 'transcript', 'skill'].includes(nodes.find((n) => n.id === e.source)?.type));
    const writes = attE.length || (!d.own && (d.target || (d.ctxNodes || []).length));
    if (writes) {
      const sw = `${vb.id}-writer`; const v = `${vb.id}-script`;
      nodes.push({ id: sw, type: 'scriptwriter', position: { x: vb.position.x - 360, y: vb.position.y }, data: { title: TOOL_LABEL.scriptwriter, target: d.target || '', ctxNodes: d.ctxNodes || [], ...(d.model ? { model: d.model } : {}), ...(d.effort ? { effort: d.effort } : {}), script: d.script || '' } });
      nodes.push({ id: v, type: 'variable', position: { x: vb.position.x - 360, y: vb.position.y + 190 }, data: { title: 'Script', type: 'text', value: d.script || '', madeBy: sw } });
      edges.forEach((e, i) => { if (attE.includes(e) || (e.target === vb.id && e.targetHandle === 'trigger')) edges[i] = { ...e, target: sw }; }); // what started the VoiceBox now starts the writer (the writer then starts it)
      edges.push({ id: `e-${sw}-out`, source: sw, sourceHandle: 'output', target: v, targetHandle: 'input' });
      if (!edges.some((e) => e.target === vb.id && e.targetHandle === 'opt:script')) edges.push({ id: `e-${v}-give`, source: v, sourceHandle: 'value', target: vb.id, targetHandle: 'opt:script' });
      edges.push({ id: `e-${sw}-finish`, source: sw, sourceHandle: 'finish', target: vb.id, targetHandle: 'trigger' });
    }
    for (const k of ['own', 'target', 'ctxNodes', 'model', 'effort', 'loadedRun']) delete d[k];
    changed = true;
  }
  { const OLD = {'scriptwriter': 'Script Writer', 'research': 'Research', 'glbmaker': 'GLB Maker', 'autocut': 'WebAV Autocut Agent', 'transcriptsplit': 'Transcript Splitter', 'webcontext': 'Context from web', 'templategen': 'Template Generator'}; // agent nodes gained "Agent" in their default names: rename the ones still on the old default
    for (const n of nodes) if (n.type === 'autocut' && n.data?.title === 'WebAV Autocut') { n.data = { ...n.data, title: TOOL_LABEL.autocut }; changed = true; } // the oldest default name
    for (const n of nodes) if (OLD[n.type] && n.data?.title === OLD[n.type] && TOOL_LABEL[n.type] !== OLD[n.type]) { n.data = { ...n.data, title: TOOL_LABEL[n.type] }; changed = true; } }
  { const wa = new Set(nodes.filter((n) => n.type === 'webapp').map((n) => n.id)); const keep = edges.filter((e) => !(wa.has(e.source) && e.sourceHandle === 'receive')); // Web Interface lost its On Submit port: buttons send the inputs
    if (keep.length !== edges.length) { edges.splice(0, edges.length, ...keep); changed = true; } }
  { const mt = new Set(nodes.filter((n) => n.type === 'mcptool').map((n) => n.id)); const keep = edges.filter((e) => !(mt.has(e.source) && e.sourceHandle === 'fail')); // MCP Tools lost their On Fail port: the caller gets the error
    if (keep.length !== edges.length) { edges.splice(0, edges.length, ...keep); changed = true; } }
  // The Virtual Desktop Agent follows the speech's Transcript, not a script text: drop the wire of its old Script input
  { const vd = new Set(nodes.filter((n) => n.type === 'vdesktop').map((n) => n.id)); const keep = edges.filter((e) => !(vd.has(e.target) && e.targetHandle === 'opt:script'));
    if (keep.length !== edges.length) { edges.splice(0, edges.length, ...keep); changed = true; } }
  for (const n of nodes) if (n.type === 'sfx' && n.data?.file && upgradeRef(n.data.file) !== n.data.file) { n.data = { ...n.data, file: upgradeRef(n.data.file) }; changed = true; }
  // The Filter node (Media -> Filter -> Video / Media Splitter) became the Chroma Key ToolBox node. The node keeps its id (Media Splitter outputs point at it with filterFrom) and its
  // key settings; its Media node stays attached to it; the Video node (or Splitter) it fed gets a Media node of its own, wired to the Chroma Key's Preview port, that carries
  // "filterFrom" (keyed live, as before). Assets that hung off the Filter (keyed elements agents placed) become plain Assets of that node: the Chroma Key does not do those.
  for (const f of nodes.filter((n) => n.type === 'filter')) {
    const pe = edges.find((e) => e.source === f.id && !e.sourceHandle); const parent = pe && nodes.find((n) => n.id === pe.target);
    const kids = edges.filter((e) => e.target === f.id && !e.sourceHandle).map((e) => nodes.find((n) => n.id === e.source)).filter(Boolean);
    const media = kids.find((k) => k.type === 'media' && k.data?.file);
    f.type = 'chromakey'; f.data = { title: TOOL_LABEL.chromakey, enabled: f.data?.enabled !== false, ...chromaParams(f.data) };
    if (pe) edges.splice(edges.indexOf(pe), 1);
    for (const a of kids.filter((k) => k.type === 'assets')) { const ae = edges.find((e) => e.source === a.id && e.target === f.id && !e.sourceHandle); if (!ae) continue; if (parent) ae.target = parent.id; else edges.splice(edges.indexOf(ae), 1); }
    if (media && parent) {
      const id = `${f.id}-keyed`;
      if (!nodes.some((n) => n.id === id)) {
        nodes.push({ id, type: 'media', position: { x: parent.position.x - 260, y: parent.position.y + 190 }, data: { file: media.data.file, in: media.data.in, out: media.data.out, filterFrom: f.id } });
        edges.push({ id: `e-${id}`, source: id, target: parent.id, targetHandle: 'attach' });
        edges.push({ id: `e-${f.id}-preview`, source: f.id, sourceHandle: `${CK_PREVIEW}${media.id}`, target: id, targetHandle: 'input' });
      }
    }
    changed = true;
  }
  const settings = { ...(project.settings || {}) };
  const legacyMusic = settings.audio?.music;
  if (Array.isArray(legacyMusic)) {
    const firstVideo = [...nodes].filter(isVideo).sort((a, b) => a.position.x - b.position.x)[0];
    if (firstVideo) {
      for (const m of legacyMusic) if (m.file) add(firstVideo, 'music', { file: m.file, volume: m.volume ?? 0.3, duck: m.duck ?? 0.35, loop: m.loop !== false, delaySec: m.startSec || 0, fadeInSec: 1, fadeOutSec: 2, span: 'rest' });
      delete settings.audio; changed = true;
    }
  }
  return { project: changed ? { ...project, nodes, edges, settings } : project, changed };
}

// ---- Ports (mirror of frontend/src/lib/graph.js)
// Tool nodes: left "trigger" (in); right "output" (data), "finish" and "fail" (triggers out). Incoming Webhook: right "out:<id>" (data, one per output row) and "receive" (trigger).
// Start: left "trigger-preview", "trigger-bulk" (regenerate ALL previews) and "trigger-render".
export const TRIGGER_OUT = ['finish', 'fail', 'receive', 'preview', 'render', 'true', 'false', 'next', 'do', 'evaluate', 'intact']; // 'intact': the String Splitter's On Intact; 'do' / 'evaluate': the Repeat node's body and condition triggers; 'next': the List / Map Iterator's per-item trigger; // 'true' / 'false': the Comparison Operator's ports; 'preview' / 'render': the two ports of the Finish node
export const isTriggerEdge = (e) => TRIGGER_OUT.includes(e?.sourceHandle) && (e?.targetHandle === 'trigger' || String(e?.targetHandle).startsWith('trigger-'));
