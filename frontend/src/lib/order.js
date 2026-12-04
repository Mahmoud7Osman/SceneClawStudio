import { isMain, isTerminal, mainEdges, nodeTitle } from './graph.js';
export { isTerminal };

// Same ordering the backend uses for the timeline: topological over edges, ties by canvas position.
export function orderNodes(allNodes, allEdges) {
  const nodes = allNodes.filter(isMain); const edges = mainEdges(allNodes, allEdges); // attachment nodes are not part of the chain
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  edges.forEach((e) => indeg.has(e.target) && indeg.has(e.source) && indeg.set(e.target, indeg.get(e.target) + 1));
  const out = []; const rest = [...nodes];
  while (rest.length) {
    const ready = rest.filter((n) => indeg.get(n.id) === 0).sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);
    const next = ready[0] || rest.sort((a, b) => a.position.x - b.position.x)[0];
    rest.splice(rest.indexOf(next), 1); out.push(next);
    edges.forEach((e) => e.source === next.id && indeg.has(e.target) && indeg.set(e.target, indeg.get(e.target) - 1));
  }
  return out;
}

// The nodes wired one after the other from `id` along timeline edges (id first). Loose nodes that only sort nearby are not included.
export function chainFrom(allNodes, allEdges, id) {
  const edges = mainEdges(allNodes, allEdges); const byId = new Map(allNodes.map((n) => [n.id, n]));
  const out = []; const seen = new Set(); let cur = id;
  while (cur && !seen.has(cur) && byId.has(cur)) { seen.add(cur); out.push(byId.get(cur)); cur = edges.find((e) => e.source === cur)?.target; }
  return out;
}
// The real timeline: Start → … as wired (falls back to the sorted order when there is no Start node).
export function timelineChain(allNodes, allEdges) {
  const start = allNodes.find((n) => n.type === 'start');
  return start ? chainFrom(allNodes, allEdges, start.id) : orderNodes(allNodes, allEdges);
}

// Mirror of the backend's validateChain: the timeline must be ONE chain Start → … → Finish.
export function validateChain(allNodes, allEdges) {
  const nodes = allNodes.filter(isMain); const edges = mainEdges(allNodes, allEdges);
  const title = (n) => `"${nodeTitle(n)}"`;
  const starts = nodes.filter((n) => n.type === 'start'); const fins = nodes.filter((n) => n.type === 'finish');
  const problems = [];
  if (!starts.length) problems.push('Add a Start node at the beginning of the timeline.');
  if (starts.length > 1) problems.push('Only one Start node is allowed.');
  if (!fins.length) problems.push('Add a Finish node at the end of the timeline.');
  if (fins.length > 1) problems.push('Only one Finish node is allowed.');
  if (problems.length) return problems;
  const [start] = starts; const [finish] = fins;
  if (edges.some((e) => e.target === start.id)) problems.push('Nothing may connect into the Start node.');
  if (edges.some((e) => e.source === finish.id)) problems.push('Nothing may connect out of the Finish node.');
  const out = new Map(); edges.forEach((e) => out.set(e.source, [...(out.get(e.source) || []), e.target]));
  const seen = new Set(); let cur = start.id;
  while (cur && !seen.has(cur)) {
    seen.add(cur); if (cur === finish.id) break;
    const next = out.get(cur) || [];
    if (next.length > 1) { problems.push(`${title(nodes.find((n) => n.id === cur))} branches into ${next.length} nodes — the timeline must be a single line.`); break; }
    cur = next[0];
  }
  if (!seen.has(finish.id)) problems.push('The chain from Start does not reach Finish — connect every node in one line from Start to Finish.');
  const loose = nodes.filter((n) => !seen.has(n.id) && !isTerminal(n) && !n.data?.madeBy); // an unreached Finish is reported above
  if (loose.length) problems.push(`Not connected between Start and Finish: ${loose.map(title).join(', ')}.`);
  if (!nodes.some((n) => seen.has(n.id) && !isTerminal(n) && n.type !== 'transition')) problems.push('Add at least one video node between Start and Finish.');
  return problems;
}
