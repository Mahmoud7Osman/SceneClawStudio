// Fish Audio (https://docs.fish.audio): the API key, the SDK client and friendly errors, shared by the three Fish Audio nodes
// (Fish Voice Profile, Fish Voice Clone, Fish Scripting Agent) and the /api/fish routes.
//   The key is saved ONCE for the whole studio in <home>/fish.json (owner-only file, never sent back to the browser, never put in a project),
//   or comes from the FISH_API_KEY environment variable (Docker: .env). A saved key wins over the variable.
import fs from 'node:fs';
import path from 'node:path';
import { FishAudioClient } from 'fish-audio';
import { config } from '../config.js';
import { readJson } from './fsx.js';

const keyFile = () => path.join(config.home, 'fish.json');
export const FISH_MODELS = ['s3-pro', 's3-pro-free']; // s3-pro: $15 / M UTF-8 bytes (API credit, 402 without it). s3-pro-free: the same model, $0, fair-use limits
export const FISH_FORMATS = ['mp3', 'wav'];
export const MAX_SAMPLES = 20; // POST /model accepts 1 to 20 voice files

export function fishApiKey() {
  const saved = String(readJson(keyFile(), {})?.apiKey || '').trim();
  return saved || String(process.env.FISH_API_KEY || '').trim();
}
// { set, source: 'saved' | 'env' | null, hint: 'abcd' (last four characters) }: never the key itself
export function fishStatus() {
  const saved = String(readJson(keyFile(), {})?.apiKey || '').trim(); const env = String(process.env.FISH_API_KEY || '').trim(); const key = saved || env;
  return { set: !!key, source: saved ? 'saved' : env ? 'env' : null, hint: key ? key.slice(-4) : '' };
}
export function saveFishKey(apiKey) {
  const k = String(apiKey || '').trim();
  if (k && /\s/.test(k)) throw Object.assign(new Error('An API key has no spaces: check what was pasted.'), { status: 400 });
  if (!k) { fs.rmSync(keyFile(), { force: true }); return fishStatus(); }
  fs.mkdirSync(path.dirname(keyFile()), { recursive: true });
  fs.writeFileSync(keyFile(), JSON.stringify({ apiKey: k }), { mode: 0o600 });
  fs.chmodSync(keyFile(), 0o600); // an existing file keeps its old mode otherwise
  return fishStatus();
}
export function fishClient(key) { // key: use this one (the Health Check's key input) instead of the saved one
  const apiKey = String(key || '').trim() || fishApiKey();
  if (!apiKey) throw new Error('No Fish Audio API key yet: paste it in the node\'s side panel (Fish Audio account → fish.audio/app/api-keys), or set FISH_API_KEY.');
  return new FishAudioClient({ apiKey });
}
// Speech WITH word timings: POST /v1/tts/stream/with-timestamp (server-sent events). Every event carries a piece of the audio (base64) and the
// words aligned so far in that chunk ({text,start,end}, seconds; the list grows event by event). A long script is spoken in several chunks (chunk_seq):
// the times restart at 0 in each chunk, chunk_audio_offset_sec says where the chunk begins in the whole audio. -> { audio: Buffer, words: [{word,start,end}] }
export async function fishSpeakTimed({ text, voice, model, format, temperature, topP, signal }) {
  const apiKey = fishApiKey(); if (!apiKey) throw new Error('No Fish Audio API key yet: paste it in the node\'s side panel (Fish Audio account → fish.audio/app/api-keys), or set FISH_API_KEY.');
  const res = await fetch('https://api.fish.audio/v1/tts/stream/with-timestamp', { method: 'POST', signal, headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', model }, body: JSON.stringify({ text, reference_id: voice, format, ...(temperature != null ? { temperature } : {}), ...(topP != null ? { top_p: topP } : {}) }) });
  if (!res.ok) { const text = await res.text(); let msg = ''; try { const j = JSON.parse(text); msg = j.message || j.error || ''; } catch { /* not JSON */ } const err = new Error(msg || `HTTP ${res.status}`); err.statusCode = res.status; try { err.body = JSON.parse(text); err.reason = err.body?.code; } catch { /* not JSON */ } throw err; }
  const audio = []; const chunks = new Map(); // chunk_seq -> { offset, segments } (the latest alignment of that chunk is the complete one)
  const take = (data) => {
    let e; try { e = JSON.parse(data); } catch { return; }
    if (e.audio_base64) audio.push(Buffer.from(e.audio_base64, 'base64'));
    if (e.alignment?.segments) chunks.set(e.chunk_seq ?? 0, { offset: Number(e.chunk_audio_offset_sec) || 0, segments: e.alignment.segments });
  };
  const dec = new TextDecoder(); let buf = '';
  for await (const part of res.body) {
    buf += dec.decode(part, { stream: true }); let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); if (line.startsWith('data:')) take(line.slice(5).trim()); }
  }
  buf += dec.decode(); if (buf.startsWith('data:')) take(buf.slice(5).trim());
  const words = [];
  for (const [, c] of [...chunks].sort((a, b) => a[0] - b[0])) for (const s of c.segments) { const w = String(s.text ?? '').trim(); if (w && Number.isFinite(+s.start)) words.push({ word: w, start: +s.start + c.offset, end: Number.isFinite(+s.end) ? +s.end + c.offset : +s.start + c.offset }); }
  return { audio: Buffer.concat(audio), words };
}
// The money an account can SPEND now. GET /wallet/self/api-credit has `credit` (the top-up wallet only: "0" on an account that has only package credit)
// and `available_credit` (wallet + package credit - reserved: what a request can actually use). Older answers have only `credit`.
export function fishCredit(c) {
  const num = (v) => { const t = String(v ?? '').trim(); return t !== '' && Number.isFinite(Number(t)) ? t : ''; };
  return { balance: num(c?.available_credit) || num(c?.credit), hasFreeCredit: !!c?.has_free_credit };
}
// What the SDK threw -> a sentence that says what to do
export function fishError(e) {
  const code = e?.statusCode; const reason = e?.reason ? ` (${e.reason})` : '';
  if (code === 401) return 'Fish Audio does not accept this API key (it is wrong, deleted or expired). Paste it again in the node\'s side panel, or check it at fish.audio/app/api-keys.';
  // 403 is NOT always "bad key": Fish API keys carry permissions (scopes). A key can be perfectly valid and still lack e.g. models:write (create a voice) or billing:read (account credit).
  if (code === 403 && (e.reason === 'api_key_scope_forbidden' || e.body?.code === 'api_key_scope_forbidden')) {
    const b = e.body || {}; const need = (Array.isArray(b.required_scopes) ? b.required_scopes : b.required_scope ? [b.required_scope] : []).map((x) => String(x).replace(/[^\w:.-]/g, '')).filter(Boolean);
    return `This Fish Audio API key is valid, but it was created without the permission this step needs${need.length ? ` (“${need.join('”, “')}”)` : ''}. Give the key that permission, or create a new key with all permissions ticked, at fish.audio/app/api-keys, then save it again in the node's side panel.`;
  }
  if (code === 403) return `Fish Audio refused the request (403)${reason}: ${String(e.body?.message || e.message || '').slice(0, 300)}`;
  if (code === 402) return 'Fish Audio says there is no API credit for this model. Add credit at fish.audio (API Billing), or pick the model “s3-pro-free” (same model, free under fair-use limits).';
  if (code === 429) return `Fish Audio is busy: too many requests at once${reason} (pay-as-you-go allows 5 at the same time). Try again in a moment.`;
  if (code === 422) return `Fish Audio refused the request${reason}: ${String(e.message || '').slice(0, 300)}`;
  return String(e?.message || e || 'Fish Audio request failed').slice(0, 400);
}
export const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new Error('cancelled'));
  const t = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('cancelled')); }, { once: true });
});
// Voices of THIS account (voices.search({ self: true })), newest first: [{ id, title, state }]
// The account's voices as CHOICES (Fish Voice Clone's Voice ID, the web page's dropdown): the shown value is the voice's title (with a short id when two share a title),
// the stored value is its voice ID. Cached for 20 s (every page poll would otherwise call Fish). -> { values, byValue: Map(value -> id), note }
let voiceChoiceCache = null;
export const fishVoiceId = (v) => voiceChoiceCache?.byValue.get(v) ?? v; // a shown value -> the id (anything else, e.g. a pasted id, is already an id)
export async function voiceChoices() {
  if (voiceChoiceCache && Date.now() - voiceChoiceCache.at < 20000) return voiceChoiceCache;
  try {
    const list = await myVoices(); const count = new Map(); for (const v of list) count.set(v.title, (count.get(v.title) || 0) + 1);
    const byValue = new Map(); for (const v of list) byValue.set(count.get(v.title) > 1 ? `${v.title} · ${v.id.slice(0, 6)}` : v.title, v.id);
    voiceChoiceCache = { at: Date.now(), values: [...byValue.keys()], byValue, note: list.length ? undefined : 'No voices on the Fish Audio account yet.' };
  } catch (e) { if (!voiceChoiceCache) return { values: null, byValue: new Map(), note: `Fish Audio voices could not be listed (${String(e.message || e).slice(0, 120)}): any voice ID is accepted.` }; voiceChoiceCache.at = Date.now() - 10000; } // keep the last list while Fish is unreachable
  return voiceChoiceCache;
}
// Deletes one voice of this account (DELETE /model/{id}, 204): permanent. The cached choice list is dropped so the dropdowns update at once.
export async function deleteVoice(id) {
  id = String(id || '').trim(); if (!/^[0-9a-f]{32}$/i.test(id)) throw Object.assign(new Error('That is not a Fish Audio voice ID (32 characters).'), { status: 400 });
  await fishClient().voices.delete(id); voiceChoiceCache = null;
}
export async function myVoices() {
  const r = await fishClient().voices.search({ self: true, page_size: 100, sort_by: 'created_at' });
  return (r.items || []).map((v) => ({ id: v._id, title: v.title, state: v.state }));
}
// The voice LIBRARY: every public voice other people shared on Fish Audio (GET /model without self=true), for the Fish Voice Clone picker's
// "public library" switch. Filters: language ('ar'), title (Fish searches the title, description and tags, so "emirati" finds tagged voices too),
// sort (task_count = most used, created_at = newest, score = best match), page. A public voice is spoken with the same reference_id as your own.
// -> { voices: [{ id, title, state, languages, tags, author, uses, likes, visibility, sample }], total, page }
export const LIBRARY_SORTS = ['task_count', 'created_at', 'score'];
export async function searchVoices({ self = false, language, title, sort, page = 1, size = 20 } = {}) {
  const q = { self: !!self, page_size: Math.min(50, Math.max(1, Math.round(+size) || 20)), page_number: Math.min(200, Math.max(1, Math.round(+page) || 1)), sort_by: LIBRARY_SORTS.includes(sort) ? sort : 'task_count' };
  const lang = String(language || '').trim(); if (lang) { if (!/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(lang)) throw Object.assign(new Error('That is not a language code (like ar or en).'), { status: 400 }); q.language = lang; }
  const t = String(title || '').trim().slice(0, 100); if (t) q.title = t;
  const r = await fishClient().voices.search(q);
  return {
    total: Number(r.total) || 0, page: q.page_number,
    voices: (r.items || []).map((v) => ({ id: v._id, title: v.title, state: v.state, languages: v.languages || [], tags: (v.tags || []).slice(0, 8), author: v.author?.nickname || '', uses: Number(v.task_count) || 0, likes: Number(v.like_count) || 0, visibility: v.visibility, sample: v.samples?.find((x) => /^https:\/\//.test(x.audio || ''))?.audio || '' })),
  };
}
