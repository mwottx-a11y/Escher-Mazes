"""Builds every level with Blender and writes the game assets.

    pip install bpy numpy pillow
    python3 blender/build.py [level ...] [--no-bake] [--glb]

Per level, in assets/:
  <name>.mesh       masonry, gzipped: quantised vertices in spatial chunks (see write_mesh)
  <name>.light.webp one-channel lightmap baked with Cycles: 0-0.5 is ambient occlusion in the
                    shade, 0.5-1 adds direct sunlight, so cast shadows cost nothing at run time
  <name>.col        collision triangles, gzipped
  <name>.json       spawn, treasures, the guided tour, chunk table, sun direction
--glb also writes <name>.glb, for opening a building in other tools.
blender/flights.mjs then adds the flight paths to the .json (npm run levels does both).
"""
import sys, os, json, time, math, gzip
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy, bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import kit
from backs import add_backs
from levels import LEVELS

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets')
args = [a for a in sys.argv[1:] if not a.startswith('--')]
BAKE = '--no-bake' not in sys.argv
LIGHT_SIZE = 4096
# toward the sun, in three.js coordinates
SUN = {'belvedere': (0.52, 0.66, 0.54), 'waterfall': (-0.42, 0.72, 0.55), 'another-world': (0.70, 0.42, 0.58)}
CELL, STEP = 32, 512          # chunk size in metres; vertex positions are stored in 1/512 m


def three(p): return [round(p[0], 4), round(p[2], 4), round(-p[1], 4)]     # Blender Z-up -> three.js Y-up


def recalc_solids(bm):
    """Point normals outward on closed solids. Loose sheets (carpets, paving) keep the side they were drawn on."""
    seen, solid = set(), []
    for f0 in bm.faces:
        if f0 in seen: continue
        island, todo, closed = [], [f0], True
        seen.add(f0)
        while todo:
            f = todo.pop(); island.append(f)
            for e in f.edges:
                if len(e.link_faces) < 2: closed = False
                for q in e.link_faces:
                    if q not in seen: seen.add(q); todo.append(q)
        if closed: solid += island
    bmesh.ops.recalc_face_normals(bm, faces=solid)


def cull_buried(ob, main):
    """Delete faces nobody can ever see because they are inside solid masonry.

    From a few points on each face, look out in many directions. In the open, some ray escapes or
    meets the front of another face; inside a solid, every ray meets the back of one. Nested solids
    can fool this into keeping a hidden face, never into dropping a visible one. Returns the kept indices.
    """
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.faces.ensure_lookup_table(); bvh = BVHTree.FromBMesh(bm)
    sheet = [any(len(e.link_faces) < 2 for e in f.edges) for f in bm.faces]
    dirs = [Vector((math.cos(2.399963 * i) * r, math.sin(2.399963 * i) * r, z)) for i in range(48) for z in [1 - 2 * (i + .5) / 48] for r in [math.sqrt(1 - z * z)]]
    def seen(f):
        c = f.calc_center_median(); n = f.normal
        for p in [c] + [c.lerp(v.co, .9) for v in f.verts][:8]:
            o = p + n * .004
            for d in dirs:
                if not sheet[f.index] and d.dot(n) < .05: continue
                hit, hn, idx, dist = bvh.ray_cast(o, d)
                if hit is None or sheet[idx] or (hn.dot(d) < 0 and dist > .02): return True
        return False
    drop = [f for f in bm.faces if not seen(f)]; gone = {f.index for f in drop}
    keep = [i for i in range(len(bm.faces)) if i not in gone]
    bmesh.ops.delete(bm, geom=drop, context='FACES_ONLY'); bm.to_mesh(ob.data); bm.free()
    print(f'  {len(gone)} buried faces removed, {len(keep)} left')
    return keep


def bake(ob, mat, name):
    """Ambient occlusion and direct sun, folded into one 8-bit channel."""
    from PIL import Image
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.use_denoising = False
    sc.world = bpy.data.worlds.new('w'); sc.world.light_settings.distance = 7.0
    img = bpy.data.images.new('light', LIGHT_SIZE, LIGHT_SIZE, float_buffer=True)
    node = mat.node_tree.nodes.new('ShaderNodeTexImage'); node.image = img; mat.node_tree.nodes.active = node
    def grab():
        px = np.empty(LIGHT_SIZE * LIGHT_SIZE * 4, dtype=np.float32); img.pixels.foreach_get(px)
        return px.reshape(LIGHT_SIZE, LIGHT_SIZE, 4)[:, :, 0].copy()
    sc.cycles.samples = 28; bpy.ops.object.bake(type='AO', margin=4); ao = grab()
    lamp = bpy.data.lights.new('sun', 'SUN'); lamp.energy = math.pi; lamp.angle = math.radians(1.2)
    lob = bpy.data.objects.new('sun', lamp); sc.collection.objects.link(lob)
    x, y, z = SUN[name]; lob.rotation_euler = Vector((x, -z, y)).to_track_quat('Z', 'Y').to_euler()
    for n in mat.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED': n.inputs['Base Color'].default_value = (1, 1, 1, 1); n.inputs['Roughness'].default_value = 1
    sc.cycles.samples = 10; sc.cycles.max_bounces = 0
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT'}, margin=4); sun = grab()
    print(f'  light: {(ao > .01).mean():.0%} of the map used, {(sun > .1).mean():.0%} sunlit')
    L = .5 * np.clip(ao, 0, 1) ** .8 + .5 * np.clip(sun * 1.35, 0, 1)
    Image.fromarray((np.clip(L, 0, 1)[::-1] * 255 + .5).astype(np.uint8), 'L').save(os.path.join(OUT, name + '.light.webp'), quality=80, method=4)
    mat.node_tree.nodes.remove(node); bpy.data.objects.remove(lob)


def write_mesh(ob, g, name):
    """Quantise, split into chunks for culling, drop duplicate vertices, gzip. Returns the chunk table.

    Each chunk is five arrays: int16x4 position (w = flutter), int8x4 normal, uint16x2 uv, uint8x4 colour,
    uint16 indices (padded to 4 bytes). Positions are relative to the chunk origin.
    """
    me = ob.data; me.calc_loop_triangles()
    n = len(me.loop_triangles)
    loops = np.empty(n * 3, np.int32); me.loop_triangles.foreach_get('loops', loops)
    poly = np.empty(n, np.int32); me.loop_triangles.foreach_get('polygon_index', poly)
    lv = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', lv)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    pn = np.empty(len(me.polygons) * 3, np.float32); me.polygons.foreach_get('normal', pn); pn = pn.reshape(-1, 3)
    uv = np.zeros(len(me.loops) * 2, np.float32)
    if me.uv_layers: me.uv_layers.active.data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    y_up = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)
    sway = np.zeros(len(co), np.int16); sway[g.sway] = 1
    vi = lv[loops]; P = y_up(co)[vi]; N = y_up(pn)[np.repeat(poly, 3)]
    C = (np.clip(np.array(g.c, np.float32), 0, 1) * 255 + .5).astype(np.uint8)[np.repeat(poly, 3)]
    U = (np.clip(np.stack([uv[loops, 0], 1 - uv[loops, 1]], 1), 0, 1) * 65535 + .5).astype(np.uint16)
    cell = np.floor(P.reshape(-1, 3, 3).mean(1) / CELL).astype(np.int32)
    keys, which = np.unique(cell, axis=0, return_inverse=True); which = which.ravel()
    out, table = [], []
    for k, key in enumerate(keys):
        sel = np.repeat(which == k, 3); org = key * CELL + CELL // 2
        q = np.round((P[sel] - org) * STEP); assert np.abs(q).max() < 32767, 'polygon too large for its chunk'
        m = len(q); rec = np.zeros(m, dtype=[('p', '<i2', 4), ('n', 'i1', 4), ('u', '<u2', 2), ('c', 'u1', 4)])
        rec['p'][:, :3] = q; rec['p'][:, 3] = sway[vi[sel]]; rec['n'][:, :3] = np.round(N[sel] * 127); rec['u'] = U[sel]; rec['c'] = C[sel]
        _, first, inv = np.unique(rec.view(np.dtype((np.void, rec.itemsize))), return_index=True, return_inverse=True)
        order = np.argsort(first); rank = np.empty_like(order); rank[order] = np.arange(len(order))
        rec = rec[first[order]]; idx = rank[inv.ravel()].astype(np.uint16); assert len(rec) < 65536
        tri = idx.reshape(-1, 3); idx = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])].ravel()
        out += [rec['p'].tobytes(), rec['n'].tobytes(), rec['u'].tobytes(), rec['c'].tobytes(), idx.tobytes(), b'\0' * (len(idx) * 2 % 4)]
        lo, hi = q.min(0) / STEP + org, q.max(0) / STEP + org
        table.append({'o': org.tolist(), 'v': len(rec), 'i': len(idx), 'lo': [round(float(v), 2) for v in lo], 'hi': [round(float(v), 2) for v in hi]})
    with open(os.path.join(OUT, name + '.mesh'), 'wb') as fh: fh.write(gzip.compress(b''.join(out), 9, mtime=0))
    return table


def make_object(name, verts, faces, colors=None):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.update()
    bm = bmesh.new(); bm.from_mesh(me)
    lay = bm.loops.layers.color.new('Col') if colors else None
    if colors:
        for f, c in zip(bm.faces, colors):
            for l in f.loops: l[lay] = c
    recalc_solids(bm)
    bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
    return ob


def build(name):
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    g = kit.Geo(name); t = LEVELS[name](g)

    # ---- collision: triangulate in Blender, keep the per-face flag
    me = bpy.data.meshes.new('col'); me.from_pydata(g.cv, [], g.cf); me.update()
    bm = bmesh.new(); bm.from_mesh(me)
    lay = bm.faces.layers.int.new('flag')
    for f, fl in zip(bm.faces, g.cflag): f[lay] = fl
    bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces if f[lay] == kit.SOLID])
    bmesh.ops.triangulate(bm, faces=bm.faces)
    tris = np.array([[three(v.co) for v in f.verts] for f in bm.faces], dtype=np.float32)
    tris = np.round(tris * STEP) / STEP
    flags = np.array([f[lay] for f in bm.faces], dtype=np.uint8)
    area = np.linalg.norm(np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0]), axis=1)
    tris, flags = tris[area > 1e-5], flags[area > 1e-5]
    bvh = BVHTree.FromBMesh(bm); bm.free()
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name + '.col'), 'wb') as fh:
        fh.write(gzip.compress(np.uint32(len(tris)).tobytes() + tris.tobytes() + flags.tobytes(), 9, mtime=0))

    # ---- sanity: every tour point has a floor under it and room to stand
    bad = 0
    for i, p in enumerate(t.tour):
        pos, up = Vector(p[:3]), Vector(p[3:])
        e1 = up.orthogonal().normalized(); e2 = up.cross(e1)
        hit = (None,)
        for off in (Vector(), e1 * .08, -e1 * .08, e2 * .08, -e2 * .08):
            hit = bvh.ray_cast(pos + off + up * .6, -up, 1.0)
            if hit[0] is not None: break
        near = bvh.find_nearest(pos + up * 1.15)
        if hit[0] is None or (near[0] is not None and near[3] < .62):
            bad += 1
            if bad <= 8: print(f'  ! tour {i} at {tuple(round(v, 1) for v in pos)}: ' + ('no floor' if hit[0] is None else f'only {near[3]:.2f} m clear'))
    bad += t.check_links()
    print(f'{name}: {len(g.f)} faces, {len(tris)} collision tris, {len(t.tour)} tour points, {len(t.items)} treasures, {len(t.links)} loops, {bad} problems')

    # ---- visible mesh
    ob = make_object('masonry', g.v, g.f, g.c)
    mat = bpy.data.materials.new('stone'); mat.use_nodes = True
    ob.data.materials.append(mat)
    kept = cull_buried(ob, g.main); g.c = [g.c[i] for i in kept]
    bpy.context.view_layer.objects.active = ob; ob.select_set(True)
    if BAKE:
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=0.0, area_weight=0.0, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        uvd = ob.data.uv_layers.active.data                       # scenery gets half the resolution
        for p in ob.data.polygons:
            if kept[p.index] >= g.main:
                for l in p.loop_indices: uvd[l].uv = uvd[l].uv * .5
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.select_all(action='SELECT')
        bpy.ops.uv.pack_islands(rotate=True, margin_method='FRACTION', margin=0.0006, shape_method='AABB')
        bpy.ops.object.mode_set(mode='OBJECT')
        bake(ob, mat, name)
    chunks = write_mesh(ob, g, name)
    if '--glb' in sys.argv:
        bpy.ops.object.select_all(action='SELECT')
        bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name + '.glb'), export_format='GLB', export_yup=True,
                                  export_vertex_color='ACTIVE', export_all_vertex_colors=True, export_active_vertex_color_when_no_material=True,
                                  export_materials='EXPORT', export_normals=True, export_texcoords=True, export_apply=True)

    pts = np.array([three(p[:3]) for p in t.tour])
    meta = {
        'spawn': {'pos': three(t.spawn[0][:3]), 'up': three(t.spawn[0][3:]), 'fwd': three(t.spawn[1])},
        'items': [{'pos': three(i['pos']), 'tour': i['tour']} for i in t.items],
        'exit': {'pos': three(t.exit['pos']), 'tour': t.exit['tour']},
        'tour': [three(p[:3]) + three(p[3:]) for p in t.tour],
        'center': [round(float(v), 2) for v in (pts.min(0) + pts.max(0)) / 2],
        'radius': round(float(np.linalg.norm(pts.max(0) - pts.min(0)) / 2), 1),
        'light': BAKE, 'sun': SUN[name], 'chunks': chunks, 'step': STEP,
        'water': [[three(g.wv[i]) for i in f] for f in g.wf],
    }
    json.dump(meta, open(os.path.join(OUT, name + '.json'), 'w'), separators=(',', ':'))
    add_backs(name)
    print(f'  done in {time.time() - t0:.0f}s')
    return bad


if len(args) == 1: sys.exit(1 if build(args[0]) else 0)
import subprocess                                  # one process per level, side by side
flags = [a for a in sys.argv[1:] if a.startswith('--')]
runs = [subprocess.Popen([sys.executable, os.path.abspath(__file__), n] + flags) for n in (args or LEVELS)]
sys.exit(1 if any([r.wait() for r in runs]) else 0)
