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
