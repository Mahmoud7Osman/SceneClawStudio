import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import EffortSelect from '../EffortSelect.jsx';
import { api } from '../../lib/api.js';
import { isTransition, isVideo, nodeTitle } from '../../lib/graph.js';

// The Script Writer tool node: Claude writes a narration script from the Prompt / Context / Transcript / Skill nodes attached below it
// (plus, optionally, the node it narrates and extra context nodes). The script is delivered into the Variable wired to its "script" output
// (a new one when nothing is wired); wire that Variable's give port to a VoiceBox node's Script input, and On Finish to its Trigger.
export default function ScriptWriterSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {};
  const targets = project.nodes.filter((n) => n.type === 'start' || ((isVideo(n) || isTransition(n)) && !n.data?.clipId));
  const [info, setInfo] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { api.toolbox().then((l) => setInfo(l.find((t) => t.id === 'scriptwriter'))).catch(() => {}); }, []);
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'narration');
  const writing = mine.some((r) => r.status === 'running'); const last = mine[0];
  const models = info?.models || [{ id: 'haiku', label: 'Haiku (fast)' }];
  const model = models.some((x) => x.id === d.model) ? d.model : info?.defaultModel || models[0].id;
  const target = targets.some((n) => n.id === d.target) ? d.target : '';
  const ctx = (d.ctxNodes || []).filter((id) => id !== target);
  const toggleCtx = (id) => update({ ctxNodes: ctx.includes(id) ? ctx.filter((x) => x !== id) : [...ctx, id] });
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'narration', node: node.id, target, model, effort: d.effort || undefined, extraNodes: ctx }); } catch (e) { setErr(e.message); } };
  const outs = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'output').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const script = d.script || ''; const words = script.trim() ? script.trim().split(/\s+/).length : 0;

  return (<>
    <div className="muted small">Inputs: the Prompt, Context, Transcript and Skill nodes attached below this node (hover the dot at its bottom), plus the node you pick here. Runs from its Trigger, or with the button.</div>
    <div className="field"><label>Narrate for this node</label>
      <select value={target} onChange={(e) => update({ target: e.target.value })}>
        <option value="">— none (only the attached Prompt / Context) —</option>
        {targets.map((n) => <option key={n.id} value={n.id}>{n.type === 'start' ? 'Start (shared by every node)' : nodeTitle(n)}</option>)}</select>
      <span className="fhelp">Uses that node’s own Prompt and Context, and fits its length.</span></div>
    {targets.length > 1 && <details className="ctx-nodes"><summary>Extra context from other nodes{ctx.length ? ` · ${ctx.length} selected` : ''}</summary>
      {targets.filter((n) => n.id !== target).map((n) => (<label key={n.id} className="check"><input type="checkbox" checked={ctx.includes(n.id)} onChange={() => toggleCtx(n.id)} /> {n.type === 'start' ? 'Start (shared by every node)' : nodeTitle(n)}</label>))}</details>}
    <div className="row">
      <select value={model} onChange={(e) => update({ model: e.target.value })} title="Model that writes the script (Claude)">{models.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      <EffortSelect value={d.effort} onChange={(v) => update({ effort: v })} />
      <button className="primary grow" disabled={writing} onClick={go}>{writing ? 'Writing…' : <><Icon name="pen" /> {script.trim() ? 'Rewrite script' : 'Write script'}</>}</button>
    </div>
    <div className="field"><label><span>Last script</span>{words ? <em className="count">{words} words</em> : null}</label>
      <textarea rows={8} value={script} readOnly placeholder="Not written yet." /></div>
    <div className="muted small">{outs.length
      ? <>Delivered to: {outs.map((n) => n.data?.title || n.id).join(', ')}. Wire its give port to a VoiceBox node’s <b>Script</b> input, and this node’s On Finish to the VoiceBox Trigger.</>
      : <>Nothing is wired to the <b>script</b> output yet: the first script makes a Variable node for it.</>}</div>
    {err && <div className="err">{err}</div>}
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Script · {last.status}</a></div>}
  </>);
}
