// Daewoo Nexia 2 (A15SMS, 1.5 l eight-valve SOHC inline-four). No clean recording of a Nexia
// itself exists in the libraries this project can use, so its voice is the closest engine that
// was recorded properly: a Skoda Octavia 1.6 (2008), the eight-valve 1.6 MPI, another plain
// two-valve inline-four of the same size, recorded on board at the exhaust (catalyser) by Pole
// Position Production, Sonniss #GameAudioGDC 2016 bundle (royalty-free). The horn is a Peugeot
// 307's, a plain single-note family-car horn like the Nexia's (Sonniss 2019).
//
// Inline four, four stroke: firing frequency = rpm / 30 (second engine order). The take shows
// lines on every half order, so the comb spacing is a quarter of the firing frequency.
// REV SCALE, anchored twice:
//   - the warm idle: firing line 28.6 to 30.6 Hz = 857 to 917 rpm, a normal idle for this engine;
//   - the last hold: firing 200.3 Hz with lines at 400.5, 600.8 and 50.1 (half order) on every
//     multiple of 50 Hz = 6009 rpm, the 1.6 MPI's cut-off in neutral.
// `node tools/audio/probe.mjs <take> <from> <to> <hz> 30` measures each hold below.
//
// What the take holds (all in neutral): a start with a fast idle near 1500 rpm, idle, a stop at
// 13.3 s, a second start, idle, blips (36 to 68 s), then steady holds at about 1560, 2030,
// 2150, 2760, 3100, 4000, 5250 and 6010 rpm, and a last few blips. Nothing was recorded on a
// closed throttle under load, so there is no separate closed-throttle layer.
const hold = (from, to, hz, seconds = 0.6) => ({ src: 'onb', from, to, hz, seconds, fade: 0.08, tol: 0.07 });

export default {
  id: 'nexia2',
  credit: 'Engine: Skoda Octavia 1.6 MPI (2008, an eight-valve inline-four like the Nexia’s), recorded by Pole Position Production · Sonniss #GameAudioGDC bundle',
  rpmPerHz: 30,
  cyclePeriods: 4,
  combSub: 4, // lines on every half engine order: a quarter of the firing frequency apart
  loopRms: -26,
  sources: {
    onb: 'nexia2/skoda_onb_start_idle_blips_steadies_off_exhaust.wav',
    horn: 'peugeot-307/peugeot307_horn.wav',
    gear: 'shared/gear_shifter_foley.wav',
  },
  loops: [
    // the warm idle: uneven by nature, a long loop, no pitch flattening
    { src: 'onb', from: 24.4, to: 30.4, hz: 29.0, seconds: 3.6, fade: 0.35, tol: 0.1, flatten: false },
    // The holds were taken in neutral, where a quiet exhaust gets quieter with the revs; on the
    // road the engine pulls, so each hold is set to the loudness a small engine has under load
    // (about 1.6 dB a thousand rpm), the sound itself as recorded.
    { ...hold(90.4, 93.4, 52.0, 0.7), level: 1 }, // 1560
    { ...hold(73.6, 78.4, 67.9), level: 2 }, // 2037
    { ...hold(83.0, 85.6, 71.6), level: 2.5 }, // 2150
    { ...hold(96.0, 98.6, 92.0), level: 3.5 }, // 2760
    { ...hold(103.0, 108.4, 103.5), level: 4.5 }, // 3105
    { ...hold(124.6, 126.6, 134.6, 0.5), level: 6.5 }, // 4040
    { ...hold(158.0, 160.6, 176.2, 0.5), level: 8.5 }, // 5286
    { ...hold(168.2, 176.0, 200.4, 0.5), level: 9.5 }, // 6012, the cut-off
  ],
  // The first start: the starter (0.3 s), the catch, a fast idle near 1500 rpm while it warms,
  // settling to 900.
  start: {
    src: 'onb',
    from: 1.5,
    to: 9.0,
    runAt: 0.6,
    matchTail: 1.2,
    fadeOut: 0.3,
    profile: [
      [0, 0],
      [0.3, 220],
      [0.7, 1420],
      [1.6, 1300],
      [1.9, 1600],
      [2.6, 2400],
      [3.0, 1650],
      [3.4, 1500],
      [4.0, 1260],
      [5.2, 1620],
      [6.0, 1250],
      [6.6, 1000],
      [7.5, 880],
    ],
  },
  stop: { src: 'onb', from: 12.6, to: 15.2, offAt: 0.7, fadeOut: 0.4 },
  horn: {
    src: 'horn',
    from: 7.3,
    to: 8.9,
    sustain: [0.25, 0.75],
    release: 0.85,
    credit: 'Horn: Peugeot 307 SW, Pole Position Production',
  },
  shifts: [
    { src: 'gear', from: 0.86, to: 1.46 },
    { src: 'gear', from: 6.04, to: 6.72 },
    { src: 'gear', from: 3.42, to: 3.84 },
  ],
};
