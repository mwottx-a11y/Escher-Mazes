// What moves: clouds, balloons, birds, drifting solids, and the people of the building,
// who walk its routes under their own gravity. All instanced: a dozen draw calls in total.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/utils/BufferGeometryUtils.js';
import { propMaterial } from './litho.js';

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const C255 = (hex) => [(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255];
// three's colour management would convert these; the shaders work in display colours.
const col = (hex) => { const c = new THREE.Color(), [r, g, b] = C255(hex); c.r = r; c.g = g; c.b = b; return c; };

// Give a geometry a flat colour per face (colourOf gets the face centre). tint = instance-colour share.
export function painted(geo, colourOf, { tint = 0, smooth = false, matrix } = {}) {
  if (matrix) geo.applyMatrix4(matrix);
  const g = geo.index && !smooth ? geo.toNonIndexed() : geo.index ? geo.toNonIndexed() : geo;
  if (!smooth) g.computeVertexNormals();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const p = g.attributes.position, out = new Float32Array(p.count * 4), q = new THREE.Vector3(), m = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    q.set(0, 0, 0); for (let k = 0; k < 3; k++) q.add(m.fromBufferAttribute(p, i + k)); q.multiplyScalar(1 / 3);
    const c = C255(typeof colourOf === 'function' ? colourOf(q) : colourOf);
    for (let k = 0; k < 3; k++) out.set([...c, tint], (i + k) * 4);
  }
  g.setAttribute('color', new THREE.BufferAttribute(out, 4));
  return g;
}
export const merge = (list) => mergeGeometries(list, false);
const at = (x, y, z, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));

let mats;
const materials = () => (mats ||= { flat: propMaterial(), soft: propMaterial({ soft: true }), bird: propMaterial({ flap: true }) });

export function makeLife(meta, cfg, parent) {
  const r = Math.random, C = V(meta.center), R = meta.radius, M = materials(), ticks = [];
  const tmp = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  const clear = (p, d) => { for (let i = 0; i < meta.tour.length; i += 3) { const t = meta.tour[i]; if ((t[0] - p.x) ** 2 + (t[1] - p.y) ** 2 + (t[2] - p.z) ** 2 < d * d) return false; } return true; };
  const place = (min, max, d) => {
    let p;
    for (let k = 0; k < 60; k++) { p = C.clone().addScaledVector(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), min + r() * (max - min)); if (clear(p, d)) break; }
    return p;
  };
  const group = (geo, mat, n) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.userData.own = true; parent.add(m); return m; };

  for (let v = 0; v < 3; v++) {                          // clouds: three shapes, five of each
    const n = 6 + v, puffs = [];
    for (let k = 0; k < n; k++) puffs.push(painted(new THREE.IcosahedronGeometry(1, 2), 0xffffff, { smooth: true, matrix: at((k - n / 2) * 0.95 + r() * 0.4, r() * 0.45, r() * 1.2 - 0.6, 0.85 + r() * 0.7 - Math.abs(k - n / 2) * 0.12) }));
    const m = group(merge(puffs), M.soft, 5);
    const all = Array.from({ length: 5 }, () => {
      const p = place(R * 0.7 + 25, R + 120, 34);
      return { base: p.sub(C), axis: new THREE.Vector3(r() - 0.5, r() + 0.5, r() - 0.5).normalize(), w: (r() - 0.5) * 0.02, rot: new THREE.Quaternion().setFromAxisAngle(Y, r() * 6), size: 3.5 + r() * 5 };
    });
    ticks.push((t) => { all.forEach((c, i) => { s.copy(c.base).applyAxisAngle(c.axis, t * c.w).add(C); m.setMatrixAt(i, tmp.compose(s, c.rot, new THREE.Vector3(c.size, c.size * 0.72, c.size))); }); m.instanceMatrix.needsUpdate = true; });
  }

  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(V);
  for (let v = 0; v < 3; v++) {                          // balloons, each with its own idea of up
    const a = cfg.balloons[v], b = v === 1 ? 0xffffff : cfg.balloons[(v + 1) % 3];
    const geo = merge([
      painted(new THREE.SphereGeometry(1, 24, 12), (p) => (Math.floor((Math.atan2(p.z, p.x) / Math.PI + 1) * 6) % 2 ? a : b), { matrix: at(0, 0, 0, 1, 1.2, 1), smooth: true }),
      painted(new THREE.CylinderGeometry(0.5, 0.2, 0.6, 12, 1, true), a, { matrix: at(0, -1.25, 0) }),
      painted(new THREE.BoxGeometry(0.42, 0.34, 0.42), 0x9a6a44, { matrix: at(0, -1.95, 0) }),
      ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => painted(new THREE.BoxGeometry(0.02, 0.36, 0.02), 0x6b4a34, { matrix: at(x * 0.18, -1.66, z * 0.18) })),
    ]);
    const m = group(geo, M.flat, 3);
    const all = Array.from({ length: 3 }, () => { const up = axes[Math.floor(r() * 7)]; return { up, base: place(R * 0.4 + 12, R + 40, 17), ph: r() * 6, rot: new THREE.Quaternion().setFromUnitVectors(Y, up), size: 2.6 + r() * 2.4 }; });
    ticks.push((t) => { all.forEach((c, i) => { q.copy(c.rot).multiply(new THREE.Quaternion().setFromAxisAngle(Y, t * 0.12 + c.ph)); m.setMatrixAt(i, tmp.compose(s.copy(c.base).addScaledVector(c.up, Math.sin(t * 0.35 + c.ph) * 2.5), q, new THREE.Vector3(c.size, c.size, c.size))); }); m.instanceMatrix.needsUpdate = true; });
  }

  // Escher's solids, faceted in the level's own colours
  const shades = [cfg.balloons[0], cfg.balloons[1], cfg.balloons[2], 0xffffff];
  const tet = new THREE.TetrahedronGeometry(1.2), tet2 = tet.clone().rotateY(Math.PI / 2);
  [new THREE.OctahedronGeometry(1), new THREE.IcosahedronGeometry(1), new THREE.DodecahedronGeometry(1), null].forEach((g, v) => {
    const c = shades[v], geo = g ? painted(g, c) : merge([painted(tet, c), painted(tet2, shades[0])]);
    const m = group(geo, M.flat, 5);
    const all = Array.from({ length: 5 }, () => ({ p: place(R * 0.8 + 18, R + 80, 20), axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), w: 0.1 + r() * 0.3, size: 1.6 + r() * 3.6 }));
    ticks.push((t) => { all.forEach((o, i) => m.setMatrixAt(i, tmp.compose(o.p, q.setFromAxisAngle(o.axis, t * o.w), s.setScalar(o.size)))); m.instanceMatrix.needsUpdate = true; });
  });

  // one pale flock and one dark, flying opposite ways, as in Day and Night
  const tri = (...p) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); return g; };
  cfg.birds.forEach((colour, f) => {
    const wing = (d) => tri(0, 0, -0.3, 0, 0, 0.34, d * 0.62, 0.02, 0.05, 0, 0, -0.3, d * 0.62, 0.02, 0.05, d * 1.25, 0, -0.28);
    const geo = merge([painted(wing(1), colour), painted(wing(-1), colour), painted(tri(0, 0.05, 0.62, 0.09, 0, 0, -0.09, 0, 0, 0.09, 0, 0, 0, 0.03, -0.62, -0.09, 0, 0), colour)]);
    const N = 22, m = group(geo, M.bird, N);
    const n = new THREE.Vector3(r() - 0.5, r() * 0.6 + 0.5, r() - 0.5).normalize(), e1 = new THREE.Vector3(1, 0, 0).cross(n).normalize(), e2 = n.clone().cross(e1);
    const rad = R * (0.6 + 0.3 * f) + 14, w = (f ? -1 : 1) * 9 / rad, lift = (f ? -1 : 1) * R * 0.25;
    const spot = (i, t, o) => { const row = Math.ceil(i / 2), side = i % 2 ? 1 : -1, a = t * w - Math.sign(w) * row * 2.2 / rad, d = rad + side * row * 1.5; return o.copy(C).addScaledVector(e1, Math.cos(a) * d).addScaledVector(e2, Math.sin(a) * d).addScaledVector(n, lift + Math.sin(a * 3 + row * 0.4) * 3); };
    const p = new THREE.Vector3(), nx = new THREE.Vector3(), one = new THREE.Vector3(1.2, 1.2, 1.2);
    ticks.push((t) => { for (let i = 0; i < N; i++) { spot(i, t, p); spot(i, t + 0.2, nx); tmp.lookAt(nx, p, n); q.setFromRotationMatrix(tmp); m.setMatrixAt(i, tmp.compose(p, q, one)); } m.instanceMatrix.needsUpdate = true; });
  });

  return { tick: (t) => ticks.forEach((f) => f(t)) };
}

// --- the people of the building ----------------------------------------------------
// Each strolls back and forth along a stretch of the route. They step aside for nobody and
// need nothing from you, but come close and they hop and lift their hats.
export function makeWalkers(meta, cfg, parent, count = 26) {
  const tour = meta.tour, r = Math.random;
  const skin = [0xf3d3b8, 0xc98f66, 0x8a5a3c];
  const geo = merge([
    painted(new THREE.ConeGeometry(0.36, 1.05, 10), 0xffffff, { tint: 1, matrix: at(0, 0.53, 0) }),
    painted(new THREE.CylinderGeometry(0.13, 0.2, 0.16, 10), 0xfff4dc, { matrix: at(0, 0.98, 0) }),
    painted(new THREE.SphereGeometry(0.17, 12, 8), skin[Math.floor(r() * 3)], { matrix: at(0, 1.16, 0), smooth: true }),
  ]);
  const hatGeo = merge([
    painted(new THREE.CylinderGeometry(0.3, 0.3, 0.035, 14), 0xd8d0e8, { tint: 1 }),
    painted(new THREE.ConeGeometry(0.19, 0.42, 12), 0xffffff, { tint: 1, matrix: at(0, 0.2, 0) }),
  ]);
  const body = new THREE.InstancedMesh(geo, materials().flat, count), hats = new THREE.InstancedMesh(hatGeo, materials().flat, count);
  const cloaks = [...cfg.balloons, 0xffffff, 0x3a3560], people = [];
  for (let i = 0; i < count; i++) {
    const c = col(cloaks[i % cloaks.length]), h = col(cloaks[(i * 2 + 1) % cloaks.length]);
    body.setColorAt(i, c); hats.setColorAt(i, h);
    const span = 14 + Math.floor(r() * 30), a = Math.floor(6 + (i + r() * 0.8) / count * (tour.length - span - 8));
    people.push({ a, b: a + span, i: a + r() * span, dir: r() < 0.5 ? 1 : -1, side: (r() < 0.5 ? 1 : -1) * (0.7 + r() * 0.45), speed: 0.9 + r() * 0.7, size: 0.92 + r() * 0.35, hop: 0, met: false, pos: V(tour[a]), up: V(tour[a].slice(3)), f: new THREE.Vector3(1, 0, 0) });
  }
  for (const m of [body, hats]) { m.frustumCulled = false; m.userData.own = true; parent.add(m); }
  const tmp = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), side = new THREE.Vector3(), z = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3();
  function tick(t, dt, eye, onMeet) {
    people.forEach((w, k) => {
      const dNear = eye ? w.pos.distanceTo(eye) : 99;
      if (w.hop > 0) w.hop -= dt; else {
        const i0 = Math.floor(w.i), i1 = Math.min(tour.length - 1, i0 + 1), A = tour[i0], B = tour[i1];
        const seg = Math.max(0.15, Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]));
        w.i += w.dir * w.speed * dt / seg;
        if (w.i >= w.b) { w.i = w.b - 0.001; w.dir = -1; } else if (w.i <= w.a) { w.i = w.a; w.dir = 1; }
      }
      const i = Math.floor(w.i), fr = w.i - i, A = tour[i], B = tour[Math.min(tour.length - 1, i + 1)];
      a.fromArray(A); b.fromArray(B); p.lerpVectors(a, b, fr);
      up.set(A[3], A[4], A[5]).lerp(z.set(B[3], B[4], B[5]), fr).normalize();
      z.subVectors(b, a).addScaledVector(up, -z.dot(up)); if (z.lengthSq() > 1e-4) w.f.lerp(z.normalize().multiplyScalar(w.dir), Math.min(1, dt * 5));
      w.f.addScaledVector(up, -w.f.dot(up)); if (w.f.lengthSq() < 1e-3) w.f.set(up.y, up.z, up.x).cross(up); w.f.normalize();
      side.crossVectors(up, w.f).normalize();
      p.addScaledVector(side, w.side * w.dir); w.pos.copy(p); w.up.copy(up);
      const hop = w.hop > 0 ? Math.abs(Math.sin(w.hop * 7)) * 0.32 : Math.abs(Math.sin(t * 5.2 * w.speed + k)) * 0.05;
      tmp.makeBasis(side, up, w.f); q.setFromRotationMatrix(tmp); sc.setScalar(w.size);
      p.addScaledVector(up, hop); body.setMatrixAt(k, tmp.compose(p, q, sc));
      p.addScaledVector(up, (1.3 + (w.hop > 0 ? 0.28 + hop * 0.5 : 0)) * w.size); hats.setMatrixAt(k, tmp.compose(p, q, sc));
      if (dNear < 2.6 && w.hop <= 0 && !(w.rest > t) && eye) { w.hop = 1.35; w.rest = t + 9; onMeet?.(w, !w.met); w.met = true; }
    });
    body.instanceMatrix.needsUpdate = hats.instanceMatrix.needsUpdate = true;
  }
  return { tick, people };
}
