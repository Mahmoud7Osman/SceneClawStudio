import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { diffLines } from '../lib/diff.js';
import Modal from './Modal.jsx';
import { toast } from '../lib/notify.jsx';

// Scene versions for one node: every Remotion Agent result is kept; view/diff against current, restore.
export default function VersionsSection({ project, node, runsSig, onRestored }) {
  const [list, setList] = useState([]); const [view, setView] = useState(null); const [busy, setBusy] = useState(false);
  const load = () => api.versions(project.id, node.id).then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, [project.id, node.id, runsSig]);
  const open = async (v) => {
    try {
      const [{ code }, { code: current }] = await Promise.all([api.version(project.id, node.id, v.id), api.scene(project.id, node.id)]);
      setView({ v, code, current: current || '' });
    } catch (e) { toast('Could not open the version', e.message, 'error'); }
  };
  const restore = async (v) => {
    if (!confirm(`Restore version ${v.n}? The current scene is kept in history.`)) return;
    setBusy(true);
    try { await api.restoreVersion(project.id, node.id, v.id); onRestored?.(); toast(`Restored version ${v.n}`, 'Re-render the node or check the live preview.'); setView(null); load(); }
    catch (e) { toast('Restore failed', e.message, 'error'); } finally { setBusy(false); }
  };
  if (!list.length) return <div className="muted small">No versions yet — they appear after {node.data?.engine === 'hyperframes' ? 'the Hyperframe Agent writes this node\'s composition' : 'the Remotion Agent writes this node\'s scene'}.</div>;
  const current = list[0]?.id;
  return (<>
    <ul className="cards">{list.map((v) => (<li key={v.id}>
      <b className="small">v{v.n}</b><span className="grow small" title={v.note}>{v.note || v.source}</span>
      <span className="muted small">{new Date(v.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
      <button className="mini" onClick={() => open(v)}>{v.id === current ? 'view' : 'diff'}</button>
      {v.id !== current && <button className="mini" disabled={busy} onClick={() => restore(v)}>restore</button>}
    </li>))}</ul>
    {view && <Modal wide title={`Version ${view.v.n} — ${view.v.note || view.v.source}`} onClose={() => setView(null)}>
      <div className="muted small">{view.v.id === current ? 'Current scene code.' : 'Changes from this version (−) to the current scene (+).'}</div>
      <pre className="diff">{(view.v.id === current ? view.code.split('\n').map((t) => ({ type: ' ', text: t })) : diffLines(view.code, view.current))
        .map((l, i) => <div key={i} className={`dl ${l.type === '+' ? 'add' : l.type === '-' ? 'del' : ''}`}>{l.type} {l.text}</div>)}</pre>
      {view.v.id !== current && <button className="primary" disabled={busy} onClick={() => restore(view.v)}>Restore version {view.v.n}</button>}
    </Modal>}
  </>);
}
