// Where is the keyed subject (the cat on the green screen) in the picture under a scene? Agents never see the source video, so for a node with a
// Filter we sample a few frames, apply the same chroma key as the renderer (compose.js keyPixels: keep in sync), and report the subject's bounding
// box in canvas pixels over time, plus a keyed sample image the agent can Read. Cached per file + settings.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { probe } from './compose.js';

const SW = 320; // analysis width
export function keyAlpha(px, k) { // also used by executors/chromakey.js to burn the key into a file: same maths as compose.js keyPixels
  const kr = parseInt(k.keyColor.slice(1, 3), 16), kg = parseInt(k.keyColor.slice(3, 5), 16), kb = parseInt(k.keyColor.slice(5, 7), 16);
  const cb = (r, g, b) => -0.168736 * r - 0.331264 * g + 0.5 * b, cr = (r, g, b) => 0.5 * r - 0.418688 * g - 0.081312 * b;
  const kcb = cb(kr, kg, kb), kcr = cr(kr, kg, kb), sim = k.similarity, sm = k.smoothness;
  const dom = kg >= kr && kg >= kb ? 1 : kb >= kr ? 2 : 0, sp = k.spillSuppression;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const dcb = cb(r, g, b) - kcb, dcr = cr(r, g, b) - kcr; const d = Math.sqrt(dcb * dcb + dcr * dcr) / 255; let a = 1;
    if (d <= sim) a = 0; else if (sm > 0 && d < sim + sm) { const t = (d - sim) / sm; a = t * t * (3 - 2 * t); }
    if (a > 0 && sp > 0) { const o = dom === 0 ? (g + b) / 2 : dom === 1 ? (r + b) / 2 : (r + g) / 2, c = dom === 0 ? r : dom === 1 ? g : b; if (c > o) px[i + dom] = c - sp * (c - o); }
    px[i + 3] = Math.round(px[i + 3] * a);
  }
}

// A cached result (also "nothing found", and a result without a sample image), or undefined when it has to be measured.
function cached(dir, jsonP) {
  try { const c = JSON.parse(fs.readFileSync(jsonP, 'utf8')); if (c.none) return null; if (!c.image || fs.existsSync(path.join(dir, c.image))) return c; } catch { /* not cached */ }
  return undefined;
}
// item: a planTimeline clip ({ video, chroma, startFrom, duration }); returns { text, image } or null
export function subjectInfo(dir, item, fps, W, H) {
  try {
    if (!item?.chroma || !item.video) return null;
    const file = path.join(dir, item.video); const st = fs.statSync(file);
    const info = probe(file); const vw = info.width, vh = info.height; if (!vw || !vh) return null;
    const t0 = (item.startFrom || 0) / fps, sceneLen = item.duration / fps, vdur = info.duration || sceneLen;
    const len = Math.max(0.1, Math.min(sceneLen, vdur - t0)); // only the part of the scene the footage actually covers
    const key = crypto.createHash('sha1').update(JSON.stringify([item.video, st.mtimeMs, item.chroma, t0, len, sceneLen, W, H, 2])).digest('hex').slice(0, 14);
    const cacheDir = path.join(dir, 'cache', 'subject'); const jsonP = path.join(cacheDir, `${key}.json`); const imgRel = `cache/subject/${key}.png`;
    const hit = cached(dir, jsonP); if (hit !== undefined) return hit;
    fs.mkdirSync(cacheDir, { recursive: true });
    const sh = Math.max(2, Math.round(SW * vh / vw / 2) * 2); const N = 6; const s = Math.min(W / vw, H / vh), ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
    const rows = []; let mid = null;
    for (let i = 0; i < N; i++) {
      const rel = N === 1 ? 0 : i / (N - 1); const tl = Math.min(rel * len, len - 0.05); const tv = Math.max(0, Math.min(t0 + tl, vdur - 0.05));
      const r = spawnSync('ffmpeg', ['-v', 'error', '-ss', tv.toFixed(3), '-i', file, '-frames:v', '1', '-vf', `scale=${SW}:${sh}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 64 << 20, timeout: 20000 });
      if (r.status !== 0 || r.stdout.length < SW * sh * 4) continue;
      const px = new Uint8ClampedArray(r.stdout.buffer, r.stdout.byteOffset, SW * sh * 4).slice(); keyAlpha(px, item.chroma);
      const xs = [], ys = []; let cnt = 0;
      for (let y = 0; y < sh; y++) for (let x = 0; x < SW; x++) if (px[(y * SW + x) * 4 + 3] > 128) { xs.push(x); ys.push(y); cnt++; }
      if (cnt < SW * sh * 0.002) { rows.push({ t: tl, none: true }); continue; }
      xs.sort((a, b) => a - b); ys.sort((a, b) => a - b); const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
      const x0 = q(xs, 0.01), x1 = q(xs, 0.99), y0 = q(ys, 0.01), y1 = q(ys, 0.99); const cv = (v, vs, o) => Math.round(o + (v / vs) * (vs === SW ? vw : vh) * s);
      rows.push({ t: tl, x0: cv(x0, SW, ox), x1: cv(x1 + 1, SW, ox), y0: cv(y0, sh, oy), y1: cv(y1 + 1, sh, oy), cover: Math.round(100 * cnt / (SW * sh)) });
      if (i === Math.floor(N / 2) || !mid) mid = px;
    }
    if (!rows.length) { fs.writeFileSync(jsonP, JSON.stringify({ none: true })); return null; } // remembered too: no subject must not mean 6 decodes on every prompt
    // keyed sample on mid-grey so the subject is visible (transparent = grey)
    let image = null;
    if (mid) {
      const out = Buffer.alloc(SW * sh * 3); for (let i = 0, j = 0; i < mid.length; i += 4, j += 3) { const a = mid[i + 3] / 255; for (let c = 0; c < 3; c++) out[j + c] = Math.round(mid[i + c] * a + 128 * (1 - a)); }
      const p = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${SW}x${sh}`, '-i', '-', '-vf', 'scale=960:-2:flags=neighbor', path.join(dir, imgRel)], { input: out, timeout: 20000 });
      if (p.status === 0) image = imgRel;
    }
    const kc = item.chroma.keyColor; const lines = rows.map((r) => r.none ? `- t=${r.t.toFixed(1)}s: no subject visible` : `- t=${r.t.toFixed(1)}s: x ${r.x0}–${r.x1}, y ${r.y0}–${r.y1} (≈${r.x1 - r.x0}×${r.y1 - r.y0}px, ${r.cover}% of the picture)`);
    const short = len < sceneLen - 0.3 ? `IMPORTANT: this footage lasts only ${len.toFixed(1)}s but the scene is ${sceneLen.toFixed(1)}s long: the subject is on screen from 0s to ${len.toFixed(1)}s of the scene and NOT after that (the rest has no picture under it, so your scene must carry it alone). Plan the subject-related moments inside that first part.\n` : '';
    const res = { image, text: `${short}Keyed subject position (canvas ${W}×${H}, x to the right, y down; measured with the same chroma key the render uses):\n${lines.join('\n')}` };
    fs.writeFileSync(jsonP, JSON.stringify(res)); return res;
  } catch { return null; }
}

// A keyed ASSET (green-screen clip or image the scene places itself, from an Assets node on a Filter): what it looks like and how it is framed.
// Reports the file's own frame (size, length) and where the subject sits inside it, as fractions, plus a keyed sample image.
export function assetKeyInfo(dir, rel, chroma) {
  try {
    const file = path.join(dir, rel); const st = fs.statSync(file); const isImg = /\.(png|jpe?g|webp|gif|bmp)$/i.test(rel);
    const info = probe(file); const vw = info.width, vh = info.height; if (!vw || !vh) return null;
    const dur = isImg ? 0 : info.duration || 0;
    const key = crypto.createHash('sha1').update(JSON.stringify([rel, st.mtimeMs, chroma, 'asset', 1])).digest('hex').slice(0, 14);
    const cacheDir = path.join(dir, 'cache', 'subject'); const jsonP = path.join(cacheDir, `a-${key}.json`); const imgRel = `cache/subject/a-${key}.png`;
    const hit = cached(dir, jsonP); if (hit !== undefined) return hit;
    fs.mkdirSync(cacheDir, { recursive: true });
    const sh = Math.max(2, Math.round(SW * vh / vw / 2) * 2); const times = isImg ? [0] : [0, 0.25, 0.5, 0.75, 1].map((f) => Math.max(0, Math.min(dur * f, dur - 0.05)));
    let u = null, mid = null;
    for (let i = 0; i < times.length; i++) {
      const args = ['-v', 'error', ...(isImg ? [] : ['-ss', times[i].toFixed(3)]), '-i', file, '-frames:v', '1', '-vf', `scale=${SW}:${sh}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'];
      const r = spawnSync('ffmpeg', args, { maxBuffer: 64 << 20, timeout: 20000 }); if (r.status !== 0 || r.stdout.length < SW * sh * 4) continue;
      const px = new Uint8ClampedArray(r.stdout.buffer, r.stdout.byteOffset, SW * sh * 4).slice(); keyAlpha(px, chroma);
      let x0 = SW, x1 = -1, y0 = sh, y1 = -1, cnt = 0;
      for (let y = 0; y < sh; y++) for (let x = 0; x < SW; x++) if (px[(y * SW + x) * 4 + 3] > 128) { cnt++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (cnt < SW * sh * 0.002) continue;
      u = u ? { x0: Math.min(u.x0, x0), x1: Math.max(u.x1, x1), y0: Math.min(u.y0, y0), y1: Math.max(u.y1, y1) } : { x0, x1, y0, y1 };
      if (!mid || i === Math.floor(times.length / 2)) mid = px;
    }
    let image = null;
    if (mid) {
      const out = Buffer.alloc(SW * sh * 3); for (let i = 0, j = 0; i < mid.length; i += 4, j += 3) { const a = mid[i + 3] / 255; for (let c = 0; c < 3; c++) out[j + c] = Math.round(mid[i + c] * a + 128 * (1 - a)); }
      const p = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${SW}x${sh}`, '-i', '-', '-vf', 'scale=640:-2:flags=neighbor', path.join(dir, imgRel)], { input: out, timeout: 20000 });
      if (p.status === 0) image = imgRel;
    }
    const pct = (v) => Math.round(v * 100);
    const subject = u ? `the subject fills x ${pct(u.x0 / SW)}–${pct((u.x1 + 1) / SW)}% and y ${pct(u.y0 / sh)}–${pct((u.y1 + 1) / sh)}% of the file's frame (the rest is transparent after keying)` : 'no subject could be found with the current key settings';
    const res = { image, file: rel, kind: isImg ? 'image' : 'video', width: vw, height: vh, durationSec: dur, text: `${rel}: ${isImg ? 'image' : `video, ${dur.toFixed(1)}s`}, ${vw}×${vh} (aspect ${(vw / vh).toFixed(2)}); ${subject}` };
    fs.writeFileSync(jsonP, JSON.stringify(res)); return res;
  } catch { return null; }
}
