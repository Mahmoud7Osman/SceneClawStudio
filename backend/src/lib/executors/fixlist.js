// Fix List: goes through the items of the project's fix list ONE BY ONE (the Accumulative mode of Suggest changes), each as the same run a single
// "Suggest changes" would start: an item for one node = that node's own pipeline (its scene agent revises that node only); an item for "every node"
// = the whole-video change (globalfix). Each item carries the picture of the moment taken when it was added, so the agent sees what the user saw
// even after earlier items changed the scenes. A failed item does not stop the others; the run fails at the end and says which ones.
// An item of kind 'autofix' (Instant Auto Fix) has no text: the same run an Auto Fix on that frame would start (a detector model reviews the frame, then the
// scene agent(s) fix the findings): for the node showing the moment (framefix) or, when no single node does or the item is for every node, the whole video (globalfix).
// params: { node?: only the items of this node, ids?: [item ids], models?: {agentId: model}, efforts?: {agentId: effort} }
import { listAgents } from '../agents.js';
import { agentFitsNode } from '../engines.js';
import { getProject } from '../storage.js';
import { nodeTitle } from '../graph.js';
import { listRuns } from '../runs.js';
import * as fl from '../fixlist.js';
import * as fixhistory from '../fixhistory.js';
import { mmss } from './framefix.js';

const short = (t, n = 60) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
export default async function fixlistExecutor({ projectId, meta, params, emit, child, signal }) {
  if (listRuns(projectId, { status: 'running', kind: 'fixlist' }).some((r) => r.id !== meta.id)) throw new Error('A fix list is already being fixed: wait for it to finish.');
  const scenes = listAgents().filter((a) => a.enabled !== false && a.producesScene);
  if (!scenes.length) throw new Error('No enabled agent writes scenes (enable the Remotion Agent in Settings → Agents).');
  const list = fl.todo(projectId, { node: params.node, ids: params.ids });
  if (!list.length) throw new Error('The fix list has nothing to fix: add a change first (or every change is already done).');
  const n = list.length; const failures = []; let doneCount = 0;
  Object.assign(meta, { label: `Fix List · ${n} change${n === 1 ? '' : 's'}`, items: n });
  emit({ type: 'log', text: `Fixing ${n} change${n === 1 ? '' : 's'}, one by one.` });
  for (let i = 0; i < n; i++) {
    if (signal.aborted) break;
    let it = await fl.framed(projectId, list[i].id, signal); // wait for the picture: it also says which node shows the moment
    if (!it) continue; // deleted while the list was running
    if (signal.aborted) break;
    const project = getProject(projectId);
    const when = it.at == null ? 'general' : it.base === 'node' ? `${mmss(it.at)}${it.end > it.at ? `–${mmss(it.end)}` : ''} in ${nodeTitle(project.nodes.find((x) => x.id === it.node) || { id: it.node || '?', data: {} })}` : mmss(it.at);
    const tag = `${it.kind === 'autofix' ? 'Instant Auto Fix' : 'Fix'} ${i + 1}/${n} · ${when}`; const base = i / n;
    fl.mark(projectId, it.id, { status: 'running', runId: meta.id, error: undefined, ...(params.how === 'instant' ? { instant: true } : {}) });
    emit({ type: 'phase', phase: 'fixing' }); emit({ type: 'progress', value: base, label: `${tag}${it.kind === 'autofix' ? '' : `: ${short(it.text, 50)}`}` }); emit({ type: 'log', text: `${tag}: ${it.kind === 'autofix' ? `a ${it.detectModel || 'sonnet'} review of the frame, fixed by ${it.fixModel || 'opus'}` : short(it.text, 140)}` });
    const finish = (status, error) => { if (params.how === 'instant') { fl.drop(projectId, it.id); return; } // an Instant Auto Fix item only carried this run: it does not stay in the list
      fl.mark(projectId, it.id, { status, error: error ? String(error).slice(0, 600) : undefined, runId: status === 'waiting' ? undefined : meta.id, ...(status === 'done' ? { doneAt: Date.now() } : {}) }); };
    const spec = it.kind === 'autofix' ? specAuto(project, it) : specFor(project, it, scenes, params);
    if (spec.error) { finish('failed', spec.error); failures.push(`${when}: ${spec.error}`); emit({ type: 'log', text: `${tag}: ${spec.error}` }); continue; }
    if (spec.note) emit({ type: 'log', text: spec.note });
    let r;
    try { r = await child({ ...spec.run, label: tag, onProgress: (e) => emit({ type: 'progress', value: base + (e.value || 0) / n, label: `${tag} — ${e.label || 'working'}` }) }); }
    catch (e) { if (signal.aborted) { finish('waiting'); throw e; } r = { status: 'failed', error: e.message }; }
    if (signal.aborted) { finish('waiting'); break; }
    if (r.status === 'done') {
      finish('done'); doneCount++;
      if (!r.clean) { // something was changed: keep it in "Fixes made" (a frame the reviewer found nothing wrong with is not a fix)
        const auto = it.kind === 'autofix'; const nodeT = it.node ? nodeTitle(project.nodes.find((x) => x.id === it.node) || { id: it.node, data: {} }) : undefined;
        fixhistory.record(projectId, { kind: auto ? (params.how === 'instant' ? 'instant' : 'accum') : 'suggest', from: params.how === 'instant' ? 'web' : 'list', text: auto ? undefined : it.text, detail: auto ? fixhistory.titlesOf(projectId, r.findings) : undefined,
          at: it.at, end: it.end > it.at ? it.end : undefined, base: it.base, node: it.node, nodeTitle: nodeT, nodeAt: it.nodeAt, fps: it.fps, frameNo: it.frameNo, frameFrom: it.frame, detect: auto ? it.detectModel : undefined, fix: auto ? it.fixModel : undefined, runId: meta.id });
      }
    }
    else { const why = r.error || r.status; finish('failed', why); failures.push(`${when}: ${short(why, 300)}`); emit({ type: 'log', text: `${tag} failed: ${short(why, 300)}` }); }
  }
  if (signal.aborted) throw new Error('cancelled');
  emit({ type: 'progress', value: 1, label: failures.length ? 'finished with problems' : 'done' });
  if (failures.length) throw new Error(`${failures.length} of ${n} change${n === 1 ? '' : 's'} could not be fixed (${doneCount} done; the failed ones stay in the list):\n${failures.map((f) => `• ${f}`).join('\n')}`);
  emit({ type: 'text', text: `All ${n} change${n === 1 ? ' was' : 's were'} applied, one by one.`, final: true });
  return { done: doneCount };
}

// the run for one item: the same params a single "Suggest changes" would send
export function specFor(project, it, scenes, params = {}) {
  const models = params.models || {}; const efforts = params.efforts || {};
  const single = it.end > it.at; const wantFrame = !!it.includeFrame && it.at != null && !single;
  const picture = wantFrame && it.frameState === 'ready' && it.frame ? it.frame : null;
  const took = it.at == null ? '' : it.base === 'node' ? `${mmss(it.at)} into this node` : `${mmss(it.at)} of the whole video`;
  const frameNote = picture ? `This picture shows ${took}, exactly as the user saw it when they added this change to the fix list. Earlier changes of the list may have been applied since, so the scene can already differ a little from the picture.` : undefined;
  const node = it.send === 'node' && it.node ? project.nodes.find((x) => x.id === it.node && (x.type === 'video' || x.type === 'scene')) : null;
  if (it.send === 'node' && it.node && !node && it.base === 'node') return { error: 'That video node does not exist any more.' };
  if (node) {
    const ids = scenes.filter((a) => agentFitsNode(a, node)).map((a) => a.id); if (!ids.length) return { error: 'No enabled scene agent fits this node.' };
    const nodeAt = it.base === 'node' ? it.at : it.nodeAt;
    const feedbackAt = nodeAt != null ? { start: nodeAt, ...(it.base === 'node' && single ? { end: it.end } : {}) } : undefined;
    return { run: { kind: 'pipeline', node: node.id, params: { scope: node.id, agents: ids, skipUnchanged: false, feedback: it.text, ...(feedbackAt ? { feedbackAt } : {}),
      ...(wantFrame && nodeAt != null ? { includeFrame: true, ...(picture ? { framePath: picture, frameNote } : {}) } : {}), render: 'none', models, efforts } } };
  }
  const note = it.send === 'node' && it.at != null && it.base === 'video' ? 'No single node shows that moment (or its picture could not be taken): the change goes to every node.' : undefined;
  return { note, run: { kind: 'globalfix', params: { mode: 'suggest', feedback: it.text, agents: scenes.map((a) => a.id), models, efforts,
    ...(it.at != null ? { seconds: it.at, includeFrame: wantFrame, ...(picture ? { framePath: picture, frameNode: it.node, frameNodeSeconds: it.nodeAt, frameFps: it.fps, frameNote } : {}) } : {}) } } };
}

// the run for one Instant Auto Fix frame (the picture of the item only tells which node shows the moment; the detector renders its own, fresh frame)
export function specAuto(project, it) {
  const p = { detectModel: it.detectModel, detectEffort: it.detectEffort, fixModel: it.fixModel, fixEffort: it.fixEffort };
  const node = it.node && it.send === 'node' ? project.nodes.find((x) => x.id === it.node && (x.type === 'video' || x.type === 'scene')) : null;
  if (it.base === 'node' && !node) return { error: 'That video node does not exist any more.' };
  const nodeAt = it.base === 'node' ? it.at : it.nodeAt;
  if (node && nodeAt != null) return { run: { kind: 'framefix', node: node.id, params: { node: node.id, seconds: nodeAt, ...p } } };
  const note = it.send === 'node' ? 'No single node shows that moment (or its picture could not be taken): the whole video is reviewed and every node fixed.' : undefined;
  return { note, run: { kind: 'globalfix', params: { mode: 'framefix', seconds: it.at, ...p } } };
}
