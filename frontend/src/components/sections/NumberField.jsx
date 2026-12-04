import React, { useState } from 'react';

// Number input that lets you type freely ("", "0.", "12"): the node gets the number only once it is valid and within [min, max];
// anything else is clamped (or falls back to `empty`) when the field loses focus. Plain clamping on every keystroke snaps the text back while typing.
export default function NumberField({ value, onCommit, min = -Infinity, max = Infinity, empty, ...rest }) {
  const [draft, setDraft] = useState(null);
  const ok = (t) => t.trim() !== '' && Number.isFinite(+t) && +t >= min && +t <= max;
  return <input type="number" min={Number.isFinite(min) ? min : undefined} max={Number.isFinite(max) ? max : undefined} {...rest}
    value={draft ?? value ?? ''}
    onChange={(e) => { const t = e.target.value; setDraft(t); if (ok(t)) onCommit(+t); }}
    onBlur={() => { if (draft != null && !ok(draft)) onCommit(draft.trim() === '' || !Number.isFinite(+draft) ? empty : Math.min(max, Math.max(min, +draft))); setDraft(null); }} />;
}
