"""Builds every level with Blender and writes the game assets.

    pip install bpy numpy
    python3 blender/build.py [level ...] [--no-bake]

Per level, in assets/: <name>.glb (masonry + water, vertex-coloured, UV-unwrapped),
<name>.ao.jpg (ambient occlusion baked with Cycles), <name>.col.bin (collision
triangles) and <name>.json (spawn, treasures, and the guided tour).
"""
import sys, os, json, time, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy, bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import kit
from levels import LEVELS

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets')
args = [a for a in sys.argv[1:] if not a.startswith('--')]
BAKE = '--no-bake' not in sys.argv
AO_SIZE = 4096


def three(p): return [round(p[0], 4), round(p[2], 4), round(-p[1], 4)]     # Blender Z-up -> three.js Y-up


def make_object(name, verts, faces, colors=None):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.update()
    bm = bmesh.new(); bm.from_mesh(me)
    lay = bm.loops.layers.color.new('Col') if colors else None
    if colors:
        for f, c in zip(bm.faces, colors):
            for l in f.loops: l[lay] = c
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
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
    flags = np.array([f[lay] for f in bm.faces], dtype=np.uint8)
    bvh = BVHTree.FromBMesh(bm); bm.free()
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name + '.col.bin'), 'wb') as fh:
        fh.write(np.uint32(len(tris)).tobytes()); fh.write(tris.tobytes()); fh.write(flags.tobytes())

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
    bpy.context.view_layer.objects.active = ob; ob.select_set(True)
    if BAKE:
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=0.0, area_weight=0.0, scale_to_bounds=False)
        bpy.ops.uv.pack_islands(margin=0.0015)
        bpy.ops.object.mode_set(mode='OBJECT')
        sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 24
        sc.cycles.use_denoising = False
        sc.world = bpy.data.worlds.new('w')
        try: sc.world.light_settings.distance = 7.0
        except Exception: pass
        img = bpy.data.images.new('ao', AO_SIZE, AO_SIZE)
        node = mat.node_tree.nodes.new('ShaderNodeTexImage'); node.image = img; mat.node_tree.nodes.active = node
        bpy.ops.object.bake(type='AO', margin=6)
        sc.render.image_settings.file_format = 'JPEG'; sc.render.image_settings.quality = 82; sc.render.image_settings.color_mode = 'BW'
        img.save_render(os.path.join(OUT, name + '.ao.jpg'), scene=sc)
        mat.node_tree.nodes.remove(node)
    if g.wv:
        w = make_object('water', g.wv, g.wf)
        w.data.materials.append(bpy.data.materials.new('water'))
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
        'ao': BAKE,
    }
    json.dump(meta, open(os.path.join(OUT, name + '.json'), 'w'), separators=(',', ':'))
    print(f'  done in {time.time() - t0:.0f}s')
    return bad


total = sum(build(n) for n in (args or LEVELS))
sys.exit(1 if total else 0)
