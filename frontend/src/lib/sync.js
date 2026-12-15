import { isVideo, attachmentsOf, mediaOf } from './graph.js';

// Nodes whose ports come from a list in their data (one port per item id). Removing the item must remove its wires too, or the
// dangling edge keeps counting in isValidConnection ("one feed per input") and a Comparison Operator keeps the removed input's type.
const PORT_LISTS = { mediasplit: 'splits', transcriptsplit: 'splits', mediamerge: 'inputs', fishprofile: 'inputs', compare: 'inputs', arithmetic: 'inputs', outwebhook: 'inputs', mcptool: 'params', inwebhook: 'outputs', webapp: 'inputs' };
const portIds = (n) => { const l = n && PORT_LISTS[n.type] && n.data?.[PORT_LISTS[n.type]]; return Array.isArray(l) ? new Set(l.map((x) => x?.id).filter(Boolean)) : null; };
function pruneEdges(p) {
  const byId = new Map(p.nodes.map((n) => [n.id, n])); const ids = new Map();
  const has = (n, id) => { if (!ids.has(n.id)) ids.set(n.id, portIds(n)); const s = ids.get(n.id); return !s || s.has(id); }; // no list on the node: leave its wires alone
  const keep = (e) => {
    const t = byId.get(e.target); const ti = /^in:(.+)$/.exec(String(e.targetHandle || ''));
    if (t && ti && PORT_LISTS[t.type] && !has(t, ti[1])) return false;
    const sh = /^show:(.+)$/.exec(String(e.targetHandle || '')); if (t && sh && t.type === 'webapp' && !(t.data?.outputs || []).some((o) => o?.id === sh[1])) return false; // a Web Interface output that was removed
    const ck = /^ck-(?:preview|render):(.+)$/.exec(String(e.sourceHandle || '')); if (ck && byId.get(e.source)?.type === 'chromakey' && !p.edges.some((x) => x.source === ck[1] && x.target === e.source && !x.sourceHandle)) return false; // the media is no longer attached to the Chroma Key
    const s = byId.get(e.source); const so = /^(?:out|split|tsplit):(.+)$/.exec(String(e.sourceHandle || ''));
    if (s && so && PORT_LISTS[s.type] && !has(s, so[1])) return false;
    return true;
  };
  const edges = p.edges.filter(keep);
  return edges.length === p.edges.length ? p : { ...p, edges };
}

const stem = (f) => String(f || '').split('/').pop().replace(/\.[^.]+$/, '');
// A Media node attached to a Video node (directly, or through a Filter node) IS that node's source; a Transcript node IS its transcript.
// Runs after every edit; returns the same object when nothing needs to change.
export function syncLinks(p) {
  let changed = false;
  const nodes = p.nodes.map((n) => {
    if (!isVideo(n)) return n;
    const atts = attachmentsOf(p.nodes, p.edges, n.id);
    const m = mediaOf(p.nodes, p.edges, n.id); const t = atts.find((a) => a.type === 'transcript' && a.data?.file);
    let d = n.data;
    if (m && d.videoFile !== m.data.file) {
      const stale = d.transcriptFile && d.videoFile && stem(d.transcriptFile) === stem(d.videoFile); // a transcript auto-linked to the old media must go
      d = { ...d, videoFile: m.data.file, in: undefined, out: undefined, duration: undefined, ...(stale ? { transcriptFile: undefined } : {}) };
    }
    const key = m && Number.isFinite(m.data.in) && Number.isFinite(m.data.out) && m.data.in < m.data.out ? `${m.data.file}|${m.data.in}|${m.data.out}` : undefined; // a marked Media node (Media Splitter output) hands its IN/OUT to the Video node, once per change (an inverted IN/OUT is no mark)
    if (key && d.mediaMark !== key) d = { ...d, in: m.data.in, out: m.data.out, mediaMark: key };
    else if (!key && d.mediaMark) { // marks cleared: the Video node goes back to the whole file, unless its window was changed by hand since
      const [i0, o0] = d.mediaMark.split('|').slice(-2).map(Number); const same = d.in === i0 && d.out === o0;
      d = { ...d, mediaMark: undefined, ...(same ? { in: undefined, out: undefined } : {}) };
    }
    const alpha = !!m && (!!m.data.alpha || p.nodes.some((x) => x.type === 'media' && x.data?.alpha && x.data.file === m.data.file)); // transparency belongs to the FILE: a split / copy of a burned Chroma Key video has it too
    if (m && alpha !== !!d.videoAlpha) d = { ...d, videoAlpha: alpha ? true : undefined }; // a burned (transparent) Chroma Key video: the timeline reads it with its alpha
    if (t && d.transcriptFile !== t.data.file) d = { ...d, transcriptFile: t.data.file };
    if (d === n.data) return n; changed = true; return { ...n, data: d };
  });
  return pruneEdges(changed ? { ...p, nodes } : p);
}
