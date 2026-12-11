import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import EffortSelect from '../EffortSelect.jsx';
import { api, mediaUrl } from '../../lib/api.js';
import { attachmentsOf } from '../../lib/graph.js';
import { AUDIO_EXT, cutRanges, keepRanges, loadEnvelope, mergeCuts, removedSeconds, silenceRanges } from '../../lib/autocut.js';
import Modal from '../Modal.jsx';

const lastRun = (runs, node, kinds) => (runs || []).find((r) => r.node === node.id && kinds.includes(r.kind));
const REASON = { filler: '#f87171', 'false-start': '#fbbf24', repetition: '#fbbf24', stutter: '#fbbf24', tic: '#60a5fa', instruction: '#a78bfa' };
const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

// Autocut Agent: Media + word-level Transcript in → Haiku proposes cuts (sees ONLY the words; it also obeys “Autocut agent, …” instructions spoken in them) → you review/edit → ffmpeg cuts on the backend.
export default function AutocutSection({ project, node, update, runs, startRun, openRun }) {
  const rCutRun = lastRun(runs, node, ['autocutcut']);
  const [tool, setTool] = useState(null); const [err, setErr] = useState(''); const [review, setReview] = useState(null); const [wordsOk, setWordsOk] = useState(null);
  useEffect(() => { api.toolbox().then((l) => setTool(l.find((t) => t.id === 'autocut'))).catch(() => {}); }, []);
  const atts = attachmentsOf(project.nodes, project.edges, node.id);
  const media = atts.find((a) => a.type === 'media' && a.data?.file)?.data.file;
  const transcript = atts.find((a) => a.type === 'transcript' && a.data?.file)?.data.file;
  // Is the attached transcript word-level (an SRT with one word per cue)?
  useEffect(() => {
    setWordsOk(null); if (!transcript) return;
    api.transcriptItems(project.id, transcript).then((r) => setWordsOk(r.format === 'words' && r.items.length > 0)).catch(() => setWordsOk(false));
  }, [project.id, transcript]);
  const models = tool?.models || [{ id: 'haiku', label: 'Haiku (fast)' }];
  const model = models.some((m) => m.id === node.data.model) ? node.data.model : tool?.defaultModel || 'haiku';
  const rWords = lastRun(runs, node, ['tool']); const rCut = lastRun(runs, node, ['autocut']);
  const busy = rWords?.status === 'running' || rCut?.status === 'running';
  const done = (runs || []).find((x) => x.node === node.id && x.kind === 'autocut' && x.status === 'done' && x.output);
  const run = async (p) => { setErr(''); try { await startRun(node.id, { node: node.id, ...p }); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="muted small">Inputs: attach a <b>Media</b> node (audio or video) and a <b>Transcript</b> node with a <b>word-level</b> transcript (.words.srt, one word per cue). {tool?.name || 'Haiku'} is given only the numbered words, nothing from your project. Optionally attach a <b>Prompt</b> node for extra instructions (e.g. “also cut every ‘basically’”): its text is the only other thing the model sees. Nothing is cut until you approve.</div>
    <div className="small">{media ? <><Icon name="media" /> {media}</> : <span className="muted">No Media node attached</span>} · {transcript ? <><Icon name="transcript" /> {transcript}</> : <span className="muted">No Transcript node attached</span>}</div>
    {media && (!transcript || wordsOk === false) && <>
      <div className="muted small">{transcript ? 'That transcript is not word-level (a normal subtitle file cannot be cut word by word).' : 'No transcript yet.'} Create a word-level one from the media; it appears as a new Transcript node to connect here.</div>
      <button className="wide" disabled={busy} onClick={() => run({ kind: 'tool', tool: 'transcribe-words', file: `videos/${media}`, saveAs: `${media.replace(/\.[^.]+$/, '')}.words.srt` })}>{rWords?.status === 'running' ? 'Transcribing…' : <><Icon name="transcript" /> Create word-level transcript</>}</button>
    </>}
    <div className="row">
      <select value={model} onChange={(e) => update({ model: e.target.value })}>{models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
      <EffortSelect value={node.data.effort} onChange={(v) => update({ effort: v })} />
      <button className="primary grow" disabled={busy || !media || !transcript || wordsOk !== true} onClick={() => run({ kind: 'autocut', model, effort: node.data.effort || undefined })}>{rCut?.status === 'running' ? 'Analyzing…' : <><Icon name="scissors" /> Find cuts</>}</button>
    </div>
    {err && <div className="err">{err}</div>}
    {[rWords, rCut].filter(Boolean).map((r) => <div key={r.id} className="muted small">{r.kind === 'autocut' ? 'Analysis' : 'Transcription'}: <a onClick={() => openRun(r.id)}>{r.status}</a>{r.costUsd != null ? ` · $${r.costUsd.toFixed(4)}` : ''}</div>)}
    {done && <button className="primary wide" onClick={() => setReview(done.output)}><Icon name="search" /> Review proposed cuts</button>}
    {rCutRun && <div className="muted small">Cut: <a onClick={() => openRun(rCutRun.id)}>{rCutRun.status}</a>{rCutRun.error ? ` — ${rCutRun.error}` : ''}</div>}
    {review && <Review project={project} node={node} file={review} startRun={startRun} runs={runs} onClose={() => setReview(null)} />}
  </>);
}

function Review({ project, node, file, startRun, runs, onClose }) {
  const [data, setData] = useState(null); const [removed, setRemoved] = useState(new Set()); const [mode, setMode] = useState('remove');
  const [env, setEnv] = useState(null); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [preview, setPreview] = useState(false); const [noSilence, setNoSilence] = useState(true);
  const player = useRef(null); const listenTimer = useRef(null); useEffect(() => () => clearTimeout(listenTimer.current), []); const reasons = useRef({});
  useEffect(() => {
    fetch(mediaUrl(project.id, file)).then((r) => r.json()).then((d) => {
      const s = new Set(); reasons.current = {};
      for (const c of d.cuts) for (let i = c.from; i <= c.to; i++) { s.add(i); reasons.current[i] = c.reason; }
      setData(d); setRemoved(s);
      loadEnvelope(mediaUrl(project.id, `videos/${d.media}`)).then(setEnv);
    }).catch((e) => setMsg(e.message));
  }, [project.id, file]);
  const isAudio = data && AUDIO_EXT.test(data.media);
  const url = data && mediaUrl(project.id, `videos/${data.media}`);
  const duration = env?.duration ?? player.current?.duration ?? data?.words.at(-1)?.end ?? 0;
  const cuts = useMemo(() => {
    if (!data) return [];
    const wordCuts = cutRanges(data.words, removed, { duration, env: env?.env });
    return noSilence ? mergeCuts(wordCuts, silenceRanges(env?.env, duration)) : wordCuts;
  }, [data, removed, env, duration, noSilence]);
  const silenceSec = cuts.filter((c) => c.silence).reduce((t, c) => t + c.to - c.from, 0);
  // "Preview cut": the player skips the cut ranges while playing.
  const onTime = () => { const p = player.current; if (!p || !preview) return; const c = cuts.find((x) => p.currentTime >= x.from && p.currentTime < x.to - 0.02); if (c) p.currentTime = c.to; };
  const toggle = (i) => setRemoved((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; });
  const listen = (i) => { const p = player.current; if (!p) return; const w = data.words; clearTimeout(listenTimer.current); p.currentTime = Math.max(0, w[i].start - 0.15); p.play().catch(() => {}); listenTimer.current = setTimeout(() => p.pause(), (w[i + 1] ? w[i + 1].start - w[i].start + 0.3 : 0.9) * 1000 + 150); }; // a new click replaces the previous word's pause timer
  // Approve: the BACKEND cuts with ffmpeg (a Media node and a Transcript node get the result: wired outputs are replaced, else new nodes appear beside the agent).
  const cutRun = lastRun(runs, node, ['autocutcut']); const cutting = cutRun?.status === 'running';
  const approve = async () => {
    setBusy(true); setMsg('');
    try {
      const keep = keepRanges(cuts, duration);
      await startRun(node.id, { kind: 'autocutcut', node: node.id, proposal: file, keep, cuts: cuts.map((c) => ({ from: c.from, to: c.to })), removed: [...removed] });
      setMsg(`Cutting with ffmpeg: ${fmt(keep.reduce((s, k) => s + k.to - k.from, 0))} kept. The cut media and its word-level transcript will appear as Media / Transcript nodes (or fill the ones wired to this agent's output).`);
    } catch (e) { setMsg(`Failed: ${e.message}`); } finally { setBusy(false); }
  };
  if (!data) return <Modal wide title="Autocut review" onClose={onClose}><div className="muted small">{msg || 'Loading…'}</div></Modal>;
  const proposed = data.cuts.length;
  return (<Modal wide title="Autocut review" onClose={onClose}>
    {isAudio ? <audio ref={player} className="audio-el" controls src={url} onTimeUpdate={onTime} /> : <video ref={player} className="video" controls style={{ maxHeight: 220 }} src={url} onTimeUpdate={onTime} />}
    <div className="row small" style={{ margin: '8px 0', flexWrap: 'wrap', gap: 8 }}>
      <b>{data.model}</b> proposed {proposed} cut{proposed === 1 ? '' : 's'} · you now remove {removed.size} word{removed.size === 1 ? '' : 's'} = <b>{removedSeconds(cuts).toFixed(1)} s</b>
      <span className="grow" />
      <button className="mini" onClick={() => setMode(mode === 'remove' ? 'listen' : 'remove')}>Click: {mode === 'remove' ? <><Icon name="scissors" /> remove / restore</> : <><Icon name="volume" /> listen</>}</button>
      <label className="mini" style={{ display: 'inline-flex', gap: 4, alignItems: 'center', cursor: 'pointer' }} title="Shorten every quiet stretch (longer than 0.35 s) to a short natural pause"><input type="checkbox" checked={noSilence} onChange={(e) => setNoSilence(e.target.checked)} /> Remove silences{noSilence && env ? ` (${silenceSec.toFixed(1)} s)` : ''}</label>
      <button className="mini" onClick={() => setPreview(!preview)}>{preview ? <><Icon name="check" /> </> : ''}Skip cuts on play</button>
      <button className="mini" onClick={() => { const s = new Set(); for (const c of data.cuts) for (let i = c.from; i <= c.to; i++) s.add(i); setRemoved(s); }}>Reset to {data.model}</button>
      <button className="mini" onClick={() => setRemoved(new Set())}>Keep everything</button>
    </div>
    <div className="small muted">Red/amber = proposed by {data.model} (hover for the reason). Click any word to remove or restore it. Remove-mode edits are exactly what gets cut; use “listen” to check a word’s timing.</div>
    <div className="ac-words">
      {data.words.map((w, i) => {
        const r = removed.has(i); const why = reasons.current[i];
        return <span key={i} className={`ac-w ${r ? 'rm' : ''}`} style={r ? { background: `${REASON[why] || '#f87171'}33`, color: REASON[why] || '#f87171' } : undefined}
          title={`${fmt(w.start)}–${fmt(w.end)}${why ? ` · ${why}` : r ? ' · removed by you' : ''}`} onClick={() => (mode === 'remove' ? toggle(i) : listen(i))}>{w.word}</span>;
      })}
    </div>
    <details className="small" style={{ marginTop: 8 }}><summary>{cuts.length} cut range{cuts.length === 1 ? '' : 's'} (after snapping to quiet audio)</summary>
      {cuts.map((c, k) => <div key={k} className="muted">{fmt(c.from)} → {fmt(c.to)} · {c.words ? `“${data.words.slice(c.words[0], c.words[1] + 1).map((w) => w.word).join(' ')}”` : c.silence ? 'silence' : ''}</div>)}</details>
    <div className="row" style={{ marginTop: 10 }}>
      <button className="primary grow" disabled={busy || cutting || !cuts.length || (noSilence && !env && !removed.size)} onClick={approve}><Icon name="check" /> Approve &amp; cut ({cuts.length})</button>
      <button onClick={onClose}>Close</button>
    </div>
    {msg && <div className="small" style={{ marginTop: 6 }}>{msg}</div>}
  </Modal>);
}
