import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import EffortSelect from '../EffortSelect.jsx';
import { api, mediaUrl } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';
import { attachmentsOf } from '../../lib/graph.js';
import { MdModal } from '../Markdown.jsx';
import NumberField from './NumberField.jsx';

const lastRun = (runs, node, kinds) => (runs || []).find((r) => r.node === node.id && kinds.includes(r.kind));
const RunLine = ({ r, openRun }) => r && <div className="muted small">Last run: <a onClick={() => openRun(r.id)}>{r.status}</a>{r.costUsd != null ? ` · $${r.costUsd.toFixed(3)}` : ''}</div>;

// Transcribe tool: media in (attached Media node, or pick one here) → transcript file in Files → Transcripts + a new Transcript node.
export function TranscribeSection({ project, node, update, runs, startRun, openRun }) {
  const [files, setFiles] = useState([]); const [tools, setTools] = useState([]); const [err, setErr] = useState(''); const fv = useFilesVersion();
  useEffect(() => { api.files(project.id, 'videos').then(setFiles).catch(() => {}); api.tools().then(setTools).catch(() => {}); }, [project.id, fv]);
  const media = attachmentsOf(project.nodes, project.edges, node.id).find((a) => a.type === 'media' && a.data?.file);
  const file = media?.data.file || node.data.file || '';
  const tool = tools.find((t) => t.id === 'transcribe') || tools.find((t) => /transcri/i.test(t.description || ''));
  const r = lastRun(runs, node, ['tool']); const busy = r?.status === 'running';
  const base = file.replace(/\.[^.]+$/, ''); const words = !!node.data.words && tools.some((t) => t.id === 'transcribe-words');
  const go = async () => { setErr(''); try { await startRun(node.id, words ? { kind: 'tool', tool: 'transcribe-words', node: node.id, file: `videos/${file}`, saveAs: `${base}.words.srt` } : { kind: 'tool', tool: tool.id, node: node.id, file: `videos/${file}`, saveAs: `${base}.srt` }); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="muted small">Input: a Media node attached to this node (hover the dot at its bottom) — or pick a file here. The transcript is saved in Files → Transcripts and also appears as a new <b>Transcript</b> node you can attach to a Video, VoiceBox or Research node.</div>
    <label className="small muted">Media file</label>
    {media ? <div className="muted small"><Icon name="media" /> {media.data.file} (from the attached Media node)</div>
      : <select value={node.data.file || ''} onChange={(e) => update({ file: e.target.value })}><option value="">— none —</option>{files.map((f) => <option key={f.name}>{f.name}</option>)}</select>}
    <label className="check" title="Writes <name>.words.srt INSTEAD of <name>.srt: one cue per word, each with its own start/end time (transcribe-words.sh). Needed by the Autocut Agent."><input type="checkbox" checked={!!node.data.words} disabled={!tools.some((t) => t.id === 'transcribe-words')} onChange={(e) => update({ words: e.target.checked })} /> Generate exact word-level transcript (.words.srt)</label>
    {!tool && <div className="muted small">No transcription tool found (core/tools).</div>}
    <button className="primary wide" disabled={!file || !tool || busy} onClick={go}>{busy ? 'Transcribing…' : <><Icon name="transcript" /> Transcribe</>}</button>
    {err && <div className="err">{err}</div>}<RunLine r={r} openRun={openRun} />
  </>);
}

// Research tool: Prompt (topic) + Context (text, links) + Transcript in → sourced notes out, as a new Context node (and in outputs/).
export function ResearchSection({ project, node, update, runs, startRun, openRun }) {
  const [agent, setAgent] = useState(null); const [err, setErr] = useState(''); const [md, setMd] = useState(null);
  useEffect(() => { api.toolbox().then((l) => setAgent(l.find((a) => a.id === 'research'))).catch(() => {}); }, []);
  const atts = attachmentsOf(project.nodes, project.edges, node.id);
  const has = atts.some((a) => ['prompt', 'context', 'transcript'].includes(a.type));
  const models = agent?.models || [{ id: 'haiku', label: 'Haiku (fast)' }];
  const model = models.some((m) => m.id === node.data.model) ? node.data.model : agent?.defaultModel || models[0].id;
  const r = lastRun(runs, node, ['research']); const busy = r?.status === 'running'; const done = (runs || []).find((x) => x.node === node.id && x.kind === 'research' && x.status === 'done' && x.output);
  return (<>
    <div className="muted small">Inputs: attach a <b>Prompt</b> (the topic or question), <b>Context</b> nodes (text and links to open) and/or a Transcript. The notes come back as a new <b>Context</b> node that you can attach to any video node, and are kept in outputs/.</div>
    <div className="row">
      <select value={model} onChange={(e) => update({ model: e.target.value })}>{models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
      <EffortSelect value={node.data.effort} onChange={(v) => update({ effort: v })} />
      <button className="primary grow" disabled={busy || !has} title={has ? '' : 'Attach a Prompt, Context or Transcript first'} onClick={async () => { setErr(''); try { await startRun(node.id, { kind: 'research', node: node.id, model, effort: node.data.effort || undefined }); } catch (e) { setErr(e.message); } }}>{busy ? 'Researching…' : <><Icon name="search" /> Research</>}</button>
    </div>
    {err && <div className="err">{err}</div>}<RunLine r={r} openRun={openRun} />
    {done && <button className="mini" onClick={() => setMd({ file: done.output })}><Icon name="file" /> View the latest notes</button>}
    {md && <MdModal title="Research notes" url={mediaUrl(project.id, md.file)} filename={md.file.split('/').pop()} onClose={() => setMd(null)} />}
  </>);
}

// Context from web: a link (+ optional Prompt saying what to find) in → Claude reads the page in a headless browser → notes out, as a new Context node.
const link = (s) => String(s || '').split(/\s+/).find((u) => /^https?:\/\//i.test(u));
export function WebContextSection({ project, node, update, runs, startRun, openRun }) {
  const [tool, setTool] = useState(null); const [err, setErr] = useState(''); const [md, setMd] = useState(null);
  useEffect(() => { api.toolbox().then((l) => setTool(l.find((t) => t.id === 'webcontext'))).catch(() => {}); }, []);
  const atts = attachmentsOf(project.nodes, project.edges, node.id);
  const ctxLink = atts.filter((a) => a.type === 'context').map((a) => link(a.data?.urls)).find(Boolean);
  const hasPrompt = atts.some((a) => a.type === 'prompt' && a.data?.text?.trim());
  const d = node.data; const url = (d.url || '').trim() || ctxLink || '';
  const models = tool?.models || [{ id: 'haiku', label: 'Haiku (fast)' }];
  const model = models.some((x) => x.id === d.model) ? d.model : tool?.defaultModel || 'haiku';
  const r = lastRun(runs, node, ['webcontext']); const busy = r?.status === 'running';
  const done = (runs || []).find((x) => x.node === node.id && x.kind === 'webcontext' && x.status === 'done' && x.output);
  return (<>
    <div className="muted small">Give it a <b>link</b>, and optionally a <b>Prompt</b> node saying what to find (“the pricing tiers and what each includes”). Claude reads the page in a headless browser (scrolling and opening the key links if needed) and writes down the information as notes. They come back as a new <b>Context</b> node you can attach to any node. No screenshots or page copies are kept. The page’s text is sent to Claude; do not point it at pages with private data.</div>
    <label className="small muted">Link to read</label>
    <input value={d.url || ''} placeholder={ctxLink ? `${ctxLink} (from the attached Context node)` : 'https://…'} onChange={(e) => update({ url: e.target.value })} />
    <div className="small">{hasPrompt ? <><Icon name="edit" /> Prompt attached</> : <span className="muted">No Prompt attached: it will read the page and note everything useful. Hover the dot below the node to add one.</span>}</div>
    <div className="row">
      <select value={model} onChange={(e) => update({ model: e.target.value })}>{models.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      <EffortSelect value={d.effort} onChange={(v) => update({ effort: v })} />
      <label className="small muted" title="Claude reads the page at most this many times (each scroll, click or new page is one view)">max views <NumberField min={1} max={25} step="1" empty={8} style={{ width: 54 }} value={d.maxSteps || 8} onCommit={(v) => update({ maxSteps: Math.round(v) })} /></label>
    </div>
    <button className="primary wide" disabled={busy || !url} title={url ? '' : 'Type a link, or attach a Context node with one'} onClick={async () => { setErr(''); try { await startRun(node.id, { kind: 'webcontext', node: node.id, model, effort: d.effort || undefined, maxSteps: d.maxSteps || undefined }); } catch (e) { setErr(e.message); } }}>{busy ? 'Reading the page…' : <><Icon name="globe" /> Get context</>}</button>
    {err && <div className="err">{err}</div>}<RunLine r={r} openRun={openRun} />
    {r?.status === 'failed' && r.error && <div className="err">{r.error}</div>}
    {done && <button className="mini" onClick={() => setMd({ file: done.output })}><Icon name="file" /> View the latest notes</button>}
    {md && <MdModal title="Context from web" url={mediaUrl(project.id, md.file)} filename={md.file.split('/').pop()} onClose={() => setMd(null)} />}
  </>);
}
