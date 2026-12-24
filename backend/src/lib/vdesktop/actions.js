// The action list: the hand-off between recording (Virtual Desktop Agent) and syncing (Action Sync). One line per action:
//   00:06.93-00:07.41  click the search box | say: "click the search box"
// The times are positions in the recording; `say` holds the words of the script at which the action happens, looked up in the word-level
// transcript of whatever speech is synced to it. It is plain text on purpose: it can be read and corrected by hand.

const LEAD = 0.9; // the pointer sets off at most this long before an action

// words for comparing a script with a transcript: no case, accents, punctuation or [delivery] <tags>; unspaced scripts go character by character
export const keys = (s) => String(s || '').replace(/\[[^\]]*\]|<[^>]*>/g, ' ').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/gu, ' $& ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);

// words as a voice reads them: [delivery] and <pause> tags are not spoken
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/gu; // written without spaces: each character counts as a word
export const spokenWords = (text) => String(text || '').replace(/\[[^\]]*\]|<[^>]*>/g, ' ').replace(CJK, ' $& ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));

export const clock = (s) => { const c = Math.max(0, Math.round(s * 100)); const p = (n) => String(n).padStart(2, '0'); return `${p(Math.floor(c / 6000))}:${p(Math.floor(c / 100) % 60)}.${p(c % 100)}`; };
const seconds = (t) => t.split(':').reduce((n, x) => n * 60 + Number(x), 0);

export const actionLine = ({ at, end, text, say }) => {
  const one = (x) => String(x || '').replace(/\s+/g, ' ').trim();
  return `${clock(at)}-${clock(end)}  ${one(text)}${one(say) ? ` | say: "${one(say).replace(/"/g, "'")}"` : ''}`;
};

const T = '(\\d+(?::\\d+)*(?:\\.\\d+)?)';
const LINE = new RegExp(`^${T}(?:\\s*[-–—]\\s*${T})?\\s+(.*?)(?:\\s*\\|\\s*(?:say:)?\\s*["“](.*)["”])?$`);
// -> [{id, start, at, end, text, say}] in time order (start = where its stretch of picture begins)
export function parseActions(raw) {
  const out = [];
  for (const [n, line] of String(raw || '').split('\n').entries()) {
    if (!line.trim()) continue;
    const m = line.trim().match(LINE);
    if (!m) throw new Error(`Line ${n + 1} of the action list is not an action (expected like: 00:06.90-00:07.40  click the button | say: "click the button"): ${line.trim().slice(0, 80)}`);
    const at = seconds(m[1]);
    out.push({ at, end: m[2] ? Math.max(at, seconds(m[2])) : at + 0.3, text: m[3].trim(), say: (m[4] || '').trim() });
  }
  out.sort((a, b) => a.at - b.at);
  return out.map((a, i) => ({ id: i + 1, ...a, start: Math.min(a.at, Math.max(a.at - LEAD, i ? out[i - 1].end : 0)) }));
}

// where the phrase starts at or after `from` in the spoken words (-1: not said). A transcription differs here and there, so the first word
// (where the action goes) has to be heard with most of the rest; only when it was heard wrong does the second word stand in for it.
export function findPhrase(spoken, phrase, from = 0) {
  const matched = (j, first) => { let p = j; let hit = 0; for (const t of phrase.slice(first)) for (let q = p; q < Math.min(spoken.length, p + 3); q++) if (spoken[q] === t) { hit++; p = q + 1; break; } return hit; };
  for (const [first, least] of [[0, 0.75], [0, 0.5], [1, 0.6]]) {
    let best = -1; let top = 0;
    for (let j = from + first; j < spoken.length; j++) {
      if (spoken[j] !== phrase[first]) continue;
      const score = matched(j, first) / phrase.length;
      if (score >= least && score > top) { best = j - first; top = score; if (least === 0.75) break; } // a good match: the earliest one
    }
    if (best < 0) continue;
    // the gap-tolerant match may have started a word or two early ("on the left. The search box"): take the later start that matches as much
    for (let k = 1, j = best + first; k <= 2; k++) if (spoken[j + k] === phrase[first] && matched(j + k, first) >= matched(j, first)) { j += k; best = j - first; k = 0; }
    return Math.max(from, best);
  }
  return -1;
}

// -> { cues: Map(action id -> second its words are said), missed: [actions whose words are not in the speech] }. words = [{word,start,end}] in order.
export function cuesOf(actions, words) {
  const flat = words.flatMap((w, i) => keys(w.word).map((k) => ({ k, i }))); const spoken = flat.map((x) => x.k);
  const cues = new Map(); const missed = []; let from = 0;
  for (const a of actions) {
    const phrase = keys(a.say); if (!phrase.length) continue;
    const p = findPhrase(spoken, phrase, from);
    if (p < 0) { missed.push(a); continue; }
    from = p; // two actions may share a word, but a later action never comes before an earlier one
    cues.set(a.id, words[flat[p].i].start);
  }
  return { cues, missed };
}
