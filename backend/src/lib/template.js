// Template nodes: code of a saved SceneFlow clip, or Remotion code (pasted or made by a Template Generator).
import fs from 'node:fs';
import path from 'node:path';
import { getClip, clipsDir } from './clips.js';
import { writePlatformFiles, checkScene } from './compose.js';
import { compileHf, hfSource } from './hyperframes/index.js';

// Puts a template's code in the project as scene <sceneId> (src/scenes/<sceneId>.tsx) for a preview or a still.
// A Hyperframe clip (lang 'html') is compiled as a HyperFrames composition, which generates that scene. -> error text or null
export async function writeTemplateScene(dir, project, sceneId, t) {
  const file = path.join(dir, 'src/scenes', `${sceneId}.tsx`); fs.mkdirSync(path.dirname(file), { recursive: true });
  if (t.lang === 'html') {
    writePlatformFiles(dir, { ...project, nodes: [...(project.nodes || []), { id: sceneId, type: 'video', data: { engine: 'hyperframes' } }] }, { prune: false });
    const src = hfSource(dir, sceneId); fs.mkdirSync(path.dirname(src), { recursive: true }); fs.writeFileSync(src, t.code);
    try { await compileHf(dir, sceneId); } catch (e) { return e.message; }
  } else fs.writeFileSync(file, t.code);
  return checkScene(file);
}

// { label, code } or null
export function templateCode(t) {
  try {
    const st = isStaticTemplate(t); const tag = st ? ' (static: base visual look only)' : '';
    if (t.mode === 'code') { const html = t.lang === 'html'; return t.code?.trim() ? { label: (t.madeBy ? 'Generated example template' : `Pasted ${html ? 'HyperFrames composition' : 'Remotion code'}`) + (html ? ' (a HyperFrames composition: HTML, CSS and GSAP)' : '') + tag, code: t.code.trim(), static: st, ...(html ? { lang: 'html' } : {}) } : null; }
    const clip = t.clipId && getClip(t.clipId); if (!clip) return null;
    if (clip.engine === 'hyperframes') return { label: `SceneFlow clip “${clip.name}” (a HyperFrames composition: HTML, CSS and GSAP — port its look and motion)${tag}`, code: fs.readFileSync(path.join(clipsDir(), path.basename(clip.id), 'scene.html'), 'utf8'), static: st, lang: 'html' };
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
