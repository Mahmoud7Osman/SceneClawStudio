// Pure helpers for the Files panel: sort a flat file list into tidy, named groups.
const EXT = (n) => (n.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
const IMG = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp']);
const AUD = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus']);
const VID = new Set(['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v']);
const MODEL = new Set(['glb', 'gltf', 'obj', 'fbx', 'stl']);
const FONT = new Set(['ttf', 'otf', 'woff', 'woff2']);
const DECK = new Set(['pptx', 'ppt', 'pps', 'ppsx', 'pot', 'potx', 'pptm', 'odp', 'otp', 'key']);
export const isImage = (n) => IMG.has(EXT(n));
export const isAudio = (n) => AUD.has(EXT(n));
export const isVideo = (n) => VID.has(EXT(n));

export const kindOfFile = (n) => (IMG.has(EXT(n)) ? 'image' : AUD.has(EXT(n)) ? 'audio' : VID.has(EXT(n)) ? 'video' : MODEL.has(EXT(n)) ? 'model' : FONT.has(EXT(n)) ? 'font' : DECK.has(EXT(n)) ? 'deck' : EXT(n) === 'md' ? 'doc' : 'other');
export const ICON = { image: 'image', audio: 'music', video: 'media', model: 'cube', font: 'type', deck: 'chart', doc: 'file', words: 'type', subs: 'message', skill: 'spark', remotion: 'film', other: 'paperclip' };

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

// kind: videos | transcripts | examples | skills | assets | global.  Returns [{ id, label, icon, files }] (empty groups dropped).
export function groupFiles(kind, files) {
  const defs = {
    videos: [['video', 'Video', ICON.video, (n) => isVideo(n)], ['audio', 'Audio', ICON.audio, (n) => isAudio(n)], ['other', 'Other', ICON.other, () => true]],
    transcripts: [['words', 'Word-level (exact timing per word)', ICON.words, (n) => /\.words\.srt$/i.test(n)], ['subs', 'Subtitles (.srt / .vtt)', ICON.subs, (n) => /\.(srt|vtt)$/i.test(n)], ['other', 'Other transcripts', ICON.other, () => true]],
    examples: [['image', 'Images', ICON.image, (n) => isImage(n)], ['other', 'Other', ICON.other, () => true]],
    skills: [['skill', 'Skills', ICON.skill, () => true]],
    assets: [['image', 'Images', ICON.image, (n) => isImage(n)], ['audio', 'Audio', ICON.audio, (n) => isAudio(n)], ['video', 'Video', ICON.video, (n) => isVideo(n)], ['model', '3D models', ICON.model, (n) => kindOfFile(n) === 'model'], ['font', 'Fonts', ICON.font, (n) => kindOfFile(n) === 'font'], ['deck', 'Presentations', ICON.deck, (n) => kindOfFile(n) === 'deck'], ['other', 'Other', ICON.other, () => true]],
    global: [['skill', 'Skills', ICON.skill, (n) => EXT(n) === 'md' && !/^remotion[-_ ]/i.test(n)], ['remotion', 'Remotion docs', ICON.remotion, (n) => EXT(n) === 'md'], ['image', 'Logos & images', ICON.image, (n) => isImage(n)], ['audio', 'Audio', ICON.audio, (n) => isAudio(n)], ['video', 'Video', ICON.video, (n) => isVideo(n)], ['model', '3D models', ICON.model, (n) => kindOfFile(n) === 'model'], ['deck', 'Presentations', ICON.deck, (n) => kindOfFile(n) === 'deck'], ['other', 'Other', ICON.other, () => true]],
  }[kind] || [['other', 'Files', ICON.other, () => true]];
  const out = defs.map(([id, label, icon]) => ({ id, label, icon, files: [] }));
  for (const f of [...files].sort(byName)) { const b = f.name.slice(f.name.lastIndexOf('/') + 1); /* files may sit in folders: test the file name */ const i = defs.findIndex(([, , , test]) => test(b)); out[i < 0 ? out.length - 1 : i].files.push(f); }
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

// Which categories may a file be moved to? By what the file is, never against it: media (video/audio) can be Media, an Asset or Global but not a
// Transcript; an image is an Example, an Asset or Global; subtitles are Transcripts or Global; a .md is a Skill or Global; the rest is an Asset or Global.
// Keep in sync with backend/src/lib/storage.js (moveTargets).
export function moveTargets(name, from) {
  const e = EXT(name); let ok;
  if (VID.has(e) || AUD.has(e)) ok = ['videos', 'assets', 'global'];
  else if (IMG.has(e)) ok = ['examples', 'assets', 'global'];
  else if (e === 'srt' || e === 'vtt') ok = ['transcripts', 'global'];
  else if (e === 'json') ok = ['transcripts', 'assets', 'global'];
  else if (e === 'md') ok = ['skills', 'global'];
  else ok = ['assets', 'global'];
  return ok.filter((k) => k !== from);
}
