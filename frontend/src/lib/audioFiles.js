import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useFilesVersion } from './hooks.js';
const AUDIO = /\.(mp3|wav|m4a|ogg|aac|flac|opus)$/i;
// Audio files usable by a project: its assets/ plus global/. Refs: "assets/x.mp3" | "global/x.mp3"
export function useAudioFiles(projectId) {
  const [list, setList] = useState([]); const fv = useFilesVersion();
  useEffect(() => {
    let alive = true;
    Promise.all([api.files(projectId, 'assets'), api.files('global')]).then(([a, g]) =>
      alive && setList([...a.filter((f) => AUDIO.test(f.name)).map((f) => `assets/${f.name}`), ...g.filter((f) => AUDIO.test(f.name)).map((f) => `global/${f.name}`)])).catch(() => {}); // keep the last list on an error
    return () => { alive = false; };
  }, [projectId, fv]);
  return list;
}
