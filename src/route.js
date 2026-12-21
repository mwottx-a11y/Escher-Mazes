// Everything derived from a level's tour (a walk that covers every branch): the route graph
// used for hints, where the sparks lie, and the flight paths. No three.js, so tests share it.
import { nearestTour } from './physics.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const upOf = (t) => [t[3], t[4], t[5]];

// Consecutive tour points are joined, and so are points from different parts of the tour
// that coincide, which is what makes a loop a loop.
export function buildGraph(tour) {
  const n = tour.length, adj = Array.from({ length: n }, () => []);
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (let i = 0; i + 1 < n; i++) { const w = d(tour[i], tour[i + 1]); adj[i].push([i + 1, w]); adj[i + 1].push([i, w]); }
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    const a = tour[i], b = tour[j];
    if (Math.abs(a[0] - b[0]) > 1.3 || Math.abs(a[1] - b[1]) > 1.3 || Math.abs(a[2] - b[2]) > 1.3) continue;
    const w = d(a, b);
    if (w < 1.3 && a[3] * b[3] + a[4] * b[4] + a[5] * b[5] > 0.9) { adj[i].push([j, w]); adj[j].push([i, w]); }
  }
  return adj;
}

// Distances from one node; stops early at the first of `targets`, if given.
export function dijkstra(adj, from, targets) {
  const n = adj.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  dist[from] = 0; let hit = -1;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || dist[u] === Infinity) break;
    if (targets?.has(u)) { hit = u; break; }
    done[u] = 1;
    for (const [v, w] of adj[u]) if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = u; }
  }
  return { dist, prev, hit };
}
export function shortestPath(adj, from, targets) {
  const { prev, hit } = dijkstra(adj, from, targets);
  if (hit < 0) return null;
  const path = []; for (let k = hit; k >= 0; k = prev[k]) path.push(k);
  return path.reverse();
}

// --- flights -------------------------------------------------------------------
// A flight joins two pads by a Hermite curve that leaves and arrives along each pad's own
// "up", rolling the traveller from one gravity to the other on the way. Works both ways.
export function makeFlight(a, b) {
  const pa = a.slice(0, 3), pb = b.slice(0, 3), ua = a.slice(3, 6), ub = b.slice(3, 6);
  const span = len(sub(pb, pa)), k = span * 1.25 + 8;
  const at = (s) => {
    const s2 = s * s, s3 = s2 * s, h0 = 2 * s3 - 3 * s2 + 1, h1 = s3 - 2 * s2 + s, h2 = -2 * s3 + 3 * s2, h3 = s3 - s2;
    return [0, 1, 2].map((i) => h0 * pa[i] + h1 * ua[i] * k + h2 * pb[i] - h3 * ub[i] * k);
  };
  let axis = cross(ua, ub), ang = Math.acos(Math.max(-1, Math.min(1, dot(ua, ub))));
  if (len(axis) < 1e-3) { const d = sub(pb, pa), al = dot(d, ua); axis = cross(ua, d.map((v, i) => v - ua[i] * al)); if (len(axis) < 1e-3) axis = cross(ua, [ua[1], ua[2], ua[0]]); }
  const al = len(axis) || 1; axis = axis.map((v) => v / al);
  const up = (s) => {
    const e = Math.max(0, Math.min(1, (s - 0.12) / 0.76)), th = ang * e * e * (3 - 2 * e), c = Math.cos(th), sn = Math.sin(th), x = cross(axis, ua), d = dot(axis, ua) * (1 - c);
    return ua.map((v, i) => v * c + x[i] * sn + axis[i] * d);
  };
  let length = 0, p = at(0);
  for (let i = 1; i <= 60; i++) { const q = at(i / 60); length += len(sub(q, p)); p = q; }
  return { at, up, length, time: Math.max(2.2, length / 21 + 0.7) };
}

// Is the whole curve clear of masonry? Returns the tightest clearance found, up to `want`.
export function flightClearance(world, f, want = 0.95) {
  let best = want; const q = [0, 0, 0], n = Math.ceil(f.length / 0.5);
  for (let i = 0; i <= n && best > 0.3; i++) {
    const p = f.at(i / n), u = f.up(i / n), c = p.map((v, k) => v + u[k]);
    world.each(c[0] - want, c[1] - want, c[2] - want, c[0] + want, c[1] + want, c[2] + want, (t) => { world.closest(t, c, q); best = Math.min(best, len(sub(c, q))); });
  }
  return best;
}

// --- sparks ----------------------------------------------------------------------
// A trail of small lights along every branch, plus an arc of them along each flight.
export function placeSparks(meta, spacing = 3.4) {
  const out = [], tour = meta.tour; let run = 0;
  const free = (p, d) => out.every((o) => len(sub(o.pos, p)) > d) && meta.items.every((o) => len(sub(o.pos, p)) > 1.8) && len(sub(meta.exit.pos, p)) > 2.5;
  for (let i = 1; i < tour.length; i++) {
    run += len(sub(tour[i], tour[i - 1])); if (run < spacing) continue;
    const u = upOf(tour[i]), p = tour[i].slice(0, 3).map((v, k) => v + u[k] * 1.0);
    if (len(sub(p, meta.spawn.pos)) < 3 || !free(p, spacing * 0.75)) continue;
    out.push({ pos: p, up: u }); run = 0;
  }
  for (const [a, b] of meta.flights || []) {
    const f = makeFlight(tour[a], tour[b]), n = Math.max(5, Math.min(9, Math.round(f.length / 9)));
    for (let i = 1; i <= n; i++) { const s = i / (n + 1), u = f.up(s); out.push({ pos: f.at(s).map((v, k) => v + u[k]), up: u, air: true }); }
  }
  return out;
}
export { nearestTour };
