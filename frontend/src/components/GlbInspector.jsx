import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import Modal from './Modal.jsx';

// 3D inspector for a .glb: orbit / zoom / pan, bloom (so emissive materials look as they will in a scene), a node tree, every material's colours,
// emission, PBR values and textures, animation clips with a scrubber, mesh statistics and the raw file summary.
// props: { url, title, projectId, file, onClose, onSuggest?(text) }   onSuggest adds a "Suggest changes" box (GLB Maker only).
const BG = { dark: '#0b0d12', mid: '#2b2f3a', light: '#e8eaf0' };
const hex = (c) => `#${c.getHexString()}`;
const fmt = (n, d = 3) => (Number.isFinite(n) ? +n.toFixed(d) : n);
const SIDE = { 0: 'front', 1: 'back', 2: 'double' };

function describeMaterial(m) {
  const tex = ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap'].filter((k) => m[k]).map((k) => ({ slot: k, w: m[k].image?.width, h: m[k].image?.height }));
  return { name: m.name || '(unnamed)', type: m.type, base: m.color ? hex(m.color) : null, emissive: m.emissive ? hex(m.emissive) : null, emissiveIntensity: m.emissiveIntensity ?? 0,
    glows: !!m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b > 0.01 || !!m.emissiveMap), metalness: m.metalness, roughness: m.roughness, opacity: m.opacity,
    transparent: m.transparent, alphaTest: m.alphaTest, side: SIDE[m.side] || m.side, tex, vertexColors: !!m.vertexColors };
}
const treeOf = (o, depth = 0) => [{ o, depth }, ...o.children.flatMap((c) => treeOf(c, depth + 1))];

export default function GlbInspector({ url, title, projectId, file, onClose, onSuggest, initialTab = 'model' }) {
  const mount = useRef(null); const R = useRef({}); // three objects live here, outside React state
  const [v, setV] = useState({ bloom: true, strength: 0.35, threshold: 1.0, radius: 0.3, exposure: 1, env: true, lights: true, grid: true, axes: false, wire: false, bounds: false, bg: 'dark' });
  const [tab, setTab] = useState(initialTab); const [err, setErr] = useState(''); const [loading, setLoading] = useState(true);
  const [tree, setTree] = useState([]); const [mats, setMats] = useState([]); const [stats, setStats] = useState(null); const [clips, setClips] = useState([]);
  const [sel, setSel] = useState(null); const [playing, setPlaying] = useState(true); const [time, setTime] = useState(0); const [speed, setSpeed] = useState(1);
  const [summary, setSummary] = useState(null); const [fb, setFb] = useState('');
  const set = (p) => setV((o) => ({ ...o, ...p }));

  // ---- scene -------------------------------------------------------------------------------------------------
  useEffect(() => {
    const el = mount.current; const r = R.current; let raf = 0; let dead = false;
    const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.toneMapping = THREE.ACESFilmicToneMapping; el.appendChild(renderer.domElement); renderer.domElement.style.display = 'block';
    const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 2000); camera.position.set(2.5, 1.8, 3.5);
    const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.dampingFactor = 0.08;
    const pmrem = new THREE.PMREMGenerator(renderer); const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const hemi = new THREE.HemisphereLight(0xffffff, 0x223344, 0.8); const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(3, 5, 4); scene.add(hemi, sun);
    const grid = new THREE.GridHelper(20, 40, 0x445066, 0x252b38); const axes = new THREE.AxesHelper(1.2); scene.add(grid, axes);
    const composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.35, 0.3, 1.0); composer.addPass(bloom); composer.addPass(new OutputPass());
    const clock = new THREE.Clock();
    Object.assign(r, { renderer, scene, camera, controls, composer, bloom, hemi, sun, grid, axes, envTex, clock, mixer: null, model: null, box: null, selBox: null, playing: true, speed: 1, lastT: 0 });

    const resize = () => { const w = el.clientWidth || 600, h = el.clientHeight || 400; renderer.setSize(w, h); composer.setSize(w, h); bloom.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();
    const tick = () => {
      raf = requestAnimationFrame(tick); const dt = clock.getDelta();
      if (r.mixer && r.playing) r.mixer.update(dt * r.speed);
      if (r.mixer) { const t = r.mixer.time; if (Math.abs(t - r.lastT) > 0.05) { r.lastT = t; setTime(t); } }
      if (r.selBox) r.selBox.update(); if (r.box) r.box.update();
      controls.update(); composer.render();
    };
    tick();

    // click to select (ignore drags)
    const ray = new THREE.Raycaster(); let down = null;
    const pd = (e) => { down = [e.clientX, e.clientY]; };
    const pu = (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || !r.model) return;
      const b = renderer.domElement.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), camera);
      const hit = ray.intersectObject(r.model, true)[0]; setSel(hit ? hit.object.uuid : null);
    };
    renderer.domElement.addEventListener('pointerdown', pd); renderer.domElement.addEventListener('pointerup', pu);

    new GLTFLoader().load(url, (gltf) => {
      if (dead) return; const model = gltf.scene; scene.add(model); r.model = model;
      const meshes = []; const matSet = new Map(); let tris = 0, verts = 0;
      model.traverse((o) => { if (o.isMesh) { meshes.push(o); const g = o.geometry; verts += g.attributes.position.count; tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
        [].concat(o.material).forEach((m) => matSet.set(m.uuid, { m, users: [...(matSet.get(m.uuid)?.users || []), o.name || o.type] })); } });
      setTree(treeOf(model)); setMats([...matSet.values()].map(({ m, users }) => ({ uuid: m.uuid, users, ...describeMaterial(m) })));
      const b = new THREE.Box3().setFromObject(model); const size = b.getSize(new THREE.Vector3());
      setStats({ meshes: meshes.length, tris: Math.round(tris), verts, nodes: treeOf(model).length, size: size.toArray().map((n) => fmt(n, 2)), cameras: gltf.cameras.length, hasSkin: meshes.some((m) => m.isSkinnedMesh) });
      if (gltf.animations.length) { const mixer = new THREE.AnimationMixer(model); gltf.animations.forEach((c) => mixer.clipAction(c).play()); r.mixer = mixer; }
      setClips(gltf.animations.map((c) => ({ name: c.name, duration: c.duration, tracks: c.tracks.length, props: [...new Set(c.tracks.map((t) => t.name.split('.').pop()))] })));
      r.frame = () => { const bb = new THREE.Box3().setFromObject(model); const c = bb.getCenter(new THREE.Vector3()); const s = bb.getSize(new THREE.Vector3()).length() || 1;
        controls.target.copy(c); camera.position.copy(c).add(new THREE.Vector3(0.6, 0.45, 0.9).normalize().multiplyScalar(s * 1.25)); camera.near = s / 500; camera.far = s * 50; camera.updateProjectionMatrix(); controls.update(); };
      r.frame(); setLoading(false);
    }, undefined, (e) => { if (!dead) { setErr(e?.message || 'Could not load the file'); setLoading(false); } });

    return () => { dead = true; cancelAnimationFrame(raf); ro.disconnect(); renderer.domElement.removeEventListener('pointerdown', pd); renderer.domElement.removeEventListener('pointerup', pu);
      controls.dispose(); composer.dispose(); envTex.dispose(); pmrem.dispose();
      scene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach((m) => { Object.values(m).forEach((t) => t?.isTexture && t.dispose()); m.dispose(); }); } });
      renderer.dispose(); el.removeChild(renderer.domElement); R.current = {}; };
  }, [url]);

  // ---- view toggles ------------------------------------------------------------------------------------------
  useEffect(() => {
    const r = R.current; if (!r.scene) return;
    r.scene.background = new THREE.Color(BG[v.bg]); r.scene.environment = v.env ? r.envTex : null; r.scene.environmentIntensity = 0.6;
    r.hemi.visible = r.sun.visible = v.lights; r.grid.visible = v.grid; r.axes.visible = v.axes;
    r.renderer.toneMappingExposure = v.exposure; r.bloom.enabled = v.bloom; r.bloom.strength = v.strength; r.bloom.threshold = v.threshold; r.bloom.radius = v.radius;
    if (r.model) r.model.traverse((o) => { if (o.isMesh) [].concat(o.material).forEach((m) => { m.wireframe = v.wire; }); });
    if (r.box) { r.scene.remove(r.box); r.box = null; }
    if (v.bounds && r.model) { r.box = new THREE.BoxHelper(r.model, 0x44ddaa); r.scene.add(r.box); }
  }, [v, loading]);
  useEffect(() => { const r = R.current; r.playing = playing; r.speed = speed; }, [playing, speed]);

  // ---- selection -----------------------------------------------------------------------------------------------
  useEffect(() => {
    const r = R.current; if (!r.scene) return; if (r.selBox) { r.scene.remove(r.selBox); r.selBox = null; }
    const o = sel && r.model?.getObjectByProperty('uuid', sel); if (o) { r.selBox = new THREE.BoxHelper(o, 0xffcc33); r.scene.add(r.selBox); }
  }, [sel]);
  useEffect(() => { // summary from the server (extensions, glTF-level values)
    if (!projectId || !file) return; fetch(`/api/glb/inspect?project=${encodeURIComponent(projectId)}&file=${encodeURIComponent(file)}`).then((x) => x.json()).then(setSummary).catch(() => {});
  }, [projectId, file]);

  const selObj = sel && R.current.model?.getObjectByProperty('uuid', sel);
  const selMats = selObj?.isMesh ? [].concat(selObj.material).map((m) => m.uuid) : [];
  const dur = Math.max(0, ...clips.map((c) => c.duration));
  const scrub = (t) => { const r = R.current; if (!r.mixer) return; setPlaying(false); r.playing = false; r.mixer.setTime(t); r.lastT = t; setTime(t); };
  const Sw = ({ c, label }) => c ? <span className="glb-sw" title={`${label} ${c}`}><i style={{ background: c }} />{c}</span> : null;
  const Row = ({ k, children }) => <div className="glb-row"><span className="muted">{k}</span><span>{children}</span></div>;
  // called as functions, not used as components: a component defined in the render remounts every render (sliders stop after one step)
  const tog = (k, label) => <label key={k} className="glb-tog"><input type="checkbox" checked={v[k]} onChange={(e) => set({ [k]: e.target.checked })} />{label}</label>;
  const rng = (k, label, min, max, step) => <label key={k} className="glb-rng"><span>{label} <b>{fmt(v[k], 2)}</b></span><input type="range" min={min} max={max} step={step} value={v[k]} onChange={(e) => set({ [k]: +e.target.value })} /></label>;

  return (<Modal title={title || 'GLB inspector'} onClose={onClose} wide className="glb-modal">
    <div className="glb-wrap">
      <div className="glb-view">
        <div ref={mount} className="glb-canvas" />
        {loading && !err && <div className="glb-msg">Loading…</div>}{err && <div className="glb-msg err">{err}</div>}
        <div className="glb-hud muted small">drag: rotate · wheel: zoom · right-drag: pan · click a part to select it</div>
        {dur > 0 && <div className="glb-anim">
          <button onClick={() => { if (!playing && R.current.mixer && time >= dur) scrub(0); setPlaying(!playing); }}><Icon name={playing ? 'pause' : 'play'} /></button>
          <input type="range" min="0" max={dur} step="0.01" value={Math.min(time % (dur || 1), dur)} onChange={(e) => scrub(+e.target.value)} />
          <span className="small">{fmt(time % (dur || 1), 2)} / {fmt(dur, 2)} s</span>
          <select value={speed} onChange={(e) => setSpeed(+e.target.value)} style={{ width: 70 }}>{[0.25, 0.5, 1, 2].map((s) => <option key={s} value={s}>{s}×</option>)}</select>
        </div>}
      </div>
      <div className="glb-side">
        <div className="tabs">{[['model', 'Model'], ['materials', 'Materials'], ['anim', 'Animation'], ['view', 'View'], ['json', 'File']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
        <div className="glb-body">
          {tab === 'model' && (<>
            {stats && <div className="glb-card"><Row k="Meshes">{stats.meshes}</Row><Row k="Triangles">{stats.tris.toLocaleString()}</Row><Row k="Vertices">{stats.verts.toLocaleString()}</Row><Row k="Nodes">{stats.nodes}</Row>
              <Row k="Size (x, y, z)">{stats.size.join(' × ')}</Row><Row k="Skinned">{stats.hasSkin ? 'yes' : 'no'}</Row><Row k="Cameras in file">{stats.cameras}</Row></div>}
            <div className="glb-h">Scene tree <span className="muted small">(click to select)</span></div>
            <div className="glb-tree">{tree.map(({ o, depth }) => (<div key={o.uuid} className={`glb-node ${sel === o.uuid ? 'on' : ''}`} style={{ paddingLeft: 6 + depth * 12 }} onClick={() => setSel(o.uuid)}>
              <span className="muted">{o.isMesh || o.isSkinnedMesh || o.isBone ? <Icon name={o.isMesh ? 'mesh' : o.isSkinnedMesh ? 'skull' : 'bone'} /> : o.isGroup || o.children.length ? '▸' : '·'}</span> {o.name || o.type}</div>))}</div>
            {selObj && <div className="glb-card"><div className="glb-h">{selObj.name || selObj.type} <span className="muted small">{selObj.type}</span></div>
              <Row k="Position">{selObj.position.toArray().map((n) => fmt(n, 2)).join(', ')}</Row><Row k="Rotation °">{[selObj.rotation.x, selObj.rotation.y, selObj.rotation.z].map((n) => fmt((n * 180) / Math.PI, 1)).join(', ')}</Row>
              <Row k="Scale">{selObj.scale.toArray().map((n) => fmt(n, 2)).join(', ')}</Row>
              {selObj.isMesh && <><Row k="Triangles">{Math.round((selObj.geometry.index ? selObj.geometry.index.count : selObj.geometry.attributes.position.count) / 3)}</Row><Row k="Attributes">{Object.keys(selObj.geometry.attributes).join(', ')}</Row></>}
              {selObj.isMesh && [].concat(selObj.material).map((m) => <div key={m.uuid} className="small">material: <a onClick={() => setTab('materials')}>{m.name || '(unnamed)'}</a></div>)}
              {Object.keys(selObj.userData || {}).length > 0 && <pre className="glb-pre">{JSON.stringify(selObj.userData, null, 1)}</pre>}</div>}
          </>)}
          {tab === 'materials' && (mats.length ? mats.map((m) => (<div key={m.uuid} className={`glb-card ${selMats.includes(m.uuid) ? 'hl' : ''}`}>
            <div className="glb-h">{m.name} <span className="muted small">{m.type} · used by {m.users.length}</span></div>
            <Row k="Base colour"><Sw c={m.base} label="base" /></Row>
            <Row k="Emission">{m.glows ? <><Sw c={m.emissive} label="emissive" /> <b>× {fmt(m.emissiveIntensity, 2)}</b></> : <span className="muted">none</span>}</Row>
            <Row k="Metalness">{fmt(m.metalness, 2)}</Row><Row k="Roughness">{fmt(m.roughness, 2)}</Row>
            <Row k="Opacity">{fmt(m.opacity, 2)}{m.transparent ? ' (blended)' : ''}{m.alphaTest ? ` · cutoff ${m.alphaTest}` : ''}</Row><Row k="Sides">{m.side}</Row>
            <Row k="Textures">{m.tex.length ? m.tex.map((t) => `${t.slot} ${t.w}×${t.h}`).join(', ') : <span className="muted">none</span>}</Row>
            <div className="muted small">on: {m.users.slice(0, 8).join(', ')}{m.users.length > 8 ? '…' : ''}</div></div>)) : <span className="muted">No materials.</span>)}
          {tab === 'anim' && (clips.length ? clips.map((c) => (<div key={c.name} className="glb-card"><div className="glb-h">{c.name}</div><Row k="Length">{fmt(c.duration, 2)} s</Row><Row k="Tracks">{c.tracks}</Row><Row k="Animates">{c.props.join(', ')}</Row></div>))
            : <span className="muted">This file has no animation clips.</span>)}
          {tab === 'view' && (<div className="glb-card">
            {tog('bloom', 'Bloom (shows how emission glows)')}{v.bloom && <>{rng('strength', 'Bloom strength', 0, 3, 0.05)}{rng('threshold', 'Bloom threshold', 0, 1.5, 0.05)}{rng('radius', 'Bloom radius', 0, 1, 0.05)}</>}
            {rng('exposure', 'Exposure', 0.2, 3, 0.05)}
            {tog('env', 'Image-based lighting')}{tog('lights', 'Scene lights')}{tog('grid', 'Grid')}{tog('axes', 'Axes')}{tog('wire', 'Wireframe')}{tog('bounds', 'Bounding box')}
            <label className="glb-rng"><span>Background</span><select value={v.bg} onChange={(e) => set({ bg: e.target.value })}><option value="dark">Dark</option><option value="mid">Grey</option><option value="light">Light</option></select></label>
            <button className="mini" onClick={() => R.current.frame?.()}>⤢ Frame the model</button></div>)}
          {tab === 'json' && (summary ? (summary.error ? <div className="err">{summary.error}</div> : <>
            <div className="glb-card"><Row k="File">{file}</Row><Row k="Size">{summary.sizeKB} KB</Row><Row k="Extensions">{summary.extensions.length ? summary.extensions.join(', ') : 'none'}</Row>
              {summary.bounds && <Row k="Bounds">{summary.bounds.min.join(', ')} → {summary.bounds.max.join(', ')}</Row>}</div>
            <div className="glb-h">glTF summary</div><pre className="glb-pre">{JSON.stringify(summary, null, 1)}</pre></>) : <span className="muted">Loading the summary…</span>)}
        </div>
        {onSuggest && (<div className="glb-fb"><textarea rows={3} value={fb} onChange={(e) => setFb(e.target.value)} placeholder="Suggest changes: e.g. “make the rings glow stronger and rotate twice as fast”" />
          <button className="primary" disabled={!fb.trim()} onClick={() => { onSuggest(fb.trim()); setFb(''); }}><Icon name="edit" /> Send to GLB Maker</button></div>)}
      </div>
    </div>
  </Modal>);
}
