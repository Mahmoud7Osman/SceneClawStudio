import express from 'express';
import { getRemoteConfig, saveRemoteConfig, normalizeServerUrl, newToken, REMOTE_PORT } from '../lib/remoteconfig.js';
import { applyRemoteConfig, remoteStatus } from '../lib/remoteserver.js';
import { testServer } from '../lib/remoteclient.js';

// Settings for remote rendering (this app only: the other instance talks to the 9988 listener, not to these routes).
export const mount = '/api/remote-render';
export default function remoteRender() {
  const r = express.Router(); const view = () => ({ ...getRemoteConfig(), ...remoteStatus(), port: REMOTE_PORT });
  r.get('/', (q, res) => res.json(view()));
  r.put('/', express.json(), (q, res) => {
    const b = q.body || {}; const patch = {};
    if (b.accept) patch.accept = { enabled: b.accept.enabled, token: b.accept.regenerate ? newToken() : b.accept.token };
    if (b.client) { patch.client = { url: b.client.url, token: b.client.token }; if (b.client.url) { try { patch.client.url = normalizeServerUrl(b.client.url); } catch (e) { return res.status(400).json({ error: e.message }); } } }
    saveRemoteConfig(patch); applyRemoteConfig(); res.json(view());
  });
  r.post('/test', express.json(), async (q, res) => {
    try { res.json({ ok: true, ...(await testServer(q.body?.url, q.body?.token)) }); } catch (e) { res.json({ ok: false, error: e.message }); }
  });
  return r;
}
