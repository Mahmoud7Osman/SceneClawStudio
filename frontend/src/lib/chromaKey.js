// Chroma key on a 2D canvas: the same four controls as Remotion's colorKey() (@remotion/effects, needs Remotion >= 4.0.472;
// this project's Remotion is older). MIRROR of keyPixels() / drawKeyed() in backend/src/lib/compose.js (the generated
// Main.tsx that renders the video) — keep the two in sync so the preview in the inspector matches the render.
//   keyColor          the colour to remove (#rrggbb)
//   similarity 0..1   how far from keyColor (in chroma, brightness ignored) a pixel can be and still disappear
//   smoothness 0..1   feather: width of the soft edge beyond that distance (0 = hard cut)
//   spillSuppression  0..1 how much of the key's dominant channel is pulled out of what remains (green fringes on hair)
export function keyPixels(px, k) {
  const kr = parseInt(k.keyColor.slice(1, 3), 16), kg = parseInt(k.keyColor.slice(3, 5), 16), kb = parseInt(k.keyColor.slice(5, 7), 16);
  const cb = (r, g, b) => -0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = (r, g, b) => 0.5 * r - 0.418688 * g - 0.081312 * b;
  const kcb = cb(kr, kg, kb), kcr = cr(kr, kg, kb);
  const dom = kg >= kr && kg >= kb ? 1 : kb >= kr ? 2 : 0;
  const sim = k.similarity, sm = k.smoothness, sp = k.spillSuppression;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const d = Math.hypot(cb(r, g, b) - kcb, cr(r, g, b) - kcr) / 255;
    let a = 1;
    if (d <= sim) a = 0; else if (sm > 0 && d < sim + sm) { const t = (d - sim) / sm; a = t * t * (3 - 2 * t); }
    if (a > 0 && sp > 0) {
      const o = dom === 0 ? (g + b) / 2 : dom === 1 ? (r + b) / 2 : (r + g) / 2; const c = dom === 0 ? r : dom === 1 ? g : b;
      if (c > o) px[i + dom] = c - sp * (c - o);
    }
    px[i + 3] = Math.round(px[i + 3] * a);
  }
}
export function drawKeyed(cv, src, k, maxW = 640) {
  const w0 = src.videoWidth || src.naturalWidth || src.width, h0 = src.videoHeight || src.naturalHeight || src.height;
  if (!cv || !w0 || !h0) return;
  const sc = Math.min(1, maxW / w0), w = Math.round(w0 * sc), h = Math.round(h0 * sc);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.clearRect(0, 0, w, h); ctx.drawImage(src, 0, 0, w, h);
  const im = ctx.getImageData(0, 0, w, h); keyPixels(im.data, k); ctx.putImageData(im, 0, 0);
}
