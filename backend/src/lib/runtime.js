// "What is the project doing right now?": a plain-English description of every running task (describeRuntime), and the
// render / preview status used by $$runtime_status$$ (renderStatus).
//   VoiceBox            -> "VoiceBox Speech Generation"
//   Transcribe          -> "Transcript with Cohere Transcribe 2"
//   render              -> "Rendering in progress, Quality: 70/100 · MP4"
import { getProject } from './storage.js';
import { listRuns } from './runs.js';
import { mainEdges, nodeTitle } from './graph.js';
import { getAgent } from './agents.js';

// "Video node 2/5 “Intro”" for a video node (position on the timeline), the title for anything else
function nodeLabel(project, id) {
  const n = project.nodes.find((x) => x.id === id); if (!n) return '';
  if (n.type !== 'video' && n.type !== 'scene') return nodeTitle(n);
  const next = new Map(mainEdges(project).map((e) => [e.source, e.target])); const order = []; const seen = new Set();
  for (let cur = project.nodes.find((x) => x.type === 'start')?.id; cur && !seen.has(cur); cur = next.get(cur)) { seen.add(cur); const x = project.nodes.find((m) => m.id === cur); if (x && (x.type === 'video' || x.type === 'scene')) order.push(x.id); }
  const i = order.indexOf(id); return i >= 0 ? `Video node ${i + 1}/${order.length} “${nodeTitle(n)}”` : `Video node “${nodeTitle(n)}”`;
}
const pct = (m) => (typeof m.progress === 'number' && m.progress > 0 && m.progress < 1 ? ` — ${Math.round(m.progress * 100)}%` : '');
const quality = (m) => (m.scope === 'node' ? 'Preview (this node only)' : m.draft ? 'Draft (half resolution)' : m.quality != null ? `${m.quality}/100${m.format ? ` · ${String(m.format).toUpperCase()}` : ''}` : 'Final');
const TOOL_TEXT = { transcribe: 'Transcript with Cohere Transcribe 2', 'transcribe-words': 'Word-level transcript with Cohere Transcribe 2' };

// what one running run is doing (text without the node), or null when it is just a container of other runs
function what(m, project) {
  switch (m.kind) {
    case 'speech': return 'VoiceBox Speech Generation';
    case 'narration': return 'Script Writer';
    case 'strtransform': return 'String Transformer';
    case 'fishhealth': return 'Fish Audio Health Check';
    case 'strsplit': return 'String Splitter';
    case 'repeat': return `Repeating${m.progressLabel ? ` (${m.progressLabel})` : ''}`;
    case 'iterate': return `Iterating${m.progressLabel ? ` (item ${m.progressLabel})` : ''}`;
    case 'fishclone': return 'Fish Audio speech generation';
    case 'vdesktop': return 'Virtual Desktop Agent (recording)';
    case 'screencast': return 'Screencast Scripting Agent (checking facts and writing)';
    case 'wpm': return 'WPM Calculator';
    case 'actionsync': return 'Action Sync (lining up actions and speech)';
    case 'fishprofile': return 'Fish Audio voice cloning';
    case 'agentnode': return `${m.label ? m.label.replace(/^agent · /, '') : 'Agent'} (working)`;
    case 'fishscript': return 'Fish Scripting Agent (adding tags)';
    case 'tool': return TOOL_TEXT[m.tool] || `Tool ${m.tool || ''}`.trim();
    case 'render': return `Rendering in progress, Quality: ${quality(m)}${m.width ? ` (${m.width}x${m.height}${m.fps ? ` @${m.fps}fps` : ''})` : ''}${pct(m)}`;
    case 'export': return 'Exporting the video';
    case 'pipeline': return `Preview generation in progress${m.progressLabel ? ` — ${m.progressLabel}` : ''}${pct(m)}`;
    case 'agent': { const a = m.agent && getAgent?.(m.agent); return `${a?.name || m.agent || 'Agent'} writing the scene${pct(m)}`; }
    case 'autocut': return 'Autocut Agent (finding cuts)';
    case 'research': return 'Research';
    case 'webcontext': return 'Context from web (browsing)';
    case 'glbmaker': return 'GLB Maker (Blender)';
    case 'templategen': return 'Template Generator';
    case 'pptx': return 'Presentation Parser → Video Nodes';
    case 'pptemplate': return 'Presentation as Template (slides + visuals)';
    case 'outwebhook': return 'Outgoing Webhook sending';
    case 'compare': return 'Comparison Operator';
    case 'arithmetic': return 'Arithmetic Operator';
    case 'randomnumber': return 'Random Number';
    case 'setvalue': return 'Set Value';
    case 'delay': return 'Delay (waiting)';
    case 'shellcmd': return 'Run Shell Command';
    case 'mediamerge': return 'Media Merger (joining media)';
    case 'mediasplit': return 'Media Splitter (marking IN/OUT)';
    case 'transcriptsplit': return 'Transcript Splitter (marking IN/OUT)';
    case 'mediainject': return 'Media Injector (inserting pauses)';
    case 'transmod': return 'Transcript One-Way Modulator (merging cues)';
    case 'framepuller': return 'Single-Frame Puller (rendering one frame)';
    case 'base64enc': return 'Base64 Encoder';
    case 'base64dec': return 'Base64 Decoder';
    case 'webhook': return 'Sending the video to the Finish webhook';
    default: return m.kind;
  }
}
export function describeRuntime(projectId) {
  let project; try { project = getProject(projectId); } catch { return { busy: false, text: 'Idle', items: [] }; }
  const running = listRuns(projectId, { status: 'running' });
  const preview = running.some((r) => r.kind === 'pipeline'); // the agents of a preview generation are described by the pipeline itself
  const items = running.filter((r) => !(preview && r.kind === 'agent')).map((m) => {
    let text = what(m, project); const node = m.node ? nodeLabel(project, m.node) : '';
    if (node && !text.toLowerCase().includes(node.toLowerCase())) text += ` — ${node}`;
    return { runId: m.id, kind: m.kind, node: m.node || null, text, progress: typeof m.progress === 'number' ? m.progress : null, startedAt: m.startedAt };
  }).sort((a, b) => a.startedAt - b.startedAt);
  return { busy: items.length > 0, text: items.length ? items.map((i) => i.text).join('; ') : 'Idle — nothing is running', items };
}

// $$runtime_status$$: only rendering and preview generation count. While one runs, what it is doing; otherwise how the most recent one
// ended, with its time. Examples:
//   "Rendering in progress (final quality, MP4, 1920×1080 at 30 fps): 42% done"
//   "Generating previews: Video node 2/5 “Intro”, 40% done"
//   "Rendering finished on 29 Nov 2026 at 22:41 (GMT+1)"     "Preview generation failed on …"     "Nothing has been rendered or previewed yet"
const isRender = (r) => (r.kind === 'render' && r.scope !== 'node') || r.kind === 'export'; // a single node's preview clip belongs to preview generation
const isPreview = (r) => r.kind === 'pipeline';
const when = (t) => { const d = new Date(t); const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).replace(/ (\S+)$/, ' ($1)'); return `on ${day} at ${time}`; };
const pctDone = (m) => (typeof m.progress === 'number' && m.progress > 0 && m.progress < 1 ? `${Math.round(m.progress * 100)}% done` : '');
function renderSpec(m) {
  const q = m.kind === 'export' ? '' : m.draft ? 'draft quality' : m.quality != null ? `quality ${m.quality}/100` : 'final quality';
  return [q, m.format ? String(m.format).toUpperCase() : '', m.width ? `${m.width}×${m.height}${m.fps ? ` at ${m.fps} fps` : ''}` : ''].filter(Boolean).join(', ');
}
export function renderStatus(projectId) {
  let project = null; try { project = getProject(projectId); } catch { /* described without node names */ }
  return statusFrom(listRuns(projectId), project);
}
export function statusFrom(runs, project) { // pure: the runs (any order) and the project (for node names) -> { busy, text }
  const live = runs.filter((r) => r.status === 'running' && (isRender(r) || isPreview(r))).sort((a, b) => a.startedAt - b.startedAt);
  if (live.length) {
    return { busy: true, text: live.map((m) => {
      if (isPreview(m)) { const node = m.node && project ? nodeLabel(project, m.node) : ''; const bits = [node ? `${node}` : m.progressLabel || '', pctDone(m)].filter(Boolean).join(', ');
        return `Generating ${m.node ? 'a preview' : 'previews'}${bits ? `: ${bits}` : ''}`; }
      const spec = renderSpec(m); const p = pctDone(m);
      return `${m.kind === 'export' ? 'Exporting the video' : 'Rendering in progress'}${spec ? ` (${spec})` : ''}${p ? `: ${p}` : ''}`;
    }).join('; ') };
  }
  const last = runs.filter((r) => (isRender(r) || isPreview(r)) && r.endedAt).sort((a, b) => b.endedAt - a.endedAt)[0];
  if (!last) return { busy: false, text: 'Nothing has been rendered or previewed yet' };
  const ended = { done: 'finished', failed: 'failed', cancelled: 'was cancelled', interrupted: 'was interrupted' }[last.status] || last.status;
  let what;
  if (isPreview(last)) { const node = last.node && project ? nodeLabel(project, last.node) : ''; what = node ? `Preview generation for ${node}` : 'Preview generation'; }
  else what = last.kind === 'export' ? 'Video export' : last.draft ? 'Draft render' : 'Rendering';
  return { busy: false, text: `${what} ${ended} ${when(last.endedAt)}` };
}
