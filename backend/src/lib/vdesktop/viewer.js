// Looking at and using a virtual desktop from the browser (noVNC under /vnc/, routes/vnc.js). Two kinds of screen:
//   - a recording that is running: watch the agent, or take over (what you do there is filmed)
//   - your own desktop, one per project, started when first opened and kept until closed or left unused: a browser with the project's signed-in
//     profile (so a login done here is what the recorder uses), a terminal and OBS from the right-click menu
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { VirtualDesktop, missingTools, onPath, installedApps, chromiumBin } from './desktop.js';
import { wallpaperOf } from './look.js';
import { getProject, projectDir } from '../storage.js';
import { refPath } from '../graph.js';
import { prepareProfile, profilePid, localData } from './profile.js';

const IDLE_MS = 2 * 3600e3; // nobody looking for this long: your desktop is closed
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const recording = new Map(); // project -> the desktop of the running recording
const mine = new Map(); // project -> your desktop
const starting = new Map(); // project -> promise, so two clicks start one desktop
const views = new Map(); // token in the viewer's address -> desktop
const screens = new Map(); // project/node -> that recorder node's desktop while it records (a Preview Screen watches it)
export const liveDesktop = (projectId, nodeId) => screens.get(`${projectId}/${nodeId}`) || null;

export const novncDir = () => [process.env.SCENECLAW_NOVNC_DIR, '/usr/share/novnc', '/usr/share/webapps/novnc'].filter(Boolean).find((d) => fs.existsSync(path.join(d, 'vnc.html')));
export const missingForViewer = () => [...missingTools(), ...(onPath('x11vnc') ? [] : ['x11vnc']), ...(novncDir() ? [] : ['novnc'])];

const forget = (desktop) => { if (desktop.viewToken) views.delete(desktop.viewToken); };
export function watchRecording(projectId, desktop, nodeId) {
  const key = `${projectId}/${nodeId}`; recording.set(projectId, desktop); screens.set(key, desktop);
  return () => { if (recording.get(projectId) === desktop) recording.delete(projectId); if (screens.get(key) === desktop) screens.delete(key); forget(desktop); };
}

function unused(projectId, desktop) { // (re)starts the idle clock while no viewer is connected
  clearTimeout(desktop.idle);
  if (mine.get(projectId) === desktop && !desktop.viewers) desktop.idle = setTimeout(() => closeDesktop(projectId), IDLE_MS).unref();
}

// the wallpaper of the recorder node the viewer was opened from (else of the project's first one)
function wallpaperFor(projectId, nodeId) {
  const project = getProject(projectId); const recorders = project.nodes.filter((n) => n.type === 'vdesktop');
  const node = recorders.find((n) => n.id === nodeId) || recorders[0]; const ref = node && wallpaperOf(project, node)?.ref;
  const file = ref && refPath(projectDir(projectId), ref);
  return file && fs.existsSync(file) ? file : null;
}

async function ownDesktop(projectId, wallpaper) {
  const have = mine.get(projectId);
  if (have?.alive) {
    have.wallpaper = wallpaper; await have.setWallpaper(wallpaper); // drawn again on every open: a picture swapped under the same name, or feh installed since
    return have;
  }
  if (have) await closeDesktop(projectId);
  if (!starting.has(projectId)) {
    starting.set(projectId, (async () => {
      const desktop = new VirtualDesktop({ own: true, home: path.join(localData(), 'desktop-home'), wallpaper, profile: prepareProfile(projectId) });
      try { await desktop.start(); } catch (e) { await desktop.close(); throw e; }
      mine.set(projectId, desktop); unused(projectId, desktop);
      return desktop;
    })().finally(() => starting.delete(projectId)));
  }
  return starting.get(projectId);
}

// -> what the viewer connects with. A running recording is shown if there is one; `url` (sign-in) always means your own desktop.
export async function openView(projectId, { url, nodeId } = {}) {
  const missing = missingForViewer();
  if (missing.length) throw new Error(`The desktop viewer needs ${missing.join(', ')} on the machine running the backend.`);
  const live = recording.get(projectId);
  const desktop = !url && live?.alive ? live : await ownDesktop(projectId, wallpaperFor(projectId, nodeId));
  if (url) {
    if (!/^https?:\/\//i.test(String(url))) throw new Error('Give the address of the sign-in page (https://…).');
    const pid = profilePid(projectId);
    if (pid && !isOurs(desktop, pid)) throw new Error('The signed-in browser is in use (a recording): sign in when it has finished.');
    const profile = prepareProfile(projectId);
    if (pid) desktop.launch(chromiumBin(), [...desktop.browserArgs(profile, true), String(url)], { stdio: 'ignore' }); // already open there: a new tab in it
    else await desktop.openBrowser(String(url), { profile });
  }
  await desktop.vnc();
  if (!desktop.viewToken) desktop.viewToken = crypto.randomBytes(24).toString('hex');
  views.set(desktop.viewToken, desktop);
  return { token: desktop.viewToken, password: desktop.vncPassword, live: desktop === live };
}

export async function closeDesktop(projectId) {
  const desktop = mine.get(projectId); if (!desktop) return;
  await releaseProfile(projectId); // the browser saves its sign-ins before the screen goes
  mine.delete(projectId); clearTimeout(desktop.idle); forget(desktop); await desktop.close();
}

// the browser on your desktop that holds the project's signed-in profile
const isOurs = (desktop, pid) => desktop.own && (desktop.browser?.pid === pid || (desktop.browserPids && fs.existsSync(desktop.browserPids) && fs.readFileSync(desktop.browserPids, 'utf8').split('\n').includes(String(pid))));
// before a recording takes the signed-in profile: ask that browser to close (it saves its cookies); your desktop and terminal stay open
export async function releaseProfile(projectId) {
  const desktop = mine.get(projectId); const pid = profilePid(projectId);
  if (!desktop || !pid || !isOurs(desktop, pid)) return false;
  try { process.kill(pid, 'SIGTERM'); } catch { return false; }
  for (let i = 0; i < 40 && profilePid(projectId); i++) await sleep(250);
  return true;
}

export const viewStatus = (projectId) => ({ missing: missingForViewer(), live: !!recording.get(projectId)?.alive, open: !!mine.get(projectId)?.alive, apps: installedApps(), feh: !!onPath('feh') });

// a viewer connects with `token` -> the VNC port, and a function to call when it has gone
export function connectView(token) {
  const desktop = views.get(token);
  if (!desktop?.alive || !desktop.vncPort) return null;
  const project = [...mine].find(([, d]) => d === desktop)?.[0];
  desktop.viewers = (desktop.viewers || 0) + 1; clearTimeout(desktop.idle);
  return { port: desktop.vncPort, done: () => { desktop.viewers--; if (project) unused(project, desktop); } };
}
