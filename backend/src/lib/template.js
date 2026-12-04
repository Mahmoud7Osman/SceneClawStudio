// Template nodes: code of a saved SceneFlow clip, or Remotion code (pasted or made by a Template Generator).
import fs from 'node:fs';
import path from 'node:path';
import { getClip, clipsDir } from './clips.js';

// { label, code } or null
export function templateCode(t) {
  try {
    const st = isStaticTemplate(t); const tag = st ? ' (static: base visual look only)' : '';
    if (t.mode === 'code') return t.code?.trim() ? { label: (t.madeBy ? 'Generated example template' : 'Pasted Remotion code') + tag, code: t.code.trim(), static: st } : null;
    const clip = t.clipId && getClip(t.clipId); if (!clip) return null;
    return { label: `SceneFlow clip “${clip.name}”${tag}`, code: fs.readFileSync(path.join(clipsDir(), path.basename(clip.id), 'scene.tsx'), 'utf8'), static: st };
  } catch { return null; }
}
// Static template: Remotion code that only shows the base visual look (layout, typography, colours, background, components).
// It has no length and no motion; the scene that uses it brings its own timing. Preview plays it for STATIC_SECONDS.
export const STATIC_SECONDS = 2;
export const isStaticTemplate = (t) => !!t?.static;
// Length of the template's scene in seconds (static: STATIC_SECONDS; generated: what the user chose; clip: the clip's own; pasted code: 5).
export function templateSeconds(t) {
  if (isStaticTemplate(t)) return STATIC_SECONDS;
  if (t.durationSec > 0 && (t.mode === 'code' || !t.clipId)) return +t.durationSec; // a saved clip's own length wins over a stale code-mode length
  if (t.mode !== 'code' && t.clipId) { const c = getClip(t.clipId); if (c?.durationSec > 0) return c.durationSec; }
  return 5;
}
