import { useEffect, useState } from 'react';
// Built-in sound libraries: Sensory UI (default) and uisfx. A pack id is "<provider>/<pack>"; refs are "sfx/<provider>/<pack>/<cue>.mp3".
export const DEFAULT_PACK = 'sensory-ui/crisp';
let cache;
export const loadSfx = () => (cache ??= fetch('/api/sfx').then((r) => { if (!r.ok) throw new Error(r.statusText); return r.json(); }).catch(() => { cache = undefined; return { available: false, packs: [], cues: {} }; })); // a failure is not cached: the next call asks again
export function useSfx() { const [d, setD] = useState(null); useEffect(() => { let alive = true; loadSfx().then((x) => alive && setD(x)); return () => { alive = false; }; }, []); return d; }
export const parseSfx = (ref) => { const m = /^sfx\/([a-z0-9-]+)\/([a-z0-9-]+)\/([a-z0-9-]+)\.(mp3|ogg)$/.exec(ref || ''); return m ? { pack: `${m[1]}/${m[2]}`, cue: m[3] } : null; };
let timers = []; let current = [];
// Audition a pack: a small tap, then a success sound, then the big completion sound.
export function playPack(id) {
  timers.forEach(clearTimeout); current.forEach((a) => a.pause()); current = [];
  [['tap', 0], ['success', 450], ['complete', 1100]].forEach(([cue, at]) => timers.push(setTimeout(() => { try { const a = new Audio(`/api/sfx/file/${id}/${cue}.mp3`); current.push(a); a.play().catch(() => {}); } catch { /* ignore */ } }, at)));
}
// "Sensory UI · Crisp"
export const packLabel = (sfx, id) => { const p = sfx?.packs?.find((x) => x.id === id); return p ? `${p.providerLabel} · ${p.label}` : id; };
