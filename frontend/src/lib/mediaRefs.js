// After a media rename on disk: point every node that referenced the old names at the new ones.
// plan = [{ dir: 'videos'|'transcripts', from, to }]
export function renameRefs(nodes, plan) {
  const vid = new Map(plan.filter((p) => p.dir === 'videos').map((p) => [p.from, p.to]));
  const tr = new Map(plan.filter((p) => p.dir === 'transcripts').map((p) => [p.from, p.to]));
  return nodes.map((n) => {
    const d = n.data || {}; const nd = { ...d }; let hit = false;
    const set = (k, v) => { if (v !== undefined && v !== d[k]) { nd[k] = v; hit = true; } };
    set('videoFile', vid.get(d.videoFile));
    set('transcriptFile', tr.get(d.transcriptFile));
    if (['media', 'transcribe', 'mediasplit', 'recorder'].includes(n.type)) set('file', vid.get(d.file)); // a bare name in videos/
    if (n.type === 'transcript' || n.type === 'transcriptsplit') set('file', tr.get(d.file)); // a bare name in transcripts/
    if (typeof d.audio === 'string' && d.audio.startsWith('videos/')) { const to = vid.get(d.audio.slice(7)); if (to) set('audio', `videos/${to}`); }
    return hit ? { ...n, data: nd } : n;
  });
}

// ---- moving a file between Files categories ----
const refOf = (kind, name) => `${kind}/${name}`; // "assets/x.png", "global/x.md", "videos/x.mov"
const walk = (v, f) => (typeof v === 'string' ? f(v) : Array.isArray(v) ? v.map((x) => walk(x, f)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k.startsWith('_') ? x : walk(x, f)])) : v);
const strings = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach((x) => strings(x, out)); else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out)); return out; };
// Nodes that use a file: `linked` hold a path ("assets/x.png": these are rewritten on a move), `direct` hold a bare name in a Media / Transcript field (these lose the file).
export function refsTo(nodes, kind, name) {
  const linked = [], direct = []; const bare = kind === 'videos' || kind === 'transcripts';
  for (const n of nodes) {
    const ss = strings(Object.fromEntries(Object.entries(n.data || {}).filter(([k]) => !k.startsWith('_'))));
    if (ss.includes(refOf(kind, name))) linked.push(n); else if (bare && ss.includes(name)) direct.push(n);
  }
  return { linked, direct };
}
// After files moved / were renamed inside a category (into or out of folders, or a folder renamed): moved = [{ dir, from, to }] from the backend.
// Paths ("assets/logos/a.png", "global/x.md") are rewritten everywhere; bare Media / Transcript names in their fields too.
export function relocateRefs(nodes, moved) {
  const map = new Map(moved.map((m) => [refOf(m.dir, m.from), refOf(m.dir, m.to)]));
  const out = nodes.map((n) => { const d = walk(n.data, (s) => map.get(s) ?? s); return JSON.stringify(d) === JSON.stringify(n.data) ? n : { ...n, data: d }; });
  return renameRefs(out, moved.filter((m) => m.dir === 'videos' || m.dir === 'transcripts'));
}
export const moveRefs = (nodes, from, to, name) => nodes.map((n) => { const d = walk(n.data, (s) => (s === refOf(from, name) ? refOf(to, name) : s)); return JSON.stringify(d) === JSON.stringify(n.data) ? n : { ...n, data: d }; });
