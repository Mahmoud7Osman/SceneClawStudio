// Client side helpers for the Render / Export dialog. The server is the source of truth (backend/src/lib/exporter.js): it re-validates everything.
export const EXPORT_DEFAULTS = { format: 'mp4', quality: 70, speed: 'slow', tune: 'auto', targetMB: null, maxHeight: null, audioKbps: 192, mono: false, loudnorm: false, gifFps: 15, gifWidth: 640, gifColors: 256, keepMaster: false, draft: false };

// Quality presets only set quality + encoder speed; the format stays what you picked.
export const PRESETS = [
  { id: 'draft', label: 'Draft', hint: 'Half resolution, much faster. For checking timing, not for publishing.' },
  { id: 'archive', label: 'Archive', q: 90, speed: 'veryslow', hint: 'Nearly lossless. Big files.' },
  { id: 'high', label: 'High', q: 70, speed: 'slow', hint: 'Looks like the original on any screen.' },
  { id: 'balanced', label: 'Balanced', q: 55, speed: 'slow', hint: 'Much smaller, still very hard to tell from the original.' },
  { id: 'small', label: 'Small', q: 40, speed: 'slow', hint: 'Small files for sharing. Fine detail and gradients soften.' },
];
export const presetOf = (o) => (o.draft ? 'draft' : PRESETS.find((p) => p.q === o.quality && p.speed === o.speed)?.id || null);

// Rough size relative to "MP4 H.264, quality 70, medium speed" (= 100%). About half the size per +6 CRF, and each codec's typical saving.
const CODEC = { mp4: 1, hevc: 0.65, webm: 0.65, av1: 0.5 };
const SPEED = { fast: 1.12, medium: 1, slow: 0.93, veryslow: 0.9 };
export function relativeSize(o, frameHeight = 1080) {
  if (!CODEC[o.format]) return null;
  let r = CODEC[o.format] * 2 ** ((0.2 * o.quality - 14) / 6) * SPEED[o.speed] * (o.tune === 'animation' ? 0.92 : 1);
  if (o.maxHeight && o.maxHeight < frameHeight) r *= (o.maxHeight / frameHeight) ** 2;
  return r;
}
export const fmtMB = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : `${(b / 1048576).toFixed(b < 1e7 ? 2 : 1)} MB`);
