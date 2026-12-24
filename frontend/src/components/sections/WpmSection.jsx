import React, { useState } from 'react';
import Icon from '../Icon.jsx';
import { Triggers } from './FishSections.jsx';

// WPM Calculator: a speech (Media) + its Transcript -> words a minute, into a number Variable.
export default function WpmSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {}; const [err, setErr] = useState('');
  const source = (port) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${port}` && x.sourceHandle === 'give'); return e && project.nodes.find((n) => n.id === e.source); };
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'wpm'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const ready = !!source('media')?.data?.file && !!source('transcript')?.data?.file;
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'wpm', node: node.id }); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="field"><label>Name</label>
      <input value={d.title ?? ''} maxLength={60} placeholder="WPM Calculator" onChange={(e) => update({ title: e.target.value })} onBlur={(e) => { if (!e.target.value.trim()) update({ title: 'WPM Calculator' }); }} title="Shown on the node in the canvas" /></div>
    <div className="muted small">Measures how fast a voice speaks: the words of the transcript divided by the length of the media (between its IN/OUT markers, if any). The number goes into a Variable.</div>
    {[['media', 'Media', 'Media'], ['transcript', 'Transcript', 'Transcript']].map(([port, label, kind]) => { const n = source(port); const has = !!n?.data?.file;
      return <div key={port} className={has ? 'whx-info' : 'whx-warn'}>{label}: {has ? <b>{n.data.file}</b> : n ? 'the wired node has no file yet' : `wire a ${kind} node’s “give” port to “${port}”`}</div>; })}
    <button className="primary" disabled={live || !ready} onClick={go}>{live ? 'Measuring…' : <><Icon name="chart" /> Calculate</>}</button>
    {err && <div className="err">{err}</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    {d.result ? <div className="whx-info"><b>{d.result}</b> words a minute ({d.words} words in {d.seconds}s).</div> : null}
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>WPM · {last.status}</a></div>}
    <Triggers project={project} node={node} />
  </>);
}
