# Car Show

Interactive 3D car show for the browser: pick a car on the turntable, start the engine, rev it,
shift up and down, honk. Every sound is a real recording of a real car.

**Live: https://javohir120.github.io/car-show/**

## Run

```
npm install
npm run dev      # http://127.0.0.1:5173
npm run build    # static site in dist/
```

## Deploy

Every push to `main` builds the site on GitHub Actions and publishes `dist/` to GitHub Pages
(`.github/workflows/deploy.yml`). The build uses relative addresses (`base: './'` in
`vite.config.js`), so it runs from a domain root and from a sub-folder alike. Files from `public/`
are addressed through `src/assetUrl.js`, never with a bare leading `/`.

Controls: `E` engine, `↑` throttle, `↓` brake, `←` `→` gears, `H` horn, `M` mute, `1`-`7` camera,
drag to orbit, wheel or pinch to zoom.

## How it is put together

| Part | File |
|---|---|
| Cars as data (model, paint, lights, wheels, gearbox, sound set) | `src/cars.js` |
| Renderer, loop, car swap | `src/scene/stage.js` |
| Real-photo light, polished floor with planar reflection, turntable, contact shadow | `src/scene/environment.js` |
| Orbit camera with damping and authored shots | `src/scene/cameraRig.js` |
| Car rig: normalising, wheel pivots, paint, lights, body reactions | `src/scene/carRig.js` |
| Wheel axle fit from geometry (camber, toe, off-centre discs, spoke count) | `src/scene/wheelAxis.js` |
| Wheel motion blur (sub-frame copies behind an ordered dither) | `src/scene/spinBlur.js` |
| Engine and gearbox simulation | `src/sim/drivetrain.js` |
| Sample-based engine sound, horn, shifts | `src/audio/engineAudio.js` |
| Interface (dial, buttons, keyboard, touch) | `src/ui/hud.js` |

three.js is pinned to 0.187.0. Tone mapping is `NeutralToneMapping` so paint colours stay true.

## The street ride (Samarkand)

"Sayr" in the top bar (or `?ride=1` in the address) takes the car out of the hall onto the
streets of Samarkand. The street plan is the real one; the three great monuments are real
photogrammetry scans; the rest is built by rule. `CREDITS.md` says exactly which is which, and
carries the licence warning (the scans are non-commercial).

Controls and display on the street follow Forza Horizon 5's keyboard layout: `W` throttle, `S`
brake (held at a standstill: reverse), `A` `D` steer, `Space` handbrake, `E` `Q` gears (the box
then goes manual; the AT/MT button by the dial turns it back), `Shift` clutch (let go at high revs
in drift mode: a clutch kick), `R` rewind three seconds, `Tab` camera, the arrows look left,
right and back, `M` the big map (click it or pick a place: the satnav works out the way and
speaks Russian prompts), `T` telemetry, `F` drift mode, `H` horn, `Enter` engine. The dial and
speed sit in the bottom right corner, the round map in the bottom left, drift scores at the top.
On the show floor `Space` is the brake. A phone is asked to open the site on a computer
(`?phone=1` skips the question).

| Part | File |
|---|---|
| Fetch the map (Overpass, four quarters of the city) | `tools/city/fetch-city.sh` |
| Map to city file: footprints, heights, roads, names, parks; trees, lamps, yard walls by rule | `tools/city/build-city.mjs` → `public/city/samarkand.json` |
| Read the city file | `src/ride/cityData.js` |
| The city as a scene, built square by square round the car; sky, sun, shadows, haze | `src/ride/city.js` |
| Geometry kit (ribbons, polygons, walls) | `src/ride/geom.js` |
| Facade sheets, gates, plaster, historic tiles (drawn on canvases) | `src/ride/textures.js` |
| Photo-scanned ground, wall and roof surfaces | `src/ride/materials.js` |
| Trees: leaf cards from real leaf photos, three shapes, three levels of detail | `src/ride/trees.js` |
| Monuments without a scan (portals, minarets, domes from the mapped parts) | `src/ride/landmarks.js` |
| The scans: fit to the map, crop, level | `src/ride/scans.js`, `src/ride/scans/*.json` |
| What the car and camera can hit; which street this is | `src/ride/collision.js` |
| The car on the road (grip and drift: bicycle model with combined-slip tyres, wheelspin, walls) | `src/ride/vehicle.js` |
| Tyre marks and smoke | `src/ride/tyreMarks.js` |
| Corner map | `src/ride/minimap.js` |
| Satnav: street graph, routes, turns, voice | `src/ride/gps.js` |
| The route on the road, the beacon over the destination | `src/ride/routeLine.js` |
| The big map (M) | `src/ride/mapView.js` |
| The street display (dial, scores, satnav panel, telemetry) | `src/ui/rideHud.js` |
| The ride itself: load, enter, leave, gearbox, cameras, rewind, scores | `src/ride/ride.js` |
| Tuning the drive by numbers, without a browser | `tools/drift-sim.mjs` |

Rebuild the city file after changing the rules (needs the map dump in `assets-src/city/`,
which is not in the repository; `fetch-city.sh` brings it back):

```
node tools/city/build-city.mjs
```

The city is 15.4 × 13.3 km with 91,878 buildings; only the squares (400 m) within 1.3 km of the
eye are built (1 km on built-in graphics, 0.76 km at low quality) and dropped again behind the car.
What keeps it smooth:

- A square is built a few milliseconds per frame (a generator that yields), and its meshes are
  shown three at a time, so no frame carries a whole square (that was 50 to 120 ms).
- The sun's shadow draws only what is near: every square's solids are also cut into 100 m pieces
  that only the shadow camera sees (layer 2); the picture sees layer 1.
- Trees choose their detail per 100 m piece, not per 400 m square; the far levels reuse the near
  level's cards, so a tree keeps its shape when it changes level.
- A monument scan is sent to the graphics card one piece per frame before it joins the city.
- Built-in graphics (Intel, AMD APU, phones) get a lighter ride: pixel density at most 1, a 2048
  shadow map, no wheel blur copies; a frame-time watch lowers the pixel density further when
  frames run slower than 30 a second.

On a discrete card the ride is finished like a photograph (`src/ride/post.js`): ground-truth
ambient occlusion from the depth buffer, a faint bloom, a colour grade with vignette and grain,
and the AgX tone curve (about 2 ms on the RTX 3050). Built-in graphics draw straight to the
screen with the same AgX curve.

Measured on 2026-11-28 on this laptop: Chrome on the Intel UHD went from 55 ms a frame to
about 25 ms; on the RTX 3050, median frame 7 ms while driving, no frame over 35 ms on built
streets. (Chrome on a laptop with two graphics chips runs on the weak one unless told otherwise:
Windows' per-app setting is not enough, Chrome's `force-high-performance-gpu` flag is.)

In the dev console (`npm run dev`), `__show.rideShot(name, eye, look, fov)` saves a street view
to `_snaps/`, and `__show.fitScan` / `fitShape` / `scanRegion` are the tools that fitted the
scans to the map.

## Wheels

A wheel is never trusted as drawn. For each one the rig measures its real axis from the tyre
geometry (models carry camber and toe), turns it about that axis only, and re-centres every
ring-shaped part on it (the Aventador's brake discs were drawn 36 mm off centre). All four tyres
are then put on the floor.

A spinning wheel is drawn 8 times per frame at angles spread over the arc it travelled, and each
pixel keeps one copy, so tread, bolts and lettering smear into streaks as in a photograph instead
of jumping. The turn per frame is capped at 0.4 of a spoke period so the rim never appears to run
backwards. Wheels hidden behind the body, and the floor mirror, draw a single copy.

## Quality

`high` (floor mirror, 2k light probe, wheel blur) is chosen from the device, not the window:
phones and machines with under 4 cores or 4 GB get `low`. If frames run slow while the blur is
on, the copies halve (8, 4, 2, off). Overrides: `?quality=low|high`, `?blur=1|2|4|8|16`.
`?car=<id>` opens a given car; the address follows the car on the platform.

Development checks live in `src/dev.js` (`window.__show`): `wheelRunout()`, `wheelParts()`,
`spinStrip()`, `gpuTime()`, `layoutAudit()`, `audioProbe()`.

## Adding a car

1. Put the source GLB in `assets-src/models/<id>/` and run
   `powershell -File tools/optimize-model.ps1 -In <src.glb> -Out public/models/<id>.glb`.
2. Put the recordings in `assets-src/sounds/<id>/`, write `tools/audio/recipes/<id>.mjs`
   (use `tools/audio/analyze.mjs`, `probe.mjs` and `envelope.mjs` to find the times and the firing
   frequency), then `node tools/audio/build.mjs <id>` and `node tools/audio/verify-loops.mjs <id>`.
3. Add an entry to `src/cars.js`.

Before writing a recipe, trace the take with `node tools/audio/revs.mjs <file> <from> <to>` and
fix its rev scale with something physical (a known idle speed, a gear and a road speed): a
spectrogram shows the spacing of the engine's comb of lines, and which multiple of it is the
firing frequency depends on the engine. The M4 recipe tells how this went wrong once.

Each loop in a set carries `levelDb`, how loud that stretch really was in the take; the player
follows that curve (compressed to 60 %, at most 14 dB) instead of inventing one.

## How the engine sounds in every case

- **Two layers.** `loops` are the engine pulling, `loopsOff` the engine on a closed throttle,
  both cut from what was recorded (a ramp up and the same ramp coming back down). The throttle
  moves the mix; nothing is filtered to fake a lifted pedal.
- **Rev limiter and upshift.** Both are a closed throttle for a few hundredths of a second, so
  the player dips into the closed-throttle layer for exactly that long. A downshift blips the
  pulling layer.
- **Exhaust pops** are cracks cut from the car's own take. A charge builds while the engine
  pulls at high revs and is spent pop by pop when the throttle shuts, so a lift after a hard
  pull crackles for a second and a lift after a gentle one stays silent. They are tuned
  aggressive: played harder than recorded (`gain`), with a bang (two of the loudest cracks at
  once, a little lower) when the throttle shuts after a hard pull, on every upshift under power
  and on many limiter cuts. Per car in the recipe: `gain`, `rate`, `burst`, `peak`, `from`,
  `quick`, `shift`, `limiter`. `node tools/audio/pops.mjs <take> <from> <to>` lists the
  pops in a take.
- **What counts as a pop.** The finder (`tools/audio/pops.mjs`) looks for jumps above 1.5 kHz, and
  the start of a throttle blip is one too. A pop is a transient: a fifth of a second later the
  level is back down (between the pops of a burst as well); after the start of a rev it never
  is. `isRevOnset` drops those. `node tools/audio/pop-audit.mjs <set>` then says, for every
  sample that was built, where its energy sits and how impulsive it is: a sample whose energy
  arrives at the end of the file is not a pop.
- **Output guard.** The cracks go around the limiter (a compressor would blunt them and duck the
  engine behind each one) and meet the engine at a soft clipper, the last node: a straight line
  below -3.1 dBFS, never past -0.9 dBFS however many cracks land together.
- **Revs rise and fall at the car's own rate** (`revUpMax`, `revDownMax` in `src/cars.js`,
  rpm per second). The M4's are measured on its recording.
- **Start and stop** are the real takes; the tachometer follows the take's flare and then glides
  to the idle.
- `window.__show.soundCheck(rpmPerHz)` runs all of it and prints what it measured: spectral
  lines against the tachometer, which layer plays, limiter cuts per second, the dip of an upshift.
- `window.__show.popCheck()` (neutral) and `popCheck(true)` (in gear) log every crack fired and
  read sample-exact peak meters: counts and timing per case, the loudest sample, samples over
  full scale (must be 0), and no pop at all on a steady throttle or after a gentle rev.

Licences and sources: see `CREDITS.md`.
