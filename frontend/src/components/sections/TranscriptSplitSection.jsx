import React, { useEffect, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import EffortSelect from '../EffortSelect.jsx';
import { attachmentsOf } from '../../lib/graph.js';
import TranscriptPicker from '../TranscriptPicker.jsx';
import { api, fmt } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';

const rid = () => Math.random().toString(36).slice(2, 8);
// Same naming as the backend (backend/src/lib/transcriptsplit.js): only the extension is removed, and a suffix is compared as the backend cleans it.
const stemOf = (f) => { const b = String(f || '').split('/').pop(); const s = b.replace(/\.(words\.)?(srt|vtt|json|txt)$/i, ''); return s !== b ? s : b.replace(/\.[^.]+$/, ''); };
const clean = (s) => String(s ?? '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+/, '').slice(0, 40); // while typing (a trailing _ may still be followed by more)
const finalSuffix = (s, i) => String(s ?? '').trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || `split_${i + 1}`;
const hasTimes = (s) => Number.isFinite(s.in) && Number.isFinite(s.out); // a cleared IN/OUT is saved as null: it is missing, not 0
const lastRun = (runs, node) => (runs || []).find((r) => r.node === node.id && r.kind === 'transcriptsplit');

// Transcript Splitter: an agent suggests chapters for the attached Transcript node (or the transcript picked here), or you select parts of the text (IN → OUT) yourself.
// Splits are named "<transcript>_<suffix>".
// A split is only IN/OUT on the same transcript: the run puts it into a Transcript node (same file, own markers), nothing is copied.
export default function TranscriptSplitSection({ project, node, update, runs, startRun, openRun }) {
  const [files, setFiles] = useState([]); const [err, setErr] = useState(''); const fv = useFilesVersion(); const [tool, setTool] = useState(null);
  useEffect(() => { api.toolbox().then((l) => setTool(l.find((t) => t.id === 'transcriptsplit'))).catch(() => {}); }, []);
  useEffect(() => { api.files(project.id, 'transcripts').then(setFiles).catch(() => {}); }, [project.id, fv]);
  const attached = attachmentsOf(project.nodes, project.edges, node.id).find((a) => a.type === 'transcript' && a.data?.file);
  const file = attached?.data.file || node.data.file || ''; const splits = node.data.splits || [];
  const r = lastRun(runs, node); const busy = r?.status === 'running';
  const models = tool?.models || [{ id: 'haiku', label: 'Haiku (fast)' }];
  const model = models.some((m) => m.id === node.data.model) ? node.data.model : tool?.defaultModel || 'haiku';
  const planned = splits.some((s) => s.planned); const nPlan = splits.filter((s) => s.planned).length;
  const addPlanned = () => { // an existing list becomes the plan too, so the plan is ONE list
    const base = splits.map((s) => (s.planned ? s : { ...s, planned: true, rest: false, name: s.title || s.suffix, desc: '' })); const used = new Set(base.map((s) => s.suffix)); let k = base.length + 1; while (used.has(`split_${k}`)) k++;
    update({ splits: [...base, { id: rid(), planned: true, name: '', desc: '', suffix: `split_${k}` }] }); };
  const move = (i, d) => { const a = [...splits]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; update({ splits: a }); };
  const suggest = async () => { setErr(''); try { await startRun(node.id, { kind: 'transcriptsplit', node: node.id, mode: 'suggest', model, effort: node.data.effort || undefined }); } catch (e) { setErr(e.message); } };
  const hasPrompt = attachmentsOf(project.nodes, project.edges, node.id).some((a) => a.type === 'prompt');
  const setSplit = (id, patch) => update({ splits: splits.map((s) => (s.id === id ? { ...s, ...patch, ...('in' in patch || 'out' in patch ? { rest: false } : {}) } : s)) });
  const target = (s) => { const e = project.edges.find((x) => x.source === node.id && x.sourceHandle === `split:${s.id}`); const n = e && project.nodes.find((x) => x.id === e.target); return n ? (n.data?.label || n.data?.file || 'Transcript node') : null; };
  // Confirming a selection adds it as a split and (re)creates the REST of the transcript as further splits, one per uncovered stretch.
  // Rest splits are flagged and recomputed on each confirm; nothing is added when nothing is left. Editing a rest split's times makes it a normal split.
  const addSplit = (sel) => {
    const items = sel.items || [];
    const keep = splits.filter((s) => !s.rest);
    const chosen = { id: rid(), in: +sel.in.toFixed(3), out: +sel.out.toFixed(3) };
    const covered = (it) => [...keep, chosen].some((s) => (it.start + it.end) / 2 >= s.in && (it.start + it.end) / 2 <= s.out);
    const gaps = []; let cur = null;
    for (const it of items) { if (covered(it)) { cur = null; continue; } if (cur) cur.out = it.end; else { cur = { in: it.start, out: it.end }; gaps.push(cur); } }
    const used = new Set(keep.map((s) => s.suffix)); let k = 1;
    const fresh = () => { while (used.has(`split_${k}`)) k++; used.add(`split_${k}`); return `split_${k}`; };
    auto.current = true;
    update({ splits: [...keep, { ...chosen, suffix: fresh() }, ...gaps.map((g) => ({ id: rid(), suffix: fresh(), in: +g.in.toFixed(3), out: +g.out.toFixed(3), rest: true }))] });
  };
  const num = (v) => (v === '' ? NaN : Math.max(0, +v));
  const finals = splits.map((s, i) => finalSuffix(s.suffix, i)); const dup = (idx) => finals.filter((x) => x === finals[idx]).length > 1;
  const bad = !file || !splits.length || splits.some((s) => !hasTimes(s) || !(s.out > s.in) || !(s.in >= 0)) || new Set(finals).size !== splits.length;
  // Confirming a selection also creates the nodes right away (the splits are saved first, so the run sees them).
  const auto = useRef(false);
  useEffect(() => { if (auto.current) { auto.current = false; if (!bad && !busy) go(); } }, [node.data.splits]); // eslint-disable-line
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'transcriptsplit', node: node.id }); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="muted small"><b>Chapters by an agent:</b> attach a <b>Transcript</b> node (or pick a transcript below), optionally attach a <b>Prompt</b> (e.g. “about 5 chapters, split where the topic changes”), choose the model and press <b>Suggest chapters</b>. You get editable splits named <code>{file ? stemOf(file) : '[name]'}_chapter_N</code>; nothing is created until you press <b>Create Transcript nodes</b>. Fed from a webhook or MCP call, it suggests <i>and</i> creates in one go. The model only sees the numbered lines of the transcript and your Prompt.</div>
    <label className="small muted">Transcript</label>
    {attached ? <div className="small"><Icon name="transcript" /> {attached.data.file}{Number.isFinite(attached.data.in) && Number.isFinite(attached.data.out) ? ` (${fmt(attached.data.in)} → ${fmt(attached.data.out)} only)` : ''} <span className="muted">· from the attached Transcript node</span></div>
      : <select value={file} onChange={(e) => update({ file: e.target.value, splits: splits.filter((s) => s.planned).map(({ in: _i, out: _o, ...r }) => r) })} title="Changing the transcript clears the splits' IN/OUT (defined splits keep their names)">
        <option value="">— none —</option>{files.map((f) => <option key={f.name}>{f.name}</option>)}
        {file && !files.some((f) => f.name === file) && <option value={file}>{file} (missing)</option>}</select>}
    <div className="small muted">{hasPrompt ? 'A Prompt is attached: it is sent with the transcript.' : 'No Prompt attached: the agent chooses a sensible number of chapters.'}</div>
    <div className="row">
      <select value={model} onChange={(e) => update({ model: e.target.value })} title="Model used to suggest the chapters">{models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
      <EffortSelect value={node.data.effort} onChange={(v) => update({ effort: v })} />
      <button className="primary grow" disabled={!file || busy} title={file ? '' : 'Attach a Transcript node or pick a transcript first'} onClick={suggest}>{busy && r?.model ? 'Thinking…' : <><Icon name="spark" /> {planned ? `Fill in ${nPlan} split${nPlan === 1 ? '' : 's'}` : 'Suggest chapters'}</>}</button>
    </div>
    {!planned && <div className="muted small">Or mark parts yourself: click a sentence and press <b>Mark IN</b>, click another and press <b>Mark OUT</b> (Mark OUT right after Mark IN takes just that sentence; dragging works too), then <b>Add as split</b>: its Transcript node is created right away, and what is left of the transcript becomes a <i>rest</i> split (none if nothing is left).</div>}
    {!files.length && <div className="muted small">Nothing in Files → Transcripts yet. Create one with the Transcribe tool or upload one.</div>}
    {file && !planned && <TranscriptPicker project={project} file={file} applyLabel="Add as split" onApply={addSplit} />}
    <div className="whx-info"><b>Or define the splits yourself.</b> Add a split for each part you want, name it and optionally describe it: you get exactly that many outputs, and the agent receives your names and descriptions and must return exactly that many chapters, in order (press “Fill in” to let it set their timings).</div>
    {splits.length > 0 && <label className="small muted">Splits ({splits.length})</label>}
    {splits.map((s, idx) => { const tgt = target(s); return s.planned ? (<div className="whx-fld" key={s.id}>
      <div className="whx-fld-h">
        <span className="muted small">{idx + 1}</span>
        <input className="grow" value={s.name ?? ''} placeholder="name of the split" spellCheck={false} title="Its name: also the end of the output's name" onChange={(e) => setSplit(s.id, { name: e.target.value, suffix: clean(e.target.value) || `split_${idx + 1}` })} />
        <button className="ghost mini" title="Move up (splits are in transcript order)" disabled={idx === 0} onClick={() => move(idx, -1)}><Icon name="up" /></button>
        <button className="ghost mini" title="Move down" disabled={idx === splits.length - 1} onClick={() => move(idx, 1)}><Icon name="down" /></button>
        <button className="ghost mini" title="Remove this split" onClick={() => update({ splits: splits.filter((x) => x.id !== s.id) })}><Icon name="trash" /></button>
      </div>
      <textarea rows={2} value={s.desc ?? ''} placeholder="Optional: what this part is about, for the agent" onChange={(e) => setSplit(s.id, { desc: e.target.value })} />
      <div className="whx-fld-h">
        <span className="muted small">IN</span><input style={{ width: 72 }} type="number" min="0" step="0.1" value={Number.isFinite(s.in) ? s.in : ''} onChange={(e) => setSplit(s.id, { in: num(e.target.value) })} />
        <span className="muted small">OUT</span><input style={{ width: 72 }} type="number" min="0" step="0.1" value={Number.isFinite(s.out) ? s.out : ''} onChange={(e) => setSplit(s.id, { out: num(e.target.value) })} />
        <span className="muted small">{hasTimes(s) && s.out > s.in ? `${fmt(s.in)} → ${fmt(s.out)}` : 'not filled in yet'}</span>
      </div>
      {hasTimes(s) && !(s.out > s.in) && <div className="whx-warn">OUT must be after IN</div>}
      {dup(idx) && <div className="whx-warn">Another split has the same name</div>}
      <div className="muted small">{tgt ? <>Output → Transcript node <b>{tgt}</b></> : 'Output not wired: a new Transcript node is added when it runs.'}</div>
    </div>) : (<div className="whx-fld" key={s.id}>
      <div className="whx-fld-h">
        <span className="muted small" title="The transcript's name">{stemOf(file)}_</span>{s.title && <span className="small" title="Chapter title suggested by the agent"><b>{s.title}</b></span>}{s.rest && <span className="muted small" title="Created automatically from what is left; recomputed when you confirm another selection">rest</span>}
        <input className="grow" value={s.suffix} placeholder="split_1" spellCheck={false} title="Suffix: change it to rename the split" onChange={(e) => setSplit(s.id, { suffix: clean(e.target.value) })} />
        <button className="ghost mini" title="Remove this split" onClick={() => update({ splits: splits.filter((x) => x.id !== s.id) })}><Icon name="trash" /></button>
      </div>
      <div className="whx-fld-h">
        <span className="muted small">IN</span><input style={{ width: 72 }} type="number" min="0" step="0.1" value={Number.isFinite(s.in) ? s.in : ''} onChange={(e) => setSplit(s.id, { in: num(e.target.value) })} />
        <span className="muted small">OUT</span><input style={{ width: 72 }} type="number" min="0" step="0.1" value={Number.isFinite(s.out) ? s.out : ''} onChange={(e) => setSplit(s.id, { out: num(e.target.value) })} />
        <span className="muted small">{hasTimes(s) && s.out > s.in ? `${fmt(s.in)} → ${fmt(s.out)}` : ''}</span>
      </div>
      {!hasTimes(s) ? <div className="whx-warn">It needs an IN and an OUT</div> : !(s.out > s.in) && <div className="whx-warn">OUT must be after IN</div>}
      {dup(idx) && <div className="whx-warn">Another split has the same name</div>}
      <div className="muted small">{tgt ? <>Output → Transcript node <b>{tgt}</b></> : 'Output not wired yet: a new Transcript node is added when it runs.'}</div>
    </div>); })}
    <button className="add" onClick={addPlanned}><Icon name="plus" /> Add split</button>
    <button className="primary wide" disabled={bad || busy} title={!file ? 'Choose a transcript first' : !splits.length ? 'Suggest chapters, or select part of the transcript and add it as a split' : bad ? 'Fix the splits first' : ''} onClick={go}>{busy ? 'Creating…' : <><Icon name="scissors" /> Create Transcript nodes</>}</button>
    {err && <div className="err">{err}</div>}
    {r && <div className="muted small">Last run: <a onClick={() => openRun(r.id)}>{r.status}</a>{r.status === 'failed' && r.error ? ` · ${r.error.slice(0, 120)}` : ''}</div>}
  </>);
}
