// Finds flight paths for each built level and writes them into assets/<level>.json.
// A good flight starts and ends under open sky, saves a long walk, changes which way is
// down if it can, and never touches masonry.   node blender/flights.mjs [level ...]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { TriWorld } from '../src/collide.js';
import { LEVELS } from '../src/levels.js';
import { buildGraph, dijkstra, makeFlight, flightClearance, upOf } from '../src/route.js';

const want = 4, only = process.argv.slice(2);
for (const { file } of LEVELS) {
  if (only.length && !only.includes(file)) continue;
  const url = new URL(`../assets/${file}.json`, import.meta.url), meta = JSON.parse(fs.readFileSync(url));
  const raw = zlib.gunzipSync(fs.readFileSync(new URL(`../assets/${file}.col`, import.meta.url)));
  const world = new TriWorld(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const { tour } = meta, dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // pads: flat, open to the sky, spread out, and not under anyone's feet at the start
  const pads = [];
  tour.forEach((t, i) => {
    if (Math.max(...upOf(t).map(Math.abs)) < 0.999 || dist(t, meta.spawn.pos) < 5 || dist(t, meta.exit.pos) < 7) return;
    if (meta.items.some((m) => dist(m.pos, t) < 4) || pads.some((p) => dist(tour[p], t) < 3)) return;
    if (world.raycast([0, 1, 2].map((k) => t[k] + t[k + 3] * 0.5), upOf(t), 12)) return;
    pads.push(i);
  });
  const adj = buildGraph(tour), cand = [];
  for (let x = 0; x < pads.length; x++) {
    const walk = dijkstra(adj, pads[x]).dist;
    for (let y = x + 1; y < pads.length; y++) {
      const a = tour[pads[x]], b = tour[pads[y]], d = dist(a, b); if (d < 20 || d > 95) continue;
      const turn = 1 - (a[3] * b[3] + a[4] * b[4] + a[5] * b[5]);
      cand.push({ a: pads[x], b: pads[y], score: Math.min(walk[pads[y]], 260) + turn * 60 + d * 0.5 });
    }
  }
  cand.sort((p, q) => q.score - p.score);
  const used = [], flights = []; let tried = 0;
  for (const apart of [16, 9]) for (const c of cand) {          // spread the pads out; settle for closer if need be
    if (flights.length === want) break;
    if (used.some((u) => dist(tour[u], tour[c.a]) < apart || dist(tour[u], tour[c.b]) < apart)) continue;
    tried++;
    if (flightClearance(world, makeFlight(tour[c.a], tour[c.b])) < 0.9) continue;
    flights.push([c.a, c.b]); used.push(c.a, c.b);
  }
  meta.flights = flights; fs.writeFileSync(url, JSON.stringify(meta));
  console.log(`${file}: ${pads.length} pads, ${cand.length} candidates, ${tried} tried, ${flights.length} flights: ` + flights.map(([a, b]) => `${Math.round(dist(tour[a], tour[b]))} m`).join(', '));
}
