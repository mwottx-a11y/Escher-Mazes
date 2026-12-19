// Walks the guided tour of every level through the real collision physics, so a
// level only passes if every treasure and the exit can actually be reached on foot.
// Run with: node test/world.test.mjs   (after python3 blender/build.py)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TriWorld } from '../src/collide.js';
import { makePlayer, placePlayer, stepPlayer } from '../src/physics.js';
import { LEVELS } from '../src/levels.js';

for (const cfg of LEVELS) {
  const b = fs.readFileSync(new URL(`../assets/${cfg.file}.col.bin`, import.meta.url));
  const world = new TriWorld(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const meta = JSON.parse(fs.readFileSync(new URL(`../assets/${cfg.file}.json`, import.meta.url)));
  const pl = makePlayer(); placePlayer(pl, meta.spawn.pos, meta.spawn.up);
  const left = new Set(meta.items.map((_, i) => i));
  let time = 0, maxTilt = 0, done = false;
  const dist = (a, p) => Math.hypot(a[0] - p[0], a[1] - p[1], a[2] - p[2]);
  for (let i = 1; i < meta.tour.length && !done; i++) {
    const target = meta.tour[i];
    let t = 0;
    while (dist(target, pl.pos) > 0.85) {
      const w = [0, 1, 2].map((k) => target[k] - pl.pos[k]); const l = Math.hypot(...w) || 1;
      stepPlayer(pl, world, { wish: w.map((v) => v / l), jump: false }, 1 / 60);
      t += 1 / 60; time += 1 / 60;
      maxTilt = Math.max(maxTilt, 1 - Math.max(...pl.up.map(Math.abs)));
      const eye = pl.pos.map((v, k) => v + pl.up[k] * 1.4);
      for (const j of left) if (dist(meta.items[j].pos, eye) < 1.5) left.delete(j);
      if (!left.size && dist(meta.exit.pos, eye) < 1.6) { done = true; break; }
      assert.ok(t < 8, `${cfg.name}: stuck before tour point ${i} at ${pl.pos.map((v) => v.toFixed(1))} (target ${target.slice(0, 3)}), up=${pl.up.map((v) => v.toFixed(2))} grounded=${pl.grounded}`);
    }
  }
  assert.ok(done, `${cfg.name}: tour ended without finishing (${left.size} treasures left)`);
  assert.ok(maxTilt > 0.2, 'gravity actually turned');
  console.log(`ok  ${cfg.name.padEnd(14)} ${world.n} triangles, ${meta.tour.length} tour points, ${meta.items.length} treasures, walked in ${time.toFixed(0)}s`);
}
console.log('every level can be walked from start to finish');
