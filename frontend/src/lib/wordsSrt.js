// Word-level JSON [{word,start,end}] -> word-accurate SRT: one cue per word, same timing as the JSON.
const ts = (s) => { const ms = Math.max(0, Math.round(s * 1000)); const p = (n, l = 2) => String(n).padStart(l, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
export function wordsToSrt(words) {
  return words.filter((w) => w && w.word != null && Number.isFinite(+w.start))
    .map((w, i) => `${i + 1}\n${ts(+w.start)} --> ${ts(Number.isFinite(+w.end) && +w.end > +w.start ? +w.end : +w.start + 0.02)}\n${String(w.word).trim()}\n`).join('\n');
}
