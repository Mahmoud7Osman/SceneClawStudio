import React, { useEffect, useState } from 'react';
import { useFilesVersion } from '../lib/hooks.js';
import { parseRules, rulesJson, parseItems, itemsJson } from '../lib/graph.js';
import Icon from './Icon.jsx';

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

// A Map Variable: replacement rules, key → value, in order (the String Transformer applies them). In the node: a summary; in the side panel (big): the rows.
function MapControl({ value, set, big, common }) {
  const rules = parseRules(value); const [paste, setPaste] = useState('');
  const save = (list) => set({ value: rulesJson(list) });
  const edit = (i, patch) => save(rules.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const used = rules.filter((r) => r.key).length;
  if (!big) return <div {...common} className="nodrag nowheel muted small" title="Edit the rules in the side panel">{used ? `${used} rule${used === 1 ? '' : 's'} · ${rules.filter((r) => r.key).slice(0, 2).map((r) => `${r.key} → ${r.value || '∅'}`).join(' · ').slice(0, 60)}` : 'no rules yet: edit them in the side panel'}</div>;
  // "key => value" lines (also → or a tab): many rules at once
  const addPasted = () => { const add = paste.split('\n').map((l) => { const m = /^(.*?)\s*(?:=>|→|\t)\s*(.*)$/.exec(l); return m && m[1].trim() ? { key: m[1].trim(), value: m[2] } : null; }).filter(Boolean); if (add.length) { save([...rules, ...add]); setPaste(''); } };
  return (<div>
    {rules.map((r, i) => (<div className="row" key={i} style={{ gap: 6, marginBottom: 6 }}>
      <input value={r.key} placeholder="text to find" onChange={(e) => edit(i, { key: e.target.value })} />
      <span className="muted">→</span>
      <input value={r.value} placeholder="replace with (empty = delete)" onChange={(e) => edit(i, { value: e.target.value })} />
      <button className="ghost mini" title="Remove this rule" onClick={() => save(rules.filter((_, k) => k !== i))}><Icon name="trash" /></button></div>))}
    <button className="add" onClick={() => save([...rules, { key: '', value: '' }])}><Icon name="plus" /> Add rule</button>
    <details className="ctx-nodes"><summary>Paste many rules</summary>
      <textarea rows={5} value={paste} placeholder={'Kubernetes => <|phoneme_start|>K UW2 B ER0 N EH1 T IY0 Z<|phoneme_end|>\nDr. => Doctor'} onChange={(e) => setPaste(e.target.value)} />
      <button className="mini" disabled={!paste.trim()} onClick={addPasted}>Add these rules</button>
      <div className="muted small">One rule per line: text to find, then <b>=&gt;</b>, then what to put instead.</div></details>
    <div className="muted small">{used} rule{used === 1 ? '' : 's'}. Rules are applied in one pass; where several match, the longest one wins.</div>
  </div>);
}

// A List Variable: text items in order, one per line in the side panel (blank lines are skipped). The List Iterator goes through them.
function ListControl({ value, set, big, common }) {
  const items = parseItems(value); const [txt, setTxt] = useState(items.join('\n'));
  useEffect(() => { if (itemsJson(txt.split('\n').filter((l) => l.trim() !== '')) !== itemsJson(items)) setTxt(items.join('\n')); }, [value]); // changed from outside (webhook, Set Value): show it
  if (!big) return <div {...common} className="nodrag nowheel muted small" title="Edit the items in the side panel">{items.length ? `${items.length} item${items.length === 1 ? '' : 's'} · ${items.slice(0, 3).join(' · ').slice(0, 60)}` : 'no items yet: edit them in the side panel'}</div>;
  return (<div>
    <textarea rows={8} value={txt} placeholder={'one item per line\nfirst\nsecond\nthird'} onChange={(e) => { setTxt(e.target.value); set({ value: itemsJson(e.target.value.split('\n').filter((l) => l.trim() !== '')) }); }} />
    <div className="muted small">{items.length} item{items.length === 1 ? '' : 's'}, one per line. Each is handed, in this order, to the Variable wired to a List Iterator's item input.</div>
  </div>);
}

// The input for a Variable's value, by type. Used in the node itself (compact) and in the side panel.
export default function VarControl({ data, set, big }) {
  const type = data.type || 'text'; const v = data.value; const lockKey = data._lock?.key || '';
  const live = useVarChoices(data._pid, data._id, `${lockKey}|${(data.choices || []).join('\n')}`, type === 'file' || (type === 'choice' && !!data._lock), lockKey);
  const stop = (e) => e.stopPropagation();
  const common = { className: 'nodrag nowheel', onMouseDown: stop, onPointerDown: stop };
  if (type === 'boolean') { const on = v === true || v === 'true'; return (<label {...common} style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 10, cursor: 'pointer' }}><input type="checkbox" checked={on} onChange={(e) => set({ value: e.target.checked })} />{on ? 'True' : 'False'}</label>); }
  if (type === 'list') return <ListControl value={v} set={set} big={big} common={common} />;
  if (type === 'map') return <MapControl value={v} set={set} big={big} common={common} />;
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
