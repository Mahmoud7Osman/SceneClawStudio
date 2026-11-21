import React, { useEffect, useState } from 'react';
import { api, runsApi, mediaUrl } from '../lib/api.js';
import { orderNodes, validateChain, isTerminal } from '../lib/order.js';
import { needsGeneration, attachmentWarnings, nodeTitle } from '../lib/graph.js';
import { useAgents, useModel, useFilesVersion } from '../lib/hooks.js';
import LivePreview from './LivePreview.jsx';

const pref = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const usePref = (k, d) => { const [v, setV] = useState(() => pref(k, d)); return [v, (x) => { setV(x); localStorage.setItem(k, JSON.stringify(x)); }]; };

function ModelPick({ agent }) {
  const [model, setModel] = useModel(agent);
  return <label className="inline">{agent.name}<select value={model} onChange={(e) => setModel(e.target.value)}>{agent.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>;
}

// The general view. Agents here only update the live preview; the final MP4 is rendered with the toolbar's Render video button.
export default function VideoPanel({ project, runs, openRun, openRunId, selectNode, save, previewKey, updateSettings, appendNodes }) {
  const agents = useAgents(); const [err, setErr] = useState(''); const [, force] = useState(0);
  const [concurrency, setConcurrency] = usePref('sf.concurrency', 3); const [draft, setDraft] = usePref('sf.draft', false);
  const [showLive, setShowLive] = usePref('sf.showLive', true);
  const all = orderNodes(project.nodes, project.edges); const ordered = all.filter((n) => !isTerminal(n));
  const problems = validateChain(project.nodes, project.edges); const warns = attachmentWarnings(project.nodes, project.edges);
  const needsGen = (n) => needsGeneration(project.nodes, project.edges, n);
  const videoCount = ordered.filter((n) => n.type !== 'transition').length;
  const pipe = runs.find((r) => r.kind === 'pipeline' && !r.node);
  const full = runs.find((r) => r.kind === 'render' && r.scope !== 'node');
  const busy = runs.some((r) => r.kind === 'pipeline' && !r.node && r.status === 'running');
  const models = () => Object.fromEntries(agents.map((a) => [a.id, localStorage.getItem(`sf.model.${a.id}`) || a.defaultModel]));
  const go = async (skipUnchanged) => {
    setErr('');
    try { await save(); openRun((await runsApi.start(project.id, { kind: 'pipeline', scope: 'all', skipUnchanged, render: 'none', concurrency, models: models() })).id); }
    catch (e) { setErr(e.message); }
  };
  const ready = (r) => r?.status === 'done' && !r.downloadedAt;
  const dl = (r, keep = false) => { const a = document.createElement('a'); a.href = `/api/projects/${project.id}/runs/${r.id}/download${keep ? '?keep=1' : ''}`; a.download = ''; a.click(); if (!keep) setTimeout(() => force((x) => x + 1), 2500); };
  const status = (n, agentId) => runs.find((r) => r.kind === 'agent' && r.node === n.id && r.agent === agentId);

  return (<div className="panel">
    <section className="agent render">
      <header><i>▶</i><div><b>Generate preview</b><div className="muted small">Runs the agents stage by stage on every node that has a prompt ({agents.map((a) => a.name).join(' → ') || '…'}). Only the live preview updates — render the MP4 with <b>Render video</b> in the toolbar.</div></div></header>
      <div className="muted small">{videoCount} video node(s) · {ordered.length - videoCount} transition(s) · {ordered.filter(needsGen).length} need agent work</div>
      <div className="row">{agents.map((a) => <ModelPick key={a.id} agent={a} />)}</div>
      <div className="row">
        <label className="inline" title="How many agent jobs run at the same time">Parallel jobs
          <select value={concurrency} onChange={(e) => setConcurrency(+e.target.value)}>{[1, 2, 3, 4, 6, 8].map((n) => <option key={n}>{n}</option>)}</select></label>
      </div>
      {problems.length > 0 && <div className="problems"><b>Can't generate yet — the timeline must run from Start to Finish:</b><ul>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul></div>}
      <button className="primary big" disabled={!videoCount || busy || problems.length > 0} onClick={() => go(true)}>{busy ? 'Generating…' : 'Generate Preview'}</button>
      <button disabled={!videoCount || busy || problems.length > 0} onClick={() => go(false)} title="Re-run the agents even for nodes that haven't changed">Regenerate all previews</button>
      {warns.length > 0 && <div className="hint small">{warns.map((w, i) => <div key={i}>{w}</div>)}</div>}
      {err && <div className="err">{err}</div>}
      {pipe && <div className="row"><button className={`chip ${pipe.status} ${openRunId === pipe.id ? 'on' : ''}`} onClick={() => openRun(pipe.id)}>{pipe.status}</button><span className="muted small">{new Date(pipe.startedAt).toLocaleTimeString()}</span>
        {pipe.status === 'running' && <button className="danger mini" onClick={() => runsApi.cancel(project.id, pipe.id)}>Cancel</button>}</div>}
      {pipe?.status === 'running' && <div className="prog"><div style={{ width: `${(pipe.progress || 0) * 100}%` }} /><span>{Math.round((pipe.progress || 0) * 100)}%</span></div>}
      {pipe?.status === 'failed' && <div className="err pre">{pipe.error}</div>}
    </section>

    <section className="agent">
      <header><i>👁</i><div className="grow"><b>Live preview</b><div className="muted small">Plays the current composition in the browser instantly — no rendering.</div></div>
        <button className="mini ghost" onClick={() => setShowLive(!showLive)}>{showLive ? 'hide' : 'show'}</button></header>
      {showLive && (videoCount ? <LivePreview projectId={project.id} refreshKey={previewKey} /> : <div className="muted small">Add a video node first.</div>)}
    </section>

    <section className="agent">
      <header><i>↦</i><div><b>Timeline</b><div className="muted small">Order follows your connections. Click a node to inspect its own result.</div></div></header>
      <ul className="cards">{all.map((n) => isTerminal(n) ? (
        <li key={n.id} className="clickable terminal-row" onClick={() => selectNode(n.id)}><span>{n.type === 'start' ? '⏵' : '⏹'}</span><b className="grow small">{n.type === 'start' ? 'Start' : 'Finish'}</b></li>
      ) : (
        <li key={n.id} className="clickable" onClick={() => selectNode(n.id)}>
          <span>{n.type === 'transition' ? '↔' : '▶'}</span><span className="grow">{nodeTitle(n)}</span>
          {needsGen(n) ? agents.map((a) => { const r = status(n, a.id); return <span key={a.id} className={`chip ${r?.status || ''}`} title={a.name}>{a.id}</span>; })
            : <span className="muted small">{n.type === 'transition' ? 'preset' : 'plain video'}</span>}
        </li>))}{!ordered.length && <li className="muted">Add video nodes on the canvas, then connect them — or split a video below.</li>}</ul>
    </section>

    <SplitTool {...{ project, openRun, appendNodes }} />

    <section className="agent render">
      <header><i>🎬</i><div><b>Final video</b><div className="muted small">Press <b>Render video</b> in the toolbar (next to Nodes) to render the whole timeline.</div></div></header>
      <label className="check" title="Used by the toolbar's Render video button"><input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> Draft quality (half resolution, much faster)</label>
      {ready(full) && <>
        <video className="video" controls src={`/media/${project.id}/${full.output}`} />
        <div className="row">
          <button className="primary grow" title="Saves a copy; the video stays in the project folder" onClick={() => dl(full, true)}>⬇ Download video</button>
          <button title="Downloads the video, then deletes it from the project folder to free disk space" onClick={() => dl(full)}>⬇ Download &amp; remove from disk</button>
        </div>
      </>}
      {full?.downloadedAt && <div className="muted small">✓ Downloaded {new Date(full.downloadedAt).toLocaleTimeString()} and removed from the project folder.</div>}
      {!full && <div className="muted small">Nothing rendered yet.</div>}
      {full?.status === 'failed' && <div className="err pre">{full.error}</div>}
      {full?.status === 'running' && <div className="muted small">Rendering… {Math.round((full.progress || 0) * 100)}%</div>}
      <ul className="cards">{runs.filter((r) => r.kind === 'render' && r.scope !== 'node').slice(0, 5).map((r) => (<li key={r.id}>
        <span className="grow muted small">{new Date(r.startedAt).toLocaleString()}{r.draft ? ' · draft' : ''}</span>
        <button className={`chip ${r.status} ${openRunId === r.id ? 'on' : ''}`} onClick={() => openRun(r.id)}>{r.downloadedAt ? 'downloaded' : r.status}</button>
        {ready(r) && r !== full && <><button className="mini" title="Download (keep on disk)" onClick={() => dl(r, true)}>⬇</button><button className="mini" title="Download & remove from disk" onClick={() => dl(r)}>⬇✕</button></>}</li>))}</ul>
    </section>
    <UsageSummary project={project} runs={runs} updateSettings={updateSettings} />
  </div>);
}

// Auto-split a video into a chain of video nodes (by silence, transcript pauses, or topic via Claude).
function SplitTool({ project, openRun, appendNodes }) {
  const [videos, setVideos] = useState([]); const [trs, setTrs] = useState([]); const fv = useFilesVersion();
  const [o, setO] = useState({ video: '', transcript: '', mode: 'cues', minSec: 3, maxSec: 20 });
  const [busy, setBusy] = useState(false); const [result, setResult] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { api.files(project.id, 'videos').then(setVideos); api.files(project.id, 'transcripts').then(setTrs); }, [project.id, fv]);
  useEffect(() => { // auto-link transcript with the same base name
    const b = o.video.replace(/\.[^.]+$/, ''); const m = trs.find((t) => t.name.replace(/\.[^.]+$/, '') === b);
    if (m && !o.transcript) setO((x) => ({ ...x, transcript: m.name }));
  }, [o.video, trs]);
  const needsTr = o.mode !== 'silence';
  const run = async () => {
    setBusy(true); setErr(''); setResult(null);
    try {
      const m = await runsApi.startAndWait(project.id, { kind: 'split', ...o }, openRun);
      if (m.status !== 'done') throw new Error(m.error || m.status);
      setResult(m.segments);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (<details className="plain agent"><summary><b>✂ Split a video into nodes</b></summary>
    <div className="muted small">Creates a chain of video nodes with timeline windows already set.</div>
    <div className="row">
      <select className="grow" value={o.video} onChange={(e) => setO({ ...o, video: e.target.value, transcript: '' })}><option value="">— media —</option>{videos.map((f) => <option key={f.name}>{f.name}</option>)}</select>
      <select value={o.mode} onChange={(e) => setO({ ...o, mode: e.target.value })}>
        <option value="cues">by pauses in transcript</option><option value="topic">by topic (Claude)</option><option value="silence">by silence (audio)</option>
      </select>
    </div>
    {needsTr && <select value={o.transcript} onChange={(e) => setO({ ...o, transcript: e.target.value })}><option value="">— transcript (.srt/.vtt/.json) —</option>{trs.map((f) => <option key={f.name}>{f.name}</option>)}</select>}
    <div className="row">
      <label className="inline">min<input type="number" min="0.5" step="0.5" value={o.minSec} onChange={(e) => setO({ ...o, minSec: +e.target.value })} />s</label>
      <label className="inline">max<input type="number" min="1" step="1" value={o.maxSec} onChange={(e) => setO({ ...o, maxSec: +e.target.value })} />s</label>
    </div>
    <button disabled={!o.video || (needsTr && !o.transcript) || busy} onClick={run}>{busy ? 'Splitting…' : 'Find segments'}</button>
    {err && <div className="err">{err}</div>}
    {result && <>
      <ul className="cards">{result.map((s, i) => <li key={i}><code className="small">{s.in.toFixed(1)}–{s.out.toFixed(1)}s</code><span className="grow small">{s.title}</span></li>)}</ul>
      <button className="primary" onClick={() => { appendNodes(result, { videoFile: o.video, transcriptFile: needsTr ? o.transcript : undefined }); setResult(null); }}>Add {result.length} video nodes</button>
    </>}
  </details>);
}


const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n || 0));
// Cost and token use of this project's runs (recorded since runs started saving usage), with an optional budget warning.
function UsageSummary({ project, runs, updateSettings }) {
  const used = runs.filter((r) => r.costUsd != null);
  const cost = used.reduce((s, r) => s + (r.costUsd || 0), 0);
  const t = used.reduce((a, r) => { for (const k of ['input', 'cacheWrite', 'cacheRead', 'output']) a[k] += r.tokens?.[k] || 0; return a; }, { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
  const budget = Number(project.settings?.budgetUsd) || 0; const over = budget > 0 && cost > budget;
  const by = {}; for (const r of used) { const k = r.agent || r.kind; (by[k] ||= { n: 0, c: 0 }); by[k].n++; by[k].c += r.costUsd || 0; }
  return (<details className="plain"><summary>Usage &amp; cost{used.length ? ` · $${cost.toFixed(2)}` : ''}{over ? ' ⚠' : ''}</summary>
    {!used.length ? <div className="muted small">No usage recorded yet. Every run from now on saves its tokens and cost.</div> : (<>
      <div className="small">{used.length} runs · <b>${cost.toFixed(2)}</b> · new input {fmtTok(t.input + t.cacheWrite)} · cached input {fmtTok(t.cacheRead)} · output {fmtTok(t.output)} tokens</div>
      <ul className="cards">{Object.entries(by).sort((a, b) => b[1].c - a[1].c).map(([k, v]) => <li key={k}><span className="grow small">{k}</span><span className="muted small">{v.n} runs · ${v.c.toFixed(2)}</span></li>)}</ul></>)}
    <label className="inline" style={{ marginTop: 8 }}>Warn above $<input type="number" min="0" step="0.5" style={{ width: 80 }} value={project.settings?.budgetUsd ?? ''} placeholder="no limit" onChange={(e) => updateSettings({ budgetUsd: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
    {over && <div className="hint">This project has used ${cost.toFixed(2)}, above your ${budget} budget.</div>}
  </details>);
}
