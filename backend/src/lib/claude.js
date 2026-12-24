import { spawn } from 'node:child_process';
import { config } from '../config.js';
import { turnLimit } from './agentlimits.js';

// Runs `claude -p` in stream-json mode and turns its output into simple events:
//   {type:'text', text} | {type:'tool', id, name, summary, input} | {type:'tool_result', id, ok, preview}
//   {type:'usage', costUsd, durationMs, turns, tokens:{input, cacheWrite, cacheRead, output}}
// Resolves with the final result text.
// Token hygiene: `--tools` removes every tool definition that is not needed (they cost ~17K tokens per call; --allowedTools only
// auto-approves). The isolation flags keep the user's own MCP servers, skills and memory out of agent runs.
//   mcpServers: { name: {type:'http', url, headers} } passed explicitly (user-level MCP config is ignored)   resume: session id to continue
//   addDirs: folders readable besides cwd (default: the whole data folder). Pass [] to confine an agent to cwd and its allow rules (it browses the web)
// In the Docker image the app's user may use sudo (Dockerfile): an agent that has a shell is told how
const rootNote = (tools) => (process.env.SCENECLAW_NODE_PASSWORD && tools.includes('Bash')
  ? '## This machine\nA SceneClaw container. You are the user `node`, who may use sudo: the password is in $SCENECLAW_NODE_PASSWORD, so `echo "$SCENECLAW_NODE_PASSWORD" | sudo -S <command>`. Install system packages this way (`apt-get update` first), and only when the task needs them.' : '');
// Browser sign-ins kept inside the data home (Docker, lib/vdesktop/profile.js) are not for agents to read
const keptOut = () => { const d = process.env.SCENECLAW_VDESKTOP_DATA; return d ? ['Read', 'Edit'].map((t) => `${t}(//${d.replace(/^\/+/, '')}/**)`).join(',') : ''; };
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const pickEffort = (v) => (EFFORTS.includes(v) ? v : undefined);
export function runClaude({ cwd, prompt, system, model, effort, allowedTools = [], mcpServers, resume, maxTurns, permissionMode, onEvent, onSession, signal, addDirs = [config.home] }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('cancelled')); // a listener added to an already-aborted signal never fires: do not start at all
    const args = ['-p', '--output-format', 'stream-json', '--verbose'];
    if (model) args.push('--model', model);
    if (EFFORTS.includes(effort)) args.push('--effort', effort);
    system = [system, rootNote(allowedTools)].filter(Boolean).join('\n\n');
    if (system) args.push('--append-system-prompt', system);
    args.push('--tools', [...new Set(allowedTools.filter((t) => !t.startsWith('mcp__')).map((t) => t.replace(/\(.*$/, '')))].join(','));
    args.push('--strict-mcp-config', '--disable-slash-commands', '--setting-sources', 'project');
    if (mcpServers) args.push('--mcp-config', JSON.stringify({ mcpServers }));
    if (resume) args.push('--resume', resume);
    const turns = turnLimit(maxTurns); // Settings → Agents can raise or remove it
    if (turns) args.push('--max-turns', String(turns));
    if (allowedTools.length) args.push('--allowedTools', allowedTools.join(','));
    if (keptOut()) args.push('--disallowedTools', keptOut());
    if (permissionMode) args.push('--permission-mode', permissionMode);
    for (const dir of addDirs) args.push('--add-dir', dir);
    if (process.env.SCENECLAW_LOG_PROMPTS !== '0') logPrompt({ cwd, prompt, system, model: effort ? `${model || 'default'}/${effort}` : model, allowedTools, mcpServers, resume, maxTurns: turns });
    const child = spawn(config.claudeBin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '', err = '', final = '', isError = false, sessionId = null;
    const handle = (line) => {
      let m; try { m = JSON.parse(line); } catch { return; }
      if (m.session_id && m.session_id !== sessionId) { sessionId = m.session_id; onSession?.(sessionId); }
      if (m.type === 'assistant') {
        for (const b of m.message?.content || []) {
          if (b.type === 'text' && b.text?.trim()) onEvent({ type: 'text', text: b.text });
          if (b.type === 'tool_use') onEvent({ type: 'tool', id: b.id, name: b.name, input: b.input, summary: summarize(b.input, cwd) });
        }
      } else if (m.type === 'user') {
        for (const b of m.message?.content || []) {
          if (b.type === 'tool_result') {
            const t = typeof b.content === 'string' ? b.content : (b.content || []).map((c) => c.text || '').join('');
            onEvent({ type: 'tool_result', id: b.tool_use_id, ok: !b.is_error, preview: t.slice(0, 300), full: t.slice(0, 20000) });
          }
        }
      } else if (m.type === 'result') {
        final = m.result || ''; isError = !!m.is_error;
        if (m.subtype === 'error_max_turns') { isError = true; final = `turn limit reached (${turns} turns) before the agent finished. Raise or remove it in Settings → Agents.`; }
        const u = m.usage || {};
        onEvent({ type: 'usage', costUsd: m.total_cost_usd, durationMs: m.duration_ms, turns: m.num_turns, tokens: { input: u.input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 } });
      }
    };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); // decode across chunk boundaries (multi-byte chars)
    child.stdout.on('data', (b) => { buf += b; let i; while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); } });
    child.stderr.on('data', (b) => { err += b; });
    child.on('error', reject);
    const onAbort = () => child.kill('SIGTERM');
    child.on('close', (code) => { signal?.removeEventListener('abort', onAbort); if (signal?.aborted) return reject(new Error('cancelled')); code === 0 && !isError ? resolve(final) : reject(new Error(final || err.trim() || `claude exited with ${code}`)); });
    signal?.addEventListener('abort', onAbort);
    child.stdin.end(prompt);
  });
}

function summarize(input = {}, cwd) {
  const v = input.file_path || input.path || input.command || input.pattern || input.url || JSON.stringify(input);
  return String(v).replace(cwd + '/', '').slice(0, 200);
}

// Prints the full prompt of every claude call (all nodes, toolbox tools, agents) to the terminal. Disable with SCENECLAW_LOG_PROMPTS=0.
let callNo = 0;
function logPrompt({ cwd, prompt, system, model, allowedTools, mcpServers, resume, maxTurns }) {
  const n = ++callNo, bar = '='.repeat(100);
  const chars = (prompt || '').length + (system || '').length;
  console.log(`\n${bar}\n[PROMPT #${n}] ${new Date().toISOString()}  model=${model || 'default'}  maxTurns=${maxTurns ?? '-'}  resume=${resume || 'no'}  ~${Math.round(chars / 4)} tokens (${chars} chars)\ncwd: ${cwd}\ntools: ${allowedTools.join(', ') || '(none)'}  mcp: ${Object.keys(mcpServers || {}).join(', ') || '(none)'}`);
  if (system) console.log(`${'-'.repeat(40)} SYSTEM (--append-system-prompt) ${'-'.repeat(40)}\n${system}`);
  console.log(`${'-'.repeat(40)} USER PROMPT (stdin) ${'-'.repeat(40)}\n${prompt}\n${bar}\n`);
}
