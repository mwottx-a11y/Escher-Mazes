"""The three buildings. Each function drives a Turtle and returns it."""
from kit import *


def belvedere(g):
    """A castle whose bridges fold back over its own courtyard. Three ways round: by the
    stair tower, straight up the east wall, or out of the west gate through the garden."""
    t = Turtle(g, style='cren')
    t.M = T((0, -12, 0))
    t.court(24, 'FL'); t.tour.clear(); t.start()
    t.push(); t.turn('R'); t.skip(5); t.item(); t.pop()
    # west gate: down the steps and along the garden walk, which comes back to the bridge
    t.push(); t.turn('L'); t.skip(12); t.walk(3); t.stairs(-3)
    t.plat('R', top='pyr', under='round', depth=14)
    t.leave('R'); t.walk(21, 'bal', under='arch', depth=12); t.skip(3); t.join()
    t.skip(12); t.gate()
    t.walk(12, under='arch', depth=20)
    t.plat('FLR', top='dome', under='round', depth=22)
    # east: straight up the wall and over its top, a short cut to the high bridge
    t.push(); t.leave('R'); t.walk(6, 'bal'); t.bend_up(); t.walk(2, 'bal', under='solid', depth=2.5); t.bend_down()
    t.walk(5, 'bal'); t.skip(3); t.join()
    # west: the garden pavilion
    t.push(); t.leave('L'); t.walk(6); t.stairs(-3); t.walk(6, 'bal', under='arch', depth=12)
    t.plat('L', top='cone', under='round', depth=14); t.item(); t.pop()
    # north: the stair tower
    t.leave('F'); t.stairs(3); t.walk(6, 'arcade')
    t.spiral(1, 6, depth=26)
    t.walk(6, 'arcade'); t.plat('R', top='cone', under='sq', depth=30)
    t.leave('R'); t.walk(18, 'arcade', under='arch', depth=24)
    t.plat('R', top='dome', under='round', depth=30)
    # back south, high above the courtyard
    t.leave('R'); t.walk(18, 'bal', under='arch', depth=24)
    t.plat('FR', under='sq', depth=6)
    # over the edge and down the face
    t.leave('F'); t.bend_down(); t.walk(12, 'bal', under='arch', depth=7); t.bend_up()
    t.walk(12, under='arch', depth=16)
    t.plat('FL', top='pyr', under='sq', depth=18)
    # the low road east: a long way round to the far courtyard's side gate
    t.push(); t.leave('L'); t.walk(12, under='arch', depth=16); t.plat('R', top='dome', under='round', depth=18)
    t.leave('R'); t.walk(12, 'bal', under='arch', depth=16); t.stairs(3); t.walk(6)
    t.plat('F', top='cone', under='sq', depth=16); t.item()
    t.leave('F'); t.walk(12, 'arcade', under='arch', depth=14); t.stairs(3); t.walk(21, under='arch', depth=14)
    t.plat('F', top='dome', under='round', depth=16); t.leave('F'); t.walk(10, 'bal')
    t.plat('R', under='sq', depth=10); t.leave('R'); t.walk(3); t.skip(12); t.join()
    # the high road: two bridges that turn over
    t.leave('F'); t.stairs(3)
    t.walk(6, 'bal'); t.twist('R'); t.walk(6, 'bal'); t.plat('F', top='pyr', under='sq', depth=6); t.item()
    t.leave('F'); t.walk(6, 'bal'); t.twist('L'); t.walk(6)
    t.stairs(3); t.gate(); t.walk(6, under='arch', depth=20)
    t.court(24, 'L', 'keep')
    t.push(); t.turn('L'); t.skip(4); t.finish(); t.pop()
    scatter(g, t.tour, 14, 11)
    return t


def waterfall(g):
    """An aqueduct that is its own source: a square ring walked on the inside, with a great
    column joining its floor to its ceiling and a landing half way up that reaches its wall."""
    t = Turtle(g, style='cren')
    t.M = T((40, 0, 0)) @ RZ(90)             # heading -X toward the ring
    t.plat('F', top='dome', under='round', depth=20); t.tour.clear(); t.start()
    t.leave('F'); t.walk(12, under='arch', depth=18); t.gate(); t.walk(12, under='arch', depth=18)
    t.plat('FLR', style='curb', under='sq', depth=16)           # ring node A (bottom)
    aq = dict(style='curb', under='arch', depth=11, tiers=2, water=True)

    def side(spur=None, extra=''):
        t.walk(9, **aq); t.plat('F' + (spur[0] if spur else '') + extra, style='curb')
        if spur: t.push(); t.leave(spur[0]); spur[1](); t.pop()
        t.leave('F'); t.walk(9, **aq)

    def spur_tower():
        t.walk(6, 'bal'); t.spiral(1, 6, depth=16); t.walk(6, 'arcade'); t.walk(12, 'arcade', under='arch', depth=12)
        t.plat('', top='cone', under='round', depth=16); t.item()

    def spur_twist():
        t.walk(6, 'bal'); t.twist('L'); t.walk(6, 'bal', under='arch', depth=10); t.stairs(3)
        t.plat('', top='dome', under='sq', depth=12); t.item()

    def spur_landing():                       # steps from the ring's wall onto the column's landing
        t.stairs(3, 'bal'); t.skip(3); t.link()

    t.push(); t.leave('R'); t.walk(9, **aq)
    t.bend_up(); side(('L', spur_tower))
    t.bend_up(); side(('R', spur_twist), 'L')
    t.bend_up(); side(('L', spur_landing))
    t.bend_up(); t.walk(9, **aq); t.skip(3)
    t.M, n, st = t.stack.pop(); t.style = st       # ring closed: we are back at node A's centre
    t.leave('F'); t.walk(6, 'bal', under='arch', depth=18)
    t.plat('FL', under='sq', depth=18)
    # the great column: floor to ceiling, walked up its side
    t.push(); t.leave('L'); t.walk(6, 'bal'); t.bend_up(); t.walk(9, 'bal', under='solid', depth=3)
    t.plat('FLR', style='bal', under='sq', depth=3)
    t.push(); t.leave('R'); t.walk(6, 'bal'); t.plat('', top='pyr'); t.item(); t.pop()
    t.leave('F'); t.walk(9, 'bal', under='solid', depth=3); t.bend_up(); t.walk(6, 'bal')
    t.plat('L', top='dome'); t.leave('L'); t.walk(6, 'bal'); t.skip(3); t.join()
    # far side: the wheel house
    t.leave('F'); t.stairs(3)
    t.plat('FLR', top='pyr', under='sq', depth=22)
    t.push(); t.leave('R'); t.walk(6); t.bend_down(); t.walk(6, 'bal'); t.plat('', top='dome'); t.item(); t.pop()
    # the terrace: the long way round to the belvedere
    t.push(); t.leave('L'); t.walk(9, 'bal', under='arch', depth=20); t.plat('R', top='cone', under='round', depth=22)
    t.leave('R'); t.walk(13.2, 'bal', under='arch', depth=20); t.plat('R', under='sq', depth=22)
    t.leave('R'); t.walk(8, 'bal'); t.skip(4); t.join()
    t.leave('F'); t.walk(12, 'arcade', under='arch', depth=22)
    t.belvedere(); t.finish()
    scatter(g, t.tour, 14, 23)
    return t


def another_world(g):
    """A cube-shaped castle: six courtyards, six different directions of down."""
    t = Turtle(g, style='cren'); S, R = 26.0, R_DOWN; h = S / 2
    cuts = []
    import itertools
    for a, b in ((0, 1), (0, 2), (1, 2)):
        c = 3 - a - b
        for sa, sb in itertools.product((-1, 1), repeat=2):
            lo, hi = [0, 0, 0], [0, 0, 0]
            lo[a], hi[a] = sorted((sa * (h - R), sa * (h + .2))); lo[b], hi[b] = sorted((sb * (h - R), sb * (h + .2)))
            lo[c], hi[c] = -HW, HW
            cuts.append(box(lo[0], hi[0], lo[1], hi[1], lo[2], hi[2]))
    B = T((0, 0, -h))
    g.add(B, carve(box(-h, h, -h, h, -h, h), cuts), STONE)
    faces = [Matrix.Identity(4), RX(90), RX(-90), RY(90), RY(-90), RX(180)]
    for F in faces:
        Fm = B @ F @ T((0, 0, h))
        perimeter(g, Fm @ T((0, -h, 0)), h, S, 'BFLR', 'cren')
        # chequered paving, corner turrets and a ring of obelisks: no face is a blank wall
        n = 12
        for i in range(n):
            for j in range(n):
                x0, y0 = -12 + 2 * i, -12 + 2 * j
                quad = ([(x0, y0, .012), (x0 + 2, y0, .012), (x0 + 2, y0 + 2, .012), (x0, y0 + 2, .012)], [(0, 1, 2, 3)])
                g.add(Fm, quad, PAVE if (i + j) % 2 else PAVE2, col=0)
        for i, (sx, sy) in enumerate(itertools.product((-1, 1), repeat=2)):
            tree(g, Fm @ T((sx * 10.3, sy * 3.1, 0)), i, 1.3); tree(g, Fm @ T((sx * 3.0, sy * 10.6, 0)), i + 1, 1.1)
        for sx, sy in itertools.product((-1, 1), repeat=2):
            turret(g, Fm @ T((sx * 11.3, sy * 11.3, 0)), 1.0, 0, 5.2)
            for k in (5.2, 8.4):
                for M2 in (T((sx * k, sy * 12.1, 0)), T((sx * 12.1, sy * k, 0))):
                    g.add(Fm @ M2, lathe([(.42, 0), (.3, .5), (.2, 2.6), (0, 3.3)], 4, 0, 0, math.pi / 4), STONE2, col=0)
    keep(g, B @ T((7.5, -7.5, h)), 2.6, 11)
    keep(g, B @ RX(180) @ T((7.5, -7.5, h)), 2.6, 9)
    keep(g, B @ RY(90) @ T((7.5, 7.5, h)), 2.2, 13)
    for sx, sy, sz in itertools.product((-1, 1), repeat=3):
        g.add(B @ T((sx * h, sy * h, sz * h)), lathe([(0, -1.6), (1.6, 0), (0, 1.6)], 4), ROOF)

    def circle(build=True):
        t.skip(h - R)
        for k in range(4):
            t.bend_down(build); t.skip(S - 2 * R if k < 3 else h - R)

    def quadrant(fn, d='L', a=5.5, b=1.0):
        """Walk into a corner quarter of the current face, build something, come back."""
        t.push(); t.turn(d); t.skip(a); t.turn('R' if d == 'L' else 'L'); t.skip(b); fn(); t.pop()

    def f_spiral():
        t.spiral(2, 6, depth=1); t.walk(6, 'arcade'); t.walk(12, 'arcade', under='arch', depth=9)
        t.plat('', top='dome', under='round', depth=14); t.item()

    def f_stairs():
        t.stairs(3); t.walk(6, 'bal', under='solid', depth=3.5); t.twist('R'); t.walk(6, 'bal'); t.plat('', top='pyr'); t.item()

    def f_pav():
        t.plat('', style='bal', top='cone'); t.item()

    def f_wall():
        t.walk(2, 'none'); t.bend_up(); t.walk(8, 'bal', under='solid', depth=2); t.plat('', top='dome', under='sq', depth=3); t.item()

    def f_gazebo():
        t.stairs(3, 'bal'); t.plat('', style='bal', top='dome', under='sq', depth=3.1); t.item()

    def f_bridge():                            # a little bridge over nothing, for the view
        t.stairs(3); t.walk(6, 'bal', under='arch', depth=3.2); t.plat('', top='cone', under='sq', depth=3.2)

    def back(fn, d):
        t.turn('B'); quadrant(fn, d); t.turn('B')

    def f_exit():
        t.stairs(2); t.belvedere(3.6); t.finish()

    t.start()
    quadrant(f_pav, 'R')
    circle()                                   # top -> +Y face -> bottom -> -Y face -> top
    t.turn('L'); circle()                      # the other meridian
    # visit each face in turn, building its landmark
    t.turn('R'); t.skip(h - R); t.bend_down(False); t.skip(h - R)          # +Y face centre
    quadrant(f_spiral, 'L', 5.0, 7.5)
    back(f_bridge, 'L')
    t.turn('L'); circle()                      # the equator
    t.skip(h - R); t.bend_down(False); t.skip(h - R); quadrant(f_stairs, 'R'); back(f_gazebo, 'R')
    t.skip(h - R); t.bend_down(False); t.skip(h - R); quadrant(f_wall, 'L'); back(f_bridge, 'R')
    t.skip(h - R); t.bend_down(False); t.skip(h - R); quadrant(f_pav, 'R'); back(f_gazebo, 'L')
    t.turn('R'); t.skip(h - R); t.bend_down(False); t.skip(h - R)          # bottom face
    quadrant(f_exit, 'L', 6.5, 1.0)
    scatter(g, t.tour, 14, 37, near=22, reach=(30, 55))
    return t


LEVELS = {'belvedere': belvedere, 'waterfall': waterfall, 'another-world': another_world}
