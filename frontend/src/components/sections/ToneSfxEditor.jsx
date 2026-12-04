import React, { useEffect, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { api } from '../../lib/api.js';
import { bumpFiles } from '../../lib/hooks.js';
import { toast } from '../../lib/notify.jsx';
import { SYNTHS, OSC_TYPES, NOISE_TYPES, FILTER_TYPES, RANGES, PRESETS, normTone, renderTone, toWav, toneLength } from '../../lib/toneSfx.js';

const Rng = ({ label, k, value, onChange }) => { const [min, max, step, unit] = RANGES[k]; const v = Math.round(value * 1000) / 1000;
  return (<label>{label}: {v}{unit}<input type="range" {...{ min, max, step, value }} onChange={(e) => onChange(+e.target.value)} /></label>); };
const Sel = ({ label, value, options, onChange }) => (<label>{label}<select value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o}>{o}</option>))}</select></label>);

// Tone.js sound editor for the SFX node: every setting is saved on the node (data.tone); "Save as the sound" renders it to a WAV in Assets
// and points the node's single-sound file at it.
export default function ToneSfxEditor({ project, node, update }) {
  const d = node.data; const t = normTone(d.tone); const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const audio = useRef(null);
  const url = useRef(null); const drop = () => { audio.current?.pause(); if (url.current) URL.revokeObjectURL(url.current); url.current = null; }; // one preview blob at a time, freed when replaced or the panel closes
  useEffect(() => drop, []);
  const set = (patch) => update({ tone: { ...t, ...patch } });
  const setFx = (k, patch) => update({ tone: { ...t, [k]: { ...t[k], ...patch } } });
  const dirty = d.toneSaved !== JSON.stringify(t);
  const render = async () => toWav(await renderTone(t), t.normalize);
  const preview = async () => {
    setErr(''); setBusy('preview');
    try { const w = await render(); drop(); url.current = URL.createObjectURL(w.blob); audio.current = new Audio(url.current); await audio.current.play(); }
    catch (e) { setErr(e.message); } finally { setBusy(''); }
  };
  const save = async () => {
    setErr(''); setBusy('save');
    try {
      const w = await render(); const name = `tonejs-${node.id.replace(/[^\w-]/g, '')}-${Date.now().toString(36)}.wav`;
      await api.upload(project.id, 'assets', new File([w.blob], name, { type: 'audio/wav' }));
      // the previous WAV is kept: undo brings back a node that points at it
      update({ file: `assets/${name}`, toneFile: `assets/${name}`, toneSaved: JSON.stringify(t), atSec: d.atSec ?? 0, volume: d.volume ?? 1 });
      bumpFiles(); toast('Tone.js sound saved', `${name} · ${w.durationSec.toFixed(2)}s — in Files → Assets.`);
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };
  const synth = t.synth; const hasOsc = ['synth', 'am', 'fm', 'membrane'].includes(synth); const tonal = synth !== 'noise';
  return (<>
    <label>Start from a preset<select value="" onChange={(e) => e.target.value && update({ tone: normTone(PRESETS[e.target.value]) })}><option value="">— pick a preset —</option>{Object.keys(PRESETS).map((k) => <option key={k}>{k}</option>)}</select></label>
    <Sel label="Sound source (Tone.js instrument)" value={synth} options={Object.entries(SYNTHS)} onChange={(v) => set({ synth: v })} />
    {tonal && <div className="row"><label className="grow">Note<input value={t.note} placeholder="C5" onChange={(e) => set({ note: e.target.value })} /></label>
      {synth !== 'pluck' && synth !== 'membrane' && <label className="grow">Glide to <span className="muted small">(optional)</span><input value={t.glideTo} placeholder="e.g. C6" onChange={(e) => set({ glideTo: e.target.value })} /></label>}</div>}
    {tonal && <div className="muted small">Notes like C4, F#3, Bb5. A glide makes risers (low → high) and lasers (high → low).</div>}
    <Rng label="Note length" k="noteSec" value={t.noteSec} onChange={(v) => set({ noteSec: v })} />
    {hasOsc && <Sel label="Waveform" value={t.osc} options={OSC_TYPES} onChange={(v) => set({ osc: v })} />}
    {synth === 'noise' && <Sel label="Noise colour" value={t.noiseType} options={NOISE_TYPES} onChange={(v) => set({ noiseType: v })} />}
    {(synth === 'am' || synth === 'fm' || synth === 'metal') && <Rng label="Harmonicity" k="harmonicity" value={t.harmonicity} onChange={(v) => set({ harmonicity: v })} />}
    {(synth === 'fm' || synth === 'metal') && <Rng label="Modulation index" k="modulationIndex" value={t.modulationIndex} onChange={(v) => set({ modulationIndex: v })} />}
    {synth === 'membrane' && <><Rng label="Pitch drop time" k="pitchDecay" value={t.pitchDecay} onChange={(v) => set({ pitchDecay: v })} /><Rng label="Pitch drop range" k="octaves" value={t.octaves} onChange={(v) => set({ octaves: v })} /></>}
    {synth === 'metal' && <><Rng label="Octaves" k="octaves" value={t.octaves} onChange={(v) => set({ octaves: v })} /><Rng label="Resonance" k="resonance" value={t.resonance} onChange={(v) => set({ resonance: v })} /></>}
    {synth === 'pluck' && <><Rng label="Attack noise" k="attackNoise" value={t.attackNoise} onChange={(v) => set({ attackNoise: v })} /><Rng label="Dampening" k="dampening" value={t.dampening} onChange={(v) => set({ dampening: v })} /><Rng label="String resonance" k="pluckResonance" value={t.pluckResonance} onChange={(v) => set({ pluckResonance: v })} /></>}

    <details><summary>Envelope (shape over time)</summary>
      {synth !== 'pluck' && <><Rng label="Attack" k="attack" value={t.attack} onChange={(v) => set({ attack: v })} /><Rng label="Decay" k="decay" value={t.decay} onChange={(v) => set({ decay: v })} />{synth !== 'metal' && <Rng label="Sustain" k="sustain" value={t.sustain} onChange={(v) => set({ sustain: v })} />}</>}
      <Rng label="Release" k="release" value={t.release} onChange={(v) => set({ release: v })} />
    </details>
    <details open={t.filter.on}><summary>Filter {t.filter.on ? '· on' : ''}</summary>
      <label className="check"><input type="checkbox" checked={t.filter.on} onChange={(e) => setFx('filter', { on: e.target.checked })} /> Use a filter</label>
      {t.filter.on && <><Sel label="Type" value={t.filter.type} options={FILTER_TYPES} onChange={(v) => setFx('filter', { type: v })} />
        <Rng label="Frequency" k="filterFreq" value={t.filter.freq} onChange={(v) => setFx('filter', { freq: v })} /><Rng label="Resonance (Q)" k="filterQ" value={t.filter.Q} onChange={(v) => setFx('filter', { Q: v })} />
        <label>Sweep to: {t.filter.sweepTo > 0 ? `${t.filter.sweepTo} Hz` : 'off'}<input type="range" min="0" max="16000" step="50" value={t.filter.sweepTo} onChange={(e) => setFx('filter', { sweepTo: +e.target.value })} /></label></>}
    </details>
    <details open={['reverb', 'delay', 'chorus', 'distortion', 'bitcrusher', 'tremolo'].some((k) => t[k].on)}><summary>Effects</summary>
      <label className="check"><input type="checkbox" checked={t.reverb.on} onChange={(e) => setFx('reverb', { on: e.target.checked })} /> Reverb</label>
      {t.reverb.on && <><Rng label="Decay" k="reverbDecay" value={t.reverb.decay} onChange={(v) => setFx('reverb', { decay: v })} /><Rng label="Pre-delay" k="reverbPreDelay" value={t.reverb.preDelay} onChange={(v) => setFx('reverb', { preDelay: v })} /><Rng label="Mix (wet)" k="wet" value={t.reverb.wet} onChange={(v) => setFx('reverb', { wet: v })} /></>}
      <label className="check"><input type="checkbox" checked={t.delay.on} onChange={(e) => setFx('delay', { on: e.target.checked })} /> Delay (echo)</label>
      {t.delay.on && <><Rng label="Time" k="delayTime" value={t.delay.time} onChange={(v) => setFx('delay', { time: v })} /><Rng label="Feedback" k="delayFeedback" value={t.delay.feedback} onChange={(v) => setFx('delay', { feedback: v })} /><Rng label="Mix (wet)" k="wet" value={t.delay.wet} onChange={(v) => setFx('delay', { wet: v })} /></>}
      <label className="check"><input type="checkbox" checked={t.chorus.on} onChange={(e) => setFx('chorus', { on: e.target.checked })} /> Chorus</label>
      {t.chorus.on && <><Rng label="Rate" k="chorusFreq" value={t.chorus.freq} onChange={(v) => setFx('chorus', { freq: v })} /><Rng label="Delay" k="chorusDelay" value={t.chorus.delayTime} onChange={(v) => setFx('chorus', { delayTime: v })} /><Rng label="Depth" k="depth" value={t.chorus.depth} onChange={(v) => setFx('chorus', { depth: v })} /><Rng label="Mix (wet)" k="wet" value={t.chorus.wet} onChange={(v) => setFx('chorus', { wet: v })} /></>}
      <label className="check"><input type="checkbox" checked={t.distortion.on} onChange={(e) => setFx('distortion', { on: e.target.checked })} /> Distortion</label>
      {t.distortion.on && <><Rng label="Amount" k="distortion" value={t.distortion.amount} onChange={(v) => setFx('distortion', { amount: v })} /><Rng label="Mix (wet)" k="wet" value={t.distortion.wet} onChange={(v) => setFx('distortion', { wet: v })} /></>}
      <label className="check"><input type="checkbox" checked={t.bitcrusher.on} onChange={(e) => setFx('bitcrusher', { on: e.target.checked })} /> Bit crusher (retro)</label>
      {t.bitcrusher.on && <><Rng label="Bits" k="bits" value={t.bitcrusher.bits} onChange={(v) => setFx('bitcrusher', { bits: v })} /><Rng label="Mix (wet)" k="wet" value={t.bitcrusher.wet} onChange={(v) => setFx('bitcrusher', { wet: v })} /></>}
      <label className="check"><input type="checkbox" checked={t.tremolo.on} onChange={(e) => setFx('tremolo', { on: e.target.checked })} /> Tremolo</label>
      {t.tremolo.on && <><Rng label="Rate" k="tremFreq" value={t.tremolo.freq} onChange={(v) => setFx('tremolo', { freq: v })} /><Rng label="Depth" k="depth" value={t.tremolo.depth} onChange={(v) => setFx('tremolo', { depth: v })} /></>}
    </details>
    <details><summary>Output</summary>
      <Rng label="Level" k="volumeDb" value={t.volumeDb} onChange={(v) => set({ volumeDb: v })} />
      <label className="check"><input type="checkbox" checked={t.normalize} onChange={(e) => set({ normalize: e.target.checked })} /> Normalise (make it as loud as possible without clipping)</label>
    </details>
    <div className="row">
      <button className="grow" disabled={!!busy} onClick={preview}>{busy === 'preview' ? 'Rendering…' : <><Icon name="play" /> Preview</>}</button>
      <button className="primary grow" disabled={!!busy} onClick={save}>{busy === 'save' ? 'Saving…' : <><Icon name="save" /> Save as the sound</>}</button>
    </div>
    <div className="muted small">About {toneLength(t).toFixed(2)}s long. {d.file ? (dirty ? <><Icon name="alert" /> Changed since it was saved: press “Save as the sound” to use the new version in the video.</> : <><Icon name="check" /> Saved: {d.file.split('/').pop()}</>) : 'Not saved yet: the node plays nothing until you save.'}</div>
    {err && <div className="err">{err}</div>}
  </>);
}
