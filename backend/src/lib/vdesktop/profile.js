// A browser profile that stays signed in, for sites that need an account. The person signs in themselves, in a normal window on their own screen;
// the recording browser then opens the same profile. Claude never sees or types the password. The profile (its cookies) lives outside the
// projects folder, so it is never served, exported or shared with a project.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromiumBin } from './desktop.js';

// Where sign-ins and your desktop's files are kept. Normally outside the data home. The Docker image puts them on the /data volume
// (SCENECLAW_VDESKTOP_DATA), so they survive a new container; agents' file tools are then refused that folder (claude.js).
export const localData = () => process.env.SCENECLAW_VDESKTOP_DATA || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'sceneclaw');
export const profileDir = (projectId) => path.join(process.env.SCENECLAW_VDESKTOP_PROFILES || path.join(localData(), 'browser-profiles'), String(projectId).replace(/[^\w.-]/g, '_'));
// the browser has really run with it (preparing a profile alone does not count)
export const hasProfile = (projectId) => ['Cookies', 'Network/Cookies'].some((f) => fs.existsSync(path.join(profileDir(projectId), 'Default', f)));
// Chromium marks a profile it has open with a link to "<host>-<pid>". On a volume that link outlives the container that made it, so it only counts when
// it names this host and a process that runs this profile.
export function profilePid(projectId) {
  const dir = profileDir(projectId);
  try {
    const link = fs.readlinkSync(path.join(dir, 'SingletonLock')); const cut = link.lastIndexOf('-'); const pid = Number(link.slice(cut + 1));
    return link.slice(0, cut) === os.hostname() && fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(dir) ? pid : null;
  } catch { return null; }
}
export const profileInUse = (projectId) => !!profilePid(projectId);
export function prepareProfile(projectId) {
  const dir = profileDir(projectId); const def = path.join(dir, 'Default'); fs.mkdirSync(def, { recursive: true, mode: 0o700 });
  if (profileInUse(projectId)) return dir;
  for (const f of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) fs.rmSync(path.join(dir, f), { force: true }); // left over: Chromium would refuse to open the profile
  const prefs = path.join(def, 'Preferences');
  // restore_on_startup 1 keeps sign-ins that a site only holds "for this session"; deleting Sessions means no old tabs come back with them
  if (!fs.existsSync(prefs)) fs.writeFileSync(prefs, JSON.stringify({ session: { restore_on_startup: 1 }, credentials_enable_service: false, profile: { password_manager_enabled: false } }), { mode: 0o600 });
  fs.rmSync(path.join(def, 'Sessions'), { recursive: true, force: true });
  return dir;
}
export const forgetProfile = (projectId) => { if (profileInUse(projectId)) throw new Error('Close the sign-in browser first.'); fs.rmSync(profileDir(projectId), { recursive: true, force: true }); };

export const hasScreen = () => !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
// opens the profile in a visible window on this computer's screen, for the person to sign in (without a screen: in a virtual desktop, viewer.js)
export async function openSignIn(projectId, url) {
  if (!/^https?:\/\//i.test(String(url))) throw new Error('Give the address of the sign-in page (https://…).');
  if (!hasScreen()) throw new Error('This computer has no screen the backend can open a window on (no DISPLAY): sign in on a desktop machine.');
  const bin = chromiumBin(); if (!bin) throw new Error('Chromium is not installed.');
  const dir = prepareProfile(projectId);
  // password-store=basic as in the recording browser, or it could not read the cookies saved here
  const child = spawn(bin, [`--user-data-dir=${dir}`, '--password-store=basic', '--no-first-run', '--no-default-browser-check', '--disable-sync', '--new-window', String(url)], { detached: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
}
