import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import EffortSelect from '../EffortSelect.jsx';
import { api, mediaUrl } from '../../lib/api.js';
import { attachmentsOf } from '../../lib/graph.js';
import GlbInspector from '../GlbInspector.jsx';
import NumberField from './NumberField.jsx';

const lastRun = (runs, node) => (runs || []).find((r) => r.node === node.id && r.kind === 'glbmaker');

// ToolBox → GLB Maker: Blender (headless) builds an animated .glb from the attached Prompt / Context / Examples / Skill / Transcript.
export default function GlbMakerSection({ project, node, update, runs, startRun, openRun }) {
  const [agent, setAgent] = useState(null); const [err, setErr] = useState(''); const [view, setView] = useState(null); const [versions, setVersions] = useState([]); const [fb, setFb] = useState('');
  useEffect(() => { api.toolbox().then((l) => setAgent(l.find((a) => a.id === 'glbmaker'))).catch(() => {}); }, []);
  const r = lastRun(runs, node); const busy = r?.status === 'running';
  useEffect(() => { fetch(`/api/glb/versions?project=${encodeURIComponent(project.id)}&node=${encodeURIComponent(node.id)}`).then((x) => x.json()).then(setVersions).catch(() => {}); }, [project.id, node.id, r?.status]);
  const atts = attachmentsOf(project.nodes, project.edges, node.id);
  const has = atts.some((a) => ['prompt', 'context', 'transcript', 'examples'].includes(a.type));
  const models = agent?.models || [{ id: 'sonnet', label: 'Sonnet' }];
  const model = models.some((m) => m.id === node.data.model) ? node.data.model : agent?.defaultModel || models[0].id;
  const last = versions.at(-1);
  const run = async (extra = {}) => { setErr(''); try { await startRun(node.id, { kind: 'glbmaker', node: node.id, model, effort: node.data.effort || undefined, ...extra }); return true; } catch (e) { setErr(e.message); return false; } }; // true once the run started
  const open = (v) => setView({ ...v, title: `${node.data.title || 'GLB Maker'} · v${v.n}` });
  return (<>
    <div className="muted small">Attach a <b>Prompt</b> (what the model is and how it should move: which part animates, when, and how), and optionally <b>Context</b>, <b>Examples</b> (reference images), a <b>Skill</b> or a <b>Transcript</b> (to time the animation to speech). Blender builds an animated <b>.glb</b> (no render, no GPU needed) and it comes back as a new <b>Assets</b> node with that file selected, ready to attach to a video node.</div>
    <div className="row">
      <label style={{ margin: 0, width: 110 }}>Length (s)<NumberField min={1} max={120} step="0.5" empty={5} value={node.data.durationSec ?? 5} onCommit={(v) => update({ durationSec: v })} /></label>
      <label className="grow" style={{ margin: 0 }}>Model<select value={model} onChange={(e) => update({ model: e.target.value })}>{models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
      <EffortSelect value={node.data.effort} onChange={(v) => update({ effort: v })} />
    </div>
    <div className="row"><button className="primary grow" disabled={busy || !has} title={has ? '' : 'Attach a Prompt, Context, Examples or Transcript first'} onClick={() => run()}>{busy ? 'Building…' : last ? <><Icon name="cube" /> Generate again (new version)</> : <><Icon name="cube" /> Generate GLB</>}</button></div>
    {err && <div className="err">{err}</div>}
    {r && <div className="muted small">Last run: <a onClick={() => openRun(r.id)}>{r.status}</a>{r.costUsd != null ? ` · $${r.costUsd.toFixed(3)}` : ''}</div>}
    {last && (<>
      <div className="glb-card" style={{ marginTop: 10 }}><b>{last.file.split('/').pop()}</b> <span className="muted small">latest of {versions.length} version{versions.length > 1 ? 's' : ''} · in Files → Assets</span>
        <div className="row" style={{ marginTop: 6 }}><button className="mini primary" onClick={() => open(last)}><Icon name="search" /> Inspect in 3D</button>
          {versions.length > 1 && <select style={{ width: 'auto' }} value="" onChange={(e) => { const v = versions.find((x) => String(x.n) === e.target.value); if (v) open(v); }}><option value="">Older versions…</option>{versions.slice(0, -1).reverse().map((v) => <option key={v.n} value={v.n}>v{v.n}</option>)}</select>}</div></div>
      <label>Suggest changes<textarea rows={3} value={fb} onChange={(e) => setFb(e.target.value)} placeholder="e.g. make the ring spin faster and glow stronger at 2s" /></label>
      <button disabled={busy || !fb.trim()} onClick={async () => { if (await run({ feedback: fb.trim() })) setFb(''); }}><Icon name="edit" /> Apply changes (new version)</button>
    </>)}
    {view && <GlbInspector url={mediaUrl(project.id, view.file)} title={view.title} projectId={project.id} file={view.file} onClose={() => setView(null)}
      onSuggest={view.n === last?.n && !busy ? async (t) => { setView(null); await run({ feedback: t }); } : undefined} />}
  </>);
}
