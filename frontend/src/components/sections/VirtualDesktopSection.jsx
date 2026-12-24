import React, { useEffect, useState } from 'react';
import Icon from '../Icon.jsx';
import EffortSelect from '../EffortSelect.jsx';
import { Triggers } from './FishSections.jsx';
import { api, mediaUrl } from '../../lib/api.js';
import { attachmentsOf, OPT_PREFIX } from '../../lib/graph.js';

// The Virtual Desktop Agent: works a browser on a private virtual screen, records it and notes when each action happened. With the narration's
// word-level Transcript wired in, it does what the narration says, word for word; otherwise the task of its Prompt node. It makes no sound.
//   left    transcript (the narration) · Media name · Model · Effort
//   bottom  Prompt node = what to do on screen / extra instructions (+ Context / Assets / Skill)
//   right   recording (a Media node) · actions (a text Variable: what was done, and when in the video)
const wired = (project, node, key) => project.edges.some((e) => e.target === node.id && e.targetHandle === `${OPT_PREFIX}${key}`);
const targets = (project, node, handle) => project.edges.filter((e) => e.source === node.id && e.sourceHandle === handle).map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean);

export default function VirtualDesktopSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {}; const [info, setInfo] = useState(null); const [err, setErr] = useState('');
  const [profile, setProfile] = useState(null); const [url, setUrl] = useState('');
  const check = () => api.vdesktopProfile(project.id).then(setProfile).catch(() => setProfile(null));
  useEffect(() => { api.toolbox().then((l) => setInfo(l.find((t) => t.id === 'vdesktop'))).catch(() => {}); }, []);
  useEffect(() => { check(); const t = setInterval(check, 4000); return () => clearInterval(t); }, [project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const models = info?.models || [{ id: 'haiku', label: 'Haiku (fast)' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }];
  const model = models.some((x) => x.id === d.model) ? d.model : info?.defaultModel || 'sonnet';
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'vdesktop'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const atts = attachmentsOf(project.nodes, project.edges, node.id);
  const told = atts.some((n) => (n.type === 'prompt' || n.type === 'context') && String(n.data?.text || '').trim());
  const feed = project.edges.find((e) => e.target === node.id && e.targetHandle === 'in:transcript' && e.sourceHandle === 'give');
  const narration = feed && project.nodes.find((n) => n.id === feed.source && n.type === 'transcript');
  const ready = narration ? !!narration.data?.file : told;
  const media = targets(project, node, 'output'); const vars = targets(project, node, 'actions');
  const act = async (fn) => { setErr(''); try { await fn(); await check(); } catch (e) { setErr(e.message); } };
  const desktop = profile?.desktop; const viewer = `/vnc/?project=${encodeURIComponent(project.id)}&node=${encodeURIComponent(node.id)}`;
  const wall = project.edges.find((e) => e.target === node.id && e.targetHandle === 'in:wallpaper' && e.sourceHandle === 'give');
  const picture = wall && (project.nodes.find((n) => n.id === wall.source && n.type === 'assets')?.data?.files || []).find((f) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(f));
  // without a screen of its own (a container), the backend opens the sign-in page on your virtual desktop: show it. The tab is opened on the click
  // itself, or the browser would block it as a pop-up.
  const signIn = () => {
    const tab = window.open('', '_blank');
    act(async () => { try { const r = await api.vdesktopSignIn(project.id, url.trim()); if (r.view && tab) tab.location = r.view; else tab?.close(); } catch (e) { tab?.close(); throw e; } });
  };
  const go = () => act(() => startRun(node.id, { kind: 'vdesktop', node: node.id, model, effort: d.effort || undefined }));
  return (<>
    <div className="field"><label>Name</label>
      <input value={d.title ?? ''} maxLength={60} placeholder="Virtual Desktop Agent" onChange={(e) => update({ title: e.target.value })} onBlur={(e) => { if (!e.target.value.trim()) update({ title: 'Virtual Desktop Agent' }); }} title="Shown on the node in the canvas" /></div>
    <div className="muted small">Claude works in a browser on a <b>private virtual screen</b> (your own screen, mouse and browser are not touched), records it, cuts out its thinking time and notes when each action happened. It can search and read the web, and read and write files in its own folder on that screen (nowhere else). Wire the narration’s word-level Transcript to <b>transcript</b> and it does <b>what is said, word for word</b>. The video has <b>no sound</b>: <b>Action Sync</b> lines it up with the speech.</div>
    <div className={ready ? 'whx-info' : 'whx-warn'}>{narration ? (ready ? <>Follows the narration in <b>{narration.data.file}</b>{told ? ' and the attached instructions' : ''}.</> : <>The Transcript on “transcript” has no file yet: make the speech first.</>) : ready ? <>No narration is wired: records the task of the attached node{atts.length === 1 ? '' : 's'}.</> : <>Nothing to do yet: wire the narration’s Transcript to “transcript”, or attach a Prompt saying what to show.</>}</div>
    <div className="grp">
      <div className="grp-t">The desktop</div>
      <div className={wall && !picture ? 'whx-warn' : 'muted small'}>{picture ? <>Wallpaper: <b>{picture.split('/').pop()}</b>. The recorder’s windows leave a margin around them, so it shows.</> : wall ? <>The Assets node on “wallpaper” holds no picture (png, jpg, gif, webp or bmp).</> : <>Wallpaper: wire an <b>Assets</b> node holding a picture to <b>wallpaper</b>.</>}</div>
      {desktop?.feh === false && <div className="whx-warn">No wallpaper can be drawn (the background stays black or plain): install <b>feh</b> on the machine running the backend, then press Open Desktop again.</div>}
      {desktop?.missing.length
        ? <span className="fhelp">To see and use the virtual desktop here, install {desktop.missing.join(', ')} on the machine running the backend.</span>
        : <>
          <div className="row">
            <a className="btnlink grow" href={viewer} target="_blank" rel="noreferrer"><Icon name="globe" /> Open Desktop</a>
            {desktop?.open && <button className="ghost mini" title="Shuts your desktop down, with the programs open on it" onClick={() => act(() => api.vdesktopClose(project.id))}><Icon name="x" /> Close desktop</button>}
          </div>
          <span className="fhelp">{desktop?.live || live ? 'It is recording: you see that screen, view only (noVNC’s settings can switch that; what you then do is filmed).' : <>Your own virtual desktop, in a new tab: a browser with this project’s sign-ins{desktop?.apps?.length ? <>, {desktop.apps.map((a) => ({ terminal: 'a terminal', obs: 'OBS' }[a] || a)).join(' and ')}</> : ''} (from the dock, or a right click on the background).</>}</span>
        </>}
    </div>
    <div className="grp">
      <div className="grp-t">Sites that need a login</div>
      <label className="row small" title="The recording browser opens the profile you signed in with, instead of an empty one"><input type="checkbox" checked={!!d.signedIn} onChange={(e) => update({ signedIn: e.target.checked })} /> Record in a signed-in browser</label>
      {d.signedIn && <>
        <div className="row">
          <input className="grow" value={url} placeholder="https://… (the site's sign-in page)" onChange={(e) => setUrl(e.target.value)} />
          <button className="mini" disabled={!url.trim() || live} onClick={signIn}><Icon name="globe" /> Sign in</button></div>
        <div className={profile?.saved && !profile.open ? 'whx-info' : 'whx-warn'}>{profile?.open ? 'The browser is open: sign in there, then close the whole window.' : profile?.saved ? 'A browser profile is saved for this project. If a recording still meets a login form, press Sign in again.' : 'Not signed in yet: press Sign in.'}</div>
        {profile?.saved && !profile.open && <button className="ghost mini" onClick={() => act(() => api.vdesktopForget(project.id))}><Icon name="trash" /> Forget this sign-in</button>}
        <span className="fhelp">You type the password yourself, in a normal window (without a screen on the backend’s machine: on the virtual desktop, in a new tab): Claude never sees it. The sign-in is kept on that machine, outside the project.</span>
      </>}
    </div>
    <div className="field"><label>Name of the video</label>
      <input value={d.mediaName || ''} maxLength={120} readOnly={wired(project, node, 'mediaName')} placeholder="Empty = the title the agent gives it" onChange={(e) => update({ mediaName: e.target.value })} title="Saved in Files → Media. An existing file is never overwritten: a number is added" /></div>
    <div className="row">
      <select value={model} disabled={wired(project, node, 'model')} onChange={(e) => update({ model: e.target.value })} title="Claude model that works the desktop">{models.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      <EffortSelect value={d.effort} disabled={wired(project, node, 'effort')} onChange={(v) => update({ effort: v })} />
      <button className="primary grow" disabled={live || !ready} onClick={go}>{live ? 'Recording…' : <><Icon name="record" /> Record</>}</button>
    </div>
    {err && <div className="err">{err}</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Virtual desktop · {last.status}</a></div>}
    {d.video && <video className="video" controls preload="metadata" src={mediaUrl(project.id, d.video)} />}
    <div className="field"><label><span>Actions in the last recording</span></label><textarea rows={8} readOnly value={d.result || ''} placeholder="Not recorded yet." /></div>
    <div className="muted small">{media.length ? <>Recording goes into: {media.map((n) => n.data?.title || n.data?.file || 'Media').join(', ')}.</> : <>Nothing is wired to <b>recording</b>: a Media node is made for it.</>} {vars.length ? <>Actions go into: {vars.map((n) => n.data?.title || 'Variable').join(', ')}.</> : <>Nothing is wired to <b>actions</b>: a Variable is made for them.</>}</div>
    <Triggers project={project} node={node} />
  </>);
}
