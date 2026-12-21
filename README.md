# Escher Mazes

A first-person exploration game built with three.js, after the prints of M.C. Escher.
Three impossible buildings (a castle, an aqueduct and a cube-shaped fortress) modelled
in Blender. Step onto a striped curve and the whole world turns 90° to put the wall
under your feet; bridges hang their arches sideways, and towers grow out of what was
the ceiling a moment ago.

## Play

No build step. Serve the folder and open it:

```sh
npm start          # python3 -m http.server 8080
# then open http://localhost:8080
```

(Any static file server works. Opening `index.html` straight from disk does not,
because browsers block ES modules on `file://`.)

| Input | Action |
| --- | --- |
| W A S D | walk (Shift to run) |
| Mouse, or ← → | look |
| Space | jump; hold to glide under a parasol; on a compass rose, take off |
| H | show the way for a few seconds |
| R | return to the path (also happens by itself if you fall off) |
| M / P or Esc | mute / pause |

On phones and tablets: a floating stick under your left thumb walks, your right thumb
looks, and there are Jump / Hint / Pause buttons. Portrait and
landscape both work, and the game lowers its own resolution if the device struggles.

### Put it on your home screen

The game is an installable web app (manifest, icons, offline cache). Host the folder
on any HTTPS static host, for example GitHub Pages: *Settings → Pages → Deploy from a
branch → this branch, `/ (root)`*. Then open the Pages URL on your phone and choose
**Add to Home Screen** (Safari: Share menu; Chrome: ⋮ menu). It launches full-screen
from its own icon and keeps working offline.

**Goal:** there is no puzzle to solve. Wander, collect the golden tribars, and find the sphere.
Trails of sparks lead along every branch; keep picking them up and you build speed. Compass
roses in the paving fly you across the void to another part of the building, usually with a
different idea of down. The residents raise their hats. Each building has three ribbons:
explored, every spark, every flight.
Every building has several ways round, and `H` always shows the shortest way from where you
are to the nearest thing you haven't found.

## The three buildings

1. **Belvedere** – a sunlit castle. From the bridge you can take the stair tower, walk straight up
   the east wall, or leave by the west gate and come back through the garden; later the route
   splits again into a high road of bridges that turn over and a low road round the outside.
2. **Waterfall** – a square aqueduct you walk around on the *inside*, so the channel you left is
   always overhead. A great column joins its floor to its ceiling, with a landing half way up
   that also reaches the ring's wall.
3. **Another World** – a cube castle at dusk with a chequered courtyard on every face and six
   different directions of down. Cross its edges in any order.

Each has its own paint box: striped turrets, bunting, carpets, topiary, pennants. Around them
drift clouds, balloons that each have their own idea of up, a pale flock and a dark flock of
birds, and pieces of architecture you can't reach, built for other people's gravity.

## How it works

- `blender/kit.py` – an architecture kit on Blender's Python API. A "turtle" carries a full frame
  (position, forward, up) and lays masonry as it walks: decks, arcaded bridges, stairs, spiral towers,
  courtyards, keeps, and the curved bends that roll gravity through 90°. Arches are real boolean cuts.
- `blender/levels.py` – the three buildings, each a short program for the turtle.
- `blender/build.py` – builds each level, removes faces buried inside solid stone, bakes sunlight and
  ambient occlusion with Cycles into one 8-bit channel, and writes `assets/<level>.mesh` (quantised
  vertices in chunks, gzipped), `.light.webp`, `.col` (collision triangles) and `.json` (spawn,
  treasures, route, chunk table). Add `--glb` to export a level for other 3D tools.
- `blender/backs.py` – last step of a build: adds a reverse side to the few faces that need one, so the
  game can draw single-sided.
- `blender/flights.mjs` – searches for flight paths that start and end under open sky, save a long
  walk, and never come within 0.9 m of masonry.
- `src/route.js` – the route graph, hints, sparks and flight curves; shared by game, build and tests.
- `src/collide.js`, `src/physics.js` – triangle-soup collision and a walker whose "up" is a free vector:
  on a bend it follows the surface, elsewhere it settles on the nearest axis.
- `src/litho.js` – the shaders: stone, props, water, sparks, sky. Distance fades into the actual sky
  behind it; all lighting is baked, so there are no lights or shadow passes at run time.
- `src/life.js` – clouds, balloons, birds and the residents, all instanced.
- `src/game.js`, `src/audio.js` – loading, game loop, HUD, touch controls, synthesised sound and music.

### Rebuilding the levels

```sh
pip install bpy numpy pillow        # Blender as a Python module (needs Python 3.13 for bpy 5.x)
npm run levels         # all three side by side, a few minutes; --no-bake on build.py for a quick pass
```

## Tests

```sh
npm test
```

The levels are tested side by side. A bot walks every branch, then again at top speed, of each building through the real collision and physics and must
collect every tribar and spark and reach the exit; every flight must be clear and must land. Loops are declared in the level program, and the build
fails if one doesn't actually close. `blender/build.py` also checks every point of the
route for a floor and headroom and fails the build if any is missing.

three.js r160 is vendored in `vendor/` (MIT licence).
