// File type → group, icon, label. Used to arrange and illustrate file pickers.
const T = [
  ['image', 'Images', 'image', /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i],
  ['video', 'Videos', 'film', /\.(mp4|mov|webm|mkv|avi|m4v)$/i],
  ['audio', 'Audio', 'music', /\.(mp3|wav|m4a|ogg|aac|flac|opus)$/i],
  ['model', '3D models', 'cube', /\.(glb|gltf|obj|fbx|stl|usdz)$/i],
  ['font', 'Fonts', 'type', /\.(ttf|otf|woff2?)$/i],
  ['doc', 'Documents', 'file', /\.(md|txt|pdf|srt|vtt|json|csv|html?)$/i],
  ['archive', 'Archives', 'archive', /\.(zip|tar|gz|7z|rar)$/i],
];
export const fileKind = (name) => { const t = T.find((x) => x[3].test(name)); return t ? { kind: t[0], label: t[1], icon: t[2] } : { kind: 'other', label: 'Other files', icon: 'paperclip' }; };
export const KIND_ORDER = [...T.map((x) => x[0]), 'other'];
export const KIND_LABEL = { ...Object.fromEntries(T.map((x) => [x[0], x[1]])), other: 'Other files' };
// → [{ kind, label, icon, items: [ref…] }] in a fixed order, items sorted by name
export const groupFiles = (refs) => {
  const by = {};
  for (const r of refs) { const k = fileKind(r.split('/').pop()); (by[k.kind] ||= { ...k, items: [] }).items.push(r); }
  return KIND_ORDER.filter((k) => by[k]).map((k) => ({ ...by[k], items: by[k].items.sort((a, b) => a.split('/').pop().localeCompare(b.split('/').pop(), undefined, { numeric: true })) }));
};
