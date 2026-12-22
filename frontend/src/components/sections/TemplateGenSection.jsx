import React, { useState } from 'react';
import Icon from '../Icon.jsx';
import EffortSelect from '../EffortSelect.jsx';
import { runsApi } from '../../lib/api.js';
import { useAgents, EFFORTS } from '../../lib/hooks.js';
import { agentEngine, nodeTitle, OPT_PREFIX } from '../../lib/graph.js';
import { StaticToggle } from './TemplateSection.jsx';

// Template Generator: takes what a Video node takes (Prompt, Context, Examples, Assets, Brand…) and makes a Template node
// holding an example Remotion scene of the length chosen here. The Template node is previewable and can be attached to video nodes.
export default function TemplateGenSection({ project, node, update, runs, openRun, save, addTemplateNode }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const engine = node.data.engine === 'hyperframes' ? 'hyperframes' : 'remotion';
  const wire = project.edges.find((e) => e.target === node.id && e.targetHandle === `${OPT_PREFIX}engine`); const wired = wire && project.nodes.find((n) => n.id === wire.source);
  // the planners (Visual Design Agent) first, then the scene agent of the chosen engine (same rule as backend/src/lib/engines.js templateAgents)
  const agents = useAgents().filter((a) => a.enabled !== false && agentEngine(a) === (a.producesScene && engine === 'hyperframes' ? 'hyperframes' : 'remotion')).sort((a, b) => (a.stage ?? 9) - (b.stage ?? 9));
  const chosen = (a) => node.data.models?.[a.id] || localStorage.getItem(`sf.model.${a.id}`) || a.defaultModel; // per-node choice, else the model remembered for that agent
  const chosenEffort = (a) => node.data.efforts?.[a.id] ?? localStorage.getItem(`sf.effort.${a.id}`) ?? '';
  const sec = node.data.durationSec ?? 5; const still = !!node.data.static; const last = (runs || []).find((r) => r.node === node.id && r.kind === 'templategen');
  const go = async () => {
    setBusy(true); setErr('');
    try {
      await save();
      const m = await runsApi.startAndWait(project.id, { kind: 'templategen', node: node.id, models: Object.fromEntries(agents.map((a) => [a.id, chosen(a)])), efforts: Object.fromEntries(agents.map((a) => [a.id, chosenEffort(a)]).filter(([, v]) => EFFORTS.includes(v))) }, openRun);
      if (m.status !== 'done') throw new Error(m.error || m.status);
      await addTemplateNode(node.id, +sec > 0 ? +sec : 5);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (<>
    <label>Engine<select value={engine} disabled={busy || !!wired} onChange={(e) => update({ engine: e.target.value })}><option value="remotion">Remotion (React)</option><option value="hyperframes">HyperFrames (HTML, CSS, GSAP)</option></select></label>
    {wired && <div className="fhelp">From its <b>Engine</b> input: {nodeTitle(wired)}.</div>}
    <StaticToggle on={still} disabled={busy} onChange={(v) => update({ static: v })} />
    <label className={still ? 'off' : ''}>Length of the example (seconds){still && <span className="muted small"> · not used: static</span>}
      <input type="number" min="1" max="120" step="0.5" disabled={still} value={sec} onChange={(e) => update({ durationSec: e.target.value === '' ? '' : +e.target.value })} /></label>
    <div className="muted small">Attach a <b>Prompt</b> (what the template should show) and anything else a Video node accepts. Attach one or more <b>Template</b> nodes (drag from a Template node’s top handle to this node’s attach dot) and the new template is <b>derived from them</b>, applying what your Prompt asks. {still ? <>The agents design one <b>static</b> scene: the base visual look (background, layout, typography, colours, components), no animation and no duration. Video nodes that use it bring their own motion and timing. It</> : <>The agents design and write one self-contained scene of this length, which</>} appears as a <b>Template</b> node beside this one: preview it, edit its code, then attach it to a Video node (as an example, or applied as it is).</div>
    <label className="small muted">Models (agents run in this order)</label>
    {agents.map((a) => (<div className="row" key={a.id}><span className="grow small">{a.name}</span>
      <select value={chosen(a)} disabled={busy} onChange={(e) => update({ models: { ...(node.data.models || {}), [a.id]: e.target.value } })}>{a.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <EffortSelect value={chosenEffort(a)} disabled={busy} onChange={(v) => update({ efforts: { ...(node.data.efforts || {}), [a.id]: v } })} /></div>))}
    <button className="primary wide" disabled={busy || !(still || +sec > 0)} onClick={go}>{busy ? 'Generating…' : <><Icon name="flask" /> Generate {still ? 'static ' : ''}template</>}</button>
    {err && <div className="err">{err}</div>}
    {last && <div className="muted small">Last run: <a onClick={() => openRun(last.id)}>{last.status}</a></div>}
  </>);
}
