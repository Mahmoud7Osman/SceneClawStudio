import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import { api } from '../lib/api.js';
import { toast } from '../lib/notify.jsx';
import { NODE_DRAG, setDrag } from '../lib/dragNode.js';
import { presetTypeLabel, presetLabel, presetHint } from './NodePresets.jsx';
import { ATTACH_ICON, ATTACH_LABEL, ATTACH_HINT, isAttachment, isTerminal, nodeTitle } from '../lib/graph.js';

const SECTIONS = [
  { id: 'timeline', label: 'Timeline', icon: 'film', color: '#7c5cff', hint: 'The chain from Start to Finish' },
  { id: 'logic', label: 'Logic', icon: 'swap', color: '#f97316', hint: 'Triggers, delays, variables, conditions and shell commands: they drive other nodes' },
  { id: 'agents', label: 'Agents', icon: 'spark', color: '#e879f9', hint: 'Claude does the work: writes, researches, decides or makes something from what you attach' },
  { id: 'toolbox', label: 'Toolbox', icon: 'flask', color: '#2dd4bf', hint: 'Independent tools with fixed steps: inputs in, outputs out' },
  { id: 'fish', label: 'Fish Audio', icon: 'mic', color: '#06b6d4', hint: 'Fish Audio voices through its API (needs your API key): clone a voice from samples, speak a script with it, and add pause / delivery tags to the script' },
  { id: 'mcp', label: 'MCP / HTTP', icon: 'plug', color: '#38bdf8', hint: 'Talk to the outside: webhooks in and out, and an MCP server for AI clients' },
  { id: 'attach', label: 'Sub-nodes', icon: 'clipboard', color: '#fbbf24', hint: 'Inputs for a node (prompt, context, background track...): select a node first' },
  { id: 'annotation', label: 'Annotation', icon: 'edit', color: '#ff5c7a', hint: 'Draw on the canvas · saved with the project, not rendered' },
  { id: 'global', label: 'Global Nodes', icon: 'archive', color: '#a78bfa', hint: 'Everything you saved to Global: nodes, node groups, SceneClaw clips and templates. Manage them here (rename, delete, share, import)' },
];
// which section each built-in node lives in (the rest stay where they are declared)
// per-node colour + icon (falls back to the section's colour / the node's own icon): True is green, False red, and so on
const TONE = {
  truevalue: { c: '#22c55e', icon: 'check' }, falsevalue: { c: '#ef4444', icon: 'x' }, variable: { c: '#38bdf8', icon: 'box' }, setvalue: { c: '#fbbf24', icon: 'pen' },
  randomnumber: { c: '#e879f9', icon: 'star' }, arithmetic: { c: '#facc15', icon: 'plus' }, compare: { c: '#60a5fa', icon: 'sliders' }, repeat: { c: '#fb923c', icon: 'refresh' },
  listiter: { c: '#2dd4bf', icon: 'list' }, mapiter: { c: '#22d3ee', icon: 'grid' }, strtransform: { c: '#a78bfa', icon: 'type' }, strsplit: { c: '#f472b6', icon: 'scissors' },
  // timeline
  video: { c: '#7c5cff' }, manim: { c: '#3b82f6' }, three: { c: '#14b8a6' }, hyperframes: { c: '#f43f5e' }, transition: { c: '#f59e0b' },
  // agents + toolbox
  transmod: { c: '#a3e635' }, agentnode: { c: '#e879f9' }, vdesktop: { c: '#22d3ee' }, screencast: { c: '#2dd4bf' }, wpm: { c: '#94a3b8' }, actionsync: { c: '#0ea5e9' }, scriptwriter: { c: '#f472b6' }, voicebox: { c: '#fb923c' }, research: { c: '#60a5fa' }, webcontext: { c: '#38bdf8' }, templategen: { c: '#a78bfa' },
  glbmaker: { c: '#2dd4bf' }, autocut: { c: '#f87171' }, transcriptsplit: { c: '#fbbf24' }, mediainject: { c: '#34d399' }, transcribe: { c: '#818cf8' },
  pptx: { c: '#fb7185' }, pptemplate: { c: '#c084fc' }, previewscreen: { c: '#22d3ee' }, framepuller: { c: '#4ade80' }, base64enc: { c: '#94a3b8' }, base64dec: { c: '#cbd5e1' },
  chromakey: { c: '#22c55e' }, mediasplit: { c: '#f97316' }, mediamerge: { c: '#06b6d4' }, recorder: { c: '#ef4444' },
  // fish audio
  fishhealth: { c: '#4ade80' }, fishprofile: { c: '#06b6d4' }, fishclone: { c: '#8b5cf6' }, fishscript: { c: '#f472b6' },
  // mcp / http
  inwebhook: { c: '#38bdf8' }, outwebhook: { c: '#fb923c' }, webapp: { c: '#a78bfa' }, mcpserver: { c: '#2dd4bf' },
  // sub-nodes
  prompt: { c: '#fbbf24' }, context: { c: '#60a5fa' }, media: { c: '#f472b6' }, transcript: { c: '#818cf8' }, examples: { c: '#34d399' }, assets: { c: '#fb923c' }, brand: { c: '#e879f9' },
  skill: { c: '#facc15' }, music: { c: '#a78bfa' }, sfx: { c: '#22d3ee' }, template: { c: '#2dd4bf' }, mcptool: { c: '#38bdf8' },
  // annotation
  text: { c: '#f1f5f9' }, rect: { c: '#60a5fa' }, circle: { c: '#f472b6' }, reroute: { c: '#fbbf24' }, pen: { c: '#ff5c7a' },
  delay: { c: '#f59e0b', icon: 'timer' }, shellcmd: { c: '#4ade80', icon: 'terminal' }, startup: { c: '#34d399', icon: 'play' },
};
const MOVE = { screencast: 'agents', vdesktop: 'agents', setvalue: 'logic', randomnumber: 'logic', arithmetic: 'logic', scriptwriter: 'agents', research: 'agents', webcontext: 'agents', templategen: 'agents', glbmaker: 'agents', autocut: 'agents', transcriptsplit: 'agents', mediainject: 'agents', startup: 'logic', delay: 'logic', variable: 'logic', compare: 'logic', shellcmd: 'logic', inwebhook: 'mcp', webapp: 'mcp', outwebhook: 'mcp', mcpserver: 'mcp', mcptool: 'mcp', fishprofile: 'fish', fishclone: 'fish', fishscript: 'fish', agentnode: 'agents', strtransform: 'logic', fishhealth: 'fish', listiter: 'logic', mapiter: 'logic', truevalue: 'logic', falsevalue: 'logic', repeat: 'logic', strsplit: 'logic' };
const ITEMS = [
  { s: 'annotation', type: 'text', icon: 'T', label: 'Text', hint: 'Click on the canvas and type', kw: 'annotation annotate paint draw note label text write' },
  { s: 'annotation', type: 'rect', icon: '▭', label: 'Rectangle', hint: 'Drag to draw a box', kw: 'annotation annotate paint draw rectangle box square shape' },
  { s: 'annotation', type: 'circle', icon: '◯', label: 'Circle', hint: 'Drag to draw a circle or ellipse', kw: 'annotation annotate paint draw circle ellipse oval shape' },
  { s: 'annotation', type: 'reroute', icon: '⤳', label: 'Rerouter', hint: 'A junction to tidy wires: drawing only, not part of the workflow logic', kw: 'rerouter reroute reroute wire cable management tidy junction route connection' },
  { s: 'annotation', type: 'pen', icon: 'edit', label: 'Pen', hint: 'Draw freehand', kw: 'annotation annotate paint draw pen freehand pencil sketch' },
  { s: 'timeline', type: 'video', icon: 'play', label: 'Video node', hint: 'A part of a video or audio file', kw: 'video audio media clip footage scene source mp3 wav' },
  { s: 'timeline', type: 'manim', icon: '∑', label: 'Manim node', hint: 'A video node animated with Manim (Python): same sub-nodes as a Video node', kw: 'manim animation math python 3blue1brown diagram algorithm explainer' },
  { s: 'timeline', type: 'three', icon: 'cube', label: 'ThreeD Video Node', hint: 'A video node whose picture is a real-time 3D scene (react-three-fiber, GLB models): same sub-nodes as a Video node', kw: '3d three d threed video node three.js r3f glb model scene camera webgl blender poly haven' },
  { s: 'timeline', type: 'hyperframes', icon: 'globe', label: 'Hyperframe Video Node', hint: 'A video node whose overlay is a HyperFrames composition (HTML, CSS, GSAP), written by the Hyperframe Agent: same sub-nodes as a Video node', kw: 'hyperframe hyperframes html css gsap motion graphics kinetic typography web overlay heygen video node' },
  { s: 'timeline', type: 'transition', icon: 'swap', label: 'Transition node', hint: 'Between two video nodes', kw: 'transition fade slide wipe flip cut' },
  { s: 'toolbox', type: 'agentnode', icon: 'bot', label: 'Agent', hint: 'A general Claude agent: a Skill node = its instructions and everything it needs; Task, Model and Effort in → its answer out (a text Variable)', kw: 'agent claude llm ai assistant prompt instructions skill task model effort haiku sonnet opus system prompt' },
  { s: 'toolbox', type: 'vdesktop', icon: 'monitor', label: 'Virtual Desktop Agent', hint: 'Records a browser on a private virtual screen, doing what the narration’s transcript says, word for word (or a Prompt’s task). Recording + timed action list out (no voice)', kw: 'virtual desktop agent screen record recording browser computer use tutorial demo how to walkthrough click type scroll website xvfb screencast transcript' },
  { s: 'toolbox', type: 'screencast', icon: 'pen', label: 'Screencast Scripting Agent', hint: 'A draft script and/or instructions in → a voiceover that can be performed on screen, with every claim checked online', kw: 'screencast scripting script agent narration voiceover writer screen recording fact check verify research web search virtual desktop' },
  { s: 'toolbox', type: 'actionsync', icon: 'timer', label: 'Action Sync', hint: 'Recording + action list + any speech (Fish Audio, VoiceBox, upload) → one video where each action happens when its words are said', kw: 'action sync synchronize narration voice over speech align timing screen recording virtual desktop freeze cut transcript' },
  { s: 'toolbox', type: 'wpm', icon: 'chart', label: 'WPM Calculator', hint: 'A speech (Media) + its Transcript → how many words a minute the voice speaks (a number)', kw: 'wpm calculator words per minute speaking rate speed voice pace transcript media' },
  { s: 'toolbox', type: 'scriptwriter', icon: 'pen', label: 'Script Writer Agent', hint: 'Prompt and Context in → narration script out (a Variable)', kw: 'script writer narration narrator write text claude voiceover' },
  { s: 'toolbox', type: 'voicebox', icon: 'volume', label: 'VoiceBox', hint: 'Script in → speech → Media node', kw: 'voice voicebox narration narrator speech tts audio script' },
  { s: 'toolbox', type: 'strsplit', icon: 'swap', label: 'String Splitter', hint: 'Splits a text into a List like Python\'s text.split("…"): the separator disappears, nothing is trimmed. Text + separator in, a List Variable out', kw: 'string splitter split separator delimiter list python cut divide tokens csv' },
  { s: 'toolbox', type: 'repeat', icon: 'swap', label: 'Repeat', hint: 'A while loop: Evaluate condition runs a Comparison Operator (wire its True back to Condition); while it is true, Do fires and the loop waits for what it started; when false, On Finish fires', kw: 'repeat while loop condition comparison evaluate do until iterate' },
  { s: 'toolbox', type: 'listiter', icon: 'swap', label: 'List Iterator', hint: 'Goes through a List Variable item by item: each item is put into a Variable, then Next fires. Break stops it, Continue skips ahead, On Finish fires after the last item', kw: 'list iterator loop for each foreach repeat iterate array items next break continue' },
  { s: 'toolbox', type: 'mapiter', icon: 'swap', label: 'Map Iterator', hint: 'Goes through a Map Variable rule by rule: the key and the value are put into two Variables, then Next fires. Break stops it, Continue skips ahead, On Finish fires after the last rule', kw: 'map iterator loop for each foreach repeat iterate dictionary key value pairs next break continue' },
  { s: 'toolbox', type: 'strtransform', icon: 'swap', label: 'String Transformer', hint: 'A text Variable + a Map Variable (key → value rules) in → the text with every key replaced, into a Variable. Match case is off by default', kw: 'string transformer replace find substitute map dictionary key value pronunciation alias phoneme rename abbreviation text regex search' },
  { s: 'toolbox', type: 'fishhealth', icon: 'check', label: 'Fish Audio Health Check', hint: 'Checks the Fish Audio API key and gives the API credit left, as a number Variable. The key can come from a text Variable; On Fail fires if the key is rejected', kw: 'fish audio health check balance credit api key status wallet account test' },
  { s: 'toolbox', type: 'fishprofile', icon: 'mic', label: 'Fish Voice Profile', hint: 'Audio samples (Media nodes) in → a voice on your Fish Audio account → its voice ID out, as a Variable', kw: 'fish audio voice profile clone cloning samples voice id reference instant voice model train' },
  { s: 'toolbox', type: 'fishclone', icon: 'volume', label: 'Fish Voice Clone', hint: 'A script + a Fish voice ID in → speech in that voice → a Media node', kw: 'fish audio voice clone speech tts narration narrator generate script speak s3 pro' },
  { s: 'toolbox', type: 'fishscript', icon: 'type', label: 'Fish Scripting Agent', hint: 'A script (Variable) + extra instructions in → the same script with Fish Audio tags ([break], <slow>…) out, as a Variable', kw: 'fish audio scripting agent script tags pause break long-break slow delay emotion whisper emphasis narration pacing' },
  { s: 'toolbox', type: 'transcribe', icon: 'transcript', label: 'Transcribe', hint: 'Media in → Transcript node out', kw: 'transcribe transcript cohere transcribe 2 speech to text subtitles words' },
  { s: 'toolbox', type: 'research', icon: 'search', label: 'Research Agent', hint: 'Prompt and links in → Context node out', kw: 'research web search links facts notes' },
  { s: 'toolbox', type: 'webcontext', icon: 'globe', label: 'Web Context Agent', hint: 'Link (+ prompt) in → notes from the page, as a Context node', kw: 'web context browser website page link read scrape info facts notes' },
  { s: 'toolbox', type: 'pptx', icon: 'chart', label: 'Presentation Parser → Video Nodes', hint: '.pptx in → a chain of Video nodes (slide picture + notes), beside the timeline', kw: 'presentation parser video nodes powerpoint pptx ppt slides deck presentation keynote notes' },
  { s: 'toolbox', type: 'pptemplate', icon: 'palette', label: 'Presentation as Template', hint: 'Presentation in → an Assets node with its logos and visuals (no duplicates) + one Examples node per slide picture', kw: 'presentation template powerpoint pptx ppt odp keynote slides deck logo logos visuals images extract assets brand branding examples screenshots' },
  { s: 'toolbox', type: 'webapp', icon: 'globe', label: 'Web Interface', hint: 'A professional dashboard page that gives this project buttons and inputs from any device, through the reverse proxy', kw: 'web interface application app page website frontend form button ui interface mobile phone dashboard remote control http server inputs' },
  { s: 'toolbox', type: 'inwebhook', icon: 'inbox', label: 'Incoming Webhook', hint: 'Receives JSON (and files as base64) from outside and feeds the sub-nodes you wire its outputs to', kw: 'incoming webhook http api request post receive trigger inbox endpoint' },
  { s: 'toolbox', type: 'previewscreen', icon: 'media', label: 'Preview Screen', hint: 'A small TV on the canvas: plays the Remotion live preview, or whatever you wire into its input (a Media / Assets node: video, audio, image)', kw: 'preview screen tv monitor player play watch listen video audio live remotion' },
  { s: 'toolbox', type: 'framepuller', icon: 'image', label: 'Single-Frame Puller', hint: 'One frame of the video as a picture, at a % of its length (0% first frame, 100% last). Input: Finish → Preview or a Video node; output: an image', kw: 'single frame puller still screenshot thumbnail image picture grab capture percent first last frame remotion' },
  { s: 'toolbox', type: 'base64enc', icon: 'file', label: 'Base64 Encoder', hint: 'A Media / Assets / Transcript / Context node in → JSON {type, data (base64)} into a Variable', kw: 'base64 encode encoder json blob bytes serialize text string file' },
  { s: 'toolbox', type: 'base64dec', icon: 'file', label: 'Base64 Decoder', hint: 'A Variable holding JSON {type, data (base64)} in → a Media / Assets / Transcript / Context node', kw: 'base64 decode decoder json blob bytes deserialize text string file' },
  { s: 'toolbox', type: 'chromakey', icon: 'palette', label: 'Chroma Key', hint: 'Green screen: tune once, many media in → Preview (live) and Render (burned transparent video) outputs per media', kw: 'chroma key green screen greenscreen keying remove background color similarity smoothness spill video effect filter' },
  { s: 'toolbox', type: 'mediasplit', icon: 'scissors', label: 'Media Splitter', hint: 'One media in + timings like (0-30) → one clip per split, each into a Media node', kw: 'media splitter split cut trim clip segments timings seconds ffmpeg' },
  { s: 'toolbox', type: 'mediamerge', icon: 'link', label: 'Media Merger', hint: 'Several Media nodes in → ONE merged media out, with a fixed gap (seconds) between each', kw: 'media merger merge join concatenate combine stitch append audio video clips together gap delay pause' },
  { s: 'toolbox', type: 'transmod', icon: 'transcript', label: 'Transcript One-Way Modulator', hint: 'A transcript in + a whole-number Modulation Value → a coarser transcript with the same timing: every N cues merged into one (word-by-word + 5 = 5-word cues; sentences + 2 = two sentences per cue)', kw: 'transcript one-way modulator modulation modulate merge group combine words sentences cues srt word by word coarser sentence subtitle regroup' },
  { s: 'toolbox', type: 'mediainject', icon: 'timer', label: 'Media Injector Agent', hint: 'A Transcript (SRT) with <delay N> tags in → the same media with those pauses inserted + its shifted transcript; an agent can place the pauses for you', kw: 'media injector inject insert pause pauses delay delays silence gap breath break transcript srt timing ffmpeg agent' },
  { s: 'toolbox', type: 'transcriptsplit', icon: 'scissors', label: 'Transcript Splitter Agent', hint: 'An agent suggests chapters for a transcript (or select IN/OUT yourself) → one Transcript node per split, on the same file', kw: 'transcript splitter split chapters agent cut select in out mark segments' },
  { s: 'toolbox', type: 'outwebhook', icon: 'upload', label: 'Outgoing Webhook', hint: 'Sends an HTTP request when triggered (e.g. by Finish → Preview / Render), with project data like $$project$$ and the latest video', kw: 'outgoing webhook http api request post send notify slack n8n zapier make callback video' },
  { s: 'toolbox', type: 'startup', icon: 'spark', label: 'Startup Trigger', hint: 'Fires On Finish automatically each time this project is opened (one chain at a time)', kw: 'startup trigger start open load boot init auto begin project opened' },
  { s: 'toolbox', type: 'truevalue', icon: 'check', label: 'True', hint: 'A Variable of type true/false that holds true (shown green). Same input and give ports as a Variable', kw: 'true boolean yes on constant variable' },
  { s: 'toolbox', type: 'falsevalue', icon: 'x', label: 'False', hint: 'A Variable of type true/false that holds false (shown red). Same input and give ports as a Variable', kw: 'false boolean no off constant variable' },
  { s: 'toolbox', type: 'variable', icon: 'box', label: 'Variable', hint: 'A value (text, number, true/false, choice or file) that locks to the input you wire it to; can be set by a webhook or MCP tool', kw: 'variable value constant text number boolean true false data' },
  { s: 'toolbox', type: 'setvalue', icon: 'pen', label: 'Set Value', hint: 'A value typed into the node (text, number, true / false, choice, file) → into a Variable when triggered', kw: 'set value constant hardcoded fixed literal text number boolean choice file string variable' },
  { s: 'toolbox', type: 'randomnumber', icon: 'swap', label: 'Random Number', hint: 'A random whole number between min and max (both included) → into a Variable', kw: 'random number rng dice roll between min max integer chance' },
  { s: 'toolbox', type: 'arithmetic', icon: 'plus', label: 'Arithmetic Operator', hint: 'Whole-number Variables in → + − × ÷ → the result into a Variable', kw: 'arithmetic operator math calculate add subtract multiply divide plus minus times sum integer number counter' },
  { s: 'toolbox', type: 'compare', icon: 'swap', label: 'Comparison Operator', hint: 'Compares Variables of the same type → fires True or False', kw: 'comparison compare operator condition if else equal greater less true false branch logic' },
  { s: 'toolbox', type: 'delay', icon: 'timer', label: 'Delay', hint: 'Waits X seconds / minutes / hours in the background, then fires On Finish: for loops and timed chains', kw: 'delay wait timer sleep pause loop repeat interval schedule cron every' },
  { s: 'toolbox', type: 'shellcmd', icon: 'terminal', label: 'Run Shell Command', hint: 'Runs a shell command when triggered (command typed in the node, or wired in); On Finish / On Fail by exit code', kw: 'run shell command bash terminal script exec execute cli sh process' },
  { s: 'toolbox', type: 'mcpserver', icon: 'plug', label: 'MCP Server', hint: 'Turns this project into an MCP server that AI clients (Claude, …) can use', kw: 'mcp server model context protocol ai agent claude expose serve api' },
  { s: 'toolbox', type: 'glbmaker', icon: 'cube', label: 'GLB Agent', hint: 'Prompt, Context, Examples in → an animated .glb (Blender) as an Assets node', kw: 'glb maker blender 3d model animation gltf mesh object' },
  { s: 'toolbox', type: 'templategen', icon: 'flask', label: 'Template Generator Agent', hint: 'Takes what a Video node takes → a previewable Template node with an example scene of X seconds', kw: 'template generator generate example remotion scene sample reference' },
  { s: 'toolbox', type: 'recorder', icon: 'record', label: 'Recorder', hint: 'Record audio and/or video with your mic and camera → saved to Files → Videos', kw: 'recorder record recording microphone mic camera webcam audio video capture voice' },
  { s: 'toolbox', type: 'autocut', icon: 'scissors', label: 'Autocut Agent', hint: 'Media + word transcript in → proposes cuts (fillers, false starts, and anything you tell it to cut by saying “Autocut agent, …”) → you approve → trimmed media', kw: 'autocut cut trim filler uh um ah silence remove edit' },
  ...[
    ['prompt', 'prompt text instruction describe command'], ['context', 'context background info notes text paste images screenshot links urls'],
    ['media', 'media audio video file source mp3 mp4 wav input'], ['transcript', 'transcript srt subtitles words text'],
    ['examples', 'examples images references photos pictures'], ['assets', 'assets logo files images'], ['brand', 'brand colors fonts logo palette style guidelines'],
    ['skill', 'skill skills md markdown instructions recipe'], ['music', 'background track music audio song soundtrack'], ['sfx', 'sound pack effect effects sfx audio sensory uisfx'], ['template', 'template remotion code paste clip sceneclaw saved scene reuse as is verbatim tsx'],
    ['mcptool', 'mcp tool server ai agent claude parameter expose function'],
  ].map(([type, kw]) => ({ s: 'attach', type, icon: ATTACH_ICON[type], label: ATTACH_LABEL[type], hint: ATTACH_HINT[type], kw })),
];
const ALL = ITEMS.map((t) => ({ ...t, s: MOVE[t.type] || t.s }));
const base = (f) => String(f || '').split('/').pop();
const haystack = (n) => [nodeTitle(n), isAttachment(n) ? ATTACH_LABEL[n.type] : n.type, n.data?.text, n.data?.videoFile, n.data?.file, ...(n.data?.files || []).map(base), n.data?.style, n.data?.transcriptFile].filter(Boolean).join(' ').toLowerCase();
const matches = (text, q) => q.toLowerCase().split(/\s+/).filter(Boolean).every((t) => text.includes(t));
const Plus = () => (<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>);

// The "+ Nodes" button (bottom-left of the canvas). Sections: Timeline, Toolbox, Sub-nodes (attachments), Annotation; search spans all of them.
export default function AddMenu({ onAdd, onAnnotate, selectedLabel, nodes = [], onFocus, onAddPreset, onAddClip, onAddTemplate, onManagePresets, onSharePreset }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [tab, setTab] = useState('timeline'); const [active, setActive] = useState(0);
  const ref = useRef(); const pop = useRef(); const input = useRef(); const [dragging, setDragging] = useState(false); const [glob, setGlob] = useState({ presets: null, clips: null });
  const close = () => { setOpen(false); setQ(''); };
  useEffect(() => {
    const h = (e) => !ref.current?.contains(e.target) && !pop.current?.contains(e.target) && close();
    const k = (e) => {
      if (e.key === 'Escape') close();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); setTimeout(() => input.current?.focus(), 0); }
    };
    window.addEventListener('pointerdown', h, true); window.addEventListener('mousedown', h, true); window.addEventListener('keydown', k);
    return () => { window.removeEventListener('pointerdown', h, true); window.removeEventListener('mousedown', h, true); window.removeEventListener('keydown', k); };
  }, []);
  const loadGlob = () => { api.presets().then((presets) => setGlob((g) => ({ ...g, presets }))).catch(() => setGlob((g) => ({ ...g, presets: [] }))); api.clips().then((clips) => setGlob((g) => ({ ...g, clips }))).catch(() => setGlob((g) => ({ ...g, clips: [] }))); };
  useEffect(() => { if (open) { setTimeout(() => input.current?.focus(), 0); loadGlob(); } }, [open]);
  // managing a saved node right on its row: rename, delete (and share, for nodes and groups)
  const manage = {
    rename: async (x) => { const n = prompt('Rename', x.raw.name); if (n && n.trim()) { try { await (x.kind === 'preset' ? api.renamePreset(x.raw.id, n.trim()) : api.renameClip(x.raw.id, n.trim())); loadGlob(); } catch (e) { toast('Could not rename', e.message, 'error'); } } },
    del: async (x) => { if (!confirm(`Delete “${x.t.label}” from Global? Nodes already added from it are not affected.`)) return; try { await (x.kind === 'preset' ? api.deletePreset(x.raw.id) : api.deleteClip(x.raw.id)); toast('Deleted', x.t.label); loadGlob(); } catch (e) { toast('Could not delete', e.message, 'error'); } },
    share: (x) => { close(); onSharePreset?.(x.raw); },
  };
  useEffect(() => setActive(0), [q, tab]);

  const searching = !!q.trim();
  const items = useMemo(() => ALL.filter((t) => (searching ? matches(`${t.label} ${t.hint} ${t.kw}`.toLowerCase(), q) : t.s === tab)), [q, tab]);
  const found = useMemo(() => (searching ? nodes.filter((n) => matches(haystack(n), q)).slice(0, 6) : []), [q, nodes]);
  // everything saved to Global, as rows: node presets, SceneClaw clips, saved templates
  const globals = useMemo(() => {
    const row = (g, group, icon, label, hint, pick, kw = '', raw = null, kind = '') => ({ g, group, raw, kind, t: { s: 'global', icon, label, hint, kw, pick } });
    const all = [
      ...(glob.presets || []).map((p) => row(p.id, 'Nodes and node groups', p.type === 'group' ? 'copy' : 'archive', presetLabel(p), presetHint(p), (at) => onAddPreset?.(p, at), p.type, p, 'preset')),
      ...(glob.clips || []).filter((c) => !c.template).map((c) => row(c.id, 'SceneClaw clips', 'film', c.name, `${c.type} · ${c.durationSec}s`, (at) => onAddClip?.(c, at), '', c, 'clip')),
      ...(glob.clips || []).filter((c) => c.template).map((c) => row(c.id, 'Saved templates', 'puzzle', c.name, c.static ? 'static template' : `template · ${c.durationSec}s`, (at) => onAddTemplate?.(c, at), '', c, 'clip')),
    ];
    return searching ? all.filter((x) => matches(`${x.t.label} ${x.t.hint} ${x.group} ${x.t.kw}`.toLowerCase(), q)) : tab === 'global' ? all : [];
  }, [glob, q, tab, searching]);
  const list = [...items.map((t) => ({ kind: 'add', t })), ...globals.map((x) => ({ kind: 'global', t: x.t })), ...found.map((n) => ({ kind: 'node', n }))];
  const run = (it) => { if (!it) return; close(); if (it.kind === 'add') (it.t.s === 'annotation' ? onAnnotate(it.t.type) : onAdd(it.t.type)); else if (it.kind === 'global') it.t.pick(); else onFocus(it.n.id); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(list.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(list[active]); }
  };
  const color = (s) => SECTIONS.find((x) => x.id === s)?.color;
  const cur = SECTIONS.find((x) => x.id === tab); const count = (id) => (id === 'global' ? (glob.presets?.length || 0) + (glob.clips?.length || 0) : ALL.filter((t) => t.s === id).length);
  // drag a row onto the canvas: the drawer fades out of the way, the drop is handled by the canvas (App.jsx)
  const dragProps = (t) => (t.s === 'annotation' ? {} : { draggable: true,
    onDragStart: (e) => { e.dataTransfer.setData(NODE_DRAG, t.type || t.label); e.dataTransfer.effectAllowed = 'copy'; setDrag({ run: (at) => (t.pick ? t.pick(at) : onAdd(t.type, at)) }); setTimeout(() => setDragging(true), 0); },
    onDragEnd: (e) => { setDrag(null); setDragging(false); if (e.dataTransfer?.dropEffect !== 'none') close(); } }); // a cancelled drag (Esc, or dropped outside the canvas) keeps the drawer open
  const row = (t, i) => (<button key={t.type || t.label} {...dragProps(t)} title={t.s === 'annotation' ? undefined : 'Click to add, or drag onto the canvas'} className={`am-item ${i === active ? 'active' : ''}`} style={{ '--c': TONE[t.type]?.c || color(t.s) }} role="menuitem" onMouseEnter={() => setActive(i)} onClick={() => run(list[i])}>
    <span className="am-ico"><Icon name={TONE[t.type]?.icon || t.icon} size={26} /></span><span className="am-txt"><b>{t.label}</b><small>{t.hint}</small></span></button>);
  const groups = [...new Set(globals.map((x) => x.group))];

  return (<div className="am" ref={ref}>
    <button className={`am-btn ${open ? 'open' : ''}`} onClick={() => (open ? close() : setOpen(true))} aria-haspopup="menu" aria-expanded={open} title="Add nodes (Ctrl+K)"><Plus /> Nodes</button>
    {open && createPortal(<div className={`am-pop drawer${dragging ? ' dragging' : ''}`} role="menu" ref={pop}>
      <div className="am-search">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search nodes, tools and saved nodes…" aria-label="Search" />
        {q && <button className="ghost mini" onClick={() => { setQ(''); input.current?.focus(); }} title="Clear"><Icon name="x" /></button>}
        <button className="ghost mini am-x" onClick={close} title="Close (Esc)"><Icon name="x" size={14} /></button>
      </div>
      <div className="am-main">
        {!searching && <div className="am-rail" role="tablist">{SECTIONS.map((x) => (<button key={x.id} role="tab" aria-selected={tab === x.id} className={tab === x.id ? 'on' : ''} style={{ '--c': x.color }} onClick={() => setTab(x.id)}><span className="am-rico"><Icon name={x.icon} size={17} /></span><span className="am-rlabel">{x.label}</span><em>{count(x.id)}</em></button>))}</div>}
        <div className="am-body">
          {!searching && <div className="am-sub">{cur.hint}</div>}
          {!searching && tab === 'global' && <button className="am-import" onClick={() => { close(); onManagePresets?.(); }}><Icon name="download" size={15} /> Manage Global nodes · import a .json / .zip…</button>}
          {items.map((t) => row(t, list.findIndex((x) => x.t === t)))}
          {groups.map((g) => (<React.Fragment key={g}><div className="am-sub am-group">{g}</div>{globals.filter((x) => x.group === g).map((x) => (<div className="am-gwrap" key={g + x.g}>{row(x.t, list.findIndex((y) => y.t === x.t))}
            <div className="am-acts">
              {x.kind === 'preset' && <button className="ghost mini" title="Share as a .json / .zip file" onClick={() => manage.share(x)}><Icon name="upload" size={14} /></button>}
              <button className="ghost mini" title="Rename" onClick={() => manage.rename(x)}><Icon name="edit" size={14} /></button>
              <button className="ghost mini danger" title="Delete from Global" onClick={() => manage.del(x)}><Icon name="trash" size={14} /></button></div></div>))}</React.Fragment>))}
          {!searching && tab === 'global' && glob.presets && glob.clips && !globals.length && <div className="am-empty">Nothing saved to Global yet.<br />Right-click a node (or a selection of nodes) and choose “Save to Global”.</div>}
          {searching && found.length > 0 && <div className="am-sub">On the canvas</div>}
          {found.map((n) => { const i = list.findIndex((x) => x.n === n); return (
            <button key={n.id} className={`am-item ${i === active ? 'active' : ''}`} style={{ '--c': '#8a92a6' }} onMouseEnter={() => setActive(i)} onClick={() => run(list[i])}>
              <span className="am-ico"><Icon name={isAttachment(n) ? ATTACH_ICON[n.type] : n.type === 'transition' ? 'swap' : isTerminal(n) ? (n.type === 'start' ? 'play' : 'stop') : 'play'} size={16} /></span>
              <span className="am-txt"><b>{nodeTitle(n)}</b><small>{isAttachment(n) ? ATTACH_LABEL[n.type] : n.type}{n.data?.text ? ` · ${n.data.text.slice(0, 40)}` : ''}</small></span><em>go to</em></button>); })}
          {searching && !list.length && <div className="am-empty">Nothing matches “{q}”.</div>}
        </div>
      </div>
      <div className="am-foot">
        <span className="am-sel">{searching ? (selectedLabel ? `Sub-nodes are added to “${selectedLabel}”` : 'Sub-nodes need a selected node') : tab === 'annotation' ? 'Pick a tool, then draw on the canvas (Esc to finish)' : tab === 'global' ? 'Click a saved node to add it to this project' : tab === 'attach' ? (selectedLabel ? `Added as a sub-node of “${selectedLabel}”` : 'Select a node first: sub-nodes belong to a node') : tab === 'timeline' ? (selectedLabel ? `Inserted after “${selectedLabel}”` : 'Select a node to insert after it') : tab === 'mcp' ? 'Placed freely on the canvas · an MCP Tool attaches to a selected MCP Server' : 'Placed freely on the canvas, outside the timeline'}</span>
      </div>
    </div>, document.body)}
  </div>);
}
