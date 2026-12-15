import { getProject } from '../storage.js';
import { fishApiKey, fishStatus, fishClient, fishError, fishCredit } from '../fish.js';

// Fish Audio Health Check: asks the Fish Audio account for its API credit (GET /wallet/self/api-credit), which also proves the key works.
// The key comes from a text Variable wired to its key input (used for THIS check only, never saved), otherwise from the saved / FISH_API_KEY key.
// The engine puts the balance into the Variable wired to its output port. The key is never logged, never put in the run's data, never in an error.
// params: { node }  ->  { balance, numeric, hasFreeCredit, keySource, keyHint }
export const keyVariable = (p, node) => { const e = p.edges.find((x) => x.target === node.id && x.targetHandle === 'in:key' && x.sourceHandle === 'value'); return e && p.nodes.find((n) => n.id === e.source && n.type === 'variable'); };
export default async function fishHealthExecutor({ projectId, meta, params, emit }) {
  const p = getProject(projectId); const node = p.nodes.find((n) => n.id === params.node && n.type === 'fishhealth'); if (!node) throw new Error('Fish Audio Health Check node not found.');
  meta.label = 'fish health check';
  const v = keyVariable(p, node); let apiKey; let keySource;
  if (v) {
    apiKey = String(v.data?.value ?? '').trim();
    if (!apiKey) throw new Error(`“${v.data?.title || 'Variable'}” (wired to its key input) is empty: put the Fish Audio API key in it, or unwire it to use the saved key.`);
    if (/\s/.test(apiKey)) throw new Error('The key in the Variable has spaces in it: check what was pasted.');
    keySource = 'input';
  } else { apiKey = fishApiKey(); keySource = fishStatus().source; }
  if (!apiKey) throw new Error('No Fish Audio API key: wire a text Variable holding it to the key input, or save one in a Fish Audio node\'s side panel (or set FISH_API_KEY).');
  const keyHint = apiKey.slice(-4);
  emit({ type: 'log', text: `Checking the Fish Audio account with the ${keySource === 'input' ? 'key from the wired Variable' : keySource === 'env' ? 'key from FISH_API_KEY' : 'saved key'} (ends in ${keyHint})…` });
  let c; try { c = await fishClient(apiKey).user.get_api_credit(); } catch (e) { throw new Error(fishError(e).split(apiKey).join('…')); }
  const { balance, hasFreeCredit } = fishCredit(c); const numeric = balance !== ''; // available_credit (what can be spent: top-up wallet + package credit), not just the wallet
  if (!balance) throw new Error('Fish Audio answered without a balance.');
  emit({ type: 'log', text: `Key works. API credit available: $${balance}${hasFreeCredit ? ' (includes free credit)' : ''}` });
  return { balance, numeric, hasFreeCredit, keySource, keyHint };
}
