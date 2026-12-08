import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import { api, runsApi } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';

// Presentation Parser → Video Nodes tool: a .pptx from Files → Assets in → a chain of Video nodes out (one per slide), placed beside this node and linked to each other
// but NOT to Start/Finish. Each has an Examples sub-node (the slide picture) and a Variable node below it (the speaker notes).
export default function PptxSection({ project, node, update, runs, openRun, addSlideChain }) {
  const [files, setFiles] = useState([]); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const fv = useFilesVersion();
  useEffect(() => { api.files(project.id, 'assets').then((l) => setFiles(l.filter((f) => /\.pptx$/i.test(f.name)))).catch(() => {}); }, [project.id, fv]);
  const file = node.data.file || ''; const r = (runs || []).find((x) => x.node === node.id && x.kind === 'pptx');
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const m = await runsApi.startAndWait(project.id, { kind: 'pptx', node: node.id, file: `assets/${file}` }, openRun);
      if (m.status !== 'done') throw new Error(m.error || m.status);
      addSlideChain(node.id, m.slides); update({ slides: m.slides.length });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (<>
    <div className="muted small">Upload a <b>.pptx</b> in Files → Assets, then pick it here. Every slide becomes a Video node: the slide <b>picture</b> goes in an Examples sub-node, the <b>speaker notes</b> in a Variable node under it (the slide text when there are no notes; its panel has “Switch to context node” / “Switch to prompt node” to attach it to the slide), and the node length follows the narration. A fade Transition node sits between slides. The nodes are linked to each other beside this node, <b>not</b> to Start → Finish: connect them into the timeline when you are ready.</div>
    <label className="small muted">PowerPoint file</label>
    <select value={file} onChange={(e) => update({ file: e.target.value })}><option value="">— none —</option>{files.map((f) => <option key={f.name}>{f.name}</option>)}</select>
    {!files.length && <div className="muted small">No .pptx in Assets yet.</div>}
    <button className="primary wide" disabled={!file || busy} onClick={go}>{busy ? 'Converting…' : <><Icon name="chart" /> Make video nodes</>}</button>
    <div className="muted small">Slide pictures need LibreOffice, or a PDF export of the deck with the same name next to the .pptx. Hidden slides are skipped.</div>
    {err && <div className="err">{err}</div>}
    {r && <div className="muted small">Last run: <a onClick={() => openRun(r.id)}>{r.status}</a></div>}
  </>);
}
