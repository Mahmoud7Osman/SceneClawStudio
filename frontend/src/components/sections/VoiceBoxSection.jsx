import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import Modal from '../Modal.jsx';
import { api, mediaUrl } from '../../lib/api.js';
import { OPT_PREFIX } from '../../lib/graph.js';

// The VoiceBox tool node: speaks the script on its Script input (a Variable fed by a Script Writer, a webhook field or an MCP parameter)
// or the one typed here, and imports the audio into the project files. All settings live in the node (saved with the project).
export default function VoiceBoxSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {};
  const [vb, setVb] = useState(null); const [err, setErr] = useState('');
  const loadVb = () => api.voiceboxProfiles().then(setVb).catch((e) => setVb({ ok: false, error: e.message, profiles: [] }));
  useEffect(() => { loadVb(); }, []);
  const mine = (runs || []).filter((r) => r.node === node.id);
  const speaking = mine.some((r) => r.kind === 'speech' && r.status === 'running');
  const lastSpeech = mine.find((r) => r.kind === 'speech');
  useEffect(() => { if (lastSpeech?.status === 'done' && lastSpeech.audio && d.audio !== lastSpeech.audio) update({ audio: lastSpeech.audio }); }, [lastSpeech?.id, lastSpeech?.status]);
  const [freeing, setFreeing] = useState(false); const [gpuMsg, setGpuMsg] = useState('');
  const freeGpu = async () => {
    setFreeing(true); setGpuMsg('');
    try { const r = await api.voiceboxUnload(); setGpuMsg(r.ok ? (r.unloaded.length ? `Unloaded: ${r.unloaded.join(', ')}` : 'Nothing was loaded.') : r.error); }
    catch (e) { setGpuMsg(e.message); } finally { setFreeing(false); }
  };
  const go = async (spec) => { setErr(''); try { await startRun(node.id, spec); } catch (e) { setErr(e.message); } };
  const isCustom = (vb?.profiles || []).find((p) => p.name === d.profile)?.engine === 'qwen_custom_voice';
  const [presets, setPresets] = useState(null); const [pName, setPName] = useState(''); const [pGlobal, setPGlobal] = useState(false); const [pErr, setPErr] = useState('');
  const openPresets = () => { setPErr(''); setPName(''); setPresets([]); api.speechInstructions(project.id).then((r) => setPresets(r.items || [])).catch((e) => setPErr(e.message)); };
  const reloadPresets = () => api.speechInstructions(project.id).then((r) => setPresets(r.items || []));
  const savePreset = async () => { setPErr(''); try { await api.saveSpeechInstruction({ project: project.id, name: pName, text: d.instruct || '', global: pGlobal }); setPName(''); await reloadPresets(); } catch (e) { setPErr(e.message); } };
  const delPreset = async (x) => { setPErr(''); try { await api.deleteSpeechInstruction({ project: project.id, name: x.name, scope: x.scope }); await reloadPresets(); } catch (e) { setPErr(e.message); } };
  const script = d.script || ''; const words = script.trim() ? script.trim().split(/\s+/).length : 0;
  // the Script input: what is wired to it (its value lands in data.script; typing here would be overwritten, so it is read-only then)
  const feed = project.edges.find((e) => e.target === node.id && e.targetHandle === `${OPT_PREFIX}script`);
  const feeder = feed && project.nodes.find((n) => n.id === feed.source);
  const writer = feeder?.type === 'variable' && project.edges.map((e) => (e.target === feeder.id && e.targetHandle === 'input' ? project.nodes.find((n) => n.id === e.source) : null)).find((n) => n?.type === 'scriptwriter');

  return (<>
    <div className="grp">
      <div className="grp-t"><span>1</span> Script</div>
      <div className="muted small">{feeder
        ? <>From its <b>Script</b> input: {feeder.data?.title || feeder.type}{writer ? <> (written by {writer.data?.title || 'Script Writer'})</> : null}.</>
        : <>Wire a Script Writer’s Variable (give) to the <b>Script</b> input on the left, or type the script here.</>}</div>
      <div className="field"><label><span>Script</span>{words ? <em className="count">{words} words</em> : null}</label>
        <textarea rows={8} value={script} readOnly={!!feeder} placeholder={feeder ? 'Waiting for the script…' : 'Type or paste the narration to speak…'} onChange={(e) => update({ script: e.target.value })} /></div>
    </div>

    <div className="grp">
      <div className="grp-t"><span>2</span> Voice &amp; output</div>
      <div className="field"><label>Name of the generated media</label>
        <input value={d.mediaName || ''} maxLength={120} placeholder="e.g. Lesson 1 narration (empty = automatic name)" onChange={(e) => update({ mediaName: e.target.value })} title="The audio is saved in Files → Media with this name. If it already exists, a number is added instead of overwriting it." /></div>
      <div className="row">
        <select value={d.profile || ''} onChange={(e) => update({ profile: e.target.value })} title="Voicebox voice profile" disabled={!vb?.ok}>
          <option value="">Default voice</option>{(vb?.profiles || []).map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
          {d.profile && !(vb?.profiles || []).some((p) => p.name === d.profile) && <option value={d.profile}>{d.profile}{vb?.ok ? ' (not in Voicebox)' : ''}</option>}{/* the saved voice is what gets sent: show it even while Voicebox is down */}</select>
        <button className="accent2 grow" disabled={!script.trim() || speaking} onClick={() => go({ kind: 'speech', node: node.id, profile: d.profile || '', importAudio: d.import !== false, instruct: isCustom ? (d.instruct || '').trim() : '', unloadAfter: d.unloadAfter !== false, deleteAfter: d.deleteAfter !== false && d.import !== false, fileName: (d.mediaName || '').trim(), text: script.trim() })}>{speaking ? 'Speaking…' : <><Icon name="volume" /> Generate speech</>}</button>
      </div>
      {isCustom && <div className="field"><label>Tone / emotion <em className="count">Qwen CustomVoice</em></label>
        <input value={d.instruct || ''} maxLength={500} placeholder="e.g. warm and excited, speaking slowly (empty = neutral)" onChange={(e) => update({ instruct: e.target.value })} title="Style instruction sent to Qwen CustomVoice. Only used with CustomVoice voices." />
        <button className="mini" onClick={openPresets}><Icon name="pen" /> Saved Speech Instructions</button></div>}
      <label className="check"><input type="checkbox" checked={d.import !== false} onChange={(e) => update({ import: e.target.checked })} /> Import the audio into project files (Files → Media)</label>
    </div>

    <div className="grp">
      <div className="grp-t">GPU memory</div>
      <label className="check" title="After the audio is downloaded into the project, remove it from Voicebox's own storage (History). Needs 'import' on; nothing is deleted if the download fails."><input type="checkbox" disabled={d.import === false} checked={d.deleteAfter !== false && d.import !== false} onChange={(e) => update({ deleteAfter: e.target.checked })} /> Delete from Voicebox storage once downloaded</label>
      <label className="check" title="Voicebox keeps its model in GPU memory until told otherwise, which makes transcription and other GPU tools fall back to the slow CPU. It reloads automatically (a few seconds) on the next speech."><input type="checkbox" checked={d.unloadAfter !== false} onChange={(e) => update({ unloadAfter: e.target.checked })} /> Free GPU memory after speaking (unload the model)</label>
      <div className="row"><button className="mini" disabled={freeing} onClick={freeGpu}>{freeing ? 'Unloading…' : <><Icon name="refresh" /> Free GPU memory now</>}</button>{gpuMsg && <span className="muted small">{gpuMsg}</span>}</div>
    </div>

    {presets && <Modal title="Saved Speech Instructions" onClose={() => setPresets(null)}>
      <div className="field"><label>Save the current instruction</label>
        <div className="muted small">{(d.instruct || '').trim() || 'Type a tone / emotion in the node first.'}</div>
        <div className="row"><input value={pName} maxLength={80} placeholder="Name, e.g. Excited teacher" onChange={(e) => setPName(e.target.value)} />
          <button className="primary" disabled={!pName.trim() || !(d.instruct || '').trim()} onClick={savePreset}>Save</button></div>
        <label className="check"><input type="checkbox" checked={pGlobal} onChange={(e) => setPGlobal(e.target.checked)} /> Global (available in every project)</label></div>
      {pErr && <div className="err">{pErr}</div>}
      <div className="field"><label>Your presets</label>
        {presets.length === 0 && <div className="muted small">None saved yet.</div>}
        {presets.map((x) => <div className="row" key={x.scope + x.name}>
          <button className="grow" title={x.text} onClick={() => { update({ instruct: x.text }); setPresets(null); }}>{x.name} <span className="muted small">· {x.scope === 'global' ? 'global' : 'this project'}</span></button>
          <button className="mini" title="Delete" onClick={() => delPreset(x)}><Icon name="x" /></button></div>)}</div>
    </Modal>}
    {vb && !vb.ok && <div className="hint">Voicebox is not reachable{vb.url || vb.error ? ` (${vb.url || vb.error})` : ''}. Start it, then <a onClick={loadVb}>retry</a>.</div>}
    {err && <div className="err">{err}</div>}
    {lastSpeech && <div className="chips">
      <a className="chip-run" onClick={() => openRun(lastSpeech.id)}>Speech · {lastSpeech.status}</a>
      {lastSpeech.audio && <span className="muted small ellipsis">{lastSpeech.audio.split('/').pop()}</span>}</div>}
    {lastSpeech?.audio && <audio className="audio-el" controls src={mediaUrl(lastSpeech.projectId, lastSpeech.audio)} />}
  </>);
}
