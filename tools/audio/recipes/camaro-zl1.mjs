// Chevrolet Camaro ZL1 2014 (6.2 l supercharged LSA V8, cross-plane crank), recorded at the
// exhaust by Pole Position Production, from the Sonniss #GameAudioGDC bundles (royalty-free).
// On the site it is the voice of the Concept GT, which is a fictional car.
// V8, four stroke: firing frequency = rpm / 15, eight firings per engine cycle.
//
// REV SCALE, anchored twice (see the M4 recipe for why one reading is not enough):
//   - the idle: firing line 39 to 46 Hz with its double the strongest lines = 590 to 690 rpm;
//   - the tops of the seven ramps: firing line 413 Hz = 6195 rpm, the car's 6200 rpm limit.
// The firing line is the strongest line all the way up; weaker lines sit on every half order.
// `node tools/audio/revs.mjs <ramps take> 0 442 2 120 5 110` traces the whole take.
//
// What the takes hold:
//   idle take  : start, a fast idle (690 rpm), blips, slow closed-throttle decay 950 to 690, off.
//                The blips themselves are the V8's irregular burble: nothing there can be looped.
//   ramps take : seven slow ramps in gear, up on the throttle and back down on a closed one.
//                Ramps 5 and 6 are pulled hardest (2270 to 5170 rpm); ramp 4 reaches the limit.
//                Nothing below 2130 rpm is recorded on the throttle, so 950 to 2150 is bridged by
//                the two neighbouring loops.
const at = (centre, hz) => ({ src: 'ramp', from: centre - 0.36, to: centre + 0.36, hz, seconds: 0.45, fade: 0.07, tol: 0.05 });

export default {
  id: 'camaro-zl1',
  credit: 'Engine: Chevrolet Camaro ZL1 (2014), recorded at the exhaust by Pole Position Production · Sonniss #GameAudioGDC bundle',
  rpmPerHz: 15,
  cyclePeriods: 8,
  combSub: 4, // lines on every engine order, firing harmonics strongest
  loopRms: -26,
  sources: {
    idle: 'camaro-zl1/zl1_onb_on_idle_blips_off_exhaust.wav',
    ramp: 'camaro-zl1/zl1_onb_drive_ramps_stop_off_exhaust.wav',
    horn: 'corvette-c7/c7_horn.wav',
    gear: 'shared/gear_shifter_foley.wav',
  },
  // The ramps take was recorded with another gain: its idle (just before switch-off) ties it
  // to the idle take.
  levelRefs: { ramp: { from: 439.9, to: 441.2 } },
  loops: [
    // The idle right after the start, so the start take hands over at the same speed.
    { src: 'idle', from: 7.3, to: 10.3, hz: 46.0, seconds: 2.2, fade: 0.3, tol: 0.1, flatten: false },
    { src: 'idle', from: 14.45, to: 15.25, hz: 54.0, seconds: 0.5, fade: 0.08, tol: 0.06 }, // 810, decaying
    { src: 'idle', from: 13.3, to: 14.1, hz: 61.0, seconds: 0.5, fade: 0.08, tol: 0.06 }, // 915, decaying
    // Ramp 1 pulls away gently (14 dB over the idle, its neighbours 26): the level is set to
    // lead into ramp 5, the sound is what was recorded.
    { ...at(13.0, 149.7), level: 23 }, // 2246, ramp 1
    at(280.1, 170.5), // 2558, ramp 5 from here on
    at(281.6, 190.0), // 2850
    at(283.1, 210.1), // 3152
    at(285.1, 237.1), // 3557
    at(287.1, 265.9), // 3989
    at(289.1, 294.1), // 4411
    at(291.1, 320.3), // 4804
    at(292.7, 339.5), // 5090
    at(226.1, 368.5), // 5527, ramp 4 (lighter throttle)
    at(227.1, 388.1), // 5822
    { src: 'ramp', from: 228.2, to: 228.72, hz: 412.0, seconds: 0.3, fade: 0.05, tol: 0.04 }, // 6181, the top
  ],
  // Closed throttle: ramp 7 coming down (5520 to 2280 rpm over 18 s), 14 to 19 dB quieter than
  // the pull, as it is behind the car.
  loopsOff: [
    at(406.1, 151.8), // 2276
    at(404.1, 170.4), // 2556
    at(402.1, 187.5), // 2813
    at(400.1, 208.0), // 3120
    at(398.25, 228.9), // 3434
    at(396.25, 252.0), // 3780
    at(394.25, 277.5), // 4163
    at(392.25, 304.9), // 4574
    at(390.24, 334.7), // 5020
    at(388.74, 359.5), // 5393
  ],
  // The blips of the idle take crackle hard as the revs fall: about 170 cracks in 78 s, ten to
  // sixteen a second while they last. The loudest ones ran the recorder out of range and are left.
  pops: { raw: [{ src: 'idle', regions: [[8, 86]], minSnr: 11 }], src: 'idle', regions: [[8, 86]], count: 14, minExcess: 18, rate: 44, burst: 24, peak: 22, from: 0.22, quick: 0.18, shift: 0.85, limiter: 0.6, gain: 2.2 },
  // Starter (a quarter of a second), the catch, a flare to about 2000 rpm, then the fast idle.
  start: {
    src: 'idle',
    from: 1.8,
    to: 8.6,
    runAt: 2.4,
    matchTail: 1.2,
    fadeOut: 0.3,
    profile: [
      [0, 0],
      [0.12, 250],
      [0.3, 1500],
      [0.5, 1900],
      [1.0, 2050],
      [1.6, 1300],
      [2.4, 1100],
      [3.7, 800],
      [5.7, 690],
    ],
  },
  stop: { src: 'idle', from: 86.2, to: 89.4, offAt: 1.1, fadeOut: 0.4 },
  horn: {
    src: 'horn',
    from: 9.5,
    to: 16.5,
    sustain: [0.5, 3.0],
    release: 6.45,
    credit: 'Horn: Chevrolet Corvette C7 Z06, Pole Position Production',
  },
  shifts: [
    { src: 'gear', from: 0.86, to: 1.46 },
    { src: 'gear', from: 6.04, to: 6.72 },
    { src: 'gear', from: 3.42, to: 3.84 },
  ],
};
