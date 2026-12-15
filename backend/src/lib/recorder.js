// Recorder: names of the takes. With a name typed in the node, takes are "<name>_1.<ext>", "<name>_2.<ext>"...: the number is the highest one already in
// Files → Media for that name (any extension) + 1, so it always goes up (deleting an old take never makes a name repeat while newer ones exist).
import fs from 'node:fs';
import path from 'node:path';
import { kindDir, cleanSegment } from './storage.js';

const MEDIA_EXT = /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|webm|mp4|mov|mkv)$/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// What the user typed -> the base of the file name ('' = no name: the timestamp name is used). A typed extension and trailing "_" are dropped.
export function recorderBase(typed) {
  let s = String(typed ?? '').trim(); if (!s) return '';
  s = s.replace(MEDIA_EXT, '').replace(/[_\s.-]+$/, ''); if (!s) return '';
  return cleanSegment(s, 'recording name');
}
export function nextTake(projectId, base) {
  const dir = kindDir(projectId, 'videos'); const re = new RegExp(`^${esc(base)}_(\\d+)\\.[^.]+$`, 'i'); let max = 0;
  try { for (const f of fs.readdirSync(dir)) { const m = re.exec(f); if (m) max = Math.max(max, Number(m[1])); } } catch { /* no media folder yet */ }
  return max + 1;
}
export const takeName = (projectId, base, ext) => `${base}_${nextTake(projectId, base)}.${String(ext || 'opus').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'opus'}`;
export const stampName = (ext, t = new Date()) => { const p = (n) => String(n).padStart(2, '0'); return `recording-${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}.${ext}`; };
// Reserves the file name for a take: creates an empty file with the exclusive flag ("wx"), so of two takes arriving together one gets "_4" and the other "_5".
export function claim(projectId, dir, base, ext) {
  for (let i = 0; i < 1000; i++) {
    const name = base ? takeName(projectId, base, ext) : (i === 0 ? stampName(ext) : stampName(ext).replace(/(\.\w+)$/, `-${i + 1}$1`));
    try { fs.closeSync(fs.openSync(path.join(dir, name), 'wx')); return name; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  throw Object.assign(new Error('Could not find a free file name.'), { status: 500 });
}
