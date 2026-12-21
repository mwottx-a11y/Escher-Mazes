"""Architecture kit for Escher Mazes, built with Blender's Python API (bpy).

A `Turtle` walks through space carrying a full frame (position, forward, up) and
lays masonry as it goes: decks, bridges on arches, stairs, spiral towers,
courtyards, and the curved "bends" that roll gravity through 90 degrees. Because
every piece is placed in the turtle's own frame, a bridge built after a bend
hangs its arches sideways or upside-down: Escher's Relativity for free.

Local frame of every piece: +Y forward, +Z up, +X right, origin on the walking
surface at the centre of the path. Units are metres.
"""
import math
import bpy
import bmesh
from mathutils import Matrix, Vector

HW = 2.0          # half width of a walkway
RAIL = 1.85       # centre line of a parapet
TH = 0.5          # deck thickness
R_UP, R_DOWN = 4.0, 3.0

STONE = (0.90, 0.88, 0.82, 1)
STONE2 = (0.78, 0.76, 0.70, 1)
DARK = (0.60, 0.58, 0.54, 1)
PAVE = (0.96, 0.94, 0.88, 1)
ROOF = (0.50, 0.57, 0.68, 1)
WOOD = (0.66, 0.50, 0.34, 1)
GOLD_A = (0.98, 0.72, 0.22, 0)   # alpha 0 = unshaded "signal" surface
GOLD_B = (1.00, 0.95, 0.74, 0)

LEAF = (0.30, 0.55, 0.30, 1)
FLAG = (0.90, 0.30, 0.30, 1)
PAVE2 = (0.80, 0.70, 0.60, 1)
STRIPE = (0.85, 0.60, 0.60, 1)
CARPET = (0.70, 0.20, 0.20, 1)

SOLID, BEND = 1, 2


def srgb(h, a=1.0):
    return ((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255, a     # Blender stores these as sRGB bytes

# Each building has its own paint box. Alpha says how the shader treats a face:
# 1 = dressed stone (joints + hatching), 0.6 = painted (hatching only), 0 = bright signal stripe.
PALETTES = {
    'belvedere': dict(stone=0xf7e2bd, trim=0xf4b79a, dark=0xdb8d6c, pave=0xfff2d8, pave2=0xf6c9a0, stripe=0xf08a8a, carpet=0xc93a4b, wood=0x8a5a3c,
                      roofs=[0xd9482b, 0x2a9d8f, 0xe9a820, 0x7b4fa3], leaves=[0x4caf50, 0x2e8b57, 0x9ccc3c], flags=[0xff4d6d, 0xffd23f, 0x3ec1d3, 0xff8c42, 0xffffff],
                      bends=[0xff8c1a, 0xff4d6d, 0xffc61a], bendB=0xfff6dc),
    'waterfall': dict(stone=0xe4f3e6, trim=0xffd9a0, dark=0x62b5aa, pave=0xf8fff4, pave2=0xbfe6dc, stripe=0xffb38a, carpet=0x1f8fb0, wood=0x7a5a40,
                      roofs=[0xff6f61, 0xf4c430, 0x6a4c93, 0x1982c4], leaves=[0x3fa66b, 0x7cc36a, 0x2f8f7a], flags=[0xff6f61, 0xffe066, 0x70d6ff, 0xff70a6, 0xffffff],
                      bends=[0x1fb5c9, 0xff6f61, 0xffc61a], bendB=0xf4fffb),
    'another-world': dict(stone=0xddd7f8, trim=0xf9b4d0, dark=0x7673cc, pave=0xfdf6ff, pave2=0xc9b6ee, stripe=0xffa0c8, carpet=0x8e2fa8, wood=0x6b4a5e,
                          roofs=[0xff7a00, 0xe0218a, 0x22c1c3, 0xffd400], leaves=[0x3ccf91, 0x1fa39a, 0xb4e05a], flags=[0xff7a00, 0xffe14d, 0x22c1c3, 0xff5fa2, 0xffffff],
                          bends=[0xff7a00, 0xe0218a, 0x22c1c3], bendB=0xfffbe8),
}

T = Matrix.Translation
def RX(d): return Matrix.Rotation(math.radians(d), 4, 'X')
def RY(d): return Matrix.Rotation(math.radians(d), 4, 'Y')
def RZ(d): return Matrix.Rotation(math.radians(d), 4, 'Z')


# ---------------------------------------------------------------- primitives
def box(x0, x1, y0, y1, z0, z1):
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return v, f


def extrude_x(profile, x0, x1):
    """Extrude a (y, z) polygon along X. Concave profiles are fine (n-gon caps)."""
    n = len(profile)
    v = [(x0, y, z) for y, z in profile] + [(x1, y, z) for y, z in profile]
    f = [tuple(range(n - 1, -1, -1)), tuple(range(n, 2 * n))]
    f += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    return v, f


def extrude_y(profile, y0, y1):
    """Extrude an (x, z) polygon along Y."""
    n = len(profile)
    v = [(x, y0, z) for x, z in profile] + [(x, y1, z) for x, z in profile]
    f = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
    f += [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)]
    return v, f


def lathe(profile, n=16, cx=0.0, cy=0.0, phase=0.0):
    """Revolve an (r, z) profile around the vertical axis through (cx, cy)."""
    v, f = [], []
    for r, z in profile:
        for i in range(n):
            a = phase + 2 * math.pi * i / n
            v.append((cx + r * math.cos(a), cy + r * math.sin(a), z))
    m = len(profile)
    for j in range(m - 1):
        for i in range(n):
            a, b = j * n + i, j * n + (i + 1) % n
            f.append((a, b, b + n, a + n))
    if profile[0][0] > 1e-6: f.append(tuple(range(n - 1, -1, -1)))
    if profile[-1][0] > 1e-6: f.append(tuple(range((m - 1) * n, m * n)))
    return v, f


def loft(sections):
    """Skin a list of equal-length closed sections (lists of 3D points)."""
    n = len(sections[0]); v = [p for s in sections for p in s]; f = []
    for j in range(len(sections) - 1):
        for i in range(n):
            a, b = j * n + i, j * n + (i + 1) % n
            f.append((a, b, b + n, a + n))
    f.append(tuple(range(n - 1, -1, -1)))
    f.append(tuple(range((len(sections) - 1) * n, len(sections) * n)))
    return v, f


def arc(cy, cz, r, a0, a1, n):
    return [(cy + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cz + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


# ------------------------------------------------------- Blender modelling
def _obj(verts, faces):
    me = bpy.data.meshes.new('kit'); me.from_pydata(verts, [], faces); me.update()
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new('kit', me); bpy.context.scene.collection.objects.link(ob)
    return ob


def carve(base, cutters):
    """Boolean-subtract a list of (verts, faces) solids from a base solid."""
    b = _obj(*base); cs = [_obj(*c) for c in cutters]
    for c in cs:
        m = b.modifiers.new('cut', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.object = c; m.solver = 'EXACT'
    dg = bpy.context.evaluated_depsgraph_get(); ev = b.evaluated_get(dg); me = ev.to_mesh()
    out = ([tuple(v.co) for v in me.vertices], [tuple(p.vertices) for p in me.polygons])
    ev.to_mesh_clear()
    for o in [b] + cs:
        me = o.data; bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    return out


def arch_cutter(width, spring, depth0, depth1, n=8):
    """A doorway/window solid: rectangle with a round head, in (y,z), cut along X."""
    h = width / 2
    prof = [(-h, 0), (h, 0)] + arc(0, spring, h, 0, 180, n)
    return extrude_x(prof, depth0, depth1)


def xform(mesh, M):
    v, f = mesh
    return [tuple(M @ Vector(p)) for p in v], f


# ----------------------------------------------------------------- geometry
class Geo:
    def __init__(self, pal='belvedere'):
        import random
        self.pal = PALETTES[pal]; self.rnd = random.Random(3); self.n = {}
        self.v, self.f, self.c = [], [], []          # visible masonry
        self.cv, self.cf, self.cflag = [], [], []    # collision
        self.wv, self.wf = [], []                    # water
        self.sway = []                               # vertices that flutter in the wind

    def paint(self, color):
        """Turn a symbolic colour into this building's actual paint."""
        p, r = self.pal, self.rnd
        def cyc(key, a):
            i = self.n.get(key, 0); self.n[key] = i + 1
            return srgb(p[key][i % len(p[key])], a)
        def stone(key):
            c = srgb(p[key]); v = r.uniform(.90, 1.04)
            return (min(1, c[0] * v * r.uniform(.95, 1.05)), min(1, c[1] * v * r.uniform(.95, 1.05)), min(1, c[2] * v * r.uniform(.95, 1.05)), 1)
        if color == STONE: return stone('stone')
        if color == STONE2: return stone('trim')
        if color == DARK: return stone('dark')
        if color == STRIPE: return stone('stripe')
        if color == PAVE: return srgb(p['pave'])
        if color == PAVE2: return srgb(p['pave2'])
        if color == CARPET: return srgb(p['carpet'], .6)
        if color == WOOD: return srgb(p['wood'], .6)
        if color == ROOF: return cyc('roofs', .6)
        if color == LEAF: return cyc('leaves', .6)
        if color == FLAG: return cyc('flags', .6)
        if color == GOLD_A: return cyc('bends', 0)
        if color == GOLD_B: return srgb(p['bendB'], 0)
        return color

    def add(self, M, mesh, color=STONE, col=SOLID, vis=True):
        verts, faces = mesh
        flutter = vis and color == FLAG
        if vis: color = self.paint(color)
        pts = [tuple(M @ Vector(p)) for p in verts]
        if vis:
            o = len(self.v); self.v += pts
            if flutter: self.sway += [o + f[2] for f in faces if len(f) == 3]     # the free tip of a pennant
            self.f += [tuple(i + o for i in f) for f in faces]; self.c += [color] * len(faces)
        if col:
            o = len(self.cv); self.cv += pts
            self.cf += [tuple(i + o for i in f) for f in faces]; self.cflag += [col] * len(faces)

    def water(self, M, mesh):
        verts, faces = mesh
        o = len(self.wv); self.wv += [tuple(M @ Vector(p)) for p in verts]
        self.wf += [tuple(i + o for i in f) for f in faces]


# -------------------------------------------------------------------- rails
def rail(g, M, L, style):
    """A parapet of length L along +Y, centred on x=0 of M."""
    if style == 'none' or L < 0.05: return
    if style == 'cren':
        g.add(M, box(-.15, .15, 0, L, 0, .9))
        n = max(1, int(L / 1.2)); s = L / n
        for i in range(n):
            g.add(M, box(-.15, .15, i * s + s * .25, i * s + s * .75, .9, 1.35), STONE2)
    elif style == 'bal':
        g.add(M, box(-.15, .15, 0, L, 0, .12), col=0)
        n = max(1, int(L / .6)); s = L / n
        for i in range(n):
            y = (i + .5) * s
            g.add(M, lathe([(.10, .12), (.05, .48), (.10, .85)], 4, 0, y, math.pi / 4), STONE2, col=0)
        g.add(M, box(-.17, .17, 0, L, .85, 1.0))
        g.add(M, box(-.15, .15, 0, L, 0, 1.0), vis=False)
    elif style == 'curb':
        g.add(M, box(-.15, .15, 0, L, 0, .35), STONE2)
    elif style == 'wall':                      # tall crenellated curtain wall
        g.add(M, box(-.4, .4, 0, L, 0, 3.6))
        g.add(M, box(-.55, .55, 0, L, 3.0, 3.2), STONE2, col=0)
        n = max(1, int(L / 1.6)); s = L / n
        for i in range(n):
            g.add(M, box(-.4, .4, i * s + s * .2, i * s + s * .8, 3.6, 4.3), STONE2, col=0)
    elif style == 'arcade':                    # sill, columns and arches
        g.add(M, box(-.15, .15, 0, L, 0, .8))
        n = max(1, round(L / 3)); b = L / n
        for i in range(n):
            y0 = i * b; a = b / 2 - .2
            prof = [(y0, 3.2), (y0 + b, 3.2), (y0 + b, 2.2), (y0 + b - .2, 2.2)]
            prof += [(y0 + b / 2 + a * math.cos(t), 2.2 + .8 * math.sin(t)) for t in [math.pi * k / 8 for k in range(1, 8)]]
            prof += [(y0 + .2, 2.2), (y0, 2.2)]
            g.add(M, extrude_x(prof, -.15, .15), col=0)
            for yc in (y0 + .1, y0 + b - .1):
                g.add(M, lathe([(.13, .8), (.10, 2.1), (.16, 2.2)], 6, 0, yc), STONE2, col=0)
        g.add(M, box(-.15, .15, 0, L, 0, 3.2), vis=False)


def perimeter(g, M, hx, ly, open_edges, style, gap=2 * HW, inset=.15):
    """Rails round a rectangle x[-hx,hx] y[0,ly]; open edges get a central gap."""
    edges = {'B': ((-hx, 0), -90, 2 * hx), 'R': ((hx, 0), 0, ly), 'F': ((hx, ly), 90, 2 * hx), 'L': ((-hx, ly), 180, ly)}
    for name, ((sx, sy), ang, length) in edges.items():
        E = M @ T((sx, sy, 0)) @ RZ(ang) @ T((-inset, 0, 0))
        if name in open_edges:
            seg = (length - gap) / 2
            rail(g, E, seg, style); rail(g, E @ T((0, seg + gap, 0)), seg, style)
            if style == 'wall':                # gate head over the opening
                prof = [(seg, 4.0), (seg + gap, 4.0), (seg + gap, 2.4)]
                prof += [(seg + gap / 2 + gap / 2 * math.cos(t), 2.4 + 1.0 * math.sin(t)) for t in [math.pi * k / 10 for k in range(1, 10)]]
                prof += [(seg, 2.4)]
                g.add(E, extrude_x(prof, -.4, .4))
                g.add(E, box(-.4, .4, seg + .3, seg + gap - .3, 4.0, 4.6), STONE2, col=0)
        else:
            rail(g, E, length, style)


def arches_under(g, M, L, depth, tiers=1, hw=1.7):
    """Round arches on piers below a deck, like a bridge or an aqueduct."""
    n = max(1, round(L / 6)); b = L / n; a = b / 2 - .7
    step = a + 1.2 + 2.6
    for k in range(tiers):
        top = -TH - k * step
        zc = top - .6 - a; i = .08 if k else 0            # lower tiers sit inside the piers, not flush with them
        for j in range(n):
            y0 = j * b; ya = y0 + (i if j == 0 else 0); yb = y0 + b - (i if j == n - 1 else 0)
            prof = [(ya, top), (yb, top), (yb, zc), (y0 + b / 2 + a, zc)] + \
                [(y0 + b / 2 + a * math.cos(t), zc + a * math.sin(t)) for t in [math.pi * q / 10 for q in range(1, 10)]] + \
                [(y0 + b / 2 - a, zc), (ya, zc)]
            g.add(M, extrude_x(prof, -hw + i, hw - i), STONE2 if k % 2 else STONE)
        if k: g.add(M, box(-hw - .15, hw + .15, 0, L, top - .05, top + .25), STONE2, col=0)
    for j in range(n + 1):
        w = .7 if 0 < j < n else .35
        y = j * b
        y0, y1 = (y - w, y + w) if 0 < j < n else ((0, .7) if j == 0 else (L - .7, L))
        g.add(M, box(-hw, hw, y0, y1, -depth, -TH - .6 - a), DARK)
        yc = (y0 + y1) / 2                                     # each pier ends in a point
        g.add(M, ([(-hw, y0, -depth), (hw, y0, -depth), (hw, y1, -depth), (-hw, y1, -depth), (0, yc, -depth - 1.5)], [(0, 1, 2, 3), (1, 0, 4), (2, 1, 4), (3, 2, 4), (0, 3, 4)]), STONE2, col=0)
        g.add(M, box(-hw - .12, hw + .12, y0 - .1, y1 + .1, -TH - .6 - a - .3, -TH - .6 - a), STONE2, col=0)


def flag(g, M, h=1.9):
    """A pennant on a pole, standing on M."""
    M = M @ RZ(g.rnd.uniform(0, 360))
    g.add(M, lathe([(.045, 0), (.045, h)], 4), WOOD, col=0)
    g.add(M, lathe([(.11, h), (0, h + .16)], 6), GOLD_B, col=0)
    g.add(M, ([(0, 0, h - .05), (0, 0, h - .65), (1.25, 0, h - .35)], [(0, 1, 2)]), FLAG, col=0)


def tree(g, M, kind=0, s=1.0, pot=True):
    """Clipped topiary: a ball, a cone, or two balls on a stick."""
    M = M @ Matrix.Scale(s, 4)
    if pot: g.add(M, lathe([(.34, 0), (.5, .55), (.4, .55)], 8), STONE2, col=0)
    g.add(M, lathe([(.12, .3), (.09, 1.5)], 6), WOOD, col=0)
    def ball(r, z): return lathe([(0, z - r)] + [(r * math.sin(math.radians(q)), z - r * math.cos(math.radians(q))) for q in range(30, 180, 30)] + [(0, z + r)], 10)
    if kind % 3 == 0: g.add(M, ball(.95, 2.2), LEAF, col=0)
    elif kind % 3 == 1: g.add(M, lathe([(.95, 1.1), (0, 3.6)], 10), LEAF, col=0)
    else:
        g.add(M, ball(.75, 1.9), LEAF, col=0); g.add(M, lathe([(.07, 2.5), (.07, 3.0)], 6), WOOD, col=0); g.add(M, ball(.5, 3.3), LEAF, col=0)


def bunting(g, M, L):
    """Strings of pennants along both sides of a walk."""
    n = max(4, round(L / .75))
    for sx in (-1, 1):
        x = sx * RAIL
        for y in (.3, L - .3): g.add(M, lathe([(.05, .9), (.05, 3.1)], 4, x, y), WOOD, col=0)
        for i in range(n):
            u = (i + .5) / n; y = .3 + (L - .6) * u; z = 3.05 - .55 * math.sin(math.pi * u)
            g.add(M, ([(x, y - .26, z), (x, y + .26, z), (x, y, z - .5)], [(0, 1, 2)]), FLAG, col=0)


def chequer(g, M, x0, y0, n, size, z=.02):
    """Alternate squares of a second paving colour."""
    for i in range(n):
        for j in range(n):
            if (i + j) % 2: continue
            a, b = x0 + i * size, y0 + j * size
            g.add(M, ([(a, b, z), (a + size, b, z), (a + size, b + size, z), (a, b + size, z)], [(0, 1, 2, 3)]), PAVE2, col=0)


def pavilion(g, M, r=2.3, roof='dome', h=3.3):
    """Four columns and a roof, centred on M."""
    for sx in (-1, 1):
        for sy in (-1, 1):
            g.add(M, lathe([(.26, 0), (.2, .25), (.17, h - .3), (.27, h)], 8, sx * r, sy * r), STONE2)
    e = r + .45
    g.add(M, carve(box(-e, e, -e, e, h, h + .45), [box(-r + .3, r - .3, -r + .3, r - .3, h - 1, h + 1)]), STONE)
    if roof == 'dome':
        prof = [(e * math.cos(math.radians(t)), h + .45 + e * .95 * math.sin(math.radians(t))) for t in range(0, 90, 15)] + [(.12, h + .45 + e * .95), (.12, h + 1.3 + e), (0, h + 1.7 + e)]
        g.add(M, lathe([(e, h + .45)] + prof[1:], 16), ROOF); flag(g, M @ T((0, 0, h + 1.6 + e)), 1.5)
    elif roof == 'pyr':
        g.add(M, lathe([(e * 1.5, h + .45), (0, h + .45 + e * 1.3)], 4, 0, 0, math.pi / 4), ROOF); flag(g, M @ T((0, 0, h + .35 + e * 1.3)))
    else:
        g.add(M, lathe([(e + .2, h + .45), (0, h + .45 + e * 1.8)], 12), ROOF); flag(g, M @ T((0, 0, h + .35 + e * 1.8)))


def turret(g, M, r=2.0, z0=-4, z1=6.5):
    g.add(M, lathe([(r * 1.08, z0), (r, z0 + 2)], 12), STONE)
    n = max(2, round((z1 - z0 - 2.6) / 1.1)); dz = (z1 - z0 - 2.6) / n            # candy-striped drum
    for i in range(n):
        g.add(M, lathe([(r, z0 + 2 + i * dz), (r, z0 + 2 + (i + 1) * dz)], 12), STRIPE if i % 2 else STONE)
    g.add(M, lathe([(r, z1 - .6), (r + .3, z1 - .4), (r + .3, z1)], 12), STONE2)
    g.add(M, lathe([(r + .55, z1), (0, z1 + r * 1.9)], 12), ROOF); flag(g, M @ T((0, 0, z1 + r * 1.9 - .1)))


def keep(g, M, s=3.0, h=11.0, roof=True):
    """A square tower with arched windows cut through it, centred on M."""
    cut = []
    for k in range(4):
        Rk = RZ(90 * k)
        for z in (2.2, 6.2):
            if z + 2.5 < h:
                cut.append(xform(arch_cutter(1.1, 1.3, s - .7, s + .5), Rk @ T((0, 0, z))))
    g.add(M, carve(box(-s, s, -s, s, 0, h), cut), STONE)
    g.add(M, box(-s - .25, s + .25, -s - .25, s + .25, h - .5, h - .2), STONE2, col=0)
    perimeter(g, M @ T((0, -s - .2, h)), s + .2, 2 * s + .4, '', 'cren')
    if roof: g.add(M, lathe([(s * 1.05, h), (0, h + s * 1.6)], 4, 0, 0, math.pi / 4), ROOF); flag(g, M @ T((0, 0, h + s * 1.6 - .1)), 2.4)
    for k in range(4):                                  # banners below the windows
        Rk = M @ RZ(90 * k)
        g.add(Rk, ([(s + .03, -.55, 1.9), (s + .03, .55, 1.9), (s + .03, .55, .5), (s + .03, 0, .15), (s + .03, -.55, .5)], [(0, 1, 2, 3, 4)]), FLAG, col=0)


# ------------------------------------------------------------------- turtle
class Turtle:
    def __init__(self, geo, M=None, style='cren'):
        self.g = geo; self.M = M or Matrix.Identity(4)
        self.style = style; self.tour = []; self.items = []; self.exit = None; self.stack = []
        self.spawn = None; self.links = []

    # bookkeeping
    def tp(self, p=(0, 0, 0), up=(0, 0, 1)):
        w = self.M @ Vector(p); u = (self.M.to_3x3() @ Vector(up)).normalized()
        self.tour.append((w.x, w.y, w.z, u.x, u.y, u.z))

    def start(self):
        f = self.M.to_3x3() @ Vector((0, 1, 0))
        self.tp(); self.spawn = (self.tour[-1], (f.x, f.y, f.z))

    def item(self, p=(0, 0, 0)):
        w = self.M @ Vector((p[0], p[1], p[2] + 1.35))
        self.tp(p); self.items.append({'pos': (w.x, w.y, w.z), 'tour': len(self.tour) - 1})

    def finish(self, p=(0, 0, 0)):
        w = self.M @ Vector((p[0], p[1], p[2] + 1.5))
        self.tp(p); self.exit = {'pos': (w.x, w.y, w.z), 'tour': len(self.tour) - 1}

    def push(self): self.stack.append((self.M.copy(), len(self.tour), self.style))

    def pop(self):
        M, n, st = self.stack.pop()
        back = self.tour[n - 1:-1][::-1] if n > 0 else []
        self.tour += back
        self.M = M; self.style = st

    def link(self):
        """Declare that the turtle has arrived somewhere another part of the route also reaches: a loop."""
        self.links.append((self.stack[-1][1] if self.stack else 0, len(self.tour) - 1))

    def join(self): self.link(); self.pop()

    def check_links(self):
        """Every declared loop must really close. Returns the number that do not."""
        bad = 0
        for a, b in self.links:
            p = self.tour[b]
            ok = any((i < a - 1 or i > 2 * b - a + 2) and sum((p[k] - q[k]) ** 2 for k in range(3)) < .6 and sum(p[k] * q[k] for k in range(3, 6)) > .9
                     for i, q in enumerate(self.tour))
            if not ok: bad += 1; print('  ! loop does not close at', tuple(round(v, 1) for v in p[:3]))
        return bad

    def turn(self, d): self.M = self.M @ RZ(90 if d == 'L' else -90 if d == 'R' else 180)

    def skip(self, L):
        n = max(1, round(L / 2))
        for i in range(1, n + 1): self.tp((0, L * i / n, 0))
        self.M = self.M @ T((0, L, 0))

    # straight pieces
    def walk(self, L, style=None, under=None, depth=14, tiers=1, water=False, roof=False):
        g, M = self.g, self.M; st = style or self.style
        g.add(M, box(-HW, HW, 0, L, -TH, 0), PAVE)
        g.add(M, box(-HW - .12, HW + .12, 0, L, -.3, -.12), STONE2, col=0)
        for s in (-1, 1): rail(g, M @ T((s * RAIL, 0, 0)), L, st)
        for i in range(max(1, round(L / 2))):
            y = (i + .5) * L / max(1, round(L / 2))
            for s in (-1, 1):
                g.add(M, extrude_y([(s * (HW - .5), -TH - .55), (s * (HW + .12), -.3), (s * (HW - .5), -.3)], y - .15, y + .15), STONE2, col=0)
        if st == 'bal': g.add(M, ([(-.7, 0, .02), (.7, 0, .02), (.7, L, .02), (-.7, L, .02)], [(0, 1, 2, 3)]), CARPET, col=0)
        if st in ('cren', 'bal') and L >= 10 and not roof: bunting(g, M, L)
        if st == 'arcade' or roof:
            g.add(M, box(-HW - .1, HW + .1, 0, L, 3.2, 3.45), STONE2)
            g.add(M, extrude_y([(-HW - .45, 3.45), (HW + .45, 3.45), (0, 4.9)], -.2, L + .2), ROOF)
        if under == 'arch': arches_under(g, M, L, depth, tiers)
        elif under == 'solid': g.add(M, box(-HW + .3, HW - .3, 0, L, -depth, -TH), DARK)
        if water: g.water(M, ([(-1.7, 0, .12), (1.7, 0, .12), (1.7, L, .12), (-1.7, L, .12)], [(0, 1, 2, 3)]))
        self.skip(L)

    def gate(self):
        """An arched gatehouse straddling the path."""
        g, M = self.g, self.M
        body = box(-3.4, 3.4, -.9, .9, 0, 5.2)
        g.add(M, carve(body, [xform(arch_cutter(2 * HW - .6, 2.3, -3, 3), RZ(90))]), STONE)
        g.add(M, box(-3.6, 3.6, -1.1, 1.1, 4.5, 4.75), STONE2, col=0)
        perimeter(g, M @ T((0, -1.0, 5.2)), 3.5, 2.0, '', 'cren')

    def stairs(self, dz, style=None):
        g, M = self.g, self.M; st = style or self.style
        n = round(abs(dz) / .2); run = .4; L = n * run; s = 1 if dz > 0 else -1
        for i in range(n):
            top = (i + 1) * .2 if s > 0 else -i * .2
            g.add(M, box(-HW, HW, i * run, (i + 1) * run, top - .2 - TH, top), PAVE, col=0)
        # collision: one smooth ramp
        g.add(M, extrude_x([(0, 0), (0, .1), (L, dz + .1), (L, dz), (L, dz - TH), (0, -TH)], -HW, HW), col=SOLID, vis=False)
        h = .95 if st != 'none' else 0
        if h:
            for sx in (-1, 1):
                x0, x1 = sx * RAIL - .15, sx * RAIL + .15
                g.add(M, extrude_x([(0, -TH), (L, dz - TH), (L, dz + h), (0, h)], min(x0, x1), max(x0, x1)), STONE)
                g.add(M, extrude_x([(0, h), (L, dz + h), (L, dz + h + .12), (0, h + .12)], min(x0, x1) - .05, max(x0, x1) + .05), STONE2, col=0)
        m = max(2, round(L / 1.2))
        for i in range(1, m + 1): self.tp((0, L * i / m, dz * i / m + .1 * (i < m)))
        self.M = M @ T((0, L, dz))

    # gravity bends
    def bend_up(self, build=True):
        """Concave quarter-pipe: the wall ahead becomes the floor."""
        g, M, R, N = self.g, self.M, R_UP, 12
        pts = [(R * math.sin(math.radians(90 * i / N)), R - R * math.cos(math.radians(90 * i / N))) for i in range(N + 1)]
        if build:
            for i in range(N):
                (y0, z0), (y1, z1) = pts[i], pts[i + 1]
                g.add(M, ([(-HW, y0, z0), (HW, y0, z0), (HW, y1, z1), (-HW, y1, z1)], [(0, 1, 2, 3)]), GOLD_A if i % 2 else GOLD_B, col=BEND)
            back = [(0, -TH), (R + TH, -TH), (R + TH, R)] + pts[::-1]
            g.add(M, extrude_x([(y, z - .02) for y, z in back[:3]] + [(y + .014, z - .014) for y, z in pts[::-1]], -HW, HW), STONE, col=0)
            inner = [((R - .95) * math.sin(math.radians(90 * i / N)), R - (R - .95) * math.cos(math.radians(90 * i / N))) for i in range(N + 1)]
            for sx in (-1, 1):
                g.add(M, extrude_x(pts + inner[::-1], sx * RAIL - .15, sx * RAIL + .15), STONE)
        for i in range(1, N + 1):
            a = math.radians(90 * i / N)
            self.tp((0, pts[i][0], pts[i][1]), (0, -math.sin(a), math.cos(a)))
        self.M = M @ T((0, R, R)) @ RX(90)

    def bend_down(self, build=True):
        """Convex roll over an edge: the wall below becomes the floor."""
        g, M, R, N = self.g, self.M, R_DOWN, 12
        pts = [(R * math.sin(math.radians(90 * i / N)), -R + R * math.cos(math.radians(90 * i / N))) for i in range(N + 1)]
        if build:
            for i in range(N):
                (y0, z0), (y1, z1) = pts[i], pts[i + 1]
                g.add(M, ([(-HW, y0, z0), (HW, y0, z0), (HW, y1, z1), (-HW, y1, z1)], [(0, 1, 2, 3)]), GOLD_A if i % 2 else GOLD_B, col=BEND)
            g.add(M, extrude_x([(0, -R)] + [(y * .995, -R + (z + R) * .995) for y, z in pts], -HW, HW), STONE, col=0)
            outer = [((R + .95) * math.sin(math.radians(90 * i / N)), -R + (R + .95) * math.cos(math.radians(90 * i / N))) for i in range(N + 1)]
            for sx in (-1, 1):
                g.add(M, extrude_x(outer + pts[::-1], sx * RAIL - .15, sx * RAIL + .15), STONE)
        for i in range(1, N + 1):
            a = math.radians(90 * i / N)
            self.tp((0, pts[i][0], pts[i][1]), (0, math.sin(a), math.cos(a)))
        self.M = M @ T((0, R, -R)) @ RX(-90)

    def twist(self, d, L=14):
        """A bridge that rolls a quarter turn along its length."""
        g, M, N = self.g, self.M, 20; s = 1 if d == 'R' else -1
        def sec(i, rect):
            a = s * math.radians(90 * i / N); y = L * i / N; c, sn = math.cos(a), math.sin(a)
            return [(x * c + z * sn, y, -x * sn + z * c) for x, z in rect]
        deck = [(-HW, -TH), (HW, -TH), (HW, -.02), (-HW, -.02)]
        g.add(M, loft([sec(i, deck) for i in range(N + 1)]), STONE, col=0)
        for i in range(N):
            a, b = sec(i, [(-HW, 0), (HW, 0)]), sec(i + 1, [(-HW, 0), (HW, 0)])
            g.add(M, ([a[0], a[1], b[1], b[0]], [(0, 1, 2, 3)]), GOLD_A if i % 2 else GOLD_B, col=BEND)
        for sx in (-1, 1):
            r = [(sx * RAIL - .15, 0), (sx * RAIL + .15, 0), (sx * RAIL + .15, .95), (sx * RAIL - .15, .95)]
            g.add(M, loft([sec(i, r) for i in range(N + 1)]), STONE)
        for i in range(1, N + 1):
            a = s * math.radians(90 * i / N)
            self.tp((0, L * i / N, 0), (math.sin(a), 0, math.cos(a)))
        self.M = M @ T((0, L, 0)) @ RY(s * 90)

    # nodes
    def plat(self, exits='F', size=6.0, style=None, under=None, depth=12, top=None):
        """A square landing. Leaves the turtle at its centre."""
        g, M = self.g, self.M; h = size / 2; st = style or self.style
        g.add(M, box(-h, h, 0, size, -TH, 0), PAVE)
        g.add(M, box(-h - .15, h + .15, -.15, size + .15, -.32, -.12), STONE2, col=0)
        perimeter(g, M, h, size, 'B' + exits, st)
        C = M @ T((0, h, 0))
        e = h - 1.0
        g.add(C, ([(-e, -e, .02), (e, -e, .02), (e, e, .02), (-e, e, .02)], [(0, 1, 2, 3)]), PAVE2, col=0)
        g.add(C @ RZ(45), ([(-e * .68, -e * .68, .035), (e * .68, -e * .68, .035), (e * .68, e * .68, .035), (-e * .68, e * .68, .035)], [(0, 1, 2, 3)]), PAVE, col=0)
        if st in ('cren', 'bal') and not top:
            for sx in (-1, 1):
                for sy in (-1, 1):
                    g.add(C, lathe([(.24, 0), (.24, 1.5), (.34, 1.5), (0, 2.5)], 4, sx * (h - .15), sy * (h - .15), math.pi / 4), STONE2, col=0)
        if under == 'sq':
            q = math.sqrt(2) * h                                   # a corbelled, tapering foot, as if the tower grew from nothing
            g.add(C, lathe([(q - .4, -1.9), (q - .4, -TH)], 4, 0, 0, math.pi / 4), DARK)
            g.add(C, lathe([(q * .80, -2.4), (q - .1, -2.1), (q - .1, -1.8)], 4, 0, 0, math.pi / 4), STONE2)
            g.add(C, lathe([(q * .42, -depth), (q * .56, -depth * .62), (q * .80, -2.4)], 4, 0, 0, math.pi / 4), DARK)
            g.add(C, lathe([(q * .30, -depth - .7), (q * .48, -depth - .3), (q * .48, -depth)], 4, 0, 0, math.pi / 4), STONE2)
            g.add(C, lathe([(0, -depth - 2.6), (q * .28, -depth - .7)], 4, 0, 0, math.pi / 4), ROOF)
        elif under == 'round':
            g.add(C, lathe([(h * .5, -depth), (h * .62, -depth * .55), (h * .88, -2.2), (h * 1.3, -TH)], 14), DARK)
            g.add(C, lathe([(h * .40, -depth - .7), (h * .60, -depth - .3), (h * .60, -depth)], 14), STONE2)
            g.add(C, lathe([(0, -depth - 2.8), (h * .38, -depth - .7)], 14), ROOF)
        if top: pavilion(g, C, h - .7, top)
        self.skip(h)

    def leave(self, d, size=6.0):
        if d != 'F': self.turn(d)
        self.skip(size / 2)

    def court(self, n=24.0, exits='F', feature='castle', depth=18):
        """A castle courtyard: curtain walls, corner turrets, a keep and a cloister. Leaves the turtle at its centre."""
        g, M = self.g, self.M; h = n / 2
        g.add(M, box(-h, h, 0, n, -.6, 0), PAVE)
        g.add(M, box(-h + .6, h - .6, .6, n - .6, -depth, -.6), DARK)
        g.add(M, box(-h - .2, h + .2, -.2, n + .2, -1.0, -.6), STONE2, col=0)
        K = M @ T((0, h, -depth)); q = math.sqrt(2) * h            # the rock it stands on, hanging in the air
        g.add(K, lathe([(q * .84, -.8), (q * .99, 0)], 4, 0, 0, math.pi / 4), STONE2)
        g.add(K, lathe([(0, -h * 1.15), (q * .20, -h * .72), (q * .52, -h * .34), (q * .82, -.8)], 4, 0, 0, math.pi / 4), DARK)
        for k in range(4):                         # buttresses down the base
            Rk = M @ T((0, h, 0)) @ RZ(90 * k)
            for x in (-h * .55, 0, h * .55):
                g.add(Rk, extrude_x([(h - .7, -depth), (h + .9, -depth), (h - .5, -1.0), (h - .7, -1.0)], x - .6, x + .6), STONE2, col=0)
        perimeter(g, M, h, n, 'B' + exits, 'wall', inset=.4)
        for sx in (-1, 1):
            for y in (0, n):
                turret(g, M @ T((sx * h, y, 0)), 2.2, -6, 7.4)
        C = M @ T((0, h, 0))
        chequer(g, C, -h + 1.5, -h + 1.5, round((n - 3) / 3), 3.0)
        if feature:
            for i, (x, y) in enumerate(((h - 3.2, -h + 3.2), (h - 3.2, -3.4), (h - 3.2, 2.6), (-3.2, h - 2.8), (3.0, -h + 2.6), (-1.2, -h + 2.6))):
                tree(g, C @ T((x, y, 0)), i, 1.25)
            keep(g, C @ T((h - 5.0, h - 5.0, 0)), 2.8, 13 if feature == 'castle' else 9)
            # cloister along the left wall
            A = C @ T((-h + 3.6, -h + 2.5, 0))
            if 'L' in exits:                   # leave the west gate clear
                seg = (n - 5.0 - 4.4) / 2
                rail(g, A, seg, 'arcade'); rail(g, A @ T((0, seg + 4.4, 0)), seg, 'arcade')
            else: rail(g, A, n - 5.0, 'arcade')
            g.add(A, extrude_y([(-2.9, 3.9), (.35, 3.2), (.35, 3.4), (-2.9, 4.2)], -.2, n - 4.8), ROOF)
            # fountain
            Fm = C @ T((-4.8, -5.2, 0))
            g.add(Fm, carve(lathe([(1.8, 0), (1.8, .6)], 8), [lathe([(1.45, .2), (1.45, 1)], 8)]), STONE2)
            g.add(Fm, lathe([(.24, 0), (.15, 1.5), (.55, 1.62), (.55, 1.72), (0, 2.2)], 8), STONE)
            g.water(Fm, lathe([(0, .45), (1.45, .45)], 8))
        self.skip(h)

    def spiral(self, turns=1, h=6.0, depth=14, d='L'):
        """A stair winding up inside a round tower. Full turns only, so the path leaves heading the way it came in."""
        g, M0 = self.g, self.M; N = 30; H = h * turns
        mir = Matrix.Scale(-1, 4, (1, 0, 0)) if d == 'R' else Matrix.Identity(4)
        M = M0 @ mir
        ax = -2.5
        def P(a, r, z): return (ax + r * math.cos(a), r * math.sin(a), z)
        for i in range(N * turns):
            a0, a1 = 2 * math.pi * i / N, 2 * math.pi * (i + 1) / N; top = (i + 1) * h / N
            v = [P(a0, .45, top - .6), P(a0, 4.55, top - .6), P(a1, 4.55, top - .6), P(a1, .45, top - .6),
                 P(a0, .45, top), P(a0, 4.55, top), P(a1, 4.55, top), P(a1, .45, top)]
            g.add(M, (v, box(0, 1, 0, 1, 0, 1)[1]), PAVE, col=0)
            z0, z1 = i * h / N + .1, (i + 1) * h / N + .1
            g.add(M, ([P(a0, .4, z0), P(a0, 4.6, z0), P(a1, 4.6, z1), P(a1, .4, z1)], [(0, 1, 2, 3)]), vis=False)
        g.add(M, lathe([(.5, -depth), (.5, H + 3.4)], 8, ax, 0), STONE2)
        zt = H + 3.6
        shell = lathe([(5.25, -depth), (5.05, -depth + 4), (5.05, zt)], 20, ax, 0)
        cut = [lathe([(4.6, -depth + 1), (4.6, zt + 1)], 20, ax, 0),
               xform(arch_cutter(2 * HW - .3, 2.2, -8, 0.2), RZ(90)),
               xform(arch_cutter(2 * HW - .3, 2.2, -0.2, 8), T((0, 0, H)) @ RZ(90))]
        for k in range(turns * 3):
            a = math.radians(55 + 120 * k)
            cut.append(xform(arch_cutter(.9, 1.2, 4, 6), T((ax, 0, 2.2 + h * (k + 1.2) / 3)) @ RZ(math.degrees(a))))
        g.add(M, carve(shell, cut), STONE)
        g.add(M, lathe([(5.2, zt - .5), (5.5, zt - .3), (5.5, zt)], 20, ax, 0), STONE2, col=0)
        g.add(M, lathe([(5.8, zt), (0, zt + 6.5)], 20, ax, 0), ROOF); flag(g, M @ T((ax, 0, zt + 6.4)), 2.6)
        self.M = M
        m = 24 * turns
        for i in range(1, m + 1):
            a = 2 * math.pi * turns * i / m
            self.tp(P(a, 2.5, H * i / m + .1 * (i < m)))
        self.M = M0 @ T((0, 0, H))

    def belvedere(self, r=4.2):
        """A round, domed pavilion. Leaves the turtle at its centre."""
        g, M = self.g, self.M
        C = M @ T((0, r, 0))
        g.add(C, lathe([(r * .8, -9), (r * .8, -1.6), (r + .3, -TH), (r + .3, 0)], 16), STONE)
        g.add(C, lathe([(r + .3, -TH), (r + .3, 0)], 16), PAVE, col=0)
        for k in range(8):
            a = math.radians(22.5 + 45 * k)
            g.add(C, lathe([(.3, 0), (.2, .3), (.17, 3.4), (.3, 3.7)], 8, (r - .4) * math.cos(a), (r - .4) * math.sin(a)), STONE2)
        g.add(C, carve(lathe([(r + .1, 3.7), (r + .1, 4.3)], 16), [lathe([(r - .9, 3), (r - .9, 5)], 16)]), STONE)
        dome = [(r + .2, 4.3)] + [((r + .1) * math.cos(math.radians(t)), 4.3 + (r + .1) * .9 * math.sin(math.radians(t))) for t in range(10, 90, 10)]
        top = 4.3 + (r + .1) * .9
        g.add(C, lathe(dome + [(.5, top), (.5, top + .9), (.75, top + 1.0), (0, top + 2.0)], 16), ROOF); flag(g, C @ T((0, 0, top + 1.9)), 2.4)
        g.add(C, lathe([(r - 1.2, .02), (r - .2, .02)], 16), PAVE2, col=0)
        self.skip(r)


# ------------------------------------------------------------------ follies
def folly(g, M, kind):
    """Unreachable architecture that fills the void: built by a throwaway turtle."""
    t = Turtle(g, M, style='cren')
    if kind == 0:      # house of stairs
        t.plat('F', top='pyr', under='sq', depth=7); t.leave('F'); t.stairs(3); t.plat('R', under='sq', depth=10)
        t.leave('R'); t.stairs(3); t.plat('R', top='dome'); t.leave('R'); t.stairs(3, 'bal'); t.plat('', top='cone')
    elif kind == 1:    # covered bridge between two pavilions
        t.plat('F', top='dome', under='round', depth=9); t.leave('F'); t.walk(18, 'arcade', under='arch', depth=9); t.plat('', top='dome', under='round', depth=9)
    elif kind == 2:    # a lonely keep
        t.plat('', size=9, under='sq', depth=9); keep(g, t.M, 2.8, 12)
    elif kind == 3:    # a length of aqueduct
        t.walk(24, 'curb', under='arch', depth=13, tiers=2, water=True)
    elif kind == 4:    # stair tower
        t.walk(6, 'bal'); t.spiral(1, 6, depth=9); t.walk(6, 'bal'); t.plat('', top='cone')
    elif kind == 6:    # a balloon that has slipped its mooring
        C = M @ T((0, 9, 4)); r = 4.2; n = 12
        prof = [(r * math.sin(math.radians(a)) * (1 if a > 60 else .55 + .45 * a / 60), -r * 1.15 * math.cos(math.radians(a))) for a in range(15, 180, 15)] + [(0, r * 1.15)]
        for k in range(n):                      # gores in alternating colours
            a0, a1 = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
            v = [(q * math.cos(a), q * math.sin(a), z) for q, z in prof for a in (a0, a1)]
            f = [(2 * j, 2 * j + 1, 2 * j + 3, 2 * j + 2) for j in range(len(prof) - 1)]
            g.add(C, (v, f), FLAG if k % 2 else GOLD_B, col=0)
        g.add(C, box(-.8, .8, -.8, .8, -r * 1.15 - 3.2, -r * 1.15 - 2.0), WOOD, col=0)
        for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            g.add(C, lathe([(.03, -r * 1.15 - 2.0), (.03, -r * .95)], 3, sx * .75, sy * .75), WOOD, col=0)
    else:              # a bridge that turns over
        t.plat('F', top='pyr'); t.leave('F'); t.walk(6, 'bal', under='arch', depth=7); t.twist('R'); t.walk(6, 'bal'); t.plat('', top='dome')


def scatter(g, tour, count, seed, near=16.0, reach=(20, 44)):
    """Place follies around the route, in every orientation, wherever there is room."""
    import random
    g.main = len(g.f)                              # faces from here on are scenery: less light resolution
    rnd = random.Random(seed); placed = []; rots = []
    for a in (RX(0), RX(90), RX(-90), RX(180), RY(90), RY(-90)):
        for k in range(4): rots.append(a @ RZ(90 * k))
    pts = [Vector(p[:3]) for p in tour[::3]]
    tries = 0
    while len(placed) < count and tries < 4000:
        tries += 1
        base = rnd.choice(pts)
        d = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1)))
        if d.length < .2: continue
        c = base + d.normalized() * rnd.uniform(*reach)
        if any((c - p).length < near + 11 for p in pts): continue
        if any((c - q).length < 27 for q in placed): continue
        placed.append(c)
        folly(g, T(c) @ rnd.choice(rots) @ T((0, -9, 0)), len(placed) % 7)
    return len(placed)
