import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import Modal from '../Modal.jsx';
import EffortSelect from '../EffortSelect.jsx';
import TranscriptEditor from '../TranscriptEditor.jsx';
import { api } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';

const DELAY = /<\s*delay\s*[:=]?\s*(\d+(?:\.\d+)?|\.\d+)\s*s?\s*>/gi; // same tag as backend/src/lib/mediainject.js
const MEDIA = /\.(mp4|mov|mkv|webm|m4v|avi|mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i;
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i;
const stemOf = (f) => String(f || '').replace(/\.words\.srt$/i, '').replace(/\.[^./]+$/, '');
const SRC = { finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish', true: 'True', false: 'False' };

// Media Injector: ONE Transcript node wired to its "transcript" input. Pauses = the <delay N> tags in that transcript (N seconds),
// plus, with "Agent sets the delays" on, the pauses an agent chooses. The media is the file named like the transcript (or picked here).
export default function MediaInjectSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data; const fv = useFilesVersion(); const [tool, setTool] = useState(null); const [videos, setVideos] = useState([]);
  const [info, setInfo] = useState(null); const [edit, setEdit] = useState(false); const [rev, setRev] = useState(0); const [err, setErr] = useState('');
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:transcript' && x.sourceHandle === 'give');
  const tn = e && project.nodes.find((n) => n.id === e.source && n.type === 'transcript'); const file = tn?.data?.file || '';
  useEffect(() => { api.toolbox().then((l) => setTool(l.find((t) => t.id === 'mediainject'))).catch(() => {}); }, []);
  useEffect(() => { api.files(project.id, 'videos').then(setVideos).catch(() => {}); }, [project.id, fv]);
  useEffect(() => {
    setInfo(null); if (!file) return;
    api.transcriptItems(project.id, file).then((r) => {
      const tags = r.items.flatMap((it) => [...String(it.text).matchAll(DELAY)].map((m) => Number(m[1])));
      setInfo({ words: r.format === 'words', cues: r.items.length, tags: tags.length, total: +tags.reduce((s, x) => s + x, 0).toFixed(3) });
    }).catch((x) => setInfo({ error: x.message }));
  }, [project.id, file, fv, rev]);
  const models = tool?.models || [{ id: 'sonnet', label: 'Sonnet' }];
  const model = models.some((m) => m.id === d.model) ? d.model : tool?.defaultModel || 'sonnet';
  const matches = videos.map((v) => v.name).filter((n) => MEDIA.test(n) && stemOf(n) === stemOf(file)).sort((a, b) => Number(AUDIO.test(a)) - Number(AUDIO.test(b)));
  const media = d.media || matches[0] || '';
  const out = project.edges.filter((x) => x.source === node.id && x.sourceHandle === 'output').map((x) => project.nodes.find((n) => n.id === x.target)).filter(Boolean);
  const incoming = project.edges.filter((x) => x.target === node.id && x.targetHandle === 'trigger').map((x) => ({ e: x, src: project.nodes.find((n) => n.id === x.source) })).filter((x) => x.src);
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'mediainject'); const last = mine[0]; const live = last?.status === 'running';
  const notSrt = file && !/\.srt$/i.test(file); const nothing = info && !info.error && !info.tags && !d.auto;
  const ready = file && !notSrt && media && !info?.error && !nothing;
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'mediainject', node: node.id, ...(d.auto ? { model, effort: d.effort || undefined } : {}) }); } catch (x) { setErr(x.message); } };

  if (edit) return (<Modal wide title={`Edit transcript — ${file}`} onClose={() => document.querySelector('.te-close')?.click()}>
    <TranscriptEditor projectId={project.id} file={file} onSaved={() => setRev((x) => x + 1)} onClose={() => setEdit(false)} />
  </Modal>);
  return (<>
    <div className="muted small">Inserts <b>pauses</b> into a media file. Wire a <b>Transcript</b> node's <b>give</b> port to the <b>transcript</b> input on the left. Mark each pause in that transcript with a tag, in seconds: <code>there &lt;delay 0.5&gt;</code> puts half a second after “there”, <code>&lt;delay 1&gt; Next</code> one second before “Next”. Word-level and normal SRTs both work. The audio gets silence and the video holds its frame. You get a new media file and its transcript, with every line after a pause moved later by the pause length.</div>
    <label className="small muted">Transcript</label>
    {file ? <div className="small"><Icon name="transcript" /> <b>{file}</b>{info && !info.error && <span className="muted"> · {info.words ? 'word-level' : 'normal'} SRT, {info.cues} cues · {info.tags ? `${info.tags} <delay> tag${info.tags === 1 ? '' : 's'} (+${info.total}s)` : 'no <delay> tags yet'}</span>}</div>
      : <div className="whx-warn">Nothing wired: drag a Transcript node's <b>give</b> port to this node's <b>transcript</b> input.</div>}
    {notSrt && <div className="whx-bad">“{file}” is not an .srt file. The Media Injector only reads SRT transcripts.</div>}
    {info?.error && <div className="whx-bad">{info.error}</div>}
    {file && !notSrt && <button onClick={() => setEdit(true)} title="Play the media and add <delay N> tags: double-click a word (or click a cue) and type the tag before or after it"><Icon name="edit" /> Edit transcript / add &lt;delay&gt; tags</button>}
    <label className="small muted">Media</label>
    <select value={d.media || ''} onChange={(x) => update({ media: x.target.value })} title="The file the pauses are inserted into">
      <option value="">{matches[0] ? `Same name as the transcript: ${matches[0]}` : file ? 'Same name as the transcript (none found)' : 'Same name as the transcript'}</option>
      {videos.filter((v) => MEDIA.test(v.name)).map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
      {d.media && !videos.some((v) => v.name === d.media) && <option value={d.media}>{d.media} (missing)</option>}
    </select>
    {file && !media && <div className="whx-warn">No media named <b>{stemOf(file).split('/').pop()}</b> in Files → Videos: pick one above.</div>}
    <label className="check" title="An agent reads the transcript and adds pauses where they help. Your own <delay> tags are kept."><input type="checkbox" checked={!!d.auto} onChange={(x) => update({ auto: x.target.checked })} />Agent sets the delays</label>
    {d.auto && <>
      <textarea rows={3} value={d.prompt || ''} placeholder="Optional: how the agent should place pauses, e.g. “a 0.4 s breath after every sentence, 1 s before each new step, nothing in the intro”" onChange={(x) => update({ prompt: x.target.value })} />
      <div className="row"><span className="small grow">Model</span>
        <select value={model} onChange={(x) => update({ model: x.target.value })} title="Model that chooses the pauses">{models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <EffortSelect value={d.effort} onChange={(v) => update({ effort: v })} /></div>
      <div className="muted small">The agent only sees the transcript's words, numbered, and your prompt. It sees nothing else from the project.</div>
    </>}
    <div className={out.length ? 'whx-info' : 'whx-warn'}>{out.length ? <>The result goes into: {out.map((n, i) => <b key={n.id}>{i ? ', ' : ''}{n.data?.label || n.data?.file || n.type}</b>)}</> : <>Output is not wired: a new Media node and a new Transcript node are added beside this one.</>}</div>
    <div className={incoming.length ? 'whx-info' : 'whx-warn'}>{incoming.length ? <>Runs when: {incoming.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another node's <b>On Finish</b> to its <b>trigger</b>, or use the button below.</>}</div>
    {nothing && <div className="whx-warn">The transcript has no <code>&lt;delay N&gt;</code> tags. Add some, or turn on <b>Agent sets the delays</b>.</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    {last?.status === 'done' && last.injected && <div className="whx-info">Last run: {last.injected.pauses} pause{last.injected.pauses === 1 ? '' : 's'} (+{last.injected.added}s) → <b>{last.injected.media}</b> ({last.injected.duration}s) and <b>{last.injected.transcript}</b>.</div>}
    {last?.status === 'done' && last.injected === null && <div className="whx-info">Last run: the agent chose no pauses and the transcript has no tags, so nothing was written.</div>}
    {err && <div className="whx-bad">{err}</div>}
    <div className="row">
      <button className="primary grow" disabled={live || !ready} onClick={go}><Icon name="play" /> {live ? (d.auto ? 'Working…' : 'Inserting…') : 'Insert pauses'}</button>
      {last && <button className={`chip ${last.status}`} onClick={() => openRun?.(last.id)}>{last.status}</button>}
    </div>
  </>);
}
