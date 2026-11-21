import React, { useEffect, useState } from 'react';
import { api, mediaUrl } from '../../lib/api.js';
import { useFilesVersion } from '../../lib/hooks.js';

const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
// Media node / Transcript node: pick ONE file from the project (Files → Media / Transcripts).
export default function MediaSection({ project, node, update }) {
  const isTr = node.type === 'transcript'; const kind = isTr ? 'transcripts' : 'videos';
  const [files, setFiles] = useState([]); const fv = useFilesVersion();
  useEffect(() => { api.files(project.id, kind).then(setFiles).catch(() => setFiles([])); }, [project.id, kind, fv]);
  const file = node.data.file || '';
  return (<>
    <div className="muted small">{isTr
      ? 'One transcript file. Attached to a Video node it becomes that node’s transcript; attached to VoiceBox or Research it is read as text.'
      : 'ONE audio or video file. Attached to a Video node it becomes that node’s media (source); attached to a Transcribe node it is the file to transcribe.'}</div>
    <select value={file} onChange={(e) => update({ file: e.target.value || '' })}>
      <option value="">— none —</option>{files.map((f) => <option key={f.name}>{f.name}</option>)}
      {file && !files.some((f) => f.name === file) && <option value={file}>{file} (missing)</option>}</select>
    {!files.length && <div className="muted small">Nothing in Files → {isTr ? 'Transcripts' : 'Media'} yet. Upload there, or create one with the Transcribe / VoiceBox tools.</div>}
    {file && !isTr && (AUDIO.test(file) ? <audio className="audio-el" controls src={mediaUrl(project.id, `videos/${file}`)} /> : <video className="video" controls src={mediaUrl(project.id, `videos/${file}`)} />)}
    {node.data._orphan && <div className="muted small">Not connected yet: drag this node’s top handle onto the dot of a {isTr ? 'Video, VoiceBox or Research' : 'Video or Transcribe'} node.</div>}
  </>);
}
