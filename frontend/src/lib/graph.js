// Mirror of backend/src/lib/graph.js — keep the two in sync.
export const MAIN_TYPES = ['start', 'finish', 'video', 'transition', 'scene'];
export const ATTACH_TYPES = ['prompt', 'examples', 'assets', 'skill', 'context', 'music', 'sfx', 'media', 'transcript', 'brand', 'template', 'mcptool'];
export const TOOL_TYPES = ['screencast', 'wpm', 'transmod', 'setvalue', 'randomnumber', 'framepuller', 'base64enc', 'base64dec', 'scriptwriter', 'voicebox', 'transcribe', 'research', 'autocut', 'webcontext', 'pptx', 'pptemplate', 'recorder', 'templategen', 'glbmaker', 'inwebhook', 'webapp', 'outwebhook', 'mediasplit', 'mediamerge', 'mediainject', 'transcriptsplit', 'shellcmd', 'delay', 'startup', 'variable', 'compare', 'arithmetic', 'mcpserver', 'chromakey', 'previewscreen', 'fishprofile', 'fishclone', 'fishscript', 'fishhealth', 'strtransform', 'listiter', 'mapiter', 'repeat', 'strsplit', 'agentnode', 'vdesktop', 'actionsync'];
// ToolBox nodes where Claude does the work: the "Agents" section, badge "Agent" (mirror of backend/src/lib/graph.js)
export const AGENT_TYPES = ['scriptwriter', 'research', 'webcontext', 'templategen', 'glbmaker', 'autocut', 'transcriptsplit', 'mediainject', 'fishscript', 'agentnode', 'vdesktop', 'screencast'];
export const isAgentTool = (n) => AGENT_TYPES.includes(n?.type ?? n);
export const TOOL_LABEL = { transmod: 'Transcript One-Way Modulator', setvalue: 'Set Value', randomnumber: 'Random Number', framepuller: 'Single-Frame Puller', base64enc: 'Base64 Encoder', base64dec: 'Base64 Decoder', chromakey: 'Chroma Key', previewscreen: 'Preview Screen', scriptwriter: 'Script Writer Agent', voicebox: 'VoiceBox', transcribe: 'Transcribe', research: 'Research Agent', autocut: 'Autocut Agent', webcontext: 'Web Context Agent', pptx: 'Presentation Parser → Video Nodes', pptemplate: 'Presentation as Template', recorder: 'Recorder', templategen: 'Template Generator Agent', glbmaker: 'GLB Agent', inwebhook: 'Incoming Webhook', webapp: 'Web Interface', outwebhook: 'Outgoing Webhook', mediasplit: 'Media Splitter', mediamerge: 'Media Merger', mediainject: 'Media Injector Agent', transcriptsplit: 'Transcript Splitter Agent', shellcmd: 'Run Shell Command', delay: 'Delay', startup: 'Startup Trigger', variable: 'Variable', compare: 'Comparison Operator', arithmetic: 'Arithmetic Operator', mcpserver: 'MCP Server', fishprofile: 'Fish Voice Profile', fishclone: 'Fish Voice Clone', fishscript: 'Fish Scripting Agent', strtransform: 'String Transformer', fishhealth: 'Fish Audio Health Check', listiter: 'List Iterator', mapiter: 'Map Iterator', repeat: 'Repeat', strsplit: 'String Splitter', agentnode: 'Agent', vdesktop: 'Virtual Desktop Agent', screencast: 'Screencast Scripting Agent', wpm: 'WPM Calculator', actionsync: 'Action Sync' };
export const TOOL_ICON = { screencast: 'pen', wpm: 'chart', vdesktop: 'monitor', actionsync: 'timer', transmod: 'transcript', setvalue: 'pen', randomnumber: 'swap', framepuller: 'image', base64enc: 'file', base64dec: 'file', chromakey: 'palette', previewscreen: 'media', mediainject: 'timer', arithmetic: 'plus', scriptwriter: 'pen', voicebox: 'volume', transcribe: 'transcript', research: 'search', autocut: 'scissors', webcontext: 'globe', pptx: 'chart', pptemplate: 'palette', recorder: 'record', templategen: 'flask', glbmaker: 'cube', inwebhook: 'inbox', webapp: 'globe', outwebhook: 'upload', mediasplit: 'scissors', mediamerge: 'link', transcriptsplit: 'scissors', shellcmd: 'terminal', delay: 'timer', startup: 'spark', variable: 'box', compare: 'swap', mcpserver: 'plug', fishprofile: 'mic', fishclone: 'volume', fishscript: 'type', strtransform: 'swap', fishhealth: 'check', listiter: 'swap', mapiter: 'swap', repeat: 'swap', strsplit: 'swap', agentnode: 'bot' };
export const isMain = (n) => MAIN_TYPES.includes(n?.type);
export const isTool = (n) => TOOL_TYPES.includes(n?.type);
export const isAttachment = (n) => ATTACH_TYPES.includes(n?.type);
export const isTerminal = (n) => n?.type === 'start' || n?.type === 'finish';
export const isVideo = (n) => n?.type === 'video' || n?.type === 'scene';
export const isTransition = (n) => n?.type === 'transition';

// Attachments on the START node are shared with every node; on any other node they are private to that node.
export const PARENTS = { prompt: ['start', 'video', 'transition', 'scriptwriter', 'research', 'webcontext', 'templategen', 'glbmaker', 'transcriptsplit', 'autocut', 'vdesktop', 'screencast'], examples: ['start', 'video', 'transition', 'templategen', 'glbmaker'], assets: ['start', 'video', 'transition', 'vdesktop', 'templategen', 'glbmaker'], skill: ['start', 'video', 'transition', 'agentnode', 'vdesktop', 'screencast', 'scriptwriter', 'templategen', 'glbmaker'], context: ['start', 'video', 'transition', 'scriptwriter', 'research', 'webcontext', 'templategen', 'glbmaker', 'vdesktop', 'screencast'], music: ['video', 'templategen'], sfx: ['start', 'video', 'transition', 'templategen'],
  media: ['video', 'transcribe', 'autocut', 'templategen', 'mediasplit', 'chromakey'], transcript: ['video', 'scriptwriter', 'screencast', 'research', 'autocut', 'templategen', 'glbmaker', 'mediasplit', 'transcriptsplit'], brand: ['start', 'video', 'transition', 'templategen'], template: ['video', 'transition', 'templategen'],
  mcptool: ['mcpserver'] }; // MCP Tool: only on an MCP Server node
export const ATTACH_LABEL = { prompt: 'Prompt', examples: 'Examples', assets: 'Assets', skill: 'Skill', context: 'Context', music: 'Background Track', sfx: 'Sound Pack', media: 'Media', transcript: 'Transcript', brand: 'Brand', template: 'Template', mcptool: 'MCP Tool' };
export const ATTACH_ICON = { prompt: 'edit', examples: 'image', assets: 'box', skill: 'spark', context: 'clipboard', music: 'music', sfx: 'volume', media: 'media', transcript: 'transcript', brand: 'palette', template: 'puzzle', mcptool: 'plug' };

// One-line "what is this for" shown in the hover suggestions on a node's attach dot.
export const ATTACH_HINT = {
  prompt: 'Tell the agents what should happen here',
  examples: 'Reference images to imitate',
  assets: 'Logos, screenshots, clips to use on screen',
  skill: 'A saved recipe the agents must follow',
  context: 'Background info: pasted text, images, links (not commands)',
  music: 'Background track with automatic ducking',
  sfx: 'A sound pack the agents pick effects from',
  media: 'ONE audio or video file: the source of a Video node, or the input of a Transcribe node',
  transcript: 'A transcript: the words of a Video node, or text for VoiceBox / Research',
  brand: 'Colors, fonts, logo, guidelines for this node (on Start: replaces the project brand kit)',
  template: 'A saved SceneClaw clip or pasted Remotion code the agent applies as it is',
  mcptool: 'A tool this project offers to AI clients: name, description, parameters; its parameters feed sub-nodes and its On Finish starts tools',
};
// Suggestions for a node's attach dot: what is missing first (recommended), then the rest.
export function attachSuggestions(node) {
  const t = parentType(node); const att = node.data?._att || {};
  const allowed = Object.keys(PARENTS).filter((k) => PARENTS[k].includes(t));
  const missing = { prompt: !att.prompt, music: !att.music, sfx: !att.sfx, examples: !att.examples, assets: !att.assets, media: !att.media };
  const rank = { prompt: 0, context: 1, media: 2, transcript: 3, examples: 4, assets: 5, brand: 6, music: 7, sfx: 8, skill: 9, template: 10, mcptool: 0 };
  return allowed.map((k) => ({ type: k, recommended: t !== 'start' && !!missing[k] && (['prompt', 'music'].includes(k) || (k === 'media' && (t === 'transcribe' || t === 'mediasplit'))) })).sort((a, b) => (b.recommended - a.recommended) || (rank[a.type] - rank[b.type]));
}

export const TRANSITION_STYLES = [['fade', 'Fade'], ['slide', 'Slide'], ['wipe', 'Wipe'], ['flip', 'Flip'], ['clock-wipe', 'Clock-wipe'], ['cut', 'Hard-cut'], ['custom', 'Custom']];
const LABEL = Object.fromEntries(TRANSITION_STYLES);
export const transitionTitle = (style) => `${LABEL[style] || 'Fade'} Transition`;
export function nodeTitle(n) {
  if (!n) return '';
  if (isTransition(n)) return n.data?.titleAuto === false && n.data?.title ? n.data.title : transitionTitle(n.data?.style || 'fade');
  if (isTerminal(n)) return n.type === 'start' ? 'Start' : 'Finish';
  if (isAttachment(n)) return ATTACH_LABEL[n.type];
  if (isTool(n)) return n.data?.title || TOOL_LABEL[n.type];
  return n.data?.title || 'Video Node';
}

export const parentType = (n) => (n?.type === 'scene' ? 'video' : n?.type);
export function mainEdges(nodes, edges) { const ids = new Set(nodes.filter(isMain).map((n) => n.id)); return edges.filter((e) => ids.has(e.source) && ids.has(e.target) && !['finish', 'fail', 'receive', 'preview', 'render', 'true', 'false', 'next', 'do', 'evaluate', 'intact'].includes(e.sourceHandle)); } // trigger wires are not timeline edges
export function attachmentsOf(nodes, edges, parentId) {
  const ids = new Set(edges.filter((e) => e.target === parentId && !e.sourceHandle).map((e) => e.source));
  return nodes.filter((n) => isAttachment(n) && ids.has(n.id)).sort((a, b) => a.position.y - b.position.y);
}
export function parentOf(nodes, edges, attId) {
  const e = edges.find((x) => x.source === attId && !x.sourceHandle); // an attach edge has no source handle (an MCP Tool's parameter / trigger wires do)
  return e ? nodes.find((n) => n.id === e.target && (isMain(n) || isTool(n))) || null : null;
}

// ---- Filter nodes (media → filter → video). Only chroma key for now. Mirror of backend/src/lib/graph.js.
// Same four controls as Remotion's colorKey() (@remotion/effects); defaults are the ones its docs list.
export const CHROMA_DEFAULTS = { keyColor: '#00ff00', similarity: 0.18, smoothness: 0.08, spillSuppression: 0.25 };
const AUDIO_FILE = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus)$/i; // same list as the backend (compose.js isAudioName)
export const isAudioFile = (f) => AUDIO_FILE.test(String(f || ''));
const clamp01 = (v, d) => (Number.isFinite(+v) ? Math.max(0, Math.min(1, +v)) : d);
export const chromaParams = (d = {}) => ({ keyColor: /^#[0-9a-f]{6}$/i.test(d.keyColor || '') ? d.keyColor.toLowerCase() : CHROMA_DEFAULTS.keyColor, similarity: clamp01(d.similarity, CHROMA_DEFAULTS.similarity), smoothness: clamp01(d.smoothness, CHROMA_DEFAULTS.smoothness), spillSuppression: clamp01(d.spillSuppression, CHROMA_DEFAULTS.spillSuppression) });
// Chroma Key (ToolBox node): each attached Media node gets a Preview and a Render output port (handles ck-preview:<id> / ck-render:<id>).
export const CK_PREVIEW = 'ck-preview:'; export const CK_RENDER = 'ck-render:';
// Preview Screen: its left "input" takes a Media node's "give", or an Assets node's "give" when that node holds a file the screen can show.
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i; const VIDEO_FILE = /\.(mp4|webm|mov|m4v|mkv|ogv)$/i;
export const previewKind = (f) => (IMAGE_FILE.test(String(f || '')) ? 'image' : VIDEO_FILE.test(String(f || '')) ? 'video' : isAudioFile(f) ? 'audio' : null);
// what a node would show on a Preview Screen: { ref (project path), kind, in, out, alpha, label } or null
export function previewSourceOf(node) {
  if (node?.type === 'media' && node.data?.file) { const k = previewKind(node.data.file); return k ? { ref: `videos/${node.data.file}`, kind: k, in: node.data.in, out: node.data.out, alpha: node.data.alpha, label: String(node.data.file).split('/').pop() } : null; }
  if (node?.type === 'assets') { const f = (node.data?.files || []).find((x) => previewKind(x)); return f ? { ref: f, kind: previewKind(f), label: String(f).split('/').pop() } : null; }
  return null;
}
// The Media node a video node takes its picture from (attached directly).
export const mediaOf = (nodes, edges, videoId) => attachmentsOf(nodes, edges, videoId).find((a) => a.type === 'media' && a.data?.file) || null;
// The Chroma Key node that keys a Video node: the one its Media node carries ("filterFrom")
export function videoFilter(nodes, edges, videoId) {
  const m = mediaOf(nodes, edges, videoId); const id = m?.data?.filterFrom;
  const f = (id && nodes.find((n) => n.id === id && n.type === 'chromakey')) || null;
  // a Media Splitter output stays keyed only while the splitter's source Media is keyed by the same Chroma Key (as backend graph.js mediaFilterOf)
  const via = f && m.data.keyedVia && nodes.find((n) => n.id === m.data.keyedVia && n.type === 'mediasplit');
  if (via) { const src = mediaOf(nodes, edges, via.id); if (src && src.data?.filterFrom !== f.id) return null; }
  return f;
}
// The Media node a node takes its picture from. -> { media }
export const sourceMediaOf = (nodes, edges, id) => ({ media: mediaOf(nodes, edges, id) });
export const promptOf = (nodes, edges, n) => attachmentsOf(nodes, edges, n.id).filter((a) => a.type === 'prompt').map((a) => a.data?.text?.trim()).filter(Boolean).join('\n\n');
// Mirror of the backend's needsGeneration (compose.js): clips never run agents, a prompt "out of agentic context" (isolated) does not count,
// and a Prompt on Start reaches every video node (transitions stay plain unless custom or given their own prompt).
const agentPrompt = (nodes, edges, id) => attachmentsOf(nodes, edges, id).some((a) => a.type === 'prompt' && !a.data?.isolated && a.data?.text?.trim());
export const needsGeneration = (nodes, edges, n) => {
  if (isTerminal(n) || n.data?.clipId) return false;
  const own = agentPrompt(nodes, edges, n.id);
  if (isTransition(n)) return n.data?.style === 'custom' || own;
  const start = nodes.find((x) => x.type === 'start');
  return own || (!!start && start.id !== n.id && agentPrompt(nodes, edges, start.id));
};

// One-line summary shown on an attachment node in the canvas.
export function attachSummary(n) {
  const d = n.data || {}; const base = (f) => String(f).split('/').pop();
  switch (n.type) {
    case 'prompt': { const t = d.text?.trim() || ''; return t ? t.slice(0, 80) + (t.length > 80 ? '…' : '') : 'Empty — click to write'; }
    case 'examples': if (d.slide && d.files?.length) return `Slide ${d.slide}${d.slideTitle ? ` · ${d.slideTitle.slice(0, 50)}` : ''}`; return d.files?.length ? `${d.files.length} image${d.files.length > 1 ? 's' : ''}` : 'No images selected';
    case 'assets': return d.files?.length ? `${d.files.length} file${d.files.length > 1 ? 's' : ''}` : 'No files selected';
    case 'skill': return d.files?.length ? d.files.map(base).join(', ') : 'No skill selected';
    case 'context': { const lab = d.label ? `${d.label} · ` : ''; const n = [d.text?.trim() && `${d.text.trim().length} chars`, d.images?.length && `${d.images.length} image${d.images.length > 1 ? 's' : ''}`, String(d.urls || '').split(/\s+/).filter((u) => /^https?:\/\//i.test(u)).length && 'links'].filter(Boolean); return n.length ? `${lab}${(d.text || '').trim().slice(0, 50)}${(d.text || '').trim().length > 50 ? '… ' : ' '}· ${n.join(' · ')}`.trim() : 'Empty — paste text, images or links'; }
    case 'music': return d.file ? `${base(d.file)} · ${Math.round((d.volume ?? 0.3) * 100)}%` : 'No file selected';
    case 'media': return d.file ? `${base(d.file)}${d.filterFrom ? ' · keyed by Chroma Key' : ''}` : 'No file selected';
    case 'transcript': return d.file ? base(d.file) : 'No transcript selected';
    case 'brand': return [d.name, d.colors?.length && `${d.colors.length} colors`, d.fonts?.heading || d.fonts?.body, d.logo && 'logo'].filter(Boolean).join(' · ') || 'Empty — set colors, fonts, logo';
    case 'template': return (d.name?.trim() ? `${d.name.trim()} · ` : '') + (d.static ? 'Static · ' : '') + (d.madeBy ? `Example · ${d.static ? '' : `${d.durationSec || 5}s · `}${(d.code || '').trim().split('\n').length} lines` : d.mode === 'code' ? (d.code?.trim() ? `Pasted code · ${d.code.trim().split('\n').length} lines` : 'Empty — paste Remotion code') : d.clipName ? `Clip · ${d.clipName}` : 'No clip selected');
    case 'sfx': return d.tone && !d.file ? 'Tone.js sound · not saved yet' : d.tone ? `Tone.js · ${base(d.file)} · at ${d.atSec ?? 0}s` : d.file ? `${base(d.file)} · at ${d.atSec ?? 0}s (single sound)` : d.pack ? `${d.pack.replace('/', ' · ')} · agents pick the sounds` : 'No pack selected';
    default: return '';
  }
}

// Non-blocking problems with attachments (they never stop generation, they are just ignored).
export function attachmentWarnings(nodes, edges) {
  const out = [];
  for (const a of nodes.filter(isAttachment)) {
    if (a.type === 'template' && a.data?.madeBy) continue; // generated template: waits unconnected until attached
    if (edges.some((e) => e.source === a.id && e.sourceHandle === 'give')) continue; // feeds a tool's input through its give port: in use
    const parent = parentOf(nodes, edges, a.id);
    if (!parent) out.push(`${ATTACH_LABEL[a.type]} node isn't connected to a video or transition node — it is ignored.`);
    else if (!PARENTS[a.type].includes(parentType(parent))) out.push(`${ATTACH_LABEL[a.type]} can't be attached to a ${parentType(parent)} node — ignored.`);
  }
  return out;
}

// Manim nodes are video nodes with data.engine === 'manim' (same sub-nodes, same timeline behaviour; a different animation engine).
export const isManim = (n) => (n?.type === 'video' || n?.type === 'scene') && n?.data?.engine === 'manim';
// ThreeD Video nodes: video nodes with data.engine === 'three' (a real-time 3D scene, react-three-fiber inside Remotion). Same sub-nodes and timeline behaviour as a Video node.
export const isThree = (n) => (n?.type === 'video' || n?.type === 'scene') && n?.data?.engine === 'three';
// Hyperframe Video nodes: video nodes with data.engine === 'hyperframes' (a HyperFrames HTML/GSAP composition as the overlay over the node's video). Same sub-nodes and timeline behaviour as a Video node.
export const isHyperframe = (n) => (n?.type === 'video' || n?.type === 'scene') && n?.data?.engine === 'hyperframes';
// Engine of a node / of an agent: 'remotion' (default), 'manim', 'three' or 'hyperframes'. A scene-writing agent works ONLY on nodes of its own engine (mirror of backend/src/lib/engines.js).
const ENGINES = ['manim', 'three', 'hyperframes'];
export const nodeEngine = (n) => ((n?.type === 'video' || n?.type === 'scene') && ENGINES.includes(n?.data?.engine) ? n.data.engine : 'remotion');
export const agentEngine = (a) => (ENGINES.includes(a?.engine) ? a.engine : 'remotion');
// Which agents work on a node: each scene-writing agent (Remotion / Manim / ThreeD) only on nodes of its own engine; planners and tools on any.
export const agentsForNode = (agents, node) => agents.filter((a) => !a.producesScene || agentEngine(a) === nodeEngine(node));
// Agents offered in lists: an engine agent (Manim, ThreeD) exists only while the project has a node of that engine.
// Generate Preview panel: a scene-writing agent is listed only if the project has a timeline node it would work on (a ThreeD-only project does not list the Remotion Agent).
export const pipelineAgents = (agents, project) => agents.filter((a) => !a.producesScene || (project?.nodes || []).some((n) => (n.type === 'video' || n.type === 'scene' || n.type === 'transition') && nodeEngine(n) === agentEngine(a)));
export const engineAgents = (agents, project) => agents.filter((a) => agentEngine(a) === 'remotion' || (project?.nodes || []).some((n) => nodeEngine(n) === agentEngine(a)));

// ToolBox output ports. A tool that produces a sub-node has an "output" port (right side); a sub-node of one of these types has an "input" port (left side).
// Drawing an edge  tool(output) -> sub-node(input)  means: when the tool finishes, REPLACE that sub-node's content with the new result (no new node).
// With nothing connected, a new sub-node is created beside the tool, as before. EVERY new tool that makes a sub-node must be listed here.
export const TOOL_OUTPUTS = { transmod: ['transcript'], setvalue: ['variable'], randomnumber: ['variable'], framepuller: ['media'], base64enc: ['variable'], base64dec: ['media', 'assets', 'transcript', 'context'], scriptwriter: ['variable'], arithmetic: ['variable'], voicebox: ['media'], mediamerge: ['media'], mediainject: ['media', 'transcript'], transcribe: ['transcript'], autocut: ['transcript', 'media'], research: ['context'], webcontext: ['context'], glbmaker: ['assets'], templategen: ['template'], pptemplate: ['assets', 'examples'], fishprofile: ['variable'], fishclone: ['media'], recorder: ['media'], fishscript: ['variable'], strtransform: ['variable'], fishhealth: ['variable'], strsplit: ['variable'], agentnode: ['variable'], vdesktop: ['media', 'variable'], screencast: ['variable'], wpm: ['variable'], actionsync: ['media', 'transcript'] };
export const INPUT_TYPES = [...new Set(Object.values(TOOL_OUTPUTS).flat())];
export const isOutputEdge = (e) => e?.sourceHandle === 'output';
// sub-nodes of `type` wired to the tool's output port
export const outputTargets = (nodes, edges, toolId, type) => { const ids = new Set(edges.filter((e) => e.source === toolId && isOutputEdge(e)).map((e) => e.target)); return nodes.filter((n) => ids.has(n.id) && (!type || n.type === type)); };

// ---- Ports (mirror of backend/src/lib/graph.js)
// Tool nodes: left "trigger" (in); right "output" (data), "finish" and "fail" (triggers out). Incoming Webhook: right "out:<id>" (one data port per output row) and "receive" (trigger).
// Start: left "trigger-preview", "trigger-bulk" (regenerate ALL previews) and "trigger-render".
export const NO_TRIGGER_TOOLS = ['previewscreen', 'recorder', 'inwebhook', 'webapp', 'mcpserver', 'startup', 'variable']; // no Trigger input (a recording needs a person; the webhook is started from outside)
export const hasTriggerIn = (n) => isTool(n) && !NO_TRIGGER_TOOLS.includes(n.type);
export const hasFinishOut = (n) => isTool(n) && n.type !== 'previewscreen' && n.type !== 'recorder' && n.type !== 'inwebhook' && n.type !== 'webapp' && n.type !== 'mcpserver' && n.type !== 'variable';
export const isTriggerSource = (c) => ['finish', 'fail', 'receive', 'preview', 'render', 'true', 'false', 'next', 'do', 'evaluate', 'intact'].includes(c.sourceHandle); // true / false: the Comparison Operator; preview / render: the Finish node's ports
// What a sub-node can receive from a webhook (served by the backend: formats.js is the single source; this is the fallback until it loads)
export let webhookFormats = { prompt: { kind: 'text' }, context: { kind: 'text' }, template: { kind: 'text' }, examples: { kind: 'file' }, assets: { kind: 'file' }, skill: { kind: 'file' }, media: { kind: 'file' }, transcript: { kind: 'file' }, music: { kind: 'file' }, pptx: { kind: 'file', toolOnly: true }, pptemplate: { kind: 'file', toolOnly: true } };
export const setWebhookFormats = (f) => { webhookFormats = f || webhookFormats; };
// Options ON a ToolBox node that an Incoming Webhook field / MCP parameter can set: port "opt:<key>" on the tool's left side.
// Served by the backend (formats.js TOOL_OPTIONS is the single source); this fallback only gives the ports until it loads.
export let toolOptions = {
  agentnode: [{ key: 'task', label: 'Task', kind: 'text' }, { key: 'model', label: 'Model', kind: 'enum' }, { key: 'effort', label: 'Effort', kind: 'enum' }],
  screencast: [{ key: 'script', label: 'Script', kind: 'text' }, { key: 'model', label: 'Model', kind: 'enum' }, { key: 'effort', label: 'Effort', kind: 'enum' }],
  vdesktop: [{ key: 'mediaName', label: 'Media name', kind: 'text' }, { key: 'model', label: 'Model', kind: 'enum' }, { key: 'effort', label: 'Effort', kind: 'enum' }],
  actionsync: [{ key: 'actions', label: 'Actions', kind: 'text' }, { key: 'mediaName', label: 'Media name', kind: 'text' }],
  scriptwriter: [{ key: 'model', label: 'Model', kind: 'enum' }, { key: 'effort', label: 'Effort', kind: 'enum' }],
  voicebox: [{ key: 'script', label: 'Script', kind: 'text' }, { key: 'profile', label: 'Voice', kind: 'enum' }, { key: 'tone', label: 'Tone / emotion', kind: 'enum' }, { key: 'mediaName', label: 'Media name', kind: 'text' }],
  strtransform: [{ key: 'matchCase', label: 'Match case', kind: 'boolean' }],
  strsplit: [{ key: 'removeEmpty', label: 'Remove empty values', kind: 'boolean' }],
  fishprofile: [{ key: 'voiceName', label: 'Voice name', kind: 'text' }],
  transmod: [{ key: 'modulation', label: 'Modulation Value', kind: 'number', integer: true }, { key: 'mergeLeftover', label: 'Merge the short last group', kind: 'boolean' }],
  fishclone: [{ key: 'script', label: 'Script', kind: 'text' }, { key: 'voice', label: 'Voice ID', kind: 'enum' }, { key: 'model', label: 'Model', kind: 'enum' }, { key: 'mediaName', label: 'Media name', kind: 'text' }, { key: 'temperature', label: 'Temperature', kind: 'number' }, { key: 'topP', label: 'Top P', kind: 'number' }, { key: 'srt', label: 'Word-level SRT', kind: 'boolean' }],
  fishscript: [{ key: 'script', label: 'Script', kind: 'text' }, { key: 'instructions', label: 'Instructions', kind: 'text' }, { key: 'model', label: 'Model', kind: 'enum' }, { key: 'effort', label: 'Effort', kind: 'enum' }],
  transcribe: [{ key: 'words', label: 'Word-level transcript', kind: 'boolean' }],
  research: [{ key: 'model', label: 'Model', kind: 'enum' }, { key: 'effort', label: 'Effort', kind: 'enum' }],
  autocut: [{ key: 'model', label: 'Model', kind: 'enum' }, { key: 'effort', label: 'Effort', kind: 'enum' }],
  webcontext: [{ key: 'url', label: 'Link', kind: 'text' }, { key: 'model', label: 'Model', kind: 'enum' }, { key: 'effort', label: 'Effort', kind: 'enum' }],
  glbmaker: [{ key: 'durationSec', label: 'Duration (s)', kind: 'number' }, { key: 'model', label: 'Model', kind: 'enum' }, { key: 'effort', label: 'Effort', kind: 'enum' }],
  templategen: [{ key: 'engine', label: 'Engine', kind: 'enum', source: 'template-engines' }, { key: 'durationSec', label: 'Duration (s)', kind: 'number' }, { key: 'static', label: 'Static', kind: 'boolean' }],
};
export const setToolOptions = (o) => { toolOptions = o || toolOptions; };
export const OPT_PREFIX = 'opt:';
export const isOptionHandle = (h) => String(h || '').startsWith(OPT_PREFIX);
// Start node: a Model and an Effort choice for every agent that applies to this project (backend formats.js startOptions is the same rule).
// Manim / ThreeD agents only appear while a node of that engine exists.
export let agentList = [];
export const setAgentList = (a) => { agentList = a || []; };
const agentUsed = (a, nodes) => !a.producesScene || !ENGINES.includes(a.engine) || nodes.some((n) => (n.type === 'video' || n.type === 'scene') && n.data?.engine === a.engine);
const startOpt = (key) => {
  if (key === 'ratio') return { key, label: 'Aspect ratio', kind: 'enum', source: 'ratios', what: 'ratio' };
  const m = /^(model|effort):(.+)$/.exec(String(key)); const a = m && agentList.find((x) => x.id === m[2]); if (!a) return undefined;
  const who = a.name.replace(/ Agent$/i, '');
  return { key, label: `${who} · ${m[1] === 'model' ? 'Model' : 'Effort'}`, kind: 'enum', source: m[1] === 'model' ? `models:${a.id}` : 'efforts', agent: a.id, what: m[1] };
};
export const startAgentOptions = (nodes) => [startOpt('ratio'), ...agentList.filter((a) => agentUsed(a, nodes)).flatMap((a) => [startOpt(`model:${a.id}`), startOpt(`effort:${a.id}`)])];
export const optionOf = (type, handle) => (type === 'start' ? (String(handle).startsWith(OPT_PREFIX) ? startOpt(String(handle).slice(OPT_PREFIX.length)) : undefined) : (toolOptions[type] || []).find((o) => `${OPT_PREFIX}${o.key}` === handle));
// ---- Variable: text, number, boolean, choice (a list) or file. Wiring its "give" port into a typed input LOCKS its type to that input.
export const VAR_TYPES = ['text', 'number', 'boolean', 'choice', 'file', 'map', 'list'];
export const VAR_LABEL = { text: 'Text', number: 'Number', boolean: 'True / False', choice: 'Choice', file: 'File', map: 'Map', list: 'List' };
// A List holds an ordered list of text items as JSON text (backend lib/stringmap.js)
export const parseItems = (v) => { try { const l = JSON.parse(String(v ?? '') || '[]'); return Array.isArray(l) ? l.filter((x) => x != null && typeof x !== 'object').map(String) : []; } catch { return []; } };
export const itemsJson = (items) => JSON.stringify(items.map((x) => String(x ?? '')));
// A Map holds an ordered list of replacement rules [{ key, value }] as JSON text (backend lib/stringmap.js)
export const parseRules = (v) => { try { const l = JSON.parse(String(v ?? '') || '[]'); return Array.isArray(l) ? l.filter((r) => r && typeof r === 'object').map((r) => ({ key: String(r.key ?? ''), value: String(r.value ?? '') })) : []; } catch { return []; } };
export const rulesJson = (rules) => JSON.stringify(rules.map((r) => ({ key: String(r.key ?? ''), value: String(r.value ?? '') })));
export const varKind = (n) => (VAR_TYPES.includes(n?.data?.type) ? n.data.type : 'text');
export const cmpType = (n) => (n?.data?.type === 'number' || n?.data?.type === 'boolean' ? n.data.type : 'text'); // a Comparison Operator compares a choice / file name as text
// what an input port asks of a Variable: { type, key, source, label } (null: not a typed input). Same rules as the server (fieldtargets.js inputInfo)
export function inputInfo(dst, handle) {
  const h = String(handle || ''); const label = (x) => `${nodeTitle(dst)} → ${x}`;
  if (isOptionHandle(h)) { const o = optionOf(dst.type, h); if (!o) return null; const type = o.kind === 'enum' ? 'choice' : o.kind; return { type, key: type === 'choice' ? `choice:${o.source || ''}` : o.integer ? 'integer' : type, ...(o.integer ? { integer: true } : {}), source: o.source, label: label(o.label) }; }
  if (dst.type === 'outwebhook' && h.startsWith('in:')) { const i = (dst.data?.inputs || []).find((x) => `in:${x.id}` === h); if (!i) return null; const type = ['file', 'number', 'boolean'].includes(i.type) ? i.type : 'text'; return { type, key: type === 'file' ? 'file:*' : type, label: label(i.name) }; }
  if (dst.type === 'arithmetic' && h.startsWith('in:')) { const k = (dst.data?.inputs || []).findIndex((x) => `in:${x.id}` === h); return k < 0 ? null : { type: 'number', key: 'integer', integer: true, label: label(`input ${k + 1}`) }; } // whole numbers only
  if (dst.type === 'randomnumber' && (h === 'in:min' || h === 'in:max')) return { type: 'number', key: 'integer', integer: true, label: label(h === 'in:min' ? 'min' : 'max') };
  if (dst.type === 'framepuller' && h === 'in:percent') return { type: 'number', key: 'integer', integer: true, label: label('percent') }; // whole number 0-100
  if (dst.type === 'listiter' && h === 'in:list') return { type: 'list', key: 'list', label: label('list') };
  if (dst.type === 'listiter' && h === 'in:item') return { type: 'text', key: 'text', label: label('item') };
  if (dst.type === 'mapiter' && h === 'in:map') return { type: 'map', key: 'map', label: label('map') };
  if (dst.type === 'mapiter' && (h === 'in:key' || h === 'in:value')) return { type: 'text', key: 'text', label: label(h.slice(3)) };
  if (dst.type === 'strsplit' && (h === 'in:text' || h === 'in:sep')) return { type: 'text', key: 'text', label: label(h === 'in:sep' ? 'split on' : 'text') };
  if (dst.type === 'fishhealth' && h === 'in:key') return { type: 'text', key: 'key', label: label('API key') };
  if (dst.type === 'strtransform' && h === 'in:text') return { type: 'text', key: 'text', label: label('text') };
  if (dst.type === 'strtransform' && h === 'in:map') return { type: 'map', key: 'map', label: label('map') };
  if (dst.type === 'base64dec' && h === 'in:json') return { type: 'text', key: 'text', label: label('JSON') };
  if (dst.type === 'shellcmd' && h === 'in:cmd') return { type: 'text', key: 'text', label: label('command') };
  if (dst.type === 'mediasplit' && h.startsWith('in:')) { const sp = (dst.data?.splits || []).find((x) => `in:${x.id}` === h); return sp ? { type: 'text', key: 'text', label: label(sp.name || 'split') } : null; }
  const f = h === 'input' ? webhookFormats[dst.type] : null; if (!f || dst.type === 'variable') return null;
  return f.kind === 'text' ? { type: 'text', key: 'text', label: nodeTitle(dst) } : { type: 'file', key: `file:${dst.type}`, label: nodeTitle(dst) };
}
export function lockOf(nodes, edges, v) {
  for (const e of edges) { if (e.source !== v.id || e.sourceHandle !== 'value') continue; const dst = nodes.find((n) => n.id === e.target); const i = dst && inputInfo(dst, e.targetHandle); if (i) return i; }
  return null;
}
// the value a Variable keeps when its type changes
export function convertValue(value, to) {
  const s = value == null ? '' : String(value);
  return to === 'boolean' ? value === true || s === 'true' : to === 'number' ? (s.trim() !== '' && Number.isFinite(Number(s)) ? s : '') : to === 'text' ? s : to === 'map' ? (/^\s*\[/.test(s) && parseRules(s).length ? s : '') : to === 'list' ? (/^\s*\[/.test(s) && parseItems(s).length ? s : '') : '';
}
// after a wire from a Variable's "give" port to a typed input: the Variable takes that type
export function retypeVariable(p, c) {
  if (c.sourceHandle !== 'value') return p; const v = p.nodes.find((n) => n.id === c.source); const dst = p.nodes.find((n) => n.id === c.target);
  if (v?.type !== 'variable' || !dst) return p; const i = inputInfo(dst, c.targetHandle); if (!i || i.type === varKind(v)) return p;
  return { ...p, nodes: p.nodes.map((n) => (n.id === v.id ? { ...n, data: { ...n.data, type: i.type, value: convertValue(n.data?.value, i.type) } } : n)) };
}
// what a webhook field / MCP parameter wire points at, for labels in the panels
export function wireTarget(nodes, edges, sourceId, handle) {
  const e = edges.find((x) => x.source === sourceId && x.sourceHandle === handle); const n = e && nodes.find((x) => x.id === e.target); if (!n) return null;
  if (n.type === 'variable' && e.targetHandle === 'input') { const t = lockOf(nodes, edges, n)?.type || varKind(n); return t === 'text' || t === 'file' ? { node: n, kind: t, label: `${nodeTitle(n)} (variable)` } : { node: n, option: { key: 'value', label: 'Value', kind: t === 'choice' ? 'enum' : t }, label: `${nodeTitle(n)} (variable)` }; }
  if (isOptionHandle(e.targetHandle)) { const o = optionOf(n.type, e.targetHandle); return o ? { node: n, option: o, label: `${nodeTitle(n)} → ${o.label}` } : null; }
  if (n.type === 'mediasplit' && String(e.targetHandle).startsWith('in:')) { const s = (n.data?.splits || []).find((x) => `in:${x.id}` === e.targetHandle); return s ? { node: n, kind: 'text', label: `${nodeTitle(n)} → ${s.name || 'split'}` } : null; }
  return webhookFormats[n.type] ? { node: n, kind: webhookFormats[n.type].kind, label: nodeTitle(n) } : null;
}
export const START_TRIGGERS = ['trigger-preview', 'trigger-bulk', 'trigger-render']; // the target ports of the Start node

// The part of the graph a webhook / MCP doc depends on, from the editor's CURRENT (unsaved) state: the node, everything wired to it, and on
// through tool nodes and Variables (a Variable's lock and type come from what ITS value port feeds). The timeline itself (video / transition /
// Start / Finish nodes) is included where reached but not walked through. Full node data, and every edge between the nodes included.
const NOT_WALKED = new Set(['video', 'scene', 'transition', 'start', 'finish']);
export function liveSlice(nodes, edges, rootId) {
  const byId = new Map(nodes.map((n) => [n.id, n])); const seen = new Set([rootId]); const queue = [rootId];
  while (queue.length) {
    const id = queue.shift(); if (id !== rootId && NOT_WALKED.has(byId.get(id)?.type)) continue;
    for (const e of edges) { const o = e.source === id ? e.target : e.target === id ? e.source : null; if (o && !seen.has(o) && byId.has(o)) { seen.add(o); queue.push(o); } }
  }
  return { nodes: [...seen].map((id) => byId.get(id)).filter(Boolean).map((n) => ({ id: n.id, type: n.type, position: n.position, data: n.data })), edges: edges.filter((e) => seen.has(e.source) && seen.has(e.target)).map(({ id, source, sourceHandle, target, targetHandle }) => ({ id, source, sourceHandle, target, targetHandle })) };
}
