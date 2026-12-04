import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import { api, runsApi, mediaUrl } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';

// Presentation as Template tool: a presentation from Files → Assets in →
//   an Assets node with every visual of the deck (logos, pictures, icons, backgrounds), each saved once, all selected
//   one Examples node per slide, holding a picture of that slide (what the agents look at)
// The engine (backend/src/lib/engine.js deliverDeck) creates or replaces those nodes when the run finishes, also when a Trigger starts it.
const TYPES = /\.(pptx|ppt|pps|ppsx|pot|potx|pptm|odp|otp|key)$/i;
export default function PresentationTemplateSection({ project, node, update, runs, openRun }) {
  const [files, setFiles] = useState([]); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const fv = useFilesVersion();
  useEffect(() => { api.files(project.id, 'assets').then((l) => setFiles(l.filter((f) => TYPES.test(f.name)))).catch(() => {}); }, [project.id, fv]);
  const file = node.data.file || ''; const r = (runs || []).find((x) => x.node === node.id && x.kind === 'pptemplate');
  const go = async () => {
    setBusy(true); setErr('');
    try { const m = await runsApi.startAndWait(project.id, { kind: 'pptemplate', node: node.id, file: `assets/${file}` }, openRun); if (m.status !== 'done') throw new Error(m.error || m.status); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const assets = r?.status === 'done' ? r.assets || [] : [];
  const pre = `${(r?.deck || '').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_')}-`; const short = (n) => (n.startsWith(pre) ? n.slice(pre.length) : n); // file names start with the deck name
  return (<>
    <div className="muted small">Upload a presentation in Files → Assets (<b>.pptx</b>; .ppt, .odp, .key and other formats are read with LibreOffice), then pick it here. You get:
      <br />• one <b>Assets</b> node with every visual the deck uses (logos, pictures, icons, backgrounds), each saved <b>once</b> and all selected. Visuals from the slide master or a layout, or repeated on many slides, are listed first: they are usually the logo and branding;
      <br />• one <b>Examples</b> node per slide with a picture of that slide, so the agents see the design.
      <br />Attach them to a Video or Template Generator node. Wire this tool's <b>output</b> to existing Assets / Examples nodes to have them replaced on the next run.</div>
    <label className="small muted">Presentation file</label>
    <select value={file} onChange={(e) => update({ file: e.target.value })}><option value="">— none —</option>{files.map((f) => <option key={f.name}>{f.name}</option>)}</select>
    {!files.length && <div className="muted small">No presentation in Assets yet.</div>}
    <button className="primary wide" disabled={!file || busy} onClick={go}>{busy ? 'Reading the presentation…' : <><Icon name="palette" /> Extract slides and visuals</>}</button>
    <div className="muted small">Slide pictures need LibreOffice, or a PDF export of the deck with the same name next to it. Hidden slides are skipped. Visuals are named after the shape name or alt text set in the deck, else after where they sit (master-img1, repeated-img1, slide3-img2).</div>
    {err && <div className="err">{err}</div>}
    {r && <div className="muted small">Last run: <a onClick={() => openRun(r.id)}>{r.status}</a>{r.status === 'done' && r.slides ? ` · ${r.slides.length} slides · ${assets.length} visuals` : ''}</div>}
    {assets.length > 0 && <div className="pt-visuals">{assets.map((a) => (
      <div key={a.file} className="pt-visual" title={`${a.name}${a.width ? `\n${a.width}×${a.height}` : ''}\n${a.repeated ? `Repeated on ${a.where.length} slides: probably a logo or brand element` : a.branding ? 'On the slide master / a layout (every slide using it)' : `Used on ${a.where.join(', ')}`}`}>
        <img src={mediaUrl(project.id, a.file)} alt={a.name} loading="lazy" />
        <span>{short(a.name)}</span>{a.branding && <em>{a.repeated ? 'repeated' : 'branding'}</em>}</div>))}</div>}
    {r?.status === 'done' && r.notExtracted?.length > 0 && <div className="muted small">Not extracted (format not usable as an asset): {r.notExtracted.map((x) => `.${x.format} on ${x.where.join(', ')}`).join('; ')}</div>}
  </>);
}
