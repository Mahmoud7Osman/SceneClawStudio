// A private virtual desktop for the Virtual Desktop Agent: Xvfb (an X server with no monitor) + openbox + Chromium on a throw-away
// profile, driven with xdotool and filmed with ffmpeg (x11grab, cursor included). Nothing touches the user's real screen, mouse or browser,
// and it needs no GPU, no /dev/uinput and no host display, so it also works in a container.
// System packages: Xvfb, openbox, xdotool, ffmpeg, Chromium (+ xmodmap, to type non-ASCII text reliably). Optional: QTerminal, OBS (apps that can
// be opened on the screen), feh, picom and plank (wallpaper, shadows, dock: look.js), x11vnc (to look at and use a desktop from the browser, viewer.js).
//   Fedora: xorg-x11-server-Xvfb openbox xdotool chromium xmodmap      Debian: xvfb openbox xdotool chromium x11-xserver-utils
// SCENECLAW_VDESKTOP_CHROME = another Chromium binary; SCENECLAW_VDESKTOP_NO_SANDBOX=1 only where Chromium's sandbox cannot start (containers).
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { agentRc, userRc, userMenu, writeTheme, writeDock, PICOM, GRADIENT } from './look.js';
import { spawn, execFile } from 'node:child_process';

export const SCREEN = { w: 1920, h: 1080, fps: 30 };
export const SHOT = { w: 1280, h: 720 }; // the screenshots the agent sees, and so the coordinates it answers in
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ended = (c) => c.exitCode != null || c.signalCode != null; // a crash ends with a signal, not a code
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const onPath = (name) => (process.env.PATH || '').split(':').map((d) => path.join(d, name)).find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } });
export const chromiumBin = () => [process.env.SCENECLAW_VDESKTOP_CHROME, 'chromium-browser', 'chromium', 'google-chrome'].filter(Boolean).map((n) => (n.includes('/') ? (fs.existsSync(n) ? n : null) : onPath(n))).find(Boolean);
export const missingTools = () => [...['Xvfb', 'openbox', 'xdotool', 'ffmpeg'].filter((t) => !onPath(t)), ...(chromiumBin() ? [] : ['chromium'])];

// ---- apps besides the browser: whichever of these are installed, for the person's desktop and the agent's alike. Outside a container the terminal
// is the person's own shell (their choice: no opt-in).
export const APPS = {
  terminal: { bin: 'qterminal', label: 'Terminal', entries: ['qterminal'], icon: 'qterminal', args: (d) => ['-w', d.userHome] },
  obs: { bin: 'obs', label: 'OBS Studio', entries: ['com.obsproject.Studio'], icon: 'com.obsproject.Studio', args: () => ['--disable-shutdown-check'] },
};
export const installedApps = () => Object.keys(APPS).filter((a) => onPath(APPS[a].bin));
// readable in a video, and no questions on first start. Written only where there is no config yet (the person's own settings are kept).
const APP_CONFIG = {
  // the shell must not draw its first prompt while its window is still being sized: line editing would keep the small width and overwrite long lines
  '.bashrc': 'sleep 0.6\n',
  '.config/qterminal.org/qterminal.ini': '[General]\nfontFamily=Liberation Mono\nfontSize=16\ncolorScheme=BreezeModified\nHideTabBarWithOneTab=true\nScrollbarPosition=0\nTerminalMargin=8\nAskOnExit=false\nConfirmMultilinePaste=false\nMenuVisible=false\n',
  '.config/obs-studio/global.ini': '[General]\nFirstRun=true\nLastVersion=503447555\n',
};
// what a terminal on the desktop may see of the backend's environment: what `claude` needs to be signed in there
const APP_ENV = ['CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN'];

const quote = (a) => `'${String(a).replace(/'/g, `'\\''`)}'`;
// a launcher (menu, dock): what was set up for the window manager and the dock does not reach the program it starts
const script = (file, line) => fs.writeFileSync(file, `#!/bin/sh\nunset XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME GSETTINGS_BACKEND DBUS_SESSION_BUS_ADDRESS\n${line}\n`, { mode: 0o755 });
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const listening = (port) => new Promise((resolve) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); resolve(true); }); s.on('error', () => resolve(false)); });

// the text cut where it needs more different non-ASCII characters than there are spare keys (`room`) -> [{text, special}]
export function stretches(text, room) {
  const out = []; let part = ''; const special = new Set();
  for (const c of text) {
    if (room && c.codePointAt(0) > 126 && !special.has(c)) {
      if (special.size === room) { out.push({ text: part, special: [...special] }); part = ''; special.clear(); }
      special.add(c);
    }
    part += c;
  }
  if (part) out.push({ text: part, special: [...special] });
  return out;
}

export const run = (cmd, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, encoding: 'buffer', ...opts }, (err, stdout, stderr) => (err ? reject(new Error(`${cmd} failed: ${String(stderr || err.message).trim().slice(-600)}`)) : resolve({ stdout, stderr: String(stderr) })));
});

// The first H.264 encoder that really works here (NVENC needs an NVIDIA GPU; Fedora's ffmpeg-free has no libx264; Debian's has it).
const ENCODERS = [['h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '0'], ['libx264', '-preset', 'veryfast', '-crf', '18'], ['libopenh264', '-b:v', '12M']];
let encoder = null;
export async function videoEncoder() {
  if (encoder) return encoder;
  for (const [name, ...args] of ENCODERS) {
    try { await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=256x256:r=30:d=0.2', '-c:v', name, ...args, '-pix_fmt', 'yuv420p', '-f', 'null', '-']); return (encoder = ['-c:v', name, ...args, '-pix_fmt', 'yuv420p', '-g', '30']); } catch { /* try the next one */ }
  }
  throw new Error('ffmpeg has no working H.264 encoder (libx264, libopenh264 or h264_nvenc).');
}

// Desktops still running. Their processes have their own process groups (so a whole browser can be killed at once), which also means they would
// outlive a backend that is stopped mid-recording: kill them when it exits, or is told to stop (a signal ends Node without its 'exit' event).
const live = new Set();
const killAll = () => { for (const d of live) { d.killNow(); try { fs.rmSync(d.home, { recursive: true, force: true }); } catch { /* best effort */ } } };
process.once('exit', killAll);
const onSignal = Object.fromEntries(['SIGINT', 'SIGTERM'].map((sig) => [sig, () => { killAll(); unhook(); if (!process.listenerCount(sig)) process.kill(process.pid, sig); }])); // then let the signal do what it would have done
const hook = (d) => { if (!live.size) for (const [s, h] of Object.entries(onSignal)) process.on(s, h); live.add(d); };
function unhook() { for (const [s, h] of Object.entries(onSignal)) process.removeListener(s, h); }

export class VirtualDesktop {
  // own = the person's desktop (viewer.js) rather than the agent's: a persistent `home`, a menu, windows that can be resized.
  // wallpaper = a picture's path. profile = the signed-in browser profile the dock's and menu's browser opens (else a throw-away one)
  constructor({ own = false, home = null, wallpaper = null, profile = null } = {}) { this.own = own; this.keepHome = home; this.wallpaper = wallpaper; this.menuProfile = profile; this.procs = []; this.pos = [SCREEN.w / 2, SCREEN.h / 2]; this.recorder = null; this.browser = null; this.t0 = 0; }
  get alive() { return !!this.xserver && !ended(this.xserver); }

  launch(cmd, args, opts = {}) {
    const c = spawn(cmd, args, { detached: true, env: this.env, ...opts }); // its own process group, so its children die with it
    c.errTail = ''; c.on('error', (e) => { c.errTail += e.message; }); c.stderr?.on('data', (b) => { c.errTail = (c.errTail + b).slice(-4000); });
    this.procs.push(c); return c;
  }

  async start() {
    this.home = fs.mkdtempSync(path.join(os.tmpdir(), 'sceneclaw-vdesktop-')); hook(this);
    const runtime = path.join(this.home, 'run'); fs.mkdirSync(runtime, { mode: 0o700 });
    // the browser's HOME holds only the agent's own files (and downloads); the throw-away browser profile and sockets stay outside it
    this.userHome = this.keepHome || path.join(this.home, 'home'); fs.mkdirSync(this.userHome, { recursive: true, mode: 0o700 });
    // what the browser would hand to another program (opening a download, an app link) goes nowhere
    const bin = path.join(this.home, 'bin'); this.bin = bin; fs.mkdirSync(bin); script(path.join(bin, 'xdg-open'), 'exit 0');
    // a minimal environment on purpose: the browser gets none of the backend's keys, and its HOME (profile, downloads) is thrown away afterwards
    this.env = { PATH: `${bin}:${process.env.PATH}`, HOME: this.userHome, XDG_RUNTIME_DIR: runtime, LANG: 'C.UTF-8' /* built in everywhere; slim containers have no en_US, and xdotool then cannot type non-ASCII */, XCURSOR_THEME: 'Adwaita', XCURSOR_SIZE: '40' };
    const x = this.xserver = this.launch('Xvfb', ['-displayfd', '3', '-screen', '0', `${SCREEN.w}x${SCREEN.h}x24`, '-nolisten', 'tcp', '-noreset'], { stdio: ['ignore', 'ignore', 'pipe', 'pipe'] });
    const num = await new Promise((resolve, reject) => {
      let s = ''; const t = setTimeout(() => reject(new Error(`Xvfb did not start: ${x.errTail.slice(-300)}`)), 15000);
      x.stdio[3].on('data', (b) => { s += b; if (s.includes('\n')) { clearTimeout(t); resolve(s.trim()); } });
      x.on('exit', () => { clearTimeout(t); reject(new Error(`Xvfb exited: ${x.errTail.slice(-300)}`)); });
    });
    this.env.DISPLAY = `:${num}`;
    // the window manager, the dock and their theme read these, not this computer's (or the person's) own settings
    const share = this.share = path.join(this.home, 'share'); const conf = this.conf = path.join(this.home, 'config');
    writeTheme(share);
    // what the menu and the dock offer: the browser, and the apps this desktop may have
    const apps = installedApps();
    this.browserPids = path.join(this.home, 'browser.pids');
    // the launcher's browser notes its process id, so the recorder can ask it to close (viewer.js); it is not given the Claude sign-in
    script(path.join(bin, 'sceneclaw-browser'), `echo $$ >> ${quote(this.browserPids)}\nexec env ${APP_ENV.slice(1).map((k) => `-u ${k}`).join(' ')} ${[chromiumBin(), ...this.browserArgs(this.menuProfile, this.windowed)].map(quote).join(' ')} "$@"`);
    if (apps.length) this.configureApp();
    // `claude` typed in the terminal is already signed in. Docker sets CLAUDE_CONFIG_DIR (on the /data volume), which appEnv() passes on; without
    // it Claude looks under HOME, and here HOME is the desktop's own folder: so `claude`, and only it, gets the person's real home.
    const claude = apps.includes('terminal') && !process.env.CLAUDE_CONFIG_DIR && onPath('claude');
    if (claude) script(path.join(bin, 'claude'), `exec env HOME=${quote(os.homedir())} ${quote(claude)} "$@"`);
    for (const a of apps) script(path.join(bin, `sceneclaw-${a}`), `exec ${APPS[a].bin} ${APPS[a].args(this).map(quote).join(' ')}`);
    const config = path.join(this.home, 'openbox.xml');
    if (this.own) {
      const menu = path.join(this.home, 'menu.xml');
      fs.writeFileSync(menu, userMenu([['Web browser', 'sceneclaw-browser'], ...apps.map((a) => [APPS[a].label, `sceneclaw-${a}`])])); fs.writeFileSync(config, userRc(menu));
    } else fs.writeFileSync(config, agentRc(!!this.wallpaper));
    // apps started from the menu or the dock are children of those, so those carry what an app may see (none for a recorder without apps)
    const forApps = apps.length ? this.appEnv() : this.env;
    this.launch('openbox', ['--sm-disable', '--config-file', config], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...forApps, XDG_DATA_HOME: share }, cwd: this.userHome });
    await this.setWallpaper(this.wallpaper);
    await this.startDock(forApps, [{ label: 'Web browser', script: path.join(bin, 'sceneclaw-browser'), entries: ['chromium', 'chromium-browser'], wm: 'chromium' }, ...apps.map((a) => ({ ...APPS[a], script: path.join(bin, `sceneclaw-${a}`), wm: APPS[a].bin }))]);
    await sleep(600);
    await this.xdo('mousemove', this.pos[0], this.pos[1]);
  }

  // the picture behind everything: the given one, else a soft gradient (without feh: a plain colour)
  async setWallpaper(file) {
    try {
      let picture = file;
      if (!picture) { picture = path.join(this.home, 'gradient.png'); if (!fs.existsSync(picture)) await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i', GRADIENT(SCREEN.w, SCREEN.h), '-frames:v', '1', '-y', picture], { env: this.env }); }
      await run('feh', ['--no-fehbg', '--bg-fill', picture], { env: this.env });
    } catch (e) {
      if (file) this.lookProblem = onPath('feh') ? `the wallpaper could not be shown: ${String(e.stderr || e.message).slice(-200)}` : 'feh is not installed: the wallpaper is not shown';
      try { await run('xsetroot', ['-solid', '#232842'], { env: this.env }); } catch { /* a black desktop works too */ }
    }
  }
  // a compositor (shadows, round corners, and what makes a dock see-through) and the dock. Both optional; a dock without a compositor looks broken.
  async startDock(forApps, items) {
    if (!onPath('picom')) return;
    const picom = path.join(this.home, 'picom.conf'); fs.writeFileSync(picom, PICOM);
    this.launch('picom', ['--config', picom], { stdio: ['ignore', 'ignore', 'pipe'] });
    if (!onPath('plank') || !onPath('dbus-daemon')) return;
    writeDock({ config: this.conf, share: this.share }, items);
    // the dock's window tracker (bamfdaemon) is found over a session bus: a private one, which the browser and apps are not put on
    const bus = this.launch('dbus-daemon', ['--session', '--nofork', '--print-address=3'], { stdio: ['ignore', 'ignore', 'pipe', 'pipe'], env: { ...this.env, XDG_DATA_HOME: this.share } });
    const address = await new Promise((resolve) => { let s = ''; const t = setTimeout(() => resolve(''), 8000); bus.stdio[3].on('data', (b) => { s += b; if (s.includes('\n')) { clearTimeout(t); resolve(s.trim()); } }); bus.on('exit', () => { clearTimeout(t); resolve(''); }); });
    if (!address) { this.lookProblem = 'the dock did not start (no session bus)'; return; }
    this.launch('plank', [], { stdio: ['ignore', 'ignore', 'pipe'], cwd: this.userHome, env: { ...forApps, DBUS_SESSION_BUS_ADDRESS: address, XDG_CONFIG_HOME: this.conf, XDG_DATA_HOME: this.share, XDG_CACHE_HOME: path.join(this.home, 'cache'), GSETTINGS_BACKEND: 'keyfile', NO_AT_BRIDGE: '1' } });
    const end = Date.now() + 8000; while (Date.now() < end && !(await this.windowOf('plank'))) await sleep(250);
    this.hasDock = !!(await this.windowOf('plank'));
  }

  appEnv() { return { ...this.env, SHELL: fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', TERM: 'xterm-256color', ...Object.fromEntries(APP_ENV.filter((k) => process.env[k]).map((k) => [k, process.env[k]])) }; }
  configureApp() {
    for (const [rel, text] of Object.entries(APP_CONFIG)) { const f = path.join(this.userHome, rel); if (!fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); } }
  }
  async windowOf(cls) { try { return String((await this.xdo('search', '--onlyvisible', '--class', cls)).stdout).trim().split('\n').filter(Boolean)[0] || null; } catch { return null; } }
  // which program has the keyboard: 'terminal', or null (the browser, OBS, the desktop)
  async frontApp() {
    try { const front = String((await this.xdo('getactivewindow')).stdout).trim(); const terms = String((await this.xdo('search', '--class', 'qterminal')).stdout).split('\n'); return terms.includes(front) ? 'terminal' : null; } catch { return null; }
  }
  browserWindow() { return this.windowOf('chrom'); } // also one started from the dock or the menu
  // opens an app, or brings it to the front if it is open
  async openApp(name) {
    const app = APPS[name]; const open = name === 'browser' ? await this.browserWindow() : app && await this.windowOf(app.bin);
    if (open) { await this.xdo('windowactivate', '--sync', open); await this.settle(); return; }
    if (!app) throw new Error('The browser is not open yet.');
    this.configureApp();
    const c = this.launch(app.bin, app.args(this), { stdio: ['ignore', 'ignore', 'pipe'], env: this.appEnv(), cwd: this.userHome });
    const end = Date.now() + 30000;
    while (Date.now() < end && !ended(c)) { if (await this.windowOf(app.bin)) return this.settle({ min: 1.5, max: 12 }); await sleep(300); }
    throw new Error(`${app.label} did not open: ${c.errTail.slice(-400)}`);
  }

  // ---- looking and using from outside (viewer.js): a VNC server for this screen on a loopback port of its own, with a throw-away password.
  // libvncserver also speaks WebSocket on that port, so the browser's viewer needs no bridge program.
  async vnc() {
    if (this.vncPort && this.vncProc && !ended(this.vncProc)) return this.vncPort;
    if (!onPath('x11vnc')) throw new Error('x11vnc is not installed on the machine running the backend.');
    this.vncPassword = crypto.randomBytes(6).toString('base64url').slice(0, 8); // VNC passwords are 8 characters
    const secret = path.join(this.home, 'vnc.pass'); fs.writeFileSync(secret, `${this.vncPassword}\n`, { mode: 0o600 });
    const port = await freePort();
    const c = this.vncProc = this.launch('x11vnc', ['-display', this.env.DISPLAY, '-localhost', '-rfbport', String(port), '-rfbportv6', '-1', '-passwdfile', `rm:${secret}`, '-forever', '-shared', '-xkb', '-quiet'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const end = Date.now() + 15000;
    while (Date.now() < end && !ended(c)) { if (await listening(port)) return (this.vncPort = port); await sleep(200); }
    throw new Error(`The VNC server did not start: ${c.errTail.slice(-400)}`);
  }

  // `profile` = a signed-in profile to use (profile.js); without it the browser starts empty and is thrown away
  browserArgs(profile, windowed = false) {
    const noSandbox = /^(1|true|yes|on)$/i.test(String(process.env.SCENECLAW_VDESKTOP_NO_SANDBOX || ''));
    return [
      `--user-data-dir=${profile || path.join(this.home, 'profile')}`, '--ozone-platform=x11', '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--disable-gpu', '--disable-dev-shm-usage',
      ...(windowed ? ['--window-position=120,30', '--window-size=1290,740'] : ['--start-maximized', '--window-position=0,0', `--window-size=${SCREEN.w},${SCREEN.h}`]), '--force-device-scale-factor=1.25', // 1.25: readable in a video (window sizes are given before this scaling)
      '--disable-session-crashed-bubble', '--hide-crash-restore-bubble', '--disable-sync', '--disable-component-update', '--disable-features=Translate,MediaRouter,OptimizationHints', '--lang=en-US',
      ...(noSandbox ? ['--no-sandbox', '--test-type'] : []),
    ];
  }
  get windowed() { return this.own || !!this.wallpaper; } // windows that leave the desktop to be seen

  async openBrowser(url, { profile } = {}) {
    this.profile = profile || null;
    this.browser = this.launch(chromiumBin(), [...this.browserArgs(profile, this.windowed), url], { stdio: ['ignore', 'ignore', 'pipe'], cwd: this.userHome });
    const end = Date.now() + 30000; let shown = false;
    while (!shown && !ended(this.browser) && Date.now() < end) {
      try { await this.xdo('search', '--onlyvisible', '--class', 'hrom'); shown = true; } catch { await sleep(300); }
    }
    if (!shown || ended(this.browser)) throw new Error(`Chromium did not start: ${this.browser.errTail.slice(-500)}${/sandbox/i.test(this.browser.errTail) ? '\nIn a container, set SCENECLAW_VDESKTOP_NO_SANDBOX=1 (or allow Chromium\'s sandbox with a seccomp profile).' : ''}`);
    await this.settle({ min: 2, max: 15 });
  }

  // ---- looking
  async grab(vf, out, mouse) { return (await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'x11grab', '-video_size', `${SCREEN.w}x${SCREEN.h}`, '-draw_mouse', mouse ? '1' : '0', '-i', this.env.DISPLAY, '-frames:v', '1', '-vf', vf, ...out, '-'], { env: this.env })).stdout; }
  screenshot() { return this.grab(`scale=${SHOT.w}:${SHOT.h}:flags=lanczos`, ['-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '4'], true); }
  // moving pictures of the screen for someone to watch (MJPEG on stdout). Pictures only: nothing can be sent back to the desktop through it.
  watchStream() {
    const c = this.launch('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'x11grab', '-framerate', '6', '-video_size', `${SCREEN.w}x${SCREEN.h}`, '-draw_mouse', '1', '-i', this.env.DISPLAY, '-vf', `scale=${SHOT.w}:${SHOT.h}`, '-q:v', '6', '-f', 'mpjpeg', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
    c.on('exit', () => { const i = this.procs.indexOf(c); if (i >= 0) this.procs.splice(i, 1); });
    return c;
  }
  // waits until the screen stops changing (a page finished loading), or `max` seconds
  async settle({ min = 0.5, quiet = 3, max = 6 } = {}) {
    const small = () => this.grab('scale=192:108', ['-f', 'rawvideo', '-pix_fmt', 'gray'], false);
    await sleep(min * 1000); let prev = await small(); let same = 0; const end = Date.now() + max * 1000;
    while (Date.now() < end && same < quiet) {
      await sleep(200); const cur = await small(); let sum = 0; for (let i = 0; i < cur.length; i++) sum += Math.abs(cur[i] - prev[i]);
      same = sum / cur.length < 0.5 ? same + 1 : 0; prev = cur;
    }
  }

  // ---- filming. t0 = the wall-clock time of the first frame (x11grab stamps frames with it), so now() is the position in the file.
  async record(file) {
    const enc = await videoEncoder();
    this.recorder = this.launch('ffmpeg', ['-hide_banner', '-nostats', '-f', 'x11grab', '-framerate', String(SCREEN.fps), '-video_size', `${SCREEN.w}x${SCREEN.h}`, '-draw_mouse', '1', '-i', this.env.DISPLAY, '-t', '3600', ...enc, '-y', file], { stdio: ['pipe', 'ignore', 'pipe'] });
    const c = this.recorder; const end = Date.now() + 15000;
    while (Date.now() < end) {
      const m = c.errTail.match(/start: (\d+\.\d+)/); if (m) this.t0 = Number(m[1]);
      if (this.t0 && c.errTail.includes('Output #0')) break;
      if (ended(c)) break;
      await sleep(50);
    }
    if (!this.t0 || ended(c)) throw new Error(`The screen recording did not start: ${c.errTail.slice(-500)}`);
    await sleep(700);
  }
  now() { return Math.max(0, Date.now() / 1000 - this.t0); }
  async stopRecording() {
    const c = this.recorder; if (!c) return; this.recorder = null;
    if (ended(c)) throw new Error(`The screen recording stopped early: ${c.errTail.slice(-500)}`);
    const done = new Promise((r) => c.once('exit', r)); c.stdin.on('error', () => {}); c.stdin.write('q');
    const t = setTimeout(() => { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } }, 30000); await done; clearTimeout(t);
  }

  // ---- input
  async xdo(...args) { return run('xdotool', args.map(String), { env: this.env }); }
  // screenshot coordinates -> screen pixels
  toScreen(x, y) { return [Math.round(clamp(x * (SCREEN.w / SHOT.w), 0, SCREEN.w - 1)), Math.round(clamp(y * (SCREEN.h / SHOT.h), 0, SCREEN.h - 1))]; }
  // the pointer travels there like a hand moves it: eased, on a slight arc (one xdotool call, so the steps are evenly timed)
  async glide(tx, ty) {
    const [x0, y0] = this.pos; const dx = tx - x0; const dy = ty - y0; const dist = Math.hypot(dx, dy);
    if (dist < 2) return;
    const dur = clamp(0.35 + dist / 2400, 0.35, 0.95); const steps = Math.round(dur * 60); const bow = Math.min(55, dist * 0.07);
    const args = [];
    for (let i = 1; i <= steps; i++) {
      const k = i / steps; const e = k * k * k * (k * (6 * k - 15) + 10); const a = Math.sin(Math.PI * e) * bow;
      args.push('mousemove', Math.round(x0 + dx * e - (dy / dist) * a), Math.round(y0 + dy * e + (dx / dist) * a), 'sleep', (dur / steps / 1.1).toFixed(4)); // /1.1: xdotool's own overhead makes up the rest
    }
    await this.xdo(...args, 'mousemove', tx, ty); this.pos = [tx, ty];
  }
  async click(button = 1, count = 1) { await this.xdo('click', '--repeat', count, '--delay', 130, button); }
  // Characters the keyboard layout does not have (Arabic, Cyrillic, Japanese, accents, emoji): xdotool alone re-binds one spare key over and over
  // while typing, faster than the browser re-reads the layout, and letters come out wrong. So they are bound to unused keys before each stretch.
  async type(text) {
    if (this.spare === undefined) { // only keys with nothing on them: a browser acts on keys such as Copy or Paste whatever is bound to them
      try { this.spare = String((await run('xmodmap', ['-pke'], { env: this.env })).stdout).split('\n').map((l) => l.match(/^keycode\s+(\d+) =\s*(?:NoSymbol\s*)*$/)?.[1]).filter(Boolean); } catch { this.spare = []; } // no xmodmap: xdotool's own way
    }
    for (const part of stretches(String(text), this.spare.length)) {
      if (part.special.length) {
        await run('xmodmap', part.special.flatMap((c, i) => { const key = `U${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`; return ['-e', `keycode ${this.spare[i]} = ${key} ${key}`]; }), { env: this.env });
        await sleep(300);
      }
      await this.xdo('type', '--clearmodifiers', '--delay', 130, '--', part.text);
    }
  }
  async key(keys) { await this.xdo('key', '--clearmodifiers', '--', keys); }
  async scroll(direction, pixels) {
    const notches = clamp(Math.round(pixels / 110), 1, 60); const args = [];
    for (let i = 0; i < notches; i++) args.push('click', direction === 'up' ? 4 : 5, 'sleep', '0.07');
    await this.xdo(...args);
  }

  killNow() { for (const c of this.procs) { if (c.pid && c.exitCode == null) { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } } } }
  async close() {
    try { await this.stopRecording(); } catch { /* reported by the caller when it matters */ }
    if (this.profile && this.browser && !ended(this.browser)) { // a kept profile: let the browser save its cookies before anything is killed
      const gone = new Promise((r) => this.browser.once('exit', r)); try { this.browser.kill('SIGTERM'); } catch { /* gone */ }
      await Promise.race([gone, sleep(8000)]);
    }
    for (const c of [...this.procs].reverse()) { if (c.pid && c.exitCode == null) { try { process.kill(-c.pid, 'SIGTERM'); } catch { /* gone */ } } }
    await sleep(800); this.killNow(); live.delete(this); if (!live.size) unhook();
    if (this.home) fs.rmSync(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}
