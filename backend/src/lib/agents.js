// Agents are plain JSON files. Built-ins live in backend/agents/; user agents (and overrides of built-ins,
// same id) live in ~/sceneclaw-studio/agents/ and can be edited from the UI.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { readJson, writeJson, slug } from './fsx.js';

export const TOOLS = ['Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'Bash', 'WebFetch', 'WebSearch'];
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan'];
const DEFAULTS = { version: '1', description: '', models: [{ id: 'sonnet', label: 'Sonnet' }], defaultModel: 'sonnet', allowedTools: ['Read'], systemPrompt: '', stage: 9, enabled: true, producesScene: false };

const load = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json')).map((f) => readJson(path.join(dir, f))).filter((a) => a?.id) : []);

export function listAgents() {
  const builtIn = new Map(load(config.backendAgentsDir).map((a) => [a.id, a]));
  const user = new Map(load(config.userAgentsDir).map((a) => [a.id, a]));
  const out = [];
  for (const id of new Set([...builtIn.keys(), ...user.keys()])) {
    const a = { ...DEFAULTS, ...(builtIn.get(id) || {}), ...(user.get(id) || {}) };
    out.push({ ...a, key: `${a.id}-v${a.version || 1}`, builtIn: builtIn.has(id), overridden: builtIn.has(id) && user.has(id) });
  }
  return out.sort((a, b) => (a.stage ?? 9) - (b.stage ?? 9) || a.name.localeCompare(b.name));
}
export const getAgent = (id) => listAgents().find((a) => a.id === id);

export function saveAgent(input) {
  const id = slug(input.id || input.name || '').slice(0, 24);
  if (!id) throw Object.assign(new Error('id is required'), { status: 400 });
  if (!String(input.name || '').trim()) throw Object.assign(new Error('name is required'), { status: 400 });
  if (!String(input.systemPrompt || '').trim()) throw Object.assign(new Error('system prompt is required'), { status: 400 });
  const models = (input.models || []).filter((m) => /^[a-z0-9.\-[\]]+$/i.test(m?.id || '')).map((m) => ({ id: m.id, label: String(m.label || m.id) }));
  if (!models.length) throw Object.assign(new Error('at least one model is required'), { status: 400 });
  const a = {
    id, name: String(input.name).trim().slice(0, 60), version: String(input.version || '1').replace(/[^0-9a-z.]/gi, '') || '1',
    description: String(input.description || '').slice(0, 300), stage: Number.isFinite(+input.stage) ? +input.stage : 9,
    enabled: input.enabled !== false, models, defaultModel: models.some((m) => m.id === input.defaultModel) ? input.defaultModel : models[0].id,
    allowedTools: (input.allowedTools || []).filter((t) => TOOLS.includes(t)),
    // "Off" values are stored explicitly (never undefined, which JSON drops): the user file is merged over the built-in one, so a missing key would bring the built-in value back.
    permissionMode: PERMISSION_MODES.includes(input.permissionMode) ? input.permissionMode : 'default',
    producesScene: !!input.producesScene, autoSkills: Array.isArray(input.autoSkills) ? input.autoSkills.map(String).filter((x) => /^(global\/)?[\w. -]+\.md$/.test(x)).slice(0, 10) : [], useTranscript: input.useTranscript !== false, brand: input.brand !== false, maxTurns: Number.isFinite(+input.maxTurns) && +input.maxTurns > 0 ? Math.min(40, Math.round(+input.maxTurns)) : null, promptProfile: ['text', 'design'].includes(input.promptProfile) ? input.promptProfile : null, inputsFrom: Array.isArray(input.inputsFrom) ? input.inputsFrom.map(String).slice(0, 12) : null, requiresContext: !!input.requiresContext,
    action: input.action?.kind === 'speech' ? { kind: 'speech', label: String(input.action.label || 'Generate Speech in VoiceBox').slice(0, 60) } : null, systemPrompt: String(input.systemPrompt).slice(0, 20000),
  };
  writeJson(path.join(config.userAgentsDir, `${id}.json`), a);
  return getAgent(id);
}
// Deleting a user agent removes it; deleting an override restores the built-in.
export function deleteAgent(id) {
  const f = path.join(config.userAgentsDir, `${slug(id)}.json`);
  if (!fs.existsSync(f)) throw Object.assign(new Error('Built-in agents cannot be deleted (disable them instead).'), { status: 400 });
  fs.rmSync(f);
}
