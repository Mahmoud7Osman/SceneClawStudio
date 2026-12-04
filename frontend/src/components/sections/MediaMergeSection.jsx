import React from 'react';
import Icon from '../Icon.jsx';
import { nodeTitle } from '../../lib/graph.js';

const SRC = { finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish', true: 'True', false: 'False' };
const rid = () => Math.random().toString(36).slice(2, 6);

// Media Merger: several Media nodes in, ONE merged media out, with a fixed gap between neighbours (never before the first or after the last).
export default function MediaMergeSection({ project, node, update, runs, startRun }) {
  const d = node.data; const inputs = (d.inputs || []).filter((i) => i?.id);
  const src = inputs.map((i) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${i.id}` && x.sourceHandle === 'give'); return e && project.nodes.find((n) => n.id === e.source); });
  const ready = src.filter((n) => n?.data?.file); const gap = Number(d.gap); const g = Number.isFinite(gap) && gap > 0 ? gap : 0;
  const out = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'output').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  const live = (runs || []).some((r) => r.node === node.id && r.kind === 'mediamerge' && r.status === 'running');
  const last = (runs || []).find((r) => r.node === node.id && r.kind === 'mediamerge');
  const remove = (id) => update({ inputs: inputs.filter((i) => i.id !== id) });
  return (<>
    <div className="muted small">Joins the Media nodes wired to its inputs, in order, into <b>one new media</b>. The gap is placed <b>between</b> neighbours only: not before the first, not after the last. Wire its <b>output</b> to a Media node's input, or leave it open and a new Media node appears beside it.</div>
    <label className="small muted">Gap between each media (seconds)</label>
    <input type="number" min="0" step="0.1" value={d.gap ?? ''} placeholder="0" onChange={(e) => update({ gap: e.target.value })} />
    <label className="small muted">Inputs ({inputs.length})</label>
    {inputs.map((i, k) => { const n = src[k]; return (<div className="whx-fld" key={i.id}><div className="whx-fld-h">
      <span className="grow">media {k + 1}: {n ? <b>{n.data?.label || n.data?.file || nodeTitle(n)}{!n.data?.file && <span className="muted small"> · no file yet</span>}{Number.isFinite(n.data?.in) && Number.isFinite(n.data?.out) && <span className="muted small"> · {n.data.in}s–{n.data.out}s</span>}</b> : <span className="muted">nothing wired</span>}</span>
      <button className="ghost mini" title="Remove this input" disabled={inputs.length <= 2} onClick={() => remove(i.id)}><Icon name="trash" /></button></div></div>); })}
    <button className="add" onClick={() => update({ inputs: [...inputs, { id: rid() }] })}><Icon name="plus" /> Add input</button>
    {ready.length >= 2 && <div className="whx-info">{ready.length} media{g > 0 ? ` with ${g}s of silence between each (${ready.length - 1} gap${ready.length === 2 ? '' : 's'})` : ' back to back'}. Audio-only → an .m4a; with video → an .mp4 (the first video's size, audio-only parts show black).</div>}
    <div className={out.length ? 'whx-info' : 'whx-warn'}>{out.length ? <>The merged media goes into: {out.map((n, i) => <b key={n.id}>{i ? ', ' : ''}{n.data?.title || n.data?.label || n.type}</b>)}</> : <>Output is not wired: a new Media node is added beside this one.</>}</div>
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>{incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another node's <b>On Finish</b> to its <b>trigger</b>, or use Merge now.</>}</div>
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last merge failed.'}</div>}
    <button className="primary" disabled={live || ready.length < 2} onClick={() => startRun(node.id, { kind: 'mediamerge', node: node.id })}><Icon name="play" /> {live ? 'Merging…' : 'Merge now'}</button>
  </>);
}
