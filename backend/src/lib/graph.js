// Graph model.
//   Timeline nodes (one chain, Start → … → Finish):  start, finish, video, transition   ("scene" = legacy video)
//   Attachment nodes (hang off one timeline node):    prompt, examples, assets, music, sfx
// An attachment is connected with an edge  attachment → parent  (target handle "attach").
// Attachment nodes have fixed titles; only video and transition nodes have user-chosen titles.
import path from 'node:path';
import { config } from '../config.js';
import fs from 'node:fs';
import { sfxFile, upgradeRef } from './sfx.js';
import { parseTranscript } from './transcript.js';

export const MAIN_TYPES = ['start', 'finish', 'video', 'transition', 'scene'];
export const ATTACH_TYPES = ['prompt', 'examples', 'assets', 'skill', 'context', 'music', 'sfx', 'media', 'transcript', 'brand'];
export const TOOL_TYPES = ['voicebox', 'transcribe', 'research', 'autocut', 'webcontext', 'pptx']; // ToolBox nodes: independent of the timeline chain, may have attachments (prompt, context)
export const isMain = (n) => MAIN_TYPES.includes(n?.type);
export const isTool = (n) => TOOL_TYPES.includes(n?.type);
export const isAttachment = (n) => ATTACH_TYPES.includes(n?.type);
export const isTransition = (n) => n?.type === 'transition';
export const isTerminal = (n) => n?.type === 'start' || n?.type === 'finish';
export const isVideo = (n) => n?.type === 'video' || n?.type === 'scene';

// Which timeline nodes each attachment may hang off.
// Attachments on the START node are shared with every node; on any other node they are private to that node.
export const PARENTS = { prompt: ['start', 'video', 'transition', 'voicebox', 'research', 'webcontext'], examples: ['start', 'video', 'transition'], assets: ['start', 'video', 'transition'], skill: ['start', 'video', 'transition', 'voicebox'], context: ['start', 'video', 'transition', 'voicebox', 'research', 'webcontext'], music: ['video'], sfx: ['start', 'video', 'transition'],
  media: ['video', 'transcribe', 'autocut'], transcript: ['video', 'voicebox', 'research', 'autocut'], brand: ['start', 'video', 'transition'] };
export const ATTACH_LABEL = { prompt: 'Prompt', examples: 'Examples', assets: 'Assets', skill: 'Skill', context: 'Context', music: 'Background Music', sfx: 'Sound Pack', media: 'Media', transcript: 'Transcript', brand: 'Brand' };

export const TRANSITION_LABEL = { fade: 'Fade', slide: 'Slide', wipe: 'Wipe', flip: 'Flip', 'clock-wipe': 'Clock-wipe', cut: 'Hard-cut', custom: 'Custom' };
export const transitionTitle = (style) => `${TRANSITION_LABEL[style] || 'Fade'} Transition`;
// User-facing title of a timeline node.
export function nodeTitle(n) {
  if (!n) return '';
  if (isTransition(n)) return n.data?.titleAuto === false && n.data?.title ? n.data.title : transitionTitle(n.data?.style || 'fade');
  if (isTerminal(n)) return n.type === 'start' ? 'Start' : 'Finish';
  return n.data?.title || 'Video Node';
}

export const mainNodes = (p) => p.nodes.filter(isMain);
export function mainEdges(p) {
  const ids = new Set(mainNodes(p).map((n) => n.id));
  return p.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
}
// attachment nodes connected to `parentId`, in top-to-bottom order
export function attachmentsOf(p, parentId) {
  const ids = new Set(p.edges.filter((e) => e.target === parentId).map((e) => e.source));
  return p.nodes.filter((n) => isAttachment(n) && ids.has(n.id)).sort((a, b) => a.position.y - b.position.y);
}
export function parentOf(p, attId) {
  const e = p.edges.find((x) => x.source === attId);
  return e ? p.nodes.find((n) => n.id === e.target && (isMain(n) || isTool(n))) || null : null;
}

// Everything an attachment contributes to a timeline node.
// Top-level fields (prompt, examples, assets, skills, music, sfx) are what is attached to THIS node only.
// `shared` is what is attached to the Start node: it reaches every node's context (never another node's own attachments).
// Plain text of a transcript file (for tool nodes that use it as context).
const transcriptText = (dir, name) => {
  try {
    const f = path.join(dir, 'transcripts', path.basename(String(name)));
    const raw = fs.readFileSync(f, 'utf8'); const t = parseTranscript(raw, path.extname(f));
    return (t.segments.length ? t.segments.map((s) => s.text).join(' ') : raw).replace(/\s+/g, ' ').trim().slice(0, 15000);
  } catch { return ''; }
};
const collect = (atts, dir = '', withTranscripts = false) => {
  const by = (t) => atts.filter((a) => a.type === t);
  const files = (t) => [...new Set(by(t).flatMap((a) => a.data?.files || []))];
  return {
    prompt: by('prompt').map((a) => a.data?.text?.trim()).filter(Boolean).join('\n\n'),
    links: [...new Set(by('context').flatMap((a) => String(a.data?.urls || '').split(/\s+/).filter((u) => /^https?:\/\//i.test(u))))],
    context: [...by('context').map((a) => a.data?.text?.trim()), ...(withTranscripts ? by('transcript').map((a) => a.data?.file && `[Transcript: ${a.data.file}]\n${transcriptText(dir, a.data.file)}`) : [])].filter(Boolean).join('\n\n---\n\n'),
    brand: by('brand').map((a) => a.data || {}),
    contextImages: [...new Set(by('context').flatMap((a) => a.data?.images || []))],
    examples: files('examples'), assets: files('assets'), skills: files('skill'),
    sfx: by('sfx').map((a) => ({ id: a.id, ...a.data })).filter((d) => d.file),          // legacy: one specific file at a time
    sfxPacks: by('sfx').filter((a) => !a.data?.file && a.data?.pack).map((a) => ({ id: a.id, ...a.data })), // sound packs: agents pick the sounds
    music: by('music').map((a) => ({ id: a.id, ...a.data })).filter((d) => d.file),
  };
};
// Which agents an attachment is sent to: data.agents = explicit list of agent ids; empty/missing = every agent.
// "lean" (text-only) agents such as the Narrator by default only get the node's own Prompt and any Context; they
// get anything else (shared prompt, examples, assets, skills…) only when it is explicitly routed to them.
const routed = (a, agentId, lean, shared) => {
  if (!agentId) return true;
  if (agentId === 'voicebox' || agentId === 'tool:research' || agentId === 'tool:webcontext') return a.type === 'context' || a.type === 'transcript' || (a.type === 'skill' && !shared) || (a.type === 'prompt' && !shared); // ToolBox script writer: the node's own Prompt + Context, whatever agents they are routed to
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
  if (clean.startsWith('global/')) return path.join(config.globalDir, path.basename(clean));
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
  for (const n of nodes) if (n.type === 'sfx' && n.data?.file && upgradeRef(n.data.file) !== n.data.file) { n.data = { ...n.data, file: upgradeRef(n.data.file) }; changed = true; }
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
