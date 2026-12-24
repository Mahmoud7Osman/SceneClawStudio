// How the virtual desktop looks: an openbox theme, a compositor (picom: shadows, round corners), a dock (plank) and the wallpaper (feh). Everything is
// written into the desktop's own throw-away folder; nothing of this computer's own desktop settings is read or changed. Each part is used when its
// program is installed (the Docker image: VIRTUAL_DESKTOP_FEATURES).
import fs from 'node:fs';
import path from 'node:path';

// ---- wallpaper: the picture wired to the recorder's “wallpaper” input (an Assets node's “give” port: its first picture)
export const PICTURE = /\.(png|jpe?g|gif|webp|bmp)$/i; // what feh shows
export function wallpaperOf(project, node) {
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:wallpaper' && x.sourceHandle === 'give');
  const src = e && project.nodes.find((n) => n.id === e.source && n.type === 'assets');
  if (!src) return null;
  return { ref: (src.data?.files || []).find((f) => PICTURE.test(String(f))) || null }; // wired, but maybe without a picture
}
// without one: a soft dark gradient (made with ffmpeg, which the recorder needs anyway)
export const GRADIENT = (w, h) => `gradients=s=${w}x${h}:c0=0x151a30:c1=0x3b2a66:c2=0x10485a:nb_colors=3:x0=0:y0=0:x1=${w}:y1=${h}:speed=0.00001`;

// ---- openbox
const themerc = () => {
  const flat = (key, color) => `${key}: Flat Solid\n${key}.color: ${color}`;
  const rows = ['border.width: 1', 'padding.width: 10', 'padding.height: 6', 'window.handle.width: 0', 'window.client.padding.width: 0', 'window.client.padding.height: 0',
    'window.label.text.justify: Center', 'window.active.border.color: #3a4056', 'window.inactive.border.color: #2b303f',
    flat('window.active.title.bg', '#1e2231'), flat('window.inactive.title.bg', '#272c39'),
    'window.active.label.bg: ParentRelative', 'window.inactive.label.bg: ParentRelative', 'window.active.label.text.color: #eef0f8', 'window.inactive.label.text.color: #8b91a7'];
  for (const [side, image] of [['active', '#c9cde0'], ['inactive', '#6e7489']]) {
    rows.push(`window.${side}.button.unpressed.bg: ParentRelative`, `window.${side}.button.unpressed.image.color: ${image}`, flat(`window.${side}.button.hover.bg`, '#383e54'), `window.${side}.button.hover.image.color: #ffffff`,
      flat(`window.${side}.button.pressed.bg`, '#4a5170'), `window.${side}.button.pressed.image.color: #ffffff`, `window.${side}.button.disabled.bg: ParentRelative`, `window.${side}.button.disabled.image.color: #555b70`);
  }
  rows.push('menu.border.width: 1', 'menu.border.color: #3a4056', 'menu.overlap: 2', 'menu.separator.width: 1', 'menu.separator.color: #353b4f', 'menu.separator.padding.width: 12', 'menu.separator.padding.height: 5',
    flat('menu.title.bg', '#171a26'), 'menu.title.text.color: #8b91a7', 'menu.title.text.justify: Left', flat('menu.items.bg', '#1e2231'), 'menu.items.text.color: #e6e8f2', 'menu.items.disabled.text.color: #6e7489',
    flat('menu.items.active.bg', '#6f4df0'), 'menu.items.active.text.color: #ffffff', flat('osd.bg', '#1e2231'), 'osd.border.width: 1', 'osd.border.color: #3a4056', 'osd.label.bg: ParentRelative', 'osd.label.text.color: #eef0f8');
  return `${rows.join('\n')}\n`;
};

const bind = (button, action, ...names) => `<mousebind button="${button}" action="${action}">${names.map((n) => `<action name="${n}"/>`).join('')}</mousebind>`;
const FOCUS = ['Left', 'Middle', 'Right'].map((b) => bind(b, 'Press', 'Focus', 'Raise')).join('');
const context = (name, ...binds) => `    <context name="${name}">${binds.join('')}</context>`;
// windows: moved by their title bar, closed / maximised with its buttons (for both desktops: none of this starts a program)
const WINDOWS = [context('Client', FOCUS), context('Titlebar', bind('Left', 'Press', 'Focus', 'Raise'), bind('Left', 'Drag', 'Move'), bind('Left', 'DoubleClick', 'ToggleMaximize')),
  context('Close', bind('Left', 'Click', 'Close')), context('Maximize', bind('Left', 'Click', 'ToggleMaximize')), context('Iconify', bind('Left', 'Click', 'Iconify'))].join('\n');
const font = (place, size, weight = 'Normal') => `    <font place="${place}"><name>Noto Sans</name><size>${size}</size><weight>${weight}</weight><slant>Normal</slant></font>`;
const rc = (body) => `<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <theme><name>SceneClaw</name><titleLayout>LIMC</titleLayout><keepBorder>yes</keepBorder><animateIconify>no</animateIconify>
${[font('ActiveWindow', 11, 'Bold'), font('InactiveWindow', 11), font('MenuHeader', 10), font('MenuItem', 11), font('ActiveOnScreenDisplay', 11), font('InactiveOnScreenDisplay', 11)].join('\n')}
  </theme>
  <desktops><number>1</number></desktops>
${body}
</openbox_config>
`;
// The AGENT's: openbox's own menu and shortcuts start any installed program (minimise the browser, right click the desktop), so it has neither.
// Windows fill the screen, or (`inset`: a wallpaper was chosen) sit in the middle with the wallpaper around them.
export const agentRc = (inset) => rc(`  <keyboard></keyboard>
  <mouse>
${WINDOWS}
  </mouse>
  <applications><application type="normal">${inset ? '<position force="yes"><x>center</x><y>center</y></position><size><width>88%</width><height>90%</height></size>' : '<maximized>yes</maximized>'}</application></applications>`);
// The PERSON's own (seen over VNC): a right click on the desktop opens the menu, windows can be resized too.
export const userRc = (menu) => rc(`  <keyboard>
    <keybind key="C-A-t"><action name="Execute"><command>sceneclaw-terminal</command></action></keybind>
    <keybind key="A-Tab"><action name="NextWindow"/></keybind>
    <keybind key="A-F4"><action name="Close"/></keybind>
  </keyboard>
  <mouse>
${WINDOWS}
${context('Frame', bind('A-Left', 'Drag', 'Move'), bind('A-Right', 'Drag', 'Resize'))}
${['BRCorner', 'Bottom', 'Right'].map((c) => context(c, bind('Left', 'Drag', 'Resize'))).join('\n')}
    <context name="Root"><mousebind button="Right" action="Press"><action name="ShowMenu"><menu>sceneclaw</menu></action></mousebind><mousebind button="Middle" action="Press"><action name="ShowMenu"><menu>client-list-combined-menu</menu></action></mousebind></context>
  </mouse>
  <placement><policy>Smart</policy><center>yes</center></placement>
  <applications><application class="qterminal"><position force="no"><x>center</x><y>center</y></position><size><width>62%</width><height>68%</height></size></application></applications>
  <menu><file>${menu}</file></menu>`);
export const userMenu = (items) => `<?xml version="1.0" encoding="UTF-8"?>
<openbox_menu xmlns="http://openbox.org/3.4/menu">
  <menu id="sceneclaw" label="SceneClaw desktop">
${items.map(([label, cmd]) => `    <item label="${label}"><action name="Execute"><command>${cmd}</command></action></item>`).join('\n')}
    <separator/><menu id="client-list-combined-menu"/>
  </menu>
</openbox_menu>
`;
// the theme goes where openbox looks first (XDG_DATA_HOME)
export function writeTheme(share) { const dir = path.join(share, 'themes', 'SceneClaw', 'openbox-3'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'themerc'), themerc()); }

// ---- compositor
// use-damage off: repainting only what changed leaves stale or see-through windows on a virtual X server
export const PICOM = `backend = "xrender";
use-damage = false;
vsync = false;
fading = false;
shadow = true;
shadow-radius = 22;
shadow-offset-x = -22;
shadow-offset-y = -14;
shadow-opacity = 0.45;
corner-radius = 12;
shadow-exclude = [ "window_type = 'dock'", "window_type = 'desktop'" ];
rounded-corners-exclude = [ "window_type = 'dock'", "window_type = 'desktop'" ];
`;

// ---- dock
const DOCK_THEME = `[PlankTheme]
TopRoundness=16
BottomRoundness=0
LineWidth=1
OuterStrokeColor=255;;255;;255;;36
FillStartColor=22;;26;;40;;205
FillEndColor=22;;26;;40;;205
InnerStrokeColor=255;;255;;255;;18

[PlankDockTheme]
HorizPadding=2
TopPadding=1
BottomPadding=2
ItemPadding=4
IndicatorSize=5
IconShadowSize=1
UrgentBounceHeight=0
LaunchBounceHeight=0
FadeOpacity=1
ClickTime=150
UrgentBounceTime=0
LaunchBounceTime=0
ActiveTime=150
SlideTime=150
FadeTime=150
HideTime=150
GlowSize=30
GlowTime=0
GlowPulseTime=0
UrgentHueShift=150
ItemMoveTime=150
CascadeHide=false
`;
// the first installed desktop entry of these names: our entry takes its name (so the dock knows its windows) and its icon
const systemEntry = (names) => {
  for (const name of names) {
    try { const text = fs.readFileSync(`/usr/share/applications/${name}.desktop`, 'utf8'); return { name, icon: text.match(/^Icon=(.+)$/m)?.[1], wm: text.match(/^StartupWMClass=(.+)$/m)?.[1] }; } catch { /* next */ }
  }
  return { name: names[0] };
};
// items: [{ label, script, entries: [desktop entry names], wm, icon }] -> the dock's settings in `config`, its launchers' entries in `share`
export function writeDock({ config, share }, items) {
  const apps = path.join(share, 'applications'); const launchers = path.join(config, 'plank', 'dock1', 'launchers'); const settings = path.join(config, 'glib-2.0', 'settings');
  const theme = path.join(share, 'plank', 'themes', 'SceneClaw');
  for (const d of [apps, launchers, settings, theme]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(theme, 'dock.theme'), DOCK_THEME);
  const names = items.map((it) => {
    const sys = systemEntry(it.entries);
    fs.writeFileSync(path.join(apps, `${sys.name}.desktop`), `[Desktop Entry]\nType=Application\nName=${it.label}\nExec=${it.script}\nIcon=${it.icon || sys.icon || 'chromium'}\nStartupWMClass=${sys.wm || it.wm}\nTerminal=false\n`);
    fs.writeFileSync(path.join(launchers, `${sys.name}.dockitem`), `[PlankDockItemPreferences]\nLauncher=file://${path.join(apps, `${sys.name}.desktop`)}\n`);
    return `'${sys.name}.dockitem'`;
  });
  // GSettings read from a file (GSETTINGS_BACKEND=keyfile): always visible, nothing to rearrange, only the launchers
  fs.writeFileSync(path.join(settings, 'keyfile'), `[net/launchpad/plank/docks/dock1]\ntheme='SceneClaw'\nposition='bottom'\nhide-mode='none'\nicon-size=48\nzoom-enabled=false\nlock-items=true\nshow-dock-item=false\npinned-only=true\nauto-pinning=false\ndock-items=[${names.join(', ')}]\n`);
}
