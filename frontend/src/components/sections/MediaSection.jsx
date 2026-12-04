import React, { useEffect, useState } from 'react';
import { api, mediaUrl, fmt } from '../../lib/api.js';
import TranscriptPicker from '../TranscriptPicker.jsx';
import { useFilesVersion } from '../../lib/hooks.js';
import FloatingControls from './FloatingControls.jsx';

const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
// Media node / Transcript node: pick ONE file from the project (Files → Media / Transcripts).
export default function MediaSection({ project, node, update }) {
  const isTr = node.type === 'transcript'; const kind = isTr ? 'transcripts' : 'videos';
  const [files, setFiles] = useState([]); const fv = useFilesVersion();
  useEffect(() => { api.files(project.id, kind).then(setFiles).catch(() => setFiles([])); }, [project.id, kind, fv]);
  const file = node.data.file || '';
  const hasMarks = Number.isFinite(node.data.in) && Number.isFinite(node.data.out);
  const num = (v) => (v === '' ? undefined : Number.isFinite(+v) ? Math.max(0, +v) : undefined);
  // Setting IN / OUT on a Transcript node also makes a new Transcript node of what is left of the part this node held (before / after the new
  // window; none when nothing is left). Same file, own IN/OUT: nothing is copied.
  const setWindow = (r) => {
    const a = +r.in.toFixed(3); const b = +r.out.toFixed(3); const lo0 = hasMarks ? node.data.in : -Infinity; const hi0 = hasMarks ? node.data.out : Infinity;
    const gaps = []; let cur = null;
    for (const it of r.items || []) {
      const mid = (it.start + it.end) / 2;
      if (mid < lo0 || mid > hi0 || (mid >= a && mid <= b)) { cur = null; continue; }
      if (cur) cur.out = it.end; else { cur = { in: it.start, out: it.end }; gaps.push(cur); }
    }
    const stem = node.data.label || file.replace(/\.(words\.)?(srt|vtt|json|txt)$/i, '');
    update({ in: a, out: b }, { rest: gaps.map((g, i) => ({ file, in: +g.in.toFixed(3), out: +g.out.toFixed(3), label: `${stem}_rest${gaps.length > 1 ? `_${i + 1}` : ''}` })) });
  };
  const clear = () => update({ in: undefined, out: undefined, label: undefined });
  return (<>
    <div className="muted small">{isTr
      ? 'One transcript file. Attached to a Video node it becomes that node’s transcript; attached to VoiceBox or Research it is read as text.'
      : 'ONE audio or video file. Attached to a Video node it becomes that node’s media (source); attached to a Transcribe node it is the file to transcribe.'}</div>
    <select value={file} onChange={(e) => { const f = e.target.value || ''; if (f !== file) update({ file: f, in: undefined, out: undefined, label: undefined }); }}>{/* IN/OUT and label belonged to the old file */}
      <option value="">— none —</option>{files.map((f) => <option key={f.name}>{f.name}</option>)}
      {file && !files.some((f) => f.name === file) && <option value={file}>{file} (missing)</option>}</select>
    {file && (<>
      <div className="whx-fld">
        <div className="whx-fld-h">
          <span className="muted small">IN</span><input style={{ width: 72 }} type="number" min="0" step="0.1" placeholder="start" value={node.data.in ?? ''} onChange={(e) => update({ in: num(e.target.value) })} />
          <span className="muted small">OUT</span><input style={{ width: 72 }} type="number" min="0" step="0.1" placeholder="end" value={node.data.out ?? ''} onChange={(e) => update({ out: num(e.target.value) })} />
          <span className="muted small">sec</span>{(hasMarks || node.data.in != null || node.data.out != null) && <button className="ghost mini" title="Use the whole file again" onClick={clear}>Clear</button>}
        </div>
        {hasMarks && node.data.in >= node.data.out && <div className="whx-bad">IN must be before OUT: this window is ignored until it is fixed.</div>}
        <div className="muted small">{hasMarks ? `Marked: ${fmt(node.data.in)} → ${fmt(node.data.out)} of the SAME file${node.data.label ? ` (“${node.data.label}”)` : ''}. ${isTr ? 'Only this part is used as text.' : 'A Video node fed by this node takes it as its timeline window.'}` : `No markers: the whole file. ${isTr ? 'Select text below to mark IN / OUT.' : 'Splitters set these for you.'}`}</div>
      </div>
      {isTr && <TranscriptPicker project={project} file={file} mark={hasMarks ? node.data : null} applyLabel="Set IN / OUT" onApply={setWindow} />}
    </>)}
    {!files.length && <div className="muted small">Nothing in Files → {isTr ? 'Transcripts' : 'Media'} yet. Upload there, or create one with the Transcribe / VoiceBox tools.</div>}
    {file && !isTr && (() => { const src = `${mediaUrl(project.id, `videos/${file}`)}${hasMarks ? `#t=${node.data.in},${node.data.out}` : ''}`; return AUDIO.test(file) ? <audio key={src} className="audio-el" controls src={src} /> : <video key={src} className="video" controls src={src} />; })()}
    {file && !isTr && !AUDIO.test(file) && <FloatingControls project={project} node={node} preview value={node.data.floating} onChange={(floating) => update({ floating })} />}
    {node.data._orphan && <div className="muted small">Not connected yet: drag this node’s top handle onto the dot of a {isTr ? 'Video, VoiceBox or Research' : 'Video or Transcribe'} node.</div>}
  </>);
}
