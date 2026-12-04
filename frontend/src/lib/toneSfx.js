// Tone.js sound effects. A Tone sound is a small JSON config (source synth, envelope, filter, effects, output). It is rendered OFFLINE in the
// browser (Tone.Offline -> AudioBuffer -> 16-bit WAV), saved into the project's Assets, and the SFX node then plays that file like any other
// single sound (so Remotion previews and final renders need nothing from Tone).
// Tone is loaded on demand: it is large and only needed when a Tone SFX node is open.

export const SYNTHS = {
  synth: 'Synth (basic tone)', am: 'AM Synth (tremolo-like colour)', fm: 'FM Synth (bells, metallic, electric)', membrane: 'Membrane (kick, thump, impact)',
  metal: 'Metal (clicks, hats, bell strikes)', pluck: 'Pluck (string)', noise: 'Noise (whoosh, hiss, breath)',
};
export const OSC_TYPES = ['sine', 'triangle', 'square', 'sawtooth'];
export const NOISE_TYPES = ['white', 'pink', 'brown'];
export const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass', 'notch'];

// Every setting, with its range (used to build the sliders) — what Tone.js lets you configure.
export const RANGES = {
  noteSec: [0.02, 4, 0.01, 's'], attack: [0, 2, 0.005, 's'], decay: [0.005, 2, 0.005, 's'], sustain: [0, 1, 0.01, ''], release: [0.01, 4, 0.01, 's'],
  harmonicity: [0.1, 12, 0.1, ''], modulationIndex: [0, 40, 0.5, ''], pitchDecay: [0.005, 0.5, 0.005, 's'], octaves: [0.5, 12, 0.5, ' oct'],
  resonance: [50, 8000, 10, ' Hz'], attackNoise: [0.1, 20, 0.1, ''], dampening: [200, 12000, 50, ' Hz'], pluckResonance: [0.5, 0.999, 0.001, ''],
  filterFreq: [40, 16000, 10, ' Hz'], filterQ: [0.1, 20, 0.1, ''],
  reverbDecay: [0.1, 8, 0.1, 's'], reverbPreDelay: [0, 0.5, 0.005, 's'], wet: [0, 1, 0.01, ''],
  delayTime: [0.02, 1, 0.01, 's'], delayFeedback: [0, 0.95, 0.01, ''],
  chorusFreq: [0.1, 12, 0.1, ' Hz'], chorusDelay: [1, 20, 0.5, ' ms'], depth: [0, 1, 0.01, ''],
  distortion: [0, 1, 0.01, ''], bits: [1, 16, 1, ' bit'], tremFreq: [0.5, 40, 0.5, ' Hz'], volumeDb: [-30, 12, 0.5, ' dB'],
};

export const defaultTone = () => ({
  synth: 'synth', note: 'C5', glideTo: '', noteSec: 0.25, osc: 'sine', noiseType: 'white',
  attack: 0.005, decay: 0.15, sustain: 0, release: 0.2,
  harmonicity: 3, modulationIndex: 10, pitchDecay: 0.05, octaves: 6, resonance: 4000, attackNoise: 1, dampening: 4000, pluckResonance: 0.95,
  filter: { on: false, type: 'lowpass', freq: 4000, Q: 1, sweepTo: 0 },
  reverb: { on: false, decay: 1.5, preDelay: 0.01, wet: 0.3 },
  delay: { on: false, time: 0.18, feedback: 0.35, wet: 0.3 },
  chorus: { on: false, freq: 1.5, delayTime: 3.5, depth: 0.7, wet: 0.4 },
  distortion: { on: false, amount: 0.4, wet: 0.5 },
  bitcrusher: { on: false, bits: 6, wet: 0.5 },
  tremolo: { on: false, freq: 8, depth: 0.6, wet: 1 },
  volumeDb: 0, normalize: true,
});

const P = (o) => ({ ...defaultTone(), ...o });
const fx = (name, o) => ({ ...defaultTone()[name], on: true, ...o });
export const PRESETS = {
  'Click': P({ synth: 'metal', note: 'C6', noteSec: 0.02, attack: 0.001, decay: 0.03, release: 0.03, harmonicity: 5.1, modulationIndex: 20, octaves: 1.5, resonance: 5000 }),
  'Pop': P({ synth: 'membrane', note: 'G4', noteSec: 0.05, attack: 0.001, decay: 0.12, release: 0.1, pitchDecay: 0.02, octaves: 3 }),
  'Ding': P({ synth: 'fm', note: 'E6', noteSec: 0.1, attack: 0.001, decay: 0.8, release: 1.2, harmonicity: 3.01, modulationIndex: 6, reverb: fx('reverb', { decay: 1.8, wet: 0.35 }) }),
  'Success chime': P({ synth: 'triangle' === 'x' ? 'synth' : 'synth', osc: 'triangle', note: 'C6', glideTo: 'G6', noteSec: 0.18, attack: 0.005, decay: 0.3, sustain: 0.1, release: 0.5, delay: fx('delay', { time: 0.12, feedback: 0.3, wet: 0.25 }), reverb: fx('reverb', { decay: 1.4, wet: 0.3 }) }),
  'Error buzz': P({ synth: 'synth', osc: 'sawtooth', note: 'A2', noteSec: 0.22, attack: 0.005, decay: 0.05, sustain: 0.8, release: 0.1, filter: { on: true, type: 'lowpass', freq: 1200, Q: 2, sweepTo: 0 }, distortion: fx('distortion', { amount: 0.5, wet: 0.5 }) }),
  'Whoosh': P({ synth: 'noise', noiseType: 'pink', noteSec: 0.7, attack: 0.25, decay: 0.2, sustain: 0.6, release: 0.35, filter: { on: true, type: 'bandpass', freq: 300, Q: 1.2, sweepTo: 5000 }, reverb: fx('reverb', { decay: 1.0, wet: 0.2 }) }),
  'Riser': P({ synth: 'synth', osc: 'sawtooth', note: 'C3', glideTo: 'C6', noteSec: 1.6, attack: 1.2, decay: 0.1, sustain: 0.9, release: 0.2, filter: { on: true, type: 'lowpass', freq: 400, Q: 3, sweepTo: 7000 }, chorus: fx('chorus', { wet: 0.4 }) }),
  'Impact': P({ synth: 'membrane', note: 'C1', noteSec: 0.4, attack: 0.001, decay: 0.5, release: 1.2, pitchDecay: 0.08, octaves: 8, reverb: fx('reverb', { decay: 2.5, wet: 0.35 }), distortion: fx('distortion', { amount: 0.25, wet: 0.3 }) }),
  'Laser': P({ synth: 'synth', osc: 'square', note: 'C7', glideTo: 'C4', noteSec: 0.3, attack: 0.001, decay: 0.1, sustain: 0.5, release: 0.1, delay: fx('delay', { time: 0.09, feedback: 0.4, wet: 0.25 }) }),
  'Pluck': P({ synth: 'pluck', note: 'A4', noteSec: 0.5, release: 1.2, attackNoise: 2, dampening: 3500, pluckResonance: 0.96, reverb: fx('reverb', { decay: 1.2, wet: 0.25 }) }),
  'Retro blip': P({ synth: 'synth', osc: 'square', note: 'E5', glideTo: 'A5', noteSec: 0.08, attack: 0.001, decay: 0.08, sustain: 0.2, release: 0.05, bitcrusher: fx('bitcrusher', { bits: 5, wet: 0.6 }) }),
};

const midi = (n) => { const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(String(n || '').trim()); return m ? n.trim().replace(/^./, (c) => c.toUpperCase()) : null; };
const merge = (base, over) => { const out = { ...base, ...(over || {}) }; for (const k of Object.keys(base)) if (base[k] && typeof base[k] === 'object') out[k] = { ...base[k], ...(over?.[k] || {}) }; return out; };
export const normTone = (t) => merge(defaultTone(), t);

// Length of the rendered sound: the held note, the release, and the tails of the effects that ring on.
export function toneLength(t) {
  const hold = t.noteSec + (t.synth === 'pluck' ? t.release : t.release);
  const tail = Math.max(t.reverb.on ? t.reverb.decay * (0.5 + t.reverb.wet) : 0, t.delay.on ? Math.min(3, t.delay.time * (2 + t.delay.feedback * 8)) : 0, 0.05);
  return Math.min(12, Math.max(0.1, hold + tail));
}

// Offline render -> AudioBuffer
export async function renderTone(cfg) {
  const Tone = await import('tone');
  const t = normTone(cfg); const total = toneLength(t);
  const buf = await Tone.Offline(async () => {
    const env = { attack: t.attack, decay: t.decay, sustain: t.sustain, release: t.release };
    const note = midi(t.note) || 'C5'; const f0 = Tone.Frequency(note).toFrequency();
    let src;
    switch (t.synth) {
      case 'am': src = new Tone.AMSynth({ harmonicity: t.harmonicity, oscillator: { type: t.osc }, envelope: env, modulation: { type: 'square' }, modulationEnvelope: { ...env } }); break;
      case 'fm': src = new Tone.FMSynth({ harmonicity: t.harmonicity, modulationIndex: t.modulationIndex, oscillator: { type: t.osc }, envelope: env, modulation: { type: 'square' }, modulationEnvelope: { ...env } }); break;
      case 'membrane': src = new Tone.MembraneSynth({ pitchDecay: t.pitchDecay, octaves: t.octaves, oscillator: { type: t.osc }, envelope: env }); break;
      case 'metal': src = new Tone.MetalSynth({ harmonicity: t.harmonicity, modulationIndex: t.modulationIndex, octaves: t.octaves, resonance: t.resonance, envelope: { attack: t.attack, decay: t.decay, release: t.release } }); break;
      case 'pluck': src = new Tone.PluckSynth({ attackNoise: t.attackNoise, dampening: t.dampening, resonance: t.pluckResonance, release: t.release }); break;
      case 'noise': src = new Tone.NoiseSynth({ noise: { type: t.noiseType }, envelope: env }); break;
      default: src = new Tone.Synth({ oscillator: { type: t.osc }, envelope: env });
    }
    const chain = [];
    if (t.filter.on) {
      const f = new Tone.Filter({ type: t.filter.type, frequency: t.filter.freq, Q: t.filter.Q, rolloff: -24 });
      if (t.filter.sweepTo > 0 && t.filter.sweepTo !== t.filter.freq) { f.frequency.setValueAtTime(t.filter.freq, 0); f.frequency.exponentialRampToValueAtTime(t.filter.sweepTo, Math.max(0.02, t.noteSec)); }
      chain.push(f);
    }
    if (t.distortion.on) chain.push(new Tone.Distortion({ distortion: t.distortion.amount, wet: t.distortion.wet, oversample: '2x' }));
    if (t.bitcrusher.on) chain.push(new Tone.BitCrusher({ bits: t.bitcrusher.bits, wet: t.bitcrusher.wet }));
    if (t.tremolo.on) chain.push(new Tone.Tremolo({ frequency: t.tremolo.freq, depth: t.tremolo.depth, wet: t.tremolo.wet }).start());
    if (t.chorus.on) chain.push(new Tone.Chorus({ frequency: t.chorus.freq, delayTime: t.chorus.delayTime, depth: t.chorus.depth, wet: t.chorus.wet }).start());
    if (t.delay.on) chain.push(new Tone.FeedbackDelay({ delayTime: t.delay.time, feedback: t.delay.feedback, wet: t.delay.wet }));
    if (t.reverb.on) { const r = new Tone.Reverb({ decay: t.reverb.decay, preDelay: t.reverb.preDelay, wet: t.reverb.wet }); await r.generate(); chain.push(r); }
    const out = new Tone.Volume(t.volumeDb);
    src.chain(...chain, out, Tone.getDestination());
    if (t.synth === 'noise') src.triggerAttackRelease(t.noteSec, 0);
    else {
      src.triggerAttackRelease(note, t.noteSec, 0);
      const g = midi(t.glideTo); // pitch glide (risers, lasers): exponential ramp over the held note
      if (g && src.frequency && t.synth !== 'pluck') { src.frequency.setValueAtTime(f0, 0); src.frequency.exponentialRampToValueAtTime(Tone.Frequency(g).toFrequency(), Math.max(0.02, t.noteSec)); }
    }
  }, total, 2, 44100);
  return buf.get(); // AudioBuffer
}

// AudioBuffer -> 16-bit PCM WAV (optionally peak-normalised to about -1 dBFS)
export function toWav(ab, normalize = true) {
  const ch = ab.numberOfChannels; const n = ab.length; const data = []; let peak = 0;
  for (let c = 0; c < ch; c++) { const d = ab.getChannelData(c); data.push(d); for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i])); }
  const gain = normalize && peak > 0.0001 ? 0.89 / peak : 1;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2)); const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, ab.sampleRate, true); out.setUint32(28, ab.sampleRate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * ch * 2, true);
  let o = 44; for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const s = Math.max(-1, Math.min(1, data[c][i] * gain)); out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return { blob: new Blob([out], { type: 'audio/wav' }), peak, durationSec: n / ab.sampleRate };
}
