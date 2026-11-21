// Mirror of backend/src/lib/graph.js — keep the two in sync.
export const MAIN_TYPES = ['start', 'finish', 'video', 'transition', 'scene'];
export const ATTACH_TYPES = ['prompt', 'examples', 'assets', 'skill', 'context', 'music', 'sfx', 'media', 'transcript', 'brand'];
export const TOOL_TYPES = ['voicebox', 'transcribe', 'research', 'autocut', 'webcontext', 'pptx'];
export const TOOL_LABEL = { voicebox: 'VoiceBox', transcribe: 'Transcribe', research: 'Research', autocut: 'WebAV Autocut', webcontext: 'Context from web', pptx: 'PowerPoint' };
export const TOOL_ICON = { voicebox: '🔊', transcribe: '📝', research: '🔎', autocut: '✂️', webcontext: '🌐', pptx: '📊' };
export const isMain = (n) => MAIN_TYPES.includes(n?.type);
export const isTool = (n) => TOOL_TYPES.includes(n?.type);
export const isAttachment = (n) => ATTACH_TYPES.includes(n?.type);
export const isTerminal = (n) => n?.type === 'start' || n?.type === 'finish';
export const isVideo = (n) => n?.type === 'video' || n?.type === 'scene';
export const isTransition = (n) => n?.type === 'transition';

// Attachments on the START node are shared with every node; on any other node they are private to that node.
export const PARENTS = { prompt: ['start', 'video', 'transition', 'voicebox', 'research', 'webcontext'], examples: ['start', 'video', 'transition'], assets: ['start', 'video', 'transition'], skill: ['start', 'video', 'transition', 'voicebox'], context: ['start', 'video', 'transition', 'voicebox', 'research', 'webcontext'], music: ['video'], sfx: ['start', 'video', 'transition'],
  media: ['video', 'transcribe', 'autocut'], transcript: ['video', 'voicebox', 'research', 'autocut'], brand: ['start', 'video', 'transition'] };
export const ATTACH_LABEL = { prompt: 'Prompt', examples: 'Examples', assets: 'Assets', skill: 'Skill', context: 'Context', music: 'Background Music', sfx: 'Sound Pack', media: 'Media', transcript: 'Transcript', brand: 'Brand' };
export const ATTACH_ICON = { prompt: '✎', examples: '🖼', assets: '📦', skill: '🧠', context: '📋', music: '♪', sfx: '🔊', media: '🎞', transcript: '📝', brand: '🎨' };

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
};
// Suggestions for a node's attach dot: what is missing first (recommended), then the rest.
export function attachSuggestions(node) {
  const t = parentType(node); const att = node.data?._att || {};
  const allowed = Object.keys(PARENTS).filter((k) => PARENTS[k].includes(t));
  const missing = { prompt: !att.prompt, music: !att.music, sfx: !att.sfx, examples: !att.examples, assets: !att.assets, media: !att.media };
  const rank = { prompt: 0, context: 1, media: 2, transcript: 3, examples: 4, assets: 5, brand: 6, music: 7, sfx: 8, skill: 9 };
  return allowed.map((k) => ({ type: k, recommended: t !== 'start' && !!missing[k] && (['prompt', 'music'].includes(k) || (k === 'media' && t === 'transcribe')) })).sort((a, b) => (b.recommended - a.recommended) || (rank[a.type] - rank[b.type]));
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
export function mainEdges(nodes, edges) { const ids = new Set(nodes.filter(isMain).map((n) => n.id)); return edges.filter((e) => ids.has(e.source) && ids.has(e.target)); }
export function attachmentsOf(nodes, edges, parentId) {
  const ids = new Set(edges.filter((e) => e.target === parentId).map((e) => e.source));
  return nodes.filter((n) => isAttachment(n) && ids.has(n.id)).sort((a, b) => a.position.y - b.position.y);
}
export function parentOf(nodes, edges, attId) {
  const e = edges.find((x) => x.source === attId);
  return e ? nodes.find((n) => n.id === e.target && (isMain(n) || isTool(n))) || null : null;
}
export const promptOf = (nodes, edges, n) => attachmentsOf(nodes, edges, n.id).filter((a) => a.type === 'prompt').map((a) => a.data?.text?.trim()).filter(Boolean).join('\n\n');
export const needsGeneration = (nodes, edges, n) => !isTerminal(n) && (isTransition(n) && n.data?.style === 'custom' ? true : !!promptOf(nodes, edges, n));

// One-line summary shown on an attachment node in the canvas.
export function attachSummary(n) {
  const d = n.data || {}; const base = (f) => String(f).split('/').pop();
  switch (n.type) {
    case 'prompt': return d.text?.trim() ? d.text.trim().slice(0, 80) + (d.text.length > 80 ? '…' : '') : 'Empty — click to write';
    case 'examples': return d.files?.length ? `${d.files.length} image${d.files.length > 1 ? 's' : ''}` : 'No images selected';
    case 'assets': return d.files?.length ? `${d.files.length} file${d.files.length > 1 ? 's' : ''}` : 'No files selected';
    case 'skill': return d.files?.length ? d.files.map(base).join(', ') : 'No skill selected';
    case 'context': { const lab = d.label ? `${d.label} · ` : ''; const n = [d.text?.trim() && `${d.text.trim().length} chars`, d.images?.length && `${d.images.length} image${d.images.length > 1 ? 's' : ''}`, String(d.urls || '').split(/\s+/).filter((u) => /^https?:\/\//i.test(u)).length && 'links'].filter(Boolean); return n.length ? `${lab}${(d.text || '').trim().slice(0, 50)}${(d.text || '').trim().length > 50 ? '… ' : ' '}· ${n.join(' · ')}`.trim() : 'Empty — paste text, images or links'; }
    case 'music': return d.file ? `${base(d.file)} · ${Math.round((d.volume ?? 0.3) * 100)}%` : 'No file selected';
    case 'media': return d.file ? base(d.file) : 'No file selected';
    case 'transcript': return d.file ? base(d.file) : 'No transcript selected';
    case 'brand': return [d.name, d.colors?.length && `${d.colors.length} colors`, d.fonts?.heading || d.fonts?.body, d.logo && 'logo'].filter(Boolean).join(' · ') || 'Empty — set colors, fonts, logo';
    case 'sfx': return d.file ? `${base(d.file)} · at ${d.atSec ?? 0}s (single sound)` : d.pack ? `${d.pack.replace('/', ' · ')} · agents pick the sounds` : 'No pack selected';
    default: return '';
  }
}

// Non-blocking problems with attachments (they never stop generation, they are just ignored).
export function attachmentWarnings(nodes, edges) {
  const out = [];
  for (const a of nodes.filter(isAttachment)) {
    const parent = parentOf(nodes, edges, a.id);
    if (!parent) out.push(`${ATTACH_LABEL[a.type]} node isn't connected to a video or transition node — it is ignored.`);
    else if (!PARENTS[a.type].includes(parentType(parent))) out.push(`${ATTACH_LABEL[a.type]} can't be attached to a ${parentType(parent)} node — ignored.`);
  }
  return out;
}
