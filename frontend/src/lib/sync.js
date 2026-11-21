import { isVideo, attachmentsOf } from './graph.js';

const stem = (f) => String(f || '').split('/').pop().replace(/\.[^.]+$/, '');
// A Media node attached to a Video node IS that node's source; a Transcript node IS its transcript.
// Runs after every edit; returns the same object when nothing needs to change.
export function syncLinks(p) {
  let changed = false;
  const nodes = p.nodes.map((n) => {
    if (!isVideo(n)) return n;
    const atts = attachmentsOf(p.nodes, p.edges, n.id);
    const m = atts.find((a) => a.type === 'media' && a.data?.file); const t = atts.find((a) => a.type === 'transcript' && a.data?.file);
    let d = n.data;
    if (m && d.videoFile !== m.data.file) {
      const stale = d.transcriptFile && d.videoFile && stem(d.transcriptFile) === stem(d.videoFile); // a transcript auto-linked to the old media must go
      d = { ...d, videoFile: m.data.file, in: undefined, out: undefined, duration: undefined, ...(stale ? { transcriptFile: undefined } : {}) };
    }
    if (t && d.transcriptFile !== t.data.file) d = { ...d, transcriptFile: t.data.file };
    if (d === n.data) return n; changed = true; return { ...n, data: d };
  });
  return changed ? { ...p, nodes } : p;
}
