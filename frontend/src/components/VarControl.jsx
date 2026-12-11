import React, { useEffect, useState } from 'react';
import { useFilesVersion } from '../lib/hooks.js';

// The values a locked Choice / any File variable may take (served live by the backend: voices, models, files that exist now…)
// `lockKey` = the input the Variable is locked to ON THE CANVAS (e.g. choice:models:webcontext): sent along, because a wire just drawn
// is not saved yet, and the server would otherwise answer from the saved project (not locked, no choices) and never be asked again.
export function useVarChoices(pid, id, sig, need, lockKey = '') {
  const [r, setR] = useState(null); const files = useFilesVersion(); const filesV = need ? files : 0;
  useEffect(() => {
    if (!need || !pid) { setR(null); return undefined; }
    let alive = true;
    const src = lockKey.startsWith('choice:') ? lockKey.slice(7) : lockKey.startsWith('file:') ? lockKey : '';
    fetch(`/api/projects/${encodeURIComponent(pid)}/variables/${encodeURIComponent(id)}/choices${src ? `?source=${encodeURIComponent(src)}` : ''}`).then((x) => x.json()).then((x) => alive && setR(x)).catch(() => alive && setR({ values: null }));
    return () => { alive = false; };
  }, [pid, id, sig, need, filesV]); // filesV: a file uploaded, renamed or deleted since shows up in a File Variable's list
  return r;
}

// The input for a Variable's value, by type. Used in the node itself (compact) and in the side panel.
export default function VarControl({ data, set, big }) {
  const type = data.type || 'text'; const v = data.value; const lockKey = data._lock?.key || '';
  const live = useVarChoices(data._pid, data._id, `${lockKey}|${(data.choices || []).join('\n')}`, type === 'file' || (type === 'choice' && !!data._lock), lockKey);
  const stop = (e) => e.stopPropagation();
  const common = { className: 'nodrag nowheel', onMouseDown: stop, onPointerDown: stop };
  if (type === 'boolean') { const on = v === true || v === 'true'; return (<label {...common} style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 10, cursor: 'pointer' }}><input type="checkbox" checked={on} onChange={(e) => set({ value: e.target.checked })} />{on ? 'True' : 'False'}</label>); }
  if (type === 'number') { const int = data._lock?.key === 'integer'; return <input {...common} type="number" step={int ? 1 : 'any'} value={v ?? ''} placeholder={int ? 'whole number' : 'number'} title={int ? 'Whole numbers only (it feeds an Arithmetic Operator)' : undefined} onChange={(e) => set({ value: int ? e.target.value.replace(/[.,eE].*$/, '') : e.target.value })} />; }
  if (type === 'choice' || type === 'file') {
    const list = (type === 'choice' && !data._lock ? (data.choices || []).filter(Boolean) : live?.values) || []; const cur = String(v ?? '');
    const known = !cur || list.includes(cur);
    return (<>
      <select {...common} value={cur} onChange={(e) => set({ value: e.target.value })}>
        <option value="">{live === null && (type === 'file' || data._lock) ? 'loading…' : list.length ? (type === 'file' ? 'choose a file…' : 'choose…') : type === 'file' ? 'no files yet' : 'no choices yet'}</option>
        {!known && <option value={cur}>{cur} (not in the list)</option>}
        {list.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
      {live?.note && big && <div className="muted small">{live.note}</div>}
    </>);
  }
  return big ? <textarea rows={3} value={v ?? ''} onChange={(e) => set({ value: e.target.value })} /> : <input {...common} type="text" value={v ?? ''} placeholder="text" onChange={(e) => set({ value: e.target.value })} />;
}
