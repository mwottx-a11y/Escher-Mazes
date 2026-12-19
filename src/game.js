import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { TriWorld } from './collide.js';
import { LEVELS } from './levels.js';
import { makePlayer, placePlayer, stepPlayer, nearestTour, EYE, SPEED } from './physics.js';
import { lithoMaterial, waterMaterial } from './litho.js';
import { Sound } from './audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const coarse = matchMedia('(pointer: coarse)').matches;
if (coarse) document.body.classList.add('touch');
const isTouch = () => document.body.classList.contains('touch');
const dpr = window.devicePixelRatio || 1;
// Quality steps down by itself if the device cannot keep up (never back up, to avoid flicker).
const Q = { scale: Math.min(dpr, coarse ? 1.5 : 2), acc: 0, n: 0, fov: 78 };
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !(coarse && dpr >= 2), powerPreference: 'high-performance' });
renderer.setPixelRatio(Q.scale);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(78, 1, 0.08, 900);
scene.add(camera);
scene.add(new THREE.AmbientLight(0xffffff, 2.4));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(0.45, 0.8, 0.4); scene.add(sun);
const sound = new Sound();
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);

// --- sky: fixed to the world, so it tilts when you do ------------------------
const skyGeo = new THREE.SphereGeometry(600, 32, 20);
skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(skyGeo.attributes.position.count * 3), 3));
const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
sky.renderOrder = -10; scene.add(sky);
function paintSky(top, bottom) {
  const a = new THREE.Color(top), b = new THREE.Color(bottom), c = new THREE.Color();
  const p = skyGeo.attributes.position, col = skyGeo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const t = Math.pow(THREE.MathUtils.clamp(p.getY(i) / 600 * 0.5 + 0.5, 0, 1), 0.8);
    c.copy(b).lerp(a, t); col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

// --- state -------------------------------------------------------------------
const world = new THREE.Group(); scene.add(world);
const G = {
  mode: 'menu', idx: -1, cfg: null, meta: null, tri: null, mats: [],
  pl: makePlayer(), qb: new THREE.Quaternion(), prevUp: new THREE.Vector3(0, 1, 0), yaw: 0, pitch: 0,
  left: new Set(), itemObjs: [], exitObj: null, stars: [],
  time: 0, turns: 0, hints: 0, wasBend: false, hintT: 0, hintPts: null, hintLen: 0,
  lastStep: 0, exitWarned: false, locked: false, bob: 0, t: 0, safe: null, safeT: 0, fade: 0, loading: false,
};
const save = (() => { try { return JSON.parse(localStorage.getItem('escher-mazes-2')) || {}; } catch { return {}; } })();
save.unlocked ??= 0; save.best ??= {};
const persist = () => { try { localStorage.setItem('escher-mazes-2', JSON.stringify(save)); } catch { /* private mode */ } };
const input = { keys: new Set(), jump: false, moveX: 0, moveY: 0 };
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);
const qYaw = new THREE.Quaternion(), qPitch = new THREE.Quaternion(), qT = new THREE.Quaternion(), tmpV = new THREE.Vector3();

// --- props -------------------------------------------------------------------
const gold = new THREE.MeshLambertMaterial({ color: 0xe0a528, emissive: 0x8a5a08, emissiveIntensity: 0.9 });
function makeTribar() {
  const g = new THREE.Group(), box = (x, y, z, sx, sy, sz) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), gold); m.position.set(x, y, z); g.add(m);
  };
  box(0, -0.27, -0.27, 0.68, 0.14, 0.14); box(0.27, 0, -0.27, 0.14, 0.68, 0.14); box(0.27, 0.27, 0, 0.14, 0.14, 0.68);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.014, 6, 40), new THREE.MeshBasicMaterial({ color: 0xe0a528 }));
  g.add(halo); g.userData.halo = halo;
  return g;
}
function makeExit() {
  const g = new THREE.Group();
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 20), new THREE.MeshLambertMaterial({ color: 0x2a241c, emissive: 0xffffff, emissiveIntensity: 0 }));
  g.add(core);
  const rings = [0.78, 0.92, 1.06].map((r, i) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.03, 8, 48), new THREE.MeshLambertMaterial({ color: 0x2a241c, emissive: 0xe0a528, emissiveIntensity: 0 }));
    m.rotation.set(i * 1.1, i * 0.7, 0); g.add(m); return m;
  });
  g.userData = { core, rings };
  return g;
}
const hintMat = new THREE.MeshBasicMaterial({ color: 0xf0a020, transparent: true, opacity: 0.95 });
const hintDots = Array.from({ length: 60 }, () => new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), hintMat));

function makeStars(meta, cfg) {
  const out = [], r = Math.random;
  const mat = new THREE.MeshLambertMaterial({ color: cfg.paper, flatShading: true });
  const line = new THREE.LineBasicMaterial({ color: cfg.ink });
  const geos = [new THREE.OctahedronGeometry(1), new THREE.IcosahedronGeometry(1), new THREE.DodecahedronGeometry(1), new THREE.TetrahedronGeometry(1.2)];
  for (let i = 0; i < 22; i++) {
    const g = new THREE.Group(), geo = geos[i % geos.length], parts = i % geos.length === 3 ? [0, Math.PI / 2] : [0];
    for (const rot of parts) { // two tetrahedra make Escher's stellated octahedron
      const m = new THREE.Mesh(geo, mat), e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), line);
      m.rotation.y = rot; e.rotation.y = rot; g.add(m, e);
    }
    const dir = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    g.position.copy(V(meta.center)).addScaledVector(dir, meta.radius + 25 + r() * 50);
    g.scale.setScalar(2 + r() * 5);
    g.userData.spin = new THREE.Vector3(r() - 0.5, r() - 0.5, 0).multiplyScalar(0.4);
    world.add(g); out.push(g);
  }
  return out;
}

// --- loading -----------------------------------------------------------------
const cache = new Map(), gltfLoader = new GLTFLoader(), texLoader = new THREE.TextureLoader();
function fetchLevel(i) {
  if (cache.has(i)) return cache.get(i);
  const base = `assets/${LEVELS[i].file}`;
  const p = (async () => {
    const [meta, bin, gltf] = await Promise.all([
      fetch(base + '.json').then((r) => r.json()),
      fetch(base + '.col.bin').then((r) => r.arrayBuffer()),
      gltfLoader.loadAsync(base + '.glb'),
    ]);
    let ao = null;
    if (meta.ao) {
      ao = await texLoader.loadAsync(base + '.ao.jpg').catch(() => null);
      if (ao) { ao.flipY = false; ao.colorSpace = THREE.NoColorSpace; ao.anisotropy = 4; ao.needsUpdate = true; }
    }
    return { meta, tri: new TriWorld(bin), model: gltf.scene, ao };
  })();
  cache.set(i, p);
  p.catch(() => cache.delete(i));
  return p;
}

async function loadLevel(i) {
  G.loading = true;
  const cfg = LEVELS[i], data = await fetchLevel(i);
  world.clear();
  const litho = lithoMaterial(cfg, data.ao), water = waterMaterial(cfg);
  data.model.traverse((o) => { if (o.isMesh) {
    const c1 = o.geometry.getAttribute('color_1'); if (c1) o.geometry.setAttribute('color', c1); /* Blender exports the tint as the second colour set */
    o.material = /water/i.test(o.name) || /water/i.test(o.parent?.name || '') ? water : litho; o.frustumCulled = false; } });
  world.add(data.model);
  Object.assign(G, { idx: i, cfg, meta: data.meta, tri: data.tri, mats: [litho, water], water });
  renderer.setClearColor(cfg.fog); paintSky(cfg.sky[0], cfg.sky[1]);
  scene.fog = new THREE.FogExp2(cfg.fog, cfg.dens);

  G.itemObjs = data.meta.items.map((it) => { const k = makeTribar(); k.position.copy(V(it.pos)); world.add(k); return k; });
  G.left = new Set(data.meta.items.map((_, k) => k));
  G.exitObj = makeExit(); G.exitObj.position.copy(V(data.meta.exit.pos)); world.add(G.exitObj);
  for (const d of hintDots) { d.visible = false; world.add(d); }
  G.stars = makeStars(data.meta, cfg);

  const sp = data.meta.spawn;
  placePlayer(G.pl, sp.pos, sp.up);
  const f = V(sp.fwd), u = V(sp.up), rt = new THREE.Vector3().crossVectors(f, u);
  G.qb.setFromRotationMatrix(new THREE.Matrix4().makeBasis(rt, u, f.clone().negate()));
  G.prevUp.copy(u); G.yaw = 0; G.pitch = 0;
  Object.assign(G, { time: 0, turns: 0, hints: 0, hintT: 0, lastStep: 0, exitWarned: false, wasBend: false, fade: 0, safeT: 0 });
  G.safe = { pos: sp.pos.slice(), up: sp.up.slice(), qb: G.qb.clone(), yaw: 0 };
  G.pl.walked = 0; G.loading = false;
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
  $('time').textContent = fmt(G.time);
}
const ROMAN = ['I', 'II', 'III', 'IV', 'V'];

// --- overlay screens -----------------------------------------------------------
const overlay = $('overlay'), card = $('card');
function show(html) { card.innerHTML = html; overlay.hidden = false; card.querySelector('button:not([disabled])')?.focus(); }
function hideOverlay() { overlay.hidden = true; }
const keysHtml = `<div class="keys">
  <b>W A S D</b><span>walk (Shift to run)</span><b>Mouse / ← →</b><span>look around</span>
  <b>Space</b><span>jump</span><b>H</b><span>show the way for a moment</span>
  <b>R</b><span>return to the path</span><b>M · Esc</b><span>mute · pause</span></div>`;
const touchHtml = `<div class="keys">
  <b>Left thumb</b><span>drag anywhere to walk</span><b>Right thumb</b><span>drag to look around</span>
  <b>Hint</b><span>shows the way for a moment</span></div>
  <p class="fine">Tip: add this page to your home screen to play full-screen.</p>`;
const controlsHtml = () => (isTouch() ? touchHtml : keysHtml);

function showMenu() {
  G.mode = 'menu'; $('hud').hidden = true;
  const chips = LEVELS.map((l, i) => `<button class="small" data-level="${i}" ${i > save.unlocked ? 'disabled' : ''}>${ROMAN[i]} · ${l.name}${save.best[i] ? ' · ' + fmt(save.best[i]) : ''}</button>`).join('');
  show(`<h1>Escher<br>Mazes</h1><p class="sub">three impossible buildings, after M.C. Escher</p>
    <p>Wander castles, aqueducts and bridges where no surface is only a wall. Where the stone is striped, keep walking: the world turns to put it under your feet. Find the golden tribars, then the sphere.</p>
    <div class="rule"></div>
    <button data-level="${Math.min(save.unlocked, LEVELS.length - 1)}">${save.unlocked ? 'Continue' : 'Enter'}</button>
    <div class="levels">${chips}</div>${controlsHtml()}`);
}
function showPause() {
  if (G.mode !== 'playing') return;
  G.mode = 'paused';
  show(`<h2>Paused</h2><p class="sub">${G.cfg.name}</p>
    <button data-act="resume">Resume</button><br>
    <button class="small" data-act="back">Return to the path</button><button class="small" data-act="restart">Restart</button><button class="small" data-act="menu">Menu</button>${controlsHtml()}`);
}
function showComplete() {
  G.mode = 'complete'; sound.win(); exitLock();
  const i = G.idx, best = save.best[i], isBest = !best || G.time < best;
  if (isBest) save.best[i] = G.time;
  save.unlocked = Math.max(save.unlocked, Math.min(i + 1, LEVELS.length - 1)); persist();
  const stats = `<div class="stats"><div><b>${fmt(G.time)}</b><span>time${isBest && best ? ' · best' : ''}</span></div>
    <div><b>${G.turns}</b><span>world turns</span></div><div><b>${G.hints}</b><span>hints</span></div></div>`;
  if (i + 1 < LEVELS.length) {
    show(`<h2>${G.cfg.name}</h2><p class="sub">explored</p>${stats}<div class="rule"></div>
      <button data-level="${i + 1}">Next: ${LEVELS[i + 1].name}</button><br><button class="small" data-level="${i}">Walk it again</button><button class="small" data-act="menu">Menu</button>`);
  } else {
    show(`<h1>Fin</h1><p class="sub">you have walked all three impossible buildings</p>${stats}
      <p>“He who wonders discovers that this in itself is wonder.”</p><div class="rule"></div>
      <button data-act="menu">Back to the gallery</button>`);
  }
}

async function startLevel(i) {
  sound.start(); lock();
  show(`<h2>${LEVELS[i].name}</h2><p class="sub">drawing the building…</p>`);
  try { await loadLevel(i); } catch (e) {
    show(`<h2>Could not load</h2><p>${LEVELS[i].name} did not download. Check your connection and try again.</p><button data-level="${i}">Retry</button><button class="small" data-act="menu">Menu</button>`);
    G.loading = false; return;
  }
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
  if (a === 'resume') { hideOverlay(); G.mode = 'playing'; lock(); }
  else if (a === 'back') { hideOverlay(); G.mode = 'playing'; lock(); respawn(); }
  else if (a === 'restart') startLevel(G.idx);
  else if (a === 'menu') { exitLock(); showMenu(); }
  else if (a === 'pause') { exitLock(); showPause(); }
  else if (a === 'jump') input.jump = true;
  else if (a === 'hint') showHint();
}

// --- actions -------------------------------------------------------------------
function respawn() {
  const s = G.safe;
  placePlayer(G.pl, s.pos, s.up); G.qb.copy(s.qb); G.prevUp.copy(V(s.up)); G.yaw = s.yaw; G.pitch = 0; G.fade = 1;
}
function showHint() {
  if (G.mode !== 'playing') return;
  const tour = G.meta.tour, here = nearestTour(tour, G.pl.pos, G.pl.up, 12);
  if (here < 0) { toast('You are off the path. Press R to return to it.'); return; }
  const targets = G.left.size ? [...G.left].map((k) => G.meta.items[k].tour) : [G.meta.exit.tour];
  const goal = targets.reduce((a, b) => (Math.abs(b - here) < Math.abs(a - here) ? b : a));
  const dir = Math.sign(goal - here) || 1, pts = [];
  for (let i = here; i !== goal + dir && pts.length < 70; i += dir) pts.push(tour[i].slice(0, 3).map((v, k) => v + tour[i][k + 3] * 0.9));
  if (pts.length < 2) pts.push(pts[0].map((v, k) => v + tour[here][k + 3] * 0.6));
  G.hintPts = pts; G.hintLen = 0;
  for (let i = 1; i < pts.length; i++) G.hintLen += Math.hypot(...pts[i].map((v, k) => v - pts[i - 1][k]));
  G.hintT = 9; G.hints++; sound.hint();
}

// --- input ---------------------------------------------------------------------
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  input.keys.add(e.code);
  if (G.mode === 'playing') {
    if (e.code === 'Space') { input.jump = true; e.preventDefault(); }
    if (e.code === 'KeyH') showHint();
    if (e.code === 'KeyR') respawn();
    if (e.code === 'KeyP' || (e.code === 'Escape' && !G.locked)) showPause();
    if (e.code.startsWith('Arrow')) e.preventDefault();
  } else if (G.mode === 'paused' && (e.code === 'KeyP' || e.code === 'Escape')) act('resume');
  if (e.code === 'KeyM') toast(sound.toggleMute() ? 'Sound off' : 'Sound on', 1200);
});
addEventListener('keyup', (e) => input.keys.delete(e.code));
const stick = $('stick'), knob = $('knob'), STICK = 54;
let moveId = null;
addEventListener('blur', () => { input.keys.clear(); input.moveX = input.moveY = 0; moveId = null; stick.hidden = true; });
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
function look(dx, dy) { G.yaw -= dx; G.pitch = THREE.MathUtils.clamp(G.pitch - dy, -1.45, 1.45); }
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
      if (len > STICK) { dx *= STICK / len; dy *= STICK / len; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const dead = len < 9 ? 0 : 1;
      input.moveX = dead * dx / STICK; input.moveY = dead * dy / STICK;
    } else if (G.mode === 'playing') look((t.clientX - s.x) * 0.0052, (t.clientY - s.y) * 0.0052);
    s.x = t.clientX; s.y = t.clientY;
  }
}, { passive: false });
const touchEnd = (e) => {
  for (const t of e.changedTouches) {
    const s = touches.get(t.identifier); if (!s) continue;
    if (s.move) { input.moveX = input.moveY = 0; moveId = null; stick.hidden = true; }
    touches.delete(t.identifier);
  }
};
canvas.addEventListener('touchend', touchEnd); canvas.addEventListener('touchcancel', touchEnd);
$('touch').addEventListener('pointerdown', (e) => { const b = e.target.closest('button'); if (b) { e.preventDefault(); act(b.dataset.act); } });
addEventListener('contextmenu', (e) => e.preventDefault());

// --- simulation ------------------------------------------------------------------
const fwd = new THREE.Vector3(), right = new THREE.Vector3();
function carryUp() {
  // Parallel-transport the view frame whenever "up" moves, so the world rolls smoothly.
  const u = V(G.pl.up);
  if (u.distanceToSquared(G.prevUp) > 1e-12) { G.qb.premultiply(qT.setFromUnitVectors(G.prevUp, u)).normalize(); G.prevUp.copy(u); }
}
function update(dt) {
  const { pl, meta } = G, k = input.keys;
  G.time += dt;
  G.yaw += ((k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0)) * 2.2 * dt;
  let mx = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) + input.moveX;
  let mz = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - input.moveY;
  const len = Math.hypot(mx, mz); if (len > 1) { mx /= len; mz /= len; }
  qT.copy(G.qb).multiply(qYaw.setFromAxisAngle(UP, G.yaw));
  fwd.set(0, 0, -1).applyQuaternion(qT); right.set(1, 0, 0).applyQuaternion(qT);
  const wish = [0, 1, 2].map((i) => fwd.getComponent(i) * mz + right.getComponent(i) * mx);
  const run = k.has('ShiftLeft') || k.has('ShiftRight');
  stepPlayer(pl, G.tri, { wish, jump: input.jump, speed: run ? SPEED * 1.5 : SPEED }, dt);
  input.jump = false;
  carryUp();

  if (pl.onBend && !G.wasBend) { sound.flip(); buzz(25); }
  if (!pl.onBend && G.wasBend && pl.grounded) {
    G.turns++;
    if (G.idx === 0 && G.turns === 1) toast('The wall is your floor now. Look back at where you came from.', 6000);
  }
  G.wasBend = pl.onBend;
  if (pl.landed) { sound.land(pl.landed * 4); pl.landed = 0; }
  if (pl.walked - G.lastStep > 2.3) { G.lastStep = pl.walked; sound.step(); }

  // remember the last good footing on the path; fall too long and you are put back there
  G.safeT -= dt;
  if (pl.grounded && !pl.onBend && G.safeT <= 0) {
    G.safeT = 0.4;
    const i = nearestTour(meta.tour, pl.pos, pl.up, 2.2);
    if (i >= 0) G.safe = { pos: meta.tour[i].slice(0, 3), up: meta.tour[i].slice(3), qb: G.qb.clone(), yaw: G.yaw };
  }
  if (pl.air > 2.3) { respawn(); toast('Even here, falling ends somewhere.', 2500); }
  G.fade = Math.max(0, G.fade - dt * 1.6);

  // pickups
  const eye = pl.pos.map((v, i) => v + pl.up[i] * 1.3);
  const near = (p, d) => Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]) < d;
  for (const j of G.left) if (near(meta.items[j].pos, 1.5)) {
    G.left.delete(j); G.itemObjs[j].visible = false; sound.key(); buzz([15, 40, 15]); updateHud();
    toast(G.left.size ? `Tribar found. ${G.left.size} more somewhere in the building.` : 'All tribars found. The sphere is awake: find it.', 3500);
  }
  if (near(meta.exit.pos, 1.7)) {
    if (!G.left.size) showComplete();
    else if (!G.exitWarned) { G.exitWarned = true; sound.deny(); toast(`The sphere sleeps. ${G.left.size} tribar${G.left.size > 1 ? 's' : ''} still to find.`); }
  } else G.exitWarned = false;
  if (Math.floor(G.time) !== Math.floor(G.time - dt)) updateHud();
}

function animate(dt) {
  const t = (G.t += dt);
  if (!G.meta) return;
  for (const k of G.itemObjs) { k.rotation.set(t * 0.7, t * 1.1, 0); k.userData.halo.rotation.set(t * 1.3, 0, t); }
  for (const s of G.stars) { s.rotation.x += s.userData.spin.x * dt; s.rotation.y += s.userData.spin.y * dt; }
  if (G.water) G.water.uniforms.time.value = t;
  if (G.exitObj) {
    const u = G.exitObj.userData, awake = G.left.size === 0, sp = awake ? 2.2 : 0.35;
    u.rings.forEach((r, i) => { r.rotation.x += dt * sp * (1 + i * 0.3); r.rotation.y += dt * sp * 0.7; r.material.emissiveIntensity = awake ? 1.2 : 0; });
    u.core.material.emissiveIntensity = awake ? 0.85 + Math.sin(t * 4) * 0.15 : 0;
  }
  if (G.hintT > 0) { // a stream of motes flowing along the route
    G.hintT -= dt;
    const pts = G.hintPts, spacing = 0.7, flow = (t * 2.4) % spacing;
    hintMat.opacity = Math.min(1, G.hintT);
    hintDots.forEach((dot, i) => {
      let s = i * spacing + flow;
      dot.visible = s < G.hintLen && G.hintT > 0;
      if (!dot.visible) return;
      for (let j = 1; j < pts.length; j++) {
        const seg = Math.hypot(...pts[j].map((v, k) => v - pts[j - 1][k]));
        if (s <= seg) { dot.position.set(...pts[j - 1].map((v, k) => v + (pts[j][k] - v) * (s / Math.max(seg, 1e-6)))); break; }
        s -= seg;
      }
    });
  } else if (hintDots[0].visible) hintDots.forEach((d) => { d.visible = false; });
}

// --- rendering -------------------------------------------------------------------
function render() {
  if (!G.meta) { renderer.clear(); return; }
  const { pl, meta } = G;
  if (G.mode === 'menu' || G.view) {
    // a slow flight round the building behind the menu
    const a = G.view ? G.view.a : G.t * 0.07, R = meta.radius * (G.view ? G.view.d : 0.95) + 14, c = V(meta.center);
    camera.position.set(c.x + Math.cos(a) * R, c.y + meta.radius * (G.view ? G.view.h : 0.3), c.z + Math.sin(a) * R);
    camera.up.set(0, 1, 0); camera.lookAt(c); camera.fov = 60;
  } else {
    qYaw.setFromAxisAngle(UP, G.yaw); qPitch.setFromAxisAngle(RIGHT, G.pitch);
    camera.quaternion.copy(G.qb).multiply(qYaw).multiply(qPitch);
    const bob = pl.grounded ? Math.sin(pl.walked * 2.7) * 0.035 : 0;
    G.bob += (bob - G.bob) * 0.3;
    camera.position.copy(V(pl.pos)).addScaledVector(tmpV.set(0, 1, 0).applyQuaternion(G.qb), EYE + G.bob);
    camera.fov = Q.fov + (pl.onBend ? 5 : 0) * 0 + G.fovKick;
  }
  G.fovKick += ((pl.onBend ? 7 : 0) - G.fovKick) * 0.08;
  camera.updateProjectionMatrix();
  sky.position.copy(camera.position);
  G.mats[0].uniforms.eye.value.copy(camera.position);
  renderer.render(scene, camera);
  $('flash').style.opacity = G.fade > 0 ? G.fade : '';
}
G.fovKick = 0;

const safe = { t: 0, r: 0 };
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  const aspect = innerWidth / innerHeight;
  camera.aspect = aspect;
  // In portrait keep a usable horizontal view instead of a keyhole.
  Q.fov = aspect >= 1 ? 78 : Math.min(104, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(33)) / aspect)));
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 250)); resize();
function lowerQuality() {
  if (Q.scale <= 0.75) return;
  Q.scale = Math.max(0.75, Q.scale * 0.8); renderer.setPixelRatio(Q.scale); resize();
}

let last = performance.now();
function frame(now) {
  const raw = (now - last) / 1000, dt = Math.min(0.05, raw); last = now;
  if (G.mode === 'playing' && raw < 0.5 && G.time > 1.5) {
    Q.acc += raw;
    if (++Q.n >= 50) { if (Q.acc / Q.n > 1 / 36) lowerQuality(); Q.acc = Q.n = 0; }
  }
  if (G.mode === 'playing' && !G.loading) update(dt);
  animate(dt);
  if (!G.loading) render();
  requestAnimationFrame(frame);
}

showMenu();
const ready = loadLevel(0).catch(() => {});      // the backdrop behind the menu
requestAnimationFrame(frame);
addEventListener('visibilitychange', () => { if (document.hidden && G.mode === 'playing') { exitLock(); showPause(); } });

window.__escher = { G, ready, tick: update, startLevel, showHint, input, respawn };
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
