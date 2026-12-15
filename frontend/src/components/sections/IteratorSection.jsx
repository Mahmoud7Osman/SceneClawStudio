import React, { useState } from 'react';
import Icon from '../Icon.jsx';
import { nodeTitle, parseItems, parseRules } from '../../lib/graph.js';

const SRC = { finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish', true: 'True', false: 'False', next: 'Next' };
const PORTS = { listiter: [['list', 'List', 'a Variable of type List'], ['item', 'Item', 'the Variable that receives the current item']], mapiter: [['map', 'Map', 'a Variable of type Map'], ['key', 'Key', 'the Variable that receives the current key'], ['value', 'Value', 'the Variable that receives the current value']] };
const wired = (project, node, id) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${id}` && x.sourceHandle === 'value'); return e && project.nodes.find((n) => n.id === e.source && n.type === 'variable'); };
const names = (project, node, handle, field = 'target') => project.edges.filter((e) => (field === 'target' ? e.source === node.id && e.sourceHandle === handle : e.target === node.id && e.targetHandle === handle)).map((e) => ({ e, n: project.nodes.find((x) => x.id === (field === 'target' ? e.target : e.source)) })).filter((x) => x.n);

// List Iterator / Map Iterator: goes through a list (or the rules of a map) item by item. For each item: it is put into the Variable(s), "Next" fires, and the iteration
// moves on once everything Next started has ended. Break stops it, Continue moves on at once; after the last item (or a Break) On Finish fires.
export default function IteratorSection({ project, node, runs, startRun, openRun }) {
  const d = node.data || {}; const isList = node.type === 'listiter'; const [err, setErr] = useState('');
  const ports = PORTS[node.type] || []; const src = wired(project, node, ports[0][0]);
  const count = src ? (isList ? parseItems(src.data?.value).length : parseRules(src.data?.value).filter((r) => r.key).length) : 0;
  const next = names(project, node, 'next'); const brk = names(project, node, 'trigger-break', 'source'); const cont = names(project, node, 'trigger-continue', 'source'); const start = names(project, node, 'trigger', 'source');
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'iterate'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'iterate', node: node.id }); } catch (e) { setErr(e.message); } };
  const missing = ports.filter(([id]) => !wired(project, node, id));
  return (<>
    <div className="muted small">Goes through {isList ? 'a list, item by item' : 'a map, rule by rule'}. For each one it puts the current {isList ? 'item' : 'key and value'} into {isList ? 'a Variable' : 'two Variables'}, fires <b>Next</b> (the nodes wired to it read those Variables), and moves on when <b>everything Next started has ended</b>. Nothing has to be wired back to continue. After the last one <b>On Finish</b> fires; <b>On Fail</b> fires if the {isList ? 'list' : 'map'} or a Variable is missing or not valid.</div>
    {ports.map(([id, label, what]) => { const v = wired(project, node, id); return <div key={id} className={v ? 'whx-info' : 'whx-warn'}>{label}: {v ? <b>{nodeTitle(v)}</b> : <>nothing wired: wire {what} to its <b>{id}</b> dot</>}</div>; })}
    {src && <div className="muted small">{count} {isList ? 'item' : 'rule'}{count === 1 ? '' : 's'} to go through.</div>}
    <div className={next.length ? 'whx-info' : 'whx-warn'}>{next.length ? <>Next starts: {next.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{nodeTitle(x.n)}</b>)}</> : <>Nothing is wired to <b>Next</b> yet: the iteration would only change the Variable{isList ? '' : 's'}.</>}</div>
    <div className="grp"><div className="grp-t">Break and Continue</div>
      <div className="muted small"><b>Break</b>{brk.length ? <>: {brk.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{nodeTitle(x.n)} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : ' (nothing wired)'} — stops the iteration after this item, then On Finish fires.</div>
      <div className="muted small"><b>Continue</b>{cont.length ? <>: {cont.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{nodeTitle(x.n)} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : ' (nothing wired)'} — moves on to the next item at once, without waiting for the rest of what Next started.</div>
      <div className="muted small">Wire a node inside the loop to them, e.g. a Comparison's True to Break, or a failing node's On Fail to Break (a failing node does not stop the iteration by itself).</div></div>
    <button className="primary" disabled={live || missing.length > 0} onClick={go}><Icon name="play" /> {live ? 'Iterating…' : 'Iterate now'}</button>
    {err && <div className="err">{err}</div>}
    {d.iterTotal != null && <div className="whx-info">{d.iterDone ? 'Last iteration' : 'Now'}: item <b>{d.iterIndex || 0}</b> of <b>{d.iterTotal}</b></div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last iteration failed.'}</div>}
    {last?.status === 'done' && last.broke && <div className="whx-info">Stopped by a Break after {last.iterated} of {last.total}.</div>}
    <div className={start.length ? 'whx-info' : 'whx-warn'}>{start.length ? <>Starts when: {start.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{nodeTitle(x.n)} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing starts this yet. Wire another node's <b>On Finish</b> to its <b>trigger</b>, or use the button.</>}</div>
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Iteration · {last.status}</a></div>}
  </>);
}

// Repeat: a while loop. "Evaluate condition" runs the Comparison Operator wired to it; that comparison's True output is wired back to the Condition input.
// While it is true, "Do" fires and the loop waits for everything Do started; when it is false, On Finish fires.
export function RepeatSection({ project, node, runs, startRun, openRun }) {
  const d = node.data || {}; const [err, setErr] = useState('');
  const ev = names(project, node, 'evaluate'); const dos = names(project, node, 'do'); const cond = names(project, node, 'trigger-condition', 'source'); const start = names(project, node, 'trigger', 'source');
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'repeat'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'repeat', node: node.id }); } catch (e) { setErr(e.message); } };
  const list = (xs) => xs.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{nodeTitle(x.n)}{SRC[x.e.sourceHandle] && x.e.sourceHandle !== 'next' ? ` (${SRC[x.e.sourceHandle]})` : ''}</b>);
  return (<>
    <div className="muted small">A <b>while loop</b>. When triggered it fires <b>Evaluate condition</b>: the Comparison Operator wired to it runs. Wire that comparison's <b>True</b> output back to this node's <b>Condition</b> input (loop while it holds), or its <b>False</b> output (loop while it does <b>not</b> hold). A <b>boolean Variable</b> wired to <b>Condition</b> works too: the loop goes on while it is true. While the condition holds, <b>Do</b> fires and the loop waits until everything Do started has ended, then evaluates again. When it does not, <b>On Finish</b> fires. Something inside the loop must change a Variable the comparison reads, or it never ends (it stops with a failure after 10 000 repetitions).</div>
    <div className={ev.length ? 'whx-info' : 'whx-warn'}>Evaluate condition runs: {ev.length ? list(ev) : <>nothing yet: wire it to a Comparison Operator's <b>trigger</b></>}</div>
    <div className={cond.length ? 'whx-info' : 'whx-warn'}>Condition comes from: {cond.length ? list(cond) : <>nothing yet: wire a Comparison Operator's <b>True</b> / <b>False</b> output, or a boolean Variable, to <b>condition</b></>}</div>
    <div className={dos.length ? 'whx-info' : 'whx-warn'}>Do starts: {dos.length ? list(dos) : <>nothing yet: the loop would only evaluate the condition</>}</div>
    <button className="primary" disabled={live || (!ev.length && !cond.some((x) => x.n.type === 'variable')) || !cond.length} onClick={go}><Icon name="play" /> {live ? 'Repeating…' : 'Repeat now'}</button>
    {err && <div className="err">{err}</div>}
    {d.repCount != null && <div className="whx-info">{d.repDone ? 'Last run' : 'Now'}: <b>{d.repCount}</b> repetition{d.repCount === 1 ? '' : 's'}</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    <div className={start.length ? 'whx-info' : 'whx-warn'}>{start.length ? <>Starts when: {list(start)}</> : <>Nothing starts this yet. Wire another node's <b>On Finish</b> to its <b>trigger</b>, or use the button.</>}</div>
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Repeat · {last.status}</a></div>}
  </>);
}
