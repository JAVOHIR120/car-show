# Credits and licences

Everything shipped in `public/` comes from the sources below. Keep this file with the site:
the CC BY models require visible credit (the site shows it in the panel behind the "i" button,
on every screen size).

## 3D models

| Car | Model | Author | Licence | Source |
|---|---|---|---|---|
| BMW M4 Coupé (F82) | "BMW M4 f82" | Black Snow (@BlackSnow02) | CC BY 4.0 | https://sketchfab.com/3d-models/bmw-m4-f82-8e87379f40fd40dcac0a751e22c1a188 |
| Concept GT | "Car Concept" | Eric Chadwick, Darmstadt Graphics Group, © Khronos Group | CC BY 4.0 | Khronos glTF Sample Assets |
| Daewoo Nexia 2 | "Daewoo Nexia 2" | Q.SARDOR (@qsardor57913) | CC BY 4.0 | https://sketchfab.com/3d-models/daewoo-nexia-2-046bb8f994c3472393551ac7f729a477 |
| Lamborghini Aventador SVJ | "Lamborghini Aventador with Interior" | BlackCube (@blackcube4) | CC BY 4.0 | https://sketchfab.com/3d-models/lamborghini-aventador-with-interior-36eb1fa54a0d4be695d4cd90c30f4ff1 |
| Porsche 911 (930) Turbo (downloaded, not on the site yet) | "FREE 1975 Porsche 911 (930) Turbo" | Lionsharp Studios (@lionsharp) | CC BY 4.0 | https://sketchfab.com/3d-models/free-1975-porsche-911-930-turbo-8568d9d14a994b9cae59499f0dbed21e |
| Mazda RX-7 (downloaded, not on the site yet) | "Mazda RX-7" | wallon (@realwallon) | CC BY 4.0 | https://sketchfab.com/3d-models/mazda-rx-7-45cb02e634ed477a9a04bb19813443f2 |

Notes:
- The licence is the one stated by each uploader on Sketchfab. The BMW M4 model's internal part
  names show it was assembled from game-mod parts, so its origin cannot be fully verified here.
  For a commercial launch, confirm the licence with the uploader or replace the model.
- Car names, shapes and badges belong to their manufacturers. This site is not affiliated with them.
- The source files are kept in `assets-src/models/` (not deployed). `tools/optimize-model.ps1`
  produces the web versions in `public/models/`.

## Sound

All engine, horn and gear sounds are real recordings by **Pole Position Production**, taken from the
free **Sonniss #GameAudioGDC** bundles (2016, 2017, 2018, 2019, 2020).

- Licence: "The Sonniss #GameAudioGDC Bundle Licensing Agreement": royalty-free, commercial use
  allowed, no attribution required, the sounds may not be resold as they are and may not be used to
  train AI. A copy is in `assets-src/sounds/_license/`.
- Official source: https://sonniss.com/gameaudiogdc . The individual files were fetched from the
  archive.org mirrors of those bundles (`tools/fetch-sounds.ps1` lists every file).

| Set | Used by | Recording |
|---|---|---|
| `bmw-m4` engine | BMW M4 | BMW M4 2014, exterior: start, idle, eleven real loops from 720 to 6513 rpm (holds and one slow ramp, in neutral), seven closed-throttle loops from the revs falling back after a hold, shutdown. Only the last 1100 rpm to the redline are the top loop pitched up, by at most 17 % |
| `bmw-m4` horn | BMW M4 | Aston Martin DB9 2017, horn |
| `aventador` engine | Lamborghini Aventador SVJ | Lamborghini Aventador 2014, at the exhaust: start, one long acceleration ramp (16 loops, 1000 to 7400 rpm), the same ramp coming back down on a closed throttle (8 loops, 3500 to 7000 rpm), shutdown |
| `aventador` horn | Lamborghini Aventador SVJ | Lamborghini Aventador 2014, horn |
| `camaro-zl1` engine | Concept GT (a fictional car: this is the voice chosen for it) | Chevrolet Camaro ZL1 2014 (6.2 l supercharged V8), at the exhaust: start, fast idle, slow decay, shutdown from one take; 12 loops on the throttle (2250 to 6208 rpm, the top is the car's limiter) and 10 on a closed throttle (2280 to 5390 rpm) from seven slow ramps in gear |
| `camaro-zl1` horn | Concept GT | Chevrolet Corvette C7 Z06 2016, horn |
| `nexia2` engine | Daewoo Nexia 2 | Skoda Octavia 1.6 MPI 2008 (an eight-valve inline-four like the Nexia's 1.5 A15SMS; no clean recording of a Nexia itself is in these libraries), on board at the exhaust: start, warm idle, shutdown, nine loops from steady holds in neutral (870 to 6012 rpm, the top is the cut-off), each hold set to the loudness of an engine under load; no closed-throttle layer (none was recorded) |
| `nexia2` horn | Daewoo Nexia 2 | Peugeot 307 SW, horn |
| gear shift | all | Ford LTD Crown Victoria 1990, gear shifter |
| `road` tyres | every car on the street | "Skids & Screeches Tarmac", take 4: a car skidding in circles on dry asphalt, from a stand. High-passed at 850 Hz to leave out the skidding car's own engine; two loops, a scrub (tyres just past their grip) and a squeal (a full slide), `tools/audio/skid.mjs` |

The rolling of the tyres, the wind and the knock against a wall are shaped noise, made in the
browser (`src/audio/roadAudio.js`), not recordings.

The satnav's voice (short Russian prompts in the manner of a car navigator: "Через триста метров
поверните направо") is synthesised speech: Microsoft Edge's neural text-to-speech voice
ru-RU-SvetlanaNeural, through the open-source `edge-tts` tool (`tools/audio/nav-voice.mjs`). It is
not a recording of Yandex Navigator's voices, which belong to Yandex. Routes are worked out in the
browser along the OpenStreetMap streets (`src/ride/gps.js`).

Exhaust pops (rebuilt 2026-12-10) are real cracks cut out of exhaust recordings as they are, with no
processing (`tools/audio/pops-raw.mjs`): 14 from the Camaro ZL1's own exhaust take and 9 from the
Aventador's. The M4's own take holds only two cracks, both dull at that distance, so the M4 fires 6
cracks of the McLaren 570S (2016, Pole Position Production, Sonniss #GameAudioGDC 2020 bundle,
"Onbrd Fast Various Exhaust Right") and 4 of the Aventador's. Nothing in them is synthesised.

Reference only, not shipped: `assets-src/sounds/bmw-m4-commons/` holds two CC BY 3.0 audio
tracks from Wikimedia Commons ("BMW M4 Competition - engine and exhaust sound", video by LA VLOGS;
"BMW M4 GTS with Fi Exhaust - engine and exhaust sound", video by FiExhaust). The first is a
0-297 km/h run; its last second fixes the rev scale of this engine's recordings (see the M4 recipe).

`tools/audio/build.mjs` cuts the sets: seamless rpm loops (pitch-flattened, aligned to the engine
cycle), the start and stop takes, the horn and the shift clunks. `tools/audio/verify-loops.mjs`
checks every loop.

## Light, fonts

- Environment light: "Empty Warehouse 01" HDRI, Poly Haven, CC0.
- Fonts: Barlow and Barlow Condensed by Jeremy Tribby, SIL Open Font License 1.1.
- three.js r187, MIT.

## The street ride: Samarkand

**Licence warning.** The three monument scans below are **CC BY-NC 4.0: non-commercial only.**
While they are in `public/city/`, this site may not be used commercially (no ads, no sale, no
paid product). To use the site commercially, remove `registan.glb`, `bibixonim.glb` and
`gur-amir.glb` and their entries in `src/ride/scans/` (the drawn monuments of
`src/ride/landmarks.js` take their place), or get permission from Global Digital Heritage.

### The map

- Streets, building outlines, heights where mapped, parks, water, names:
  **© OpenStreetMap contributors**, Open Database Licence (ODbL) 1.0,
  https://www.openstreetmap.org/copyright. Fetched through the Overpass API
  (`tools/city/fetch-city.sh`), turned into `public/city/samarkand.json` by
  `tools/city/build-city.mjs`. That file is a database derived from OpenStreetMap and stays
  under the ODbL.
- Real, from the map: every street and its name, every building outline (91,878), the heights
  the mappers gave, parks, water, the mapped walls and crossings.
- **Not** from the map, placed by rule in `build-city.mjs`: the trees (145,409; the map has 211),
  the street lamps, the courtyard walls and gates of the mahallas (1,072 km), the heights of
  buildings without a mapped height. Placed by rule in `src/ride/city.js`: brick or plaster for
  each building, the colour of each metal roof, the balconies of the blocks of flats, the yellow
  gas pipes on the yard walls, the grass verges and aryks of the main streets. The facades,
  windows and doors of ordinary buildings are drawn (`src/ride/textures.js`) over photographed
  brick and plaster, not photographed themselves. The ground is flat.
- **Changed from the map, matched against photographs** (Wikimedia Commons, used only to compare,
  not shipped) and aerial imagery (Esri World Imagery, viewed only): the square of the Amir Temur
  statue (granite, fountain channel with its jets, lawn, flowerbeds, podium; the map has the
  statue as a point) as `File:Bustonsaroy Street, Samarkand.jpg` (2019) shows it; the outline of
  the Samarkand State Institute of Foreign Languages, which the map has about 20 m out of place,
  and its front (pavilions, columns, portico, name); the paved start of the boulevard's alleys
  with its sign (`File:University Avenue alley 122.jpg`). Two paths across the statue's lawn, the
  footway round it and a lane across the institute's end are left out: the photographs show
  none there.
- The season is early spring, as in those photographs (March and April): plane trees and poplars
  bare (a crown of drawn twigs on their limbs), some plane trees and the smaller broadleaf trees in
  first light leaf, conifers and clipped street balls green.

### Monuments: real photogrammetry scans

All three by **Global Digital Heritage** (https://sketchfab.com/GlobalDigitalHeritage),
**CC BY-NC 4.0** (https://creativecommons.org/licenses/by-nc/4.0/).

| In the ride | Model | Source |
|---|---|---|
| Registan (three madrasas and the square) | "Registan Complex, Samarkand, Uzbekistan - Drone" | https://sketchfab.com/3d-models/registan-complex-samarkand-uzbekistan-drone-6a828d5314994cc28e8e14e4b0ede08e |
| Bibi-Khanym mosque | "Drone Model, Bibi-Khanym Mosque, Samarkand" | https://sketchfab.com/3d-models/drone-model-bibi-khanym-mosque-samarkand-f6d85b55b7304117ac747ef241ff7c35 |
| Gur-e-Amir mausoleum | "Gūr-i Amīr, Samarkand, Uzbekistan" | https://sketchfab.com/3d-models/gur-i-amir-samarkand-uzbekistan-fd795227e0bc4f61bc1e4e453d29a74b |

Changes made: geometry simplified and textures recompressed for the web
(`@gltf-transform/cli optimize`: meshopt, WebP), scaled, turned and levelled to fit the map,
cropped to the block each one stands in, shown without added light.

### Sky, surfaces, leaves (Poly Haven, CC0)

- Sky and daylight: "Kloofendal 48d Partly Cloudy (Pure Sky)" HDRI.
- Ground surfaces: "Asphalt 04", "Asphalt 02", "Concrete Pavers 02", "Rectangular Paving",
  "Gravelly Sand", "Leafy Grass". Walls: "Beige Wall 002" (colour and relief), "Yellow Brick" (colour and relief). Roofs: "Box Profile
  Metal Sheet" (made grey, so each roof takes its own paint).
- Tree leaves: the leaf photographs of "Tree Small 02".

All from https://polyhaven.com, CC0; resized and recompressed to WebP.

## The race: Port Nocturne

### Models (Sketchfab, CC BY 4.0)

| On the track | Model | Source |
|---|---|---|
| The ship at the quay | "Container Ship" by RM02 | https://sketchfab.com/3d-models/aaa41cca946b4a08bc08cf692b7757be |
| Quay cranes | "Port crane «Sokol»" by Vitaliy Kovalchuk (Domender) | https://sketchfab.com/3d-models/4964eaa7634e47c9bac4c2a74fa91c20 |
| Sawtooth brick warehouses | "Warehouses" by 99.Miles | https://sketchfab.com/3d-models/e6e105d35b3f486292c42ffa52f363c0 |
| Brick works with the arched gate | "Modular industrial building" by Niko_Forest1889 (adiko1889) | https://sketchfab.com/3d-models/4bb58f7548c7464ebdf41a51958f712a |
| Brick offices (by the grid, in the hairpin) | "industrial building" by spicybamer | https://sketchfab.com/3d-models/770acf6b0da74af397f748d95141f8be |
| Concrete garages | "Small Warehouse" by Wardster (WardsterSAW) | https://sketchfab.com/3d-models/c7f4c017c20943cb9e9e559822a5c402 |
| Tank farm | "Large Industrial Storage Tanks" by Duane's Mind (duanesmind) | https://sketchfab.com/3d-models/bd3ac97071104b64bc388a155b64f79e |
| Trucks at the warehouses | "DAV Container Truck – Realistic Model" by jairobman | https://sketchfab.com/3d-models/94e20c1da2ed48a895a8dc4d8c86cfd9 |
| Yard gantries | "Crane Harbour" by jhervianto | https://sketchfab.com/3d-models/ae2b1da54f6a4e28ba5f7daa1c6dc5b8 |
| Tugs | "Rastar 3200 tugboat" by Brout (davidbroutian) | https://sketchfab.com/3d-models/1bbadbe4ab0a4b2599cd3f450942e6fe |
| Floodlight trailers | "Light Tower" by krambulini | https://sketchfab.com/3d-models/9addea6a4129438b83a1fc3ed4a784ec |
| Road lights | "Street Light Pole – Low Poly / Game Ready – Free" by marcosnegrao | https://sketchfab.com/3d-models/df766545c1af4184b7f0291147b21b5d |
| Floodlight masts | "Stadium Light" by thundermind | https://sketchfab.com/3d-models/425625d154084a29a194dd2b0bb52fd5 |

All licensed under Creative Commons Attribution 4.0 (https://creativecommons.org/licenses/by/4.0/).
Changes made: parts that share a material joined, some simplified, textures resized and recompressed
to WebP (`tools/game/opt-model.mjs`, settings in `tools/game/models.json`), a crane's own patch of
ground and a roof billboard left out, scaled to real size and placed.

### Surfaces (Poly Haven, CC0)

"Asphalt Track", "Concrete Floor Worn 001", "Container Side" (relief only), from https://polyhaven.com,
CC0; resized and recompressed to WebP.

### Sound around the track (Sonniss #GameAudioGDC, royalty-free)

- A port at night, cranes unloading cargo, crickets behind: Alexander Kopeikin, "St Petersburg" (2016 bundle).
- A container terminal in the distance: Tone Glow Libraries, "Inland Port" (2019 bundle).
- A cargo ship being loaded, trucks and cranes: West Wolf, "Dock Ambiences and SFX" (2017 bundle).
- Water lapping against a harbour wall and a hull: Ivo Vicic, "Northern Mediterranean soundscapes - Adriatic sea" (2023 bundle).

Royalty-free, commercial use allowed, no attribution required (https://sonniss.com/gameaudiogdc).
Changes made: the steadiest stretch of each take cut into a seamless loop and levelled
(`tools/audio/port-ambience.mjs`).

### The fight: weapons, effects, rivals

Models (Sketchfab, CC BY 4.0): the rocket "Hasta Missile" by pocolov
(https://sketchfab.com/3d-models/dcc71b2bf0eb4ce78d0815abe14b39ae), the mine "Rusted WW2 Landmine"
by Skipperino (https://sketchfab.com/3d-models/266a00c1653449a78c1fbc8da2ed49df), the weapon pod
"Power cell" by RiZoRuS77 (https://sketchfab.com/3d-models/afb810612dfb4271a9e46bd37ce379a7).
Changes: one of the two rockets kept, simplified, textures recompressed, scaled.

The rivals' bodies are the game's own cars (above), lightened by `tools/game/rival-lod.mjs`.

Fire, smoke and explosions: "Free VFX image sequences and flipbooks", Unity Labs (2016), CC0
(https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks). Sparks, arcs, glows and
smoke puffs: Kenney "Particle Pack" and "Smoke Particles", CC0 (https://kenney.nl). Converted to
WebP by `tools/game/vfx.mjs`.

Weapon icons: game-icons.net, by Lorc, CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/):
"Rocket", "Lightning tear", "Sonic boom", "Mine explosion", "Wind slap", "Energy shield",
"Auto repair", "Shield reflect" (https://game-icons.net). Recoloured in the game.

Sounds (Sonniss #GameAudioGDC bundles 2016-2024, royalty-free, no attribution required): real car
crashes (Pole Position Production, "Car Debris, Impacts & Crashes"), explosions (Gamemaster Audio,
Bluezone Corporation), rocket launches and fly-bys (SoundMorph, RYK-Sounds, Rescopic Sound), plasma
shots and hits (Rescopic Sound, SmartSoundFX, Gamemaster Audio, RYK-Sounds), electricity (Hear and
Now Sound, Sound Spark LLC, Gamemaster Audio), a mine placed and its beep (SmartSoundFX, Airborne
Sound), boost (David Dumais Audio), shield (SoundMorph), repair (Sound Spark LLC), reflect
(2496SoundEffects), metal hits and debris (Alexander Kopeikin, Bluezone Corporation, Wakerone),
glass (Airborne Sound), fire (Pole Position Production, "The Burning House Library"), pickups
(fascinatedsound, Doex Studio). Cut and levelled by `tools/audio/weapons.mjs`.
