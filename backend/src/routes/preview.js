import express from 'express';
import path from 'node:path';
import { getProject, projectDir } from '../lib/storage.js';
import { logEvent } from '../lib/log.js';
import fs from 'node:fs';
import { manifestSource, writePlatformFiles, getEsbuild, templatePlan, checkScene } from '../lib/compose.js';
import { templateCode, templateSeconds } from '../lib/template.js';
import { getClip, clipsDir } from '../lib/clips.js';

export const mount = '/api/projects/:id/preview-bundle';
// Bundles the project's composition for the in-browser @remotion/player. React/Remotion/transitions are
// provided by the page (__SF_DEPS) so there is exactly one copy; everything else (scenes, fonts) is bundled.
// The manifest is a virtual module: nothing is written that a running render could be reading.
const SHARED = /^(react|react-dom|react\/jsx-runtime|react\/jsx-dev-runtime|remotion|@remotion\/transitions(\/.*)?)$/;
export default function preview() {
  const r = express.Router({ mergeParams: true });
  r.get('/', async (q, res) => {
    const esbuild = getEsbuild();
    if (!esbuild) return res.status(500).json({ error: 'esbuild not found in core/node_modules' });
    try {
      const project = getProject(q.params.id); const dir = projectDir(project.id);
      writePlatformFiles(dir, project, { prune: false });
      let override;
      if (String(q.query.template || '').startsWith('clip:')) { // preview of ONE saved SceneClaw clip / template from Global, inside this project's render settings
        const id = path.basename(String(q.query.template).slice(5)); const clip = getClip(id); const src = path.join(clipsDir(), id, 'scene.tsx');
        if (!clip || !fs.existsSync(src)) return res.status(404).json({ error: 'Clip not found' });
        if (clip.type === 'transition') return res.status(422).json({ error: 'A transition cannot be previewed on its own: it needs a scene before and after it.' });
        const sceneId = `clip-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`; const file = path.join(dir, 'src/scenes', `${sceneId}.tsx`);
        fs.mkdirSync(path.dirname(file), { recursive: true }); fs.copyFileSync(src, file);
        const err = checkScene(file); if (err) return res.status(422).json({ error: `The clip does not compile: ${err}` });
        override = templatePlan(project, sceneId, clip.name, clip.durationSec);
      } else if (q.query.template) { // preview of ONE Template node on its own
        const node = project.nodes.find((n) => n.id === String(q.query.template) && n.type === 'template');
        if (!node) return res.status(404).json({ error: 'Template node not found' });
        const t = templateCode(node.data || {}); if (!t) return res.status(422).json({ error: 'This template has no code yet (pick a clip or paste/generate code).' });
        const sceneId = `tpl-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`; const file = path.join(dir, 'src/scenes', `${sceneId}.tsx`);
        fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, t.code);
        const err = checkScene(file); if (err) return res.status(422).json({ error: `The template does not compile: ${err}` });
        override = templatePlan(project, sceneId, node.data?.name || 'Template', templateSeconds(node.data || {}));
      }
      const { plan, src } = manifestSource(project, override);
      const result = await esbuild.build({
        stdin: { contents: `export { Main } from './Main'; export { manifest } from './generated/manifest';`, resolveDir: path.join(dir, 'src'), loader: 'tsx' },
        bundle: true, write: false, format: 'iife', globalName: '__SF_BUNDLE', jsx: 'automatic', target: 'es2020', logLevel: 'silent',
        define: { 'process.env.NODE_ENV': '"development"' },
        plugins: [{ name: 'sceneclaw', setup(b) {
          b.onResolve({ filter: SHARED }, (a) => ({ path: a.path, namespace: 'sfdep' }));
          b.onLoad({ filter: /.*/, namespace: 'sfdep' }, (a) => ({ contents: `module.exports = __SF_DEPS[${JSON.stringify(a.path)}];`, loader: 'js' }));
          b.onResolve({ filter: /generated\/manifest$/ }, () => ({ path: 'manifest', namespace: 'sfman' }));
          b.onLoad({ filter: /.*/, namespace: 'sfman' }, () => ({ contents: src, loader: 'tsx', resolveDir: path.join(dir, 'src/generated') }));
        } }],
      });
      for (const w of plan.warnings) logEvent('warn', 'preview', w, { project: project.id });
      res.json({ code: result.outputFiles[0].text, warnings: plan.warnings, items: plan.items.map(({ id, kind, from, duration }) => ({ id, kind, from, duration })) });
    } catch (e) {
      logEvent('error', 'preview', `bundle failed: ${e.errors?.map((x) => x.text).join('; ') || e.message}`, { project: q.params.id });
      res.status(422).json({ error: e.errors?.map((x) => `${x.text}${x.location ? ` (${x.location.file}:${x.location.line})` : ''}`).join('\n') || e.message });
    }
  });
  return r;
}
