// First-person walker on arbitrary geometry. "Up" is a free unit vector: on
// ordinary ground it settles onto the nearest world axis, on a bend surface it
// follows the surface, which is what rolls the world as you round a corner.
import { BEND } from './collide.js';

export const RADIUS = 0.36, EYE = 1.55, SPEED = 6.2, GRAV = 22, JUMP = 7.4, GLIDE = 2.6;
const SPHERES = [0.64, 1.3];

export function makePlayer() {
  return { pos: [0, 0, 0], lat: [0, 0, 0], vv: 0, up: [0, 1, 0], grounded: false, onBend: false, air: 0, walked: 0, landed: 0, gliding: false };
}
export function placePlayer(pl, pos, up) {
  pl.pos = pos.slice(0, 3); pl.up = up.slice(0, 3); pl.lat = [0, 0, 0]; pl.vv = 0; pl.grounded = true; pl.air = 0; pl.onBend = false; pl.gliding = false;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const c = [0, 0, 0], q = [0, 0, 0], o = [0, 0, 0], dn = [0, 0, 0];

function substep(pl, world, input, h) {
  const u = pl.up, pos = pl.pos, lat = pl.lat;
  const wu = dot(input.wish, u), speed = input.speed ?? SPEED;
  const k = Math.min(1, (pl.grounded ? 12 : 3.5) * h);
  let lu = dot(lat, u);
  for (let i = 0; i < 3; i++) { lat[i] -= u[i] * lu; lat[i] += ((input.wish[i] - u[i] * wu) * speed - lat[i]) * k; }
  const wasGrounded = pl.grounded;
  let jumped = false;
  if (pl.grounded) { pl.vv = 0; if (input.jump) { pl.vv = JUMP; jumped = true; pl.grounded = false; } }
  else {
    // holding jump on the way down opens the parasol: a slow fall with room to steer
    pl.gliding = !!input.glide && pl.vv < 0.5 && pl.air > 0.12;
    if (pl.gliding && pl.vv < -GLIDE) pl.vv += (-GLIDE - pl.vv) * Math.min(1, 7 * h);
    else pl.vv = Math.max(-24, pl.vv - GRAV * h);
  }
  for (let i = 0; i < 3; i++) pos[i] += (lat[i] + u[i] * pl.vv) * h;

  // push the body spheres out of the masonry
  let support = false;
  for (let it = 0; it < 2; it++) for (let s = 0; s < 2; s++) {
    for (let i = 0; i < 3; i++) c[i] = pos[i] + u[i] * SPHERES[s];
    world.each(c[0] - RADIUS, c[1] - RADIUS, c[2] - RADIUS, c[0] + RADIUS, c[1] + RADIUS, c[2] + RADIUS, (t) => {
      world.closest(t, c, q);
      const dx = c[0] - q[0], dy = c[1] - q[1], dz = c[2] - q[2], d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= RADIUS * RADIUS || d2 < 1e-12) return;
      const d = Math.sqrt(d2), n = [dx / d, dy / d, dz / d], push = RADIUS - d;
      for (let i = 0; i < 3; i++) { pos[i] += n[i] * push; c[i] += n[i] * push; }
      const vn = dot(lat, n); if (vn < 0) for (let i = 0; i < 3; i++) lat[i] -= n[i] * vn;
      const nu = dot(n, u);
      if (nu < -0.5 && pl.vv > 0) pl.vv = 0;
      if (nu > 0.6 && s === 0 && pl.vv <= 0) support = true;
    });
  }

  // feet: a ray along -up finds the floor and keeps us glued to slopes and curves
  let tri = -1;
  if (!jumped && pl.vv <= 0) {
    const reach = 0.7 + (wasGrounded ? 0.4 : 0.03);
    for (let i = 0; i < 3; i++) { o[i] = pos[i] + u[i] * 0.7; dn[i] = -u[i]; }
    const hit = world.raycast(o, dn, reach);
    if (hit) {
      const nu = Math.abs(world.nrm[hit.tri * 3] * u[0] + world.nrm[hit.tri * 3 + 1] * u[1] + world.nrm[hit.tri * 3 + 2] * u[2]);
      if (nu > 0.5) { for (let i = 0; i < 3; i++) pos[i] = o[i] - u[i] * hit.t; tri = hit.tri; }
    }
  }
  pl.grounded = tri >= 0 || support;
  if (pl.grounded) {
    if (!wasGrounded && pl.air > 0.45) pl.landed = pl.air;
    pl.air = 0; pl.vv = 0; pl.gliding = false; pl.walked += Math.hypot(lat[0], lat[1], lat[2]) * h;
  } else pl.air += h;

  // which way is up?
  let tx, ty, tz, rate = 9;
  pl.onBend = tri >= 0 && world.flag[tri] === BEND;
  if (pl.onBend) {
    tx = world.nrm[tri * 3]; ty = world.nrm[tri * 3 + 1]; tz = world.nrm[tri * 3 + 2];
    if (tx * u[0] + ty * u[1] + tz * u[2] < 0) { tx = -tx; ty = -ty; tz = -tz; }
    rate = 14;
  } else {
    const ax = Math.abs(u[0]), ay = Math.abs(u[1]), az = Math.abs(u[2]);
    tx = ax >= ay && ax >= az ? Math.sign(u[0]) : 0;
    ty = !tx && ay >= az ? Math.sign(u[1]) : 0;
    tz = !tx && !ty ? Math.sign(u[2]) : 0;
    if (ax + ay + az - 1 < 1e-5) { u[0] = tx; u[1] = ty; u[2] = tz; return; }
  }
  const e = Math.min(1, rate * h);
  u[0] += (tx - u[0]) * e; u[1] += (ty - u[1]) * e; u[2] += (tz - u[2]) * e;
  const l = Math.hypot(u[0], u[1], u[2]); u[0] /= l; u[1] /= l; u[2] /= l;
}

// input: { wish: [x,y,z] (world space, length <= 1), jump, glide, speed }
export function stepPlayer(pl, world, input, dt) {
  let left = Math.min(dt, 0.1);
  const inp = { wish: input.wish, speed: input.speed, jump: input.jump, glide: input.glide };
  while (left > 1e-6) {
    const h = Math.min(left, 1 / 120);
    substep(pl, world, inp, h);
    inp.jump = false; left -= h;
  }
}

// Index of the tour point nearest to the player that shares their "up".
export function nearestTour(tour, pos, up, maxDist = 1e9) {
  let best = -1, bd = maxDist * maxDist;
  for (let i = 0; i < tour.length; i++) {
    const t = tour[i];
    if (t[3] * up[0] + t[4] * up[1] + t[5] * up[2] < 0.8) continue;
    const d = (t[0] - pos[0]) ** 2 + (t[1] - pos[1]) ** 2 + (t[2] - pos[2]) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
