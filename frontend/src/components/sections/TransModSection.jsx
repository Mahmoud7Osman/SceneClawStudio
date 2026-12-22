import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import NumberField from './NumberField.jsx';
import { api } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';
import { nodeTitle, OPT_PREFIX } from '../../lib/graph.js';

const SRC = { finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish', true: 'True', false: 'False' };
const clean = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const mmss = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
// the same grouping the server does (backend/src/lib/transmod.js), only to show a preview
function group(items, m, merge) {
  const u = items.map((c) => ({ ...c, text: clean(c.text) })).filter((c) => c.text); const g = [];
  for (let i = 0; i < u.length; i += m) g.push(u.slice(i, i + m));
  const leftover = g.length && g[g.length - 1].length < m ? g[g.length - 1].length : 0; const full = g.length - (leftover ? 1 : 0);
  if (merge && leftover && g.length > 1) { const t = g.pop(); g[g.length - 1] = g[g.length - 1].concat(t); }
  return { cues: g.map((x) => ({ start: Math.min(...x.map((c) => c.start)), end: Math.max(...x.map((c) => c.end)), text: x.map((c) => c.text).join(' '), n: x.length })), from: u.length, full, leftover };
}

// Transcript One-Way Modulator: a Transcript node in, a coarser transcript out. Every `Modulation Value` neighbouring cues become one cue
// that spans exactly the same time (first start .. last end). Deterministic: no agent, no rounding of times.
export default function TransModSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data; const fv = useFilesVersion(); const [items, setItems] = useState(null); const [err, setErr] = useState('');
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:transcript' && x.sourceHandle === 'give');
  const tn = e && project.nodes.find((n) => n.id === e.source && n.type === 'transcript'); const file = tn?.data?.file || '';
  const wire = (key) => { const x = project.edges.find((y) => y.target === node.id && y.targetHandle === `${OPT_PREFIX}${key}`); return x ? project.nodes.find((n) => n.id === x.source) : null; };
  const modWire = wire('modulation'); const mergeWire = wire('mergeLeftover');
  useEffect(() => { setItems(null); if (!file) return; api.transcriptItems(project.id, file).then((r) => setItems(r.items || [])).catch((x) => setItems({ error: x.message })); }, [project.id, file, fv]);
  const raw = d.modulation; const m = Number.isInteger(+raw) && +raw >= 1 && String(raw).trim() !== '' ? +raw : null; const merge = d.mergeLeftover === true || d.mergeLeftover === 'true';
  const list = Array.isArray(items) ? items : null; const prev = list && m ? group(list, m, merge) : null;
  const out = project.edges.filter((x) => x.source === node.id && x.sourceHandle === 'output').map((x) => project.nodes.find((n) => n.id === x.target)).filter(Boolean);
  const incoming = project.edges.filter((x) => x.target === node.id && x.targetHandle === 'trigger').map((x) => ({ e: x, src: project.nodes.find((n) => n.id === x.source) })).filter((x) => x.src);
  const last = (runs || []).filter((r) => r.node === node.id && r.kind === 'transmod')[0]; const live = last?.status === 'running';
  const ready = !!file && m != null && !(items && items.error) && !(list && !list.length);
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'transmod', node: node.id }); } catch (x) { setErr(x.message); } };
  return (<>
    <div className="muted small">Makes a transcript <b>coarser</b>, never finer: every <b>Modulation Value</b> neighbouring cues become <b>one</b> cue that starts when the first starts and ends when the last ends, so the timing is exactly the original. A <b>word-by-word</b> SRT with <b>5</b> gives 5-word cues; a <b>normal</b> SRT with <b>2</b> gives cues of two sentences. No agent, no guessing: the same input always gives the same output.</div>
    <label className="small muted">Transcript</label>
    {file ? <div className="small"><Icon name="transcript" /> <b>{file}</b>{list && <span className="muted"> · {list.length} cue{list.length === 1 ? '' : 's'}</span>}{items?.error && <span className="whx-bad"> · {items.error}</span>}</div>
      : <div className="whx-warn">Nothing wired: drag a Transcript node's <b>give</b> port to this node's <b>transcript</b> input.</div>}
    <div className="field"><label>Modulation Value <span className="muted small">(whole number, 1 or more)</span></label>
      <NumberField min={1} max={100000} step="1" empty={2} disabled={!!modWire} value={d.modulation ?? ''} onCommit={(v) => update({ modulation: Math.max(1, Math.round(v)) })} />
      <span className="fhelp">{modWire ? <>From its <b>Modulation Value</b> input: {nodeTitle(modWire)}.</> : <>Or wire a whole-number Variable to the <b>Modulation Value</b> port on the left. <b>1</b> keeps the transcript as it is.</>}</span></div>
    <label className="check" title="When the number of cues is not a multiple of the Modulation Value, the last group is shorter. Off: it stays its own short cue. On: it is folded into the group before it, so no cue is shorter than asked."><input type="checkbox" checked={merge} disabled={!!mergeWire} onChange={(ev) => update({ mergeLeftover: ev.target.checked })} /> Merge the short last group into the one before it</label>
    <span className="fhelp">{mergeWire ? <>From its input: {nodeTitle(mergeWire)}. </> : null}Example: 10 cues with a Modulation Value of 4 is 4 + 4 + <b>2</b>. Off keeps that last cue of 2; on makes it 4 + <b>6</b>.</span>
    {prev && <div className="whx-info"><b>{prev.from}</b> cue{prev.from === 1 ? '' : 's'} → <b>{prev.cues.length}</b> ({prev.full} group{prev.full === 1 ? '' : 's'} of {m}{prev.leftover ? merge && prev.full > 0 ? `, the last ${prev.leftover} folded into the one before it` : `, then one short group of ${prev.leftover}` : ''}){prev.cues.length > 0 && <div className="small" style={{ marginTop: 6 }}>{prev.cues.slice(0, 3).map((c, i) => <div key={i}><span className="mono">{mmss(c.start)}–{mmss(c.end)}</span> {c.text.length > 90 ? `${c.text.slice(0, 90)}…` : c.text}</div>)}{prev.cues.length > 3 && <div className="muted">… {prev.cues.length - 3} more</div>}</div>}</div>}
    {m == null && <div className="whx-warn">The Modulation Value must be a whole number of 1 or more{raw !== undefined && raw !== '' ? <> (it is “{String(raw)}”)</> : null}.</div>}
    <div className="muted small">Output: wire its <b>transcript</b> port to a Transcript node. Its file is replaced by the new SRT (<code>&lt;name&gt;-by-{m ?? 'N'}.srt</code> in Files → Transcripts); with nothing wired, a new Transcript node is made. The original file is never changed.</div>
    {out.length > 0 && <div className="whx-info">Delivers to: {out.map((n) => <b key={n.id}>{nodeTitle(n)} </b>)}</div>}
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>{incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers it yet: wire an <b>On Finish</b> port to its trigger input, or use the button.</>}</div>
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    {last?.status === 'done' && last.modulated && <div className="whx-info">Last run: {last.modulated.from} → {last.modulated.to} cues (× {last.modulated.modulation}) → <b>{last.modulated.transcript}</b></div>}
    {err && <div className="whx-bad">{err}</div>}
    <div className="row">
      <button className="primary grow" disabled={live || !ready} onClick={go}><Icon name="play" /> {live ? 'Working…' : 'Modulate now'}</button>
      {last && <button className={`chip ${last.status}`} onClick={() => openRun?.(last.id)}>{last.status}</button>}
    </div>
  </>);
}
