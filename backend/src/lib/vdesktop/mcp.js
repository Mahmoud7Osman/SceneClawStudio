// A private MCP server for ONE Virtual Desktop run (Streamable HTTP, JSON replies): loopback only, a random port and a random token, gone with the run.
import http from 'node:http';
import crypto from 'node:crypto';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_BODY = 1024 * 1024;

export async function serveMcp({ tools, call }) {
  const token = crypto.randomBytes(24).toString('hex');
  async function handle(m) {
    const { id, method, params } = m || {}; if (id === undefined) return null; // a notification
    const ok = (result) => ({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') return ok({ protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'desktop', version: '1.0.0' } });
    if (method === 'ping') return ok({});
    if (method === 'tools/list') return ok({ tools });
    if (method === 'tools/call') {
      try { return ok({ content: await call(params?.name, params?.arguments), isError: false }); }
      catch (e) { return ok({ content: [{ type: 'text', text: String(e.message || e) }], isError: true }); }
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }
  const server = http.createServer((req, res) => {
    const reply = (status, body) => { res.writeHead(status, body ? { 'Content-Type': 'application/json' } : {}); res.end(body ? JSON.stringify(body) : undefined); };
    if (req.headers.authorization !== `Bearer ${token}` || !/^127\.0\.0\.1:\d+$/.test(req.headers.host || '')) return reply(401);
    if (req.method !== 'POST') return reply(405);
    let raw = ''; req.setEncoding('utf8');
    req.on('data', (b) => { raw += b; if (raw.length > MAX_BODY) req.destroy(); });
    req.on('end', async () => {
      let body; try { body = JSON.parse(raw); } catch { return reply(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
      const out = []; for (const m of Array.isArray(body) ? body : [body]) { const r = await handle(m); if (r) out.push(r); }
      if (!out.length) return reply(202);
      reply(200, Array.isArray(body) ? out : out[0]);
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return {
    config: { type: 'http', url: `http://127.0.0.1:${server.address().port}/mcp`, headers: { Authorization: `Bearer ${token}` } },
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
