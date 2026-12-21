// Triangle-soup collision world with a uniform grid. Pure JS: used by the game
// and by the headless tests. The data comes from blender/build.py (*.col.bin).
const CELL = 3;
export const SOLID = 1, BEND = 2;

export class TriWorld {
  constructor(buf) {
    const n = new Uint32Array(buf, 0, 1)[0];
    this.n = n;
    this.p = new Float32Array(buf, 4, n * 9);
    this.flag = new Uint8Array(buf, 4 + n * 36, n);
    this.nrm = new Float32Array(n * 3);
    this.stamp = new Uint32Array(n); this.tick = 0;
    this.grid = new Map();
    const p = this.p;
    for (let i = 0; i < n; i++) {
      const o = i * 9;
      const ux = p[o + 3] - p[o], uy = p[o + 4] - p[o + 1], uz = p[o + 5] - p[o + 2];
      const vx = p[o + 6] - p[o], vy = p[o + 7] - p[o + 1], vz = p[o + 8] - p[o + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      this.nrm[i * 3] = nx / l; this.nrm[i * 3 + 1] = ny / l; this.nrm[i * 3 + 2] = nz / l;
      const lo = [0, 0, 0], hi = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.floor(Math.min(p[o + k], p[o + 3 + k], p[o + 6 + k]) / CELL);
        hi[k] = Math.floor(Math.max(p[o + k], p[o + 3 + k], p[o + 6 + k]) / CELL);
      }
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        const key = this.key(x, y, z); let a = this.grid.get(key);
        if (!a) this.grid.set(key, a = []);
        a.push(i);
      }
    }
  }

  key(x, y, z) { return (x + 2048) * 16777216 + (y + 2048) * 4096 + (z + 2048); }

  // Calls fn(triIndex) once for every triangle whose cells touch the box.
  each(x0, y0, z0, x1, y1, z1, fn) {
    const t = ++this.tick, st = this.stamp;
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++)
      for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++)
        for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) {
          const a = this.grid.get(this.key(x, y, z)); if (!a) continue;
          for (let k = 0; k < a.length; k++) { const i = a[k]; if (st[i] !== t) { st[i] = t; fn(i); } }
        }
  }

  // Closest point on triangle i to c (Ericson, Real-Time Collision Detection).
  closest(i, c, out) {
    const p = this.p, o = i * 9;
    const ax = p[o], ay = p[o + 1], az = p[o + 2], bx = p[o + 3], by = p[o + 4], bz = p[o + 5], cx = p[o + 6], cy = p[o + 7], cz = p[o + 8];
    const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
    const apx = c[0] - ax, apy = c[1] - ay, apz = c[2] - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    if (d1 <= 0 && d2 <= 0) { out[0] = ax; out[1] = ay; out[2] = az; return; }
    const bpx = c[0] - bx, bpy = c[1] - by, bpz = c[2] - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { out[0] = bx; out[1] = by; out[2] = bz; return; }
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); out[0] = ax + abx * v; out[1] = ay + aby * v; out[2] = az + abz * v; return; }
    const cpx = c[0] - cx, cpy = c[1] - cy, cpz = c[2] - cz;
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) { out[0] = cx; out[1] = cy; out[2] = cz; return; }
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); out[0] = ax + acx * w; out[1] = ay + acy * w; out[2] = az + acz * w; return; }
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + d5 - d6);
      out[0] = bx + (cx - bx) * w; out[1] = by + (cy - by) * w; out[2] = bz + (cz - bz) * w; return;
    }
    if (!(va + vb + vc > 1e-12)) { out[0] = ax; out[1] = ay; out[2] = az; return; }      // a sliver with no area
    const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
    out[0] = ax + abx * v + acx * w; out[1] = ay + aby * v + acy * w; out[2] = az + abz * v + acz * w;
  }

  // Nearest hit of a short ray. Returns { t, tri } or null. Both faces count.
  raycast(o, d, maxT) {
    const p = this.p; let best = maxT, tri = -1;
    const ex = o[0] + d[0] * maxT, ey = o[1] + d[1] * maxT, ez = o[2] + d[2] * maxT;
    this.each(Math.min(o[0], ex), Math.min(o[1], ey), Math.min(o[2], ez), Math.max(o[0], ex), Math.max(o[1], ey), Math.max(o[2], ez), (i) => {
      const k = i * 9;
      const e1x = p[k + 3] - p[k], e1y = p[k + 4] - p[k + 1], e1z = p[k + 5] - p[k + 2];
      const e2x = p[k + 6] - p[k], e2y = p[k + 7] - p[k + 1], e2z = p[k + 8] - p[k + 2];
      const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-9) return;
      const inv = 1 / det, tx = o[0] - p[k], ty = o[1] - p[k + 1], tz = o[2] - p[k + 2];
      const u = (tx * px + ty * py + tz * pz) * inv; if (u < -1e-5 || u > 1.00001) return;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv; if (v < -1e-5 || u + v > 1.00001) return;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t >= 0 && t < best) { best = t; tri = i; }
    });
    return tri < 0 ? null : { t: best, tri };
  }
}
