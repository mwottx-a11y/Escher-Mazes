import * as THREE from 'three';
import { TriWorld } from './collide.js';
import { LEVELS } from './levels.js';
import { makePlayer, placePlayer, stepPlayer, nearestTour, EYE, SPEED } from './physics.js';
import { buildGraph, shortestPath, placeSparks, makeFlight } from './route.js';
import { lithoMaterial, waterMaterial, propMaterial, sparkMaterial, makeSky, setLight, shared, rgb } from './litho.js';
import { makeLife, makeWalkers, painted, merge } from './life.js';
import { Sound } from './audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const coarse = matchMedia('(pointer: coarse)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (coarse) document.body.classList.add('touch');
const isTouch = () => document.body.classList.contains('touch');
const dpr = window.devicePixelRatio || 1;
// Resolution steps down by itself if the device cannot keep up: see judgeSpeed.
const Q = { scale: Math.min(dpr, coarse ? 1.5 : 2), acc: 0, n: 0, fov: 78 };
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !(coarse && dpr >= 2), powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(Q.scale); renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // shaders write display colours

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(78, 1, 0.1, 900);
scene.add(camera, makeSky());
const sound = new Sound();
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// --- state -------------------------------------------------------------------
const world = new THREE.Group(); scene.add(world);
const G = {
  mode: 'menu', idx: -1, cfg: null, meta: null, tri: null,
  pl: makePlayer(), qb: new THREE.Quaternion(), prevUp: new THREE.Vector3(0, 1, 0), yaw: 0, pitch: 0,
  left: new Set(), itemObjs: [], exitObj: null, life: null, walkers: null,
  sparks: [], sparkPts: null, got: 0, chain: 0, chainT: 0, flow: 0,
  flights: [], fly: null, flown: new Set(), padHint: 0, met: 0,
  time: 0, turns: 0, hints: 0, wasBend: false, hintT: 0, hintPts: null, hintLen: 0, done: false,
  lastStep: 0, exitWarned: false, locked: false, bob: 0, t: 0, safe: null, safeT: 0, fade: 0, loading: false, fovKick: 0, lookT: 0, open: 0,
};
const save = (() => { try { return JSON.parse(localStorage.getItem('escher-mazes-2')) || {}; } catch { return {}; } })();
save.best ??= {}; save.sparks ??= {}; save.flown ??= {}; save.last ??= Math.min(save.unlocked ?? 0, LEVELS.length - 1);
const persist = () => { try { localStorage.setItem('escher-mazes-2', JSON.stringify(save)); } catch { /* private mode */ } };
const input = { keys: new Set(), jump: false, held: false, moveX: 0, moveY: 0 };
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);
const qYaw = new THREE.Quaternion(), qPitch = new THREE.Quaternion(), qT = new THREE.Quaternion(), tmpV = new THREE.Vector3();

// --- props -------------------------------------------------------------------
const goldMat = propMaterial({ glow: 0.35 }), flatMat = propMaterial(), glowMat = propMaterial({ glow: 0.85 }), shadeMat = propMaterial({ glow: 1, opacity: 0.4 });
shadeMat.depthWrite = false;
const at = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
const tribarGeo = merge([
  painted(new THREE.BoxGeometry(0.68, 0.14, 0.14), 0xffc42e, { matrix: at(0, -0.27, -0.27) }),
  painted(new THREE.BoxGeometry(0.14, 0.68, 0.14), 0xf08a24, { matrix: at(0.27, 0, -0.27) }),
  painted(new THREE.BoxGeometry(0.14, 0.14, 0.68), 0xffe38a, { matrix: at(0.27, 0.27, 0) }),
]);
const haloGeo = painted(new THREE.TorusGeometry(0.66, 0.016, 6, 40), 0xffc42e);
function makeTribar() {
  const g = new THREE.Mesh(tribarGeo, goldMat), halo = new THREE.Mesh(haloGeo, glowMat);
  g.add(halo); g.userData.halo = halo; g.scale.setScalar(1.25);
  return g;
}
const coreGeo = [0x3a3148, 0xfff6d8].map((c) => painted(new THREE.SphereGeometry(0.5, 32, 20), c, { smooth: true }));
const ringGeo = [0.78, 0.92, 1.06].map((r) => [0x6a5f80, 0xffc42e].map((c) => painted(new THREE.TorusGeometry(r, 0.03, 8, 48), c, { smooth: true })));
function makeExit() {
  const g = new THREE.Group(), core = new THREE.Mesh(coreGeo[0], flatMat); g.add(core);
  const rings = ringGeo.map((v, i) => { const m = new THREE.Mesh(v[0], flatMat); m.rotation.set(i * 1.1, i * 0.7, 0); g.add(m); return m; });
  g.userData = { core, rings }; return g;
}
function wakeExit() {
  const { core, rings } = G.exitObj.userData; core.geometry = coreGeo[1]; core.material = glowMat;
  rings.forEach((r, i) => { r.geometry = ringGeo[i][1]; r.material = glowMat; });
}
// the parasol: opens over your head while you glide
const parasol = new THREE.Mesh(merge([
  painted(new THREE.ConeGeometry(0.95, 0.4, 14, 1, true), (p) => (Math.floor((Math.atan2(p.z, p.x) / Math.PI + 1) * 7) % 2 ? 0xff4d6d : 0xfff6e4), { matrix: at(0, 0.2, 0) }),
  painted(new THREE.CylinderGeometry(0.014, 0.014, 1.1, 6), 0x7a5236, { matrix: at(0, -0.2, 0) }),
]), propMaterial({ glow: 0.45 }));
parasol.position.set(0, 0.62, -0.78); parasol.rotation.x = 0.16; parasol.visible = false; parasol.frustumCulled = false; camera.add(parasol);
const landing = new THREE.Mesh(painted(new THREE.CircleGeometry(0.42, 20).rotateX(-Math.PI / 2), 0x2a2050), shadeMat);
landing.visible = false; scene.add(landing);

function points(n, mat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aLife', new THREE.BufferAttribute(new Float32Array(n), 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(Float32Array.from({ length: n }, (_, i) => i * 1.7), 1));
  const p = new THREE.Points(g, mat); p.frustumCulled = false; p.renderOrder = 8; return p;
}
const hintDots = points(70, sparkMaterial(0xff5a3c, 0.34)); hintDots.visible = false; scene.add(hintDots);

// A launching pad: a compass rose in the paving with rings of air rising from it.
function padGeo(c1, c2) {
  const star = [];
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, r = i % 2 ? 0.62 : 0.95, s = 0.2, g = new THREE.BufferGeometry();
    const P = (ang, d) => [Math.cos(ang) * d, 0.05 + (i % 2 ? 0 : 0.01), Math.sin(ang) * d];
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.06, 0, ...P(a + Math.PI / 8, s * 1.5), ...P(a, r), 0, 0.06, 0, ...P(a, r), ...P(a - Math.PI / 8, s * 1.5)], 3));
    star.push(painted(g, i % 2 ? c2 : c1));
  }
  return merge([painted(new THREE.TorusGeometry(1.12, 0.05, 6, 40).rotateX(Math.PI / 2), c1, { matrix: at(0, 0.05, 0) }), ...star]);
}
const airRing = painted(new THREE.TorusGeometry(1, 0.022, 5, 36).rotateX(Math.PI / 2), 0xffffff, { tint: 1 });

// --- loading -----------------------------------------------------------------
const cache = new Map();
async function unpack(buf) {
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;                   // a server may already have inflated it
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
const get = async (url, as) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r[as](); };
function fetchLevel(i) {
  if (cache.has(i)) return cache.get(i);
  const base = `assets/${LEVELS[i].file}`;
  const p = (async () => {
    const [meta, col, mesh] = await Promise.all([get(base + '.json', 'json'), get(base + '.col', 'arrayBuffer'), get(base + '.mesh', 'arrayBuffer')]);
    return { meta, col, mesh, light: meta.light ? await get(base + '.light.webp', 'blob') : null };
  })();
  cache.set(i, p); p.catch(() => cache.delete(i));
  return p;
}
async function lightTexture(blob) {
  if (!blob) return null;
  const img = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const t = new THREE.Texture(img);
  t.format = THREE.RedFormat; t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
  renderer.initTexture(t);                                          // upload now, not on the first frame
  return t;
}
function buildMesh(buf, meta, mat) {
  let o = 0; const g = new THREE.Group();
  for (const c of meta.chunks) {
    const geo = new THREE.BufferGeometry(), take = (T, n) => { const a = new T(buf, o, n); o += a.byteLength; return a; };
    geo.setAttribute('pos4', new THREE.BufferAttribute(take(Int16Array, c.v * 4), 4));
    geo.setAttribute('normal', new THREE.BufferAttribute(take(Int8Array, c.v * 4), 4, true));
    geo.setAttribute('uv', new THREE.BufferAttribute(take(Uint16Array, c.v * 2), 2, true));
    geo.setAttribute('color', new THREE.BufferAttribute(take(Uint8Array, c.v * 4), 4, true));
    geo.setIndex(new THREE.BufferAttribute(take(Uint16Array, c.i), 1)); o += o % 4;
    const lo = V(c.lo), hi = V(c.hi), org = V(c.o), mid = lo.clone().add(hi).multiplyScalar(0.5);
    geo.boundingSphere = new THREE.Sphere(mid.sub(org).multiplyScalar(meta.step), hi.distanceTo(lo) / 2 * meta.step);
    const m = new THREE.Mesh(geo, mat); m.position.copy(org); m.scale.setScalar(1 / meta.step); m.userData.own = true;
    m.updateMatrix(); m.matrixAutoUpdate = false; g.add(m);
  }
  return g;
}
function clearWorld() {
  world.traverse((o) => { if (o.userData.own) { o.geometry.dispose(); o.dispose?.(); } });
  world.clear(); G.light?.dispose(); G.light?.image?.close?.(); G.litho?.dispose(); G.water?.dispose(); G.sparkPts?.material.dispose();
}

async function loadLevel(i) {
  G.loading = true;
  const cfg = LEVELS[i], data = await fetchLevel(i), { meta } = data;
  const [light, mesh, col] = await Promise.all([lightTexture(data.light), unpack(data.mesh), unpack(data.col)]);
  for (const k of cache.keys()) if (k !== i && k !== i + 1) cache.delete(k);
  clearWorld();
  setLight(cfg, meta.sun);
  document.body.classList.toggle('night', !!cfg.stars);
  const litho = lithoMaterial(cfg, light), water = waterMaterial(cfg);
  world.add(buildMesh(mesh, meta, litho));
  const wp = meta.water.flatMap((f) => f.slice(2).flatMap((_, k) => [f[0], f[k + 1], f[k + 2]])).flat();
  if (wp.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); const m = new THREE.Mesh(g, water); m.renderOrder = 6; m.userData.own = true; world.add(m); }
  Object.assign(G, { idx: i, cfg, meta, tri: new TriWorld(col), litho, water, light, graph: buildGraph(meta.tour) });

  G.itemObjs = meta.items.map((it) => { const k = makeTribar(); k.position.copy(V(it.pos)); world.add(k); return k; });
  G.left = new Set(meta.items.map((_, k) => k));
  G.exitObj = makeExit(); G.exitObj.position.copy(V(meta.exit.pos)); world.add(G.exitObj);
  G.life = makeLife(meta, cfg, world); G.walkers = makeWalkers(meta, cfg, world);

  G.sparks = placeSparks(meta); G.sparkPts = points(G.sparks.length, sparkMaterial(cfg.spark, 0.55)); G.sparkPts.userData.own = true; world.add(G.sparkPts);
  G.sparks.forEach((s, k) => { G.sparkPts.geometry.attributes.position.array.set(s.pos, k * 3); G.sparkPts.geometry.attributes.aLife.array[k] = 1; s.life = 1; });

  G.pads = [];
  G.flights = (meta.flights || []).map(([a, b], k) => {
    const f = makeFlight(meta.tour[a], meta.tour[b]); f.id = k;
    for (const [n, rev] of [[a, false], [b, true]]) G.pads.push({ f, rev, pos: meta.tour[n].slice(0, 3), up: meta.tour[n].slice(3), c: cfg.balloons[k % 3] });
    return f;
  });
  for (const p of G.pads) {
    const m = new THREE.Mesh(padGeo(p.c, 0xffffff), glowMat); m.userData.own = true;
    p.q = new THREE.Quaternion().setFromUnitVectors(UP, V(p.up)); m.position.copy(V(p.pos)); m.quaternion.copy(p.q); world.add(m); p.mesh = m;
  }
  if (G.pads.length) {
    G.air = new THREE.InstancedMesh(airRing, propMaterial({ glow: 1, opacity: 0.65 }), G.pads.length * 4); G.air.frustumCulled = false; G.air.renderOrder = 7; world.add(G.air);
    const c = new THREE.Color(); for (let k = 0; k < G.pads.length * 4; k++) { const [r, g, b] = rgb(G.pads[k >> 2].c).toArray(); c.r = r; c.g = g; c.b = b; G.air.setColorAt(k, c); }
  }

  const sp = meta.spawn; placePlayer(G.pl, sp.pos.map((v, k) => v + sp.fwd[k] * 0.3), sp.up);   // not exactly on a slab edge
  const f = V(sp.fwd), u = V(sp.up), rt = new THREE.Vector3().crossVectors(f, u);
  G.qb.setFromRotationMatrix(new THREE.Matrix4().makeBasis(rt, u, f.clone().negate()));
  G.prevUp.copy(u); G.yaw = 0; G.pitch = 0;
  Object.assign(G, { time: 0, turns: 0, hints: 0, hintT: 0, lastStep: 0, exitWarned: false, wasBend: false, fade: 0, safeT: 0, got: 0, chain: 0, chainT: 0, flow: 0, fly: null, flown: new Set(), padHint: 0, met: 0, done: false, fovKick: 0, open: 0 });
  G.safe = { pos: sp.pos.slice(), up: sp.up.slice(), qb: G.qb.clone(), yaw: 0 };
  G.pl.walked = 0; sound.scale(cfg.root, cfg.notes);
  renderer.compile(scene, camera);
  G.loading = false;
}

// --- HUD ---------------------------------------------------------------------
let toastTimer = 0, bannerTimer = 0, tipTimer = 0;
function toast(msg, ms = 3500) {
  const el = $('toast'); el.textContent = msg; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}
function banner(html, ms) {
  const el = $('banner'); el.innerHTML = html; el.classList.add('on');
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => el.classList.remove('on'), ms);
}
function fmt(t) { const s = Math.floor(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function updateHud() {
  const total = G.meta.items.length, got = total - G.left.size;
  $('keys').textContent = '▲'.repeat(got) + '△'.repeat(total - got);
  $('sparks').textContent = `✦ ${G.got} / ${G.sparks.length}`;
  $('time').textContent = fmt(G.time);
}
const ROMAN = ['I', 'II', 'III', 'IV', 'V'];

// --- overlay screens -----------------------------------------------------------
const overlay = $('overlay'), card = $('card');
function show(html) { card.innerHTML = html; overlay.hidden = false; card.scrollTop = 0; card.querySelector('button:not([disabled])')?.focus({ preventScroll: true }); }
function hideOverlay() { overlay.hidden = true; }
const keysHtml = `<div class="keys">
  <b>W A S D</b><span>walk (Shift to run)</span><b>Mouse / ← →</b><span>look around</span>
  <b>Space</b><span>jump; hold it to glide</span><b>H</b><span>show the way for a moment</span>
  <b>R</b><span>return to the path</span><b>M · Esc</b><span>mute · pause</span></div>`;
const touchHtml = `<div class="keys">
  <b>Left thumb</b><span>drag to walk, further to run</span><b>Right thumb</b><span>drag to look around</span>
  <b>Jump</b><span>hold it to glide</span><b>Hint</b><span>shows the way for a moment</span></div>
  <p class="fine">Tip: add this page to your home screen to play full-screen.</p>`;
const controlsHtml = () => (isTouch() ? touchHtml : keysHtml);

function ribbons(i) {
  const sp = save.sparks[i], fl = save.flown[i];
  return [[save.best[i], 'explored'], [sp && sp[0] >= sp[1], 'every spark'], [fl && fl[0] >= fl[1], 'every flight']];
}
function showMenu() {
  G.mode = 'menu'; $('hud').hidden = true;
  const cards = LEVELS.map((l, i) => `<button class="lvl" data-level="${i}" style="--a:#${l.sky[0].toString(16).padStart(6, '0')};--b:#${l.sky[1].toString(16).padStart(6, '0')};--c:#${l.sky[2].toString(16).padStart(6, '0')}">
    <i>${ROMAN[i]}</i><b>${l.name}</b><span>${ribbons(i).map(([on, n]) => `<em class="${on ? 'on' : ''}" title="${n}">★</em>`).join('')}</span><small>${save.best[i] ? fmt(save.best[i]) : 'unexplored'}</small></button>`).join('');
  show(`<h1>Escher<br>Mazes</h1><p class="sub">three impossible buildings, after M.C. Escher</p>
    <p>Where the stone is striped, keep walking: the world turns to put it under your feet. Follow the sparks, glide between the bridges, and fly from the compass roses. Find the golden tribars and the sphere will wake.</p>
    <div class="levels">${cards}</div>
    <button data-level="${save.last}">${save.best[0] || save.last ? 'Continue' : 'Enter'}</button>${controlsHtml()}`);
}
function showPause() {
  if (G.mode !== 'playing') return;
  G.mode = 'paused';
  show(`<h2>Paused</h2><p class="sub">${G.cfg.name}</p>
    <button data-act="resume">Resume</button><br>
    <button class="small" data-act="back">Return to the path</button><button class="small" data-act="restart">Restart</button><button class="small" data-act="menu">Menu</button>${controlsHtml()}`);
}
function record() {
  const i = G.idx, better = (o, n, total) => { const p = o[i]; if (!p || n / total > p[0] / p[1]) o[i] = [n, total]; };
  if (G.sparks.length) better(save.sparks, G.got, G.sparks.length);
  if (G.flights.length) better(save.flown, G.flown.size, G.flights.length);
  persist();
}
function showComplete() {
  G.mode = 'complete'; G.done = true; sound.win(); exitLock();
  const i = G.idx, best = save.best[i], isBest = !best || G.time < best;
  if (isBest) save.best[i] = G.time;
  save.last = Math.min(i + 1, LEVELS.length - 1); record();
  const stats = `<div class="stats"><div><b>${fmt(G.time)}</b><span>time${isBest && best ? ' · best' : ''}</span></div>
    <div><b>${G.got}/${G.sparks.length}</b><span>sparks</span></div><div><b>${G.flown.size}/${G.flights.length}</b><span>flights</span></div><div><b>${G.met}</b><span>hats raised</span></div></div>
    <p class="ribbons">${ribbons(i).map(([on, n]) => `<em class="${on ? 'on' : ''}">★ ${n}</em>`).join('')}</p>`;
  const stay = '<button class="small" data-act="wander">Keep wandering</button><button class="small" data-act="menu">Menu</button>';
  if (i + 1 < LEVELS.length) show(`<h2>${G.cfg.name}</h2><p class="sub">explored</p>${stats}<div class="rule"></div><button data-level="${i + 1}">Next: ${LEVELS[i + 1].name}</button><br>${stay}`);
  else show(`<h1>Fin</h1><p class="sub">the last of the impossible buildings</p>${stats}<p>“He who wonders discovers that this in itself is wonder.”</p><div class="rule"></div>${stay}`);
}

async function startLevel(i) {
  sound.start(); lock();
  show(`<h2>${LEVELS[i].name}</h2><p class="sub">drawing the building…</p>`);
  try { await loadLevel(i); } catch (e) {
    console.error(e);
    show(`<h2>Could not load</h2><p>${LEVELS[i].name} did not download. Check your connection and try again.</p><button data-level="${i}">Retry</button><button class="small" data-act="menu">Menu</button>`);
    G.loading = false; return;
  }
  save.last = i; persist();
  hideOverlay(); $('hud').hidden = false; G.mode = 'playing';
  $('lname').textContent = G.cfg.name; $('lyear').textContent = `${ROMAN[i]} · ${G.cfg.year}`;
  updateHud();
  banner(`<h2>${G.cfg.name}</h2><p>${G.cfg.quote}<br>— M.C. Escher</p>`, 5200);
  clearTimeout(tipTimer); clearTimeout(toastTimer); $('toast').classList.remove('on');
  tipTimer = setTimeout(() => { if (G.idx === i && G.mode === 'playing') toast(G.cfg.tip, 7000); }, 5600);
  if (i + 1 < LEVELS.length) fetchLevel(i + 1).catch(() => {});
}
let wake = null;
function stayAwake() { try { navigator.wakeLock?.request('screen').then((w) => { wake = w; }).catch(() => {}); } catch { /* optional */ } }
const buzz = (ms) => { try { navigator.vibrate?.(ms); } catch { /* optional */ } };
function lock() {
  stayAwake();
  if (isTouch()) return;
  try { const p = canvas.requestPointerLock?.(); p?.catch?.(() => {}); } catch { /* sandboxed frame: drag to look instead */ }
}
function exitLock() { if (document.pointerLockElement) document.exitPointerLock(); }

card.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.level !== undefined) startLevel(+b.dataset.level);
  else act(b.dataset.act);
});
function act(a) {
  if (a === 'resume' || a === 'wander') { hideOverlay(); G.mode = 'playing'; lock(); }
  else if (a === 'back') { hideOverlay(); G.mode = 'playing'; lock(); respawn(); }
  else if (a === 'restart') startLevel(G.idx);
  else if (a === 'menu') { if (G.meta) record(); exitLock(); showMenu(); }
  else if (a === 'pause') { exitLock(); showPause(); }
  else if (a === 'jump') input.jump = input.held = true;
  else if (a === 'hint') showHint();
}

// --- actions -------------------------------------------------------------------
function respawn() {
  const s = G.safe; G.fly = null;
  placePlayer(G.pl, s.pos, s.up); G.qb.copy(s.qb); G.prevUp.copy(V(s.up)); G.yaw = s.yaw; G.pitch = 0; G.fade = 1; G.flow = 0;
}
function showHint() {
  if (G.mode !== 'playing' || G.fly) return;
  const tour = G.meta.tour, here = nearestTour(tour, G.pl.pos, G.pl.up, 12);
  if (here < 0) { toast(isTouch() ? 'You are off the path. Pause, then “Return to the path”.' : 'You are off the path. Press R to return to it.'); return; }
  const targets = new Set(G.left.size ? [...G.left].map((k) => G.meta.items[k].tour) : [G.meta.exit.tour]);
  const path = shortestPath(G.graph, here, targets) || [here];     // the nearest thing still to find, by any route
  const pts = path.slice(0, 70).map((i) => tour[i].slice(0, 3).map((v, k) => v + tour[i][k + 3] * 0.7));
  if (pts.length < 2) pts.push(pts[0].map((v, k) => v + tour[here][k + 3] * 0.6));
  G.hintPts = pts; G.hintLen = 0;
  for (let i = 1; i < pts.length; i++) G.hintLen += dist3(pts[i], pts[i - 1]);
  G.hintT = 9; G.hints++; sound.hint();
}
function padHere() {
  for (const p of G.pads || []) if (dist3(p.pos, G.pl.pos) < 1.45 && p.up[0] * G.pl.up[0] + p.up[1] * G.pl.up[1] + p.up[2] * G.pl.up[2] > 0.9) return p;
  return null;
}
function launch(p) {
  G.fly = { f: p.f, rev: p.rev, t: 0, off: G.pl.pos.map((v, i) => v - p.pos[i]) }; G.flown.add(p.f.id); G.padHint = 99;
  G.pl.grounded = false; G.pl.gliding = false; sound.launch(); buzz([20, 30, 40]);
}

// --- input ---------------------------------------------------------------------
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  input.keys.add(e.code);
  if (G.mode === 'playing') {
    if (e.code === 'Space') { input.jump = input.held = true; e.preventDefault(); }
    if (e.code === 'KeyH') showHint();
    if (e.code === 'KeyR') respawn();
    if (e.code === 'KeyP' || (e.code === 'Escape' && !G.locked)) showPause();
    if (e.code.startsWith('Arrow')) e.preventDefault();
  } else if (G.mode === 'paused' && (e.code === 'KeyP' || e.code === 'Escape')) act('resume');
  if (e.code === 'KeyM') toast(sound.toggleMute() ? 'Sound off' : 'Sound on', 1200);
});
addEventListener('keyup', (e) => { input.keys.delete(e.code); if (e.code === 'Space') input.held = false; });
const stick = $('stick'), knob = $('knob'), STICK = 54;
let moveId = null;
addEventListener('blur', () => { input.keys.clear(); input.held = false; input.moveX = input.moveY = 0; moveId = null; stick.hidden = true; });
document.addEventListener('pointerlockchange', () => {
  const was = G.locked; G.locked = document.pointerLockElement === canvas;
  if (was && !G.locked && G.mode === 'playing') showPause();
});
let dragging = false;
canvas.addEventListener('mousedown', () => { if (G.mode === 'playing' && !G.locked) { dragging = true; lock(); } });
addEventListener('mouseup', () => { dragging = false; });
addEventListener('mousemove', (e) => {
  if (G.mode !== 'playing' || !(G.locked || dragging)) return;
  look(e.movementX * 0.0023, e.movementY * 0.0023);
});
function look(dx, dy) { G.lookT = 0.9; G.yaw -= dx; G.pitch = THREE.MathUtils.clamp(G.pitch - dy, -1.45, 1.45); }
// touch: a floating stick under the left thumb walks, the right thumb looks
const touches = new Map();
canvas.addEventListener('touchstart', (e) => {
  if (!isTouch()) { document.body.classList.add('touch'); exitLock(); }
  e.preventDefault();
  for (const t of e.changedTouches) {
    const move = moveId === null && t.clientX < innerWidth * 0.45;
    touches.set(t.identifier, { x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, move });
    if (move) { moveId = t.identifier; stick.style.left = t.clientX + 'px'; stick.style.top = t.clientY + 'px'; knob.style.transform = ''; stick.hidden = false; }
  }
}, { passive: false });
canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  for (const t of e.changedTouches) {
    const s = touches.get(t.identifier); if (!s) continue;
    if (s.move) {
      let dx = t.clientX - s.x0, dy = t.clientY - s.y0; const len = Math.hypot(dx, dy);
      s.run = len > STICK * 1.5;
      if (len > STICK) { dx *= STICK / len; dy *= STICK / len; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const dead = len < 9 ? 0 : 1;
      input.moveX = dead * dx / STICK; input.moveY = dead * dy / STICK; input.run = s.run; stick.classList.toggle('run', s.run);
    } else if (G.mode === 'playing') look((t.clientX - s.x) * 0.0052, (t.clientY - s.y) * 0.0052);
    s.x = t.clientX; s.y = t.clientY;
  }
}, { passive: false });
const touchEnd = (e) => {
  for (const t of e.changedTouches) {
    const s = touches.get(t.identifier); if (!s) continue;
    if (s.move) { input.moveX = input.moveY = 0; input.run = false; moveId = null; stick.hidden = true; }
    touches.delete(t.identifier);
  }
};
canvas.addEventListener('touchend', touchEnd); canvas.addEventListener('touchcancel', touchEnd);
$('touch').addEventListener('pointerdown', (e) => { const b = e.target.closest('button'); if (b) { e.preventDefault(); act(b.dataset.act); } });
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) document.querySelector('[data-act=jump]').addEventListener(ev, () => { input.held = false; });
addEventListener('contextmenu', (e) => e.preventDefault());

// --- simulation ------------------------------------------------------------------
const fwd = new THREE.Vector3(), right = new THREE.Vector3();
function carryUp() {
  // Parallel-transport the view frame whenever "up" moves, so the world rolls smoothly.
  const u = V(G.pl.up);
  if (u.distanceToSquared(G.prevUp) > 1e-12) { G.qb.premultiply(qT.setFromUnitVectors(G.prevUp, u)).normalize(); G.prevUp.copy(u); }
}
function flyStep(dt) {
  const { pl, fly } = G, { f, rev } = fly;
  fly.t += dt;
  const x = Math.min(1, fly.t / f.time), e = 0.6 * x * x * (3 - 2 * x) + 0.4 * x, s = rev ? 1 - e : e, p = f.at(s), k = Math.max(0, 1 - x * 6);
  pl.pos = p.map((v, i) => v + fly.off[i] * k); pl.up = f.up(s); carryUp();
  // turn to face the way you are going, unless the player is looking around
  if (G.lookT <= 0) {
    const a = f.at(rev ? Math.max(0, s - 0.28) : Math.min(1, s + 0.28)), d = tmpV.set(a[0] - p[0], a[1] - p[1], a[2] - p[2]);
    const l = d.length(); d.applyQuaternion(qT.copy(G.qb).invert()); const flat = Math.hypot(d.x, d.z);
    if (l > 2 && flat > l * 0.25) { let dy = Math.atan2(-d.x, -d.z) - G.yaw; dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI; G.yaw += dy * Math.min(1, dt * 2.6); }
    const want = l > 2 && x < 0.9 ? THREE.MathUtils.clamp(Math.atan2(d.y, flat) * 0.75, -0.9, 0.7) : 0;
    G.pitch += (want - G.pitch) * Math.min(1, dt * 2.2);
  }
  if (x >= 1) {
    const end = rev ? f.at(0) : f.at(1), up = rev ? f.up(0) : f.up(1);
    placePlayer(pl, end, up.map((v) => (Math.abs(v) > 0.5 ? Math.sign(v) : 0))); carryUp();
    G.fly = null; G.flow = Math.min(1, G.flow + 0.4); sound.land(4); buzz(20);
    G.safe = { pos: end, up: pl.up.slice(), qb: G.qb.clone(), yaw: G.yaw };
  }
}
function update(dt) {
  const { pl, meta } = G, k = input.keys;
  G.time += dt; G.lookT -= dt;
  G.yaw += ((k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0)) * 2.2 * dt;
  if (G.fly) { flyStep(dt); input.jump = false; }
  else {
    let mx = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) + input.moveX;
    let mz = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - input.moveY;
    const len = Math.hypot(mx, mz); if (len > 1) { mx /= len; mz /= len; }
    qT.copy(G.qb).multiply(qYaw.setFromAxisAngle(UP, G.yaw));
    fwd.set(0, 0, -1).applyQuaternion(qT); right.set(1, 0, 0).applyQuaternion(qT);
    const wish = [0, 1, 2].map((i) => fwd.getComponent(i) * mz + right.getComponent(i) * mx);
    const run = k.has('ShiftLeft') || k.has('ShiftRight') || input.run;
    const pad = pl.grounded && !pl.onBend ? padHere() : null;
    if (pad && G.padHint < 3 && G.onPad !== pad) { G.padHint++; toast(isTouch() ? 'Jump on the compass rose to fly.' : 'Jump (Space) on the compass rose to fly.', 3000); }
    G.onPad = pad;
    if (pad && input.jump) { input.jump = false; launch(pad); }
    else {
      // sparks build "flow": the longer you keep them coming, the faster you go
      stepPlayer(pl, G.tri, { wish, jump: input.jump, glide: input.held, speed: Math.min(12, SPEED * (run ? 1.5 : 1) * (1 + 0.4 * G.flow)) }, dt);
      input.jump = false; carryUp();
    }
  }
  const moving = Math.hypot(...pl.lat) > 1.5 || G.fly;
  G.flow = Math.max(0, G.flow - dt * (moving ? 0.045 : 0.4));

  if (pl.onBend && !G.wasBend) { sound.flip(); buzz(25); }
  if (!pl.onBend && G.wasBend && pl.grounded) {
    G.turns++;
    if (G.idx === 0 && G.turns === 1) toast('The wall is your floor now. Look back at where you came from.', 6000);
  }
  G.wasBend = pl.onBend;
  if (pl.landed) { sound.land(pl.gliding ? 1 : pl.landed * 4); pl.landed = 0; }
  if (pl.walked - G.lastStep > 2.5) { G.lastStep = pl.walked; sound.step(); }
  sound.wind(G.fly ? 1 : pl.gliding ? 0.45 : 0);

  // remember the last good footing on the path; fall too long and you are put back there
  G.safeT -= dt;
  if (pl.grounded && !pl.onBend && !G.fly && G.safeT <= 0) {
    G.safeT = 0.4;
    const i = nearestTour(meta.tour, pl.pos, pl.up, 2.2);
    if (i >= 0) G.safe = { pos: meta.tour[i].slice(0, 3), up: meta.tour[i].slice(3), qb: G.qb.clone(), yaw: G.yaw };
  }
  G.fall = pl.grounded || G.fly ? 0 : (G.fall || 0) + dt * (pl.gliding ? 0.22 : 1);
  if (G.fall > 2.3) { G.fall = 0; respawn(); toast('Even here, falling ends somewhere.', 2500); }
  G.fade = Math.max(0, G.fade - dt * 1.6);

  // pickups
  const eye = pl.pos.map((v, i) => v + pl.up[i] * 1.1), reach = G.fly ? 2.6 : 1.35;
  if ((G.chainT -= dt) < 0) G.chain = 0;
  let took = false;
  for (const s of G.sparks) if (s.life === 1 && dist3(s.pos, eye) < reach) {
    s.life = 0.999; G.got++; G.flow = Math.min(1, G.flow + 0.11); sound.spark(G.chain++); G.chainT = 2.6; took = true;
  }
  if (took) {
    updateHud(); $('sparks').classList.remove('pop'); void $('sparks').offsetWidth; $('sparks').classList.add('pop');
    if (G.got === G.sparks.length) { toast('Every spark in the building. Remarkable.', 5000); sound.win(); record(); }
  }
  for (const j of G.left) if (dist3(meta.items[j].pos, eye) < (G.fly ? 2.2 : 1.6)) {
    G.left.delete(j); G.itemObjs[j].visible = false; sound.key(); buzz([15, 40, 15]); updateHud();
    if (!G.left.size) wakeExit();
    toast(G.left.size ? `Tribar found. ${G.left.size} more somewhere in the building.` : 'All tribars found. The sphere is awake: find it.', 3500);
  }
  if (dist3(meta.exit.pos, eye) < 1.8) {
    if (!G.left.size) { if (!G.done) showComplete(); }
    else if (!G.exitWarned) { G.exitWarned = true; sound.deny(); toast(`The sphere sleeps. ${G.left.size} tribar${G.left.size > 1 ? 's' : ''} still to find.`); }
  } else G.exitWarned = false;
  if (Math.floor(G.time) !== Math.floor(G.time - dt)) updateHud();
}

const mtx = new THREE.Matrix4(), vS = new THREE.Vector3(), vP = new THREE.Vector3();
function onMeet(w, first) { sound.hello(); if (first) { G.met++; G.flow = Math.min(1, G.flow + 0.15); if (G.met === 1) toast('They live here. Their floor is only sometimes yours.', 3500); } }
function animate(dt) {
  const t = (G.t += dt), playing = G.mode === 'playing';
  if (!G.meta) return;
  shared.time.value = t;
  for (const k of G.itemObjs) if (k.visible) { k.rotation.set(t * 0.7, t * 1.1, 0); k.userData.halo.rotation.set(t * 1.3, 0, t); }
  G.life.tick(t); G.walkers.tick(t, dt, playing && !G.fly ? V(G.pl.pos) : null, onMeet);
  if (G.exitObj) {
    const sp = G.left.size === 0 ? 2.2 : 0.35;
    G.exitObj.userData.rings.forEach((r, i) => { r.rotation.x += dt * sp * (1 + i * 0.3); r.rotation.y += dt * sp * 0.7; });
  }
  // taken sparks swell and fade
  const life = G.sparkPts.geometry.attributes.aLife; let dirty = false;
  G.sparks.forEach((s, i) => { if (s.life < 1 && s.life > 0) { s.life = Math.max(0, s.life - dt * 4); life.array[i] = s.life; dirty = true; } });
  if (dirty) life.needsUpdate = true;
  if (G.air && G.pads.length) {
    G.pads.forEach((p, i) => { const near = Math.min(1, Math.max(0, (dist3(p.pos, camera.position.toArray()) - 2.2) / 2)); for (let j = 0; j < 4; j++) {   // rings thin away when you stand in them
      const u = (t * 0.32 + j / 4 + i * 0.13) % 1, r = 1.1 - u * 0.55, thin = Math.sin(u * Math.PI) * near;
      vP.copy(V(p.pos)).addScaledVector(V(p.up), 0.1 + u * 3.4); G.air.setMatrixAt(i * 4 + j, mtx.compose(vP, p.q, vS.set(r * thin, 1, r * thin)));
    } });
    G.air.instanceMatrix.needsUpdate = true;
  }
  // parasol and landing mark
  const pl = G.pl, want = playing && pl.gliding && !G.fly ? 1 : 0;
  G.open += (want - G.open) * Math.min(1, dt * 11); parasol.visible = G.open > 0.02 && G.mode !== 'menu'; parasol.scale.set(G.open, 0.4 + 0.6 * G.open, G.open); parasol.rotation.y = Math.sin(t * 1.3) * 0.12;
  landing.visible = false;
  if (playing && !pl.grounded && !G.fly && Math.max(...pl.up.map(Math.abs)) > 0.999) {
    const hit = G.tri.raycast(pl.pos.map((v, i) => v + pl.up[i] * 0.4), pl.up.map((v) => -v), 45);
    if (hit && hit.t > 0.5) { landing.visible = true; landing.position.copy(V(pl.pos)).addScaledVector(V(pl.up), 0.44 - hit.t); landing.quaternion.setFromUnitVectors(UP, V(pl.up)); }
  }
  if (G.hintT > 0) { // a stream of motes flowing along the route
    G.hintT -= dt;
    const pts = G.hintPts, spacing = 0.8, flow = (t * 2.8) % spacing, pa = hintDots.geometry.attributes.position, la = hintDots.geometry.attributes.aLife;
    hintDots.material.uniforms.alpha.value = Math.min(1, G.hintT); hintDots.visible = true;
    let j = 1, base = 0, seg = dist3(pts[1], pts[0]);
    for (let i = 0; i < 70; i++) {
      const s = i * spacing + flow; la.array[i] = s < G.hintLen ? 1 : 0; if (!la.array[i]) continue;
      while (s > base + seg && j < pts.length - 1) { base += seg; j++; seg = dist3(pts[j], pts[j - 1]); }
      const e = Math.min(1, (s - base) / Math.max(seg, 1e-6)); for (let q = 0; q < 3; q++) pa.array[i * 3 + q] = pts[j - 1][q] + (pts[j][q] - pts[j - 1][q]) * e;
    }
    pa.needsUpdate = la.needsUpdate = true;
  } else hintDots.visible = false;
  sound.music(playing, G.flow);
}

// --- rendering -------------------------------------------------------------------
function render(dt) {
  if (!G.meta) { renderer.clear(); return; }
  const { pl, meta } = G, menu = G.mode === 'menu';
  if (menu || G.view) {
    // a slow flight round the building behind the menu
    const a = G.view ? G.view.a : G.t * 0.07, R = meta.radius * (G.view ? G.view.d : 0.8) + 12, c = V(meta.center);
    camera.position.set(c.x + Math.cos(a) * R, c.y + meta.radius * (G.view ? G.view.h : 0.3), c.z + Math.sin(a) * R);
    camera.up.set(0, 1, 0); camera.lookAt(c); camera.fov = 60;
  } else {
    qYaw.setFromAxisAngle(UP, G.yaw); qPitch.setFromAxisAngle(RIGHT, G.pitch);
    camera.quaternion.copy(G.qb).multiply(qYaw).multiply(qPitch);
    const bob = pl.grounded && !calm ? Math.sin(pl.walked * 2.5) * 0.035 : 0;
    G.bob += (bob - G.bob) * Math.min(1, dt * 18);
    camera.position.copy(V(pl.pos)).addScaledVector(tmpV.set(0, 1, 0).applyQuaternion(G.qb), EYE + G.bob);
    const kick = calm ? 0 : G.fly ? 14 : (pl.onBend ? 6 : 0) + Math.max(0, Math.hypot(...pl.lat) - SPEED) * 1.5;
    G.fovKick += (kick - G.fovKick) * Math.min(1, dt * 4);
    camera.fov = Q.fov + G.fovKick;
  }
  camera.updateProjectionMatrix();
  shared.eye.value.copy(camera.position);
  const px = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  G.sparkPts.material.uniforms.px.value = hintDots.material.uniforms.px.value = px;
  renderer.render(scene, camera);
  $('flash').style.opacity = G.fade > 0 ? G.fade : '';
  $('flow').style.transform = `scaleX(${G.flow.toFixed(3)})`;
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  const aspect = innerWidth / innerHeight;
  camera.aspect = aspect;
  // In portrait keep a usable horizontal view instead of a keyhole.
  Q.fov = aspect >= 1 ? 78 : Math.min(100, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(33)) / aspect)));
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 250)); resize();
const setScale = (v) => { Q.scale = v; renderer.setPixelRatio(v); resize(); };
// Lower the resolution while frames are slow. If two steps down make no difference, something else is
// setting the pace (a phone in low-power mode caps at 30 fps), so go back to the sharp picture and stay there.
function judgeSpeed(avg) {
  const floor = dpr >= 2 ? 1 : 0.75;
  if (Q.locked || avg <= 1 / 46) { Q.from = null; return; }
  Q.from ||= { avg, scale: Q.scale, steps: 0 };
  if (Q.from.steps === 2) {
    if (avg > Q.from.avg * 0.9) { Q.locked = true; setScale(Q.from.scale); return; }
    Q.from = { avg, scale: Q.scale, steps: 0 };
  }
  if (Q.scale <= floor) return;
  Q.from.steps++; setScale(Math.max(floor, Q.scale * 0.82));
}

let last = performance.now();
function frame(now) {
  const raw = (now - last) / 1000, dt = Math.min(0.05, Math.max(0, raw)); last = now;
  if (G.mode === 'playing' && raw < 0.5 && G.time > 1) {
    Q.acc += raw;
    if (++Q.n >= 40) { judgeSpeed(Q.acc / Q.n); Q.acc = Q.n = 0; }
  }
  if (!G.loading) { if (G.mode === 'playing') update(dt); if (G.mode !== 'paused') animate(dt); render(dt); }
  requestAnimationFrame(frame);
}

showMenu();
const ready = loadLevel(save.last).catch((e) => { console.error(e); G.loading = false; });      // the backdrop behind the menu
requestAnimationFrame(frame);
addEventListener('visibilitychange', () => { if (document.hidden && G.mode === 'playing') { record(); exitLock(); showPause(); } });

window.__escher = { G, Q, ready, renderer, tick: update, judgeSpeed, startLevel, showHint, input, respawn, launch };
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
