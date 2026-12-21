// Walks the guided tour of every level through the real collision physics, so a
// level only passes if every treasure and the exit can actually be reached on foot.
// Run with: npm test   (one process per level), or node test/world.test.mjs <level>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeFlight, flightClearance, placeSparks } from '../src/route.js';
import { TriWorld } from '../src/collide.js';
import { makePlayer, placePlayer, stepPlayer, SPEED } from '../src/physics.js';
import { LEVELS } from '../src/levels.js';

const only = process.argv[2];
if (!only) {                                   // run the levels side by side
  const codes = await Promise.all(LEVELS.map((l) => new Promise((done) => spawn(process.execPath, [fileURLToPath(import.meta.url), l.file], { stdio: 'inherit' }).on('close', done))));
  if (codes.some((c) => c !== 0)) process.exit(1);
  console.log('every level can be walked, run and flown from start to finish');
}
for (const cfg of LEVELS.filter((l) => l.file === only)) {
  const b = zlib.gunzipSync(fs.readFileSync(new URL(`../assets/${cfg.file}.col`, import.meta.url)));
  const world = new TriWorld(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const meta = JSON.parse(fs.readFileSync(new URL(`../assets/${cfg.file}.json`, import.meta.url)));
  const dist = (a, p) => Math.hypot(a[0] - p[0], a[1] - p[1], a[2] - p[2]);
  // Walk the whole tour at the ordinary pace, then again at the fastest a player can go.
  function walk(speed) {
    const pl = makePlayer(); placePlayer(pl, meta.spawn.pos, meta.spawn.up);
    const left = new Set(meta.items.map((_, i) => i)), sparks = new Set(placeSparks(meta).filter((s) => !s.air));
    const total = sparks.size; let time = 0, maxTilt = 0, exit = false;
    for (let i = 1; i < meta.tour.length; i++) {
      const target = meta.tour[i]; let t = 0;
      while (dist(target, pl.pos) > 0.85) {
        const w = [0, 1, 2].map((k) => target[k] - pl.pos[k]); const l = Math.hypot(...w) || 1;
        stepPlayer(pl, world, { wish: w.map((v) => v / l), jump: false, speed }, 1 / 60);
        t += 1 / 60; time += 1 / 60;
        maxTilt = Math.max(maxTilt, 1 - Math.max(...pl.up.map(Math.abs)));
        const eye = pl.pos.map((v, k) => v + pl.up[k] * 1.1);
        for (const j of left) if (dist(meta.items[j].pos, eye) < 1.6) left.delete(j);
        for (const s of sparks) if (dist(s.pos, eye) < 1.35) sparks.delete(s);
        if (!left.size && dist(meta.exit.pos, eye) < 1.8) exit = true;
        assert.ok(t < 8, `${cfg.name} at ${speed} m/s: stuck before tour point ${i} at ${pl.pos.map((v) => v.toFixed(1))} (target ${target.slice(0, 3)}), up=${pl.up.map((v) => v.toFixed(2))} grounded=${pl.grounded}`);
      }
    }
    assert.ok(exit, `${cfg.name}: tour ended without finishing (${left.size} treasures left)`);
    assert.equal(sparks.size, 0, `${cfg.name} at ${speed} m/s: ${sparks.size} of ${total} sparks out of reach`);
    assert.ok(maxTilt > 0.2, 'gravity actually turned');
    return { time, total };
  }
  const { time, total } = walk(SPEED), fast = walk(12);
  // flights: clear of masonry, and you land on your feet at both ends
  assert.ok(meta.flights.length >= 3, `${cfg.name}: only ${meta.flights.length} flights`);
  for (const [a, b] of meta.flights) {
    const f = makeFlight(meta.tour[a], meta.tour[b]);
    assert.ok(flightClearance(world, f) >= 0.89, `${cfg.name}: flight ${a}-${b} clips masonry`);
    for (const s of [0, 1]) {
      const p = makePlayer(), up = f.up(s).map(Math.round), end = f.at(s); placePlayer(p, end, up);
      for (let k = 0; k < 60; k++) stepPlayer(p, world, { wish: [0, 0, 0], jump: false }, 1 / 60);
      assert.ok(p.grounded && dist(p.pos, end) < 0.5, `${cfg.name}: flight ${a}-${b} does not land`);
    }
  }
  // the parasol: a held jump falls slowly
  const g = makePlayer(); const pad = meta.tour[meta.flights[0][0]]; placePlayer(g, pad.slice(0, 3).map((v, i) => v + pad[i + 3] * 6), pad.slice(3)); g.grounded = false;
  let fall = 0; while (!g.grounded && fall < 6) { stepPlayer(g, world, { wish: [0, 0, 0], jump: false, glide: true }, 1 / 60); fall += 1 / 60; }
  assert.ok(fall > 1.6 && fall < 4, `glide took ${fall.toFixed(2)} s from 6 m`);
  // free exploration: the route must contain real loops, not just out-and-back spurs.
  // Merge coincident tour points, then count independent cycles (edges - nodes + 1).
  const tour = meta.tour, id = new Int32Array(tour.length).fill(-1); let nodes = 0;
  for (let i = 0; i < tour.length; i++) {
    for (let j = 0; j < i && id[i] < 0; j++) if (dist(tour[i], tour[j]) < 0.5 && tour[i][3] * tour[j][3] + tour[i][4] * tour[j][4] + tour[i][5] * tour[j][5] > 0.9) id[i] = id[j];
    if (id[i] < 0) id[i] = nodes++;
  }
  const edges = new Set();
  for (let i = 0; i + 1 < tour.length; i++) if (id[i] !== id[i + 1]) edges.add(Math.min(id[i], id[i + 1]) + ':' + Math.max(id[i], id[i + 1]));
  const loops = edges.size - nodes + 1;
  assert.ok(loops >= 3, `${cfg.name}: only ${loops} loops in the route`);
  console.log(`ok  ${cfg.name.padEnd(14)} ${world.n} triangles, ${meta.tour.length} tour points, ${meta.items.length} treasures, ${loops} loops, ${total} sparks, ${meta.flights.length} flights, walked in ${time.toFixed(0)}s, run in ${fast.time.toFixed(0)}s`);
}
