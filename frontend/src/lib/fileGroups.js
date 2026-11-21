// Pure helpers for the Files panel: sort a flat file list into tidy, named groups.
const EXT = (n) => (n.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
const IMG = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp']);
const AUD = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus']);
const VID = new Set(['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v']);
const MODEL = new Set(['glb', 'gltf', 'obj', 'fbx', 'stl']);
const FONT = new Set(['ttf', 'otf', 'woff', 'woff2']);
export const isImage = (n) => IMG.has(EXT(n));
export const isAudio = (n) => AUD.has(EXT(n));
export const isVideo = (n) => VID.has(EXT(n));

export const kindOfFile = (n) => (IMG.has(EXT(n)) ? 'image' : AUD.has(EXT(n)) ? 'audio' : VID.has(EXT(n)) ? 'video' : MODEL.has(EXT(n)) ? 'model' : FONT.has(EXT(n)) ? 'font' : EXT(n) === 'md' ? 'doc' : 'other');
export const ICON = { image: '🖼', audio: '🎵', video: '🎞', model: '🧊', font: '🔤', doc: '📄', words: '🔡', subs: '💬', skill: '🧠', remotion: '🎬', other: '📎' };

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

// kind: videos | transcripts | examples | skills | assets | global.  Returns [{ id, label, icon, files }] (empty groups dropped).
export function groupFiles(kind, files) {
  const defs = {
    videos: [['video', 'Video', ICON.video, (n) => isVideo(n)], ['audio', 'Audio', ICON.audio, (n) => isAudio(n)], ['other', 'Other', ICON.other, () => true]],
    transcripts: [['words', 'Word-level (exact timing per word)', ICON.words, (n) => /\.words\.json$/i.test(n)], ['subs', 'Subtitles (.srt / .vtt)', ICON.subs, (n) => /\.(srt|vtt)$/i.test(n)], ['other', 'Other transcripts', ICON.other, () => true]],
    examples: [['image', 'Images', ICON.image, (n) => isImage(n)], ['other', 'Other', ICON.other, () => true]],
    skills: [['skill', 'Skills', ICON.skill, () => true]],
    assets: [['image', 'Images', ICON.image, (n) => isImage(n)], ['audio', 'Audio', ICON.audio, (n) => isAudio(n)], ['video', 'Video', ICON.video, (n) => isVideo(n)], ['model', '3D models', ICON.model, (n) => kindOfFile(n) === 'model'], ['font', 'Fonts', ICON.font, (n) => kindOfFile(n) === 'font'], ['other', 'Other', ICON.other, () => true]],
    global: [['skill', 'Skills', ICON.skill, (n) => EXT(n) === 'md' && !/^remotion[-_ ]/i.test(n)], ['remotion', 'Remotion docs', ICON.remotion, (n) => EXT(n) === 'md'], ['image', 'Logos & images', ICON.image, (n) => isImage(n)], ['audio', 'Audio', ICON.audio, (n) => isAudio(n)], ['video', 'Video', ICON.video, (n) => isVideo(n)], ['model', '3D models', ICON.model, (n) => kindOfFile(n) === 'model'], ['other', 'Other', ICON.other, () => true]],
  }[kind] || [['other', 'Files', ICON.other, () => true]];
  const out = defs.map(([id, label, icon]) => ({ id, label, icon, files: [] }));
  for (const f of [...files].sort(byName)) { const i = defs.findIndex(([, , , test]) => test(f.name)); out[i < 0 ? out.length - 1 : i].files.push(f); }
  return out.filter((g) => g.files.length);
}

// Where does a dropped file belong? `current` = the category the user is looking at.
export function routeFile(name, current) {
  if (current === 'global') return 'global';
  const e = EXT(name);
  if (VID.has(e) || AUD.has(e)) return current === 'assets' ? 'assets' : 'videos'; // audio can be a music asset: keep it where the user is looking
  if (e === 'srt' || e === 'vtt') return 'transcripts';
  if (e === 'md') return 'skills';
  if (IMG.has(e)) return current === 'examples' ? 'examples' : 'assets';
  if (e === 'json') return current === 'assets' ? 'assets' : 'transcripts';
  return current === 'videos' || current === 'transcripts' || current === 'skills' ? 'assets' : current;
}
