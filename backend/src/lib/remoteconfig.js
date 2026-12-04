// Remote rendering settings, kept in <home>/remote_render.json (not in a project: it holds an access token).
//   accept: this SceneClaw takes render jobs from other instances on PORT (9988), protected by `token`
//   client: the other SceneClaw this one offloads renders to (Render dialog → "Remote Rendering")
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { readJson } from './fsx.js';

export const REMOTE_MAX_BYTES = 10 * 2 ** 30; // the largest project ZIP one remote render accepts (10 GB)
export const REMOTE_PORT = Number(process.env.SCENECLAW_REMOTE_PORT || 9988);
const file = () => path.join(config.home, 'remote_render.json');
const DEFAULT = { accept: { enabled: false, token: '' }, client: { url: '', token: '' } };
export const newToken = () => crypto.randomBytes(18).toString('base64url');
export function getRemoteConfig() {
  const j = readJson(file(), {}) || {};
  return { accept: { ...DEFAULT.accept, ...(j.accept || {}) }, client: { ...DEFAULT.client, ...(j.client || {}) } };
}
export function saveRemoteConfig(patch) {
  const cur = getRemoteConfig();
  const next = {
    accept: { enabled: patch.accept?.enabled ?? cur.accept.enabled, token: String(patch.accept?.token ?? cur.accept.token).trim() },
    client: { url: String(patch.client?.url ?? cur.client.url).trim(), token: String(patch.client?.token ?? cur.client.token).trim() },
  };
  if (next.accept.enabled && !next.accept.token) next.accept.token = newToken(); // never listen without a token
  fs.writeFileSync(file(), JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}
// "192.168.1.20" / "render-box:9988" / "http://host" -> "http://host:9988" (no path, port defaults to 9988)
export function normalizeServerUrl(raw) {
  let s = String(raw || '').trim(); if (!s) throw new Error('Enter the address of the other SceneClaw (host or host:9988).');
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  // URL drops a port that is the scheme's default (:80 for http, :443 for https): an explicitly typed one is kept, only a missing one becomes 9988
  const u = new URL(s); const typed = /^https?:\/\/(?:[^@/?#]*@)?(?:\[[^\]]*\]|[^/:?#]*):(\d+)/i.exec(s)?.[1]; const port = u.port || (typed ? String(Number(typed)) : String(REMOTE_PORT));
  return `${u.protocol}//${u.hostname.includes(':') ? `[${u.hostname.replace(/^\[|\]$/g, '')}]` : u.hostname}:${port}`;
}
