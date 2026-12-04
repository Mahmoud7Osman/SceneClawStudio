import React from 'react';
import Icon from '../Icon.jsx';
import { runsApi } from '../../lib/api.js';
import { toast } from '../../lib/notify.jsx';

const SRC = { finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish' };

// Delay: waits in the background, then fires On Finish. Cancelling its run stops a loop.
export default function DelaySection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data; const unit = ['s', 'm', 'h'].includes(d.unit) ? d.unit : 's';
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  const live = (runs || []).filter((r) => r.node === node.id && r.kind === 'delay' && r.status === 'running');
  const secs = (+d.amount || 0) * { s: 1, m: 60, h: 3600 }[unit];
  const loop = project.edges.some((e) => e.source === node.id && e.sourceHandle === 'finish');
  return (<>
    <div className="muted small">Waits, then fires <b>On Finish</b>. It runs in the background: it never holds up other nodes, a preview generation or a render.</div>
    <label className="small muted">Wait for</label>
    <div className="row"><input type="number" min="1" step="any" className="grow" value={d.amount ?? ''} onChange={(e) => update({ amount: e.target.value === '' ? '' : Number(e.target.value) })} />
      <select value={unit} onChange={(e) => update({ unit: e.target.value })}><option value="s">seconds</option><option value="m">minutes</option><option value="h">hours</option></select></div>
    {secs > 0 && secs < 1 && <div className="whx-warn">The shortest delay is 1 second.</div>}
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>
      {incoming.length ? <>Starts when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another tool's <b>On Finish</b> / <b>On Fail</b> to its <b>trigger</b>, or use Start now.</>}
    </div>
    {loop && <div className="whx-info"><Icon name="refresh" /> Its On Finish is wired onward. If that leads back to the node that triggers this Delay, it repeats for as long as the Delay keeps running. To stop the loop, press <b>Stop</b> while it is waiting.</div>}
    <div className="row">
      <button className="primary grow" disabled={!secs || live.length > 0} onClick={() => Promise.resolve(startRun(node.id, { kind: 'delay', node: node.id })).catch((e) => toast('Could not start the Delay', e.message, 'error'))}><Icon name="play" /> Start now</button>
      <button className="danger" disabled={!live.length} onClick={() => live.forEach((r) => runsApi.cancel?.(project.id, r.id)?.catch?.((e) => toast('Could not stop', e.message, 'error')))}><Icon name="x" /> Stop</button></div>
    {live[0] && <div className="muted small">Waiting… {live[0].progressLabel || ''} {openRun && <button className="mini" onClick={() => openRun(live[0].id)}>Open</button>}</div>}
  </>);
}
