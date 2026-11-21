import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { ensureDir } from './fsx.js';
import { writePlatformFiles } from './compose.js';

// Each project is a standalone Remotion project. node_modules is a symlink to core/node_modules
// so Remotion is installed once.
export function scaffoldRemotion(dir, id) {
  const w = (rel, content) => { const f = path.join(dir, rel); ensureDir(path.dirname(f)); if (!fs.existsSync(f)) fs.writeFileSync(f, content); };
  w('package.json', JSON.stringify({
    name: id, private: true, type: 'module',
    scripts: { studio: 'remotion studio src/index.ts', render: 'remotion render src/index.ts Main out/video.mp4' },
  }, null, 2));
  w('tsconfig.json', JSON.stringify({ compilerOptions: { jsx: 'react-jsx', module: 'esnext', moduleResolution: 'bundler', target: 'es2022', strict: false, skipLibCheck: true } }, null, 2));
  writePlatformFiles(dir);
  w('src/generated/manifest.ts', `import React from 'react';\nexport const manifest = { fps: 30, width: 1920, height: 1080, durationInFrames: 30, clips: [] as any[] };\nexport const scenes: Record<string, React.ComponentType> = {};\n`);
  ensureDir(path.join(dir, 'src/scenes'));
  const nm = path.join(dir, 'node_modules');
  if (!fs.existsSync(nm)) {
    try { fs.symlinkSync(path.join(config.coreDir, 'node_modules'), nm, 'dir'); } catch { /* core not installed yet */ }
  }
}
