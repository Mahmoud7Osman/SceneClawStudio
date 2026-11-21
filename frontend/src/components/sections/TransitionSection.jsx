import React from 'react';
import { TRANSITION_STYLES, transitionTitle } from '../../lib/graph.js';

const DIRS = ['from-left', 'from-right', 'from-top', 'from-bottom'];
const OPTION = { fade: 'Fade (crossfade)', slide: 'Slide', wipe: 'Wipe', flip: 'Flip', 'clock-wipe': 'Clock wipe', cut: 'Hard cut', custom: 'Custom Transition (agents design it)' };

// The title follows the chosen style ("Fade Transition", "Hard-cut Transition", "Custom Transition")
// until you type your own; ↺ goes back to automatic.
export default function TransitionSection({ node, update }) {
  const d = node.data; const style = d.style || 'fade'; const auto = d.titleAuto !== false;
  const shown = auto ? transitionTitle(style) : d.title || '';
  return (<>
    <label>Title
      <div className="row"><input className="grow" value={shown} onChange={(e) => update({ title: e.target.value, titleAuto: false })} />
        {!auto && <button className="mini" title="Use the automatic title" onClick={() => update({ title: transitionTitle(style), titleAuto: true })}>↺ auto</button>}</div>
    </label>
    <label>Style<select value={style} onChange={(e) => update({ style: e.target.value, ...(auto ? { title: transitionTitle(e.target.value) } : {}) })}>
      {TRANSITION_STYLES.map(([v]) => <option key={v} value={v}>{OPTION[v]}</option>)}</select></label>
    {style === 'custom' && <div className="hint info small">Custom: attach a <b>Prompt</b> node describing the transition. The agents design it as an overlay on the cut.</div>}
    {['slide', 'wipe'].includes(style) && <label>Direction<select value={d.direction || 'from-right'} onChange={(e) => update({ direction: e.target.value })}>{DIRS.map((x) => <option key={x}>{x}</option>)}</select></label>}
    {style !== 'cut' && <label>Duration: {d.durationSec ?? 1}s<input type="range" min="0.2" max="3" step="0.1" value={d.durationSec ?? 1} onChange={(e) => update({ durationSec: +e.target.value })} /></label>}
    <div className="hint info small">Place this node between two video nodes: connect Video → Transition → Video. The transition overlaps the end of the first and the start of the second.</div>
  </>);
}
