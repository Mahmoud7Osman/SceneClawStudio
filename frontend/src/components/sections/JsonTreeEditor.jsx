import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { toast } from '../../lib/notify.jsx';
import './json-tree.css';

// Visual JSON editor: the user never sees braces or commas. It edits a JSON *text* (value / onChange), so it stores exactly what the code view shows.
// Features: collapsible tree, rename keys, per-node type (text / number / true-false / null / object / list), add children (incl. pasted JSON),
// duplicate, move up / down, delete, expand / collapse all, copy. String values are plain inputs, so $$placeholders$$ can be inserted at the cursor.
const TYPES = [['string', 'Text'], ['number', 'Number'], ['boolean', 'True/false'], ['null', 'Null'], ['object', 'Object'], ['array', 'List']];
// Lossless round trip: values the user does not touch must come back as they were written. JSON.parse + JSON.stringify would round big
// integers, turn 1.0 into 1 and move digit keys ("2", "10") ahead of the others, so the editor parses the text itself:
// - a number whose text JSON.stringify would not give back is kept as a Num (its exact text);
// - every object key is stored with the K prefix, so JavaScript keeps the written order (no key is integer-like any more).
class Num { constructor(raw) { this.raw = raw; } valueOf() { return Number(this.raw); } toString() { return this.raw; } }
const K = '\u0002'; const un = (k) => String(k).slice(K.length);
function parseJson(text) {
  JSON.parse(text); // throws with the usual message when the text is not JSON; below the text is known to be valid
  let i = 0; const ws = () => { while (' \t\n\r'.includes(text[i]) && i < text.length) i++; };
  const str = () => { const re = /"(?:[^"\\]|\\.)*"/y; re.lastIndex = i; const m = re.exec(text)[0]; i += m.length; return JSON.parse(m); };
  const val = () => {
    ws(); const c = text[i];
    if (c === '{') { i++; const o = {}; ws(); if (text[i] === '}') { i++; return o; } for (;;) { ws(); const k = str(); ws(); i++; o[K + k] = val(); ws(); if (text[i++] === ',') continue; return o; } }
    if (c === '[') { i++; const a = []; ws(); if (text[i] === ']') { i++; return a; } for (;;) { a.push(val()); ws(); if (text[i++] === ',') continue; return a; } }
    if (c === '"') return str();
    if (c === 't') { i += 4; return true; } if (c === 'f') { i += 5; return false; } if (c === 'n') { i += 4; return null; }
    const re = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y; re.lastIndex = i; const raw = re.exec(text)[0]; i += raw.length; const n = Number(raw);
    return String(n) === raw ? n : new Num(raw);
  };
  return val();
}
const toText = (v, ind = '') => { // pretty (2 spaces), or compact when ind is null
  if (v instanceof Num) return v.raw;
  const nl = ind == null ? '' : `\n${ind}  `; const end = ind == null ? '' : `\n${ind}`; const sub = ind == null ? null : `${ind}  `; const sep = ind == null ? ':' : ': ';
  if (Array.isArray(v)) return v.length ? `[${v.map((x) => nl + toText(x, sub)).join(',')}${end}]` : '[]';
  if (isBox(v)) { const e = Object.entries(v); return e.length ? `{${e.map(([k, x]) => `${nl}${JSON.stringify(un(k))}${sep}${toText(x, sub)}`).join(',')}${end}}` : '{}'; }
  return JSON.stringify(v);
};
const clone = (v) => (v instanceof Num ? v : Array.isArray(v) ? v.map(clone) : v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v); // structuredClone would turn a Num into a plain object
const typeOf = (v) => (v === null ? 'null' : v instanceof Num ? 'number' : Array.isArray(v) ? 'array' : typeof v);
const blank = (t) => ({ string: '', number: 0, boolean: false, null: null, object: {}, array: [] })[t];
const isBox = (v) => v !== null && typeof v === 'object' && !(v instanceof Num);
const pk = (p) => p.join('\u0001');
const uniqueKey = (o, base) => { if (!(K + base in o)) return K + base; let i = 2; while (`${K}${base}${i}` in o) i++; return `${K}${base}${i}`; }; // base unprefixed, result prefixed
const lastOf = (path) => path[path.length - 1]; const parentOf = (r, path) => at(r, path.slice(0, -1));
const at = (root, path) => path.reduce((o, k) => o[k], root);
const rebuild = (o, entries) => { for (const k of Object.keys(o)) delete o[k]; for (const [k, v] of entries) o[k] = v; };
const convert = (v, t) => {
  if (typeOf(v) === t) return v;
  if (v instanceof Num && t !== 'string') v = Number(v);
  if (t === 'string') return isBox(v) ? toText(v, null) : v === null ? '' : String(v);
  if (t === 'number') { const n = Number(v); return Number.isFinite(n) && !isBox(v) && v !== null && v !== '' ? n : 0; }
  if (t === 'boolean') return isBox(v) ? true : !!v && v !== 'false' && v !== '0';
  if (t === 'array') return Array.isArray(v) ? v : isBox(v) ? Object.values(v) : [];
  if (t === 'object') return Array.isArray(v) ? Object.fromEntries(v.map((x, i) => [`${K}item${i + 1}`, x])) : isBox(v) ? v : {};
  return null;
};
const summary = (v) => (Array.isArray(v) ? `${v.length} item${v.length === 1 ? '' : 's'}` : `${Object.keys(v).length} key${Object.keys(v).length === 1 ? '' : 's'}`);
const allBoxes = (v, p = [], out = []) => { if (isBox(v)) { out.push(pk(p)); for (const [k, c] of Object.entries(v)) allBoxes(c, [...p, k], out); } return out; };

function AutoText({ value, onChange, onFocus, placeholder }) {
  const ref = useRef();
  useEffect(() => { const el = ref.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 220)}px`; } }, [value]);
  return <textarea ref={ref} className="jt-text" rows={1} spellCheck={false} value={value} placeholder={placeholder} onFocus={onFocus} onChange={(e) => onChange(e.target.value)} />;
}
function NumInput({ value, onChange }) {
  const [draft, setDraft] = useState(String(value)); useEffect(() => { if (Number(draft) !== Number(value)) setDraft(String(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return <input className="jt-num" inputMode="decimal" spellCheck={false} value={draft} onChange={(e) => { setDraft(e.target.value); const n = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(n); }} onBlur={() => setDraft(String(value))} />;
}
function KeyInput({ name, taken, onRename, autoFocus }) {
  const [draft, setDraft] = useState(name); const [bad, setBad] = useState(false); const ref = useRef(); const cancel = useRef(false);
  useEffect(() => setDraft(name), [name]);
  useEffect(() => { if (autoFocus && ref.current) { ref.current.focus(); ref.current.select(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => { if (cancel.current) { cancel.current = false; setDraft(name); return; } const k = draft.trim(); /* Esc: blur without renaming (draft is still the typed text in this closure) */ if (k === name) { setDraft(name); setBad(false); return; } if (!k || taken(k)) { setBad(true); setDraft(name); setTimeout(() => setBad(false), 1200); return; } onRename(k); };
  return <input ref={ref} style={{ width: `${Math.min(26, Math.max(5, draft.length + 2))}ch` }} className={`jt-key ${bad ? 'bad' : ''}`} title={bad ? 'Keys must be unique and not empty' : 'Key (click to rename)'} spellCheck={false} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); cancel.current = true; e.currentTarget.blur(); } }} />;
}

function AddRow({ onAdd }) {
  const [open, setOpen] = useState(false); const [paste, setPaste] = useState(null); const [err, setErr] = useState('');
  if (paste !== null) return (<div className="jt-addpaste">
    <textarea rows={4} spellCheck={false} autoFocus value={paste} placeholder={'Paste any JSON: {"a": 1}  [1, 2]  "text"  42'} onChange={(e) => { setPaste(e.target.value); setErr(''); }} />
    {err && <div className="whx-bad">{err}</div>}
    <div className="jt-chips"><button className="mini primary" onClick={() => { try { onAdd(parseJson(paste)); setPaste(null); setOpen(false); } catch (e) { setErr(e.message); } }}>Add this JSON</button><button className="mini ghost" onClick={() => { setPaste(null); setErr(''); }}>Cancel</button></div>
  </div>);
  if (!open) return <button className="jt-add" onClick={() => setOpen(true)}><Icon name="plus" size={12} /> Add</button>;
  return (<div className="jt-chips jt-addbar">
    {TYPES.map(([t, l]) => <button key={t} className={`jt-chip t-${t}`} onClick={() => { onAdd(blank(t)); setOpen(false); }}>{l}</button>)}
    <button className="jt-chip t-json" onClick={() => setPaste('')}>Paste JSON…</button>
    <button className="mini ghost" title="Close" onClick={() => setOpen(false)}><Icon name="x" size={12} /></button>
  </div>);
}

// Top level on purpose: a component defined inside the editor would be re-created on every render and lose input focus while typing.
function Node({ ctx, path, value: v, parentType, index, count }) {
  const { root, collapsed, toggle, ops, focusFor, justAdded } = ctx;
  const t = typeOf(v); const box = isBox(v); const shut = box && collapsed.has(pk(path)); const key = path.length ? (parentType === 'object' ? un(lastOf(path)) : String(lastOf(path))) : '';
  const sibs = parentType === 'object' ? Object.keys(at(root, path.slice(0, -1))).map(un) : [];
  return (<div className="jt-node">
    <div className={`jt-head t-${t}`}>
      {box ? <button className={`jt-caret ${shut ? '' : 'open'}`} title={shut ? 'Expand' : 'Collapse'} onClick={() => toggle(path)}><Icon name="chevron" size={12} /></button> : <span className="jt-caret sp" />}
      {parentType === 'object' ? <KeyInput name={key} autoFocus={justAdded.current === pk(path)} taken={(k) => sibs.includes(k)} onRename={(k) => ops.rename(path, K + k)} />
        : parentType === 'array' ? <span className="jt-idx" title="Position in the list">{index}</span> : <span className="jt-root">body</span>}
      <select className={`jt-type t-${t}`} value={t} title="Type of this value" onChange={(e) => ops.retype(path, e.target.value)}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      {box && <button className="jt-sum" title={shut ? 'Expand' : 'Collapse'} onClick={() => toggle(path)}>{summary(v)}</button>}
      <div className="jt-acts">
        {path.length > 0 && <>
          <button className="ghost mini" title="Move up" disabled={index === 0} onClick={() => ops.move(path, -1)}><Icon name="up" size={12} /></button>
          <button className="ghost mini" title="Move down" disabled={index === count - 1} onClick={() => ops.move(path, 1)}><Icon name="down" size={12} /></button>
          <button className="ghost mini" title="Duplicate" onClick={() => ops.duplicate(path)}><Icon name="copy" size={12} /></button>
          <button className="ghost mini danger-text" title="Delete" onClick={() => ops.remove(path)}><Icon name="trash" size={12} /></button></>}
      </div>
    </div>
    {!box && <div className="jt-body">
      {t === 'string' && <AutoText value={v} placeholder="text, with $$placeholders$$" onFocus={focusFor ? focusFor((nv) => ops.set(path, nv)) : undefined} onChange={(nv) => ops.set(path, nv)} />}
      {t === 'number' && <NumInput value={v} onChange={(n) => ops.set(path, n)} />}
      {t === 'boolean' && <label className="jt-bool"><input type="checkbox" checked={v} onChange={(e) => ops.set(path, e.target.checked)} /><span>{v ? 'true' : 'false'}</span></label>}
      {t === 'null' && <span className="jt-null">null</span>}
    </div>}
    {box && !shut && <div className="jt-kids">
      {Object.entries(v).map(([k, c], i, arr) => { const p = [...path, Array.isArray(v) ? i : k]; return <Node ctx={ctx} key={Array.isArray(v) ? `i${i}` : `k${k}`} path={p} value={c} parentType={t} index={i} count={arr.length} />; })}
      {!Object.keys(v).length && <div className="jt-empty">{t === 'array' ? 'Empty list' : 'Empty object'}</div>}
      <AddRow onAdd={(nv) => ops.add(path, nv)} />
    </div>}
  </div>);
}

export default function JsonTreeEditor({ value, onChange, focusFor, onOpenCode }) {
  const parsed = useMemo(() => { try { return { root: parseJson(String(value || '').trim() || '{}') }; } catch (e) { return { error: e.message }; } }, [value]);
  const rootRef = useRef(); rootRef.current = parsed.root;
  const [collapsed, setCollapsed] = useState(() => new Set()); const justAdded = useRef(null);
  if (parsed.error) return (<div className="whx-warn">The visual editor cannot read this JSON yet ({parsed.error}). Placeholders must be inside quotes here, e.g. <code>"$$project$$"</code>. <button className="mini" onClick={onOpenCode}>Fix it in the raw editor</button></div>);

  const commit = (r) => onChange(toText(r));
  const edit = (fn) => { justAdded.current = null; const r = clone(rootRef.current); const out = fn(r); commit(out === undefined ? r : out); };
  const ops = {
    set: (path, v) => edit((r) => { if (!path.length) return v; parentOf(r, path)[lastOf(path)] = v; }),
    retype: (path, t) => edit((r) => { const cur = at(r, path); const nv = convert(cur, t); if (!path.length) return nv; parentOf(r, path)[lastOf(path)] = nv; }),
    rename: (path, nk) => edit((r) => { const p = parentOf(r, path); const old = lastOf(path); rebuild(p, Object.entries(p).map(([k, v]) => [k === old ? nk : k, v])); }),
    remove: (path) => edit((r) => { const p = parentOf(r, path); if (Array.isArray(p)) p.splice(lastOf(path), 1); else delete p[lastOf(path)]; }),
    duplicate: (path) => edit((r) => {
      const p = parentOf(r, path); const k = lastOf(path); const copy = clone(p[k]);
      if (Array.isArray(p)) p.splice(k + 1, 0, copy);
      else { const nk = uniqueKey(p, `${un(k)}_copy`); rebuild(p, Object.entries(p).flatMap(([key, v]) => (key === k ? [[key, v], [nk, copy]] : [[key, v]]))); }
    }),
    move: (path, dir) => edit((r) => {
      const p = parentOf(r, path); const k = lastOf(path);
      if (Array.isArray(p)) { const j = k + dir; if (j < 0 || j >= p.length) return; [p[k], p[j]] = [p[j], p[k]]; }
      else { const e = Object.entries(p); const i = e.findIndex(([key]) => key === k); const j = i + dir; if (j < 0 || j >= e.length) return; [e[i], e[j]] = [e[j], e[i]]; rebuild(p, e); }
    }),
    add: (path, v) => edit((r) => { const box = at(r, path); if (Array.isArray(box)) { box.push(v); justAdded.current = null; } else { const k = uniqueKey(box, 'field'); box[k] = v; justAdded.current = pk([...path, k]); } }),
  };
  const toggle = (path) => setCollapsed((s) => { const n = new Set(s); const k = pk(path); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const root = parsed.root; const ctx = { root, collapsed, toggle, ops, focusFor, justAdded };

  return (<div className="jt">
    <div className="jt-bar">
      <button className="mini" onClick={() => setCollapsed(new Set())}>Expand all</button>
      <button className="mini" onClick={() => setCollapsed(new Set(allBoxes(root).filter((k) => k !== '')))}>Collapse all</button>
      <span className="grow" />
      <button className="mini" title="Copy the JSON text" onClick={() => navigator.clipboard?.writeText(toText(root)).then(() => toast('Copied', 'The JSON is on your clipboard.', 'info')).catch(() => {})}><Icon name="copy" size={12} /> Copy JSON</button>
    </div>
    <div className="jt-tree"><Node ctx={ctx} path={[]} value={root} parentType={null} index={0} count={1} /></div>
  </div>);
}
