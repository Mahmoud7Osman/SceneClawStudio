// Project-wide $$placeholders$$ for Outgoing Webhooks. They describe the PROJECT, not one event, so any node can use them whenever it is
// triggered: $$video_data$$ is always the latest finished full render (if there is one), $$project$$ is the project name, and so on.
// This list is the single source for the panel's reference, the dry-run preview and the sender.
import fs from 'node:fs';
import path from 'node:path';
import { getProject, projectDir } from './storage.js';
import { safeJoin } from './fsx.js';
import { listRuns } from './runs.js';
import { MIME } from './exporter.js';
import { describeRuntime, renderStatus } from './runtime.js';
import { tokenFor, videoLinkKey, baseUrl } from './hookcfg.js';

export const PLACEHOLDERS = [
  { name: 'project', desc: 'The project name', example: 'My video' },
  { name: 'project_id', desc: 'The project id (the folder name)', example: 'my-video' },
  { name: 'event', desc: 'What triggered this send: preview, render, finish, fail, webhook or manual', example: 'preview' },
  { name: 'source', desc: 'Title of the node whose trigger fired (empty when sent manually)', example: 'Finish' },
  { name: 'timestamp', desc: 'Now, ISO 8601 (UTC)', example: '2026-11-28T12:00:00.000Z' },
  { name: 'date', desc: 'Today, YYYY-MM-DD', example: '2026-11-28' },
  { name: 'runtime_status', desc: 'Rendering and preview generation only. While one is running, what it is doing, e.g. “Rendering in progress (quality 70/100, MP4, 1920×1080 at 30 fps): 42% done” or “Generating previews: Video node 2/5 “Intro”, 40% done”. Otherwise how the most recent one ended, e.g. “Rendering finished on 29 Nov 2026 at 22:41 (GMT+1)” or “Preview generation failed on …”', example: 'Rendering finished on 29 Nov 2026 at 22:41 (GMT+1)' },
  { name: 'runtime_busy', desc: '“true” while anything is running, else “false”', example: 'false' },
  { name: 'last_error', desc: 'The message of the last error that fired an On Fail port in this project (just the message, no type or stack trace), e.g. “Could not reach the webhook: ECONNREFUSED”. Empty until something has failed. Every node with an On Fail port updates it when it fails, wired or not', example: 'Could not reach the webhook: ECONNREFUSED' },
  { name: 'preview_status', desc: 'Result of the latest preview generation: done, failed, cancelled, running or none', example: 'done' },
  { name: 'preview_at', desc: 'When the latest preview generation ended (ISO), empty if none', example: '' },
  { name: 'video_available', desc: '“true” when a finished render exists, else “false”', example: 'true' },
  { name: 'video_name', desc: 'File name of the latest finished render (empty if none)', example: 'my-video-ab12.mp4' },
  { name: 'video_format', desc: 'Its format: mp4, webm, gif, mp3…', example: 'mp4' },
  { name: 'video_mime', desc: 'Its MIME type', example: 'video/mp4' },
  { name: 'video_size', desc: 'Its size in bytes (0 if none)', example: '8123456' },
  { name: 'video_at', desc: 'When it finished rendering (ISO), empty if none', example: '' },
  { name: 'video_run_id', desc: 'Id of the render run that made it', example: 'mx0u…' },
  { name: 'video_url', desc: 'A download link for the latest render, served by this project’s MCP Server node. Its key only downloads the render (it cannot call the MCP tools); regenerating the node’s token revokes it (empty when the project has none or nothing is rendered)', example: 'http://127.0.0.1:9897/mcp-files/my-video/video?token=…' },
  { name: 'video_data', desc: 'The latest render itself. JSON body: base64 text. Multipart body: attached as a file (use a File-type field). Empty / skipped when no render exists', example: '<base64>', file: true },
];
export const NAMES = new Set(PLACEHOLDERS.map((p) => p.name));

// the latest finished full render (not a per-node render, not a draft)
export function latestVideo(projectId) {
  const runs = listRuns(projectId).filter((r) => ((r.kind === 'render' && r.scope !== 'node' && !r.draft) || r.kind === 'export') && r.status === 'done' && r.output);
  for (const r of runs.sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0))) {
    let file; try { file = safeJoin(projectDir(projectId), r.output); } catch { continue; }
    if (!fs.existsSync(file)) continue;
    const ext = file.split('.').pop().toLowerCase();
    return { file, name: file.split('/').pop(), ext, mime: MIME[ext] || 'application/octet-stream', size: fs.statSync(file).size, runId: r.id, at: r.endedAt ? new Date(r.endedAt).toISOString() : '' };
  }
  return null;
}

// ---- $$last_error$$: the message of the last failure of a node that has an On Fail port. Kept per project, in memory and in <project>/.last_error.json.
const lastErr = new Map();
const lastErrFile = (pid) => path.join(projectDir(pid), '.last_error.json');
export function setLastError(pid, message) {
  const m = String(message ?? '').replace(/^(?:[A-Za-z]*Error|Error): /, '').trim().slice(0, 4000) || 'The run failed without a message.';
  lastErr.set(pid, m); try { fs.writeFileSync(lastErrFile(pid), JSON.stringify({ message: m, at: new Date().toISOString() })); } catch { /* memory copy still works */ }
}
export function lastError(pid) {
  if (lastErr.has(pid)) return lastErr.get(pid);
  let m = ''; try { m = String(JSON.parse(fs.readFileSync(lastErrFile(pid), 'utf8')).message || ''); } catch { /* none yet */ }
  lastErr.set(pid, m); return m;
}

// ctx = { event, source }
export function projectVars(projectId, ctx = {}) {
  let name = projectId; try { name = getProject(projectId).name || projectId; } catch { /* keep id */ }
  const v = latestVideo(projectId); const now = new Date();
  const prev = listRuns(projectId, { kind: 'pipeline' }).find((r) => !r.node && !r.parent && !/^Whole-video/.test(r.label || '')); // the last "Generate Preview": not a child pipeline, not a whole-video change / frame fix
  const rt = describeRuntime(projectId);
  let video_url = '';
  try { const srv = v && getProject(projectId).nodes.find((n) => n.type === 'mcpserver' && n.data?.enabled !== false); if (srv) video_url = `${baseUrl()}/mcp-files/${encodeURIComponent(projectId)}/video?reverse_proxy=${videoLinkKey(tokenFor(projectId, srv.id))}`; /* a download-only key, never the node token (that one can call tools) */ } catch { /* no link */ }
  const vars = {
    last_error: lastError(projectId), runtime_status: renderStatus(projectId).text, runtime_busy: rt.busy ? 'true' : 'false', video_url,
    project: name, project_id: projectId, event: ctx.event || 'manual', source: ctx.source || '', timestamp: now.toISOString(), date: now.toISOString().slice(0, 10),
    preview_status: prev ? (prev.status === 'interrupted' ? 'failed' : prev.status) : 'none', preview_at: prev?.endedAt ? new Date(prev.endedAt).toISOString() : '',
    video_available: v ? 'true' : 'false', video_name: v?.name || '', video_format: v?.ext || '', video_mime: v?.mime || '', video_size: String(v?.size || 0), video_at: v?.at || '', video_run_id: v?.runId || '',
  };
  return { vars, video: v };
}

const RE = /\$\$([a-z][a-z0-9_]*)\$\$/g;
export const placeholdersIn = (s) => [...String(s ?? '').matchAll(RE)].map((m) => m[1]);
// Expand placeholders in `text`. mode: 'plain' | 'json' (escape for inside a JSON string) | 'url' (percent-encode) | 'form' (a multipart text part: no file data).
// Unknown names stay as written (so a literal $$thing$$ is not destroyed) and are reported through `warn`.
export async function expand(text, { vars, video }, mode = 'plain', warn = () => {}) {
  const s = String(text ?? ''); let out = ''; let last = 0;
  for (const m of s.matchAll(RE)) {
    out += s.slice(last, m.index); last = m.index + m[0].length; const n = m[1]; let val;
    if (n === 'video_data') {
      if (mode === 'form') throw new Error('$$video_data$$ cannot go into a text field of a multipart body: use a field of type “File”.');
      val = video ? (await fs.promises.readFile(video.file)).toString('base64') : ''; out += val; continue; // base64 needs no escaping
    }
    if (!(n in vars)) { warn(`Unknown placeholder $$${n}$$ was left as written.`); out += m[0]; continue; }
    val = String(vars[n]); out += mode === 'json' ? JSON.stringify(val).slice(1, -1) : mode === 'url' ? encodeURIComponent(val) : val;
  }
  return out + s.slice(last);
}
