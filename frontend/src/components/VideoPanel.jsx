import React, { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { api, runsApi, mediaUrl } from '../lib/api.js';
import { orderNodes, validateChain, isTerminal } from '../lib/order.js';
import { needsGeneration, attachmentWarnings, nodeTitle, pipelineAgents, agentsForNode } from '../lib/graph.js';
import EffortSelect from './EffortSelect.jsx';
import { useAgents, useModel, useEffort, storedEfforts, useFilesVersion } from '../lib/hooks.js';
import LivePreview from './LivePreview.jsx';
import { fmtMB } from '../lib/exportOpts.js';
import { videoLink, copyLink } from '../lib/links.js';
import { FrameFix, FollowSwitch, useFollowPreview, parseTime, showTime, lsRead } from './NodePanel.jsx';
import { MdModal } from './Markdown.jsx';
import { previewSeconds } from '../lib/previewClock.js';
import { toast } from '../lib/notify.jsx';
import { AccSwitch, FixListView, useAccumulative, useFixList } from './FixList.jsx';

const pref = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const usePref = (k, d) => { const [v, setV] = useState(() => pref(k, d)); return [v, (x) => { setV(x); try { localStorage.setItem(k, JSON.stringify(x)); } catch { /* storage blocked */ } }]; };

function ModelPick({ agent }) {
  const [model, setModel] = useModel(agent); const [effort, setEffort] = useEffort(agent);
  return <label className="inline">{agent.name}<select value={model} onChange={(e) => setModel(e.target.value)}>{agent.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select><EffortSelect value={effort} onChange={setEffort} /></label>;
}

// The general view. Agents here only update the live preview; the final MP4 is rendered with the toolbar's Render video button.
export default function VideoPanel({ project, runs, openRun, openRunId, selectNode, save, previewKey, updateSettings, appendNodes, onExport, setFloating }) {
  const agents = pipelineAgents(useAgents(), project); // a scene-writing agent (Remotion, Manim, ThreeD) is listed only while the project has a node of its engine
  const [err, setErr] = useState(''); const [, force] = useState(0); const [md, setMd] = useState(null);
  const [concurrency, setConcurrency] = usePref('sf.concurrency', 3);
  const [showLive, setShowLive] = usePref('sf.showLive', true);
  const all = orderNodes(project.nodes, project.edges); const ordered = all.filter((n) => !isTerminal(n));
  const problems = validateChain(project.nodes, project.edges); const warns = attachmentWarnings(project.nodes, project.edges);
  const needsGen = (n) => needsGeneration(project.nodes, project.edges, n);
  const videoCount = ordered.filter((n) => n.type !== 'transition').length;
  const pipe = runs.find((r) => r.kind === 'pipeline' && !r.node && !r.parent); // a whole-video change's own pipeline (it has a parent) is not a Generate Preview
  const isFinal = (r) => (r.kind === 'render' && r.scope !== 'node') || r.kind === 'export';
  const full = runs.find(isFinal);
  const busy = runs.some((r) => r.kind === 'pipeline' && !r.node && !r.parent && r.status === 'running');
  const models = () => Object.fromEntries(agents.map((a) => [a.id, lsRead(`sf.model.${a.id}`) || a.defaultModel]));
  const go = async (skipUnchanged) => {
    setErr('');
    try { await save(); openRun((await runsApi.start(project.id, { kind: 'pipeline', scope: 'all', skipUnchanged, render: 'none', concurrency, models: models(), efforts: storedEfforts(agents) })).id); }
    catch (e) { setErr(e.message); }
  };
  const start = async (spec) => { setErr(''); try { await save(); openRun((await runsApi.start(project.id, { concurrency, ...spec })).id); return true; } catch (e) { setErr(e.message); toast('Could not start', e.message, 'error'); return false; } };
  const ready = (r) => r?.status === 'done' && !r.downloadedAt;
  const dl = (r, keep = false) => { const a = document.createElement('a'); a.href = `/api/projects/${project.id}/runs/${r.id}/download${keep ? '?keep=1' : ''}`; a.download = ''; a.click(); if (!keep) setTimeout(() => force((x) => x + 1), 2500); };
  const status = (n, agentId) => runs.find((r) => r.kind === 'agent' && r.node === n.id && r.agent === agentId);

  return (<div className="panel">
    <section className="agent render">
      <header><i><Icon name="play" /></i><div><b>Generate preview</b><div className="muted small">Runs the agents stage by stage on every node that has a prompt ({agents.map((a) => a.name).join(' → ') || '…'}). Only the live preview updates — render the MP4 with <b>Render video</b> in the toolbar.</div></div></header>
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
        {pipe.status === 'running' && <button className="danger mini" onClick={() => runsApi.cancel(project.id, pipe.id).catch((e) => toast('Could not cancel', e.message, 'error'))}>Cancel</button>}</div>}
      {pipe?.status === 'running' && <div className="prog"><div style={{ width: `${(pipe.progress || 0) * 100}%` }} /><span>{Math.round((pipe.progress || 0) * 100)}%</span></div>}
      {pipe?.status === 'running' && pipe.progressLabel && <div className="muted small prog-label" title={pipe.progressLabel}>{pipe.progressLabel}</div>}
      {pipe?.status === 'failed' && <div className="err pre">{pipe.error}</div>}
    </section>

    <section className="agent">
      <header><i><Icon name="eye" /></i><div className="grow"><b>Live preview</b><div className="muted small">Plays the current composition in the browser instantly — no rendering.</div></div>
        <button className="mini ghost" onClick={() => setShowLive(!showLive)}>{showLive ? 'hide' : 'show'}</button></header>
      {showLive && (videoCount ? <LivePreview projectId={project.id} refreshKey={previewKey} onFloat={setFloating} /> : <div className="muted small">Add a video node first.</div>)}
    </section>

    {videoCount > 0 && <>
      <GlobalSuggest {...{ project, runs, openRun, start, agents, models, busy }} />
      <FrameFix global {...{ mine: runs, start, openRun, setMd, agents: agents.filter((a) => a.producesScene) }} />
    </>}
    {md && <MdModal title={md.title} url={mediaUrl(project.id, md.file)} filename={md.file.split('/').pop()} onClose={() => setMd(null)} />}

    <section className="agent">
      <header><i>↦</i><div><b>Timeline</b><div className="muted small">Order follows your connections. Click a node to inspect its own result.</div></div></header>
      <ul className="cards">{all.map((n) => isTerminal(n) ? (
        <li key={n.id} className="clickable terminal-row" onClick={() => selectNode(n.id)}><span><Icon name={n.type === 'start' ? 'play' : 'stop'} /></span><b className="grow small">{n.type === 'start' ? 'Start' : 'Finish'}</b></li>
      ) : (
        <li key={n.id} className="clickable" onClick={() => selectNode(n.id)}>
          <span><Icon name={n.type === 'transition' ? 'swap' : 'play'} /></span><span className="grow">{nodeTitle(n)}</span>
          {needsGen(n) ? agentsForNode(agents, n).map((a) => { const r = status(n, a.id); return <span key={a.id} className={`chip ${r?.status || ''}`} title={a.name}>{a.id}</span>; })
            : <span className="muted small">{n.type === 'transition' ? 'preset' : 'plain video'}</span>}
        </li>))}{!ordered.length && <li className="muted">Add video nodes on the canvas, then connect them — or split a video below.</li>}</ul>
    </section>

    <SplitTool {...{ project, openRun, appendNodes }} />

    <section className="agent render">
      <header><i><Icon name="film" /></i><div><b>Final video</b><div className="muted small">Press <b>Render video</b> in the toolbar to pick a format, quality and size, then render the whole timeline.</div></div></header>
      {ready(full) && <>
        <Result project={project} run={full} />
        <div className="row">
          <button className="primary grow" title="Saves a copy; the file stays in the project folder" onClick={() => dl(full, true)}><Icon name="download" /> Download</button>
          <button title="Re-encode this render as another format or size, without rendering again" onClick={() => onExport(full)}>Export a copy…</button>
          <button title="Downloads the video, then deletes it from the project folder to free disk space" onClick={() => dl(full)}><Icon name="download" /> Download &amp; remove from disk</button>
        </div>
        <div className="row">
          <button className="grow" title="A link that downloads THIS render in one click (the file stays on disk)" onClick={() => copyLink(videoLink(project.id, full.id), 'Download link copied', 'One click starts the download of this render.')}><Icon name="link" /> Copy download link</button>
          <button className="grow" title="A link that always downloads the NEWEST render of this project, also after you render again" onClick={() => copyLink(videoLink(project.id, 'latest'), 'Link to the latest video copied', 'It always downloads the newest render of this project.')}><Icon name="link" /> Copy link to latest</button>
        </div>
        <div className="muted small">Download links keep the file on disk. “Download &amp; remove” or a clean-up makes them stop working.</div>
      </>}
      {full?.downloadedAt && <div className="muted small"><Icon name="check" /> Downloaded {new Date(full.downloadedAt).toLocaleTimeString()} and removed from the project folder.</div>}
      {!full && <div className="muted small">Nothing rendered yet.</div>}
      {full?.status === 'failed' && <div className="err pre">{full.error}</div>}
      {full?.status === 'running' && <div className="muted small">Rendering… {Math.round((full.progress || 0) * 100)}%</div>}
      <ul className="cards">{runs.filter(isFinal).slice(0, 5).map((r) => (<li key={r.id}>
        <span className="grow muted small">{new Date(r.startedAt).toLocaleString()}{r.draft ? ' · draft' : ''}{r.kind === 'export' ? ' · export' : ''}{r.format && !r.draft ? ` · ${r.format}` : ''}{r.bytes ? ` · ${fmtMB(r.bytes)}` : ''}</span>
        <button className={`chip ${r.status} ${openRunId === r.id ? 'on' : ''}`} onClick={() => openRun(r.id)}>{r.downloadedAt ? 'downloaded' : r.status}</button>
        {ready(r) && r !== full && <><button className="mini" title="Copy a one-click download link for this render" onClick={() => copyLink(videoLink(project.id, r.id), 'Download link copied', 'One click starts the download of this render.')}><Icon name="link" /></button><button className="mini" title="Download (keep on disk)" onClick={() => dl(r, true)}><Icon name="download" /></button><button className="mini" title="Download & remove from disk" onClick={() => dl(r)}><Icon name="download" /><Icon name="x" /></button></>}</li>))}</ul>
    </section>
    <UsageSummary project={project} runs={runs} updateSettings={updateSettings} />
  </div>);
}

// Suggest changes for the WHOLE video: every node's scene agent applies the change where it is relevant in its own scene.
function GlobalSuggest({ project, runs, openRun, start, agents, models, busy }) {
  const [text, setText] = useState('');
  const [acc, setAcc] = useAccumulative(); const hook = useFixList(project.id, runs); const [send, setSend] = useState('node'); const [adding, setAdding] = useState(false);
  const [timed, setTimed] = useState(false); const [at, setAt] = useState(''); const [includeFrame, setIncludeFrame] = useState(true); const [follow, setFollow] = useState(true);
  useFollowPreview(timed && follow, setAt);
  const t = parseTime(at); const bad = timed && t == null;
  const past = runs.filter((r) => r.kind === 'globalfix' && r.mode === 'suggest');
  const grab = () => { const s = previewSeconds(); if (s == null) { toast('Open the live preview first', 'Play or scrub the preview, then press “now”.', 'error'); return; } setAt(showTime(s)); };
  const apply = () => {
    const ids = agents.filter((a) => a.producesScene).map((a) => a.id); // only the scene-writing agents: the Visual Design Agent never takes part in a change
    // the text is cleared only once the run has started: a failed start keeps what you typed
    start({ kind: 'globalfix', mode: 'suggest', feedback: text.trim(), agents: ids, models: models(), efforts: storedEfforts(agents), ...(timed && !bad ? { seconds: t, includeFrame } : {}) }).then((ok) => { if (ok) setText(''); });
  };
  // Accumulative: the change goes to the project's fix list (with the picture of that moment), nothing is fixed yet
  const add = async () => {
    setAdding(true);
    try { await api.fixlistAdd(project.id, { base: 'video', text: text.trim(), at: timed && !bad ? t : null, send: timed && !bad ? send : 'all', includeFrame: timed && !bad ? includeFrame : false }); setText(''); await hook.reload(); toast('Added to the fix list', timed && !bad ? `At ${showTime(t)}. Press “Fix list” when you have collected them all.` : 'Press “Fix list” when you have collected them all.', 'info'); }
    catch (e) { toast('Could not add', e.message, 'error'); } finally { setAdding(false); }
  };
  const fixAll = () => start({ kind: 'fixlist', models: models(), efforts: storedEfforts(agents) });
  const showList = acc || hook.list.items.length > 0;
  return (<section className="agent a3">
    <header><i><Icon name="edit" /></i><div><b>Suggest changes (whole video)</b><div className="muted small">A change for the whole video, e.g. “make every title bigger” or “keep the narrator clear of all text”. Every node’s scene agent applies it where it is relevant in its own scene; nodes it does not concern stay as they are. Only the live preview updates.</div></div></header>
    <AccSwitch on={acc} set={setAcc} />
    <textarea rows={3} value={text} placeholder="e.g. Use the same title size on every slide, and never let text overlap the narrator." onChange={(e) => setText(e.target.value)} />
    <label className="check"><input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} /> <Icon name="timer" /> Point at a moment in the video</label>
    {timed && <div className="timed-box">
      <div className="row"><label className="inline grow">At<input value={at} placeholder="01:12.4" onChange={(e) => { setFollow(false); setAt(e.target.value); }} /></label><button className="mini" title="Use the live preview's current time" onClick={grab}><Icon name="pin" /> now</button></div>
      <FollowSwitch on={follow} set={setFollow} />
      <label className="check"><input type="checkbox" checked={includeFrame} onChange={(e) => setIncludeFrame(e.target.checked)} /> <span><Icon name="image" /> Include frame <span className="muted small">(every agent sees a picture of this moment as the example)</span></span></label>
      {acc && <label className="inline fixl-send" title="The picture taken when you add the change tells which node shows that moment.">Send to<select value={send} onChange={(e) => setSend(e.target.value)} aria-label="Send to"><option value="node">Only the node showing that moment (cheaper)</option><option value="all">Every node</option></select></label>}
      <div className="muted small">Time counts from the start of the whole video.</div>
      {bad && <div className="err small">Enter a valid time, e.g. 72.4, 1:12.4 or 01:12.4.</div>}
    </div>}
    {acc ? <button className="primary" disabled={!text.trim() || bad || adding} onClick={add}><Icon name="plus" /> Add to list{timed && !bad ? ` (at ${showTime(t)})` : ''}</button>
      : <button className="primary" disabled={!text.trim() || bad || busy} title={busy ? 'Wait for the running generation to finish' : ''} onClick={apply}>Apply to every node</button>}
    {showList && <FixListView pid={project.id} hook={hook} nodes={project.nodes} onFix={fixAll} busy={busy} />}
    {past.length > 0 && <><h4>Previous whole-video changes</h4><ul className="cards">{past.slice(0, 5).map((r) => (<li key={r.id}>
      <span className="grow small">{r.frameAt != null && <span className="pill" style={{ marginRight: 6 }}><Icon name="timer" /> {showTime(r.frameAt)}</span>}{r.feedback || new Date(r.startedAt).toLocaleString()}</span>
      <button className={`chip ${r.status}`} onClick={() => openRun(r.id)}>{r.status}</button></li>))}</ul></>}
  </section>);
}

// The finished render, shown with the right element for its format (video / GIF image / audio) and its size.
function Result({ project, run }) {
  const src = mediaUrl(project.id, run.output); const ext = (run.output.split('.').pop() || '').toLowerCase();
  return (<>
    {ext === 'gif' ? <img className="video" src={src} alt="Rendered GIF" /> : ext === 'mp3' || ext === 'm4a' ? <audio controls src={src} style={{ width: '100%' }} /> : <video className="video" controls src={src} />}
    <div className="muted small">{run.format ? `${run.format.toUpperCase()}` : ext.toUpperCase()}{run.bytes ? ` · ${fmtMB(run.bytes)}` : ''}{run.masterBytes && run.bytes ? ` · ${Math.round(100 * run.bytes / run.masterBytes)}% of the ${run.kind === 'export' ? 'source' : 'master'}` : ''}{run.master ? ' · near-lossless master kept' : ''}</div>
  </>);
}

// Auto-split a video into a chain of video nodes (by silence, transcript pauses, or topic via Claude).
function SplitTool({ project, openRun, appendNodes }) {
  const [videos, setVideos] = useState([]); const [trs, setTrs] = useState([]); const fv = useFilesVersion();
  const [o, setO] = useState({ video: '', transcript: '', mode: 'cues', minSec: 3, maxSec: 20 });
  const [busy, setBusy] = useState(false); const [result, setResult] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { api.files(project.id, 'videos').then(setVideos).catch((e) => setErr(e.message)); api.files(project.id, 'transcripts').then(setTrs).catch((e) => setErr(e.message)); }, [project.id, fv]);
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
  return (<details className="plain agent"><summary><b><Icon name="scissors" /> Split a video into nodes</b></summary>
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
  return (<details className="plain"><summary>Usage &amp; cost{used.length ? ` · $${cost.toFixed(2)}` : ''}{over ? <> <Icon name="alert" /></> : ''}</summary>
    {!used.length ? <div className="muted small">No usage recorded yet. Every run from now on saves its tokens and cost.</div> : (<>
      <div className="small">{used.length} runs · <b>${cost.toFixed(2)}</b> · new input {fmtTok(t.input + t.cacheWrite)} · cached input {fmtTok(t.cacheRead)} · output {fmtTok(t.output)} tokens</div>
      <ul className="cards">{Object.entries(by).sort((a, b) => b[1].c - a[1].c).map(([k, v]) => <li key={k}><span className="grow small">{k}</span><span className="muted small">{v.n} runs · ${v.c.toFixed(2)}</span></li>)}</ul></>)}
    <label className="inline" style={{ marginTop: 8 }}>Warn above $<input type="number" min="0" step="0.5" style={{ width: 80 }} value={project.settings?.budgetUsd ?? ''} placeholder="no limit" onChange={(e) => updateSettings({ budgetUsd: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
    {over && <div className="hint">This project has used ${cost.toFixed(2)}, above your ${budget} budget.</div>}
  </details>);
}
