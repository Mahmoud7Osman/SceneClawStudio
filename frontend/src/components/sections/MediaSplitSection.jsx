import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import { api } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';
import { sourceMediaOf, attachmentsOf } from '../../lib/graph.js';

const rid = () => Math.random().toString(36).slice(2, 8);
// Same rules as the server (backend/src/lib/mediasplit.js): "(start-end)" in seconds, text around it is ignored.
const NUM = '(\\d+(?:\\.\\d+)?)'; const DASH = '(?:-|–|—|to)';
const IN_PAREN = new RegExp(`\\(\\s*${NUM}\\s*${DASH}\\s*${NUM}\\s*\\)`, 'i'); const ANY = new RegExp(`${NUM}\\s*${DASH}\\s*${NUM}`, 'i');
const check = (t) => { const s = String(t || '').trim(); if (!s) return 'no timing'; const m = s.match(IN_PAREN) || s.match(ANY); if (!m) return 'write it as (start-end), e.g. (0-30)'; return +m[2] > +m[1] ? '' : 'the end must be after the start'; };
const lastRun = (runs, node) => (runs || []).find((r) => r.node === node.id && r.kind === 'mediasplit');

// Media Splitter: ONE media in, N named splits "(start-end)" in seconds, N outputs (each to one Media node).
export default function MediaSplitSection({ project, node, update, runs, startRun, openRun }) {
  const [files, setFiles] = useState([]); const [err, setErr] = useState(''); const fv = useFilesVersion();
  useEffect(() => { api.files(project.id, 'videos').then(setFiles).catch(() => {}); }, [project.id, fv]);
  const splits = node.data.splits || [];
  const { media } = sourceMediaOf(project.nodes, project.edges, node.id); const filter = media?.data?.filterFrom ? project.nodes.find((n) => n.id === media.data.filterFrom) : null; // the attached Media node, and the Chroma Key that keys it (if any)
  const file = media?.data.file || node.data.file || '';
  const tnode = attachmentsOf(project.nodes, project.edges, node.id).find((a) => a.type === 'transcript' && a.data?.file); const tfile = tnode?.data.file  || '';
  const r = lastRun(runs, node); const busy = r?.status === 'running';
  const setSplit = (id, patch) => update({ splits: splits.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const inEdge = (s) => project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${s.id}` && (x.sourceHandle === 'give' || String(x.sourceHandle).startsWith('split:') || String(x.sourceHandle).startsWith('tsplit:'))); // a sub-node's give, or a splitter's transcript output
  const supplier = (s) => { const e = inEdge(s); const n = e && project.nodes.find((x) => x.id === e.source); if (!n) return null; const sp = e.sourceHandle !== 'give' && (n.data?.splits || []).find((y) => e.sourceHandle.endsWith(`:${y.id}`)); return `${n.data?.title || n.type}${sp ? ` → ${sp.name || sp.suffix || 'split'}` : ''}`; };
  const feeder = (s) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${s.id}` && String(x.sourceHandle).startsWith('out:')); const n = e && project.nodes.find((x) => x.id === e.source); return n ? (n.data?.title || n.data?.name || n.type) : null; }; // an MCP Tool parameter / Incoming Webhook field
  const target = (s) => { const e = project.edges.find((x) => x.source === node.id && x.sourceHandle === `split:${s.id}`); const n = e && project.nodes.find((x) => x.id === e.target); return n ? (n.data?.file || 'Media node') : null; };
  const ttgt = (s) => { const e = project.edges.find((x) => x.source === node.id && x.sourceHandle === `tsplit:${s.id}`); const n = e && project.nodes.find((x) => x.id === e.target); return n ? (n.data?.file || 'Transcript node') : null; };
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'mediasplit', node: node.id }); } catch (e) { setErr(e.message); } };
  const bad = splits.some((s) => !supplier(s) && check(s.range));
  const kindOf = (s) => { const e = inEdge(s); return e && (e.sourceHandle === 'give' ? project.nodes.find((x) => x.id === e.source)?.type : 'transcript'); };
  return (<>
    <div className="muted small">Input: ONE Media node attached to this node (hover the dot at its bottom), or pick a file here. Each <b>split</b> is a timing in seconds, written <code>(start-end)</code>, e.g. <code>(0-30)</code> then <code>(30-65)</code>. A split is only an <b>IN/OUT marker on the same media file</b>: nothing is cut or copied. Every split has its own <b>output</b>: wire it to a Media node and that node gets the same file with this IN/OUT (an unwired output gets a new Media node); a Video node fed by it takes the IN/OUT as its timeline window. Instead of typing a timing you can wire a <b>Transcript node</b> to a split's left dot (its IN/OUT, or the span of its text, becomes the split).</div>
    <label className="small muted">Media file</label>
    {media ? <div className="muted small"><Icon name="media" /> {media.data.file} ({filter ? 'keyed by a Chroma Key' : 'from the attached Media node'})</div>
      : <select value={node.data.file || ''} onChange={(e) => update({ file: e.target.value })}><option value="">— none —</option>{files.map((f) => <option key={f.name}>{f.name}</option>)}</select>}
    {tfile && <div className="muted small"><Icon name="transcript" /> Transcript <b>{tfile}</b> (from the attached Transcript node): every split also marks the same IN/OUT on it (same file, no copy). Each split gets a <b>Transcript Output</b> dot: wire it to ONE Transcript node (an unwired one gets a new Transcript node).</div>}
    {filter && <div className="whx-info">The Media node is keyed by a <b>Chroma Key</b>: every output carries it, so a Video node fed by an output is keyed with it (tune the Chroma Key once and all outputs follow).</div>}
    <label className="small muted">Splits</label>
    {splits.map((s, i) => { const sup = supplier(s); const tgt = target(s); const problem = !sup && check(s.range); return (<div className="whx-fld" key={s.id}>
      <div className="whx-fld-h">
        <input className="grow" value={s.name} placeholder={`split ${i + 1}`} spellCheck={false} title="Name: used in the clip's file name" onChange={(e) => setSplit(s.id, { name: e.target.value })} />
        <input style={{ width: 110 }} value={s.range} placeholder="(0-30)" spellCheck={false} disabled={!!sup} title={sup ? `The range comes from ${sup}` : 'Timing in seconds: (start-end)'} onChange={(e) => setSplit(s.id, { range: e.target.value })} />
        <button className="ghost mini" title="Remove this split" onClick={() => update({ splits: splits.filter((x) => x.id !== s.id) })}><Icon name="trash" /></button>
      </div>
      {sup ? <div className="whx-info">{kindOf(s) === 'transcript' ? <>Range taken from the transcript <b>{sup}</b> (its IN/OUT, else the span of its text), read when the split runs.</> : <>Timing supplied by <b>{sup}</b> (its text is read when the split runs).</>}</div> : feeder(s) ? <div className="whx-info">Timing set by <b>{feeder(s)}</b>: every call replaces the value above.</div> : problem ? <div className="whx-warn">{problem}</div> : null}
      <div className="muted small">{tgt ? <>Output → Media node <b>{tgt}</b></> : 'Output not wired yet: a new Media node is added when it runs.'}{tfile && (ttgt(s) ? <> · Transcript → <b>{ttgt(s)}</b></> : ' · Transcript output not wired: a new Transcript node is added.')}</div>
    </div>); })}
    <button className="whx-add" onClick={() => update({ splits: [...splits, { id: rid(), name: `split ${splits.length + 1}`, range: '' }] })}>+ Add split</button>
    <button className="primary wide" disabled={!file || !splits.length || bad || busy} title={!file ? 'Choose or attach a media file first' : bad ? 'Fix the timings first' : ''} onClick={go}>{busy ? 'Splitting…' : <><Icon name="scissors" /> Split</>}</button>
    {err && <div className="err">{err}</div>}
    {r && <div className="muted small">Last run: <a onClick={() => openRun(r.id)}>{r.status}</a>{r.status === 'failed' && r.error ? ` · ${r.error.slice(0, 120)}` : ''}</div>}
  </>);
}
