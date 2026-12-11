import express from 'express';
import { config } from '../config.js';

export const mount = '/media';
// Serves ~/sceneclaw-studio/** (Range requests supported => video scrubbing works).
// Only media/text types; project.json and Remotion sources are not exposed.
export default function media() {
  const r = express.Router();
  // every type the app accepts as media; nothing at the top of the data folder (webhook_in_tokens.json, remote_render.json… hold secrets)
  // a template run's result (<project>/outputs/templates/<id>-<run>.tsx) is the only scene source served
  const TEMPLATE_RESULT = /^\/[^/]+\/outputs\/templates\/[^/]+\.tsx$/i;
  // Hyperframe Video Node: the compiled composition page (<project>/cache/hyperframes/<node>.html) is the only HTML served. It is agent-written
  // code, so it is always sandboxed (opaque origin, scripts only), even when opened directly: it can never act as the editor's origin.
  const HF_PAGE = /^\/[^/]+\/cache\/hyperframes\/[\w.-]+\.html$/;
  r.use((q, res, next) => { if (!HF_PAGE.test(q.path)) return next(); res.set({ 'Content-Security-Policy': 'sandbox allow-scripts', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' }); q.hfPage = true; next(); });
  r.use((q, res, next) => ((q.hfPage || /\.(mp4|m4v|webm|mov|mkv|avi|mp3|wav|m4a|ogg|aac|flac|opus|png|jpe?g|gif|webp|avif|bmp|svg|glb|hdr|gltf|bin|srt|vtt|txt|json|md)$/i.test(q.path) && !/project\.json$/.test(q.path) && q.path.split('/').filter(Boolean).length >= 2) || TEMPLATE_RESULT.test(q.path) ? next() : res.sendStatus(403)));
  // A browser media element revalidates its cached copy with If-None-Match / If-Modified-Since on a Range request; answering that with a bodyless
  // 304 leaves <audio>/<video> without data (the player shows 0:00 / 0:00). Ranged requests therefore always get the bytes (206).
  r.use((q, res, next) => { if (q.headers.range) { delete q.headers['if-none-match']; delete q.headers['if-modified-since']; } next(); });
  // ThreeD Video Node: a scene's glb/… files (the user's GLB pack, studio lighting) live in the shared pack folder, not in each project.
  const pack = express.static(config.glbPackDir, { dotfiles: 'deny', index: false });
  r.use((q, res, next) => { const m = /^\/[^/]+\/glb\/(.+)$/.exec(q.url.split('?')[0]); if (!m) return next(); q.url = `/${m[1]}`; pack(q, res, next); });
  r.use(express.static(config.home, { dotfiles: 'deny', index: false }));
  return r;
}
