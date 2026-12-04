import { manimStatus } from '../lib/manim.js';
import express from 'express';

export const mount = '/api/manim';
export default function manim() {
  const r = express.Router();
  r.get('/status', (_q, res, next) => manimStatus().then((s) => res.json(s), next));
  return r;
}
