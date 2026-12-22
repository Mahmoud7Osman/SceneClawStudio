// Sound-effect libraries. Two providers, both exposed as files so Remotion can render them:
//   sensory-ui  (default)  https://www.sensory-ui.com  — MIT, synthesized sounds baked to mp3 by core/sfx/bake-sensory-ui.mjs
//   uisfx                  https://uisfx.com           — CC0, installed from npm into core/node_modules
// A "sound pack" id is "<provider>/<pack>" (e.g. "sensory-ui/crisp"). Sound refs are "sfx/<provider>/<pack>/<cue>.mp3".
// Sound nodes pick a PACK; the agents choose the individual sounds from it.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export const DEFAULT_PACK = 'sensory-ui/crisp';
const PROVIDERS = {
  'sensory-ui': { label: 'Sensory UI', url: 'https://www.sensory-ui.com', license: 'MIT', dir: () => path.join(config.coreDir, 'sfx', 'sensory-ui'), manifest: 'manifest.json', soundsDir: '' },
  uisfx: { label: 'uisfx', url: 'https://uisfx.com', license: 'CC0', dir: () => path.join(config.coreDir, 'node_modules', 'uisfx'), manifest: 'manifest.json', soundsDir: 'sounds' },
};
const manifests = new Map();
function manifestOf(id) {
  if (!manifests.has(id)) { const p = PROVIDERS[id]; let m = null; try { m = JSON.parse(fs.readFileSync(path.join(p.dir(), p.manifest), 'utf8')); } catch { /* not installed */ } manifests.set(id, m); }
  return manifests.get(id);
}
export const providerRoot = (id) => (PROVIDERS[id] ? path.join(PROVIDERS[id].dir(), PROVIDERS[id].soundsDir) : null);
export const providerIds = () => Object.keys(PROVIDERS).filter((id) => manifestOf(id));

// every available pack: { id, provider, name, label, description, bestFor }
export function sfxPacks() {
  return providerIds().flatMap((pid) => manifestOf(pid).packs.map((p) => ({ ...p, id: `${pid}/${p.name}`, provider: pid, providerLabel: PROVIDERS[pid].label })));
}
export const sfxAvailable = () => providerIds().length > 0;
// normalise a stored pack id; legacy ids without a provider were uisfx packs
export function normPack(id) {
  const packs = sfxPacks(); if (!id) return null;
  const full = String(id).includes('/') ? String(id) : `uisfx/${id}`;
  return packs.some((p) => p.id === full) ? full : null;
}
export const defaultPack = () => normPack(DEFAULT_PACK) || sfxPacks()[0]?.id || null;

// one-shot cues of a pack with durations (loops are UI states, not for editing)
export function sfxCues(packId) {
  const [pid, name] = String(packId).split('/'); const m = manifestOf(pid); if (!m) return [];
  const dur = new Map(m.assets.filter((a) => a.pack === name).map((a) => [a.cue, a.duration]));
  return m.cues.filter((c) => !c.loop && dur.has(c.name)).map((c) => ({ name: c.name, label: c.label, category: c.category, description: c.description, duration: dur.get(c.name), volume: c.defaultVolume }));
}

// "sfx/<provider>/<pack>/<cue>.mp3" -> absolute file (null when invalid / missing)
export const SFX_REF = /^sfx\/([a-z0-9-]+)\/([a-z0-9-]+)\/(?:([a-z0-9-]+)\/)?([a-z0-9-]+)\.(mp3|ogg)$/; // optional <category>/ alias
export function sfxFile(ref) {
  const m = SFX_REF.exec(String(ref || '').replace(/\\/g, '/'));
  if (!m || !PROVIDERS[m[1]]) return null;
  const f = path.join(providerRoot(m[1]), m[2], ...(m[3] ? [m[3]] : []), `${m[4]}.${m[5]}`);
  return fs.existsSync(f) ? f : null;
}
// refs written before providers existed ("sfx/<pack>/<cue>.mp3") belonged to uisfx
export const upgradeRef = (ref) => (/^sfx\/[a-z0-9-]+\/[a-z0-9-]+\.(mp3|ogg)$/.test(ref || '') ? ref.replace(/^sfx\//, 'sfx/uisfx/') : ref);

// Which pack a node uses: its own Sound Pack node > the one on Start (shared) > the project setting > the default.
// `eff` = effective(project, node)
export function packFor(project, eff) {
  const pick = (list) => list.map((s) => normPack(s.pack)).find(Boolean);
  const own = pick(eff.sfxPacks || []); const shared = pick(eff.shared?.sfxPacks || []);
  const setting = normPack(project.settings?.sfx?.pack);
  return own || shared || setting || defaultPack();
}
export const sfxAgentsEnabled = (project) => sfxAvailable() && project.settings?.sfx?.agents !== false;

// Text given to the agents so "add sound effects" in a prompt actually produces sound.
export function sfxPrompt(project, eff, { design = false } = {}) {
  if (!sfxAgentsEnabled(project)) return '';
  const id = packFor(project, eff); if (!id) return '';
  const pack = sfxPacks().find((p) => p.id === id); const cues = sfxCues(id);
  const byCat = new Map(); for (const c of cues) byCat.set(c.category, [...(byCat.get(c.category) || []), c]);
  // one line per file with its EXACT path; the category is only a grouping heading and never part of the path
  const list = [...byCat].map(([cat, cs]) => `[${cat} sounds]\n${cs.map((c) => `- sfx/${id}/${c.name}.mp3 — ${c.duration?.toFixed(2)}s, ${c.description.replace(/\.$/, '').toLowerCase()}`).join('\n')}`).join('\n');
  if (design) return `## Sound effects — sound pack "${pack.label}" by ${pack.providerLabel} (${pack.description})\nWhere sound would help the flow, name the sound (by its file name) and the moment it plays, in the timecoded flow. Use ONLY the sounds below. Do not write code.\nAvailable sounds (file, length, meaning):\n${list}`;
  return `## Sound effects — sound pack "${pack.label}" by ${pack.providerLabel} (${pack.description})
Sound is part of your job. If the user's prompts (this node's or the project-wide ones) ask for sound effects, audio feedback or sounds synced to the motion, you MUST add them using ONLY the sound files listed below, all from this pack. Nothing else produces sound for a scene: a request that is not turned into <Audio> elements (HyperFrames: sceneclaw-sfx entries) is silent.
- Remotion Agent: inside the scene component, place each effect with \`<Sequence from={FRAME}><Audio src={staticFile('sfx/${id}/<name>.mp3')} volume={0.5} /></Sequence>\` (\`import { Audio, Sequence, staticFile } from 'remotion'\`). FRAME is counted from the start of THIS node and must be the exact frame where the matching motion starts or lands (an element entering, snapping into place, a number finishing, a transition peaking). Derive FRAME from the same constants that drive the animation (e.g. ENTER_AT * fps) so sound and motion cannot drift apart. One effect per motion graphic beat; never more than two at the same frame; volume 0.3–0.7. Choose cues that fit the motion (tap/toggle for small snaps, open/expand for reveals, forward/backward for movement, success/complete for payoffs). Use the exact file paths listed below — the bracketed category headings are NOT part of a path (it is sfx/${id}/open.mp3, never .../overlay/open.mp3). Do not invent names or use other packs.
- Hyperframe Agent: no <Audio> elements; list each effect in the composition's \`<script type="application/json" id="sceneclaw-sfx">\` block as { "src": "sfx/${id}/<name>.mp3", "at": seconds, "volume": 0.5 }, with "at" matching the motion on your timeline. Same cue choice and limits as above.
- Visual Design Agent: in each beat's audio cues, name the cue and its timestamp.
Available sound files (exact path, length, meaning):
${list}`;
}
