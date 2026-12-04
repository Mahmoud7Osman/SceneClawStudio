import path from 'node:path';
import { getProject, projectDir } from '../storage.js';
import { getRun } from '../runs.js';
import { safeJoin } from '../fsx.js';
import { normalizeWebhook, sendWebhook } from '../webhook.js';

// Sends a finished render to the Finish node's webhook.
// params: { run: <render/export run id> }  (manual "Send now")  or  { file, runId, format }  (automatic, straight after a render)
export default async function webhookExecutor({ projectId, meta, params, emit, signal }) {
  const project = getProject(projectId);
  const cfg = normalizeWebhook(project.nodes.find((n) => n.type === 'finish')?.data?.webhook);
  if (!cfg.url) throw new Error('No webhook URL is set on the Finish node.');
  let rel = params.file; let runId = params.runId; let format = params.format;
  if (!rel) {
    const r = getRun(projectId, params.run);
    if (!r || !['render', 'export'].includes(r.kind) || r.status !== 'done' || !r.output) throw new Error('That render is not finished.');
    rel = r.output; runId = r.id; format = r.format;
  }
  meta.sourceRun = runId;
  const file = safeJoin(projectDir(projectId), rel);
  emit({ type: 'phase', phase: 'sending' });
  const res = await sendWebhook({
    cfg, file, signal, log: (text) => emit({ type: 'log', text }),
    ctx: { name: `${projectId}-${runId}${path.extname(file)}`, project: project.name, projectId, runId, format },
  });
  return { httpStatus: res.status, response: res.snippet, attempts: res.attempts };
}
