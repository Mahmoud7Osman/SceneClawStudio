// Pure edits of the timeline chain (no React): used by the canvas and unit-tested in isolation.
import { addEdge } from '@xyflow/system';
import { orderNodes, chainFrom } from './order.js';
import { isAttachment, isMain, isVideo, isTransition, nodeTitle, mainEdges, parentOf } from './graph.js';

  // Splice new nodes into the chain after `afterId` (or just before Finish), rewiring after → new… → next and
  // shifting everything downstream to the right so the canvas stays tidy.
export function spliceIn(p, afterId, newNodes) {
    const byId = (id) => p.nodes.find((n) => n.id === id);
    const chainEdges = mainEdges(p.nodes, p.edges); // only timeline wires: never an attach / output / trigger wire
    let after = afterId && byId(afterId);
    for (let k = 0; after && !isMain(after) && k < 5; k++) after = parentOf(p.nodes, p.edges, after.id); // a sub-node (or a Media under a Filter): its timeline node
    if (after && !isMain(after)) after = null; // a ToolBox node is not on the timeline: insert before Finish
    const finish = p.nodes.find((n) => n.type === 'finish');
    if (!after || after.type === 'finish') after = finish ? byId(chainEdges.find((e) => e.target === finish.id)?.source) : orderNodes(p.nodes, p.edges).at(-1);
    const outEdge = after ? chainEdges.find((e) => e.source === after.id) : null;
    const nextId = outEdge?.target ?? (after ? null : finish?.id ?? null); // nothing before Finish yet → link straight into it
    const k = newNodes.length; const base = after ? after.position : finish ? { x: finish.position.x - 300, y: finish.position.y } : { x: 0, y: 0 };
    const placed = newNodes.map((n, i) => ({ ...n, position: { x: base.x + 300 * (i + 1), y: base.y } }));
    // shift downstream nodes right by k slots
    const shift = new Set(); let cur = nextId; while (cur && !shift.has(cur)) { shift.add(cur); cur = chainEdges.find((e) => e.source === cur)?.target; } // along the timeline only (not Finish's trigger wires to tools)
    const parentIdOf = (n) => p.edges.find((e) => e.source === n.id && !e.sourceHandle)?.target; // attachments move with their parent
    const moves = (n) => shift.has(n.id) || (isAttachment(n) && shift.has(parentIdOf(n)));
    const nodes = [...p.nodes.map((n) => ({ ...n, selected: false, position: moves(n) ? { ...n.position, x: n.position.x + 300 * k } : n.position })), ...placed];
    let edges = outEdge ? p.edges.filter((e) => e !== outEdge) : p.edges;
    const chain = [after?.id, ...placed.map((n) => n.id), nextId].filter(Boolean);
    for (let i = 0; i < chain.length - 1; i++) edges = addEdge({ source: chain[i], target: chain[i + 1], animated: true }, edges);
    return { ...p, nodes, edges };
  }

// "Split the rest": setting/dragging OUT on a video node makes the next video node cover [out → end of the video]:
//  • no next video node                       → a new one is created (after any transition that follows)
//  • a node created by this split (followsId) → follows: in = out, out = end
//  • an untouched next node, or one that began exactly where this node ended (same video)
//                                             → its IN moves to the new out; its own OUT is kept (hand-made clip)
//                                               unless that would leave it empty
//  • a next node with another video / its own unrelated window → left alone (with a note)
// Returns { project, note? }.
const MIN_REST = 0.5; // seconds: a remainder shorter than this is not worth a node
export function continueRest(p, id, oldOut, videoDefaults = {}) {
  const node = p.nodes.find((n) => n.id === id); const d = node?.data;
  if (!node || !isVideo(node) || d.splitRest === false || !d.videoFile || d.out == null || !d.duration) return { project: p };
  const end = d.duration; const EPS = 0.05;
  if (end - d.out < MIN_REST) return { project: p }; // (almost) nothing left: no new node, no changes
  const chain = chainFrom(p.nodes, p.edges, id); const i = 0; // this node and what is actually wired after it (never a loose node that merely sorts next)
  let j = i + 1; while (chain[j] && isTransition(chain[j])) j++;
  const nv = chain[j] && isVideo(chain[j]) ? chain[j] : null;
  const rest = { videoFile: d.videoFile, transcriptFile: d.transcriptFile, duration: end };
  if (nv) {
    const nd = nv.data; const linked = nd.followsId === id;
    const sameVideo = !nd.videoFile || nd.videoFile === d.videoFile;
    const contiguous = sameVideo && (nd.in == null || (oldOut != null && Math.abs(nd.in - oldOut) < EPS));
    if (!linked && !contiguous) return { project: p, note: { kind: 'info', title: 'Next node left unchanged', body: `“${nodeTitle(nv)}” uses ${nd.videoFile && nd.videoFile !== d.videoFile ? 'another video' : 'its own window'}.` } };
    const keepOut = !linked && nd.in != null && nd.out != null && nd.out > d.out + EPS;
    return { project: { ...p, nodes: p.nodes.map((n) => (n.id !== nv.id ? n : { ...n, data: { ...n.data, ...rest, transcriptFile: nd.transcriptFile || rest.transcriptFile, in: d.out, out: keepOut ? nd.out : end, followsId: linked ? id : nd.followsId } })) } };
  }
  const nid = `n${Date.now().toString(36)}`; const anchor = chain[j - 1];
  const created = spliceIn(p, anchor.id, [{ id: nid, type: 'video', selected: false, data: { ...videoDefaults, ...rest, in: d.out, out: end, followsId: id } }]);
  return { project: { ...created, nodes: created.nodes.map((n) => ({ ...n, selected: n.id === id })) }, // keep the edited node selected
    note: { kind: 'ok', title: 'Rest of the video added as a new node', body: `${d.out.toFixed(1)}s → ${end.toFixed(1)}s` } };
}
