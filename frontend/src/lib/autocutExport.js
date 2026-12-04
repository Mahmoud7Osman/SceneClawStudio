// WebAV (@webav/av-cliper) side of Autocut: decode the media, snap cuts, then re-assemble the KEEP ranges into one MP4 in the browser.
// Needs WebCodecs (Chrome/Edge/Safari 16.4+/recent Firefox). Nothing is uploaded until the user approves.
import { MP4Clip, AudioClip, OffscreenSprite, Combinator } from '@webav/av-cliper';
import { envelope, cutRanges, keepRanges } from './autocut.js';

export const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
export const webavSupported = () => typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined';

// Audio energy envelope used to snap cuts to quiet spots (null if the browser cannot decode the file).
export async function loadEnvelope(url) {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
    const a = await ctx.decodeAudioData(buf);
    return { env: envelope(Array.from({ length: a.numberOfChannels }, (_, i) => a.getChannelData(i)), a.sampleRate), duration: a.duration };
  } catch { return null; }
}

const us = (s) => Math.round(s * 1e6);
const FADE = 0.01, RATE = 48000; // 10 ms fade in/out on every joint: no clicks (matches the approved ffmpeg preview)

// WebAV's audio tick(time) returns the PCM since the previous tick, i.e. the chunk ends at `time` (clip-local, µs).
function fadeEdges(clip, dur) {
  const prev = clip.tickInterceptor;
  clip.tickInterceptor = async (time, ret) => {
    ret = await prev(time, ret);
    for (const ch of ret.audio || []) {
      const end = time / 1e6;
      for (let k = 0; k < ch.length; k++) {
        const t = end - (ch.length - k) / RATE;
        const g = Math.min(1, Math.max(0, t) / FADE, Math.max(0, dur - t) / FADE);
        if (g < 1) ch[k] *= g;
      }
    }
    return ret;
  };
  return clip;
}

// keep: [{from,to}] seconds. Returns an MP4 Blob (video+audio for video input, audio-only MP4 for audio input).
export async function exportKept({ url, isAudio, keep, onProgress }) {
  const res = await fetch(url); if (!res.ok) throw new Error(`Could not read the media (${res.status})`);
  const make = async () => { // WebAV consumes a stream once: one fetch per clip
    const body = (await fetch(url)).body;
    return isAudio ? new AudioClip(body) : new MP4Clip(body);
  };
  const src = await make(); const meta = await src.ready;
  const opts = isAudio ? { width: 2, height: 2 } : { width: meta.width, height: meta.height };
  if (!isAudio && !(await Combinator.isSupported(opts))) throw new Error('This browser cannot encode that video size/codec with WebCodecs.');
  const com = new Combinator(opts);
  com.on('OutputProgress', (p) => onProgress?.(p));
  let offset = 0;
  for (let i = 0; i < keep.length; i++) {
    const { from, to } = keep[i];
    let clip = i === 0 ? src : await make(); await clip.ready;
    if (from > 0.001) clip = (await clip.split(us(from)))[1]; // drop what is before this keep range
    clip = fadeEdges((await clip.split(us(to - from)))[0], to - from); // and what is after it, with 10 ms fades
    const sprite = new OffscreenSprite(clip);
    sprite.time = { offset: us(offset), duration: us(to - from) };
    await com.addSprite(sprite); // no "main" sprite: a main sprite would end the output at ITS end (the first kept range only)
    offset += to - from;
  }
  const out = com.output({ maxTime: us(offset) }); // the whole assembled length
  const chunks = []; const reader = out.getReader();
  for (;;) { const { value, done } = await reader.read(); if (done) break; chunks.push(value); }
  return new Blob(chunks, { type: isAudio ? 'audio/mp4' : 'video/mp4' });
}

export { cutRanges, keepRanges };
