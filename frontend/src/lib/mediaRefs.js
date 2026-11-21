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
    if (n.type === 'media' || n.type === 'transcribe') set('file', vid.get(d.file));
    if (n.type === 'transcript') set('file', tr.get(d.file));
    if (typeof d.audio === 'string' && d.audio.startsWith('videos/')) { const to = vid.get(d.audio.slice(7)); if (to) set('audio', `videos/${to}`); }
    return hit ? { ...n, data: nd } : n;
  });
}
