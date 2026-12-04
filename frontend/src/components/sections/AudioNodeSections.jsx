import React, { useState } from 'react';
import Icon from '../Icon.jsx';
import { useSfx, playPack, packLabel, DEFAULT_PACK } from '../../lib/sfx.js';
import { useAudioFiles } from '../../lib/audioFiles.js';
import { mediaUrl } from '../../lib/api.js';
import ToneSfxEditor from './ToneSfxEditor.jsx';
import { defaultTone } from '../../lib/toneSfx.js';
import { parentOf } from '../../lib/graph.js';
import { toast } from '../../lib/notify.jsx';

const pct = (v) => `${Math.round(v * 100)}%`;
function FilePick({ project, value, onChange }) {
  const files = useAudioFiles(project.id);
  const listen = () => { const a = new Audio(mediaUrl(project.id, value)); a.play().catch((e) => toast('Could not play', e.message, 'error')); setTimeout(() => a.pause(), 6000); };
  return (<>
    <div className="row"><select className="grow" value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">— choose an audio file —</option>{files.map((f) => <option key={f} value={f}>{f}</option>)}
      {value && !files.includes(value) && <option value={value}>{value} (missing)</option>}</select>
      {value && <button className="mini" onClick={listen} title="Listen (6s)"><Icon name="play" /></button>}</div>
    {!files.length && <div className="muted small">Upload audio to Assets or Global (Files tab) first.</div>}
  </>);
}
const Slider = ({ label, value, min = 0, max = 1, step = 0.05, onChange, fmt = pct }) => (
  <label>{label}: {fmt(value)}<input type="range" {...{ min, max, step, value }} onChange={(e) => onChange(+e.target.value)} /></label>);
const Fades = ({ d, update }) => (<div className="row">
  <label className="grow">Fade in (intro): {d.fadeInSec ?? 0}s<input type="range" min="0" max="10" step="0.5" value={d.fadeInSec ?? 0} onChange={(e) => update({ fadeInSec: +e.target.value })} /></label>
  <label className="grow">Fade out (outro): {d.fadeOutSec ?? 0}s<input type="range" min="0" max="10" step="0.5" value={d.fadeOutSec ?? 0} onChange={(e) => update({ fadeOutSec: +e.target.value })} /></label>
</div>);

// Background track: starts with the node it is attached to; fades in at the start and out at the end.
export function MusicSection({ project, node, update }) {
  const d = node.data;
  return (<>
    <FilePick project={project} value={d.file} onChange={(file) => update({ file })} />
    <Slider label="Volume" value={d.volume ?? 0.3} onChange={(volume) => update({ volume })} />
    <Slider label="Level while speech plays (ducking)" value={d.duck ?? 0.35} onChange={(duck) => update({ duck })} />
    <Fades d={d} update={update} />
    <label>Plays<select value={d.span || 'rest'} onChange={(e) => update({ span: e.target.value })}>
      <option value="rest">from this node to the end of the video</option><option value="node">only during this node</option></select></label>
    <div className="row">
      <label className="inline">Start after<input type="number" min="0" step="0.5" value={d.delaySec ?? 0} onChange={(e) => update({ delaySec: +e.target.value })} />s</label>
      <label className="check"><input type="checkbox" checked={d.loop !== false} onChange={(e) => update({ loop: e.target.checked })} /> Loop</label>
    </div>
    <div className="muted small">The track is lowered automatically while the source video's own audio plays.</div>
  </>);
}

// Sound Pack node: choose a PACK (Sensory UI by default, or uisfx). The agents choose the individual sounds from it and
// sync them to the motion. On Start it is shared by every node; on a video/transition node it applies to that node only.
export function SfxSection({ project, node, update }) {
  const d = node.data; const sfx = useSfx(); const [legacy, setLegacy] = useState(!!d.file);
  const par = parentOf(project.nodes, project.edges, node.id); const fixedOk = !par || par.type === 'video' || par.type === 'scene'; // a single file / Tone.js sound only plays under a Video node (never on Start or a Transition)
  const noPlay = !fixedOk && <div className="whx-warn">A single sound file or a Tone.js sound plays only when this node is attached to a <b>Video node</b>. Here (on {par?.type === 'start' ? 'Start' : 'a Transition'}) it never plays: <a onClick={() => { setLegacy(false); toPacks(); }}>use a sound pack</a>.</div>;
  const toPacks = () => update({ tone: undefined, toneSaved: undefined, toneFile: undefined, file: undefined, atSec: undefined, fadeInSec: undefined, fadeOutSec: undefined, pack: DEFAULT_PACK, volume: 0.5 });
  if (d.tone) return (<>
    <div className="hint small"><Icon name="sliders" /> <b>Tone.js sound</b>: you design one synthesized sound here (source, envelope, filter, effects). It plays at a fixed time in the node; the agents never see it. <a onClick={() => { setLegacy(false); toPacks(); }}>Use a sound pack instead</a> · {d.file ? <a onClick={() => update({ tone: undefined, toneSaved: undefined })}>Keep the file, stop editing</a> : <span className="muted">Save the sound below before you stop editing (nothing is saved yet)</span>}</div>
    {noPlay}
    <ToneSfxEditor project={project} node={node} update={update} />
    <label className="inline">Plays at<input type="number" min="0" step="0.1" value={d.atSec ?? 0} onChange={(e) => update({ atSec: +e.target.value })} />s into the node</label>
    <Slider label="Volume" value={d.volume ?? 1} onChange={(volume) => update({ volume })} />
    <Fades d={d} update={update} />
  </>);
  if (legacy || d.file) return (<>
    <div className="hint small">This node plays one specific sound file at a fixed time. The agents never see it. <a onClick={() => { update({ file: undefined, atSec: undefined, fadeInSec: undefined, fadeOutSec: undefined, pack: DEFAULT_PACK, volume: 0.5 }); setLegacy(false); }}>Switch to a sound pack</a> for agent-placed sounds.</div>
    {noPlay}
    <FilePick project={project} value={d.file} onChange={(file) => update({ file })} />
    <div className="muted small"><a onClick={() => update({ tone: defaultTone() })}><Icon name="sliders" /> Design this sound with Tone.js instead</a></div>
    <label className="inline">Plays at<input type="number" min="0" step="0.1" value={d.atSec ?? 0} onChange={(e) => update({ atSec: +e.target.value })} />s into the node</label>
    <Slider label="Volume" value={d.volume ?? 1} onChange={(volume) => update({ volume })} />
    <Fades d={d} update={update} />
  </>);
  if (!sfx?.available) return <div className="muted small">No sound library found. Run <code>node core/sfx/bake-sensory-ui.mjs</code> (Sensory UI) or <code>npm install uisfx</code> in core/.</div>;
  const pack = d.pack || DEFAULT_PACK; const groups = [...new Set(sfx.packs.map((p) => p.providerLabel))];
  return (<>
    <div className="muted small">Pick a sound pack. The agents choose the individual sounds from it and place them in sync with each motion graphic. {node.type === 'start' ? 'On Start, every node uses this pack.' : 'It applies to this node; a pack on Start is the default for the rest.'}</div>
    {groups.map((g) => (<div key={g}>
      <div className="menu-group">{g}</div>
      <div className="sfx-list">{sfx.packs.filter((p) => p.providerLabel === g).map((p) => (
        <div key={p.id} className={`skill-row ${pack === p.id ? 'on' : ''}`} onClick={() => update({ pack: p.id })} title={p.bestFor}>
          <button className="mini" title="Listen: tap → success → complete" onClick={(e) => { e.stopPropagation(); playPack(p.id); }}><Icon name="play" /></button>
          <span className="grow"><b>{p.label}</b> <span className="muted small">{p.description}</span></span>{pack === p.id && <span><Icon name="check" /></span>}</div>))}</div>
    </div>))}
    <Slider label="Default loudness" value={d.volume ?? 0.5} onChange={(volume) => update({ volume })} />
    <div className="muted small">Sounds come from {packLabel(sfx, pack)}.{fixedOk && <> <a onClick={() => setLegacy(true)}>Use a single sound file instead</a> · <a onClick={() => update({ tone: defaultTone(), pack: undefined, volume: 1 })}><Icon name="sliders" /> Design a sound with Tone.js</a></>}</div>
  </>);
}
