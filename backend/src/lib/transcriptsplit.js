// Transcript Splitter: no input. Pick a transcript, mark IN/OUT inside its text, name the split "<transcript name>_<suffix>".
// It never writes a new transcript: each split is a Transcript node holding the SAME file plus its own IN/OUT (seconds).
// Only the extension is removed ("Dr. Smith.srt" -> "Dr. Smith"): a known transcript extension, else the last one.
export const stemOf = (file) => { const b = String(file || '').split('/').pop(); const s = b.replace(/\.(words\.)?(srt|vtt|json|txt)$/i, ''); return s !== b ? s : b.replace(/\.[^.]+$/, ''); };
// A cleared IN/OUT is saved as null (JSON has no NaN): it must stay "missing", never become 0 (Number(null) === 0).
const time = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
export const cleanSuffix = (s) => String(s ?? '').trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
export function normalizeTSplits(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map((s, i) => ({ id: String(s?.id || '').replace(/[^A-Za-z0-9_-]/g, ''), suffix: cleanSuffix(s?.suffix) || `split_${i + 1}`, in: time(s?.in), out: time(s?.out) }))
    .filter((s) => s.id && !seen.has(s.id) && seen.add(s.id));
}
export const splitName = (file, suffix) => `${stemOf(file)}_${suffix}`;
