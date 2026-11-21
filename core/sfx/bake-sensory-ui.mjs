// Renders Sensory UI's synthesized sound packs (core/vendor/sensory-ui, MIT) offline into mp3 files:
//   core/sfx/sensory-ui/<pack>/<cue>.mp3  +  core/sfx/sensory-ui/manifest.json
// Sensory UI generates its sounds live with the Web Audio API; Remotion needs files, so they are baked once here
// (node-web-audio-api provides an OfflineAudioContext in Node). Run:  node core/sfx/bake-sensory-ui.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../package.json'));
const esbuild = require('esbuild'); const wa = require('node-web-audio-api');
const SR = 44100; const MAX_SEC = 3;
const out = path.join(here, 'sensory-ui');

const PACKS = {
  soft: ['Soft', 'Warm, rounded, gentle — like felt mallets on pads.', 'Wellness, friendly products'],
  aero: ['Aero', 'Airy, breathy, ethereal — wind through chimes.', 'Light, open, modern'],
  arcade: ['Arcade', '8-bit chiptune — square waves, punchy.', 'Games, playful explainers'],
  organic: ['Organic', 'Natural, warm, wooden — marimba and wood blocks.', 'Education, calm, human'],
  glass: ['Glass', 'Crystalline, bright, resonant — struck glass and bells.', 'Premium, finance, media'],
  industrial: ['Industrial', 'Metallic, harsh, mechanical — machines and metal.', 'Devtools, hardware, security'],
  minimal: ['Minimal', 'Clean, sparse, understated — pure tones only.', 'Productivity, subtle UI'],
  retro: ['Retro', 'Analog synth — warm square waves, vintage.', 'Nostalgic, synthwave'],
  crisp: ['Crisp', 'Sharp, defined, precise — hi-fi precision.', 'Tech, product demos, tutorials'],
};
const CUES = { // role -> [category, meaning]
  'interaction.tap': ['A light tap on a control', 'interaction'], 'interaction.subtle': ['A very quiet touch', 'interaction'],
  'interaction.toggle': ['A switch flips state', 'interaction'], 'interaction.confirm': ['A choice is confirmed', 'interaction'],
  'overlay.open': ['A panel or dialog opens', 'overlay'], 'overlay.close': ['A panel or dialog closes', 'overlay'],
  'overlay.expand': ['Content expands', 'overlay'], 'overlay.collapse': ['Content collapses', 'overlay'],
  'navigation.forward': ['Move forward / next', 'navigation'], 'navigation.backward': ['Move back / previous', 'navigation'], 'navigation.tab': ['Switch tab or section', 'navigation'],
  'notification.info': ['Neutral information', 'notification'], 'notification.success': ['Something succeeded', 'notification'],
  'notification.warning': ['Attention, something is off', 'notification'], 'notification.error': ['Something failed', 'notification'],
  'hero.complete': ['A big completion / celebration', 'hero'], 'hero.milestone': ['A milestone is reached', 'hero'],
};

// bundle the (TypeScript) packs for Node
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sui-bake-'));
const bundle = path.join(tmp, 'packs.mjs');
esbuild.buildSync({ entryPoints: [path.join(here, '../vendor/sensory-ui/sounds/packs.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'error' });
const { soundPacks } = await import(pathToFileURL(bundle).href);

fs.rmSync(out, { recursive: true, force: true });
const assets = [];
for (const [pack, synths] of Object.entries(soundPacks)) {
  fs.mkdirSync(path.join(out, pack), { recursive: true });
  for (const [role, synth] of Object.entries(synths)) {
    const name = role.split('.')[1];
    const ctx = new wa.OfflineAudioContext(2, SR * MAX_SEC, SR);
    try { synth(ctx, { volume: 1 }); } catch (e) { console.error(`skip ${pack}/${role}: ${e.message}`); continue; }
    const buf = await ctx.startRendering();
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    let last = 0, peak = 0;
    for (let i = 0; i < L.length; i++) { const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (a > peak) peak = a; if (a > 0.002) last = i; }
    if (peak < 0.003) { console.error(`silent ${pack}/${role}`); continue; }
    const len = Math.min(L.length, last + Math.round(SR * 0.04)); // trim the silent tail, keep a short release
    const gain = Math.min(4, 0.5 / peak); // bring every cue to a consistent -6 dBFS peak (volume is set per use)
    const pcm = Buffer.alloc(44 + len * 4);
    pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + len * 4, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
    pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(len * 4, 40);
    for (let i = 0; i < len; i++) { pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * gain * 32767))), 44 + i * 4); pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * gain * 32767))), 46 + i * 4); }
    const wav = path.join(tmp, `${pack}-${name}.wav`); fs.writeFileSync(wav, pcm);
    const mp3 = path.join(out, pack, `${name}.mp3`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libmp3lame', '-q:a', '3', mp3]);
    // Alias <category>/<cue>.mp3 (the roles are called overlay.open, hero.complete…): agents sometimes write that form, so it resolves too.
    const cat = role.split('.')[0]; fs.mkdirSync(path.join(out, pack, cat), { recursive: true }); fs.copyFileSync(mp3, path.join(out, pack, cat, `${name}.mp3`));
    assets.push({ pack, cue: name, duration: +(len / SR).toFixed(3), peak: +peak.toFixed(3) });
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({
  schemaVersion: 1, source: 'https://github.com/shadcn-labs/sensory-ui', license: { code: 'MIT', audio: 'MIT (generated from Sensory UI synthesis code)' },
  packs: Object.entries(PACKS).map(([name, [label, description, bestFor]]) => ({ name, label, description, bestFor })),
  cues: Object.entries(CUES).map(([role, [description, category]]) => ({ name: role.split('.')[1], role, label: role.split('.')[1].replace(/^./, (c) => c.toUpperCase()), category, description })),
  assets,
}, null, 1));
console.log(`baked ${assets.length} sounds into ${out}`);
