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
import ToolNode from '../components/ToolNode.jsx';
import MediaSection from '../components/sections/MediaSection.jsx';
import StartFormatSection from '../components/sections/StartFormatSection.jsx';
import BrandSection from '../components/sections/BrandSection.jsx';
import { TranscribeSection, ResearchSection } from '../components/sections/ToolSections.jsx';
import AutocutSection from '../components/sections/AutocutSection.jsx';
import { WebContextSection } from '../components/sections/ToolSections.jsx';
import PptxSection from '../components/sections/PptxSection.jsx';
import VoiceBoxSection from '../components/sections/VoiceBoxSection.jsx';
import { MusicSection, SfxSection } from '../components/sections/AudioNodeSections.jsx';
import { transitionTitle } from './graph.js';

export const nodeTypes = {
  video: VideoNode, transition: TransitionNode, start: TerminalNode, finish: TerminalNode, scene: VideoNode /* legacy */,
  prompt: AttachNode, examples: AttachNode, assets: AttachNode, skill: AttachNode, context: AttachNode, music: AttachNode, sfx: AttachNode,
  voicebox: ToolNode, transcribe: ToolNode, research: ToolNode, autocut: ToolNode, webcontext: ToolNode, pptx: ToolNode,
  media: AttachNode, transcript: AttachNode, brand: AttachNode,
};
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
  research: { title: 'Research', model: '' },
  autocut: { title: 'WebAV Autocut', model: '' },
  webcontext: { title: 'Context from web', model: '', url: '', width: 1280, height: 720, maxSteps: 12 },
  pptx: { title: 'PowerPoint', file: '' },
  media: { file: '' }, transcript: { file: '' },
  brand: { name: '', colors: [], fonts: { heading: '', body: '' }, logo: '', notes: '' },
  voicebox: { title: 'VoiceBox', target: '', ctxNodes: [], own: false, script: '', profile: '', import: true },
  sfx: { pack: 'sensory-ui/crisp', volume: 0.5 }, // a sound PACK: the agents choose the individual sounds from it
};
export const nodeKindLabel = (n) => ({ transition: 'Transition node', start: 'Start node', finish: 'Finish node', prompt: 'Prompt node', examples: 'Examples node', assets: 'Assets node', skill: 'Skill node', context: 'Context node', music: 'Background Music node', sfx: 'Sound Pack node', voicebox: 'ToolBox · VoiceBox', transcribe: 'ToolBox · Transcribe', research: 'ToolBox · Research', autocut: 'ToolBox · WebAV Autocut', webcontext: 'ToolBox · Context from web', pptx: 'ToolBox · PowerPoint', media: 'Media node', transcript: 'Transcript node', brand: 'Brand node' }[n.type] || 'Video node');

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
  music: [{ id: 'music', title: 'Background music', Component: MusicSection }],
  sfx: [{ id: 'sfx', title: 'Sound pack', Component: SfxSection }],
  voicebox: [{ id: 'voicebox', title: 'VoiceBox', Component: VoiceBoxSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  transcribe: [{ id: 'transcribe', title: 'Transcribe', Component: TranscribeSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  research: [{ id: 'research', title: 'Research', Component: ResearchSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  autocut: [{ id: 'autocut', title: 'WebAV Autocut', Component: AutocutSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  webcontext: [{ id: 'webcontext', title: 'Context from web', Component: WebContextSection }, { id: 'attach', title: 'Inputs (attached nodes)', Component: AttachmentsSection }],
  pptx: [{ id: 'pptx', title: 'PowerPoint', Component: PptxSection }],
  media: [{ id: 'media', title: 'Media', Component: MediaSection }],
  transcript: [{ id: 'transcript', title: 'Transcript', Component: MediaSection }],
  brand: [{ id: 'brand', title: 'Brand', Component: BrandSection }],
  start: [{ id: 'format', title: 'Video format (aspect ratio)', Component: StartFormatSection }, { id: 'attach', title: 'Shared with every node', Component: AttachmentsSection }], finish: [],
};
settingsSections.scene = settingsSections.video;
