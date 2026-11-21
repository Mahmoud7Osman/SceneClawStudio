import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { isTransition, isVideo, nodeTitle } from '../../lib/graph.js';

// The VoiceBox tool node: Claude writes a narration script from the target node + the Prompt/Context attached to THIS node,
// VoiceBox speaks it, the audio is imported into the project files. All settings live in the node (saved with the project).
export default function VoiceBoxSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {};
  const targets = project.nodes.filter((n) => n.type === 'start' || ((isVideo(n) || isTransition(n)) && !n.data?.clipId));
  const [info, setInfo] = useState(null); const [vb, setVb] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { api.toolbox().then((l) => setInfo(l.find((t) => t.id === 'voicebox'))).catch(() => {}); }, []);
  const loadVb = () => api.voiceboxProfiles().then(setVb).catch((e) => setVb({ ok: false, error: e.message, profiles: [] }));
  useEffect(() => { loadVb(); }, []);
  const mine = (runs || []).filter((r) => r.node === node.id);
  const writing = mine.some((r) => r.kind === 'narration' && r.status === 'running');
  const speaking = mine.some((r) => r.kind === 'speech' && r.status === 'running');
  const lastScript = mine.find((r) => r.kind === 'narration');
  const lastSpeech = mine.find((r) => r.kind === 'speech');
  // a freshly written script lands in the node (once per run)
  const doneScript = mine.find((r) => r.kind === 'narration' && r.status === 'done' && r.output);
  useEffect(() => {
    if (!doneScript || d.loadedRun === doneScript.id) return;
    fetch(`/media/${project.id}/${doneScript.output}`).then((r) => (r.ok ? r.text() : '')).then((t) => update({ loadedRun: doneScript.id, ...(t.trim() ? { script: t.trim() } : {}) }));
  }, [doneScript?.id]);
  useEffect(() => { if (lastSpeech?.status === 'done' && lastSpeech.audio && d.audio !== lastSpeech.audio) update({ audio: lastSpeech.audio }); }, [lastSpeech?.id, lastSpeech?.status]);
  const models = info?.models || [{ id: 'haiku', label: 'Haiku (fast)' }];
  const model = models.some((x) => x.id === d.model) ? d.model : info?.defaultModel || models[0].id;
  const target = targets.some((n) => n.id === d.target) ? d.target : '';
  const ctx = (d.ctxNodes || []).filter((id) => id !== target);
  const [freeing, setFreeing] = useState(false); const [gpuMsg, setGpuMsg] = useState('');
  const freeGpu = async () => {
    setFreeing(true); setGpuMsg('');
    try { const r = await api.voiceboxUnload(); setGpuMsg(r.ok ? (r.unloaded.length ? `Unloaded: ${r.unloaded.join(', ')}` : 'Nothing was loaded.') : r.error); }
    catch (e) { setGpuMsg(e.message); } finally { setFreeing(false); }
  };
  const go = async (spec) => { setErr(''); try { await startRun(node.id, spec); } catch (e) { setErr(e.message); } };
  const script = d.script || ''; const words = script.trim() ? script.trim().split(/\s+/).length : 0;
  const toggleCtx = (id) => update({ ctxNodes: ctx.includes(id) ? ctx.filter((x) => x !== id) : [...ctx, id] });

  return (<>
    <div className="muted small">Inputs: the Prompt, Context, Transcript and Skill nodes attached to this node (hover the dot at its bottom), plus the node you pick below.</div>

    <div className="grp">
      <div className="grp-t"><span>1</span> Script</div>
      <div className="field"><label>Narrate for this node</label>
        <select value={target} onChange={(e) => update({ target: e.target.value })}>
          <option value="">— none (only the attached Prompt / Context) —</option>
          {targets.map((n) => <option key={n.id} value={n.id}>{n.type === 'start' ? 'Start (shared by every node)' : nodeTitle(n)}</option>)}</select>
        <span className="fhelp">Uses that node’s own Prompt and Context, and fits its length.</span></div>
      {targets.length > 1 && <details className="ctx-nodes"><summary>Extra context from other nodes{ctx.length ? ` · ${ctx.length} selected` : ''}</summary>
        {targets.filter((n) => n.id !== target).map((n) => (<label key={n.id} className="check"><input type="checkbox" checked={ctx.includes(n.id)} disabled={!!d.own} onChange={() => toggleCtx(n.id)} /> {n.type === 'start' ? 'Start (shared by every node)' : nodeTitle(n)}</label>))}</details>}
      <div className="row">
        <select value={model} disabled={!!d.own} onChange={(e) => update({ model: e.target.value })} title="Model that writes the script (Claude)">{models.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        <button className="primary grow" disabled={writing || !!d.own} onClick={() => go({ kind: 'narration', node: node.id, target, model, extraNodes: ctx })}>{writing ? 'Writing…' : script.trim() ? '✍ Rewrite script' : '✍ Write script'}</button>
      </div>
      <label className="check"><input type="checkbox" checked={!!d.own} onChange={(e) => update({ own: e.target.checked })} /> Paste my own narration (skip Claude)</label>
      <div className="field"><label><span>Narration script</span>{words ? <em className="count">{words} words</em> : null}</label>
        <textarea rows={8} value={script} disabled={!d.own} placeholder={d.own ? 'Paste your narration here…' : 'Write it with Claude, or tick “Paste my own narration” to type or paste one.'} onChange={(e) => update({ script: e.target.value })} /></div>
    </div>

    <div className="grp">
      <div className="grp-t"><span>2</span> Voice &amp; output</div>
      <div className="field"><label>Name of the generated media</label>
        <input value={d.mediaName || ''} maxLength={120} placeholder="e.g. Lesson 1 narration (empty = automatic name)" onChange={(e) => update({ mediaName: e.target.value })} title="The audio is saved in Files → Media with this name. If it already exists, a number is added instead of overwriting it." /></div>
      <div className="row">
        <select value={d.profile || ''} onChange={(e) => update({ profile: e.target.value })} title="Voicebox voice profile" disabled={!vb?.ok}>
          <option value="">Default voice</option>{(vb?.profiles || []).map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}</select>
        <button className="accent2 grow" disabled={!script.trim() || speaking} onClick={() => go({ kind: 'speech', node: node.id, profile: d.profile || '', importAudio: d.import !== false, unloadAfter: !!d.unloadAfter, fileName: (d.mediaName || '').trim(), text: script.trim() })}>{speaking ? 'Speaking…' : '🔊 Generate speech'}</button>
      </div>
      <label className="check"><input type="checkbox" checked={d.import !== false} onChange={(e) => update({ import: e.target.checked })} /> Import the audio into project files (Files → Media)</label>
    </div>

    <div className="grp">
      <div className="grp-t">GPU memory</div>
      <label className="check" title="Voicebox keeps its model in GPU memory until told otherwise, which makes Parakeet and other GPU tools fall back to the slow CPU. It reloads automatically (a few seconds) on the next speech."><input type="checkbox" checked={!!d.unloadAfter} onChange={(e) => update({ unloadAfter: e.target.checked })} /> Free GPU memory after speaking (unload the model)</label>
      <div className="row"><button className="mini" disabled={freeing} onClick={freeGpu}>{freeing ? 'Unloading…' : '🧹 Free GPU memory now'}</button>{gpuMsg && <span className="muted small">{gpuMsg}</span>}</div>
    </div>

    {vb && !vb.ok && <div className="hint">Voicebox is not reachable ({vb.url}). Start it, then <a onClick={loadVb}>retry</a>.</div>}
    {err && <div className="err">{err}</div>}
    {(lastScript || lastSpeech) && <div className="chips">
      {lastScript && <a className="chip-run" onClick={() => openRun(lastScript.id)}>Script · {lastScript.status}</a>}
      {lastSpeech && <a className="chip-run" onClick={() => openRun(lastSpeech.id)}>Speech · {lastSpeech.status}</a>}
      {lastSpeech?.audio && <span className="muted small ellipsis">{lastSpeech.audio.split('/').pop()}</span>}</div>}
    {lastSpeech?.audio && <audio className="audio-el" controls src={`/media/${lastSpeech.projectId}/${lastSpeech.audio}`} />}
  </>);
}
