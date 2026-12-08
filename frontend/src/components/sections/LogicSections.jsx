import React from 'react';
import Icon from '../Icon.jsx';
import VarControl from '../VarControl.jsx';
import { VAR_TYPES, VAR_LABEL, varKind, cmpType, lockOf, convertValue, nodeTitle } from '../../lib/graph.js';

const SRC = { finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish', true: 'True', false: 'False' };
const rid = () => Math.random().toString(36).slice(2, 6);
// Same rules as the server (backend/src/lib/executors/compare.js)
const OPS = { number: ['==', '!=', '<', '<=', '>', '>='], text: ['==', '!=', 'contains', 'starts with', 'ends with', '<', '>'], boolean: ['==', '!=', 'and', 'or'] };
const OP_HELP = { '==': 'all equal', '!=': 'all different', '<': 'each is less than the next', '<=': 'each is at most the next', '>': 'each is greater than the next', '>=': 'each is at least the next', contains: 'each contains the next', 'starts with': 'each starts with the next', 'ends with': 'each ends with the next', and: 'all are true', or: 'any is true' };
const varType = cmpType; // a choice or a file name compares as text

// Startup Trigger: nothing to set; says what it will start.
export function StartupSection({ project, node }) {
  const out = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'finish').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const many = project.nodes.filter((n) => n.type === 'startup').length > 1;
  return (<>
    <div className="muted small">Fires its <b>On Finish</b> each time this project is opened. While the chain it started is still running (a loop, for example), opening the project again does nothing: only one startup chain runs at a time.</div>
    {many && <div className="whx-warn">This project has several Startup Triggers. They all fire together when it is opened.</div>}
    <div className={out.length ? 'whx-info' : 'whx-warn'}>{out.length ? <>Starts: {out.map((n, i) => <b key={n.id}>{i ? ', ' : ''}{n.data?.title || n.type}</b>)}</> : <>Nothing is wired to On Finish yet.</>}</div>
  </>);
}

// Variable: one typed value (text, number, true/false, choice or file). Wired to a node's input, it takes that input's type and locks to it.
export function VariableSection({ project, node, update }) {
  const d = node.data; const type = varKind(node); const lock = lockOf(project.nodes, project.edges, node);
  const users = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'value').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const feed = project.edges.find((e) => e.target === node.id && e.targetHandle === 'input'); const feeder = feed && project.nodes.find((n) => n.id === feed.source);
  const setType = (t) => update({ type: t, value: convertValue(d.value, t) });
  const data = { ...d, _pid: project.id, _id: node.id, _lock: lock };
  return (<>
    <div className="muted small">A value other nodes read. Wire its <b>give</b> dot to a node's input (or a Comparison Operator), and its <b>input</b> dot to ONE Incoming Webhook field or MCP Tool parameter to set it from outside.</div>
    <label className="small muted">Type</label>
    <div className="seg">{VAR_TYPES.map((k) => <button key={k} className={type === k ? 'on' : ''} disabled={!!lock && lock.type !== k} onClick={() => setType(k)}>{VAR_LABEL[k]}</button>)}</div>
    {lock && <div className="whx-info">Locked to <b>{VAR_LABEL[lock.type]}</b> by its input <b>{lock.label}</b>. Remove that wire to change the type.</div>}
    {type === 'choice' && !lock && <><label className="small muted">Choices (one per line)</label>
      <textarea rows={4} value={(d.choices || []).join('\n')} placeholder={'low\nmedium\nhigh'} onChange={(e) => update({ choices: e.target.value.split('\n') })} onBlur={() => update({ choices: (d.choices || []).map((x) => x.trim()).filter(Boolean) })} /></>}
    <label className="small muted">{type === 'choice' ? 'Chosen value' : 'Value'}</label>
    <VarControl data={data} set={update} big />
    {feeder && <div className="whx-info">Set from outside by <b>{nodeTitle(feeder)}</b>: each request or call that sends it replaces this value.{type === 'choice' && !lock ? ' Only the choices above are accepted.' : ''}</div>}
    {users.length > 0 && <div className="whx-info">Used by: {users.map((n, i) => <b key={n.id}>{i ? ', ' : ''}{n.data?.title || n.type}</b>)}. The value is written into each one that is wired (an empty value leaves it as it is).</div>}
  </>);
}

// Comparison Operator: any number of inputs, all Variables of one type -> True / False.
export function CompareSection({ project, node, update, runs, startRun }) {
  const d = node.data; const inputs = d.inputs || [];
  const vars = inputs.map((i) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${i.id}` && x.sourceHandle === 'value'); return e && project.nodes.find((n) => n.id === e.source); });
  const wired = vars.filter(Boolean); const types = [...new Set(wired.map(varType))];
  const type = types.length === 1 ? types[0] : null; const ops = OPS[type || 'number'] ? (type ? OPS[type] : [...new Set(Object.values(OPS).flat())]) : [];
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  const op = d.op || '=='; const badOp = type && !OPS[type].includes(op);
  const live = (runs || []).some((r) => r.node === node.id && r.kind === 'compare' && r.status === 'running');
  const remove = (id) => update({ inputs: inputs.filter((i) => i.id !== id) });
  return (<>
    <div className="muted small">When triggered, it compares the Variables wired to its inputs and fires <b>True</b> or <b>False</b>. All inputs must be the same type.</div>
    <label className="small muted">Inputs</label>
    {inputs.map((i, k) => { const v = vars[k]; return (<div className="whx-fld" key={i.id}><div className="whx-fld-h">
      <span className="grow">input {k + 1}: {v ? <b>{v.data?.title || 'Variable'} <span className="muted small">· {varType(v)}</span></b> : <span className="muted">nothing wired</span>}</span>
      <button className="ghost mini" title="Remove this input" disabled={inputs.length <= 2} onClick={() => remove(i.id)}><Icon name="trash" /></button></div></div>); })}
    <button className="add" onClick={() => update({ inputs: [...inputs, { id: rid() }] })}><Icon name="plus" /> Add input</button>
    {types.length > 1 && <div className="whx-bad">The wired Variables are different types ({types.join(', ')}). They must all be the same type.</div>}
    <label className="small muted">Operator{type ? ` (${type})` : ''}</label>
    <select value={op} onChange={(e) => update({ op: e.target.value })}>{ops.map((o) => <option key={o} value={o}>{o}{OP_HELP[o] ? ` — ${OP_HELP[o]}` : ''}</option>)}</select>
    {badOp && <div className="whx-bad">“{op}” does not work on {type} values: pick another operator.</div>}
    {type === 'text' && <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 10, cursor: 'pointer' }}><input type="checkbox" checked={!!d.ignoreCase} onChange={(e) => update({ ignoreCase: e.target.checked })} />Ignore upper / lower case</label>}
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>{incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another node's <b>On Finish</b> to its <b>trigger</b>, or use Run now.</>}</div>
    <button className="primary" disabled={live || wired.length < 2} onClick={() => startRun(node.id, { kind: 'compare', node: node.id })}><Icon name="play" /> Run now</button>
  </>);
}

// Arithmetic Operator: any number of inputs (Variables holding whole numbers), one operator applied left to right in input order.
// The result goes into the Variable wired to its "result" port (a new one when nothing is wired), then On Finish fires.
const ARITH = [['+', 'add'], ['-', 'subtract'], ['*', 'multiply'], ['/', 'divide (exact result, e.g. 7 / 2 = 3.5)']];
const isInt = (v) => /^[+-]?\d+$/.test(String(v ?? '').trim());
export function ArithmeticSection({ project, node, update, runs, startRun }) {
  const d = node.data; const inputs = d.inputs || []; const op = d.op || '+';
  const vars = inputs.map((i) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${i.id}` && x.sourceHandle === 'value'); return e && project.nodes.find((n) => n.id === e.source); });
  const wired = vars.filter(Boolean); const bad = wired.filter((v) => !isInt(v.data?.value));
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  const outs = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'output').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const live = (runs || []).some((r) => r.node === node.id && r.kind === 'arithmetic' && r.status === 'running');
  const last = (runs || []).find((r) => r.node === node.id && r.kind === 'arithmetic' && r.status === 'failed' && !live);
  const remove = (id) => update({ inputs: inputs.filter((i) => i.id !== id) });
  const preview = wired.length === inputs.length && !bad.length ? vars.map((v) => String(v.data.value).trim()).join(` ${op} `) : null;
  return (<>
    <div className="muted small">When triggered, it applies the operator to the Variables wired to its inputs, <b>in input order</b> (input 1 {op} input 2 {op} input 3 …), puts the result into the Variable on its <b>result</b> port and fires <b>On Finish</b>. Inputs take <b>whole numbers only</b>; a bad input or a division by zero fires <b>On Fail</b>.</div>
    <label className="small muted">Inputs</label>
    {inputs.map((i, k) => { const v = vars[k]; return (<div className="whx-fld" key={i.id}><div className="whx-fld-h">
      <span className="grow">input {k + 1}: {v ? <b>{v.data?.title || 'Variable'} <span className="muted small">= {String(v.data?.value ?? '') || 'empty'}</span></b> : <span className="muted">nothing wired</span>}</span>
      <button className="ghost mini" title="Remove this input" disabled={inputs.length <= 2} onClick={() => remove(i.id)}><Icon name="trash" /></button></div></div>); })}
    <button className="add" onClick={() => update({ inputs: [...inputs, { id: rid() }] })}><Icon name="plus" /> Add input</button>
    {bad.length > 0 && <div className="whx-bad">Not a whole number: {bad.map((v, i) => <b key={v.id}>{i ? ', ' : ''}{v.data?.title || 'Variable'} (“{String(v.data?.value ?? '')}”)</b>)}.</div>}
    <label className="small muted">Operator</label>
    <select value={op} onChange={(e) => update({ op: e.target.value })}>{ARITH.map(([o, h]) => <option key={o} value={o}>{o} — {h}</option>)}</select>
    {preview && <div className="whx-info">Now: {preview}</div>}
    {d.result != null && <div className="whx-info">Last result: <b>{String(d.result)}</b>{outs.length ? <> → {outs.map((n) => n.data?.title || 'Variable').join(', ')}</> : null}</div>}
    {!outs.length && <div className="muted small">Nothing is wired to the <b>result</b> port yet: the first run makes a Variable for it.</div>}
    {last && <div className="whx-bad">Last run failed: {last.error}</div>}
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>{incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another node's <b>On Finish</b> to its <b>trigger</b>, or use Run now.</>}</div>
    <button className="primary" disabled={live || wired.length < 2} onClick={() => startRun(node.id, { kind: 'arithmetic', node: node.id })}><Icon name="play" /> Run now</button>
  </>);
}

// Random Number: a whole number between min and max (both included). A Variable wired to an input wins over the number typed here.
export function RandomNumberSection({ project, node, update, runs, startRun }) {
  const d = node.data; const live = (runs || []).some((r) => r.node === node.id && r.kind === 'randomnumber' && r.status === 'running');
  const last = (runs || []).find((r) => r.node === node.id && r.kind === 'randomnumber' && r.status === 'failed' && !live);
  const wiredVar = (id) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${id}` && x.sourceHandle === 'value'); return e && project.nodes.find((n) => n.id === e.source); };
  const outs = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'output').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  const field = (id, label) => { const v = wiredVar(id); return (<div key={id}><label className="small muted">{label}</label>
    {v ? <div className="whx-info">From <b>{v.data?.title || 'Variable'}</b> = {String(v.data?.value ?? '') || 'empty'}</div>
      : <input type="number" step="1" value={d[id] ?? ''} placeholder={id === 'min' ? '0' : '100'} onChange={(e) => update({ [id]: e.target.value === '' ? '' : Math.round(Number(e.target.value)) })} />}</div>); };
  return (<>
    <div className="muted small">When triggered, it picks a <b>random whole number from min to max</b> (both included), puts it into the Variable on its <b>number</b> port and fires <b>On Finish</b>. Wire a whole-number Variable to <b>min</b> or <b>max</b> to use it instead of the value typed here.</div>
    {field('min', 'Min')}{field('max', 'Max')}
    {d.result != null && <div className="whx-info">Last result: <b>{String(d.result)}</b>{outs.length ? <> → {outs.map((n) => n.data?.title || 'Variable').join(', ')}</> : null}</div>}
    {!outs.length && <div className="muted small">Nothing is wired to the <b>number</b> port yet: the first run makes a Variable for it.</div>}
    {last && <div className="whx-bad">Last run failed: {last.error}</div>}
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>{incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another node's <b>On Finish</b> to its <b>Trigger</b>, or use Run now.</>}</div>
    <button className="primary" disabled={live} onClick={() => startRun(node.id, { kind: 'randomnumber', node: node.id })}><Icon name="play" /> Run now</button>
  </>);
}

// Set Value: a fixed value typed into the node (any Variable type). When triggered it goes into the Variable on its output port, then On Finish fires.
export function SetValueSection({ project, node, update, runs, startRun }) {
  const d = node.data; const type = VAR_TYPES.includes(d.type) ? d.type : 'text'; const data = { ...d, type, _pid: project.id, _id: node.id };
  const setType = (t) => update({ type: t, value: convertValue(d.value, t) });
  const live = (runs || []).some((r) => r.node === node.id && r.kind === 'setvalue' && r.status === 'running');
  const last = (runs || []).find((r) => r.node === node.id && r.kind === 'setvalue' && r.status === 'failed' && !live);
  const outs = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'output').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  return (<>
    <div className="muted small">Takes no input: it holds a <b>fixed value</b>. When triggered it writes it into the Variable on its <b>value</b> port (the Variable takes its type) and fires <b>On Finish</b>.</div>
    <label className="small muted">Type</label>
    <div className="seg">{VAR_TYPES.map((k) => <button key={k} className={type === k ? 'on' : ''} onClick={() => setType(k)}>{VAR_LABEL[k]}</button>)}</div>
    {type === 'choice' && <><label className="small muted">Choices (one per line)</label>
      <textarea rows={4} value={(d.choices || []).join('\n')} placeholder={'low\nmedium\nhigh'} onChange={(e) => update({ choices: e.target.value.split('\n') })} onBlur={() => update({ choices: (d.choices || []).map((x) => x.trim()).filter(Boolean) })} /></>}
    <label className="small muted">{type === 'choice' ? 'Chosen value' : 'Value'}</label>
    <VarControl data={data} set={update} big />
    {outs.length > 0 ? <div className="whx-info">Writes into: {outs.map((n, i) => <b key={n.id}>{i ? ', ' : ''}{n.data?.title || 'Variable'}</b>)}.</div> : <div className="muted small">Nothing is wired to the <b>value</b> port yet: the first run makes a Variable for it.</div>}
    {last && <div className="whx-bad">Last run failed: {last.error}</div>}
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>{incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another node's <b>On Finish</b> to its <b>Trigger</b>, or use Run now.</>}</div>
    <button className="primary" disabled={live} onClick={() => startRun(node.id, { kind: 'setvalue', node: node.id })}><Icon name="play" /> Run now</button>
  </>);
}
