// Backend mirror of frontend/src/lib/sync.js syncLinks(): a Media node attached to a Video node (directly, or through a Filter) IS that
// node's source, and an attached Transcript node IS its transcript. The editor applies this after every edit, but the engine changes
// sub-nodes on its own (VoiceBox → Media, Transcribe → Transcript, webhooks, MCP), and a chain may start Generate Preview right after,
// before any editor has synced. So the engine applies it too, inside every mutate(), or the agents plan with no media (a 5 s default).
import { isVideo, attachmentsOf, sourceMediaOf } from './graph.js';

const stem = (f) => String(f || '').split('/').pop().replace(/\.[^.]+$/, '');
// mutates the draft project; touch(id) for every Video node it changed
export function syncLinks(p, touch = () => {}) {
  for (const n of p.nodes) {
    if (!isVideo(n)) continue;
    const m = sourceMediaOf(p, n.id).media; const t = attachmentsOf(p, n.id).find((a) => a.type === 'transcript' && a.data?.file);
    let d = n.data || {}; const before = d;
    if (m && d.videoFile !== m.data.file) {
      const stale = d.transcriptFile && d.videoFile && stem(d.transcriptFile) === stem(d.videoFile); // a transcript auto-linked to the old media must go
      d = { ...d, videoFile: m.data.file, in: undefined, out: undefined, duration: undefined, ...(stale ? { transcriptFile: undefined } : {}) };
    }
    const key = m && Number.isFinite(m.data.in) && Number.isFinite(m.data.out) && m.data.in < m.data.out ? `${m.data.file}|${m.data.in}|${m.data.out}` : undefined;
    if (key && d.mediaMark !== key) d = { ...d, in: m.data.in, out: m.data.out, mediaMark: key };
    else if (!key && d.mediaMark) { const [i0, o0] = d.mediaMark.split('|').slice(-2).map(Number); const same = d.in === i0 && d.out === o0; d = { ...d, mediaMark: undefined, ...(same ? { in: undefined, out: undefined } : {}) }; }
    const alpha = !!m && (!!m.data.alpha || p.nodes.some((x) => x.type === 'media' && x.data?.alpha && x.data.file === m.data.file)); // transparency belongs to the FILE: a split / copy of a burned Chroma Key video has it too
    if (m && alpha !== !!d.videoAlpha) d = { ...d, videoAlpha: alpha ? true : undefined };
    if (t && d.transcriptFile !== t.data.file) d = { ...d, transcriptFile: t.data.file };
    if (d !== before) { for (const k of Object.keys(d)) if (d[k] === undefined) delete d[k]; n.data = d; touch(n.id); }
  }
}
