import { getProject } from '../storage.js';
import { normalizeOut, sendOut } from '../outwebhook.js';

// "Outgoing Webhook" node: sends its request (fields + project-wide $$placeholders$$). params: { node, event?, source? }
export default async function outwebhookExecutor({ projectId, meta, params, emit, signal }) {
  const node = getProject(projectId).nodes.find((n) => n.id === params.node && n.type === 'outwebhook');
  if (!node) throw new Error('Outgoing Webhook node not found.');
  const cfg = normalizeOut(node.data, node.id);
  if (!cfg.url) throw new Error('No URL is set on this Outgoing Webhook.');
  meta.label = 'outgoing webhook';
  emit({ type: 'phase', phase: 'sending' });
  const res = await sendOut({ projectId, cfg, ctx: { event: params.event || 'manual', source: params.source || '' }, signal, log: (text) => emit({ type: 'log', text }) });
  return { httpStatus: res.status, response: res.snippet, attempts: res.attempts };
}
