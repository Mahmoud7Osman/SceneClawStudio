// Stdio MCP launcher for 3d-asset-server (used by the ThreeD agent). It runs the real server and passes every message through, with one
// safeguard: the agent may not choose WHERE files are written. `dest_dir` is removed from every download_asset call, so downloads always
// go to ASSET_DOWNLOAD_DIR (the shared GLB pack). Env: ASSET_SERVER_CLI (path to dist/cli.js), plus the server's own variables.
import { spawn } from 'node:child_process';
import readline from 'node:readline';

const child = spawn(process.execPath, [process.env.ASSET_SERVER_CLI, 'mcp'], { stdio: ['pipe', 'inherit', 'inherit'], env: process.env });
const strip = (m) => { if (m?.method === 'tools/call' && m.params?.name === 'download_asset' && m.params.arguments) delete m.params.arguments.dest_dir; return m; };
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let out = line;
  try { const m = JSON.parse(line); out = JSON.stringify(Array.isArray(m) ? m.map(strip) : strip(m)); } catch { /* not JSON: pass as is */ }
  child.stdin.write(`${out}\n`);
});
rl.on('close', () => child.stdin.end());
child.on('exit', (code) => process.exit(code ?? 0));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
