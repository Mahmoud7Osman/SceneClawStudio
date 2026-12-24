// What each sub-node can RECEIVE from outside (Incoming Webhook outputs, and the API doc generated from them).
// ONE source of truth: the webhook validates against it, the generated API doc / JSON schema lists exactly these values (a "Literal"),
// and the UI fetches it. Adding a new input type or a new accepted file type = edit this table only.
//   kind 'text'  the JSON value is a string, written to data.<field> (plus `also` defaults)
//   kind 'file'  the JSON value is base64 (a data: URI is fine) and a TYPE says what it is; saved in <project>/<dir>/ and wired into the node
//                list:true  the node holds a list of files (data.files = ['dir/name', ...]); otherwise one file name in data.<field>
//                ref:true   (single file) data.<field> holds 'dir/name' instead of a bare name (the Background Track node)
//                pick       where the "choose an existing file" Literal looks: project folders, and 'global' (the Global library). Values are what the
//                           node stores ('assets/logo.png', 'global/song.mp3', or a bare name for Media / Transcript). See fieldtargets.js.
import { getAgent, listAgents } from './agents.js';
import { isVideo } from './graph.js';
import { nodeEngine, agentEngine } from './engines.js';
export const INPUT_FORMATS = {
  prompt: { label: 'Prompt', kind: 'text', field: 'text', hint: 'Instruction text for the agents' },
  context: { label: 'Context', kind: 'text', field: 'text', also: { urls: '', images: [] }, hint: 'Background text' },
  template: { label: 'Template', kind: 'text', field: 'code', also: { mode: 'code', use: 'example' }, hint: 'Remotion (TSX) scene code' },
  examples: { label: 'Examples', kind: 'file', dir: 'examples', list: true, pick: ['examples', 'global'], types: ['png', 'jpg', 'jpeg', 'webp', 'gif'], hint: 'Reference images' },
  assets: { label: 'Assets', kind: 'file', dir: 'assets', list: true, pick: ['assets', 'global'], types: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'mp4', 'mov', 'webm', 'mp3', 'wav', 'glb', 'gltf', 'json', 'txt', 'pdf', 'pptx'], hint: 'Logos, clips, 3D models, documents' },
  skill: { label: 'Skill', kind: 'file', dir: 'skills', list: true, pick: ['skills', 'global'], types: ['md', 'txt'], hint: 'A saved recipe the agents follow' },
  media: { label: 'Media', kind: 'file', dir: 'videos', field: 'file', pick: ['videos'], types: ['wav', 'mp3', 'm4a', 'ogg', 'flac', 'mp4', 'mov', 'webm', 'mkv', 'm4v'], hint: 'Audio or video file' },
  transcript: { label: 'Transcript', kind: 'file', dir: 'transcripts', field: 'file', pick: ['transcripts'], types: ['srt', 'vtt', 'txt', 'json'], hint: 'Subtitles or text transcript' },
  music: { label: 'Background Track', kind: 'file', dir: 'assets', field: 'file', ref: true, pick: ['assets', 'global'], types: ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac', 'opus'], hint: 'Background music (audio file)' },
  pptx: { label: 'PowerPoint file', kind: 'file', dir: 'assets', field: 'file', types: ['pptx'], hint: 'A .pptx for the Presentation Parser → Video Nodes tool', toolOnly: true },
  pptemplate: { label: 'Presentation file', kind: 'file', dir: 'assets', field: 'file', pick: ['assets'], types: ['pptx', 'ppt', 'pps', 'ppsx', 'pot', 'potx', 'pptm', 'odp', 'otp', 'key'], hint: 'A presentation for the Presentation as Template tool', toolOnly: true },
};

// Options that live ON a ToolBox node and can be set per Incoming Webhook request / MCP call. A webhook field or an MCP parameter is wired to
// the option's port on the tool node (target handle "opt:<key>"). A value that is not sent leaves the node's current setting unchanged.
//   kind 'enum'     a Literal: the allowed values are listed in the API doc / OpenAPI / JSON schema and the MCP inputSchema. `source` names
//                   where the list comes from (fieldtargets.js, always current): voices (VoiceBox profiles), tones (Saved Speech Instructions),
//                   models:<toolbox id>, efforts
//   kind 'boolean'  true / false        kind 'text'  a non-empty string        kind 'number'  min..max
//   field           the node data key written; `also` = extra keys set with it
// Adding an option = one line here (the tool's executor/AUTO must already read that data key).
const MODEL = (tool) => ({ key: 'model', label: 'Model', kind: 'enum', source: `models:${tool}`, field: 'model', hint: 'Claude model that does the work' });
const EFFORT = { key: 'effort', label: 'Effort', kind: 'enum', source: 'efforts', field: 'effort', hint: 'Reasoning effort' };
export const TOOL_OPTIONS = {
  agentnode: [{ key: 'task', label: 'Task', kind: 'text', field: 'task', hint: 'The job the Agent does (text). The Prompt nodes attached below it are its instructions, not the task' }, MODEL('agentnode'), EFFORT],
  vdesktop: [
    { key: 'mediaName', label: 'Media name', kind: 'text', field: 'mediaName', hint: 'Name of the recorded video in Files → Media (empty = the title the agent gives it)' },
    MODEL('vdesktop'), EFFORT,
  ],
  screencast: [
    { key: 'script', label: 'Script', kind: 'text', field: 'script', hint: 'A draft script to fact-check and turn into a screencast voiceover (optional: instructions on a Prompt node are enough)' },
    MODEL('screencast'), EFFORT,
  ],
  actionsync: [
    { key: 'actions', label: 'Actions', kind: 'text', field: 'actions', hint: 'The timed action list: wire the Variable the Virtual Desktop Agent outputs on “actions”' },
    { key: 'mediaName', label: 'Media name', kind: 'text', field: 'mediaName', hint: 'Name of the synced video in Files → Media (empty = <recording>-synced)' },
  ],
  scriptwriter: [MODEL('scriptwriter'), EFFORT],
  voicebox: [
    { key: 'script', label: 'Script', kind: 'text', field: 'script', hint: 'The text to speak: wire a Script Writer\'s Variable (give) here, or an Incoming Webhook field / MCP Tool parameter' },
    { key: 'profile', label: 'Voice', kind: 'enum', source: 'voices', field: 'profile', hint: 'VoiceBox voice profile ("default" = VoiceBox default voice)' },
    { key: 'tone', label: 'Tone / emotion', kind: 'enum', source: 'tones', field: 'instruct', hint: 'A Saved Speech Instruction ("neutral" = none). Only used with Qwen CustomVoice voices' },
    { key: 'mediaName', label: 'Media name', kind: 'text', field: 'mediaName', hint: 'Name of the generated audio in Files → Media' },
  ],
  strsplit: [{ key: 'removeEmpty', label: 'Remove empty values', kind: 'boolean', field: 'removeEmpty', hint: 'true (default): pieces that are empty text are dropped from the list ("a..b" gives a, b). false: exactly like Python, empty pieces stay' }],
  strtransform: [{ key: 'matchCase', label: 'Match case', kind: 'boolean', field: 'matchCase', hint: 'true: keys only match text written in exactly the same case (default false: "sql" also matches "SQL")' }],
  transmod: [
    { key: 'modulation', label: 'Modulation Value', kind: 'number', integer: true, min: 1, max: 100000, field: 'modulation', hint: 'A whole number of 1 or more: how many neighbouring cues of the transcript become ONE cue (word-by-word SRT + 5 = 5 words per cue; normal SRT + 2 = two sentences per cue). 1 keeps the transcript as it is' },
    { key: 'mergeLeftover', label: 'Merge the short last group', kind: 'boolean', field: 'mergeLeftover', hint: 'When the cue count is not a multiple of the Modulation Value, the last group is shorter. false (default): it stays its own short cue. true: it is folded into the group before it, so no cue is shorter than asked' },
  ],
  fishprofile: [{ key: 'voiceName', label: 'Voice name', kind: 'text', field: 'voiceName', hint: 'Name of the voice on your Fish Audio account (empty = this node\'s title)' }],
  fishclone: [
    { key: 'script', label: 'Script', kind: 'text', field: 'script', hint: 'The text to speak: wire a Variable (a Script Writer\'s, or a Fish Scripting Agent\'s tagged script) here, or an Incoming Webhook field / MCP Tool parameter' },
    { key: 'voice', label: 'Voice ID', kind: 'enum', source: 'fish-voices', field: 'voice', hint: 'One of the voices on your Fish Audio account (listed by name; the voice ID is what is stored). A Fish Voice Profile\'s voice ID Variable can be wired here too' },
    { key: 'model', label: 'Model', kind: 'enum', source: 'fish-models', field: 'model', hint: 's3-pro ($15 per million UTF-8 bytes of text, needs API credit) or s3-pro-free (same model, $0, fair-use limits)' },
    { key: 'mediaName', label: 'Media name', kind: 'text', field: 'mediaName', hint: 'Name of the generated audio in Files → Media' },
    { key: 'temperature', label: 'Temperature', kind: 'number', min: 0, max: 1, field: 'temperature', hint: 'How expressive the speech is, 0 to 1 (decimals allowed): higher = more varied, lower = more consistent. Empty = Fish Audio\'s default (0.7)' },
    { key: 'topP', label: 'Top P', kind: 'number', min: 0, max: 1, field: 'topP', hint: 'Diversity of the speech (nucleus sampling), 0 to 1 (decimals allowed). Empty = Fish Audio\'s default (0.7). Change this or Temperature, rarely both' },
    { key: 'srt', label: 'Word-level SRT', kind: 'boolean', field: 'srt', hint: 'true: also make a word-level SRT (one cue per word, timings measured by Fish Audio on the generated audio) and deliver it through its transcript port to a Transcript node' },
  ],
  fishscript: [
    { key: 'script', label: 'Script', kind: 'text', field: 'script', hint: 'The finished script to add tags to: wire a Variable holding it here' },
    { key: 'instructions', label: 'Instructions', kind: 'text', field: 'instructions', hint: 'Extra instructions: how many pauses, how long, which tone' },
    MODEL('fishscript'), EFFORT,
  ],
  transcribe: [{ key: 'words', label: 'Word-level transcript', kind: 'boolean', field: 'words', hint: 'Generate only the exact word-level transcript (.words.srt) instead of the normal .srt' }],
  research: [MODEL('research'), EFFORT],
  autocut: [MODEL('autocut'), EFFORT],
  webcontext: [{ key: 'url', label: 'Link', kind: 'text', field: 'url', hint: 'The web page to read' }, MODEL('webcontext'), EFFORT],
  glbmaker: [{ key: 'durationSec', label: 'Duration (s)', kind: 'number', min: 1, max: 60, field: 'durationSec', hint: 'Length of the animation in seconds' }, MODEL('glbmaker'), EFFORT],
  templategen: [{ key: 'engine', label: 'Engine', kind: 'enum', source: 'template-engines', field: 'engine', hint: 'What the template is written in: "remotion" (default) or "hyperframes" (HTML, CSS and GSAP, written by the Hyperframe Agent after the Visual Design Agent)' },
    { key: 'durationSec', label: 'Duration (s)', kind: 'number', min: 1, max: 60, field: 'durationSec', hint: 'Length of the example in seconds (ignored when Static)' },
    { key: 'static', label: 'Static', kind: 'boolean', field: 'static', hint: 'Make a static template: the base visual look only (no animation, no duration)' }],
};
// Start node: per AGENT, a Model and an Effort choice ("model:<agentId>" / "effort:<agentId>", ports "opt:model:<agentId>" ...). A trigger-started
// preview (Start → Preview / Bulk Preview) uses them (executors/pipeline.js). An agent that writes scenes for an engine the project does not use
// (Manim, ThreeD) has no port while no node of that engine exists. Values are stored flat on the Start node: agentModel_<id> / agentEffort_<id>.
export const agentShown = (project, a) => !a.producesScene || agentEngine(a) === 'remotion' || !project || (project.nodes || []).some((n) => isVideo(n) && nodeEngine(n) === agentEngine(a)); // Remotion is the default engine: always there
export const START_RATIOS = ['source', '16:9', '9:16', '1:1', '4:5', '4:3', '21:9']; // "source" = follow the first video (stored as no ratio)
const startOption = (key) => {
  if (key === 'ratio') return { key, label: 'Aspect ratio', kind: 'enum', source: 'ratios', field: 'ratio', hint: 'Shape of the whole video ("source" = the first video\'s own shape). Applies to the live preview and every render' };
  const m = /^(model|effort):(.+)$/.exec(String(key)); const a = m && getAgent(m[2]); if (!a) return undefined;
  const who = a.name.replace(/ Agent$/i, '');
  return m[1] === 'model'
    ? { key, label: `${who} · Model`, kind: 'enum', source: `models:${a.id}`, field: `agentModel_${a.id}`, agent: a.id, hint: `Claude model the ${a.name} uses when a trigger starts the preview` }
    : { key, label: `${who} · Effort`, kind: 'enum', source: 'efforts', field: `agentEffort_${a.id}`, agent: a.id, hint: `Reasoning effort of the ${a.name} when a trigger starts the preview` };
};
export const startOptions = (project) => [startOption('ratio'), ...listAgents().filter((a) => agentShown(project, a)).flatMap((a) => [startOption(`model:${a.id}`), startOption(`effort:${a.id}`)])];
export const optionOf = (toolType, key, project) => {
  if (toolType === 'start') { const o = startOption(key); return o && (o.key === 'ratio' || !project || agentShown(project, getAgent(o.agent))) ? o : undefined; }
  return (TOOL_OPTIONS[toolType] || []).find((o) => o.key === key);
};

// "image/png" -> "png" (senders often have a MIME type, not an extension)
const MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/vnd.wave': 'wav', 'audio/aac': 'aac', 'audio/opus': 'opus', 'audio/x-m4a': 'm4a', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'model/gltf-binary': 'glb', 'application/pdf': 'pdf', 'application/json': 'json', 'text/plain': 'txt', 'text/markdown': 'md', 'application/x-subrip': 'srt', 'text/vtt': 'vtt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx', 'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.oasis.opendocument.presentation': 'odp', 'application/vnd.apple.keynote': 'key' };
export const normalizeType = (t) => { const s = String(t ?? '').trim().toLowerCase().replace(/^\./, ''); return MIME[s] || s; };
export const formatOf = (nodeType) => INPUT_FORMATS[nodeType];
export const acceptsWebhook = (node) => !!INPUT_FORMATS[node?.type];
