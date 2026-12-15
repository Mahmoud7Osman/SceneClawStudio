// Live-preview only preferences (this browser; they never touch the project or the rendered video).
// "Disable SFX mounting": the preview's player skips every sound-effect <Audio> (src under /api/sfx/file/), so a scene with a huge number of
// effects cannot run the player out of audio tags (Remotion: max 128 at once). Music, voice and the media's own audio are untouched.
import { useSyncExternalStore } from 'react';

const KEY = 'sf.preview.noSfxMount'; const subs = new Set();
let on = false; try { on = localStorage.getItem(KEY) === '1'; } catch { /* storage blocked */ }
export const noSfxMount = () => on;
export const setNoSfxMount = (v) => { on = !!v; try { on ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch { /* storage blocked */ } subs.forEach((f) => f()); };
export const useNoSfxMount = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, noSfxMount);
export const isSfxSrc = (s) => /\/api\/sfx\/file\//.test(String(s || ''));

// "Audio tags": how many silent <audio> elements the preview's player pre-creates = the most sounds it can play at the same moment (Remotion: numberOfSharedAudioTags).
// More = a busy scene with many sound effects still mounts, fewer = a lighter, faster preview start. 5 is Remotion's own default.
export const AUDIO_TAGS_MIN = 5, AUDIO_TAGS_MAX = 500, AUDIO_TAGS_DEFAULT = 128;
const TKEY = 'sf.preview.audioTags'; const tsubs = new Set();
const clampTags = (v) => Math.min(AUDIO_TAGS_MAX, Math.max(AUDIO_TAGS_MIN, Math.round(Number(v)) || AUDIO_TAGS_DEFAULT));
let tags = AUDIO_TAGS_DEFAULT; try { const v = localStorage.getItem(TKEY); if (v != null) tags = clampTags(v); } catch { /* storage blocked */ }
export const audioTags = () => tags;
export const setAudioTags = (v) => { tags = clampTags(v); try { tags === AUDIO_TAGS_DEFAULT ? localStorage.removeItem(TKEY) : localStorage.setItem(TKEY, String(tags)); } catch { /* storage blocked */ } tsubs.forEach((f) => f()); };
export const useAudioTags = () => useSyncExternalStore((f) => { tsubs.add(f); return () => tsubs.delete(f); }, audioTags);
