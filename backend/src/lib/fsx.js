import fs from 'node:fs';
import path from 'node:path';

export const ensureDir = (d) => fs.mkdirSync(d, { recursive: true });
export const readJson = (f, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; }
};
export const writeJson = (f, data) => {
  ensureDir(path.dirname(f));
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, f);
};
// Reject path traversal: resolve `rel` inside `base` or throw.
export const safeJoin = (base, ...rel) => {
  const p = path.resolve(base, ...rel);
  if (p !== base && !p.startsWith(base + path.sep)) throw Object.assign(new Error('Invalid path'), { status: 400 });
  return p;
};
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'untitled';
