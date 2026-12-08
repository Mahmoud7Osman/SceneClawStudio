import express from 'express';
import fs from 'node:fs';
import { config } from '../config.js';
import { listPack, ensureGlbPack } from '../lib/threed/index.js';

export const mount = '/api/glbpack';
// The user's GLB pack (<home>/glb-pack): where it is and what is in it. Read-only: the user fills the folder themselves.
export default function glbpack() {
  const r = express.Router();
  r.get('/', (_q, res) => { ensureGlbPack(); res.json({ dir: config.glbPackDir, exists: fs.existsSync(config.glbPackDir), models: listPack().map(({ path, sizeKB }) => ({ path, sizeKB })) }); });
  return r;
}
