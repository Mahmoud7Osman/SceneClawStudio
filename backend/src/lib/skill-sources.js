// Downloaded skill packs (e.g. github.com/remotion-dev/skills). Not to be confused with skills the user created
// ("Save result as skill"): only packs recorded in <home>/skill-sources.json are ever checked or updated.
//
// Layout:  <home>/skill-sources/<id>/…            the pack's full folder tree (references the skills link to)
//          <home>/global/<prefix><skill>.md        one entry per skill, selectable in a Skill node (Global)
//          <home>/skill-sources.json               manifest { sources: [{ id, repo, ref, subdir, sha, version, installedAt, checkedAt, latestSha, entries }] }
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { config } from '../config.js';
import { readJson, writeJson } from './fsx.js';

const manifestFile = () => path.join(config.home, 'skill-sources.json');
const sourcesDir = () => path.join(config.home, 'skill-sources');
const readManifest = () => readJson(manifestFile()) || { sources: [] };
const GH = { headers: { 'User-Agent': 'sceneclaw-studio', Accept: 'application/vnd.github+json' }, signal: undefined };
const gh = async (url) => { const r = await fetch(url, { ...GH, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`GitHub answered HTTP ${r.status} for ${url.replace('https://api.github.com', '')}`); return r; };

// Known packs the UI can install. Add more here.
export const CATALOG = [
  { id: 'motion-graphics-skills', repo: 'charlie947/motion-graphics-skills', ref: 'main', subdir: 'skills', combined: 'Motion Graphics Skills.md', about: 'Creative recipes for launch-grade motion graphics (pacing, composition, effects, typography, what makes motion look premium). Pack by Charlie Hills, MIT licence', visible: true, title: 'Motion Graphics Skills', description: 'Charlie Hills’ motion-graphics skill pack (MIT): launch films, explainers, effects, charts, title sequences… One visible global skill that indexes all of them.' },
  { id: 'creative-skills', repo: 'IshaanKalra2103/creative-skills', ref: 'main', subdir: 'skills', combined: 'Creative Skills.md', about: 'Creative recipes: 3D explainers, dither/diorama effects, hand-drawn animation, app and comic designs. Pack by Ishaan Kalra', visible: true, title: 'Creative Skills', description: 'Ishaan Kalra’s creative-skills pack: 3D explainers, dither/diorama effects, hand-drawn animation, app and comic designs… One visible global skill that indexes all of them.' },
  { id: 'threejs-skills', repo: 'cesartevisual/threejs-skills', ref: 'main', subdir: 'skills', combined: 'Three.js Skills.md', about: 'Three.js recipes: scenes, geometry, materials, lighting, shaders, animation, particles, post-processing, React Three Fiber', visible: true, title: 'Three.js Skills', description: 'Three.js skill pack: scenes, geometry, materials, lighting, shaders, animation, particles, post-processing, R3F… One visible global skill that indexes all of them.' },
  // A repository that IS one skill (SKILL.md at its root, references/ and examples/ beside it). Hidden from the Skill picker: the Manim agent uses it on demand.
  { id: 'manim-skill', repo: 'awesome-skills/manim-skill', ref: 'main', subdir: '.', single: 'manim-skill.md', visible: false, title: 'Manim Skill', description: 'Manim Community Edition animation skill (visual direction, animation recipes, mobjects, runnable examples). Used on demand by the Manim agent: nothing to attach.' },
  // The official HyperFrames skill (Apache-2.0), used on demand by the Hyperframe Agent. Hidden from the Skill picker. Its CLI / telemetry / render steps are
  // ignored by the agent (it has no shell): only its format, motion and typography references are used.
  { id: 'hyperframes-skill', repo: 'heygen-com/hyperframes', ref: 'main', subdir: 'skills/hyperframes', single: 'hyperframes-skill.md', visible: false, title: 'HyperFrames Skill', description: 'Official HyperFrames skill: composition format, motion, typography, captions and overlays references, used by the Hyperframe Agent.' },
  { id: 'remotion-dev-skills', repo: 'remotion-dev/skills', ref: 'main', subdir: 'skills', prefix: '', title: 'Remotion Agent Skills', description: 'Official Remotion skills: best practices router, captions, interactivity, maps, rendering, multimedia, …' },
];

export async function latestSha(repo, ref) { return (await (await gh(`https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`)).json()).sha; }

// The skill's own version (frontmatter "version:") if it has one.
const versionOf = (dir) => { try { return fs.readFileSync(path.join(dir, 'remotion-best-practices', 'SKILL.md'), 'utf8').match(/^version:\s*(.+)$/m)?.[1]?.trim(); } catch { return undefined; } };

// Relative links in a skill file become absolute so the agent can Read the referenced files.
function entryText(file, text) {
  const dir = path.dirname(file);
  const abs = text.replace(/\]\(((?:\.{1,2}\/)?[A-Za-z0-9_][^)\s#:]*\.[A-Za-z0-9]+)(#[^)\s]*)?\)/g, (_m, rel, hash) => `](${path.resolve(dir, rel)}${hash || ''})`); // ./x.md, ../x.md and bare references/x.md (never URLs)
  return `${abs.trimEnd()}\n\n---\n_Installed from a downloaded skill pack. Linked files are absolute paths: open the relevant ones with the Read tool before writing code. Paths such as references/… or examples/… written in plain text are relative to ${dir}._\n`;
}

// "<Pack title>.md": a router listing each skill of the pack with its one-line description and absolute path.
function combinedText(cat, dest) {
  const rows = fs.readdirSync(dest, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dest, d.name, 'SKILL.md')).filter((f) => fs.existsSync(f)).map((f) => {
    const t = fs.readFileSync(f, 'utf8'); const fm = t.match(/^---\n([\s\S]*?)\n---/)?.[1] || '';
    const name = fm.match(/^name:\s*(.+)$/m)?.[1]?.trim() || path.basename(path.dirname(f));
    const desc = (fm.match(/^description:\s*(.+)$/m)?.[1] || '').trim().replace(/\s+/g, ' ').slice(0, 320);
    return `- **${name}** — ${desc}\n  Read: ${f}`;
  });
  return `---
name: ${cat.combined.replace(/\.md$/, '')}
description: ${cat.about || cat.title}, downloaded from github.com/${cat.repo}.
---
# ${cat.title}
${rows.length} skills. Open the ones that fit the scene with the Read tool; do not read them all.

**How to use them here:** they were written for other workflows (for example building a video or app in their own project) and may start with "ask the user for…", setup, export or render steps. Ignore all of that (asking questions, creating projects, exporting, rendering): SceneClaw does it. Take the content that fits this scene: how it is paced, how elements enter and leave, composition, typography, effects, techniques and review rules.

## Skills
${rows.join('\n')}
`;
}

export async function installSource(id, { onLog = () => {} } = {}) {
  const cat = CATALOG.find((c) => c.id === id); if (!cat) throw Object.assign(new Error(`unknown skill source ${id}`), { status: 404 });
  const sha = await latestSha(cat.repo, cat.ref);
  onLog(`downloading ${cat.repo}@${sha.slice(0, 7)}`);
  const r = await fetch(`https://codeload.github.com/${cat.repo}/tar.gz/${sha}`, { headers: GH.headers, signal: AbortSignal.timeout(900000) });
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-skills-')); // fresh empty dir; the archive is untrusted data
  try {
    const tgz = path.join(tmp, 'pack.tgz'); fs.writeFileSync(tgz, Buffer.from(await r.arrayBuffer()));
    const out = path.join(tmp, 'x'); fs.mkdirSync(out);
    execFileSync('tar', ['-xzf', tgz, '-C', out, '--strip-components=1', '--no-same-owner', '--exclude=*/assets', '--exclude=*/downloads', '--exclude=*/docs', '--exclude=*/tests', '--exclude=*/uv.lock', '--exclude=*/.github'], { stdio: 'pipe' });
    const from = path.join(out, cat.subdir); if (!fs.existsSync(from)) throw new Error(`"${cat.subdir}" not found in the repository`);
    const dest = path.join(sourcesDir(), cat.id, cat.single ? 'skill' : cat.subdir);
    fs.rmSync(path.join(sourcesDir(), cat.id), { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(from, dest, { recursive: true, filter: (s) => !fs.lstatSync(s).isSymbolicLink() }); // never copy symlinks
    if (fs.existsSync(path.join(out, 'LICENSE'))) fs.copyFileSync(path.join(out, 'LICENSE'), path.join(sourcesDir(), cat.id, 'LICENSE'));
    // one selectable entry per skill (top-level folder with SKILL.md or REFERENCE.md)
    const m = readManifest(); const prev = m.sources.find((s) => s.id === cat.id);
    const managed = new Set(prev?.entries || []); const entries = []; const skipped = [];
    fs.mkdirSync(config.globalDir, { recursive: true });
    if (cat.combined) { // one entry that indexes every skill of the pack (name, description, absolute path)
      const target = path.join(config.globalDir, cat.combined);
      if (fs.existsSync(target) && !managed.has(cat.combined)) skipped.push(cat.combined);
      else { fs.writeFileSync(target, combinedText(cat, dest)); entries.push(cat.combined); }
    }
    else if (cat.single) { // the whole pack is one skill: one entry file whose relative links become absolute paths
      const src = path.join(dest, 'SKILL.md'); if (!fs.existsSync(src)) throw new Error('SKILL.md not found in the repository');
      const target = path.join(config.globalDir, cat.single);
      if (fs.existsSync(target) && !managed.has(cat.single)) skipped.push(cat.single);
      else { fs.writeFileSync(target, entryText(src, fs.readFileSync(src, 'utf8'))); entries.push(cat.single); }
    }
    else for (const d of fs.readdirSync(dest, { withFileTypes: true }).filter((x) => x.isDirectory())) {
      const src = ['SKILL.md', 'REFERENCE.md'].map((f) => path.join(dest, d.name, f)).find((f) => fs.existsSync(f)); if (!src) continue;
      const name = `${cat.prefix}${d.name}.md`; const target = path.join(config.globalDir, name);
      if (fs.existsSync(target) && !managed.has(name)) { skipped.push(name); continue; } // never overwrite a file the user made
      fs.writeFileSync(target, entryText(src, fs.readFileSync(src, 'utf8'))); entries.push(name);
    }
    for (const old of managed) if (!entries.includes(old)) fs.rmSync(path.join(config.globalDir, old), { force: true }); // skill removed upstream
    const rec = { id: cat.id, repo: cat.repo, ref: cat.ref, subdir: cat.subdir, title: cat.title, visible: !!cat.visible, sha, latestSha: sha, version: versionOf(dest), installedAt: prev?.installedAt || Date.now(), updatedAt: Date.now(), checkedAt: Date.now(), entries, skipped };
    writeJson(manifestFile(), { sources: [...m.sources.filter((s) => s.id !== cat.id), rec] });
    onLog(`installed ${entries.length} skills${skipped.length ? `, skipped ${skipped.length} (name taken)` : ''}`);
    return rec;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

export const listSources = () => ({ catalog: CATALOG, installed: readManifest().sources.map((s) => ({ ...s, updateAvailable: !!s.latestSha && s.latestSha !== s.sha })) });

// Compare every downloaded pack with its upstream branch head. Never touches files.
export async function checkUpdates() {
  const m = readManifest(); const results = [];
  for (const s of m.sources) {
    try { s.latestSha = await latestSha(s.repo, s.ref); s.checkedAt = Date.now(); s.checkError = undefined; }
    catch (e) { s.checkError = e.message; }
    results.push({ id: s.id, title: s.title, updateAvailable: !!s.latestSha && s.latestSha !== s.sha, error: s.checkError });
  }
  writeJson(manifestFile(), m);
  return results;
}

export function removeSource(id) {
  const m = readManifest(); const s = m.sources.find((x) => x.id === id); if (!s) return;
  for (const e of s.entries || []) fs.rmSync(path.join(config.globalDir, e), { force: true });
  fs.rmSync(path.join(sourcesDir(), id), { recursive: true, force: true });
  writeJson(manifestFile(), { sources: m.sources.filter((x) => x.id !== id) });
}

// Entry files of downloaded packs: kept in global/ (so agents can reference them) but hidden from the file lists and the Skill picker.
export const managedEntries = () => new Set(readManifest().sources.filter((x) => !x.visible).flatMap((x) => x.entries || [])); // visible packs stay in the file lists

// Combined entries written by an older version all described themselves as the Motion Graphics pack: rewrite them from the installed pack on startup.
try {
  for (const s of readManifest().sources) {
    const cat = CATALOG.find((c) => c.id === s.id && c.combined); const dest = cat && path.join(sourcesDir(), cat.id, cat.subdir); const target = cat && path.join(config.globalDir, cat.combined);
    if (!cat || !(s.entries || []).includes(cat.combined) || !fs.existsSync(dest) || !fs.existsSync(target)) continue;
    const text = combinedText(cat, dest); if (fs.readFileSync(target, 'utf8') !== text) fs.writeFileSync(target, text);
  }
} catch { /* best effort */ }
