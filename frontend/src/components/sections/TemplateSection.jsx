import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import { api } from '../../lib/api.js';
import { parentOf } from '../../lib/graph.js';
import { toast } from '../../lib/notify.jsx';

// Template sub-node: either a saved SceneFlow clip or pasted Remotion code. The scene agent applies it as it is.
export default function TemplateSection({ project, node, update }) {
  const toGen = parentOf(project.nodes, project.edges, node.id)?.type === 'templategen'; // attached to a Template Generator: it is a base to derive from
  const d = node.data; const mode = d.mode === 'code' ? 'code' : 'clip';
  const [clips, setClips] = useState(null);
  useEffect(() => { if (mode === 'clip') api.clips().then((l) => setClips(l.filter((c) => !c.template))).catch(() => setClips([])); }, [mode]);
  const [saved, setSaved] = useState([]); // saved templates (Global): copied into this node
  useEffect(() => { api.clips().then((l) => setSaved(l.filter((c) => c.template))).catch(() => {}); }, []);
  const loadSaved = async (id) => { if (!id) return; const c = saved.find((x) => x.id === id); try { const { code, lang = '' } = await api.clipScene(id); update({ mode: 'code', code, lang, durationSec: c.durationSec, static: !!c.static, name: d.name?.trim() ? d.name : c.name }); toast('Template loaded', `${c.name} — copied into this node.`); } catch (e) { toast('Could not load', e.message, 'error'); } };
  const [saving, setSaving] = useState(false);
  const saveGlobal = async () => {
    setSaving(true);
    try { const c = await api.saveTemplate(project.id, d.name?.trim() || 'Template', d.code, d.durationSec || 5, !!d.static, d.lang); toast('Saved to Global', `“${c.name}” · ${c.static ? 'static' : `${c.durationSec}s`} — pick it in any project: Template node → Saved clip.`); }
    catch (e) { toast('Could not save', e.message, 'error'); } finally { setSaving(false); }
  };
  return (<>
    <label>Name<input value={d.name || ''} placeholder="e.g. Lower third, blue" onChange={(e) => update({ name: e.target.value })} /></label>
    {toGen ? <div className="hint info">Attached to a <b>Template Generator</b>: the new template is <b>derived from</b> this one. Describe the changes you want in a Prompt node on the generator.</div> : <>
    <label className="small muted">How the agent uses it</label>
    <select value={['example', 'base', 'components'].includes(d.use) ? d.use : 'as-is'} onChange={(e) => update({ use: e.target.value })}>
      <option value="as-is">Apply as it is (verbatim)</option><option value="base">Starting point: keep it, agents fill the open space</option><option value="components">Component library: reuse its components as they are, own layout</option><option value="example">Use as an example of what should be done</option></select></>}
    {!toGen && d.use === 'base' && <div className="hint info"><b>Starting point:</b> the template is kept exactly as it is. The agents find the free area in it (the middle, a side, a placeholder…) from its code and fill only that with the node’s content. Say in the node’s <b>Prompt</b> what goes there, and where if it is not obvious.</div>}
    {!toGen && d.use === 'components' && <div className="hint info"><b>Component library:</b> the agents copy the template’s components, background and effects exactly as written (no restyling), but compose this node’s own layout and content from them. Say in the node’s <b>Prompt</b> what the node should show.</div>}
    {saved.length > 0 && <><label className="small muted">Load a saved template (copies its code here)</label>
      <select value="" onChange={(e) => loadSaved(e.target.value)}><option value="">— pick —</option>{saved.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.static ? 'static' : `${c.durationSec}s`}</option>)}</select></>}
    <StaticToggle on={!!d.static} onChange={(v) => update({ static: v })} />
    <div className="seg">
      <button className={mode === 'clip' ? 'on' : ''} onClick={() => update({ mode: 'clip' })}>Saved clip</button>
      <button className={mode === 'code' ? 'on' : ''} onClick={() => update({ mode: 'code' })}>Paste code</button>
    </div>
    {mode === 'clip' ? (!clips ? <div className="muted small">Loading…</div>
      : !clips.length ? <div className="muted small">No SceneFlow clips yet. Open a node that has a scene and use “Save as SceneFlow clip”.</div>
      : <ul className="cards">{clips.map((c) => (<li key={c.id} className={`clickable ${d.clipId === c.id ? 'on' : ''}`} onClick={() => update({ clipId: c.id, clipName: c.name, durationSec: undefined })}>{/* the clip brings its own length: a length typed in code mode would override it */}
          <span>{d.clipId === c.id ? '●' : '○'}</span><b className="small grow">{c.name}</b><span className="muted small">{c.type} · {c.durationSec}s</span></li>))}</ul>)
      : <><label>Code language<select value={d.lang === 'html' ? 'html' : ''} onChange={(e) => update({ lang: e.target.value })}><option value="">Remotion (tsx)</option><option value="html">HyperFrames (HTML)</option></select></label>
      <label>{d.lang === 'html' ? 'HyperFrames composition' : 'Remotion code'}
        <textarea className="tpl-code" rows={16} spellCheck={false} value={d.code || ''} placeholder={d.lang === 'html' ? '<div id="root" data-composition-id="main" data-start="0" data-duration="5" data-width="1920" data-height="1080">\n  …\n</div>' : 'import { AbsoluteFill, useCurrentFrame } from "remotion";\n\nexport default function Scene() {\n  …\n}'} onChange={(e) => update({ code: e.target.value })} />
      </label></>}
    {mode === 'code' && <>
      <label className={d.static ? 'off' : ''}>Length (seconds){d.static && <span className="muted small"> · not used: static</span>}<input type="number" min="1" max="120" step="0.5" disabled={!!d.static} value={d.durationSec ?? 5} onChange={(e) => update({ durationSec: e.target.value === '' ? '' : +e.target.value })} /></label>
      <button className="wide" disabled={saving || !d.code?.trim()} onClick={saveGlobal} title="Keeps this template in Global (a SceneFlow clip) so any project can use it">{saving ? 'Saving…' : <><Icon name="globe" /> Save to Global</>}</button>
    </>}
    {!toGen && !['base', 'components'].includes(d.use) && <div className="muted small">{d.static ? (d.use === 'example' ? 'Static: the agent takes only the look from it (layout, typography, colours, components) and designs the motion and timing of the node itself.' : 'Static: the agent keeps this visual design exactly, fills it with the node’s content and animates it over the node’s own length.') : d.use === 'example' ? 'The agent is told this template contains an example of what should be done, and builds the node’s scene in the same spirit with its own content.' : 'The agent writes this code into the node’s scene exactly as it is (no redesign). A prompt or feedback on the node can still ask for small tweaks on top.'}</div>}
  </>);
}

// "Static" = the template is only the base visual look (no motion, no length): the duration is disabled, and agents bring their own timing.
export function StaticToggle({ on, onChange, disabled }) {
  return (<label className={`skill-row ${on ? 'on' : ''}`} title="The template shows the base visual look only (layout, typography, colours, components). It has no animation and no duration: the scenes that use it bring their own timing.">
    <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span className="grow"><b>Static</b> <span className="muted small">· base visual look only, no animation or duration</span></span></label>);
}
