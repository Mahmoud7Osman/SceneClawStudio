import { getProject } from '../storage.js';
import { parseMap, transformText } from '../stringmap.js';

// String Transformer: the text of the Variable wired to its text input, with every key of the map Variable wired to its map input replaced by its value
// (rules and guarantees: lib/stringmap.js). Match case (an input; false by default) and "whole words only" (panel; on by default) come from the node.
// The engine puts the result into the Variable wired to its output port. params: { node }  ->  { text, replaced }
const wired = (p, node, handle) => { const e = p.edges.find((x) => x.target === node.id && x.targetHandle === handle && x.sourceHandle === 'value'); return e && p.nodes.find((n) => n.id === e.source && n.type === 'variable'); };
export function transformInputs(p, node) {
  return { text: wired(p, node, 'in:text'), map: wired(p, node, 'in:map') };
}
export default async function strTransformExecutor({ projectId, meta, params, emit }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'strtransform'); if (!node) throw new Error('String Transformer node not found.');
  const { text, map } = transformInputs(p, node);
  if (!text) throw new Error('Wire the Variable holding the text to its text input.');
  if (!map) throw new Error('Wire a Variable of type Map (the rules) to its map input.');
  meta.label = 'string transform';
  let rules; try { rules = parseMap(map.data?.value); } catch (e) { throw new Error(`“${map.data?.title || 'Map'}”: ${e.message}`); }
  const matchCase = node.data?.matchCase === true || node.data?.matchCase === 'true'; const wholeWord = node.data?.wholeWord !== false;
  const input = String(text.data?.value ?? '');
  const r = transformText(input, rules, { matchCase, wholeWord });
  const usable = rules.filter((x) => x.key).length;
  emit({ type: 'log', text: `${usable} rule${usable === 1 ? '' : 's'}, ${matchCase ? 'match case' : 'any case'}, ${wholeWord ? 'whole words' : 'inside words too'}: ${r.count} replacement${r.count === 1 ? '' : 's'}` });
  for (const [k, n] of Object.entries(r.counts)) emit({ type: 'log', text: `“${k}” × ${n}` });
  if (!usable) emit({ type: 'log', text: 'The map has no rules: the text is passed on unchanged.' });
  emit({ type: 'text', text: r.text, final: true });
  return { transformed: r.text, replaced: r.count };
}
