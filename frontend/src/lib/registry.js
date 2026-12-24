// Frontend extension points. Add a node type or a settings section by registering it here;
// App.jsx and the canvas never need to change.
import VideoNode from '../components/VideoNode.jsx';
import TransitionNode from '../components/TransitionNode.jsx';
import TerminalNode from '../components/TerminalNode.jsx';
import AttachNode from '../components/AttachNode.jsx';
import TimelineSection from '../components/sections/TimelineSection.jsx';
import PromptSection from '../components/sections/PromptSection.jsx';
import FilesSection from '../components/sections/FilesSection.jsx';
import TransitionSection from '../components/sections/TransitionSection.jsx';
import AttachmentsSection from '../components/sections/AttachmentsSection.jsx';
import ContextSection from '../components/sections/ContextSection.jsx';
import GlbMakerSection from '../components/sections/GlbMakerSection.jsx';
import ToolNode from '../components/ToolNode.jsx';
import AgentNodeSection from '../components/sections/AgentNodeSection.jsx';
import VirtualDesktopSection from '../components/sections/VirtualDesktopSection.jsx';
import ActionSyncSection from '../components/sections/ActionSyncSection.jsx';
import ScreencastSection from '../components/sections/ScreencastSection.jsx';
import WpmSection from '../components/sections/WpmSection.jsx';
import MediaSection from '../components/sections/MediaSection.jsx';
import StartFormatSection from '../components/sections/StartFormatSection.jsx';
import BrandSection from '../components/sections/BrandSection.jsx';
import TranscriptSplitSection from '../components/sections/TranscriptSplitSection.jsx';
import MediaMergeSection from '../components/sections/MediaMergeSection.jsx';
import MediaInjectSection from '../components/sections/MediaInjectSection.jsx';
import TransModSection from '../components/sections/TransModSection.jsx';
import PreviewScreenSection from '../components/sections/PreviewScreenSection.jsx';
import { FramePullerSection, Base64EncSection, Base64DecSection } from '../components/sections/FrameBase64Sections.jsx';
import PreviewScreenNode from '../components/PreviewScreenNode.jsx';
import ChromaKeySection from '../components/sections/ChromaKeySection.jsx';
import MediaSplitSection from '../components/sections/MediaSplitSection.jsx';
import { TranscribeSection, ResearchSection } from '../components/sections/ToolSections.jsx';
import AutocutSection from '../components/sections/AutocutSection.jsx';
import { WebContextSection } from '../components/sections/ToolSections.jsx';
import TemplateSection from '../components/sections/TemplateSection.jsx';
import TemplateGenSection from '../components/sections/TemplateGenSection.jsx';
import RecorderSection from '../components/sections/RecorderSection.jsx';
import PptxSection from '../components/sections/PptxSection.jsx';
import PresentationTemplateSection from '../components/sections/PresentationTemplateSection.jsx';
import WebhookInNode from '../components/WebhookInNode.jsx';
import WebAppNode from '../components/WebAppNode.jsx';
import WebAppSection from '../components/sections/WebAppSection.jsx';
import WebhookInSection from '../components/sections/WebhookInSection.jsx';
import McpServerNode from '../components/McpServerNode.jsx';
import McpToolNode from '../components/McpToolNode.jsx';
import McpServerSection from '../components/sections/McpServerSection.jsx';
import McpToolSection from '../components/sections/McpToolSection.jsx';
import { StartupSection, VariableSection, CompareSection, ArithmeticSection, RandomNumberSection, SetValueSection } from '../components/sections/LogicSections.jsx';
import DelaySection from '../components/sections/DelaySection.jsx';
import ShellCmdSection from '../components/sections/ShellCmdSection.jsx';
import WebhookOutSection from '../components/sections/WebhookOutSection.jsx';
import WebhookSection from '../components/sections/WebhookSection.jsx';
import VoiceBoxSection from '../components/sections/VoiceBoxSection.jsx';
import ScriptWriterSection from '../components/sections/ScriptWriterSection.jsx';
import StringSplitSection from '../components/sections/StringSplitSection.jsx';
import IteratorSection, { RepeatSection } from '../components/sections/IteratorSection.jsx';
import StringTransformSection from '../components/sections/StringTransformSection.jsx';
import { FishProfileSection, FishCloneSection, FishScriptSection, FishHealthSection } from '../components/sections/FishSections.jsx';
import { MusicSection, SfxSection } from '../components/sections/AudioNodeSections.jsx';
import { transitionTitle } from './graph.js';

export const nodeTypes = {
  video: VideoNode, transition: TransitionNode, start: TerminalNode, finish: TerminalNode, scene: VideoNode /* legacy */,
  prompt: AttachNode, examples: AttachNode, assets: AttachNode, skill: AttachNode, context: AttachNode, music: AttachNode, sfx: AttachNode,
  transmod: ToolNode, agentnode: ToolNode, vdesktop: ToolNode, screencast: ToolNode, wpm: ToolNode, actionsync: ToolNode, setvalue: ToolNode, randomnumber: ToolNode, framepuller: ToolNode, base64enc: ToolNode, base64dec: ToolNode, chromakey: ToolNode, previewscreen: PreviewScreenNode, scriptwriter: ToolNode, voicebox: ToolNode, fishprofile: ToolNode, fishclone: ToolNode, fishscript: ToolNode, strtransform: ToolNode, fishhealth: ToolNode, listiter: ToolNode, mapiter: ToolNode, repeat: ToolNode, strsplit: ToolNode, transcribe: ToolNode, research: ToolNode, autocut: ToolNode, webcontext: ToolNode, pptx: ToolNode, pptemplate: ToolNode, recorder: ToolNode, templategen: ToolNode, glbmaker: ToolNode, inwebhook: WebhookInNode, webapp: WebAppNode, outwebhook: ToolNode, shellcmd: ToolNode, delay: ToolNode, startup: ToolNode, variable: ToolNode, compare: ToolNode, arithmetic: ToolNode, mediasplit: ToolNode, mediamerge: ToolNode, transcriptsplit: ToolNode, mediainject: ToolNode, mcpserver: McpServerNode, mcptool: McpToolNode,
  media: AttachNode, transcript: AttachNode, brand: AttachNode, template: AttachNode,
};
// Node types whose contents never reach the live preview (App.jsx structOf): every tool-style node except the Chroma Key, which keys footage.
export const NOT_IN_PREVIEW = new Set(Object.entries(nodeTypes).filter(([t, C]) => t !== 'chromakey' && [ToolNode, PreviewScreenNode, WebhookInNode, WebAppNode, McpServerNode, McpToolNode].includes(C)).map(([t]) => t));
export const defaultNodeData = {
  video: { title: 'Video Node' },
  transition: { title: transitionTitle('fade'), titleAuto: true, style: 'fade', durationSec: 1 },
  start: { title: 'Start' }, finish: { title: 'Finish' },
  prompt: { text: '' },
  examples: { files: [] },
  assets: { files: [] },
  skill: { files: [] },
  context: { text: '', urls: '', images: [] },
  music: { file: '', volume: 0.3, duck: 0.35, loop: true, delaySec: 0, fadeInSec: 1, fadeOutSec: 2, span: 'rest' },
  transcribe: { title: 'Transcribe', file: '' },
  research: { title: 'Research Agent', model: '' },
  autocut: { title: 'Autocut Agent', model: '' },
  webcontext: { title: 'Web Context Agent', model: '', url: '', width: 1280, height: 720, maxSteps: 12 },
  pptx: { title: 'Presentation Parser → Video Nodes', file: '' },
  pptemplate: { title: 'Presentation as Template', file: '' },
  templategen: { title: 'Template Generator Agent', durationSec: 5, engine: 'remotion' },
  glbmaker: { title: 'GLB Agent', durationSec: 5, model: '' },
  inwebhook: { title: 'Incoming Webhook', outputs: [] },
  webapp: { title: 'Web Interface', enabled: true, appName: '', description: '', inputs: [], outputs: [] },
  outwebhook: { title: 'Outgoing Webhook', url: '', method: 'POST', headers: [], body: 'json', fields: [{ id: 'f1', key: 'project', type: 'text', value: '$$project$$' }], retries: 0 },
  transcriptsplit: { title: 'Transcript Splitter Agent', file: '', splits: [] },
  mediamerge: { title: 'Media Merger', gap: 1, inputs: [{ id: 'a' }, { id: 'b' }] },
  mediainject: { title: 'Media Injector Agent', auto: false, prompt: '', model: '', media: '' },
  transmod: { title: 'Transcript One-Way Modulator', modulation: 2, mergeLeftover: false },
  previewscreen: { title: 'Preview Screen' },
  framepuller: { title: 'Single-Frame Puller', percent: 50 },
  base64enc: { title: 'Base64 Encoder' },
  base64dec: { title: 'Base64 Decoder' },
  chromakey: { title: 'Chroma Key', quality: 'fast', enabled: true, keyColor: '#00ff00', similarity: 0.18, smoothness: 0.08, spillSuppression: 0.25 },
  mediasplit: { title: 'Media Splitter', file: '', splits: [{ id: 's1', name: 'split 1', range: '(0-30)' }] },
  shellcmd: { title: 'Run Shell Command', command: '' },
  delay: { title: 'Delay', amount: 10, unit: 's' },
  startup: { title: 'Startup Trigger' },
  variable: { title: 'Variable', type: 'text', value: '', choices: [] },
  compare: { title: 'Comparison Operator', op: '==', inputs: [{ id: 'a' }, { id: 'b' }] },
  setvalue: { title: 'Set Value', type: 'text', value: '' },
  randomnumber: { title: 'Random Number', min: 0, max: 100 },
  arithmetic: { title: 'Arithmetic Operator', op: '+', inputs: [{ id: 'a' }, { id: 'b' }] },
  mcpserver: { title: 'MCP Server', enabled: true, instructions: '' },
  mcptool: { name: 'my_tool', description: '', params: [], result: 'OK', returnVideo: 'none' },
  recorder: { title: 'Recorder', audio: true, video: false, file: '', useName: false, takeName: '' },
  media: { file: '' }, transcript: { file: '' }, template: { mode: 'clip', clipId: '', clipName: '', code: '' },
  brand: { name: '', colors: [], fonts: { heading: '', body: '' }, logo: '', notes: '' },
  scriptwriter: { title: 'Script Writer Agent', target: '', ctxNodes: [], model: '', script: '' },
  voicebox: { title: 'VoiceBox', script: '', profile: '', import: true, unloadAfter: true, deleteAfter: true },
  fishhealth: { title: 'Fish Audio Health Check' },
  listiter: { title: 'List Iterator' },
  repeat: { title: 'Repeat' },
  strsplit: { title: 'String Splitter', separator: '', removeEmpty: true },
  mapiter: { title: 'Map Iterator' },
  strtransform: { title: 'String Transformer', matchCase: false, wholeWord: true },
  fishprofile: { title: 'Fish Voice Profile', voiceName: '', enhance: true, inputs: [{ id: 'a' }] },
  fishclone: { title: 'Fish Voice Clone', script: '', voice: '', model: 's3-pro', format: 'mp3', srt: false },
  fishscript: { title: 'Fish Scripting Agent', script: '', instructions: '', model: '' },
  agentnode: { title: 'Agent', task: '', model: '', effort: '' },
  vdesktop: { title: 'Virtual Desktop Agent', signedIn: false, mediaName: '', model: '', effort: '' },
  screencast: { title: 'Screencast Scripting Agent', script: '', model: '', effort: '' },
  wpm: { title: 'WPM Calculator' },
  actionsync: { title: 'Action Sync', actions: '', mediaName: '' },
  sfx: { pack: 'sensory-ui/crisp', volume: 0.5 }, // a sound PACK: the agents choose the individual sounds from it
};
export const nodeKindLabel = (n) => (n?.data?.engine === 'three' && (n.type === 'video' || n.type === 'scene') ? 'ThreeD Video node' : n?.data?.engine === 'hyperframes' && (n.type === 'video' || n.type === 'scene') ? 'Hyperframe Video node' : n?.data?.engine === 'manim' && (n.type === 'video' || n.type === 'scene') ? 'Manim node' : ({ transition: 'Transition node', start: 'Start node', finish: 'Finish node', prompt: 'Prompt node', examples: 'Examples node', assets: 'Assets node', skill: 'Skill node', context: 'Context node', music: 'Background Track node', sfx: 'Sound Pack node', recorder: 'ToolBox · Recorder', inwebhook: 'ToolBox · Incoming Webhook', webapp: 'ToolBox · Web Interface', outwebhook: 'ToolBox · Outgoing Webhook', shellcmd: 'ToolBox · Run Shell Command', delay: 'ToolBox · Delay', startup: 'ToolBox · Startup Trigger', variable: 'ToolBox · Variable', compare: 'ToolBox · Comparison Operator', arithmetic: 'ToolBox · Arithmetic Operator', mediasplit: 'ToolBox · Media Splitter', mediamerge: 'ToolBox · Media Merger', mediainject: 'Agent · Media Injector Agent', transcriptsplit: 'Agent · Transcript Splitter Agent', mcpserver: 'ToolBox · MCP Server', mcptool: 'MCP Tool node', glbmaker: 'Agent · GLB Agent', templategen: 'Agent · Template Generator Agent', template: 'Template node', scriptwriter: 'Agent · Script Writer Agent', voicebox: 'ToolBox · VoiceBox', strtransform: 'ToolBox · String Transformer', fishhealth: 'Fish Audio · Health Check', listiter: 'Logic · List Iterator', repeat: 'Logic · Repeat', strsplit: 'Logic · String Splitter', mapiter: 'Logic · Map Iterator', fishprofile: 'Fish Audio · Voice Profile', fishclone: 'Fish Audio · Voice Clone', fishscript: 'Fish Audio · Agent · Fish Scripting Agent', agentnode: 'Agent · Agent', vdesktop: 'Agent · Virtual Desktop Agent', screencast: 'Agent · Screencast Scripting Agent', wpm: 'ToolBox · WPM Calculator', actionsync: 'ToolBox · Action Sync', transcribe: 'ToolBox · Transcribe', research: 'Agent · Research Agent', autocut: 'Agent · Autocut Agent', webcontext: 'Agent · Web Context Agent', pptx: 'ToolBox · Presentation Parser → Video Nodes', pptemplate: 'ToolBox · Presentation as Template', media: 'Media node', transcript: 'Transcript node', brand: 'Brand node', filter: 'Filter node' }[n.type] || 'Video node'));

// Settings sections shown per node type, in order. Each gets { project, node, update, selectNode, addAttachment }.
export const settingsSections = {
  video: [
    { id: 'timeline', title: 'Video', Component: TimelineSection },
    { id: 'attach', title: 'Attached nodes', Component: AttachmentsSection },
  ],
  transition: [
    { id: 'transition', title: 'Transition', Component: TransitionSection },
    { id: 'attach', title: 'Attached nodes', Component: AttachmentsSection },
  ],
  prompt: [{ id: 'prompt', title: 'Prompt', Component: PromptSection }],
  examples: [{ id: 'files', title: 'Example images', Component: FilesSection }],
  assets: [{ id: 'files', title: 'Assets', Component: FilesSection }],
  skill: [{ id: 'files', title: 'Skills', Component: FilesSection }],
  context: [{ id: 'context', title: 'Context', Component: ContextSection }],
  music: [{ id: 'music', title: 'Background track', Component: MusicSection }],
  sfx: [{ id: 'sfx', title: 'Sound pack', Component: SfxSection }],
  scriptwriter: [{ id: 'scriptwriter', title: 'Script Writer', Component: ScriptWriterSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  voicebox: [{ id: 'voicebox', title: 'VoiceBox', Component: VoiceBoxSection }],
  strsplit: [{ id: 'strsplit', title: 'String Splitter', Component: StringSplitSection }],
  repeat: [{ id: 'repeat', title: 'Repeat', Component: RepeatSection }],
  listiter: [{ id: 'listiter', title: 'List Iterator', Component: IteratorSection }],
  mapiter: [{ id: 'mapiter', title: 'Map Iterator', Component: IteratorSection }],
  fishhealth: [{ id: 'fishhealth', title: 'Fish Audio Health Check', Component: FishHealthSection }],
  strtransform: [{ id: 'strtransform', title: 'String Transformer', Component: StringTransformSection }],
  fishprofile: [{ id: 'fishprofile', title: 'Fish Voice Profile', Component: FishProfileSection }],
  fishclone: [{ id: 'fishclone', title: 'Fish Voice Clone', Component: FishCloneSection }],
  vdesktop: [{ id: 'vdesktop', title: 'Virtual Desktop Agent', Component: VirtualDesktopSection }, { id: 'attach', title: 'What to do (attached nodes)', Component: AttachmentsSection }],
  screencast: [{ id: 'screencast', title: 'Screencast Scripting Agent', Component: ScreencastSection }, { id: 'attach', title: 'What to show and say (attached nodes)', Component: AttachmentsSection }],
  wpm: [{ id: 'wpm', title: 'WPM Calculator', Component: WpmSection }],
  actionsync: [{ id: 'actionsync', title: 'Action Sync', Component: ActionSyncSection }],
  agentnode: [{ id: 'agentnode', title: 'Agent', Component: AgentNodeSection }, { id: 'attach', title: 'Instructions and skills (attached nodes)', Component: AttachmentsSection }],
  fishscript: [{ id: 'fishscript', title: 'Fish Scripting Agent', Component: FishScriptSection }],
  transcribe: [{ id: 'transcribe', title: 'Transcribe', Component: TranscribeSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  glbmaker: [{ id: 'glbmaker', title: 'GLB Maker', Component: GlbMakerSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  research: [{ id: 'research', title: 'Research', Component: ResearchSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  autocut: [{ id: 'autocut', title: 'Autocut Agent', Component: AutocutSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  webcontext: [{ id: 'webcontext', title: 'Context from web', Component: WebContextSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  templategen: [{ id: 'templategen', title: 'Template Generator', Component: TemplateGenSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  inwebhook: [{ id: 'inwebhook', title: 'Incoming Webhook', Component: WebhookInSection }],
  webapp: [{ id: 'webapp', title: 'Web Interface', Component: WebAppSection }],
  mcpserver: [{ id: 'mcpserver', title: 'MCP Server', Component: McpServerSection }, { id: 'attach', title: 'Tools (attached MCP Tool nodes)', Component: AttachmentsSection }],
  mcptool: [{ id: 'mcptool', title: 'MCP Tool', Component: McpToolSection }],
  startup: [{ id: 'startup', title: 'Startup Trigger', Component: StartupSection }],
  variable: [{ id: 'variable', title: 'Variable', Component: VariableSection }],
  compare: [{ id: 'compare', title: 'Comparison Operator', Component: CompareSection }],
  setvalue: [{ id: 'setvalue', title: 'Set Value', Component: SetValueSection }],
  randomnumber: [{ id: 'randomnumber', title: 'Random Number', Component: RandomNumberSection }],
  arithmetic: [{ id: 'arithmetic', title: 'Arithmetic Operator', Component: ArithmeticSection }],
  delay: [{ id: 'delay', title: 'Delay', Component: DelaySection }],
  shellcmd: [{ id: 'shellcmd', title: 'Run Shell Command', Component: ShellCmdSection }],
  outwebhook: [{ id: 'outwebhook', title: 'Outgoing Webhook', Component: WebhookOutSection }],
  transcriptsplit: [{ id: 'transcriptsplit', title: 'Transcript Splitter', Component: TranscriptSplitSection }, { id: 'attach', title: 'Inputs (attached Transcript / Prompt)', Component: AttachmentsSection }],
  mediamerge: [{ id: 'mediamerge', title: 'Media Merger', Component: MediaMergeSection }],
  mediainject: [{ id: 'mediainject', title: 'Media Injector', Component: MediaInjectSection }],
  transmod: [{ id: 'transmod', title: 'Transcript One-Way Modulator', Component: TransModSection }],
  framepuller: [{ id: 'framepuller', title: 'Single-Frame Puller', Component: FramePullerSection }],
  base64enc: [{ id: 'base64enc', title: 'Base64 Encoder', Component: Base64EncSection }],
  base64dec: [{ id: 'base64dec', title: 'Base64 Decoder', Component: Base64DecSection }],
  previewscreen: [{ id: 'previewscreen', title: 'Preview Screen', Component: PreviewScreenSection }],
  chromakey: [{ id: 'chromakey', title: 'Chroma Key', Component: ChromaKeySection }, { id: 'attach', title: 'Media (sources)', Component: AttachmentsSection }],
  mediasplit: [{ id: 'mediasplit', title: 'Media Splitter', Component: MediaSplitSection }, { id: 'attach', title: 'Input (attached Media / Transcript node)', Component: AttachmentsSection }],
  recorder: [{ id: 'recorder', title: 'Recorder', Component: RecorderSection }],
  pptx: [{ id: 'pptx', title: 'Presentation Parser → Video Nodes', Component: PptxSection }],
  pptemplate: [{ id: 'pptemplate', title: 'Presentation as Template', Component: PresentationTemplateSection }],
  media: [{ id: 'media', title: 'Media', Component: MediaSection }],
  transcript: [{ id: 'transcript', title: 'Transcript', Component: MediaSection }],
  brand: [{ id: 'brand', title: 'Brand', Component: BrandSection }],
  template: [{ id: 'template', title: 'Template', Component: TemplateSection }],
  start: [{ id: 'format', title: 'Video format (aspect ratio)', Component: StartFormatSection }, { id: 'attach', title: 'Shared with every node', Component: AttachmentsSection }], finish: [{ id: 'webhook', title: 'Send to a webhook', Component: WebhookSection }],
};
settingsSections.scene = settingsSections.video;
