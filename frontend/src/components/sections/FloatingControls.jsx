import React, { useContext, useState } from 'react';
import LivePreview from '../LivePreview.jsx';
import { FloatEditCtx, setLive } from '../../lib/floatLive.js';
import { isVideo, mediaOf } from '../../lib/graph.js';

export const FLOAT_SHAPES = [['none', 'Rectangle (as filmed)'], ['rounded', 'Rounded rectangle'], ['circle', 'Circle'], ['square', 'Square'], ['triangle', 'Triangle'], ['hexagon', 'Hexagon'], ['diamond', 'Diamond']];
const RADIUS_SHAPES = new Set(['none', 'rounded', 'square']); // corner radius applies to the rectangular shapes
// Floating Object: the video floats ABOVE everything (scenes, templates, transitions) where the user drags it in a preview.
// Stored on the node that supplies the picture (Media node, or a Video node without one) as data.floating = { enabled, shape, radius, x, y, w }.
// No x / y / w = the video-wide position (settings.floating), set by dragging in the final preview.
// Every change shows at once in any open preview (live override), then is saved; `preview` adds a live preview right here (Media node).
export default function FloatingControls({ project, node, value, onChange, preview }) {
  const f = value || {}; const own = Number.isFinite(f.w); const g = project.settings?.floating || {};
  const w = own ? f.w : Number.isFinite(g.w) ? g.w : 0.28; const shape = f.shape || 'none';
  const radius = Number.isFinite(f.radius) ? f.radius : shape === 'rounded' ? 0.08 : 0;
  // the Video nodes this picture belongs to (a Media node can feed several)
  const targets = !node ? [] : node.type === 'media' ? project.nodes.filter((n) => isVideo(n) && mediaOf(project.nodes, project.edges, n.id)?.id === node.id) : [node];
  const ctx = useContext(FloatEditCtx); const [pick, setPick] = useState(null); const shown = targets.find((t) => t.id === pick) || targets[0];
  const set = (patch, live) => { if (live) for (const t of targets) setLive(t.id, live); onChange({ ...f, ...patch }); };
  return (<div className="float-ctl">
    <label className="check" title="Draw this video above everything, where you drag it in the preview"><input type="checkbox" checked={!!f.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Floating Object</label>
    <div className="muted small">{f.enabled
      ? 'Floats above every scene, template and transition. Shape, corners and size change live; drag it to move it and pull its corner to resize it, in this preview or a node’s preview (that node only) or in the final preview (every node using the video-wide position). Agents draw a full background under it and never move it.'
      : 'Off: the video is the scene’s picture (full frame, or placed by the agent from your prompt).'}</div>
    {f.enabled && (<>
      {preview && ctx && shown && (<div className="float-live">
        {targets.length > 1 && <label className="small">Preview in<select value={shown.id} onChange={(e) => setPick(e.target.value)}>{targets.map((t) => <option key={t.id} value={t.id}>{t.data?.title || t.id}</option>)}</select></label>}
        <LivePreview projectId={project.id} refreshKey={ctx.previewKey} nodeId={shown.id} onFloat={ctx.setFloating} />
      </div>)}
      {preview && !shown && <div className="muted small">Attach this Media node to a Video node to preview it here.</div>}
      <label>Shape<select value={shape} onChange={(e) => set({ shape: e.target.value }, { shape: e.target.value })}>{FLOAT_SHAPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {RADIUS_SHAPES.has(shape) && <label>Corner radius: {Math.round(radius * 200)}%
        <input type="range" min="0" max="0.5" step="0.01" value={radius} onChange={(e) => set({ radius: +e.target.value }, { radius: +e.target.value })} /></label>}
      <label>Size: {Math.round(w * 100)}% of the frame width
        <input type="range" min="0.05" max="1" step="0.01" value={w} onChange={(e) => set({ w: +e.target.value, ...(own ? {} : { x: g.x, y: g.y }) }, { w: +e.target.value })} /></label>
      <div className="row small"><span className="muted">{own ? 'Position: this node’s own' : 'Position: video-wide'}</span>
        {own && <button className="ghost mini" title="Follow the position set in the final preview" onClick={() => onChange({ enabled: f.enabled, shape: f.shape, ...(Number.isFinite(f.radius) ? { radius: f.radius } : {}) })}>Use video-wide position</button>}</div>
    </>)}
  </div>);
}
