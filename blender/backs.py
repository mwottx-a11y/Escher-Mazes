"""Give a back to the few faces that need one, so the game can draw everything single-sided.

The game skips faces turned away from the camera, which saves about a fifth of the frame. Closed
stone never shows its inside, but pennants, awnings and open roofs do. This finds the triangles whose
back can be seen and adds them again, reversed (indices only, the vertices are shared).
Runs on the finished .mesh, as the last step of build.py, or by hand: python3 blender/backs.py <level>
"""
import gzip, json, math, os, sys
import numpy as np
import bpy                                         # makes mathutils importable
from mathutils import Vector
from mathutils.bvhtree import BVHTree

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets')
DIRS = [Vector((math.cos(2.399963 * i) * r, math.sin(2.399963 * i) * r, z)) for i in range(48) for z in [1 - 2 * (i + .5) / 48] for r in [math.sqrt(1 - z * z)]]


def read(name):
    meta = json.load(open(os.path.join(OUT, name + '.json')))
    buf, o, parts = gzip.open(os.path.join(OUT, name + '.mesh')).read(), 0, []
    for c in meta['chunks']:
        size = c['v'] * 20; verts = buf[o:o + size]; o += size
        idx = np.frombuffer(buf, '<u2', c['i'], o).reshape(-1, 3); o += c['i'] * 2; o += o % 4
        parts.append((verts, idx[c.get('backs', 0) // 3:]))                      # drop backs from an earlier run
    return meta, parts


def add_backs(name):
    meta, parts = read(name)
    pos = [np.frombuffer(v, '<i2', len(v) // 20 * 4).reshape(-1, 4)[:, :3] + np.array(c['o']) * meta['step'] for (v, _), c in zip(parts, meta['chunks'])]
    P = np.concatenate([p[i] for p, (_, i) in zip(pos, parts)])              # triangles x 3 x 3, whole units
    _, vid = np.unique(P.reshape(-1, 3), axis=0, return_inverse=True); T = vid.reshape(-1, 3)
    # islands of triangles that share an edge; an island with a loose edge is not a closed solid
    e = np.sort(np.stack([T, np.roll(T, -1, 1)], 2), 2).reshape(-1, 2)
    _, eid, cnt = np.unique(e, axis=0, return_inverse=True, return_counts=True); eid = eid.reshape(-1, 3)
    par = list(range(len(T)))
    def root(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    first = {}
    for t, es in enumerate(eid.tolist()):
        for k in es:
            if k in first: par[root(t)] = root(first[k])
            else: first[k] = t
    roots = np.array([root(t) for t in range(len(T))])
    loose = (cnt[eid] < 2).any(1); is_open = np.isin(roots, np.unique(roots[loose]))
    V = P / meta['step']; bvh = BVHTree.FromPolygons(V.reshape(-1, 3).tolist(), np.arange(len(T) * 3).reshape(-1, 3).tolist())
    back = np.zeros(len(T), bool)
    for t in np.flatnonzero(is_open):
        a, b, c = map(Vector, V[t]); n = (b - a).cross(c - a).normalized(); mid = (a + b + c) / 3
        for p in (mid, mid.lerp(a, .9), mid.lerp(b, .9), mid.lerp(c, .9)):
            if any(q[1].dot(n) < -.95 for q in bvh.find_nearest_range(p, .01)): continue      # a front in the same plane covers it
            for d in DIRS:
                if d.dot(n) > -.05: continue
                hit, hn, k, dist = bvh.ray_cast(p - n * .004, d)
                if hit is None or loose[k] or (hn.dot(d) < 0 and dist > .02): back[t] = True; break
            if back[t]: break
    out, o = [], 0
    for (verts, idx), c in zip(parts, meta['chunks']):
        b = idx[back[o:o + len(idx)]][:, ::-1]; o += len(idx)
        both = np.concatenate([b, idx]).astype('<u2'); c['backs'], c['i'] = b.size, both.size   # backs first: a front in the same plane wins
        out += [verts, both.tobytes(), b'\0' * (both.nbytes % 4)]
    with open(os.path.join(OUT, name + '.mesh'), 'wb') as fh: fh.write(gzip.compress(b''.join(out), 9, mtime=0))
    json.dump(meta, open(os.path.join(OUT, name + '.json'), 'w'), separators=(',', ':'))
    print(f'  {name}: {len(T)} triangles, {is_open.sum()} on open shapes, {back.sum()} given a back')


if __name__ == '__main__':
    for n in sys.argv[1:]: add_backs(n)
