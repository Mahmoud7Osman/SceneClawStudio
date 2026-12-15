import React, { useState } from 'react';
import Icon from '../Icon.jsx';
import { nodeTitle, parseItems, OPT_PREFIX } from '../../lib/graph.js';

const SRC = { finish: 'On Finish', fail: 'On Fail', intact: 'On Intact', receive: 'Webhook · On Finish', true: 'True', false: 'False', next: 'Next', do: 'Do' };
const wired = (project, node, id) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${id}` && x.sourceHandle === 'value'); return e && project.nodes.find((n) => n.id === e.source && n.type === 'variable'); };

// String Splitter: Python's text.split(separator) — the separator is literal, case-sensitive, and disappears; nothing is trimmed and empty pieces stay.
export default function StringSplitSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {}; const [err, setErr] = useState('');
  const text = wired(project, node, 'text'); const sepVar = wired(project, node, 'sep'); const sep = sepVar ? String(sepVar.data?.value ?? '') : String(d.separator ?? '');
  const out = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'output').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const intactTo = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'intact').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'strsplit'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'strsplit', node: node.id }); } catch (e) { setErr(e.message); } };
  const items = d.result ? parseItems(d.result) : [];
  const rw = project.edges.find((x) => x.target === node.id && x.targetHandle === `${OPT_PREFIX}removeEmpty`); const rwVar = rw && project.nodes.find((n) => n.id === rw.source); const strip = d.removeEmpty !== false && d.removeEmpty !== 'false';
  return (<>
    <div className="muted small">Splits a text into a <b>List</b>, exactly like Python's <code>text.split("…")</code>: wherever the <b>separator</b> appears the text is cut and the separator <b>disappears</b>. <code>"a.b.c"</code> split on <code>"."</code> gives <code>a</code>, <code>b</code>, <code>c</code>.</div>
    <div className={text ? 'whx-info' : 'whx-warn'}>text: {text ? <b>{nodeTitle(text)}</b> : <>nothing wired: wire a text Variable's give dot to <b>text</b></>}</div>
    <div className="grp"><div className="grp-t">Split on</div>
      <input value={sepVar ? sep : (d.separator ?? '')} disabled={!!sepVar} placeholder="the separator, e.g.  .   or   ,   or a space" onChange={(e) => update({ separator: e.target.value })} />
      <div className="muted small">{sepVar ? <>From the Variable <b>{nodeTitle(sepVar)}</b> (wired to its <b>split on</b> dot). </> : <>Or wire a text Variable to the <b>split on</b> dot. </>}Used exactly as written, spaces and line breaks included{sep !== '' ? <>: <code>{JSON.stringify(sep)}</code></> : null}.</div>
      <label className="check" title={rwVar ? 'Set by the Variable wired to its Remove empty values input' : 'Drops the pieces that are empty text from the list'}><input type="checkbox" disabled={!!rwVar} checked={strip} onChange={(e) => update({ removeEmpty: e.target.checked })} /> Remove empty values{rwVar ? ` (from ${nodeTitle(rwVar)})` : ''}</label>
      <div className="muted small">{strip ? <>On: pieces that are empty text are dropped (<code>"a..b"</code> on <code>"."</code> gives <code>a</code>, <code>b</code>). A piece of spaces is not empty and stays.</> : <>Off: exactly like Python, empty pieces stay (<code>"a..b"</code> on <code>"."</code> gives <code>a</code>, an empty one, <code>b</code>).</>} Either way it is case-sensitive, nothing is trimmed, and an empty separator is refused.</div></div>
    <button className="primary" disabled={live || !text} onClick={go}><Icon name="play" /> {live ? 'Splitting…' : 'Split now'}</button>
    {err && <div className="err">{err}</div>}
    {d.result != null && d.result !== '' && <div className="field"><label>Last result: {items.length} item{items.length === 1 ? '' : 's'}</label>
      <div className="chips">{items.slice(0, 30).map((x, i) => <span className="chip" key={i} title={JSON.stringify(x)}>{x === '' ? '(empty)' : x.length > 28 ? `${x.slice(0, 28)}…` : x}</span>)}{items.length > 30 && <span className="muted small">+ {items.length - 30} more</span>}</div></div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    <div className={out.length ? 'whx-info' : 'whx-warn'}>{out.length ? <>The list goes into: {out.map((n, i) => <b key={n.id}>{i ? ', ' : ''}{nodeTitle(n)}</b>)}</> : <>Output is not wired: the first result makes a new List Variable beside this node (wire it to a List Iterator's list).</>}</div>
    <div className="muted small"><b>On Intact</b> fires when the separator was <b>not found</b> in the text, so nothing was split (On Finish stays silent then, and no list is delivered: use the text Variable's give port){intactTo.length ? <>. It starts: {intactTo.map((n, i) => <b key={n.id}>{i ? ', ' : ''}{nodeTitle(n)}</b>)}</> : <>. Nothing is wired to it yet.</>}</div>
    {d.intact && <div className="whx-info">Last run: the separator was not found, the text is intact.</div>}
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>{incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another node's <b>On Finish</b> to its <b>trigger</b>, or use the button.</>}</div>
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Split · {last.status}</a></div>}
  </>);
}
