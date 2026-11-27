# Credits and licences

Everything shipped in `public/` comes from the sources below. Keep this file with the site:
the CC BY models require visible credit (the site shows it in the panel behind the "i" button,
on every screen size).

## 3D models

| Car | Model | Author | Licence | Source |
|---|---|---|---|---|
| BMW M4 Coupé (F82) | "BMW M4 f82" | Black Snow (@BlackSnow02) | CC BY 4.0 | https://sketchfab.com/3d-models/bmw-m4-f82-8e87379f40fd40dcac0a751e22c1a188 |
| Concept GT | "Car Concept" | Eric Chadwick, Darmstadt Graphics Group, © Khronos Group | CC BY 4.0 | Khronos glTF Sample Assets |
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
free **Sonniss #GameAudioGDC** bundles (2016, 2017, 2019, 2020).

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
| gear shift | all | Ford LTD Crown Victoria 1990, gear shifter |

Exhaust pops are the cars' own: cracks found in the same takes (3 for the M4: its take holds no more real ones; 10 for the
Aventador, 12 for the Camaro ZL1) and lifted out of the engine sound around them by spectral
subtraction (`tools/audio/pops.mjs`). Nothing in them is synthesised.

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
