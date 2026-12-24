import React, { useState } from 'react';
import Icon from '../Icon.jsx';
import { Triggers } from './FishSections.jsx';
import { OPT_PREFIX } from '../../lib/graph.js';

// Action Sync: a screen recording + its action list + a speech -> one video where each action happens when its words are said.
//   left   recording (Media) · speech (Media) · transcript (word-level, optional) · Actions (the Virtual Desktop Agent's, as a text Variable)
//   right  media: the synced video, into a Media node · transcript: its word-level SRT, into a Transcript node
const PORTS = [['recording', 'Recording', 'media'], ['speech', 'Speech', 'media'], ['transcript', 'Transcript', 'transcript']];

export default function ActionSyncSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {}; const [err, setErr] = useState('');
  const source = (port) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${port}` && x.sourceHandle === 'give'); return e && project.nodes.find((n) => n.id === e.source); };
  const wired = (key) => project.edges.some((e) => e.target === node.id && e.targetHandle === `${OPT_PREFIX}${key}`);
  const lines = String(d.actions || '').split('\n').filter((l) => l.trim()); const said = lines.filter((l) => /\|\s*(say:)?\s*["“]/.test(l)).length;
  const ready = !!source('recording')?.data?.file && !!source('speech')?.data?.file && said > 0;
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'actionsync'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'actionsync', node: node.id }); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="field"><label>Name</label>
      <input value={d.title ?? ''} maxLength={60} placeholder="Action Sync" onChange={(e) => update({ title: e.target.value })} onBlur={(e) => { if (!e.target.value.trim()) update({ title: 'Action Sync' }); }} title="Shown on the node in the canvas" /></div>
    <div className="muted small">Puts each action of a screen recording where the speech says its words: the speech is <b>never cut or paused</b>. Only the recording is edited to fit it: the picture <b>freezes</b> while the voice catches up, and is <b>cut</b> (waiting time first) when the voice is ahead. Any speech works: Fish Audio, VoiceBox, a recording of yourself.</div>
    {PORTS.map(([port, label, type]) => { const n = source(port); const has = !!n?.data?.file; const optional = port === 'transcript';
      return <div key={port} className={has || optional ? 'whx-info' : 'whx-warn'}>{label}: {has ? <b>{n.data.file}</b> : n ? 'the wired node has no file yet' : optional ? 'not wired (the speech’s own word file is used, or it is transcribed)' : `wire a ${type === 'media' ? 'Media' : 'Transcript'} node’s “give” port to “${port}”`}</div>; })}
    <div className="field"><label><span>Actions{wired('actions') ? ' (from the wired Variable)' : ''}</span></label>
      <textarea rows={8} value={d.actions || ''} readOnly={wired('actions')} placeholder={'Wire the Variable the Virtual Desktop Agent outputs on “actions”, or type lines like:\n00:06.90-00:07.40  click the button | say: "click the button"'} onChange={(e) => update({ actions: e.target.value })} />
      <span className="fhelp">{lines.length ? `${said} of ${lines.length} actions say which words they go with.${said ? '' : ' Record with the speech’s Transcript wired to the Virtual Desktop Agent’s “transcript” input.'}` : 'One line per action: time in the recording, what it is, and the words of the speech it goes with.'}</span></div>
    <div className="field"><label>Name of the video</label>
      <input value={d.mediaName || ''} maxLength={120} readOnly={wired('mediaName')} placeholder="Empty = <recording>-synced" onChange={(e) => update({ mediaName: e.target.value })} title="Saved in Files → Media. An existing file is never overwritten: a number is added" /></div>
    <button className="primary" disabled={live || !ready} onClick={go}>{live ? 'Syncing…' : <><Icon name="play" /> Sync</>}</button>
    {err && <div className="err">{err}</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Action Sync · {last.status}</a></div>}
    <Triggers project={project} node={node} />
  </>);
}
