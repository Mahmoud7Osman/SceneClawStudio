import React from 'react';
import Icon from '../Icon.jsx';
import { toast } from '../../lib/notify.jsx';
import { nodeTitle } from '../../lib/graph.js';

const go = (startRun, node, name) => Promise.resolve(startRun(node.id, { kind: name, node: node.id })).catch((e) => toast(`Could not start ${nodeTitle(node)}`, e.message, 'error'));
const RunBtn = ({ node, kind, startRun, runs, label, disabled }) => {
  const live = (runs || []).some((r) => r.node === node.id && r.kind === kind && r.status === 'running');
  return <button className="primary" disabled={live || disabled} onClick={() => go(startRun, node, kind)}><Icon name="play" /> {live ? 'Running…' : label}</button>;
};

// Single-Frame Puller: one frame of the video as a picture, picked by a percentage of its length.
export function FramePullerSection({ project, node, update, runs, startRun }) {
  const p = Number.isFinite(+node.data.percent) && node.data.percent !== '' ? Math.min(100, Math.max(0, +node.data.percent)) : 50;
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'input'); const src = e && project.nodes.find((n) => n.id === e.source);
  const what = !src ? null : src.type === 'finish' ? (e.sourceHandle === 'preview' ? 'the whole video, once its full preview is done' : null) : `“${nodeTitle(src)}” only, once its preview exists`;
  return (<>
    <div className="muted small">Renders <b>one frame</b> as a picture, at a percentage of the video's length: <b>0%</b> is the first frame, <b>100%</b> the last one. Rendered by Remotion in the background, so no browser tab is needed.</div>
    {project.edges.some((x) => x.target === node.id && x.targetHandle === 'in:percent') && <div className="whx-info">The <b>percent</b> input is wired: its Variable (a whole number, 0–100) is used instead of the value below.</div>}
    <label className="small muted">Position in the video</label>
    <div className="row"><input type="range" min="0" max="100" step="0.1" className="grow" value={p} onChange={(ev) => update({ percent: Number(ev.target.value) })} />
      <input type="number" min="0" max="100" step="any" style={{ width: 78 }} value={node.data.percent ?? ''} placeholder="50" onChange={(ev) => update({ percent: ev.target.value === '' ? '' : Number(ev.target.value) })} /><span className="muted small">%</span></div>
    <div className={what ? 'whx-info' : 'whx-warn'}>{what ? <>Pulls from <b>{what}</b>.</> : <>Wire the <b>Finish</b> node's <b>Preview</b> port (waits for the full preview, then pulls from the whole video), or a <b>Video</b> node's right-hand connection (that node only), to its <b>input</b>.</>}</div>
    <div className="muted small">Output: wire its <b>image</b> port to a Media node. Its content is replaced by the picture; with nothing wired, a new Media node is made.</div>
    <div className="row"><RunBtn node={node} kind="framepuller" startRun={startRun} runs={runs} label="Pull frame now" disabled={!what} /></div>
  </>);
}

export function Base64EncSection({ node, runs, startRun, project }) {
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:src');
  return (<>
    <div className="muted small">Turns a file into <b>text</b> a Variable can carry: <code>{'{"type": "media", "data": "<base64>", "name": "x.png"}'}</code>. <b>type</b> is the node type of the source (media, assets, transcript or context), <b>data</b> the base64 blob.</div>
    <div className={e ? 'whx-info' : 'whx-warn'}>{e ? <>Source wired.</> : <>Wire a <b>Media</b>, <b>Assets</b> (its first file), <b>Transcript</b> or <b>Context</b> node's <b>give</b> port to its input.</>}</div>
    <div className="muted small">Output: wire its <b>json</b> port to a Variable. Files up to 16 MB (the JSON is stored inside the Variable).</div>
    <div className="row"><RunBtn node={node} kind="base64enc" startRun={startRun} runs={runs} label="Encode now" disabled={!e} /></div>
  </>);
}

export function Base64DecSection({ node, runs, startRun, project }) {
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:json');
  return (<>
    <div className="muted small">Takes the JSON text from a <b>Variable</b> — <code>{'{"type": "media", "data": "<base64>"}'}</code> (optional <b>name</b> / <b>ext</b>) — and turns it back into a node of that <b>type</b>: <b>media</b>, <b>assets</b>, <b>transcript</b> or <b>context</b>. The file is written into the project, never over a different existing file.</div>
    <div className={e ? 'whx-info' : 'whx-warn'}>{e ? <>Variable wired.</> : <>Wire a <b>Variable</b>'s <b>give</b> port (text) to its input.</>}</div>
    <div className="muted small">Output: wire its <b>output</b> port to a node of the same type as the JSON's <b>type</b> (its content is replaced); with nothing wired, a new node is made.</div>
    <div className="row"><RunBtn node={node} kind="base64dec" startRun={startRun} runs={runs} label="Decode now" disabled={!e} /></div>
  </>);
}
