import express from 'express';
import path from 'node:path';
import { getProject, projectDir } from '../lib/storage.js';
import { logEvent } from '../lib/log.js';
import fs from 'node:fs';
import { manifestSource, writePlatformFiles, getEsbuild, templatePlan, checkScene } from '../lib/compose.js';
import { templateCode, templateSeconds, writeTemplateScene } from '../lib/template.js';
import { getClip, clipsDir } from '../lib/clips.js';
import { ensureHyperframes, compileHf, hfSource } from '../lib/hyperframes/index.js';

export const mount = '/api/projects/:id/preview-bundle';
// Bundles the project's composition for the in-browser @remotion/player. React/Remotion/transitions are
// provided by the page (__SF_DEPS) so there is exactly one copy; everything else (scenes, fonts) is bundled.
// The manifest is a virtual module: nothing is written that a running render could be reading.
const SHARED = /^(react|react-dom|react\/jsx-runtime|react\/jsx-dev-runtime|remotion|@remotion\/transitions(\/.*)?)$/;
export async function previewBundle(projectId, template) {
  const fail = (status, error) => Object.assign(new Error(error), { status });
  const esbuild = getEsbuild();
  if (!esbuild) throw fail(500, 'esbuild not found in core/node_modules');
  try {
      const project = getProject(projectId); const dir = projectDir(project.id);
      await ensureHyperframes(project, dir); // Hyperframe nodes: compiled pages up to date (an edited composition, a restored version, a fresh copy)
      writePlatformFiles(dir, project, { prune: false });
      let override;
      if (String(template || '').startsWith('clip:')) { // preview of ONE saved SceneClaw clip / template from Global, inside this project's render settings
        const id = path.basename(String(template).slice(5)); const clip = getClip(id); const hf = clip?.engine === 'hyperframes'; const src = path.join(clipsDir(), id, hf ? 'scene.html' : 'scene.tsx');
        if (!clip || !fs.existsSync(src)) throw fail(404, 'Clip not found');
        if (clip.type === 'transition') throw fail(422, 'A transition cannot be previewed on its own: it needs a scene before and after it.');
        const sceneId = `clip-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`; const file = path.join(dir, 'src/scenes', `${sceneId}.tsx`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (hf) { // a Hyperframe clip: its composition is compiled in this project (page + generated scene)
          writePlatformFiles(dir, { ...project, nodes: [...project.nodes, { id: sceneId, type: 'video', data: { engine: 'hyperframes' } }] }, { prune: false });
          fs.copyFileSync(src, hfSource(dir, sceneId));
          try { await compileHf(dir, sceneId); } catch (e) { throw fail(422, `The clip does not compile: ${e.message}`); }
        } else fs.copyFileSync(src, file);
        const err = checkScene(file); if (err) throw fail(422, `The clip does not compile: ${err}`);
        override = templatePlan(project, sceneId, clip.name, clip.durationSec);
      } else if (template) { // preview of ONE Template node on its own
        const node = project.nodes.find((n) => n.id === String(template) && n.type === 'template');
        if (!node) throw fail(404, 'Template node not found');
        const t = templateCode(node.data || {}); if (!t) throw fail(422, 'This template has no code yet (pick a clip or paste/generate code).');
        const sceneId = `tpl-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        const err = await writeTemplateScene(dir, project, sceneId, t); if (err) throw fail(422, `The template does not compile: ${err}`); // a Hyperframe clip is compiled first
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
      return { code: result.outputFiles[0].text, warnings: plan.warnings, items: plan.items.map(({ id, kind, from, duration }) => ({ id, kind, from, duration })) };
  } catch (e) {
    if (e.status) throw e;
    logEvent('error', 'preview', `bundle failed: ${e.errors?.map((x) => x.text).join('; ') || e.message}`, { project: projectId });
    throw fail(422, e.errors?.map((x) => `${x.text}${x.location ? ` (${x.location.file}:${x.location.line})` : ''}`).join('\n') || e.message);
  }
}
export default function preview() {
  const r = express.Router({ mergeParams: true });
  r.get('/', async (q, res) => { try { res.json(await previewBundle(q.params.id, q.query.template)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } });
  return r;
}
