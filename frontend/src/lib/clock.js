// Times in the editor: "01:12.4" <-> seconds. Shared by the node panel, the video panel and the fix list.
export const parseTime = (t) => { const m = String(t || '').trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); return m ? (m[1] ? +m[1] * 60 : 0) + +m[2] : null; };
// mm:ss.cc, rounded once to 1/100 s (so 59.996 is "01:00.0", never "00:60.0"); a trailing 0 is dropped ("00:12.4"). 1/100 s keeps "now" on the paused frame.
export const showTime = (s) => {
  if (s == null) return '';
  const cs = Math.round(s * 100); const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(cs / 6000))}:${pad(Math.floor((cs % 6000) / 100))}.${pad(cs % 100).replace(/(\d)0$/, '$1')}`;
};
