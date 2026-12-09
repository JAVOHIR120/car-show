// BMW M4 (F82, S55 3.0 l inline-six twin turbo), Pole Position Production recording
// from the Sonniss #GameAudioGDC 2020 bundle (royalty-free licence).
// Inline six, four stroke: firing frequency = rpm / 20, six firings per engine cycle.
//
// READING THE REVS OF THIS ENGINE (measured 2026-11-27, do not skip):
// The S55 has two exhaust banks that fire alternately, so every recording of it shows a comb of
// lines spaced by HALF the firing frequency (1.5 engine orders), with weaker lines on the half
// orders in between. The comb spacing L is what one sees in a spectrogram; rpm = 40 * L, and the
// firing frequency used below is 2 * L.
// Proof of the scale: a 0-297 km/h run of an M4 Competition (CC BY, Wikimedia Commons, kept in
// assets-src/sounds/bmw-m4-commons/ as a reference only) ends in 6th gear at 297 km/h, which is
// 6823 rpm by the gear ratios; its comb spacing there is 170.6 Hz. 170.6 * 40 = 6824.
// The first version of this recipe took L for the firing frequency in the steady holds, so the
// loops were tagged at half their real speed (1552 for 3104 rpm and so on) and the site played
// them an octave too high. `node tools/audio/revs.mjs` traces a take with the right scale.
//
// What the exterior take holds: idle 720, a hold near 1480, one near 2070, a slow ramp
// 2320 to 3100, holds at 3104, 3688, about 4980, 5960 and 6720 rpm (all in neutral).
// The onboard take is three full-throttle pulls to about 7300 rpm (gears 2-3-4); it is not used,
// because it comes from a microphone in the engine bay and would not match these.
const ramp = (centre, hz) => ({ src: 'ext', from: centre - 0.42, to: centre + 0.42, hz, seconds: 0.5, fade: 0.08, tol: 0.06 });
const fall = (centre, hz) => ({ src: 'ext', from: centre - 0.19, to: centre + 0.19, hz, seconds: 0.22, fade: 0.05, tol: 0.08 });

export default {
  id: 'bmw-m4',
  credit: 'Engine: BMW M4 (2014), recorded by Pole Position Production · Sonniss #GameAudioGDC bundle',
  rpmPerHz: 20,
  cyclePeriods: 6,
  combSub: 2, // the comb: lines every half firing frequency (1.5 orders)
  loopRms: -26,
  sources: {
    ext: 'bmw-m4/m4_ext_start_idle_blips_steady_off.wav',
    horn: 'aston-db9/db9_horn.wav',
    gear: 'shared/gear_shifter_foley.wav',
  },
  loops: [
    // Idle is lumpy by nature: a long loop, no pitch flattening.
    { src: 'ext', from: 15.4, to: 21.6, hz: 36.0, seconds: 4.4, fade: 0.4, tol: 0.1, flatten: false },
    { src: 'ext', from: 67.4, to: 69.05, hz: 74.0, seconds: 1.0, fade: 0.12, tol: 0.06 }, // 1480
    { src: 'ext', from: 57.4, to: 58.38, hz: 103.5, seconds: 0.55, fade: 0.08, tol: 0.06 }, // 2070
    ramp(86.4, 121.0), // 2420, from the slow ramp
    ramp(88.9, 139.0), // 2780
    { src: 'ext', from: 91.2, to: 92.95, hz: 155.2, seconds: 1.2, fade: 0.12 }, // 3104
    { src: 'ext', from: 100.0, to: 103.2, hz: 184.4, seconds: 1.8, fade: 0.15 }, // 3688
    ramp(105.1, 200.6), // 4010
    { src: 'ext', from: 109.6, to: 114.6, hz: 249.0, seconds: 2.2, fade: 0.15 }, // 4980
    { src: 'ext', from: 116.3, to: 117.1, hz: 298.0, seconds: 0.45, fade: 0.06, tol: 0.1 }, // 5960
    { src: 'ext', from: 118.38, to: 118.9, hz: 336.0, seconds: 0.3, fade: 0.05, tol: 0.08 }, // 6720
  ],
  // Closed throttle in neutral: the revs falling back after the last hold. Fast, so the loops
  // are short; their level is the same as the holds (nothing loads the engine in neutral).
  loopsOff: [
    fall(120.33, 150.0), // 3000
    fall(120.1, 175.0), // 3500
    fall(119.83, 200.0), // 4000
    fall(119.6, 225.0), // 4500
    fall(119.4, 250.0), // 5000
    fall(119.2, 275.0), // 5500
    fall(119.0, 300.0), // 6000
  ],
  // One crack as the throttle shuts at the top of a blip, sometimes a second: that is all this
  // car gives in the take, so the bank is small and the bursts are short.
  // Only three real pops in this take (31.8, 46.3 and 76.3 s); the rest of what the finder
  // reports here is the start of a blip or a tick at idle level. So the M4 crackles less
  // densely than the other two: three samples cannot carry more without sounding like a loop.
  // Rebuilt 2026-12-10 as raw cuts (see tools/audio/pops-raw.mjs). The M4's own take holds two
  // cracks clean enough to use as they are (31.8 and 76.2 s); the bank is filled with the clean
  // overrun cracks of two other recorded exhausts, the McLaren 570S (a twin-turbo, like the M4)
  // and the Aventador, played at the M4's own crack level.
  pops: {
    raw: [
      { src: 'ext', regions: [[31.4, 32.4], [75.8, 76.8]], minSnr: 8 },
      { file: 'pops-src/mclaren570s_onb_exhaust.wav', regions: [[132.6, 136], [145.8, 147], [160.6, 161.8]], minSnr: 7.5, level: 13 },
      { file: 'aventador/aventador_onb_start_drive_ramps_stop_off_exhaust.wav', regions: [[241, 242.5], [350.3, 351.3], [487.3, 488.6]], minSnr: 16, level: 13 },
    ],
    src: 'ext', regions: [[20, 124]], count: 14, minExcess: 12, rate: 16, burst: 7, peak: 8, from: 0.38, quick: 0.26, shift: 1, limiter: 0.5, gain: 2.4 },
  // Real cold start: starter, catch, settle, then the exhaust flaps open into the full idle.
  start: {
    src: 'ext',
    from: 0.22,
    to: 16.2,
    runAt: 1.25,
    matchTail: 1.5,
    fadeOut: 0.3,
    profile: [
      [0, 0],
      [0.14, 220],
      [0.3, 1150],
      [0.8, 880],
      [1.6, 760],
      [3.0, 700],
      [6.0, 740],
      [16.0, 720],
    ],
  },
  stop: { src: 'ext', from: 125.4, to: 129.4, offAt: 1.62, fadeOut: 0.4 },
  horn: {
    src: 'horn',
    from: 1.05,
    to: 2.2,
    sustain: [0.22, 0.84],
    release: 0.86,
    credit: 'Horn: Aston Martin DB9, Pole Position Production',
  },
  shifts: [
    { src: 'gear', from: 0.86, to: 1.46 },
    { src: 'gear', from: 6.04, to: 6.72 },
    { src: 'gear', from: 3.42, to: 3.84 },
  ],
};
