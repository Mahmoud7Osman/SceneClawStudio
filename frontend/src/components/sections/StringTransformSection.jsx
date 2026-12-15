import React, { useState } from 'react';
import Icon from '../Icon.jsx';
import { nodeTitle, parseRules, OPT_PREFIX } from '../../lib/graph.js';

const SRC = { finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish', true: 'True', false: 'False' };
const wired = (project, node, handle) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === handle && x.sourceHandle === 'value'); return e && project.nodes.find((n) => n.id === e.source && n.type === 'variable'); };

// String Transformer: the text of one Variable with every key of a Map Variable replaced by its value. General purpose: pronunciations, abbreviations, brand names, redactions.
export default function StringTransformSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {}; const [err, setErr] = useState('');
  const text = wired(project, node, 'in:text'); const map = wired(project, node, 'in:map');
  const caseWire = project.edges.find((e) => e.target === node.id && e.targetHandle === `${OPT_PREFIX}matchCase`); const caseFeeder = caseWire && project.nodes.find((n) => n.id === caseWire.source);
  const rules = map ? parseRules(map.data?.value).filter((r) => r.key) : [];
  const out = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'output').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);
  const incoming = project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'strtransform'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'strtransform', node: node.id }); } catch (e) { setErr(e.message); } };
  const result = d.result || '';
  return (<>
    <div className="muted small">Replaces every <b>key</b> of a <b>Map</b> Variable found in a text Variable with the key's <b>value</b>, and puts the result into a new Variable. Wire the text Variable to <b>text</b>, the Map Variable to <b>map</b>, and the output to whatever reads the text next (e.g. a Fish Voice Clone's Script).</div>
    <div className={text ? 'whx-info' : 'whx-warn'}>{text ? <>text: <b>{text.data?.title || 'Variable'}</b></> : <>Nothing wired to <b>text</b>: wire a Variable's give dot to it.</>}</div>
    <div className={map ? 'whx-info' : 'whx-warn'}>{map ? <>map: <b>{map.data?.title || 'Variable'}</b> · {rules.length} rule{rules.length === 1 ? '' : 's'}</> : <>Nothing wired to <b>map</b>: wire a Variable of type <b>Map</b> to it.</>}</div>
    <div className="grp">
      <div className="grp-t">Matching</div>
      <label className="check" title={caseFeeder ? 'Set by its Match case input' : 'Off: “sql” also matches “SQL” and “Sql”. On: only text in exactly the same case.'}><input type="checkbox" disabled={!!caseFeeder} checked={d.matchCase === true || d.matchCase === 'true'} onChange={(e) => update({ matchCase: e.target.checked })} /> Match case{caseFeeder ? ` (from ${nodeTitle(caseFeeder)})` : ''}</label>
      <label className="check" title="On: “SQL” does not change “MySQL”. Off: keys also match inside words."><input type="checkbox" checked={d.wholeWord !== false} onChange={(e) => update({ wholeWord: e.target.checked })} /> Whole words only</label>
      <div className="muted small">One pass: a replacement is never searched again. Where several keys match, the longest wins. Tags such as [break], &lt;slow&gt; and &lt;|phoneme_start|&gt; are never touched.</div>
    </div>
    <button className="primary" disabled={live || !text || !map} onClick={go}><Icon name="play" /> {live ? 'Transforming…' : 'Transform now'}</button>
    {result && <div className="field"><label>Last result</label><textarea rows={6} readOnly value={result} /></div>}
    <div className={out.length ? 'whx-info' : 'whx-warn'}>{out.length ? <>The result goes into: {out.map((n, i) => <b key={n.id}>{i ? ', ' : ''}{nodeTitle(n)}</b>)}</> : <>Output is not wired: the first result makes a new Variable beside this node.</>}</div>
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>{incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another node's <b>On Finish</b> to its <b>trigger</b>, or use the button.</>}</div>
    {err && <div className="err">{err}</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Transform · {last.status}</a></div>}
  </>);
}
