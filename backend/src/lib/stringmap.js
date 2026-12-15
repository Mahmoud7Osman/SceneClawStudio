// The "map" Variable type and the String Transformer's replacement engine.
// A map is an ORDERED list of rules [{ key, value }], stored as the JSON text of that array in a Variable's value (so it travels like any other value).
// Replacement rules (what the String Transformer promises):
//   - ONE pass over the text: a replacement is never searched again by another rule (A→B, B→C turns A into B, not C)
//   - at every spot the LONGEST matching key wins ("read endpoint" beats "read"); for the same key the first rule wins
//   - whole words only by default ("SQL" does not touch "MySQL"); wholeWord:false matches inside words
//   - match case is off by default ("sql" matches "SQL" and "Sql"); the value is always inserted exactly as written
//   - tags are left alone: [pauses] [cues], <slow> </slow> and <|phoneme_start|> style markers are never searched, so a key like "break" cannot corrupt [break]
//   - an empty key is ignored; an empty value deletes the match
export function parseMap(raw) {
  if (raw == null || String(raw).trim() === '') return [];
  let v; try { v = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw new Error('The map is not valid: it must be a list of { key, value } rules.'); }
  const list = Array.isArray(v) ? v : v && typeof v === 'object' ? Object.entries(v).map(([key, value]) => ({ key, value })) : null; // a plain { key: value } object is accepted too
  if (!list) throw new Error('The map is not valid: it must be a list of { key, value } rules.');
  return list.filter((r) => r && typeof r === 'object').map((r) => ({ key: String(r.key ?? ''), value: String(r.value ?? '') }));
}
export const serializeMap = (rules) => JSON.stringify((rules || []).map((r) => ({ key: String(r.key ?? ''), value: String(r.value ?? '') })));

const WORD = '[\\p{L}\\p{N}_]';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'); // only the characters a unicode-mode pattern lets you escape
// tags that are never searched: [..] cues, <|..|> markers, <tag> / </tag>
const PROTECTED = /\[[^\]\n]{1,80}\]|<\|[^|>\n]{1,40}\|>|<\/?[A-Za-z][\w-]*>/g;

// -> { text, count, counts: { key: n } }
export function transformText(text, rules, { matchCase = false, wholeWord = true, protectTags = true } = {}) {
  const src = String(text ?? ''); const seen = new Set(); const live = [];
  for (const r of rules || []) { if (!r.key) continue; const k = matchCase ? r.key : r.key.toLowerCase(); if (seen.has(k)) continue; seen.add(k); live.push({ ...r, k }); } // first rule of a key wins
  if (!live.length) return { text: src, count: 0, counts: {} };
  const byKey = new Map(live.map((r) => [r.k, r]));
  const alts = [...live].sort((a, b) => b.key.length - a.key.length).map((r) => {
    const w = /^[\p{L}\p{N}_]/u.test(r.key) && wholeWord ? `(?<!${WORD})` : ''; const e = /[\p{L}\p{N}_]$/u.test(r.key) && wholeWord ? `(?!${WORD})` : '';
    return `${w}${escapeRe(r.key)}${e}`;
  });
  const re = new RegExp(alts.join('|'), matchCase ? 'gu' : 'giu'); const counts = {}; let count = 0;
  const run = (s) => s.replace(re, (m) => { const r = byKey.get(matchCase ? m : m.toLowerCase()); if (!r) return m; counts[r.key] = (counts[r.key] || 0) + 1; count++; return r.value; });
  if (!protectTags) return { text: run(src), count, counts };
  let out = ''; let last = 0;
  for (const m of src.matchAll(PROTECTED)) { out += run(src.slice(last, m.index)) + m[0]; last = m.index + m[0].length; }
  return { text: out + run(src.slice(last)), count, counts };
}

// The "list" Variable type: an ordered list of text items, stored as the JSON text of an array (like a map). Used by the List Iterator.
export function parseList(raw) {
  if (raw == null || String(raw).trim() === '') return [];
  let v; try { v = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw new Error('The list is not valid: it must be a list of items.'); }
  if (!Array.isArray(v)) throw new Error('The list is not valid: it must be a list of items.');
  return v.filter((x) => x != null && typeof x !== 'object').map((x) => String(x)); // an item is text (numbers and true/false become text); empty items are kept
}
export const serializeList = (items) => JSON.stringify((items || []).map((x) => String(x ?? '')));
