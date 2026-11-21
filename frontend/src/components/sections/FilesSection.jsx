import React, { useEffect, useState } from 'react';
import { api, mediaUrl } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';
import { MdModal } from '../Markdown.jsx';
import { groupFiles, fileKind } from '../../lib/fileKinds.js';

const IMG = /\.(png|jpe?g|gif|webp|svg)$/i;

// Examples node (images) and Assets node (anything): pick from this project's files and from Global.
export default function FilesSection({ project, node, update }) {
  const isExamples = node.type === 'examples'; const isSkill = node.type === 'skill'; const kind = isExamples ? 'examples' : isSkill ? 'skills' : 'assets';
  const [opts, setOpts] = useState(null); const fv = useFilesVersion(); const [view, setView] = useState(null);
  useEffect(() => {
    Promise.all([api.files(project.id, kind), api.files('global')]).then(([a, g]) => {
      const all = [...a.map((f) => `${kind}/${f.name}`), ...g.map((f) => `global/${f.name}`)];
      setOpts(isExamples ? all.filter((r) => IMG.test(r)) : isSkill ? all.filter((r) => /\.md$/i.test(r)) : all);
    });
  }, [project.id, kind, fv]);
  const sel = node.data.files || [];
  const toggle = (r) => update({ files: sel.includes(r) ? sel.filter((x) => x !== r) : [...sel, r] });
  if (isSkill) return (<>
    <div className="muted small">Skills are Markdown files the agents follow. Create one with “Save result as skill” on a video node, or upload a .md in Files → Skills (or Global). A skill on the Start node applies to every node.</div>
    <div className="col">
      {opts && !opts.length && <span className="muted small">No skills yet — save one from a video node, or upload a .md file in the Files tab.</span>}
      {opts?.map((r) => (<div key={r} className={`skill-row ${sel.includes(r) ? 'on' : ''}`} onClick={() => toggle(r)} title={r}>
        <input type="checkbox" readOnly checked={sel.includes(r)} /><span className="grow">{r.split('/').pop()}{r.startsWith('global/') && <span className="muted small"> · global</span>}</span>
        <button className="mini" onClick={(e) => { e.stopPropagation(); setView(r); }}>view</button></div>))}
    </div>
    {sel.filter((r) => opts && !opts.includes(r)).map((r) => <div key={r} className="err small">Missing: {r} <a onClick={() => toggle(r)}>remove</a></div>)}
    <div className="muted small">{sel.length} selected</div>
    {view && <MdModal title={view.split('/').pop()} url={mediaUrl(project.id, view)} filename={view.split('/').pop()} onClose={() => setView(null)} />}
  </>);
  return (<>
    <div className="muted small">{isExamples ? 'Reference images of the look you want. The agents look at them.' : 'Logos, images, audio… the agents may use these in the scene.'}</div>
    {opts && !opts.length && <span className="muted small">Nothing yet — upload {isExamples ? 'images' : 'files'} in the Files tab ({isExamples ? 'Examples' : 'Assets'} or Global).</span>}
    {opts && groupFiles(opts).map((g) => (
      <div key={g.kind} className="fgroup">
        <div className="fgroup-h"><span>{g.icon}</span> {g.label} <span className="muted small">{g.items.length}</span></div>
        <div className="ftiles">{g.items.map((r) => {
          const name = r.split('/').pop(); const on = sel.includes(r);
          return (<div key={r} className={`ftile ${on ? 'on' : ''}`} onClick={() => toggle(r)} title={r}>
            <div className="fprev">{g.kind === 'image' ? <img src={mediaUrl(project.id, r)} loading="lazy" /> : <span className="ficon">{fileKind(name).icon}</span>}
              {on && <span className="fcheck">✓</span>}{r.startsWith('global/') && <span className="fglob">global</span>}</div>
            <div className="fname2">{name}</div>
          </div>);
        })}</div>
      </div>))}
    {sel.filter((r) => opts && !opts.includes(r)).map((r) => <div key={r} className="err small">Missing: {r} <a onClick={() => toggle(r)}>remove</a></div>)}
    <div className="muted small">{sel.length} selected</div>
  </>);
}
