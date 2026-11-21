import express from 'express';
import { config } from '../config.js';

export const mount = '/media';
// Serves ~/sceneflow-studio/** (Range requests supported => video scrubbing works).
// Only media/text types; project.json and Remotion sources are not exposed.
export default function media() {
  const r = express.Router();
  r.use((q, res, next) => (/\.(mp4|webm|mov|mkv|mp3|wav|m4a|ogg|aac|flac|opus|png|jpe?g|gif|webp|svg|glb|srt|vtt|txt|json|md)$/i.test(q.path) && !/project\.json$/.test(q.path) ? next() : res.sendStatus(403)));
  r.use(express.static(config.home, { dotfiles: 'deny', index: false }));
  return r;
}
