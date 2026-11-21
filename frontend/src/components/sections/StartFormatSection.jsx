import React from 'react';

const RATIOS = [['', 'Source', 'Same as the first video'], ['16:9', '16:9', 'Landscape (YouTube)'], ['9:16', '9:16', 'Vertical (Reels, Shorts)'], ['1:1', '1:1', 'Square'], ['4:5', '4:5', 'Portrait (feed)'], ['4:3', '4:3', 'Classic'], ['21:9', '21:9', 'Ultrawide']];
const SIZES = [[720, '720p'], [1080, '1080p'], [1440, '1440p'], [2160, '4K']];
const dims = (ratio, size) => { const [a, b] = ratio.split(':').map(Number); const even = (v) => Math.round(v / 2) * 2; return a >= b ? [even(size * a / b), size] : [size, even(size * b / a)]; };

// Start node: the video's aspect ratio and resolution (applies to the live preview and every render).
export default function StartFormatSection({ node, update }) {
  const d = node.data || {}; const ratio = d.ratio || ''; const size = [720, 1080, 1440, 2160].includes(+d.size) ? +d.size : 1080;
  const [w, h] = ratio ? dims(ratio, size) : [null, null];
  return (<>
    <div className="muted small">The shape of the whole video. Scenes are designed for it; footage with a different shape is letterboxed.</div>
    <div className="ratio-grid">{RATIOS.map(([v, label, hint]) => {
      const [a, b] = v ? v.split(':').map(Number) : [16, 9]; const k = 26 / Math.max(a, b);
      return (<button key={v || 'src'} className={`ratio-card ${ratio === v ? 'on' : ''}`} title={hint} onClick={() => update({ ratio: v || undefined })}>
        <span className="ratio-box" style={{ width: a * k, height: b * k, borderStyle: v ? 'solid' : 'dashed' }} /><b>{label}</b><small>{hint}</small></button>);
    })}</div>
    {ratio && <label>Resolution (short side)<select value={size} onChange={(e) => update({ size: +e.target.value })}>{SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}
    <div className="muted small">{ratio ? `Output: ${w}×${h}` : 'Output: the size of the first video (set in Settings → Render only for older projects).'}</div>
  </>);
}
