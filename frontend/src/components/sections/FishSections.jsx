import React, { useEffect, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import EffortSelect from '../EffortSelect.jsx';
import { api, mediaUrl } from '../../lib/api.js';
import { nodeTitle, OPT_PREFIX } from '../../lib/graph.js';
import NumberField from './NumberField.jsx';

// The three Fish Audio nodes (https://docs.fish.audio):
//   Fish Voice Profile    audio samples (Media nodes) in  → a voice on the Fish Audio account → its ID, as a text Variable
//   Fish Voice Clone      a script + a voice ID in        → speech with that voice → a Media node
//   Fish Scripting Agent  a script + instructions in      → the same script with Fish Audio tags ([break], <slow> ...) → a Variable
const SRC = { finish: 'On Finish', fail: 'On Fail', receive: 'Webhook · On Finish', true: 'True', false: 'False' };
const rid = () => Math.random().toString(36).slice(2, 6);
const wiredTo = (project, node, key) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `${OPT_PREFIX}${key}`); return e ? project.nodes.find((n) => n.id === e.source) : null; };
const triggers = (project, node) => project.edges.filter((e) => e.target === node.id && e.targetHandle === 'trigger').map((e) => ({ e, src: project.nodes.find((n) => n.id === e.source) })).filter((x) => x.src);
export const Triggers = ({ project, node }) => { const t = triggers(project, node); return <div className={t.length ? 'whx-info' : 'whx-warn'}>{t.length ? <>Runs when: {t.map((x, i) => <b key={x.e.id}>{i ? ', ' : ''}{x.src.data?.title || x.src.type} ({SRC[x.e.sourceHandle] || 'trigger'})</b>)}</> : <>Nothing triggers this yet. Wire another node's <b>On Finish</b> to its <b>trigger</b>, or use the button.</>}</div>; };
const Outputs = ({ project, node, what }) => { const out = project.edges.filter((e) => e.source === node.id && e.sourceHandle === 'output').map((e) => project.nodes.find((n) => n.id === e.target)).filter(Boolean); return <div className={out.length ? 'whx-info' : 'whx-warn'}>{out.length ? <>{what} goes into: {out.map((n, i) => <b key={n.id}>{i ? ', ' : ''}{nodeTitle(n)}</b>)}</> : <>Output is not wired: the first result makes a new {what.includes('Variable') ? 'Variable' : 'Media'} node beside this one.</>}</div>; };

// The Fish Audio API key: saved once for the whole studio (never inside a project, never shown again), or FISH_API_KEY in the environment
export function FishKeyBox() {
  const [st, setSt] = useState(null); const [key, setKey] = useState(''); const [msg, setMsg] = useState(null); const [busy, setBusy] = useState(false);
  const load = () => api.fishConfig().then(setSt).catch((e) => setMsg({ bad: true, text: e.message }));
  useEffect(() => { load(); }, []);
  const check = async () => { try { const r = await api.fishTest(); return r.ok ? { text: `The key works. API credit: $${r.credit || '0'}${r.hasFreeCredit ? ' (includes free credit)' : ''}.` } : { bad: true, text: r.error }; } catch (e) { return { bad: true, text: e.message }; } };
  const save = async (value) => { // saving a key checks it at once, so a wrong or limited key shows up here and not in the middle of a run
    setBusy(true); setMsg(null);
    try { setSt(await api.fishSaveKey(value)); setKey(''); } catch (e) { setMsg({ bad: true, text: e.message }); setBusy(false); return; }
    if (!value) { setMsg({ text: 'Key removed.' }); setBusy(false); return; }
    setMsg({ text: 'Key saved. Checking it with Fish Audio…' }); const r = await check(); setMsg(r.bad ? { bad: true, text: `Key saved, but the check failed: ${r.text}` } : { text: `Key saved. ${r.text}` }); setBusy(false);
  };
  const test = async () => { setBusy(true); setMsg(null); setMsg(await check()); setBusy(false); };
  const typed = !!key.trim();
  return (<div className="grp">
    <div className="grp-t">Fish Audio API key</div>
    <div className="muted small">{st?.set ? <>A key is set ({st.source === 'env' ? 'from FISH_API_KEY' : 'saved here'}, ends in <b>{st.hint}</b>). It is shared by all the Fish Audio nodes and never stored in a project.</> : <>No key yet. Create one at <b>fish.audio/app/api-keys</b> and paste it below: it is saved once for the whole studio. (Or set <b>FISH_API_KEY</b>.)</>}</div>
    <div className="row"><input type="password" autoComplete="off" value={key} placeholder={st?.set ? 'Paste a new key to replace it…' : 'Paste your API key…'} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && typed && !busy) save(key); }} />
      <button className="primary" disabled={busy || !typed} onClick={() => save(key)}>Save</button></div>
    {typed && <div className="whx-warn">This key is <b>not saved yet</b>: press <b>Save</b> (or Enter). The nodes and the test below use the saved key{st?.set ? <>, which still ends in <b>{st.hint}</b></> : null}.</div>}
    <div className="row"><button className="mini" disabled={busy || !st?.set || typed} onClick={test}><Icon name="check" /> Test the saved key and show credit</button>
      {st?.source === 'saved' && <button className="mini danger" disabled={busy} onClick={() => save('')}><Icon name="trash" /> Remove saved key</button>}</div>
    {msg && <div className={msg.bad ? 'whx-bad' : 'whx-info'}>{msg.text}</div>}
  </div>);
}

// ---- Fish Voice Profile ----------------------------------------------------------------------------------------------------------------
export function FishProfileSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {}; const inputs = (d.inputs || []).filter((i) => i?.id); const [err, setErr] = useState('');
  const src = inputs.map((i) => { const e = project.edges.find((x) => x.target === node.id && x.targetHandle === `in:${i.id}` && x.sourceHandle === 'give'); return e && project.nodes.find((n) => n.id === e.source); });
  const ready = src.filter((n) => n?.data?.file); const nameWire = wiredTo(project, node, 'voiceName');
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'fishprofile'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const go = async (force) => { setErr(''); try { await startRun(node.id, { kind: 'fishprofile', node: node.id, ...(force ? { force: true } : {}) }); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="muted small">Turns audio samples into a <b>voice on your Fish Audio account</b> and outputs its <b>voice ID</b> (a text Variable). Wire that Variable to a <b>Fish Voice Clone</b>'s Voice ID input. Creating the voice is done through the API; the docs list no charge for it (you pay only for speech generation).</div>
    <div className="grp">
      <div className="grp-t"><span>1</span> Samples</div>
      <div className="muted small">Wire a <b>Media</b> node's give port to each sample dot on the left. Use clean speech of ONE voice, <b>10 seconds or more</b> per clip, no music; up to 20 clips. A Media node with IN/OUT markers gives just that part; video files are turned into audio.</div>
      {inputs.map((i, k) => { const n = src[k]; return (<div className="whx-fld" key={i.id}><div className="whx-fld-h">
        <span className="grow">sample {k + 1}: {n ? <b>{n.data?.label || n.data?.file || nodeTitle(n)}{!n.data?.file && <span className="muted small"> · no file yet</span>}{Number.isFinite(n.data?.in) && Number.isFinite(n.data?.out) && <span className="muted small"> · {n.data.in}s–{n.data.out}s</span>}</b> : <span className="muted">nothing wired</span>}</span>
        <button className="ghost mini" title="Remove this sample input" disabled={inputs.length <= 1} onClick={() => update({ inputs: inputs.filter((x) => x.id !== i.id) })}><Icon name="trash" /></button></div></div>); })}
      <button className="add" disabled={inputs.length >= 20} onClick={() => update({ inputs: [...inputs, { id: rid() }] })}><Icon name="plus" /> Add sample input</button>
    </div>
    <div className="grp">
      <div className="grp-t"><span>2</span> Voice</div>
      <div className="field"><label>Voice name</label>
        <input value={d.voiceName || ''} maxLength={100} readOnly={!!nameWire} placeholder={nameWire ? 'Set by its Voice name input…' : `e.g. Narrator (empty = “${d.title || 'Fish Voice Profile'}”)`} onChange={(e) => update({ voiceName: e.target.value })} title="How the voice is called on your Fish Audio account" /></div>
      <label className="check" title="Fish Audio cleans up the samples before training (on by default)"><input type="checkbox" checked={d.enhance !== false} onChange={(e) => update({ enhance: e.target.checked })} /> Enhance the audio quality of the samples</label>
      <div className="row">
        <button className="primary grow" disabled={live || !ready.length} onClick={() => go(false)}>{live ? 'Creating the voice…' : <><Icon name="mic" /> {d.voiceId ? 'Get the voice ID' : 'Create the voice'}</>}</button>
        {d.voiceId && <button className="mini" disabled={live || !ready.length} title="Make another voice on your account even though these samples already made one" onClick={() => go(true)}>Create a new voice</button>}</div>
      {d.voiceId && <div className="field"><label>Voice ID <em className="count">{d.voiceTitle || ''}</em></label><input readOnly value={d.voiceId} onFocus={(e) => e.target.select()} /></div>}
      <div className="muted small">Running it again with the same samples and name gives the same voice (nothing new is created); change a sample or the name and it makes a new one. Old voices stay on your account: delete them on fish.audio.</div>
    </div>
    <Outputs project={project} node={node} what="The voice ID (a Variable)" />
    <Triggers project={project} node={node} />
    {err && <div className="err">{err}</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Voice · {last.status}</a></div>}
  </>);
}

// ---- Fish Voice Clone: the public voice library -------------------------------------------------------------------------------------------
// "Browse the public voice library" switch: every voice other people shared on Fish Audio (GET /model without self=true), filtered by language, a
// search word (Fish matches the title, description and tags, so "emirati" finds the voices tagged that way) and sorted. Each row can play its sample.
const LIB_LANGS = [['', 'Any language'], ['ar', 'Arabic'], ['en', 'English'], ['fr', 'French'], ['es', 'Spanish'], ['de', 'German'], ['pt', 'Portuguese'], ['it', 'Italian'], ['tr', 'Turkish'], ['ru', 'Russian'], ['hi', 'Hindi'], ['ur', 'Urdu'], ['id', 'Indonesian'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean']];
const LIB_SORTS = [['task_count', 'Most used'], ['score', 'Best match'], ['created_at', 'Newest']];
const LIB_QUICK = { ar: ['Emirati', 'إماراتي', 'Khaleeji', 'خليجي', 'Saudi', 'Egyptian', 'Levantine', 'narration'] };
const LIB_QUICK_ANY = ['narration', 'professional', 'female', 'male', 'calm'];
const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n));
function VoiceLibrary({ d, update, voice }) {
  const lang = d.voiceLang ?? ''; const sort = LIB_SORTS.some(([k]) => k === d.voiceSort) ? d.voiceSort : 'task_count'; const [q, setQ] = useState(d.voiceQuery || '');
  const [res, setRes] = useState({ voices: [], total: 0, page: 0, loading: true }); const seq = useRef(0); const player = useRef(null); const [playing, setPlaying] = useState('');
  const load = async (over = {}, page = 1) => {
    const n = ++seq.current; const o = { language: lang, title: q.trim(), sort, ...over };
    setRes((r) => ({ ...(page === 1 ? { voices: [], total: 0, page: 0 } : r), loading: true, error: '' }));
    try {
      const r = await api.fishVoiceLibrary({ ...o, page, size: 20 }); if (n !== seq.current) return;
      if (r.ok === false) return setRes((x) => ({ ...x, loading: false, error: r.error || 'The voice library could not be read.' }));
      setRes((x) => ({ voices: page === 1 ? r.voices : [...x.voices, ...r.voices.filter((v) => !x.voices.some((y) => y.id === v.id))], total: r.total, page: r.page, loading: false, error: '' }));
    } catch (e) { if (n === seq.current) setRes((x) => ({ ...x, loading: false, error: e.message })); }
  };
  useEffect(() => { load(); return () => { seq.current++; player.current?.pause(); }; }, [lang, sort]); // eslint-disable-line react-hooks/exhaustive-deps -- a new language / order searches again; the words wait for Enter
  const search = (text = q) => { const t = text.trim(); setQ(text); update({ voiceQuery: t }); load({ title: t }); };
  const play = (v) => {
    if (playing === v.id) { player.current?.pause(); setPlaying(''); return; }
    player.current?.pause(); const a = new Audio(v.sample); player.current = a; setPlaying(v.id);
    a.onended = () => setPlaying((p) => (p === v.id ? '' : p)); a.onerror = () => setPlaying((p) => (p === v.id ? '' : p)); a.play().catch(() => setPlaying(''));
  };
  const quick = LIB_QUICK[lang] || LIB_QUICK_ANY;
  return (<div className="vlib">
    <div className="row">
      <select value={lang} onChange={(e) => update({ voiceLang: e.target.value })} title="Language of the voice" aria-label="Language">{LIB_LANGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <select value={sort} onChange={(e) => update({ voiceSort: e.target.value })} title="Order of the results" aria-label="Order">{LIB_SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
    <div className="row vlib-q"><input dir="auto" value={q} placeholder="Search: emirati, female, narration…" aria-label="Search voices" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} />
      <button className="mini" onClick={() => search()} disabled={res.loading}><Icon name="search" /> Search</button></div>
    <div className="vlib-quick">{quick.map((w) => <button key={w} type="button" className={`vlib-chip ${q.trim().toLowerCase() === w.toLowerCase() ? 'on' : ''}`} dir="auto" onClick={() => search(q.trim().toLowerCase() === w.toLowerCase() ? '' : w)}>{w}</button>)}</div>
    {res.error && <div className="whx-bad">{res.error}</div>}
    <div className="vlib-list" role="list">
      {res.voices.map((v) => (<div key={v.id} role="listitem" className={`vlib-row ${v.id === voice ? 'on' : ''}`}>
        <button type="button" className={`vlib-play ${playing === v.id ? 'on' : ''}`} disabled={!v.sample} aria-label={playing === v.id ? 'Stop the sample' : 'Play a sample'} title={v.sample ? (playing === v.id ? 'Stop' : 'Hear a sample of this voice') : 'This voice has no sample'} onClick={() => play(v)}><Icon name={playing === v.id ? 'stop' : 'play'} size={12} /></button>
        <div className="vlib-main"><b dir="auto" title={v.title}>{v.title || '(no name)'}</b>
          <span className="vlib-meta">{v.tags.slice(0, 5).map((t) => <i key={t} dir="auto">{t}</i>)}</span>
          <span className="vlib-sub">{v.languages.join(', ')}{v.languages.length ? ' · ' : ''}{compact(v.uses)} uses{v.author ? <> · by <span dir="auto">{v.author}</span></> : null}</span></div>
        <button type="button" className={`mini ${v.id === voice ? 'primary' : ''}`} onClick={() => update({ voice: v.id, voiceLabel: v.title, voiceLabelId: v.id })}>{v.id === voice ? <><Icon name="check" /> Using</> : 'Use'}</button>
      </div>))}
      {res.loading && <div className="muted small vlib-msg">Searching the library…</div>}
      {!res.loading && !res.error && !res.voices.length && <div className="muted small vlib-msg">No voice matches. Try fewer words, another language, or “Any language”.</div>}
    </div>
    {!res.error && res.voices.length > 0 && <div className="row vlib-foot"><span className="muted small">{res.voices.length} of {res.total.toLocaleString()} voices</span><span className="grow" />
      {res.voices.length < res.total && <button className="mini" disabled={res.loading} onClick={() => load({}, res.page + 1)}>Show more</button>}</div>}
    <span className="fhelp">Voices shared by other Fish Audio users: they speak the script like your own voices do (same price). The accent is whatever the owner recorded, so listen to the sample first.</span>
  </div>);
}

// ---- Fish Voice Clone ------------------------------------------------------------------------------------------------------------------
const MODEL_NOTE = { 's3-pro': 's3-pro · $15 per million UTF-8 bytes of text (needs API credit)', 's3-pro-free': 's3-pro-free · same model, $0, fair-use limits' };
export function FishCloneSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {}; const [err, setErr] = useState(''); const [mine, setMine] = useState(null); const [confirmDel, setConfirmDel] = useState(false); const [delMsg, setDelMsg] = useState(null);
  const script = d.script || ''; const words = script.trim() ? script.trim().split(/\s+/).length : 0; const bytes = new TextEncoder().encode(script.trim()).length;
  const scriptWire = wiredTo(project, node, 'script'); const voiceWire = wiredTo(project, node, 'voice'); const model = MODEL_NOTE[d.model] ? d.model : 's3-pro';
  const loadMine = () => { setMine({ loading: true }); api.fishVoices().then(setMine).catch((e) => setMine({ ok: false, error: e.message, voices: [] })); };
  useEffect(() => { if (!voiceWire) loadMine(); }, [node.id]); // eslint-disable-line react-hooks/exhaustive-deps -- the list of your voices is there as soon as the panel opens
  const delVoice = async () => { setDelMsg(null); try { await api.fishDeleteVoice(voice); setDelMsg({ text: 'Voice deleted from your Fish Audio account.' }); update({ voice: '' }); loadMine(); } catch (e) { setDelMsg({ bad: true, text: e.message }); } finally { setConfirmDel(false); } };
  const runs_ = (runs || []).filter((r) => r.node === node.id && r.kind === 'fishclone'); const live = runs_.some((r) => r.status === 'running'); const last = runs_[0];
  const voice = (d.voice || '').trim(); const voiceLabelShown = !voiceWire && d.voiceLabel && d.voiceLabelId === voice; // the name of a voice picked from the library (not shown once the ID is edited)
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'fishclone', node: node.id, text: script.trim(), voice, model, format: d.format || 'mp3', fileName: (d.mediaName || '').trim(), srt: d.srt === true, temperature: d.temperature, topP: d.topP }); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="muted small">Speaks a script in a voice that already exists on your Fish Audio account: the one a <b>Fish Voice Profile</b> made, or any voice ID. The audio is saved in Files → Media and delivered as a <b>Media</b> node. Wire the script to <b>Script</b> and the voice ID to <b>Voice ID</b> on the left.</div>
    <FishKeyBox />
    <div className="grp">
      <div className="grp-t"><span>1</span> Script</div>
      <div className="muted small">{scriptWire ? <>From its <b>Script</b> input: {nodeTitle(scriptWire)}.</> : <>Wire a Variable holding the script (a Script Writer's, or a <b>Fish Scripting Agent</b>'s tagged script) to <b>Script</b>, or type it here.</>}</div>
      <div className="field"><label><span>Script</span>{words ? <em className="count">{words} words · {bytes} bytes{model === 's3-pro' ? ` ≈ $${(bytes / 1e6 * 15).toFixed(4)}` : ' · free'}</em> : null}</label>
        <textarea rows={8} value={script} readOnly={!!scriptWire} placeholder={scriptWire ? 'Waiting for the script…' : 'Type or paste the narration to speak…'} onChange={(e) => update({ script: e.target.value })} /></div>
    </div>
    <div className="grp">
      <div className="grp-t"><span>2</span> Voice &amp; output</div>
      <div className="field"><label>Voice ID</label>
        <input value={voice} readOnly={!!voiceWire} placeholder={voiceWire ? 'Waiting for the voice ID…' : 'Paste a voice ID, or pick one of your voices below'} onChange={(e) => update({ voice: e.target.value })} />
        <span className="fhelp">{voiceWire ? <>From its <b>Voice ID</b> input: {nodeTitle(voiceWire)}.</> : <>Wire the Variable of a Fish Voice Profile to <b>Voice ID</b>, or choose below.</>}</span>
        {voiceLabelShown && <span className="fhelp">Selected: <b dir="auto">{d.voiceLabel}</b></span>}
        {!voiceWire && <label className="check" title="Off: only the voices on your own Fish Audio account. On: search every public voice other people shared (thousands, in many languages and accents)."><input type="checkbox" checked={!!d.voiceLibrary} onChange={(e) => update({ voiceLibrary: e.target.checked })} /> Browse the public voice library</label>}
        {!voiceWire && d.voiceLibrary && <VoiceLibrary d={d} update={update} voice={voice} />}
        {!voiceWire && !d.voiceLibrary && <div className="row">
          <select value={(mine?.voices || []).some((v) => v.id === voice) ? voice : ''} disabled={!mine?.voices?.length} onChange={(e) => e.target.value && update({ voice: e.target.value })}>
            <option value="">{mine?.loading ? 'Loading…' : mine?.voices?.length ? 'My Fish Audio voices…' : mine ? 'No voices found' : 'Load your voices →'}</option>
            {(mine?.voices || []).map((v) => <option key={v.id} value={v.id}>{v.title}{v.state !== 'trained' ? ` (${v.state})` : ''}</option>)}</select>
          <button className="mini" onClick={loadMine} disabled={mine?.loading}><Icon name="refresh" /> {mine ? 'Reload' : 'Load my voices'}</button></div>}
        {!voiceWire && !d.voiceLibrary && (confirmDel
          ? <div className="row"><span className="whx-bad" style={{ flex: 1 }}>Delete “{mine?.voices?.find((v) => v.id === voice)?.title || voice}” from Fish Audio for good? This cannot be undone.</span>
              <button className="mini" onClick={delVoice}>Yes, delete</button><button className="mini" onClick={() => setConfirmDel(false)}>Cancel</button></div>
          : <div className="row"><button className="mini" disabled={!/^[0-9a-f]{32}$/i.test(voice)} title={/^[0-9a-f]{32}$/i.test(voice) ? 'Delete this voice from your Fish Audio account' : 'Pick one of your voices (or paste its ID) first'} onClick={() => { setDelMsg(null); setConfirmDel(true); }}><Icon name="trash" /> Delete selected voice</button>
              <span className="fhelp">{/^[0-9a-f]{32}$/i.test(voice) ? 'Removes the voice shown above from your Fish Audio account.' : 'Pick a voice above to enable.'}</span></div>)}
        {delMsg && <div className={delMsg.bad ? 'whx-bad' : 'fhelp'}>{delMsg.text}</div>}
        {mine && mine.ok === false && <div className="whx-bad">{mine.error}</div>}</div>
      <div className="row">
        <select value={model} onChange={(e) => update({ model: e.target.value })} title="Fish Audio text-to-speech model">{Object.entries(MODEL_NOTE).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        <select value={d.format || 'mp3'} onChange={(e) => update({ format: e.target.value })} title="Audio file format"><option value="mp3">mp3</option><option value="wav">wav</option></select></div>
      <div className="row" style={{ gap: 10 }}>
        {[['temperature', 'Temperature', 'How expressive the speech is: higher = more varied, lower = more consistent'], ['topP', 'Top P', 'Diversity of the speech (nucleus sampling). Change this or Temperature, rarely both']].map(([k, label, tip]) => { const w = wiredTo(project, node, k); return (
          <label key={k} style={{ flex: 1, margin: 0 }} title={`${tip}. 0 to 1, decimals allowed; empty = Fish Audio's default (0.7)`}>{label}
            <NumberField min={0} max={1} step="0.05" empty="" placeholder="0.7 (default)" disabled={!!w} value={d[k] ?? ''} onCommit={(v) => update({ [k]: v })} />
            {w && <span className="fhelp">From {nodeTitle(w)}.</span>}</label>); })}
      </div>
      <div className="field"><label>Name of the generated media</label>
        <input value={d.mediaName || ''} maxLength={120} placeholder="e.g. Lesson 1 narration (empty = automatic name)" onChange={(e) => update({ mediaName: e.target.value })} title="Saved in Files → Media with this name. If it already exists, a number is added instead of overwriting it." /></div>
      <label className="check" title="Fish Audio measures when each word is spoken in the audio it generates. Same voice and price; the SRT is saved in Files → Transcripts and delivered through the transcript dot."><input type="checkbox" checked={d.srt === true} onChange={(e) => update({ srt: e.target.checked })} /> Also output a word-level SRT</label>
      {d.srt === true && <span className="fhelp">One cue per word, timed on the generated audio. Wire the <b>transcript</b> dot (under the audio dot) to a <b>Transcript</b> node to receive it; with none wired, a new Transcript node is made. The words are Fish's own reading of the script: tags and punctuation are removed.</span>}
      <button className="accent2 wide" disabled={!script.trim() || !voice || live} onClick={go}>{live ? 'Speaking…' : <><Icon name="volume" /> Generate speech</>}</button>
    </div>
    <Outputs project={project} node={node} what="The audio (the audio dot)" />
    <Triggers project={project} node={node} />
    {err && <div className="err">{err}</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Speech · {last.status}</a>{last.audio && <span className="muted small ellipsis">{last.audio.split('/').pop()}</span>}</div>}
    {last?.audio && <audio className="audio-el" controls src={mediaUrl(last.projectId, last.audio)} />}
  </>);
}

// ---- Fish Scripting Agent --------------------------------------------------------------------------------------------------------------
export function FishScriptSection({ project, node, update, runs, startRun, openRun }) {
  const d = node.data || {}; const [info, setInfo] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { api.toolbox().then((l) => setInfo(l.find((t) => t.id === 'fishscript'))).catch(() => {}); }, []);
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'fishscript'); const live = mine.some((r) => r.status === 'running'); const last = mine[0];
  const models = info?.models || [{ id: 'haiku', label: 'Haiku (fast)' }]; const model = models.some((x) => x.id === d.model) ? d.model : info?.defaultModel || models[0].id;
  const scriptWire = wiredTo(project, node, 'script'); const instrWire = wiredTo(project, node, 'instructions');
  const pe = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:prompt' && x.sourceHandle === 'give'); const promptNode = pe && project.nodes.find((n) => n.id === pe.source);
  const script = d.script || ''; const result = d.result || ''; const tags = (result.match(/\[[^\]\n]{1,80}\]|<\/?(?:whisper|emphasis|soft|fast|slow|stress|forceful)>/gi) || []).length;
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'fishscript', node: node.id, model, effort: d.effort || undefined }); } catch (e) { setErr(e.message); } };
  return (<>
    <div className="muted small">Gives a finished script back <b>with Fish Audio tags added</b>, mostly <code>[break]</code> / <code>[long-break]</code> pauses and <code>&lt;slow&gt;</code> to slow the narration down. It <b>never changes the words</b>. The result goes into a Variable: wire it to a <b>Fish Voice Clone</b>'s Script input.</div>
    <div className="grp">
      <div className="grp-t"><span>1</span> Script</div>
      <div className="muted small">{scriptWire ? <>From its <b>Script</b> input: {nodeTitle(scriptWire)}.</> : <>Wire a Variable holding the script to <b>Script</b> on the left, or type it here.</>}</div>
      <div className="field"><textarea rows={7} value={script} readOnly={!!scriptWire} placeholder={scriptWire ? 'Waiting for the script…' : 'Type or paste the script…'} onChange={(e) => update({ script: e.target.value })} /></div>
    </div>
    <div className="grp">
      <div className="grp-t"><span>2</span> Extra instructions <em className="count">optional</em></div>
      <div className="muted small">Say it in plain words: “long pauses before every number”, “calm and slow, whisper the last line”, “only a few breaks”. {promptNode ? <>Also read from the <b>Prompt</b> node wired to its Prompt dot.</> : <>Or wire a Prompt / Context node's give port to its <b>Prompt</b> dot, or a Variable to <b>Instructions</b>.</>}</div>
      <div className="field"><textarea rows={4} value={d.instructions || ''} readOnly={!!instrWire} placeholder={instrWire ? 'Set by its Instructions input…' : 'e.g. slow and calm, a long pause after every question'} onChange={(e) => update({ instructions: e.target.value })} /></div>
      <div className="row">
        <select value={model} onChange={(e) => update({ model: e.target.value })} title="Claude model that adds the tags">{models.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        <EffortSelect value={d.effort} onChange={(v) => update({ effort: v })} />
        <button className="primary grow" disabled={live || !script.trim()} onClick={go}>{live ? 'Adding tags…' : <><Icon name="type" /> {result.trim() ? 'Add tags again' : 'Add tags'}</>}</button></div>
    </div>
    <div className="field"><label><span>Last tagged script</span>{result ? <em className="count">{tags} tag{tags === 1 ? '' : 's'}</em> : null}</label>
      <textarea rows={8} value={result} readOnly placeholder="Not tagged yet." /></div>
    <details className="ctx-nodes"><summary>Tags it uses (Fish Audio docs, S3 Pro)</summary>
      <div className="muted small"><b>[break]</b> short pause · <b>[long-break]</b> extended pause · <b>&lt;slow&gt;…&lt;/slow&gt;</b> slows only those words · also <b>&lt;whisper&gt; &lt;emphasis&gt; &lt;soft&gt; &lt;fast&gt; &lt;stress&gt; &lt;forceful&gt;</b> · emotion cues at the start of a sentence, e.g. <b>[calm]</b>, <b>[excited]</b>, <b>[whispering]</b>, <b>[soft tone]</b>.</div></details>
    <Outputs project={project} node={node} what="The tagged script (a Variable)" />
    <Triggers project={project} node={node} />
    {err && <div className="err">{err}</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last run failed.'}</div>}
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Tags · {last.status}</a></div>}
  </>);
}

// Fish Audio Health Check: the API credit left (and proof the key works), as a number Variable. The key can come from a text Variable wired to its key input.
export function FishHealthSection({ project, node, runs, startRun, openRun }) {
  const d = node.data || {}; const [err, setErr] = useState('');
  const e = project.edges.find((x) => x.target === node.id && x.targetHandle === 'in:key' && x.sourceHandle === 'value'); const keyVar = e && project.nodes.find((n) => n.id === e.source && n.type === 'variable');
  const mine = (runs || []).filter((r) => r.node === node.id && r.kind === 'fishhealth'); const live = mine.some((r) => r.status === 'running');
  // A passing check deletes its own run record (so a loop does not pile them up), a failed one stays: the newest record left can be an OLD failure from before the last pass. Only a failure newer than the last pass counts.
  const passedAt = Date.parse(d.checkedAt || '') || 0; const last = mine.find((r) => r.status !== 'failed' || (r.endedAt || r.startedAt || 0) > passedAt);
  const go = async () => { setErr(''); try { await startRun(node.id, { kind: 'fishhealth', node: node.id }); } catch (x) { setErr(x.message); } };
  const src = { input: 'the key from the wired Variable', saved: 'the saved key', env: 'the key from FISH_API_KEY' }[d.keySource];
  return (<>
    <div className="muted small">Asks Fish Audio for the <b>API credit left</b>, which also proves the key works. The balance goes into a <b>number Variable</b> on its output (the first run makes one). <b>On Finish</b> fires when the key works; <b>On Fail</b> when it is missing or rejected.</div>
    <div className={keyVar ? 'whx-info' : 'muted small'}>{keyVar ? <>Key: from the Variable <b>{nodeTitle(keyVar)}</b> (used for this check only, never saved).</> : <>Key: the saved key (below). Wire a text Variable holding a key to its <b>api key</b> dot to check another account.</>}</div>
    {keyVar && <div className="whx-warn">A key kept in a Variable is stored in the project file as plain text, and is included in the project's exports. Prefer the saved key unless you need to check another one.</div>}
    {!keyVar && <FishKeyBox />}
    <button className="primary" disabled={live} onClick={go}><Icon name="play" /> {live ? 'Checking…' : 'Check now'}</button>
    {err && <div className="err">{err}</div>}
    {d.balance != null && d.balance !== '' && <div className="whx-info">Last check: balance <b>${d.balance}</b>{d.hasFreeCredit ? ' (includes free credit)' : ''}{src ? <> · used {src}{d.keyHint ? <> (ends in <b>{d.keyHint}</b>)</> : null}</> : null}{d.checkedAt ? <> · {new Date(d.checkedAt).toLocaleString()}</> : null}</div>}
    {last?.status === 'failed' && <div className="whx-bad">{last.error || 'The last check failed.'}</div>}
    <Outputs project={project} node={node} what="The balance" />
    <Triggers project={project} node={node} />
    {last && <div className="chips"><a className="chip-run" onClick={() => openRun(last.id)}>Health check · {last.status}</a></div>}
  </>);
}
