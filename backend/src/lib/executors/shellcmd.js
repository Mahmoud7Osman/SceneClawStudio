import { spawn } from 'node:child_process';
import { getProject, projectDir } from '../storage.js';
import { resolveInputs } from '../outinputs.js';

export const SHELL_INPUT = { id: 'cmd', name: 'command', type: 'text' };

// The command a Run Shell Command node would run: the text wired to its input port when there is some, else the one typed in the node.
export function shellCommandOf(projectId, node) {
  const r = resolveInputs(projectId, node.id, [SHELL_INPUT])[0];
  if (r?.error) throw new Error(`Input: ${r.error}.`);
  const wired = r?.text?.trim();
  return { command: wired || String(node.data?.command || '').trim(), fromInput: !!wired, supplier: wired ? r.supplier : null };
}

// "Run Shell Command" node: runs the command through the system shell (pipes, &&, $VARS, globs all work), in the project folder.
// A command wired into the input port is DATA from another node (a Variable an Incoming Webhook / MCP call filled, a transcript, a web
// capture…) and runs unchecked, with this user's rights: the run is flagged (meta.commandFrom, a warning line in the log) so it is visible.
// Exit code 0 -> finished; anything else -> failed (so On Fail fires). params: { node }
export default async function shellcmdExecutor({ projectId, meta, params, emit, signal }) {
  const node = getProject(projectId).nodes.find((n) => n.id === params.node && n.type === 'shellcmd');
  if (!node) throw new Error('Run Shell Command node not found.');
  const { command, fromInput, supplier } = shellCommandOf(projectId, node);
  if (!command) throw new Error('There is no command to run.');
  meta.label = `shell · ${command.split('\n')[0].slice(0, 60)}`;
  emit({ type: 'phase', phase: 'running-command' });
  if (fromInput) { meta.commandFrom = supplier || 'input'; emit({ type: 'log', text: `WARNING: this command was not typed in the node: it is the text of “${supplier || 'the wired node'}” (input port), run as is through the shell. Anything that can change that node (an Incoming Webhook, an MCP call, a transcript, a web capture) can run commands on this machine.` }); }
  emit({ type: 'log', text: `$ ${command}${fromInput ? '   (from the input port)' : ''}` });
  const code = await new Promise((resolve, reject) => {
    const child = spawn(command, { shell: true, cwd: projectDir(projectId), detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    const kill = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ } };
    if (signal?.aborted) kill(); else signal?.addEventListener('abort', kill, { once: true });
    const pipe = (prefix) => { let buf = ''; child.once('close', () => buf.trim() && emit({ type: 'log', text: prefix + buf })); return (c) => { buf += c; const lines = buf.split('\n'); buf = lines.pop(); lines.forEach((l) => l.trim() && emit({ type: 'log', text: prefix + l })); }; }; // the unfinished last line is logged once, at close
    child.stdout.setEncoding('utf8').on('data', pipe(''));
    child.stderr.setEncoding('utf8').on('data', pipe('stderr: '));
    child.on('error', reject);
    child.on('close', (c, sig) => { signal?.removeEventListener('abort', kill); resolve(sig ? `signal ${sig}` : c); });
  });
  if (code !== 0) throw new Error(`The command ${typeof code === 'string' ? `was stopped (${code})` : `exited with code ${code}`}.`);
  return { exitCode: 0 };
}
