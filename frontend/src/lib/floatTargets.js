import { isVideo, mediaOf, attachmentsOf, nodeTitle } from './graph.js';

const AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus)$/i;
const VISUAL = /\.(png|jpe?g|gif|webp|svg|avif|bmp|mp4|webm|mov|m4v)$/i; // same as FLOAT_VISUAL in backend/src/lib/compose.js
// Every Floating Object of the project, per Video node (same rules as compose.js):
//   video: the node's picture, when the node that supplies it (Media node, else the Video node) has Floating Object on;
//   asset: each visual file of a floating Assets node on the Video node or on Start.
export function floatingObjects(project) {
  const { nodes, edges } = project; const start = nodes.find((n) => n.type === 'start'); const out = []; const bySrc = new Map();
  for (const v of nodes.filter((n) => isVideo(n) && !['manim', 'three'].includes(n.data?.engine))) {
    const m = mediaOf(nodes, edges, v.id); const src = m || v; const file = m ? m.data.file : v.data?.videoFile;
    if (file && !AUDIO.test(file) && src.data?.floating?.enabled) {
      if (bySrc.has(src.id)) bySrc.get(src.id).label += `, ${nodeTitle(v)}`; // one Media node feeding several Video nodes = one object
      else { const o = { kind: 'video', key: `v:${src.id}`, src: src.id, node: v.id, label: `${nodeTitle(v)}${m ? ' · Media node' : ''}` }; bySrc.set(src.id, o); out.push(o); }
    }
    const assetNodes = [...attachmentsOf(nodes, edges, v.id), ...(start && start.id !== v.id ? attachmentsOf(nodes, edges, start.id) : [])].filter((a) => a.type === 'assets' && a.data?.floating);
    for (const r of new Set(assetNodes.flatMap((a) => a.data.files || []).filter((r) => VISUAL.test(String(r))))) out.push({ kind: 'asset', key: `a:${v.id}:${r}`, node: v.id, asset: r, label: `${nodeTitle(v)} · ${String(r).split('/').pop()}` });
  }
  return out;
}
