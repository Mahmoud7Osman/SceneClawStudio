// Transcript -> segments. Supports .srt/.vtt/.json ([{start,end,text}] seconds) with real timestamps,
// and plain text (e.g. parakeet.sh output) which is mapped proportionally by word position (approximate).
export function parseTranscript(raw, ext, duration) {
  ext = ext.toLowerCase();
  raw = raw.replace(/^\uFEFF/, '');
  if (ext === '.json') {
    try {
      const j = JSON.parse(raw);
      const arr = Array.isArray(j) ? j : j.segments;
      if (Array.isArray(arr)) return { exact: true, segments: arr.map((s) => ({ start: +s.start, end: +s.end, text: String(s.text).trim() })) };
    } catch { /* fall through to plain */ }
  }
  if (ext === '.srt' || ext === '.vtt') {
    const ts = (t) => { const m = t.trim().replace(',', '.').split(':').map(Number); while (m.length < 3) m.unshift(0); return m[0] * 3600 + m[1] * 60 + m[2]; };
    const segments = [];
    for (const block of raw.replace(/\r/g, '').split(/\n\n+/)) {
      const lines = block.split('\n');
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) continue;
      const [a, b] = lines[i].split('-->');
      segments.push({ start: ts(a), end: ts(b.split(' ').filter(Boolean)[0]), text: lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim() });
    }
    return { exact: true, segments: segments.filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end)) };
  }
  const words = raw.split(/\s+/).filter(Boolean);
  if (!duration || !words.length) return { exact: false, segments: [] };
  const per = duration / words.length;
  const segments = [];
  for (let i = 0; i < words.length; i += 12) {
    const chunk = words.slice(i, i + 12);
    segments.push({ start: i * per, end: (i + chunk.length) * per, text: chunk.join(' ') });
  }
  return { exact: false, segments };
}

export function sliceTranscript({ segments, exact }, tin, tout) {
  const hit = segments.filter((s) => s.end > tin && s.start < tout);
  return { exact, text: hit.map((s) => s.text).join(' '), segments: hit };
}
