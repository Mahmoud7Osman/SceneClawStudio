// "Generate Speech in VoiceBox": speaks a node's narration script by running `claude -p` with the Voicebox MCP server (voicebox.speak).
// Audio plays on the user's speakers and is saved in Voicebox's history.
// params: { node, file?: "outputs/<narrator output>.md", profile?, text? (custom narration; skips the Narrator), importAudio? (default true) }
// The generated audio is fetched from Voicebox (GET /audio/<id>) and saved to <project>/videos/narration-*.wav (Files → Media, where a
// video node can use it as its source and the transcription tools find it) or assets/ (Settings → Voice → import destination).
import fs from 'node:fs';
import path from 'node:path';
import { projectDir, cleanMediaName } from '../storage.js';
import { VOICEBOX, withVoicebox, unloadModels, generateWithInstruct, restProfiles, profileEngine } from '../voicebox.js';
import { getProject } from '../storage.js';
import { runClaude, pickEffort } from '../claude.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// GET /generate/<id>/status is a Server-Sent-Events stream ("data: {json}"), not plain JSON. Read it until a final status shows up
// (or 8 s pass) and return the latest status object.
const FINAL = ['completed', 'complete', 'done', 'ready', 'failed', 'error', 'cancelled'];
async function voiceboxStatus(id, signal) {
  let last = {};
  try {
    const r = await fetch(`${VOICEBOX.base}/generate/${id}/status`, { headers: VOICEBOX.headers, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return last;
    if (/json/.test(r.headers.get('content-type') || '')) return await r.json();
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      if (signal?.aborted) { reader.cancel().catch(() => {}); break; }
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      for (const m of buf.matchAll(/^data:\s*(\{.*\})\s*$/gm)) { try { last = JSON.parse(m[1]); } catch { /* partial line */ } }
      if (FINAL.includes(String(last.status || '').toLowerCase())) { reader.cancel().catch(() => {}); break; }
    }
  } catch { /* timeout or network: report the last status we saw */ }
  return last;
}
// Wait for Voicebox to finish the generation, then download the audio into the project's assets.
async function importAudio({ cwd, id, node, emit, signal, dir = 'videos', name }) {
  let finished = false; let s = '';
  for (let i = 0; i < 180; i++) {
    if (signal?.aborted) throw new Error('cancelled');
    const st = await voiceboxStatus(id, signal);
    s = String(st.status || '').toLowerCase();
    if (['failed', 'error', 'cancelled'].includes(s)) throw new Error(`Voicebox generation ${s}${st.error ? `: ${st.error}` : ''}`);
    if (['completed', 'complete', 'done', 'ready'].includes(s)) { finished = true; break; }
    if (i % 5 === 0) emit({ type: 'log', text: `waiting for Voicebox… ${s || 'pending'}` });
    await sleep(1000);
  }
  // never download a half-made (or missing) file as if it were the narration
  if (!finished) throw new Error(`Voicebox did not finish the audio in time (last status: ${s || 'unknown'}). It may still appear in Voicebox's history.`);
  const r = await fetch(`${VOICEBOX.base}/audio/${id}`, { headers: VOICEBOX.headers });
  if (!r.ok) throw new Error(`Could not download the audio (HTTP ${r.status})`);
  const ct = r.headers.get('content-type') || '';
  const ext = /mpeg|mp3/.test(ct) ? 'mp3' : /ogg/.test(ct) ? 'ogg' : /flac/.test(ct) ? 'flac' : 'wav';
  fs.mkdirSync(path.join(cwd, dir), { recursive: true });
  let rel = `${dir}/narration-${node}-${Date.now().toString(36)}.${ext}`; // default name
  if (name && String(name).trim()) { // the user's own name for the media; never overwrite an existing file
    const wanted = cleanMediaName(name, `x.${ext}`); const stem = wanted.slice(0, -(ext.length + 1));
    let n = 1; rel = `${dir}/${wanted}`;
    while (fs.existsSync(path.join(cwd, rel))) rel = `${dir}/${stem}-${++n}.${ext}`;
    if (n > 1) emit({ type: 'log', text: `“${wanted}” already exists, saved as ${path.basename(rel)}` });
  }
  fs.writeFileSync(path.join(cwd, rel), Buffer.from(await r.arrayBuffer()));
  return rel;
}

const latestNarration = (cwd, node) => {
  const dir = path.join(cwd, 'outputs');
  const f = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => (x.startsWith(`${node}-voicebox-script-`) || x.startsWith(`${node}-narrator-`)) && x.endsWith('.md')).sort().pop() : null;
  return f ? `outputs/${f}` : null;
};
const spoken = (t) => t.replace(/```[\s\S]*?```/g, '').replace(/^#+\s.*$/gm, '').replace(/[*_`>]/g, '').replace(/\s+\n/g, '\n').trim();

export default async function speechExecutor({ projectId, meta, params, emit, signal }) {
  // params.node comes from the request body and is used in file names (outputs/<node>-…, videos/narration-<node>-…):
  // strip anything but id characters so it can never contain a path separator.
  params = { ...params, node: params.node == null ? params.node : String(params.node).replace(/[^\w.-]/g, '_') };
  const cwd = projectDir(projectId);
  let rel = params.file && /^outputs\/[\w.-]+\.md$/.test(params.file) ? params.file : latestNarration(cwd, params.node);
  let text = String(params.text || '').trim();
  if (!text) {
    if (!rel || !fs.existsSync(path.join(cwd, rel))) throw new Error('No narration yet — write a script on this node first (ToolBox → VoiceBox).');
    text = spoken(fs.readFileSync(path.join(cwd, rel), 'utf8'));
  }
  if (!text) throw new Error('The narration script is empty.');
  meta.label = 'speech · Voicebox';
  emit({ type: 'phase', phase: 'speaking' });
  emit({ type: 'log', text: `Voicebox speak${params.profile ? ` (profile: ${params.profile})` : ''}: ${text.slice(0, 160)}${text.length > 160 ? '…' : ''}` });
  // Two ways to speak (Settings → Voice, per project; default "direct"):
  //  direct: the backend calls the Voicebox MCP server itself — deterministic, instant, no model involved.
  //  claude: `claude -p` with the user-level "voicebox" MCP server (claude mcp add --transport http voicebox http://127.0.0.1:17493/mcp
  //          --header "X-Voicebox-Client-Id: claude-code") speaks it; the tool calls show up in the terminal.
  const mode = ['direct', 'claude'].includes(params.mode) ? params.mode : (getProject(projectId).settings?.voice?.mode === 'claude' ? 'claude' : 'direct');
  emit({ type: 'log', text: `speech mode: ${mode}` });
  let res = {};
  // Tone / emotion applies only to Qwen CustomVoice profiles; the MCP speak tool can't carry it, so those calls go through REST /generate.
  const tone = String(params.instruct || '').trim();
  const custom = tone && params.profile && profileEngine((await restProfiles().catch(() => [])).find((x) => x.name === params.profile)) === 'qwen_custom_voice';
  if (custom) {
    emit({ type: 'log', text: `Qwen CustomVoice tone: ${tone}` });
    res = await generateWithInstruct({ profile: params.profile, text, instruct: tone });
    emit({ type: 'log', text: `Voicebox: ${JSON.stringify(res).slice(0, 300)}` });
  } else if (mode === 'direct') {
    res = await withVoicebox((call) => call('voicebox.speak', { text, ...(params.profile ? { profile: params.profile } : {}) }));
    emit({ type: 'log', text: `Voicebox: ${JSON.stringify(res).slice(0, 300)}` });
  } else {
    meta.model = 'haiku';
    const calls = new Map(); let used = false;
    const system = 'You operate the Voicebox text-to-speech MCP server. Call the speak tool exactly once with the exact text you are given, unchanged (do not rewrite, shorten or add to it), then reply with one short sentence. Do not call any other tool unless a profile name must be checked.';
    const prompt = `Speak this text with Voicebox${params.profile ? ` using the voice profile "${params.profile}"` : ' using the default voice'}.\n\nTEXT:\n<<<\n${text}\n>>>`;
    emit({ type: 'prompt', text: `----- system prompt -----\n${system}\n\n----- prompt -----\n${prompt}` });
    const final = await runClaude({
      cwd, prompt, system, model: meta.model, effort: pickEffort(params.effort), allowedTools: ['mcp__voicebox'], signal, maxTurns: 4,
      mcpServers: { voicebox: { type: 'http', url: VOICEBOX.url, headers: VOICEBOX.headers } }, // user-level MCP config is ignored (strict), so pass it here
      onEvent: (e) => {
        emit(e);
        if (e.type === 'tool') calls.set(e.id, e.name);
        if (e.type === 'tool_result' && /speak/i.test(calls.get(e.id) || '')) {
          used = true; if (!e.ok) return;
          try { res = JSON.parse(e.full); } catch { const m = e.full.match(/"(?:generation_id|id)"\s*:\s*"([^"]+)"/); if (m) res = { generation_id: m[1] }; }
        }
      },
    });
    if (!used) throw new Error(`Claude did not call the Voicebox speak tool. Is the MCP server registered (run \`claude mcp list\`)? Claude said: ${String(final).slice(0, 200)}`);
  }
  let audio;
  const gid = res.generation_id || res.id || res.generation?.id;
  if (params.importAudio !== false) {
    if (!gid) emit({ type: 'log', text: 'Voicebox returned no generation id — audio was not imported (it is still in Voicebox → History).' });
    else {
      emit({ type: 'phase', phase: 'importing audio' });
      const dir = ['videos', 'assets'].includes(params.importTo) ? params.importTo : (getProject(projectId).settings?.voice?.importTo === 'assets' ? 'assets' : 'videos');
      try { audio = await importAudio({ cwd, id: gid, node: params.node, emit, signal, dir, name: params.fileName }); emit({ type: 'file', path: audio, action: 'Audio' }); emit({ type: 'log', text: `imported ${audio}` }); }
      catch (e) { emit({ type: 'log', text: `audio import failed: ${e.message}` }); }
      // Only after a verified local copy: remove the generation (audio file + history row) from Voicebox's storage (REST DELETE /history/<id>; the MCP has no delete tool).
      if (audio && params.deleteAfter) {
        try {
          const d = await fetch(`${VOICEBOX.base}/history/${encodeURIComponent(gid)}`, { method: 'DELETE', headers: VOICEBOX.headers, signal: AbortSignal.timeout(10000) });
          emit({ type: 'log', text: d.ok ? 'deleted the generation from Voicebox storage' : `could not delete it from Voicebox (HTTP ${d.status})` });
        } catch (e) { emit({ type: 'log', text: `could not delete it from Voicebox: ${e.message}` }); }
      }
    }
  }
  if (params.unloadAfter) { // free the GPU for transcription / rendering; Voicebox reloads the model on its next use
    try { const u = await unloadModels(); emit({ type: 'log', text: u.length ? `unloaded from memory: ${u.join(', ')}` : 'No Voicebox model was loaded.' }); }
    catch (e) { emit({ type: 'log', text: `could not unload Voicebox models: ${e.message}` }); }
  }
  const out = `outputs/${params.node}-speech-${meta.id}.md`;
  fs.writeFileSync(path.join(cwd, out), `# Spoken in Voicebox\n\n${params.profile ? `Voice profile: **${params.profile}**\n\n` : ''}${text}\n\n\`\`\`json\n${JSON.stringify(res, null, 2)}\n\`\`\`\n`);
  emit({ type: 'file', path: out, action: 'Output' });
  emit({ type: 'text', text: audio ? `Spoken in Voicebox and imported as ${audio} (Files → ${audio.startsWith('videos/') ? 'Media' : 'Assets'}).` : 'Sent to Voicebox — the audio plays on your speakers and is saved in Voicebox → History.', final: true });
  return { output: out, audio, generation: gid };
}
