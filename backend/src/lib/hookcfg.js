// Settings shared by the Incoming Webhook and MCP Server listeners (one HTTP listener serves both): host/port, per-node tokens, base URL.
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { readJson, writeJson } from './fsx.js';

// WEBHOOK_HOST: the Docker image sets 0.0.0.0 so a published port (-p 127.0.0.1:9897:9897) reaches the listener inside the container
export const DEFAULTS = { host: process.env.WEBHOOK_HOST || '127.0.0.1', port: Number(process.env.WEBHOOK_PORT || 9897) };
export const MAX_BYTES = 256 * 1024 * 1024;
const cfgFile = () => path.join(config.home, 'webhook_in_config.json'); const tokFile = () => path.join(config.home, 'webhook_in_tokens.json');
export const webhookConfig = () => { const c = readJson(cfgFile(), {}) || {}; return { host: c.host || DEFAULTS.host, port: Number(c.port) || DEFAULTS.port }; };
// The node's token, created on first use. Only the editor (and $$video_url$$) may create one: the listener checks with existingToken,
// so requests to made-up project/node ids cannot grow the token file.
export function tokenFor(pid, nodeId, regenerate = false) {
  const all = readJson(tokFile(), {}) || {}; const k = `${pid}/${nodeId}`;
  if (!all[k] || regenerate) { all[k] = crypto.randomBytes(24).toString('hex'); writeJson(tokFile(), all); }
  return all[k];
}
export const existingToken = (pid, nodeId) => (readJson(tokFile(), {}) || {})[`${pid}/${nodeId}`] || null;
// The key in a $$video_url$$ link: derived from the MCP Server node's token, so it opens the latest render and nothing else (it cannot
// call tools), and regenerating the node's token revokes every link made with it.
export const videoLinkKey = (nodeToken) => crypto.createHmac('sha256', String(nodeToken)).update('sceneclaw-video-link').digest('hex').slice(0, 40);

const hostPart = (h) => (h.includes(':') ? `[${h.replace(/^\[|\]$/g, '')}]` : h); // IPv6 literals need brackets in a URL
// The address callers use. DEFAULT: the frontend port (FRONTEND_PORT, 9898): its proxy (frontend/hook-proxy.js) forwards /hooks, /mcp… to the listener, so one
// published port reaches the editor AND every HTTP-serving node. Any new node that answers HTTP must build its URLs with this function.
// WEBHOOK_PUBLIC_URL replaces it (a tunnel / reverse-proxy domain, a LAN IP). directUrl() is the listener's own address (host:port), the optional second route.
export const baseUrl = () => { const pub = String(process.env.WEBHOOK_PUBLIC_URL || '').trim().replace(/\/+$/, ''); if (/^https?:\/\//i.test(pub)) return pub; return `http://localhost:${Number(process.env.FRONTEND_PORT) || 9898}`; };
export const directUrl = () => { const c = webhookConfig(); return `http://${['0.0.0.0', '::'].includes(c.host) ? 'localhost' : hostPart(c.host)}:${c.port}`; };
