// What the Virtual Desktop Agent can do on its desktop, and the log of what it did: a screen, a mouse, a keyboard, and `finish` (it also gets web
// search / reading and files inside its own Home, see executors/vdesktop.js; no shell). The wrapper (not the agent) stamps every action: `start` before the pointer sets off, `at` right before the
// click / keystroke / scroll itself, `end` when it is done, all as positions in the recording. Time the agent spends thinking is between actions.
import { SCREEN, SHOT, APPS } from './desktop.js';
import { keys, findPhrase } from './actions.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = { type: 'number' }; const str = { type: 'string' };
const xy = { x: { ...num, description: `x in screenshot pixels (0-${SHOT.w})` }, y: { ...num, description: `y in screenshot pixels (0-${SHOT.h})` } };
const what = { ...str, description: 'A few words naming what this does, for the action log, e.g. "the search box"' };
const say = { ...str, description: 'Only when you were given a narration: 3 to 6 consecutive words copied exactly from it, starting at the word at which this action should be seen. Leave it out for a step the narration does not talk about' };
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

export const TOOLS = [
  { name: 'start_page', description: 'Open the browser on the first page the viewer should see (http/https). Call it once, before any action. It is not part of the video\'s actions.', inputSchema: obj({ url: str }, ['url']) },
  { name: 'show_desktop', description: 'Start the video on the desktop itself (nothing open yet): only when the narration or task begins there. Instead of start_page; not an action.', inputSchema: obj({}) },
  { name: 'screenshot', description: `Look at the screen (${SHOT.w}x${SHOT.h}). Not recorded as an action.`, inputSchema: obj({}) },
  { name: 'click', description: 'Recorded action: move the pointer to x,y and click.', inputSchema: obj({ ...xy, what, say, button: { type: 'string', enum: ['left', 'right'] }, double: { type: 'boolean' } }, ['x', 'y', 'what']) },
  { name: 'move', description: 'Recorded action: move the pointer to x,y without clicking (to point at something the narration mentions, or to hover).', inputSchema: obj({ ...xy, what, say }, ['x', 'y', 'what']) },
  { name: 'type', description: 'Recorded action: type text into the focused field, one key at a time. No newlines: press Return with `key`.', inputSchema: obj({ text: str, what, say }, ['text', 'what']) },
  { name: 'key', description: 'Recorded action: press a key or shortcut in xdotool syntax, e.g. Return, Escape, Tab, ctrl+a, ctrl+l, alt+Left, Page_Down.', inputSchema: obj({ keys: str, what, say }, ['keys', 'what']) },
  { name: 'scroll', description: 'Recorded action: scroll the page with the wheel by about `amount` screen pixels (one screen is about 700).', inputSchema: obj({ direction: { type: 'string', enum: ['down', 'up'] }, amount: num, what, say, ...xy }, ['direction', 'amount', 'what']) },
  { name: 'wait', description: 'Wait for something slow to load (up to 10 seconds). Not recorded as an action.', inputSchema: obj({ seconds: num }, ['seconds']) },
  {
    name: 'finish', description: 'Call once, when the task is done.',
    inputSchema: obj({
      title: { ...str, description: 'Short name for the video' },
      actions: { type: 'array', description: 'Only with a narration, and only to add or correct the words of actions already done', items: obj({ id: num, say }, ['id', 'say']) },
      skip: { type: 'array', items: num, description: 'Ids of actions that were mistakes: cut out of the video' },
      blocked: { ...str, description: 'Set only if the task could not be done (CAPTCHA, login wall…): why' },
    }),
  },
];

// The extra tool when the desktop has other apps than the browser (desktop.js APPS)
const openAppTool = (apps) => ({ name: 'open_app', description: `Recorded action: open an app on the screen, or bring it to the front if it is open (it fills the screen). Apps: ${['browser', ...apps].join(', ')}. Use it only when the narration or task is about that app. It can also be the very first step, without start_page.`, inputSchema: obj({ name: { type: 'string', enum: ['browser', ...apps] }, what, say }, ['name', 'what']) });
export const toolsFor = (apps = []) => (apps.length ? [...TOOLS.slice(0, -1), openAppTool(apps), TOOLS.at(-1)] : TOOLS);

// Keys that would open the browser's file, printing or developer dialogs. In the terminal these keys and paths are ordinary, so they pass there
// (which window has the keyboard is asked of the screen itself: the terminal may have been opened from the dock).
const BAD_KEYS = /^(ctrl\+(o|s|p|u|shift\+[ijc])|F12)$/i;
const LOCAL_PATH = /^\s*(file:|chrome:|chrome-[a-z]+:|view-source:|devtools:|\/|~\/)/i;

export function createSession(desktop, take, emit, { profile = null, narration = '', apps = [] } = {}) {
  const state = { actions: [], result: null, opened: false, recording: false };
  const inTerminal = async () => (await desktop.frontApp()) === 'terminal';
  const text = (t) => [{ type: 'text', text: t }];
  const shot = async (t) => [{ type: 'text', text: t }, { type: 'image', data: (await desktop.screenshot()).toString('base64'), mimeType: 'image/jpeg' }];
  const roll = async () => { if (!state.recording) { await desktop.record(take); state.recording = true; emit({ type: 'log', text: 'Recording.' }); } };
  const ready = async (url) => {
    if (!state.opened) { await desktop.openBrowser(url, { profile }); state.opened = true; }
    await roll();
  };
  const open = () => { if (!state.recording) throw new Error('Nothing is recording yet: call start_page first (or show_desktop).'); };
  // with a narration, each action names the words it goes with (Action Sync puts it there): they must be in the narration, in its order
  const spoken = keys(narration); let from = 0;
  const tie = (words) => String(words || '').replace(/\s+/g, ' ').trim();
  const cue = (words) => {
    const phrase = tie(words); if (!spoken.length || !phrase) return '';
    const p = findPhrase(spoken, keys(phrase), from);
    if (p < 0) throw new Error(`Nothing was done: “${phrase}” is not in the narration at or after the previous action's words. Copy consecutive words from it.`);
    from = p; return phrase;
  };
  // one recorded action: `lead` gets the pointer there, `doIt` is the action itself
  async function act(kind, label, detail, lead, doIt, words = '') {
    open();
    const id = state.actions.length + 1; const start = desktop.now();
    if (lead) await lead();
    await sleep(lead ? 90 : 0);
    const at = lead || kind !== 'move' ? desktop.now() : start;
    await doIt();
    state.actions.push({ id, kind, what: String(label || '').slice(0, 120), detail, say: words, start: +start.toFixed(3), at: +at.toFixed(3), end: +desktop.now().toFixed(3) });
    emit({ type: 'log', text: `action ${id} · ${kind} at ${at.toFixed(2)}s · ${label}` });
    await desktop.settle();
    return shot(`Action ${id} recorded.`);
  }

  const handlers = {
    async start_page({ url }) {
      if (state.opened || await desktop.browserWindow()) throw new Error('The browser is already open: act in it instead. To go elsewhere, click the address bar and type.');
      if (!/^https?:\/\//i.test(String(url))) throw new Error('Only http(s) pages.');
      await ready(url); return shot(state.actions.length ? 'The browser is open.' : 'The browser is open. Recording has started.');
    },
    async show_desktop() {
      if (state.recording) throw new Error('Already recording.');
      await roll(); return shot('Recording has started on the desktop.');
    },
    async open_app({ name, what: w, say: words }) {
      const app = String(name || '');
      if (app !== 'browser' && !apps.includes(app)) throw new Error(`There is no app “${app}” here. Apps: ${['browser', ...apps].join(', ')}.`);
      if (app === 'browser' && !(await desktop.browserWindow())) throw new Error('The browser is not open yet: call start_page.');
      const said = cue(words); await roll(); // an app can be the first thing the video shows
      return act('app', w || APPS[app]?.label || 'the browser', APPS[app]?.label || 'Web browser', null, () => desktop.openApp(app), said);
    },
    async screenshot() { open(); return shot(`Screen now (${state.actions.length} actions so far).`); },
    async click({ x, y, what: w, button, double, say: words }) {
      const [sx, sy] = desktop.toScreen(x, y);
      return act('click', w, button === 'right' ? 'right click' : double ? 'double click' : '', () => desktop.glide(sx, sy), () => desktop.click(button === 'right' ? 3 : 1, double ? 2 : 1), cue(words));
    },
    async move({ x, y, what: w, say: words }) { const [sx, sy] = desktop.toScreen(x, y); return act('move', w, '', null, () => desktop.glide(sx, sy), cue(words)); },
    async type({ text: t, what: w, say: words }) {
      const s = String(t ?? ''); if (!s || /[\r\n]/.test(s)) throw new Error('Type a single line of text; press Return with `key`.');
      if (s.length > 500) throw new Error('At most 500 characters at a time.');
      if (LOCAL_PATH.test(s) && !(await inTerminal())) throw new Error('Local files and browser-internal pages are not allowed.');
      return act('type', w, s, null, () => desktop.type(s), cue(words));
    },
    async key({ keys: combo, what: w, say: words }) {
      const k = String(combo || '').trim(); if (!/^[A-Za-z0-9_]+(\+[A-Za-z0-9_]+)*$/.test(k) || (BAD_KEYS.test(k) && !(await inTerminal()))) throw new Error('That key is not allowed.');
      return act('key', w, k, null, () => desktop.key(k), cue(words));
    },
    async scroll({ direction, amount, what: w, x, y, say: words }) {
      const [sx, sy] = desktop.toScreen(x ?? SHOT.w / 2, y ?? SHOT.h / 2);
      // the pointer only travels when it has to (it is up in the toolbar, or the call names a place), so a scroll reads as a scroll
      const away = desktop.pos[1] < 160 || x != null;
      return act('scroll', w, `${direction} ${Math.round(amount)}px`, away ? () => desktop.glide(sx, Math.max(sy, Math.round(SCREEN.h / 3))) : null, () => desktop.scroll(direction, Math.max(110, Number(amount) || 500)), cue(words));
    },
    async wait({ seconds }) { open(); await sleep(Math.min(10, Math.max(0.5, Number(seconds) || 2)) * 1000); return shot('Waited.'); },
    async finish({ title, actions, skip, blocked }) {
      if (!blocked && !state.actions.length) throw new Error('No action was recorded yet: do the task first.');
      const out = Array.isArray(skip) ? skip.map(Number) : [];
      if (!blocked && spoken.length) {
        for (const x of Array.isArray(actions) ? actions : []) { const a = state.actions.find((q) => q.id === Number(x?.id)); if (a) a.say = tie(x.say); }
        let at = 0; let tied = 0;
        for (const a of state.actions) {
          if (!a.say || out.includes(a.id)) continue;
          const p = findPhrase(spoken, keys(a.say), at);
          if (p < 0) throw new Error(`Action ${a.id}: “${a.say}” is not in the narration after the words of the action before it. Call finish again with actions:[{id:${a.id}, say:…}].`);
          at = p; tied++;
        }
        if (!tied) throw new Error('No action says which words of the narration it goes with: call finish again with actions:[{id, say}] for each action the narration talks about.');
      }
      state.result = { title: String(title || '').slice(0, 80), skip: out, blocked: String(blocked || '') };
      return text('Saved. You are done: reply with one short sentence.');
    },
  };

  let chain = Promise.resolve(); // one thing at a time, even if the model asks for two at once
  const call = (name, args) => {
    const next = chain.then(async () => {
      if (!handlers[name]) throw new Error(`Unknown tool ${name}`);
      if (state.result && name !== 'finish') throw new Error('The recording is finished.');
      return handlers[name](args || {});
    });
    chain = next.catch(() => {}); return next;
  };
  return { state, call, idle: () => chain };
}
