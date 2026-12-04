import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const core = (p) => path.resolve(here, '../core/node_modules', p);
// Ports/host come from the environment so the same config works locally and in Docker (see ../Dockerfile).
const target = `http://127.0.0.1:${process.env.PORT || 9899}`;
const host = process.env.VITE_HOST || '127.0.0.1';
const port = Number(process.env.FRONTEND_PORT || 9898);
const proxy = { '/api': { target, xfwd: true }, '/media': { target, xfwd: true } }; // xfwd: the backend sees the real client and refuses non-local ones

// Remotion lives in core/ (shared with every project). The live preview needs the exact same copy, so map
// the packages to core's ESM entries and dedupe React so there is a single React instance.
const esm = (pkg, file = 'index.mjs') => core(`${pkg}/dist/esm/${file}`);
export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      { find: /^remotion$/, replacement: esm('remotion') },
      { find: /^remotion\/no-react$/, replacement: esm('remotion', 'no-react.mjs') },
      { find: /^@remotion\/player$/, replacement: esm('@remotion/player') },
      { find: /^@remotion\/paths$/, replacement: esm('@remotion/paths') },
      { find: /^@remotion\/shapes$/, replacement: esm('@remotion/shapes') },
      { find: /^@remotion\/transitions$/, replacement: esm('@remotion/transitions') },
      { find: /^@remotion\/transitions\/(fade|slide|wipe|flip|clock-wipe|none)$/, replacement: core('@remotion/transitions/dist/esm/$1.mjs') },
    ],
  },
  server: { host, port, strictPort: true, fs: { allow: [path.resolve(here, '..')] }, proxy },
  preview: { host, port, strictPort: true, proxy }, // `vite preview` serves the production build (used by the Docker image)
});
